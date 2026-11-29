// 离线回放：只吃导出样本（或本地 DB），不联网，用同一个状态机重新推导窗口。
// 用法:
//   node src/replay.mjs --sample data/samples/sample.jsonl
//   node src/replay.mjs --sample data/samples/sample.jsonl --compare data/analysis.json   ← 校验"同分布"
import path from 'node:path';
import { readFileSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { loadConfig, ROOT } from './core/config.mjs';
import { openDb, loadEvents } from './core/db.mjs';
import { deriveWindows, quantile } from './core/derive.mjs';

const args = process.argv.slice(2);
const argOf = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};

const cfg = await loadConfig();
const sampleFile = argOf('sample', null);
const dbFile = argOf('db', null);
const compareFile = argOf('compare', null);
const thresholdOverride = argOf('bps', null);

let meta = null;
let events = [];

if (sampleFile) {
  const rl = createInterface({ input: createReadStream(path.join(ROOT, sampleFile), 'utf8'), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const o = JSON.parse(line);
    if (o.type === 'meta') {
      meta = o;
      continue;
    }
    events.push({ pool: o.p, block: o.b, logIndex: o.i, ts: o.t, payload: o.d });
  }
  console.log(`离线回放：${events.length} 条事件（样本 ${sampleFile}）`);
} else {
  const db = openDb(path.join(ROOT, dbFile ?? 'data/window.db'));
  events = loadEvents(db);
  console.log(`离线回放：${events.length} 条事件（本地 DB）`);
}

const reversed = meta?.reversed ?? {};
const sources = meta?.sources ?? cfg.sources;
const pairs = meta?.pairs ?? cfg.pairs;
const pairInfo = meta?.pair ?? cfg.pair;
const nominalBlockMs = meta?.nominalBlockMs ?? cfg.chain.nominalBlockMs;

if (!events.length) {
  console.error('没有事件可回放');
  process.exit(1);
}
const tsOk = events.filter((e) => e.ts != null).length;
// 与 analyze 口径一致：没有时间戳的事件无法算寿命，一律排除（并在输出里报数）
const dropped = events.length - tsOk;
events = events.filter((e) => e.ts != null);
console.log(
  `时间戳完整 ${tsOk}/${tsOk + dropped}${dropped ? `（丢弃无时间戳 ${dropped} 条，与 analyze 口径一致）` : ''}，` +
    `覆盖块 ${events[0]?.block}..${events.at(-1)?.block}`
);

const thresholds = thresholdOverride
  ? [Number(thresholdOverride)]
  : (cfg.analysis?.thresholds ?? [10]);

const summary = [];
for (const pair of pairs) {
  for (const th of thresholds) {
    const { windows, openAtEnd, fed } = deriveWindows(
      events,
      { pair, sources, reversed, pairInfo },
      { openBps: th, closeBps: th / 2, minWindowBlocks: cfg.windows.minWindowBlocks, nominalBlockMs }
    );
    const durs = windows.map((w) => w.durEstMs).filter((x) => x != null).sort((a, b) => a - b);
    const row = {
      pair: pair.id,
      openBps: th,
      n: windows.length,
      p50: quantile(durs, 0.5),
      p90: quantile(durs, 0.9),
      p99: quantile(durs, 0.99),
      max: durs.at(-1) ?? null,
      fed,
      openAtEnd: !!openAtEnd,
    };
    summary.push(row);
    console.log(
      `  ${row.pair.padEnd(12)} ≥${String(th).padStart(4)}bps  窗口 ${String(row.n).padStart(4)}  ` +
        `p50=${fmt(row.p50)} p90=${fmt(row.p90)} p99=${fmt(row.p99)} max=${fmt(row.max)}` +
        (row.openAtEnd ? '  [末尾有未闭合窗口，已排除]' : '')
    );
  }
}

if (compareFile) {
  const ref = JSON.parse(readFileSync(path.join(ROOT, compareFile), 'utf8'));
  console.log(`\n与 ${compareFile} 比对（用实时/回填口径产出的同一阈值）：`);
  let ok = 0;
  let bad = 0;
  for (const p of ref.pairs) {
    for (const r of p.rows) {
      const mine = summary.find((s) => s.pair === p.id && s.openBps === r.openBps);
      if (!mine) continue;
      const sameN = mine.n === r.n;
      const sameP50 = (mine.p50 == null && r.dur.p50 == null) || Math.abs((mine.p50 ?? 0) - (r.dur.p50 ?? 0)) <= 1;
      if (sameN && sameP50) ok++;
      else {
        bad++;
        console.log(`  ✗ ${p.id} ≥${r.openBps}bps: 回放 n=${mine.n} p50=${mine.p50} vs 记录 n=${r.n} p50=${r.dur.p50}`);
      }
    }
  }
  console.log(`  ${bad === 0 ? '✅ 全部一致' : '❌ 有差异'}：${ok} 项一致，${bad} 项不一致`);
  if (bad) process.exitCode = 2;
}

function fmt(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3600000) return `${(ms / 60000).toFixed(1)}min`;
  return `${(ms / 3600000).toFixed(1)}h`;
}
