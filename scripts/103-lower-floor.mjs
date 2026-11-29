// 把新版自给自足护栏的地板降到 30bps，并观察它是否开始产生候选
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardSelfFund'];
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const MIN = BigInt(process.argv.find((a) => a.startsWith('--min-gap='))?.split('=')[1] ?? 30);
const CONFIRM = BigInt(process.argv.find((a) => a.startsWith('--confirm='))?.split('=')[1] ?? 2);

const h = await wal.writeContract({ address: GUARD, abi: gabi, functionName: 'setParams', args: [MIN, CONFIRM], gasPrice: 110_000_000_000n, gas: 120_000n });
const rc = await pub.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('setParams 失败');
console.log(`地板改为 ${await pub.readContract({ address: GUARD, abi: gabi, functionName: 'minGapBps' })}bps，确认 ${await pub.readContract({ address: GUARD, abi: gabi, functionName: 'confirmBlocks' })} 块  tx ${h.slice(0, 12)}…`);

const show = async (label) => {
  const num = async (fn) => Number(await pub.readContract({ address: GUARD, abi: gabi, functionName: fn }));
  const [tu, tt, c, e, f] = await Promise.all([num('topUpCount'), num('topUpTotal'), num('candidateCount'), num('expiredCount'), num('firedCount')]);
  const bal = Number(await pub.getBalance({ address: GUARD })) / 1e18;
  console.log(`${label} 自动补给 ${tu} 次/${(tt / 1e18).toFixed(3)}  余额 ${bal.toFixed(3)}  计数 候选 ${c} / 作废 ${e} / 开火 ${f}`);
  return { tu, c, e, f };
};

await show('【改参数前】');
const before = await show('【此刻】');
for (let i = 1; i <= 12; i++) {
  await new Promise((r) => setTimeout(r, 10000));
  const s = await show(`【+${i * 10}s】`);
  if (s.c > before.c) {
    console.log('\n✅ 新地板生效：已经产生候选。');
    break;
  }
  if (i === 12) console.log('\n（90 秒内没有新事件；真实池子下一笔成交后会立刻判定）');
}
