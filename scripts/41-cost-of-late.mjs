// 迟到代价表：用 48h 窗口寿命分布 × 实测环路延迟，算"你能吃到多少比例的机会"。
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const db = new DatabaseSync(path.join(ROOT, 'data', 'window.db'));
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
console.log('表:', tables.map((t) => t.name).join(', '));

for (const name of ['windows', 'runs']) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${name})`).all();
    const n = db.prepare(`SELECT COUNT(*) c FROM ${name}`).get().c;
    console.log(`\n${name} (${n} 行): ${cols.map((c) => c.name).join(', ')}`);
  } catch {
    console.log(`${name} 不存在`);
  }
}

// 窗口寿命字段：优先 dur_ms（毫秒），否则用块差 × 200ms
const cols = db.prepare('PRAGMA table_info(windows)').all().map((c) => c.name);
const durCol = cols.includes('dur_ms') ? 'dur_ms' : cols.includes('duration_ms') ? 'duration_ms' : null;
const blockCol = cols.includes('dur_blocks') ? 'dur_blocks' : cols.includes('duration_blocks') ? 'duration_blocks' : null;
console.log(`\n寿命字段: ${durCol ?? '无'} / ${blockCol ?? '无'}`);

const cfgCol = cols.includes('config') ? 'config' : cols.includes('run_id') ? 'run_id' : null;
const pairCol = ['pair', 'pair_key', 'pools'].find((c) => cols.includes(c)) ?? null;
const thrCol = ['threshold_bps', 'thr_bps', 'threshold'].find((c) => cols.includes(c)) ?? null;
const censCol = cols.includes('censored') ? 'censored' : null;
console.log(`分组字段: config=${cfgCol} pair=${pairCol} thr=${thrCol} censored=${censCol}`);
