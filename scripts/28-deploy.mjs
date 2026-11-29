// 一键部署「窗口哨兵」闭环：Sepolia 上的 harness 池 + 记录合约，Lasna 上的 Reactive 合约，
// 然后自动接线、造一次价差、抓三段 tx 哈希与环路延迟。
//
// 用法：
//   node scripts/28-deploy.mjs --dry      # 只体检余额与参数，不发交易
//   node scripts/28-deploy.mjs            # 真部署（会用 .secrets/testnet.key 签名）
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  createWalletClient,
  createPublicClient,
  http,
  defineChain,
  parseEther,
  keccak256,
  toBytes,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const DRY = process.argv.includes('--dry');
const KEY_FILE = path.join(ROOT, '.secrets', 'testnet.key');
const pk = readFileSync(KEY_FILE, 'utf8').trim();
const account = privateKeyToAccount(pk);

const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});

const RPC = { sepolia: 'https://sepolia.base.org'.replace('base.org', 'base.org') }; // 占位，下面覆盖
void RPC;

const chains = {
  sepolia: {
    chain: sepolia,
    rpc: 'https://ethereum-sepolia.publicnode.com',
    symbol: 'ETH',
  },
  lasna: { chain: lasna, rpc: 'https://lasna-rpc.rnk.dev/', symbol: 'lREACT' },
};

const clients = {};
for (const [name, c] of Object.entries(chains)) {
  clients[name] = {
    pub: createPublicClient({ chain: c.chain, transport: http(c.rpc, { timeout: 30000, retryCount: 2 }) }),
    wallet: createWalletClient({ chain: c.chain, account, transport: http(c.rpc, { timeout: 30000, retryCount: 2 }) }),
  };
}

