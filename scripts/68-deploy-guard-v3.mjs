// 部署 WindowGuardV3 对着**真实 Uniswap V3 池**（Ethereum Sepolia），
// 并配一个独立的记录合约，避免和 V2 版互相覆盖回调绑定。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther, defineChain, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const MIN_GAP = BigInt(process.argv.find((a) => a.startsWith('--min-gap='))?.split('=')[1] ?? 5);
const CONFIRM = BigInt(process.argv.find((a) => a.startsWith('--confirm='))?.split('=')[1] ?? 2);
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'; // 0.05%
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50'; // 0.30%（比 1% 档成交更多）

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const lasna = defineChain({
  id: 5318007, name: 'Reactive Lasna',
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
const SYSTEM = '0x8888888888888888888888888888888888888888';
const SWAP_TOPIC = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));

console.log(`签名地址 lREACT ${(Number(await las.getBalance({ address: account.address })) / 1e18).toFixed(4)}`);

// 1) 新记录合约（V3 专用，避免和 V2 抢 callbackSender）
const recArt = art('LoopRecorderLite');
const h1 = await sepW.deployContract({ abi: recArt.abi, bytecode: recArt.bytecode, args: [PROXY] });
const r1 = await sep.waitForTransactionReceipt({ hash: h1 });
const rec = r1.contractAddress;
console.log(`记录合约 ${rec}  tx ${h1.slice(0, 12)}…`);

// 2) 部署 V3 护栏（真池子）
const gArt = art('WindowGuardV3');
const h2 = await lasW.deployContract({
  abi: gArt.abi,
  bytecode: gArt.bytecode,
  args: [11155111n, 11155111n, POOL_A, POOL_B, BigInt(SWAP_TOPIC), rec, MIN_GAP, CONFIRM],
  value: parseEther('0.02'),
  gasPrice: 110_000_000_000n,
  gas: 1_600_000n,
});
const r2 = await las.waitForTransactionReceipt({ hash: h2 });
const guard = r2.contractAddress;
console.log(`WindowGuardV3 ${guard}  tx ${h2}`);

// 3) 双向绑定 + 目标链充储备
const setRec = await lasW.writeContract({ address: guard, abi: gArt.abi, functionName: 'setRecorder', args: [rec], gasPrice: 110_000_000_000n, gas: 120_000n });
await las.waitForTransactionReceipt({ hash: setRec });
const setCb = await sepW.writeContract({ address: rec, abi: recArt.abi, functionName: 'setCallbackSender', args: [guard] });
await sep.waitForTransactionReceipt({ hash: setCb });
const depositAbi = [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] }];
const dep = await sepW.writeContract({ address: PROXY, abi: depositAbi, functionName: 'depositTo', args: [rec], value: parseEther('0.00005') });
await sep.waitForTransactionReceipt({ hash: dep });
// 4) 给护栏充储备
const fund = await lasW.writeContract({
  address: SYSTEM,
  abi: [...depositAbi, { name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] }],
  functionName: 'depositTo',
  args: [guard],
  value: parseEther('0.12'),
  gasPrice: 110_000_000_000n,
  gas: 90_000n,
});
await las.waitForTransactionReceipt({ hash: fund });

STATE['lasna:WindowGuardV3'] = guard;
STATE['sepolia:LoopRecorderV3'] = rec;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));

console.log(`\n参数：minGap=${MIN_GAP}bps  confirmBlocks=${CONFIRM}`);
console.log(`池 A(0.05%) ${POOL_A}`);
console.log(`池 B(1%)    ${POOL_B}`);
console.log(`已写入 deploy-state.json`);
console.log(`\n接下来：node scripts/69-watch-v3.mjs --minutes=30  （盯真实市场的信号）`);
