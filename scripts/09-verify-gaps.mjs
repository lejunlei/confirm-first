// 完整性反查：把 DB 里"看起来空"的区间直接回链上问一次，确认是真安静还是采集漏了。
import path from 'node:path';
import { loadConfig, ROOT } from '../src/core/config.mjs';
import { makeClient } from '../src/core/rpc.mjs';
import { openDb } from '../src/core/db.mjs';
import { eventTopicFor } from '../src/core/topics.mjs';

const cfg = await loadConfig();
const db = openDb(path.join(ROOT, 'data/window.db'));
const client = makeClient(cfg);

const CASES = [
  [62004520, 62004926],
  [61972242, 61972637],
  [62096464, 62096828],
  [61765978, 61766331],
];

for (const [a, b] of CASES) {
  const rows = [];
  for (const s of cfg.sources) {
    const logs = await client.request('eth_getLogs', [
      {
        address: s.address.toLowerCase(),
        topics: [eventTopicFor(s.amm)],
        fromBlock: '0x' + (a + 1).toString(16),
        toBlock: '0x' + (b - 1).toString(16),
      },
    ]);
    const inDb = db
      .prepare('SELECT COUNT(*) n FROM events WHERE pool=? AND block BETWEEN ? AND ?')
      .get(s.address.toLowerCase(), a, b).n;
    rows.push(`${s.id}=链上${logs.length}/库内${inDb}`);
  }
  console.log(`块 ${a}..${b}（${Math.round((b - a) * 0.2)}s）  ${rows.join('  ')}`);
}
console.log('\n说明：链上 = 直接问节点这段区间的事件数；库内 = 我们存了多少。相等即采集无洞。');
