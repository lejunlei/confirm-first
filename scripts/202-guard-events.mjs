// 取护栏的三个事件（开候选 / 开火 / 作废），给"连续回放"那一段做素材
import { parseAbiItem } from 'viem';
import { A, pub, abiOf } from '../src/lib/chain.mjs';

const abi = abiOf('WindowGuardV3');
const G = A.guard;
const head = Number(await pub.getBlockNumber());
console.log('Lasna head', head);

const evName = ['CandidateOpened', 'Fired', 'CandidateExpired'];
const items = evName.map((n) => {
  const e = abi.find((x) => x.type === 'event' && x.name === n);
  const sig = 'event ' + n + '(' + e.inputs.map((i) => i.type + (i.indexed ? ' indexed' : '') + ' ' + i.name).join(',') + ')';
  return { name: n, item: parseAbiItem(sig), inputs: e.inputs };
});

const out = [];
for (const { name, item } of items) {
  let found = 0;
  for (let from = head - 90000; from < head && found < 6; from += 9000) {
    try {
      const logs = await pub.getLogs({ address: G, event: item, fromBlock: BigInt(from), toBlock: BigInt(Math.min(from + 8999, head)) });
      for (const l of logs) {
        out.push({ name, block: Number(l.blockNumber), tx: l.transactionHash, args: l.args });
        found++;
      }
    } catch (e) { /* 分片失败跳过 */ }
  }
  console.log(name, '取到', found);
}

out.sort((a, b) => a.block - b.block);
for (const e of out) {
  const a = e.args;
  const kv = Object.entries(a).filter(([k]) => isNaN(Number(k))).map(([k, v]) => `${k}=${typeof v === 'bigint' ? v.toString() : v}`).join(' ');
  console.log(String(e.block).padStart(9), e.name.padEnd(17), kv);
}
console.log('\n合计', out.length, '条');

// 找一条"开候选 → 开火"的配对（按块相邻）
const opens = out.filter((e) => e.name === 'CandidateOpened');
const fires = out.filter((e) => e.name === 'Fired');
const expir = out.filter((e) => e.name === 'CandidateExpired');
if (opens.length && fires.length) {
  const o = opens[opens.length - 1], f = fires[fires.length - 1];
  console.log('\n回放素材建议：');
  console.log(`  开候选  块 ${o.block}  gap ${o.args.gapBps ?? o.args[1]}`);
  console.log(`  开火    块 ${f.block}  age ${f.args.ageBlocks ?? f.args[2]} 块  gap ${f.args.gapBps ?? f.args[1]}`);
  if (expir.length) console.log(`  作废对照 块 ${expir[expir.length - 1].block}`);
}
