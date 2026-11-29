// 导出便携样本：一条 meta 头 + 每行一条原始事件（含时间戳）。
// 这个文件就是"不联网也能复现"的样本：replay.mjs 只吃它，不碰网络。
// 用法: node src/export-sample.mjs [--out data/samples/sample.jsonl]
import path from 'node:path';
import { createWriteStream } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { loadConfig, ROOT, CALC_VERSION } from './core/config.mjs';
import { openDb, loadEvents, getMeta, eventCoverage } from './core/db.mjs';

const args = process.argv.slice(2);
const argOf = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};
const hours = argOf('hours', null);

const cfg = await loadConfig();
const db = openDb(path.join(ROOT, argOf('db', 'data/window.db')));
const out = path.join(ROOT, argOf('out', 'data/samples/sample.jsonl'));
mkdirSync(path.dirname(out), { recursive: true });

let events = loadEvents(db);
const covAll = eventCoverage(db);
// 只导出与分析同一段（analyze 用 --hours 时，导出也必须用同一个 --hours，否则校验必假红）
if (hours) {
  const cutoff = covAll.maxTs - Number(hours) * 3600;
  events = events.filter((e) => e.ts != null && e.ts >= cutoff);
}
const cov = events.length
  ? {
      n: events.length,
      minBlock: events[0].block,
      maxBlock: events.at(-1).block,
      minTs: events[0].ts,
      maxTs: events.at(-1).ts,
    }
  : covAll;
const reversed = JSON.parse(getMeta(db, 'dataset.reversed', '{}'));

const ws = createWriteStream(out, 'utf8');
const write = (s) => new Promise((r) => (ws.write(s) ? r() : ws.once('drain', r)));

await write(
  JSON.stringify({
    type: 'meta',
    exportedAt: new Date().toISOString(),
    calcVersion: CALC_VERSION,
    chain: cfg.chain.name,
    pair: cfg.pair,
    sources: cfg.sources,
    pairs: cfg.pairs,
    reversed,
    nominalBlockMs: cfg.chain.nominalBlockMs,
    coverage: cov,
  }) + '\n'
);
for (const e of events) {
  await write(JSON.stringify({ p: e.pool, b: e.block, i: e.logIndex, t: e.ts, d: e.payload }) + '\n');
}
await new Promise((r) => ws.end(r));
console.log(`导出 ${events.length} 条事件 → ${out}`);
console.log(`覆盖 ${new Date(cov.minTs * 1000).toISOString()} .. ${new Date(cov.maxTs * 1000).toISOString()}`);
