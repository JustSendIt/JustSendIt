'use strict';
/* The holder ledger in a database file of its own (owner, 2026-12-29: "now start part 2 the holder ledger").

   The ledger is every Transfer a token has emitted, folded into a balance per holding address (server.js ledgerApply):
   public chain data, the same rows an explorer shows, and after Market Data the largest thing the site stores. No
   statement joins it to a member's row. So it lives in data/holders.db on a connection of its own, moved there once
   from app.db exactly as Market Data was (lib/splitdb.js: every row compared, app.db only read, the old tables left).

   Two files cannot be written in one transaction, and the ledger used to tell Diamond Hands of a coin's Transfers
   inside its own. The members' side therefore keeps its own mark of how far it has been told (dh_seen, in app.db;
   server.js ledgerApply writes app.db first and this file last), so a batch the ledger reads twice is told once, and one
   the members' side missed is read again for it alone.

   ITS BACKUP (syncHolderCopy) is one file beside the market history's: the same two tables, brought up to date a token
   at a time — only the tokens whose ledger moved since the last run are written again. It holds nothing but those two
   tables (public chain data: no member, nothing encrypted), so the privacy scrub and the key rotation leave it alone.
   It is a database the site can open as it is: a restore copies it to data/holders.db with the server stopped. */
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const { q, attach, tableSql, colsOf, count } = require('./marketcopy.js').sql;

const COPY_FILE = 'holders.sqlite';
const SCHEMA = `
-- The on-chain holder ledger: every Transfer event a token has ever emitted, read from the chain itself
-- (eth_getLogs) and folded into per-wallet balances. The holder count is the number of wallets whose balance is
-- above zero in that ledger — the chain's own answer, not an indexer's. Incremental: each refresh reads only the
-- blocks since the last one. Wallet rows are public chain data (they are what the explorer shows), and only
-- aggregates ever leave the server.
CREATE TABLE IF NOT EXISTS holder_index (
  token_addr   TEXT PRIMARY KEY,
  last_block   INTEGER NOT NULL DEFAULT 0,                 -- the ledger is complete up to and including this block
  first_block  INTEGER,                                    -- the first Transfer ever seen (the mint)
  holders      INTEGER,                                    -- wallets with balance > 0, excluding the zero and burn addresses
  supply       TEXT,                                       -- totalSupply() at the last refresh, as a decimal string
  decimals     INTEGER,
  logs         INTEGER NOT NULL DEFAULT 0,                 -- Transfer events folded so far
  consistent   INTEGER NOT NULL DEFAULT 1,                 -- 0 when a balance went negative (a token that moves balances without Transfer events)
  top_json     TEXT,                                       -- the 25 largest balances as [{address, pct}]
  status       TEXT NOT NULL DEFAULT 'new',                -- new | ok | error
  error        TEXT,
  updated_at   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS holder_balances (
  token_addr   TEXT NOT NULL,
  wallet       TEXT NOT NULL,
  balance      TEXT NOT NULL,                              -- decimal string (BigInt), may be negative for an inconsistent token
  positive     INTEGER NOT NULL DEFAULT 0,                 -- 1 when balance > 0
  PRIMARY KEY (token_addr, wallet)
);
CREATE INDEX IF NOT EXISTS idx_holder_bal_tok ON holder_balances(token_addr, positive);
`;

const S = require('./splitdb.js').splitDb({ file: 'holders.db', meta: '_holders_db', tables: ['holder_index', 'holder_balances'] });

/* The ledger's connection: lib/splitdb.js open(), with the two tables made where a new site has none yet. */
function openHolderDb(o) {
  const r = S.open(o);
  r.db.exec(SCHEMA);
  return r;
}

/* Bring the backup up to date. o: { from: data/holders.db, to: the copy }. `from` is opened read-only.
   A token is written again when its ledger folded more Transfers since the last run (or was started over); one that only
   moved on through blocks without a Transfer gets its ledger row alone. Each token is read and written in one
   transaction, so its balances and its row are of the same moment. Then every token is counted on both sides, and one
   that came out different is written again: the file mends itself at the next run at the latest. */
