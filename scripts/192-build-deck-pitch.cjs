// 路演 Deck（英文，白色极简，12 页）— v3：配合 9 段短台词，文字压短、字号保持可读
// 用法：node scripts/192-build-deck-pitch.cjs
const path = require('node:path');
const fs = require('node:fs');
const PptxGenJS = require('pptxgenjs');

const ROOT = path.resolve(__dirname, '..');
const EV = JSON.parse(fs.readFileSync(path.join(ROOT, 'demo', 'evidence.json'), 'utf8'));
const triple = EV.callbacks.find((c) => c.sourceTx && c.callbackTx) || {};
const sw = EV.strategySwitch || [];

const C = {
  ink: '0E1726', body: '2F3B4D', mute: '5F6B7C', hair: 'DCE3ED',
  blue: '2563EB', teal: '0F766E', amber: 'A15C09', red: 'B3391B', white: 'FFFFFF',
};
const F = { serif: 'Georgia', mono: 'Consolas', sans: 'Segoe UI' };
const T = { kicker: 16, claim: 40, note: 21, row: 19, monoRow: 18, big: 64, bigLabel: 16, foot: 13 };

const pptx = new PptxGenJS();
pptx.defineLayout({ name: 'WIDE', width: 13.333, height: 7.5 });
pptx.layout = 'WIDE';
pptx.author = 'Confirm First';

const W = 13.333;
const M = 0.85;
const slideBase = () => { const s = pptx.addSlide(); s.background = { color: C.white }; return s; };
const hair = (s, y) => s.addShape(pptx.ShapeType.rect, { x: M, y, w: W - 2 * M, h: 0.01, fill: { color: C.hair }, line: { color: C.hair, width: 0.3 } });

function head(s, kicker, claim, note, o = {}) {
  s.addText('confirm first  ·  ' + kicker, { x: M, y: 0.5, w: 11, h: 0.4, fontFace: F.mono, fontSize: T.kicker, color: C.blue, charSpacing: 1.5 });
  s.addText(claim, { x: M, y: 0.95, w: o.claimW || W - 2 * M, h: 1.55, fontFace: F.serif, fontSize: o.claimSize || T.claim, color: C.ink, lineSpacingMultiple: 1.02 });
  if (note) s.addText(note, { x: M, y: 2.6, w: o.noteW || 11.3, h: 1.15, fontFace: F.sans, fontSize: T.note, color: C.body, lineSpacingMultiple: 1.25 });
}
function foot(s, n, tag) {
  hair(s, 6.72);
  s.addText('Confirm First', { x: M, y: 6.85, w: 4, h: 0.4, fontFace: F.mono, fontSize: T.foot, color: C.mute });
  if (tag) s.addText(tag, { x: 4.6, y: 6.85, w: 5.4, h: 0.4, fontFace: F.mono, fontSize: T.foot, color: tag.startsWith('REAL') ? C.teal : C.amber, align: 'center' });
  s.addText(String(n), { x: W - M - 0.7, y: 6.85, w: 0.7, h: 0.4, fontFace: F.mono, fontSize: T.foot, color: C.mute, align: 'right' });
}
const notes = (s, t) => s.addNotes(t);
function rows(s, list, y0, gap, kw = 3.6, ls = T.monoRow, rs = T.row) {
  list.forEach((r, i) => {
    const y = y0 + i * gap;
    s.addText(r[0], { x: M, y, w: kw, h: 0.5, fontFace: F.mono, fontSize: ls, color: C.body });
    s.addText(r[1], { x: M + kw + 0.2, y, w: 11.2 - kw, h: 0.5, fontFace: F.sans, fontSize: rs, color: C.ink });
  });
}
function bigNum(s, num, label, color) {
  s.addText(num, { x: 8.05, y: 1.35, w: 4.4, h: 1.35, fontFace: F.mono, fontSize: T.big, bold: true, color: color || C.teal, align: 'right' });
  s.addText(label, { x: 7.7, y: 2.72, w: 4.75, h: 0.45, fontFace: F.mono, fontSize: T.bigLabel, color: C.mute, align: 'right' });
}

// 1 Title
{
  const s = slideBase();
  s.addText('confirm first', { x: M, y: 1.25, w: 8, h: 0.4, fontFace: F.mono, fontSize: 16, color: C.blue, charSpacing: 3 });
  s.addText('Set two numbers, then forget it.', { x: M, y: 1.85, w: 11.6, h: 1.9, fontFace: F.serif, fontSize: 56, color: C.ink, lineSpacingMultiple: 1.02 });
  s.addText('A guard that acts only after the signal confirms itself holds.', { x: M, y: 4.0, w: 10.4, h: 0.8, fontFace: F.sans, fontSize: 22, color: C.body });
  s.addText('github.com/lejunlei/confirm-first', { x: M, y: 5.2, w: 9, h: 0.45, fontFace: F.mono, fontSize: 16, color: C.blue });
  foot(s, 1);
  notes(s, 'Say the promise, not the architecture. Everything after this is evidence for this one sentence.');
}

