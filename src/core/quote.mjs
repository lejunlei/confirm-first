// 可执行报价层：价格窗口是「标价差」，这一层算的是「给定交易额，过池后还剩多少」。
//
// 为什么要它：价格边际 37bps 的缺口，如果 1 万刀打进去滑点就吃掉 30bps，那它不是机会，
// 只是两个池子的标价在漂。只看价格会把这种假窗口全部算成「可套利」。
//
// 数学：
//   恒定乘积(V2/Solidly)  买 base: bOut = b·f·Δq/(q + f·Δq)
//                        卖 base: qOut = q·f·Δb/(b + f·Δb)
//   集中流动性(V3)        价格 P = sqrtP²（token1/token0，raw）
//                        买 base(token1 进): sqrtP' = sqrtP + Δy/L,  Δx_out = L·(1/sqrtP − 1/sqrtP')
//                        卖 base(token0 进): sqrtP' = L·sqrtP/(L + Δx·sqrtP), Δy_out = L·(sqrtP − sqrtP')
//                        在「当前 tick 内」L 恒定，所以这两条式子是精确的；跨 tick 就保守判为不可执行。
//
// 精度：价格/价差用 BigInt 精确；报价用 double（相对误差 ~1e-13，对上 bps 结论完全够）。
// 只用事件里已有的字段（V3 Swap 的 sqrtPriceX96 / liquidity / tick），不需要 archive 节点。

const feeMul = (feeBps) => 1 - feeBps / 10000;

/**
 * 从原始 payload 解析出「可报价状态」
 * @returns {{kind:'cp', b:number, q:number, f:number} | {kind:'cl', sqrtP:number, L:number, tick:number, f:number}}
 */
export function quoteState(payload, amm, feeBps, reversed) {
  const h = typeof payload === 'string' ? payload.replace(/^0x/, '') : '';
  if (amm === 'v3') {
    if (h.length < 320) return null;
    const w = (i) => BigInt('0x' + h.slice(i * 64, (i + 1) * 64));
    const sqrtP = BigInt('0x' + h.slice(128, 192));
    const L = BigInt('0x' + h.slice(192, 256));
    let tick = Number(BigInt.asIntN(256, w(4)));
    if (reversed) return null; // 本项目的三个池子 token0 都是 WETH；翻转情形不静默猜
    return { kind: 'cl', sqrtP: Number(sqrtP) / 2 ** 96, L: Number(L), tick, f: feeMul(feeBps) };
  }
  if (h.length < 128) return null;
  let b = BigInt('0x' + h.slice(0, 64));
  let q = BigInt('0x' + h.slice(64, 128));
  if (reversed) [b, q] = [q, b];
  return { kind: 'cp', b: Number(b), q: Number(q), f: feeMul(feeBps) };
}

/** 用 quote（token1）买入 base（token0），返回得到的 base 数量 + 是否跨出当前 tick */
function buyBase(st, qIn, policy) {
  if (st.kind === 'cp') {
    const eff = st.f * qIn;
    return { out: (st.b * eff) / (st.q + eff), capped: false };
  }
  const dy = st.f * qIn;
  const sqrtP2 = st.sqrtP + dy / st.L;
  const upper = Math.pow(1.0001, (st.tick + 1) / 2);
  if (sqrtP2 > upper) {
    // strict: 到边界为止（此后 L 不再是当前值，拒绝外推）
    // extrapolate: 假设边界外 L 不变（乐观上界），把算式继续算下去
    const out = policy === 'extrapolate' ? st.L * (1 / st.sqrtP - 1 / sqrtP2) : st.L * (1 / st.sqrtP - 1 / upper);
    return { out, capped: true };
  }
  return { out: st.L * (1 / st.sqrtP - 1 / sqrtP2), capped: false };
}

/** 卖出 base（token0），返回得到的 quote（token1）数量 + 是否跨出当前 tick */
function sellBase(st, bIn, policy) {
  if (st.kind === 'cp') {
    const eff = st.f * bIn;
    return { out: (st.q * eff) / (st.b + eff), capped: false };
  }
  const dx = st.f * bIn;
  const inv = 1 / st.sqrtP + dx / st.L;
  const sqrtP2 = 1 / inv;
  const lower = Math.pow(1.0001, st.tick / 2);
  if (sqrtP2 < lower) {
    const out = policy === 'extrapolate' ? st.L * (st.sqrtP - sqrtP2) : st.L * (st.sqrtP - lower);
    return { out, capped: true };
  }
  return { out: st.L * (st.sqrtP - sqrtP2), capped: false };
}

/**
 * 在 buyOn 买、在 sellOn 卖，给定 quote 交易额，返回净边际（bps，正=赚）。
 * @param qInRaw 交易额（quote 原始单位，USDC 是 1e6 计）
 */
export function roundTripBps(buyOn, sellOn, qInRaw, policy = 'strict') {
  const leg1 = buyBase(buyOn, qInRaw, policy);
  if (!leg1.out || leg1.out <= 0) return { bps: null, capped: leg1.capped };
  const leg2 = sellBase(sellOn, leg1.out, policy);
  if (!leg2.out || leg2.out <= 0) return { bps: null, capped: leg1.capped || leg2.capped };
  const bps = ((leg2.out - qInRaw) / qInRaw) * 10000;
  return { bps, capped: leg1.capped || leg2.capped };
}

/**
 * 两腿往返的**最优净边际**（bps，正=真能赚）。
 * 注意语义：这是"利润"，不是"价差"。两个方向都没钱赚时返回的那个负数只是占位，
 * 其量级没有意义 —— 所以状态机必须用 mode='pos'（只认正值）来筛窗口，
 * 不能用 |bps| 比较（否则"亏 30bps"会被当成"30bps 机会"）。
 */
export function executableEdgeBps(A, B, qInRaw, policy = 'strict') {
  const aToB = roundTripBps(A, B, qInRaw, policy); // 在 A 买、B 卖 → B 更贵
  const bToA = roundTripBps(B, A, qInRaw, policy); // 在 B 买、A 卖 → A 更贵
  const strictFail = aToB.bps == null || bToA.bps == null;
  const cands = [];
  if (aToB.bps != null && (policy !== 'strict' || !aToB.capped)) cands.push({ p: aToB.bps, dir: 'B>A' });
  if (bToA.bps != null && (policy !== 'strict' || !bToA.capped)) cands.push({ p: bToA.bps, dir: 'A>B' });
  if (!cands.length) return { bps: null, dir: null, reason: 'size-limited' };

  cands.sort((x, y) => y.p - x.p);
  const best = cands[0];
  if (best.p > 0) return { bps: best.dir === 'A>B' ? best.p : -best.p, dir: best.dir, reason: null };
  // 两边都亏：返回负值（mode='pos' 下永远不会开窗），不给方向
  return { bps: best.p, dir: best.dir, reason: strictFail ? 'size-limited' : 'no-profit' };
}
