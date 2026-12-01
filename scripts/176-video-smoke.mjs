// 视频流水线冒烟测试：HTML → 按 t 渲染 → 截图 → 定长序列 + 静音 → mp4 → ffprobe 复核
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const FFMPEG = 'D:\\vocaliod\\bin\\ffmpeg.exe';
const FFPROBE = 'D:\\GPT-SoVITS-v2proplus\\runtime\\ffprobe.exe';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = path.join(ROOT, 'demo', 'smoke');
const FRAMES = path.join(OUT, 'frames');
if (!existsSync(FRAMES)) mkdirSync(FRAMES, { recursive: true });

// 1) 造两页测试幻灯片：动画状态是 t 的纯函数（不用 setTimeout）
const mk = (n, title, sub, accent) => `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:#fff;font-family:Georgia,serif;color:#0E1726}
.s{width:1920px;height:1080px;display:flex;flex-direction:column;justify-content:center;padding:0 160px;position:relative}
h1{font-size:76px;line-height:1.1;letter-spacing:-.02em;margin:0 0 28px;max-width:14em}
p{font-size:26px;color:#3C4A5F;margin:0}
.bar{position:absolute;left:160px;bottom:140px;height:10px;background:${accent};border-radius:3px}
.tag{position:absolute;right:160px;bottom:132px;font:500 18px ui-monospace,monospace;color:#9CA3AF}
</style></head><body><div class="s">
<h1>${title}</h1><p>${sub}</p>
<div class="bar" id="bar" style="width:0px"></div><div class="tag" id="tag"></div>
</div><script>
const q=new URLSearchParams(location.search);
const t=Math.min(1,Math.max(0,Number(q.get('t')||'0')));
document.getElementById('bar').style.width=(1400*t).toFixed(1)+'px';
document.getElementById('tag').textContent='t='+t.toFixed(2);
</script></body></html>`;

const slides = [
  { title: 'Set two numbers, then forget it.', sub: 'Smoke test: frame 1 of 2', accent: '#0F766E' },
  { title: 'Thirty fires, three refusals.', sub: 'Smoke test: frame 2 of 2', accent: '#C2410C' },
];
slides.forEach((s, i) => writeFileSync(path.join(OUT, `slide-${i + 1}.html`), mk(i + 1, s.title, s.sub, s.accent)));

// 2) 每页按 t 采样 3 帧（确定性：同一个 t 永远同一张图）
const FPS = 10;
const DUR = 2.0; // 冒烟用 2 秒/页
const per = Math.round(FPS * DUR);
let idx = 0;
for (const [i] of slides.entries()) {
  for (let k = 0; k < per; k++) {
    const t = k / (per - 1);
    const file = path.join(FRAMES, `f-${String(++idx).padStart(4, '0')}.png`);
    const url = `file:///${path.join(OUT, `slide-${i + 1}.html`).replace(/\\/g, '/')}?t=${t.toFixed(3)}`;
    execFileSync(EDGE, ['--headless', '--disable-gpu', '--hide-scrollbars', '--window-size=1920,1080', `--screenshot=${file}`, url], { stdio: 'ignore' });
  }
}
const frames = readdirSync(FRAMES).filter((f) => f.endsWith('.png')).sort();
console.log(`截图帧数 ${frames.length}（${slides.length} 页 × ${per} 帧/页 @ ${FPS}fps）`);

// 3) 静音音轨（真实流水线这里换成 TTS 拼好的 wav）
const silent = path.join(OUT, 'silence.wav');
execFileSync(FFMPEG, ['-y', '-f', 'lavfi', '-i', `anullsrc=r=44100:cl=stereo`, '-t', String(slides.length * DUR), '-c:a', 'pcm_s16le', silent], { stdio: 'ignore' });

// 4) 合成
const mp4 = path.join(OUT, 'smoke.mp4');
execFileSync(FFMPEG, [
  '-y', '-framerate', String(FPS), '-i', path.join(FRAMES, 'f-%04d.png'), '-i', silent,
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium', '-crf', '20',
  '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', mp4,
], { stdio: 'ignore' });

// 5) 复核
const probe = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height,r_frame_rate', '-of', 'json', mp4]).toString();
console.log(probe.trim());
console.log(`产物 ${mp4}`);
