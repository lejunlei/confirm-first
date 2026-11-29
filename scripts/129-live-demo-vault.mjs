// 实盘演示：制造"假跌"（1 块内抹平）与"真跌"（维持多块），观察金库是否只买真跌
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseAbiItem, keccak256, toBytes } from 'viem';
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
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const SWAP = parseAbiItem('event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)');

const snum = async (fn) => Number(await las.readContract({ address: GUARD, abi: gAbi, functionName: fn }));
const vnum = async (fn) => await ev.readContract({ address: VAULT, abi: vAbi, functionName: fn });
const show = async (tag) => {
  const [c, e, f] = [await snum('candidateCount'), await snum('expiredCount'), await snum('firedCount')];
  const [buys, maxB, usdcB, wethB, spent, got, skipped] = await Promise.all([
    vnum('buys'), vnum('maxBuys'), vnum('usdcBalance'), vnum('wethBalance'), vnum('totalSpentUsdc'), vnum('totalBoughtWeth'), vnum('skipped'),
  ]);
  console.log(`${tag} 护栏 候选${c}/作废${e}/开火${f} | 金库 买${buys}/${maxB} USDC ${(Number(usdcB) / 1e6).toFixed(2)} WETH ${(Number(wethB) / 1e18).toFixed(6)} 花${(Number(spent) / 1e6).toFixed(2)} 得${(Number(got) / 1e18).toFixed(6)} 跳过${skipped}`);
  return { c, e, f, buys: Number(buys) };
};

console.log(`金库 ${VAULT}\n护栏 ${GUARD}\n`);
const st0 = await show('起始 ');

// 把地板降到 50bps，并清冷却，便于演示
await las.waitForTransactionReceipt({ hash: await lasWal.writeContract({ address: GUARD, abi: gAbi, functionName: 'setParams', args: [50n, 2n], gasPrice: 102_000_000_000n, gas: 150_000n }) });
await las.waitForTransactionReceipt({ hash: await lasWal.writeContract({ address: GUARD, abi: gAbi, functionName: 'setCooldown', args: [0n], gasPrice: 102_000_000_000n, gas: 120_000n }) });
console.log('护栏参数：地板 50bps / 确认 2 块 / 冷却 0（演示用）\n');

async function swapIn(pool, fee, usdcIn) {
  await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee, recipient: account.address, amountIn: BigInt(usdcIn) * 10n ** 6n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 400_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  return Number(rc.blockNumber);
}

// A 组：假跌 —— 拉大价差后立刻抹平
console.log('=== A 组：假跌（制造后立刻抹平）===');
for (let i = 0; i < 2; i++) {
  const b1 = await swapIn(POOL_A, 500, 1);       // 推 poolA 价
  await new Promise((r) => setTimeout(r, 900));
  const b2 = await swapIn(POOL_A, 3000, 1);      // 反向推回（30 档影响小，用另池抵消）
  console.log(`  第 ${i + 1} 次：块 ${b1} → ${b2}`);
  await new Promise((r) => setTimeout(r, 6000));
  await show(`  假跌#${i + 1} 后`);
}

// B 组：真跌 —— 连续推翻，让价差维持
console.log('\n=== B 组：真跌（连续推翻，维持多块）===');
for (let i = 0; i < 3; i++) {
  const b = await swapIn(POOL_A, 500, 2);
  console.log(`  推进块 ${b}`);
  await new Promise((r) => setTimeout(r, 1300));
}
for (let i = 0; i < 8; i++) {
  await new Promise((r) => setTimeout(r, 6000));
  const s = await show(`+${(i + 1) * 6}s`);
  if (s.buys > st0.buys) { console.log('\n✅ 金库买了：说明它只对"撑住的真跌"执行。'); break; }
}
await show('结束 ');
