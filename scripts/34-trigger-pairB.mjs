// 给 pairB 打一笔 swap，让 RC 内部两个池子的储备都齐了，然后盯回调。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http } from 'viem';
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

const pairB = STATE['sepolia:HarnessPair#2'];
const recorder = STATE['sepolia:LoopRecorder'];
const mUSDC = STATE['sepolia:MockERC20'];

const bal = await pub.readContract({ address: mUSDC, abi: art('MockERC20').abi, functionName: 'balanceOf', args: [account.address] });
console.log(`pairB=${pairB}  剩余 mUSDC=${Number(bal) / 1e6}`);

const hash = await wal.writeContract({
  address: pairB,
  abi: art('HarnessPair').abi,
  functionName: 'swap0for1',
  args: [100_000n * 10n ** 6n],
});
const rc = await pub.waitForTransactionReceipt({ hash });
console.log(`pairB swap tx ${hash}  block ${rc.blockNumber}  status ${rc.status}`);

const count = async () =>
  Number(await pub.readContract({ address: recorder, abi: art('LoopRecorder').abi, functionName: 'count' }));

console.log(`\n当前样本数 ${await count()}，开始轮询（最长 8 分钟）…`);
const start = Date.now();
while (Date.now() - start < 480_000) {
  await new Promise((r) => setTimeout(r, 15000));
  const c = await count();
  const el = Math.round((Date.now() - start) / 1000);
  console.log(`  +${String(el).padStart(3)}s  样本 ${c}`);
  if (c > 0) {
    const s = await pub.readContract({
      address: recorder,
      abi: art('LoopRecorder').abi,
      functionName: 'samples',
      args: [BigInt(c - 1)],
    });
    console.log(`\n✅ 回调落地：originBlock=${s[0]} originTx=${s[1]} reactiveTs=${s[2]} gapBps=${s[3]} callbackTs=${s[4]}`);
    console.log(`环路延迟（reactive→callback）= ${Number(s[4]) - Number(s[2])} 秒`);
    break;
  }
}
