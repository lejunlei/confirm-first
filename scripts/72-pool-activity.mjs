// 看三只真实池子最近到底多活跃：最后一笔 Swap 在哪个块、最近 200 块几笔
import { createPublicClient, http, keccak256, toBytes } from 'viem';
import { sepolia } from 'viem/chains';

const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const pools = [
  ['0.05%', '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'],
  ['0.30%', '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50'],
  ['1%', '0x6418EEC70f50913ff0d756B48d32Ce7C02b47C47'],
];
const head = await pub.getBlockNumber();
const now = BigInt(Math.floor(Date.now() / 1000));
console.log(`head=${head}\n`);
for (const [name, addr] of pools) {
  // 逐段往回找最后一笔（每段 2000 块，最多回 20000 块）
  let last = null;
  for (let i = 0; i < 10 && !last; i++) {
    const to = head - BigInt(i * 2000);
    const from = to - 1999n;
    const logs = await pub.getLogs({ address: addr, topics: [SWAP], fromBlock: from, toBlock: to });
    if (logs.length) last = logs.at(-1);
  }
  const recent = await pub.getLogs({ address: addr, topics: [SWAP], fromBlock: head - 200n, toBlock: head });
  if (last) {
    const blk = await pub.getBlock({ blockNumber: last.blockNumber });
    const ago = Number(now - blk.timestamp);
    console.log(`${name.padEnd(6)} 最后一笔在块 ${last.blockNumber}（约 ${Math.round(ago / 60)} 分钟前）  最近 200 块 ${recent.length} 笔`);
  } else {
    console.log(`${name.padEnd(6)} 最近 20000 块内没有任何 Swap`);
  }
}
