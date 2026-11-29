// 连打三笔造行情 → 等回调 → 验证 Rebalanced 真的落地
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const S = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const V = S['sepolia:RebalanceVault'];
const G = S['lasna:WindowGuardBuy'];
const rAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'RebalanceVault.json'), 'utf8')).abi;
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const l = defineChain({ id: 5318007, name: 'L', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const ew = createWalletClient({ chain: sepolia, account, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const las = createPublicClient({ chain: l, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const lw = createWalletClient({ chain: l, account, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const GP = 102_000_000_000n;

const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const R = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const rtr = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const vs = async (f) => await ev.readContract({ address: V, abi: rAbi, functionName: f });

// 清冷却
let h = await ew.writeContract({ address: V, abi: rAbi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 0n, 200n, false], gas: 200_000n });
await ev.waitForTransactionReceipt({ hash: h });
h = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setCooldown', args: [0n], gasPrice: GP, gas: 120_000n });
await las.waitForTransactionReceipt({ hash: h });
console.log(`冷却已清。当前 轮次 ${await vs('rounds')}  净利 ${(Number(await vs('profitUsdc')) / 1e6).toFixed(6)} USDC  跳过 ${await vs('skipped')}`);

await ev.waitForTransactionReceipt({ hash: await ew.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [R, 2n ** 256n - 1n] }) });
const rounds0 = Number(await vs('rounds'));
const head0 = Number(await ev.getBlockNumber());

for (let i = 0; i < 3; i++) {
  const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
  if (bal < 1000n) { console.log('USDC 不够'); break; }
  h = await ew.writeContract({ address: R, abi: rtr, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: bal / 4n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 900_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`swap#${i + 1} 块 ${rc.blockNumber}`);
  for (let k = 0; k < 4; k++) {
    await new Promise((r) => setTimeout(r, 12000));
    if (Number(await vs('rounds')) > rounds0) break;
  }
  const n = Number(await vs('rounds'));
  console.log(`   轮次 ${rounds0} → ${n}  净利 ${(Number(await vs('profitUsdc')) / 1e6).toFixed(6)}  跳过 ${await vs('skipped')}`);
  if (n > rounds0) break;
}

const head = Number(await ev.getBlockNumber());
for (let b = head0; b <= head; b++) {
  const blk = await ev.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
  for (const tx of blk.transactions) {
    if ((tx.to || '').toLowerCase() !== PROXY.toLowerCase()) continue;
    const rc = await ev.getTransactionReceipt({ hash: tx.hash });
    if (rc.logs.some((x) => (x.address || '').toLowerCase() === V.toLowerCase()))
      console.log(`🎯 回调 块 ${b} gasUsed ${rc.gasUsed} tx ${tx.hash}`);
  }
}

// 恢复
h = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setCooldown', args: [600n], gasPrice: GP, gas: 120_000n });
await las.waitForTransactionReceipt({ hash: h });
h = await ew.writeContract({ address: V, abi: rAbi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 300n, 200n, false], gas: 200_000n });
await ev.waitForTransactionReceipt({ hash: h });
console.log(`已恢复冷却。最终 轮次 ${await vs('rounds')}  净利 ${(Number(await vs('profitUsdc')) / 1e6).toFixed(6)} USDC  USDC 余 ${(Number(await vs('usdcBalance')) / 1e6).toFixed(4)}`);
