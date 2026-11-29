// 迟到代价表：从 events 重建窗口 → 生存曲线 P(寿命 >= L) → 与实测环路延迟对照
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
console.log(`config: ${sources.length} sources, ${pairs.length} pairs`);

const addrList = sources.map((s) => `'${s.address.toLowerCase()}'`).join(',');
const rows = db
  .prepare(`SELECT pool, block, log_index, ts, payload FROM events WHERE lower(pool) IN (${addrList}) ORDER BY block, log_index`)
  .all();
console.log(`events: ${rows.length}`);

const events = rows.map((r) => ({
  pool: r.pool,
  block: Number(r.block),
  logIndex: Number(r.log_index),
  ts: Number(r.ts),
  payload: r.payload,
}));

if (!events.length) {
  console.log('no events');
  process.exit(0);
}
const spanBlocks = events.at(-1).block - events[0].block;
console.log(`blocks ${events[0].block}..${events.at(-1).block} (${spanBlocks} blocks ~ ${((spanBlocks * 0.2) / 3600).toFixed(1)} h)`);

const NOMINAL_MS = 200;
const THRESHOLDS = [1, 5, 10, 20, 50];
const LIFETIMES_MS = [200, 1000, 2000, 6000, 12000, 24000, 60000];

for (const pair of pairs) {
  const name = `${pair.a.slice(0, 8)}<>${pair.b.slice(0, 8)}`;
  for (const openBps of THRESHOLDS) {
    const ctx = { pair, sources, pairInfo, reversed: cfg.reversed ?? {} };
    const res = deriveWindows(events, ctx, {
      openBps,
      closeBps: openBps,
      minWindowBlocks: 1,
      nominalBlockMs: NOMINAL_MS,
      metric: 'price',
    });
    const closed = (res.windows ?? []).filter((w) => !w.censored);
    if (closed.length < 5) continue;
    const durs = closed
      .map((w) => w.durMs ?? w.dur_ms ?? (w.durBlocks ?? 0) * NOMINAL_MS)
      .sort((a, b) => a - b);
    const p = (q) => durs[Math.min(durs.length - 1, Math.floor(q * durs.length))];
    const surv = LIFETIMES_MS.map((L) => {
      const n = durs.filter((d) => d >= L).length;
      return `${L / 1000}s:${((100 * n) / durs.length).toFixed(0)}%`;
    });
    console.log(`\n[${name}] thr ${openBps}bps  windows ${closed.length}  p50 ${p(0.5)}ms  p90 ${p(0.9)}ms`);
    console.log(`  survive -> ${surv.join('  ')}`);
  }
}
