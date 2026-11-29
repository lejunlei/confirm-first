// 长尾池发现 v2：用 viem 正规 ABI 编码（手写 selector 出过一次错，不再手搓）。
// 判据：$10k 滑点 + 事件/小时，两边都过线才进数据集。
import { encodeFunctionData, parseAbi, formatUnits } from 'viem';
import { loadConfig } from '../src/core/config.mjs';
import { makeClient } from '../src/core/rpc.mjs';
import { quoteState } from '../src/core/quote.mjs';

const cfg = await loadConfig();
const client = makeClient(cfg);

const TOKENS = {
  DEGEN: '0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed',
  TOSHI: '0xAC1Bd2486aAf3B5C0fc3Fd868558b082a531B2B4',
  BRETT: '0x532f27101965dd16442E59d40670FaF5eBB142E4',
  cbBTC: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
  AERO: '0x940181a94A35A4569E4529A3CDfB74e38FD98631',
  WETH: '0x4200000000000000000000000000000000000006',
  USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
};

const AERO_FACTORY = '0x420DD381b31aEf6683db6B902084cB0FFECe40Da';
const V3_FACTORY = '0x33128a8fC17869897dcE68Ed026d694621f6FDfD';
const V2_FACTORY = '0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6';
const SUSHI_FACTORY = '0x71524B4f93c58fcbF659783284E38825f0622859';

const abi = parseAbi([
  'function getPool(address,address,bool) view returns (address)',
  'function getPool(address,address,uint24) view returns (address)',
  'function getPair(address,address) view returns (address)',
  'function decimals() view returns (uint8)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function getReserves() view returns (uint112,uint112,uint32)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
]);

const head = Number(BigInt(await client.request('eth_blockNumber', [])));
const LOOKBACK = 18000;

const call = async (to, data, retries = 2) => client.request('eth_call', [{ to, data }, 'latest'], { retries });
const read = (to, fn, args = []) => call(to, encodeFunctionData({ abi, functionName: fn, args }));
const word = (h, i) => BigInt('0x' + h.slice(i * 64, (i + 1) * 64));

const meta = {};
for (const [sym, addr] of Object.entries(TOKENS)) {
  const d = await read(addr, 'decimals').catch(() => null);
  meta[sym] = { addr, decimals: d == null ? 18 : Number(BigInt(d)) };
}
console.log('代币:', Object.entries(meta).map(([k, v]) => `${k}(${v.decimals})`).join(' '), '\n');

const VENUES = [
  { id: 'aerodrome-vol', kind: 'solidly', stable: false, feeBps: 30 },
  { id: 'aerodrome-stable', kind: 'solidly', stable: true, feeBps: 1 },
  { id: 'uniswap-v3-500', kind: 'v3', fee: 500, feeBps: 5 },
  { id: 'uniswap-v3-3000', kind: 'v3', fee: 3000, feeBps: 30 },
  { id: 'uniswap-v2', kind: 'v2', feeBps: 30 },
];

async function resolve(v, a, b) {
  try {
    let raw;
    if (v.kind === 'solidly') raw = await read(AERO_FACTORY, 'getPool', [a, b, !!v.stable]);
    else if (v.kind === 'v3') raw = await read(V3_FACTORY, 'getPool', [a, b, v.fee]);
    else raw = await read(V2_FACTORY, 'getPair', [a, b]);
    if (!raw || raw === '0x') return null;
    // eth_call 返回的是 32 字节左填充的地址，必须截后 20 字节再当合约地址用
    const addr = '0x' + raw.slice(-40).toLowerCase();
    return /^0x0{40}$/.test(addr) ? null : addr;
  } catch {
    return null;
  }
}

// $1 的 quote 代币是多少（raw 单位）——不换算的话，quote=WETH 时会把 $10k 当成 10000 个 WETH
const WETH_USDC_V3 = '0xd0b53D9277642d899DF5C87A3966A349A798F224';
let wethUsd = 0;
{
  const s0 = await call(WETH_USDC_V3, '0x3850c7bd');
  const sqrtP = Number(word(s0.slice(2), 0)) / 2 ** 96;
  wethUsd = 1 / (sqrtP * sqrtP) / 1e12; // raw 比值 → 人类价格（WETH 18 位 / USDC 6 位）
}
function usdToQuoteRaw(usd, quoteSym) {
  if (quoteSym === 'USDC') return usd * 1e6;
  if (quoteSym === 'WETH') return (usd / wethUsd) * 1e18;
  throw new Error('未配置该 quote 的美元价: ' + quoteSym);
}

