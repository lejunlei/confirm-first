// 把 S2 的新句子同步进 tts-job-v2.json 与 tts-brief-v2.md，并做三方一致性校验
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const OLD = 'We measured that pair for seventy-four hours on Base mainnet, close to three hundred thousand swaps. A hundred and twenty-two gaps were worth trading at a thousand dollars. Ninety-six percent closed inside one block, and four percent lasted into the second.';
const NEW = 'We measured that pair for seventy-four hours on Base mainnet, close to three hundred thousand swaps. A hundred and twenty-two gaps were worth trading at a thousand dollars. Eighty-eight percent were gone before the second block, and only four percent were still there two blocks later.';
const words = (s) => (s.match(/[A-Za-z']+/g) || []).length;

// 1) JSON
const JP = 'demo/tts-job-v2.json';
const job = JSON.parse(readFileSync(JP, 'utf8'));
const seg2 = job.segments.find((s) => s.id === 2);
const before = seg2.words;
seg2.text = NEW;
seg2.words = words(NEW);
job.segments.forEach((s) => { if (s.id !== 2) s.words = words(s.text); });
job.output.dir = 'D:\\2026\\11\\window\\data\\vo\\out\\final';
job.output.backup_previous_to = 'D:\\2026\\11\\window\\data\\vo\\out\\final_v1';
job.created = '2026-11-30';
job.job = 'window-vo-v3';
writeFileSync(JP, JSON.stringify(job, null, 2) + '\n', 'utf8');
console.log(`JSON  seg2 ${before} → ${seg2.words} 词；输出目录改为 out\\final；备份 final_v1`);

// 2) 人读版 brief
const BP = 'demo/tts-brief-v2.md';
let brief = readFileSync(BP, 'utf8');
const hitBrief = brief.includes(OLD);
brief = brief.split(OLD).join(NEW);
brief = brief.replace('**S2**\n' + NEW, '**S2**\n' + NEW);
brief = brief.replace('共 285 词', `共 ${job.segments.reduce((a, s) => a + s.words, 0)} 词`);
brief = brief.replace('285 词', `${job.segments.reduce((a, s) => a + s.words, 0)} 词`);
writeFileSync(BP, brief, 'utf8');
console.log(`BRIEF S2 旧句命中: ${hitBrief ? '是，已替换' : '否（可能已改过）'}`);

// 3) 三方校验
const vo = readFileSync('demo/vo.txt', 'utf8').split(/\n\s*\n/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
const segs = job.segments.map((s) => s.text.replace(/\s+/g, ' ').trim());
let ok = 0;
vo.forEach((p, i) => {
  const same = p === segs[i];
  if (same) ok++;
  else console.log(`⚠️ 第 ${i + 1} 段不一致:\n  vo:   ${p.slice(0, 70)}\n  job:  ${(segs[i] || '').slice(0, 70)}`);
});
console.log(`\nvo.txt 与 job JSON：${ok}/${vo.length} 段逐字一致`);
const total = vo.reduce((a, p) => a + words(p), 0);
const sha = createHash('sha256').update(vo.join('\n')).digest('hex').slice(0, 12);
console.log(`vo.txt：${vo.length} 段 / ${total} 词 / 首句前 6 词 "${vo[0].split(' ').slice(0, 6).join(' ')}" / sha256:${sha}`);
console.log(`残留 "Ninety-six"：vo=${/Ninety-six/.test(vo.join(' '))}  json=${/Ninety-six/.test(readFileSync(JP, 'utf8'))}  brief=${/Ninety-six/.test(readFileSync(BP, 'utf8'))}`);
