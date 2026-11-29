// 防穿针原理的现场验证（Base Sepolia，200ms 块）
// A 组「穿针」：缺口拉起来后，下一笔立刻抹平（撑不过 2 个块）→ 护栏应判定作废
// B 组「真跌」：缺口连续维持 ≥2 个块 → 护栏应执行
// 同时统计：如果换成「看到就开枪」的 naive 版本，会开几次枪
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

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
const counters = async () => ({
  c: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'candidateCount' })),
  e: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'expiredCount' })),
  f: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'firedCount' })),
});
const pairAbi = art('HarnessPair').abi;
const gapNow = async () => {
  const [a0, a1] = await bsPub.readContract({ address: pairA, abi: pairAbi, functionName: 'getReserves' });
  const [b0, b1] = await bsPub.readContract({ address: pairB, abi: pairAbi, functionName: 'getReserves' });
  const pa = (a0 * 10n ** 18n) / a1;
  const pb = (b0 * 10n ** 18n) / b1;
  const big = pa > pb ? pa : pb, small = pa > pb ? pb : pa;
  return Number(((big - small) * 10000n) / small);
};
const swap = async (pair, useA, amt) => {
  const hash = useA
    ? await bsWal.writeContract({ address: pair, abi: pairAbi, functionName: 'swap0for1', args: [amt], gas: 300_000n })
    : await bsWal.writeContract({ address: pair, abi: pairAbi, functionName: 'swap1for0', args: [amt], gas: 300_000n });
  const rc = await bsPub.waitForTransactionReceipt({ hash });
  return Number(rc.blockNumber);
};

console.log(`护栏 ${GUARD}（Base Sepolia，200ms 块，confirm=2 块 ≈ 0.4s）`);
console.log(`起始 gap ${(await gapNow() / 100).toFixed(2)}%  计数 ${JSON.stringify(await counters())}\n`);

let naiveShots = 0;
const before = await counters();

console.log('=== A 组：穿针（拉起 → 立刻抹平，撑不过 2 块）===');
for (let i = 0; i < WICKS; i++) {
  const c0 = await counters();
  const b1 = await swap(pairA, true, 200_000n * 10n ** 6n); // 拉起缺口
  naiveShots += 1; // naive 会在这一笔就开枪
  const gapHigh = await gapNow();
  const b2 = await swap(pairA, false, 200_000n * 10n ** 6n); // 同一/下一块立刻抹平
  const gapLow = await gapNow();
  await new Promise((r) => setTimeout(r, 4000));
  const c1 = await counters();
  console.log(
    `穿针#${i + 1}: 块 ${b1}→${b2}  gap ${(gapHigh / 100).toFixed(2)}%→${(gapLow / 100).toFixed(2)}%  ` +
      `候选 ${c0.c}→${c1.c}  作废 ${c0.e}→${c1.e}  开火 ${c0.f}→${c1.f}`
  );
}

console.log('\n=== B 组：真跌（缺口维持 ≥2 个块）===');
for (let i = 0; i < REALS; i++) {
  const c0 = await counters();
  const blocks = [];
  for (let k = 0; k < 4; k++) {
    blocks.push(await swap(pairA, true, 60_000n * 10n ** 6n));
    naiveShots += 1;
    await new Promise((r) => setTimeout(r, 350));
  }
  await new Promise((r) => setTimeout(r, 4000));
  const c1 = await counters();
  console.log(
    `真跌#${i + 1}: 块 ${blocks.join('→')}  gap ${(await gapNow() / 100).toFixed(2)}%  ` +
      `候选 ${c0.c}→${c1.c}  作废 ${c0.e}→${c1.e}  开火 ${c0.f}→${c1.f}`
  );
}

// 把缺口复位，方便下次演示
await swap(pairA, false, 200_000n * 10n ** 6n);
await new Promise((r) => setTimeout(r, 3000));
const after = await counters();

console.log('\n================ 对照结果 ================');
console.log(`护栏：候选 ${before.c}→${after.c}（+${after.c - before.c}）  作废 ${before.e}→${after.e}（+${after.e - before.e}）  开火 ${before.f}→${after.f}（+${after.f - before.f}）`);
console.log(`naive（看到就开枪）：本可以开 ${naiveShots} 次`);
console.log(`→ 护栏只开 ${after.f - before.f} 次，挡掉 ${after.e - before.e} 次`);
console.log(`→ 如果 naive 每次都开，其中 ${after.e - before.e} 次会打在已经消失的缺口上`);
