// 生成面板静态快照（可指定图表模式），供截图与 PPT 使用
// 用法：node scripts/158-snapshot.mjs --mode=candle --out=demo/dashboard-snapshot.html
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const arg = (k, d) => {
  const m = process.argv.find((a) => a.startsWith(`--${k}=`));
  return m ? m.split('=')[1] : d;
};
const MODE = arg('mode', 'line');
const OUT = arg('out', 'demo/dashboard-snapshot.html');
const API = 'http://127.0.0.1:8791';

const get = async (p) => {
  const r = await fetch(API + p, { signal: AbortSignal.timeout(120000) });
  return JSON.parse(await r.text());
};

const state = await get('/api/state?guard=buy');
const hist = await get('/api/history?hours=4');
let strat = null;
try { strat = await get('/api/strategy?guard=buy'); } catch { strat = null; }
const base = readFileSync(path.join(ROOT, 'web', 'dashboard.html'), 'utf8');

const inject = `<script>window.__STATE__=${JSON.stringify(state)};window.__HIST__=${JSON.stringify(hist)};window.__STRATEGY__=${JSON.stringify(strat)};</script>`;
const click = `<script>
  (function(){
    var i = ${MODE === 'candle' ? 1 : 0};
    var btns = document.querySelectorAll('.cmode');
    if (btns[i]) btns[i].click();
  })();
</script>`;

let html = base.replace('</head>', inject + '</head>').replace('</body>', click + '</body>');
writeFileSync(path.join(ROOT, OUT), html);
console.log(`快照 ${OUT}  模式 ${MODE}  点 ${hist.count}  金库轮次 ${state.vault?.rounds}`);
