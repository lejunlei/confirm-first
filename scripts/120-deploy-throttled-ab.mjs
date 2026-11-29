// 部署节流版，并在同一合约内做 A/B：fundCheckInterval=0（每次查） vs 100（节流）
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseAbiItem, keccak256, toBytes, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8'));
const gabi = art.abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const evPub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const GP = 102_000_000_000n;

const PREV = STATE['lasna:WindowGuardOpt'];
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const REC = STATE['sepolia:LoopRecorderV3'];
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const bal = async (a) => Number(await pub.getBalance({ address: a })) / 1e18;
console.log(`迁移前 签名 ${(await bal(account.address)).toFixed(4)}  旧合约 ${(await bal(PREV)).toFixed(4)}`);

const h1 = await wal.writeContract({ address: PREV, abi: gabi, functionName: 'withdrawAll', args: [], gasPrice: GP, gas: 120_000n });
await pub.waitForTransactionReceipt({ hash: h1 });
console.log(`withdrawAll 后 签名 ${(await bal(account.address)).toFixed(4)}`);

const DEPLOY_GAS = 2_200_000n;
const gasCost = Number(DEPLOY_GAS * GP) / 1e18;
const fuel = Math.floor(((await bal(account.address)) - gasCost - 0.02) * 1000) / 1000;
console.log(`燃料 ${fuel}（合约 ${(art.bytecode.length - 2) / 2} bytes，最坏 gas ${gasCost.toFixed(4)}）`);

const h2 = await wal.deployContract({
  abi: gabi, bytecode: art.bytecode,
  args: [11155111n, 11155111n, POOL_A, POOL_B, BigInt(SWAP), REC, 30n, 2n],
  value: parseEther(fuel.toFixed(3)), gasPrice: GP, gas: DEPLOY_GAS,
});
const r2 = await pub.waitForTransactionReceipt({ hash: h2 });
if (r2.status !== 'success') throw new Error('部署失败');
const G = r2.contractAddress;
console.log(`节流版 ${G}  gasUsed ${r2.gasUsed}`);
STATE['lasna:WindowGuardThrottled'] = G;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));

await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: G, abi: gabi, functionName: 'setMaxSelfFundTotal', args: [parseEther((fuel * 0.95).toFixed(3))], gasPrice: GP, gas: 120_000n }) });

const num = async (fn) => Number(await pub.readContract({ address: G, abi: gabi, functionName: fn }));
const swap = async (fee) => {
  const u = await evPub.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
  await evPub.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee, recipient: account.address, amountIn: u / 12n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 350_000n });
  return evPub.waitForTransactionReceipt({ hash: h });
};

// 预热两池
await swap(500);
await swap(3000);
console.log('预热完成，等首个候选');

const fireGas = async () => {
  const head = Number(await pub.getBlockNumber());
  const ev = gabi.find((x) => x.type === 'event' && x.name === 'Fired');
  const sig = `event Fired(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
  const logs = await pub.getLogs({ address: G, event: parseAbiItem(sig), fromBlock: BigInt(head - 120), toBlock: BigInt(head) });
  const out = [];
  for (const l of logs) {
    const rc = await pub.getTransactionReceipt({ hash: l.transactionHash });
    out.push(Number(rc.gasUsed));
  }
  return out;
};

async function round(interval, label, n = 3) {
  await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: G, abi: gabi, functionName: 'setFundCheckInterval', args: [BigInt(interval)], gasPrice: GP, gas: 120_000n }) });
  await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: G, abi: gabi, functionName: 'setCooldown', args: [0n], gasPrice: GP, gas: 120_000n }) });
  const f0 = await num('firedCount');
  for (let i = 0; i < n; i++) {
    await swap(500);
    await new Promise((r) => setTimeout(r, 1500));
    await swap(500);
    await new Promise((r) => setTimeout(r, 5000));
  }
  const gases = await fireGas();
  gases.sort((a, b) => a - b);
  const med = gases[Math.floor(gases.length / 2)];
  console.log(`${label}: 开火 ${await num('firedCount') - f0} 次，样本 gas [${gases.join(', ')}]，中位 ${med ?? '—'}`);
  return med;
}

const a = await round(0, 'A 每次查（interval=0）');
const b = await round(100, 'B 节流（interval=100）');
if (a && b) console.log(`\n差值 ${b - a} gas（负数=节流更省），约 ${((b - a) * 102e-9).toFixed(5)} lREACT/次`);
console.log(`合约余额 ${(await bal(G)).toFixed(4)}  自补 ${await num('topUpCount')} 次/${((await num('topUpTotal')) / 1e18).toFixed(3)}`);
