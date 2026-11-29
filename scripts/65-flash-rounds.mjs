// 连续制造 N 个「闪一下」的假信号：拉开到 >threshold，下一块立刻抹平。
// 每个循环 2 笔 Sepolia swap（几乎免费），触发 2 次 react（约 0.032 lREACT）。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';
import { ensureReady } from '../src/testnet/ensure-ready.mjs';

const ROUNDS = Number(process.argv.find((a) => a.startsWith('--rounds='))?.split('=')[1] ?? 2);
const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));
const GUARD = STATE['lasna:WindowGuard'];
const pairA = STATE['sepolia:HarnessPair'];
const pairB = STATE['sepolia:HarnessPair#2'];
const REC = STATE['sepolia:LoopRecorderLite'];

const SEP = 'https://ethereum-sepolia.publicnode.com';
const sep = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
const sepW = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const guardAbi = art('WindowGuard').abi;
const counters = async () => ({
  c: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'candidateCount' })),
  e: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'expiredCount' })),
  f: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'firedCount' })),
});
const reservesOf = async (p) => sep.readContract({ address: p, abi: art('HarnessPair').abi, functionName: 'getReserves' });
const sqrt = (x) => { if (x < 2n) return x; let z = x, y = (x + 1n) / 2n; while (y < z) { z = y; y = (x / y + y) / 2n; } return z; };

async function setGap(targetBps) {
  const [a0, a1] = await reservesOf(pairA);
  const [b0, b1] = await reservesOf(pairB);
  const pa = (a0 * 10n ** 18n) / a1;
  const pb = (b0 * 10n ** 18n) / b1;
  const aHigher = pa > pb;
  const targetPriceA = aHigher ? (pb * (10000n + BigInt(targetBps))) / 10000n : (pb * (10000n - BigInt(targetBps))) / 10000n;
  const k = a0 * a1;
  const r1New = sqrt((k * 10n ** 18n) / targetPriceA);
  if (r1New > a1) {
    const dw = r1New - a1;
    const h = await sepW.writeContract({ address: pairA, abi: art('HarnessPair').abi, functionName: 'swap1for0', args: [dw], gas: 400_000n });
    await sep.waitForTransactionReceipt({ hash: h });
    return h;
  }
  const needOut = a1 - r1New;
  const amountIn = (a0 * needOut * 1000n) / ((a1 - needOut) * 997n) + 1n;
  const h = await sepW.writeContract({ address: pairA, abi: art('HarnessPair').abi, functionName: 'swap0for1', args: [amountIn], gas: 400_000n });
  await sep.waitForTransactionReceipt({ hash: h });
  return h;
}

await ensureReady({ account, guard: GUARD, pairA, pairB, pairAbi: art('HarnessPair').abi, recorder: REC, minReserves: 0.06 });
// 稳定化：先把缺口压到地板以下并等一拍，让上一轮残留的候选作废，避免新一轮一拉开就满足年龄条件
await setGap(10);
await new Promise((r) => setTimeout(r, 26000));
console.log('起始:', await counters());

for (let i = 0; i < ROUNDS; i++) {
  const before = await counters();
  await setGap(300);
  await new Promise((r) => setTimeout(r, 14000)); // 关键：只等约一个块，制造真正的"闪一下"
  await setGap(10);
  await new Promise((r) => setTimeout(r, 22000));
  const after = await counters();
  console.log(`第 ${i + 1} 轮：候选 ${before.c}→${after.c}  挡掉 ${before.e}→${after.e}  执行 ${before.f}→${after.f}`);
  if (after.f > before.f) console.log('  ⚠️ 这一轮误开火了（可能撑过了一个块），不算假信号');
}
console.log('最终:', await counters());
