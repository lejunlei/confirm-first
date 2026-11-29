// AutoBuyVault 上链前预检：钱能不能取回、滑点有没有下限、闸门齐不齐
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { keccak256, toBytes } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8'));
const src = readFileSync(path.join(ROOT, 'contracts', 'AutoBuyVault.sol'), 'utf8');
const bc = art.bytecode.toLowerCase();
const abi = art.abi;
const checks = [];
const ok = (n, p, d) => checks.push({ n, p, d });

// 1) 取回出口
for (const sig of ['withdrawUSDC(uint256)', 'withdrawWETH(uint256)']) {
  const s = keccak256(toBytes(sig)).slice(2, 10);
  ok(`可取回 ${sig}`, bc.includes(s), '0x' + s);
}
// 2) 滑点下限不是 0
const swapBlock = src.slice(src.indexOf('router.exactInputSingle'));
ok('滑点下限不是 0（用了 QuoterV2 报价）', /amountOutMinimum:\s*minOut/.test(swapBlock) && /quoteExactInputSingle/.test(src), 'minOut = quoted × (1 − slippage)');
ok('没有硬编码 amountOutMinimum: 0', !/amountOutMinimum:\s*0\b/.test(src), '');
// 3) 四道闸
for (const [n, pat] of [['次数上限 maxBuys', /maxBuys/], ['冷却 cooldownBlocks', /cooldownBlocks/], ['暂停 paused', /paused/], ['预算（金库余额）', /usdc\.balanceOf\(address\(this\)\)/]]) {
  ok(n, pat.test(src), '');
}
// 4) 回调只认授权来源
ok('回调只认 callbackSender', /require\(sender_ == callbackSender/.test(src), '');
ok('setCallbackSender 仅作者可调', /setCallbackSender[\s\S]{0,80}onlyAuthor/.test(src), '');
// 5) 体积
const size = (bc.length - 2) / 2;
ok('体积合理（< 12KB）', size < 12288, `${size}B ≈ 部署 ${(size * 200 + 300000).toLocaleString()} gas`);

console.log('===== AutoBuyVault 上链前预检 =====');
let fail = 0;
for (const c of checks) {
  if (!c.p) fail += 1;
  console.log(`${c.p ? '✅' : '❌'} ${c.n}${c.d ? '  (' + c.d + ')' : ''}`);
}
console.log(`\n${fail === 0 ? '全部通过，可以上链' : `${fail} 项未通过，禁止部署`}`);
if (fail) process.exit(1);
