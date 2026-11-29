// 阈值 → 寿命：两种市场结构（紧耦合 vs 松耦合）。
// 注意：两条线方向相反，所以不能说"阈值越高寿命越长"这种统一结论。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const a = JSON.parse(readFileSync(path.join(ROOT, 'data/analysis.json'), 'utf8'));
const series = a.pairs.map((p) => ({
  id: p.id,
  label: p.label,
  pts: p.rows.map((r) => ({ th: r.openBps, p50: r.dur.p50, n: r.n })).filter((x) => x.p50 != null),
}));

const W = 900;
const H = 500;
const M = { l: 92, r: 150, t: 92, b: 70 };
const iw = W - M.l - M.r;
const ih = H - M.t - M.b;
const xs = [1, 3, 5, 10, 20, 35];
const x = (v) => M.l + ((Math.log10(v) - Math.log10(1)) / (Math.log10(35) - Math.log10(1))) * iw;
const yLo = Math.log10(100);
const yHi = Math.log10(120000);
const y = (ms) => M.t + ih - ((Math.log10(Math.max(100, Math.min(120000, ms))) - yLo) / (yHi - yLo)) * ih;
const fmt = (ms) =>
  ms < 1000 ? `${Math.round(ms)}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${(ms / 60000).toFixed(1)}min`;
const colors = ['#5aa9ff', '#f6b73c'];

const gridY = [100, 300, 1000, 3000, 10000, 30000, 60000, 120000]
  .map(
    (t) =>
      `<line x1="${M.l}" y1="${y(t).toFixed(1)}" x2="${W - M.r}" y2="${y(t).toFixed(1)}" stroke="#22303f"/>` +
      `<text x="${M.l - 12}" y="${(y(t) + 4).toFixed(1)}" fill="#8a99ab" font-size="12" text-anchor="end" font-family="ui-monospace,monospace">${fmt(t)}</text>`
  )
  .join('');
const gridX = xs
  .map(
    (t) =>
      `<line x1="${x(t).toFixed(1)}" y1="${M.t}" x2="${x(t).toFixed(1)}" y2="${M.t + ih}" stroke="#1a2530"/>` +
      `<text x="${x(t).toFixed(1)}" y="${H - M.b + 24}" fill="#8a99ab" font-size="12" text-anchor="middle" font-family="ui-monospace,monospace">${t}</text>`
  )
  .join('');

const paths = series
  .map((s, i) => {
    const d = s.pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.th).toFixed(1)},${y(p.p50).toFixed(1)}`).join(' ');
    const dots = s.pts
      .map(
        (p) =>
          `<circle cx="${x(p.th).toFixed(1)}" cy="${y(p.p50).toFixed(1)}" r="4.5" fill="${colors[i]}"/>` +
          `<text x="${(x(p.th) + 8).toFixed(1)}" y="${(y(p.p50) - 8).toFixed(1)}" fill="#8a99ab" font-size="10" font-family="ui-monospace,monospace">${fmt(p.p50)}/n${p.n}</text>`
      )
      .join('');
    const ly = M.t + 14 + i * 22;
    return (
      `<path d="${d}" fill="none" stroke="${colors[i]}" stroke-width="2.2"/>` +
      dots +
      `<rect x="${W - M.r + 12}" y="${ly - 10}" width="10" height="10" fill="${colors[i]}"/>` +
      `<text x="${W - M.r + 28}" y="${ly}" fill="#e7eef8" font-size="12" font-family="ui-monospace,monospace">${s.label}</text>`
    );
  })
  .join('');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="background:#0a0d12">
  <text x="${M.l}" y="30" fill="#e7eef8" font-size="15" font-family="-apple-system,'Noto Sans SC',sans-serif">两种市场结构：紧耦合 vs 松耦合（WETH/USDC · Base · 48h）</text>
  <text x="${M.l}" y="54" fill="#8a99ab" font-size="11.5" font-family="-apple-system,'Noto Sans SC',sans-serif">两条线方向相反，所以没有"阈值越高寿命越长"这种统一规律：</text>
  <text x="${M.l}" y="72" fill="#8a99ab" font-size="11.5" font-family="-apple-system,'Noto Sans SC',sans-serif">低成本地板的对子里，越大的缺口越在块内就被吃掉；高地板的对子里，缺口是结构性脱节，越大拖得越久。</text>
  ${gridY}${gridX}
  <line x1="${M.l}" y1="${M.t + ih}" x2="${W - M.r}" y2="${M.t + ih}" stroke="#33465a"/>
  <line x1="${M.l}" y1="${M.t}" x2="${M.l}" y2="${M.t + ih}" stroke="#33465a"/>
  <text x="${M.l + iw / 2}" y="${H - 18}" fill="#8a99ab" font-size="12" text-anchor="middle" font-family="-apple-system,'Noto Sans SC',sans-serif">开窗阈值（标价差 bps，对数刻度）</text>
  <text x="22" y="${M.t + ih / 2}" fill="#8a99ab" font-size="12" text-anchor="middle" transform="rotate(-90 22 ${M.t + ih / 2})" font-family="-apple-system,'Noto Sans SC',sans-serif">窗口寿命 p50（对数）</text>
  ${paths}
</svg>`;

writeFileSync(path.join(ROOT, 'data/threshold-effect.svg'), svg, 'utf8');
writeFileSync(
  path.join(ROOT, 'data/threshold-effect.html'),
  `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0a0d12">${svg}</body>`,
  'utf8'
);
for (const s of series) {
  console.log(`${s.label}: ` + s.pts.map((p) => `≥${p.th}bps→${fmt(p.p50)}(n=${p.n})`).join('  '));
}
