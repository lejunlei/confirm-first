// 生成「稳一手」的账本页：把护栏的决策记录与延迟代价曲线做成一张自包含 HTML。
// 输出 web/guard.html，可直接双击打开或用于 demo 录屏。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuard'];

const lasna = defineChain({
  id: 5318007, name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuard.json'), 'utf8')).abi;

const num = async (fn) => Number(await las.readContract({ address: GUARD, abi, functionName: fn }));
const [candidates, expired, fired] = await Promise.all([num('candidateCount'), num('expiredCount'), num('firedCount')]);

// 最近事件
const head = await las.getBlockNumber();
const pick = async (name) => {
  const ev = abi.find((x) => x.type === 'event' && x.name === name);
  const sig = `event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
  try {
    const logs = await las.getLogs({ address: GUARD, event: parseAbiItem(sig), fromBlock: head - 20000n, toBlock: head });
    return logs.map((l) => ({ name, block: Number(l.blockNumber), args: l.args }));
  } catch { return []; }
};
const events = (await Promise.all(['CandidateOpened', 'CandidateExpired', 'Fired'].map(pick))).flat()
  .sort((a, b) => a.block - b.block).slice(-12);

// 延迟代价曲线
const curveFile = path.join(ROOT, 'data', 'delay-curve-uniswap-v3-100-uniswap-v3-500.json');
const curve = existsSync(curveFile) ? JSON.parse(readFileSync(curveFile, 'utf8')) : null;

const fmtPct = (x) => (x * 100).toFixed(0) + '%';
const rows = events.map((e) => {
  const gap = e.args?.gapBps != null ? Number(e.args.gapBps) / 100 : null;
  const extra = e.name === 'Fired' ? `活 ${e.args.ageBlocks} 块` : e.name === 'CandidateExpired' ? `撑了 ${e.args.survivedBlocks} 块` : '';
  return `<tr><td>${e.block}</td><td class="${e.name === 'Fired' ? 'ok' : e.name === 'CandidateExpired' ? 'no' : ''}">${
    e.name === 'CandidateOpened' ? '发现' : e.name === 'CandidateExpired' ? '放过（假信号）' : '执行'
  }</td><td>${gap != null ? gap.toFixed(2) + '%' : '—'}</td><td>${extra}</td></tr>`;
}).join('');

const bars = curve
  ? curve.curve.map((p) => {
      const h = Math.max(2, Math.round(p.positive * 120));
      return `<div class="bar"><div class="fill" style="height:${h}px"></div><div class="lab">${p.delayBlocks} 块</div><div class="val">${fmtPct(p.positive)}</div></div>`;
    }).join('')
  : '<p>未找到曲线数据</p>';

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<title>稳一手 · 账本</title>
<style>
 body{font-family:ui-sans-serif,system-ui,"Segoe UI",sans-serif;background:#0b0d12;color:#e6e8ee;margin:0;padding:32px}
 h1{font-size:22px;margin:0 0 4px} .sub{color:#8b93a7;font-size:13px;margin-bottom:24px}
 .cards{display:flex;gap:16px;margin-bottom:28px;flex-wrap:wrap}
 .card{background:#141821;border:1px solid #212736;border-radius:12px;padding:18px 22px;min-width:180px}
 .card .k{color:#8b93a7;font-size:12px;letter-spacing:.04em} .card .v{font-size:30px;font-weight:600;margin-top:6px}
 .card.no .v{color:#ff7a7a} .card.ok .v{color:#5ee2a0}
 table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}
 th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #1b2130}
 th{color:#8b93a7;font-weight:500} td.ok{color:#5ee2a0} td.no{color:#ff9a6a}
 .chart{display:flex;align-items:flex-end;gap:8px;height:170px;margin-top:12px}
 .bar{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;flex:1;min-width:0}
 .fill{width:100%;background:linear-gradient(#4f8cff,#2b5fd9);border-radius:4px 4px 0 0}
 .lab{margin-top:6px;font-size:10px;color:#8b93a7;white-space:nowrap}
 .val{font-size:10px;color:#c7cede;white-space:nowrap}
 h2{font-size:15px;margin:32px 0 6px;color:#c7cede}
 .note{color:#8b93a7;font-size:12px;margin-top:10px;line-height:1.6}
</style></head><body>
<h1>稳一手 · Confirm First</h1>
<div class="sub">设一次条件，它替你盯着：闪一下的假信号不执行，撑过 ${await num('confirmBlocks')} 个块的才执行。（护栏 ${GUARD.slice(0, 10)}… · 地板 ${await num('minGapBps')}bps）</div>

<div class="cards">
  <div class="card"><div class="k">发现的信号</div><div class="v">${candidates}</div></div>
  <div class="card no"><div class="k">替你挡掉的假信号</div><div class="v">${expired}</div></div>
  <div class="card ok"><div class="k">真正执行的</div><div class="v">${fired}</div></div>
  <div class="card"><div class="k">挡掉比例</div><div class="v">${candidates ? Math.round((expired / candidates) * 100) : 0}%</div></div>
</div>

<h2>最近决策</h2>
<table><tr><th>Reactive 块</th><th>判定</th><th>缺口</th><th>说明</th></tr>${rows || '<tr><td colspan="4">暂无</td></tr>'}</table>

<h2>凭什么是「等 ${await num('confirmBlocks')} 个块」——延迟的代价曲线</h2>
<div class="chart">${bars}</div>
<div class="note">横轴＝比看到信号晚几个块才动手；柱高＝仍然有利可图的比例。数据来自 Base 主网 74.5 小时、122 个真机会的重放。
越往右越亏：晚 20 个块只剩三成还能赚。所以「等几个块」不是拍脑袋，是这条曲线上的取舍。</div>

<div class="note">口径：真机会＝扣完两边手续费与滑点后净边际为正；本页的 122 个样本与链上演示用的 mock 池不是同一个市场，前者用于定参数，后者用于演示机制。</div>
</body></html>`;

const out = path.join(ROOT, 'web', 'guard.html');
writeFileSync(out, html);
console.log(`已生成 ${out}`);
console.log(`计数器：候选 ${candidates} / 挡掉 ${expired} / 执行 ${fired}`);
