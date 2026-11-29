// 接线 v2：缴储备 → recorder → 触发一轮真实回调
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseEther } from 'viem';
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

const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const R = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';

const l = defineChain({ id: 5318007, name: 'L', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const ew = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const las = createPublicClient({ chain: l, transport: http(LAS, { timeout: 30000 }) });
const lw = createWalletClient({ chain: l, account, transport: http(LAS, { timeout: 30000 }) });
const GP = 102_000_000_000n;

const rtr = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const proxyAbi = parseAbi(['function depositTo(address) payable', 'function reserves(address) view returns (uint256)']);
const vs = async (f) => await ev.readContract({ address: V, abi: rAbi, functionName: f });

console.log(`v2 ${V}`);
console.log(`  USDC ${(Number(await vs('usdcBalance')) / 1e6).toFixed(4)}  轮次 ${await vs('rounds')}  净利 ${(Number(await vs('profitUsdc')) / 1e6).toFixed(6)}`);

// 1) 缴储备
const res = await ev.readContract({ address: PROXY, abi: proxyAbi, functionName: 'reserves', args: [V] });
if (res === 0n) {
  const h = await ew.writeContract({ address: PROXY, abi: proxyAbi, functionName: 'depositTo', args: [V], value: parseEther('0.0003'), gas: 400_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  depositTo 储备: ${rc.status}  → ${(Number(await ev.readContract({ address: PROXY, abi: proxyAbi, functionName: 'reserves', args: [V] })) / 1e18).toExponential(2)}`);
}

// 2) recorder + 冷却清零
let h = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setRecorder', args: [V], gasPrice: GP, gas: 120_000n });
await las.waitForTransactionReceipt({ hash: h });
h = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setCooldown', args: [0n], gasPrice: GP, gas: 120_000n });
await las.waitForTransactionReceipt({ hash: h });
console.log(`  recorder → ${await las.readContract({ address: G, abi: gAbi, functionName: 'recorder' })}`);

// 3) 从金库取点 USDC 做行情
let bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
if (bal < 300_000n) {
  h = await ew.writeContract({ address: V, abi: rAbi, functionName: 'withdrawUSDC', args: [400_000n], gas: 200_000n });
  await ev.waitForTransactionReceipt({ hash: h });
  bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
}
console.log(`  签名 USDC ${(Number(bal) / 1e6).toFixed(4)}`);
await ev.waitForTransactionReceipt({ hash: await ew.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [R, 2n ** 256n - 1n] }) });

// 4) 触发
const rounds0 = Number(await vs('rounds'));
const head0 = Number(await ev.getBlockNumber());
for (let i = 0; i < 3; i++) {
  const b = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
  if (b < 1000n) break;
  const h2 = await ew.writeContract({ address: R, abi: rtr, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: b / 4n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 900_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h2 });
  console.log(`  swap#${i + 1} 块 ${rc.blockNumber}`);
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

// 5) 恢复冷却
h = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setCooldown', args: [600n], gasPrice: GP, gas: 120_000n });
await las.waitForTransactionReceipt({ hash: h });
console.log(`\n最终：轮次 ${await vs('rounds')}  净利 ${(Number(await vs('profitUsdc')) / 1e6).toFixed(6)} USDC  bps ${await vs('lastProfitBps')}  USDC 余 ${(Number(await vs('usdcBalance')) / 1e6).toFixed(4)}`);
