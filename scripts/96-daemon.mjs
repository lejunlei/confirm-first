// 持久测试守护进程：在真实池子上长时间运行
//   - 每轮检查护栏的三本账，储备不足就自动 depositTo（受总预算上限约束）
//   - 增量抓护栏事件（候选/作废/开火）与池子价差快照，追加到 data/daemon.jsonl
//   - 结束时写 data/daemon-report.json
// 用法：node scripts/96-daemon.mjs --hours=8 --interval=60 --cap=1.5 --min-reserves=0.08
import { readFileSync, appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const HOURS = Number(process.argv.find((a) => a.startsWith('--hours='))?.split('=')[1] ?? 8);
const INTERVAL = Number(process.argv.find((a) => a.startsWith('--interval='))?.split('=')[1] ?? 60);
const CAP = Number(process.argv.find((a) => a.startsWith('--cap='))?.split('=')[1] ?? 1.5);
const MIN_RES = Number(process.argv.find((a) => a.startsWith('--min-reserves='))?.split('=')[1] ?? 0.08);

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardV3'];
const SYSTEM = '0x8888888888888888888888888888888888888888';

const lasna = defineChain({ id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const guardAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const ledgerAbi = [
  { name: 'debt', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] },
];
const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const rawCall = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};

const evSig = (name) => {
  const ev = guardAbi.find((x) => x.type === 'event' && x.name === name);
  return `event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
};
const counters = async () => ({
  c: Number(await pub.readContract({ address: GUARD, abi: guardAbi, functionName: 'candidateCount' })),
  e: Number(await pub.readContract({ address: GUARD, abi: guardAbi, functionName: 'expiredCount' })),
  f: Number(await pub.readContract({ address: GUARD, abi: guardAbi, functionName: 'firedCount' })),
});

mkdirSync(path.join(ROOT, 'data'), { recursive: true });
const LOG = path.join(ROOT, 'data', 'daemon.jsonl');

let spent = 0; // 本轮自动补 gas 的总量
const t0 = Date.now();
const endAt = t0 + HOURS * 3600_000;
let lastBlock = Number(await pub.getBlockNumber()) - 200;
const seenTx = new Set();
const summary = { startedAt: new Date(t0).toISOString(), guard: GUARD, hours: HOURS, intervalSec: INTERVAL, cap: CAP, topUps: [], events: [], samples: [] };

console.log(`守护进程启动：护栏 ${GUARD}`);
console.log(`参数：跑 ${HOURS} 小时，每 ${INTERVAL}s 一轮，储备低于 ${MIN_RES} 自动补，总预算上限 ${CAP} lREACT`);

async function cycle(n) {
  // 1) 三本账 + 自动补 gas
  const [debtW, resW] = await Promise.all([rawCall(SYSTEM, sel('debt(address)') + GUARD.slice(2).padStart(64, '0')), rawCall(SYSTEM, sel('reserves(address)') + GUARD.slice(2).padStart(64, '0'))]);
  const debt = debtW ? Number(debtW[0]) / 1e18 : NaN;
  const reserves = resW ? Number(resW[0]) / 1e18 : NaN;
  if (debt > 0 || reserves < MIN_RES) {
    const need = Math.max(0, debt) + MIN_RES - reserves + 0.01;
    if (spent + need <= CAP) {
      const hash = await wal.writeContract({ address: SYSTEM, abi: ledgerAbi, functionName: 'depositTo', args: [GUARD], value: parseEther(need.toFixed(6)), gasPrice: 110_000_000_000n, gas: 90_000n });
      await pub.waitForTransactionReceipt({ hash });
      spent += need;
      summary.topUps.push({ at: new Date().toISOString(), amount: need, debt, reserves, tx: hash });
      console.log(`  [补 gas] debt ${debt.toFixed(4)} reserves ${reserves.toFixed(4)} → 注入 ${need.toFixed(4)}（累计 ${spent.toFixed(3)}/${CAP}）`);
    } else {
      console.log(`  [预算封顶] 需要 ${need.toFixed(4)} 但已用 ${spent.toFixed(3)}/${CAP}，不再补`);
    }
  }

  // 2) 增量抓事件
  const head = Number(await pub.getBlockNumber());
  if (head > lastBlock) {
    for (const name of ['CandidateOpened', 'CandidatePersisting', 'CandidateExpired', 'Fired']) {
      try {
        const logs = await pub.getLogs({ address: GUARD, event: (await import('viem')).parseAbiItem(evSig(name)), fromBlock: BigInt(lastBlock), toBlock: BigInt(head) });
        for (const l of logs) {
          const key = `${l.transactionHash}:${l.logIndex}`;
          if (seenTx.has(key)) continue;
          seenTx.add(key);
          const rec = { at: new Date().toISOString(), block: Number(l.blockNumber), kind: name, args: JSON.parse(JSON.stringify(l.args, (k, v) => (typeof v === 'bigint' ? v.toString() : v))) };
          appendFileSync(LOG, JSON.stringify(rec) + '\n');
          summary.events.push(rec);
          if (name !== 'CandidatePersisting') console.log(`  [事件] ${name} 块 ${rec.block} ${JSON.stringify(rec.args)}`);
        }
      } catch (e) {
        console.log(`  抓 ${name} 失败：${e.message.slice(0, 80)}`);
      }
    }
    lastBlock = head;
  }

  // 3) 价差快照（从护栏存的 sqrtP 反算）
  const a = await rawCall(GUARD, sel('poolA()'));
  const b = await rawCall(GUARD, sel('poolB()'));
  let gap = null;
  if (a && b && a[1] > 0n && b[1] > 0n) {
    const r = (a[1] * 10n ** 18n) / b[1];
    const ratio = (r * r) / 10n ** 18n;
    const diff = ratio > 10n ** 18n ? ratio - 10n ** 18n : 10n ** 18n - ratio;
    gap = Number((diff * 10000n) / 10n ** 18n);
  }
  const c = await counters();
  const snap = { at: new Date().toISOString(), cycle: n, gapBps: gap, reserves: +(reserves ?? 0).toFixed(4), debt: +(debt ?? 0).toFixed(6), counters: c };
  summary.samples.push(snap);
  appendFileSync(LOG, JSON.stringify({ type: 'snapshot', ...snap }) + '\n');
  const el = Math.round((Date.now() - t0) / 60000);
  console.log(`[${el}m] gap ${gap == null ? '—' : (gap / 100).toFixed(2) + '%'}  reserves ${(reserves ?? 0).toFixed(3)}  debt ${(debt ?? 0).toFixed(4)}  计数 c${c.c}/e${c.e}/f${c.f}`);
}

let n = 0;
while (Date.now() < endAt) {
  n += 1;
  try {
    await cycle(n);
  } catch (e) {
    console.log(`  周期 ${n} 出错：${e.message.slice(0, 120)}`);
  }
  const remain = endAt - Date.now();
  if (remain <= 0) break;
  await new Promise((r) => setTimeout(r, Math.min(INTERVAL * 1000, remain)));
}

const final = await counters();
summary.endedAt = new Date().toISOString();
summary.finalCounters = final;
summary.spent = +spent.toFixed(4);
writeFileSync(path.join(ROOT, 'data', 'daemon-report.json'), JSON.stringify(summary, null, 2));
console.log(`\n结束：跑 ${n} 轮，补 gas ${spent.toFixed(4)} lREACT，计数 c${final.c}/e${final.e}/f${final.f}`);
console.log(`报告 data/daemon-report.json，明细 data/daemon.jsonl`);
