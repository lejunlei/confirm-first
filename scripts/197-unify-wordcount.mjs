// 统一词数口径为 whitespace token（连字符算一个），并写入约定说明
import { readFileSync, writeFileSync } from 'node:fs';

const P = 'demo/tts-job-v2.json';
const job = JSON.parse(readFileSync(P, 'utf8'));
const ws = (s) => s.split(/\s+/).filter((x) => /[A-Za-z0-9]/.test(x)).length;

job.word_count_convention =
  'whitespace tokens, hyphenated counts as one (seventy-four = 1, U-S-D-C spelled in pronounce only). The regex [A-Za-z]+ split gives 290 because it breaks twenty-two and Eighty-eight.';
job.segments.forEach((s) => { s.words = ws(s.text); });
job.acceptance.totals_assert = [
  '120 <= total_sec <= 132',
  'max(rms_dbfs) - min(rms_dbfs) <= 1.0',
  `sum(words) == ${job.segments.reduce((a, s) => a + s.words, 0)}`,
];
writeFileSync(P, JSON.stringify(job, null, 2) + '\n', 'utf8');
console.log('口径已统一 · 总词数', job.segments.reduce((a, s) => a + s.words, 0));
console.log('各段:', job.segments.map((s) => 'S' + s.id + '=' + s.words).join(' '));
