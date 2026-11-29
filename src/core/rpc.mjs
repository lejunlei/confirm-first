// RPC 层：原始 JSON-RPC，不经过任何库的格式化层。
//
// 为什么这样写：
//  1) 本机实测 viem 的 getLogs 会静默丢掉 topics 过滤（拿回来的是该地址的全部日志），
//     batch 模式还会偶发返回 blockNumber:"0x" 的畸形 log。测量项目不能接受这种污染。
//  2) 免费公共节点对 getLogs 的块范围限制各家不同 → 自适应降档/升档，并把能吃多大范围记住。
//  3) 时间戳请求量大（24h × 数千条），用 JSON-RPC batch 压请求数，逐条校验返回是否合法。

import { eventTopicFor } from './topics.mjs';

const hex = (n) => '0x' + BigInt(n).toString(16);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeClient(cfg) {
  const urls = [cfg.chain.rpc, ...(cfg.chain.fallbackRpcs ?? [])].filter(Boolean);
  let idx = 0;
  let nextId = 1;
  let requests = 0;
  let throttled = 0;
  // 免费公共节点会 429。全局限速：两次请求之间至少间隔 minIntervalMs。
  const minIntervalMs = Math.max(0, cfg.collector?.minRequestIntervalMs ?? 120);
  let gate = 0;

  async function waitTurn() {
    const now = Date.now();
    const at = Math.max(now, gate);
    gate = at + minIntervalMs;
    if (at > now) await sleep(at - now);
  }

  async function post(body) {
    await waitTurn();
    const url = urls[idx % urls.length];
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
    if (res.status === 429) {
      throttled++;
      const retryAfter = Number(res.headers.get('retry-after') ?? 0);
      const wait = retryAfter > 0 ? retryAfter * 1000 : 1500 + Math.random() * 1500;
      await sleep(wait);
      throw new Error('HTTP 429 (rate limited)');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function request(method, params, opts = {}) {
    requests++;
    const tries = opts.retries ?? 6;
    let lastErr;
    for (let attempt = 0; attempt < tries; attempt++) {
      try {
        const j = await post({ jsonrpc: '2.0', id: nextId++, method, params });
        if (j.error) throw new Error(`${method}: ${j.error.message ?? JSON.stringify(j.error)}`);
        return j.result;
      } catch (e) {
        lastErr = e;
        if (urls.length > 1) idx++;
        // 探测类调用不要重试：超范围的 getLogs 重试只会把时间烧光
        if (tries === 1) break;
        await sleep(Math.min(8000, 300 * 2 ** attempt));
      }
    }
    throw new Error(`${method} 失败(${tries}次): ${lastErr?.message}`);
  }

  /** 批量请求；返回 Map<原下标, 结果>，坏掉的条目直接缺省，由调用方决定重试 */
  async function batch(calls) {
    requests++;
    const body = calls.map((c, i) => ({ jsonrpc: '2.0', id: `b${i}`, method: c.method, params: c.params }));
    const j = await post(body);
    const out = new Map();
    if (Array.isArray(j)) {
      for (const item of j) {
        if (!item || item.error || !item.id) continue;
        const i = Number(String(item.id).slice(1));
        out.set(i, item.result);
      }
    }
    return out;
  }

  return {
    request,
    batch,
    get stats() {
      return { requests, throttled };
    },
  };
}

export async function getHead(client) {
  return Number(BigInt(await client.request('eth_blockNumber', [])));
}

/** token0()（V2 与 V3 都有），用于把储备方向对齐到 (base, quote) */
export async function readToken0(client, pool) {
  const r = await client.request('eth_call', [{ to: pool, data: '0x0dfe1681' }, 'latest']);
  if (!r || r === '0x') throw new Error(`token0() 返回空: ${pool}`);
  return '0x' + r.slice(-40).toLowerCase();
}

/**
 * 取 [from,to] 区间内各源的取价事件（V2/Solidly 取 Sync，V3 取 Swap），
 * 返回原始 data（payload），归一化留给回放/分析阶段做 —— 这样"原始证据"和"计算口径"是分开的。
 * @returns {Promise<Array<{pool, block, logIndex, payload}> & {bad:number}>}
 */
export async function fetchEvents(client, sources, from, to, opts = {}) {
  const { chunkBlocks = 2000, pauseMs = 60, onProgress } = opts;
  const out = [];
  let bad = 0;
  let chunk = BigInt(Math.max(50, Math.floor(chunkBlocks / 8)));
  const maxChunk = BigInt(chunkBlocks);
  let cursor = BigInt(from);
  const end = BigInt(to);
  const addresses = [...new Set(sources.map((s) => s.address.toLowerCase()))];
  const topics = [...new Set(sources.map((s) => eventTopicFor(s.amm)))];

  while (cursor <= end) {
    const hi = cursor + chunk - 1n > end ? end : cursor + chunk - 1n;
    try {
      const logs = await client.request('eth_getLogs', [
        { address: addresses, topics: [topics], fromBlock: hex(cursor), toBlock: hex(hi) },
      ]);
      for (const l of logs) {
        if (!l?.blockNumber || l?.logIndex === undefined || !l?.transactionHash) {
          bad++;
          continue;
        }
        out.push({
          pool: String(l.address).toLowerCase(),
          block: Number(BigInt(l.blockNumber)),
          logIndex: Number(BigInt(l.logIndex)),
          payload: l.data,
        });
      }
      onProgress?.(Number(cursor), Number(hi), out.length);
      cursor = hi + 1n;
      if (chunk < maxChunk) chunk = chunk * 2n > maxChunk ? maxChunk : chunk * 2n;
      if (pauseMs) await sleep(pauseMs);
    } catch (e) {
      if (chunk <= 100n) throw new Error(`getLogs ${cursor}..${hi} 连续失败: ${e.message}`);
      chunk = chunk / 2n;
      await sleep(Math.max(pauseMs, 250));
    }
  }
  out.bad = bad;
  return out.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
}

/** 批量取区块时间戳（链上时钟，秒级）。批量大小自适应（节点扛不住就缩），批次并发跑。 */
export async function fetchTimestamps(client, blockNumbers, { maxBatch = 80, concurrency = 4 } = {}) {
  const uniq = [...new Set(blockNumbers)];
  const map = new Map();
  let queue = uniq.slice();
  let curBatch = maxBatch;

  async function worker() {
    while (queue.length) {
      const n = Math.min(curBatch, queue.length);
      const take = queue.slice(0, n);
      queue = queue.slice(n);
      let res = null;
      try {
        res = await client.batch(take.map((b) => ({ method: 'eth_getBlockByNumber', params: [hex(b), false] })));
        curBatch = Math.min(maxBatch, Math.round(curBatch * 1.25));
      } catch {
        curBatch = Math.max(8, Math.floor(curBatch / 2));
        queue = take.concat(queue); // 放回去，稍后用更小的批量重试
        await sleep(400);
        continue;
      }
      for (let k = 0; k < take.length; k++) {
        const b = res.get(k);
        if (b?.timestamp && /^0x[0-9a-f]+$/i.test(b.timestamp)) map.set(take[k], Number(BigInt(b.timestamp)));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, uniq.length || 1) }, worker));

  // 批量里漏掉的（节点截断/坏条目）逐条补，并发但有限速
  const missing = uniq.filter((n) => !map.has(n));
  let mi = 0;
  async function one() {
    while (mi < missing.length) {
      const n = missing[mi++];
      try {
        const b = await client.request('eth_getBlockByNumber', [hex(n), false]);
        if (b?.timestamp) map.set(n, Number(BigInt(b.timestamp)));
      } catch {
        /* 留空 */
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, missing.length || 1) }, one));
  return map;
}

/** 找时间戳 <= targetTs 的最后一个块 */
export async function findBlockAtOrBefore(client, targetTs, headNumber) {
  const head = await client.request('eth_getBlockByNumber', [hex(headNumber), false]);
  const headTs = Number(BigInt(head.timestamp));
  const nominal = 0.2;
  let lo = Math.max(1, headNumber - Math.ceil((headTs - targetTs) / nominal) - 5000);
  let hi = headNumber;
  for (let k = 0; k < 40; k++) {
    const b = await client.request('eth_getBlockByNumber', [hex(lo), false]);
    if (Number(BigInt(b.timestamp)) <= targetTs) break;
    lo = Math.max(1, lo - 50000);
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const b = await client.request('eth_getBlockByNumber', [hex(mid), false]);
    if (Number(BigInt(b.timestamp)) <= targetTs) lo = mid;
    else hi = mid;
  }
  return hi;
}
