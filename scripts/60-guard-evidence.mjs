// 组装护栏版的三段证据：源事件 tx / Reactive tx / 回调 tx + 延迟
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const rec = STATE['sepolia:LoopRecorderLite'];
const GUARD = STATE['lasna:WindowGuard'];
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');

const head = await pub.getBlockNumber();
const logs = await pub.getLogs({ address: rec, event: SAMPLE, fromBlock: head - 1500n, toBlock: head });
const last = logs.at(-1);
if (!last) { console.log('没有样本'); process.exit(0); }
const a = last.args;
const originTx = '0x' + BigInt(a.originTx).toString(16).padStart(64, '0');

const MCP = 'https://mcp.rnk.dev/mcp';
const parse = (t) => { const l = t.split('\n').find((x) => x.startsWith('data: ')); return l ? JSON.parse(l.slice(6)) : null; };
let id = 1;
const rpc = async (m, p) => {
  const r = await fetch(MCP, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: id++, method: m, params: p }), signal: AbortSignal.timeout(60000) });
  return parse(await r.text());
};
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'ev', version: '1' } });
const call = async (n, args) => {
  const res = await rpc('tools/call', { name: n, arguments: args });
  return (res?.result?.content ?? []).map((c) => c.text ?? '').join('\n');
};
const trace = await call('trace_origin_event', { originChainId: 11155111, txHash: originTx, rc: GUARD });
const m = trace?.match(/reactive tx (0x[0-9a-fA-F]{64}): block (\d+)/);

console.log('源事件 tx   :', originTx);
console.log('源块        :', a.originBlock.toString());
console.log('Reactive tx :', m ? m[1] : '（未取到）', m ? `block ${m[2]}` : '');
console.log('回调 tx     :', last.transactionHash);
console.log('gap         :', Number(a.gapBps) / 100, '%');
console.log('reactiveTs  :', a.reactiveTs.toString(), ' callbackTs:', a.callbackTs.toString());
console.log('延迟        :', Number(a.callbackTs) - Number(a.reactiveTs), '秒');
console.log('\ntrace 摘要:\n' + (trace ?? '').split('\n').slice(0, 6).join('\n'));
