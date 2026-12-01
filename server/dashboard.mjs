// 本地仪表盘后端：读状态 + 控制护栏（启停/改参数）
// 只监听 127.0.0.1，私钥不出本机。启动：node server/dashboard.mjs
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http as vhttp, defineChain, keccak256, toBytes, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const PORT = Number(process.env.DASH_PORT ?? 8791);
const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const gabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: vhttp(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: vhttp(LAS, { timeout: 30000 }) });

// 金库在目标链（Ethereum Sepolia）
const sepChain = defineChain({ id: 11155111, name: 'Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://ethereum-sepolia.publicnode.com'] } } });
const sepPub = createPublicClient({ chain: sepChain, transport: vhttp('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const VAULT = STATE['sepolia:RebalanceVault'];
const vaultAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'RebalanceVault.json'), 'utf8')).abi;
const buyAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;
const sepWal = createWalletClient({ chain: sepChain, account, transport: vhttp('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

async function vaultState() {
  if (!VAULT) return null;
  const r = async (fn) => { try { return await sepPub.readContract({ address: VAULT, abi: vaultAbi, functionName: fn }); } catch { return null; } };
  const [usdc, weth, rounds, maxRounds, skipped, profit, lastBps, tradeUsdc, minProfitBps, paused, autoSize, sug] = await Promise.all([
    r('usdcBalance'), r('wethBalance'), r('rounds'), r('maxRounds'), r('skipped'), r('profitUsdc'), r('lastProfitBps'), r('tradeUsdc'), r('minProfitBps'), r('paused'),
    r('autoSize'), r('suggestedSize'),
  ]);
  // 汇总历史金库的战绩（换合约不应该丢掉轮次与盈亏）
  let hRounds = 0, hProfit = 0;
  for (const a of (STATE['sepolia:RebalanceVaultHistory'] || [])) {
    try {
      const [rr, pp] = await Promise.all([
        sepPub.readContract({ address: a, abi: vaultAbi, functionName: 'rounds' }),
        sepPub.readContract({ address: a, abi: vaultAbi, functionName: 'profitUsdc' }),
      ]);
      hRounds += Number(rr); hProfit += Number(pp) / 1e6;
    } catch { /* 老合约可能没有该函数 */ }
  }
  const curRounds = rounds == null ? 0 : Number(rounds);
  const curProfit = profit == null ? 0 : Number(profit) / 1e6;
  return {
    addr: VAULT,
    usdc: usdc == null ? null : +(Number(usdc) / 1e6).toFixed(6),
    weth: weth == null ? null : +(Number(weth) / 1e18).toFixed(8),
    rounds: curRounds,
    maxRounds: maxRounds == null ? null : Number(maxRounds),
    skipped: skipped == null ? null : Number(skipped),
    profitUsdc: +curProfit.toFixed(6),
    // 累计（含历史版本）
    totalRounds: curRounds + hRounds,
    totalProfitUsdc: +(curProfit + hProfit).toFixed(6),
    lastProfitBps: lastBps == null ? null : Number(lastBps),
    tradeUsdc: tradeUsdc == null ? null : +(Number(tradeUsdc) / 1e6).toFixed(4),
    minProfitBps: minProfitBps == null ? null : Number(minProfitBps),
    paused: paused ?? null,
    autoSize: autoSize ?? null,
    suggested: sug ? +(Number(sug[0]) / 1e6).toFixed(4) : null,
    suggestedBps: sug ? Number(sug[1]) : null,
  };
}
const SYSTEM = '0x8888888888888888888888888888888888888888';

// ── Reactive MCP：护栏没有 active getter，订阅状态只能向平台查 ──
const MCP = 'https://mcp.rnk.dev/mcp';
let mcpSid = null;
async function mcpRpc(body) {
  const r = await fetch(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(mcpSid ? { 'mcp-session-id': mcpSid } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  mcpSid = r.headers.get('mcp-session-id') ?? mcpSid;
  const text = await r.text();
  const payloads = text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
  const raw = payloads.length ? payloads[payloads.length - 1] : text;
  try { return JSON.parse(raw); } catch { return null; }
}
async function mcpTool(name, args) {
  if (!mcpSid) {
    await mcpRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'confirm-first-console', version: '1' } } });
  }
  const r = await mcpRpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } });
  return r?.result?.content?.[0]?.text ?? '';
}