// 2 Problem
{
  const s = slideBase();
  head(s, '01  the problem', '3:00 AM. Your bot fires at a gap that is already gone.',
    'Two pools on the same pair disagree for a block. You send the trade, it lands after the gap closes, and you paid gas for nothing.', { noteW: 7.4 });
  s.addText('restart  ·  top up  ·  watch', { x: M, y: 4.4, w: 6.4, h: 0.5, fontFace: F.mono, fontSize: 18, color: C.mute });
  bigNum(s, '88%', 'gone before the second block', C.red);
  foot(s, 2);
  notes(s, 'A real night, a real waste of gas. Do not explain the mechanism yet.');
}

// 3 Measurement
{
  const s = slideBase();
  head(s, '02  the measurement', 'Eighty-eight percent were gone before the second block.',
    '74.5 hours of Base mainnet, 297,000 events, priced after both fees and slippage.', { noteW: 7.4, claimW: 7.4 });
  rows(s, [['survives 1 block', '12%'], ['survives 2 blocks', '4%'], ['survives 3 blocks', '0%']], 3.95, 0.62, 4.2, 19, 22);
  bigNum(s, '122', 'real opportunities', C.blue);
  foot(s, 3, 'REAL — measured on Base mainnet');
  notes(s, 'Method before number. Then the decay: 12, 4, 0.');
}

// 4 Mechanism
{
  const s = slideBase();
  head(s, '03  the mechanism', 'Confirm first, then act once.',
    'Nothing executes on first sight. It has to survive N blocks, then one callback fires once.');
  rows(s, [['block 0', 'candidate recorded, nothing spent'], ['blocks 1…N', 'still above the floor, keep waiting'], ['block N+1', 'one callback, one round trip']], 4.15, 0.68, 2.6);
  foot(s, 4);
  notes(s, 'Three beats only. This is the only slide with mechanics.');
}

// 5 Set it and forget it
{
  const s = slideBase();
  head(s, '04  set it and forget it', 'That wait is why you can leave it alone.',
    'There is no process to keep alive, no gas to top up, no books to check.');
  rows(s, [['no process', 'the rule is a subscription the network runs'], ['no gas', 'the guard refuels from its own balance'], ['no books', 'every candidate and refusal sits on chain']], 4.15, 0.7, 2.7, 19, 19);
  s.addText('Nothing on your side can quietly break.', { x: M, y: 6.15, w: 11.4, h: 0.5, fontFace: F.serif, italic: true, fontSize: 19, color: C.body });
  foot(s, 5);
  notes(s, 'This answers the track question. Say the three "no"s and stop.');
}

// 6 Ran unattended
{
  const s = slideBase();
  head(s, '05  it ran without you', 'Stopping does not mean losing.',
    'Thirty fires last night with nobody watching. Forgetting it is not the same as losing it.', { noteW: 7.4 });
  bigNum(s, '30', 'fires, unattended', C.teal);
  foot(s, 6, 'REAL — on-chain counters');
  notes(s, 'The proof of "forget it" is that it kept working while nobody watched.');
}

// 7 Slot
{
  const s = slideBase();
  head(s, '06  the slot', 'The action is a separate contract.',
    'Point the guard elsewhere and the same rule drives another action.', { noteW: 7.4 });
  rows(s, [['Atomic rebalance', 'two-leg round trip, no directional bet'], ['Profit sweep', 'moves anything above a watermark to treasury'], ['Circuit breaker', 'trips a downstream pause switch, then disarms']], 3.95, 0.66, 4.0, 19, 19);
  bigNum(s, '1 tx', 'to change the strategy', C.blue);
  foot(s, 7, 'REAL — two switch transactions on Lasna');
  notes(s, 'The guard is a rule; the action is a plug. We switched it twice on chain.');
}

// 8 Money fenced
{
  const s = slideBase();
  head(s, '07  money, fenced', 'Money leaving is checked on its own.',
    'Below break-even the whole trade reverts. Withdrawals are capped per transaction and per window.');
  rows(s, [['break-even', 'whole trade reverts'], ['withdrawals', '2 USDC per tx, 5 per window'], ['any rule broken', 'all outflows freeze']], 4.2, 0.66, 3.4, 19, 19);
  foot(s, 8);
  notes(s, 'The checks are why you can walk away, not a feature list.');
}

