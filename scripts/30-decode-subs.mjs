// 只查 RC 部署块附近的 SYSTEM 日志，并读 debt / reserves。
import { keccak256, toBytes, encodeFunctionData, parseAbi } from 'viem';

const LAS = 'https://lasna-rpc.rnk.dev/';
const SYSTEM = '0x8888888888888888888888888888888888888888';
const RC = '0xad550613d07d3fbc459c7ef47cd5dd4d4e95b2f2';
const DEPLOY_BLOCK = 9322974;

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

const from = '0x' + (DEPLOY_BLOCK - 50).toString(16);
const to = '0x' + (DEPLOY_BLOCK + 200).toString(16);
const logs = await post('eth_getLogs', [{ address: SYSTEM, fromBlock: from, toBlock: to }]);
const mine = logs.filter((l) => JSON.stringify(l).toLowerCase().includes(RC.slice(2).toLowerCase()));
console.log(`[${DEPLOY_BLOCK - 50}, ${DEPLOY_BLOCK + 200}] 内 SYSTEM 日志 ${logs.length} 条，提到 RC 的 ${mine.length} 条\n`);

const KNOWN = {
  '0xe9b38458922e1af481b2244c7c2bb32e465e90c352946042d2a09472fad6c246': '可能是 SubscriptionCreated',
};
for (const l of mine) {
  const words = l.data.slice(2).match(/.{64}/g) ?? [];
  console.log(`topic0 ${l.topics[0]}  ${KNOWN[l.topics[0]] ?? ''}`);
  console.log(`  topics(非零): ${l.topics.slice(1).filter((t) => !/^0x0+$/.test(t)).join(' , ')}`);
  words.forEach((w, i) => {
    const v = BigInt('0x' + w);
    const addr = '0x' + w.slice(24);
    const looksAddr = /^0x0{24}/.test(addr) && v > 0xffffn;
    console.log(`  word[${i}] ${v}${looksAddr ? `  (addr ${addr})` : ''}`);
  });
  console.log('');
}

const abi = parseAbi(['function debt(address) view returns (uint256)', 'function reserves(address) view returns (uint256)']);
for (const fn of ['debt', 'reserves']) {
  const data = encodeFunctionData({ abi, functionName: fn, args: [RC] });
  const r = await post('eth_call', [{ to: SYSTEM, data }, 'latest']);
  console.log(`SYSTEM.${fn}(RC) = ${r === '0x' ? '空' : Number(BigInt(r)) / 1e18} lREACT`);
}

// 我们订阅用的 topic 与 harness 实际发出的 topic 是否一致
console.log('\ntopic 对照：');
console.log('  Sync(uint256,uint256) =', keccak256(toBytes('Sync(uint256,uint256)')));
const syncTopicUsed = '0xcf2aa50876cdfbb541206f89af0ee78d44a2abf8d328e37fa4917f982149848a';
console.log('  我们传给构造函数的  =', syncTopicUsed);
