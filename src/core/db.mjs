// 存储层：Node 24 内置 node:sqlite（零原生编译、零依赖）。
// 设计原则：events 表存"原始链上证据"（payload 原样 hex），windows 表只是缓存出来的结论。
// 任何统计都可以用 events + config 重算 —— 这是"离线也能复现"的基础。

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS events (
  pool       TEXT    NOT NULL,
  block      INTEGER NOT NULL,
  log_index  INTEGER NOT NULL,
  ts         INTEGER,
  payload    TEXT    NOT NULL,
  PRIMARY KEY (pool, block, log_index)
);
CREATE INDEX IF NOT EXISTS idx_events_order ON events (block, log_index);

CREATE TABLE IF NOT EXISTS windows (
  run_id       TEXT    NOT NULL,
  pair_id      TEXT    NOT NULL,
  seq          INTEGER NOT NULL,
  dir          TEXT,
  open_block   INTEGER, open_log_index INTEGER, open_pool TEXT, open_ts INTEGER, open_bps REAL,
  close_block  INTEGER, close_log_index INTEGER, close_pool TEXT, close_ts INTEGER, close_bps REAL,
  close_reason TEXT,
  peak_bps     REAL, trough_bps REAL, samples INTEGER,
  dur_ms       INTEGER, dur_blocks INTEGER, dur_est_ms INTEGER,
  censored     INTEGER DEFAULT 0,
  PRIMARY KEY (run_id, pair_id, seq)
);

CREATE TABLE IF NOT EXISTS runs (
  id          TEXT PRIMARY KEY,
  mode        TEXT,
  pair_id     TEXT,
  open_bps    REAL,
  close_bps   REAL,
  started_at  INTEGER,
  ended_at    INTEGER,
  from_block  INTEGER,
  to_block    INTEGER,
  config_hash TEXT,
  calc_version TEXT,
  note        TEXT
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

export function openDb(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  return db;
}

export function upsertMeta(db, key, value) {
  db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(
    key,
    String(value)
  );
}

export function getMeta(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key=?').get(key);
  return row ? row.value : fallback;
}

export function insertEvents(db, rows) {
  if (!rows.length) return { attempted: 0, inserted: 0 };
  const stmt = db.prepare('INSERT OR IGNORE INTO events(pool,block,log_index,ts,payload) VALUES(?,?,?,?,?)');
  let inserted = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const res = stmt.run(r.pool, r.block, r.logIndex, r.ts ?? null, r.payload);
      inserted += Number(res?.changes ?? 0);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { attempted: rows.length, inserted };
}

export function updateTimestamps(db, pairs) {
  if (!pairs.length) return;
  const stmt = db.prepare('UPDATE events SET ts=? WHERE pool=? AND block=? AND log_index=?');
  db.exec('BEGIN');
  try {
    for (const p of pairs) stmt.run(p.ts, p.pool, p.block, p.logIndex);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function loadEvents(db, { from = null, to = null } = {}) {
  const where = [];
  const args = [];
  if (from != null) {
    where.push('block >= ?');
    args.push(from);
  }
  if (to != null) {
    where.push('block <= ?');
    args.push(to);
  }
  const sql =
    'SELECT pool, block, log_index AS logIndex, ts, payload FROM events' +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY block, log_index, pool';
  return db.prepare(sql).all(...args);
}

export function saveWindows(db, runId, pairId, windows) {
  db.prepare('DELETE FROM windows WHERE run_id=? AND pair_id=?').run(runId, pairId);
  const stmt = db.prepare(`INSERT INTO windows(
    run_id,pair_id,seq,dir,open_block,open_log_index,open_pool,open_ts,open_bps,
    close_block,close_log_index,close_pool,close_ts,close_bps,close_reason,
    peak_bps,trough_bps,samples,dur_ms,dur_blocks,dur_est_ms,censored)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  db.exec('BEGIN');
  try {
    for (const w of windows) {
      stmt.run(
        runId,
        pairId,
        w.seq,
        w.dir,
        w.open.block,
        w.open.logIndex,
        w.open.pool,
        w.open.ts,
        w.openBps,
        w.close?.block ?? null,
        w.close?.logIndex ?? null,
        w.close?.pool ?? null,
        w.close?.ts ?? null,
        w.closeBps ?? null,
        w.close?.reason ?? null,
        w.peakBps,
        w.troughBps,
        w.samples,
        w.durMs,
        w.durBlocks,
        w.durEstMs,
        w.censored ? 1 : 0
      );
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function upsertRun(db, run) {
  db.prepare(`INSERT INTO runs(id,mode,pair_id,open_bps,close_bps,started_at,ended_at,from_block,to_block,config_hash,calc_version,note)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET ended_at=excluded.ended_at, to_block=excluded.to_block, note=excluded.note`)
    .run(
      run.id,
      run.mode,
      run.pairId ?? null,
      run.openBps ?? null,
      run.closeBps ?? null,
      run.startedAt ?? Date.now(),
      run.endedAt ?? null,
      run.fromBlock ?? null,
      run.toBlock ?? null,
      run.configHash ?? null,
      run.calcVersion ?? null,
      run.note ?? null
    );
}

export function eventCoverage(db) {
  return db
    .prepare('SELECT COUNT(*) AS n, MIN(block) AS minBlock, MAX(block) AS maxBlock, MIN(ts) AS minTs, MAX(ts) AS maxTs FROM events')
    .get();
}
