// 按 blader/humanizer 的规则去 AI 味（改英文口播，中文稿不动）
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const f = path.join(ROOT, 'demo', 'pitch-copy.md');
let s = readFileSync(f, 'utf8');

const pairs = [
  // 电梯稿：破折号 → 句号（§8）
  [
    `> Automation today is a pet: you restart it, you top up its gas, you watch it. Confirm First is a rule instead — two numbers, set once. The checks, the refuelling and the brake live on-chain, and the action it triggers is a contract you can swap in one transaction.`,
    `> Automation today is a pet: you restart it, you top up its gas, and it still fires on signals already gone. Confirm First is a rule instead. Two numbers, set once. The checks, the refuelling and the brake live on-chain, and the action it triggers is a contract you can swap with one transaction.`,
  ],
  // S2：破折号 + 三连堆叠（§6 §8）
  [
    `> Automation today is a pet. You restart the bot, watch the key, top up the gas — and it still fires on signals already gone. Ninety-six percent die inside one block.`,
    `> Automation today is a pet. You restart it, you top up its gas, and it still fires on signals already gone. Ninety-six percent die inside one block.`,
  ],
  // S3：口语更实
  [
    `> We measured it on Base mainnet: one hundred twenty-two real opportunities at a thousand dollars, in seventy-four hours. Ninety-six percent were gone inside one block.`,
    `> We measured this on Base mainnet: one hundred twenty-two real opportunities at a thousand dollars, over seventy-four hours. Ninety-six percent were gone inside one block.`,
  ],
  // S4：去掉 "rather than guessed" 的 not-X-but-Y（§1）
  [
    `> A floor in basis points, a confirmation depth in blocks. Two numbers, chosen from measured data rather than guessed. Nothing else to configure.`,
    `> A floor in basis points, a confirmation depth in blocks. Two numbers, both read off the measurements. Nothing else to configure.`,
  ],
  // S5：破折号（§8）
  [
    `> Set it, then forget it. The subscription lives on Reactive, the guard refuels from its own balance — and last night it fired thirty times while nobody was watching.`,
    `> Set it, then forget it. The subscription lives on Reactive, the guard refuels from its own balance, and last night it fired thirty times while nobody was watching.`,
  ],
  // S6：碎片句 "One transaction."（§2）
  [
    `> The action is a separate contract. Point the guard somewhere else and the same rule drives a rebalance, a profit sweep, or a circuit breaker. One transaction.`,
    `> The action is a separate contract. Point the guard somewhere else and the same rule drives a rebalance, a profit sweep, or a circuit breaker, and the switch costs one transaction.`,
  ],
  // S8：破折号 + 碎片句 + 拼写（§2 §8）
  [
    `> Thirty fires, three refusals — wicks rejected, real moves executed. Across two executers: nine rounds, one USDC of profit, written by the contract. Plus two switch transactions.`,
    `> Thirty fires, three refusals, so the wicks were rejected and the real moves executed. Across two executors: nine rounds, one USDC of profit, written by the contract, plus two switch transactions.`,
  ],
  // S9：破折号（§8）
  [
    `> Where it still needs you: fast chains only — twenty-four seconds on a slow one. It misses moves lasting a single block, has no sense of direction, and small size caps the trade.`,
    `> Where it still needs you: fast chains only, since a slow one takes twenty-four seconds. It misses moves lasting a single block, has no sense of direction, and small size caps the trade.`,
  ],
  // S10：连串碎片（§2）→ 一句
  [
    `> Set two numbers. Point it at an action. Then stop supervising. Confirm First.`,
    `> Set two numbers, point it at an action, and stop supervising.`,
  ],
];

const missed = [];
for (const [from, to] of pairs) {
  if (!s.includes(from)) { missed.push(from.slice(0, 70)); continue; }
  s = s.split(from).join(to);
}

// 词数表跟着更新（S6/S8/S10 变了）
s = s.replace('| 1 | Title | 8 | ✅ | ✅ |', '| 1 | Title | 8 | ✅ | ✅ |');
s = s.replace('| 6 | Slot | 31 | ✅ | — |', '| 6 | Slot | 31 | ✅ | — |');
s = s.replace('| 10 | Close | 13 | ✅ | ✅ |', '| 10 | Close | 11 | ✅ | ✅ |');
s = s.replace('合计 **257 词**', '合计 **255 词**');

writeFileSync(f, s);
console.log(missed.length ? `未命中 ${missed.length} 条：\n- ${missed.join('\n- ')}` : '全部命中');
