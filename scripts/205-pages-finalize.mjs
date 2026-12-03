// 给 docs/ 下两张静态快照加"这是快照不是实时"的注脚与互链，供 GitHub Pages 发布
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const repo = 'https://github.com/lejunlei/confirm-first';

const style = `
<style id="snapshot-note-style">
  .snapnote{position:fixed;left:0;right:0;bottom:0;z-index:9999;
    font:12px/1.5 Consolas,ui-monospace,monospace;letter-spacing:.2px;
    background:#0E1726;color:#DCE3ED;padding:8px 16px;display:flex;gap:14px;
    align-items:center;flex-wrap:wrap;opacity:.94}
  .snapnote b{color:#7DD3C0;font-weight:600}
  .snapnote a{color:#8AB4F8;text-decoration:none}
  .snapnote a:hover{text-decoration:underline}
  .snapnote .sep{color:#43506B}
  body{padding-bottom:44px}
</style>`;

const note = `
<div class="snapnote">
  <b>STATIC SNAPSHOT</b><span>captured ${stamp}</span>
  <span class="sep">·</span><span>not live — a point-in-time capture of the running console</span>
  <span class="sep">·</span><a href="${repo}" target="_blank" rel="noopener">source &amp; contracts</a>
  <span class="sep">·</span>__LINK__
</div>`;

const pages = [
  { file: 'docs/index.html', link: '<a href="console.html">→ full console</a>' },
  { file: 'docs/console.html', link: '<a href="index.html">← landing page</a>' },
];

for (const p of pages) {
  const abs = path.join(ROOT, p.file);
  if (!existsSync(abs)) { console.log('跳过（不存在）', p.file); continue; }
  let html = readFileSync(abs, 'utf8');
  html = html.replace(/<style id="snapshot-note-style">[\s\S]*?<\/style>/, '').replace(/<div class="snapnote">[\s\S]*?<\/div>\s*<\/body>/, '</body>');
  const block = style + note.replace('__LINK__', p.link) + '</body>';
  if (!html.includes('</body>')) { console.log('无 </body>，跳过', p.file); continue; }
  html = html.replace('</body>', block);
  writeFileSync(abs, html);
  console.log('已加注脚', p.file, `${(html.length / 1024).toFixed(1)} KB`);
}