const lifeCache = new Map();
async function lifecycle(addr) {
  const hit = lifeCache.get(addr);
  if (hit && Date.now() - hit.at < 120_000) return hit.data;
  try {
    const txt = await mcpTool('list_subscriptions', { rc: addr });
    const active = /(\d+)\s+active subscription/i.exec(txt);
    const ok = /OK_SUBSCRIBED/.test(txt);
    const data = { subscribed: ok, active: active ? Number(active[1]) : 0, at: Date.now() };
    lifeCache.set(addr, { at: Date.now(), data });
    return data;
  } catch (e) {
    return { subscribed: null, active: null, error: String(e.message).slice(0, 80) };
  }
}

const GUARDS = {
  buy: { label: 'live build (vault wired)', addr: STATE['lasna:WindowGuardBuy'] },
  throttled: { label: 'throttled (stopped)', addr: STATE['lasna:WindowGuardThrottled'] },
  opt: { label: 'optimized (stopped)', addr: STATE['lasna:WindowGuardOpt'] },
  final: { label: 'final (stopped)', addr: STATE['lasna:WindowGuardFinal'] },
  old: { label: 'legacy (funds locked)', addr: STATE['lasna:WindowGuardV3'] },
};

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const raw = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const pad = (a) => a.slice(2).padStart(64, '0');

async function guardState(addr) {
  const num = async (fn) => { try { return Number(await pub.readContract({ address: addr, abi: gabi, functionName: fn })); } catch { return null; } };
  const [c, e, f, mg, cb, tu, tt] = await Promise.all(['candidateCount', 'expiredCount', 'firedCount', 'minGapBps', 'confirmBlocks', 'topUpCount', 'topUpTotal'].map(num));
  const [resW, debtW, a, b] = await Promise.all([
    raw(SYSTEM, sel('reserves(address)') + pad(addr)),
    raw(SYSTEM, sel('debt(address)') + pad(addr)),
    raw(addr, sel('poolAInfo()')),
    raw(addr, sel('poolBInfo()')),
  ]);
  const bal = Number(await pub.getBalance({ address: addr })) / 1e18;
  // poolAInfo()/poolBInfo() 返回 (address addr, uint160 sqrtP, bool seen)
  let gap = null;
  const sa = a?.[1], sb = b?.[1];
  if (sa && sb && sa > 0n && sb > 0n) {
    const big = sa > sb ? sa : sb, small = sa > sb ? sb : sa;
    const r = (big * 10n ** 18n) / small;
    gap = Number((((r * r) / 10n ** 18n - 10n ** 18n) * 10000n) / 10n ** 18n);
  }

  // 绝对价格：WETH/USDC 池里 token0=USDC(6) token1=WETH(18)
  // price(raw, token1 per token0) = (sqrtP / 2^96)^2；换成 USDC per WETH 再按小数位调整
  const priceOf = (sqrtP) => {
    if (!sqrtP || sqrtP === 0n) return null;
    const Q96 = 2n ** 96n;
    const raw = (sqrtP * sqrtP) / (Q96 * Q96); // token1 per token0（原始单位）
    if (raw === 0n) return null;
    // USDC(6) per WETH(18)：先取倒数，再乘 10^(18-6)
    const usdcPerWeth = (10n ** 18n * 10n ** 12n) / raw;
    return Number(usdcPerWeth) / 1e18;
  };

  return {
    balance: +bal.toFixed(4),
    reserves: resW ? +(Number(resW[0]) / 1e18).toFixed(4) : null,
    debt: debtW ? +(Number(debtW[0]) / 1e18).toFixed(6) : null,
    counters: { candidates: c, expired: e, fired: f },
    params: { minGapBps: mg, confirmBlocks: cb },
    selfFund: { times: tu, total: tt == null ? null : +(tt / 1e18).toFixed(4) },
    gapBps: gap,
    prices: { a: priceOf(sa), b: priceOf(sb) },
    crossCostBps: 35, // 0.05% + 0.30% 的手续费之和（跨这两池的硬成本）
    seen: { a: a ? Number(a[2]) === 1 : false, b: b ? Number(b[2]) === 1 : false },
  };
}

