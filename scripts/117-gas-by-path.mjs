// 按路径分桶量 gas：早退 / 开候选 / 开火 / 含自补，各自的实际 gasUsed
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardOpt'];
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const head = Number(await las.getBlockNumber());
const SPAN = 4000;
const byTx = new Map();

for (const name of ['CandidateOpened', 'CandidateExpired', 'Fired', 'SelfFunded', 'CandidatePersisting']) {
  const ev = gabi.find((x) => x.type === 'event' && x.name === name);
  if (!ev) continue;
  const sig = `event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
  try {
    const logs = await las.getLogs({ address: GUARD, event: parseAbiItem(sig), fromBlock: BigInt(head - SPAN), toBlock: BigInt(head) });
    for (const l of logs) {
      const e = byTx.get(l.transactionHash) ?? { kinds: new Set(), block: Number(l.blockNumber) };
      e.kinds.add(name);
      byTx.set(l.transactionHash, e);
    }
  } catch (e) {
    console.log(`取 ${name} 失败：${e.message.slice(0, 60)}`);
  }
}

console.log(`最近 ${SPAN} 块内护栏被调用 ${byTx.size} 次（按交易去重）\n`);
const rows = [];
for (const [tx, e] of byTx) {
  const rc = await las.getTransactionReceipt({ hash: tx });
  rows.push({ tx, gas: Number(rc.gasUsed), kinds: [...e.kinds], block: e.block });
}
rows.sort((a, b) => a.block - b.block);

const bucket = (r) => {
  if (r.kinds.includes('SelfFunded') && r.kinds.length === 1) return '仅自补';
  if (r.kinds.includes('Fired')) return r.kinds.includes('SelfFunded') ? '开火+自补' : '开火';
  if (r.kinds.includes('CandidateOpened')) return r.kinds.includes('SelfFunded') ? '开候选+自补' : '开候选';
  if (r.kinds.includes('CandidateExpired')) return '作废';
  return '早退（无事件/仅持久）';
};
const groups = {};
for (const r of rows) {
  const b = bucket(r);
  (groups[b] ??= []).push(r.gas);
}
console.log('路径'.padEnd(18), '次数', '最小', '中位', '最大', '成本@102gwei');
for (const [k, v] of Object.entries(groups)) {
  v.sort((a, b) => a - b);
  const med = v[Math.floor(v.length / 2)];
  console.log(
    k.padEnd(18),
    String(v.length).padEnd(4),
    String(v[0]).padEnd(7),
    String(med).padEnd(7),
    String(v.at(-1)).padEnd(7),
    (med * 102e-9).toFixed(5)
  );
}
console.log('\n（"早退"这一档只有链上没 emit 事件的调用才统计得到；未 emit 的 react 在本表里看不见）');
console.log('参考：优化前同环境实测 128,405 gas');
