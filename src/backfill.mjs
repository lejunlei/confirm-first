// 历史回填：把过去 N 小时的真实事件灌进 SQLite。
// 用法: node src/backfill.mjs --hours 24
import path from 'node:path';
import { loadConfig, ROOT, CALC_VERSION } from './core/config.mjs';
import { makeClient, findBlockAtOrBefore, getHead } from './core/rpc.mjs';
import { openDb, upsertMeta, upsertRun, eventCoverage, getMeta } from './core/db.mjs';
import { collectRange, resolveReversed } from './core/collector.mjs';

const args = process.argv.slice(2);
const argOf = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};

const hours = Number(argOf('hours', 24));
const cfgFile = argOf('config', 'config.json');
const cfg = await loadConfig(path.join(ROOT, cfgFile));
const dbFile = path.join(ROOT, argOf('db', 'data/window.db'));
const db = openDb(dbFile);
const client = makeClient(cfg);

const headNo = await getHead(client);
const head = await client.request('eth_getBlockByNumber', ['0x' + headNo.toString(16), false]);
const headTs = Number(BigInt(head.timestamp));
const fromBlock = await findBlockAtOrBefore(client, headTs - hours * 3600, headNo);

console.log(`[backfill] ${cfg.chain.name} ${cfg.pair.base.symbol}/${cfg.pair.quote.symbol}`);
console.log(`[backfill] 目标区间 ${fromBlock}..${headNo}（${hours}h，约 ${headNo - fromBlock} 块）`);
console.log(`[backfill] 源: ${cfg.sources.map((s) => `${s.label}(${s.amm})`).join(', ')}`);

const reversed = await resolveReversed(client, db, cfg);
console.log(`[backfill] 储备方向: ${JSON.stringify(reversed)}`);

const t0 = Date.now();
const STEP = 20000; // 20k 块 ≈ 1h，便于打印进度
let cursor = fromBlock;
if (args.includes('--resume')) {
  const last = Number(getMeta(db, 'backfill.last_block', '0'));
  if (last >= fromBlock) {
    cursor = last + 1;
    console.log(`[backfill] 从断点续跑：块 ${cursor}（meta.backfill.last_block=${last}）`);
  }
}
let total = 0;
let badTotal = 0;
while (cursor <= headNo) {
  const hi = Math.min(cursor + STEP, headNo);
  const r = await collectRange({ client, db, cfg, from: cursor, to: hi });
  total += r.inserted;
  badTotal += r.bad;
  const done = ((hi - fromBlock) / (headNo - fromBlock)) * 100;
  console.log(
    `  ${cursor}..${hi}  新增 ${r.inserted} / 抓取 ${r.attempted}  累计新增 ${total}  ${done.toFixed(1)}%  ` +
      `(${((Date.now() - t0) / 1000).toFixed(0)}s, rpc ${client.stats.requests} 次, 429 ${client.stats.throttled} 次)`
  );
  upsertMeta(db, 'backfill.last_block', hi);
  cursor = hi + 1;
}
upsertRun(db, {
  id: `backfill-${hours}h-${headNo}`,
  mode: 'backfill',
  startedAt: t0,
  endedAt: Date.now(),
  fromBlock,
  toBlock: headNo,
  configHash: cfg.__hash,
  calcVersion: CALC_VERSION,
  note: `hours=${hours}`,
});
upsertMeta(db, 'dataset.head_block', headNo);
upsertMeta(db, 'dataset.head_ts', headTs);
upsertMeta(db, 'dataset.reversed', JSON.stringify(reversed));

const cov = eventCoverage(db);
console.log(`\n[backfill] 完成：新增 ${total} 条事件${badTotal ? `（丢弃畸形 ${badTotal}）` : ''}`);
console.log(
  `[backfill] 库内总量 ${cov.n} 条，块 ${cov.minBlock}..${cov.maxBlock}，` +
    `时间 ${new Date(cov.minTs * 1000).toISOString()} .. ${new Date(cov.maxTs * 1000).toISOString()}`
);
console.log(`[backfill] 耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s，DB=${dbFile}`);
