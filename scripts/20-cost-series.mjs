// 证伪/证实「成本闹钟」的核心承诺：执行成本有没有可等的低位窗口？
// 对每个规模，算出三个 V3 费率池里"当下能成交的最便宜成本"，看它的分布与波动。
import path from 'node:path';
import { loadConfig, ROOT } from '../src/core/config.mjs';
import { openDb, loadEvents } from '../src/core/db.mjs';
import { quoteState } from '../src/core/quote.mjs';
import { quantile } from '../src/core/derive.mjs';

const cfgFile = process.argv.includes('--config')
  ? process.argv[process.argv.indexOf('--config') + 1]
  : 'config.v3ladder.json';
const cfg = await loadConfig(path.join(ROOT, cfgFile));
const db = openDb(path.join(ROOT, 'data/window.db'));
const since = Date.now() / 1000 - 48 * 3600;
const events = loadEvents(db).filter((e) => e.ts != null && e.ts >= since);

const decQ = cfg.pair.quote.decimals;

/** 买 base 的执行成本（相对中间价的 bps）+ 能否在当前 tick 内完成 */
function execCost(st, qIn) {
  const mid = st.kind === 'cp' ? st.q / st.b : st.sqrtP * st.sqrtP;
  let out;
  if (st.kind === 'cp') {
    const eff = st.f * qIn;
    out = (st.b * eff) / (st.q + eff);
  } else {
    const dy = st.f * qIn;
    const sqrtP2 = st.sqrtP + dy / st.L;
    const upper = Math.pow(1.0001, (st.tick + 1) / 2);
    if (sqrtP2 > upper) return null;
    out = st.L * (1 / st.sqrtP - 1 / sqrtP2);
  }
  if (!out) return null;
  const exec = qIn / out;
  return ((exec - mid) / mid) * 10000;
}

const byPool = new Map();
for (const src of cfg.sources) {
  const arr = [];
  for (const e of events) {
    if (e.pool !== src.address.toLowerCase()) continue;
    const st = quoteState(e.payload, src.amm, src.feeBps, false);
    if (st) arr.push({ ts: e.ts, st });
  }
  byPool.set(src.id, arr);
  console.log(`${src.label.padEnd(22)} 状态点 ${arr.length}`);
}

for (const size of [1000, 10000]) {
  const qIn = size * 10 ** decQ;
  // 逐个状态点：取所有池子里最便宜的那个
  const all = [];
  for (const [id, arr] of byPool) for (const x of arr) all.push({ ts: x.ts, id, st: x.st });
  all.sort((a, b) => a.ts - b.ts);

  // 每个"时刻"用当时各池最新状态
  const latest = {};
  const series = [];
  for (const x of all) {
    latest[x.id] = x.st;
    const costs = [];
    for (const [id, st] of Object.entries(latest)) {
      const c = execCost(st, qIn);
      if (c != null) costs.push({ id, c });
    }
    if (!costs.length) continue;
    costs.sort((a, b) => a.c - b.c);
    series.push({ ts: x.ts, best: costs[0].c, venue: costs[0].id, nVenues: costs.length });
  }

  const vals = series.map((s) => s.best).sort((a, b) => a - b);
  const p = (q) => quantile(vals, q);
  console.log(`\n=== $${size} 最优可执行成本（48h，${series.length} 个时刻）===`);
  console.log(
    `  p10 ${p(0.1).toFixed(2)}  p50 ${p(0.5).toFixed(2)}  p90 ${p(0.9).toFixed(2)}  ` +
      `min ${vals[0].toFixed(2)}  max ${vals.at(-1).toFixed(2)}  (bps)`
  );
  // 各池胜出占比
  const win = {};
  for (const s of series) win[s.venue] = (win[s.venue] ?? 0) + 1;
  console.log('  最便宜 venue 占比：' + Object.entries(win).map(([k, v]) => `${k} ${((v / series.length) * 100).toFixed(0)}%`).join('  '));

  // 低位窗口：成本 <= p20 的连续时段能持续多久
  const thr = p(0.2);
  let runs = [];
  let cur = null;
  for (const s of series) {
    if (s.best <= thr) {
      if (!cur) cur = { from: s.ts, to: s.ts };
      else cur.to = s.ts;
    } else if (cur) {
      runs.push(cur.to - cur.from);
      cur = null;
    }
  }
  if (cur) runs.push(cur.to - cur.from);
  runs = runs.filter((d) => d > 0).sort((a, b) => a - b);
  const totalLow = series.filter((s) => s.best <= thr).length / series.length;
  console.log(
    `  低位（≤p20=${thr.toFixed(2)}bps）占时间 ${(totalLow * 100).toFixed(1)}%，` +
      `连续低位时段 ${runs.length} 段，时长 p50 ${quantile(runs, 0.5)?.toFixed(0) ?? '-'}s p90 ${quantile(runs, 0.9)?.toFixed(0) ?? '-'}s`
  );
}
