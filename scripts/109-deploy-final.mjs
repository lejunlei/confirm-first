// 部署最终版：自给自足 + 预算闸 + 可取回（withdraw），部署即开机（构造函数已订阅）
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const FUEL = parseEther(process.argv.find((a) => a.startsWith('--fuel='))?.split('=')[1] ?? '0.01');
const CAP = parseEther(process.argv.find((a) => a.startsWith('--cap='))?.split('=')[1] ?? '0.01');

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const REC = STATE['sepolia:LoopRecorderV3'];
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));

const bal = Number(await pub.getBalance({ address: account.address })) / 1e18;
const GAS_PRICE = 102_000_000_000n;
const GAS = 1_850_000n;
console.log(`签名余额 ${bal.toFixed(4)} lREACT  燃料 ${Number(FUEL) / 1e18}  预算闸 ${Number(CAP) / 1e18}`);
console.log(`预计最坏花费 ${(Number(GAS * GAS_PRICE) / 1e18 + Number(FUEL) / 1e18).toFixed(4)} lREACT`);

const g = art('WindowGuardV3');
const h = await wal.deployContract({
  abi: g.abi, bytecode: g.bytecode,
  args: [11155111n, 11155111n, POOL_A, POOL_B, BigInt(SWAP), REC, 30n, 2n],
  value: FUEL,
  gasPrice: GAS_PRICE, gas: GAS,
});
const rc = await pub.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const guard = rc.contractAddress;
console.log(`最终版护栏 ${guard}`);
console.log(`  tx ${h}  gasUsed ${rc.gasUsed}`);

const gabi = g.abi;
const txCap = await wal.writeContract({ address: guard, abi: gabi, functionName: 'setMaxSelfFundTotal', args: [CAP], gasPrice: GAS_PRICE, gas: 120_000n });
await pub.waitForTransactionReceipt({ hash: txCap });

const read = async (fn) => (await pub.readContract({ address: guard, abi: gabi, functionName: fn })).toString();
console.log(`  自己余额 ${(Number(await pub.getBalance({ address: guard })) / 1e18).toFixed(4)}  预算上限 ${await read('maxSelfFundTotal')}`);
console.log(`  参数 地板 ${await read('minGapBps')}bps / 确认 ${await read('confirmBlocks')} 块`);
console.log(`  取回出口 withdraw(amount) / withdrawAll()`);

STATE['lasna:WindowGuardFinal'] = guard;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log('已写入 deploy-state.json（lasna:WindowGuardFinal）');
