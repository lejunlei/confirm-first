// 步骤 2：两个源 → 价差 → 窗口状态机。先在一小时真实数据上跑，看窗口长什么样。
import { loadConfig } from '../src/core/config.mjs';
import { makeClient, readToken0, fetchSyncs, fetchTimestamps, findBlockAtOrBefore, getHead } from '../src/core/rpc.mjs';
import { createMachine, sortEvents } from '../src/core/machine.mjs';
import { roundTripFeeBps } from '../src/core/spread.mjs';

const HOURS = Number(process.argv[2] ?? 1);

const cfg = await loadConfig();
const client = makeClient(cfg);
const [sA, sB] = cfg.sources;

console.log(`链: ${cfg.chain.name}  对: ${cfg.pair.base.symbol}/${cfg.pair.quote.symbol}`);
console.log(`A = ${sA.label} ${sA.address}`);
console.log(`B = ${sB.label} ${sB.address}`);

// 储备方向对齐：池子的 token0 不一定是 base
const reversed = {};
for (const s of cfg.sources) {
  const t0 = await readToken0(client, s.address);
  reversed[s.address.toLowerCase()] = t0.toLowerCase() !== cfg.pair.base.address.toLowerCase();
  console.log(`  ${s.label} token0=${t0}  ${reversed[s.address.toLowerCase()] ? '(需要翻转)' : '(方向正常)'}`);
}

const headNo = await getHead(client);
const head = await client.getBlock({ blockNumber: BigInt(headNo) });
const headTs = Number(head.timestamp);
const targetTs = headTs - HOURS * 3600;
const fromBlock = await findBlockAtOrBefore(client, targetTs, headNo, headTs);
console.log(`\n区间: 块 ${fromBlock}..${headNo}（${(headNo - fromBlock)} 块, ${HOURS}h），head ts ${new Date(headTs * 1000).toISOString()}`);

const t0 = Date.now();
const raw = await fetchSyncs(client, cfg.sources, fromBlock, headNo, {
  chunkBlocks: cfg.collector.chunkBlocks,
  pauseMs: cfg.collector.requestPauseMs,
});
console.log(`抓到 Sync 事件 ${raw.length} 条（${((Date.now() - t0) / 1000).toFixed(1)}s）`);

const tMap = await fetchTimestamps(client, raw.map((r) => r.block));
const poolToSide = new Map(cfg.sources.map((s, i) => [s.address.toLowerCase(), i === 0 ? 'A' : 'B']));

const events = raw.map((r) => ({
  pool: poolToSide.get(r.pool.toLowerCase()),
  block: r.block,
  logIndex: r.logIndex,
  ts: tMap.get(r.block) ?? 0,
  reserves: { r0: r.r0, r1: r.r1 },
  reversed: reversed[r.pool.toLowerCase()],
}));

const missing = events.filter((e) => !e.ts).length;
if (missing) console.log(`⚠️ ${missing} 条事件缺时间戳（会被算成 0），需要重试补`);

sortEvents(events);

const machine = createMachine({
  openBps: cfg.windows.openBps,
  closeBps: cfg.windows.closeBps,
  minWindowBlocks: cfg.windows.minWindowBlocks,
  nominalBlockMs: cfg.chain.nominalBlockMs,
  pair: cfg.pair,
});

const windows = [];
for (const e of events) windows.push(...machine.step(e));

const fee = roundTripFeeBps(cfg.sources);
console.log(`\n事件 ${events.length} 条 → 窗口 ${windows.length} 个（open>=${cfg.windows.openBps}bps, close<=${cfg.windows.closeBps}bps）`);
console.log(`往返手续费成本 ≈ ${fee} bps；其中 |峰值| > ${fee}bps 的窗口 ${windows.filter((w) => Math.abs(w.peakBps) > fee).length} 个\n`);

console.log('前 8 个窗口：');
for (const w of windows.slice(0, 8)) {
  console.log(
    `  #${String(w.seq).padStart(3)} ${w.dir}  开 ${new Date(w.open.ts * 1000).toISOString().slice(11, 23)} ` +
      `(块 ${w.open.block}/${w.open.pool}) bps=${w.open.bps.toFixed(2)}  ` +
      `关 bps=${w.close.bps.toFixed(2)} 收于 ${w.close.reason}  ` +
      `持续 ${w.durBlocks} 块 ≈ ${w.durEstMs}ms (链上秒级 ${w.durMs}ms)  峰值 ${w.peakBps.toFixed(2)}bps`
  );
}

const durs = windows.map((w) => w.durEstMs).sort((a, b) => a - b);
if (durs.length) {
  const q = (p) => durs[Math.min(durs.length - 1, Math.floor(p * durs.length))];
  console.log(`\n持续时长(按块估算): p10=${q(0.1)}ms p50=${q(0.5)}ms p90=${q(0.9)}ms  min=${durs[0]}ms max=${durs.at(-1)}ms`);
}
console.log(`\n最后一条事件后的价差状态: phase=${machine.snapshot().phase}`);
