'use strict';
/* The market history's own backup (owner, 2026-12-29: "make sure all market data is kept cached and all token data so
   nothing is removed there"; a backup has to carry that history too — a reading from weeks ago cannot be read again from
   its source).

   A daily backup of the whole database is scrubbed and slimmed (server.js BACKUP_SCRUB), and every copy of it is written
   again at each key rotation, so the bulk market history cannot live inside it without making every one of those steps
   heavier each day. It gets a copy of its own instead: ONE file, market-history.sqlite, that only ever grows.

     · It holds the public market tables and nothing else (TABLES): no member, no visitor, no IP, no session, nothing
       encrypted. So it has no privacy scrub to run and no key to follow, and the key rotation leaves it alone.
     · It is brought up to date by NEW ROWS, never copied whole again: a table that only grows goes by its id (with a short
       tail written again, for values the collectors fill in late), one that is written in place goes by its time column,
       and a small table of current state is replaced whole.
     · It never loses a row of history: what the live site thins or deletes (with MARKET_KEEP_ALL off) stays here, and a
       stored profile the live site has emptied since (`keep`) keeps its text here.
     · After each run a table is counted on both sides; one that came out short is written across whole, once.
     · The live database is opened READ-ONLY here (a file: URI with mode=ro), from a thread of its own (server.js
       marketCopyOffThread): node:sqlite is synchronous, and the first run reads about two million rows.

   restoreMarketCopy() puts the history back into a database restored from a daily backup (scripts/market-history.mjs). */
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'), path = require('node:path');

const HOUR = 3600e3, DAY = 24 * HOUR;
const FILE = 'market-history.sqlite';
const META = '_market_copy';
const CHUNK = 20000;
/* how: 'id'    only grows, by its integer id; `tail` rows behind the newest are written again each run
        'time'  written in place: rows whose `col` is newer than the last run, less `margin`
        'state' small current state, replaced whole (on a restore: only where the copy's row is the newer one, by `at`)
   keep: columns whose value here outlives the live one being emptied (NULL), matched by `key` */
const TABLES = [
  { name: 'mkt_state', how: 'state' },               // first: a cursor older than the rows beside it only means a read done twice
  { name: 'mkt_coin_contract', how: 'state' },
  { name: 'liq_mark', how: 'state' },
  { name: 'liq_state', how: 'state' },
  { name: 'mkt_chain_snap', how: 'id' },
  { name: 'mkt_pool_snap', how: 'id' },
  { name: 'mkt_new_pool', how: 'id' },
  { name: 'mkt_rh_pulse', how: 'id', tail: 6000 },   // a row's pool counts are filled in once the new-pools reader has passed it (about 4 days of rows)
  { name: 'mkt_scan', how: 'id', tail: 2000, keep: ['json'], key: 'id' },   // a scan of the same token in the same ten minutes is counted into the row
  { name: 'mkt_radar', how: 'time', col: 'updated_at', keep: ['json'], key: 'pair' },
  { name: 'mkt_chain_series', how: 'time', col: 'at' },
  { name: 'chart_candles', how: 'time', col: 't', margin: 3 * DAY },   // the two newest candles of a width are written again (a day wide at most)
  { name: 'liq_cols', how: 'time', col: 'at' },
  { name: 'fg_hist', how: 'time', col: 'at' },
];
const NAMES = new Set(TABLES.map((t) => t.name));

