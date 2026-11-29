// 取护栏这几次开火对应的回调 tx（记录合约的 Sample 事件）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const rec = STATE['sepolia:LoopRecorderLite'];
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');

const head = await pub.getBlockNumber();
const logs = await pub.getLogs({ address: rec, event: SAMPLE, fromBlock: head - 2000n, toBlock: head });
console.log(`最近 ${logs.length} 条回调样本：\n`);
for (const l of logs.slice(-6)) {
  const a = l.args;
  console.log(`originBlock ${a.originBlock}  gap ${Number(a.gapBps) / 100}%  延迟 ${Number(a.callbackTs) - Number(a.reactiveTs)}s`);
  console.log(`  回调 tx ${l.transactionHash}`);
}
