// PPT v4：白色极简版式（9 页，16:9）
// 设计原则：白底 + 发丝线 + 大字数字；一个强调色；每页只留一个主张
const path = require('node:path');
const fs = require('node:fs');
const pptxgen = require('pptxgenjs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'demo', 'ConfirmFirst-deck.pptx');

const BG = 'FFFFFF';
const INK = '111827';
const MUTED = '6B7280';
const HAIR = 'E5E7EB';
const ACCENT = '2563EB';
const GREEN = '059669';
const AMBER = 'B45309';
const RED = 'DC2626';
const TOTAL = 9;

const W = 10, H = 5.63;
const L = 0.78;        // 左边距
const R = 9.22;        // 右边距边界
const CW = R - L;      // 内容宽度

const pptx = new pptxgen();
pptx.layout = 'LAYOUT_16x9';
pptx.author = 'YG';
pptx.title = 'Confirm First — Reactive Omni Buildathon';

const notes = [];
const sl = () => {
  const s = pptx.addSlide();
  s.background = { color: BG };
  return s;
};
const hair = (s, y, x = L, w = CW, color = HAIR) => s.addShape(pptx.ShapeType.rect, { x, y, w, h: 0.008, fill: { color }, line: { color, width: 0.25 } });
const kicker = (s, t, c = ACCENT) => s.addText(t.toUpperCase(), { x: L, y: 0.52, w: CW, h: 0.26, fontSize: 9.5, bold: true, color: c, charSpacing: 2.4, margin: 0, fontFace: 'Arial' });
const title = (s, t, opts = {}) => s.addText(t, { x: L, y: opts.y ?? 0.82, w: opts.w ?? CW, h: opts.h ?? 0.95, fontSize: opts.size ?? 27, bold: true, color: INK, fontFace: 'Georgia', margin: 0, lineSpacing: opts.ls ?? 34, valign: 'top' });
const sub = (s, t, y, c = MUTED, size = 11.5) => s.addText(t, { x: L, y, w: CW, h: 0.34, fontSize: size, color: c, margin: 0, fontFace: 'Arial' });
const metric = (s, v, x, y, { size = 54, c = INK, w = 2.6, label = '', labelW = 2.8 } = {}) => {
  s.addText(v, { x, y, w, h: size / 66, fontSize: size, bold: true, color: c, fontFace: 'Consolas', margin: 0 });
  if (label) s.addText(label, { x, y: y + size / 62, w: labelW, h: 0.5, fontSize: 10, color: MUTED, margin: 0, lineSpacing: 13, fontFace: 'Arial' });
};
const footer = (s, n) => {
  hair(s, 5.12);
  s.addText('CONFIRM FIRST', { x: L, y: 5.18, w: 3, h: 0.26, fontSize: 8, color: MUTED, charSpacing: 2, margin: 0, fontFace: 'Arial' });
  s.addText(`${n} / ${TOTAL}`, { x: R - 0.8, y: 5.18, w: 0.8, h: 0.26, fontSize: 8.5, color: MUTED, align: 'right', margin: 0, fontFace: 'Arial' });
};
const frameImg = (s, img, x, y, w, h) => {
  if (!fs.existsSync(img)) return;
  s.addShape(pptx.ShapeType.rect, { x: x - 0.02, y: y - 0.02, w: w + 0.04, h: h + 0.04, fill: { color: 'F3F4F6' }, line: { color: HAIR, width: 1 } });
  s.addImage({ path: img, x, y, w, h });
};

// 1 封面
{
  const s = sl();
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.11, h: H, fill: { color: ACCENT }, line: { width: 0 } });
  kicker(s, 'Confirm First · Reactive Omni Buildathon · Track 2');
  s.addText('Your automation fires\non every signal.', { x: L, y: 1.55, w: CW, h: 1.5, fontSize: 40, bold: true, color: INK, fontFace: 'Georgia', margin: 0, lineSpacing: 48 });
  s.addText('This one asks whether it will last.', { x: L, y: 3.12, w: CW, h: 0.5, fontSize: 19, color: ACCENT, fontFace: 'Georgia', italic: true, margin: 0 });
  hair(s, 3.92);
  s.addText('Set it once. It watches, confirms, and only then trades the gap — never a direction.', { x: L, y: 4.06, w: 7.6, h: 0.34, fontSize: 11.5, color: MUTED, margin: 0, fontFace: 'Arial' });
  notes.push('Most automations fail the same way: they fire on a signal that is already gone. Confirm First waits for the signal to prove itself, and then trades the gap, instead of betting on a direction.');
}

