// 单页前端的后端：只读 DB，按请求现场推导（带 2s 缓存）。
// 不写库、不联网 —— 监听器是唯一的写者，职责隔离。
// 用法: node src/server.mjs [--port 8710]
import http from 'node:http';
import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { loadConfig, ROOT } from './core/config.mjs';
import { openDb, loadEvents, getMeta, eventCoverage } from './core/db.mjs';
import { deriveWindows, quantile } from './core/derive.mjs';
import { normalize, toPrice } from './core/topics.mjs';
import { spreadBps } from './core/spread.mjs';

const args = process.argv.slice(2);
const argOf = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};
const PORT = Number(argOf('port', 8710));

const cfg = await loadConfig();
const db = openDb(path.join(ROOT, 'data/window.db'));
const reversed = JSON.parse(getMeta(db, 'dataset.reversed', '{}'));
const srcById = new Map(cfg.sources.map((s) => [s.id, s]));

let cache = { key: '', at: 0, data: null };

function currentStates(events) {
  const last = {};
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (last[e.pool]) continue;
    last[e.pool] = e;
    if (Object.keys(last).length >= cfg.sources.length) break;
  }
  const states = {};
  for (const [pool, e] of Object.entries(last)) {
    const src = cfg.sources.find((s) => s.address.toLowerCase() === pool);
    if (!src) continue;
    const st = normalize(e.payload, src.amm, !!reversed[pool]);
    if (st) states[src.id] = st;
  }
  return states;
}

const BUCKETS = [
  [0, 200],
  [200, 500],
  [500, 1000],
  [1000, 2000],
  [2000, 5000],
  [5000, 10000],
  [10000, 30000],
  [30000, 60000],
  [60000, 300000],
  [300000, Infinity],
];

