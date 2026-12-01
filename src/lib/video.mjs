// 视频流水线的公共层：ffmpeg/ffprobe/浏览器调用、幻灯片模板、音轨拼接、合成
// 关键原则：①画面由 ?t= 纯函数决定（可复现）②每页时长由配音实测反推（不估算）
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/config.mjs';

// ── 工具路径（本机实测：GPT-SoVITS 自带的 ffmpeg 4.3 没有 libx264）──
export const FFMPEG = 'D:\\vocaliod\\bin\\ffmpeg.exe';
export const FFPROBE = 'D:\\GPT-SoVITS-v2proplus\\runtime\\ffprobe.exe';
export const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

export const W = 1920;
export const H = 1080;

/** 跑命令，失败时把 stderr 尾巴带出来（默认吞掉会让排错瞎猜） */
export function sh(bin, args, { quiet = true } = {}) {
  try {
    return execFileSync(bin, args, { stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    const err = (e.stderr ?? Buffer.from('')).toString().slice(-600);
    throw new Error(`${path.basename(bin)} 失败：${e.message}\n${err}`);
  }
}

/** 读媒体真实时长（秒） */
export function duration(file) {
  const out = sh(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', file]).toString().trim();
  const d = Number(out);
  if (!Number.isFinite(d)) throw new Error(`读不出时长：${file}`);
  return d;
}

/** 读媒体完整信息（合成后复核用） */
export function probe(file) {
  const json = sh(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height,r_frame_rate', '-of', 'json', file]).toString();
  return JSON.parse(json);
}

// ── 幻灯片模板：白底、一个主张、一个数字、页脚地址 ──
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * @param {{kicker?:string, headline:string, sub?:string, number?:string, numberLabel?:string, footer?:string}} s
 */
export function slideHtml(s) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
  html,body{margin:0;background:#fff;overflow:hidden}
  .s{width:${W}px;height:${H}px;box-sizing:border-box;padding:120px 160px 150px;
     display:flex;flex-direction:column;justify-content:center;position:relative;
     font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:#0E1726}
  .kicker{font:600 20px/1 ui-monospace,monospace;letter-spacing:.12em;color:#2563EB;text-transform:uppercase}
  h1{font-family:Georgia,"Times New Roman",serif;font-weight:400;font-size:84px;line-height:1.08;
     letter-spacing:-.02em;margin:34px 0 0;max-width:17em}
  .sub{font-size:30px;line-height:1.5;color:#3C4A5F;margin:34px 0 0;max-width:24em}
  .num{position:absolute;right:160px;bottom:170px;text-align:right}
  .num b{display:block;font:600 128px/1 ui-monospace,monospace;letter-spacing:-.03em;color:#0F766E}
  .num span{display:block;font:500 20px/1 ui-monospace,monospace;color:#7A8798;margin-top:12px}
  .rule{position:absolute;left:160px;right:160px;bottom:120px;height:1px;background:#DCE3ED}
  .rule i{position:absolute;left:0;top:-1px;height:3px;background:#2563EB;width:0}
  .foot{position:absolute;left:160px;right:160px;bottom:78px;display:flex;justify-content:space-between;
        font:400 20px/1 ui-monospace,monospace;color:#9CA3AF}
  </style></head><body><div class="s">
    ${s.kicker ? `<div class="kicker">${esc(s.kicker)}</div>` : ''}
    <h1>${esc(s.headline)}</h1>
    ${s.sub ? `<div class="sub">${esc(s.sub)}</div>` : ''}
    ${s.number ? `<div class="num"><b>${esc(s.number)}</b>${s.numberLabel ? `<span>${esc(s.numberLabel)}</span>` : ''}</div>` : ''}
    <div class="rule"><i id="bar"></i></div>
    <div class="foot"><span>${esc(s.footer ?? 'Confirm First')}</span><span id="pct"></span></div>
  </div>
  <script>
    // 动画进度是 t 的纯函数：同一 t 永远同一帧
    const q = new URLSearchParams(location.search);
    const t = Math.min(1, Math.max(0, Number(q.get('t') || '0')));
    const e = 1 - Math.pow(1 - t, 3);           // ease-out，只用于下划线推进
    document.getElementById('bar').style.width = (e * 100).toFixed(2) + '%';
    document.getElementById('pct').textContent = String(Math.round(t * 100)).padStart(2, '0') + '%';
  </script></body></html>`;
}

/** 渲染一帧：把 slide.html 以 ?t= 截图成 png */
export function shot(htmlPath, t, pngPath) {
  const url = `file:///${htmlPath.replace(/\\/g, '/')}?t=${t.toFixed(4)}`;
  sh(EDGE, ['--headless', '--disable-gpu', '--hide-scrollbars', `--window-size=${W},${H}`, `--screenshot=${pngPath}`, url]);
}

/** 准备一个干净的工作目录（避免旧帧混进序列） */
export function freshDir(dir) {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** 静音音轨（配音未就绪时占位） */
export function silence(file, seconds) {
  sh(FFMPEG, ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', String(seconds), '-c:a', 'pcm_s16le', file]);
  return file;
}

/**
 * 把每页配音拼成一条音轨，页间插 gap 秒静音
 * @param {string[]} files  wav/mp3 列表（与页面顺序一致）
 * @param {string} out
 * @param {number} gap
 * @returns {{file:string, segments:{file:string,dur:number}[], total:number}}
 */
export function buildVoice(files, out, gap = 0.6) {
  const segments = files.map((f) => ({ file: f, dur: duration(f) }));
  if (!segments.length) return { file: null, segments, total: 0 };

  const sil = path.join(path.dirname(out), '_gap.wav');
  silence(sil, gap);

  const args = ['-y'];
  const labels = [];
  segments.forEach((s, i) => {
    args.push('-i', s.file);
    if (i < segments.length - 1) args.push('-i', sil);
  });
  // 输入顺序：seg0, sil, seg1, sil, ... 交叉排列
  let idx = 0;
  const chain = [];
  for (let i = 0; i < segments.length; i++) {
    chain.push(`[${idx}:a]aresample=44100[a${i}]`);
    idx++;
    if (i < segments.length - 1) { chain.push(`[${idx}:a]aresample=44100[g${i}]`); idx++; }
  }
  const pads = [];
  for (let i = 0; i < segments.length; i++) {
    pads.push(`[a${i}]`);
    if (i < segments.length - 1) pads.push(`[g${i}]`);
  }
  const filter = `${chain.join(';')};${pads.join('')}concat=n=${pads.length}:v=0:a=1[out]`;
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'pcm_s16le', out);
  sh(FFMPEG, args);

  const total = segments.reduce((s, x) => s + x.dur, 0) + gap * (segments.length - 1);
  return { file: out, segments, total };
}

/** 帧序列 + 音轨 → mp4（1080p H.264） */
export function mux({ framesDir, pattern = 'f-%05d.png', fps, audio, out, crf = 20 }) {
  const args = ['-y', '-framerate', String(fps), '-i', path.join(framesDir, pattern)];
  if (audio) args.push('-i', audio);
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium', '-crf', String(crf));
  if (audio) args.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
  args.push('-movflags', '+faststart', out);
  sh(FFMPEG, args);
  return probe(out);
}

export const countFrames = (dir) => readdirSync(dir).filter((f) => f.endsWith('.png')).length;
export const writeSlide = (dir, i, html) => {
  const f = path.join(dir, `slide-${String(i).padStart(2, '0')}.html`);
  writeFileSync(f, html);
  return f;
};
