// 查真实池子上到底有没有出现过"穿针"（缺口出现后撑不过 confirmBlocks 个块）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

// 1) 所有护栏实例的"作废"事件（作废 = 缺口没撑住）
const guards = [
  ['旧版 0x079b', STATE['lasna:WindowGuardV3']],
  ['自给自足 0x79e9', STATE['lasna:WindowGuardSelfFund']],
  ['优化版 0x18d7', STATE['lasna:WindowGuardOpt']],
  ['在跑 0x1999', STATE['lasna:WindowGuardThrottled']],
];
const ev = abi.find((x) => x.type === 'event' && x.name === 'CandidateExpired');
const sig = `event CandidateExpired(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
const head = Number(await las.getBlockNumber());
console.log('=== 护栏记录到的"穿针"（作废事件）===');
let total = 0;
for (const [label, addr] of guards) {
  if (!addr) continue;
  const logs = await las.getLogs({ address: addr, event: parseAbiItem(sig), fromBlock: BigInt(head - 20000), toBlock: BigInt(head) });
  total += logs.length;
  console.log(`${label}：${logs.length} 次`);
  for (const l of logs.slice(-5)) {
    console.log(`   Lasna 块 ${l.blockNumber}  源块 ${l.args.originBlock}  峰值 ${Number(l.args.peakGapBps) / 100}%  撑了 ${l.args.survivedBlocks} 个块`);
  }
}
console.log(`合计 ${total} 次`);

// 2) 独立复核：24h 真实价差时间线里，寿命 < 2 个块且 ≥ 30bps 的段落
const data = JSON.parse(readFileSync(path.join(ROOT, 'demo', 'real-opportunities.json'), 'utf8'));
const tl = data.timeline ?? [];
const FLOOR = Number(process.argv.find((a) => a.startsWith('--floor='))?.split('=')[1] ?? 30);
const CONFIRM = 2;
const episodes = [];
let cur = null;
for (const p of tl) {
  if (p.gapBps >= FLOOR) {
    if (!cur) cur = { start: p.block, end: p.block, peak: p.gapBps };
    else { cur.end = p.block; cur.peak = Math.max(cur.peak, p.gapBps); }
  } else if (cur) { episodes.push(cur); cur = null; }
}
if (cur) episodes.push(cur);
const shortLived = episodes.filter((e) => e.end - e.start + 1 < CONFIRM);
const survives = episodes.filter((e) => e.end - e.start + 1 >= CONFIRM);

console.log(`\n=== 独立复核：24 小时真实时间线，地板 ${FLOOR}bps、确认 ${CONFIRM} 块 ===`);
console.log(`观测点 ${tl.length} 个；价差 ≥ ${FLOOR}bps 的段落 ${episodes.length} 段`);
console.log(`  撑不过 ${CONFIRM} 块的（= 教科书式穿针）: ${shortLived.length} 段`);
console.log(`  撑得住的（真位移）: ${survives.length} 段`);
const top = [...episodes].sort((a, b) => (b.end - b.start) - (a.end - a.start));
console.log('\n最长/最短的段落：');
for (const e of [...top.slice(0, 3), ...top.slice(-3)]) {
  console.log(`  块 ${e.start}..${e.end}  持续 ${e.end - e.start + 1} 块（约 ${((e.end - e.start + 1) * 12 / 60).toFixed(0)} 分钟）  峰值 ${(e.peak / 100).toFixed(2)}%`);
}
