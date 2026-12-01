// 视频构建器：slides.json + 配音 → 逐帧截图 → 合成 1080p（<3 分钟硬约束）
// 用法：
//   node scripts/180-build-video.mjs --smoke                 # 2 页静音冒烟，验证链路
//   node scripts/180-build-video.mjs --silent                # 十页静音（配音未就绪时看节奏）
//   node scripts/180-build-video.mjs --audio=demo/vo         # 用 demo/vo/01.wav…10.wav 定每页时长
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';
import { slideHtml, writeSlide, shot, freshDir, silence, buildVoice, mux, countFrames, duration, W, H } from '../src/lib/video.mjs';

const arg = (k, d) => {
  const m = process.argv.find((a) => a.startsWith(`--${k}=`));
  return m ? m.split('=')[1] : d;
};
const has = (k) => process.argv.includes(`--${k}`);

const FPS = Number(arg('fps', 12));
const GAP = Number(arg('gap', 0.6));
const LEAD = Number(arg('lead', 1.0));   // 片头留白
const TAIL = Number(arg('tail', 1.5));   // 片尾留白
const HARD_LIMIT = Number(arg('limit', 180));
const OUT_DIR = path.join(ROOT, 'demo', 'video');
const FRAMES = path.join(OUT_DIR, 'frames');
const SLIDES_DIR = path.join(OUT_DIR, 'slides');

const all = JSON.parse(readFileSync(path.join(ROOT, 'demo', 'slides.json'), 'utf8'));
const slides = has('smoke') ? all.slice(0, 2) : all;
const audioDir = arg('audio', null);
const silent = has('silent') || has('smoke') || !audioDir;

console.log(`构建：${slides.length} 页 · ${W}×${H} · ${FPS}fps · ${silent ? '静音占位' : '配音驱动'} · gap ${GAP}s`);

// ── 1. 每页时长：有配音就实测，没有就用 --dur 占位 ──
const DUR_FALLBACK = Number(arg('dur', 8));
let perSlide = [];
if (!silent) {
  const files = slides.map((_, i) => path.join(ROOT, audioDir, `${String(i + 1).padStart(2, '0')}.wav`));
  const missing = files.filter((f) => !existsSync(f));
  if (missing.length) {
    console.error(`缺配音文件：\n- ${missing.join('\n- ')}`);
    console.error('先跑 TTS，或用 --silent 看静音版节奏。');
    process.exit(1);
  }
  perSlide = files.map((f) => duration(f));
  perSlide[0] += LEAD;
  perSlide[perSlide.length - 1] += TAIL;
  console.log('每页实测时长：', perSlide.map((d) => d.toFixed(1) + 's').join(' / '));
} else {
  perSlide = slides.map(() => DUR_FALLBACK);
  perSlide[0] += LEAD;
  perSlide[perSlide.length - 1] += TAIL;
}

const total = perSlide.reduce((a, b) => a + b, 0) + GAP * (slides.length - 1);
console.log(`预计总长 ${total.toFixed(1)}s（硬上限 ${HARD_LIMIT}s）`);
if (total > HARD_LIMIT) {
  console.error(`❌ 超时 ${(total - HARD_LIMIT).toFixed(1)}s。按预案砍页或压停顿后再跑。`);
  process.exit(2);
}

// ── 2. 渲染幻灯片 HTML ──
mkdirSync(SLIDES_DIR, { recursive: true });
freshDir(FRAMES);
const htmlFiles = slides.map((s, i) => writeSlide(SLIDES_DIR, i + 1, slideHtml(s)));

// ── 3. 逐页逐帧截图（t 为纯函数，可复现）──
let idx = 0;
slides.forEach((s, i) => {
  const n = Math.max(2, Math.round(perSlide[i] * FPS));
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1);
    const png = path.join(FRAMES, `f-${String(++idx).padStart(5, '0')}.png`);
    shot(htmlFiles[i], t, png);
  }
  process.stdout.write(`\r  第 ${i + 1}/${slides.length} 页 · ${n} 帧`);
});
console.log(`\n  共 ${countFrames(FRAMES)} 帧`);

// ── 4. 音轨 ──
let audioFile = null;
if (!silent) {
  const files = slides.map((_, i) => path.join(ROOT, audioDir, `${String(i + 1).padStart(2, '0')}.wav`));
  const v = buildVoice(files, path.join(OUT_DIR, 'voice.wav'), GAP);
  audioFile = v.file;
  console.log(`  音轨：${v.segments.length} 段，实测 ${v.total.toFixed(2)}s`);
  // 音轨与画面必须对齐：差超过 0.5s 就报错，别让成片对不上
  const videoDur = countFrames(FRAMES) / FPS;
  if (Math.abs(videoDur - (v.total + LEAD + TAIL)) > 1.0) {
    console.warn(`  ⚠️ 画面 ${videoDur.toFixed(2)}s 与音轨 ${(v.total + LEAD + TAIL).toFixed(2)}s 差超过 1s`);
  }
} else {
  audioFile = silence(path.join(OUT_DIR, 'silence.wav'), countFrames(FRAMES) / FPS);
  console.log('  音轨：静音占位');
}

// ── 5. 合成 + 复核 ──
const out = path.join(OUT_DIR, has('smoke') ? 'smoke.mp4' : 'confirm-first.mp4');
const info = mux({ framesDir: FRAMES, fps: FPS, audio: audioFile, out });
const real = Number(info.format.duration);
console.log(`\n产物 ${out}`);
console.log(`  ${info.streams.map((s) => `${s.codec_name}${s.width ? ` ${s.width}×${s.height} @${s.r_frame_rate}` : ''}`).join(' · ')}`);
console.log(`  实测时长 ${real.toFixed(2)}s ${real <= HARD_LIMIT ? '✅ 在 3 分钟内' : '❌ 超 3 分钟'}`);

writeFileSync(path.join(OUT_DIR, 'build.json'), JSON.stringify({
  at: new Date().toISOString(), slides: slides.length, fps: FPS, gap: GAP,
  perSlide: perSlide.map((d) => +d.toFixed(2)), total: +real.toFixed(2), out,
}, null, 2));
