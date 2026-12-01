// 策略插槽切换测试（用公共层，幂等可重跑）
// 用法：node scripts/168-switch-test.mjs [--to=breaker|rebalance] [--roundtrip]
import { addr, A, pub, lasnaWallet, abiOf, send, short } from '../src/lib/chain.mjs';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}`));
const gAbi = abiOf('WindowGuardV3');
const G = A.guard;
const REB = addr('sepolia:RebalanceVault');
const BRK = addr('sepolia:PauseSwitch');

const recorder = () => pub.readContract({ address: G, abi: gAbi, functionName: 'recorder' });
const switchTo = async (to, label) => {
  await send(
    lasnaWallet.writeContract({ address: G, abi: gAbi, functionName: 'setRecorder', args: [to], gasPrice: 110_000_000_000n, gas: 200_000n }),
    { label, client: pub },
  );
  const now = await recorder();
  const ok = now.toLowerCase() === to.toLowerCase();
  console.log(`  ${ok ? '✅' : '❌'} 链上 recorder = ${short(now)}（期望 ${short(to)}）`);
  if (!ok) throw new Error('recorder 未生效');
  return now;
};

const before = await recorder();
console.log(`启动：recorder = ${short(before)}`);

const target = arg('to')?.split('=')[1];
if (target === 'breaker') {
  await switchTo(BRK, '切到熔断开关');
} else if (target === 'rebalance') {
  await switchTo(REB, '切回再平衡');
} else if (arg('roundtrip')) {
  await switchTo(BRK, '① 再平衡 → 熔断开关');
  await switchTo(REB, '② 熔断开关 → 再平衡');
} else {
  console.log('未指定动作。可选：--to=breaker | --to=rebalance | --roundtrip');
}

// 复核护栏参数未受影响
const p = await Promise.all(['minGapBps', 'confirmBlocks', 'cooldownBlocks', 'firedCount'].map(async (f) => {
  try { return Number(await pub.readContract({ address: G, abi: gAbi, functionName: f })); } catch { return null; }
}));
console.log(`护栏参数：floor ${p[0]}bps · confirm ${p[1]} 块 · cooldown ${p[2]} 块 · fired ${p[3]}`);
