'use strict';
/* One row per thing, kept by the database itself.

   Owner, 2026-12-29: "make sure the database checks for duplicate data before inputting it into the database so no
   duplicate data gets saved". Most tables here are keyed by what a row IS (a primary key or a unique index on the data
   itself), so the database already refuses a second copy. The tables below were the exception: their only key was a row
   number, and all that stood between a reading and the same reading twice was the writer's own care (one collector, one
   process). That stops being enough the day a second process writes too. Each gets a unique index on what one row of it
   is, and its writer says ON CONFLICT DO NOTHING: a repeat is refused by the database and costs nothing (a missing
   value still fails loudly, which OR IGNORE would hide).

   Each unique index takes the place of the plain one on the same leading columns (`was`), so there is no extra index to
   keep up. A table that already holds something twice keeps its plain index and is reported: nothing is ever deleted
   here. scripts/dup-check.mjs counts, on any data folder, and writes nothing. */
const SCAN_FOLD_MS = 600000;   // a token's scans from one source in the same ten minutes of the clock are one row (lib/marketdata.js scanPut)

const MARKET = [   // data/market.db
  { table: 'mkt_chain_snap', key: 'chain, at', index: 'uq_mkt_chain_snap', was: 'idx_mkt_chain_snap_chain', wasOn: 'chain, at', what: 'one reading of a chain per batch' },
  { table: 'mkt_pool_snap', key: 'network, at, pool', index: 'uq_mkt_pool_snap', was: 'idx_mkt_pool_snap_net', wasOn: 'network, at', what: 'one reading of a pool per batch' },
  { table: 'mkt_rh_pulse', key: 'at', index: 'uq_mkt_rh_pulse', was: 'idx_mkt_rh_pulse_at', wasOn: 'at', what: 'one pulse of the chain per moment' },
  { table: 'mkt_scan', key: 'chain, address, src, at / ' + SCAN_FOLD_MS, index: 'uq_mkt_scan_slot', what: 'one scan row per token, source and ten minutes' },
];
const APP = [      // data/app.db
  { table: 'call_price_samples', key: 'token_addr, at', index: 'uq_call_price_samples', was: 'idx_cps_token_at', wasOn: 'token_addr, at', what: 'one price sample of a token per sweep' },
  { table: 'runner_snaps', key: 'token_addr, at', index: 'uq_runner_snaps', was: 'idx_runner_snaps', wasOn: 'token_addr, at', what: 'one price point of a token per moment' },
  { table: 'pool_lean_log', key: 'key, made_at', index: 'uq_pool_lean_log', what: 'one guess per pool and moment' },
  { table: 'api_key_burns', key: 'key_hash, wallet_idx', index: 'uq_api_key_burns', what: 'one line per API key and wallet it was burned from (a second one fails the whole mint)' },
];

const has = (db, type, name) => !!db.prepare('SELECT 1 x FROM sqlite_master WHERE type = ? AND name = ?').get(type, name);

/* rows of the table, and how many of them are a second (third, …) copy of a row already there */
function count(db, t) {
  const r = db.prepare('SELECT COALESCE(SUM(c_ - 1), 0) twice FROM (SELECT COUNT(*) c_ FROM ' + t.table + ' GROUP BY ' + t.key + ' HAVING COUNT(*) > 1)').get();
  return { rows: Number(db.prepare('SELECT COUNT(*) c_ FROM ' + t.table).get().c_) || 0, twice: Number(r.twice) || 0 };
}

/* Makes the unique index of every table in `list` that is in this database (a table not made yet is passed over: its
   maker calls again). Answers one line per table: { table, on } and, where it could not be made, how many rows are twice. */
function guard(db, list, log) {
  const out = [];
  for (const t of list) {
    if (!has(db, 'table', t.table)) continue;
    try {
      if (!has(db, 'index', t.index)) db.exec('CREATE UNIQUE INDEX ' + t.index + ' ON ' + t.table + '(' + t.key + ')');
      if (t.was) db.exec('DROP INDEX IF EXISTS ' + t.was);
      out.push({ table: t.table, on: true });
    } catch (e) {
      // it holds something twice already (or cannot be written just now): the reads keep their plain index, and nothing is deleted
      if (t.was) { try { db.exec('CREATE INDEX IF NOT EXISTS ' + t.was + ' ON ' + t.table + '(' + t.wasOn + ')'); } catch {} }
      let twice = null; try { twice = count(db, t).twice; } catch {}
      out.push({ table: t.table, on: false, twice, why: e.message });
      if (log) log('⚠️  [one row] ' + t.table + ': the database cannot refuse a repeat here yet (' + (twice ? twice + ' row(s) are in it twice' : e.message) + '). Nothing was deleted; node scripts/dup-check.mjs shows the count.');
    }
  }
  return out;
}

/* every table of a database: keyed by its own data, or by a row number alone */
function survey(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({ name }) => {
    const cols = db.prepare('PRAGMA table_info("' + name + '")').all(), pk = cols.filter((c) => c.pk > 0);
    const uniq = db.prepare('PRAGMA index_list("' + name + '")').all().filter((i) => i.unique && i.origin !== 'pk').length;
    return { name, keyed: uniq > 0 || (pk.length > 0 && !(pk.length === 1 && pk[0].name === 'id' && /INT/i.test(pk[0].type))) };
  });
}

module.exports = { MARKET, APP, SCAN_FOLD_MS, guard, count, survey };
