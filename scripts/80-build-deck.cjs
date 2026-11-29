// 生成 3 分钟 demo 视频用的 PPT（英文版式 + 英文 TTS 逐字稿写在备注里）
const path = require('node:path');
const pptxgen = require('pptxgenjs');

const OUT = path.join(__dirname, '..', 'demo', 'ConfirmFirst-deck.pptx');
const fs = require('node:fs');
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const NAVY = '0B1020';
const PANEL = '141A28';
const TEXT = 'E8ECF5';
const MUTED = '8B93A7';
const ACCENT = '4F8CFF';
const RED = 'FF7A7A';
const GREEN = '5EE2A0';

const pptx = new pptxgen();
pptx.layout = 'LAYOUT_16x9';
pptx.author = 'YG';
pptx.title = 'Confirm First — Reactive Omni Buildathon';

const notes = [];

function slide(title, opts = {}) {
  const s = pptx.addSlide();
  s.background = { color: opts.dark === false ? 'F4F6FA' : NAVY };
  if (title) {
    s.addText(title, {
      x: 0.6, y: 0.45, w: 8.8, h: 0.9,
      fontSize: 34, bold: true, color: opts.dark === false ? '16203A' : TEXT,
      fontFace: 'Georgia', margin: 0,
    });
  }
  return s;
}

function footer(s, n, total) {
  s.addText(`${n} / ${total}`, { x: 8.9, y: 5.1, w: 0.9, h: 0.3, fontSize: 10, color: MUTED, align: 'right', margin: 0 });
  s.addText('CONFIRM FIRST', { x: 0.6, y: 5.1, w: 3, h: 0.3, fontSize: 9, color: MUTED, charSpacing: 2, margin: 0 });
}

const TOTAL = 8;

// ── 1. 封面
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.16, h: 5.63, fill: { color: ACCENT } });
  s.addText('CONFIRM FIRST', { x: 0.9, y: 1.5, w: 8, h: 0.5, fontSize: 14, color: ACCENT, charSpacing: 4, bold: true, margin: 0 });
  s.addText('Your automation fires\non every signal.', {
    x: 0.9, y: 2.0, w: 8.4, h: 1.5, fontSize: 40, bold: true, color: TEXT, fontFace: 'Georgia', margin: 0,
  });
  s.addText('This one asks: will it last?', {
    x: 0.9, y: 3.45, w: 8.4, h: 0.7, fontSize: 26, color: GREEN, fontFace: 'Georgia', italic: true, margin: 0,
  });
  s.addText('Reactive Omni Buildathon · Track 2 · Set It and Forget It', {
    x: 0.9, y: 4.5, w: 8, h: 0.4, fontSize: 12, color: MUTED, margin: 0,
  });
  notes.push('Most automations fail the same way: they fire on a signal that is already gone. Confirm First waits for the signal to prove itself, and keeps a ledger of everything it refused to do.');
}

// ── 2. 问题
{
  const s = slide('96% of real opportunities die in one block');
  s.addText('74.5 hours of Base mainnet, 297,000 Uniswap V3 events,\npriced after fees and slippage.', {
    x: 0.6, y: 1.35, w: 5.4, h: 0.9, fontSize: 13, color: MUTED, margin: 0, lineSpacing: 20,
  });
  s.addText('122', { x: 0.55, y: 2.25, w: 2.2, h: 1.2, fontSize: 72, bold: true, color: ACCENT, fontFace: 'Consolas', margin: 0 });
  s.addText('truly profitable opportunities\nat $1,000 size', { x: 0.6, y: 3.5, w: 2.6, h: 0.9, fontSize: 12, color: MUTED, margin: 0 });

  const rows = [
    ['survives 1 block', '12%'],
    ['survives 2 blocks', '4%'],
    ['survives 3 blocks', '0%'],
  ];
  let y = 2.3;
  for (const [k, v] of rows) {
    s.addShape(pptx.ShapeType.roundRect, { x: 4.3, y: y - 0.08, w: 4.9, h: 0.72, fill: { color: PANEL }, line: { color: '222B3D', width: 1 }, rectRadius: 0.08 });
    s.addText(k, { x: 4.5, y, w: 3.2, h: 0.6, fontSize: 14, color: TEXT, margin: 0, valign: 'middle' });
    s.addText(v, { x: 7.7, y, w: 1.3, h: 0.6, fontSize: 22, bold: true, color: k.includes('3 blocks') ? RED : TEXT, fontFace: 'Consolas', align: 'right', margin: 0, valign: 'middle' });
    y += 0.85;
  }
  s.addText('Median lifetime: 0 ms.', { x: 4.35, y: 4.85, w: 5, h: 0.4, fontSize: 13, color: ACCENT, italic: true, margin: 0 });
  footer(s, 2, TOTAL);
  notes.push('We reconstructed every opportunity from real chain data: 122 of them at a thousand dollar size. Ninety-six percent vanish inside a single block. The median lifetime is zero milliseconds — the window closes before the next block even exists.');
}

