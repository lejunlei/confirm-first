// 分析：从原始事件重新推导窗口，给出分位数/小时分布/最长最短/延迟预算结论。
// 全部从 events 表重算，不读缓存的 windows 表 —— 阈值可以任意扫，结论可复算。
// 用法: node src/analyze.mjs [--hours 24] [--json data/analysis.json]
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { loadConfig, ROOT, CALC_VERSION } from './core/config.mjs';
import { openDb, loadEvents, getMeta, eventCoverage } from './core/db.mjs';
import { deriveWindows, quantile, bootstrapMedianCI } from './core/derive.mjs';

const args = process.argv.slice(2);
const argOf = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};

const cfgFile = argOf('config', 'config.json');
const cfg = await loadConfig(path.join(ROOT, cfgFile));
const db = openDb(path.join(ROOT, argOf('db', 'data/window.db')));
const outFile = argOf('json', path.join(ROOT, 'data/analysis.json'));
const onlyHours = argOf('hours', null);
const utcOffset = cfg.analysis?.utcOffsetHours ?? 8;

const allEvents = loadEvents(db);
if (!allEvents.length) {
  console.error('库里没有事件，先跑 backfill');
  process.exit(1);
}
const cov = eventCoverage(db);
const reversed = JSON.parse(getMeta(db, 'dataset.reversed', '{}'));
const srcById = new Map(cfg.sources.map((s) => [s.id, s]));

// 只保留 ts 的事件（缺时间戳的无法算窗口时长，单列计数）
const events = allEvents.filter((e) => e.ts != null);
const missingTs = allEvents.length - events.length;

let fromBlock = cov.minBlock;
if (onlyHours) {
  const cutoff = cov.maxTs - Number(onlyHours) * 3600;
  fromBlock = events.find((e) => e.ts >= cutoff)?.block ?? cov.minBlock;
}
const scoped = onlyHours ? events.filter((e) => e.block >= fromBlock) : events;

function feeCostBps(pair) {
  const a = srcById.get(pair.a);
  const b = srcById.get(pair.b);
  return (a?.feeBps ?? 30) + (b?.feeBps ?? 30);
}

function statsOf(windows) {
  const durs = windows.map((w) => w.durEstMs).filter((x) => x != null).sort((a, b) => a - b);
  const dursOn = windows.map((w) => w.durMs).filter((x) => x != null).sort((a, b) => a - b);
  const peaks = windows.map((w) => Math.abs(w.peakBps)).sort((a, b) => a - b);
  const hours = new Array(24).fill(0);
  for (const w of windows) {
    const h = (new Date(w.open.ts * 1000).getUTCHours() + utcOffset + 24) % 24;
    hours[h]++;
  }
  return {
    n: windows.length,
    dur: {
      p10: quantile(durs, 0.1),
      p50: quantile(durs, 0.5),
      p90: quantile(durs, 0.9),
      p99: quantile(durs, 0.99),
      mean: durs.length ? durs.reduce((s, x) => s + x, 0) / durs.length : null,
      min: durs[0] ?? null,
      max: durs.at(-1) ?? null,
    },
    // 对照口径：链上时间戳只有整秒，用来验证「按块估」没有系统性偏移
    durOnchain: {
      p50: quantile(dursOn, 0.5),
      p90: quantile(dursOn, 0.9),
      p99: quantile(dursOn, 0.99),
    },
    peakBps: {
      p50: quantile(peaks, 0.5),
      p90: quantile(peaks, 0.9),
      max: peaks.at(-1) ?? null,
    },
    byHourLocal: hours,
    under1s: durs.filter((x) => x < 1000).length,
    under5s: durs.filter((x) => x < 5000).length,
  };
}

const result = {
  generatedAt: new Date().toISOString(),
  calcVersion: CALC_VERSION,
  configHash: cfg.__hash,
  chain: cfg.chain.name,
  asset: `${cfg.pair.base.symbol}/${cfg.pair.quote.symbol}`,
  coverage: {
    fromBlock: cov.minBlock,
    toBlock: cov.maxBlock,
    fromTs: cov.minTs,
    toTs: cov.maxTs,
    hours: +((cov.maxTs - cov.minTs) / 3600).toFixed(2),
    events: allEvents.length,
    eventsInScope: scoped.length,
    missingTs,
    distinctPools: db.prepare('SELECT COUNT(DISTINCT pool) AS n FROM events').get().n,
    integrity: integrityOf(scoped, cov),
  },
  pairs: [],
};

