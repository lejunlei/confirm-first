// 拉刹车：对两个护栏调 setActive(false)（退订 → 不再有 react → 不再花钱）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const targets = [
  ['新版（自给自足）', STATE['lasna:WindowGuardSelfFund']],
  ['旧版', STATE['lasna:WindowGuardV3']],
];

for (const [name, addr] of targets) {
  const num = async (fn) => { try { return Number(await pub.readContract({ address: addr, abi: gabi, functionName: fn })); } catch { return NaN; } };
  const before = { c: await num('candidateCount'), e: await num('expiredCount'), f: await num('firedCount') };
  const bal = Number(await pub.getBalance({ address: addr })) / 1e18;
  try {
    const h = await wal.writeContract({ address: addr, abi: gabi, functionName: 'setActive', args: [false], gasPrice: 110_000_000_000n, gas: 400_000n });
    const rc = await pub.waitForTransactionReceipt({ hash: h });
    console.log(`${name} ${addr}`);
    console.log(`  setActive(false) → ${rc.status}  tx ${h.slice(0, 14)}…`);
    console.log(`  停机前计数 候选 ${before.c} / 作废 ${before.e} / 开火 ${before.f}   合约余额 ${bal.toFixed(4)} lREACT`);
  } catch (e) {
    console.log(`${name} 取消失败：${(e.shortMessage ?? e.message).slice(0, 140)}`);
  }
}
