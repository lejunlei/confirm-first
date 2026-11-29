// 用 withdraw 从合约取回一点，再清债、设闸、开机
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
const GP = 102_000_000_000n;

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const pad = (a) => a.slice(2).padStart(64, '0');
const bal = async (a) => Number(await pub.getBalance({ address: a })) / 1e18;

console.log(`签名 ${(await bal(account.address)).toFixed(4)}  合约 ${(await bal(GUARD)).toFixed(4)}`);

// 1) withdraw：从合约取回 0.15 到作者（= 签名的地址）
const h1 = await wal.writeContract({ address: GUARD, abi: gabi, functionName: 'withdraw', args: [parseEther('0.15')], gasPrice: GP, gas: 120_000n });
const r1 = await pub.waitForTransactionReceipt({ hash: h1 });
console.log(`withdraw(0.15) ${r1.status}  tx ${h1.slice(0, 14)}…`);
console.log(`  签名 ${(await bal(account.address)).toFixed(4)}  合约 ${(await bal(GUARD)).toFixed(4)}`);

// 2) 先设闸（避免闸比燃料小），再自补清债
const h2 = await wal.writeContract({ address: GUARD, abi: gabi, functionName: 'setMaxSelfFundTotal', args: [parseEther('2.8')], gasPrice: GP, gas: 120_000n });
await pub.waitForTransactionReceipt({ hash: h2 });
console.log(`预算闸设为 2.8  ${h2.slice(0, 14)}…`);

const h3 = await wal.writeContract({ address: GUARD, abi: gabi, functionName: 'selfFund', args: [], gasPrice: GP, gas: 200_000n });
const r3 = await pub.waitForTransactionReceipt({ hash: h3 });
console.log(`selfFund() ${r3.status}  tx ${h3.slice(0, 14)}…（用合约自己的余额清债 + 补储备）`);

const resW = await raw(SYSTEM, sel('reserves(address)') + pad(GUARD));
const debtW = await raw(SYSTEM, sel('debt(address)') + pad(GUARD));
const num = async (fn) => Number(await pub.readContract({ address: GUARD, abi: gabi, functionName: fn }));
console.log(`  储备 ${(Number(resW[0]) / 1e18).toFixed(4)}  欠费 ${(Number(debtW[0]) / 1e18).toFixed(6)}  自补 ${await num('topUpCount')} 次/${(await num('topUpTotal')) / 1e18}`);
console.log(`  合约余额 ${(await bal(GUARD)).toFixed(4)}  计数 候选 ${await num('candidateCount')} / 开火 ${await num('firedCount')}`);
