// 可执行口径的生存曲线（修正版）：
// ① 只用净边际为正的窗口（metric='exec'），不再把"成本地板以下的价格抖动"当机会
// ② 时长用块差估算 durEstMs（整秒时间戳会把同块内窗口压成 0）
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';
import { deriveWindows } from '../src/core/derive.mjs';

const cfg = JSON.parse(readFileSync(path.join(ROOT, 'config.v3ladder.json'), 'utf8'));
const db = new DatabaseSync(path.join(ROOT, 'data', 'window.db'));
const sources = cfg.sources ?? cfg.pools ?? [];
const pairs = cfg.pairs ?? [];
const pairInfo = cfg.pairInfo ?? cfg.asset ?? {};

const addrList = sources.map((s) => `'${s.address.toLowerCase()}'`).join(',');
const rows = db
  .prepare(`SELECT pool, block, log_index, ts, payload FROM events WHERE lower(pool) IN (${addrList}) ORDER BY block, log_index`)
  .all();
const events = rows.map((r) => ({ pool: r.pool, block: Number(r.block), logIndex: Number(r.log_index), ts: Number(r.ts), payload: r.payload }));

const NOMINAL_MS = 200;
const durOf = (w) => {
  const est = w.durEstMs ?? w.dur_est_ms;
  if (est != null) return Number(est);
  const blocks = Number(w.durBlocks ?? w.dur_blocks ?? 0);
  return blocks * NOMINAL_MS;
};
const LIFETIMES_MS = [200, 1000, 2000, 6000, 12000, 24000];

console.log('字段样例:', JSON.stringify(Object.keys(events[0])));
console.log('events', events.length);

const report = (label, closed, extra = '') => {
  if (!closed.length) return console.log(`\n[${label}] 无样本${extra}`);
  const durs = closed.map(durOf).sort((a, b) => a - b);
  const p = (q) => durs[Math.min(durs.length - 1, Math.floor(q * durs.length))];
  const surv = LIFETIMES_MS.map((L) => {
    const n = durs.filter((d) => d >= L).length;
    return `${L / 1000}s:${((100 * n) / durs.length).toFixed(0)}%`;
  });
  console.log(`\n[${label}]${extra}  n=${closed.length}  p50 ${p(0.5)}ms  p90 ${p(0.9)}ms`);
  console.log(`  survive -> ${surv.join('  ')}`);
};

for (const pair of pairs) {
  const label = pair.label ?? 'pair';
  // A) 净边际为正（真机会）
  for (const size of [1000, 10000]) {
    const ctx = { pair, sources, pairInfo, reversed: cfg.reversed ?? {} };
    const res = deriveWindows(events, ctx, {
      openBps: 0,
      closeBps: 0,
      minWindowBlocks: 0,
      nominalBlockMs: NOMINAL_MS,
      metric: 'exec',
      execSizeUsd: size,
      execPolicy: 'extrapolate',
    });
    const all = res.windows ?? [];
    const closed = all.filter((w) => !w.censored);
    const intra = closed.filter((w) => durOf(w) === 0).length;
    report(`${label} $${size} 可执行`, closed, `（块内 ${intra} / 跨块 ${closed.length - intra}）`);
  }
  // B) 对照：纯价差口径 5bps（含成本地板以下），但这次用块差时长
  const ctx = { pair, sources, pairInfo, reversed: cfg.reversed ?? {} };
  const res = deriveWindows(events, ctx, { openBps: 5, closeBps: 5, minWindowBlocks: 0, nominalBlockMs: NOMINAL_MS, metric: 'price' });
  const closed = (res.windows ?? []).filter((w) => !w.censored);
  report(`${label} 价差 5bps（含非机会）`, closed);
}
