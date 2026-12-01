// 逐段渲染台词：POST 到本机 TTS，保存 wav，量时长
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const API = process.argv[2] || 'http://127.0.0.1:9881/tts';
const FFPROBE = 'D:\\GPT-SoVITS-v2proplus\\runtime\\ffprobe.exe';
const OUT = path.join(ROOT, 'data', 'vo', 'out');
mkdirSync(OUT, { recursive: true });

const paras = readFileSync(path.join(ROOT, 'demo', 'vo.txt'), 'utf8')
  .split(/\n\s*\n/)
  .map((p) => p.replace(/\s+/g, ' ').trim())
  .filter(Boolean);

console.log(`共 ${paras.length} 段，开始渲染…`);
const rows = [];
for (let i = 0; i < paras.length; i++) {
  const t0 = Date.now();
  const body = JSON.stringify({ text: paras[i], text_lang: 'en' });
  const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(300000) });
  if (!res.ok) {
    console.log(`p${i + 1}: HTTP ${res.status} — ${(await res.text()).slice(0, 120)}`);
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const file = path.join(OUT, `p${String(i + 1).padStart(2, '0')}.wav`);
  writeFileSync(file, buf);
  const dur = Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', file]).toString().trim());
  const words = (paras[i].match(/[A-Za-z']+/g) || []).length;
  rows.push({ idx: i + 1, words, sec: +dur.toFixed(2), wpm: Math.round((words / dur) * 60) });
  console.log(`p${String(i + 1).padStart(2, '0')}  ${words} 词  ${dur.toFixed(2)}s  ${Math.round((words / dur) * 60)} wpm  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

const total = rows.reduce((s, r) => s + r.sec, 0);
console.log(`\n合计 ${rows.length} 段 · ${total.toFixed(1)}s ≈ ${Math.floor(total / 60)}分${Math.round(total % 60)}秒`);
writeFileSync(path.join(OUT, 'render.json'), JSON.stringify(rows, null, 2));