const q = (name) => '"' + String(name).replace(/"/g, '""') + '"';
const roUri = (file) => 'file:' + encodeURI(path.resolve(file)).replace(/[?#]/g, (c) => encodeURIComponent(c)) + '?mode=ro';
const attach = (db, file, as) => db.exec("ATTACH DATABASE '" + roUri(file).replace(/'/g, "''") + "' AS " + as);
const rest = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const tableSql = (db, schema, name) => { const r = db.prepare('SELECT sql FROM ' + schema + ".sqlite_master WHERE type = 'table' AND name = ?").get(name); return r ? r.sql : null; };
const colsOf = (db, schema, name) => db.prepare('PRAGMA ' + schema + '.table_info(' + q(name) + ')').all();
const count = (db, schema, name) => db.prepare('SELECT COUNT(*) n FROM ' + schema + '.' + q(name)).get().n;
// the table as the other side made it, in this file: the same columns, keys and UNIQUE rules, and none of its indexes
const createLike = (db, sql, name) => db.exec(sql.replace(/^CREATE TABLE (IF NOT EXISTS )?("?)([A-Za-z_0-9]+)\2/, () => 'CREATE TABLE main.' + q(name)));
// a column the live table gained since (ALTER TABLE ADD COLUMN) is added here too, so a row still fits
function sameColumns(db, from, name) {
  const src = colsOf(db, from, name), have = new Set(colsOf(db, 'main', name).map((c) => c.name));
  for (const c of src) if (!have.has(c.name)) { db.exec('ALTER TABLE main.' + q(name) + ' ADD COLUMN ' + q(c.name) + ' ' + (c.type || '')); have.add(c.name); }
  return src.filter((c) => have.has(c.name)).map((c) => c.name);
}
// what is read from the other side (as x): a `keep` column takes this side's value when the other side's has been emptied
const pick = (t, names) => names.map((n) => ((t.keep || []).includes(n) && names.includes(t.key)
  ? 'COALESCE(x.' + q(n) + ', (SELECT m.' + q(n) + ' FROM main.' + q(t.name) + ' m WHERE m.' + q(t.key) + ' = x.' + q(t.key) + '))' : 'x.' + q(n))).join(', ');
// rows by id, a chunk at a time, each chunk its own transaction (a read of the live file is never held for long)
function byId(db, from, name, cols, sel, after, restMs) {
  let n = 0, at = after;
  const top = db.prepare('SELECT MAX(id) m FROM (SELECT id FROM ' + from + '.' + q(name) + ' WHERE id > ? ORDER BY id LIMIT ' + CHUNK + ')');
  const put = db.prepare('INSERT OR REPLACE INTO main.' + q(name) + ' (' + cols + ') SELECT ' + sel + ' FROM ' + from + '.' + q(name) + ' x WHERE x.id > ? AND x.id <= ?');
  for (;;) {
    const hi = top.get(at).m;
    if (hi == null) break;
    n += Number(put.run(at, hi).changes) || 0; at = hi;
    rest(restMs);
  }
  return n;
}

/* Bring the copy up to date. o: { from: the live database, to: the copy, now, restMs }. Returns what it did, a table at a
   time; ok is false when a table could not be brought across or the copy holds a table that is not market data. */
function syncMarketCopy(o) {
  const t0 = Date.now(), out = { ok: false, file: o.to, firstRun: false, added: 0, tables: [], ms: 0, why: null, check: null };
  let db = null;
  try {
    db = new DatabaseSync(o.to);
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 15000;');
    attach(db, o.from, 's');
    db.exec('CREATE TABLE IF NOT EXISTS ' + META + ' (k TEXT PRIMARY KEY, v TEXT)');
    const meta = (k) => { const r = db.prepare('SELECT v FROM ' + META + ' WHERE k = ?').get(k); return r ? r.v : null; };
    const setMeta = (k, v) => db.prepare('INSERT INTO ' + META + ' (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v));
    const strangers = db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name).filter((n) => n !== META && !NAMES.has(n));
    if (strangers.length) throw new Error('the copy holds a table that is not market data (' + strangers.slice(0, 3).join(', ') + '): it is left as it is');
    const startedAt = Number(o.now) || Date.now(), lastAt = Number(meta('last_at')) || 0;
    out.firstRun = !lastAt;
    let bad = 0;
    for (const t of TABLES) {
      const row = { name: t.name, added: 0 };
      try {
        const sql = tableSql(db, 's', t.name);
        if (!sql) { row.missing = true; out.tables.push(row); continue; }   // a site that has not made this table (yet)
        if (!tableSql(db, 'main', t.name)) createLike(db, sql, t.name);
        const names = sameColumns(db, 's', t.name), cols = names.map(q).join(', '), sel = pick(t, names), from = 's.' + q(t.name) + ' x', to = 'main.' + q(t.name);
        if (t.how === 'state') {
          db.exec('BEGIN');
          try { db.exec('DELETE FROM ' + to); row.added = Number(db.prepare('INSERT INTO ' + to + ' (' + cols + ') SELECT ' + sel + ' FROM ' + from).run().changes) || 0; db.exec('COMMIT'); }
          catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
        } else if (t.how === 'id') {
          const top = db.prepare('SELECT MAX(id) m FROM ' + to).get().m || 0;
          row.added = byId(db, 's', t.name, cols, sel, Math.max(0, top - (t.tail || 0)), o.restMs);
        } else {
          const since = lastAt ? lastAt - (t.margin || 2 * HOUR) : null;
          row.added = Number(db.prepare('INSERT OR REPLACE INTO ' + to + ' (' + cols + ') SELECT ' + sel + ' FROM ' + from + ' WHERE ' + (since == null ? '1' : 'x.' + q(t.col) + ' > ?')).run(...(since == null ? [] : [since])).changes) || 0;
        }
        rest(o.restMs);
        row.live = count(db, 's', t.name); row.copy = count(db, 'main', t.name);
        if (t.how !== 'state' && row.copy < row.live) {
          // short: a row written into the past (a backfill), or a copy from before a restore. Once across whole, then counted again
          row.whole = true;
          row.added += t.how === 'id' ? byId(db, 's', t.name, cols, sel, 0, o.restMs) : Number(db.prepare('INSERT OR REPLACE INTO ' + to + ' (' + cols + ') SELECT ' + sel + ' FROM ' + from + ' WHERE 1').run().changes) || 0;
          row.copy = count(db, 'main', t.name);
        }
        row.ok = t.how === 'state' ? row.copy === row.live : row.copy >= row.live;
      } catch (e) { row.ok = false; row.why = String((e && e.message) || e).slice(0, 200); }
      if (row.ok === false) bad++;
      out.added += row.added;
      out.tables.push(row);
    }
    // the AUTOINCREMENT counters, so an id given after a restore is never one that was used before
    try { for (const r of db.prepare('SELECT name, seq FROM s.sqlite_sequence').all()) if (NAMES.has(r.name)) db.prepare('UPDATE main.sqlite_sequence SET seq = ? WHERE name = ? AND seq < ?').run(r.seq, r.name, r.seq); } catch {}
    if (!bad) setMeta('last_at', startedAt);
    // once a day the file itself is read through (quick_check): a copy nobody can read back is not a backup
    if (startedAt - (Number(meta('checked_at')) || 0) >= DAY) {
      const c = db.prepare('PRAGMA main.quick_check').get(); out.check = c ? Object.values(c)[0] : null;
      if (out.check === 'ok') setMeta('checked_at', startedAt); else bad++;
    }
    out.ok = !bad;
    if (bad) out.why = out.tables.filter((r) => r.ok === false).map((r) => r.name + ': ' + (r.why || 'fewer rows than the live table')).join('; ') || ('the file did not pass its check (' + out.check + ')');
  } catch (e) { out.ok = false; out.why = String((e && e.message) || e).slice(0, 300); }
  finally { try { db && db.close(); } catch {} }
  try { out.bytes = fs.statSync(o.to).size; } catch { out.bytes = null; }
  out.ms = Date.now() - t0;
  return out;
}

/* Put the history back. o: { from: the copy, to: a database the server has already made its tables in (one restored from a
   daily backup) }. History rows are written over what is there, by key; a row of current state only where the copy's is
   the newer one. Nothing is deleted. The server must not be running on `to`. */
function restoreMarketCopy(o) {
  const out = { ok: false, tables: [], added: 0, why: null };
  let db = null;
  try {
    db = new DatabaseSync(o.to);
    db.exec('PRAGMA busy_timeout = 15000');
    attach(db, o.from, 'r');
    let bad = 0;
    for (const t of TABLES) {
      const row = { name: t.name, added: 0 };
      try {
        if (!tableSql(db, 'r', t.name)) { row.missing = 'in the copy'; out.tables.push(row); continue; }
        if (!tableSql(db, 'main', t.name)) { row.missing = 'in the database (start the server once so it makes its tables)'; row.ok = false; bad++; out.tables.push(row); continue; }
        const have = new Set(colsOf(db, 'main', t.name).map((c) => c.name));
        const cols = colsOf(db, 'r', t.name).filter((c) => have.has(c.name)).map((c) => q(c.name)).join(', ');
        const from = 'r.' + q(t.name), to = 'main.' + q(t.name);
        db.exec('BEGIN');
        try {
          if (t.how === 'state') {
            const pk = colsOf(db, 'main', t.name).filter((c) => c.pk).sort((a, b) => a.pk - b.pk).map((c) => q(c.name));
            const same = pk.map((c) => 'm.' + c + ' = x.' + c).join(' AND ');
            row.added = Number(db.prepare('INSERT OR REPLACE INTO ' + to + ' (' + cols + ') SELECT ' + cols + ' FROM ' + from + ' x WHERE NOT EXISTS (SELECT 1 FROM ' + to + ' m WHERE ' + same + ' AND m.at >= x.at)').run().changes) || 0;
          } else row.added = Number(db.prepare('INSERT OR REPLACE INTO ' + to + ' (' + cols + ') SELECT ' + cols + ' FROM ' + from).run().changes) || 0;
          db.exec('COMMIT');
        } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
        row.copy = count(db, 'r', t.name); row.now = count(db, 'main', t.name);
        row.ok = t.how === 'state' ? true : row.now >= row.copy;
      } catch (e) { row.ok = false; row.why = String((e && e.message) || e).slice(0, 200); }
      if (row.ok === false) bad++;
      out.added += row.added;
      out.tables.push(row);
    }
    try { for (const r of db.prepare('SELECT name, seq FROM r.sqlite_sequence').all()) if (NAMES.has(r.name)) db.prepare('UPDATE main.sqlite_sequence SET seq = ? WHERE name = ? AND seq < ?').run(r.seq, r.name, r.seq); } catch {}
    out.ok = !bad;
    if (bad) out.why = out.tables.filter((r) => r.ok === false).map((r) => r.name + ': ' + (r.why || r.missing || 'fewer rows than the copy')).join('; ');
  } catch (e) { out.ok = false; out.why = String((e && e.message) || e).slice(0, 300); }
  finally { try { db && db.close(); } catch {} }
  return out;
}

/* Rows on each side, read-only on both. For the admin page and the script. */
function statusOf(o) {
  const out = { file: o.copy, bytes: null, lastAt: null, checkedAt: null, tables: [] };
  try { out.bytes = fs.statSync(o.copy).size; } catch { return Object.assign(out, { why: 'there is no copy yet' }); }
  let db = null;
  try {
    db = new DatabaseSync(':memory:');
    attach(db, o.copy, 'c');
    const liveOk = !!o.live && fs.existsSync(o.live);
    if (liveOk) attach(db, o.live, 's');
    const meta = (k) => { try { const r = db.prepare('SELECT v FROM c.' + META + ' WHERE k = ?').get(k); return r ? Number(r.v) || null : null; } catch { return null; } };
    out.lastAt = meta('last_at'); out.checkedAt = meta('checked_at');
    for (const t of TABLES) out.tables.push({ name: t.name, copy: tableSql(db, 'c', t.name) ? count(db, 'c', t.name) : null, live: liveOk && tableSql(db, 's', t.name) ? count(db, 's', t.name) : null });
  } catch (e) { out.why = String((e && e.message) || e).slice(0, 200); }
  finally { try { db && db.close(); } catch {} }
  return out;
}

module.exports = { syncMarketCopy, restoreMarketCopy, statusOf, TABLES, FILE, META, sql: { q, attach, tableSql, colsOf, count } };
