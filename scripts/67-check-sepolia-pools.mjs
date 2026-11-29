// 查 Ethereum Sepolia 上真实的 Uniswap V3 WETH/USDC 池：有没有流动性、有没有成交。
// 有成交 → 演示就能从自建 mock 池搬到真池子。
import { createPublicClient, http, keccak256, toBytes, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';

const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const FACTORY = '0x0227628f3F023bb0B980b67D528571c95c6DaC1c'; // Uniswap V3 factory (Sepolia)
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

const factoryAbi = parseAbi(['function getPool(address,address,uint24) view returns (address)']);
const poolAbi = parseAbi(['function liquidity() view returns (uint128)', 'function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)']);

const SWAP_TOPIC = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));

const head = await pub.getBlockNumber();
const FROM = head - 2000n; // 约 6.7 小时
console.log(`当前块 ${head}，统计最近 2000 块（约 6.7 小时）的成交\n`);

for (const fee of [500, 3000, 10000]) {
  const pool = await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'getPool', args: [WETH, USDC, fee] });
  if (!pool || pool === '0x0000000000000000000000000000000000000000') {
    console.log(`费率 ${fee / 10000}%：池子不存在`);
    continue;
  }
  const [liq, slot0] = await Promise.all([
    pub.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' }).catch(() => 0n),
    pub.readContract({ address: pool, abi: poolAbi, functionName: 'slot0' }).catch(() => null),
  ]);
  let swaps = 0;
  let ok = true;
  try {
    const logs = await pub.getLogs({ address: pool, topics: [SWAP_TOPIC], fromBlock: FROM, toBlock: head });
    swaps = logs.length;
  } catch (e) {
    ok = false;
  }
  console.log(
    `费率 ${String(fee / 10000).padStart(5)}%  池 ${pool}  流动性 L=${liq}  tick=${slot0 ? slot0[1] : '?'}  最近 2000 块成交 ${ok ? swaps : '查询失败'} 笔`
  );
}
