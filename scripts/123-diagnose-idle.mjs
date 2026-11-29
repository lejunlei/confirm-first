// 诊断"没有变化"：是没输入，还是卡死
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, keccak256, toBytes, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardThrottled'];
const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const RPC = 'https://ethereum-sepolia.publicnode.com';
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const pad = (a) => a.slice(2).padStart(64, '0');
const n = async (f) => Number(await las.readContract({ address: G, abi, functionName: f }));

// 1) 源链：两池最近一笔 Swap 在哪
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const headOrigin = Number(await ev.getBlockNumber());
const now = BigInt(Math.floor(Date.now() / 1000));
console.log(`源链（Ethereum Sepolia）当前块 ${headOrigin}`);
for (const [name, addr] of [['0.05%', '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'], ['0.30%', '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50']]) {
  let last = null;
  for (let i = 0; i < 12 && !last; i++) {
    const to = headOrigin - i * 200;
    const from = to - 199;
    const logs = await ev.getLogs({ address: addr, topics: [SWAP], fromBlock: BigInt(from), toBlock: BigInt(to) });
    if (logs.length) last = logs.at(-1);
  }
  if (last) {
    const b = await ev.getBlock({ blockNumber: last.blockNumber });
    console.log(`  ${name} 最后一笔 Swap：块 ${last.blockNumber}（${Math.round(Number(now - b.timestamp) / 60)} 分钟前）`);
  } else {
    console.log(`  ${name} 最近 2400 块内没有 Swap`);
  }
}
const recent = await ev.getLogs({ address: '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1', topics: [SWAP], fromBlock: BigInt(headOrigin - 200), toBlock: BigInt(headOrigin) });
console.log(`  0.05% 最近 200 块内 ${recent.length} 笔`);

// 2) 护栏：是否还在订、有没有欠费、冷却窗口到哪
const headLas = Number(await las.getBlockNumber());
const resW = await raw('0x8888888888888888888888888888888888888888', sel('reserves(address)') + pad(G));
const debtW = await raw('0x8888888888888888888888888888888888888888', sel('debt(address)') + pad(G));
const lastFire = Number(await las.readContract({ address: G, abi, functionName: 'lastFireBlock' }));
const cd = Number(await las.readContract({ address: G, abi, functionName: 'cooldownBlocks' }));
console.log(`\n护栏 ${G}`);
console.log(`  Lasna 当前块 ${headLas}   储备 ${(Number(resW[0]) / 1e18).toFixed(4)}  欠费 ${(Number(debtW[0]) / 1e18).toFixed(6)}`);
console.log(`  上次开火块 ${lastFire}  冷却 ${cd} 块 → 冷却到 ${lastFire + cd} 块（还差 ${Math.max(0, lastFire + cd - headLas)} 块）`);
console.log(`  计数 候选 ${await n('candidateCount')} 作废 ${await n('expiredCount')} 开火 ${await n('firedCount')} 自补 ${await n('topUpCount')}`);
console.log(`  当前价差（从链上 sqrtP 算）: 计算中…`);
const a = await raw(G, sel('poolAInfo()'));
const b = await raw(G, sel('poolBInfo()'));
const sa = a[1], sb = b[1];
const big = sa > sb ? sa : sb, small = sa > sb ? sb : sa;
const r = (big * 10n ** 18n) / small;
const gap = Number((((r * r) / 10n ** 18n - 10n ** 18n) * 10000n) / 10n ** 18n);
console.log(`    价差 ${gap} bps（地板 ${await n('minGapBps')} bps）→ ${gap >= (await n('minGapBps')) ? '高于地板' : '低于地板，不该有动作'}`);