/** 深度：$10k 买 base 的成交价比中间价差多少 bps */
async function depth(pool, v, baseSym, quoteSym) {
  // 全部用裸 hex 解析：Solidly 的 getReserves 是 3×uint256，V2 是 (uint112,uint112,uint32)，
  // 用 ABI 解码一把梭会在其中一家上炸，然后被当成网络错误反复重试。
  const t0hex = await call(pool, '0x0dfe1681').catch(() => null);
  if (!t0hex || t0hex === '0x') return null;
  const t0 = '0x' + t0hex.slice(-40).toLowerCase();
  const baseAddr = meta[baseSym].addr.toLowerCase();
  const reversed = t0 !== baseAddr;
  const qDec = meta[quoteSym].decimals;

  let st;
  if (v.kind === 'v3') {
    const s0 = await call(pool, '0x3850c7bd').catch(() => null);
    const Lhex = await call(pool, '0x1a686502').catch(() => null);
    if (!s0 || !Lhex || s0 === '0x' || Lhex === '0x') return null;
    const hs = s0.slice(2);
    const sqrtP = word(hs, 0);
    const tick = Number(BigInt.asIntN(256, word(hs, 1)));
    const L = word(Lhex.slice(2), 0);
    const tickWord = BigInt.asUintN(256, BigInt(tick)).toString(16).padStart(64, '0');
    st = quoteState(
      '0x' + '0'.repeat(128) + sqrtP.toString(16).padStart(64, '0') + L.toString(16).padStart(64, '0') + tickWord,
      'v3',
      v.feeBps,
      reversed
    );
  } else {
    const rh = await call(pool, '0x0902f1ac').catch(() => null);
    if (!rh || rh === '0x') return null;
    const h = rh.slice(2);
    st = quoteState('0x' + h.slice(0, 64) + h.slice(64, 128), v.kind === 'solidly' ? 'solidly' : 'v2', v.feeBps, reversed);
  }
  if (!st) return null;

  const qIn = usdToQuoteRaw(10000, quoteSym);
  // 中间价（quote per base，raw 单位）
  const mid = st.kind === 'cp' ? st.q / st.b : st.sqrtP * st.sqrtP;
  let out;
  if (st.kind === 'cp') {
    const eff = st.f * qIn;
    out = (st.b * eff) / (st.q + eff);
  } else {
    const dy = st.f * qIn;
    const sqrtP2 = st.sqrtP + dy / st.L;
    const upper = Math.pow(1.0001, (st.tick + 1) / 2);
    if (sqrtP2 > upper) return { reversed, impactBps: null, reason: 'cross-tick' };
    out = st.L * (1 / st.sqrtP - 1 / sqrtP2);
  }
  const exec = qIn / out;
  return { reversed, impactBps: ((exec - mid) / mid) * 10000, mid };
}

async function eventsHour(pool, kind) {
  const topic =
    kind === 'v3'
      ? '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'
      : kind === 'solidly'
        ? '0xcf2aa50876cdfbb541206f89af0ee78d44a2abf8d328e37fa4917f982149848a'
        : '0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1';
  // 节点限 2000 块/次，取一次再折算成每小时（不重试，失败就记 -1）
  const span = 2000;
  try {
    const logs = await client.request(
      'eth_getLogs',
      [{ address: pool, topics: [topic], fromBlock: '0x' + (head - span).toString(16), toBlock: '0x' + head.toString(16) }],
      { retries: 1 }
    );
    return Math.round((logs.length * 18000) / span);
  } catch {
    return -1;
  }
}

const rows = [];
for (const sym of Object.keys(meta)) {
  if (sym === 'USDC' || sym === 'WETH') continue;
  for (const quoteSym of ['USDC', 'WETH']) {
    for (const v of VENUES) {
      const pool = await resolve(v, meta[sym].addr, meta[quoteSym].addr);
      if (!pool || /^0x0+$/.test(pool)) continue;
      const d = await depth(pool, v, sym, quoteSym);
      if (!d) continue;
      const ev = await eventsHour(pool, v.kind);
      rows.push({ sym, quoteSym, venue: v.id, pool, impact: d.impactBps, ev, reason: d.reason ?? '' });
      console.log(
        `  · ${(sym + '/' + quoteSym).padEnd(14)} ${v.id.padEnd(18)} ${pool}  事件/时 ${String(ev).padStart(6)}  ` +
          `滑点 ${d.impactBps == null ? 'n/a(' + (d.reason ?? '') + ')' : d.impactBps.toFixed(0) + 'bps'}`
      );
    }
  }
}

rows.sort((a, b) => (b.ev ?? -1) - (a.ev ?? -1));
console.log('token/quote          venue               池子                                        事件/时   $10k滑点');
for (const r of rows) {
  console.log(
    `${(r.sym + '/' + r.quoteSym).padEnd(20)} ${r.venue.padEnd(19)} ${r.pool}  ` +
      `${String(r.ev).padStart(7)}  ${r.impact == null ? 'n/a(' + r.reason + ')' : r.impact.toFixed(0) + 'bps'}`
  );
}
