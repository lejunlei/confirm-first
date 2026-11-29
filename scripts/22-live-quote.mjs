// 「成本守护」原型：每 N 秒用链上 QuoterV2 精确报价，算出「我这一笔」在各档位/各方向的真实成本。
// 不再靠事件外推、不再有跨 tick 歧义 —— 这就是赛道二那个"一直开着的工具"的内核。
import { encodeFunctionData, parseAbi } from 'viem';
import { loadConfig } from '../src/core/config.mjs';
import { makeClient } from '../src/core/rpc.mjs';

const cfg = await loadConfig();
const client = makeClient(cfg);
const QV2 = '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a';
const abi = parseAbi([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) p) returns (uint256 amountOut, uint160, uint32, uint256)',
]);

const WETH = cfg.pair.base.address;
const USDC = cfg.pair.quote.address;
const FEES = [
  { label: '0.01%', fee: 100, pool: 'uniswap-v3-100' },
  { label: '0.05%', fee: 500, pool: 'uniswap-v3-500' },
  { label: '0.30%', fee: 3000, pool: 'uniswap-v3-3000' },
];
const SIZES = [1000, 10000];

async function quote(fee, tokenIn, tokenOut, amountIn) {
  const data = encodeFunctionData({
    abi,
    functionName: 'quoteExactInputSingle',
    args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }],
  });
  const r = await client.request('eth_call', [{ to: QV2, data }, 'latest'], { retries: 2 });
  if (!r || r.length < 66) return null;
  return BigInt('0x' + r.slice(2, 66));
}

// 中间价：用 0.05% 池 slot0
async function midPrice() {
  const pool = cfg.sources.find((s) => s.id === 'uniswap-v3-500').address;
  const s0 = await client.request('eth_call', [{ to: pool, data: '0x3850c7bd' }, 'latest']);
  const sqrtP = Number(BigInt('0x' + s0.slice(2, 66))) / 2 ** 96;
  return sqrtP * sqrtP; // raw USDC per raw WETH
}

const mode = process.argv.includes('--loop') ? 'loop' : 'once';
let round = 0;

async function tick() {
  round++;
  const head = Number(BigInt(await client.request('eth_blockNumber', [])));
  const mid = await midPrice();
  const rows = [];
  for (const s of SIZES) {
    const qIn = BigInt(s) * 10n ** 6n; // USDC → WETH
    let best = null;
    for (const f of FEES) {
      const out = await quote(f.fee, USDC, WETH, qIn).catch(() => null);
      if (!out) continue;
      const execRaw = Number(qIn) / Number(out); // raw USDC per raw WETH
      const costBps = ((execRaw - mid) / mid) * 10000;
      rows.push({ size: s, tier: f.label, cost: costBps });
      if (!best || costBps < best.cost) best = { tier: f.label, cost: costBps };
    }
    if (best) rows.push({ size: s, tier: '★最优', cost: best.cost, best: best.tier });
  }
  const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  console.log(`\n[${t}] 块 ${head}  中间价 ${(mid * 1e12).toFixed(2)} USDC/WETH`);
  for (const r of rows) {
    const tag = r.best ? `  ← ${r.best}` : '';
    console.log(`  $${String(r.size).padStart(6)}  ${r.tier.padEnd(7)} 成本 ${r.cost.toFixed(2).padStart(6)} bps${tag}`);
  }
}

await tick();
if (mode === 'loop') {
  const ms = Number(process.argv[process.argv.indexOf('--loop') + 1] || 5000);
  setInterval(() => tick().catch((e) => console.error('tick 失败:', e.message)), ms);
}
