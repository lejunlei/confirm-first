// 校验恒定乘积报价：拿 Aerodrome 官方 Router 的 getAmountsOut 当基准（同一时刻、同一储备）。
// 事件回推的括号法在 Solidly 上不成立（池子会把手续费转出，储备不满足精确守恒），
// 所以改用「官方 view 函数 vs 我们的公式」直接对撞。
import { encodeFunctionData, parseAbi } from 'viem';
import { loadConfig } from '../src/core/config.mjs';
import { makeClient } from '../src/core/rpc.mjs';
import { quoteState } from '../src/core/quote.mjs';

const cfg = await loadConfig();
const client = makeClient(cfg);
const aero = cfg.sources.find((s) => s.id === 'aerodrome-vol');
const ROUTER = '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43'; // Aerodrome Router (Base)
const FACTORY = '0x420DD381b31aEf6683db6B902084cB0FFECe40Da';

const abi = parseAbi([
  'function getAmountsOut(uint256 amountIn, (address from, address to, bool stable, address factory)[] routes) returns (uint256[] amounts)',
  'function getReserves() view returns (uint256, uint256, uint256)',
]);

const res = await client.request('eth_call', [{ to: aero.address, data: '0x0902f1ac' }, 'latest']);
const st = quoteState(
  '0x' + res.slice(2, 66) + res.slice(66, 130),
  'solidly',
  aero.feeBps,
  false
);
console.log(`Aerodrome 储备 b=${st.b.toExponential(6)} WETH  q=${st.q.toExponential(6)} USDC  f=${st.f}`);

for (const usd of [100, 1000, 10000]) {
  const qIn = BigInt(usd) * 10n ** 6n;
  let official = null;
  try {
    const data = encodeFunctionData({
      abi,
      functionName: 'getAmountsOut',
      args: [
        qIn,
        [{ from: cfg.pair.quote.address, to: cfg.pair.base.address, stable: false, factory: FACTORY }],
      ],
    });
    const r = await client.request('eth_call', [{ to: ROUTER, data }, 'latest']);
    // 返回是 uint256[]：offset(32) + length(32) + 值
    const len = Number(BigInt('0x' + r.slice(66, 130)));
    if (len >= 2) official = BigInt('0x' + r.slice(130 + 64, 130 + 128));
  } catch (e) {
    official = null;
  }
  const eff = st.f * Number(qIn);
  const ours = (st.b * eff) / (st.q + eff);
  const diff = official != null ? ((ours - Number(official)) / Number(official)) * 1e4 : null;
  console.log(
    `$${String(usd).padStart(6)} USDC → WETH  官方 ${official == null ? 'n/a' : (Number(official) / 1e18).toFixed(8)}  ` +
      `我们 ${(ours / 1e18).toFixed(8)}  偏差 ${diff == null ? '—' : diff.toFixed(4) + 'bps'}`
  );
}
