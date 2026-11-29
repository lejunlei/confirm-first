// 最终验证：把 buyAmount 降到余额以下，触发一次「回调 → 真买入」
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const V = STATE['sepolia:AutoBuyVault'];
const G = STATE['lasna:WindowGuardBuy'];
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
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const vnum = async (fn) => await ev.readContract({ address: V, abi: vAbi, functionName: fn });
const send = async (fn, label) => {
  const h = await fn();
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
  return rc;
};

const usdc = await vnum('usdcBalance');
console.log(`金库 USDC ${(Number(usdc) / 1e6).toFixed(4)}  已买 ${await vnum('buys')} 次  跳过 ${await vnum('skipped')}`);
const buyAmt = usdc / 2n; // 买一半，确保余额充足
await send(() => evWal.writeContract({ address: V, abi: vAbi, functionName: 'setParams', args: [buyAmt, 5n, 0n, 300n, false], gas: 200_000n }), `setParams(每次 ${(Number(buyAmt) / 1e6).toFixed(4)} USDC)`);

// 造行情用的 USDC：从金库再取一点
const signBal0 = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
if (Number(signBal0) < 5000) {
  const take = (usdc - buyAmt) * 2n / 3n;
  if (take > 0n) await send(() => evWal.writeContract({ address: V, abi: vAbi, functionName: 'withdrawUSDC', args: [take], gas: 200_000n }), '取 USDC 做行情');
}
await send(() => evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }), 'approve');

const before = Number(await vnum('buys'));
const gnum = async (fn) => Number(await las.readContract({ address: G, abi: gAbi, functionName: fn }));
const head0 = Number(await ev.getBlockNumber());

for (let i = 0; i < 3; i++) {
  const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
  if (bal < 2000n) { console.log('  USDC 不够，停'); break; }
  const rc = await send(() => evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: bal / 3n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 900_000n }), `swap#${i + 1}`);
  await new Promise((r) => setTimeout(r, 27000));
  const b = Number(await vnum('buys'));
  console.log(`   +27s 候选${await gnum('candidateCount')}/开火${await gnum('firedCount')} | 买 ${b} 次 WETH ${(Number(await vnum('wethBalance')) / 1e18).toFixed(10)} 跳过 ${await vnum('skipped')}`);
  if (b > before) { console.log('\n✅ 回调 → 真买入 成功'); break; }
}

// 找带回 Bought 的回调交易
const head = Number(await ev.getBlockNumber());
for (let b = head0; b <= head; b++) {
  const blk = await ev.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
  for (const tx of blk.transactions) {
    if ((tx.to || '').toLowerCase() !== PROXY.toLowerCase()) continue;
    const rc = await ev.getTransactionReceipt({ hash: tx.hash });
    const hit = rc.logs.some((l) => (l.address || '').toLowerCase() === V.toLowerCase());
    if (hit) console.log(`🎯 回调交易 块 ${b} status ${rc.status} gasUsed ${rc.gasUsed} tx ${tx.hash}`);
  }
}
console.log(`\n最终：买 ${await vnum('buys')} 次 / 花 ${(Number(await vnum('totalSpentUsdc')) / 1e6).toFixed(4)} USDC / 得 ${(Number(await vnum('totalBoughtWeth')) / 1e18).toFixed(10)} WETH / 跳过 ${await vnum('skipped')}`);
