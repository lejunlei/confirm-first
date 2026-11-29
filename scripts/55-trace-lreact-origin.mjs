// 查 lREACT 是怎么到 0x4e73 的：二分找余额首次 >0 的块，再看那块谁转的。
import { createPublicClient, http, defineChain, formatEther } from 'viem';

const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const pub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const A = '0x4e73f4fbdaF0e37960CEE6885A8F5cFDC3619449';

const head = Number(await pub.getBlockNumber());
const balAt = async (b) => (await pub.getBalance({ address: A, blockNumber: BigInt(b) })) > 0n;

console.log(`head=${head}，二分找首个余额>0 的块…`);
let lo = 0, hi = head;
if (!(await balAt(head))) { console.log('当前余额为 0，退出'); process.exit(0); }
if (await balAt(0)) { console.log('创世就有余额？'); process.exit(0); }
while (hi - lo > 1) {
  const mid = Math.floor((lo + hi) / 2);
  if (await balAt(mid)) hi = mid; else lo = mid;
}
console.log(`首次有余额的块: ${hi}（上一块 ${lo} 余额为 0）`);

// 看这块里谁给它转了钱
for (const bn of [hi, hi + 1, hi + 2]) {
  const blk = await pub.getBlock({ blockNumber: BigInt(bn), includeTransactions: true });
  const hits = blk.transactions.filter((t) => typeof t !== 'string' && t.to?.toLowerCase() === A.toLowerCase());
  if (!hits.length) continue;
  console.log(`\n块 ${bn}（${new Date(Number(blk.timestamp) * 1000).toISOString()}）:`);
  for (const t of hits) {
    console.log(`  from ${t.from}  value ${formatEther(t.value)} lREACT  tx ${t.hash}`);
    console.log(`  to   ${t.to}`);
  }
}
