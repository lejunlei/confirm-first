// 部署「自给自足」版护栏：lREACT 存在合约自己的余额里，由 react() 自动划进储备
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'; // 0.05%
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50'; // 0.30%
const REC = STATE['sepolia:LoopRecorderV3'];
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const SYSTEM = '0x8888888888888888888888888888888888888888';
const FUEL = parseEther('0.35'); // 放进合约自己余额的「燃料」

console.log(`签名余额 ${(Number(await pub.getBalance({ address: account.address })) / 1e18).toFixed(4)} lREACT`);
console.log(`记录合约 ${REC}`);

const g = art('WindowGuardV3');
const hash = await wal.deployContract({
  abi: g.abi, bytecode: g.bytecode,
  args: [11155111n, 11155111n, POOL_A, POOL_B, BigInt(SWAP), REC, 50n, 2n],
  value: FUEL,
  gasPrice: 110_000_000_000n, gas: 2_000_000n,
});
const rc = await pub.waitForTransactionReceipt({ hash });
if (rc.status !== 'success') throw new Error('部署失败');
const guard = rc.contractAddress;
console.log(`新护栏 ${guard}  tx ${hash.slice(0, 14)}…`);

const gabi = g.abi;
const read = async (fn) => (await pub.readContract({ address: guard, abi: gabi, functionName: fn })).toString();
console.log(`  自己的余额  ${(Number(await pub.getBalance({ address: guard })) / 1e18).toFixed(4)} lREACT`);
console.log(`  初始储备    ${await read('topUpCount')} 次补过 / 累计 ${await read('topUpTotal')}`);

// 记录合约要认这个新护栏
const recAbi = art('LoopRecorderLite').abi;
const setCb = await import('viem').then(({ createWalletClient: cw, createPublicClient: cp, http: h }) => null);
void setCb;

STATE['lasna:WindowGuardSelfFund'] = guard;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log(`\n已写入 deploy-state.json（lasna:WindowGuardSelfFund）`);
console.log(`下一步：等下一个 Swap 事件，react() 会自动把余额划进储备；之后查 topUpCount / reserves 验证。`);
console.log(`SYSTEM=${SYSTEM}`);
