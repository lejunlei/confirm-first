// 量两池的"厚度"：不同规模的买单会把价格推多远（价差为何能维持的物理原因）
import { createPublicClient, http, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';

const Q = '0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const qAbi = parseAbi(['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)']);
const poolAbi = parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)', 'function liquidity() view returns (uint128)']);

const Q96 = 2n ** 96n;
const priceOf = (sqrtP) => {
  const raw = (sqrtP * sqrtP) / (Q96 * Q96);
  return raw === 0n ? 0 : Number(10n ** 30n / raw) / 1e18;
};

for (const [name, pool, fee] of [['A(0.05%)', POOL_A, 500], ['B(0.30%)', POOL_B, 3000]]) {
  const s0 = await pub.readContract({ address: pool, abi: poolAbi, functionName: 'slot0' });
  const L = await pub.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' });
  const p0 = priceOf(s0[0]);
  console.log(`\n=== ${name}  现价 ${p0.toFixed(1)}  tick ${Number(s0[1])}  当前 tick 内 L=${L}`);
  console.log('   投入 USDC → 成交均价 → 价格被推多远');
  for (const usdc of [10, 100, 1_000, 10_000, 50_000]) {
    try {
      const r = await pub.simulateContract({ address: Q, abi: qAbi, functionName: 'quoteExactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, amountIn: BigInt(usdc * 1e6), fee, sqrtPriceLimitX96: 0n }] });
      const wethOut = Number(r.result[0]) / 1e18;
      const pAfter = priceOf(r.result[1]);
      const move = (pAfter / p0 - 1) * 100;
      const eff = usdc / wethOut;
      console.log(`   ${String(usdc).padStart(6)} USDC → ${wethOut.toFixed(8)} WETH  均价 ${eff.toFixed(0)}  价格 +${move.toFixed(2)}%  滑点 ${((eff / p0 - 1) * 100).toFixed(2)}%`);
    } catch (e) {
      console.log(`   ${usdc} USDC → 报价失败（可能是流动性不足）`);
    }
  }
}
