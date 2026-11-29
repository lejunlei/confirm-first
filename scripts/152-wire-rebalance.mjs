// 接线 RebalanceVault：设参 → 护栏 recorder → 代理处缴储备 → 触发一次真实回调
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const V = STATE['sepolia:RebalanceVault'];
const G = STATE['lasna:WindowGuardBuy'];
const rAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'RebalanceVault.json'), 'utf8')).abi;
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const GP = 102_000_000_000n;

const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const proxyAbi = parseAbi(['function depositTo(address) payable', 'function reserves(address) view returns (uint256)', 'function debt(address) view returns (uint256)']);

const sendEv = async (fn, label, gas) => {
  const h = await fn();
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
  if (rc.status !== 'success') throw new Error(label);
  return rc;
};

// 1) 金库状态与参数
console.log(`金库 ${V}`);
console.log(`  USDC ${(Number(await ev.readContract({ address: V, abi: rAbi, functionName: 'usdcBalance' })) / 1e6).toFixed(6)}  WETH ${(Number(await ev.readContract({ address: V, abi: rAbi, functionName: 'wethBalance' })) / 1e18).toFixed(8)}  轮次 ${await ev.readContract({ address: V, abi: rAbi, functionName: 'rounds' })}`);
await sendEv(() => evWal.writeContract({ address: V, abi: rAbi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 300n, 200n, false], gas: 200_000n }), 'setParams(1 USDC / 50bps / 20 轮 / 冷却 300 / 滑点 2%)');

// 2) 代理处缴储备（漏了就是 DEST_IN_DEBT 静默不投递）
const res = await ev.readContract({ address: PROXY, abi: proxyAbi, functionName: 'reserves', args: [V] });
console.log(`  代理储备 ${(Number(res) / 1e18).toExponential(3)}  欠费 ${(Number(await ev.readContract({ address: PROXY, abi: proxyAbi, functionName: 'debt', args: [V] })) / 1e18).toExponential(3)}`);
if (res === 0n) {
  await sendEv(() => evWal.writeContract({ address: PROXY, abi: proxyAbi, functionName: 'depositTo', args: [V], value: parseEther('0.0003'), gas: 400_000n }), 'depositTo(金库) 0.0003');
  console.log(`  充值后储备 ${(Number(await ev.readContract({ address: PROXY, abi: proxyAbi, functionName: 'reserves', args: [V] })) / 1e18).toExponential(3)}`);
}

// 3) 护栏 recorder 指向它（临时把冷却设 0，测完恢复）
const hRec = await lasWal.writeContract({ address: G, abi: gAbi, functionName: 'setRecorder', args: [V], gasPrice: GP, gas: 120_000n });
console.log(`  setRecorder → ${(await las.waitForTransactionReceipt({ hash: hRec })).status}  现值 ${await las.readContract({ address: G, abi: gAbi, functionName: 'recorder' })}`);
const hCd = await lasWal.writeContract({ address: G, abi: gAbi, functionName: 'setCooldown', args: [0n], gasPrice: GP, gas: 120_000n });
console.log(`  setCooldown(0) → ${(await las.waitForTransactionReceipt({ hash: hCd })).status}`);

// 4) 造行情触发
let bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
console.log(`\n签名 USDC ${(Number(bal) / 1e6).toFixed(4)}`);
await sendEv(() => evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }), 'approve router');
const rounds0 = Number(await ev.readContract({ address: V, abi: rAbi, functionName: 'rounds' }));
const head0 = Number(await ev.getBlockNumber());

for (let i = 0; i < 3; i++) {
  if (bal < 500n) break;
  await sendEv(() => evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: bal / 3n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 900_000n }), `swap#${i + 1}`);
  for (let k = 0; k < 5; k++) {
    await new Promise((r) => setTimeout(r, 12000));
    if (Number(await ev.readContract({ address: V, abi: rAbi, functionName: 'rounds' })) > rounds0) break;
  }
  const r = Number(await ev.readContract({ address: V, abi: rAbi, functionName: 'rounds' }));
  console.log(`   轮次 ${rounds0} → ${r}  净利累计 ${(Number(await ev.readContract({ address: V, abi: rAbi, functionName: 'profitUsdc' })) / 1e6).toFixed(6)} USDC`);
  if (r > rounds0) break;
}

// 5) 找带回 Rebalanced 的回调交易
const head = Number(await ev.getBlockNumber());
for (let b = head0; b <= head; b++) {
  const blk = await ev.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
  for (const tx of blk.transactions) {
    if ((tx.to || '').toLowerCase() !== PROXY.toLowerCase()) continue;
    const rc = await ev.getTransactionReceipt({ hash: tx.hash });
    if (rc.logs.some((l) => (l.address || '').toLowerCase() === V.toLowerCase()))
      console.log(`🎯 回调交易 块 ${b} gasUsed ${rc.gasUsed} tx ${tx.hash}`);
  }
}

// 6) 恢复冷却
const hCd2 = await lasWal.writeContract({ address: G, abi: gAbi, functionName: 'setCooldown', args: [600n], gasPrice: GP, gas: 120_000n });
console.log(`\nsetCooldown(600) 恢复 → ${(await las.waitForTransactionReceipt({ hash: hCd2 })).status}`);
console.log(`最终：轮次 ${await ev.readContract({ address: V, abi: rAbi, functionName: 'rounds' })}  累计净利 ${(Number(await ev.readContract({ address: V, abi: rAbi, functionName: 'profitUsdc' })) / 1e6).toFixed(6)} USDC  跳过 ${await ev.readContract({ address: V, abi: rAbi, functionName: 'skipped' })}`);
