// 批量跑闭环：给 RC 充储备 → 连续触发 N 次 → 收集每轮三段延迟。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther, defineChain, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const N = Number((process.argv.find((a) => a.startsWith('--n=')) ?? '--n=15').split('=')[1]);
const DEPOSIT = process.argv.includes('--no-deposit') ? 0n : parseEther('0.25');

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
const SEP = 'https://ethereum-sepolia.publicnode.com';
const sep = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
const sepW = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const lasW = createWalletClient({ chain: lasna, account, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const RC = STATE['lasna:WindowWatcher'];
const rec = STATE['sepolia:LoopRecorderLite'];
const pairA = STATE['sepolia:HarnessPair'];
const pairB = STATE['sepolia:HarnessPair#2'];
const mUSDC = STATE['sepolia:MockERC20'];
const mWETH = STATE['sepolia:MockERC20#2'];
const SYSTEM = '0x8888888888888888888888888888888888888888';
const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');

if (DEPOSIT > 0n) {
  const h = await lasW.writeContract({
    address: SYSTEM,
    abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] }],
    functionName: 'depositTo',
    args: [RC],
    value: DEPOSIT,
    gasPrice: 110_000_000_000n,
    gas: 120_000n,
  });
  await las.waitForTransactionReceipt({ hash: h });
  console.log(`已向 RC 储备注入 ${Number(DEPOSIT) / 1e18} lREACT  tx ${h}`);
}

const rcBal = () => las.getBalance({ address: RC }).then((v) => Number(v) / 1e18);
// 真正决定能不能继续跑的是系统合约里的 reserves（depositTo 充的是这个，不是合约余额）
const rcReserves = () =>
  las
    .readContract({
      address: SYSTEM,
      abi: [{ name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] }],
      functionName: 'reserves',
      args: [RC],
    })
    .then((v) => Number(v) / 1e18);
const usdcBal = () => sep.readContract({ address: mUSDC, abi: art('MockERC20').abi, functionName: 'balanceOf', args: [account.address] }).then(Number);
const wethBal = () => sep.readContract({ address: mWETH, abi: art('MockERC20').abi, functionName: 'balanceOf', args: [account.address] }).then(Number);
const count = () => sep.readContract({ address: rec, abi: art('LoopRecorderLite').abi, functionName: 'count' }).then(Number);

console.log(`RC 储备 ${(await rcReserves()).toFixed(6)} lREACT、余额 ${(await rcBal()).toFixed(6)}；mUSDC ${((await usdcBal()) / 1e6).toFixed(0)}，mWETH ${((await wethBal()) / 1e18).toFixed(2)}`);
const startCount = await count();
console.log(`起始样本数 ${startCount}，计划跑 ${N} 轮\n`);

const results = [];
for (let i = 0; i < N; i++) {
  const before = await count();
  const useA = i % 2 === 0;
  const pair = useA ? pairA : pairB;
  let tx;
  if (useA) {
    tx = await sepW.writeContract({ address: pair, abi: art('HarnessPair').abi, functionName: 'swap0for1', args: [5_000n * 10n ** 6n] });
  } else {
    tx = await sepW.writeContract({ address: pair, abi: art('HarnessPair').abi, functionName: 'swap1for0', args: [5n * 10n ** 17n] });
  }
  const rcpt = await sep.waitForTransactionReceipt({ hash: tx });
  const originBlock = Number(rcpt.blockNumber);
  const blk = await sep.getBlock({ blockNumber: rcpt.blockNumber });

  process.stdout.write(`#${i + 1} ${useA ? 'pairA' : 'pairB'} swap ${tx.slice(0, 10)}… block ${originBlock} `);

  // 等这一轮的回调落地（最多 100 秒）
  let got = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 100_000) {
    await new Promise((r) => setTimeout(r, 5000));
    if ((await count()) > before) {
      const logs = await sep.getLogs({ address: rec, event: SAMPLE, fromBlock: rcpt.blockNumber - 1n, toBlock: 'latest' });
      got = logs.at(-1)?.args ?? null;
      break;
    }
  }
  if (got) {
    const row = {
      i: i + 1,
      originBlock,
      originTs: Number(blk.timestamp),
      reactiveTs: Number(got.reactiveTs),
      callbackTs: Number(got.callbackTs),
      gapBps: Number(got.gapBps),
      tx,
      secToReactive: Number(got.reactiveTs) - Number(blk.timestamp),
      secToCallback: Number(got.callbackTs) - Number(got.reactiveTs),
      secTotal: Number(got.callbackTs) - Number(blk.timestamp),
    };
    results.push(row);
    console.log(`→ +${row.secTotal}s（reactive +${row.secToReactive}s，回调 +${row.secToCallback}s）gap ${(row.gapBps / 100).toFixed(1)}%`);
  } else {
    console.log('→ 超时未回');
  }

  if ((await rcReserves()) < 0.02) {
    console.log(`\nRC 储备只剩 ${(await rcReserves()).toFixed(4)}，停止。`);
    break;
  }
}

if (results.length) {
  const arr = results.map((r) => r.secTotal).sort((a, b) => a - b);
  const q = (p) => arr[Math.min(arr.length - 1, Math.floor(p * arr.length))];
  console.log(`\n===== 汇总（${results.length} 轮）=====`);
  console.log(`origin→callback 总延迟: min ${arr[0]}s  p50 ${q(0.5)}s  p90 ${q(0.9)}s  max ${arr.at(-1)}s`);
  console.log(`分解: 到 Reactive p50 ${results.map((r) => r.secToReactive).sort((a, b) => a - b)[Math.floor(results.length / 2)]}s ; 回调段稳定 ${[...new Set(results.map((r) => r.secToCallback))].join('/')}s`);
  writeFileSync(path.join(ROOT, 'data', 'loop-samples.json'), JSON.stringify(results, null, 2));
  console.log(`已写入 data/loop-samples.json`);
}
console.log(`RC 剩余 ${(await rcBal()).toFixed(6)} lREACT`);
