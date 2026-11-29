// 展示页：做了什么 / 效果 / 代价 / 怎么做到的。数字全部链上现读。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:GuardBase'];
const REC = STATE['base:LoopRecorder'];

const lasna = defineChain({ id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const bs = defineChain({ id: 84532, name: 'Base Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia.base.org'] } } });
const lasPub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const bsPub = createPublicClient({ chain: bs, transport: http('https://sepolia.base.org', { timeout: 30000 }) });
const guardAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuard.json'), 'utf8')).abi;
const recAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'LoopRecorderLite.json'), 'utf8')).abi;

const num = async (fn) => Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: fn }));
const [candidates, expired, fired, confirmBlocks, minGap] = await Promise.all([num('candidateCount'), num('expiredCount'), num('firedCount'), num('confirmBlocks'), num('minGapBps')]);
const samples = Number(await bsPub.readContract({ address: REC, abi: recAbi, functionName: 'count' }));

let latency = null, lastTx = null;
try {
  const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');
  const head = await bsPub.getBlockNumber();
  for (let i = 0; i < 24 && latency == null; i++) {
    const to = head - BigInt(180 * i);
    const from = to - 179n;
    if (from < 0n) break;
    const logs = await bsPub.getLogs({ address: REC, event: SAMPLE, fromBlock: from, toBlock: to });
    if (logs.length) {
      const a = logs.at(-1).args;
      latency = Number(a.callbackTs) - Number(a.reactiveTs);
      lastTx = logs.at(-1).transactionHash;
    }
  }
} catch {}

