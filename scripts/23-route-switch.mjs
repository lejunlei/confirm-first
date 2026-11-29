// 采样：最优路由的切换频率与持续时长（决定"提醒"会不会变成噪声）。
import { encodeFunctionData, parseAbi } from 'viem';
import { loadConfig } from '../src/core/config.mjs';
import { makeClient } from '../src/core/rpc.mjs';
import { quantile } from '../src/core/derive.mjs';

const cfg = await loadConfig();
const client = makeClient(cfg);
const QV2 = '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a';
const abi = parseAbi([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) p) returns (uint256,uint160,uint32,uint256)',
]);
const USDC = cfg.pair.quote.address;
const WETH = cfg.pair.base.address;
const FEES = [
  { label: '0.01%', fee: 100 },
  { label: '0.05%', fee: 500 },
  { label: '0.30%', fee: 3000 },
];
const SIZE = Number(process.argv[2] ?? 10000);
const SAMPLES = Number(process.argv[3] ?? 25);
const GAP = Number(process.argv[4] ?? 3000);

const qIn = BigInt(SIZE) * 10n ** 6n;
async function quote(fee) {
  const data = encodeFunctionData({
    abi,
    functionName: 'quoteExactInputSingle',
    args: [{ tokenIn: USDC, tokenOut: WETH, amountIn: qIn, fee, sqrtPriceLimitX96: 0n }],
  });
  const r = await client.request('eth_call', [{ to: QV2, data }, 'latest'], { retries: 2 });
  return r && r.length >= 66 ? BigInt('0x' + r.slice(2, 66)) : null;
}

const obs = [];
for (let i = 0; i < SAMPLES; i++) {
  const t = Date.now();
  const best = [];
  for (const f of FEES) {
    const out = await quote(f.fee).catch(() => null);
    if (out) best.push({ tier: f.label, price: Number(qIn) / Number(out) });
  }
  best.sort((a, b) => a.price - b.price);
  if (best.length) {
    obs.push({ t, winner: best[0].tier, price: best[0].price });
    const spread = ((best[best.length - 1].price - best[0].price) / best[0].price) * 10000;
    console.log(`${new Date(t).toLocaleTimeString('zh-CN', { hour12: false })}  最优 ${best[0].tier}  路径间价差 ${spread.toFixed(1)}bps`);
  }
  if (i < SAMPLES - 1) await new Promise((r) => setTimeout(r, GAP));
}

// 切换统计
let switches = 0;
const runs = [];
let cur = null;
for (const o of obs) {
  if (!cur || o.winner !== cur.winner) {
    if (cur) runs.push((o.t - cur.from) / 1000);
    cur = { winner: o.winner, from: o.t };
    if (runs.length) switches++;
  }
}
if (cur && obs.length) runs.push((obs.at(-1).t - cur.from) / 1000);
const winners = {};
for (const o of obs) winners[o.winner] = (winners[o.winner] ?? 0) + 1;

console.log(`\n样本 ${obs.length}，最优路径切换 ${switches} 次`);
console.log('各档位当选占比：' + Object.entries(winners).map(([k, v]) => `${k} ${((v / obs.length) * 100).toFixed(0)}%`).join('  '));
console.log(`持续时长 p50 ${quantile(runs.sort((a, b) => a - b), 0.5)?.toFixed(1) ?? '-'}s  max ${Math.max(...runs).toFixed(1)}s`);
