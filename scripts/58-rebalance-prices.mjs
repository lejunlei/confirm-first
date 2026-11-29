// 价格复位：把 pairA 的价格往 pairB 推回去，让价差落在可信区间（默认 150bps）。
// Sepolia 的 swap 几乎免费；只有触发的 react() 花 0.016 lREACT。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const TARGET_BPS = BigInt(process.argv.find((a) => a.startsWith('--target='))?.split('=')[1] ?? 150);
const DRY = process.argv.includes('--dry');

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const SEP = 'https://ethereum-sepolia.publicnode.com';
const pub = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
const wal = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });

const pairA = STATE['sepolia:HarnessPair'];
const pairB = STATE['sepolia:HarnessPair#2'];
const mUSDC = STATE['sepolia:MockERC20'];
const mWETH = STATE['sepolia:MockERC20#2'];

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const call = async (to, data) => {
  const r = await fetch(SEP, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};

const reserves = async (pair) => {
  const [r0, r1] = await call(pair, sel('getReserves()'));
  return { r0, r1, price: (r0 * 10n ** 18n) / r1 }; // USDC(6) per WETH(18) → 放大 1e18
};

const fmt = (p) => (Number(p) / 1e18).toFixed(2);
const gapBps = (pa, pb) => {
  const big = pa > pb ? pa : pb;
  const small = pa > pb ? pb : pa;
  return Number(((big - small) * 10000n) / small);
};

const a0 = await reserves(pairA);
const b0 = await reserves(pairB);
console.log(`pairA: ${Number(a0.r0) / 1e6} USDC / ${Number(a0.r1) / 1e18} WETH  价 ${fmt(a0.price)}`);
console.log(`pairB: ${Number(b0.r0) / 1e6} USDC / ${Number(b0.r1) / 1e18} WETH  价 ${fmt(b0.price)}`);
console.log(`当前价差 ${gapBps(a0.price, b0.price)} bps → 目标 ${TARGET_BPS} bps`);

// 解方程：往 pairA 注入 Δw WETH，使 (r0' / r1') 满足 target 关系
// k = r0 * r1；目标 price * 1e18 = r0'/r1' → r1' = sqrt(k / (target_price/1e18))
const targetPrice = a0.price > b0.price
  ? (b0.price * (10000n + TARGET_BPS)) / 10000n // A 更高 → 把 A 压到 B 上方 target
  : (b0.price * (10000n - TARGET_BPS)) / 10000n;
const k = a0.r0 * a0.r1;
// r1'_nat = sqrt(k * 1e18 / targetPrice)  —— 注意 price 已放大 1e18
const sqrt = (x) => {
  if (x < 2n) return x;
  let z = x, y = (x + 1n) / 2n;
  while (y < z) { z = y; y = (x / y + y) / 2n; }
  return z;
};
const r1New = sqrt((k * 10n ** 18n) / targetPrice);
const deltaW = r1New > a0.r1 ? r1New - a0.r1 : 0n;
const r0New = k / r1New;
console.log(`\n需要往 pairA 注入约 ${Number(deltaW) / 1e18} WETH（会换出 ${Number(a0.r0 - r0New) / 1e6} USDC）`);

const wethBal = await call(mWETH, sel('balanceOf(address)') + account.address.toLowerCase().replace(/^0x/, '').padStart(64, '0'));
console.log(`手上 mWETH ${Number(wethBal[0]) / 1e18}，够不够：${wethBal[0] >= deltaW ? '够' : '不够'}`);

if (DRY) process.exit(0);

if (deltaW === 0n) throw new Error('不需要调整');
const hash = await wal.writeContract({
  address: pairA,
  abi: art('HarnessPair').abi,
  functionName: 'swap1for0',
  args: [deltaW],
  gas: 300_000n,
});
const rc = await pub.waitForTransactionReceipt({ hash });
console.log(`swap 落块 ${rc.blockNumber}  tx ${hash}`);

await new Promise((r) => setTimeout(r, 3000));
const a1 = await reserves(pairA);
const b1 = await reserves(pairB);
console.log(`\n复位后：`);
console.log(`pairA 价 ${fmt(a1.price)}   pairB 价 ${fmt(b1.price)}`);
console.log(`价差 ${gapBps(a1.price, b1.price)} bps`);
