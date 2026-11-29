// 清债 + 按余额设预算闸 + 开机，并用真实成交验证
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardFinal'];
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const SYSTEM = '0x8888888888888888888888888888888888888888';

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const pad = (a) => a.slice(2).padStart(64, '0');
const num = async (fn) => Number(await pub.readContract({ address: GUARD, abi: gabi, functionName: fn }));

const guardBal = Number(await pub.getBalance({ address: GUARD })) / 1e18;
console.log(`最终版 ${GUARD}`);
console.log(`  自己余额 ${guardBal.toFixed(4)} lREACT（可取回：withdraw/withdrawAll）`);

const debtW = await raw(SYSTEM, sel('debt(address)') + pad(GUARD));
const debt = debtW ? Number(debtW[0]) / 1e18 : 0;
console.log(`  当前欠费 ${debt.toFixed(6)}`);

if (debt > 0) {
  const amount = parseEther((debt + 0.03).toFixed(6));
  const h = await wal.writeContract({
    address: SYSTEM, abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'r', type: 'address' }], outputs: [] }],
    functionName: 'depositTo', args: [GUARD], value: amount, gasPrice: 102_000_000_000n, gas: 90_000n,
  });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log(`  清债 ${rc.status}：注入 ${Number(amount) / 1e18} lREACT  tx ${h.slice(0, 14)}…`);
}

// 预算闸 = 余额的 95%，避免"闸比燃料小"这种自杀配置
const cap = parseEther((guardBal * 0.95).toFixed(4));
const hc = await wal.writeContract({ address: GUARD, abi: gabi, functionName: 'setMaxSelfFundTotal', args: [cap], gasPrice: 102_000_000_000n, gas: 120_000n });
await pub.waitForTransactionReceipt({ hash: hc });
console.log(`  预算闸设为 ${Number(cap) / 1e18} lREACT（余额的 95%）`);

const resW = await raw(SYSTEM, sel('reserves(address)') + pad(GUARD));
console.log(`  储备 ${resW ? (Number(resW[0]) / 1e18).toFixed(4) : '—'}  地板 ${await num('minGapBps')}bps  确认 ${await num('confirmBlocks')} 块`);
console.log(`  计数 候选 ${await num('candidateCount')} / 作废 ${await num('expiredCount')} / 开火 ${await num('firedCount')}  自补 ${await num('topUpCount')} 次`);
