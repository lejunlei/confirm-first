// 部署 v6（规则触发即冻结）→ 迁资 → 实测：拆分多次出金触发冻结、冻结后全线拒付
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseAbi, encodeDeployData } from 'viem';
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
const GAS = 800_000n; // 含冷槽写，按 estimate 的近 2 倍给

const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 40000 }) });
const ew = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 40000 }) });
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const send = async (fn, label, expectFail = false) => {
  try {
    const h = await fn();
    const rc = await ev.waitForTransactionReceipt({ hash: h });
    console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
    return rc;
  } catch (e) {
    console.log(`  ${label}: ${expectFail ? '✅ 被拒绝' : '❌ 失败'} — ${(e.shortMessage ?? e.message).slice(0, 100)}`);
    return null;
  }
};

// 1) 从 v5 分词取出（限额 2U/笔，窗口 5U）
let oldBal = await ev.readContract({ address: OLD, abi: art.abi, functionName: 'usdcBalance' });
console.log(`v5 余额 ${(Number(oldBal) / 1e6).toFixed(4)} USDC，按 2U/笔分批取回`);
for (let i = 0; i < 3 && oldBal > 0n; i++) {
  const amt = oldBal > 2_000_000n ? 2_000_000n : oldBal;
  const ok = await send(() => ew.writeContract({ address: OLD, abi: art.abi, functionName: 'withdrawUSDC', args: [amt], gas: GAS }), `取 ${(Number(amt) / 1e6).toFixed(4)}U`);
  if (!ok) break;
  oldBal = await ev.readContract({ address: OLD, abi: art.abi, functionName: 'usdcBalance' });
}

// 2) 部署 v6
const data = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000] });
const est = await ev.estimateGas({ account: account.address, data });
console.log(`\nestimateGas ${est}（按 1.2 倍给）`);
const h = await ew.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000], gas: (est * 120n) / 100n });
const rc = await ev.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const V = rc.contractAddress;
console.log(`v6 ${V}  gasUsed ${rc.gasUsed}`);

const r = async (f, a) => await ev.readContract({ address: V, abi: art.abi, functionName: f, args: a });

// 3) 参数 + 充值
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setRiskParams', args: [500n, 5_000_000n], gas: GAS }), 'setRiskParams');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 300n, 200n, false], gas: GAS }), 'setParams');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setOutflowLimits', args: [2_000_000n, 5_000_000n, 7_200n], gas: GAS }), 'setOutflowLimits(2U/5U/7200)');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setWithdrawCountLimit', args: [3n], gas: GAS }), 'setWithdrawCountLimit(3 次/窗口)');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setGuardian', args: [account.address], gas: GAS }), 'setGuardian');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setAnomalyParams', args: [5_000n, 3n], gas: GAS }), 'setAnomalyParams');

const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
const dep = (bal * 8n) / 10n;
await send(() => ew.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [V, dep] }), 'approve');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'deposit', args: [dep], gas: GAS }), `deposit ${(Number(dep) / 1e6).toFixed(4)}U`);
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setCallbackSender', args: [GUARD], gas: GAS }), 'setCallbackSender');

console.log(`\n记账核对：期望 ${(Number(await r('expectedUsdc')) / 1e6).toFixed(4)}U  实际 ${(Number(await r('usdcBalance')) / 1e6).toFixed(4)}U  对账 ${await r('reconcileOk')}`);

// 4) 规则实测：小额多次 → 冻结
console.log('\n=== 规则实测：拆单多次出金 ===');
for (let i = 1; i <= 4; i++) {
  const ok = await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'withdrawUSDC', args: [200_000n], gas: GAS }), `第 ${i} 次取 0.2U`, i > 3);
  console.log(`     冻结=${await r('outflowFrozen')} 异常=${await r('anomalies')} 窗口内次数=${await r('withdrawCountInWindow')}`);
  if (!ok) break;
}
console.log('\n=== 冻结后：任何出金路径都该被拒 ===');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'withdrawUSDC', args: [100_000n], gas: GAS }), '再取 0.1U', true);
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'withdrawAll', args: [], gas: GAS }), 'withdrawAll', true);

// 5) 解冻（作者权限），并确认账目仍对得上
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'freezeOutflow', args: [false], gas: GAS }), '解冻');
console.log(`对账 ${await r('reconcileOk')}  期望 ${(Number(await r('expectedUsdc')) / 1e6).toFixed(4)}U  实际 ${(Number(await r('usdcBalance')) / 1e6).toFixed(4)}U`);

console.log(`\nv6：USDC ${(Number(await r('usdcBalance')) / 1e6).toFixed(4)}  gap ${await r('gapBps')}bps  建议单量 ${(Number((await r('suggestedSize'))[0]) / 1e6).toFixed(4)}U`);

S['sepolia:RebalanceVaultV5'] = OLD;
S['sepolia:RebalanceVault'] = V;
if (!Array.isArray(S['sepolia:RebalanceVaultHistory'])) S['sepolia:RebalanceVaultHistory'] = [];
S['sepolia:RebalanceVaultHistory'].push(OLD);
writeFileSync(SF, JSON.stringify(S, null, 2));
console.log(`state → ${V}`);
