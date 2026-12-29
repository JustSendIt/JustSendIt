'use strict';
/* Market data in a database file of its own (owner, 2026-12-29: "maybe we need to work on scaling up our database?", then
   "now start the database split").

   Everything the collectors keep (lib/marketdata.js, lib/chartstore.js, lib/liquidity.js, lib/feargreed.js) is public
   market data, and it is most of what the site stores: about three quarters of app.db, growing by tens of megabytes a day
   now that every reading is kept. None of it is joined to a member's row anywhere. So it lives in data/market.db, on a
   connection of its own, and app.db is left with the members, their content and the site's own records: small, quick to
   back up, quick to re-encrypt.

     · TABLES is every table those four libraries make. The server hands them this connection, so they make and read their
       tables here; the two other readers of a market table (lib/paperbots.js, lib/sendybrain.js) are handed it too.
     · A site that already holds market rows in app.db has them MOVED here once, at the first start with this file:
       written into market.db.part with the same columns, keys, indexes and id counters, counted and compared row for row
       against app.db, and only then renamed into place. app.db is opened READ-ONLY for it (a file: URI with mode=ro):
       nothing is deleted from it, so the old tables stay as they were at that moment until the operator removes them.
     · A start that cannot finish the move leaves no market.db behind and says why; the server then runs on the tables in
       app.db as before and tries again at its next start (server.js).
     · The market history's backup (lib/marketcopy.js) reads this file from then on. */
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'), path = require('node:path');
const MCOPY = require('./marketcopy.js');
const { q, attach, tableSql, colsOf, count } = MCOPY.sql;

