// 把 "Confirm First" 立成主线词：封面 / 机制页 / 收尾页 三处，仅三次
import { readFileSync, writeFileSync } from 'node:fs';

const P = 'scripts/192-build-deck-pitch.cjs';
let src = readFileSync(P, 'utf8');
const edits = [
  // 封面：加 kicker
  ["  const s = slideBase();\n  s.addText('Set two numbers, then forget it.'",
   "  const s = slideBase();\n  s.addText('confirm first', { x: M, y: 1.25, w: 8, h: 0.4, fontFace: F.mono, fontSize: 16, color: C.blue, charSpacing: 3 });\n  s.addText('Set two numbers, then forget it.'"],
  // 封面副标：一句话说清主线
  ["s.addText('Confirm First — a guard that only acts when a signal proves itself.'",
   "s.addText('A guard that acts only after the signal confirms itself holds.'"],
  // 机制页：主张换成主线
  ["head(s, '03  the mechanism', 'A gap has to hold before anything moves.'",
   "head(s, '03  the mechanism', 'Confirm first, then act once.'"],
  // 收尾页：主张就是主线
  ["s.addText(\"Automation shouldn't need a babysitter.\"",
   "s.addText('Confirm first, then forget it.'"],
];
let hit = 0;
for (const [a, b] of edits) {
  if (src.includes(a)) { src = src.replace(a, b); hit++; console.log('HIT  ', a.slice(0, 56).replace(/\n/g, ' ')); }
  else console.log('MISS ', a.slice(0, 56).replace(/\n/g, ' '));
}
writeFileSync(P, src);
console.log(`\n${hit}/${edits.length}`);
