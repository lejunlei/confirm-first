// 换记录合约（轻量版）+ 重新指向 + 充值 + 触发，一步到底。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});

const SEP = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const sep = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
const sepW = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasW = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const RC = STATE['lasna:WindowWatcher'];
const pairA = STATE['sepolia:HarnessPair'];
const pairB = STATE['sepolia:HarnessPair#2'];
const feeLasna = { gasPrice: 110_000_000_000n, gas: 200_000n };

// 1) 部署轻量记录合约
const a = art('LoopRecorderLite');
const h1 = await sepW.deployContract({ abi: a.abi, bytecode: a.bytecode, args: [PROXY] });
const r1 = await sep.waitForTransactionReceipt({ hash: h1 });
const rec = r1.contractAddress;
console.log(`LoopRecorderLite  ${rec}  tx ${h1}`);
STATE['sepolia:LoopRecorderLite'] = rec;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));

// 2) 设置 callbackSender = RC
const h2 = await sepW.writeContract({ address: rec, abi: a.abi, functionName: 'setCallbackSender', args: [RC] });
await sep.waitForTransactionReceipt({ hash: h2 });
console.log(`setCallbackSender  tx ${h2}`);

// 3) 在 callback proxy 里给新记录合约充值（直转无效，必须 depositTo）
const depositAbi = [
  { name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] },
];
const h3 = await sepW.writeContract({ address: PROXY, abi: depositAbi, functionName: 'depositTo', args: [rec], value: parseEther('0.0005') });
await sep.waitForTransactionReceipt({ hash: h3 });
console.log(`depositTo           tx ${h3}`);

// 4) 把 RC 的 recorder 指向新合约
const h4 = await lasW.writeContract({
  address: RC,
  abi: art('WindowWatcher').abi,
  functionName: 'setRecorder',
  args: [rec],
  ...feeLasna,
});
await las.waitForTransactionReceipt({ hash: h4 });
console.log(`setRecorder(lasna)  tx ${h4}`);

// 5) 触发：两个池子都要有事件，先各打一笔
const trigger = async (pair, amt, tag) => {
  const h = await sepW.writeContract({
    address: pair,
    abi: art('HarnessPair').abi,
    functionName: 'swap0for1',
    args: [amt],
  });
  const r = await sep.waitForTransactionReceipt({ hash: h });
  console.log(`触发 ${tag}  tx ${h}  block ${r.blockNumber}`);
  return h;
};
await trigger(pairB, 40_000n * 10n ** 6n, 'pairB');
const triggerTx = await trigger(pairA, 60_000n * 10n ** 6n, 'pairA');

// 6) 轮询事件里的样本
const count = async () => Number(await sep.readContract({ address: rec, abi: a.abi, functionName: 'count' }));
console.log(`\n当前 count=${await count()}，轮询（最长 8 分钟）…`);
const start = Date.now();
while (Date.now() - start < 480_000) {
  await new Promise((r) => setTimeout(r, 15000));
  const c = await count();
  console.log(`  +${String(Math.round((Date.now() - start) / 1000)).padStart(3)}s  count=${c}`);
  if (c > 0) {
    const logs = await sep.getLogs({ address: rec, fromBlock: h1 && r1.blockNumber, toBlock: 'latest' });
    for (const l of logs) console.log('  event args:', l.args);
    console.log(`\n✅ 闭环打通，触发交易 ${triggerTx}`);
    break;
  }
}
