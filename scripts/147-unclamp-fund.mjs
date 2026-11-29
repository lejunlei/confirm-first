// 解闸 → 补储备（先取回 lREACT 付 gas）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardBuy'];
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const GP = 102_000_000_000n;
const SY = '0x8888888888888888888888888888888888888888';

const bal = async (a) => Number(await pub.getBalance({ address: a })) / 1e18;
const reserves = async () => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: SY, data: keccak256(toBytes('reserves(address)')).slice(0, 10) + G.slice(2).padStart(64, '0') }, 'latest'] }) });
  return Number(BigInt((await r.json()).result)) / 1e18;
};
const tx = async (fn, args, gas) => {
  const h = await wal.writeContract({ address: G, abi: gAbi, functionName: fn, args, gasPrice: GP, gas });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log(`  ${fn}(${args.map(String).join(',')}): ${rc.status}  gasUsed ${rc.gasUsed}`);
  if (rc.status !== 'success') throw new Error(fn);
};

console.log(`起始：签名 ${(await bal(account.address)).toFixed(4)}  护栏 ${(await bal(G)).toFixed(4)}  储备 ${(await reserves()).toFixed(4)}`);
if ((await bal(account.address)) < 0.08) {
  await tx('withdraw', [parseEther('0.3')], 60_000n);
  console.log(`  取回后：签名 ${(await bal(account.address)).toFixed(4)}  护栏 ${(await bal(G)).toFixed(4)}`);
}
await tx('setMaxSelfFundTotal', [0n], 60_000n); // 0 = 不限制
await tx('selfFund', [], 200_000n);
console.log(`\n解闸后：储备 ${(await reserves()).toFixed(4)}  护栏余额 ${(await bal(G)).toFixed(4)}  预算上限 ${await pub.readContract({ address: G, abi: gAbi, functionName: 'maxSelfFundTotal' })}`);
console.log(`还能撑 ${Math.floor((await reserves()) / 0.046)} 次开火`);
