// PPT v2：每一页都嵌入真实素材（账本截图、真实市场图）
const path = require('node:path');
const fs = require('node:fs');
const pptxgen = require('pptxgenjs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'demo', 'ConfirmFirst-deck.pptx');
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const NAVY = '0B1020', PANEL = '141A28', TEXT = 'E8ECF5', MUTED = '8B93A7';
const ACCENT = '4F8CFF', RED = 'FF7A7A', GREEN = '5EE2A0';

const pptx = new pptxgen();
pptx.layout = 'LAYOUT_16x9';
pptx.author = 'YG';
pptx.title = 'Confirm First — Reactive Omni Buildathon';

const notes = [];
const TOTAL = 8;
const footer = (s, n) => {
  s.addText(`${n} / ${TOTAL}`, { x: 8.9, y: 5.12, w: 0.9, h: 0.3, fontSize: 9, color: MUTED, align: 'right', margin: 0 });
  s.addText('CONFIRM FIRST', { x: 0.6, y: 5.12, w: 3, h: 0.3, fontSize: 8.5, color: MUTED, charSpacing: 2, margin: 0 });
};
const title = (s, t) => s.addText(t, { x: 0.6, y: 0.4, w: 8.9, h: 0.8, fontSize: 32, bold: true, color: TEXT, fontFace: 'Georgia', margin: 0 });

// 1 ─ 封面
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.14, h: 5.63, fill: { color: ACCENT } });
  s.addText('CONFIRM FIRST', { x: 0.9, y: 1.45, w: 8, h: 0.4, fontSize: 13, color: ACCENT, charSpacing: 4, bold: true, margin: 0 });
  s.addText('Your automation fires\non every signal.', { x: 0.9, y: 1.95, w: 8.4, h: 1.5, fontSize: 38, bold: true, color: TEXT, fontFace: 'Georgia', margin: 0, lineSpacing: 46 });
  s.addText('This one asks: will it last?', { x: 0.9, y: 3.5, w: 8.4, h: 0.6, fontSize: 24, color: GREEN, fontFace: 'Georgia', italic: true, margin: 0 });
  s.addText('Reactive Omni Buildathon · Track 2 · Set It and Forget It', { x: 0.9, y: 4.55, w: 8, h: 0.4, fontSize: 11.5, color: MUTED, margin: 0 });
  notes.push('Most automations fail the same way: they fire on a signal that is already gone. Confirm First waits for the signal to prove itself, and keeps a ledger of everything it refused to do.');
}

// 2 ─ 主网：96% 活不过一个块
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  title(s, '96% of real opportunities die in one block');
  s.addText('74.5 hours of Base mainnet · 297,000 Uniswap V3 events · priced after fees and slippage', { x: 0.6, y: 1.2, w: 8.8, h: 0.4, fontSize: 11.5, color: MUTED, margin: 0 });
  s.addText('122', { x: 0.6, y: 1.75, w: 2.4, h: 1.2, fontSize: 66, bold: true, color: ACCENT, fontFace: 'Consolas', margin: 0 });
  s.addText('truly profitable opportunities\nat $1,000 size', { x: 0.62, y: 2.95, w: 2.6, h: 0.8, fontSize: 11, color: MUTED, margin: 0, lineSpacing: 16 });
  const rows = [['survives 1 block', '12%', TEXT], ['survives 2 blocks', '4%', TEXT], ['survives 3 blocks', '0%', RED]];
  rows.forEach(([k, v, c], i) => {
    const y = 1.95 + i * 0.9;
    s.addShape(pptx.ShapeType.roundRect, { x: 4.2, y, w: 5.0, h: 0.74, fill: { color: PANEL }, line: { color: '222B3D', width: 1 }, rectRadius: 0.08 });
    s.addText(k, { x: 4.42, y: y + 0.05, w: 3.2, h: 0.64, fontSize: 13.5, color: TEXT, margin: 0, valign: 'middle' });
    s.addText(v, { x: 7.7, y: y + 0.05, w: 1.3, h: 0.64, fontSize: 21, bold: true, color: c, fontFace: 'Consolas', align: 'right', margin: 0, valign: 'middle' });
  });
  s.addText('Median lifetime: 0 ms — the window closes before the next block exists.', { x: 4.22, y: 4.72, w: 5.2, h: 0.4, fontSize: 11.5, color: ACCENT, italic: true, margin: 0 });
  footer(s, 2);
  notes.push('We rebuilt every opportunity from real chain data: one hundred twenty-two of them at a thousand dollar size. Ninety-six percent vanish inside a single block. The median lifetime is zero milliseconds.');
}

