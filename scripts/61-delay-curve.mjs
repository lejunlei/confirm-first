// 实验一：迟到的代价曲线（美元化）
// 对每个「真机会」（可执行口径净边际 > 0），模拟「晚 N 个源块才动手」时的净边际还剩多少。
// 这是对 74.5h 真实事件流的重放，不是模型假设。
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';
import { deriveWindows } from '../src/core/derive.mjs';
import { quoteState, executableEdgeBps } from '../src/core/quote.mjs';

const SIZE_USD = 1000;
const DELAYS = [0, 1, 2, 3, 5, 10, 20];
const cfg = JSON.parse(readFileSync(path.join(ROOT, 'config.v3ladder.json'), 'utf8'));
const db = new DatabaseSync(path.join(ROOT, 'data', 'window.db'));
const sources = cfg.sources ?? cfg.pools ?? [];
const pairs = cfg.pairs ?? [];
const pairInfo = cfg.pairInfo ?? cfg.asset ?? {};

const addrList = sources.map((s) => `'${s.address.toLowerCase()}'`).join(',');
const rows = db
  .prepare(`SELECT pool, block, log_index, ts, payload FROM events WHERE lower(pool) IN (${addrList}) ORDER BY block, log_index`)
  .all()
  .map((r) => ({ pool: r.pool.toLowerCase(), block: Number(r.block), logIndex: Number(r.log_index), payload: r.payload }));

// 每个池子的事件序列，便于二分查「某块时的状态」
const byPool = new Map();
for (const e of rows) {
  if (!byPool.has(e.pool)) byPool.set(e.pool, []);
  byPool.get(e.pool).push(e);
}
const srcByAddr = new Map(sources.map((s) => [s.address.toLowerCase(), s]));
const addrById = new Map(sources.map((s) => [s.id, s.address.toLowerCase()]));
const reversed = cfg.reversed ?? {};

function lastEventAtOrBefore(pool, block) {
  const arr = byPool.get(pool);
  if (!arr || !arr.length) return null;
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].block <= block) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans] : null;
}

function stateOf(pool, ev) {
  const src = srcByAddr.get(pool);
  if (!src || !ev) return null;
  const q = quoteState(ev.payload, src.amm, src.feeBps ?? 30, !!reversed[pool]);
  return { quote: q };
}

const qInRaw = SIZE_USD * 10 ** 6; // USDC 6 位；必须与 derive 一致用 Number

for (const pair of pairs) {
  const label = pair.label ?? 'pair';
  const ctx = { pair, sources, pairInfo, reversed };
  const res = deriveWindows(rows.map((r) => ({ pool: r.pool, block: r.block, logIndex: r.logIndex, ts: 0, payload: r.payload })), ctx, {
    openBps: 0,
    closeBps: 0,
    minWindowBlocks: 0,
    nominalBlockMs: 200,
    metric: 'exec',
    execSizeUsd: SIZE_USD,
    execPolicy: 'extrapolate',
  });
  const wins = (res.windows ?? []).filter((w) => !w.censored);
  console.log(`  [debug] windows=${(res.windows ?? []).length} censored=${(res.windows ?? []).length - wins.length} fed=${res.fed} skipped=${res.skipped} noQuote=${res.noQuote} edgeNull=${res.edgeNull}`);
  if ((res.windows ?? [])[0]) console.log('  [debug] 字段样例:', JSON.stringify((res.windows ?? [])[0]).slice(0, 220));
  if (!wins.length) continue;
  const openBlocks = wins.map((w) => Number(w.open?.block ?? w.openBlock ?? w.open_block)).filter((n) => Number.isFinite(n));
  console.log('  [debug] 前 3 个窗口的 openBps 与方向:', wins.slice(0, 3).map((w) => `${w.openBps}bps/${w.dir}`).join('  '));
  console.log(`\n[${label}] 真机会 ${openBlocks.length} 个，开始按延迟重放…`);

  const perDelay = new Map(DELAYS.map((d) => [d, []]));
  const addrA = addrById.get(pair.a);
  const addrB = addrById.get(pair.b);
  let dbg = 0;
  for (const ob of openBlocks) {
    for (const d of DELAYS) {
      const a = stateOf(addrA, lastEventAtOrBefore(addrA, ob + d));
      const b = stateOf(addrB, lastEventAtOrBefore(addrB, ob + d));
      if (dbg < 3) {
        const e1 = executableEdgeBps(a.quote, b.quote, qInRaw, 'extrapolate');
        const e2 = executableEdgeBps(b.quote, a.quote, qInRaw, 'extrapolate');
        const w = wins[dbg];
        console.log(`  [debug] ob=${ob} d=${d} e(A>B)=${e1?.bps?.toFixed?.(2)} e(B>A)=${e2?.bps?.toFixed?.(2)} 窗口记录 openBps=${w?.openBps} dir=${w?.dir}`);
        dbg++;
      }
      if (!a || !b) continue;
      const e1 = executableEdgeBps(a.quote, b.quote, qInRaw, 'extrapolate');
      const e2 = executableEdgeBps(b.quote, a.quote, qInRaw, 'extrapolate');
      const best = Math.max(Number(e1?.bps ?? -1e9), Number(e2?.bps ?? -1e9));
      if (Number.isFinite(best)) perDelay.get(d).push(best);
    }
  }

  const q = (arr, p) => {
    if (!arr.length) return null;
    const s = [...arr].sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))];
  };
  const out = [];
  console.log('  延迟(块)  样本   p50净边际   p90净边际   仍为正的比例');
  for (const d of DELAYS) {
    const arr = perDelay.get(d);
    if (!arr.length) continue;
    const pos = arr.filter((x) => x > 0).length / arr.length;
    out.push({ delayBlocks: d, n: arr.length, p50: q(arr, 0.5), p90: q(arr, 0.9), positive: pos });
    console.log(
      `  ${String(d).padStart(6)}  ${String(arr.length).padStart(5)}  ${String(q(arr, 0.5)?.toFixed(2)).padStart(9)}  ${String(q(arr, 0.9)?.toFixed(2)).padStart(9)}   ${(pos * 100).toFixed(1)}%`
    );
  }
  writeFileSync(path.join(ROOT, 'data', `delay-curve-${label.replace(/[^\w]/g, '_')}.json`), JSON.stringify(out, null, 2));
}
