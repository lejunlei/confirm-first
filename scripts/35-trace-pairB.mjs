// 追 pairB 那笔 swap：找到 tx hash → MCP trace → 同时查 RC 与 recorder 的债务/储备。
import { keccak256, toBytes, encodeFunctionData, parseAbi } from 'viem';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const pairB = STATE['sepolia:HarnessPair#2'];
const recorder = STATE['sepolia:LoopRecorder'];
const RC = STATE['lasna:WindowWatcher'];

const SEP = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const post = async (url, method, params) => {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};

// 1) 最近的一笔 pairB Swap
const SWAP_V2 = keccak256(toBytes('Swap(address,uint256,uint256,uint256,uint256,address)'));
const headS = Number(BigInt(await post(SEP, 'eth_blockNumber', [])));
const logs = await post(SEP, 'eth_getLogs', [
  { address: pairB, topics: [SWAP_V2], fromBlock: '0x' + (headS - 1500).toString(16), toBlock: '0x' + headS.toString(16) },
]);
const last = logs.at(-1);
console.log(`pairB 最近 swap: ${last?.transactionHash}  block ${last ? Number(BigInt(last.blockNumber)) : '-'}`);

// 2) MCP 追踪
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
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'p', version: '1' } });
const call = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  if (res?.error) return `[err] ${JSON.stringify(res.error).slice(0, 200)}`;
  return (res?.result?.content ?? []).map((c) => c.text ?? '').join('\n');
};

if (last) {
  console.log('\n===== trace_origin_event =====');
  console.log((await call('trace_origin_event', { originChainId: 11155111, txHash: last.transactionHash, rc: RC })).slice(0, 2500));
}
console.log('\n===== get_rc_health =====');
console.log((await call('get_rc_health', { rc: RC })).slice(0, 1500));

// 3) 记录合约在目标链的债务/储备（callback proxy）
const abi = parseAbi(['function debts(address) view returns (uint256)', 'function reserves(address) view returns (uint256)']);
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
for (const fn of ['debts', 'reserves']) {
  try {
    const data = encodeFunctionData({ abi, functionName: fn, args: [recorder] });
    const r = await post(SEP, 'eth_call', [{ to: PROXY, data }, 'latest']);
    console.log(`  proxy.${fn}(recorder) = ${r === '0x' ? '空' : Number(BigInt(r)) / 1e18}`);
  } catch (e) {
    console.log(`  proxy.${fn} 查询失败: ${e.message.slice(0, 80)}`);
  }
}
const recBal = await post(SEP, 'eth_getBalance', [recorder, 'latest']);
console.log(`  recorder 余额 = ${Number(BigInt(recBal)) / 1e18} ETH`);
