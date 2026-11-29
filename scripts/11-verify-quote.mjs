// 校验报价层：把我们的「当前 tick 内」公式，跟 Uniswap 官方 QuoterV2 的链上报价对撞。
import { encodeFunctionData, parseAbi } from 'viem';
import { loadConfig } from '../src/core/config.mjs';
import { makeClient } from '../src/core/rpc.mjs';
import { quoteState, roundTripBps } from '../src/core/quote.mjs';

const cfg = await loadConfig();
const client = makeClient(cfg);
const v3 = cfg.sources.find((s) => s.amm === 'v3');
const WETH = cfg.pair.base.address;
const USDC = cfg.pair.quote.address;

const QUOTER = '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a'; // Uniswap QuoterV2 (Base)
const abi = parseAbi([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
]);

// 当前池子状态
const slot0 = await client.request('eth_call', [{ to: v3.address, data: '0x3850c7bd' }, 'latest']);
const sqrtPchain = BigInt('0x' + slot0.slice(2, 66));
const tickChain = Number(BigInt.asIntN(256, BigInt('0x' + slot0.slice(66 + 64 * 2, 66 + 64 * 2 + 64))));
const liqHex = await client.request('eth_call', [{ to: v3.address, data: '0x1a686502' }, 'latest']); // liquidity()
const Lchain = BigInt(liqHex);
console.log(`池子现状 sqrtP=${sqrtPchain} L=${Lchain} tick=${tickChain}`);
console.log(`价格 ${(Number(sqrtPchain) / 2 ** 96) ** 2 * 1e12} USDC/WETH\n`);

const sizes = [100, 1000, 10000, 50000];
for (const usd of sizes) {
  const qIn = BigInt(usd) * 10n ** 6n;
  // 官方报价：USDC → WETH
  let official = null;
  try {
    const data = encodeFunctionData({
      abi,
      functionName: 'quoteExactInputSingle',
      args: [{ tokenIn: USDC, tokenOut: WETH, amountIn: qIn, fee: 500, sqrtPriceLimitX96: 0n }],
    });
    const r = await client.request('eth_call', [{ to: QUOTER, data }, 'latest']);
    if (r && r.length >= 66) official = BigInt('0x' + r.slice(2, 66));
  } catch (e) {
    official = null;
  }

  // 我们的公式：把当前 sqrtP/L/tick 造一个状态，做同样的买 base
  const st = {
    kind: 'cl',
    sqrtP: Number(sqrtPchain) / 2 ** 96,
    L: Number(Lchain),
    tick: tickChain,
    f: 1 - 5 / 10000,
  };
  const ours = roundTripBps(st, st, Number(qIn)); // A=B 只为拿到买腿输出，见下
  // 单独取买腿
  const dy = st.f * Number(qIn);
  const sqrtP2 = st.sqrtP + dy / st.L;
  const upper = Math.pow(1.0001, (st.tick + 1) / 2);
  const capped = sqrtP2 > upper;
  const oursOut = capped ? st.L * (1 / st.sqrtP - 1 / upper) : st.L * (1 / st.sqrtP - 1 / sqrtP2);

  const fmt = (x) => (x == null ? 'n/a' : (Number(x) / 1e18).toFixed(8));
  const diff = official != null ? ((oursOut - Number(official)) / Number(official)) * 10000 : null;
  console.log(
    `$${String(usd).padStart(6)} USDC → WETH  官方 ${fmt(official)}  我们 ${(oursOut / 1e18).toFixed(8)}  ` +
      `偏差 ${diff == null ? '—' : diff.toFixed(2) + 'bps'}${capped ? '  [跨 tick，已按保守口径截断]' : ''}`
  );
  void ours;
}
