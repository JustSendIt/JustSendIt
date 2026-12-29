'use strict';
/* The chart store (owner, 2026-12-11: "stores all data about charts in the background"). Every settled candle the live chart
   is drawn from, kept in the site's own database: each venue's own public candles and the average worked out from them, for
   BTC, ETH and SOL, at 1m, 5m, 15m, 1h and 1d (lib/livechart.js reads and writes it; lib/predict.js reads it).

   A candle still being made is never written: what is kept is over. The two newest kept candles are written again on each
   read, because a venue can still correct a candle for a moment after it closes. With deps.keepAll (the server's
   MARKET_KEEP_ALL, on unless it is set to 0) every candle is kept; with it off, rows older than KEEP[tf] are let go, so
   the table has a ceiling. Public market data only: no visitor, no member, nothing about who looked at a chart. */

const DAY = 86400e3;
// how long a width is kept when the keep-all switch is off (null: kept). At these, the table stays under about 600,000 rows.
const KEEP = { '1m': 7 * DAY, '5m': 30 * DAY, '15m': 90 * DAY, '1h': 730 * DAY, '1d': null };
const TF_MS = { '1m': 60e3, '5m': 300e3, '15m': 900e3, '1h': 3600e3, '1d': DAY };

function createChartStore(deps) {
  const { db, now } = deps, log = deps.log || (() => {});
  db.exec('CREATE TABLE IF NOT EXISTS chart_candles (series TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL, o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, v REAL NOT NULL, PRIMARY KEY (series, tf, t)) WITHOUT ROWID');
  const ins = db.prepare('INSERT INTO chart_candles (series, tf, t, o, h, l, c, v) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (series, tf, t) DO UPDATE SET o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c, v = excluded.v');
  const qMax = db.prepare('SELECT MAX(t) m FROM chart_candles WHERE series = ? AND tf = ?');
  const qTail = db.prepare('SELECT t, o, h, l, c, v FROM chart_candles WHERE series = ? AND tf = ? ORDER BY t DESC LIMIT ?');
  const qRange = db.prepare('SELECT t, o, h, l, c, v FROM chart_candles WHERE series = ? AND tf = ? AND t >= ? AND t < ? ORDER BY t LIMIT ?');
  const newest = new Map();   // "series|tf" → the newest time kept (null: none), read once and kept in step
  const row = (r) => [r.t, r.o, r.h, r.l, r.c, r.v];
  const newestOf = (series, tf) => {
    const k = series + '|' + tf;
    if (!newest.has(k)) { const r = qMax.get(series, tf); newest.set(k, r && r.m != null ? r.m : null); }
    return newest.get(k);
  };

  /* keep a series' settled candles ([[t, o, h, l, c, v], …], oldest first). Only what is new since the last write goes to
     the database (and the two newest kept, again). Returns how many rows were written. */
  function put(series, tf, candles) {
    const ms = TF_MS[tf]; if (!ms || !Array.isArray(candles) || !candles.length) return 0;
    const t = now(), have = newestOf(series, tf), from = have == null ? -Infinity : have - ms;
    const rows = candles.filter((c) => c[0] >= from && c[0] + ms <= t && c[1] > 0 && c[2] >= c[3] && c[3] > 0 && c[4] > 0 && c[5] >= 0);
    if (!rows.length) return 0;
    db.exec('BEGIN');
    try { for (const c of rows) ins.run(series, tf, c[0], c[1], c[2], c[3], c[4], c[5]); db.exec('COMMIT'); }
    catch (e) { try { db.exec('ROLLBACK'); } catch {} log('chart store: ' + series + ' ' + tf + ' was not kept (' + String((e && e.message) || e) + ')'); return 0; }
    const top = rows[rows.length - 1][0];
    if (have == null || top > have) newest.set(series + '|' + tf, top);
    return rows.length;
  }
  // the newest n kept candles of a series, oldest first
  const tail = (series, tf, n) => qTail.all(series, tf, Math.max(1, Math.min(5000, n | 0))).reverse().map(row);
  // kept candles from `from` up to (not including) `to`, oldest first
  const range = (series, tf, from, to, limit) => qRange.all(series, tf, from, to, Math.max(1, Math.min(20000, (limit | 0) || 5000))).map(row);
  // let go of what is older than each width's keep (nothing, while everything is kept)
  function prune() {
    if (deps.keepAll) return 0;
    const t = now(); let n = 0;
    for (const tf of Object.keys(KEEP)) { if (KEEP[tf] == null) continue; try { n += Number(db.prepare('DELETE FROM chart_candles WHERE tf = ? AND t < ?').run(tf, t - KEEP[tf]).changes) || 0; } catch {} }
    return n;
  }
  // what is kept, for the admin page: one row a series and width
  const stats = () => db.prepare('SELECT series, tf, COUNT(*) n, MIN(t) first, MAX(t) last FROM chart_candles GROUP BY series, tf ORDER BY series, tf').all();
  return { put, tail, range, prune, stats, newestOf };
}

module.exports = { createChartStore, KEEP, TF_MS };
