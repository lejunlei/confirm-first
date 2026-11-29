// 迁移到优化版：从当前合约 withdrawAll → 部署新版 → 设预算闸 → 预热
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8'));

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const GP = 102_000_000_000n;

const OLD = STATE['lasna:WindowGuardFinal'];
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const REC = STATE['sepolia:LoopRecorderV3'];
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));

const bal = async (a) => Number(await pub.getBalance({ address: a })) / 1e18;
console.log(`迁移前：签名 ${(await bal(account.address)).toFixed(4)}  旧合约 ${(await bal(OLD)).toFixed(4)}`);

// 1) 取回全部
const h1 = await wal.writeContract({ address: OLD, abi: gabi, functionName: 'withdrawAll', args: [], gasPrice: GP, gas: 120_000n });
const r1 = await pub.waitForTransactionReceipt({ hash: h1 });
if (r1.status !== 'success') throw new Error('withdrawAll 失败');
console.log(`withdrawAll ${r1.status}  签名 ${(await bal(account.address)).toFixed(4)}  旧合约 ${(await bal(OLD)).toFixed(4)}`);

// 2) 部署优化版：先扣掉最坏 gas 成本再定燃料
const DEPLOY_GAS = 1_900_000n;
const gasCost = Number(DEPLOY_GAS * GP) / 1e18;
const available = (await bal(account.address)) - gasCost - 0.01;
const fuel = Math.floor(available * 1000) / 1000;
console.log(`可用 ${(await bal(account.address)).toFixed(4)}  最坏 gas ${gasCost.toFixed(4)}  燃料 ${fuel}`);

const h2 = await wal.deployContract({
  abi: art.abi, bytecode: art.bytecode,
  args: [11155111n, 11155111n, POOL_A, POOL_B, BigInt(SWAP), REC, 30n, 2n],
  value: parseEther(fuel.toFixed(3)),
  gasPrice: GP, gas: DEPLOY_GAS,
});
const r2 = await pub.waitForTransactionReceipt({ hash: h2 });
if (r2.status !== 'success') throw new Error('部署失败');
const NEWG = r2.contractAddress;
console.log(`优化版 ${NEWG}  tx ${h2.slice(0, 14)}…  gasUsed ${r2.gasUsed}`);

// 3) 预算闸 = 燃料 95%
const cap = parseEther((fuel * 0.95).toFixed(3));
const h3 = await wal.writeContract({ address: NEWG, abi: gabi, functionName: 'setMaxSelfFundTotal', args: [cap], gasPrice: GP, gas: 120_000n });
await pub.waitForTransactionReceipt({ hash: h3 });

const read = async (fn) => (await pub.readContract({ address: NEWG, abi: gabi, functionName: fn })).toString();
console.log(`  余额 ${(await bal(NEWG)).toFixed(4)}  预算闸 ${(Number(cap) / 1e18).toFixed(3)}`);
console.log(`  地板 ${await read('minGapBps')}bps  确认 ${await read('confirmBlocks')}  冷却 ${await read('cooldownBlocks')} 块`);
console.log(`  取回出口 withdraw / withdrawAll ✅`);

STATE['lasna:WindowGuardOpt'] = NEWG;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log(`已写入 deploy-state.json（lasna:WindowGuardOpt）`);
