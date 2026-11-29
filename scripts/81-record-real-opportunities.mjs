// 记录真实市场里的机会：拉取 Sepolia 两只真实 Uniswap V3 池的 Swap，
// 还原价差时间线，逐个判定「出现 → 撑了多久 → 该开火还是该作废」。
// 输出：demo/real-opportunities.json（原始记录）+ 控制台表格。
import { createPublicClient, http, keccak256, toBytes } from 'viem';
import { sepolia } from 'viem/chains';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const HOURS = Number(process.argv.find((a) => a.startsWith('--hours='))?.split('=')[1] ?? 6);
const FLOOR_BPS = Number(process.argv.find((a) => a.startsWith('--floor='))?.split('=')[1] ?? 2);
const CONFIRM = Number(process.argv.find((a) => a.startsWith('--confirm='))?.split('=')[1] ?? 2);

const POOL_A = { name: '0.05%', addr: '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1' };
const POOL_B = { name: '0.30%', addr: '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50' };
const SWAP_TOPIC = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const RPC = 'https://ethereum-sepolia.publicnode.com';
const pub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });

const head = await pub.getBlockNumber();
const SPAN = BigInt(HOURS * 300); // Sepolia 12s/块 → 每小时 300 块
const from = head - SPAN;
console.log(`抓取范围：块 ${from} .. ${head}（约 ${HOURS} 小时）`);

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

// 时间线：每个事件后更新对应池子的 sqrtP，计算当前价差
const timeline = [];
let sa = 0n, sb = 0n, ia = 0, ib = 0;
while (ia < evA.length || ib < evB.length) {
  const takeA = ib >= evB.length || (ia < evA.length && evA[ia].block <= evB[ib].block);
  const e = takeA ? evA[ia++] : evB[ib++];
  if (takeA) sa = e.sqrtP; else sb = e.sqrtP;
  if (sa === 0n || sb === 0n) continue;
  const r = (sa * 10n ** 18n) / sb;
  const ratio = (r * r) / 10n ** 18n;
  const diff = ratio > 10n ** 18n ? ratio - 10n ** 18n : 10n ** 18n - ratio;
  const gapBps = Number((diff * 10000n) / 10n ** 18n);
  timeline.push({ block: e.block, logIndex: e.logIndex, pool: takeA ? POOL_A.name : POOL_B.name, gapBps });
}

// 状态机：与链上 WindowGuardV3 同逻辑
const candidates = [];
let cand = null;
for (const t of timeline) {
  if (t.gapBps < FLOOR_BPS) {
    if (cand) {
      cand.endBlock = t.block;
      cand.survivedBlocks = t.block - cand.startBlock;
      cand.verdict = cand.survivedBlocks >= CONFIRM ? 'fired' : 'expired';
      candidates.push(cand);
      cand = null;
    }
    continue;
  }
  if (!cand) {
    cand = { startBlock: t.block, startGapBps: t.gapBps, peakGapBps: t.gapBps, samples: 1 };
    continue;
  }
  cand.samples += 1;
  if (t.gapBps > cand.peakGapBps) cand.peakGapBps = t.gapBps;
  const age = t.block - cand.startBlock;
  if (age >= CONFIRM && !cand.firedBlock) {
    cand.firedBlock = t.block;
    cand.fireGapBps = t.gapBps;
  }
}
if (cand) { cand.endBlock = null; cand.verdict = 'open'; candidates.push(cand); }

// 补时间戳
for (const c of candidates) {
  const b = await pub.getBlock({ blockNumber: BigInt(c.startBlock) });
  c.startTs = Number(b.timestamp);
  const eb = c.endBlock ? await pub.getBlock({ blockNumber: BigInt(c.endBlock) }) : null;
  c.endTs = eb ? Number(eb.timestamp) : null;
  c.durationSec = c.endTs ? c.endTs - c.startTs : null;
}

const fired = candidates.filter((c) => c.verdict === 'fired').length;
const expired = candidates.filter((c) => c.verdict === 'expired').length;
const stillOpen = candidates.filter((c) => c.verdict === 'open').length;

console.log(`\n价差 ≥ ${FLOOR_BPS}bps 的候选共 ${candidates.length} 个：开火 ${fired} / 作废 ${expired} / 仍开着 ${stillOpen}\n`);
console.log('开始块      峰值gap   撑了(块)  时长(s)   判定');
for (const c of candidates.slice(-25)) {
  console.log(
    `${String(c.startBlock).padEnd(11)} ${String((c.peakGapBps / 100).toFixed(2) + '%').padEnd(9)} ${String(c.survivedBlocks ?? '—').padEnd(8)} ${String(c.durationSec ?? '—').padEnd(8)} ${c.verdict}`
  );
}

mkdirSync(path.join(ROOT, 'demo'), { recursive: true });
const out = path.join(ROOT, 'demo', 'real-opportunities.json');
writeFileSync(out, JSON.stringify({ pools: [POOL_A, POOL_B], hours: HOURS, floorBps: FLOOR_BPS, confirmBlocks: CONFIRM, fromBlock: Number(from), toBlock: Number(head), stats: { fired, expired, stillOpen }, candidates }, null, 2));
console.log(`\n已写入 ${out}`);