function syncHolderCopy(o) {
  const t0 = Date.now(), out = { ok: false, why: null, firstRun: false, tokens: 0, added: 0, mended: 0, ms: 0, bytes: null, check: null, live: null, copy: null };
  let db = null;
  try {
    if (!fs.existsSync(o.from)) throw new Error('there is no ledger file to copy yet');
    out.firstRun = !fs.existsSync(o.to);
    db = new DatabaseSync(o.to);
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 15000; PRAGMA temp_store = MEMORY;');   // one file in the backup folder, as the market history's
    // it holds the ledger's two tables and nothing else: a file that holds anything more is not this copy, and is left as it is
    const other = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name).filter((n) => !S.TABLES.includes(n));
    if (other.length) throw new Error('the file holds a table that is not the ledger\'s (' + other[0] + '), so nothing is written to it');
    db.exec(SCHEMA);
    attach(db, o.from, 's');
    if (S.TABLES.every((n) => tableSql(db, 's', n))) {
      const cols = (n) => colsOf(db, 's', n).map((c) => q(c.name)).join(', ');
      const ic = cols('holder_index'), bc = cols('holder_balances');
      const dropBal = db.prepare('DELETE FROM main.holder_balances WHERE token_addr = ?');
      const putBal = db.prepare('INSERT INTO main.holder_balances (' + bc + ') SELECT ' + bc + ' FROM s.holder_balances WHERE token_addr = ?');
      const putIdx = db.prepare('INSERT OR REPLACE INTO main.holder_index (' + ic + ') SELECT ' + ic + ' FROM s.holder_index WHERE token_addr = ?');
      const one = (tok, balances) => {
        db.exec('BEGIN');
        try {
          if (balances) { dropBal.run(tok); out.added += Number(putBal.run(tok).changes) || 0; }
          putIdx.run(tok);
          db.exec('COMMIT');
        } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
      };
      const moved = db.prepare(`SELECT s.token_addr tok, (m.token_addr IS NULL OR m.logs IS NOT s.logs OR m.first_block IS NOT s.first_block) bal
        FROM s.holder_index s LEFT JOIN main.holder_index m ON m.token_addr = s.token_addr
        WHERE s.token_addr IN (SELECT token_addr FROM (SELECT * FROM s.holder_index EXCEPT SELECT * FROM main.holder_index))`).all();
      for (const r of moved) { one(r.tok, !!r.bal); out.tokens++; }
      // counted a token at a time on both sides: one that differs is written again here
      const per = (schema) => 'SELECT token_addr, COUNT(*) n FROM ' + schema + '.holder_balances GROUP BY token_addr';
      const off = db.prepare('SELECT DISTINCT token_addr tok FROM (SELECT * FROM (' + per('s') + ' EXCEPT ' + per('main') + ') UNION ALL SELECT * FROM (' + per('main') + ' EXCEPT ' + per('s') + '))').all();
      for (const r of off) { one(r.tok, true); out.mended++; }
      out.live = count(db, 's', 'holder_balances'); out.copy = count(db, 'main', 'holder_balances');
    }
    if (out.firstRun) { const c = db.prepare('PRAGMA main.quick_check').get(); out.check = c ? Object.values(c)[0] : null; if (out.check !== 'ok') throw new Error('the copy did not pass its check (' + out.check + ')'); }
    out.ok = true;
  } catch (e) { out.why = String((e && e.message) || e).slice(0, 300); }
  finally { try { db && db.close(); } catch {} }
  try { out.bytes = fs.statSync(o.to).size; } catch {}
  out.ms = Date.now() - t0;
  return out;
}

module.exports = { openHolderDb, syncHolderCopy, statusOf: S.statusOf, SCHEMA, TABLES: S.TABLES, FILE: S.FILE, META: S.META, COPY_FILE };
