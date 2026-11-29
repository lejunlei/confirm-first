// 部署 RebalanceVault → 读预估价差利润 → debugRebalance 量真实 gas
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'RebalanceVault.json'), 'utf8'));
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const GUARD = STATE['lasna:WindowGuardBuy'];

const RPC = 'https://ethereum-sepolia.publicnode.com';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'; // 0.05%
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50'; // 0.30%

const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const send = async (fn, label) => {
  const h = await fn();
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
  if (rc.status !== 'success') throw new Error(label);
  return rc;
};

// 1) 部署
const h = await evWal.deployContract({
  abi: art.abi, bytecode: art.bytecode,
  args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000],
  gas: 16_000_000n,
});
const rc = await ev.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const V = rc.contractAddress;
console.log(`RebalanceVault ${V}  gasUsed ${rc.gasUsed}`);

// 2) 看预估价差
const pv = await ev.readContract({ address: V, abi: art.abi, functionName: 'preview', args: [1_000_000n] });
console.log(`\n预估（投 1 USDC）：WETH ${(Number(pv[0]) / 1e18).toFixed(8)} → USDC 回 ${(Number(pv[1]) / 1e6).toFixed(6)}  净利 ${pv[2]} bps`);

// 3) 充值
const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
const dep = (bal * 8n) / 10n;
console.log(`签名 USDC ${(Number(bal) / 1e6).toFixed(4)} → 存入 ${(Number(dep) / 1e6).toFixed(4)}`);
await send(() => evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [V, dep] }), 'approve');
await send(() => evWal.writeContract({ address: V, abi: art.abi, functionName: 'deposit', args: [dep], gas: 200_000n }), 'deposit');
await send(() => evWal.writeContract({ address: V, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 300n, 200n, false], gas: 200_000n }), 'setParams(1U/50bps/20轮/冷却300/滑点2%)');
await send(() => evWal.writeContract({ address: V, abi: art.abi, functionName: 'setCallbackSender', args: [GUARD], gas: 200_000n }), 'setCallbackSender');

// 4) 脱钩跑一轮，量 gas
console.log('\n=== debugRebalance（量真实 gas） ===');
try {
  const r = await send(() => evWal.writeContract({ address: V, abi: art.abi, functionName: 'debugRebalance', args: [], gas: 4_000_000n }), 'debugRebalance');
  const rounds = await ev.readContract({ address: V, abi: art.abi, functionName: 'rounds' });
  const profit = await ev.readContract({ address: V, abi: art.abi, functionName: 'profitUsdc' });
  const bps = await ev.readContract({ address: V, abi: art.abi, functionName: 'lastProfitBps' });
  const out = await ev.readContract({ address: V, abi: art.abi, functionName: 'lastUsdcOut' });
  console.log(`  ✅ 轮次 ${rounds}  回款 ${(Number(out) / 1e6).toFixed(6)} USDC  净利 ${(Number(profit) / 1e6).toFixed(6)} USDC（${bps} bps）`);
  console.log(`  回调路径需求 ≈ ${Number(r.gasUsed) - 21000} gas（扣掉交易固有 21k）`);
} catch (e) {
  console.log('  ❌ 失败：', (e.shortMessage ?? e.message).slice(0, 200));
}

STATE['sepolia:RebalanceVault'] = V;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log(`\n已写入 deploy-state.json（sepolia:RebalanceVault = ${V}）`);
