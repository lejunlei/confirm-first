// 服务端策略描述去 AI 味
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const f = path.join(ROOT, 'server', 'dashboard.mjs');
let s = readFileSync(f, 'utf8');

const pairs = [
  [`'No trading. Moves anything above a watermark to the treasury when a signal is confirmed.'`,
   `'Moves anything above a watermark to the treasury once a signal is confirmed.'`],
  [`'No trading. Trips a downstream pause switch, once, when a signal is confirmed.'`,
   `'Trips a downstream pause switch once, then disarms itself.'`],
  [`'One round trip: buy the cheap pool, sell the dear one.'`,
   `'One round trip: buy the cheap pool, sell the dear one.'`],
];

const missed = [];
for (const [from, to] of pairs) {
  if (!s.includes(from)) { missed.push(from.slice(0, 70)); continue; }
  s = s.split(from).join(to);
}
writeFileSync(f, s);
console.log(missed.length ? `未命中：\n- ${missed.join('\n- ')}` : `全部命中（${pairs.length}）`);
