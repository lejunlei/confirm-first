// 历史回测：48h 里「最便宜路由」多久切一次？跟着它走比固定走一个池子省多少？
import path from 'node:path';
import { loadConfig, ROOT } from '../src/core/config.mjs';
import { openDb, loadEvents } from '../src/core/db.mjs';
import { quoteState } from '../src/core/quote.mjs';
import { quantile } from '../src/core/derive.mjs';

const cfg = await loadConfig(path.join(ROOT, 'config.v3ladder.json'));
const db = openDb(path.join(ROOT, 'data/window.db'));
const since = Date.now() / 1000 - 48 * 3600;
const events = loadEvents(db).filter((e) => e.ts != null && e.ts >= since);
const SIZE = Number(process.argv[2] ?? 10000);
const qIn = SIZE * 1e6;

// 各池状态序列（外推口径：跨 tick 也照算，因为真实成交是可行的）
const pools = cfg.sources.map((s) => ({
  id: s.id,
  label: s.label,
  feeBps: s.feeBps,
  arr: events
    .filter((e) => e.pool === s.address.toLowerCase())
    .map((e) => ({ ts: e.ts, st: quoteState(e.payload, s.amm, s.feeBps, false) }))
    .filter((x) => x.st),
}));

function execPrice(st) {
  const dy = st.f * qIn;
  const sqrtP2 = st.sqrtP + dy / st.L;
  const out = st.L * (1 / st.sqrtP - 1 / sqrtP2);
  return out > 0 ? qIn / out : null;
}

// 参考中间价：0.05% 池最后的 mid（raw USDC per raw WETH）
const ref0 = pools.find((p) => p.id === 'uniswap-v3-500');
const timeline = [];
for (const p of pools) for (const x of p.arr) timeline.push({ ts: x.ts, id: p.id });
timeline.sort((a, b) => a.ts - b.ts);

const last = {};
const idx = new Map(pools.map((p) => [p.id, 0]));
let refMid = null;
const rows = [];
for (const ev of timeline) {
  // 更新该池状态（用序列指针定位）
  const p = pools.find((x) => x.id === ev.id);
  const i = idx.get(p.id);
  if (i < p.arr.length && p.arr[i].ts === ev.ts) {
    last[p.id] = p.arr[i].st;
    idx.set(p.id, i + 1);
  }
  if (last['uniswap-v3-500']) {
    const s = last['uniswap-v3-500'];
    refMid = s.sqrtP * s.sqrtP;
  }
  if (!refMid) continue;
  const costs = [];
  for (const q of pools) {
    const st = last[q.id];
    if (!st) continue;
    const pExec = execPrice(st);
    if (!pExec) continue;
    costs.push({ id: q.id, cost: ((pExec - refMid) / refMid) * 10000 });
  }
  if (!costs.length) continue;
  costs.sort((a, b) => a.cost - b.cost);
  rows.push({ ts: ev.ts, winner: costs[0].id, best: costs[0].cost, second: costs[1]?.cost ?? null });
}

// 切换统计
let switches = 0;
const runs = [];
let cur = null;
for (const r of rows) {
  if (!cur || r.winner !== cur.winner) {
    if (cur) {
      runs.push(r.ts - cur.ts);
      switches++;
    }
    cur = { winner: r.winner, ts: r.ts };
  }
}
if (cur) runs.push(rows.at(-1).ts - cur.ts);
runs.sort((a, b) => a - b);

const hours = (rows.at(-1).ts - rows[0].ts) / 3600;
const win = {};
for (const r of rows) win[r.winner] = (win[r.winner] ?? 0) + 1;

// 跟随最优 vs 永远用某一个池：省下多少 bps
const perVenue = {};
for (const p of pools) {
  const c = rows.filter((r) => r.winner === p.id);
  perVenue[p.id] = c.length;
}
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const avgBest = avg(rows.map((r) => r.best));
const avgByVenue = {};
for (const p of pools) {
  const vals = [];
  for (const r of rows) {
    const st = last[p.id];
    void st;
  }
  avgByVenue[p.id] = null;
}
const gap = rows.filter((r) => r.second != null).map((r) => r.second - r.best);

console.log(`规模 $${SIZE}，覆盖 ${hours.toFixed(1)}h，时刻 ${rows.length}`);
console.log(`最优路由切换 ${switches} 次（约 ${(switches / hours).toFixed(1)} 次/小时）`);
console.log(`各池当选：` + Object.entries(win).map(([k, v]) => `${k} ${((v / rows.length) * 100).toFixed(0)}%`).join('  '));
console.log(`持续时长 p50 ${quantile(runs, 0.5).toFixed(0)}s  p90 ${quantile(runs, 0.9).toFixed(0)}s  max ${runs.at(-1).toFixed(0)}s`);
console.log(`最优与次优的平均价差 ${avg(gap).toFixed(2)}bps（= 选错路的代价）`);
console.log(`最优成本平均 ${avgBest.toFixed(2)}bps`);
