// 继续：充值(极小) → 指新记录合约 → 触发 → 轮询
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
const rec = STATE['sepolia:LoopRecorderLite'];
const pairA = STATE['sepolia:HarnessPair'];
const pairB = STATE['sepolia:HarnessPair#2'];
const lite = art('LoopRecorderLite');

console.log(`记录合约(轻量) ${rec}\nRC ${RC}`);

const depositAbi = [
  { name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] },
];
const h3 = await sepW.writeContract({ address: PROXY, abi: depositAbi, functionName: 'depositTo', args: [rec], value: parseEther('0.00005') });
await sep.waitForTransactionReceipt({ hash: h3 });
console.log(`depositTo(rec) 0.00005 ETH  tx ${h3}`);

const h4 = await lasW.writeContract({
  address: RC,
  abi: art('WindowWatcher').abi,
  functionName: 'setRecorder',
  args: [rec],
  gasPrice: 110_000_000_000n,
  gas: 120_000n,
});
await las.waitForTransactionReceipt({ hash: h4 });
console.log(`setRecorder  tx ${h4}`);

const trigger = async (pair, amt, tag) => {
  const h = await sepW.writeContract({ address: pair, abi: art('HarnessPair').abi, functionName: 'swap0for1', args: [amt] });
  const r = await sep.waitForTransactionReceipt({ hash: h });
  console.log(`触发 ${tag}  tx ${h}  block ${r.blockNumber}`);
  return { h, block: r.blockNumber };
};
const tb = await trigger(pairB, 30_000n * 10n ** 6n, 'pairB');
const ta = await trigger(pairA, 40_000n * 10n ** 6n, 'pairA');

const count = async () => Number(await sep.readContract({ address: rec, abi: lite.abi, functionName: 'count' }));
console.log(`\ncount=${await count()}，轮询（最长 8 分钟）…`);
const start = Date.now();
while (Date.now() - start < 480_000) {
  await new Promise((r) => setTimeout(r, 15000));
  const c = await count();
  console.log(`  +${String(Math.round((Date.now() - start) / 1000)).padStart(3)}s  count=${c}`);
  if (c > 0) {
    const logs = await sep.getLogs({ address: rec, fromBlock: ta.block - 5n, toBlock: 'latest' });
    for (const l of logs) {
      const a = l.args;
      console.log(`\n✅ 闭环打通`);
      console.log(`  originBlock ${a.originBlock}  reactiveTs ${a.reactiveTs}  callbackTs ${a.callbackTs}  gap ${a.gapBps}bps`);
      console.log(`  环路延迟 reactive→callback = ${Number(a.callbackTs) - Number(a.reactiveTs)} 秒`);
      console.log(`  tx ${l.transactionHash}`);
    }
    break;
  }
}
STATE['sepolia:lastTriggerTx'] = ta.h;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
