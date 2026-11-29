// 修复：给目标链记录合约在 callback proxy 里充储备（depositTo，直转无效），
// 然后重新触发一次事件，看回调是否落地。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const RPC = 'https://ethereum-sepolia.publicnode.com';
const pub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const wal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });

const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const recorder = STATE['sepolia:LoopRecorder'];
const pairA = STATE['sepolia:HarnessPair'];

const abi = [
  {
    name: 'depositTo',
    type: 'function',
    stateMutability: 'payable',
    inputs: [{ name: 'recipient', type: 'address' }],
    outputs: [],
  },
];

console.log(`depositTo(${recorder}) …`);
const h1 = await wal.writeContract({
  address: PROXY,
  abi,
  functionName: 'depositTo',
  args: [recorder],
  value: parseEther('0.0005'),
});
const r1 = await pub.waitForTransactionReceipt({ hash: h1 });
console.log(`  tx ${h1}  status ${r1.status}`);

const hash = await wal.writeContract({
  address: pairA,
  abi: art('HarnessPair').abi,
  functionName: 'swap0for1',
  args: [50_000n * 10n ** 6n],
});
const rc = await pub.waitForTransactionReceipt({ hash });
console.log(`触发 swap tx ${hash}  block ${rc.blockNumber}  status ${rc.status}`);

const count = async () =>
  Number(await pub.readContract({ address: recorder, abi: art('LoopRecorder').abi, functionName: 'count' }));
console.log(`当前样本 ${await count()}，轮询中（最长 8 分钟）…`);

const start = Date.now();
while (Date.now() - start < 480_000) {
  await new Promise((r) => setTimeout(r, 15000));
  const c = await count();
  console.log(`  +${String(Math.round((Date.now() - start) / 1000)).padStart(3)}s  样本 ${c}`);
  if (c > 0) {
    const s = await pub.readContract({
      address: recorder,
      abi: art('LoopRecorder').abi,
      functionName: 'samples',
      args: [BigInt(c - 1)],
    });
    console.log(`\n✅ 回调落地！`);
    console.log(`  originBlock ${s[0]}  originTx 0x${BigInt(s[1]).toString(16)}`);
    console.log(`  reactiveTs ${s[2]}  callbackTs ${s[4]}  gap ${s[3]}bps`);
    console.log(`  环路延迟（reactive→callback）= ${Number(s[4]) - Number(s[2])} 秒`);
    break;
  }
}
