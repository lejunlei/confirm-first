// 把「成本地板 → 窗口寿命/数量」画成一张图（自包含 SVG，无依赖）。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const a = JSON.parse(readFileSync(path.join(ROOT, 'data/analysis.json'), 'utf8'));
const pts = a.pairs
  .map((p) => {
    const e = p.economic;
    return {
      id: p.id,
      label: p.label,
      floor: e.openBps,
      p50: e.p50,
      n: e.n,
      exec1k: (p.execution ?? []).find((r) => r.tradeSizeUsd === 1000),
    };
  })
  .filter((p) => p.p50 != null);

const W = 860;
const H = 460;
const M = { l: 90, r: 40, t: 40, b: 70 };
const iw = W - M.l - M.r;
const ih = H - M.t - M.b;
const xMin = 0;
const xMax = Math.max(...pts.map((p) => p.floor)) * 1.15;
// y 轴对数：100ms → 100s
const yLo = Math.log10(100);
const yHi = Math.log10(100000);
const x = (v) => M.l + ((v - xMin) / (xMax - xMin)) * iw;
const y = (ms) => M.t + ih - ((Math.log10(Math.max(100, Math.min(100000, ms))) - yLo) / (yHi - yLo)) * ih;

const ticks = [100, 300, 1000, 3000, 10000, 30000, 100000];
const fmt = (ms) => (ms < 1000 ? `${Math.round(ms)}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${(ms / 60000).toFixed(1)}min`);

const grid = ticks
  .map(
    (t) =>
      `<line x1="${M.l}" y1="${y(t).toFixed(1)}" x2="${W - M.r}" y2="${y(t).toFixed(1)}" stroke="#22303f"/>` +
      `<text x="${M.l - 12}" y="${(y(t) + 4).toFixed(1)}" fill="#8a99ab" font-size="12" text-anchor="end" font-family="ui-monospace,monospace">${fmt(t)}</text>`
  )
  .join('');

const dots = pts
  .map((p) => {
    const r = 6 + Math.sqrt(p.n) * 2.2;
    return (
      `<circle cx="${x(p.floor).toFixed(1)}" cy="${y(p.p50).toFixed(1)}" r="${r.toFixed(1)}" fill="#5aa9ff" fill-opacity="0.25" stroke="#5aa9ff"/>` +
      `<text x="${(x(p.floor) + r + 8).toFixed(1)}" y="${(y(p.p50) + 4).toFixed(1)}" fill="#e7eef8" font-size="12" font-family="ui-monospace,monospace">${p.id}</text>` +
      `<text x="${(x(p.floor) + r + 8).toFixed(1)}" y="${(y(p.p50) + 19).toFixed(1)}" fill="#8a99ab" font-size="11" font-family="ui-monospace,monospace">p50 ${fmt(p.p50)} · n=${p.n}</text>`
    );
  })
  .join('');

const xs = [0, 10, 20, 30, 40, 50, 60]
  .map(
    (t) =>
      `<text x="${x(t).toFixed(1)}" y="${H - M.b + 24}" fill="#8a99ab" font-size="12" text-anchor="middle" font-family="ui-monospace,monospace">${t}</text>`
  )
  .join('');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="background:#0a0d12">
  <text x="${M.l}" y="24" fill="#e7eef8" font-size="15" font-family="-apple-system,'Noto Sans SC',sans-serif">窗口寿命 vs 成本地板（WETH/USDC · Base · 12h）</text>
  <text x="${W - M.r}" y="24" fill="#5c6b7d" font-size="11" text-anchor="end" font-family="ui-monospace,monospace">点面积 ∝ 窗口数</text>
  ${grid}
  <line x1="${M.l}" y1="${M.t + ih}" x2="${W - M.r}" y2="${M.t + ih}" stroke="#33465a"/>
  <line x1="${M.l}" y1="${M.t}" x2="${M.l}" y2="${M.t + ih}" stroke="#33465a"/>
  ${xs}
  <text x="${M.l + iw / 2}" y="${H - 16}" fill="#8a99ab" font-size="12" text-anchor="middle" font-family="-apple-system,'Noto Sans SC',sans-serif">成本地板（bps，= 两边手续费 + 2bps 余量）</text>
  <text x="20" y="${M.t + ih / 2}" fill="#8a99ab" font-size="12" text-anchor="middle" transform="rotate(-90 20 ${M.t + ih / 2})" font-family="-apple-system,'Noto Sans SC',sans-serif">窗口寿命 p50（对数）</text>
  ${dots}
</svg>`;

writeFileSync(path.join(ROOT, 'data/ladder.svg'), svg, 'utf8');
writeFileSync(
  path.join(ROOT, 'data/ladder.html'),
  `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0a0d12">${svg}</body>`,
  'utf8'
);
console.log('点位：');
for (const p of pts) {
  console.log(`  ${p.id.padEnd(13)} 地板 ${String(p.floor).padStart(4)}bps  p50 ${fmt(p.p50).padStart(8)}  窗口 ${String(p.n).padStart(5)}  $1k 可执行 ${p.exec1k ? p.exec1k.n : '-'}`);
}
console.log('→ data/ladder.svg');
