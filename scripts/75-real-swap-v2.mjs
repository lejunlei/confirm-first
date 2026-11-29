// 在真实池子上打一笔 swap（每步都断言回执，不再把失败当成功）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const AMOUNT = process.argv.find((a) => a.startsWith('--amount='))?.split('=')[1] ?? '0.002';
const FEE = Number(process.argv.find((a) => a.startsWith('--fee='))?.split('=')[1] ?? 3000);

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const RPC = 'https://ethereum-sepolia.publicnode.com';
const pub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const wal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });

const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';

const wethAbi = parseAbi(['function deposit() payable', 'function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const routerAbi = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)',
]);
const usdcAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);

const bal = async (addr, abi) => pub.readContract({ address: addr, abi, functionName: 'balanceOf', args: [account.address] });
const send = async (label, fn) => {
  const hash = await fn();
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`${label} 失败（status=${rc.status}） tx ${hash}`);
  console.log(`  ${label} ✅ tx ${hash.slice(0, 12)}…`);
  return rc;
};

const need = parseEther(AMOUNT);
console.log(`账户 ETH ${(Number(await pub.getBalance({ address: account.address })) / 1e18).toFixed(6)}`);

let w = await bal(WETH, wethAbi);
console.log(`WETH 现有 ${Number(w) / 1e18}`);
if (w < need) {
  await send('wrap', () => wal.writeContract({ address: WETH, abi: wethAbi, functionName: 'deposit', value: need }));
  w = await bal(WETH, wethAbi);
  console.log(`  WETH 现在 ${Number(w) / 1e18}`);
  if (w < need) throw new Error('wrap 后余额仍不足');
}

await send('approve', () => wal.writeContract({ address: WETH, abi: wethAbi, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }));

const before = await bal(USDC, usdcAbi);
try {
  await send('swap', () => wal.writeContract({
    address: ROUTER,
    abi: routerAbi,
    functionName: 'exactInputSingle',
    args: [{ tokenIn: WETH, tokenOut: USDC, fee: FEE, recipient: account.address, amountIn: need, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
    gas: 350_000n,
  }));
} catch (e) {
  // 先模拟一次拿明确原因
  try {
    await pub.simulateContract({
      account: account.address,
      address: ROUTER,
      abi: routerAbi,
      functionName: 'exactInputSingle',
      args: [{ tokenIn: WETH, tokenOut: USDC, fee: FEE, recipient: account.address, amountIn: need, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
    });
  } catch (sim) {
    console.log(`  模拟失败原因：${(sim.shortMessage ?? sim.message).slice(0, 200)}`);
  }
  throw e;
}
const after = await bal(USDC, usdcAbi);
console.log(`  USDC ${Number(before) / 1e6} → ${Number(after) / 1e6}`);
