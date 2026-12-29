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
     · A site that already holds market rows in app.db has them MOVED here once, at the first start with this file, every
       row compared and app.db only read (lib/splitdb.js: the move, the connection and the row counts, shared with the
       holder ledger's file).
     · The market history's backup (lib/marketcopy.js) reads this file from then on. */
const MCOPY = require('./marketcopy.js');

const S = require('./splitdb.js').splitDb({
  file: 'market.db',
  meta: '_market_db',
  tables: MCOPY.TABLES.map((t) => t.name).concat(['mkt_runs']),   // the copy's tables, and the collectors' job log
});

module.exports = { openMarketDb: S.open, moveMarketTables: S.move, statusOf: S.statusOf, TABLES: S.TABLES, FILE: S.FILE, META: S.META };