const art = (name) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${name}.json`), 'utf8'));
const SYNC_TOPIC = '0x' + keccak256(toBytes('Sync(uint256,uint256)')).slice(2); // 与 harness 一致
const CALLBACK_PROXY_SEPOLIA = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';

async function bal(name) {
  const wei = await clients[name].pub.getBalance({ address: account.address });
  return Number(wei) / 1e18;
}

console.log(`签名地址: ${account.address}`);
const bSepolia = await bal('sepolia');
const bLasna = await bal('lasna');
console.log(`Sepolia ETH: ${bSepolia.toFixed(6)}   Lasna lREACT: ${bLasna.toFixed(6)}`);

if (DRY) {
  console.log(`\n[dry] 计划：`);
  console.log(`  1. Sepolia 部署 MockERC20×2 + HarnessPair×2 + LoopRecorder（约 400 万 gas，≈ ${(4e6 * 0.006e-9).toExponential(2)} ETH）`);
  console.log(`  2. Lasna 部署 WindowWatcher（约 130 万 gas，≈ 0.13 lREACT）并注入 0.2 lREACT 作为后续 react() 的 gas`);
  console.log(`  3. 接线 setRecorder / setCallbackSender`);
  console.log(`  4. 造一次价差 → 等 Reactive 触发 → 回调落地 → 打印三段 tx 哈希与延迟`);
  const okSepolia = bSepolia > 0.0002;
  const okLasna = bLasna > 0.35;
  console.log(`\n余额够不够：Sepolia ${okSepolia ? '✅' : '❌ 需要 ≥0.0002 ETH'}   Lasna ${okLasna ? '✅' : '❌ 需要 ≥0.35 lREACT（部署 0.13 + 注入 0.2）'}`);
  process.exit(0);
}

if (bSepolia < 0.0002) throw new Error('Sepolia ETH 不足（需要 ≥0.0002）');
if (bLasna < 0.35) throw new Error('Lasna lREACT 不足（需要 ≥0.35）');

const txs = [];
// Lasna 的节点对 1559 交易不友好（tip=0 被拒、estimateGas 也报 Transaction creation failed），
// 改走 legacy gasPrice + 显式 gas，绕开估算。
const feeFor = (chainName) =>
  chainName === 'lasna'
    ? { gasPrice: 110_000_000_000n, gas: 1_600_000n } // 1.6M × 110gwei ≈ 0.176 lREACT，留足余量
    : {};

// 断点续跑：已部署过的合约地址写进 data/deploy-state.json，重跑时直接复用，不重复发交易。
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
let STATE = {};
try {
  STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
} catch {}
const saveState = () => writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));

async function deploy(chainName, name, args = [], value = 0n, tag = '') {
  const key = `${chainName}:${name}${tag}`;
  if (STATE[key]) {
    console.log(`  ${chainName} 复用 ${name.padEnd(14)} ${STATE[key]}`);
    return STATE[key];
  }
  const a = art(name);
  const hash = await clients[chainName].wallet.deployContract({
    abi: a.abi,
    bytecode: a.bytecode,
    args,
    value,
    ...feeFor(chainName),
  });
  const rc = await clients[chainName].pub.waitForTransactionReceipt({ hash });
  const addr = rc.contractAddress;
  STATE[key] = addr;
  saveState();
  txs.push({ chain: chainName, kind: `deploy:${name}`, hash, address: addr });
  console.log(`  ${chainName} 部署 ${name.padEnd(14)} ${addr}  tx ${hash}`);
  return addr;
}

async function write(chainName, kind, address, abiName, fn, args = [], value = 0n) {
  const a = art(abiName);
  const hash = await clients[chainName].wallet.writeContract({
    address,
    abi: a.abi,
    functionName: fn,
    args,
    value,
    ...feeFor(chainName),
  });
  await clients[chainName].pub.waitForTransactionReceipt({ hash });
  txs.push({ chain: chainName, kind: `${kind}:${fn}`, hash });
  console.log(`  ${chainName} ${kind}.${fn}  tx ${hash}`);
  return hash;
}

console.log('\n=== 1. Sepolia：代币与 harness 池 ===');
const usdc = await deploy('sepolia', 'MockERC20', ['Mock USDC', 'mUSDC', 6], 0n, '');
const weth = await deploy('sepolia', 'MockERC20', ['Mock WETH', 'mWETH', 18], 0n, '#2');
const pairA = await deploy('sepolia', 'HarnessPair', [usdc, weth], 0n, '');
const pairB = await deploy('sepolia', 'HarnessPair', [usdc, weth], 0n, '#2');

if (!STATE['sepolia:seeded']) {
  // 发币 + 授权 + 建仓（两个池子初始价格略有差异，制造一个初始缺口）
  // 数量要够两个池子一起建仓 + 一次 poke：1.6M + 1.584M + 0.2M ≈ 3.4M → 印 4M
  const MINT_USDC = 4_000_000n * 10n ** 6n;
  const MINT_WETH = 3_000n * 10n ** 18n;
  const MAX = 2n ** 256n - 1n;
  await write('sepolia', 'mUSDC', usdc, 'MockERC20', 'mint', [account.address, MINT_USDC]);
  await write('sepolia', 'mWETH', weth, 'MockERC20', 'mint', [account.address, MINT_WETH]);
  await write('sepolia', 'mUSDC', usdc, 'MockERC20', 'approve', [pairA, MAX]);
  await write('sepolia', 'mWETH', weth, 'MockERC20', 'approve', [pairA, MAX]);
  await write('sepolia', 'mUSDC', usdc, 'MockERC20', 'approve', [pairB, MAX]);
  await write('sepolia', 'mWETH', weth, 'MockERC20', 'approve', [pairB, MAX]);

  // A 池 1 WETH = 1600 mUSDC；B 池 1 WETH = 1584 mUSDC（差 100bps 左右）
  await write('sepolia', 'pairA', pairA, 'HarnessPair', 'seed', [1_600_000n * 10n ** 6n, 1_000n * 10n ** 18n]);
  await write('sepolia', 'pairB', pairB, 'HarnessPair', 'seed', [1_584_000n * 10n ** 6n, 1_000n * 10n ** 18n]);
  STATE['sepolia:seeded'] = true;
  saveState();
} else {
  console.log('  sepolia 已建仓，跳过 mint/approve/seed');
}

console.log('\n=== 2. Sepolia：记录合约 ===');
const recorder = await deploy('sepolia', 'LoopRecorder', [CALLBACK_PROXY_SEPOLIA]);

console.log('\n=== 3. Lasna：Reactive 合约 ===');
const watcher = await deploy(
  'lasna',
  'WindowWatcher',
  [11155111n, 11155111n, pairA, pairB, BigInt(SYNC_TOPIC), recorder, 50n],
  parseEther('0.1') // 注入 gas，供后续 react() 支付（0.1 够 ~5 次触发，演示足够）
);

console.log('\n=== 4. 双向接线 ===');
await write('lasna', 'watcher', watcher, 'WindowWatcher', 'setRecorder', [recorder]);
await write('sepolia', 'recorder', recorder, 'LoopRecorder', 'setCallbackSender', [watcher]);

console.log('\n=== 5. 造价差（poke A 池） ===');
const pokeHash = await write('sepolia', 'pairA', pairA, 'HarnessPair', 'swap0for1', [
  200_000n * 10n ** 6n, // 用 20 万 mUSDC 换 WETH，足以把 A 池价格推离 B 池
]);
txs.push({ chain: 'sepolia', kind: 'origin-swap', hash: pokeHash });

console.log('\n=== 6. 等待 Reactive 处理与回调落地（最多 90 秒） ===');
const until = Date.now() + 90_000;
let count = 0n;
while (Date.now() < until) {
  count = await clients.sepolia.pub.readContract({
    address: recorder,
    abi: art('LoopRecorder').abi,
    functionName: 'count',
  });
  if (count > 0n) break;
  await new Promise((r) => setTimeout(r, 3000));
}

console.log('\n================ 结果 ================');
console.log(`源事件 swap      : ${pokeHash}`);
console.log(`记录合约样本数   : ${count}`);
for (const t of txs) console.log(`  ${t.chain.padEnd(8)} ${t.kind.padEnd(22)} ${t.hash}${t.address ? '  → ' + t.address : ''}`);
console.log(`\n合约地址：`);
console.log(`  mUSDC        ${usdc}`);
console.log(`  mWETH        ${weth}`);
console.log(`  pairA        ${pairA}`);
console.log(`  pairB        ${pairB}`);
console.log(`  LoopRecorder ${recorder}`);
console.log(`  WindowWatcher(lasna) ${watcher}`);
if (count > 0n) {
  const s = await clients.sepolia.pub.readContract({
    address: recorder,
    abi: art('LoopRecorder').abi,
    functionName: 'samples',
    args: [0n],
  });
  console.log(`\n第一条样本: originBlock=${s[0]} reactiveTs=${s[2]} callbackTs=${s[4]} gapBps=${s[3]}`);
  console.log(`环路延迟（reactive→callback）: ${Number(s[4]) - Number(s[2])} 秒`);
}
