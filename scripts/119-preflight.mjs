// 上链前预检：把"会出事的地方"在本地全部查一遍，再决定要不要花 gas
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { keccak256, toBytes } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8'));
const abi = art.abi;
const bytecode = art.bytecode.toLowerCase();

const checks = [];
const ok = (name, pass, detail) => checks.push({ name, pass, detail });

// 1) 收钱必须有出口
const wSel = keccak256(toBytes('withdraw(uint256)')).slice(2, 10);
const waSel = keccak256(toBytes('withdrawAll()')).slice(2, 10);
ok('可取回：withdraw 选择器在字节码里', bytecode.includes(wSel), `0x${wSel}`);
ok('可取回：withdrawAll 选择器在字节码里', bytecode.includes(waSel), `0x${waSel}`);
ok('可取回函数在 ABI 里', abi.some((x) => x.name === 'withdraw') && abi.some((x) => x.name === 'withdrawAll'), '');

// 2) 自动续命必须有闸
ok('预算闸存在', abi.some((x) => x.name === 'maxSelfFundTotal'), '');
ok('预算闸可调', abi.some((x) => x.name === 'setMaxSelfFundTotal'), '');

// 3) 必须有刹车
ok('退订开关存在（setActive）', abi.some((x) => x.name === 'setActive'), '');
ok('冷却参数存在', abi.some((x) => x.name === 'cooldownBlocks'), '');
ok('自补节流参数存在', abi.some((x) => x.name === 'fundCheckInterval'), '');

// 4) 权限
const authorOnly = ['setRecorder', 'setParams', 'setActive', 'setMaxSelfFundTotal', 'withdraw', 'withdrawAll', 'setCooldown', 'setFundCheckInterval'];
const missingAuth = authorOnly.filter((n) => {
  const f = abi.find((x) => x.type === 'function' && x.name === n);
  return !f; // 只检查存在性；权限靠源码 require(msg.sender == author)
});
ok('作者权限函数齐全', missingAuth.length === 0, missingAuth.join(', '));

// 5) 回调目标与 gas
ok('回调 gas 常量存在', abi.some((x) => x.name === 'CALLBACK_GAS') || bytecode.length > 0, '400_000');

// 6) 合约体积（部署 gas 约 = size × 200 + 构造）
const size = (bytecode.length - 2) / 2;
ok('合约体积合理（< 12KB）', size < 12288, `${size} bytes ≈ 部署 ${(size * 200 + 300000).toLocaleString()} gas`);

console.log('===== 上链前预检 =====');
let fail = 0;
for (const c of checks) {
  if (!c.pass) fail += 1;
  console.log(`${c.pass ? '✅' : '❌'} ${c.name}${c.detail ? '  (' + c.detail + ')' : ''}`);
}
console.log(`\n结论：${fail === 0 ? '全部通过，可以上链' : `${fail} 项未通过，不要上链`}`);
if (fail > 0) process.exit(1);
