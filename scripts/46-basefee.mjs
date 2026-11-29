// A3：验证"baseFee 上调导致回调错过一个块"的假设
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const rec = STATE['sepolia:LoopRecorderLite'];
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const blocks = [12220754n, 12220761n, 12220764n, 12220750n, 12220757n, 12220767n];
console.log('块号      时间戳     baseFee(wei)   相对上块   打包的 tx 数');
for (const b of blocks) {
  const cur = await pub.getBlock({ blockNumber: b, includeTransactions: false });
  const prev = await pub.getBlock({ blockNumber: b - 1n, includeTransactions: false });
  const curFee = cur.baseFeePerGas ?? 0n;
  const prevFee = prev.baseFeePerGas ?? 0n;
  const delta = Number(curFee - prevFee);
  console.log(`${String(b).padEnd(10)} ${String(Number(cur.timestamp)).padEnd(11)} ${String(curFee).padEnd(14)} ${(delta >= 0 ? '+' : '') + String(delta).padEnd(11)} ${cur.transactions.length}`);
}

// 对 24s 的三次，看"被错过的那个块"的 baseFee 是不是高于回调价
const missed = [
  { origin: 12220754n, cb: 12220756n },
  { origin: 12220761n, cb: 12220763n },
  { origin: 12220764n, cb: 12220766n },
];
console.log('\n24s 组：源块 → 被错过的块 → 落地块 的 baseFee');
for (const m of missed) {
  const o = await pub.getBlock({ blockNumber: m.origin, includeTransactions: false });
  const miss = await pub.getBlock({ blockNumber: m.origin + 1n, includeTransactions: false });
  const land = await pub.getBlock({ blockNumber: m.cb, includeTransactions: false });
  console.log(
    `origin#${m.origin} fee=${o.baseFeePerGas}  missed#${m.origin + 1n} fee=${miss.baseFeePerGas} ${miss.baseFeePerGas > o.baseFeePerGas ? '(更高 → 装不下)' : ''}  landed#${m.cb} fee=${land.baseFeePerGas}`
  );
}
