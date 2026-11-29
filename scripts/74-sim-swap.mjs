// 模拟真实 swap，拿 revert 原因；顺便看两只池子的流动性/价格
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, parseAbi, parseEther, encodeFunctionData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const routerAbi = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
]);
const poolAbi = parseAbi(['function liquidity() view returns (uint128)', 'function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)', 'function token0() view returns (address)', 'function token1() view returns (address)']);

for (const [name, addr, fee] of [
  ['0.05%', '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1', 500],
  ['0.30%', '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50', 3000],
]) {
  const [liq, slot0, t0, t1] = await Promise.all([
    pub.readContract({ address: addr, abi: poolAbi, functionName: 'liquidity' }),
    pub.readContract({ address: addr, abi: poolAbi, functionName: 'slot0' }),
    pub.readContract({ address: addr, abi: poolAbi, functionName: 'token0' }),
    pub.readContract({ address: addr, abi: poolAbi, functionName: 'token1' }),
  ]);
  console.log(`${name} L=${liq} tick=${slot0[1]} sqrtP=${slot0[0]}`);
  console.log(`   token0=${t0}  token1=${t1}`);

  try {
    const { result } = await pub.simulateContract({
      account: account.address,
      address: ROUTER,
      abi: routerAbi,
      functionName: 'exactInputSingle',
      args: [{ tokenIn: WETH, tokenOut: USDC, fee, recipient: account.address, amountIn: parseEther('0.0005'), amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
    });
    console.log(`   模拟结果：可换出 ${result} 个 USDC 最小单位`);
  } catch (e) {
    console.log(`   模拟失败：${(e.shortMessage ?? e.message).slice(0, 160)}`);
  }
}
void encodeFunctionData;