let evCache = { at: 0, addr: null, data: [] };
async function recentEvents(addr, span = 14000) {
  if (evCache.addr === addr && Date.now() - evCache.at < 60_000) return evCache.data;
  const head = Number(await pub.getBlockNumber());
  const out = [];
  const items = [];
  for (const name of ['CandidateOpened', 'CandidateExpired', 'Fired', 'SelfFunded']) {
    const ev = gabi.find((x) => x.type === 'event' && x.name === name);
    if (!ev) continue;
    items.push({ name, item: parseAbiItem(`event ${name}(${ev.inputs.map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(',')})`) });
  }
  const CHUNK = 2000;
  for (let from = head - span; from <= head; from += CHUNK) {
    try {
      const logs = await pub.getLogs({ address: addr, events: items.map((i) => i.item), fromBlock: BigInt(from), toBlock: BigInt(Math.min(from + CHUNK - 1, head)) });
      for (const l of logs) {
        const name = items.find((i) => i.item.name === l.eventName)?.name;
        if (!name) continue;
        out.push({ kind: name, block: Number(l.blockNumber), tx: l.transactionHash, args: JSON.parse(JSON.stringify(l.args, (k, v) => (typeof v === 'bigint' ? v.toString() : v))) });
      }
    } catch { /* 分片失败就跳过 */ }
  }
  const data = out.sort((x, y) => y.block - x.block).slice(0, 14);
  evCache = { at: Date.now(), addr, data };
  return data;
}

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

