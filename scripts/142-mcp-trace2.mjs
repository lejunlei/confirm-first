// 用 MCP 追投递：先看工具 schema，再 trace 我们最近一次 react 交易 + 查 RC 健康
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const MCP = 'https://mcp.rnk.dev/mcp';
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardBuy'];
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

let sid = null;
async function rpc(body) {
  const res = await fetch(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(sid ? { 'mcp-session-id': sid } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });
  sid = res.headers.get('mcp-session-id') ?? sid;
  const text = await res.text();
  const payloads = text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
  const raw = payloads.length ? payloads[payloads.length - 1] : text;
  try { return JSON.parse(raw); } catch { return { _raw: text.slice(0, 300) }; }
}

await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'window-debug', version: '1' } } });
const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
const tools = list.result?.tools ?? [];
for (const name of ['trace_reactive_tx', 'trace_origin_event', 'get_rc_health']) {
  const t = tools.find((x) => x.name === name);
  if (t) console.log(`${name} 入参:`, JSON.stringify(t.inputSchema?.properties ?? {}).slice(0, 300), '\n  必填:', JSON.stringify(t.inputSchema?.required ?? []));
}

const call = async (name, args) => {
  const r = await rpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } });
  const txt = r.result?.content?.[0]?.text ?? JSON.stringify(r).slice(0, 400);
  return txt;
};

const h = await call('get_rc_health', { rcAddress: G });
console.log('\n=== get_rc_health ===\n' + h.slice(0, 900));

// 最近一次 react 交易
const evDef = gAbi.find((x) => x.type === 'event' && x.name === 'Fired');
const sig = `event Fired(${evDef.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
const head = Number(await las.getBlockNumber());
const fired = await las.getLogs({ address: G, event: parseAbiItem(sig), fromBlock: BigInt(head - 1200), toBlock: BigInt(head) });
const lastTx = fired.at(-1)?.transactionHash;
console.log(`\n最近 react tx ${lastTx}`);

for (const args of [{ txHash: lastTx }, { chainId: 5318007, txHash: lastTx }, { reactiveTxHash: lastTx }]) {
  const out = await call('trace_reactive_tx', args);
  if (!out.includes('Input validation error')) { console.log('\n=== trace_reactive_tx ===\n' + out.slice(0, 1500)); break; }
  console.log('参数不匹配：', out.slice(0, 160));
}
