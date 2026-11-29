// 从指定块回填护栏事件（关机期间也能补）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const FROM = BigInt(process.argv.find((a) => a.startsWith('--from='))?.split('=')[1] ?? 9443342);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardV3'];
const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const pub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const head = await pub.getBlockNumber();
console.log(`护栏 ${GUARD}`);
console.log(`扫块 ${FROM} .. ${head}（${head - FROM} 块）\n`);

const events = {};
for (const name of ['CandidateOpened', 'CandidatePersisting', 'CandidateExpired', 'Fired']) {
  const ev = abi.find((x) => x.type === 'event' && x.name === name);
  const sig = `event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
  const logs = [];
  for (let start = FROM; start <= head; start += 5000n) {
    const end = start + 4999n > head ? head : start + 4999n;
    try {
      const got = await pub.getLogs({ address: GUARD, event: parseAbiItem(sig), fromBlock: start, toBlock: end });
      logs.push(...got);
    } catch (e) {
      console.log(`  取 ${name} 失败：${e.message.slice(0, 90)}`);
    }
  }
  events[name] = logs;
}

for (const [name, logs] of Object.entries(events)) {
  if (!logs.length) { console.log(`${name.padEnd(20)} 0 条`); continue; }
  console.log(`${name.padEnd(20)} ${logs.length} 条`);
  for (const l of logs.slice(-6)) {
    const a = l.args ?? {};
    const parts = Object.entries(a).filter(([k]) => Number.isNaN(Number(k))).map(([k, v]) => `${k}=${v}`);
    console.log(`   块 ${l.blockNumber}  ${parts.join('  ')}  tx ${l.transactionHash.slice(0, 12)}…`);
  }
}

const num = async (fn) => Number(await pub.readContract({ address: GUARD, abi, functionName: fn }));
console.log(`\n当前计数：候选 ${await num('candidateCount')} / 作废 ${await num('expiredCount')} / 开火 ${await num('firedCount')}`);
