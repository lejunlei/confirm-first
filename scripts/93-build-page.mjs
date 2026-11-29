// 生成可托管的演示页（Base Sepolia 部署）：数据全部现读，报告来自 ab-report.json
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:GuardBase'];
const REC = STATE['base:LoopRecorder'];
const pairA = STATE['base:HarnessPair'];
const pairB = STATE['base:HarnessPair#2'];

const lasna = defineChain({ id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const bs = defineChain({ id: 84532, name: 'Base Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia.base.org'] } } });
const lasPub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const bsPub = createPublicClient({ chain: bs, transport: http('https://sepolia.base.org', { timeout: 30000 }) });

const guardAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuard.json'), 'utf8')).abi;
const recAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'LoopRecorderLite.json'), 'utf8')).abi;
const num = async (fn) => Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: fn }));
const [candidates, expired, fired] = await Promise.all([num('candidateCount'), num('expiredCount'), num('firedCount')]);
const confirmBlocks = await num('confirmBlocks');
const minGap = await num('minGapBps');
const samples = Number(await bsPub.readContract({ address: REC, abi: recAbi, functionName: 'count' }));

// 最近一次回调延迟
let lastLatency = null, lastTx = null;
try {
  const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');
  const head = await bsPub.getBlockNumber();
  for (let i = 0; i < 6 && !lastLatency; i++) {
    const logs = await bsPub.getLogs({ address: REC, event: SAMPLE, fromBlock: head - BigInt(180 * (i + 1)), toBlock: head - BigInt(180 * i) });
    if (logs.length) {
      const a = logs.at(-1).args;
      lastLatency = Number(a.callbackTs) - Number(a.reactiveTs);
      lastTx = logs.at(-1).transactionHash;
    }
  }
} catch {}

const report = existsSync(path.join(ROOT, 'demo', 'ab-report.json'))
  ? JSON.parse(readFileSync(path.join(ROOT, 'demo', 'ab-report.json'), 'utf8'))
  : null;

