// 扫 Lasna 上与我们 RC 相关的系统事件：是否出现 ReactiveContractReverted / Blacklist 等。
import { keccak256, toBytes } from 'viem';

const LAS = 'https://lasna-rpc.rnk.dev/';
const SYSTEM = '0x8888888888888888888888888888888888888888';
const RC = '0xad550613d07d3fbc459c7ef47cd5dd4d4e95b2f2';

const post = async (method, params) => {
  const r = await fetch(LAS, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(25000),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};

const head = Number(BigInt(await post('eth_blockNumber', [])));
const DEPLOY = 9322974;
console.log(`head=${head}  从部署块 ${DEPLOY} 往后扫（每段 5000 块）`);

const seen = new Map();
for (let from = DEPLOY; from <= head; from += 5000) {
  const to = Math.min(from + 4999, head);
  let logs;
  try {
    logs = await post('eth_getLogs', [
      { address: SYSTEM, fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16) },
    ]);
  } catch (e) {
    console.log(`  ${from}..${to} 失败: ${e.message.slice(0, 60)}`);
    continue;
  }
  for (const l of logs) {
    const hay = (l.topics.join('') + l.data).toLowerCase();
    if (!hay.includes(RC.slice(2).toLowerCase())) continue;
    const t = l.topics[0];
    seen.set(t, (seen.get(t) ?? 0) + 1);
    console.log(`  块 ${Number(BigInt(l.blockNumber))}  topic0 ${t}`);
    const words = l.data.slice(2).match(/.{64}/g) ?? [];
    words.slice(0, 6).forEach((w, i) => {
      const v = BigInt('0x' + w);
      const addr = '0x' + w.slice(24);
      const looksAddr = /^0x0{24}/.test(addr) && v > 0xffffn;
      console.log(`      word[${i}] ${v}${looksAddr ? ` (addr ${addr})` : ''}`);
    });
  }
}

console.log('\n出现过的 topic0 汇总：');
const NAMES = {
  [keccak256(toBytes('ReactiveContractReverted(address,uint256,bytes)'))]: 'ReactiveContractReverted(address,uint256,bytes)',
};
for (const [t, n] of seen) console.log(`  ${t}  ×${n}  ${NAMES[t] ?? ''}`);
