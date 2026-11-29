// 用 MCP 的三个关键工具定位"事件为什么没被投递"：
//   list_subscriptions  看订阅是否真的生效
//   get_rc_health       看合约是否被拉黑/欠费/无储备
//   trace_origin_event  追那笔 Sepolia swap 是否被网络摄入
const MCP = 'https://mcp.rnk.dev/mcp';
const RC = '0xad550613d07d3fbc459c7ef47cd5dd4d4e95b2f2';
const ORIGIN_TX = '0xfe7859a4be06d6f83901a82b538a3d37431362ee3fc94f8bb2ec0bd6e0a5869d';
const ORIGIN_CHAIN = 11155111;

function parse(t) {
  const l = t.split('\n').find((x) => x.startsWith('data: '));
  if (!l) return null;
  try {
    return JSON.parse(l.slice(6));
  } catch {
    return null;
  }
}
let id = 1;
async function rpc(method, params) {
  const r = await fetch(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }),
    signal: AbortSignal.timeout(60000),
  });
  return parse(await r.text());
}
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'window-probe', version: '1' } });

async function call(name, args) {
  const res = await rpc('tools/call', { name, arguments: args });
  if (res?.error) return `[错误] ${JSON.stringify(res.error).slice(0, 300)}`;
  return (res?.result?.content ?? []).map((c) => c.text ?? '').join('\n');
}

for (const [label, name, args] of [
  ['订阅列表', 'list_subscriptions', { rc: RC }],
  ['合约健康', 'get_rc_health', { rc: RC }],
  ['事件追踪', 'trace_origin_event', { originChainId: ORIGIN_CHAIN, txHash: ORIGIN_TX, rc: RC }],
]) {
  const out = await call(name, args);
  console.log(`\n===== ${label} (${name}) =====`);
  console.log(out.slice(0, 3500));
}