const rows = (report?.rows ?? []).map((r) => {
  const ok = r.kind === 'wick';
  const dC = r.after.candidates - r.before.candidates;
  const dE = r.after.expired - r.before.expired;
  const dF = r.after.fired - r.before.fired;
  return `<tr>
    <td>${ok ? '穿针' : '真跌'} #${r.i}</td>
    <td class="mono">${r.blocks.join(' → ')}</td>
    <td>${(r.gapHigh / 100).toFixed(2)}%${r.gapLow != null ? ` → ${(r.gapLow / 100).toFixed(2)}%` : ''}</td>
    <td>${dC ? '+' + dC : '—'}</td>
    <td class="${dE ? 'no' : ''}">${dE ? '+' + dE : '—'}</td>
    <td class="${dF ? 'ok' : ''}">${dF ? '+' + dF : '—'}</td>
  </tr>`;
}).join('');

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>Confirm First · live</title>
<style>
 body{font-family:ui-sans-serif,system-ui,"Segoe UI",sans-serif;background:#0b0d12;color:#e6e8ee;margin:0;padding:36px}
 h1{font-size:24px;margin:0 0 6px} .sub{color:#8b93a7;font-size:13px;margin-bottom:26px}
 .cards{display:flex;gap:14px;flex-wrap:wrap;margin-bottom:26px}
 .card{background:#141821;border:1px solid #212736;border-radius:12px;padding:16px 20px;min-width:150px}
 .card .k{color:#8b93a7;font-size:11px;letter-spacing:.05em} .card .v{font-size:28px;font-weight:600;margin-top:6px}
 .card.ok .v{color:#5ee2a0} .card.no .v{color:#ff8f6b}
 h2{font-size:15px;margin:26px 0 8px;color:#c7cede}
 table{width:100%;border-collapse:collapse;font-size:13px} th,td{padding:8px 10px;border-bottom:1px solid #1b2130;text-align:left}
 th{color:#8b93a7;font-weight:500} td.mono{font-family:Consolas,monospace;color:#9aa4bb} td.ok{color:#5ee2a0} td.no{color:#ff9a6a}
 .flow{display:flex;gap:10px;align-items:stretch;margin-top:10px;flex-wrap:wrap}
 .step{flex:1;min-width:200px;background:#141821;border:1px solid #212736;border-radius:10px;padding:14px}
 .step b{display:block;color:#4f8cff;margin-bottom:6px;font-size:12px}
 .step span{font-size:12px;color:#9aa4bb;line-height:1.6}
 .note{color:#8b93a7;font-size:12px;margin-top:14px;line-height:1.7}
 a{color:#4f8cff}
</style></head><body>
<h1>Confirm First · 实时账本</h1>
<div class="sub">Base Sepolia（200ms 块）· 护栏 <span class="mono">${GUARD.slice(0, 10)}…</span> · 地板 ${minGap}bps · 确认 ${confirmBlocks} 块 ≈ ${(confirmBlocks * 0.2).toFixed(1)} 秒</div>

<div class="cards">
  <div class="card"><div class="k">发现的信号</div><div class="v">${candidates}</div></div>
  <div class="card no"><div class="k">挡掉的假信号（穿针）</div><div class="v">${expired}</div></div>
  <div class="card ok"><div class="k">真正执行的</div><div class="v">${fired}</div></div>
  <div class="card"><div class="k">目标链回调样本</div><div class="v">${samples}</div></div>
  <div class="card ok"><div class="k">最近环路延迟</div><div class="v">${lastLatency != null ? lastLatency + 's' : '—'}</div></div>
</div>

<h2>它是怎么判断的</h2>
<div class="flow">
  <div class="step"><b>① 条件出现</b><span>缺口 ≥ ${minGap}bps，只开「候选」，不执行任何动作。</span></div>
  <div class="step"><b>② 必须撑住</b><span>下一个源事件仍在条件内才继续等；掉回地板以下 → 判定穿针，作废。</span></div>
  <div class="step"><b>③ 撑满 ${confirmBlocks} 个块</b><span>≈ ${(confirmBlocks * 0.2).toFixed(1)} 秒，才发一次回调执行。</span></div>
</div>

<h2>最近一轮对照（同一批操作，两种策略）</h2>
<table><tr><th>类型</th><th>源区块</th><th>缺口</th><th>候选</th><th>作废</th><th>开火</th></tr>${rows || '<tr><td colspan="6">暂无</td></tr>'}</table>
<div class="note">
  naive（看到就开枪）在同样这批操作里会开 ${report?.naiveShots ?? '—'} 次；护栏实际开 ${report?.totals?.fired ?? '—'} 次，挡掉 ${report?.totals?.expired ?? '—'} 次穿针。
</div>

<h2>合约</h2>
<div class="note">
  护栏（Reactive Lasna）：<span class="mono">${GUARD}</span><br>
  记录（Base Sepolia）：<span class="mono">${REC}</span><br>
  两个受控池（用于制造可复现的穿针/真跌）：<span class="mono">${pairA.slice(0, 10)}…</span> / <span class="mono">${pairB.slice(0, 10)}…</span><br>
  ${lastTx ? `最近回调 tx：<a href="https://sepolia.basescan.org/tx/${lastTx}" target="_blank">${lastTx.slice(0, 18)}…</a>` : ''}
</div>
<div class="note">口径：本页数字全部从链上实时读取；穿针与真跌由脚本 <span class="mono">scripts/92-demo.mjs</span> 制造，可复现。这演示的是机制，不是市场收益。</div>
</body></html>`;

mkdirSync(path.join(ROOT, 'demo'), { recursive: true });
const out = path.join(ROOT, 'demo', 'index.html');
writeFileSync(out, html);
console.log(`已生成 ${out}`);
console.log(`计数器：候选 ${candidates} / 挡掉 ${expired} / 执行 ${fired} / 回调样本 ${samples} / 最近延迟 ${lastLatency ?? '—'}s`);
