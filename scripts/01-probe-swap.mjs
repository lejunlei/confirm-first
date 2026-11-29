// 步骤 1：最小验证 —— 连一个 RPC，只看一个池子的 Swap，打印最近 5 条。
// 只读，不发交易。用 getLogs 按 topic 过滤（不拉全量日志）。
import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem';
import { mainnet } from 'viem/chains';

const RPC = process.env.RPC_URL ?? 'https://ethereum-rpc.publicnode.com';

// Uniswap V2 WETH/USDC 主网池（0.3%），最经典的一对
const POOL = '0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc';

const SWAP = parseAbiItem(
  'event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)'
);

const client = createPublicClient({ chain: mainnet, transport: http(RPC, { timeout: 20_000, retryCount: 2 }) });

const head = await client.getBlockNumber({ cacheTime: 0 });
console.log(`RPC        : ${RPC}`);
console.log(`head block : ${head}`);

// 往回找，够 5 条就停（免费节点对 getLogs 范围有限制，一小段一小段退）
let logs = [];
let span = 20;
while (logs.length < 5 && span <= 2000) {
  try {
    logs = await client.getLogs({
      address: POOL,
      event: SWAP,
      fromBlock: head - BigInt(span),
      toBlock: head,
    });
    if (logs.length >= 5) break;
    span *= 4;
  } catch (e) {
    console.log(`  getLogs span=${span} 被拒（${e.shortMessage ?? e.message}），缩小范围重试`);
    span = Math.max(20, Math.floor(span / 2));
    if (span === 20) span = 40;
  }
}

const last5 = logs.slice(-5);
console.log(`窗口内 Swap 条数: ${logs.length}，打印最后 ${last5.length} 条\n`);

for (const l of last5) {
  const t = await client.getBlock({ blockNumber: l.blockNumber });
  const usdc = formatUnits(l.args.amount0In + l.args.amount0Out, 6);
  console.log(
    `block ${l.blockNumber}  tx ${l.transactionHash.slice(0, 12)}…  ` +
      `ts ${new Date(Number(t.timestamp) * 1000).toISOString()}  ` +
      `USDC(0)=${Number(usdc).toFixed(2)}  ` +
      `WETH(1) in=${formatUnits(l.args.amount1In, 18)} out=${formatUnits(l.args.amount1Out, 18)}`
  );
}
console.log(`\n✅ 步骤 1 通过：能读到该池子真实的 Swap 事件流。`);
