// 驱动护栏：逐块打 swap，观察 候选 → 持续 → 开火 的漏斗。
// 期望：gap 一直在成本地板之上时，第 1 块只开候选，第 confirmBlocks 块后才开火。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';
import { ensureReady } from '../src/testnet/ensure-ready.mjs';

const ROUNDS = Number(process.argv.find((a) => a.startsWith('--rounds='))?.split('=')[1] ?? 4);
const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));
const GUARD = STATE['lasna:WindowGuard'];
if (!GUARD) throw new Error('还没部署 WindowGuard（先跑 53-deploy-guard.mjs）');

const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const SEP = 'https://ethereum-sepolia.publicnode.com';
const sep = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
const sepW = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const pairA = STATE['sepolia:HarnessPair'];
const pairB = STATE['sepolia:HarnessPair#2'];
const guardAbi = art('WindowGuard').abi;
const funnel = async () => ({
  candidates: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'candidateCount' })),
  expired: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'expiredCount' })),
  fired: Number(await las.readContract({ address: GUARD, abi: guardAbi, functionName: 'firedCount' })),
});

console.log(`护栏 ${GUARD}`);
// 硬前置：三本账（欠费会被拉黑）+ 两个池子预热（否则 react() 恒早退）
await ensureReady({
  account,
  guard: GUARD,
  pairA,
  pairB,
  pairAbi: art('HarnessPair').abi,
  recorder: STATE['sepolia:LoopRecorderLite'],
  minReserves: 0.08,
});
console.log('起始漏斗:', await funnel());

const EVENTS = ['CandidateOpened', 'CandidatePersisting', 'CandidateExpired', 'Fired'];
const logsOf = async () => {
  const head = await las.getBlockNumber();
  const out = [];
  for (const name of EVENTS) {
    const ev = guardAbi.find((x) => x.type === 'event' && x.name === name);
    const logs = await las.getLogs({
      address: GUARD,
      event: parseAbiItem(`event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`),
      fromBlock: head - 3000n,
      toBlock: head,
    });
    for (const l of logs) out.push({ name, block: Number(l.blockNumber), args: l.args });
  }
  return out.sort((a, b) => a.block - b.block);
};

for (let i = 0; i < ROUNDS; i++) {
  // 必须两个池子交替打：RC 要两边都见过事件才算得出价差（否则 poolB.seen 恒 false）
  const useA = i % 2 === 0;
  const h = useA
    ? await sepW.writeContract({ address: pairA, abi: art('HarnessPair').abi, functionName: 'swap0for1', args: [2_000n * 10n ** 6n], gas: 150_000n })
    : await sepW.writeContract({ address: pairB, abi: art('HarnessPair').abi, functionName: 'swap1for0', args: [2n * 10n ** 17n], gas: 150_000n });
  const r = await sep.waitForTransactionReceipt({ hash: h });
  console.log(`#${i + 1} ${useA ? 'pairA' : 'pairB'} swap 落块 ${r.blockNumber}  tx ${h.slice(0, 12)}…`);
  await new Promise((res) => setTimeout(res, 20000));
  console.log('   漏斗:', await funnel());
}

console.log('\n事件序列：');
for (const e of await logsOf()) {
  const a = e.args ?? {};
  console.log(`  block ${e.block}  ${e.name}  ${JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k]) => isNaN(Number(k))).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v])))}`);
}
