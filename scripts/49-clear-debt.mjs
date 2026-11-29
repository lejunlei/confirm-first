// 清欠：RC 现在欠 0.0115 lREACT（会被拉黑），用签名地址剩余的 lREACT 补上。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const RC = STATE['lasna:WindowWatcher'];
const SYSTEM = '0x8888888888888888888888888888888888888888';

const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const pub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const abi = [
  { name: 'debt', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] },
];
const read = async (f) => Number(await pub.readContract({ address: SYSTEM, abi, functionName: f, args: [RC] })) / 1e18;
console.log(`补前：debt ${(await read('debt')).toExponential(3)}   reserves ${(await read('reserves')).toExponential(3)}`);

const h = await wal.writeContract({
  address: SYSTEM,
  abi,
  functionName: 'depositTo',
  args: [RC],
  value: parseEther('0.0125'),
  gasPrice: 110_000_000_000n,
  gas: 90_000n,
});
await pub.waitForTransactionReceipt({ hash: h });
console.log(`depositTo 0.0125  tx ${h}`);
console.log(`补后：debt ${(await read('debt')).toExponential(3)}   reserves ${(await read('reserves')).toFixed(6)}`);
console.log(`签名地址剩余 ${(Number(await pub.getBalance({ address: account.address })) / 1e18).toFixed(6)} lREACT`);
