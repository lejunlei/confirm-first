// 把 deck 主张对齐到 v6 台词（精确字符串替换 + 命中清单）
import { readFileSync, writeFileSync } from 'node:fs';

const P = 'scripts/192-build-deck-pitch.cjs';
let src = readFileSync(P, 'utf8');

const edits = [
  ['head(s, \'02  the measurement\', \'We counted, then designed.\'',
   'head(s, \'02  the measurement\', \'Ninety-six percent closed inside one block.\''],
  ['head(s, \'03  the mechanism\', \'A candidate, a wait, one atomic action.\'',
   'head(s, \'03  the mechanism\', \'A gap has to hold before anything moves.\''],
  ['head(s, \'04  set it and forget it\', \'Which is why you can forget about it.\'',
   'head(s, \'04  set it and forget it\', \'That wait is why you can leave it alone.\''],
  ['head(s, \'05  it ran without you\', "And if it ever stops, the money\'s capped and frozen."',
   'head(s, \'05  it ran without you\', \'Stopping does not mean losing.\''],
  ['head(s, \'06  the slot\', \'The action is a contract you can swap.\'',
   'head(s, \'06  the slot\', \'The action is a separate contract.\''],
  ['head(s, \'07  money, fenced\', \'Because you are going to leave it alone.\'',
   'head(s, \'07  money, fenced\', \'Money leaving is checked on its own.\''],
];

let hit = 0;
for (const [a, b] of edits) {
  if (src.includes(a)) { src = src.replace(a, b); hit++; console.log('HIT  ', a.slice(0, 58)); }
  else console.log('MISS ', a.slice(0, 58));
}
writeFileSync(P, src);
console.log(`\n${hit}/${edits.length} 命中`);
