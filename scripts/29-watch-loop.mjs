// 盯环路：发一次新的源事件 → 轮询记录合约是否收到回调，最多等 8 分钟。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});

const sep = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const sepW = createWalletClient({ chain: sepolia, account, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const pairA = STATE['sepolia:HarnessPair'];
const recorder = STATE['sepolia:LoopRecorder'];
const watcher = STATE['lasna:WindowWatcher'];

const count = async () =>
  Number(await sep.readContract({ address: recorder, abi: art('LoopRecorder').abi, functionName: 'count' }));

console.log(`pairA=${pairA}\nrecorder=${recorder}\nwatcher=${watcher}`);
console.log(`当前样本数: ${await count()}`);

// 发一笔新的 swap，制造新的 Sync 事件
const hash = await sepW.writeContract({
  address: pairA,
  abi: art('HarnessPair').abi,
  functionName: 'swap0for1',
  args: [150_000n * 10n ** 6n],
});
const rc = await sep.waitForTransactionReceipt({ hash });
console.log(`新 swap tx ${hash}  block ${rc.blockNumber}  status ${rc.status}`);
console.log(`Sepolia 块间隔约 12s，Reactive 需要确认；开始轮询（最多 8 分钟）…\n`);

const start = Date.now();
let last = 0;
while (Date.now() - start < 480_000) {
  await new Promise((r) => setTimeout(r, 15000));
  const c = await count();
  const bal = Number(await las.getBalance({ address: watcher })) / 1e18;
  const el = Math.round((Date.now() - start) / 1000);
  console.log(`  +${String(el).padStart(3)}s  样本 ${c}${c > last ? ' ✅' : ''}   RC 余额 ${bal.toFixed(6)} lREACT`);
  if (c > last && c > 0) {
    const s = await sep.readContract({ address: recorder, abi: art('LoopRecorder').abi, functionName: 'samples', args: [BigInt(c - 1)] });
    console.log(`\n最后一条样本: originBlock=${s[0]} originTx=${s[1]} reactiveTs=${s[2]} gapBps=${s[3]} callbackTs=${s[4]}`);
    console.log(`环路延迟（reactive→callback）: ${Number(s[4]) - Number(s[2])} 秒`);
    break;
  }
  last = c;
}
if ((await count()) === 0) console.log('\n仍无样本。下一步要查：订阅是否真的生效（SYSTEM 侧记录）与事件是否被索引。');
