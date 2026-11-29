// A4：15 个样本全算 baseFee 涨幅，检验 12s / 24s 两组能否被它分开
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const rec = STATE['sepolia:LoopRecorderLite'];
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');

const head = await pub.getBlockNumber();
const logs = await pub.getLogs({ address: rec, event: SAMPLE, fromBlock: head - 4000n, toBlock: head });

const rows = [];
for (const l of logs) {
  const a = l.args;
  const delay = Number(a.callbackTs) - Number(a.reactiveTs);
  const ob = BigInt(a.originBlock);
  const [b0, b1, b2] = await Promise.all([
    pub.getBlock({ blockNumber: ob, includeTransactions: false }),
    pub.getBlock({ blockNumber: ob + 1n, includeTransactions: false }),
    pub.getBlock({ blockNumber: ob + 2n, includeTransactions: false }),
  ]);
  const f0 = Number(b0.baseFeePerGas ?? 0n);
  const f1 = Number(b1.baseFeePerGas ?? 0n);
  const f2 = Number(b2.baseFeePerGas ?? 0n);
  rows.push({ origin: Number(ob), delay, rise1: (f1 / f0 - 1) * 100, rise2: (f2 / f0 - 1) * 100, f0, f1, f2 });
}

console.log('origin      delay  源块后1块涨幅  后2块涨幅');
for (const r of rows) {
  console.log(`${String(r.origin).padEnd(11)} +${String(r.delay).padEnd(4)} ${(r.rise1.toFixed(2) + '%').padEnd(13)} ${r.rise2.toFixed(2)}%`);
}

const fast = rows.filter((r) => r.delay <= 13);
const slow = rows.filter((r) => r.delay >= 24);
const avg = (a, k) => (a.length ? a.reduce((x, r) => x + r[k], 0) / a.length : 0);
console.log(`\n12s 组 n=${fast.length}  后1块涨幅均值 ${avg(fast, 'rise1').toFixed(2)}%  (min ${Math.min(...fast.map((r) => r.rise1)).toFixed(2)}%)`);
console.log(`24s 组 n=${slow.length}  后1块涨幅均值 ${avg(slow, 'rise1').toFixed(2)}%  (min ${Math.min(...slow.map((r) => r.rise1)).toFixed(2)}%)`);
const overlap = fast.filter((r) => r.rise1 >= Math.min(...slow.map((s) => s.rise1))).length;
console.log(`\n12s 组里涨幅 >= 24s 组最小涨幅的样本数: ${overlap}/${fast.length}  → 两组${overlap === 0 ? '完全可分' : '有重叠，不能单独解释'}`);
