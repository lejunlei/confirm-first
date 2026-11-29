// 生成仪表盘的静态快照（把实时状态内联进 HTML），用于截图/存档
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const r = await fetch('http://127.0.0.1:8791/api/state?guard=' + (process.argv[2] ?? 'self'), { signal: AbortSignal.timeout(40000) });
const data = await r.json();
const html = readFileSync(path.join(ROOT, 'web', 'dashboard.html'), 'utf8');
const out = html.replace('</head>', `<script>window.__STATE__=${JSON.stringify(data)};window.__FROZEN__=${JSON.stringify(new Date().toISOString())};</script></head>`);
const file = path.join(ROOT, 'demo', 'dashboard-snapshot.html');
writeFileSync(file, out);
console.log(`已生成 ${file}`);
console.log(`价差 ${data.state.gapBps}bps 候选 ${data.state.counters.candidates} 开火 ${data.state.counters.fired} 储备 ${data.state.reserves} 自补 ${data.state.selfFund.times} 次`);
