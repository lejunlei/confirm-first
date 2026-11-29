// 把真实市场的价差时间线画成 SVG（无图表库），再用 headless Edge 截成 PNG
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const data = JSON.parse(readFileSync(path.join(ROOT, 'demo', 'real-opportunities.json'), 'utf8'));
const tl = data.timeline;
const W = 1100, H = 460, PAD = { l: 70, r: 30, t: 46, b: 56 };
const innerW = W - PAD.l - PAD.r;
const innerH = H - PAD.t - PAD.b;

const maxGap = Math.max(...tl.map((t) => t.gapBps)) * 1.1;
const minBlock = tl[0].block, maxBlock = tl.at(-1).block;
const x = (b) => PAD.l + ((b - minBlock) / (maxBlock - minBlock)) * innerW;
const y = (g) => PAD.t + innerH - (g / maxGap) * innerH;

const pts = tl.map((t) => `${x(t.block).toFixed(1)},${y(t.gapBps).toFixed(1)}`).join(' ');
const area = `${PAD.l},${PAD.t + innerH} ${pts} ${PAD.l + innerW},${PAD.t + innerH}`;

const gridLines = [0, 10, 20, 30, 40]
  .filter((g) => g <= maxGap)
  .map((g) => `<line x1="${PAD.l}" y1="${y(g)}" x2="${PAD.l + innerW}" y2="${y(g)}" stroke="#222B3D" stroke-width="1"/>
     <text x="${PAD.l - 12}" y="${y(g) + 4}" fill="#8B93A7" font-size="12" text-anchor="end" font-family="Consolas,monospace">${g} bps</text>`)
  .join('');

const spanHours = ((maxBlock - minBlock) * 12) / 3600;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#0B1020"/>
  <text x="${PAD.l}" y="28" fill="#E8ECF5" font-size="18" font-weight="600" font-family="Georgia,serif">Real market: the gap between two live Sepolia pools</text>
  <text x="${PAD.l}" y="46" fill="#8B93A7" font-size="11" font-family="sans-serif">Uniswap V3 WETH/USDC · 0.05% vs 0.30% · ${spanHours.toFixed(0)} hours · ${tl.length} observations</text>
  ${gridLines}
  <polygon points="${area}" fill="#4F8CFF" opacity="0.18"/>
  <polyline points="${pts}" fill="none" stroke="#4F8CFF" stroke-width="2"/>
  <line x1="${PAD.l}" y1="${PAD.t + innerH}" x2="${PAD.l + innerW}" y2="${PAD.t + innerH}" stroke="#3A4358" stroke-width="1"/>
  <text x="${PAD.l}" y="${H - 18}" fill="#8B93A7" font-size="11" font-family="sans-serif">block ${minBlock}</text>
  <text x="${PAD.l + innerW}" y="${H - 18}" fill="#8B93A7" font-size="11" text-anchor="end" font-family="sans-serif">block ${maxBlock}</text>
  <text x="${PAD.l + innerW - 8}" y="${y(data.distribution.p50) - 10}" fill="#5EE2A0" font-size="12" text-anchor="end" font-family="Consolas,monospace">median ${(data.distribution.p50 / 100).toFixed(2)}%</text>
</svg>`;

const svgPath = path.join(ROOT, 'demo', 'real-market.svg');
const htmlPath = path.join(ROOT, 'demo', 'real-market.html');
writeFileSync(svgPath, svg);
writeFileSync(htmlPath, `<!doctype html><html><body style="margin:0;background:#0B1020">${svg}</body></html>`);
console.log(`SVG ${svgPath}`);
console.log(`HTML ${htmlPath}`);
