// 给 WindowGuard 注入储备（depositTo），并读三本账确认。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const AMT = process.argv.find((a) => a.startsWith('--amt='))?.split('=')[1] ?? '0.10';
const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuard'];

const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const pub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const S = '0x8888888888888888888888888888888888888888';
const abi = [
  { name: 'debt', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] },
];
const read = async (f) => Number(await pub.readContract({ address: S, abi, functionName: f, args: [GUARD] })) / 1e18;

console.log(`护栏 ${GUARD}`);
console.log(`前：debt ${(await read('debt')).toExponential(2)}  reserves ${(await read('reserves')).toExponential(2)}  余额 ${(Number(await pub.getBalance({ address: GUARD })) / 1e18).toFixed(6)}`);

const h = await wal.writeContract({
  address: S,
  abi,
  functionName: 'depositTo',
  args: [GUARD],
  value: parseEther(AMT),
  gasPrice: 110_000_000_000n,
  gas: 90_000n,
});
await pub.waitForTransactionReceipt({ hash: h });
console.log(`depositTo ${AMT}  tx ${h}`);
console.log(`后：debt ${(await read('debt')).toExponential(2)}  reserves ${(await read('reserves')).toFixed(6)}`);
console.log(`签名地址剩余 ${(Number(await pub.getBalance({ address: account.address })) / 1e18).toFixed(6)} lREACT`);
