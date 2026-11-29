// 最小触发：打两笔真实成交，等回调落到金库并买入
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const V = STATE['sepolia:AutoBuyVault'];
const G = STATE['lasna:WindowGuardBuy'];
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
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const vnum = async (fn) => await ev.readContract({ address: V, abi: vAbi, functionName: fn });
console.log(`金库 USDC ${(Number(await vnum('usdcBalance')) / 1e6).toFixed(4)}  buyAmount ${(Number(await vnum('buyAmount')) / 1e6).toFixed(4)}  已买 ${await vnum('buys')} 跳过 ${await vnum('skipped')}`);

const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
console.log(`签名 USDC ${(Number(bal) / 1e6).toFixed(4)}`);
await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });

const before = Number(await vnum('buys'));
const head0 = Number(await ev.getBlockNumber());

for (let i = 0; i < 3; i++) {
  const b = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
  if (b < 1000n) { console.log('USDC 不足'); break; }
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: b / 4n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 900_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`swap#${i + 1} 块 ${rc.blockNumber}`);
  for (let k = 0; k < 4; k++) {
    await new Promise((r) => setTimeout(r, 15000));
    const buys = Number(await vnum('buys'));
    if (buys > before) { console.log(`  ✅✅ 回调买入成功：buys=${buys}`); break; }
  }
  const buys = Number(await vnum('buys'));
  console.log(`  +60s 买 ${buys} 跳过 ${await vnum('skipped')} WETH ${(Number(await vnum('wethBalance')) / 1e18).toFixed(10)}`);
  if (buys > before) break;
}

const head = Number(await ev.getBlockNumber());
for (let b = head0; b <= head; b++) {
  const blk = await ev.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
  for (const tx of blk.transactions) {
    if ((tx.to || '').toLowerCase() !== PROXY.toLowerCase()) continue;
    const rc = await ev.getTransactionReceipt({ hash: tx.hash });
    const hit = rc.logs.some((l) => (l.address || '').toLowerCase() === V.toLowerCase());
    if (hit) console.log(`🎯 回调交易 块 ${b} gasUsed ${rc.gasUsed} tx ${tx.hash}`);
  }
}
console.log(`\n最终：买 ${await vnum('buys')} 次 / 花 ${(Number(await vnum('totalSpentUsdc')) / 1e6).toFixed(4)} USDC / 得 ${(Number(await vnum('totalBoughtWeth')) / 1e18).toFixed(10)} WETH / 跳过 ${await vnum('skipped')}`);
