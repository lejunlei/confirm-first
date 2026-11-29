// 盯 V3 护栏：真实池子上有没有信号，护栏怎么判。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const MINUTES = Number(process.argv.find((a) => a.startsWith('--minutes='))?.split('=')[1] ?? 12);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardV3'];
const REC = STATE['sepolia:LoopRecorderV3'];
const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({
  id: 5318007, name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const num = async (fn) => Number(await las.readContract({ address: GUARD, abi, functionName: fn }));

console.log(`V3 护栏 ${GUARD}（真实池子 0.05% ↔ 1%）`);
const poolA = await las.readContract({ address: GUARD, abi, functionName: 'poolA' });
const poolB = await las.readContract({ address: GUARD, abi, functionName: 'poolB' });
console.log(`  池A seen=${poolA[3]}  sqrtP=${poolA[1]}   池B seen=${poolB[3]}  sqrtP=${poolB[1]}`);
console.log(`  minGap=${await num('minGapBps')}bps  confirmBlocks=${await num('confirmBlocks')}`);
console.log(`  计数器：candidates=${await num('candidateCount')} expired=${await num('expiredCount')} fired=${await num('firedCount')}\n`);

const evSig = (name) => {
  const ev = abi.find((x) => x.type === 'event' && x.name === name);
  return parseAbiItem(`event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`);
};
const seen = new Set();
const start = Date.now();
const end = start + MINUTES * 60_000;

while (Date.now() < end) {
  const head = await las.getBlockNumber();
  for (const name of ['CandidateOpened', 'CandidatePersisting', 'CandidateExpired', 'Fired']) {
    let logs = [];
    try {
      logs = await las.getLogs({ address: GUARD, event: evSig(name), fromBlock: head - 400n, toBlock: head });
    } catch { continue; }
    for (const l of logs) {
      const key = `${name}:${l.blockNumber}:${l.logIndex ?? 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = l.args ?? {};
      const el = Math.round((Date.now() - start) / 60000);
      console.log(`[+${el}m] 块 ${l.blockNumber}  ${name}  gap ${a.gapBps != null ? (Number(a.gapBps) / 100).toFixed(2) + '%' : '—'}${a.ageBlocks != null ? `  age ${a.ageBlocks}` : ''}${a.survivedBlocks != null ? `  撑了 ${a.survivedBlocks} 块` : ''}`);
    }
  }
  const s = { c: await num('candidateCount'), e: await num('expiredCount'), f: await num('firedCount') };
  process.stdout.write(`\r  [${String(Math.round((Date.now() - start) / 1000)).padStart(4)}s] candidates=${s.c} expired=${s.e} fired=${s.f}   `);
  await new Promise((r) => setTimeout(r, 12000));
}

console.log(`\n\n结束。计数器：candidates=${await num('candidateCount')} expired=${await num('expiredCount')} fired=${await num('firedCount')}`);
console.log(`记录合约 ${REC}`);
