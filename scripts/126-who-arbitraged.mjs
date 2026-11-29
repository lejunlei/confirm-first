// 算每个地址在两个池子上的净进出，看有没有套到利
import { readFileSync } from 'node:fs';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';

const HOURS = Number(process.argv.find((a) => a.startsWith('--hours='))?.split('=')[1] ?? 6);
const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const POOLS = [['0.05%', '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'], ['0.30%', '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50']];
const SWAP = parseAbiItem('event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)');

const head = Number(await ev.getBlockNumber());
const from = head - HOURS * 300;
console.log(`窗口：块 ${from}..${head}（约 ${HOURS} 小时）`);

// 按 tx 的接收者/发起者聚合（Swap 里 amount0 正 = 池子收到 token0(USDC)，负 = 池子付出 USDC）
const byAddr = new Map();
for (const [name, addr] of POOLS) {
  for (let s = from; s <= head; s += 1900) {
    const e = Math.min(s + 1899, head);
    const logs = await ev.getLogs({ address: addr, event: SWAP, fromBlock: BigInt(s), toBlock: BigInt(e) });
    for (const l of logs) {
      const who = (l.args.recipient ?? l.args.sender ?? '0x').toLowerCase();
      const a0 = Number(l.args.amount0 ?? 0n) / 1e6;   // USDC（正=池子收，负=池子付）
      const a1 = Number(l.args.amount1 ?? 0n) / 1e18;  // WETH
      const cur = byAddr.get(who) ?? { usdc: 0, weth: 0, n: 0, pools: new Set(), blocks: [] };
      cur.usdc += a0;
      cur.weth += a1;
      cur.n += 1;
      cur.pools.add(name);
      cur.blocks.push(Number(l.blockNumber));
      byAddr.set(who, cur);
    }
  }
}

// 池子视角：amount0 正 = 交易者付 USDC 换 WETH；负 = 交易者得到 USDC
const rows = [...byAddr.entries()]
  .map(([addr, v]) => ({
    addr,
    trades: v.n,
    bothPools: v.pools.size === 2,
    usdcDelta: -v.usdc,   // 交易者视角：净得到多少 USDC
    wethDelta: -v.weth,   // 交易者视角：净得到多少 WETH
    span: `${Math.min(...v.blocks)}..${Math.max(...v.blocks)}`,
  }))
  .sort((a, b) => Math.abs(b.usdcDelta) - Math.abs(a.usdcDelta));

console.log(`\n参与地址 ${rows.length} 个（按 |USDC 净流量| 排序，前 10）：`);
console.log('地址'.padEnd(14), '笔数'.padEnd(5), '两侧都做', '净 USDC', '        净 WETH', '        快照价估值');
for (const r of rows.slice(0, 10)) {
  const usdValueOfWeth = r.wethDelta * 39400;
  const net = r.usdcDelta + usdValueOfWeth;
  console.log(
    r.addr.slice(0, 12).padEnd(14),
    String(r.trades).padEnd(5),
    (r.bothPools ? '是' : '否').padEnd(8),
    r.usdcDelta.toFixed(0).padStart(10),
    r.wethDelta.toFixed(4).padStart(12),
    `  净≈$${net.toFixed(0)}`
  );
}

console.log('\n说明：净 USDC 与净 WETH 同时显著为正 = 不可能是单纯买卖，只能是"两条腿来回搬"；');
console.log('若净 WETH ≈ 0 而净 USDC > 0，那就是跨池套利赚到的钱（未扣 gas）。');
