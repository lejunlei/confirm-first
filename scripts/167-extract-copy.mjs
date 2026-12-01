// 抽出台词文本（落地页 / 控制台），供通读校对
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const grab = (file, patterns) => {
  const src = readFileSync(path.join(ROOT, file), 'utf8');
  const rows = [];
  for (const [tag, re] of patterns) for (const m of src.matchAll(re)) rows.push([tag, strip(m[1])]);
  return rows;
};

const landing = grab('web/landing.html', [
  ['H1', /<h1[^>]*>([\s\S]*?)<\/h1>/g],
  ['H2', /<h2[^>]*>([\s\S]*?)<\/h2>/g],
  ['P', /<p class="(?:lede|note)"[^>]*>([\s\S]*?)<\/p>/g],
  ['STEP-WHEN', /<div class="when">([\s\S]*?)<\/div>/g],
  ['STEP-WHAT', /<div class="what">([\s\S]*?)<\/div>/g],
  ['STEP-COST', /<div class="cost">([\s\S]*?)<\/div>/g],
  ['LIMIT', /<div class="limit"><b>([\s\S]*?)<\/b>/g],
  ['LIMIT-TEXT', /<div class="limit"><b>[\s\S]*?<\/b><span>([\s\S]*?)<\/span>/g],
  ['PAIR', /<div class="pair"><span>([\s\S]*?)<\/span>/g],
  ['LABEL', /<div class="lbl">([\s\S]*?)<\/div>/g],
]);

console.log('===== LANDING =====');
for (const [k, v] of landing) console.log(`[${k}] ${v}`);

const console1 = grab('web/dashboard.html', [
  ['H2', /<h2>([\s\S]*?)<\/h2>/g],
  ['K', /<div class="k">([\s\S]*?)<\/div>/g],
  ['NOTE', /<span class="note"[^>]*>([\s\S]*?)<\/span>/g],
  ['BTN', /<button[^>]*>([\s\S]*?)<\/button>/g],
  ['TH', /<th[^>]*>([\s\S]*?)<\/th>/g],
]);
console.log('\n===== CONSOLE =====');
for (const [k, v] of console1) console.log(`[${k}] ${v}`);