// 完整性：事件块之间的最大空洞（断档 = 采集中间掉了一段，会让窗口寿命虚高）
function integrityOf(evts, coverage) {
  const blocks = [...new Set(evts.map((e) => e.block))].sort((a, b) => a - b);
  if (blocks.length < 2) return null;
  let maxGap = 0;
  let maxGapAt = null;
  for (let i = 1; i < blocks.length; i++) {
    const g = blocks[i] - blocks[i - 1];
    if (g > maxGap) {
      maxGap = g;
      maxGapAt = blocks[i - 1];
    }
  }
  const spanBlocks = coverage.maxBlock - coverage.minBlock + 1;
  return {
    distinctBlocks: blocks.length,
    spanBlocks,
    maxGapBlocks: maxGap,
    maxGapAfterBlock: maxGapAt,
    maxGapApproxSec: Math.round((maxGap * cfg.chain.nominalBlockMs) / 1000),
    gapsOver1min: blocks.reduce((n, b, i) => (i && (b - blocks[i - 1]) * cfg.chain.nominalBlockMs > 60000 ? n + 1 : n), 0),
  };
}

console.log(
  `数据覆盖 ${new Date(cov.minTs * 1000).toISOString()} .. ${new Date(cov.maxTs * 1000).toISOString()} ` +
    `(${result.coverage.hours}h, ${allEvents.length} 条事件, 缺失时间戳 ${missingTs})`
);
{
  const it = result.coverage.integrity;
  console.log(
    `完整性：${it.distinctBlocks} 个有事件的块 / 跨度 ${it.spanBlocks} 块；` +
      `最大空洞 ${it.maxGapBlocks} 块 ≈ ${it.maxGapApproxSec}s，>1min 的空洞 ${it.gapsOver1min} 处\n`
  );
}

