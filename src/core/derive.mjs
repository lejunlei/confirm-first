// 派生层：原始事件 → 状态（标价态 + 报价格）→ 窗口。所有统计都从这里出。
//
// 两种口径：
//   metric='price' 用标价差（BigInt 精确，回答"价差有多大"）
//   metric='exec'  用可执行边际（固定交易额过池，回答"吃完滑点还剩多少"）
// 同一个状态机、同一个回放路径，只是喂给它的"边际"函数不同。

import { normalize } from './topics.mjs';
import { quoteState, executableEdgeBps } from './quote.mjs';
import { createMachine, sortEvents } from './machine.mjs';

function sidesOf(pair) {
  return new Map([
    [pair.a, 'A'],
    [pair.b, 'B'],
  ]);
}

/**
 * @param events  [{pool, block, logIndex, ts, payload}]
 * @param ctx     {pair, sources, reversed, pairInfo}
 * @param opts    {openBps, closeBps, minWindowBlocks, nominalBlockMs, metric, execSizeUsd}
 */
export function deriveWindows(events, ctx, opts) {
  const metric = opts.metric ?? 'price';
  const sideByAddr = new Map();
  const srcByAddr = new Map();
  for (const s of ctx.sources) {
    const side = sidesOf(ctx.pair).get(s.id);
    if (!side) continue;
    sideByAddr.set(s.address.toLowerCase(), side);
    srcByAddr.set(s.address.toLowerCase(), s);
  }

  const quoteDecimals = ctx.pairInfo?.quote?.decimals ?? 6;
  const qInRaw = (opts.execSizeUsd ?? 10000) * 10 ** quoteDecimals;
  const policy = opts.execPolicy ?? 'extrapolate';
  let edgeNull = 0;
  const edgeFn =
    metric === 'exec'
      ? (A, B) => {
          if (!A.quote || !B.quote) return null;
          const r = executableEdgeBps(A.quote, B.quote, qInRaw, policy);
          if (r.bps == null) {
            edgeNull++;
            return null;
          }
          return r.bps;
        }
      : null;

  const machine = createMachine({
    ...opts,
    pair: ctx.pairInfo,
    edge: edgeFn,
    metric,
    mode: metric === 'exec' ? 'pos' : 'abs',
  });
  const windows = [];
  let fed = 0;
  let skipped = 0;
  let noQuote = 0;

  for (const e of events) {
    const side = sideByAddr.get(e.pool);
    if (!side) continue;
    const src = srcByAddr.get(e.pool);
    const price = normalize(e.payload, src.amm, !!ctx.reversed[e.pool]);
    if (!price) {
      skipped++;
      continue;
    }
    const qs = quoteState(e.payload, src.amm, src.feeBps ?? 30, !!ctx.reversed[e.pool]);
    if (!qs && metric === 'exec') noQuote++;
    const state = { ...price, quote: qs };
    fed++;
    const out = machine.step({ pool: side, block: e.block, logIndex: e.logIndex, ts: e.ts ?? 0, state });
    for (const w of out) windows.push(w);
  }
  return { windows, openAtEnd: machine.finish(), fed, skipped, noQuote, edgeNull };
}

export function quantile(sortedArr, p) {
  if (!sortedArr.length) return null;
  if (sortedArr.length === 1) return sortedArr[0];
  const idx = (sortedArr.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedArr[lo];
  return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (idx - lo);
}

/** bootstrap 中位数置信区间（结果里必须带不确定性，否则一个 14 样本的中位数会被当成常数） */
export function bootstrapMedianCI(values, iters = 2000, alpha = 0.1) {
  if (values.length < 3) return null;
  const rng = (n) => Math.floor(Math.random() * n);
  const meds = [];
  for (let i = 0; i < iters; i++) {
    const s = new Array(values.length);
    for (let k = 0; k < values.length; k++) s[k] = values[rng(values.length)];
    s.sort((a, b) => a - b);
    meds.push(quantile(s, 0.5));
  }
  meds.sort((a, b) => a - b);
  return {
    lo: meds[Math.floor(iters * (alpha / 2))],
    hi: meds[Math.floor(iters * (1 - alpha / 2))],
    iters,
    alpha,
  };
}

export { sortEvents };
