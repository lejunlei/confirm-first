// 部署 v3（按缺口自动定单量）→ 对比固定单量 vs 最优单量 → 跑一轮量 gas
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'RebalanceVault.json'), 'utf8'));
const SF = path.join(ROOT, 'data', 'deploy-state.json');
const S = JSON.parse(readFileSync(SF, 'utf8'));
const GUARD = S['lasna:WindowGuardBuy'];
const OLD = S['sepolia:RebalanceVault'];

const RPC = 'https://ethereum-sepolia.publicnode.com';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';

const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const ew = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const send = async (fn, label) => {
  const h = await fn();
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
  if (rc.status !== 'success') throw new Error(label);
  return rc;
};

// 1) 把 v2 的钱取出来
const oldBal = await ev.readContract({ address: OLD, abi: art.abi, functionName: 'usdcBalance' });
if (oldBal > 0n) await send(() => ew.writeContract({ address: OLD, abi: art.abi, functionName: 'withdrawUSDC', args: [oldBal], gas: 200_000n }), `v2 取回 ${(Number(oldBal) / 1e6).toFixed(4)} USDC`);

// 2) 部署 v3
const { encodeDeployData } = await import('viem');
const data = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000] });
const est = await ev.estimateGas({ account: account.address, data });
console.log(`\nestimateGas ${est}`);
const h = await ew.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000], gas: (est * 115n) / 100n });
const rc = await ev.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const V = rc.contractAddress;
console.log(`v3 ${V}  gasUsed ${rc.gasUsed}`);

// 3) 参数 + 充值
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setRiskParams', args: [500n, 5_000_000n], gas: 120_000n }), 'setRiskParams(推价5% / 硬顶5U)');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 300n, 200n, false], gas: 120_000n }), 'setParams(50bps/冷却300)');
const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
const dep = (bal * 9n) / 10n;
await send(() => ew.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [V, dep] }), 'approve');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'deposit', args: [dep], gas: 200_000n }), `deposit ${(Number(dep) / 1e6).toFixed(4)} USDC`);
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setCallbackSender', args: [GUARD], gas: 200_000n }), 'setCallbackSender');

// 4) 对比：固定 1 USDC vs 最优单量
const sug = await ev.readContract({ address: V, abi: art.abi, functionName: 'suggestedSize' });
const size = sug[0], bpsOpt = sug[1];
const pv1 = await ev.readContract({ address: V, abi: art.abi, functionName: 'preview', args: [1_000_000n] });
const pvOpt = await ev.readContract({ address: V, abi: art.abi, functionName: 'preview', args: [size] });
console.log(`\n=== 单量对比（含自身价格冲击）===`);
console.log(`固定 1 USDC     → 净利 ${pv1[2]} bps，绝对 ${(Number(pv1[1] - 1_000_000n) / 1e6).toFixed(6)} USDC  (gas 固定)`);
console.log(`建议 ${(Number(size) / 1e6).toFixed(4)} USDC → 净利 ${bpsOpt} bps，绝对 ${(Number(pvOpt[1] - size) / 1e6).toFixed(6)} USDC`);
for (const a of [2_000_000n, 3_000_000n, 5_000_000n]) {
  const pv = await ev.readContract({ address: V, abi: art.abi, functionName: 'preview', args: [a] });
  console.log(`       ${(Number(a) / 1e6).toFixed(2)} USDC → ${pv[2]} bps，绝对 ${(Number(pv[1] - a) / 1e6).toFixed(6)} USDC`);
}

// 5) 跑一轮
console.log('\n=== 按自动单量跑一轮 ===');
try {
  const r = await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'debugRebalance', args: [], gas: 5_000_000n }), 'debugRebalance');
  console.log(`  gasUsed ${r.gasUsed}  → 回调需 ≈ ${Number(r.gasUsed) - 21000}`);
  console.log(`  回款 ${(Number(await ev.readContract({ address: V, abi: art.abi, functionName: 'lastUsdcOut' })) / 1e6).toFixed(6)}  净利 ${await ev.readContract({ address: V, abi: art.abi, functionName: 'lastProfitBps' })} bps`);
} catch (e) { console.log('  失败：', (e.shortMessage ?? e.message).slice(0, 160)); }

S['sepolia:RebalanceVaultV2'] = OLD;
S['sepolia:RebalanceVault'] = V;
writeFileSync(SF, JSON.stringify(S, null, 2));
console.log(`\nstate 已更新 → ${V}`);
