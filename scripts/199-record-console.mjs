// 用 CDP 驱动 headless Edge，真录控制台操作（滚动/悬停/切图表），8fps 抓帧
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'D:\\2026\\11\\window\\demo\\vid\\rec';
const PORT = 9333;
const FPS = 8;
const DURATION = Number(process.argv[2] || 54); // 秒

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const profile = 'D:\\2026\\11\\window\\demo\\vid\\_edgeprofile';
rmSync(profile, { recursive: true, force: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const child = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1920,1080', '--force-device-scale-factor=1',
  'about:blank',
], { stdio: 'ignore', detached: false });

let ws;
const pending = new Map();
let msgId = 0;
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++msgId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

function connect(url) {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(url);
    ws.onopen = () => resolve();
    ws.onerror = (e) => reject(new Error('ws error'));
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
      }
    };
  });
}

async function main() {
  // 等 devtools 端口
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page');
      if (page) { await connect(page.webSocketDebuggerUrl); break; }
    } catch { /* 还没起 */ }
    await sleep(250);
  }
  if (!ws) throw new Error('CDP 连不上');

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1.2, mobile: false });
  await send('Page.navigate', { url: 'http://127.0.0.1:8791/console' });
  await sleep(7000); // 等数据

  const js = (expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true });
  const move = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });

  // 动作表（相对录制开始的秒数）
  const actions = [
    [0.5, () => js('window.scrollTo({top:0})')],
    [1.5, () => move(700, 170)],                       // 价差卡
    [4.0, () => move(1300, 170)],                      // signals found
    [6.5, () => move(700, 285)],                       // rejected
    [9.0, () => move(700, 285 - 0)],                   // executed
    [11.5, () => js('window.scrollTo({top:0,behavior:"smooth"})')],
    [14.0, () => move(1300, 285)],                     // reserves / balance
    [17.0, () => js('document.querySelector(".vault, [class*=vault]")?.scrollIntoView({block:"center",behavior:"smooth"})')],
    [20.0, () => move(600, 440)],                      // rounds
    [22.5, () => move(700, 440)],                      // profit
    [25.0, () => move(1450, 440)],                     // trade size
    [28.0, () => js('document.querySelector("[class*=slot]")?.scrollIntoView({block:"center",behavior:"smooth"})')],
    [31.0, () => move(1487, 727)],                     // Use this (profit sweep)
    [34.0, () => move(1487, 799)],                     // Use this (circuit breaker)
    [37.0, () => move(740, 874)],                      // trade size input
    [39.5, () => js('document.querySelector("input")?.focus()')],
    [42.0, () => js('window.scrollTo({top:document.body.scrollHeight,behavior:"smooth"})')],
    [46.0, () => move(1385, 985)],                     // 图表右端
    [49.0, () => js('window.scrollTo({top:0,behavior:"smooth"})')],
  ];
  const start = Date.now();
  let n = 0;
  const frameTimes = [];
  while (true) {
    const t = (Date.now() - start) / 1000;
    if (t >= DURATION) break;
    for (const [at, fn] of actions) {
      if (!fn.done && t >= at) { fn.done = true; try { await fn(); } catch { /* 忽略单步失败 */ } }
    }
    const tick = Date.now();
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    n++;
    writeFileSync(path.join(OUT, `f${String(n).padStart(5, '0')}.jpg`), Buffer.from(shot.data, 'base64'));
    frameTimes.push(+t.toFixed(3));
    const spent = Date.now() - tick;
    await sleep(Math.max(0, 1000 / FPS - spent));
  }
  console.log(`抓帧 ${n} 张 · 目标 ${FPS}fps · 实际 ${(n / DURATION).toFixed(2)}fps`);
  console.log(`首帧 ${frameTimes[0]}s · 末帧 ${frameTimes.at(-1)}s`);
  writeFileSync(path.join(OUT, 'frames.json'), JSON.stringify({ fps: FPS, n, frameTimes }, null, 0));
}

main().catch((e) => console.error('失败:', e.message)).finally(async () => {
  try { await send('Browser.close'); } catch { /* noop */ }
  try { ws?.close(); } catch { /* noop */ }
  child.kill();
  await sleep(500);
  console.log('浏览器已关');
});
