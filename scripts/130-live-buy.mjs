// 实盘演示 v2：地板设到当前价差之下，触发一次完整流程，看金库是否真的买入
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const VAULT = STATE['sepolia:AutoBuyVault'];
const GUARD = STATE['lasna:WindowGuardThrottled'];
const vAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const snum = async (fn) => Number(await las.readContract({ address: GUARD, abi: gAbi, functionName: fn }));
const vnum = async (fn) => await ev.readContract({ address: VAULT, abi: vAbi, functionName: fn });
const show = async (tag) => {
  const [c, e, f] = [await snum('candidateCount'), await snum('expiredCount'), await snum('firedCount')];
  const [buys, maxB, usdcB, wethB, spent, got, skipped, avg] = await Promise.all([
    vnum('buys'), vnum('maxBuys'), vnum('usdcBalance'), vnum('wethBalance'), vnum('totalSpentUsdc'), vnum('totalBoughtWeth'), vnum('skipped'), vnum('avgPriceE18'),
  ]);
  console.log(`${tag} 护栏 候选${c}/作废${e}/开火${f} | 金库 买${buys}/${maxB} USDC ${(Number(usdcB) / 1e6).toFixed(2)} WETH ${(Number(wethB) / 1e18).toFixed(8)} 均价 ${Number(avg) ? (Number(avg) / 1e18).toFixed(0) : '—'} 跳过${skipped}`);
  return { c, e, f, buys: Number(buys) };
};

// 地板 30bps（低于当前 38bps），冷却 0，确认 2
await las.waitForTransactionReceipt({ hash: await lasWal.writeContract({ address: GUARD, abi: gAbi, functionName: 'setParams', args: [30n, 2n], gasPrice: 102_000_000_000n, gas: 150_000n }) });
await las.waitForTransactionReceipt({ hash: await lasWal.writeContract({ address: GUARD, abi: gAbi, functionName: 'setCooldown', args: [0n], gasPrice: 102_000_000_000n, gas: 120_000n }) });
console.log('护栏：地板 30bps / 确认 2 / 冷却 0\n');
const st0 = await show('起始 ');

const remaining = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
console.log(`签名剩余 USDC ${(Number(remaining) / 1e6).toFixed(2)}`);
if (Number(remaining) > 0) {
  await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });
}

async function swapOnce() {
  const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
  const amt = bal / 3n;
  if (amt < 1000n) return null;
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: amt, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 400_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  return Number(rc.blockNumber);
}

console.log('\n推进两笔真实成交（触发 候选→确认→开火→金库买入）');
for (let i = 0; i < 4; i++) {
  const b = await swapOnce();
  if (b == null) { console.log('  USDC 不够了'); break; }
  console.log(`  swap 块 ${b}`);
  await new Promise((r) => setTimeout(r, 14000));
  const s = await show(`  +${(i + 1) * 14}s`);
  if (s.buys > st0.buys) { console.log('\n✅ 金库买入了：整条链路 真实成交 → 判定 → 确认 → 回调 → 用你的 USDC 买 WETH 打通。'); break; }
}
await show('结束 ');
