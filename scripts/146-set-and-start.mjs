// 设可持续参数并开机（每步查回执，gas 一律给 12 万）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther } from 'viem';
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
const GAS = 120_000n;

const bal = async (a) => Number(await pub.getBalance({ address: a })) / 1e18;
const tx = async (fn, args, label) => {
  const h = await wal.writeContract({ address: G, abi: gAbi, functionName: fn, args, gasPrice: GP, gas: GAS });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
  if (rc.status !== 'success') throw new Error(label);
};

console.log(`签名 ${(await bal(account.address)).toFixed(4)}  护栏 ${(await bal(G)).toFixed(4)}`);
if ((await bal(account.address)) < 0.1) {
  await tx('withdraw', [parseEther('0.3')], 'withdraw 0.3');
  console.log(`  取回后 签名 ${(await bal(account.address)).toFixed(4)}  护栏 ${(await bal(G)).toFixed(4)}`);
}
await tx('setParams', [100n, 2n], 'setParams(地板 100bps / 确认 2)');
await tx('setCooldown', [600n], 'setCooldown(600 块)');
await tx('setFundCheckInterval', [0n], 'setFundCheckInterval(0)');
await tx('setActive', [true], 'setActive(true) 开机');

const r = async (f) => await pub.readContract({ address: G, abi: gAbi, functionName: f });
console.log(`\n参数：地板 ${await r('minGapBps')}bps  确认 ${await r('confirmBlocks')}  冷却 ${await r('cooldownBlocks')} 块`);
console.log(`余额：护栏 ${(await bal(G)).toFixed(4)}  签名 ${(await bal(account.address)).toFixed(4)}`);
console.log(`计数：候选 ${await r('candidateCount')} / 开火 ${await r('firedCount')}`);