// 2 96% 活不过一个块
{
  const s = sl();
  kicker(s, 'The problem · measured on Base mainnet');
  title(s, '96% of real opportunities\ndie inside one block');
  sub(s, '74.5 hours · 297,000 Uniswap V3 events · priced after both fees and slippage', 2.02);
  metric(s, '122', L, 2.5, { size: 62, c: ACCENT, w: 2.0, label: 'truly profitable\nopportunities at $1,000', labelW: 2.3 });
  const rows = [['survives 1 block', '12%', INK], ['survives 2 blocks', '4%', INK], ['survives 3 blocks', '0%', RED]];
  rows.forEach(([k, v, c], i) => {
    const y = 2.46 + i * 0.74;
    hair(s, y, 4.35, 4.87);
    s.addText(k, { x: 4.35, y: y + 0.14, w: 3.4, h: 0.34, fontSize: 12.5, color: INK, margin: 0, fontFace: 'Arial' });
    s.addText(v, { x: 7.85, y: y + 0.06, w: 1.37, h: 0.46, fontSize: 22, bold: true, color: c, fontFace: 'Consolas', align: 'right', margin: 0 });
  });
  hair(s, 4.68, 4.35, 4.87);
  s.addText('Median lifetime: 0 ms — the window closes before the next block exists.', { x: 4.35, y: 4.78, w: 4.9, h: 0.34, fontSize: 10.5, color: ACCENT, italic: true, margin: 0, fontFace: 'Georgia' });
  footer(s, 2);
  notes.push('We rebuilt every opportunity from real chain data: one hundred twenty-two of them at a thousand dollar size. Ninety-six percent vanish inside a single block. The median lifetime is zero milliseconds.');
}

// 3 迟到的代价
{
  const s = sl();
  kicker(s, 'The trade-off');
  title(s, 'What waiting actually costs');
  sub(s, 'The same 122 opportunities, replayed with a delay before acting.', 1.95);
  const data = [['0', 80], ['1', 66], ['2', 52], ['3', 50], ['5', 52], ['10', 48], ['20', 37]];
  const baseY = 4.42, maxH = 1.86, bw = 0.62, gap = 1.02;
  data.forEach(([d, v], i) => {
    const x = L + 0.16 + i * gap;
    const h = (v / 100) * maxH;
    s.addShape(pptx.ShapeType.rect, { x, y: baseY - h, w: bw, h, fill: { color: v >= 66 ? ACCENT : v >= 50 ? '93B4F7' : 'D6E0FB' }, line: { width: 0 } });
    s.addText(`${v}%`, { x: x - 0.16, y: baseY - h - 0.3, w: 0.94, h: 0.26, fontSize: 10, color: INK, align: 'center', fontFace: 'Consolas', margin: 0 });
    s.addText(d, { x: x - 0.16, y: baseY + 0.08, w: 0.94, h: 0.26, fontSize: 10, color: MUTED, align: 'center', fontFace: 'Consolas', margin: 0 });
  });
  hair(s, baseY, L, 7.3);
  s.addText('blocks of delay before acting', { x: L, y: baseY + 0.36, w: 4, h: 0.26, fontSize: 9.5, color: MUTED, margin: 0, fontFace: 'Arial' });
  s.addText('Still profitable', { x: 8.28, y: 2.5, w: 1.3, h: 0.3, fontSize: 9.5, color: MUTED, margin: 0, fontFace: 'Arial' });
  s.addText('% of trades', { x: 8.28, y: 2.74, w: 1.3, h: 0.3, fontSize: 9.5, color: MUTED, margin: 0, fontFace: 'Arial' });
  s.addText('On Base a block is 0.2 s.\nTwo blocks of confirmation\ncost 0.4 s — that is the\nentire trade-off.', { x: 8.28, y: 3.24, w: 1.5, h: 1.1, fontSize: 9.5, color: INK, margin: 0, lineSpacing: 14, fontFace: 'Arial' });
  footer(s, 3);
  notes.push('Here is the price of being late. No delay: eighty percent still profitable. Twenty blocks: thirty-seven. On Base a block is a fifth of a second, so two blocks of confirmation cost only four tenths of a second.');
}

