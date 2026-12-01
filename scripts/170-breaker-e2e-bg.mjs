// 端到端：护栏 → 回调 → 熔断开关 → 靶子暂停（临时放开冷却与地板，结束时务必复原）
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const S = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = S['lasna:WindowGuardBuy'];
const BRK = S['sepolia:PauseSwitch'];
const REB = S['sepolia:RebalanceVault'];
const DM = S['sepolia:DemoMachine'];

const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const brkAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'PauseSwitch.json'), 'utf8')).abi;
const dmAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'DemoMachine.json'), 'utf8')).abi;

const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 40000 }) });
const ew = createWalletClient({ chain: sepolia, account, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 40000 }) });
const LAS = 'https://lasna-rpc.rnk.dev/';
const lasna = defineChain({ id: 5318007, name: 'L', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 40000 }) });
const lw = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 40000 }) });
const GP = 110_000_000_000n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gnum = async (f) => Number(await pub.readContract({ address: G, abi: gAbi, functionName: f }));
const lset = async (fn, args, gas = 200_000n) => {
  const h = await lw.writeContract({ address: G, abi: gAbi, functionName: fn, args, gasPrice: GP, gas });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  return { hash: h, status: rc.status };
};

const ORIG_FLOOR = 100, ORIG_CONFIRM = 2, ORIG_COOLDOWN = 600;

try {
  // 前置：breaker 指向靶子并武装
  let h = await ew.writeContract({ address: BRK, abi: brkAbi, functionName: 'setConfig', args: [DM, true, false], gas: 400_000n });
  await ev.waitForTransactionReceipt({ hash: h });
  console.log(`breaker armed → target ${DM}`);

  // 放行：冷却 5 块、地板 5bps
  console.log('临时放行：cooldown 5 · floor 5bps · confirm 2');
  await lset('setCooldown', [5n]);
  await lset('setParams', [5n, 2n], 150_000n);

  // 切换策略
  const sw = await lset('setRecorder', [BRK]);
  console.log(`recorder → breaker  ${sw.hash}`);

  const firedBefore = await gnum('firedCount');
  const tripsBefore = Number(await ev.readContract({ address: BRK, abi: brkAbi, functionName: 'trips' }));

  let done = false;
  const deadline = Date.now() + 25 * 60_000;
  let last = 0;
  while (Date.now() < deadline) {
    await sleep(7000);
    const fired = await gnum('firedCount');
    const trips = Number(await ev.readContract({ address: BRK, abi: brkAbi, functionName: 'trips' }));
    const paused = await ev.readContract({ address: DM, abi: dmAbi, functionName: 'paused' });
    if (fired !== last) {
      console.log(`  [${new Date().toISOString().slice(11, 19)}] fired=${fired} (+${fired - firedBefore}) trips=${trips} paused=${paused}`);
      last = fired;
    }
    if (paused) { done = true; break; }
  }

  const finalPaused = await ev.readContract({ address: DM, abi: dmAbi, functionName: 'paused' });
  const finalTrips = Number(await ev.readContract({ address: BRK, abi: brkAbi, functionName: 'trips' }));
  const finalArmed = await ev.readContract({ address: BRK, abi: brkAbi, functionName: 'armed' });
  console.log(`\n结果：靶子 paused=${finalPaused} · trips=${finalTrips} · armed=${finalArmed} · fired ${firedBefore}→${await gnum('firedCount')}`);
  writeFileSync(path.join(ROOT, 'data', 'breaker-test.json'), JSON.stringify({
    at: new Date().toISOString(), demoMachine: DM, breaker: BRK, guard: G,
    tripped: done, finalPaused, finalTrips, finalArmed, firedBefore, firedAfter: await gnum('firedCount'),
  }, null, 2));
} catch (e) {
  console.log('异常：' + (e.shortMessage ?? e.message));
} finally {
  // 无论如何复原
  try {
    await lset('setCooldown', [BigInt(ORIG_COOLDOWN)]);
    await lset('setParams', [BigInt(ORIG_FLOOR), BigInt(ORIG_CONFIRM)], 150_000n);
    await lset('setRecorder', [REB]);
    const hh = await ew.writeContract({ address: BRK, abi: brkAbi, functionName: 'setConfig', args: [REB, false, false], gas: 400_000n });
    await ev.waitForTransactionReceipt({ hash: hh });
    console.log(`\n已复原：floor ${await gnum('minGapBps')} · confirm ${await gnum('confirmBlocks')} · cooldown ${await gnum('cooldownBlocks')}`);
    console.log(`recorder = ${await pub.readContract({ address: G, abi: gAbi, functionName: 'recorder' })}（应为再平衡）`);
    console.log(`breaker armed=${await ev.readContract({ address: BRK, abi: brkAbi, functionName: 'armed' })}（应为 false）`);
  } catch (e) {
    console.log('❌ 复原失败，需手动处理：' + (e.shortMessage ?? e.message));
  }
}
