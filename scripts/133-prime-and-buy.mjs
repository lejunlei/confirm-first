// 喂饱两个池子并触发一次完整买入
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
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
  const [buys, usdcB, wethB, spent, got, skipped, avg] = await Promise.all([
    vnum('buys'), vnum('usdcBalance'), vnum('wethBalance'), vnum('totalSpentUsdc'), vnum('totalBoughtWeth'), vnum('skipped'), vnum('avgPriceE18'),
  ]);
  console.log(`${tag} 候选${c}/作废${e}/开火${f} | 买${buys} 金库USDC ${(Number(usdcB) / 1e6).toFixed(2)} WETH ${(Number(wethB) / 1e18).toFixed(8)} 均价 ${Number(avg) ? (Number(avg) / 1e18).toFixed(0) : '—'} 跳过${skipped}`);
  return { c, e, f, buys: Number(buys) };
};

// 从金库取回 2 USDC 用于制造行情
const hv = await evWal.writeContract({ address: VAULT, abi: vAbi, functionName: 'withdrawUSDC', args: [2_000_000n], gas: 200_000n });
const rcv = await ev.waitForTransactionReceipt({ hash: hv });
console.log(`从金库取回 2 USDC：${rcv.status}`);
await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });

const st0 = await show('起始 ');

async function swap(fee, usdcIn) {
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee, recipient: account.address, amountIn: BigInt(Math.round(usdcIn * 1e6)), amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 400_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  return Number(rc.blockNumber);
}

console.log('\n① 先喂 0.30% 池（让护栏"见过"它）');
console.log('  块', await swap(3000, 0.6));
await new Promise((r) => setTimeout(r, 8000));
await show('  喂完 ');

console.log('\n② 再推 0.05% 池，制造事件');
for (let i = 0; i < 3; i++) {
  console.log('  块', await swap(500, 0.4));
  await new Promise((r) => setTimeout(r, 12000));
  const s = await show(`  +${(i + 1) * 12}s`);
  if (s.buys > st0.buys) { console.log('\n✅ 买入发生'); break; }
}
await show('结束 ');
