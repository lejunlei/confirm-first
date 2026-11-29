// 演示「稳一手」的核心差别：同样大的缺口，
//   闪一下就没 → CandidateExpired（护栏拒绝执行）
//   撑过 confirmBlocks → Fired（护栏执行）
// Sepolia 上的 swap 几乎免费；每次触发 react() 花 0.016 lREACT。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';
import { ensureReady } from '../src/testnet/ensure-ready.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const GUARD = STATE['lasna:WindowGuard'];
const pairA = STATE['sepolia:HarnessPair'];
const pairB = STATE['sepolia:HarnessPair#2'];
const mUSDC = STATE['sepolia:MockERC20'];
const mWETH = STATE['sepolia:MockERC20#2'];
const REC = STATE['sepolia:LoopRecorderLite'];

const SEP = 'https://ethereum-sepolia.publicnode.com';
const sep = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
const sepW = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });
const lasna = defineChain({
  id: 5318007, name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const guardAbi = art('WindowGuard').abi;
const counters = async () => ({
  candidates: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'candidateCount' })),
  expired: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'expiredCount' })),
  fired: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'firedCount' })),
});

const reservesOf = async (pair) =>
  await sep.readContract({ address: pair, abi: art('HarnessPair').abi, functionName: 'getReserves' });

const gapNow = async () => {
  const [a0, a1] = await reservesOf(pairA);
  const [b0, b1] = await reservesOf(pairB);
  const pa = (a0 * 10n ** 18n) / a1; // USDC(6)/WETH(18)，同比例比较即可
  const pb = (b0 * 10n ** 18n) / b1;
  const big = pa > pb ? pa : pb;
  const small = pa > pb ? pb : pa;
  return { bps: Number(((big - small) * 10000n) / small), aHigher: pa > pb, pa, pb };
};

const sqrt = (x) => {
  if (x < 2n) return x;
  let z = x, y = (x + 1n) / 2n;
  while (y < z) { z = y; y = (x / y + y) / 2n; }
  return z;
};

/** 把价差调到 targetBps（通过往 pairA 单边 swap） */
async function setGap(targetBps) {
  const g = await gapNow();
  const [a0, a1] = await reservesOf(pairA);
  const [b0, b1] = await reservesOf(pairB);
  const pb = (b0 * 10n ** 18n) / b1;
  const targetPriceA = g.aHigher
    ? (pb * (10000n + BigInt(targetBps))) / 10000n
    : (pb * (10000n - BigInt(targetBps))) / 10000n;

  // 目标价对应的 pairA 储备：r1' = sqrt(k * 1e18 / p)，r0' = k / r1'
  const k = a0 * a1;
  const r1New = sqrt((k * 10n ** 18n) / targetPriceA);
  if (r1New > a1) {
    const dw = r1New - a1; // 需要注入 WETH
    const h = await sepW.writeContract({ address: pairA, abi: art('HarnessPair').abi, functionName: 'swap1for0', args: [dw], gas: 400_000n });
    const r = await sep.waitForTransactionReceipt({ hash: h });
    return { dir: 'in WETH', amount: dw, hash: h, block: Number(r.blockNumber) };
  }
  const dw = a1 - r1New; // 需要抽走 WETH（注入 USDC）
  const du = (k / (a1 - dw)) >= a0 ? 0n : a0 - k / (a1 - dw);
  void du;
  // 用 USD C 换 WETH：swap0for1 需要金额，按恒定乘积反推
  const needOut = dw;
  const amountIn = (a0 * needOut * 1000n) / ((a1 - needOut) * 997n) + 1n;
  const h = await sepW.writeContract({ address: pairA, abi: art('HarnessPair').abi, functionName: 'swap0for1', args: [amountIn], gas: 400_000n });
  const r = await sep.waitForTransactionReceipt({ hash: h });
  return { dir: 'in USDC', amount: amountIn, hash: h, block: Number(r.blockNumber) };
}

console.log(`护栏 ${GUARD}`);
await ensureReady({ account, guard: GUARD, pairA, pairB, pairAbi: art('HarnessPair').abi, recorder: REC, minReserves: 0.06 });

const step = async (label, fn) => {
  const before = await counters();
  const r = await fn();
  await new Promise((res) => setTimeout(res, 28000)); // 等 Reactive 处理
  const after = await counters();
  const g = await gapNow();
  console.log(
    `\n${label}\n  swap ${r.dir} ${r.amount} → 块 ${r.block}  tx ${r.hash.slice(0, 12)}…\n` +
      `  gap 现在 ${g.bps}bps\n` +
      `  候选 ${before.candidates}→${after.candidates}  过期 ${before.expired}→${after.expired}  开火 ${before.fired}→${after.fired}`
  );
  return after;
};

// ① 造一个「闪一下」的缺口：先拉开到 300bps，随后立刻抹平到 10bps
console.log('\n===== 场景 A：闪一下就消失的假信号 =====');
await step('A1 拉开缺口到 300bps（候选应该开启）', () => setGap(300));
await step('A2 立刻抹平到 10bps（候选应该作废，不开火）', () => setGap(10));

// ② 造一个「撑得住」的缺口：拉开到 200bps，然后连续两轮维持
console.log('\n===== 场景 B：撑得住的真信号 =====');
await step('B1 拉开缺口到 200bps（候选开启）', () => setGap(200));
await step('B2 维持 220bps（应该持续、还不开火）', () => setGap(220));
await step('B3 维持 240bps（活满 confirmBlocks，应该开火）', () => setGap(240));

console.log('\n===== 最终计数器 =====');
console.log(await counters());
