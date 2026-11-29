// 检查事件断档：是市场真安静，还是采集漏了。
import path from 'node:path';
import { loadConfig, ROOT } from '../src/core/config.mjs';
import { openDb, loadEvents } from '../src/core/db.mjs';

const cfg = await loadConfig();
const db = openDb(path.join(ROOT, 'data/window.db'));
const ev = loadEvents(db).filter((e) => e.ts != null);
const blocks = [...new Set(ev.map((e) => e.block))].sort((a, b) => a - b);
const tsOf = new Map();
for (const e of ev) if (!tsOf.has(e.block)) tsOf.set(e.block, e.ts);

const gaps = [];
for (let i = 1; i < blocks.length; i++) {
  const g = blocks[i] - blocks[i - 1];
  if (g * 0.2 > 30) gaps.push({ from: blocks[i - 1], to: blocks[i], blocks: g, sec: Math.round(g * 0.2), ts: tsOf.get(blocks[i - 1]) });
}
gaps.sort((a, b) => b.sec - a.sec);
console.log(`事件块 ${blocks.length} 个，>30s 的断档 ${gaps.length} 处：`);
for (const g of gaps.slice(0, 12)) {
  console.log(
    `  ${new Date(g.ts * 1000).toISOString()} 块 ${g.from}→${g.to}  ${g.blocks} 块 ≈ ${g.sec}s`
  );
}
// 每个池子各自的最大断档（单池安静 vs 三池同时安静）
for (const s of cfg.sources) {
  const b = [...new Set(ev.filter((e) => e.pool === s.address.toLowerCase()).map((e) => e.block))].sort((x, y) => x - y);
  let mx = 0;
  let at = null;
  for (let i = 1; i < b.length; i++) {
    const g = b[i] - b[i - 1];
    if (g > mx) {
      mx = g;
      at = b[i - 1];
    }
  }
  console.log(`${s.id.padEnd(14)} 事件 ${b.length}  最大断档 ${mx} 块 ≈ ${Math.round(mx * 0.2)}s  @块 ${at}`);
}
