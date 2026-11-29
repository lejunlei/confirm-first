// 验证 Uniswap V3 WETH/USDC(500) 池：地址、当前价格、最近 Swap 频率。
import { makeClient } from '../src/core/rpc.mjs';
import { loadConfig } from '../src/core/config.mjs';

const cfg = await loadConfig();
const client = makeClient(cfg);
const WETH = '0x4200000000000000000000000000000000000006';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const V3_FACTORY = '0x33128a8fC17869897dcE68Ed026d694621f6FDfD';
const T_SWAP_V3 = '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67';

// getPool(address,address,uint24)
const data = '0x1698ee82' + WETH.slice(2).padStart(64, '0') + USDC.slice(2).padStart(64, '0') + (500).toString(16).padStart(64, '0');
const poolHex = await client.request('eth_call', [{ to: V3_FACTORY, data }, 'latest']);
const pool = '0x' + poolHex.slice(-40);
console.log('V3 pool(500):', pool);

// slot0() → sqrtPriceX96 是第一个返回值
const slot0 = await client.request('eth_call', [{ to: pool, data: '0x3850c7bd' }, 'latest']);
const sqrtP = BigInt('0x' + slot0.slice(2, 66));
const px = (Number(sqrtP) / 2 ** 96) ** 2; // raw token1 per raw token0
const human = px * 10 ** (18 - 6);
console.log(`sqrtPriceX96=${sqrtP}  price=${human.toFixed(2)} USDC/WETH`);

const head = Number(BigInt(await client.request('eth_blockNumber', [])));
for (const span of [2000, 20000]) {
  const logs = await client.request('eth_getLogs', [
    {
      address: pool,
      topics: [T_SWAP_V3],
      fromBlock: '0x' + (head - span).toString(16),
      toBlock: '0x' + head.toString(16),
    },
  ]);
  console.log(`  Swap/${span} blocks (${(span * 0.2 / 60).toFixed(0)}min): ${logs.length}`);
}
