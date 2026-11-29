// 只读记录器：每 N 秒把护栏状态写进 data/run.jsonl，不发任何交易
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, defineChain, keccak256, toBytes, parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';

const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardThrottled'];
const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const INTERVAL = Number(process.argv.find((a) => a.startsWith('--interval='))?.split('=')[1] ?? 120);
const HOURS = Number(process.argv.find((a) => a.startsWith('--hours='))?.split('=')[1] ?? 12);

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const SYSTEM = '0x8888888888888888888888888888888888888888';
const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const pad = (a) => a.slice(2).padStart(64, '0');
const n = async (f) => Number(await pub.readContract({ address: G, abi, functionName: f }));

mkdirSync(path.join(ROOT, 'data'), { recursive: true });
const LOG = path.join(ROOT, 'data', 'run.jsonl');
const endAt = Date.now() + HOURS * 3600_000;
let lastBlock = Number(await pub.getBlockNumber());
let prev = { fired: await n('firedCount'), cand: await n('candidateCount'), exp: await n('expiredCount') };

console.log(`记录器启动：护栏 ${G}，每 ${INTERVAL}s 一次，跑 ${HOURS} 小时（只读，不发交易）`);
while (Date.now() < endAt) {
  try {
    const [resW, debtW] = await Promise.all([raw(SYSTEM, sel('reserves(address)') + pad(G)), raw(SYSTEM, sel('debt(address)') + pad(G))]);
    const rec = {
      at: new Date().toISOString(),
      block: Number(await pub.getBlockNumber()),
      balance: +(Number(await pub.getBalance({ address: G })) / 1e18).toFixed(4),
      reserves: resW ? +(Number(resW[0]) / 1e18).toFixed(4) : null,
      debt: debtW ? +(Number(debtW[0]) / 1e18).toFixed(6) : null,
      candidates: await n('candidateCount'),
      expired: await n('expiredCount'),
      fired: await n('firedCount'),
      selfFunds: await n('topUpCount'),
    };
    // 增量抓事件（只读）
    const head = rec.block;
    const events = [];
    for (const name of ['CandidateOpened', 'CandidateExpired', 'Fired', 'SelfFunded']) {
      const ev = abi.find((x) => x.type === 'event' && x.name === name);
      if (!ev) continue;
      const sig = `event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`;
      try {
        const logs = await pub.getLogs({ address: G, event: parseAbiItem(sig), fromBlock: BigInt(lastBlock), toBlock: BigInt(head) });
        for (const l of logs) events.push({ kind: name, block: Number(l.blockNumber), tx: l.transactionHash });
      } catch {}
    }
    lastBlock = head;
    appendFileSync(LOG, JSON.stringify({ ...rec, newEvents: events }) + '\n');
    const delta = `候选+${rec.candidates - prev.cand} 作废+${rec.expired - prev.exp} 开火+${rec.fired - prev.fired}`;
    console.log(`[${new Date().toISOString().slice(11, 19)}] 块 ${rec.block} 储备 ${rec.reserves} 欠费 ${rec.debt} 余额 ${rec.balance} | ${delta} 事件 ${events.length}`);
    prev = { fired: rec.fired, cand: rec.candidates, exp: rec.expired };
  } catch (e) {
    console.log(`轮询失败：${e.message.slice(0, 90)}`);
  }
  await new Promise((r) => setTimeout(r, INTERVAL * 1000));
}
console.log('记录器结束');