// ── 分时：直接从源链两只池子的 Swap 重算价格序列（不依赖本地记录）
const POOL_A = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const POOL_B = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const SWAP_TOPIC = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));
const baseSepolia = defineChain({ id: 84532, name: 'Base Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia.base.org'] } } });
const sepoliaChain = defineChain({ id: 11155111, name: 'Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://ethereum-sepolia.publicnode.com'] } } });
const origin = createPublicClient({ chain: sepoliaChain, transport: vhttp('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const Q96 = 2n ** 96n;
const priceOf = (sqrtP) => {
  if (!sqrtP || sqrtP === 0n) return null;
  const raw = (sqrtP * sqrtP) / (Q96 * Q96);
  if (raw === 0n) return null;
  return Number((10n ** 30n) / raw) / 1e18; // USDC(6) per WETH(18)
};

let histCache = { at: 0, hours: 0, data: null };
async function history(hours) {
  if (histCache.data && Date.now() - histCache.at < 60_000 && histCache.hours === hours) return histCache.data;

  const head = Number(await origin.getBlockNumber());
  const from = head - hours * 300; // Sepolia 12s ≈ 300 块/小时
  const fetchPool = async (addr) => {
    const out = [];
    for (let s = from; s <= head; s += 1900) {
      const e = Math.min(s + 1899, head);
      const logs = await origin.getLogs({ address: addr, topics: [SWAP_TOPIC], fromBlock: BigInt(s), toBlock: BigInt(e) });
      for (const l of logs) {
        const w = l.data.slice(2).match(/.{64}/g) ?? [];
        if (w.length < 5) continue;
        out.push({ block: Number(l.blockNumber), sqrtP: BigInt('0x' + w[2]) });
      }
    }
    return out.sort((a, b) => a.block - b.block);
  };

  const [evA, evB] = await Promise.all([fetchPool(POOL_A), fetchPool(POOL_B)]);
  let sa = 0n, sb = 0n, ia = 0, ib = 0;
  const points = [];
  while (ia < evA.length || ib < evB.length) {
    const takeA = ib >= evB.length || (ia < evA.length && evA[ia].block <= evB[ib].block);
    const e = takeA ? evA[ia++] : evB[ib++];
    if (takeA) sa = e.sqrtP; else sb = e.sqrtP;
    if (sa === 0n || sb === 0n) continue;
    const big = sa > sb ? sa : sb, small = sa > sb ? sb : sa;
    const r = (big * 10n ** 18n) / small;
    points.push({
      block: e.block,
      pa: priceOf(sa),
      pb: priceOf(sb),
      gap: Number((((r * r) / 10n ** 18n - 10n ** 18n) * 10000n) / 10n ** 18n),
    });
  }

  // 时间戳（抽样，避免上千次 getBlock）
  const step = Math.max(1, Math.floor(points.length / 40));
  for (let i = 0; i < points.length; i += step) {
    try {
      const b = await origin.getBlock({ blockNumber: BigInt(points[i].block) });
      points[i].t = Number(b.timestamp);
    } catch { points[i].t = null; }
  }
  let lastT = null;
  for (const p of points) { if (p.t == null) p.t = lastT; else lastT = p.t; }
  for (let i = points.length - 1; i >= 0; i--) if (points[i].t == null) points[i].t = points[i + 1]?.t ?? Math.floor(Date.now() / 1000);
  if (points[0]) points[0].t = points[0].t ?? Math.floor(Date.now() / 1000);

  const data = {
    hours,
    poolA: POOL_A,
    poolB: POOL_B,
    crossCostBps: 35,
    fromBlock: from,
    toBlock: head,
    count: points.length,
    // 只保留有空值以外的点
    points: points.filter((p) => p.pa != null && p.pb != null),
    at: new Date().toISOString(),
  };
  histCache = { at: Date.now(), hours, data };
  return data;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/landing.html')) {
    const file = path.join(ROOT, 'web', 'landing.html');
    if (!existsSync(file)) return json(res, 404, { error: 'missing landing.html' });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(readFileSync(file));
  }

  if (req.method === 'GET' && (url.pathname === '/console' || url.pathname === '/dashboard.html')) {
    const file = path.join(ROOT, 'web', 'dashboard.html');
    if (!existsSync(file)) return json(res, 404, { error: 'missing dashboard.html' });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(readFileSync(file));
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    try {
      const which = url.searchParams.get('guard') ?? 'buy';
      const g = GUARDS[which];
      if (!g) return json(res, 400, { error: 'unknown guard' });
      const [state, events, vault, life] = await Promise.all([guardState(g.addr), recentEvents(g.addr), vaultState(), lifecycle(g.addr)]);
      const head = Number(await pub.getBlockNumber());
      return json(res, 200, {
        guard: { key: which, label: g.label, addr: g.addr },
        state, events,
        vault,
        life,
        signer: { addr: account.address, balance: +(Number(await pub.getBalance({ address: account.address })) / 1e18).toFixed(4) },
        lasnaBlock: head,
        at: new Date().toISOString(),
      });
    } catch (e) { return json(res, 500, { error: String(e.message ?? e) }); }
  }

  if (req.method === 'GET' && url.pathname === '/api/history') {
    try {
      const hours = Math.min(48, Number(url.searchParams.get('hours') ?? 4));
      const data = await history(hours);
      return json(res, 200, data);
    } catch (e) { return json(res, 500, { error: String(e.message ?? e) }); }
  }

  if (req.method === 'POST' && url.pathname === '/api/action') {
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const { guard, action, minGapBps, confirmBlocks } = JSON.parse(body || '{}');
      const g = GUARDS[guard];
      if (!g) return json(res, 400, { error: 'unknown guard' });
      let hash;
      if (action === 'start') {
        hash = await wal.writeContract({ address: g.addr, abi: gabi, functionName: 'setActive', args: [true], gasPrice: 110_000_000_000n, gas: 400_000n });
      } else if (action === 'stop') {
        hash = await wal.writeContract({ address: g.addr, abi: gabi, functionName: 'setActive', args: [false], gasPrice: 110_000_000_000n, gas: 400_000n });
      } else if (action === 'params') {
        hash = await wal.writeContract({ address: g.addr, abi: gabi, functionName: 'setParams', args: [BigInt(minGapBps), BigInt(confirmBlocks)], gasPrice: 110_000_000_000n, gas: 150_000n });
      } else {
        return json(res, 400, { error: 'unknown action' });
      }
      const rc = await pub.waitForTransactionReceipt({ hash });
      return json(res, 200, { ok: rc.status === 'success', hash, block: Number(rc.blockNumber) });
    } catch (e) { return json(res, 500, { error: (e.shortMessage ?? e.message ?? String(e)).slice(0, 300) }); }
  }

  // ── 策略插槽：护栏的 recorder 就是可替换的执行器 ──
  if (req.method === 'GET' && url.pathname === '/api/strategy') {
    try {
      const which = url.searchParams.get('guard') ?? 'buy';
      const g = GUARDS[which];
      if (!g) return json(res, 400, { error: 'unknown guard' });
      const current = (await pub.readContract({ address: g.addr, abi: gabi, functionName: 'recorder' })).toLowerCase();
      const options = [];
      const REG = [
        ['sepolia:RebalanceVault', 'rebalance', 'Atomic rebalance', 'One round trip: buy the cheap pool, sell the dear one.'],
        ['sepolia:ProfitSweeper', 'sweep', 'Profit sweep', 'Moves anything above a watermark to the treasury once a signal is confirmed.'],
        ['sepolia:PauseSwitch', 'pause', 'Circuit breaker', 'Trips a downstream pause switch once, then disarms itself.'],
      ];
      const ABI = {
        rebalance: JSON.parse(readFileSync(path.join(ROOT, 'build', 'RebalanceVault.json'), 'utf8')).abi,
        sweep: JSON.parse(readFileSync(path.join(ROOT, 'build', 'ProfitSweeper.json'), 'utf8')).abi,
        pause: JSON.parse(readFileSync(path.join(ROOT, 'build', 'PauseSwitch.json'), 'utf8')).abi,
      };
      for (const [key, kind, label, summary] of REG) {
        const addr = STATE[key];
        if (!addr) continue;
        const abi = ABI[kind];
        const r = async (fn) => { try { return await sepPub.readContract({ address: addr, abi, functionName: fn }); } catch { return null; } };
        if (kind === 'rebalance') {
          const [tradeUsdc, minProfitBps, maxRounds, rounds, profit, usdc, paused, autoSize] = await Promise.all([
            r('tradeUsdc'), r('minProfitBps'), r('maxRounds'), r('rounds'), r('profitUsdc'), r('usdcBalance'), r('paused'), r('autoSize'),
          ]);
          options.push({
            addr, kind, key, label, summary, active: addr.toLowerCase() === current,
            params: { tradeUsdc: tradeUsdc == null ? null : Number(tradeUsdc), minProfitBps: minProfitBps == null ? null : Number(minProfitBps), maxRounds: maxRounds == null ? null : Number(maxRounds), autoSize: autoSize ?? null },
            stats: { rounds: rounds == null ? null : Number(rounds), profit: profit == null ? null : +(Number(profit) / 1e6).toFixed(6), usdc: usdc == null ? null : +(Number(usdc) / 1e6).toFixed(6), paused: paused ?? null },
          });
        } else if (kind === 'sweep') {
          const [watermark, minSweep, sweeps, sweptTotal, bal, paused] = await Promise.all([
            r('watermark'), r('minSweep'), r('sweeps'), r('sweptTotal'), r('balance'), r('paused'),
          ]);
          options.push({
            addr, kind, key, label, summary, active: addr.toLowerCase() === current,
            params: { watermark: watermark == null ? null : Number(watermark), minSweep: minSweep == null ? null : Number(minSweep) },
            stats: { rounds: sweeps == null ? null : Number(sweeps), profit: sweptTotal == null ? null : +(Number(sweptTotal) / 1e6).toFixed(6), usdc: bal == null ? null : +(Number(bal) / 1e6).toFixed(6), paused: paused ?? null },
          });
        } else {
          const [armed, trips, target, paused] = await Promise.all([r('armed'), r('trips'), r('target'), r('paused')]);
          options.push({
            addr, kind, key, label, summary, active: addr.toLowerCase() === current,
            params: { armed: armed ?? null, target: target ?? null },
            stats: { rounds: trips == null ? null : Number(trips), profit: null, usdc: null, paused: paused ?? null },
          });
        }
      }
      return json(res, 200, { guard: { key: which, label: g.label, addr: g.addr }, current, options });
    } catch (e) { return json(res, 500, { error: String(e.message ?? e) }); }
  }

  // 切换策略：把护栏的 recorder 指向另一个执行器（护栏本身不动）
  if (req.method === 'POST' && url.pathname === '/api/strategy') {
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const { guard, recorder } = JSON.parse(body || '{}');
      const g = GUARDS[guard];
      if (!g) return json(res, 400, { error: 'unknown guard' });
      if (!/^0x[0-9a-fA-F]{40}$/.test(recorder ?? '')) return json(res, 400, { error: 'bad recorder address' });
      const hash = await wal.writeContract({ address: g.addr, abi: gabi, functionName: 'setRecorder', args: [recorder], gasPrice: 110_000_000_000n, gas: 200_000n });
      const rc = await pub.waitForTransactionReceipt({ hash });
      return json(res, 200, { ok: rc.status === 'success', hash, block: Number(rc.blockNumber) });
    } catch (e) { return json(res, 500, { error: (e.shortMessage ?? e.message ?? String(e)).slice(0, 300) }); }
  }

  // 改执行器参数（策略内部参数，护栏的判定规则不参与）
  if (req.method === 'POST' && url.pathname === '/api/strategy/params') {
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const { key, params } = JSON.parse(body || '{}');
      const addr = STATE[key];
      if (!addr) return json(res, 400, { error: 'unknown executor' });
      const kindOf = key.includes('Rebalance') ? 'rebalance' : key.includes('Sweeper') ? 'sweep' : 'pause';
      const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', kindOf === 'rebalance' ? 'RebalanceVault' : kindOf === 'sweep' ? 'ProfitSweeper' : 'PauseSwitch', '.json').replace('.json', '.json'), 'utf8')).abi;
      let hash;
      if (kindOf === 'rebalance') {
        hash = await sepWal.writeContract({
          address: addr, abi, functionName: 'setParams',
          args: [BigInt(params.tradeUsdc), BigInt(params.minProfitBps), BigInt(params.maxRounds), BigInt(params.cooldownBlocks ?? 300), BigInt(params.slippageBps ?? 200), !!params.paused],
          gas: 600_000n,
        });
      } else if (kindOf === 'sweep') {
        hash = await sepWal.writeContract({
          address: addr, abi, functionName: 'setConfig',
          args: [BigInt(params.watermark ?? 0), BigInt(params.minSweep ?? 10000), params.treasury ?? STATE['sepolia:RebalanceVault'], !!params.paused],
          gas: 600_000n,
        });
      } else {
        hash = await sepWal.writeContract({
          address: addr, abi, functionName: 'setConfig',
          args: [params.target ?? STATE['sepolia:RebalanceVault'], !!params.armed, !!params.paused],
          gas: 600_000n,
        });
      }
      const rc = await sep.waitForTransactionReceipt({ hash });
      return json(res, 200, { ok: rc.status === 'success', hash, block: Number(rc.blockNumber) });
    } catch (e) { return json(res, 500, { error: (e.shortMessage ?? e.message ?? String(e)).slice(0, 300) }); }
  }

  json(res, 404, { error: 'not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`仪表盘 http://127.0.0.1:${PORT}`);
  console.log(`护栏：${Object.entries(GUARDS).map(([k, v]) => `${k}=${v.addr}`).join('  ')}`);
});