// 4 三步机制
{
  const s = sl();
  kicker(s, 'How it decides');
  title(s, 'Open a candidate. Then wait.\nOnly then act.');
  const cols = [
    ['01', 'A signal appears', 'The gap crosses your floor.\nA candidate is recorded.\nNothing is executed.'],
    ['02', 'It must persist', 'Still true after N blocks?\nKeep waiting. If it falls\nback, the candidate expires.'],
    ['03', 'Act once', 'It survived. One callback,\none atomic round trip:\nbuy cheap, sell expensive.'],
  ];
  cols.forEach(([n, h, d], i) => {
    const x = L + i * 2.92;
    s.addText(n, { x, y: 2.16, w: 0.7, h: 0.4, fontSize: 15, bold: true, color: ACCENT, fontFace: 'Consolas', margin: 0 });
    s.addText(h, { x, y: 2.62, w: 2.5, h: 0.4, fontSize: 14.5, bold: true, color: INK, margin: 0, fontFace: 'Georgia' });
    s.addText(d, { x, y: 3.12, w: 2.55, h: 1.1, fontSize: 11, color: MUTED, margin: 0, lineSpacing: 17, fontFace: 'Arial' });
    if (i < 2) s.addShape(pptx.ShapeType.rect, { x: x + 2.72, y: 2.2, w: 0.012, h: 1.95, fill: { color: HAIR }, line: { width: 0 } });
  });
  hair(s, 4.44);
  s.addText('Three counters live on-chain: candidates opened, fake signals rejected, actions executed.', { x: L, y: 4.56, w: CW, h: 0.34, fontSize: 10.5, color: INK, italic: true, margin: 0, fontFace: 'Georgia' });
  footer(s, 4);
  notes.push('The flow has three steps. A condition opens a candidate; nothing executes. It must survive N blocks. If it dies, it was a fake signal and we spend nothing. Then we act: one atomic round trip, buy on the cheap pool, sell on the expensive one. No directional bet.');
}

// 5 账本
{
  const s = sl();
  kicker(s, 'Proof · everything on-chain');
  title(s, 'The ledger writes itself');
  const img = path.join(ROOT, 'demo', 'dashboard.png');
  // 1280×1250 → 高度 = 宽 × 1250/1280；底部必须留在页脚线（5.12）之上
  const imgW = 3.06;
  frameImg(s, img, L, 1.9, imgW, imgW * 1250 / 1280);
  const m = [
    ['9', 'rounds executed', INK],
    ['2273', 'bps net on the best round', ACCENT],
    ['1.04', 'USDC profit, on-chain', GREEN],
    ['434k', 'gas inside one callback', INK],
  ];
  m.forEach(([v, k, c], i) => {
    const y = 1.95 + i * 0.84;
    s.addText(v, { x: 4.72, y, w: 1.9, h: 0.5, fontSize: 26, bold: true, color: c, fontFace: 'Consolas', margin: 0 });
    s.addText(k, { x: 6.6, y: y + 0.13, w: 2.6, h: 0.34, fontSize: 10.5, color: MUTED, margin: 0, fontFace: 'Arial' });
    if (i < 3) hair(s, y + 0.66, 4.72, 4.5);
  });
  footer(s, 5);
  notes.push('Everything is on-chain and auditable. Nine rebalance rounds so far, the best one returning about twenty-two hundred basis points net of both pool fees, one point zero four USDC of profit written by the contracts, and four hundred thirty-four thousand gas inside a single callback.');
}

// 6 A/B
{
  const s = sl();
  kicker(s, 'Same pools, same trader');
  title(s, 'Wick or real move? Measured live');
  const rows = [
    ['Wick #1', 'gap 4.00% → 0.05% in one block', 'rejected', RED],
    ['Wick #2', 'gap 4.00% → 0.05% in one block', 'rejected', RED],
    ['Real #1', 'gap holds for 3 blocks', 'fired', GREEN],
    ['Real #2', 'gap holds for 3 blocks', 'fired', GREEN],
  ];
  rows.forEach(([k, d, v, c], i) => {
    const y = 2.02 + i * 0.62;
    hair(s, y, L, CW);
    s.addText(k, { x: L, y: y + 0.12, w: 1.3, h: 0.32, fontSize: 11.5, bold: true, color: INK, margin: 0, fontFace: 'Arial' });
    s.addText(d, { x: L + 1.42, y: y + 0.13, w: 4.6, h: 0.32, fontSize: 11, color: MUTED, margin: 0, fontFace: 'Arial' });
    s.addText(v, { x: R - 1.4, y: y + 0.1, w: 1.4, h: 0.32, fontSize: 11.5, bold: true, color: c, align: 'right', margin: 0, fontFace: 'Arial' });
  });
  hair(s, 2.02 + 4 * 0.62, L, CW);
  s.addText('A naive "fire on first signal" bot would have pulled the trigger 8 times in the same run.', { x: L, y: 4.62, w: CW, h: 0.34, fontSize: 10.5, color: AMBER, italic: true, margin: 0, fontFace: 'Georgia' });
  footer(s, 6);
  notes.push('Here is the difference, measured on a live testnet. Two wicks: the gap opened and closed inside one block, and the guard rejected both. Two real moves that held for three blocks: the guard fired. A naive bot would have pulled the trigger eight times in the same run.');
}

