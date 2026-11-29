// 部署新版护栏（回调 gas 120 万）并接到金库，然后触发一次真实买入
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const gArt = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8'));
const vAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;

const OLD = STATE['lasna:WindowGuardThrottled'];
const VAULT = STATE['sepolia:AutoBuyVault'];
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const GP = 102_000_000_000n;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const bal = async (a) => Number(await pub.getBalance({ address: a })) / 1e18;
console.log(`旧护栏余额 ${(await bal(OLD)).toFixed(4)}  签名 ${(await bal(account.address)).toFixed(4)}`);

// 取回旧护栏的燃料
const hw = await wal.writeContract({ address: OLD, abi: gArt.abi, functionName: 'withdrawAll', args: [], gasPrice: GP, gas: 80_000n });
const rcw = await pub.waitForTransactionReceipt({ hash: hw });
console.log(`withdrawAll 旧护栏：${rcw.status}  签名 ${(await bal(account.address)).toFixed(4)}`);

const DEPLOY_GAS = 2_000_000n;
const fuel = Math.floor(((await bal(account.address)) - Number(DEPLOY_GAS * GP) / 1e18 - 0.02) * 1000) / 1000;
console.log(`部署新护栏，燃料 ${fuel}`);

const h = await wal.deployContract({
  abi: gArt.abi, bytecode: gArt.bytecode,
  args: [11155111n, 11155111n, POOL_A, POOL_B, BigInt(SWAP), VAULT, 30n, 2n],
  value: parseEther(fuel.toFixed(3)), gasPrice: GP, gas: DEPLOY_GAS,
});
const rc = await pub.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const G = rc.contractAddress;
console.log(`新护栏 ${G}  gasUsed ${rc.gasUsed}`);
await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: G, abi: gArt.abi, functionName: 'setCooldown', args: [0n], gasPrice: GP, gas: 80_000n }) });
await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: G, abi: gArt.abi, functionName: 'setMaxSelfFundTotal', args: [parseEther((fuel * 0.95).toFixed(3))], gasPrice: GP, gas: 80_000n }) });
console.log(`参数：地板 ${await pub.readContract({ address: G, abi: gArt.abi, functionName: 'minGapBps' })}bps / 确认 ${await pub.readContract({ address: G, abi: gArt.abi, functionName: 'confirmBlocks' })} / 冷却 0 / 回调 gas ${await pub.readContract({ address: G, abi: gArt.abi, functionName: 'CALLBACK_GAS' })}`);

// 金库认新护栏
const hv = await evWal.writeContract({ address: VAULT, abi: vAbi, functionName: 'setCallbackSender', args: [G], gas: 200_000n });
const rcv = await ev.waitForTransactionReceipt({ hash: hv });
console.log(`金库 callbackSender → 新护栏：${rcv.status}  现值 ${await ev.readContract({ address: VAULT, abi: vAbi, functionName: 'callbackSender' })}`);

STATE['lasna:WindowGuardBuy'] = G;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log('已写入 deploy-state.json（lasna:WindowGuardBuy）');
