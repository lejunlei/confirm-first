// 验证优化版：预热 → 触发 → 量出 react 交易的实际 gas，与新口径成本对比
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, parseAbiItem, keccak256, toBytes } from 'viem';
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
const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const num = async (fn) => Number(await las.readContract({ address: GUARD, abi: gabi, functionName: fn }));
const show = async (label) => {
  const a = await raw(GUARD, sel('poolAInfo()'));
  const b = await raw(GUARD, sel('poolBInfo()'));
  const [tu, tt, c, e, f, cd] = await Promise.all([num('topUpCount'), num('topUpTotal'), num('candidateCount'), num('expiredCount'), num('firedCount'), num('cooldownBlocks')]);
  console.log(`${label} 池A见=${a ? Number(a[2]) : '—'} 池B见=${b ? Number(b[2]) : '—'} | 候选 ${c} 作废 ${e} 开火 ${f} | 自补 ${tu}次/${(tt / 1e18).toFixed(3)} | 冷却 ${cd} 块`);
  return { seenA: a ? Number(a[2]) === 1 : false, seenB: b ? Number(b[2]) === 1 : false, c, f };
};

console.log(`优化版 ${GUARD}`);
const st = await show('预热前');

async function swap(fee) {
  const u = await evPub.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
  const amt = u / 6n;
  const ap = await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] });
  await evPub.waitForTransactionReceipt({ hash: ap });
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee, recipient: account.address, amountIn: amt, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 350_000n });
  const rc = await evPub.waitForTransactionReceipt({ hash: h });
  console.log(`  真实 swap fee=${fee / 10000}%  块 ${rc.blockNumber}`);
  return rc.blockNumber;
}
if (!st.seenA) await swap(500);
if (!st.seenB) await swap(3000);

// 等候选出现，然后量那次 react 交易的 gas
for (let i = 1; i <= 10; i++) {
  await new Promise((r) => setTimeout(r, 6000));
  const s = await show(`+${i * 6}s`);
  if (s.c > st.c) {
    const ev = gabi.find((x) => x.type === 'event' && x.name === 'CandidateOpened');
    const sig = `event CandidateOpened(${ev.inputs.map((i2) => `${i2.type}${i2.indexed ? ' indexed' : ''} ${i2.name}`).join(',')})`;
    const head = Number(await las.getBlockNumber());
    const logs = await las.getLogs({ address: GUARD, event: parseAbiItem(sig), fromBlock: BigInt(head - 200), toBlock: BigInt(head) });
    if (logs.length) {
      const tx = logs.at(-1).transactionHash;
      const rc = await las.getTransactionReceipt({ hash: tx });
      const cost = Number(rc.gasUsed) * 102e-9;
      console.log(`\n最近一次 react 交易 gasUsed = ${rc.gasUsed}`);
      console.log(`  成本 ≈ ${cost.toFixed(5)} lREACT   对比优化前典型值 128,405（≈0.0131）`);
      console.log(`  节省 ${((1 - Number(rc.gasUsed) / 128405) * 100).toFixed(1)}%`);
    }
    break;
  }
}
