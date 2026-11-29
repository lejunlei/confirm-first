// 同路径 A/B：把旧合约与新合约的 react 交易按路径分桶，逐档对比
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const TARGETS = [
  ['旧版 0x079b（无自补、无冷却、未打包）', STATE['lasna:WindowGuardV3']],
  ['自给自足 0x79e9（有自补、无冷却）', STATE['lasna:WindowGuardSelfFund']],
  ['优化版 0x18d7（自补+冷却+打包）', STATE['lasna:WindowGuardOpt']],
];

async function costs(addr, span = 6000) {
  const head = Number(await las.getBlockNumber());
  const byTx = new Map();
  for (const name of ['CandidateOpened', 'CandidateExpired', 'Fired', 'SelfFunded', 'CandidatePersisting']) {
    const ev = gabi.find((x) => x.type === 'event' && x.name === name);
    if (!ev) continue;
    const sig = `event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
    try {
      const logs = await las.getLogs({ address: addr, event: parseAbiItem(sig), fromBlock: BigInt(head - span), toBlock: BigInt(head) });
      for (const l of logs) {
        const e = byTx.get(l.transactionHash) ?? new Set();
        e.add(name);
        byTx.set(l.transactionHash, e);
      }
    } catch {}
  }
  const rows = [];
  for (const [tx, kinds] of byTx) {
    const rc = await las.getTransactionReceipt({ hash: tx });
    rows.push({ gas: Number(rc.gasUsed), kinds });
  }
  const bucket = (kinds) => {
    const has = (n) => kinds.has(n);
    if (has('Fired')) return has('SelfFunded') ? '开火+自补' : '开火';
    if (has('CandidateOpened')) return has('SelfFunded') ? '开候选+自补' : '开候选';
    if (has('CandidateExpired')) return has('SelfFunded') ? '作废+自补' : '作废';
    return has('SelfFunded') ? '仅自补' : '仅持久';
  };
  const g = {};
  for (const r of rows) (g[bucket(r.kinds)] ??= []).push(r.gas);
  for (const k of Object.keys(g)) g[k].sort((a, b) => a - b);
  return { groups: g, total: rows.length };
}

const out = {};
for (const [label, addr] of TARGETS) {
  if (!addr) continue;
  const { groups, total } = await costs(addr);
  out[label] = { groups, total };
  console.log(`\n${label}`);
  console.log(`  ${addr}   共 ${total} 次被调用`);
  for (const [k, v] of Object.entries(groups)) {
    const med = v[Math.floor(v.length / 2)];
    console.log(`    ${k.padEnd(12)} n=${String(v.length).padEnd(3)} 中位 ${String(med).padEnd(7)} 区间 ${v[0]}~${v.at(-1)}`);
  }
}

console.log('\n===== 同路径对比（中位数）=====');
const paths = ['开候选', '开火', '作废'];
for (const p of paths) {
  const vals = TARGETS.map(([label]) => {
    const g = out[label]?.groups ?? {};
    for (const [k, v] of Object.entries(g)) if (k === p || k.startsWith(p + '+')) return v[Math.floor(v.length / 2)];
    return null;
  });
  if (vals.every((v) => v == null)) continue;
  console.log(`${p}: 旧 ${vals[0] ?? '—'}  |  自给自足 ${vals[1] ?? '—'}  |  优化版 ${vals[2] ?? '—'}`);
}
