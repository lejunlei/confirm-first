// 部署加固版 RebalanceVault v2：量 gas、验保本线、验薄边际跳过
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
const OLD = STATE['sepolia:RebalanceVault'];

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

// 1) 先把旧金库的钱取出来
const oldBal = await ev.readContract({ address: OLD, abi: art.abi, functionName: 'usdcBalance' });
if (oldBal > 0n) await send(() => ew.writeContract({ address: OLD, abi: art.abi, functionName: 'withdrawUSDC', args: [oldBal], gas: 200_000n }), `旧金库取回 ${(Number(oldBal) / 1e6).toFixed(4)} USDC`);

// 2) 部署 v2
const { encodeDeployData } = await import('viem');
const data = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000] });
const est = await ev.estimateGas({ account: account.address, data });
console.log(`\nestimateGas ${est}  → 用 ${(Number(est) * 1.15 / 1e6).toFixed(1)}M 部署`);
const h = await ew.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [PROXY, USDC, WETH, ROUTER, POOL_A, POOL_B, 500, 3000], gas: (est * 115n) / 100n });
const rc = await ev.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const V = rc.contractAddress;
console.log(`v2 部署 ${V}  gasUsed ${rc.gasUsed}`);

// 3) 参数：价格上限 500bps、单轮硬顶 5 USDC
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setRiskParams', args: [500n, 5_000_000n], gas: 120_000n }), 'setRiskParams(推价上限 5% / 单轮上限 5 USDC)');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 0n, 200n, false], gas: 120_000n }), 'setParams(1 USDC / 50bps)');

// 4) 充值
const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
const dep = (bal * 8n) / 10n;
console.log(`\n签名 USDC ${(Number(bal) / 1e6).toFixed(4)} → 存入 ${(Number(dep) / 1e6).toFixed(4)}`);
await send(() => ew.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [V, dep] }), 'approve');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'deposit', args: [dep], gas: 200_000n }), 'deposit');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setCallbackSender', args: [GUARD], gas: 200_000n }), 'setCallbackSender');

// 5) 预估价差与利润
const pv = await ev.readContract({ address: V, abi: art.abi, functionName: 'preview', args: [1_000_000n] });
console.log(`\n预估：1 USDC → ${(Number(pv[1]) / 1e6).toFixed(6)} USDC  净利 ${pv[2]} bps`);
console.log(`价格上限 ${await ev.readContract({ address: V, abi: art.abi, functionName: 'priceMoveBps' })} bps  单轮硬顶 ${(Number(await ev.readContract({ address: V, abi: art.abi, functionName: 'maxTradeUsdc' })) / 1e6).toFixed(2)} USDC`);

// 6) 第 1 轮：量 gas（有价格上限后应该显著低于 1.15M）
console.log('\n=== 第 1 轮 debugRebalance（有价格上限）===');
try {
  const r = await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'debugRebalance', args: [], gas: 4_000_000n }), 'debugRebalance');
  console.log(`  回调路径需 ≈ ${Number(r.gasUsed) - 21000} gas（旧版无上限时首次 1,132,246）`);
  console.log(`  回款 ${(Number(await ev.readContract({ address: V, abi: art.abi, functionName: 'lastUsdcOut' })) / 1e6).toFixed(6)}  净利 ${await ev.readContract({ address: V, abi: art.abi, functionName: 'lastProfitBps' })} bps`);
} catch (e) { console.log('  失败：', (e.shortMessage ?? e.message).slice(0, 160)); }

// 7) 验保本线：把 minProfitBps 提到 5000（50%），本轮应当回滚
console.log('\n=== 验「保本线」：要求 50% 净利，应当回滚 ===');
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 5000n, 20n, 0n, 200n, false], gas: 120_000n }), 'setParams(minProfit 5000bps)');
try {
  const h2 = await ew.writeContract({ address: V, abi: art.abi, functionName: 'debugRebalance', args: [], gas: 4_000_000n });
  const rc2 = await ev.waitForTransactionReceipt({ hash: h2 });
  console.log(`  结果 ${rc2.status}  gasUsed ${rc2.gasUsed}  ${rc2.status === 'reverted' ? '✅ 被拦住（本金未动，只损 gas）' : '❌ 不该成功'}`);
} catch (e) { console.log('  ✅ 拦住：', (e.shortMessage ?? e.message).slice(0, 120)); }
console.log(`  轮次 ${await ev.readContract({ address: V, abi: art.abi, functionName: 'rounds' })}  USDC ${(Number(await ev.readContract({ address: V, abi: art.abi, functionName: 'usdcBalance' })) / 1e6).toFixed(6)}`);

// 8) 恢复参数
await send(() => ew.writeContract({ address: V, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 50n, 20n, 300n, 200n, false], gas: 120_000n }), 'setParams 恢复(50bps/冷却300)');

STATE['sepolia:RebalanceVault'] = V;
STATE['sepolia:RebalanceVaultV1'] = OLD;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log(`\n已写入 state：sepolia:RebalanceVault = ${V}（v1 存为 sepolia:RebalanceVaultV1）`);
