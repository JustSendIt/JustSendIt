#!/usr/bin/env node
/* The two database files beside app.db, from the command line: Market Data's (lib/marketdb.js) and the holder ledger's
   (lib/holderdb.js).

     node scripts/market-db.mjs status [data folder]
         rows in data/market.db and data/holders.db beside rows in the old tables of data/app.db, a table at a time.
         Reads, writes nothing; safe while the server runs. After a move the old tables stop growing: the file of its
         own is the one the site reads and writes, and the numbers part ways from that moment on.

   The server moves the tables by itself, at its first start with this code (every row compared before the new file is
   put in place). There is no "move" command here on purpose: the move must not run beside a server that is writing. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, dirArg] = process.argv.slice(2);
if (cmd !== 'status') { console.error('usage: market-db.mjs status [data folder]'); process.exit(2); }
const dir = path.resolve(dirArg || process.env.DATA_DIR || path.join(ROOT, 'data'));
const n = (v) => (v == null ? '-' : String(v));
let missing = 0;
for (const lib of ['marketdb.js', 'holderdb.js']) {
  const LIB = require(path.join(ROOT, 'lib', lib));
  const s = LIB.statusOf({ file: path.join(dir, LIB.FILE), app: path.join(dir, 'app.db') });
  console.log(LIB.FILE + ': ' + s.file + (s.bytes == null ? '' : '  ' + Math.round(s.bytes / 1048576) + ' MB') + (s.movedAt ? '  moved out of app.db ' + new Date(s.movedAt).toISOString() : ''));
  if (s.why) { console.log('note: ' + s.why); missing++; continue; }
  console.log('table'.padEnd(20) + ('in ' + LIB.FILE).padStart(14) + 'old, in app.db'.padStart(18));
  for (const t of s.tables) console.log(t.name.padEnd(20) + n(t.own).padStart(14) + n(t.app).padStart(18));
}
process.exit(missing > 1 ? 1 : 0);   // one of the two not made yet is no error (a site between the two moves)
