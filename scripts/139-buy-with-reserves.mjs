// 补足储备后触发一次，验证「回调 → 真买入」
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const V = STATE['sepolia:AutoBuyVault'];
const G = STATE['lasna:WindowGuardBuy'];
const vAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const GP = 102_000_000_000n;
const SY = '0x8888888888888888888888888888888888888888';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const lasBal = async (a) => Number(await las.getBalance({ address: a })) / 1e18;
const reserves = async () => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: SY, data: keccak256(toBytes('reserves(address)')).slice(0, 10) + G.slice(2).padStart(64, '0') }, 'latest'] }) });
  return Number(BigInt((await r.json()).result)) / 1e18;
};
const vnum = async (fn) => await ev.readContract({ address: V, abi: vAbi, functionName: fn });

console.log(`起始：签名 ${(await lasBal(account.address)).toFixed(4)}  护栏 ${(await lasBal(G)).toFixed(4)}  储备 ${(await reserves()).toFixed(4)}`);
if ((await lasBal(account.address)) < 0.03) {
  const h = await lasWal.writeContract({ address: G, abi: gAbi, functionName: 'withdraw', args: [parseEther('0.2')], gasPrice: GP, gas: 60_000n });
  await las.waitForTransactionReceipt({ hash: h });
  console.log(`  取回 0.2 → 签名 ${(await lasBal(account.address)).toFixed(4)}`);
}
const target = 0.25;
const need = target - (await reserves());
if (need > 0.01) {
  const v = Math.min(need, (await lasBal(account.address)) - 0.02);
  const h = await lasWal.writeContract({ address: SY, abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'r', type: 'address' }], outputs: [] }], functionName: 'depositTo', args: [G], value: parseEther(v.toFixed(3)), gasPrice: GP, gas: 80_000n });
  await las.waitForTransactionReceipt({ hash: h });
  console.log(`  充储备 ${v.toFixed(3)} → ${(await reserves()).toFixed(4)}（够 ${Math.floor((await reserves()) / 0.033)} 次回调）`);
}

console.log(`金库 USDC ${(Number(await vnum('usdcBalance')) / 1e6).toFixed(4)}  buyAmount ${(Number(await vnum('buyAmount')) / 1e6).toFixed(4)}  已买 ${await vnum('buys')} 跳过 ${await vnum('skipped')}`);
const buys0 = Number(await vnum('buys'));
const head0 = Number(await ev.getBlockNumber());

// 造一笔行情（USDC 不够就从金库取）
let bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
if (bal < 2000n) {
  const h = await evWal.writeContract({ address: V, abi: vAbi, functionName: 'withdrawUSDC', args: [(await vnum('usdcBalance')) / 3n], gas: 200_000n });
  await ev.waitForTransactionReceipt({ hash: h });
  bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
}
await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });

for (let i = 0; i < 3; i++) {
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: bal / 4n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 900_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  swap#${i + 1} 块 ${rc.blockNumber}`);
  await new Promise((r) => setTimeout(r, 30000));
  const b = Number(await vnum('buys'));
  console.log(`    +30s 储备 ${(await reserves()).toFixed(4)} | 买 ${b} 跳过 ${await vnum('skipped')} WETH ${(Number(await vnum('wethBalance')) / 1e18).toFixed(10)}`);
  if (b > buys0) { console.log('\n✅✅ 回调 → 真买入 打通'); break; }
}

const head = Number(await ev.getBlockNumber());
for (let b = head0; b <= head; b++) {
  const blk = await ev.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
  for (const tx of blk.transactions) {
    if ((tx.to || '').toLowerCase() !== PROXY.toLowerCase()) continue;
    const rc = await ev.getTransactionReceipt({ hash: tx.hash });
    const hit = rc.logs.some((l) => (l.address || '').toLowerCase() === V.toLowerCase());
    if (hit) console.log(`🎯 回调交易 块 ${b} status ${rc.status} gasUsed ${rc.gasUsed} tx ${tx.hash}`);
  }
}
console.log(`\n最终：买 ${await vnum('buys')} 次 / 花 ${(Number(await vnum('totalSpentUsdc')) / 1e6).toFixed(4)} USDC / 得 ${(Number(await vnum('totalBoughtWeth')) / 1e18).toFixed(10)} WETH / 跳过 ${await vnum('skipped')}`);
