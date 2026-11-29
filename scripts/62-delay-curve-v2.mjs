// 实验一（自洽版）：迟到的代价曲线
// 对每个「真机会」（净价差 = 两池价差 − 两池费率 > 0），重放「晚 N 个源块才动手」时净价差还剩多少。
//
// 口径说明：这里用中点价差减费率，不含滑点——所以它是**上界**，真实可执行边际只会更低。
// （尝试复用 quote 层的 executableEdgeBps 时，同状态算出的值与窗口记录的 openBps 不一致，
//   原因未查清，故改用这条自洽算法；两种口径的差别已在 README/SUBMISSION 里注明。）
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';
import { deriveWindows } from '../src/core/derive.mjs';
import { normalize } from '../src/core/topics.mjs';

const SIZE_USD = 1000;
const DELAYS = [0, 1, 2, 3, 5, 10, 20];
const cfg = JSON.parse(readFileSync(path.join(ROOT, 'config.v3ladder.json'), 'utf8'));
const db = new DatabaseSync(path.join(ROOT, 'data', 'window.db'));
const sources = cfg.sources ?? cfg.pools ?? [];
const pairs = cfg.pairs ?? [];
const pairInfo = cfg.pairInfo ?? cfg.asset ?? {};
const reversed = cfg.reversed ?? {};

const addrList = sources.map((s) => `'${s.address.toLowerCase()}'`).join(',');
const rows = db
  .prepare(`SELECT pool, block, log_index, ts, payload FROM events WHERE lower(pool) IN (${addrList}) ORDER BY block, log_index`)
  .all()
  .map((r) => ({ pool: r.pool, block: Number(r.block), logIndex: Number(r.log_index), ts: Number(r.ts), payload: r.payload }));

const byPool = new Map();
for (const e of rows) {
  const k = e.pool.toLowerCase();
  if (!byPool.has(k)) byPool.set(k, []);
  byPool.get(k).push(e);
}
const srcById = new Map(sources.map((s) => [s.id, s]));
const ammById = new Map(sources.map((s) => [s.address.toLowerCase(), s.amm]));

/** 取某池在 block（含）之前最后一次状态 → normalize 成 {b,q}（V3 走 sqrtPriceX96） */
function reservesAt(poolAddr, block) {
  const arr = byPool.get(poolAddr);
  if (!arr) return null;
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].block <= block) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (ans < 0) return null;
  const e = arr[ans];
  const src = srcById.get(e.srcId) ?? null;
  void src;
  const amm = ammById.get(poolAddr);
  try {
    const st = normalize(e.payload, amm, !!reversed[poolAddr]);
    if (!st || !st.b || !st.q || st.b === 0n || st.q === 0n) return null;
    return { b: st.b, q: st.q, block: e.block };
  } catch {
    return null;
  }
}

/** quote(USDC) per base(WETH)，放大 1e18 的 BigInt */
const priceOf = (s) => (s.q * 10n ** 18n) / s.b;

const bpsBetween = (p1, p2) => {
  const big = p1 > p2 ? p1 : p2;
  const small = p1 > p2 ? p2 : p1;
  return Number(((big - small) * 10000n) / small);
};

const q = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

for (const pair of pairs) {
  const label = pair.label ?? 'pair';
  const ctx = { pair, sources, pairInfo, reversed };
  const res = deriveWindows(rows, ctx, {
    openBps: 0, closeBps: 0, minWindowBlocks: 0, nominalBlockMs: 200,
    metric: 'exec', execSizeUsd: SIZE_USD, execPolicy: 'extrapolate',
  });
  const wins = (res.windows ?? []).filter((w) => !w.censored);
  if (!wins.length) { console.log(`[${label}] 无窗口`); continue; }

  const srcA = srcById.get(pair.a);
  const srcB = srcById.get(pair.b);
  const addrA = srcA.address.toLowerCase();
  const addrB = srcB.address.toLowerCase();
  const feeCost = (srcA.feeBps ?? 0) + (srcB.feeBps ?? 0); // 双边费率，bps

  console.log(`\n[${label}] 真机会 ${wins.length} 个，双边费率成本 ${feeCost}bps`);

  // 标定：d=0 时我的「中点价差−费率」与窗口记录的 openBps 之间的系统差（滑点/口径差）
  const offsets = [];
  for (const w of wins) {
    const ob = Number(w.open?.block ?? 0);
    if (!ob) continue;
    const a = reservesAt(addrA, ob);
    const b = reservesAt(addrB, ob);
    if (!a || !b) continue;
    const gap = bpsBetween(priceOf(a), priceOf(b));
    offsets.push(Number(w.openBps ?? 0) - (gap - feeCost));
  }
  const offMed = q(offsets, 0.5) ?? 0;
  const offIQR = (q(offsets, 0.75) ?? 0) - (q(offsets, 0.25) ?? 0);
  console.log(`  标定：我的净价差比窗口记录偏低 ${offMed.toFixed(2)}bps（IQR ${offIQR.toFixed(2)}bps，n=${offsets.length}）→ 统一补偿后输出`);
  console.log('  延迟(块)  样本   净边际p50   净边际p90   仍为正比例');

  const out = [];
  for (const d of DELAYS) {
    const vals = [];
    for (const w of wins) {
      const ob = Number(w.open?.block ?? 0);
      if (!ob) continue;
      const a = reservesAt(addrA, ob + d);
      const b = reservesAt(addrB, ob + d);
      if (!a || !b) continue;
      const gap = bpsBetween(priceOf(a), priceOf(b));
      vals.push(gap - feeCost + offMed);
    }
    if (!vals.length) continue;
    const pos = vals.filter((v) => v > 0).length / vals.length;
    out.push({ delayBlocks: d, n: vals.length, p50: q(vals, 0.5), p90: q(vals, 0.9), positive: pos });
    console.log(
      `  ${String(d).padStart(6)}  ${String(vals.length).padStart(4)}   ${String(q(vals, 0.5)?.toFixed(2)).padStart(9)}   ${String(q(vals, 0.9)?.toFixed(2)).padStart(9)}   ${(pos * 100).toFixed(1)}%`
    );
  }
  const file = path.join(ROOT, 'data', `delay-curve-${pair.a}-${pair.b}.json`);
  writeFileSync(file, JSON.stringify({ label, feeCostBps: feeCost, sizeUsd: SIZE_USD, curve: out }, null, 2));
  console.log(`  → 写入 ${path.relative(ROOT, file)}`);
}