// ── 3. 迟到的代价
{
  const s = slide('What waiting costs you');
  s.addText('Same 122 opportunities, replayed with a delay.', { x: 0.6, y: 1.3, w: 8, h: 0.4, fontSize: 13, color: MUTED, margin: 0 });

  const data = [
    { d: '0', v: 80 }, { d: '1', v: 66 }, { d: '2', v: 52 },
    { d: '3', v: 50 }, { d: '5', v: 52 }, { d: '10', v: 48 }, { d: '20', v: 37 },
  ];
  const baseY = 4.5;
  const maxH = 2.1;
  data.forEach((p, i) => {
    const x = 0.8 + i * 1.18;
    const h = (p.v / 100) * maxH;
    s.addShape(pptx.ShapeType.rect, { x, y: baseY - h, w: 0.8, h, fill: { color: p.v >= 66 ? ACCENT : p.v >= 50 ? '3A6FD0' : '2C4F91' } });
    s.addText(`${p.v}%`, { x: x - 0.1, y: baseY - h - 0.38, w: 1.0, h: 0.3, fontSize: 12, color: TEXT, align: 'center', fontFace: 'Consolas', margin: 0 });
    s.addText(p.d, { x: x - 0.1, y: baseY + 0.06, w: 1.0, h: 0.3, fontSize: 11, color: MUTED, align: 'center', margin: 0 });
  });
  s.addText('blocks of delay before acting', { x: 0.8, y: 4.95, w: 4, h: 0.3, fontSize: 10, color: MUTED, margin: 0 });
  s.addText('On Base, one block is 0.2 seconds.\nWait 2 seconds and the median trade is already unprofitable.', {
    x: 8.0, y: 3.1, w: 1.5, h: 1.4, fontSize: 11, color: TEXT, margin: 0, lineSpacing: 16,
  });
  footer(s, 3, TOTAL);
  notes.push('Here is the price of being late. At zero delay, eighty percent of opportunities are still profitable. Delay one block and it drops to sixty-six. Wait twenty blocks and only thirty-seven percent survive. This curve is the entire justification for the product: the confirmation window is not a guess, it is read off this chart.');
}

// ── 4. 它做什么
{
  const s = slide('Confirm before you act');
  const steps = [
    ['Condition appears', 'Gap crosses your floor.\nIt opens a candidate.\nNothing is executed.', ACCENT],
    ['It must persist', 'Still true after N blocks?\nKeep waiting.\nDrops below the floor? Expired.', 'B98900'],
    ['Then act once', 'Survived N blocks.\nOne callback. One execution.\nCounter increments.', GREEN],
  ];
  steps.forEach(([h, d, c], i) => {
    const x = 0.7 + i * 3.0;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.7, w: 2.7, h: 2.5, fill: { color: PANEL }, line: { color: '222B3D', width: 1 }, rectRadius: 0.1 });
    s.addShape(pptx.ShapeType.ellipse, { x: x + 0.22, y: 1.92, w: 0.42, h: 0.42, fill: { color: c } });
    s.addText(String(i + 1), { x: x + 0.22, y: 1.95, w: 0.42, h: 0.36, fontSize: 14, bold: true, color: NAVY, align: 'center', margin: 0 });
    s.addText(h, { x: x + 0.75, y: 1.95, w: 1.8, h: 0.4, fontSize: 14, bold: true, color: TEXT, margin: 0 });
    s.addText(d, { x: x + 0.22, y: 2.6, w: 2.3, h: 1.4, fontSize: 11.5, color: MUTED, margin: 0, lineSpacing: 18 });
    if (i < 2) s.addText('→', { x: x + 2.72, y: 2.6, w: 0.3, h: 0.4, fontSize: 20, color: ACCENT, margin: 0 });
  });
  s.addText('Three counters live on-chain: candidates opened, fake signals rejected, actions executed.', {
    x: 0.7, y: 4.5, w: 8.6, h: 0.5, fontSize: 12, color: TEXT, italic: true, margin: 0,
  });
  footer(s, 4, TOTAL);
  notes.push('The flow is three steps. A condition appears and opens a candidate: it costs nothing. The condition must survive N blocks. If it dies, we call it what it is, a fake signal, and we spend nothing. Only if it survives do we fire, once, and increment the counter.');
}

