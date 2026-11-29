// 用「可执行口径」（扣完两边手续费+滑点后净边际为正）重算生存曲线。
// 这才是"真机会"的寿命分布，而不是"标价差越过某个数字"的寿命。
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
console.log(`events ${events.length}`);

const NOMINAL_MS = 200;
const LIFETIMES_MS = [200, 1000, 2000, 6000, 12000, 24000];
const SIZES = [1000, 10000];

for (const pair of pairs) {
  const label = pair.label ?? `${pair.a.slice(0, 10)}<>${pair.b.slice(0, 10)}`;
  for (const size of SIZES) {
    const ctx = { pair, sources, pairInfo, reversed: cfg.reversed ?? {} };
    // 可执行口径：开窗阈值 = 0（只要有正净边际就算机会），关窗也按 0
    const res = deriveWindows(events, ctx, {
      openBps: 0,
      closeBps: 0,
      minWindowBlocks: 1,
      nominalBlockMs: NOMINAL_MS,
      metric: 'exec',
      execSizeUsd: size,
      execPolicy: 'extrapolate',
    });
    const all = res.windows ?? [];
    const closed = all.filter((w) => !w.censored);
    if (!closed.length) {
      console.log(`\n[${label}] $${size}: 无正净边际窗口（n=0）`);
      continue;
    }
    const durs = closed.map((w) => w.durMs ?? w.dur_ms ?? (w.durBlocks ?? 0) * NOMINAL_MS).sort((a, b) => a - b);
    const p = (q) => durs[Math.min(durs.length - 1, Math.floor(q * durs.length))];
    const surv = LIFETIMES_MS.map((L) => {
      const n = durs.filter((d) => d >= L).length;
      return `${L / 1000}s:${((100 * n) / durs.length).toFixed(0)}%`;
    });
    const intra = closed.filter((w) => (w.durBlocks ?? 0) === 0).length;
    console.log(`\n[${label}] $${size}: 正净边际窗口 ${closed.length} 个（块内闭合 ${intra}，跨块 ${closed.length - intra}）`);
    console.log(`  p50 ${p(0.5)}ms  p90 ${p(0.9)}ms`);
    console.log(`  存活率 → ${surv.join('  ')}`);
  }
}
