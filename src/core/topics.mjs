// 事件口径总表。三类池子三种取价方式，但统一归一化成「储备态」{b,q}：
//   b = token0 数量（raw），q = token1 数量（raw）
// 由 b,q 组成的比值 q/b 就是原始价（token1 per token0）。两边同币对时 decimals 严格抵消，
// 所以价差 bps 可以全程 BigInt 精确算，不受 decimals 影响。
//
//  - Uniswap V2 及 fork : Sync(uint112,uint112)   0x1c411e9a…
//  - Solidly/Aerodrome   : Sync(uint256,uint256)   0xcf2aa508…
//  - Uniswap V3          : Swap(...,int256,int256,uint160 sqrtPriceX96,...)  0xc42079f9…
//                          V3 没有 Sync，但每个 Swap 的 data 第 3 个字就是交易后的 sqrtPriceX96，
//                          价格 = (sqrtPriceX96/2^96)^2，可以直接当储备态用：b=2^192, q=sqrtP^2。

export const SYNC_TOPICS = {
  v2: '0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1',
  solidly: '0xcf2aa50876cdfbb541206f89af0ee78d44a2abf8d328e37fa4917f982149848a',
};
export const V3_SWAP_TOPIC = '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67';

export const SEL_TOKEN0 = '0x0dfe1681';
export const SEL_GET_RESERVES = '0x0902f1ac';

export function eventTopicFor(amm) {
  if (amm === 'v3') return V3_SWAP_TOPIC;
  const t = SYNC_TOPICS[amm];
  if (!t) throw new Error(`未知 amm: ${amm}`);
  return t;
}

const word = (h, i) => BigInt('0x' + h.slice(i * 64, (i + 1) * 64));

/**
 * 把一条原始日志归一化成储备态。
 * @param payload 原始 data hex
 * @param amm 'v2' | 'solidly' | 'v3'
 * @param reversed token0 是否不是 base（需要交换 b/q）
 * @returns {{b: bigint, q: bigint} | null}
 */
export function normalize(payload, amm, reversed) {
  const h = typeof payload === 'string' ? payload.replace(/^0x/, '') : '';
  let b;
  let q;
  if (amm === 'v3') {
    if (h.length < 192) return null;
    const sqrtP = word(h, 2);
    b = 1n << 192n;
    q = sqrtP * sqrtP;
  } else {
    if (h.length < 128) return null;
    b = word(h, 0);
    q = word(h, 1);
  }
  if (b === 0n || q === 0n) return null;
  return reversed ? { b: q, q: b } : { b, q };
}

/** 展示用价格（token1 per token0，已按 decimals 折算） */
export function toPrice(state, decBase, decQuote) {
  if (!state) return null;
  const raw = Number(state.q) / Number(state.b); // 可能很大，但双精度够展示
  return raw * 10 ** (decBase - decQuote);
}
