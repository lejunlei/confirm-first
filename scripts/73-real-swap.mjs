// 在真实池子上打一笔 swap（WETH→USDC），让护栏收到真实事件。
// 用法：node scripts/73-real-swap.mjs --amount=0.001 --fee=3000
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const AMOUNT = process.argv.find((a) => a.startsWith('--amount='))?.split('=')[1] ?? '0.001';
const FEE = Number(process.argv.find((a) => a.startsWith('--fee='))?.split('=')[1] ?? 3000);

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const wal = createWalletClient({ chain: sepolia, account, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';

const wethAbi = parseAbi(['function deposit() payable', 'function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const routerAbi = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
]);
const usdcAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);

const need = parseEther(AMOUNT);
const wethBal = await pub.readContract({ address: WETH, abi: wethAbi, functionName: 'balanceOf', args: [account.address] });
console.log(`WETH 余额 ${Number(wethBal) / 1e18}`);

if (wethBal < need) {
  const h = await wal.writeContract({ address: WETH, abi: wethAbi, functionName: 'deposit', value: need, gas: 80_000n });
  await pub.waitForTransactionReceipt({ hash: h });
  console.log(`包 WETH ${AMOUNT}  tx ${h.slice(0, 12)}…`);
}

const approveHash = await wal.writeContract({
  address: WETH,
  abi: wethAbi,
  functionName: 'approve',
  args: [ROUTER, 2n ** 256n - 1n],
});
await pub.waitForTransactionReceipt({ hash: approveHash });

const usdcBefore = await pub.readContract({ address: USDC, abi: usdcAbi, functionName: 'balanceOf', args: [account.address] });
const swapHash = await wal.writeContract({
  address: ROUTER,
  abi: routerAbi,
  functionName: 'exactInputSingle',
  args: [{
    tokenIn: WETH,
    tokenOut: USDC,
    fee: FEE,
    recipient: account.address,
    amountIn: need,
    amountOutMinimum: 0n,
    sqrtPriceLimitX96: 0n,
  }],
  gas: 300_000n,
});
const rc = await pub.waitForTransactionReceipt({ hash: swapHash });
const usdcAfter = await pub.readContract({ address: USDC, abi: usdcAbi, functionName: 'balanceOf', args: [account.address] });
console.log(`真实 swap（${FEE / 10000}% 池）  tx ${swapHash}  状态 ${rc.status}`);
console.log(`  USDC ${Number(usdcBefore) / 1e6} → ${Number(usdcAfter) / 1e6}`);
