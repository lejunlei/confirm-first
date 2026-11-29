// 步骤 2b：先量出价差的真实分布，再定阈值（阈值不能拍脑袋）。
import { loadConfig } from '../src/core/config.mjs';
import { makeClient, readToken0, fetchSyncs, fetchTimestamps, findBlockAtOrBefore, getHead } from '../src/core/rpc.mjs';
import { createMachine } from '../src/core/machine.mjs';
import { spreadBps, orient } from '../src/core/spread.mjs';

const HOURS = Number(process.argv[2] ?? 3);
const cfg = await loadConfig();
const client = makeClient(cfg);

// 额外加一个薄池子做对照：BaseSwap（流动性约为 Aerodrome 的 2%）
const EXTRA = [
  { id: 'baseswap-v2', label: 'BaseSwap V2', address: '0xab067c01C7F5734da168C699Ae9d23a4512c9FdB', amm: 'v2', feeBps: 30 },
];
const sources = [...cfg.sources, ...EXTRA];

const reversed = {};
for (const s of sources) {
  const t0 = await readToken0(client, s.address);
  reversed[s.address.toLowerCase()] = t0 !== cfg.pair.base.address.toLowerCase();
}

const headNo = await getHead(client);
const head = await client.request('eth_getBlockByNumber', ['0x' + headNo.toString(16), false]);
const headTs = Number(BigInt(head.timestamp));
const fromBlock = await findBlockAtOrBefore(client, headTs - HOURS * 3600, headNo);

const raw = await fetchSyncs(client, sources, fromBlock, headNo, { chunkBlocks: cfg.collector.chunkBlocks, pauseMs: 60 });
const tMap = await fetchTimestamps(client, raw.map((r) => r.block));
console.log(
  `区间 ${fromBlock}..${headNo} (${HOURS}h  ${new Date(headTs * 1000).toISOString()})，Sync ${raw.length} 条` +
    (raw.bad ? `，丢弃畸形 ${raw.bad} 条` : '')
);

const evs = raw
  .map((r) => ({
    addr: r.pool.toLowerCase(),
    block: r.block,
    logIndex: r.logIndex,
    ts: tMap.get(r.block) ?? 0,
    reserves: { r0: r.r0, r1: r.r1 },
    reversed: reversed[r.pool.toLowerCase()],
  }))
  .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex || (a.addr < b.addr ? -1 : 1));

function statsFor(idA, idB) {
  const addrA = sources.find((s) => s.id === idA).address.toLowerCase();
  const addrB = sources.find((s) => s.id === idB).address.toLowerCase();
  let pa = null;
  let pb = null;
  const series = [];
  for (const e of evs) {
    if (e.addr !== addrA && e.addr !== addrB) continue;
    const pos = orient(e.reserves, e.reversed);
    if (e.addr === addrA) pa = pos;
    else pb = pos;
    if (!pa || !pb) continue;
    series.push(Math.abs(spreadBps(pa, pb)));
  }
  series.sort((x, y) => x - y);
  const q = (p) => series[Math.min(series.length - 1, Math.floor(p * series.length))] ?? 0;
  console.log(`\n--- ${idA} vs ${idB} ---  samples=${series.length}`);
  console.log(`  |bps| p50=${q(0.5).toFixed(2)}  p90=${q(0.9).toFixed(2)}  p99=${q(0.99).toFixed(2)}  max=${series.at(-1)?.toFixed(2)}`);

  for (const th of [0.5, 1, 2, 3, 5, 10, 20, 50]) {
    const m = createMachine({ openBps: th, closeBps: th / 2, nominalBlockMs: cfg.chain.nominalBlockMs, pair: cfg.pair });
    let n = 0;
    const durs = [];
    for (const e of evs) {
      if (e.addr !== addrA && e.addr !== addrB) continue;
      const out = m.step({
        pool: e.addr === addrA ? 'A' : 'B',
        block: e.block,
        logIndex: e.logIndex,
        ts: e.ts,
        reserves: e.reserves,
        reversed: e.reversed,
      });
      for (const w of out) {
        n++;
        durs.push(w.durEstMs);
      }
    }
    durs.sort((a, b) => a - b);
    const p50 = durs.length ? durs[Math.floor(durs.length / 2)] : null;
    console.log(
      `  ≥${String(th).padStart(4)}bps: 窗口 ${String(n).padStart(4)}   ${durs.length ? `p50=${p50}ms max=${durs.at(-1)}ms` : ''}`
    );
  }
}

statsFor('uniswap-v2', 'aerodrome-vol');
statsFor('baseswap-v2', 'aerodrome-vol');
statsFor('uniswap-v2', 'baseswap-v2');
