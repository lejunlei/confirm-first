// 真实市场价差时间线（对数轴版）：范围从 1bps 到 769bps，线性轴会把小刻度挤扁
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const data = JSON.parse(readFileSync(path.join(ROOT, 'demo', 'real-opportunities.json'), 'utf8'));
const tl = data.timeline.filter((t) => t.gapBps > 0);
const W = 1140, H = 520, PAD = { l: 78, r: 34, t: 64, b: 58 };
const innerW = W - PAD.l - PAD.r;
const innerH = H - PAD.t - PAD.b;

const maxGap = Math.max(...tl.map((t) => t.gapBps));
const minGap = 1;
const lg = (g) => Math.log10(Math.max(minGap, g));
const yMax = Math.ceil(lg(maxGap));
const minBlock = tl[0].block, maxBlock = tl.at(-1).block;
const x = (b) => PAD.l + ((b - minBlock) / (maxBlock - minBlock)) * innerW;
const y = (g) => PAD.t + innerH - ((lg(g) - lg(minGap)) / (yMax - lg(minGap))) * innerH;

const ticks = [];
for (let e = 0; e <= yMax; e++) ticks.push(10 ** e);
const grid = ticks
  .map(
    (g) =>
      `<line x1="${PAD.l}" y1="${y(g)}" x2="${PAD.l + innerW}" y2="${y(g)}" stroke="#1E2536" stroke-width="1"/>
       <text x="${PAD.l - 12}" y="${y(g) + 4}" fill="#8B93A7" font-size="11" text-anchor="end" font-family="Consolas,monospace">${g} bps</text>`
  )
  .join('');

const pts = tl.map((t) => `${x(t.block).toFixed(1)},${y(t.gapBps).toFixed(1)}`).join(' ');
const area = `${PAD.l},${PAD.t + innerH} ${pts} ${PAD.l + innerW},${PAD.t + innerH}`;
const hours = ((maxBlock - minBlock) * 12) / 3600;
const med = data.distribution.p50;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#0B1020"/>
  <text x="${PAD.l}" y="30" fill="#E8ECF5" font-size="19" font-weight="600" font-family="Georgia,serif">Real market: the gap between two live Sepolia pools</text>
  <text x="${PAD.l}" y="50" fill="#8B93A7" font-size="11.5" font-family="sans-serif">Uniswap V3 WETH/USDC · 0.05% vs 0.30% · ${hours.toFixed(0)} hours · ${tl.length} observations · log scale</text>
  ${grid}
  <polygon points="${area}" fill="#4F8CFF" opacity="0.16"/>
  <polyline points="${pts}" fill="none" stroke="#4F8CFF" stroke-width="1.8"/>
  <line x1="${PAD.l}" y1="${y(med)}" x2="${PAD.l + innerW}" y2="${y(med)}" stroke="#5EE2A0" stroke-width="1" stroke-dasharray="6 4"/>
  <text x="${PAD.l + 10}" y="${y(med) - 8}" fill="#5EE2A0" font-size="11" font-family="Consolas,monospace">median ${(med / 100).toFixed(2)}% (${med} bps)</text>
  <text x="${PAD.l}" y="${H - 20}" fill="#8B93A7" font-size="11" font-family="sans-serif">block ${minBlock}</text>
  <text x="${PAD.l + innerW}" y="${H - 20}" fill="#8B93A7" font-size="11" text-anchor="end" font-family="sans-serif">block ${maxBlock}</text>
  <text x="${PAD.l + innerW}" y="${PAD.t - 6}" fill="#FF7A7A" font-size="11" text-anchor="end" font-family="Consolas,monospace">peak ${(maxGap / 100).toFixed(2)}%</text>
</svg>`;

writeFileSync(path.join(ROOT, 'demo', 'real-market.svg'), svg);
writeFileSync(path.join(ROOT, 'demo', 'real-market.html'), `<!doctype html><html><head><style>html,body{margin:0;padding:0;overflow:hidden;background:#0B1020}</style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</svg></body></html>`);
console.log(`峰值 ${maxGap}bps  中位 ${med}bps  观测 ${tl.length}`);
