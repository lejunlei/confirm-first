// 读 Base Sepolia 闭环结果：样本数、样本内容、延迟
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const rec = STATE['base:LoopRecorder'];
const bs = defineChain({ id: 84532, name: 'Base Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia.base.org'] } } });
const pub = createPublicClient({ chain: bs, transport: http('https://sepolia.base.org', { timeout: 30000 }) });

const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'LoopRecorderLite.json'), 'utf8')).abi;
const count = Number(await pub.readContract({ address: rec, abi, functionName: 'count' }));
console.log(`记录合约 ${rec}  count=${count}`);

const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');
const head = await pub.getBlockNumber();
const logs = await pub.getLogs({ address: rec, event: SAMPLE, fromBlock: head - 180n, toBlock: head });
console.log(`最近 180 块内样本 ${logs.length} 条：`);
for (const l of logs) {
  const a = l.args;
  console.log(`  originBlock ${a.originBlock}  gap ${Number(a.gapBps) / 100}%  reactiveTs ${a.reactiveTs}  callbackTs ${a.callbackTs}  延迟 ${Number(a.callbackTs) - Number(a.reactiveTs)}s`);
  console.log(`    tx ${l.transactionHash}`);
}
