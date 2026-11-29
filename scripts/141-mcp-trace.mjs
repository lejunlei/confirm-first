// 调 Reactive MCP 的 trace_origin_event，看那几次未投递的回调卡在哪
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const MCP = 'https://mcp.rnk.dev/mcp';
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardBuy'];
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

async function rpc(body, sessionId) {
  const res = await fetch(MCP, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(40000),
  });
  const sid = res.headers.get('mcp-session-id') ?? sessionId;
  const text = await res.text();
  // SSE: 取 data: 行
  const payloads = text
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  const raw = payloads.length ? payloads[payloads.length - 1] : text;
  try { return { json: JSON.parse(raw), sid, raw: text.slice(0, 200) }; }
  catch { return { json: null, sid, raw: text.slice(0, 300) }; }
}

const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'window-debug', version: '1.0' } } });
console.log('initialize:', init.json ? 'ok' : 'raw=' + init.raw);
const sid = init.sid;

const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, sid);
const tools = list.json?.result?.tools?.map((t) => t.name) ?? [];
console.log('工具:', tools.join(', ') || '(未取到)');

// 取一条未投递的请求，拿它的源 tx 去 trace
const evDef = gAbi.find((x) => x.type === 'event' && x.name === 'Fired');
const sig = `event Fired(${evDef.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
const headLas = Number(await las.getBlockNumber());
const fired = await las.getLogs({ address: G, event: parseAbiItem(sig), fromBlock: BigInt(headLas - 1200), toBlock: BigInt(headLas) });
const last = fired.at(-1);
console.log(`\n最近一次开火：Lasna ${last.blockNumber} 源块 ${last.args.originBlock} tx ${last.transactionHash}`);

if (tools.includes('trace_origin_event')) {
  const r = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'trace_origin_event', arguments: { txHash: last.transactionHash } } }, sid);
  console.log('trace 结果:', JSON.stringify(r.json?.result ?? r.json ?? r.raw).slice(0, 1200));
} else {
  console.log('MCP 上没有 trace_origin_event，改用 get_rc_health');
}
