// 防穿针原理 v2：用「按目标缺口反解」的 swap 精确制造 穿针 / 真跌
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';
import { ensureFunded } from '../src/testnet/ensure-ready.mjs';

const WICKS = Number(process.argv.find((a) => a.startsWith('--wicks='))?.split('=')[1] ?? 3);
const REALS = Number(process.argv.find((a) => a.startsWith('--reals='))?.split('=')[1] ?? 2);

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const GUARD = STATE['lasna:GuardBase'];
const pairA = STATE['base:HarnessPair'];
const pairB = STATE['base:HarnessPair#2'];

const bs = defineChain({ id: 84532, name: 'Base Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia.base.org'] } } });
const lasna = defineChain({ id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const bsPub = createPublicClient({ chain: bs, transport: http('https://sepolia.base.org', { timeout: 30000 }) });
const bsWal = createWalletClient({ chain: bs, account, transport: http('https://sepolia.base.org', { timeout: 30000 }) });
const lasPub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const guardAbi = art('WindowGuard').abi;
const pairAbi = art('HarnessPair').abi;
const counters = async () => ({
  c: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'candidateCount' })),
  e: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'expiredCount' })),
  f: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'firedCount' })),
});
const sqrt = (x) => { if (x < 2n) return x; let z = x, y = (x + 1n) / 2n; while (y < z) { z = y; y = (x / y + y) / 2n; } return z; };

async function reserves() {
  const [a0, a1] = await bsPub.readContract({ address: pairA, abi: pairAbi, functionName: 'getReserves' });
  const [b0, b1] = await bsPub.readContract({ address: pairB, abi: pairAbi, functionName: 'getReserves' });
  return { a0, a1, b0, b1 };
}
async function gapBps() {
  const { a0, a1, b0, b1 } = await reserves();
  const pa = (a0 * 10n ** 18n) / a1, pb = (b0 * 10n ** 18n) / b1;
  const big = pa > pb ? pa : pb, small = pa > pb ? pb : pa;
  return Number(((big - small) * 10000n) / small);
}

/** 把 pairA 的价差调到 targetBps（相对 pairB），返回 tx 块号 */
async function setGap(targetBps) {
  const { a0, a1, b0, b1 } = await reserves();
  const pa = (a0 * 10n ** 18n) / a1, pb = (b0 * 10n ** 18n) / b1;
  const aHigher = pa > pb;
  const targetPriceA = aHigher ? (pb * (10000n + BigInt(targetBps))) / 10000n : (pb * (10000n - BigInt(targetBps))) / 10000n;
  const k = a0 * a1;
  const r1New = sqrt((k * 10n ** 18n) / targetPriceA);
  let hash;
  if (r1New > a1) {
    hash = await bsWal.writeContract({ address: pairA, abi: pairAbi, functionName: 'swap1for0', args: [r1New - a1], gas: 400_000n });
  } else {
    const needOut = a1 - r1New;
    const amountIn = (a0 * needOut * 1000n) / ((a1 - needOut) * 997n) + 1n;
    hash = await bsWal.writeContract({ address: pairA, abi: pairAbi, functionName: 'swap0for1', args: [amountIn], gas: 400_000n });
  }
  const rc = await bsPub.waitForTransactionReceipt({ hash });
  return Number(rc.blockNumber);
}

console.log(`护栏 ${GUARD}  起始 gap ${(await gapBps() / 100).toFixed(2)}%  计数 ${JSON.stringify(await counters())}\n`);
// 硬前置：欠费会被拉黑、react() 不再被调用（链上完全不报错）
await ensureFunded({ account, guard: GUARD, minReserves: 0.12 });
// 归零起手
await setGap(5);
await new Promise((r) => setTimeout(r, 5000));

const before = await counters();
let naiveShots = 0;

console.log('=== A 组：穿针（拉起后立刻抹平，撑不过 2 块 ≈ 0.4s）===');
for (let i = 0; i < WICKS; i++) {
  const c0 = await counters();
  const b1 = await setGap(400);       // 拉起
  naiveShots += 1;
  const gHigh = await gapBps();
  const b2 = await setGap(5);         // 立刻抹平
  const gLow = await gapBps();
  await new Promise((r) => setTimeout(r, 6000));
  const c1 = await counters();
  console.log(`穿针#${i + 1}: 块 ${b1}→${b2}  gap ${(gHigh / 100).toFixed(2)}%→${(gLow / 100).toFixed(2)}%  候选 ${c0.c}→${c1.c} 作废 ${c0.e}→${c1.e} 开火 ${c0.f}→${c1.f}`);
}

console.log('\n=== B 组：真跌（缺口维持 ≥2 块）===');
for (let i = 0; i < REALS; i++) {
  const c0 = await counters();
  const blocks = [];
  blocks.push(await setGap(400)); naiveShots += 1;
  await new Promise((r) => setTimeout(r, 400));
  blocks.push(await setGap(420)); naiveShots += 1;
  await new Promise((r) => setTimeout(r, 400));
  blocks.push(await setGap(440)); naiveShots += 1;
  await new Promise((r) => setTimeout(r, 6000));
  const c1 = await counters();
  console.log(`真跌#${i + 1}: 块 ${blocks.join('→')}  gap ${(await gapBps() / 100).toFixed(2)}%  候选 ${c0.c}→${c1.c} 作废 ${c0.e}→${c1.e} 开火 ${c0.f}→${c1.f}`);
}

await setGap(5);
await new Promise((r) => setTimeout(r, 4000));
const after = await counters();

console.log('\n================ 对照结果 ================');
console.log(`护栏：候选 +${after.c - before.c}  作废 +${after.e - before.e}  开火 +${after.f - before.f}`);
console.log(`naive（看到就开枪）：可以开 ${naiveShots} 次`);
console.log(`→ 护栏开火 ${after.f - before.f} 次，挡掉 ${after.e - before.e} 次穿针`);
