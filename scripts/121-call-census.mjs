// 捞"所有对护栏的调用"，包括不 emit 事件的早退 —— 用 eth_getBlockReceipts 逐块找 to==guard 的交易
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardThrottled'];
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });

const N = Number(process.argv.find((a) => a.startsWith('--blocks='))?.split('=')[1] ?? 400);
const head = Number(await pub.getBlockNumber());

// 先探一次：这条 RPC 支不支持 eth_getBlockReceipts
let supports = true;
try {
  await pub.request({ method: 'eth_getBlockReceipts', params: [`0x${head.toString(16)}`] });
} catch (e) {
  supports = false;
  console.log('不支持 eth_getBlockReceipts：', (e.shortMessage ?? e.message).slice(0, 100));
}

const calls = [];
if (supports) {
  for (let b = head - N; b <= head; b++) {
    try {
      const receipts = await pub.request({ method: 'eth_getBlockReceipts', params: [`0x${b.toString(16)}`] });
      for (const r of receipts ?? []) {
        if ((r.to ?? '').toLowerCase() === G.toLowerCase()) calls.push({ block: b, gas: Number(BigInt(r.gasUsed)), tx: r.transactionHash });
      }
    } catch {}
  }
}

console.log(`护栏 ${G}`);
console.log(`扫 ${N} 块，抓到对护栏的调用 ${calls.length} 次\n`);
if (calls.length) {
  calls.sort((a, b) => a.block - b.block);
  const gaps = calls.map((c, i) => (i ? c.block - calls[i - 1].block : null)).filter((x) => x != null);
  gaps.sort((a, b) => a - b);
  const gasAll = calls.map((c) => c.gas).sort((a, b) => a - b);
  console.log(`每次调用 gas：最小 ${gasAll[0]}  中位 ${gasAll[Math.floor(gasAll.length / 2)]}  最大 ${gasAll.at(-1)}`);
  console.log(`调用间隔（块）：中位 ${gaps.length ? gaps[Math.floor(gaps.length / 2)] : '—'}`);
  const low = gasAll.filter((g) => g < 40000).length;
  const high = gasAll.filter((g) => g >= 40000).length;
  console.log(`早退（<40k）${low} 次，完整路径（≥40k）${high} 次`);
  console.log(`\n成本估算（102 gwei，按观测频率）：`);
  const spanBlocks = calls.at(-1).block - calls[0].block + 1;
  const hours = (spanBlocks * 12) / 3600;
  const total = gasAll.reduce((s, g) => s + g, 0) * 102e-9;
  console.log(`  ${spanBlocks} 块（约 ${hours.toFixed(2)} 小时）共花 ${total.toFixed(4)} lREACT → ${(total / Math.max(hours, 0.01)).toFixed(3)}/小时`);
  console.log(`  每次调用平均 ${(gasAll.reduce((s, g) => s + g, 0) / gasAll.length).toFixed(0)} gas ≈ ${((gasAll.reduce((s, g) => s + g, 0) / gasAll.length) * 102e-9).toFixed(5)} lREACT`);
} else {
  console.log('没抓到（可能这条 RPC 的 receipts 里没有 to 字段，或窗口内确实没有调用）');
}
