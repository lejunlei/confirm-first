// 收尾四步：修 state → 补储备 → setRecorder → 触发真实回调看 Bought
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseAbiItem, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const VAULT_OK = '0x9a5d9fba1ee5f43f513254b66807c28dbffd9138'; // debugBuy 已成功验证
const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const G = STATE['lasna:WindowGuardBuy'];
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const vAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;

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
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const lasBal = async () => Number(await las.getBalance({ address: account.address })) / 1e18;
const reserves = async () => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: SY, data: keccak256(toBytes('reserves(address)')).slice(0, 10) + G.slice(2).padStart(64, '0') }, 'latest'] }) });
  return Number(BigInt((await r.json()).result)) / 1e18;
};
const vnum = async (fn) => await ev.readContract({ address: VAULT_OK, abi: vAbi, functionName: fn });

// 1) 修 state
STATE['sepolia:AutoBuyVault'] = VAULT_OK;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log(`① state 已修正为 ${VAULT_OK}`);

// 2) 补 lREACT + 储备
console.log(`② 签名 lREACT ${(await lasBal()).toFixed(4)}  储备 ${(await reserves()).toFixed(4)}`);
if ((await lasBal()) < 0.05) {
  const h = await lasWal.writeContract({ address: G, abi: gAbi, functionName: 'withdraw', args: [parseEther('0.2')], gasPrice: GP, gas: 60_000n });
  const rc = await las.waitForTransactionReceipt({ hash: h });
  console.log(`   withdraw 0.2 → ${rc.status}  签名 ${(await lasBal()).toFixed(4)}`);
}
if ((await reserves()) < 0.25) {
  const b = await lasBal();
  const want = Math.min(0.15, Math.max(0, b - 0.03));
  if (want > 0.01) {
    const h = await lasWal.writeContract({ address: SY, abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'r', type: 'address' }], outputs: [] }], functionName: 'depositTo', args: [G], value: parseEther(want.toFixed(3)), gasPrice: GP, gas: 80_000n });
    const rc = await las.waitForTransactionReceipt({ hash: h });
    console.log(`   depositTo ${want.toFixed(3)} → ${rc.status}  储备 ${(await reserves()).toFixed(4)}  签名 ${(await lasBal()).toFixed(4)}`);
  } else {
    console.log(`   余额不足以补储备（${b.toFixed(4)}）`);
  }
}

// 3) setRecorder → 新金库
const h3 = await lasWal.writeContract({ address: G, abi: gAbi, functionName: 'setRecorder', args: [VAULT_OK], gasPrice: GP, gas: 80_000n });
const rc3 = await las.waitForTransactionReceipt({ hash: h3 });
console.log(`③ setRecorder → ${rc3.status}  现值 ${await las.readContract({ address: G, abi: gAbi, functionName: 'recorder' })}`);

// 4) 触发真实回调
console.log(`\n④ 触发：金库 USDC ${(Number(await vnum('usdcBalance')) / 1e6).toFixed(4)} / buyAmount ${(Number(await vnum('buyAmount')) / 1e6).toFixed(4)} / 已买 ${await vnum('buys')} 次`);
const vBal = await ev.readContract({ address: VAULT_OK, abi: vAbi, functionName: 'usdcBalance' });
await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: VAULT_OK, abi: vAbi, functionName: 'withdrawUSDC', args: [vBal / 3n], gas: 200_000n }) });
const signBal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
console.log(`   取出 ${(Number(vBal / 3n) / 1e6).toFixed(4)} USDC 做行情，签名 USDC ${(Number(signBal) / 1e6).toFixed(4)}`);
await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });

const gnum = async (fn) => Number(await las.readContract({ address: G, abi: gAbi, functionName: fn }));
for (let i = 0; i < 3; i++) {
  const amt = signBal / 4n;
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: amt, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 900_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`   swap#${i + 1} 块 ${rc.blockNumber} ${rc.status}`);
  await new Promise((r) => setTimeout(r, 27000));
  console.log(`     +27s 护栏 候选${await gnum('candidateCount')}/开火${await gnum('firedCount')} | 金库 买${await vnum('buys')} WETH ${(Number(await vnum('wethBalance')) / 1e18).toFixed(10)} 跳过${await vnum('skipped')}`);
  if (Number(await vnum('buys')) > 0) { console.log('\n✅ 回调买入成功'); break; }
}

// 5) 若买入，找那次回调的代理交易
const buys = Number(await vnum('buys'));
if (buys > 0) {
  const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
  const head = Number(await ev.getBlockNumber());
  for (let b = head - 60; b <= head; b++) {
    const blk = await ev.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
    for (const tx of blk.transactions) {
      if ((tx.to || '').toLowerCase() !== PROXY.toLowerCase()) continue;
      const rc = await ev.getTransactionReceipt({ hash: tx.hash });
      const hit = rc.logs.some((l) => (l.address || '').toLowerCase() === VAULT_OK.toLowerCase());
      if (hit) console.log(`🎯 回调交易 块 ${b} status ${rc.status} gasUsed ${rc.gasUsed} tx ${tx.hash}`);
    }
  }
}