const FILE = 'market.db';
const META = '_market_db';
const TABLES = MCOPY.TABLES.map((t) => t.name).concat(['mkt_runs']);   // the copy's tables, and the collectors' job log
const PRAGMAS = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;
PRAGMA cache_size = -16000;
PRAGMA mmap_size = 268435456;
PRAGMA temp_store = MEMORY;
PRAGMA wal_autocheckpoint = 1000;`;   // as app.db, less the two that guard old ciphertext (there is none here)

// which of the market tables a database holds (db: an open connection)
const held = (db, schema) => { const have = new Set(db.prepare('SELECT name FROM ' + (schema || 'main') + ".sqlite_master WHERE type = 'table'").all().map((r) => r.name)); return TABLES.filter((n) => have.has(n)); };
const differ = (db, a, b, name) => db.prepare('SELECT COUNT(*) n FROM (SELECT * FROM ' + a + '.' + q(name) + ' EXCEPT SELECT * FROM ' + b + '.' + q(name) + ')').get().n;
const sync = (file) => { const fd = fs.openSync(file, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } };

/* Move every market table of `from` into a new file `to`. o: { from, to, now }. `to` appears only when every table came
   across whole: until then the work is in `to`.part, which a later run starts over. `from` is only read. */
function moveMarketTables(o) {
  const t0 = Date.now(), out = { ok: false, file: o.to, tables: [], rows: 0, ms: 0, why: null, steps: { rows: 0, indexes: 0, compare: 0, check: 0 } };
  const part = o.to + '.part';
  const timed = (k, fn) => { const t = Date.now(); try { return fn(); } finally { out.steps[k] += Date.now() - t; } };
  let db = null;
  try {
    if (fs.existsSync(o.to)) throw new Error(path.basename(o.to) + ' is already there: it is left as it is');
    for (const f of [part, part + '-journal', part + '-wal', part + '-shm']) { try { fs.unlinkSync(f); } catch {} }
    db = new DatabaseSync(part);
    // no journal while it is built: a run that stops half way is thrown away whole, never repaired
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -64000; PRAGMA temp_store = MEMORY;');
    attach(db, o.from, 's');
    db.exec('CREATE TABLE ' + META + ' (k TEXT PRIMARY KEY, v TEXT)');
    for (const name of held(db, 's')) {
      const row = { name, rows: 0, indexes: 0 };
      // the table as the site made it: the same columns in the same order, keys and UNIQUE rules
      db.exec(tableSql(db, 's', name).replace(/^CREATE TABLE (IF NOT EXISTS )?("?)([A-Za-z_0-9]+)\2/, () => 'CREATE TABLE main.' + q(name)));
      const cols = colsOf(db, 's', name).map((c) => q(c.name)).join(', ');
      row.rows = timed('rows', () => Number(db.prepare('INSERT INTO main.' + q(name) + ' (' + cols + ') SELECT ' + cols + ' FROM s.' + q(name)).run().changes) || 0);
      // its indexes after its rows (one sorted pass each, not one insert a row)
      for (const i of db.prepare("SELECT sql FROM s.sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL").all(name)) {
        timed('indexes', () => db.exec(i.sql.replace(/^CREATE (UNIQUE )?INDEX (IF NOT EXISTS )?/, (m, u) => 'CREATE ' + (u || '') + 'INDEX main.'))); row.indexes++;
      }
      out.rows += row.rows; out.tables.push(row);
    }
    // the AUTOINCREMENT counters: an id given here is never one the site used before, even for rows it has deleted since
    let seqs = []; try { seqs = db.prepare('SELECT name, seq FROM s.sqlite_sequence').all().filter((r) => TABLES.includes(r.name)); } catch {}
    for (const r of seqs) {
      if (!db.prepare('SELECT 1 x FROM main.sqlite_sequence WHERE name = ?').get(r.name)) db.prepare('INSERT INTO main.sqlite_sequence (name, seq) VALUES (?, ?)').run(r.name, r.seq);
      else db.prepare('UPDATE main.sqlite_sequence SET seq = ? WHERE name = ? AND seq < ?').run(r.seq, r.name, r.seq);
    }
    // counted, then compared row for row both ways: a table is across only when not one row differs
    const off = [];
    for (const row of out.tables) {
      const live = count(db, 's', row.name), here = count(db, 'main', row.name);
      if (live !== here) { off.push(row.name + ': ' + here + ' of ' + live + ' rows'); continue; }
      const a = timed('compare', () => differ(db, 's', 'main', row.name)), b = timed('compare', () => differ(db, 'main', 's', row.name));
      if (a || b) off.push(row.name + ': ' + (a + b) + ' rows differ');
    }
    for (const r of seqs) { const m = db.prepare('SELECT seq FROM main.sqlite_sequence WHERE name = ?').get(r.name); if (!m || m.seq < r.seq) off.push(r.name + ': its id counter is behind'); }
    if (off.length) throw new Error(off.slice(0, 4).join('; '));
    const check = timed('check', () => db.prepare('PRAGMA main.quick_check').get()), said = check ? Object.values(check)[0] : null;
    if (said !== 'ok') throw new Error('the new file did not pass its check (' + said + ')');
    const set = db.prepare('INSERT INTO ' + META + ' (k, v) VALUES (?, ?)');
    set.run('moved_at', String(Number(o.now) || Date.now())); set.run('moved_rows', String(out.rows)); set.run('moved_tables', String(out.tables.length));
    db.close(); db = null;
    sync(part); fs.renameSync(part, o.to);
    try { sync(path.dirname(o.to)); } catch {}
    out.ok = true;
  } catch (e) {
    out.why = String((e && e.message) || e).slice(0, 300);
    try { db && db.close(); } catch {} db = null;
    for (const f of [part, part + '-journal']) { try { fs.unlinkSync(f); } catch {} }
  }
  try { out.bytes = fs.statSync(o.to).size; } catch { out.bytes = null; }
  out.ms = Date.now() - t0;
  return out;
}

/* The market connection. o: { dir: the data folder, app: the open connection on app.db, from: app.db's path, now }.
   Returns { db, file, moved } — moved is what moveMarketTables did at this start, or null when there was nothing to move
   (a new site, or a file already in place). Throws when the move could not be finished or the file cannot be opened. */
function openMarketDb(o) {
  const file = path.join(o.dir, FILE);
  let moved = null;
  if (!fs.existsSync(file) && held(o.app).length) {
    moved = moveMarketTables({ from: o.from, to: file, now: o.now });
    if (!moved.ok) { const e = new Error(moved.why || 'the move did not finish'); e.moved = moved; throw e; }
  }
  const db = new DatabaseSync(file);
  db.exec(PRAGMAS);
  try { fs.chmodSync(file, 0o600); for (const x of ['-wal', '-shm']) if (fs.existsSync(file + x)) fs.chmodSync(file + x, 0o600); } catch {}
  // the same statement cache as the main connection (node:sqlite compiles a statement at every prepare)
  const prepare = db.prepare.bind(db), stmts = new Map();
  db.prepare = (sql) => { let st = stmts.get(sql); if (!st) { st = prepare(sql); stmts.set(sql, st); } return st; };
  return { db, file, moved };
}

/* Rows on each side, read-only on both: for the script (scripts/market-db.mjs) and the tests. app may be absent. */
function statusOf(o) {
  const out = { file: o.market, bytes: null, movedAt: null, tables: [] };
  try { out.bytes = fs.statSync(o.market).size; } catch { return Object.assign(out, { why: 'there is no market.db yet' }); }
  let db = null;
  try {
    db = new DatabaseSync(':memory:');
    attach(db, o.market, 'm');
    const appOk = !!o.app && fs.existsSync(o.app);
    if (appOk) attach(db, o.app, 's');
    try { const r = db.prepare('SELECT v FROM m.' + META + " WHERE k = 'moved_at'").get(); out.movedAt = r ? Number(r.v) || null : null; } catch {}
    for (const name of TABLES) out.tables.push({ name, market: tableSql(db, 'm', name) ? count(db, 'm', name) : null, app: appOk && tableSql(db, 's', name) ? count(db, 's', name) : null });
  } catch (e) { out.why = String((e && e.message) || e).slice(0, 200); }
  finally { try { db && db.close(); } catch {} }
  return out;
}

module.exports = { openMarketDb, moveMarketTables, statusOf, TABLES, FILE, META };
