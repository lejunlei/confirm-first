// 备好白天要用的弹药：WETH→USDC，存进金库，参数调成"能连续买"
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseAbi, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const V = STATE['sepolia:AutoBuyVault'];
const vAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;

const RPC = 'https://ethereum-sepolia.publicnode.com';
const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });

const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const send = async (fn, label) => {
  const h = await fn();
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
  if (rc.status !== 'success') throw new Error(label + ' 失败');
  return rc;
};

const weth = await ev.readContract({ address: WETH, abi: erc, functionName: 'balanceOf', args: [account.address] });
const usdc0 = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
console.log(`起始：WETH ${(Number(weth) / 1e18).toFixed(10)}  USDC ${(Number(usdc0) / 1e6).toFixed(6)}`);

// 卖掉 60% 的 WETH 换 USDC
const sell = (weth * 6n) / 10n;
if (sell > 0n) {
  await send(() => evWal.writeContract({ address: WETH, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }), 'approve WETH');
  await send(() => evWal.writeContract({
    address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle',
    args: [{ tokenIn: WETH, tokenOut: USDC, fee: 500, recipient: account.address, amountIn: sell, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
    gas: 900_000n,
  }), `卖 ${(Number(sell) / 1e18).toFixed(10)} WETH`);
}

const usdc1 = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
console.log(`换完：USDC ${(Number(usdc1) / 1e6).toFixed(6)}`);

// 存 90% 进金库
const dep = (usdc1 * 9n) / 10n;
if (dep > 0n) {
  await send(() => evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [V, dep] }), 'approve 金库');
  await send(() => evWal.writeContract({ address: V, abi: vAbi, functionName: 'deposit', args: [dep], gas: 200_000n }), `存入 ${(Number(dep) / 1e6).toFixed(6)} USDC`);
}

// 参数：每次 1 USDC，最多 20 次，冷却 300 块（约 1 小时），滑点 3%
const buyAmount = 1_000_000n;
await send(() => evWal.writeContract({ address: V, abi: vAbi, functionName: 'setParams', args: [buyAmount, 20n, 300n, 300n, false], gas: 200_000n }), 'setParams(1 USDC / 20 次 / 冷却 300 块)');

const bal = await ev.readContract({ address: V, abi: vAbi, functionName: 'usdcBalance' });
const [buys, maxB, sk, pause] = await Promise.all([
  ev.readContract({ address: V, abi: vAbi, functionName: 'buys' }),
  ev.readContract({ address: V, abi: vAbi, functionName: 'maxBuys' }),
  ev.readContract({ address: V, abi: vAbi, functionName: 'skipped' }),
  ev.readContract({ address: V, abi: vAbi, functionName: 'paused' }),
]);
console.log(`\n金库：USDC ${(Number(bal) / 1e6).toFixed(6)}  可买 ${Number(bal) / 1e6} 次（每次 1 USDC）`);
console.log(`已买 ${buys} 次 / 上限 ${maxB} / 跳过 ${sk} / paused ${pause}`);
