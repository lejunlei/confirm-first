// 生成落地页静态快照（注入实时数据），供截图与归档
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const API = 'http://127.0.0.1:8791';
const get = async (p) => JSON.parse(await (await fetch(API + p, { signal: AbortSignal.timeout(120000) })).text());

const state = await get('/api/state?guard=buy');
const hist = await get('/api/history?hours=24');
const base = readFileSync(path.join(ROOT, 'web', 'landing.html'), 'utf8');
const inject = `<script>window.__STATE__=${JSON.stringify(state)};window.__HIST__=${JSON.stringify(hist)};</script>`;
writeFileSync(path.join(ROOT, process.argv[2] || 'demo/landing.html'), base.replace('</head>', inject + '</head>'));
console.log(`snapshot ok · points ${hist.count} · events ${(state.events || []).length}`);