for (const pair of cfg.pairs) {
  const fee = feeCostBps(pair);
  const thresholds = cfg.analysis?.thresholds ?? [10];
  const rows = [];
  for (const th of thresholds) {
    const t0 = Date.now();
    const { windows, openAtEnd, fed } = deriveWindows(
      scoped,
      { pair, sources: cfg.sources, reversed, pairInfo: cfg.pair },
      {
        openBps: th,
        closeBps: th / 2,
        minWindowBlocks: cfg.windows.minWindowBlocks,
        nominalBlockMs: cfg.chain.nominalBlockMs,
      }
    );
    const s = statsOf(windows);
    // 经济意义：峰值必须盖过两边手续费 + gas 才算真能吃
    const gasBps = ((cfg.analysis?.gasUsd ?? 0.02) / (cfg.analysis?.tradeSizes?.[1] ?? 10000)) * 10000;
    const actionable = windows.filter((w) => Math.abs(w.peakBps) > fee + gasBps);
    const aDur = actionable.map((w) => w.durEstMs).filter((x) => x != null).sort((a, b) => a - b);
    rows.push({
      openBps: th,
      closeBps: th / 2,
      ...s,
      eventsFed: fed,
      openAtEnd: !!openAtEnd,
      feeCostBps: fee,
      actionable: {
        n: actionable.length,
        p50: quantile(aDur, 0.5),
        p90: quantile(aDur, 0.9),
        max: aDur.at(-1) ?? null,
      },
      deriveMs: Date.now() - t0,
    });
    console.log(
      `${pair.id.padEnd(12)} ≥${String(th).padStart(4)}bps  窗口 ${String(s.n).padStart(4)}  ` +
        `p50=${fmt(s.dur.p50)} p90=${fmt(s.dur.p90)} p99=${fmt(s.dur.p99)} max=${fmt(s.dur.max)}  ` +
        `[秒级口径 p50=${fmt(s.durOnchain.p50)}]  ` +
        `峰值p50=${s.peakBps.p50?.toFixed(1) ?? '-'}bps  可吃(>${fee + gasBps}bps) ${actionable.length}  ` +
        `[${Date.now() - t0}ms]`
    );
  }
  const headline = rows.find((r) => r.openBps === (cfg.windows.openBps ?? 10));

  // 经济口径：直接用「手续费地板 + 余量」当阈值重推一遍。
  // 不能拿低阈值窗口按峰值过滤——那会把"能吃多久"算成整个低阈值窗口的寿命，系统性夸大。
  const margin = cfg.analysis?.actionableMarginBps ?? 2;
  const ecoThreshold = Math.round((fee + margin) * 100) / 100;
  const eco = deriveWindows(
    scoped,
    { pair, sources: cfg.sources, reversed, pairInfo: cfg.pair },
    {
      openBps: ecoThreshold,
      closeBps: ecoThreshold / 2,
      minWindowBlocks: cfg.windows.minWindowBlocks,
      nominalBlockMs: cfg.chain.nominalBlockMs,
    }
  );
  const ecoDurs = eco.windows.map((w) => w.durEstMs).filter((x) => x != null).sort((a, b) => a - b);
  const grid = cfg.analysis?.latencyGridMs ?? [200, 1000, 5000, 15000, 60000];
  const survival = grid.map((ms) => ({
    latencyMs: ms,
    share: ecoDurs.length ? +(ecoDurs.filter((d) => d > ms).length / ecoDurs.length).toFixed(4) : null,
  }));
  const economic = {
    openBps: ecoThreshold,
    feeCostBps: fee,
    marginBps: margin,
    n: eco.windows.length,
    p10: quantile(ecoDurs, 0.1),
    p50: quantile(ecoDurs, 0.5),
    p90: quantile(ecoDurs, 0.9),
    p99: quantile(ecoDurs, 0.99),
    max: ecoDurs.at(-1) ?? null,
    min: ecoDurs[0] ?? null,
    survival,
  };
  console.log(
    `  ▸ 经济口径（≥${ecoThreshold}bps = 手续费 ${fee} + 余量 ${margin}）: 窗口 ${economic.n}  ` +
      `p50=${fmt(economic.p50)} p90=${fmt(economic.p90)}  ` +
      `延迟 1s 吃到 ${pct(survival.find((s) => s.latencyMs === 1000)?.share)}，` +
      `5s 吃到 ${pct(survival.find((s) => s.latencyMs === 5000)?.share)}\n`
  );

  // 执行口径：给定交易额，两腿往返后的净边际（正=真能赚）。
  // strict = 两腿都必须在当前 tick 内打完；extrapolate = 允许跨 tick（假设 L 不变，乐观上界）。
  // 两个口径一起报，夹住真实值。
  const exCfg = cfg.execution ?? { tradeSizeUsd: 10000, openBps: 1, closeBps: 0 };
  const execution = [];
  for (const size of cfg.analysis?.tradeSizes ?? [exCfg.tradeSizeUsd]) {
    const runOne = (policy) =>
      deriveWindows(
        scoped,
        { pair, sources: cfg.sources, reversed, pairInfo: cfg.pair },
        {
          metric: 'exec',
          execSizeUsd: size,
          execPolicy: policy,
          openBps: exCfg.openBps,
          closeBps: exCfg.closeBps,
          minWindowBlocks: 0,
          nominalBlockMs: cfg.chain.nominalBlockMs,
        }
      );
    const r = runOne('extrapolate');
    const rStrict = runOne('strict');
    const ds = r.windows.map((w) => w.durEstMs).filter((x) => x != null).sort((a, b) => a - b);
    const dsStrict = rStrict.windows.map((w) => w.durEstMs).filter((x) => x != null).sort((a, b) => a - b);
    // 两档机会分开算：
    //  · 跨块（durBlocks≥1）：状态在块之间持续存在，普通机器人也能看到并下手
    //  · 块内（durBlocks=0）：同块内 A 池先动、B 池后并，中间那个状态只有靠同块排序
    //    （backrun / bundle）才吃得到 —— 那是搜索者的机会，不是普通脚本的机会
    const multi = r.windows.filter((w) => (w.durBlocks ?? 0) >= 1);
    const intra = r.windows.filter((w) => (w.durBlocks ?? 0) === 0);
    const profitOf = (arr) => arr.reduce((s, w) => s + (size * Math.max(0, w.peakBps)) / 10000, 0);
    const multiProfitUsd = profitOf(multi);
    const intraProfitUsd = profitOf(intra);
    const spanHours = Math.max(1, (cov.maxTs - cov.minTs) / 3600);
    const intraBlock = intra.length;
    const ci = bootstrapMedianCI(ds);
    const surv = grid.map((ms) => ({
      latencyMs: ms,
      share: ds.length ? +(ds.filter((d) => d > ms).length / ds.length).toFixed(4) : null,
    }));
    const row = {
      tradeSizeUsd: size,
      openBps: exCfg.openBps,
      n: ds.length,
      nStrict: dsStrict.length,
      p10: quantile(ds, 0.1),
      p50: quantile(ds, 0.5),
      p90: quantile(ds, 0.9),
      p99: quantile(ds, 0.99),
      max: ds.at(-1) ?? null,
      totalMs: ds.reduce((a, b) => a + b, 0),
      medianCI: ci,
      survival: surv,
      edgeNullEvents: r.edgeNull,
      feedEvents: r.fed,
      nMultiBlock: multi.length,
      nIntraBlock: intraBlock,
      multiProfitUsd: +multiProfitUsd.toFixed(4),
      intraProfitUsd: +intraProfitUsd.toFixed(4),
      multiDailyProfitUsd: +((multiProfitUsd / spanHours) * 24).toFixed(4),
      intraDailyProfitUsd: +((intraProfitUsd / spanHours) * 24).toFixed(4),
      totalMs: ds.reduce((a, b) => a + b, 0),
      executableShareOfTime: +((ds.reduce((a, b) => a + b, 0) / 1000 / (spanHours * 3600)) * 100).toFixed(4),
    };
    execution.push(row);
    console.log(
      `  ▸ 执行 $${String(size).padStart(5)}：窗口 ${String(row.n).padStart(3)}  ` +
        `跨块 ${String(multi.length).padStart(2)}（毛利润 $${multiProfitUsd.toFixed(2)}/24h）  ` +
        `块内 ${String(intra.length).padStart(2)}（毛利润 $${intraProfitUsd.toFixed(2)}/24h）  ` +
        `跨块 p50=${fmt(quantile(multi.map((w) => w.durEstMs).sort((a, b) => a - b), 0.5))}`
    );
  }
  console.log('');

  result.pairs.push({
    id: pair.id,
    label: pair.label,
    a: pair.a,
    b: pair.b,
    feeCostBps: fee,
    rows,
    headline,
    economic,
    execution,
  });
}

