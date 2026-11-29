// 从护栏取回 → 再充进储备（跳过"签名余额不足"的循环）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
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
  const j = await r.json();
  return Number(BigInt(j.result)) / 1e18;
};

console.log(`起始：签名 ${(await bal(account.address)).toFixed(4)}  护栏 ${(await bal(G)).toFixed(4)}  储备 ${(await reserves()).toFixed(4)}`);

const hw = await wal.writeContract({ address: G, abi: gAbi, functionName: 'withdraw', args: [parseEther('0.3')], gasPrice: GP, gas: 60_000n });
const rcw = await pub.waitForTransactionReceipt({ hash: hw });
console.log(`withdraw 0.3：${rcw.status}  gasUsed ${rcw.gasUsed}  签名 ${(await bal(account.address)).toFixed(4)}`);

const hd = await wal.writeContract({
  address: SY,
  abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'r', type: 'address' }], outputs: [] }],
  functionName: 'depositTo', args: [G], value: parseEther('0.25'), gasPrice: GP, gas: 80_000n,
});
const rcd = await pub.waitForTransactionReceipt({ hash: hd });
console.log(`depositTo 0.25：${rcd.status}  gasUsed ${rcd.gasUsed}`);
console.log(`结束：签名 ${(await bal(account.account ?? account.address)).toFixed(4)}  护栏 ${(await bal(G)).toFixed(4)}  储备 ${(await reserves()).toFixed(4)}`);
