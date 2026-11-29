// 量不同单笔规模下的 rebalance gas，找能塞进现有回调预算的最大规模
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'RebalanceVault.json'), 'utf8'));
const V = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'))['sepolia:RebalanceVault'];

const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

console.log(`金库 ${V}`);
for (const usdc of [0.25, 0.5, 1.0]) {
  const raw = BigInt(Math.round(usdc * 1e6));
  const h1 = await evWal.writeContract({ address: V, abi: art.abi, functionName: 'setParams', args: [raw, 50n, 20n, 0n, 200n, false], gas: 200_000n });
  await ev.waitForTransactionReceipt({ hash: h1 });
  const pv = await ev.readContract({ address: V, abi: art.abi, functionName: 'preview', args: [raw] });
  try {
    const h2 = await evWal.writeContract({ address: V, abi: art.abi, functionName: 'debugRebalance', args: [], gas: 3_000_000n });
    const rc = await ev.waitForTransactionReceipt({ hash: h2 });
    const need = Number(rc.gasUsed) - 21000;
    console.log(`  ${usdc} USDC → 回款 ${(Number(pv[1]) / 1e6).toFixed(6)}（净利 ${pv[2]}bps）  gasUsed ${rc.gasUsed}  回调需 ≈${need}  ${need <= 975000 ? '✅ 能进现有预算' : '❌ 超预算'}`);
  } catch (e) {
    console.log(`  ${usdc} USDC → 执行失败：${(e.shortMessage ?? e.message).slice(0, 120)}`);
  }
}
