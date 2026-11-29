// 成本核算 + 可取回性检查：把"钱去哪了"和"能不能取出"都算成硬数字
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, keccak256, toBytes } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const SIGNER = '0x133793a2AaD2C1CE4E7E9371EbCeEbb05B754435';
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const SYSTEM = '0x8888888888888888888888888888888888888888';

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const pad = (a) => a.slice(2).padStart(64, '0');

const WITHDRAW = sel('withdraw(uint256)');
const WITHDRAW_ALL = sel('withdrawAll()');

async function inspect(label, addr) {
  if (!addr) return;
  const code = await pub.getCode({ address: addr });
  const [resW, debtW] = await Promise.all([raw(SYSTEM, sel('reserves(address)') + pad(addr)), raw(SYSTEM, sel('debt(address)') + pad(addr))]);
  const bal = Number(await pub.getBalance({ address: addr })) / 1e18;
  const hasWithdraw = code.includes(WITHDRAW.slice(2));
  const hasWithdrawAll = code.includes(WITHDRAW_ALL.slice(2));
  console.log(
    `${label.padEnd(22)} ${addr}\n` +
      `  余额 ${bal.toFixed(4)}  储备 ${resW ? (Number(resW[0]) / 1e18).toFixed(4) : '—'}  欠费 ${debtW ? (Number(debtW[0]) / 1e18).toFixed(6) : '—'}\n` +
      `  可取回？ ${hasWithdraw || hasWithdrawAll ? '✅ 有 withdraw' : '❌ 没有 → 钱锁死'}`
  );
}

console.log(`签名地址 ${SIGNER}  余额 ${(Number(await pub.getBalance({ address: SIGNER })) / 1e18).toFixed(4)} lREACT\n`);
await inspect('旧版（钱锁死）', STATE['lasna:WindowGuardV3']);
await inspect('自给自足版', STATE['lasna:WindowGuardSelfFund']);
await inspect('最终版（可取回）', STATE['lasna:WindowGuardFinal']);

const perEvent = 0.0128;
console.log(`\n单次完整判定实测成本 ≈ ${perEvent} lREACT（早退约 0.002）`);
for (const n of [1, 5]) {
  console.log(`  ${n} lREACT ≈ ${Math.floor(n / perEvent)} 次完整判定 ≈ 事件 40/小时时约 ${(n / perEvent / 40).toFixed(1)} 小时`);
}
