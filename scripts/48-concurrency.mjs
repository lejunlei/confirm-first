// B：同块并发实验。一下子发 5 笔 swap 尽量塞进同一个 Sepolia 块，
// 看 RC 是发 5 次回调、还是被 lastFireBlock 去重成 1 次，以及延迟有没有被拖长。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const SEP = 'https://ethereum-sepolia.publicnode.com';
const sep = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
const wal = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });
const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const RC = STATE['lasna:WindowWatcher'];
const rec = STATE['sepolia:LoopRecorderLite'];
const pairA = STATE['sepolia:HarnessPair'];
const SYSTEM = '0x8888888888888888888888888888888888888888';

const reserves = () =>
  las
    .readContract({
      address: SYSTEM,
      abi: [{ name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] }],
      functionName: 'reserves',
      args: [RC],
    })
    .then((v) => Number(v) / 1e18);
const count = () => sep.readContract({ address: rec, abi: art('LoopRecorderLite').abi, functionName: 'count' }).then(Number);

const before = { reserves: await reserves(), count: await count() };
console.log(`开始前：储备 ${before.reserves.toFixed(6)} lREACT，样本 ${before.count}`);

// 用显式 nonce 一次性发 5 笔，尽量落进同一个块
const nonce = await sep.getTransactionCount({ address: account.address });
const gas = await sep.estimateGas({
  account: account.address,
  to: pairA,
  data: '0x',
}).catch(() => 120000n);
void gas;

const N = 5;
const sends = [];
for (let i = 0; i < N; i++) {
  sends.push(
    wal.writeContract({
      address: pairA,
      abi: art('HarnessPair').abi,
      functionName: 'swap0for1',
      args: [1_000n * 10n ** 6n],
      nonce: nonce + i,
      gas: 150_000n,
    })
  );
}
const hashes = await Promise.all(sends);
const rcpts = await Promise.all(hashes.map((h) => sep.waitForTransactionReceipt({ hash: h })));
const byBlock = new Map();
for (const r of rcpts) {
  const b = Number(r.blockNumber);
  byBlock.set(b, (byBlock.get(b) ?? 0) + 1);
}
console.log(`\n${N} 笔 swap 已发，落块分布：`);
for (const [b, n] of [...byBlock.entries()].sort((a, b) => a[0] - b[0])) console.log(`  block ${b}: ${n} 笔`);

// 等回调
const t0 = Date.now();
let after = before.count;
while (Date.now() - t0 < 150_000) {
  await new Promise((r) => setTimeout(r, 5000));
  after = await count();
  if (after > before.count) {
    // 再等 30 秒确认不会继续增加（若同块每笔都发回调，计数会跳很多）
    await new Promise((r) => setTimeout(r, 30000));
    after = await count();
    break;
  }
}
const reservesAfter = await reserves();
console.log(`\n结果：样本 ${before.count} → ${after}（新增 ${after - before.count} 次回调）`);
console.log(`储备 ${before.reserves.toFixed(6)} → ${reservesAfter.toFixed(6)}（消耗 ${(before.reserves - reservesAfter).toFixed(6)} lREACT）`);
console.log(`同块事件数 ${byBlock.size === 1 ? N : '分散在 ' + byBlock.size + ' 个块'}`);
console.log(`\n判读：${byBlock.size === 1 ? (after - before.count === 1 ? '✅ 去重生效：同块 5 笔只触发 1 次回调' : `❌ 同块 5 笔触发了 ${after - before.count} 次回调，去重未生效`) : '块未对齐，本次不算数（需要重跑）'}`);

const out = {
  at: Date.now(),
  blocks: [...byBlock.entries()].map(([b, n]) => ({ block: b, n })),
  callbacks: after - before.count,
  spent: before.reserves - reservesAfter,
  hashes,
};
writeFileSync(path.join(ROOT, 'data', 'concurrency-test.json'), JSON.stringify(out, null, 2));
console.log('写入 data/concurrency-test.json');
