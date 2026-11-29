// 诊断：同一时刻，标价差 vs 执行边际，逐对打印。
import path from 'node:path';
import { loadConfig, ROOT } from '../src/core/config.mjs';
import { openDb, loadEvents, getMeta } from '../src/core/db.mjs';
import { normalize } from '../src/core/topics.mjs';
import { quoteState, executableEdgeBps, roundTripBps } from '../src/core/quote.mjs';
import { spreadBps } from '../src/core/spread.mjs';

const cfg = await loadConfig();
const db = openDb(path.join(ROOT, 'data/window.db'));
const events = loadEvents(db).filter((e) => e.ts != null);
const reversed = JSON.parse(getMeta(db, 'dataset.reversed', '{}'));
const srcByAddr = new Map(cfg.sources.map((s) => [s.address.toLowerCase(), s]));

// 取最近 6 万块内的若干时刻，重建三个池子的最新状态
const head = events.at(-1).block;
const sampleBlocks = [head - 5000, head - 3000, head - 1500, head - 800, head - 200, head];

for (const blk of sampleBlocks) {
  const st = {};
  for (const s of cfg.sources) {
    const row = db
      .prepare('SELECT pool,payload FROM events WHERE pool=? AND block<=? ORDER BY block DESC, log_index DESC LIMIT 1')
      .get(s.address.toLowerCase(), blk);
    if (!row) continue;
    const price = normalize(row.payload, s.amm, !!reversed[row.pool]);
    const quote = quoteState(row.payload, s.amm, s.feeBps, !!reversed[row.pool]);
    st[s.id] = { price, quote };
  }
  const out = [];
  for (const p of cfg.pairs) {
    const A = st[p.a];
    const B = st[p.b];
    if (!A || !B) continue;
    const priceBps = spreadBps(A.price, B.price);
    const e10k = executableEdgeBps(A.quote, B.quote, 10000 * 1e6);
    const e1k = executableEdgeBps(A.quote, B.quote, 1000 * 1e6);
    const one = roundTripBps(A.quote, B.quote, 10000 * 1e6);
    out.push(
      `${p.id.padEnd(11)} 标价 ${priceBps.toFixed(1).padStart(7)}bps | $10k 执行 ${e10k.bps == null ? 'null(' + e10k.reason + ')' : e10k.bps.toFixed(1) + 'bps'} | $1k ${e1k.bps == null ? 'null' : e1k.bps.toFixed(1)}`
    );
  }
  console.log(`块 ${blk}（${new Date(events.find((e) => e.block >= blk)?.ts * 1000).toISOString().slice(11, 19)}）`);
  console.log('  ' + out.join('\n  '));
}

// 顺带看一个具体腿的量级
const s = cfg.sources;
const a = db.prepare('SELECT payload FROM events WHERE pool=? ORDER BY block DESC LIMIT 1').get(s[0].address.toLowerCase());
const b = db.prepare('SELECT payload FROM events WHERE pool=? ORDER BY block DESC LIMIT 1').get(s[1].address.toLowerCase());
const qa = quoteState(a.payload, s[0].amm, s[0].feeBps, false);
const qb = quoteState(b.payload, s[1].amm, s[1].feeBps, false);
console.log('\nA(aero) cp 储备:', qa.b.toExponential(4), qa.q.toExponential(4), 'f=', qa.f);
console.log('B(v3) sqrtP/L/tick:', qb.sqrtP, qb.L.toExponential(4), qb.tick, 'f=', qb.f);
const r1 = roundTripBps(qa, qb, 10000 * 1e6);
console.log('在 A 买 1 万、在 B 卖的毛结果(bps):', r1);
