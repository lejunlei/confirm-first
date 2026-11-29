// A：延迟相位分解。对每个样本取 Lasna 上 react() 所在的块时间，
// 看"回调落点相对源块网格的相位"能否解释 12s / 24s 的二值化。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const samples = JSON.parse(readFileSync(path.join(ROOT, 'data', 'loop-samples.json'), 'utf8'));
const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const MCP = 'https://mcp.rnk.dev/mcp';
const parse = (t) => {
  const l = t.split('\n').find((x) => x.startsWith('data: '));
  return l ? JSON.parse(l.slice(6)) : null;
};
let id = 1;
const rpc = async (method, params) => {
  const r = await fetch(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }),
    signal: AbortSignal.timeout(60000),
  });
  return parse(await r.text());
};
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'phase', version: '1' } });
const call = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  if (res?.error) return null;
  return (res?.result?.content ?? []).map((c) => c.text ?? '').join('\n');
};

const out = [];
for (const s of samples) {
  const trace = await call('trace_origin_event', { originChainId: 11155111, txHash: s.tx, rc: '0xad550613d07d3fbc459c7ef47cd5dd4d4e95b2f2' });
  const m = trace?.match(/reactive tx (0x[0-9a-fA-F]{64}): block (\d+)/);
  if (!m) {
    console.log(`#${s.i} 未取到 reactive block`);
    continue;
  }
  const reactBlock = Number(m[2]);
  const blk = await las.getBlock({ blockNumber: BigInt(reactBlock) });
  const reactTs = Number(blk.timestamp);
  const elapsedInOriginGrid = reactTs - s.originTs; // 距源块多久
  const delay = s.callbackTs - s.originTs; // 12 或 24
  const phase = elapsedInOriginGrid % 12; // 落在 12s 网格里的位置
  const remaining = 12 - phase; // 距下一个网格点还剩多少
  out.push({ i: s.i, reactBlock, reactTs, elapsedInOriginGrid, phase, remaining, delay, slack: delay - elapsedInOriginGrid });
  console.log(
    `#${String(s.i).padStart(2)}  源块→react ${String(elapsedInOriginGrid).padStart(2)}s  相位 ${String(phase).padStart(2)}s  余 ${String(remaining).padStart(2)}s  → 回调 +${delay}s  富余 ${String(delay - elapsedInOriginGrid).padStart(2)}s`
  );
}

const fast = out.filter((r) => r.delay === 12);
const slow = out.filter((r) => r.delay === 24);
const avg = (a, k) => (a.length ? (a.reduce((x, r) => x + r[k], 0) / a.length).toFixed(1) : '-');
console.log(`\n12s 组（${fast.length} 个）: 相位均值 ${avg(fast, 'phase')}s，距网格剩余均值 ${avg(fast, 'remaining')}s`);
console.log(`24s 组（${slow.length} 个）: 相位均值 ${avg(slow, 'phase')}s，距网格剩余均值 ${avg(slow, 'remaining')}s`);
if (slow.length) console.log(`24s 组明细: ${slow.map((r) => `#${r.i}(余${r.remaining}s)`).join(' ')}`);
writeFileSync(path.join(ROOT, 'data', 'phase-analysis.json'), JSON.stringify(out, null, 2));
console.log('\n写入 data/phase-analysis.json');