// 7 真实市场
{
  const s = sl();
  kicker(s, 'Why the window has to be read, not guessed');
  title(s, 'The gap lasts hours — or zero ms', { size: 25, h: 0.6, ls: 30 });
  sub(s, '24 hours · two live Uniswap V3 pools · median 18 bps, peaks to 769 bps', 1.62, MUTED, 10.5);
  const img = path.join(ROOT, 'demo', 'real-market.png');
  // 1140×520 → 比例 2.192；可用高度 2.05→5.0
  const w = 6.45;
  frameImg(s, img, L, 2.06, w, w / 2.192);
  s.addText('On a thin market the gap sits for hours.\nIn a deep one the same gap dies in zero milliseconds.', { x: L + w + 0.42, y: 2.3, w: 2.1, h: 1.4, fontSize: 11, color: INK, margin: 0, lineSpacing: 17, fontFace: 'Georgia', italic: true });
  s.addText('That is why the window is read\nfrom data, never guessed.', { x: L + w + 0.42, y: 3.95, w: 2.1, h: 0.9, fontSize: 10, color: MUTED, margin: 0, lineSpacing: 15, fontFace: 'Arial' });
  footer(s, 7);
  notes.push('Real market, twenty-four hours, two pools: the median gap is eighteen basis points and it sits there for hours, because the thin pool lags. In a deep market the same gap dies in zero milliseconds, so the window has to be read from data, not guessed.');
}

// 8 代价
{
  const s = sl();
  kicker(s, 'What it costs — stated up front');
  title(s, 'Four honest limits');
  const items = [
    ['Time', '2 blocks = 0.4 s on Base, but 24 s on a 12-second chain. On slow chains it does not belong.'],
    ['Money', '≈ 0.016 lREACT per evaluation on Lasna; the destination chain pays only when it fires.'],
    ['Missed trades', 'A real move that lasts one block is rejected together with the wicks. Taken on purpose.'],
    ['Hard limit', 'Cannot stop manipulation that survives two blocks; never checks liquidity.'],
  ];
  items.forEach(([k, d], i) => {
    const y = 1.98 + i * 0.72;
    hair(s, y, L, CW);
    s.addText(k, { x: L, y: y + 0.16, w: 1.5, h: 0.32, fontSize: 11.5, bold: true, color: i === 3 ? RED : AMBER, margin: 0, fontFace: 'Arial' });
    s.addText(d, { x: L + 1.62, y: y + 0.17, w: CW - 1.62, h: 0.34, fontSize: 11, color: MUTED, margin: 0, fontFace: 'Arial' });
  });
  hair(s, 1.98 + 4 * 0.72, L, CW);
  footer(s, 8);
  notes.push('And the honest price. Two blocks is four tenths of a second on Base, but twenty-four seconds on a slow chain. Every evaluation costs a little on Lasna, and running out of fuel gets you silently blacklisted. A real move that lasts a single block is rejected too. And on a thin market the gap can be an artefact: we saw twenty-three percent that nobody arbed.');
}

// 9 收尾
{
  const s = sl();
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.11, h: H, fill: { color: GREEN }, line: { width: 0 } });
  s.addText('Most automations lose on\nthe trade they should never\nhave made.', { x: L, y: 1.42, w: CW, h: 1.7, fontSize: 30, bold: true, color: INK, fontFace: 'Georgia', margin: 0, lineSpacing: 42 });
  s.addText('Or on the right signal, traded the wrong way.', { x: L, y: 3.16, w: CW, h: 0.44, fontSize: 16, color: GREEN, fontFace: 'Georgia', italic: true, margin: 0 });
  hair(s, 3.92);
  s.addText('WindowGuard 0x81b65db6…  ·  RebalanceVault 0xfd9cc309…  ·  Lasna + Ethereum Sepolia', { x: L, y: 4.06, w: CW, h: 0.32, fontSize: 9.5, color: MUTED, fontFace: 'Consolas', margin: 0 });
  notes.push('Most automations do not lose on strategy. They lose on the trade they should never have made, or on the right signal traded the wrong way. Confirm First makes both calls on-chain, before the money moves.');
}

pptx.writeFile({ fileName: OUT }).then(() => {
  console.log('已生成', OUT);
  const words = notes.join(' ').split(/\s+/).filter(Boolean).length;
  console.log(`脚本 ${notes.length} 段，共 ${words} 词（约 ${Math.round((words / 145) * 60)} 秒）`);
});
