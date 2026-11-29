// 一条命令跑完整演示：稳定 → 穿针×N → 真跌×M → 复位，每阶段自动补储备，最后出报告
// 用法：node scripts/92-demo.mjs --wicks=2 --reals=2
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';
import { ensureFunded } from '../src/testnet/ensure-ready.mjs';

const WICKS = Number(process.argv.find((a) => a.startsWith('--wicks='))?.split('=')[1] ?? 2);
const REALS = Number(process.argv.find((a) => a.startsWith('--reals='))?.split('=')[1] ?? 2);

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const GUARD = STATE['lasna:GuardBase'];
const REC = STATE['base:LoopRecorder'];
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
  candidates: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'candidateCount' })),
  expired: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'expiredCount' })),
  fired: Number(await lasPub.readContract({ address: GUARD, abi: guardAbi, functionName: 'firedCount' })),
});

const sqrt = (x) => { if (x < 2n) return x; let z = x, y = (x + 1n) / 2n; while (y < z) { z = y; y = (x / y + y) / 2n; } return z; };
const reserves = async () => {
  const [a0, a1] = await bsPub.readContract({ address: pairA, abi: pairAbi, functionName: 'getReserves' });
  const [b0, b1] = await bsPub.readContract({ address: pairB, abi: pairAbi, functionName: 'getReserves' });
  return { a0, a1, b0, b1 };
};
const gapBps = async () => {
  const { a0, a1, b0, b1 } = await reserves();
  const pa = (a0 * 10n ** 18n) / a1, pb = (b0 * 10n ** 18n) / b1;
  const big = pa > pb ? pa : pb, small = pa > pb ? pb : pa;
  return Number(((big - small) * 10000n) / small);
};
const send = async (fn, label) => {
  const hash = await fn();
  const rc = await bsPub.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`${label} 失败 tx ${hash}`);
  return { hash, block: Number(rc.blockNumber) };
};
async function setGap(targetBps) {
  const { a0, a1, b0, b1 } = await reserves();
  const pa = (a0 * 10n ** 18n) / a1, pb = (b0 * 10n ** 18n) / b1;
  const aHigher = pa > pb;
  const targetPriceA = aHigher ? (pb * (10000n + BigInt(targetBps))) / 10000n : (pb * (10000n - BigInt(targetBps))) / 10000n;
  const k = a0 * a1;
  const r1New = sqrt((k * 10n ** 18n) / targetPriceA);
  if (r1New > a1) return send(() => bsWal.writeContract({ address: pairA, abi: pairAbi, functionName: 'swap1for0', args: [r1New - a1], gas: 400_000n }), 'setGap');
  const needOut = a1 - r1New;
  const amountIn = (a0 * needOut * 1000n) / ((a1 - needOut) * 997n) + 1n;
  return send(() => bsWal.writeContract({ address: pairA, abi: pairAbi, functionName: 'swap0for1', args: [amountIn], gas: 400_000n }), 'setGap');
}
const fundFor = async (events) => ensureFunded({ account, guard: GUARD, minReserves: +(0.016 * (events + 6)).toFixed(3), log: () => {} });

console.log(`护栏 ${GUARD}（Base Sepolia / confirm=2 块 ≈ 0.4s）`);
await fundFor(WICKS * 2);
await setGap(5);
await new Promise((r) => setTimeout(r, 5000));
const start = await counters();
console.log(`起始 gap ${(await gapBps() / 100).toFixed(2)}%  计数 ${JSON.stringify(start)}\n`);

const rows = [];
let naiveShots = 0;

for (let i = 0; i < WICKS; i++) {
  await fundFor(2);
  const c0 = await counters();
  const open = await setGap(400); naiveShots++;
  const gHigh = await gapBps();
  const close = await setGap(5);
  const gLow = await gapBps();
  await new Promise((r) => setTimeout(r, 6000));
  const c1 = await counters();
  rows.push({ kind: 'wick', i: i + 1, blocks: [open.block, close.block], gapHigh: gHigh, gapLow: gLow, before: c0, after: c1, txs: [open.hash, close.hash] });
  console.log(`穿针#${i + 1}: 块 ${open.block}→${close.block}  ${(gHigh / 100).toFixed(2)}%→${(gLow / 100).toFixed(2)}%  候选+${c1.candidates - c0.candidates} 作废+${c1.expired - c0.expired} 开火+${c1.fired - c0.fired}`);
}

for (let i = 0; i < REALS; i++) {
  await fundFor(3);
  const c0 = await counters();
  const blocks = [];
  blocks.push((await setGap(400)).block); naiveShots++;
  await new Promise((r) => setTimeout(r, 400));
  blocks.push((await setGap(420)).block); naiveShots++;
  await new Promise((r) => setTimeout(r, 400));
  blocks.push((await setGap(440)).block); naiveShots++;
  await new Promise((r) => setTimeout(r, 6000));
  const c1 = await counters();
  rows.push({ kind: 'real', i: i + 1, blocks, gapHigh: await gapBps(), before: c0, after: c1 });
  console.log(`真跌#${i + 1}: 块 ${blocks.join('→')}  候选+${c1.candidates - c0.candidates} 作废+${c1.expired - c0.expired} 开火+${c1.fired - c0.fired}`);
}

await fundFor(1);
await setGap(5);
await new Promise((r) => setTimeout(r, 5000));
const end = await counters();

const report = {
  at: new Date().toISOString(),
  guard: GUARD,
  recorder: REC,
  chain: { origin: 'Base Sepolia (84532, 200ms blocks)', reactive: 'Lasna (5318007)' },
  params: { confirmBlocks: 2, confirmSeconds: 0.4 },
  naiveShots,
  totals: {
    candidates: end.candidates - start.candidates,
    expired: end.expired - start.expired,
    fired: end.fired - start.fired,
  },
  rows,
};
mkdirSync(path.join(ROOT, 'demo'), { recursive: true });
writeFileSync(path.join(ROOT, 'demo', 'ab-report.json'), JSON.stringify(report, null, 2));

console.log('\n================ 结论 ================');
console.log(`穿针 ${WICKS} 次 → 挡掉 ${end.expired - start.expired} 次，开火 ${rows.filter((r) => r.kind === 'real').reduce((s, r) => s + (r.after.fired - r.before.fired), 0)} 次（仅真跌）`);
console.log(`naive 若每次都开枪：${naiveShots} 次；护栏实际：${end.fired - start.fired} 次`);
console.log(`报告写入 demo/ab-report.json`);
