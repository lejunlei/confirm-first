// 用 CDP 驱动真 Edge 打开 DoraHacks，等 AWS WAF 的 JS 挑战自己过掉，然后把提交列表抓成文本。
// 先试 headless=new（不打扰用户），若仍停在人机验证页则提示改用可见窗口。
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.argv[2] ?? 'https://dorahacks.io/hackathon/reactive-omni-buildathon/build';
const VISIBLE = process.argv.includes('--visible');
const PORT = 9333;
const profile = mkdtempSync(path.join(os.tmpdir(), 'edge-cdp-'));

const args = [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=Translate',
];
if (!VISIBLE) args.push('--headless=new');
args.push('about:blank');

console.log(`启动 Edge（${VISIBLE ? '可见' : '无头'}）profile=${profile}`);
const child = spawn(EDGE, args, { detached: true, stdio: 'ignore' });
child.unref();

async function targets() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(2000) });
      const list = await r.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(300);
  }
  throw new Error('拿不到 CDP target');
}

const page = await targets();
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true });
  ws.addEventListener('error', rej, { once: true });
});

const send = (method, params = {}) =>
  new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: URL });

let title = '';
let text = '';
let clicked = false;
for (let i = 0; i < 40; i++) {
  await sleep(1500);
  title = (await evaluate('document.title')) ?? '';
  text = (await evaluate('document.body ? document.body.innerText : ""')) ?? '';
  const waf = /确认您是人类|Human Verification|Verify you are human/i.test(title + text);
  console.log(`  t=${((i + 1) * 1.5).toFixed(1)}s  title="${title}"  textLen=${text.length}  ${waf ? '[人机验证]' : '[已过]'}`);
  if (!waf && text.length > 500) break;

  // AWS WAF 的挑战页需要先点「开始 / Start」才会跑 JS 挑战
  if (waf && !clicked) {
    const hit = await evaluate(`(() => {
      const nodes = [...document.querySelectorAll('button, a, div[role=button], input[type=submit]')];
      const el = nodes.find(n => /开始|Start|继续|Continue/i.test(n.innerText || n.value || ''));
      if (el) { el.click(); return (el.innerText || el.value || 'clicked').slice(0, 40); }
      return null;
    })()`);
    if (hit) {
      clicked = true;
      console.log(`  → 点击了「${hit}」，等待挑战执行…`);
    }
  }
}

console.log('\n=== 页面文本（前 4000 字）===');
console.log(text.slice(0, 4000));

if (/确认您是人类|Human Verification/i.test(title)) {
  console.log('\n⚠️ 无头模式过不了 WAF，请用 --visible 再跑一次（会弹一个 Edge 窗口，几秒后自己出结果）。');
}
ws.close();
