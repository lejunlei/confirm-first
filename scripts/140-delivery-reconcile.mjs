// 投递对账：护栏的每次 CallbackRequested ↔ 代理的每笔交易（解出目标地址）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, parseAbiItem } from 'viem';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardBuy'];
const V = STATE['sepolia:AutoBuyVault'];
const OLD = '0x57bad8d7a8a9004941c41216894a280c51a3ed13';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

// 1) 我们的请求
const evDef = gAbi.find((x) => x.type === 'event' && x.name === 'CallbackRequested');
const sig = `event CallbackRequested(${evDef.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
const headLas = Number(await las.getBlockNumber());
const reqs = await las.getLogs({ address: G, event: parseAbiItem(sig), fromBlock: BigInt(headLas - 1200), toBlock: BigInt(headLas) });
console.log(`护栏 CallbackRequested：${reqs.length} 条`);
const reqList = [];
for (const r of reqs) {
  const blk = await las.getBlock({ blockNumber: r.blockNumber });
  reqList.push({ lasnaBlock: Number(r.blockNumber), ts: Number(blk.timestamp), originBlock: r.args.originBlock.toString(), gasLimit: r.args.gasLimit.toString(), tx: r.transactionHash });
  console.log(`  Lasna ${r.blockNumber}  源块 ${r.args.originBlock}  gas ${r.args.gasLimit}  ${new Date(Number(blk.timestamp) * 1000).toISOString().slice(11, 19)}`);
}

// 2) 代理交易：解出所有可能的地址字
const head = Number(await ev.getBlockNumber());
const proxies = [];
for (let b = head - 250; b <= head; b++) {
  const blk = await ev.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
  for (const tx of blk.transactions) {
    if ((tx.to || '').toLowerCase() !== PROXY.toLowerCase()) continue;
    const rc = await ev.getTransactionReceipt({ hash: tx.hash });
    const data = tx.input.slice(2);
    const words = data.match(/.{64}/g) ?? [];
    const addrs = words.map((w) => '0x' + w.slice(24)).filter((a) => a !== '0x0000000000000000000000000000000000000000');
    proxies.push({ block: b, hash: tx.hash, gasUsed: Number(rc.gasUsed), status: rc.status, bytes: data.length / 2, addrs, logsFrom: rc.logs.map((l) => l.address.toLowerCase()) });
  }
}
console.log(`\n代理交易：${proxies.length} 笔`);
for (const p of proxies) {
  const ours = p.addrs.includes(V.toLowerCase()) ? '新金库' : p.addrs.includes(OLD) ? '旧金库' : '其他';
  console.log(`  块 ${p.block} gasUsed ${p.gasUsed} input ${p.bytes}B → ${ours}`);
  if (ours === '其他') console.log(`     候选地址: ${[...new Set(p.addrs)].slice(0, 4).join(', ')}`);
}

// 3) 对账
const mine = proxies.filter((p) => p.addrs.includes(V.toLowerCase()) || p.addrs.includes(OLD));
console.log(`\n对账：请求 ${reqList.length} 条 → 属于我们的代理交易 ${mine.length} 笔`);
console.log(`  投递率 ${(mine.length / Math.max(1, reqList.length) * 100).toFixed(0)}%`);
