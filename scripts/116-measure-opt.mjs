// 制造两笔真实成交推进候选，然后量 Fired 那次 react 交易的 gas
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardOpt'];
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const evPub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });

const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const num = async (fn) => Number(await las.readContract({ address: GUARD, abi: gabi, functionName: fn }));
const state = async () => `候选 ${await num('candidateCount')} 作废 ${await num('expiredCount')} 开火 ${await num('firedCount')} 自补 ${await num('topUpCount')}`;

const u = await evPub.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
const ap = await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] });
await evPub.waitForTransactionReceipt({ hash: ap });

console.log('触发前：', await state());
for (let i = 0; i < 3; i++) {
  const amt = u / 10n;
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: amt, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 350_000n });
  const rc = await evPub.waitForTransactionReceipt({ hash: h });
  console.log(`  swap #${i + 1} 块 ${rc.blockNumber}`);
  await new Promise((r) => setTimeout(r, 1200));
}

for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  console.log(`+${(i + 1) * 5}s`, await state());
  if ((await num('firedCount')) > 0) break;
}

// 量最后一次 Fired 事件所在交易的 gas
const ev = gabi.find((x) => x.type === 'event' && x.name === 'Fired');
const sig = `event Fired(${ev.inputs.map((i2) => `${i2.type}${i2.indexed ? ' indexed' : ''} ${i2.name}`).join(',')})`;
const head = Number(await las.getBlockNumber());
const logs = await las.getLogs({ address: GUARD, event: parseAbiItem(sig), fromBlock: BigInt(head - 300), toBlock: BigInt(head) });
if (logs.length) {
  const rc = await las.getTransactionReceipt({ hash: logs.at(-1).transactionHash });
  const cost = Number(rc.gasUsed) * 102e-9;
  console.log(`\nFired 那次 react：gasUsed ${rc.gasUsed}  成本 ≈ ${cost.toFixed(5)} lREACT`);
  console.log(`  优化前典型 128,405（≈0.0131）→ 省 ${((1 - Number(rc.gasUsed) / 128405) * 100).toFixed(1)}%`);
} else {
  console.log('\n窗口内没有 Fired 事件');
}