function buildSnapshot(bps) {
  const t0 = Date.now();
  const events = loadEvents(db);
  const cov = eventCoverage(db);
  const states = currentStates(events);
  const decB = cfg.pair.base.decimals;
  const decQ = cfg.pair.quote.decimals;
  const liveRaw = getMeta(db, 'live.now', null);

  const pairs = cfg.pairs.map((p) => {
    const feeCostBps = (srcById.get(p.a)?.feeBps ?? 30) + (srcById.get(p.b)?.feeBps ?? 30);
    const { windows, openAtEnd } = deriveWindows(
      events.filter((e) => e.ts != null),
      { pair: p, sources: cfg.sources, reversed, pairInfo: cfg.pair },
      { openBps: bps, closeBps: bps / 2, minWindowBlocks: cfg.windows.minWindowBlocks, nominalBlockMs: cfg.chain.nominalBlockMs }
    );
    const durs = windows.map((w) => w.durEstMs).filter((x) => x != null).sort((a, b) => a - b);

    // 经济口径：以「手续费地板 + 余量」为阈值重推，而不是拿低阈值窗口按峰值过滤
    const margin = cfg.analysis?.actionableMarginBps ?? 2;
    const ecoTh = feeCostBps + margin;
    const ecoWins = deriveWindows(
      events.filter((e) => e.ts != null),
      { pair: p, sources: cfg.sources, reversed, pairInfo: cfg.pair },
      { openBps: ecoTh, closeBps: ecoTh / 2, minWindowBlocks: cfg.windows.minWindowBlocks, nominalBlockMs: cfg.chain.nominalBlockMs }
    ).windows;
    const ecoDurs = ecoWins.map((w) => w.durEstMs).filter((x) => x != null).sort((a, b) => a - b);
    const grid = cfg.analysis?.latencyGridMs ?? [1000, 5000];
    const economic = {
      openBps: ecoTh,
      n: ecoWins.length,
      p50: quantile(ecoDurs, 0.5),
      p90: quantile(ecoDurs, 0.9),
      survival: grid.map((ms) => ({ ms, share: ecoDurs.length ? ecoDurs.filter((d) => d > ms).length / ecoDurs.length : null })),
    };
    const hist = BUCKETS.map(([lo, hi]) => ({
      lo,
      hi: hi === Infinity ? null : hi,
      n: durs.filter((x) => x >= lo && x < hi).length,
    }));
    const A = states[p.a];
    const B = states[p.b];
    const cur = A && B ? spreadBps(A, B) : null;

    // 最近 10 分钟的价差轨迹（每个事件算一次，直接给前端画折线）
    const cutoff = (cov.maxTs ?? 0) - 600;
    const series = [];
    let sA = null;
    let sB = null;
    for (const e of events) {
      if (e.ts == null || e.ts < cutoff) {
        // 保留基线状态但仍参与
      }
      const src = cfg.sources.find((s) => s.address.toLowerCase() === e.pool);
      if (!src) continue;
      const st = normalize(e.payload, src.amm, !!reversed[e.pool]);
      if (!st) continue;
      if (src.id === p.a) sA = st;
      else if (src.id === p.b) sB = st;
      if (sA && sB && e.ts != null && e.ts >= cutoff) series.push([e.ts, Math.round(spreadBps(sA, sB) * 100) / 100]);
    }

    const recent = windows
      .slice(-40)
      .reverse()
      .map((w) => ({
        seq: w.seq,
        dir: w.dir,
        openTs: w.open.ts,
        openBlock: w.open.block,
        durMs: w.durEstMs,
        durMsOnchain: w.durMs,
        peakBps: w.peakBps,
        closeBps: w.closeBps,
        closeReason: w.close?.reason,
        actionable: Math.abs(w.peakBps) > feeCostBps,
      }));

    return {
      id: p.id,
      label: p.label,
      a: { id: p.a, label: srcById.get(p.a)?.label, feeBps: srcById.get(p.a)?.feeBps, price: A ? toPrice(A, decB, decQ) : null },
      b: { id: p.b, label: srcById.get(p.b)?.label, feeBps: srcById.get(p.b)?.feeBps, price: B ? toPrice(B, decB, decQ) : null },
      feeCostBps,
      current: { bps: cur, open: !!openAtEnd, openSinceTs: openAtEnd ? null : null },
      windows: {
        n: windows.length,
        p10: quantile(durs, 0.1),
        p50: quantile(durs, 0.5),
        p90: quantile(durs, 0.9),
        p99: quantile(durs, 0.99),
        max: durs.at(-1) ?? null,
        actionable: windows.filter((w) => Math.abs(w.peakBps) > feeCostBps).length,
      },
      histogram: hist,
      economic,
      series: series.slice(-600),
      recent,
    };
  });

  return {
    generatedAt: Date.now(),
    deriveMs: Date.now() - t0,
    chain: cfg.chain,
    asset: `${cfg.pair.base.symbol}/${cfg.pair.quote.symbol}`,
    thresholdBps: bps,
    coverage: {
      ...cov,
      hours: cov.minTs ? +((cov.maxTs - cov.minTs) / 3600).toFixed(2) : 0,
    },
    freshness: liveRaw ? JSON.parse(liveRaw) : null,
    pairs,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/snapshot') {
      const bps = Number(url.searchParams.get('bps') ?? cfg.windows.openBps);
      const cov = db.prepare('SELECT COUNT(*) AS n, MAX(block) AS mb FROM events').get();
      const key = `${cov.n}|${cov.mb}|${bps}`;
      if (cache.key !== key || Date.now() - cache.at > 2500) {
        cache = { key, at: Date.now(), data: buildSnapshot(bps) };
      }
      return json(res, cache.data);
    }
    if (url.pathname === '/api/analysis') {
      const body = await readFile(path.join(ROOT, 'data/analysis.json'), 'utf8');
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(body);
    }
    if (url.pathname === '/api/health') {
      return json(res, { ok: true, head: getMeta(db, 'listener.last_block'), db: 'data/window.db' });
    }
    // 静态文件
    const rel = url.pathname === '/' ? 'web/index.html' : path.join('web', url.pathname.replace(/^\/+/, ''));
    const file = path.join(ROOT, rel);
    if (!file.startsWith(path.join(ROOT, 'web'))) {
      res.writeHead(403);
      return res.end('forbidden');
    }
    await stat(file);
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': mime(file), 'cache-control': 'no-store' });
    return res.end(body);
  } catch (e) {
    if (e.code === 'ENOENT') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('not found: ' + url.pathname);
    }
    console.error('[server]', e);
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: e.message }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[server] http://127.0.0.1:${PORT}  (DB: data/window.db)`);
  const cov = eventCoverage(db);
  console.log(`[server] 库内 ${cov.n} 条事件，块 ${cov.minBlock}..${cov.maxBlock}`);
});

function json(res, obj) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function mime(f) {
  if (f.endsWith('.html')) return 'text/html; charset=utf-8';
  if (f.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (f.endsWith('.css')) return 'text/css; charset=utf-8';
  if (f.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}
