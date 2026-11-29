// 择时代价：把 $10k 换币（USDC→WETH）在不同延迟下的成交差异量化出来。
// 这就是"金库再平衡"的核心问题：不是抢不抢得到，而是**等一会儿要多付多少**。
// 只用已有事件流，不需要新数据、不需要联网。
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
console.log(`事件 ${events.length} 条（近 48h）`);

const SIZES = [1000, 10000];
const DELAYS = [
  { label: '1 块≈200ms', sec: 0.2 },
  { label: '0.5s', sec: 0.5 },
  { label: '1s', sec: 1 },
  { label: '5s', sec: 5 },
  { label: '10s', sec: 10 },
  { label: '60s', sec: 60 },
];

// 每个池子的状态序列（按时间）
function seriesOf(src) {
  const pool = src.address.toLowerCase();
  return events
    .filter((e) => e.pool === pool)
    .map((e) => ({ ts: e.ts, st: quoteState(e.payload, src.amm, src.feeBps, false) }))
    .filter((x) => x.st);
}

// 用 quote 买 base 能拿到多少 base（与 quote.mjs 同公式）
function buyOut(st, qIn) {
  if (st.kind === 'cp') {
    const eff = st.f * qIn;
    return (st.b * eff) / (st.q + eff);
  }
  const dy = st.f * qIn;
  const sqrtP2 = st.sqrtP + dy / st.L;
  const upper = Math.pow(1.0001, (st.tick + 1) / 2);
  if (sqrtP2 > upper) return null;
  return st.L * (1 / st.sqrtP - 1 / sqrtP2);
}

for (const src of cfg.sources) {
  const s = seriesOf(src);
  if (s.length < 100) continue;
  console.log(`\n=== ${src.label}（${s.length} 个状态点）===`);
  for (const size of SIZES) {
    const qIn = size * 1e6; // USDC 6 位
    const rows = [];
    for (let i = 0; i < s.length; i++) {
      const now = s[i];
      const outNow = buyOut(now.st, qIn);
      if (!outNow) continue;
      const row = { feeBps: null, delays: {} };
      // 手续费本身就是"立即执行"的固定成本
      const effNow = now.st.f * qIn;
      void effNow;
      for (const d of DELAYS) {
        // 找 ts >= now.ts + d 的第一个状态点（找不到就 continue，不能 break：
        // 真实事件是稀疏的，短延迟找不到不代表长延迟也找不到）
        const j = s.findIndex((x, k) => k > i && x.ts >= now.ts + d.sec);
        if (j < 0) continue;
        const later = s[j];
        const outLater = buyOut(later.st, qIn);
        if (!outLater) continue;
        // 少拿到的 base 比例（bps）＝ 等待的代价
        row.delays[d.label] = ((outNow - outLater) / outNow) * 10000;
      }
      if (Object.keys(row.delays).length) rows.push(row);
    }
    const labels = Object.keys(rows[0]?.delays ?? {});
    console.log(`  $${size}：样本 ${rows.length}`);
    for (const lb of labels) {
      const v = rows.map((r) => r.delays[lb]).filter((x) => x != null).sort((a, b) => a - b);
      const abs = v.map(Math.abs).sort((a, b) => a - b);
      console.log(
        `    延迟 ${lb.padEnd(11)} 中位代价 ${quantile(v, 0.5).toFixed(2)}bps  ` +
          `|代价| p50 ${quantile(abs, 0.5).toFixed(2)} p90 ${quantile(abs, 0.9).toFixed(2)}  ` +
          `亏损概率 ${((v.filter((x) => x > 0).length / v.length) * 100).toFixed(0)}%`
      );
    }
  }
}
console.log('\n注：代价 = 等到下一个状态点时少拿到的 base 比例（bps）。正值=等亏了，负值=等赚了。');
