// 看 runs / events 里有什么，找出 48h 三档那次回填
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const db = new DatabaseSync(path.join(ROOT, 'data', 'window.db'));
console.log('runs:');
for (const r of db.prepare('SELECT id, mode, pair_id, open_bps, close_bps, from_block, to_block, note FROM runs ORDER BY id').all()) {
  const n = db.prepare('SELECT COUNT(*) c FROM events WHERE run_id = ?').get(r.id).c;
  console.log(`  #${r.id} ${r.mode} pair=${r.pair_id} 阈值 ${r.open_bps}/${r.close_bps} 块 ${r.from_block}..${r.to_block} 事件 ${n}  note=${(r.note ?? '').slice(0, 40)}`);
}
const total = db.prepare('SELECT COUNT(*) c FROM events').get().c;
console.log(`\nevents 共 ${total} 行`);
const cols = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
console.log('events 字段:', cols.join(', '));
const sample = db.prepare('SELECT * FROM events LIMIT 2').all();
console.log('\n样例:', JSON.stringify(sample, null, 1).slice(0, 600));
