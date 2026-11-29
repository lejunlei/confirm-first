import { createPublicClient, http } from 'viem';

const T_SYNC = '0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1';
const POOL = '0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C';

const RPCS = [
  'https://mainnet.base.org',
  'https://base-rpc.publicnode.com',
  'https://base.llamarpc.com',
  'https://base.drpc.org',
  'https://1rpc.io/base',
];

for (const url of RPCS) {
  const client = createPublicClient({ chain: null, transport: http(url, { timeout: 20_000, retryCount: 0 }) });
  let head;
  try {
    head = await client.getBlockNumber({ cacheTime: 0 });
  } catch (e) {
    console.log(`${url}\n  ❌ 连不上: ${(e.shortMessage ?? e.message).slice(0, 90)}\n`);
    continue;
  }
  const out = [`${url}  head=${head}`];
  for (const span of [50n, 500n, 2000n]) {
    try {
      const logs = await client.getLogs({ address: POOL, topics: [T_SYNC], fromBlock: head - span, toBlock: head });
      out.push(`  getLogs span=${span}: OK ${logs.length} 条`);
    } catch (e) {
      out.push(`  getLogs span=${span}: ERR ${(e.details ?? e.shortMessage ?? e.message).slice(0, 110)}`);
    }
  }
  console.log(out.join('\n') + '\n');
}
