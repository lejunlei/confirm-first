// 记录真实市场机会（分段版）：
// 对每个阈值，找出价差持续高于阈值的「段落」，统计段数与持续时长，
// 并回答关键问题：这些段落里有多少能撑过 N 个块（= 一次跨链往返）。
import { createPublicClient, http, keccak256, toBytes } from 'viem';
import { sepolia } from 'viem/chains';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const HOURS = Number(process.argv.find((a) => a.startsWith('--hours='))?.split('=')[1] ?? 6);
const THRESHOLDS = [2, 5, 10, 20, 50];
const CONFIRM = 2;

const POOL_A = { name: '0.05%', addr: '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1' };
const POOL_B = { name: '0.30%', addr: '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50' };
const SWAP_TOPIC = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const RPC = 'https://ethereum-sepolia.publicnode.com';
const pub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });

const head = await pub.getBlockNumber();
const from = head - BigInt(HOURS * 300);
console.log(`块 ${from} .. ${head}（约 ${HOURS} 小时）`);

const fetchAll = async (addr) => {
  const out = [];
  for (let start = from; start <= head; start += 1900n) {
    const end = start + 1899n > head ? head : start + 1899n;
    const logs = await pub.getLogs({ address: addr, topics: [SWAP_TOPIC], fromBlock: start, toBlock: end });
    for (const l of logs) {
      const w = l.data.slice(2).match(/.{64}/g) ?? [];
      if (w.length < 5) continue;
      out.push({ block: Number(l.blockNumber), logIndex: Number(l.logIndex), sqrtP: BigInt('0x' + w[2]) });
    }
  }
  return out.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
};

const [evA, evB] = await Promise.all([fetchAll(POOL_A.addr), fetchAll(POOL_B.addr)]);
console.log(`${POOL_A.name} ${evA.length} 笔   ${POOL_B.name} ${evB.length} 笔`);

// 价差时间线
const tl = [];
let sa = 0n, sb = 0n, ia = 0, ib = 0;
while (ia < evA.length || ib < evB.length) {
  const takeA = ib >= evB.length || (ia < evA.length && evA[ia].block <= evB[ib].block);
  const e = takeA ? evA[ia++] : evB[ib++];
  if (takeA) sa = e.sqrtP; else sb = e.sqrtP;
  if (sa === 0n || sb === 0n) continue;
  const r = (sa * 10n ** 18n) / sb;
  const ratio = (r * r) / 10n ** 18n;
  const diff = ratio > 10n ** 18n ? ratio - 10n ** 18n : 10n ** 18n - ratio;
  tl.push({ block: e.block, gapBps: Number((diff * 10000n) / 10n ** 18n) });
}

const gaps = tl.map((t) => t.gapBps).sort((a, b) => a - b);
const q = (p) => gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))];
console.log(`\n价差分布（${gaps.length} 个观测点）：p50 ${(q(0.5) / 100).toFixed(2)}%  p90 ${(q(0.9) / 100).toFixed(2)}%  p99 ${(q(0.99) / 100).toFixed(2)}%  max ${(gaps.at(-1) / 100).toFixed(2)}%`);

const report = [];
console.log('\n阈值   段数   撑过1块的段   撑过2块   中位时长(s)   最长(s)');
for (const T of THRESHOLDS) {
  const episodes = [];
  let cur = null;
  for (const t of tl) {
    if (t.gapBps >= T) {
      if (!cur) cur = { start: t.block, peak: t.gapBps };
      else cur.peak = Math.max(cur.peak, t.gapBps);
      cur.end = t.block;
    } else if (cur) {
      episodes.push(cur); cur = null;
    }
  }
  if (cur) episodes.push(cur);

  const durations = episodes.map((e) => (e.end - e.start + 1) * 12); // 秒（Sepolia 12s/块）
  durations.sort((a, b) => a - b);
  const ge1 = episodes.filter((e) => e.end - e.start >= 1).length;
  const ge2 = episodes.filter((e) => e.end - e.start >= CONFIRM).length;
  const med = durations.length ? durations[Math.floor(durations.length / 2)] : 0;
  const max = durations.at(-1) ?? 0;
  report.push({ thresholdBps: T, episodes: episodes.length, survive1: ge1, survive2: ge2, medianSec: med, maxSec: max, episodesRaw: episodes });
  console.log(
    `${String(T).padEnd(5)} ${String(episodes.length).padEnd(6)} ${String(ge1).padEnd(13)} ${String(ge2).padEnd(8)} ${String(med).padEnd(13)} ${max}`
  );
}

mkdirSync(path.join(ROOT, 'demo'), { recursive: true });
const out = path.join(ROOT, 'demo', 'real-opportunities.json');
writeFileSync(out, JSON.stringify({
  pools: [POOL_A, POOL_B], hours: HOURS, confirmBlocks: CONFIRM,
  fromBlock: Number(from), toBlock: Number(head),
  observations: tl.length,
  distribution: { p50: q(0.5), p90: q(0.9), p99: q(0.99), max: gaps.at(-1) },
  report,
  timeline: tl,
}, null, 2));
console.log(`\n已写入 ${out}`);
