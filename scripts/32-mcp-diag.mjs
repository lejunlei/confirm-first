// 用官方 Reactive MCP 诊断：网络摄入状态 + 我们的 RC 健康度。
const MCP = 'https://mcp.rnk.dev/mcp';
const RC = process.argv[2] ?? '0xad550613d07d3fbc459c7ef47cd5dd4d4e95b2f2';

function parse(text) {
  // 响应是 SSE：event: message\ndata: {...}
  const line = text.split('\n').find((l) => l.startsWith('data: '));
  if (!line) return null;
  try {
    return JSON.parse(line.slice(6));
  } catch {
    return null;
  }
}

async function rpc(method, params, id) {
  const r = await fetch(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    signal: AbortSignal.timeout(40000),
  });
  const t = await r.text();
  return parse(t);
}

let id = 1;
const init = await rpc('initialize', {
  protocolVersion: '2024-11-05',
  capabilities: {},
  clientInfo: { name: 'window-probe', version: '1' },
}, id++);
if (!init) throw new Error('initialize 失败');
console.log('MCP 已连接:', init.result?.serverInfo?.name, init.result?.serverInfo?.version);

const tools = await rpc('tools/list', {}, id++);
const names = (tools?.result?.tools ?? []).map((t) => t.name);
console.log('可用工具:', names.join(', '), '\n');

async function call(name, args = {}) {
  const res = await rpc('tools/call', { name, arguments: args }, id++);
  if (res?.error) {
    console.log(`[${name}] 错误: ${JSON.stringify(res.error).slice(0, 200)}`);
    return null;
  }
  const content = res?.result?.content ?? [];
  const text = content.map((c) => c.text ?? '').join('\n');
  return text;
}

if (names.includes('get_network_info')) {
  const info = await call('get_network_info', {});
  console.log('=== get_network_info ===');
  console.log(info?.slice(0, 4000));
}

if (names.includes('get_rc_health')) {
  const health = await call('get_rc_health', { address: RC });
  console.log('\n=== get_rc_health(' + RC + ') ===');
  console.log(health?.slice(0, 4000));
}
