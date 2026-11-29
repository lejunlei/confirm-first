// 核实：护栏是否在这段 23% 缺口里开过火、金库是否真买、缺口持续多久
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, keccak256, toBytes, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardBuy'];
const V = STATE['sepolia:AutoBuyVault'];
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const vAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const gnum = async (f) => Number(await las.readContract({ address: G, abi: gAbi, functionName: f }));
const vnum = async (f) => await ev.readContract({ address: V, abi: vAbi, functionName: f });

// 1) 护栏侧
const headLas = Number(await las.getBlockNumber());
const lastFire = Number(await las.readContract({ address: G, abi: gAbi, functionName: 'lastFireBlock' }));
const cd = Number(await las.readContract({ address: G, abi: gAbi, functionName: 'cooldownBlocks' }));
const res = await raw('0x8888888888888888888888888888888888888888', sel('reserves(address)') + G.slice(2).padStart(64, '0'));
console.log(`护栏 候选 ${await gnum('candidateCount')} / 开火 ${await gnum('firedCount')}   储备 ${(Number(res[0]) / 1e18).toFixed(4)}`);
console.log(`地板 ${await las.readContract({ address: G, abi: gAbi, functionName: 'minGapBps' })}bps  确认 ${await las.readContract({ address: G, abi: gAbi, functionName: 'confirmBlocks' })}  冷却 ${cd} 块`);

// 2) 它自己存的价差 vs 实时
const a = await raw(G, sel('poolAInfo()'));
const b = await raw(G, sel('poolBInfo()'));
if (a && b && a[1] > 0n && b[1] > 0n) {
  const big = a[1] > b[1] ? a[1] : b[1], small = a[1] > b[1] ? b[1] : a[1];
  const r = (big * 10n ** 18n) / small;
  const gap = Number((((r * r) / 10n ** 18n - 10n ** 18n) * 10000n) / 10n ** 18n);
  console.log(`护栏内部价差 ${gap} bps（${(gap / 100).toFixed(2)}%）  A.seen=${Number(a[2])} B.seen=${Number(b[2])}`);
}

// 3) 最近开火事件的时间线
const evDef = gAbi.find((x) => x.type === 'event' && x.name === 'Fired');
const sig = `event Fired(${evDef.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
const fires = await las.getLogs({ address: G, event: parseAbiItem(sig), fromBlock: BigInt(headLas - 6000), toBlock: BigInt(headLas) });
console.log(`\n最近 ${fires.length} 次开火：`);
for (const f of fires.slice(-5)) {
  const blk = await las.getBlock({ blockNumber: f.blockNumber });
  console.log(`  Lasna ${f.blockNumber}  源块 ${f.args.originBlock}  gap ${Number(f.args.gapBps) / 100}%  age ${f.args.ageBlocks}  ${new Date(Number(blk.timestamp) * 1000).toISOString().slice(11, 19)}`);
}
if (lastFire) console.log(`上次开火（源块）${lastFire}  冷却到 ${lastFire + cd}`);

// 4) 金库侧
console.log(`\n金库 buys ${await vnum('buys')}  skipped ${await vnum('skipped')}  花费 ${(Number(await vnum('totalSpentUsdc')) / 1e6).toFixed(4)} USDC  持仓 ${(Number(await vnum('wethBalance')) / 1e18).toFixed(8)} WETH  USDC 余 ${(Number(await vnum('usdcBalance')) / 1e6).toFixed(4)}`);

// 5) 金库的 Bought 事件（有几次、什么价）
const bEv = vAbi.find((x) => x.type === 'event' && x.name === 'Bought');
const bsig = `event Bought(${bEv.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
const bought = await ev.getLogs({ address: V, event: parseAbiItem(bsig), fromBlock: 0n, toBlock: 'latest' }).catch(() => []);
console.log(`\n金库 Bought 事件 ${bought.length} 条：`);
for (const x of bought) {
  console.log(`  USDC ${(Number(x.args.usdcIn) / 1e6).toFixed(4)} → WETH ${(Number(x.args.wethOut) / 1e18).toFixed(8)}  价 ${(Number(x.args.priceE18) / 1e18).toFixed(0)}  gap ${Number(x.args.peakGapBps) / 100}%`);
}
