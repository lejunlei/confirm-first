// 常驻监听器：只负责"把链上的取价事件持续搬进 SQLite"，不做任何解释。
// 窗口/价差全部由下游从 events 重新推导 —— 角色单一，断了也不丢结论。
// 用法: node src/listener.mjs [--once]
import path from 'node:path';
import { loadConfig, ROOT, CALC_VERSION } from './core/config.mjs';
import { makeClient, getHead } from './core/rpc.mjs';
import { openDb, upsertMeta, getMeta, upsertRun, eventCoverage } from './core/db.mjs';
import { collectRange, resolveReversed } from './core/collector.mjs';
import { normalize } from './core/topics.mjs';
import { spreadBps } from './core/spread.mjs';

const args = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const once = args.includes('--once');
const argOf = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};

const cfg = await loadConfig();
const db = openDb(path.join(ROOT, argOf('db', 'data/window.db')));
const client = makeClient(cfg);
const runId = `live-${new Date().toISOString().slice(0, 10)}`;

const reversed = await resolveReversed(client, db, cfg);
const srcById = new Map(cfg.sources.map((s) => [s.id, s]));

let lastBlock = Number(getMeta(db, 'listener.last_block', '0'));
const headNow = await getHead(client);
if (!lastBlock || lastBlock > headNow) lastBlock = headNow - 1000; // 首次启动只追最近 1000 块
upsertRun(db, {
  id: runId,
  mode: 'live',
  startedAt: Date.now(),
  configHash: cfg.__hash,
  calcVersion: CALC_VERSION,
  note: 'continuous listener',
});

console.log(`[listener] 链 ${cfg.chain.name}  RPC ${cfg.chain.rpc}`);
console.log(`[listener] 起点块 ${lastBlock}，当前 head ${headNow}，轮询 ${cfg.collector.pollMs}ms`);
console.log(`[listener] 源: ${cfg.sources.map((s) => `${s.id}(${s.amm})`).join(', ')}`);

let stop = false;
process.on('SIGINT', () => {
  stop = true;
  console.log('\n[listener] 收到 SIGINT，收尾退出');
});
process.on('SIGTERM', () => (stop = true));

const pairState = () => {
  // 每个池子最后一条事件的状态 → 当前价差（不需要扫描全表）
  const states = {};
  for (const s of cfg.sources) {
    const row = db
      .prepare('SELECT payload, block, log_index AS logIndex FROM events WHERE pool=? ORDER BY block DESC, log_index DESC LIMIT 1')
      .get(s.address.toLowerCase());
    if (!row) continue;
    const st = normalize(row.payload, s.amm, !!reversed[s.address.toLowerCase()]);
    if (st) states[s.id] = st;
  }
  const out = [];
  for (const p of cfg.pairs) {
    const A = states[p.a];
    const B = states[p.b];
    if (!A || !B) continue;
    out.push({ pair: p.id, bps: Math.round(spreadBps(A, B) * 100) / 100 });
  }
  return out;
};

let lastLog = 0;
while (!stop) {
  let head;
  try {
    head = await getHead(client);
  } catch (e) {
    console.error(`[listener] 取 head 失败: ${e.message}，5s 后重试`);
    await sleep(5000);
    continue;
  }

  if (head > lastBlock) {
    const from = lastBlock + 1;
    try {
      const r = await collectRange({ client, db, cfg, from, to: head, pauseMs: 30 });
      lastBlock = head;
      upsertMeta(db, 'listener.last_block', head);
      upsertMeta(db, 'listener.updated_at', Date.now());
      const live = pairState();
      upsertMeta(db, 'live.now', JSON.stringify({ at: Date.now(), head, pairs: live }));
      if (Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        const cov = eventCoverage(db);
        console.log(
          `[listener] 块 ${from}..${head}  +${r.inserted} 事件  库内 ${cov.n}  ` +
            `价差 ${live.map((x) => `${x.pair}=${x.bps.toFixed(1)}bps`).join('  ')}`
        );
      }
    } catch (e) {
      console.error(`[listener] 抓 ${from}..${head} 失败: ${e.message}`);
      await sleep(3000);
      continue;
    }
  }

  if (once) break;
  await sleep(cfg.collector.pollMs);
}

upsertMeta(db, 'listener.updated_at', Date.now());
upsertRun(db, { id: runId, mode: 'live', startedAt: Date.now(), endedAt: Date.now(), configHash: cfg.__hash, calcVersion: CALC_VERSION });
console.log('[listener] 退出');
db.close();