// 结论：用经济口径回答"要吃到一个套利窗口，延迟必须低于多少"
result.conclusion = result.pairs.map((p) => {
  const e = p.economic;
  return {
    pair: p.id,
    feeCostBps: p.feeCostBps,
    economicThresholdBps: e.openBps,
    actionableWindows: e.n,
    latencyBudgetMs_p50: e.p50,
    latencyBudgetMs_p90: e.p90,
    survival: e.survival,
    caption:
      `[${p.id}] 净边际地板 ${e.openBps}bps 以上共 ${e.n} 个窗口，寿命 p50=${fmt(e.p50)}、p90=${fmt(e.p90)}；` +
      `端到端延迟 1s 能吃到 ${pct(e.survival.find((s) => s.latencyMs === 1000)?.share)}，` +
      `5s 只能吃到 ${pct(e.survival.find((s) => s.latencyMs === 5000)?.share)}。`,
  };
});

writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf8');
console.log(`结论已写入 ${outFile}`);
for (const c of result.conclusion) if (c.caption) console.log('  • ' + c.caption);

function fmt(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3600000) return `${(ms / 60000).toFixed(1)}min`;
  return `${(ms / 3600000).toFixed(1)}h`;
}

function pct(x) {
  return x == null ? '—' : `${(x * 100).toFixed(0)}%`;
}