// 9 Proof: triple
{
  const s = slideBase();
  head(s, '08  proof it runs', 'One swap, one callback, one block later.',
    'A real swap on Sepolia triggered the guard on Lasna; the callback landed in the next block.', { claimSize: 36 });
  const r = [
    ['source', 'Sepolia ' + triple.originBlock, (triple.sourceTx || '').slice(0, 16) + '…'],
    ['reactive', 'Lasna ' + triple.lasnaBlock, (triple.reactiveTx || '').slice(0, 16) + '…'],
    ['callback', 'Sepolia ' + triple.callbackBlock, (triple.callbackTx || '').slice(0, 16) + '…'],
  ];
  r.forEach((x, i) => {
    const y = 4.0 + i * 0.66;
    s.addText(x[0], { x: M, y, w: 2.0, h: 0.5, fontFace: F.mono, fontSize: 18, color: C.blue });
    s.addText(x[1], { x: M + 2.1, y, w: 2.9, h: 0.5, fontFace: F.mono, fontSize: 18, color: C.mute });
    s.addText(x[2], { x: M + 5.2, y, w: 7, h: 0.5, fontFace: F.mono, fontSize: 18, color: C.ink });
  });
  s.addText('gas ' + (triple.callbackGas || 0).toLocaleString() + '  ·  gap ' + (triple.gapBps || 0) + ' bps  ·  delay 1 block', { x: M, y: 6.0, w: 11, h: 0.45, fontFace: F.mono, fontSize: 16, color: C.body });
  foot(s, 9, 'REAL — clickable transactions');
  notes(s, 'Open both explorers. Point at source, then callback. One block.');
}

// 10 Ledger
{
  const s = slideBase();
  head(s, '09  the ledger', 'Nine rounds, one USDC, written by the contract.',
    'Two switches, eight blocks apart, with the recorder read back each time.', { claimSize: 36, noteW: 7.4 });
  const a = sw.find((x) => x.step === 'to-breaker') || {};
  const b = sw.find((x) => x.step === 'to-rebalance') || {};
  rows(s, [['switch → breaker', (a.hash || '').slice(0, 20) + '…   Lasna ' + a.block], ['switch → rebalance', (b.hash || '').slice(0, 20) + '…   Lasna ' + b.block]], 3.95, 0.7, 3.8, 17, 17);
  bigNum(s, '1.0433', 'USDC cumulative profit', C.teal);
  foot(s, 10, 'REAL — on-chain counters');
  notes(s, 'Small on purpose: one USDC per round. The contract wrote this, not us.');
}

// 11 Limits
{
  const s = slideBase();
  head(s, '10  what it cannot do', 'Where it still needs you.',
    'Two blocks is 0.4 seconds on Base and 24 seconds on a twelve-second chain.');
  rows(s, [['fast chains only', '24 s of waiting on a 12 s chain'], ['blind to short moves', 'a move lasting one block is refused'], ['size-bound', 'at small size the optimum hits the capital cap']], 4.05, 0.64, 4.0, 17, 19);
  foot(s, 11);
  notes(s, 'Name the limits before anyone asks. This slide buys trust.');
}

// 12 Close + links
{
  const s = slideBase();
  s.addText('confirm first  ·  11  close', { x: M, y: 0.5, w: 11, h: 0.4, fontFace: F.mono, fontSize: T.kicker, color: C.blue, charSpacing: 1.5 });
  s.addText('Confirm first, then forget it.', { x: M, y: 0.92, w: 11.6, h: 0.85, fontFace: F.serif, fontSize: 40, color: C.ink });
  s.addText('What you get back is the watching. Set the numbers, point it at the job, and it keeps its own books while you do something else.', { x: M, y: 1.88, w: 11.4, h: 1.0, fontFace: F.sans, fontSize: 20, color: C.body, lineSpacingMultiple: 1.25 });
  const list = [
    ['repo', 'github.com/lejunlei/confirm-first'],
    ['guard', EV.addresses.guard.addr + '   Lasna 5318007'],
    ['vault', EV.addresses.vault.addr + '   Sepolia'],
    ['sweeper', EV.addresses.profitSweeper.addr],
    ['breaker', EV.addresses.pauseSwitch.addr],
  ];
  list.forEach((r, i) => {
    const y = 3.2 + i * 0.6;
    s.addText(r[0], { x: M, y, w: 1.9, h: 0.45, fontFace: F.mono, fontSize: 15, color: C.mute });
    s.addText(r[1], { x: M + 2.0, y, w: 10.2, h: 0.45, fontFace: F.mono, fontSize: 15, color: C.ink });
  });
  s.addText('SIMULATED: testnet tokens are worthless; the pause target accepts a pause from anyone; cooldown was lowered for the breaker test.', { x: M, y: 6.2, w: 11.4, h: 0.45, fontFace: F.sans, fontSize: 13, color: C.amber });
  foot(s, 12);
  notes(s, 'End on the outlook, not on the links. Then say the simulated items once, plainly.');
}

const out = path.join(ROOT, 'demo', 'ConfirmFirst-pitch.pptx');
pptx.writeFile({ fileName: out }).then(() => console.log('写出', out)).catch((e) => { console.error(e); process.exit(1); });
