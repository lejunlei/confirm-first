// 真素材 + 轻微运镜拼片：控制台 500 帧连续录屏 + 关键页缓慢漂移
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\2026\\11\\window';
const VID = path.join(ROOT, 'demo', 'vid');
const FFMPEG = 'D:\\vocaliod\\bin\\ffmpeg.exe';
const FFPROBE = 'D:\\GPT-SoVITS-v2proplus\\runtime\\ffprobe.exe';
const run = (a) => execFileSync(FFMPEG, a, { stdio: 'pipe' });
const dur = (f) => Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', f]).toString().trim());

// A) 控制台帧 → 连续视频
const consoleMp4 = path.join(VID, 'console-rec.mp4');
if (!existsSync(consoleMp4)) {
  run(['-y', '-framerate', String(500 / 68), '-i', path.join(VID, 'rec', 'f%05d.jpg'),
    '-vf', 'scale=1920:1080,setsar=1', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', consoleMp4]);
}
console.log('控制台录屏', dur(consoleMp4).toFixed(2), 's');

// B) 关键页：放大 3% 后缓慢漂移（不改变时长）
const drift = (src, seconds, out, dir) => {
  const dy = dir === 'up' ? "-16*t" : "16*t";
  run(['-y', '-loop', '1', '-t', String(seconds), '-i', src,
    '-vf', `scale=1978:1113,crop=1920:1080:x='(in_w-out_w)/2':y='(in_h-out_h)/2+${dy}',fps=30,setsar=1`,
    '-t', String(seconds), '-r', '30',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', out]);
  return out;
};

const clips = [
  drift(path.join(VID, 'slide2.png'), 14.85, path.join(VID, 'c1.mp4'), 'up'),
  drift(path.join(VID, 'slide3.png'), 19.459, path.join(VID, 'c2.mp4'), 'down'),
];
clips.push(consoleMp4);
clips.push(drift(path.join(VID, 'slide11.png'), 15.901, path.join(VID, 'c4.mp4'), 'up'));
clips.push(drift(path.join(VID, 'slide12.png'), 9.339, path.join(VID, 'c5.mp4'), 'down'));
clips.forEach((c, i) => console.log(`  clip${i + 1}`, dur(c).toFixed(2), 's'));

// C) 拼接 + 旁白
const audio = path.join(ROOT, 'data', 'vo', 'out', 'final', 'full_narration.wav');
const out = path.join(VID, 'confirm-first.mp4');
const fc = [
  '[0:v]fps=30,setsar=1[v0]',
  '[1:v]fps=30,setsar=1[v1]',
  '[2:v]trim=0:67.33,setpts=PTS-STARTPTS,fps=30,setsar=1[v2]',
  '[3:v]fps=30,setsar=1[v3]',
  '[4:v]fps=30,setsar=1[v4]',
  '[v0][v1][v2][v3][v4]concat=n=5:v=1:a=0[vout]',
].join(';');
run(['-y', '-i', clips[0], '-i', clips[1], '-i', clips[2], '-i', clips[3], '-i', clips[4], '-i', audio,
  '-filter_complex', fc, '-map', '[vout]', '-map', '5:a',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', out]);

const info = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height,r_frame_rate', '-of', 'json', out]).toString());
console.log('产物', out);
console.log('时长', Number(info.format.duration).toFixed(2), 's ·', (statSync(out).size / 1024 / 1024).toFixed(1), 'MB');
info.streams.forEach((s) => console.log(' ', s.codec_name, s.width || '', s.height || '', s.r_frame_rate || ''));
