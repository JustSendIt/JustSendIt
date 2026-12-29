#!/usr/bin/env node
/* Market data's own database file, from the command line (lib/marketdb.js).

     node scripts/market-db.mjs status [data folder]
         rows in data/market.db beside rows in the old market tables of data/app.db, a table at a time. Reads both,
         writes nothing; safe while the server runs. After the move the old tables stop growing: market.db is the one
         the site reads and writes, and the numbers part ways from that moment on.

   The server moves the tables by itself, at its first start with this code (every row compared before the new file is
   put in place). There is no "move" command here on purpose: the move must not run beside a server that is writing. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MDB = require(path.join(ROOT, 'lib', 'marketdb.js'));
const [cmd, dirArg] = process.argv.slice(2);
if (cmd !== 'status') { console.error('usage: market-db.mjs status [data folder]'); process.exit(2); }
const dir = path.resolve(dirArg || process.env.DATA_DIR || path.join(ROOT, 'data'));
const s = MDB.statusOf({ market: path.join(dir, MDB.FILE), app: path.join(dir, 'app.db') });
const n = (v) => (v == null ? '-' : String(v));
console.log('market.db: ' + s.file + (s.bytes == null ? '' : '  ' + Math.round(s.bytes / 1048576) + ' MB') + (s.movedAt ? '  moved out of app.db ' + new Date(s.movedAt).toISOString() : ''));
if (s.why) { console.log('note: ' + s.why); process.exit(1); }
console.log('table'.padEnd(20) + 'in market.db'.padStart(14) + 'old, in app.db'.padStart(18));
for (const t of s.tables) console.log(t.name.padEnd(20) + n(t.market).padStart(14) + n(t.app).padStart(18));
