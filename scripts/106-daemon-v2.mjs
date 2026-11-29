// 新版守卫的长跑守护：只记录，不补钱（守卫自己补）；仅当它自己余额也空了才紧急注入
// 用法：node scripts/106-daemon-v2.mjs --hours=6 --interval=60 --cap=0.6
import { readFileSync, appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const HOURS = Number(process.argv.find((a) => a.startsWith('--hours='))?.split('=')[1] ?? 6);
const INTERVAL = Number(process.argv.find((a) => a.startsWith('--interval='))?.split('=')[1] ?? 60);
const CAP = Number(process.argv.find((a) => a.startsWith('--cap='))?.split('=')[1] ?? 0.6);

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardSelfFund'];
const SYSTEM = '0x8888888888888888888888888888888888888888';

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const pad = (a) => a.slice(2).padStart(64, '0');

mkdirSync(path.join(ROOT, 'data'), { recursive: true });
const LOG = path.join(ROOT, 'data', 'daemon-v2.jsonl');
const t0 = Date.now();
const endAt = t0 + HOURS * 3600_000;
let lastBlock = Number(await pub.getBlockNumber()) - 30;
const seen = new Set();
const summary = { startedAt: new Date(t0).toISOString(), guard: GUARD, hours: HOURS, events: [], samples: [], emergencyTopUps: [] };
let spent = 0;

const num = async (fn) => Number(await pub.readContract({ address: GUARD, abi: gabi, functionName: fn }));

console.log(`长跑启动：自给自足护栏 ${GUARD}，${HOURS} 小时，每 ${INTERVAL}s 一轮`);
console.log(`应急总预算 ${CAP} lREACT（正常不该用到——它自己会补）`);

async function cycle(n) {
  const resW = await raw(SYSTEM, sel('reserves(address)') + pad(GUARD));
  const debtW = await raw(SYSTEM, sel('debt(address)') + pad(GUARD));
  const reserves = resW ? Number(resW[0]) / 1e18 : NaN;
  const debt = debtW ? Number(debtW[0]) / 1e18 : NaN;
  const bal = Number(await pub.getBalance({ address: GUARD })) / 1e18;

  // 只有「自己余额也空了 + 已经欠费」才紧急注入
  if (debt > 0 && bal === 0 && spent < CAP) {
    const amount = Math.min(0.1, CAP - spent);
    const h = await wal.writeContract({ address: SYSTEM, abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'r', type: 'address' }], outputs: [] }], functionName: 'depositTo', args: [GUARD], value: parseEther(amount.toFixed(4)), gasPrice: 110_000_000_000n, gas: 90_000n });
    await pub.waitForTransactionReceipt({ hash: h });
    spent += amount;
    summary.emergencyTopUps.push({ at: new Date().toISOString(), amount, tx: h });
    console.log(`  [应急注入] ${amount} lREACT  tx ${h.slice(0, 12)}…`);
  }

  const head = Number(await pub.getBlockNumber());
  if (head > lastBlock) {
    for (const name of ['CandidateOpened', 'CandidateExpired', 'Fired', 'SelfFunded']) {
      const ev = gabi.find((x) => x.type === 'event' && x.name === name);
      if (!ev) continue;
      const sig = `event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
      try {
        const logs = await pub.getLogs({ address: GUARD, event: parseAbiItem(sig), fromBlock: BigInt(lastBlock), toBlock: BigInt(head) });
        for (const l of logs) {
          const key = `${l.transactionHash}:${l.logIndex}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const rec = { at: new Date().toISOString(), block: Number(l.blockNumber), kind: name, args: JSON.parse(JSON.stringify(l.args, (k, v) => (typeof v === 'bigint' ? v.toString() : v))) };
          appendFileSync(LOG, JSON.stringify(rec) + '\n');
          summary.events.push(rec);
          console.log(`  [${name}] 块 ${rec.block} ${JSON.stringify(rec.args)}`);
        }
      } catch (e) {
        console.log(`  抓 ${name} 失败 ${e.message.slice(0, 70)}`);
      }
    }
    lastBlock = head;
  }

  const [cand, exp, fired, tu, tt] = await Promise.all([num('candidateCount'), num('expiredCount'), num('firedCount'), num('topUpCount'), num('topUpTotal')]);
  const snap = { at: new Date().toISOString(), cycle: n, reserves: +reserves.toFixed(4), debt: +debt.toFixed(6), balance: +bal.toFixed(4), selfFundedTimes: tu, selfFundedTotal: +(tt / 1e18).toFixed(4), counters: { cand, exp, fired } };
  summary.samples.push(snap);
  appendFileSync(LOG, JSON.stringify({ type: 'snapshot', ...snap }) + '\n');
  const el = Math.round((Date.now() - t0) / 60000);
  console.log(`[${el}m] 储备 ${reserves.toFixed(3)} 欠费 ${debt.toFixed(4)} 余额 ${bal.toFixed(3)} 自补 ${tu}次/${(tt / 1e18).toFixed(2)} | 候选 ${cand} 作废 ${exp} 开火 ${fired}`);
}

let n = 0;
while (Date.now() < endAt) {
  n += 1;
  try { await cycle(n); } catch (e) { console.log(`  周期 ${n} 出错 ${e.message.slice(0, 110)}`); }
  const remain = endAt - Date.now();
  if (remain <= 0) break;
  await new Promise((r) => setTimeout(r, Math.min(INTERVAL * 1000, remain)));
}

const [cand, exp, fired, tu, tt] = await Promise.all([num('candidateCount'), num('expiredCount'), num('firedCount'), num('topUpCount'), num('topUpTotal')]);
summary.endedAt = new Date().toISOString();
summary.final = { cand, exp, fired, selfFundedTimes: tu, selfFundedTotal: +(tt / 1e18).toFixed(4) };
summary.emergencySpent = spent;
writeFileSync(path.join(ROOT, 'data', 'daemon-v2-report.json'), JSON.stringify(summary, null, 2));
console.log(`\n结束：${n} 轮，应急注入 ${spent.toFixed(3)} lREACT，计数 候选 ${cand}/作废 ${exp}/开火 ${fired}，自补 ${tu} 次共 ${(tt / 1e18).toFixed(3)}`);