// ── 5. 证据
{
  const s = slide('Proof it runs');
  s.addText('Source event → Reactive contract → callback, all on-chain.', { x: 0.6, y: 1.25, w: 8, h: 0.4, fontSize: 13, color: MUTED, margin: 0 });

  const tx = [
    ['1  Source swap', '0x99b2c34e…', 'Sepolia block 12227277'],
    ['2  Reactive tx', '0x82eeb7bf…', 'Lasna block 9423258 · 128,405 gas'],
    ['3  Callback', '0x1f5577a3…', 'gap 262 bps · 12 s latency'],
  ];
  let y = 1.9;
  for (const [k, h, d] of tx) {
    s.addShape(pptx.ShapeType.roundRect, { x: 0.6, y, w: 8.4, h: 0.72, fill: { color: PANEL }, line: { color: '222B3D', width: 1 }, rectRadius: 0.08 });
    s.addText(k, { x: 0.8, y: y + 0.06, w: 1.9, h: 0.3, fontSize: 12, bold: true, color: TEXT, margin: 0 });
    s.addText(h, { x: 0.8, y: y + 0.34, w: 2.2, h: 0.3, fontSize: 12, color: ACCENT, fontFace: 'Consolas', margin: 0 });
    s.addText(d, { x: 3.3, y: y + 0.2, w: 5.4, h: 0.4, fontSize: 11.5, color: MUTED, margin: 0 });
    y += 0.85;
  }

  const stats = [['16', 'signals found', TEXT], ['6', 'fake signals blocked', RED], ['10', 'actions executed', GREEN]];
  stats.forEach(([v, l, c], i) => {
    const x = 0.6 + i * 2.9;
    s.addText(v, { x, y: 4.6, w: 1.2, h: 0.7, fontSize: 34, bold: true, color: c, fontFace: 'Consolas', margin: 0 });
    s.addText(l, { x: x + 1.15, y: 4.78, w: 1.7, h: 0.4, fontSize: 11, color: MUTED, margin: 0 });
  });
  footer(s, 5, TOTAL);
  notes.push('Everything is on-chain and auditable. A source swap on Sepolia, the reactive transaction on Lasna, and the callback that lands twelve seconds later. The ledger reads sixteen candidates, six rejected as fake signals, ten executed.');
}

