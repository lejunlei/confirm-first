// 按 humanizer 规则过一遍落地页与控制台的英文散文（占位符的 "—" 保留，那是空数据记号，不是文风）
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const patch = (rel, pairs) => {
  const f = path.join(ROOT, rel);
  let s = readFileSync(f, 'utf8');
  const missed = [];
  for (const [from, to] of pairs) {
    if (!s.includes(from)) { missed.push(from.slice(0, 70)); continue; }
    s = s.split(from).join(to);
  }
  writeFileSync(f, s);
  console.log(`\n${rel}: ${pairs.length - missed.length}/${pairs.length} 命中`);
  if (missed.length) console.log('未命中：\n- ' + missed.join('\n- '));
};

patch('web/landing.html', [
  // §8 双破折号插入语
  ['Set two numbers — a floor and a confirmation depth — then forget it.',
   'Set two numbers, a floor and a confirmation depth, then forget it.'],
  ['rejections cost gas for the decision only — no position is ever opened',
   'a rejection costs gas for the decision alone, and no position is ever opened'],
  ['in 74.5 hours of Base mainnet — 297,000 Uniswap V3 events',
   'in 74.5 hours of Base mainnet: 297,000 Uniswap V3 events'],
  ['Both real wicks we measured were downward — a gift for a buyer. A gap-only rule refuses those too; direction awareness is not built.',
   'Both real wicks we measured were downward, which is a gift for a buyer. A gap-only rule refuses those too, and direction awareness is not built.'],
  [`'refused — died early'`, `'refused, died early'`],
  [`'acted — one round'`, `'acted, one round'`],
  ['quiet — no candidates recently', 'quiet, no candidates recently'],
  // §8 + 内容过期：三例已改成实际预设
  ['The action is a separate contract. Point the guard at a different executor and the same confirmation rule drives a different strategy — buy the dip, take profit, or rebalance two pools.',
   'The action is a separate contract. Point the guard at a different executor and the same rule drives a rebalance, a profit sweep, or a circuit breaker.'],
  // §1 not-X-but-Y
  ['What you configure is a rule, not a process.', 'What you configure is a rule the network enforces.'],
  ['This is not a thought experiment. Two different executors', 'Two different executors'],
  ['The owner key is capped, not omnipotent.', 'The owner key has hard caps on what it can move.'],
  // §2 碎片排比
  ['Subscriptions, candidate bookkeeping, refuelling and cooldown all live on-chain. Nothing to restart, nothing to supervise.',
   'Subscriptions, candidate bookkeeping, refuelling and cooldown all live on-chain, so there is nothing to restart or supervise.'],
  ['There is no bot to keep alive and no cron to babysit.',
   'You keep no bot alive and no cron job running.'],
  // 语法
  ['Two blocks of confirmation is 0.4 s on Base and 24 s on a twelve-second chain.',
   'Two blocks takes 0.4 seconds on Base and 24 seconds on a twelve-second chain.'],
]);

patch('web/dashboard.html', [
  // 策略描述：去掉"没有交易"的否定式抬价，直接说做什么
  ['No trading. Moves anything above a watermark to the treasury when a signal is confirmed.',
   'Moves anything above a watermark to the treasury once a signal is confirmed.'],
  ['No trading. Trips a downstream pause switch, once, when a signal is confirmed.',
   'Trips a downstream pause switch once, then disarms itself.'],
]);
