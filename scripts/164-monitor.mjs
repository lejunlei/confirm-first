// 健康监控：每 N 秒采样护栏 + 金库，写 data/health.jsonl；异常单独标 ⚠️
// 用法：node scripts/164-monitor.mjs [--once] [--interval=300] [--hours=24]
import { appendFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';
import { A, abiOf, ledger, pub, sep, nowIso, sleep } from '../src/lib/chain.mjs';

const arg = (k, d) => {
  const m = process.argv.find((a) => a.startsWith(`--${k}=`));
  return m ? Number(m.split('=')[1]) : d;
};
const ONCE = process.argv.includes('--once');
const INTERVAL = arg('interval', 300) * 1000;
const HOURS = arg('hours', 24);

const gAbi = abiOf('WindowGuardV3');
const vAbi = abiOf('RebalanceVault');
const G = A.guard;
const V = A.vault;
const OUT = path.join(ROOT, 'data', 'health.jsonl');
if (!existsSync(path.dirname(OUT))) mkdirSync(path.dirname(OUT), { recursive: true });

const gnum = async (f) => { try { return Number(await pub.readContract({ address: G, abi: gAbi, functionName: f })); } catch { return null; } };
const vnum = async (f) => { try { return await sep.readContract({ address: V, abi: vAbi, functionName: f }); } catch { return null; } };

export async function sample() {
  const [led, gbal, cand, fired, exp, usdc, profit, rounds, ok, frozen, paused, gap] = await Promise.all([
    ledger(G), pub.getBalance({ address: G }), gnum('candidateCount'), gnum('firedCount'), gnum('expiredCount'),
    vnum('usdcBalance'), vnum('profitUsdc'), vnum('rounds'), vnum('reconcileOk'), vnum('outflowFrozen'), vnum('paused'), vnum('gapBps'),
  ]);
  const o = {
    at: nowIso(),
    guard: { reserves: +led.reserves.toFixed(4), debt: +led.debt.toFixed(6), balance: +Number(gbal) / 1e18, candidates: cand, fired, expired: exp },
    vault: {
      usdc: usdc == null ? null : +(Number(usdc) / 1e6).toFixed(6),
      profit: profit == null ? null : +(Number(profit) / 1e6).toFixed(6),
      rounds: rounds == null ? null : Number(rounds),
      reconcileOk: !!ok, frozen: !!frozen, paused: !!paused,
      gapBps: gap == null ? null : Number(gap),
    },
  };
  const issues = [];
  if (o.guard.debt > 0) issues.push('DEBT');
  if (o.guard.reserves < 0.02) issues.push('LOW_RESERVES');
  if (o.vault.reconcileOk === false) issues.push('RECONCILE_FAIL');
  if (o.vault.frozen) issues.push('OUTFLOW_FROZEN');
  if (o.vault.paused) issues.push('VAULT_PAUSED');
  o.issues = issues;
  return o;
}

const line = (o) =>
  `[${o.at.slice(11, 19)}] reserves ${o.guard.reserves} debt ${o.guard.debt} fired ${o.guard.fired} | ` +
  `vault ${o.vault.usdc} USDC rounds ${o.vault.rounds} gap ${o.vault.gapBps}bps | ${o.issues.length ? '⚠️ ' + o.issues.join(',') : 'ok'}`;

if (ONCE) {
  const o = await sample();
  console.log(JSON.stringify(o, null, 2));
} else {
  console.log(`监控启动：每 ${INTERVAL / 1000}s 采样，${HOURS}h · guard ${G} · vault ${V}`);
  const deadline = Date.now() + HOURS * 3600_000;
  while (Date.now() < deadline) {
    try {
      const o = await sample();
      appendFileSync(OUT, JSON.stringify(o) + '\n');
      console.log(line(o));
    } catch (e) {
      appendFileSync(OUT, JSON.stringify({ at: nowIso(), error: String(e.message).slice(0, 120) }) + '\n');
      console.log('sample error:', String(e.message).slice(0, 100));
    }
    await sleep(INTERVAL);
  }
  console.log('监控结束');
}