// 3 ─ 迟到的代价
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  title(s, 'What waiting costs you');
  s.addText('The same 122 opportunities, replayed with a delay before acting.', { x: 0.6, y: 1.2, w: 8, h: 0.4, fontSize: 11.5, color: MUTED, margin: 0 });
  const data = [['0', 80], ['1', 66], ['2', 52], ['3', 50], ['5', 52], ['10', 48], ['20', 37]];
  const baseY = 4.35, maxH = 2.0;
  data.forEach(([d, v], i) => {
    const x = 0.85 + i * 1.18, h = (v / 100) * maxH;
    s.addShape(pptx.ShapeType.rect, { x, y: baseY - h, w: 0.78, h, fill: { color: v >= 66 ? ACCENT : v >= 50 ? '3A6FD0' : '2C4F91' } });
    s.addText(`${v}%`, { x: x - 0.12, y: baseY - h - 0.36, w: 1.02, h: 0.3, fontSize: 11, color: TEXT, align: 'center', fontFace: 'Consolas', margin: 0 });
    s.addText(d, { x: x - 0.12, y: baseY + 0.05, w: 1.02, h: 0.3, fontSize: 10.5, color: MUTED, align: 'center', margin: 0 });
  });
  s.addText('blocks of delay before acting', { x: 0.85, y: 4.85, w: 4, h: 0.3, fontSize: 9.5, color: MUTED, margin: 0 });
  s.addText('On Base a block is 0.2 s.\nWait two seconds and the\nmedian trade is already\nunprofitable.', { x: 8.35, y: 2.55, w: 1.35, h: 1.5, fontSize: 10.5, color: TEXT, margin: 0, lineSpacing: 15 });
  footer(s, 3);
  notes.push('Here is the price of being late. No delay: eighty percent still profitable. One block: sixty-six. Twenty blocks: thirty-seven. On Base a block is a fifth of a second, so waiting two seconds already kills the median trade.');
}

// 4 ─ 三步流程
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  title(s, 'Confirm before you act');
  const steps = [
    ['Condition appears', 'Gap crosses your floor.\nA candidate opens.\nNothing is executed.', ACCENT],
    ['It must persist', 'Still true after N blocks?\nKeep waiting.\nFalls back? Expired.', 'B98900'],
    ['Then act once', 'Survived N blocks.\nOne callback.\nOne execution.', GREEN],
  ];
  steps.forEach(([h, d, c], i) => {
    const x = 0.7 + i * 3.0;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.7, w: 2.7, h: 2.4, fill: { color: PANEL }, line: { color: '222B3D', width: 1 }, rectRadius: 0.1 });
    s.addShape(pptx.ShapeType.ellipse, { x: x + 0.22, y: 1.9, w: 0.42, h: 0.42, fill: { color: c } });
    s.addText(String(i + 1), { x: x + 0.22, y: 1.94, w: 0.42, h: 0.34, fontSize: 13, bold: true, color: NAVY, align: 'center', margin: 0 });
    s.addText(h, { x: x + 0.74, y: 1.94, w: 1.85, h: 0.36, fontSize: 13, bold: true, color: TEXT, margin: 0 });
    s.addText(d, { x: x + 0.22, y: 2.55, w: 2.3, h: 1.3, fontSize: 11, color: MUTED, margin: 0, lineSpacing: 17 });
    if (i < 2) s.addText('→', { x: x + 2.72, y: 2.55, w: 0.3, h: 0.4, fontSize: 19, color: ACCENT, margin: 0 });
  });
  s.addText('Three counters live on-chain: candidates opened, fake signals rejected, actions executed.', { x: 0.7, y: 4.45, w: 8.6, h: 0.4, fontSize: 11.5, color: TEXT, italic: true, margin: 0 });
  footer(s, 4);
  notes.push('The flow has three steps. A condition appears and opens a candidate; nothing is executed. It must survive N blocks. If it dies we call it a fake signal and spend nothing. Only then do we fire, once.');
}

