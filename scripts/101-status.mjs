// 回来第一件事：查自给自足是否成立 + 回调绑定是否正确
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, keccak256, toBytes } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const NEW = STATE['lasna:WindowGuardSelfFund'];
const OLD = STATE['lasna:WindowGuardV3'];
const REC = STATE['sepolia:LoopRecorderV3'];
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const gabi = art('WindowGuardV3').abi;
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const pad = (a) => a.slice(2).padStart(64, '0');
const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const SYSTEM = '0x8888888888888888888888888888888888888888';

for (const [name, addr] of [['新版（自给自足）', NEW], ['旧版', OLD]]) {
  const [resW, debtW] = await Promise.all([raw(SYSTEM, sel('reserves(address)') + pad(addr)), raw(SYSTEM, sel('debt(address)') + pad(addr))]);
  const bal = Number(await las.getBalance({ address: addr })) / 1e18;
  const [cnt, tot, cands, exp, fired] = await Promise.all(['topUpCount', 'topUpTotal', 'candidateCount', 'expiredCount', 'firedCount'].map(async (fn) => {
    try { return Number(await las.readContract({ address: addr, abi: gabi, functionName: fn })); } catch { return NaN; }
  }));
  console.log(`${name}  ${addr}`);
  console.log(`  自己余额 ${bal.toFixed(4)}  储备 ${resW ? (Number(resW[0]) / 1e18).toFixed(4) : '—'}  欠费 ${debtW ? (Number(debtW[0]) / 1e18).toFixed(6) : '—'}`);
  console.log(`  自动补给 ${cnt} 次（累计 ${(tot / 1e18).toFixed(4)}）  计数 候选 ${cands} / 作废 ${exp} / 开火 ${fired}\n`);
}

const recAbi = art('LoopRecorderLite').abi;
const cbs = await ev.readContract({ address: REC, abi: recAbi, functionName: 'callbackSender' });
const count = Number(await ev.readContract({ address: REC, abi: recAbi, functionName: 'count' }));
console.log(`记录合约 ${REC}`);
console.log(`  callbackSender = ${cbs}`);
console.log(`  指向新版？${cbs.toLowerCase() === NEW.toLowerCase() ? '✅ 是' : '❌ 否（需要改）'}`);
console.log(`  已记录样本 ${count}`);
