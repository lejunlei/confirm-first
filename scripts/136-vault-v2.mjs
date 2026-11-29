// 一次做完：部署带 debugBuy 的金库 → 充 USDC → 脱钩验证买入 → 绑定护栏
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8'));
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const GUARD = STATE['lasna:WindowGuardBuy'];
const OLD_VAULT = STATE['sepolia:AutoBuyVault'];
const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const POOL_005 = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'; // 0.05% 池，用来读 slot0
const QUOTER = '0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3'; // 已弃用（QuoterV2 在合约里跑不通）
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';

const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const send = async (fn, label) => {
  const h = await fn();
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  ${label}: ${rc.status}  gasUsed ${rc.gasUsed}`);
  if (rc.status !== 'success') throw new Error(`${label} 失败 tx=${h}`);
  return rc;
};

// 1) 把旧金库的 USDC 取回来
const oldBal = await ev.readContract({ address: OLD_VAULT, abi: art.abi, functionName: 'usdcBalance' });
console.log(`旧金库 USDC ${(Number(oldBal) / 1e6).toFixed(2)}`);
if (oldBal > 0n) {
  await send(() => evWal.writeContract({ address: OLD_VAULT, abi: art.abi, functionName: 'withdrawUSDC', args: [oldBal], gas: 200_000n }), '旧金库取回');
}

// 2) 部署新金库（带 debugBuy）
const h = await evWal.deployContract({
  abi: art.abi, bytecode: art.bytecode,
  args: [PROXY, USDC, WETH, ROUTER, POOL_005, 500],
  gas: 12_000_000n,
});
const rc = await ev.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const vault = rc.contractAddress;
console.log(`新金库 ${vault}  gasUsed ${rc.gasUsed}`);

// 3) 充值 + 参数
const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
const fund = (bal * 9n) / 10n;
console.log(`签名 USDC ${(Number(bal) / 1e6).toFixed(2)} → 存入 ${(Number(fund) / 1e6).toFixed(2)}`);
await send(() => evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [vault, fund] }), 'approve');
await send(() => evWal.writeContract({ address: vault, abi: art.abi, functionName: 'deposit', args: [fund], gas: 200_000n }), 'deposit');
await send(() => evWal.writeContract({ address: vault, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 3n, 0n, 200n, false], gas: 200_000n }), 'setParams(1U/3次/冷却0/滑点2%)');

// 4) 脱钩验证：直接 debugBuy
console.log('\n=== 脱钩验证 debugBuy() ===');
try {
  await send(() => evWal.writeContract({ address: vault, abi: art.abi, functionName: 'debugBuy', args: [], gas: 600_000n }), 'debugBuy');
  const buys = await ev.readContract({ address: vault, abi: art.abi, functionName: 'buys' });
  const wethB = await ev.readContract({ address: vault, abi: art.abi, functionName: 'wethBalance' });
  const avg = await ev.readContract({ address: vault, abi: art.abi, functionName: 'avgPriceE18' });
  console.log(`  ✅ 买入成功：buys=${buys} WETH=${(Number(wethB) / 1e18).toFixed(8)} 均价=${(Number(avg) / 1e18).toFixed(0)} USDC/WETH`);
} catch (e) {
  console.log('  ❌ 脱钩验证失败：', (e.shortMessage ?? e.message).slice(0, 200));
}

// 5) 绑定护栏（三处）
await send(() => evWal.writeContract({ address: vault, abi: art.abi, functionName: 'setCallbackSender', args: [GUARD], gas: 200_000n }), 'vault.setCallbackSender');
await las.waitForTransactionReceipt({ hash: await lasWal.writeContract({ address: GUARD, abi: gAbi, functionName: 'setRecorder', args: [vault], gasPrice: 102_000_000_000n, gas: 80_000n }) });
console.log(`  guard.recorder → ${await las.readContract({ address: GUARD, abi: gAbi, functionName: 'recorder' })}`);

STATE['sepolia:AutoBuyVault'] = vault;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log(`\n已写入 deploy-state.json（sepolia:AutoBuyVault = ${vault}）`);
