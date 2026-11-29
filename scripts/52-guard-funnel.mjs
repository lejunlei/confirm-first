// 护栏的预期收益：可执行窗口里，有多少"活过一个块 / 两个块"。
// 这就是 candidate → confirmed → fired 漏斗的离线预测。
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
const events = db
  .prepare(`SELECT pool, block, log_index, ts, payload FROM events WHERE lower(pool) IN (${addrList}) ORDER BY block, log_index`)
  .all()
  .map((r) => ({ pool: r.pool, block: Number(r.block), logIndex: Number(r.log_index), ts: Number(r.ts), payload: r.payload }));

const NOMINAL_MS = 200;
for (const pair of pairs) {
  const label = pair.label ?? 'pair';
  const ctx = { pair, sources, pairInfo, reversed: cfg.reversed ?? {} };
  for (const size of [1000, 10000]) {
    const res = deriveWindows(events, ctx, {
      openBps: 0,
      closeBps: 0,
      minWindowBlocks: 0,
      nominalBlockMs: NOMINAL_MS,
      metric: 'exec',
      execSizeUsd: size,
      execPolicy: 'extrapolate',
    });
    const closed = (res.windows ?? []).filter((w) => !w.censored);
    if (!closed.length) {
      console.log(`[${label}] $${size}: n=0`);
      continue;
    }
    const blocks = closed.map((w) => Number(w.durBlocks ?? w.dur_blocks ?? 0));
    const n = blocks.length;
    const ge = (k) => blocks.filter((b) => b >= k).length;
    console.log(`\n[${label}] $${size}：可执行窗口 ${n} 个`);
    console.log(`  活过 0 块（同块内就没了）: ${ge(0)}  ${((100 * ge(0)) / n).toFixed(0)}%`);
    console.log(`  活过 ≥1 块（下一块还在）: ${ge(1)}  ${((100 * ge(1)) / n).toFixed(0)}%`);
    console.log(`  活过 ≥2 块（够一次跨链往返）: ${ge(2)}  ${((100 * ge(2)) / n).toFixed(0)}%`);
    console.log(`  活过 ≥3 块: ${ge(3)}  ${((100 * ge(3)) / n).toFixed(0)}%`);
    const fires = ge(2);
    console.log(`  → 护栏若设 confirmBlocks=2：候选 ${n}，应开火 ${fires}，省掉 ${n - fires} 次无效执行（${((100 * (n - fires)) / n).toFixed(0)}%）`);
  }
}
