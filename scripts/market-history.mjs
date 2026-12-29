#!/usr/bin/env node
/* The market history's own backup, from the command line (lib/marketcopy.js).

     node scripts/market-history.mjs status  <market.db> <market-history.sqlite>
         rows in the copy beside rows in the database, a table at a time. Reads both, writes nothing.

     node scripts/market-history.mjs restore <market.db> <market-history.sqlite> --yes
         puts the history back after a restore from a daily backup. STOP THE SERVER FIRST, restore the daily
         (README → Backups → Restore), start the server once so it makes its tables, stop it again, then run this.
         History rows are written over what is there, by key; nothing is deleted.

   <market.db> is the file that holds the market tables: data/market.db (lib/marketdb.js).

   The server keeps the copy up to date by itself (every six hours, on a thread of its own): there is no "copy" command
   here on purpose, so two writers never meet in the file. */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const MC = require(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'marketcopy.js'));
const [cmd, app, copy, yes] = process.argv.slice(2);
const usage = () => { console.error('usage: market-history.mjs status <market.db> <market-history.sqlite>\n       market-history.mjs restore <market.db> <market-history.sqlite> --yes'); process.exit(2); };
if (!cmd || !app || !copy) usage();
if (!existsSync(copy)) { console.error('no copy at ' + copy); process.exit(1); }
const n = (v) => (v == null ? '-' : String(v));
if (cmd === 'status') {
  const s = MC.statusOf({ copy, live: app });
  console.log('copy: ' + s.file + (s.bytes == null ? '' : '  ' + Math.round(s.bytes / 1048576) + ' MB') + (s.lastAt ? '  last brought up to date ' + new Date(s.lastAt).toISOString() : '') + (s.checkedAt ? '  file last checked ' + new Date(s.checkedAt).toISOString() : ''));
  if (s.why) console.log('note: ' + s.why);
  console.log('table'.padEnd(20) + 'in the copy'.padStart(14) + 'in the database'.padStart(18));
  for (const t of s.tables) console.log(t.name.padEnd(20) + n(t.copy).padStart(14) + n(t.live).padStart(18));
} else if (cmd === 'restore') {
  if (yes !== '--yes') { console.error('restore writes into ' + app + '. Stop the server first, then add --yes.'); process.exit(2); }
  if (!existsSync(app)) { console.error('no database at ' + app); process.exit(1); }
  const r = MC.restoreMarketCopy({ from: copy, to: app });
  console.log('table'.padEnd(20) + 'written'.padStart(12) + 'in the copy'.padStart(14) + 'now'.padStart(12));
  for (const t of r.tables) console.log(t.name.padEnd(20) + n(t.added).padStart(12) + n(t.copy).padStart(14) + n(t.now).padStart(12) + (t.ok === false ? '  NOT COMPLETE: ' + (t.why || t.missing || '') : t.missing ? '  (not ' + t.missing + ')' : ''));
  console.log(r.ok ? '\nrestored: ' + r.added + ' rows written' : '\nNOT COMPLETE: ' + r.why);
  process.exit(r.ok ? 0 : 1);
} else usage();