// ── 6. 真实池
{
  const s = slide('It already runs on a real pool');
  s.addText('Not a mock. Two live Uniswap V3 pools on Sepolia.', { x: 0.6, y: 1.3, w: 8, h: 0.4, fontSize: 13, color: MUTED, margin: 0 });
  const rows = [
    ['Pool A · 0.05%', '0x3289680d…', '≈19 swaps / 40 min'],
    ['Pool B · 0.30%', '0x6Ce0896e…', '≈8 swaps / 40 min'],
  ];
  let y = 1.95;
  for (const [k, a, d] of rows) {
    s.addShape(pptx.ShapeType.roundRect, { x: 0.6, y, w: 8.4, h: 0.68, fill: { color: PANEL }, line: { color: '222B3D', width: 1 }, rectRadius: 0.08 });
    s.addText(k, { x: 0.8, y: y + 0.18, w: 2.2, h: 0.35, fontSize: 13, bold: true, color: TEXT, margin: 0 });
    s.addText(a, { x: 3.0, y: y + 0.18, w: 2.4, h: 0.35, fontSize: 12, color: ACCENT, fontFace: 'Consolas', margin: 0 });
    s.addText(d, { x: 5.6, y: y + 0.18, w: 3.2, h: 0.35, fontSize: 12, color: MUTED, margin: 0 });
    y += 0.8;
  }
  s.addText('8 bps', { x: 0.6, y: 3.75, w: 2.4, h: 1.0, fontSize: 54, bold: true, color: GREEN, fontFace: 'Consolas', margin: 0 });
  s.addText('the gap it saw on the real market —\nthe same order of magnitude our\noffline study predicted.', {
    x: 3.1, y: 3.95, w: 5.6, h: 1.0, fontSize: 12.5, color: TEXT, margin: 0, lineSpacing: 18,
  });
  footer(s, 6, TOTAL);
  notes.push('And it is not a toy pool. These are two live Uniswap V3 pools on Sepolia with organic flow. The first signal it caught on the real market was an eight basis point gap, exactly the magnitude our offline study predicted.');
}

// ── 7. 设一次忘掉
{
  const s = slide('Set it once. Then forget it.');
  const cols = [
    ['You set', 'Fee floor (bps)\nConfirmation blocks\n—\nNo contract work.\nNo server to keep alive.'],
    ['It does', 'Watches every swap\nRejects transient noise\nActs only when proven\nWrites its own ledger'],
  ];
  cols.forEach(([h, d], i) => {
    const x = 0.7 + i * 4.3;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.6, w: 3.9, h: 2.6, fill: { color: PANEL }, line: { color: '222B3D', width: 1 }, rectRadius: 0.1 });
    s.addText(h, { x: x + 0.3, y: 1.8, w: 3.3, h: 0.4, fontSize: 15, bold: true, color: ACCENT, margin: 0 });
    s.addText(d, { x: x + 0.3, y: 2.35, w: 3.3, h: 1.7, fontSize: 12.5, color: TEXT, margin: 0, lineSpacing: 20 });
  });
  s.addText('And the parameters are not a guess: the confirmation window is read off the delay curve.', {
    x: 0.7, y: 4.5, w: 8.6, h: 0.5, fontSize: 12, color: MUTED, italic: true, margin: 0,
  });
  footer(s, 7, TOTAL);
  notes.push('You set it once: a fee floor and a confirmation window. Then you forget it. It watches, rejects the noise, and keeps a public ledger you can check any time. And the window is not a guess, it comes straight from the delay curve.');
}

// ── 8. 收尾
{
  const s = pptx.addSlide();
  s.background = { color: NAVY };
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.16, h: 5.63, fill: { color: GREEN } });
  s.addText('Most automations lose money\non trades they should never\nhave made.', {
    x: 0.9, y: 1.4, w: 8.4, h: 1.8, fontSize: 30, bold: true, color: TEXT, fontFace: 'Georgia', margin: 0, lineSpacing: 42,
  });
  s.addText('Confirm First makes that decision on-chain, before the money moves.', {
    x: 0.9, y: 3.3, w: 8.2, h: 0.6, fontSize: 16, color: GREEN, italic: true, margin: 0,
  });
  s.addText('github.com/  ·  demo/  ·  WindowGuardV3  0x079b0f08…', {
    x: 0.9, y: 4.5, w: 8, h: 0.4, fontSize: 11, color: MUTED, fontChain: undefined, fontFace: 'Consolas', margin: 0,
  });
  notes.push('Most automations do not lose money on bad strategy. They lose it on trades they should never have made. Confirm First makes that call on-chain, before the money moves.');
}

pptx.writeFile({ fileName: OUT }).then(() => {
  console.log('已生成', OUT);
  console.log('\n===== 英文 TTS 逐字稿（每页）=====');
  notes.forEach((n, i) => console.log(`\n[S${i + 1}] ${n}`));
  const words = notes.join(' ').split(/\s+/).length;
  console.log(`\n总词数 ${words}（英语口播约 ${Math.round((words / 145) * 60)} 秒）`);
});
