// A2：查回调交易本身的打包情况——gas 价、块内位置、块内交易数，
// 判断 24s 那几次是不是卡在 mempool 等打包。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const samples = JSON.parse(readFileSync(path.join(ROOT, 'data', 'loop-samples.json'), 'utf8'));
const rec = STATE['sepolia:LoopRecorderLite'];

const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const SAMPLE = parseAbiItem('event Sample(uint256 originBlock, uint256 originTx, uint256 reactiveTs, uint256 callbackTs, uint256 gapBps)');

const head = await pub.getBlockNumber();
const logs = await pub.getLogs({ address: rec, event: SAMPLE, fromBlock: head - 3000n, toBlock: head });

console.log(`回调交易分析（样本 ${logs.length} 条）\n`);
console.log('originBlock  cbBlock  cbTs  reactiveTs  delay  txIndex  nTx  gasPrice(gwei)  baseFee  txHash');
for (const l of logs) {
  const a = l.args;
  const cbTs = Number(a.callbackTs);
  const rTs = Number(a.reactiveTs);
  const delay = cbTs - rTs;
  const tx = await pub.getTransaction({ hash: l.transactionHash });
  const blk = await pub.getBlock({ blockNumber: l.blockNumber });
  const nTx = blk.transactions.length;
  const idx = blk.transactions.findIndex((t) => (typeof t === 'string' ? t : t.hash) === l.transactionHash);
  console.log(
    `${String(a.originBlock).padEnd(11)} ${String(l.blockNumber).padEnd(8)} ${cbTs} ${String(rTs).padEnd(11)} +${String(delay).padEnd(4)} ${String(idx).padEnd(8)} ${String(nTx).padEnd(4)} ${(Number(tx.gasPrice ?? 0n) / 1e9).toFixed(6).padEnd(14)} ${(Number(blk.baseFeePerGas ?? 0n) / 1e9).toFixed(6)}  ${l.transactionHash.slice(0, 10)}…`
  );
}
