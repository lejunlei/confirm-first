// 按 Vercel Web Interface Guidelines 修控制台的语义与可访问性
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const f = path.join(ROOT, 'web', 'dashboard.html');
let s = readFileSync(f, 'utf8');
const before = s;

const swaps = [
  // 图表模式：div → button（可聚焦、可键盘触发）
  [`<div class="seg" id="mode">
          <div class="on" data-m="line">Line</div>
          <div data-m="candle">Candles</div>
        </div>`,
   `<div class="seg" id="mode" role="group" aria-label="Chart mode">
          <button class="on" data-m="line" aria-pressed="true">Line</button>
          <button data-m="candle" aria-pressed="false">Candles</button>
        </div>`],
  [`document.querySelectorAll('#mode div')`, `document.querySelectorAll('#mode button')`],
  // 异步消息区：aria-live
  [`<div id="stratMsg" style="font-size:12.5px;color:var(--muted);margin:8px 0 4px;min-height:16px"></div>`,
   `<div id="stratMsg" aria-live="polite" role="status" style="font-size:12.5px;color:var(--muted);margin:8px 0 4px;min-height:16px"></div>`],
  [`<div id="msg"></div>`, `<div id="msg" aria-live="polite" role="status"></div>`],
  // 长地址不要撑破布局
  [`.mono{font-family:var(--mono)}`, `.mono{font-family:var(--mono);min-width:0}`],
];

const missed = [];
for (const [from, to] of swaps) {
  if (!s.includes(from)) { missed.push(from.slice(0, 60)); continue; }
  s = s.split(from).join(to);
}

// 切换页签时同步 aria-selected 与 URL
s = s.replace(
  `  guard = el.dataset.g;
  refresh(); loadHistory();`,
  `  guard = el.dataset.g;
  document.querySelectorAll('#tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b === el)));
  const u = new URL(location.href);
  u.searchParams.set('guard', guard);
  history.replaceState(null, '', u);
  refresh(); loadHistory();`
);

// 图表模式切换时同步 aria-pressed
s = s.replace(
  `  document.querySelectorAll('#mode button').forEach((x) => x.classList.toggle('on', x === el));`,
  `  document.querySelectorAll('#mode button').forEach((x) => {
    x.classList.toggle('on', x === el);
    x.setAttribute('aria-pressed', String(x === el));
  });`
);

writeFileSync(f, s);
console.log(`改动 ${s.length - before.length} 字符`);
console.log(missed.length ? `未命中：\n- ${missed.join('\n- ')}` : '全部命中');