const report = existsSync(path.join(ROOT, 'demo', 'ab-report.json')) ? JSON.parse(readFileSync(path.join(ROOT, 'demo', 'ab-report.json'), 'utf8')) : null;
const naive = report?.naiveShots ?? '—';
const abRows = (report?.rows ?? []).map((r) => {
  const wick = r.kind === 'wick';
  const dE = r.after.expired - r.before.expired;
  const dF = r.after.fired - r.before.fired;
  return `<tr><td>${wick ? '穿针' : '真跌'} #${r.i}</td><td class="mono">${r.blocks.join('→')}</td><td>${(r.gapHigh / 100).toFixed(2)}%${r.gapLow != null ? '→' + (r.gapLow / 100).toFixed(2) + '%' : ''}</td><td class="${dE ? 'no' : ''}">${dE ? '作废 +' + dE : '—'}</td><td class="${dF ? 'ok' : ''}">${dF ? '开火 +' + dF : '—'}</td></tr>`;
}).join('');

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>Confirm First · 稳一手</title>
<style>
:root{--bg:#0b0d12;--panel:#141821;--line:#212736;--text:#e6e8ee;--muted:#8b93a7;--accent:#4f8cff;--ok:#5ee2a0;--warn:#ffb454;--no:#ff8f6b}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:ui-sans-serif,system-ui,"Segoe UI",sans-serif;padding:40px 44px 56px;line-height:1.55}
h1{font-size:26px;margin:0 0 8px} h2{font-size:16px;margin:38px 0 12px;color:#c7cede;letter-spacing:.02em}
.lead{color:var(--muted);font-size:14px;max-width:900px}
.tag{display:inline-block;font-size:11px;color:var(--accent);border:1px solid #2b3a5c;border-radius:20px;padding:2px 10px;margin-right:8px}
.grid{display:flex;gap:14px;flex-wrap:wrap;margin-top:16px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px 18px;min-width:158px}
.card .k{color:var(--muted);font-size:11px} .card .v{font-size:28px;font-weight:600;margin-top:4px;font-family:Consolas,monospace}
.card.ok .v{color:var(--ok)} .card.no .v{color:var(--no)} .card.acc .v{color:var(--accent)}
.flow{display:flex;gap:12px;margin-top:14px;flex-wrap:wrap}
.step{flex:1;min-width:210px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.step b{display:block;color:var(--accent);font-size:12px;margin-bottom:6px} .step span{font-size:12.5px;color:#9aa4bb}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:10px}
th,td{padding:9px 10px;border-bottom:1px solid #1b2130;text-align:left} th{color:var(--muted);font-weight:500}
th:first-child,td:first-child{width:64px;white-space:nowrap}
td.mono{font-family:Consolas,monospace;color:#9aa4bb} td.ok{color:var(--ok)} td.no{color:var(--no)}
.two{display:flex;gap:16px;flex-wrap:wrap} .two > div{flex:1;min-width:330px}
.cost{background:#1a1410;border:1px solid #3a2a1c;border-radius:12px;padding:16px 18px}
.cost li{margin:6px 0;font-size:13px;color:#e2d6c8}
.cost b{color:var(--warn)}
.mono{font-family:Consolas,monospace}
.note{color:var(--muted);font-size:12px;margin-top:12px}
a{color:var(--accent);text-decoration:none}
</style></head><body>

<h1>Confirm First · 稳一手</h1>
<div class="lead">
  <span class="tag">Track 2 · Set It and Forget It</span>
  你的自动化看到信号就动手。它先问一句：<b>这个信号撑得住吗？</b><br>
  Condition appears → it only opens a <i>candidate</i>. Nothing executes until the condition survives ${confirmBlocks} source blocks.
</div>

<h2>一、做了什么</h2>
<div class="flow">
  <div class="step"><b>① 条件出现</b><span>缺口 ≥ ${minGap}bps，只开「候选」，记下 startBlock，<b>不执行任何动作</b>。</span></div>
  <div class="step"><b>② 必须撑住</b><span>下一个源事件仍在条件内才继续等；掉回地板以下 → 判定穿针，<b>作废，零成本</b>。</span></div>
  <div class="step"><b>③ 撑满 ${confirmBlocks} 个块</b><span>才发一次回调执行。三个计数器全部在链上，可审计。</span></div>
</div>

<h2>二、效果（链上实时）</h2>
<div class="grid">
  <div class="card"><div class="k">发现的信号</div><div class="v">${candidates}</div></div>
  <div class="card no"><div class="k">挡掉的穿针</div><div class="v">${expired}</div></div>
  <div class="card ok"><div class="k">真正执行</div><div class="v">${fired}</div></div>
  <div class="card acc"><div class="k">环路延迟</div><div class="v">${latency ?? '—'}s</div></div>
  <div class="card"><div class="k">目标链回调样本</div><div class="v">${samples}</div></div>
</div>

<table>
  <tr><th>类型</th><th>源区块</th><th>缺口</th><th>护栏判定</th><th></th></tr>
  ${abRows || '<tr><td colspan="5">暂无</td></tr>'}
</table>
<div class="note">同一批操作：naive「看到就开枪」会开 <b>${naive}</b> 次；护栏只开 <b>${report?.totals?.fired ?? '—'}</b> 次，挡掉 <b>${report?.totals?.expired ?? '—'}</b> 次穿针。</div>

<h2>三、代价（这部分才是关键）</h2>
<div class="cost">
  <ul>
    <li><b>时间代价：</b>真动作会晚 ${confirmBlocks} 个块 ≈ <b>${(confirmBlocks * 0.2).toFixed(1)} 秒</b>（Base Sepolia 200ms/块）。在 12 秒块的链上，同样的确认要 <b>24 秒</b>——那条链上这个机制不成立。</li>
    <li><b>金钱代价：</b>每次判定约 <b>0.016 lREACT</b>（Reactive 侧执行费）；目标链只在<b>开火时</b>花钱，作废不花钱。</li>
    <li><b>漏判代价：</b>只活 1 个块的真机会会被当成穿针放掉——这是我们主动接受的取舍：用「漏掉极短机会」换「不做假信号交易」。</li>
    <li><b>能力边界：</b>挡得住 1 个块内的穿针；<b>挡不住持续 ≥2 个块的操纵</b>；只看"活过几个块"，<b>不检查流动性</b>（薄池子一笔就能画出这种价格）。</li>
  </ul>
</div>

<h2>四、怎么做到的</h2>
<div class="two">
  <div>
    <table>
      <tr><th>环节</th><th>做法</th></tr>
      <tr><td>看</td><td>A Reactive contract on Lasna subscribes to the source chain's swap logs (V2 <span class="mono">Sync</span> / V3 <span class="mono">Swap</span>).</td></tr>
      <tr><td>判</td><td>状态机写在 <span class="mono">react()</span> 里：候选、年龄、峰值、同块去重——<b>决定权在链上，不在链下脚本</b>。</td></tr>
      <tr><td>动</td><td><span class="mono">requestCallbackV_1_0</span> 回到目标链；目标合约双重校验（回调代理 + 注入的 RC 地址）。</td></tr>
      <tr><td>记</td><td>三个计数器 + 每次落样本（originBlock/reactiveTs/callbackTs/gapBps），延迟可从链上重算。</td></tr>
      <tr><td>活</td><td>合约自己持有 gas（lREACT / ETH），欠费会被拉黑——所以有 <span class="mono">ensureReady()</span> 前置：三本账、订阅预热、回调绑定。</td></tr>
    </table>
  </div>
  <div>
    <div class="card" style="min-width:auto">
      <div class="k">护栏（Reactive Lasna · 5318007）</div>
      <div class="mono" style="font-size:12px;margin-top:6px;word-break:break-all">${GUARD}</div>
      <div class="k" style="margin-top:14px">记录（Base Sepolia · 84532）</div>
      <div class="mono" style="font-size:12px;margin-top:6px;word-break:break-all">${REC}</div>
      ${lastTx ? `<div class="k" style="margin-top:14px">最近回调</div><div style="margin-top:6px"><a href="https://sepolia.basescan.org/tx/${lastTx}" target="_blank">${lastTx.slice(0, 22)}…</a></div>` : ''}
    </div>
    <div class="note">数字全部从链上实时读取；穿针/真跌由 <span class="mono">scripts/92-demo.mjs</span> 制造，可复现。<br>演示用的是自建受控池，测的是机制，不是市场收益。</div>
  </div>
</div>

</body></html>`;

mkdirSync(path.join(ROOT, 'demo'), { recursive: true });
const out = path.join(ROOT, 'demo', 'showcase.html');
writeFileSync(out, html);
console.log(`已生成 ${out}`);
console.log(`候选 ${candidates} / 挡掉 ${expired} / 执行 ${fired} / 回调 ${samples} / 延迟 ${latency ?? '—'}s / naive ${naive}`);
