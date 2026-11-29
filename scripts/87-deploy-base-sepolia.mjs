// 在 Base Sepolia（200ms 块）部署最小闭环：harness 池 + 记录合约 + WindowWatcher
// 目的：量出 200ms 块上的环路延迟（对比 Ethereum Sepolia 的 12–24 秒）
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, keccak256, toBytes, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const baseSep = defineChain({
  id: 84532, name: 'Base Sepolia',
  nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia.base.org'] } },
});
const lasna = defineChain({
  id: 5318007, name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});

const BS = 'https://sepolia.base.org';
const LAS = 'https://lasna-rpc.rnk.dev/';
const bsPub = createPublicClient({ chain: baseSep, transport: http(BS, { timeout: 30000 }) });
const bsWal = createWalletClient({ chain: baseSep, account, transport: http(BS, { timeout: 30000 }) });
const lasPub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const PROXY_BASE_SEPOLIA = '0x476F44b11F5C942c58f4c8E3d0300E5710743585';
const SYNC_TOPIC = keccak256(toBytes('Sync(uint256,uint256)'));
const feeLasna = { gasPrice: 110_000_000_000n, gas: 1_600_000n };

console.log(`Base Sepolia ETH ${(Number(await bsPub.getBalance({ address: account.address })) / 1e18).toFixed(6)}`);
console.log(`Lasna lREACT    ${(Number(await lasPub.getBalance({ address: account.address })) / 1e18).toFixed(6)}`);

const deployBs = async (name, args = []) => {
  const a = art(name);
  const hash = await bsWal.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
  const rc = await bsPub.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`${name} 部署失败`);
  console.log(`  BS ${name.padEnd(16)} ${rc.contractAddress}  tx ${hash.slice(0, 12)}…`);
  return { address: rc.contractAddress, hash };
};

const writeBs = async (label, address, abiName, fn, args) => {
  const hash = await bsWal.writeContract({ address, abi: art(abiName).abi, functionName: fn, args });
  const rc = await bsPub.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`${label}.${fn} 失败`);
  console.log(`  BS ${label}.${fn}  tx ${hash.slice(0, 12)}…`);
  return hash;
};

console.log('\n=== Base Sepolia：代币与两个 harness 池 ===');
const usdc = await deployBs('MockERC20', ['Mock USDC', 'mUSDC', 6]);
const weth = await deployBs('MockERC20', ['Mock WETH', 'mWETH', 18]);
const pairA = await deployBs('HarnessPair', [usdc.address, weth.address]);
const pairB = await deployBs('HarnessPair', [usdc.address, weth.address]);

const MINT_USDC = 4_000_000n * 10n ** 6n;
const MINT_WETH = 3_000n * 10n ** 18n;
const MAX = 2n ** 256n - 1n;
await writeBs('mUSDC', usdc.address, 'MockERC20', 'mint', [account.address, MINT_USDC]);
await writeBs('mWETH', weth.address, 'MockERC20', 'mint', [account.address, MINT_WETH]);
await writeBs('mUSDC', usdc.address, 'MockERC20', 'approve', [pairA.address, MAX]);
await writeBs('mWETH', weth.address, 'MockERC20', 'approve', [pairA.address, MAX]);
await writeBs('mUSDC', usdc.address, 'MockERC20', 'approve', [pairB.address, MAX]);
await writeBs('mWETH', weth.address, 'MockERC20', 'approve', [pairB.address, MAX]);
await writeBs('pairA', pairA.address, 'HarnessPair', 'seed', [1_600_000n * 10n ** 6n, 1_000n * 10n ** 18n]);
await writeBs('pairB', pairB.address, 'HarnessPair', 'seed', [1_584_000n * 10n ** 6n, 1_000n * 10n ** 18n]);

console.log('\n=== Base Sepolia：记录合约 ===');
const rec = await deployBs('LoopRecorderLite', [PROXY_BASE_SEPOLIA]);

console.log('\n=== Lasna：WindowWatcher（origin = Base Sepolia）===');
const watcherArt = art('WindowWatcher');
const h = await lasWal.deployContract({
  abi: watcherArt.abi,
  bytecode: watcherArt.bytecode,
  args: [84532n, 84532n, pairA.address, pairB.address, BigInt(SYNC_TOPIC), rec.address, 50n],
  value: parseEther('0.15'),
  ...feeLasna,
});
const r = await lasPub.waitForTransactionReceipt({ hash: h });
if (r.status !== 'success') throw new Error('Watcher 部署失败');
const watcher = r.contractAddress;
console.log(`  Lasna WindowWatcher ${watcher}  tx ${h}`);

const setRec = await lasWal.writeContract({ address: watcher, abi: watcherArt.abi, functionName: 'setRecorder', args: [rec.address], gasPrice: 110_000_000_000n, gas: 120_000n });
await lasPub.waitForTransactionReceipt({ hash: setRec });
const setCb = await bsWal.writeContract({ address: rec.address, abi: art('LoopRecorderLite').abi, functionName: 'setCallbackSender', args: [watcher] });
await bsPub.waitForTransactionReceipt({ hash: setCb });
const dep = await bsWal.writeContract({
  address: PROXY_BASE_SEPOLIA,
  abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] }],
  functionName: 'depositTo', args: [rec.address], value: parseEther('0.0002'),
});
await bsPub.waitForTransactionReceipt({ hash: dep });
console.log('  双向绑定 + 目标链充储备 完成');

STATE['base:MockERC20'] = usdc.address;
STATE['base:MockERC20#2'] = weth.address;
STATE['base:HarnessPair'] = pairA.address;
STATE['base:HarnessPair#2'] = pairB.address;
STATE['base:LoopRecorder'] = rec.address;
STATE['lasna:WatcherBase'] = watcher;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));

console.log('\n=== 触发：两边各打一笔 ===');
for (const [pair, useA] of [[pairA.address, true], [pairB.address, false]]) {
  const hash = useA
    ? await bsWal.writeContract({ address: pair, abi: art('HarnessPair').abi, functionName: 'swap0for1', args: [50_000n * 10n ** 6n], gas: 300_000n })
    : await bsWal.writeContract({ address: pair, abi: art('HarnessPair').abi, functionName: 'swap1for0', args: [20n * 10n ** 18n], gas: 300_000n });
  const rc = await bsPub.waitForTransactionReceipt({ hash });
  console.log(`  ${useA ? 'pairA' : 'pairB'} swap 块 ${rc.blockNumber}  tx ${hash.slice(0, 12)}…`);
  await new Promise((r2) => setTimeout(r2, 3000));
}

console.log('\n=== 等回调（最多 90 秒）===');
const count = async () => Number(await bsPub.readContract({ address: rec.address, abi: art('LoopRecorderLite').abi, functionName: 'count' }));
const t0 = Date.now();
while (Date.now() - t0 < 90_000) {
  await new Promise((r2) => setTimeout(r2, 3000));
  const c = await count();
  process.stdout.write(`\r  ${Math.round((Date.now() - t0) / 1000)}s  count=${c}   `);
  if (c > 0) break;
}
const c = await count();
console.log(`\n最终 count=${c}`);
if (c > 0) {
  const ev = await bsPub.getLogs({ address: rec.address, fromBlock: 0n, toBlock: 'latest' });
  console.log('样本:', JSON.stringify(ev.at(-1)?.args, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}
