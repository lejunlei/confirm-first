// 窗口状态机（纯函数）。输入是一条按 (block, logIndex) 排序的、已归一化的取价事件流。
// 实时监听 / 历史回填 / 离线回放 共用这一个函数 —— 这就是"可复现"的实现保证：
// 窗口不是被"记录"下来的结论，而是从原始事件每次重新推出来的。
//
// 归一化后的价格态：{ b, q } = (token0 数量, token1 数量)，价差 bps 用 BigInt 精确算。

import { spreadBps } from './spread.mjs';
import { toPrice } from './topics.mjs';

const r2 = (x) => Math.round(x * 100) / 100;
const dirOf = (bps) => (bps >= 0 ? 'A>B' : 'B>A');

export function createMachine(opts) {
  const {
    openBps,
    closeBps,
    minWindowBlocks = 0,
    nominalBlockMs = 200,
    pair = {},
    keepSamples = false,
    edge = null, // 自定义"边际"函数：(A,B) => bps | null；null 表示这一拍算不出来
    metric = 'price',
    // 'abs'：|bps| 越大越算"机会"（标价差这种双向指标）
    // 'pos'：只有 bps 为正才是机会（可执行利润这种单向指标）——亏 30bps 绝不能算成 30bps 机会
    mode = 'abs',
  } = opts;

  const state = { A: null, B: null };
  let phase = 'idle';
  let cur = null;
  let seq = 0;
  const priceCtx = [pair.base?.decimals ?? 18, pair.quote?.decimals ?? 6];

  function px(s) {
    return s ? toPrice(s, priceCtx[0], priceCtx[1]) : null;
  }

  function open(evt, bps) {
    seq += 1;
    cur = {
      seq,
      metric,
      dir: dirOf(bps),
      openBps: r2(bps),
      peakBps: r2(bps),
      troughBps: r2(bps),
      samples: 1,
      open: {
        block: evt.block,
        logIndex: evt.logIndex,
        pool: evt.pool,
        ts: evt.ts,
        priceA: px(state.A),
        priceB: px(state.B),
        bps: r2(bps),
      },
      path: keepSamples ? [r2(bps)] : undefined,
    };
    phase = 'open';
  }

  function close(evt, bps, reason) {
    const w = cur;
    const durBlocks = Math.max(0, evt.block - w.open.block);
    const out = {
      ...w,
      closeBps: r2(bps),
      close: {
        block: evt.block,
        logIndex: evt.logIndex,
        pool: evt.pool,
        ts: evt.ts,
        priceA: px(state.A),
        priceB: px(state.B),
        bps: r2(bps),
        reason,
      },
      durMs: (evt.ts - w.open.ts) * 1000,
      durBlocks,
      durEstMs: Math.round(durBlocks * nominalBlockMs),
    };
    phase = 'idle';
    cur = null;
    return out;
  }

  function step(evt) {
    state[evt.pool] = evt.state;
    if (!state.A || !state.B) return [];
    const bps = edge ? edge(state.A, state.B) : spreadBps(state.A, state.B);
    if (bps == null || !Number.isFinite(bps)) return []; // 这一拍算不出来（例如交易额跨 tick），不改变窗口状态
    const out = [];

    if (phase === 'open') {
      if (mode === 'pos') {
        if (bps > cur.peakBps) cur.peakBps = r2(bps);
        if (bps < cur.troughBps) cur.troughBps = r2(bps);
      } else {
        if (Math.abs(bps) > Math.abs(cur.peakBps)) cur.peakBps = r2(bps);
        if (Math.abs(bps) < Math.abs(cur.troughBps)) cur.troughBps = r2(bps);
      }
      cur.samples += 1;
      if (cur.path) cur.path.push(r2(bps));

      const flipped = mode === 'abs' && bps * cur.openBps < 0;
      const dead = mode === 'pos' ? bps <= closeBps : Math.abs(bps) <= closeBps;
      if (flipped || dead) {
        const w = close(evt, bps, flipped ? 'flip' : 'below-close');
        if (w.durBlocks >= minWindowBlocks) out.push(w);
      }
    }

    const isOpp = mode === 'pos' ? bps >= openBps : Math.abs(bps) >= openBps;
    if (phase === 'idle' && isOpp) open(evt, bps);
    return out;
  }

  /** 数据流结束时调用：把还开着的窗口标为 censored（右删失，不能当样本混进分布） */
  function finish() {
    if (phase !== 'open') return null;
    const w = cur;
    return {
      ...w,
      close: null,
      closeBps: null,
      censored: true,
      durMs: null,
      durBlocks: null,
      durEstMs: null,
    };
  }

  function snapshot() {
    return {
      phase,
      seq,
      cur,
      A: state.A ? { b: state.A.b.toString(), q: state.A.q.toString() } : null,
      B: state.B ? { b: state.B.b.toString(), q: state.B.q.toString() } : null,
    };
  }

  function restore(snap) {
    if (!snap) return;
    phase = snap.phase;
    seq = snap.seq;
    cur = snap.cur;
    state.A = snap.A ? { b: BigInt(snap.A.b), q: BigInt(snap.A.q) } : null;
    state.B = snap.B ? { b: BigInt(snap.B.b), q: BigInt(snap.B.q) } : null;
  }

  return { step, finish, snapshot, restore };
}

export function sortEvents(events) {
  return events.sort((x, y) => x.block - y.block || x.logIndex - y.logIndex || (x.pool < y.pool ? -1 : 1));
}
