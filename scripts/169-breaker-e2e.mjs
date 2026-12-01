// 端到端证明：护栏 → 回调 → 熔断开关 → 靶子真的被暂停
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, encodeDeployData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const SF = path.join(ROOT, 'data', 'deploy-state.json');
const S = JSON.parse(readFileSync(SF, 'utf8'));
const G = S['lasna:WindowGuardBuy'];
const BRK = S['sepolia:PauseSwitch'];
const REB = S['sepolia:RebalanceVault'];

const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const brkArt = JSON.parse(readFileSync(path.join(ROOT, 'build', 'PauseSwitch.json'), 'utf8'));
const dmArt = JSON.parse(readFileSync(path.join(ROOT, 'build', 'DemoMachine.json'), 'utf8'));

const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 40000 }) });
const ew = createWalletClient({ chain: sepolia, account, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 40000 }) });
const LAS = 'https://lasna-rpc.rnk.dev/';
const lasna = defineChain({ id: 5318007, name: 'L', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 40000 }) });
const lw = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 40000 }) });
const GP = 110_000_000_000n;

const gnum = async (f) => Number(await pub.readContract({ address: G, abi: gAbi, functionName: f }));
const brk = async (f) => await ev.readContract({ address: BRK, abi: brkArt.abi, functionName: f });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ① 部署靶子
const data = encodeDeployData({ abi: dmArt.abi, bytecode: dmArt.bytecode, args: [] });
const est = await ev.estimateGas({ account: account.address, data });
const h0 = await ew.deployContract({ abi: dmArt.abi, bytecode: dmArt.bytecode, args: [], gas: (est * 140n) / 100n });
const rc0 = await ev.waitForTransactionReceipt({ hash: h0 });
const DM = rc0.contractAddress;
console.log(`靶子 DemoMachine → ${DM}  gasUsed ${rc0.gasUsed}`);

// ② 把熔断开关指向靶子并武装
const h1 = await ew.writeContract({ address: BRK, abi: brkArt.abi, functionName: 'setConfig', args: [DM, true, false], gas: 400_000n });
console.log('配置 breaker →', (await ev.waitForTransactionReceipt({ hash: h1 })).status);
console.log(`  armed=${await brk('armed')} target=${await brk('target')}`);

// ③ 切护栏的 recorder 到熔断开关
const before = await pub.readContract({ address: G, abi: gAbi, functionName: 'recorder' });
const h2 = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setRecorder', args: [BRK], gasPrice: GP, gas: 200_000n });
const rc2 = await pub.waitForTransactionReceipt({ hash: h2 });
console.log(`切换 recorder ${before} → ${BRK}  tx ${h2}  block ${rc2.blockNumber}`);

// ④ 临时把地板降到 5bps 好让它真的开一枪
const floorBefore = await gnum('minGapBps');
const confirmBefore = await gnum('confirmBlocks');
const firedBefore = await gnum('firedCount');
const h3 = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setParams', args: [5n, BigInt(confirmBefore)], gasPrice: GP, gas: 150_000n });
await pub.waitForTransactionReceipt({ hash: h3 });
console.log(`地板 ${floorBefore} → 5 bps（临时），等待开火…`);

// ⑤ 等它开火（最多 4 分钟）
let tripped = false;
const deadline = Date.now() + 240_000;
while (Date.now() < deadline) {
  await sleep(6000);
  const fired = await gnum('firedCount');
  const trips = Number(await brk('trips'));
  const paused = await ev.readContract({ address: DM, abi: dmArt.abi, functionName: 'paused' });
  if (fired !== firedBefore) console.log(`  开火 +${fired - firedBefore}（fired=${fired}）trips=${trips} 靶子 paused=${paused}`);
  if (paused) { tripped = true; break; }
}

const finalPaused = await ev.readContract({ address: DM, abi: dmArt.abi, functionName: 'paused' });
const finalTrips = Number(await brk('trips'));
const finalArmed = await brk('armed');
console.log(`\n靶子 paused=${finalPaused} · trips=${finalTrips} · breaker armed=${finalArmed}（触发后应自动解除武装）`);

// ⑥ 复原：地板回原值；recorder 回再平衡
try {
  const h4 = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setParams', args: [BigInt(floorBefore), BigInt(confirmBefore)], gasPrice: GP, gas: 150_000n });
  await pub.waitForTransactionReceipt({ hash: h4 });
  console.log(`地板已恢复 ${floorBefore} bps`);
} catch (e) {
  console.log('❌ 恢复地板失败：' + (e.shortMessage ?? e.message));
}
const h5 = await lw.writeContract({ address: G, abi: gAbi, functionName: 'setRecorder', args: [REB], gasPrice: GP, gas: 200_000n });
await pub.waitForTransactionReceipt({ hash: h5 });
console.log(`recorder 已回到再平衡 ${await pub.readContract({ address: G, abi: gAbi, functionName: 'recorder' })}`);

S['sepolia:DemoMachine'] = DM;
writeFileSync(SF, JSON.stringify(S, null, 2));
writeFileSync(path.join(ROOT, 'data', 'breaker-test.json'), JSON.stringify({
  at: new Date().toISOString(), demoMachine: DM, breaker: BRK, guard: G,
  tripped, finalPaused, finalTrips, finalArmed,
  switchTx: h2, firedBefore,
}, null, 2));
console.log('\n结果 → data/breaker-test.json');
