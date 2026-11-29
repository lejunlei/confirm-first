// 核实大价差：两边池子的实时 slot0、流动性与活跃度；并估算"要多大单才能把它关掉"
import { createPublicClient, http, keccak256, toBytes, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';

const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'; // 0.05%
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50'; // 0.30%
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const abi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function liquidity() view returns (uint128)',
]);

const Q96 = 2n ** 96n;
const priceOf = (sqrtP) => {
  const raw = (sqrtP * sqrtP) / (Q96 * Q96); // token1_raw per token0_raw
  if (raw === 0n) return 0;
  return Number((10n ** 30n) / raw) / 1e18; // USDC per WETH
};

const head = Number(await pub.getBlockNumber());
const now = BigInt(Math.floor(Date.now() / 1000));

const info = {};
for (const [name, addr] of [['A(0.05%)', POOL_A], ['B(0.30%)', POOL_B]]) {
  const [slot0, L] = await Promise.all([
    pub.readContract({ address: addr, abi, functionName: 'slot0' }),
    pub.readContract({ address: addr, abi, functionName: 'liquidity' }),
  ]);
  // 最近一笔 swap 的时间
  let last = null;
  for (let i = 0; i < 10 && !last; i++) {
    const to = head - i * 300;
    const logs = await pub.getLogs({ address: addr, topics: [SWAP], fromBlock: BigInt(to - 299), toBlock: BigInt(to) });
    if (logs.length) last = logs.at(-1);
  }
  let agoMin = null;
  if (last) {
    const b = await pub.getBlock({ blockNumber: last.blockNumber });
    agoMin = Math.round(Number(now - b.timestamp) / 60);
  }
  const price = priceOf(slot0[0]);
  info[name] = { price, sqrtP: slot0[0], tick: Number(slot0[1]), L, agoMin };
  console.log(`${name}  价格 ${price.toFixed(2)} USDC/WETH   tick ${Number(slot0[1])}   L=${L}   最后一笔 ${agoMin == null ? '很久没成交' : agoMin + ' 分钟前'}`);
}

const a = info['A(0.05%)'], b = info['B(0.30%)'];
const gapBps = Math.round(Math.abs(a.price - b.price) / Math.min(a.price, b.price) * 10000);
console.log(`\n实时价差 ${gapBps} bps = ${(gapBps / 100).toFixed(2)}%`);

// 用 V3 当前 tick 内公式估算：把便宜池推到与贵池同价，需要换多少
const cheap = a.price < b.price ? a : b;
const rich = a.price < b.price ? b : a;
const cheapName = a.price < b.price ? 'A(0.05%)' : 'B(0.30%)';
// 池子以 USDC(token0) 计价：买 WETH 会把价格推高。要把 cheap 的价格推到 rich 的价格：
// sqrtP_target / sqrtP_now；在 L 恒定的当前 tick 内，Δ(token1_out 或 in) 与 sqrtP 线性相关
const sNow = cheap.sqrtP;
const sTarget = (sNow * BigInt(Math.round(Math.sqrt(rich.price / cheap.price) * 1e6))) / 1_000_000n;
const dSqrt = sTarget > sNow ? sTarget - sNow : sNow - sTarget;
// 需要投入的 WETH（token1）量 ≈ L * Δ(1/sqrtP) 或 L*ΔsqrtP，取决于方向
const L = cheap.L;
const needToken1 = sTarget > sNow ? (L * dSqrt) / Q96 : 0n;               // 买入把价格推高：投入 token1
const needToken0 = sTarget < sNow ? (L * dSqrt * Q96) / (sNow * sTarget) : 0n; // 卖出：投入 token0
console.log(`把 ${cheapName} 推到与贵池同价，当前 tick 内约需投入：`);
if (needToken1 > 0n) console.log(`  ≈ ${(Number(needToken1) / 1e18).toFixed(6)} WETH（约 ${((Number(needToken1) / 1e18) * cheap.price).toFixed(0)} USDC 等值）`);
if (needToken0 > 0n) console.log(`  ≈ ${(Number(needToken0) / 1e6).toFixed(2)} USDC`);
console.log(`\n注意：以上是"当前 tick 内 L 不变"的下界；若流动性稀薄，跨 tick 后实际需要的量更小但滑点更差。`);