// 5 ─ 账本截图
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  title(s, 'The ledger writes itself');
  const img = path.join(ROOT, 'data', 'guard-ledger.png');
  if (fs.existsSync(img)) {
    s.addImage({ path: img, x: 0.6, y: 1.25, w: 6.2, h: 3.5 });
  }
  s.addText('16', { x: 7.15, y: 1.5, w: 1.4, h: 0.7, fontSize: 34, bold: true, color: TEXT, fontFace: 'Consolas', margin: 0 });
  s.addText('signals found', { x: 7.15, y: 2.15, w: 2.2, h: 0.3, fontSize: 10, color: MUTED, margin: 0 });
  s.addText('6', { x: 7.15, y: 2.6, w: 1.4, h: 0.7, fontSize: 34, bold: true, color: RED, fontFace: 'Consolas', margin: 0 });
  s.addText('fake signals blocked', { x: 7.15, y: 3.25, w: 2.3, h: 0.3, fontSize: 10, color: MUTED, margin: 0 });
  s.addText('10', { x: 7.15, y: 3.7, w: 1.4, h: 0.7, fontSize: 34, bold: true, color: GREEN, fontFace: 'Consolas', margin: 0 });
  s.addText('actions executed', { x: 7.15, y: 4.35, w: 2.3, h: 0.3, fontSize: 10, color: MUTED, margin: 0 });
  footer(s, 5);
  notes.push('Everything is on-chain and auditable. The ledger reads sixteen candidates, six rejected as fake signals, ten executed. Three transactions prove the full loop: source swap, reactive transaction, callback.');
}

// 6 ─ 真实市场
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  title(s, 'And it already runs on a live pool');
  const img = path.join(ROOT, 'demo', 'real-market.png');
  if (fs.existsSync(img)) s.addImage({ path: img, x: 0.55, y: 1.35, w: 8.9, h: 4.06 });
  s.addText('Two live Uniswap V3 pools on Sepolia · 24 hours · median gap 18 bps, peaks to 769 bps', { x: 0.6, y: 1.05, w: 8.8, h: 0.3, fontSize: 11, color: MUTED, margin: 0 });
  footer(s, 6);
  notes.push('This is not a mock. Two live Uniswap V3 pools on Sepolia, twenty-four hours of it. The median gap is eighteen basis points and it sits there for hours, because the thin pool lags. Compare that with a deep market, where the same kind of gap lasts zero milliseconds.');
}

// 7 ─ 设一次忘掉
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  title(s, 'Set it once. Then forget it.');
  const cols = [
    ['You set', 'Fee floor, in bps\nConfirmation blocks\n\nNo contract work.\nNo server to keep alive.'],
    ['It does', 'Watches every swap\nRejects transient noise\nActs only when proven\nWrites its own ledger'],
  ];
  cols.forEach(([h, d], i) => {
    const x = 0.7 + i * 4.3;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.55, w: 3.9, h: 2.45, fill: { color: PANEL }, line: { color: '222B3D', width: 1 }, rectRadius: 0.1 });
    s.addText(h, { x: x + 0.3, y: 1.75, w: 3.3, h: 0.36, fontSize: 14, bold: true, color: ACCENT, margin: 0 });
    s.addText(d, { x: x + 0.3, y: 2.25, w: 3.3, h: 1.6, fontSize: 11.5, color: TEXT, margin: 0, lineSpacing: 19 });
  });
  s.addText('And the window is not a guess: it is read off the delay curve.', { x: 0.7, y: 4.35, w: 8.6, h: 0.4, fontSize: 11.5, color: MUTED, italic: true, margin: 0 });
  footer(s, 7);
  notes.push('You set it once: a fee floor and a confirmation window, then you forget it. It watches, rejects the noise, and keeps a public ledger. And the window comes straight from the delay curve, not from a feeling.');
}

// 8 ─ 收尾
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.14, h: 5.63, fill: { color: GREEN } });
  s.addText('Most automations lose money\non trades they should never\nhave made.', { x: 0.9, y: 1.35, w: 8.4, h: 1.7, fontSize: 28, bold: true, color: TEXT, fontFace: 'Georgia', margin: 0, lineSpacing: 40 });
  s.addText('Confirm First makes that call on-chain, before the money moves.', { x: 0.9, y: 3.2, w: 8.2, h: 0.5, fontSize: 15, color: GREEN, italic: true, margin: 0 });
  s.addText(`WindowGuardV3  0x079b0f08…  ·  Lasna + Sepolia  ·  repo & deck in submission`, { x: 0.9, y: 4.45, w: 8.2, h: 0.35, fontSize: 10.5, color: MUTED, fontFace: 'Consolas', margin: 0 });
  notes.push('Most automations do not lose money on bad strategy. They lose it on trades they should never have made. Confirm First makes that call on-chain, before the money moves.');
}

pptx.writeFile({ fileName: OUT }).then(() => {
  console.log('已生成', OUT);
  const words = notes.join(' ').split(/\s+/).length;
  console.log(`脚本词数 ${words}（约 ${Math.round((words / 145) * 60)} 秒）`);
});
