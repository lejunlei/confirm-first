// 按 full_narration.wav 的实测时间轴拼视频：8 个音频块 → 9 帧画面
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\2026\\11\\window';
const VID = path.join(ROOT, 'demo', 'vid');
const AUDIO = path.join(ROOT, 'data', 'vo', 'out', 'final', 'full_narration.wav');
const FFMPEG = 'D:\\vocaliod\\bin\\ffmpeg.exe';
const FFPROBE = 'D:\\GPT-SoVITS-v2proplus\\runtime\\ffprobe.exe';
mkdirSync(VID, { recursive: true });

const dur = (f) => Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', f]).toString().trim());
const run = (args) => execFileSync(FFMPEG, args, { stdio: 'pipe' });
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });

// 1) 关键页导 1920x1080
const PP = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const ps = `
$pp = New-Object -ComObject PowerPoint.Application
$pres = $pp.Presentations.Open("${ROOT}\\demo\\ConfirmFirst-pitch.pptx", $true, $false, $false)
foreach($i in 2,3,11,12){ $pres.Slides.Item($i).Export("${VID}\\slide$i.png","PNG",1920,1080) }
$pres.Close(); $pp.Quit()
`;
sh(PP, ['-NoProfile', '-Command', ps]);
console.log('关键页已导出 1920x1080');

// 2) 控制台局部裁切
const crops = [
  ['crop_header', 'crop=1920:300:0:0'],       // 顶部：订阅 / live build
  ['crop_vault', 'crop=1920:260:0:360'],      // 金库那一行
  ['crop_slot', 'crop=1920:420:0:490'],       // STRATEGY SLOT
];
for (const [name, vf] of crops) {
  run(['-y', '-i', path.join(VID, 'console.png'), '-vf', vf, path.join(VID, `${name}.png`)]);
}
console.log('控制台裁切完成');

// 3) 时间轴：每块 = 该段音频 + 0.45s 间隙；B8 拆成两页
const seg = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((i) => [i, dur(path.join(ROOT, 'data', 'vo', 'out', 'final', `p${String(i).padStart(2, '0')}.wav`))]));
const GAP = 0.45;
const frames = [
  ['slide2', seg[1] + GAP],
  ['slide3', seg[2] + GAP],
  ['console', seg[3] + GAP],
  ['crop_header', seg[4] + GAP],
  ['console', seg[5] + GAP],
  ['crop_slot', seg[6] + GAP],
  ['crop_vault', seg[7] + GAP],
  ['slide11', seg[8] * 0.63],
  ['slide12', seg[8] * 0.37],
];
const total = frames.reduce((a, f) => a + f[1], 0);
const list = frames.map(([f, d]) => `file '${path.join(VID, f + '.png').replace(/\\/g, '/')}'\nduration ${d.toFixed(3)}`).join('\n')
  + `\nfile '${path.join(VID, frames.at(-1)[0] + '.png').replace(/\\/g, '/')}'\n`;
writeFileSync(path.join(VID, 'list.txt'), list, 'utf8');
console.log(`时间轴合计 ${total.toFixed(2)}s · 音频 ${dur(AUDIO).toFixed(2)}s`);

// 4) 合成
const out = path.join(VID, 'confirm-first-draft.mp4');
run(['-y', '-f', 'concat', '-safe', '0', '-i', path.join(VID, 'list.txt'),
  '-i', AUDIO,
  '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=white,fps=30,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', out]);

const probe = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height,r_frame_rate', '-of', 'json', out]).toString();
const info = JSON.parse(probe);
console.log('产物:', out);
console.log('大小', (statSync(out).size / 1024 / 1024).toFixed(1), 'MB · 时长', Number(info.format.duration).toFixed(2), 's');
info.streams.forEach((s) => console.log(' ', s.codec_name, s.width || '', s.height || '', s.r_frame_rate || ''));
