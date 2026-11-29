// 诊断：打印连续事件的原始储备与价差，验证解码方向没错。
import { loadConfig } from '../src/core/config.mjs';
import { makeClient, readToken0, fetchSyncs, fetchTimestamps, findBlockAtOrBefore, getHead } from '../src/core/rpc.mjs';
import { spreadBps, orient } from '../src/core/spread.mjs';

const cfg = await loadConfig();
const client = makeClient(cfg);
const headNo = await getHead(client);
const head = await client.request('eth_getBlockByNumber', ['0x' + headNo.toString(16), false]);
const headTs = Number(BigInt(head.timestamp));
const fromBlock = await findBlockAtOrBefore(client, headTs - 600, headNo);
const raw = await fetchSyncs(client, cfg.sources, fromBlock, headNo, { chunkBlocks: 2000, pauseMs: 60 });
const tMap = await fetchTimestamps(client, raw.map((r) => r.block));
const [sA, sB] = cfg.sources;
console.log(`最近 10 分钟，事件 ${raw.length} 条。A=${sA.label} B=${sB.label}`);
console.log('时间            块        池     USDC/WETH     原始r0                原始r1');
let pa = null;
let pb = null;
const lines = [];
for (const r of raw.slice(-25)) {
  const pos = orient({ r0: r.r0, r1: r.r1 }, false);
  if (r.pool === sA.address.toLowerCase()) pa = pos;
  else if (r.pool === sB.address.toLowerCase()) pb = pos;
  const price = Number(pos.q) / 1e6 / (Number(pos.b) / 1e18);
  lines.push(
    `${new Date((tMap.get(r.block) ?? 0) * 1000).toISOString().slice(11, 19)}  ${String(r.block).padEnd(9)} ${
      r.pool === sA.address.toLowerCase() ? 'A' : 'B'
    }    ${price.toFixed(2)}   ${String(r.r0).slice(0, 22)}  ${String(r.r1).slice(0, 12)}  ` +
      (pa && pb ? `spread=${spreadBps(pa, pb).toFixed(2)}bps` : '')
  );
}
console.log(lines.join('\n'));

const [ra, rb] = await Promise.all([
  client.request('eth_call', [{ to: sA.address, data: '0x0902f1ac' }, 'latest']),
  client.request('eth_call', [{ to: sB.address, data: '0x0902f1ac' }, 'latest']),
]);
const dec = (h) => ({ r0: BigInt('0x' + h.slice(2, 66)), r1: BigInt('0x' + h.slice(66, 130)) });
const dA = dec(ra);
const dB = dec(rb);
const pA = Number(dA.r1) / 1e6 / (Number(dA.r0) / 1e18);
const pB = Number(dB.r1) / 1e6 / (Number(dB.r0) / 1e18);
console.log(`\nhead getReserves  A=${pA.toFixed(2)} B=${pB.toFixed(2)}  spread=${(((pA - pB) / pB) * 10000).toFixed(2)}bps`);
