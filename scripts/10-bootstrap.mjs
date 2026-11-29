// 结果稳健性：经济口径的 p50 到底有多可信（bootstrap 置信区间）。
import path from 'node:path';
import { loadConfig, ROOT } from '../src/core/config.mjs';
import { openDb, loadEvents, getMeta } from '../src/core/db.mjs';
import { deriveWindows, quantile } from '../src/core/derive.mjs';

const cfg = await loadConfig();
const db = openDb(path.join(ROOT, 'data/window.db'));
const events = loadEvents(db).filter((e) => e.ts != null);
const reversed = JSON.parse(getMeta(db, 'dataset.reversed', '{}'));
const srcById = new Map(cfg.sources.map((s) => [s.id, s]));

const margin = cfg.analysis?.actionableMarginBps ?? 2;
const B = 4000;
const rng = (n) => Math.floor(Math.random() * n);

console.log(`样本 ${events.length} 条事件；bootstrap ${B} 次（90% 区间）\n`);

for (const pair of cfg.pairs) {
  const fee = (srcById.get(pair.a)?.feeBps ?? 30) + (srcById.get(pair.b)?.feeBps ?? 30);
  const th = fee + margin;
  const { windows } = deriveWindows(
    events,
    { pair, sources: cfg.sources, reversed, pairInfo: cfg.pair },
    { openBps: th, closeBps: th / 2, minWindowBlocks: 0, nominalBlockMs: cfg.chain.nominalBlockMs }
  );
  const durs = windows.map((w) => w.durEstMs).filter((x) => x != null);
  if (!durs.length) {
    console.log(`${pair.id}: 无窗口`);
    continue;
  }
  const p50s = [];
  const means = [];
  for (let b = 0; b < B; b++) {
    const s = [];
    for (let i = 0; i < durs.length; i++) s.push(durs[rng(durs.length)]);
    s.sort((x, y) => x - y);
    p50s.push(quantile(s, 0.5));
    means.push(s.reduce((a, c) => a + c, 0) / s.length);
  }
  p50s.sort((x, y) => x - y);
  means.sort((x, y) => x - y);
  const hrs = new Array(24).fill(0);
  for (const w of windows) hrs[(new Date(w.open.ts * 1000).getUTCHours() + 8) % 24]++;
  const busy = hrs.map((n, h) => (n ? `${h}:00×${n}` : null)).filter(Boolean);

  console.log(
    `${pair.id.padEnd(12)} ≥${th}bps  n=${durs.length}\n` +
      `    p50 点估计 ${Math.round(quantile(durs.slice().sort((a, b) => a - b), 0.5))}ms  ` +
      `bootstrap 90%CI [${Math.round(p50s[Math.floor(B * 0.05)])}ms, ${Math.round(p50s[Math.floor(B * 0.95)])}ms]\n` +
      `    均值 ${Math.round(means[B >> 1])}ms  寿命跨度 ${Math.round(Math.min(...durs))}ms ~ ${Math.round(Math.max(...durs))}ms\n` +
      `    北京时间出没时段: ${busy.join(' ')}`
  );
}
