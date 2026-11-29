// 汇总闭环证据：样本事件 + 三段 tx 哈希 + 环路延迟。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const rec = STATE['sepolia:LoopRecorderLite'];
const pairA = STATE['sepolia:HarnessPair'];
const RC = STATE['lasna:WindowWatcher'];

const pub = createPublicClient({
  chain: sepolia,
  transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }),
});

const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');
const SWAP = parseAbiItem('event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)');

const logs = await pub.getLogs({ address: rec, event: SAMPLE, fromBlock: 0n, toBlock: 'latest' });
console.log(`记录合约 ${rec}`);
console.log(`样本 ${logs.length} 条\n`);

for (const l of logs) {
  const a = l.args;
  const originTx = '0x' + BigInt(a.originTx).toString(16).padStart(64, '0');
  console.log(`样本 @${l.transactionHash}  block ${l.blockNumber}`);
  console.log(`  originBlock ${a.originBlock}   gap ${Number(a.gapBps) / 100}%`);
  console.log(`  originTx    ${originTx}`);
  console.log(`  reactiveTs  ${a.reactiveTs}  (${new Date(Number(a.reactiveTs) * 1000).toISOString()})`);
  console.log(`  callbackTs  ${a.callbackTs}  (${new Date(Number(a.callbackTs) * 1000).toISOString()})`);
  console.log(`  reactive→callback = ${Number(a.callbackTs) - Number(a.reactiveTs)} 秒\n`);
}

// 源事件（我们打的那笔 swap）
const swaps = await pub.getLogs({ address: pairA, event: SWAP, fromBlock: 0n, toBlock: 'latest' });
const lastSwap = swaps.at(-1);
console.log(`pairA 最近 swap: ${lastSwap?.transactionHash} block ${lastSwap?.blockNumber}`);
console.log(`\n打包给 BUIDL 的三段：`);
console.log(`  1) 源事件     ${lastSwap?.transactionHash}`);
console.log(`  2) Reactive   （Lasna，需用 MCP trace 或 reactscan 取）`);
console.log(`  3) 回调落地   ${logs.at(-1)?.transactionHash}`);
console.log(`\nRC(Lasna) = ${RC}`);
