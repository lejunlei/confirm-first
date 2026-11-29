// 复盘：过去 N 小时两只池子的大额成交（谁打的、多大、何时）+ 护栏反应
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, keccak256, toBytes, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardThrottled'];
const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const HOURS = Number(process.argv.find((a) => a.startsWith('--hours='))?.split('=')[1] ?? 3);
const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const POOLS = [['0.05%', '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1'], ['0.30%', '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50']];
const SWAP_SIG = 'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)';
const SWAP = parseAbiItem(SWAP_SIG);
const head = Number(await ev.getBlockNumber());
const from = head - HOURS * 300;
const nowTs = BigInt(Math.floor(Date.now() / 1000));

console.log(`窗口：块 ${from} .. ${head}（约 ${HOURS} 小时）\n`);

const rows = [];
for (const [name, addr] of POOLS) {
  for (let s = from; s <= head; s += 1900) {
    const e = Math.min(s + 1899, head);
    const logs = await ev.getLogs({ address: addr, event: SWAP, fromBlock: BigInt(s), toBlock: BigInt(e) });
    for (const l of logs) {
      const a0 = l.args.amount0 ?? 0n;
      const a1 = l.args.amount1 ?? 0n;
      const m0 = Math.abs(Number(a0)) / 1e6;  // USDC
      const m1 = Math.abs(Number(a1)) / 1e18; // WETH
      const sender = l.args.sender ?? '0x';
      rows.push({ pool: name, block: Number(l.blockNumber), tx: l.transactionHash, sender, usdc: m0, weth: m1, notional: Math.max(m0, m1 * 39000) });
    }
  }
}
rows.sort((a, b) => a.block - b.block);
console.log(`成交总数 ${rows.length}`);
const big = rows.filter((r) => r.notional > 20).sort((a, b) => b.notional - a.notional);
console.log(`\n成交额 > $20 的（按规模倒序，前 12 笔）：`);
for (const r of big.slice(0, 12)) {
  console.log(`  块 ${r.block}  ${r.pool}  ${r.usdc.toFixed(0)} USDC / ${r.weth.toFixed(4)} WETH  ≈$${r.notional.toFixed(0)}  from ${r.sender.slice(0, 10)}…  tx ${r.tx.slice(0, 10)}…`);
}

// 时间线首尾
if (rows.length) {
  const first = rows[0], last = rows.at(-1);
  const b1 = await ev.getBlock({ blockNumber: BigInt(first.block) });
  const b2 = await ev.getBlock({ blockNumber: BigInt(last.block) });
  console.log(`\n首笔 ${Math.round(Number(nowTs - b1.timestamp) / 60)} 分钟前，末笔 ${Math.round(Number(nowTs - b2.timestamp) / 60)} 分钟前`);
}

// 护栏这段时间有没有开火
const num = async (f) => Number(await las.readContract({ address: G, abi, functionName: f }));
console.log(`\n护栏 ${G}`);
console.log(`  计数 候选 ${await num('candidateCount')} 作废 ${await num('expiredCount')} 开火 ${await num('firedCount')} 自补 ${await num('topUpCount')}`);
const headLas = Number(await las.getBlockNumber());
for (const name of ['CandidateOpened', 'CandidateExpired', 'Fired', 'SelfFunded']) {
  const e2 = abi.find((x) => x.type === 'event' && x.name === name);
  const sig = `event ${name}(${e2.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
  const logs = await las.getLogs({ address: G, event: parseAbiItem(sig), fromBlock: BigInt(headLas - 3000), toBlock: BigInt(headLas) });
  if (logs.length) {
    console.log(`  ${name}: ${logs.length} 次`);
    for (const l of logs.slice(-4)) console.log(`     Lasna 块 ${l.blockNumber} ${JSON.stringify(l.args, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`);
  }
}
