// 价格与价差：全部用 BigInt 精确算，浮点只用于展示。
// 约定 price = quote per base（这里 = USDC per WETH）。
// 由于两个池子标的是同一对资产，decimals 在比值里严格抵消：
//   pA/pB = (qA/bA)/(qB/bB) = (qA*bB)/(bA*qB)
// 所以 bps 完全不需要浮点，也不受 decimals 影响。

export function orient(reserves, reversed) {
  return reversed ? { b: reserves.r1, q: reserves.r0 } : { b: reserves.r0, q: reserves.r1 };
}

export function priceOf(pos, decBase, decQuote) {
  // 仅用于展示/落库
  return Number(pos.q) / 10 ** decQuote / (Number(pos.b) / 10 ** decBase);
}

/** A 相对 B 的价差（bps，带符号）。>0 表示 A 比 B 贵。 */
export function spreadBps(a, b) {
  if (a.b === 0n || b.b === 0n || a.q === 0n || b.q === 0n) return 0;
  const num = a.q * b.b;
  const den = a.b * b.q;
  if (den === 0n) return 0;
  return Number(((num - den) * 1_000_000n) / den) / 100; // 1e-2 bps 精度
}

/** 跨两个池子跑一趟的粗成本：两边手续费之和（bps）。gas 另计。 */
export function roundTripFeeBps(sources) {
  return sources.reduce((s, x) => s + (x.feeBps ?? 30), 0);
}
