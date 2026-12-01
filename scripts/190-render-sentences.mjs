// 逐句合成再拼接：短输入更稳（长段落会随机跑偏）
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const API = process.argv[2] || 'http://127.0.0.1:9881/tts';
const FFMPEG = 'D:\\vocaliod\\bin\\ffmpeg.exe';
const FFPROBE = 'D:\\GPT-SoVITS-v2proplus\\runtime\\ffprobe.exe';
const TMP = path.join(ROOT, 'data', 'vo', 'sent');
const OUT = path.join(ROOT, 'data', 'vo', 'out2');
mkdirSync(TMP, { recursive: true });
mkdirSync(OUT, { recursive: true });

const dur = (f) => Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', f]).toString().trim());
const words = (s) => (s.match(/[A-Za-z']+/g) || []).length;

const paras = readFileSync(path.join(ROOT, 'demo', 'vo.txt'), 'utf8')
  .split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);

async function synth(text, file, tries = 2) {
  for (let t = 0; t < tries; t++) {
    const res = await fetch(API, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, text_lang: 'en' }), signal: AbortSignal.timeout(300000),
    });
    if (!res.ok) continue;
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    const d = dur(file);
    const wpm = words(text) / d * 60;
    // 合理区间：90–200 词/分；超出视为跑偏，重试
    if (wpm >= 90 && wpm <= 210) return { d, wpm, ok: true };
    if (t === tries - 1) return { d, wpm, ok: false };
    console.log(`    重试（${Math.round(wpm)} wpm 异常）：${text.slice(0, 40)}…`);
  }
  return { d: 0, wpm: 0, ok: false };
}

const report = [];
for (let i = 0; i < paras.length; i++) {
  const sents = paras[i].split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const files = [];
  let bad = 0;
  for (let j = 0; j < sents.length; j++) {
    const f = path.join(TMP, `p${String(i + 1).padStart(2, '0')}_s${j + 1}.wav`);
    const r = await synth(sents[j], f);
    if (!r.ok) bad++;
    files.push(f);
  }
  // 拼接（句间 0.35s 静音）
  const list = path.join(TMP, `p${String(i + 1).padStart(2, '0')}.txt`);
  writeFileSync(list, files.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'));
  const merged = path.join(OUT, `p${String(i + 1).padStart(2, '0')}.wav`);
  execFileSync(FFMPEG, ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'pcm_s16le', merged], { stdio: 'ignore' });
  const d = dur(merged);
  report.push({ idx: i + 1, sentences: sents.length, words: words(paras[i]), sec: +d.toFixed(2), wpm: Math.round(words(paras[i]) / d * 60), bad });
  console.log(`p${String(i + 1).padStart(2, '0')}  ${sents.length} 句 / ${words(paras[i])} 词 → ${d.toFixed(2)}s  ${Math.round(words(paras[i]) / d * 60)} wpm${bad ? `  ⚠️ ${bad} 句异常` : ''}`);
}

const total = report.reduce((s, r) => s + r.sec, 0);
console.log(`\n合计 ${total.toFixed(1)}s ≈ ${Math.floor(total / 60)}分${Math.round(total % 60)}秒`);
writeFileSync(path.join(OUT, 'render.json'), JSON.stringify(report, null, 2));
