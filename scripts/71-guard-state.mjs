// 用裸 eth_call 读护栏状态（结构体 getter 用 viem 解不稳）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { keccak256, toBytes } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = process.argv[2] ?? STATE['lasna:WindowGuardV3'];
const LAS = 'https://lasna-rpc.rnk.dev/';
const SYSTEM = '0x8888888888888888888888888888888888888888';
const sel = (s) => keccak256(toBytes(s)).slice(0, 10);

const call = async (to, sig, arg) => {
  let data = sel(sig);
  if (arg) data += arg.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const r = await fetch(LAS, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json();
  if (j.error) return { err: j.error.message };
  return { words: (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w)) };
};

console.log(`护栏 ${GUARD}`);
for (const f of ['poolA()', 'poolB()']) {
  const r = await call(GUARD, f);
  if (r.err) { console.log(`  ${f} 错误: ${r.err}`); continue; }
  console.log(`  ${f}  addr=${'0x' + r.words[0].toString(16).padStart(40, '0')}  value=${r.words[1]}  seen=${r.words[2]}`);
}
for (const f of ['candidateCount()', 'expiredCount()', 'firedCount()', 'minGapBps()', 'confirmBlocks()']) {
  const r = await call(GUARD, f);
  console.log(`  ${f} = ${r.err ? 'err' : r.words[0]}`);
}
for (const f of ['debt(address)', 'reserves(address)']) {
  const r = await call(SYSTEM, f, GUARD);
  console.log(`  SYSTEM.${f} = ${r.err ? 'err' : (Number(r.words[0]) / 1e18).toExponential(3)}`);
}
