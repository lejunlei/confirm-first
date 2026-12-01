// 运镜版 v2：静帧用 d=frames 的 zoompan；录屏先 fps=30 再 d=1 的 zoompan
// 依据 video-shotcraft：R1 落定后静止、R2 缓动不匀速、Q3 镜头要稳、Q6 信息密集镜头正视
import { execFileSync } from 'node:child_process';
import { statSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\2026\\11\\window';
const VID = path.join(ROOT, 'demo', 'vid');
const SHOTS = path.join(VID, 'shots');
const FFMPEG = 'D:\\vocaliod\\bin\\ffmpeg.exe';
const FFPROBE = 'D:\\GPT-SoVITS-v2proplus\\runtime\\ffprobe.exe';
mkdirSync(SHOTS, { recursive: true });
const run = (a) => execFileSync(FFMPEG, a, { stdio: 'pipe' });
const durOf = (f) => Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', f]).toString().trim());

const enc = ['-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p'];

// 静帧：总帧数驱动，缓动推镜，推完静止
function still(src, out, sec, z0, z1, cx, cy, spanSec = 3.0) {
  const frames = Math.round(sec * 30);
  const span = Math.round(spanSec * 30);
  const z = `${z0}+${(z1 - z0).toFixed(3)}*(0.5-0.5*cos(PI*clip(on/${span},0,1)))`;
  const vf = `scale=2400:1350,zoompan=z='${z}':x='clip(${cx}*iw-(iw/zoom/2),0,iw-iw/zoom)':y='clip(${cy}*ih-(ih/zoom/2),0,ih-ih/zoom)':d=${frames}:s=1920x1080:fps=30`;
  run(['-y', '-loop', '1', '-i', src, '-vf', vf, '-frames:v', String(frames), '-r', '30', ...enc, out]);
  return out;
}

// 录屏：先统一到 30fps（保时长），再逐帧推镜
function clip(src, out, start, sec, z0, z1, cx, cy, spanSec = 3.0) {
  const span = Math.round(spanSec * 30);
  const z = `${z0}+${(z1 - z0).toFixed(3)}*(0.5-0.5*cos(PI*clip(on/${span},0,1)))`;
  const vf = `fps=30,zoompan=z='${z}':x='clip(${cx}*iw-(iw/zoom/2),0,iw-iw/zoom)':y='clip(${cy}*ih-(ih/zoom/2),0,ih-ih/zoom)':d=1:s=1920x1080:fps=30`;
  run(['-y', '-ss', String(start), '-t', String(sec), '-i', src, '-vf', vf, '-t', String(sec), '-r', '30', ...enc, out]);
  return out;
}

const con = path.join(VID, 'console-rec.mp4');
const shots = [
  still(path.join(VID, 'slide2.png'), path.join(SHOTS, 's1.mp4'), 14.85, 1.0, 1.06, 0.78, 0.18, 3.2),
  still(path.join(VID, 'slide3.png'), path.join(SHOTS, 's2.mp4'), 19.459, 1.0, 1.07, 0.30, 0.62, 3.4),
  clip(con, path.join(SHOTS, 's3.mp4'), 0, 14.23, 1.02, 1.18, 0.30, 0.30, 3.2),
  clip(con, path.join(SHOTS, 's4.mp4'), 14.23, 12.53, 1.06, 1.16, 0.42, 0.10, 3.0),
  clip(con, path.join(SHOTS, 's5.mp4'), 26.76, 10.36, 1.10, 1.24, 0.19, 0.30, 2.8),
  clip(con, path.join(SHOTS, 's6.mp4'), 37.12, 12.87, 1.02, 1.14, 0.50, 0.62, 3.4),
  clip(con, path.join(SHOTS, 's7.mp4'), 49.99, 17.34, 1.02, 1.15, 0.42, 0.44, 4.0),
  still(path.join(VID, 'slide11.png'), path.join(SHOTS, 's8.mp4'), 15.901, 1.04, 1.0, 0.42, 0.45, 3.0),
  still(path.join(VID, 'slide12.png'), path.join(SHOTS, 's9.mp4'), 9.339, 1.0, 1.05, 0.45, 0.20, 2.6),
];
shots.forEach((f, i) => console.log(`shot${i + 1}`, durOf(f).toFixed(2), 's'));

const audio = path.join(ROOT, 'data', 'vo', 'out', 'final', 'full_narration.wav');
const out = path.join(VID, 'confirm-first-v3.mp4');
const inputs = shots.flatMap((f) => ['-i', f]);
const chain = shots.map((_, i) => `[${i}:v]fps=30,setsar=1[v${i}]`).join(';')
  + ';' + shots.map((_, i) => `[v${i}]`).join('') + `concat=n=${shots.length}:v=1:a=0,tpad=stop_mode=clone:stop_duration=0.8[vout]`;
run(['-y', ...inputs, '-i', audio, '-filter_complex', chain, '-map', '[vout]', '-map', `${shots.length}:a`,
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', out]);

const meta = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height,r_frame_rate', '-of', 'json', out]).toString());
console.log('\n产物', out);
console.log('时长', Number(meta.format.duration).toFixed(2), 's（音频 127.33）·', (statSync(out).size / 1024 / 1024).toFixed(1), 'MB');
meta.streams.forEach((s) => console.log(' ', s.codec_name, s.width || '', s.height || '', s.r_frame_rate || ''));
