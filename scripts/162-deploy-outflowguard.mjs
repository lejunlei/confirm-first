// 部署 v5（带出金护栏）→ 迁移资金 → 逐条实测：单笔限额 / 冻结 / 异常缺口 / 两腿配对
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

const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const ew = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const send = async (fn, label, expectFail = false) => {
  try {
    const h = await fn();
    const rc = await ev.waitForTransactionReceipt({ hash: h });
    console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
    return rc;
  } catch (e) {
    const msg = (e.shortMessage ?? e.message).slice(0, 110);
    console.log(`  ${label}: ${expectFail ? '✅ 被拒绝' : '❌ 失败'} — ${msg}`);
    return null;
  }
};

// 0) 从 v4 取回资金
const oldBal = await ev.readContract({ address: OLD, abi: art.abi, functionName: 'usdcBalance' });
if (oldBal > 0n) {
  const h = await ew.writeContract({ address: OLD, abi: art.abi, functionName: 'withdrawUSDC', args: [oldBal], gas: 300_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`v4 取回 ${(Number(oldBal) / 1e6).toFixed(4)} USDC → ${rc.status}（注意：v4 限额已生效）`);
}

// 1) 部署 v5
const data = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000] });
const est = await ev.estimateGas({ account: account.address, data });
console.log(`\nestimateGas ${est}`);
const h = await ew.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000], gas: (est * 115n) / 100n });
const rc = await ev.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const V = rc.contractAddress;
console.log(`v5 ${V}  gasUsed ${rc.gasUsed}`);

const r = async (f) => await ev.readContract({ address: V, abi: art.abi, functionName: f });

// 2) 参数 + 充值
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setRiskParams', args: [500n, 5_000_000n], gas: 200_000n }), 'setRiskParams');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 300n, 200n, false], gas: 200_000n }), 'setParams');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setOutflowLimits', args: [2_000_000n, 5_000_000n, 7_200n], gas: 200_000n }), 'setOutflowLimits(单笔2U / 窗口5U / 7200块)');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setGuardian', args: [account.address], gas: 200_000n }), 'setGuardian');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setAnomalyParams', args: [5_000n, 3n], gas: 200_000n }), 'setAnomalyParams(异常阈值 50% / 3 次自动暂停)');

const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
const dep = (bal * 8n) / 10n;
await send(() => ew.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [V, dep] }), 'approve');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'deposit', args: [dep], gas: 250_000n }), `deposit ${(Number(dep) / 1e6).toFixed(4)} USDC`);
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setCallbackSender', args: [GUARD], gas: 250_000n }), 'setCallbackSender');

// 3) 实测四道门
console.log('\n=== 出金护栏实测 ===');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'withdrawUSDC', args: [3_000_000n], gas: 300_000n }), '取 3 USDC（超过单笔上限 2U）', true);
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'withdrawUSDC', args: [1_000_000n], gas: 300_000n }), '取 1 USDC（额度内）');

await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'freezeOutflow', args: [true], gas: 200_000n }), '监护人冻结出金');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'withdrawUSDC', args: [1_000_000n], gas: 300_000n }), '冻结后再取 1 USDC', true);
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'freezeOutflow', args: [false], gas: 200_000n }), '解冻');

// 异常缺口：把阈值调到 10bps（当前缺口约 100bps），并把 callbackSender 临时设为签名以便直调 record
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setAnomalyParams', args: [10n, 3n], gas: 200_000n }), '阈值调到 10bps（模拟异常判断）');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setCallbackSender', args: [account.address], gas: 250_000n }), 'callbackSender 临时设为签名');
const gapNow = await r('gapBps');
const before = Number(await r('rounds'));
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'record', args: [account.address, 1n, 0n, 0n, 500n], gas: 800_000n }), `直调 record（当前缺口 ${gapNow}bps > 阈值 10bps）`, true);
const after = Number(await r('rounds'));
console.log(`  轮次 ${before} → ${after}  异常计数 ${await r('anomalies')}  跳过 ${await r('skipped')}  暂停 ${await r('paused')}`);
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setAnomalyParams', args: [5_000n, 3n], gas: 200_000n }), '阈值恢复 50%');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setCallbackSender', args: [GUARD], gas: 250_000n }), 'callbackSender 恢复为护栏');

console.log(`\nv5 最终：USDC ${(Number(await r('usdcBalance')) / 1e6).toFixed(4)}  gap ${await r('gapBps')}bps  单笔上限 ${(Number(await r('maxWithdrawPerTx')) / 1e6).toFixed(2)}U  窗口上限 ${(Number(await r('maxWithdrawPerWindow')) / 1e6).toFixed(2)}U`);

S['sepolia:RebalanceVaultV4'] = OLD;
S['sepolia:RebalanceVault'] = V;
if (!Array.isArray(S['sepolia:RebalanceVaultHistory'])) S['sepolia:RebalanceVaultHistory'] = [];
S['sepolia:RebalanceVaultHistory'].push(OLD);
writeFileSync(SF, JSON.stringify(S, null, 2));
console.log(`state → ${V}`);
