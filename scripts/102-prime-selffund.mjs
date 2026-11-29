// 给新版护栏预热两个池子（谁没见过就补一笔真实 swap），然后看计数与自动补给
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardSelfFund'];

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const evPub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });

const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const show = async (label) => {
  const a = await raw(GUARD, sel('poolA()'));
  const b = await raw(GUARD, sel('poolB()'));
  const bal = Number(await las.getBalance({ address: GUARD })) / 1e18;
  const num = async (fn) => Number(await las.readContract({ address: GUARD, abi: gabi, functionName: fn }));
  const [tu, tt, c, e, f] = await Promise.all([num('topUpCount'), num('topUpTotal'), num('candidateCount'), num('expiredCount'), num('firedCount')]);
  const res = await raw('0x8888888888888888888888888888888888888888', sel('reserves(address)') + GUARD.slice(2).padStart(64, '0'));
  console.log(`${label}`);
  console.log(`  seen A=${a ? Number(a[2]) : '—'} B=${b ? Number(b[2]) : '—'}   余额 ${bal.toFixed(4)}  储备 ${res ? (Number(res[0]) / 1e18).toFixed(4) : '—'}  自动补给 ${tu} 次/${(tt / 1e18).toFixed(3)}`);
  console.log(`  计数 候选 ${c} / 作废 ${e} / 开火 ${f}`);
  return { seenA: a ? Number(a[2]) === 1 : false, seenB: b ? Number(b[2]) === 1 : false };
};

const st = await show('【预热前】');
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const wethAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);
const usdcAbi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

const swap = async (fee, useWeth) => {
  if (useWeth) {
    const w = await evPub.readContract({ address: WETH, abi: wethAbi, functionName: 'balanceOf', args: [account.address] });
    const amt = w > 10n ** 15n ? 10n ** 15n : w / 3n;
    const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: WETH, tokenOut: USDC, fee, recipient: account.address, amountIn: amt, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 350_000n });
    return evPub.waitForTransactionReceipt({ hash: h });
  }
  const u = await evPub.readContract({ address: USDC, abi: usdcAbi, functionName: 'balanceOf', args: [account.address] });
  const amt = u / 4n;
  const ap = await evWal.writeContract({ address: USDC, abi: usdcAbi, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] });
  await evPub.waitForTransactionReceipt({ hash: ap });
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee, recipient: account.address, amountIn: amt, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 350_000n });
  return evPub.waitForTransactionReceipt({ hash: h });
};

if (!st.seenA) {
  const rc = await swap(500, true);
  console.log(`  打 0.05% 池：${rc.status} 块 ${rc.blockNumber}`);
}
if (!st.seenB) {
  const rc = await swap(3000, false);
  console.log(`  打 0.30% 池：${rc.status} 块 ${rc.blockNumber}`);
}

for (let i = 1; i <= 8; i++) {
  await new Promise((r) => setTimeout(r, 6000));
  const s = await show(`【+${i * 6}s】`);
  if (s.seenA && s.seenB) break;
}
void POOL_A; void POOL_B;
