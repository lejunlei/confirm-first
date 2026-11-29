// 校验：$1k 在 0.05% 池里"跨 tick"的频率与跨 tick 后的成本（strict vs extrapolate）。
import path from 'node:path';
import { loadConfig, ROOT } from '../src/core/config.mjs';
import { openDb, loadEvents } from '../src/core/db.mjs';
import { quoteState, roundTripBps } from '../src/core/quote.mjs';
import { quantile } from '../src/core/derive.mjs';

const cfg = await loadConfig(path.join(ROOT, 'config.v3ladder.json'));
const db = openDb(path.join(ROOT, 'data/window.db'));
const since = Date.now() / 1000 - 48 * 3600;
const events = loadEvents(db).filter((e) => e.ts != null && e.ts >= since);

function buyCost(st, qIn, policy) {
  const mid = st.sqrtP * st.sqrtP;
  const dy = st.f * qIn;
  const sqrtP2 = st.sqrtP + dy / st.L;
  const upper = Math.pow(1.0001, (st.tick + 1) / 2);
  const crossed = sqrtP2 > upper;
  if (crossed && policy === 'strict') return null;
  const out = st.L * (1 / st.sqrtP - 1 / sqrtP2);
  return { cost: ((qIn / out - mid) / mid) * 10000, crossed };
}

for (const size of [1000, 3000, 10000]) {
  const qIn = size * 1e6;
  for (const id of ['uniswap-v3-500', 'uniswap-v3-3000']) {
    const src = cfg.sources.find((s) => s.id === id);
    const states = events
      .filter((e) => e.pool === src.address.toLowerCase())
      .map((e) => quoteState(e.payload, src.amm, src.feeBps, false))
      .filter(Boolean);
    if (states.length < 50) continue;
    let crossed = 0;
    const costsExt = [];
    const costsStrict = [];
    for (const st of states) {
      const ext = buyCost(st, qIn, 'extrapolate');
      const strict = buyCost(st, qIn, 'strict');
      if (ext.crossed) crossed++;
      costsExt.push(ext.cost);
      if (strict) costsStrict.push(strict.cost);
    }
    costsExt.sort((a, b) => a - b);
    costsStrict.sort((a, b) => a - b);
    console.log(
      `$${String(size).padStart(5)} ${id.padEnd(18)} 跨tick ${((crossed / states.length) * 100).toFixed(0)}%  ` +
        `成本(外推) p50 ${quantile(costsExt, 0.5).toFixed(2)} p90 ${quantile(costsExt, 0.9).toFixed(2)}  ` +
        `成本(仅tick内) p50 ${costsStrict.length ? quantile(costsStrict, 0.5).toFixed(2) : '—'} (n=${costsStrict.length})`
    );
  }
  console.log('');
}
