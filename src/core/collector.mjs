// 采集编排：解析储备方向 → 拉事件 → 落库 → 补时间戳。
// 监听器与历史回填共用这一套，保证两条路径产出的是同一种原始数据。

import { fetchEvents, fetchTimestamps, readToken0 } from './rpc.mjs';
import { insertEvents, updateTimestamps, getMeta, upsertMeta } from './db.mjs';

/** 一次性解析每个池子的 token0 方向（结果缓存在 meta 里，链上不会变） */
export async function resolveReversed(client, db, cfg) {
  const map = {};
  for (const s of cfg.sources) {
    const key = `reversed.${s.id}`;
    let v = getMeta(db, key);
    if (v == null) {
      const t0 = await readToken0(client, s.address);
      v = t0 !== cfg.pair.base.address.toLowerCase() ? '1' : '0';
      upsertMeta(db, key, v);
    }
    map[s.address.toLowerCase()] = v === '1';
  }
  return map;
}

/** 拉 [from,to] 的事件并落库（含时间戳补齐）。返回新插入的事件行（已带 ts） */
export async function collectRange({ client, db, cfg, from, to, pauseMs, onProgress }) {
  const raw = await fetchEvents(client, cfg.sources, from, to, {
    chunkBlocks: cfg.collector.chunkBlocks,
    pauseMs: pauseMs ?? cfg.collector.requestPauseMs,
    onProgress,
  });
  if (!raw.length) return { inserted: 0, events: [], bad: raw.bad ?? 0 };

  // 已经有时间戳的块不必再问
  const hasTs = new Set(
    db
      .prepare('SELECT DISTINCT block FROM events WHERE block BETWEEN ? AND ? AND ts IS NOT NULL')
      .all(from, to)
      .map((r) => r.block)
  );
  const need = raw.map((r) => r.block).filter((b) => !hasTs.has(b));
  const tMap = await fetchTimestamps(client, need);

  // 把时间戳挂到行上（同块共享一个时间戳）
  const tsByBlock = new Map();
  for (const [b, t] of tMap) tsByBlock.set(b, t);
  for (const r of raw) if (!tsByBlock.has(r.block)) tsByBlock.set(r.block, null);

  const rows = raw.map((r) => ({ ...r, ts: tsByBlock.get(r.block) }));
  const ins = insertEvents(db, rows);

  const late = rows.filter((r) => r.ts == null);
  if (late.length) {
    // 落库时没拿到时间戳的，单独补一次
    const more = await fetchTimestamps(client, late.map((r) => r.block));
    updateTimestamps(
      db,
      late
        .filter((r) => more.has(r.block))
        .map((r) => ({ pool: r.pool, block: r.block, logIndex: r.logIndex, ts: more.get(r.block) }))
    );
    for (const r of late) if (more.has(r.block)) r.ts = more.get(r.block);
  }
  return { inserted: ins.inserted, attempted: ins.attempted, events: rows, bad: raw.bad ?? 0 };
}
