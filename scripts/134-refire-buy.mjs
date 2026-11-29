// 重开火：取 USDC → 拉开间隔打 3 笔 → 等候选撑满 2 块 → 看回调是否到达金库
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardBuy'];
const VAULT = STATE['sepolia:AutoBuyVault'];
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const vAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;

const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });

const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const snum = async (fn) => Number(await las.readContract({ address: GUARD, abi: gAbi, functionName: fn }));
const vnum = async (fn) => await ev.readContract({ address: VAULT, abi: vAbi, functionName: fn });
const show = async (tag) => {
  const [c, e, f] = [await snum('candidateCount'), await snum('expiredCount'), await snum('firedCount')];
  const [buys, usdcB, wethB, skipped, avg] = await Promise.all([vnum('buys'), vnum('usdcBalance'), vnum('wethBalance'), vnum('skipped'), vnum('avgPriceE18')]);
  console.log(`${tag} 候选${c}/作废${e}/开火${f} | 买${buys} USDC ${(Number(usdcB) / 1e6).toFixed(2)} WETH ${(Number(wethB) / 1e18).toFixed(8)} 均价 ${Number(avg) ? (Number(avg) / 1e18).toFixed(0) : '—'} 跳过${skipped}`);
  return { c, e, f, buys: Number(buys) };
};

// 取 1.5 USDC 出来做行情
const hw = await evWal.writeContract({ address: VAULT, abi: vAbi, functionName: 'withdrawUSDC', args: [1_500_000n], gas: 200_000n });
console.log('取 USDC:', (await ev.waitForTransactionReceipt({ hash: hw })).status);
await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });

const st = await show('起始');
async function swap(fee, usd) {
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee, recipient: account.address, amountIn: BigInt(Math.round(usd * 1e6)), amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 400_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  return { block: Number(rc.blockNumber), status: rc.status };
}

console.log('\n拉开 26s 间隔打 3 笔（保证每个候选能撑过 2 块）');
for (let i = 0; i < 3; i++) {
  const r = await swap(500, 0.35);
  console.log(`  #${i + 1} 块 ${r.block} ${r.status}`);
  await new Promise((res) => setTimeout(res, 26000));
  const s = await show(`  +${(i + 1) * 26}s`);
  if (s.buys > st.buys) { console.log('\n✅ 金库买入了'); break; }
}
await show('结束');
