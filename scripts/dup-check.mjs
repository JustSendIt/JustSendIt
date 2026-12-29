#!/usr/bin/env node
/* Is anything in the database twice? Counts, on any data folder; reads only, prints no row; safe while the server runs.

     node scripts/dup-check.mjs [data folder]

   First the tables whose rows the database refuses to hold twice by a unique key added for it (lib/onerow.js): how many
   rows, and how many are a second copy (0 is the answer to expect; a table that has some keeps them until a person
   decides). Then the tables whose only key is a row number: in those, two alike can both be true (two comments, two
   notices), so they are named with their size and not judged. Exit code 1 when something is in a table twice. */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ONE = createRequire(import.meta.url)(path.join(ROOT, 'lib', 'onerow.js'));
const dir = path.resolve(process.argv[2] || process.env.DATA_DIR || path.join(ROOT, 'data'));
if (!existsSync(path.join(dir, 'app.db'))) { console.error('no app.db in ' + dir); process.exit(2); }
let twice = 0;
const own = existsSync(path.join(dir, 'market.db'));   // market tables still in app.db there are the old ones, left as they were at the move
for (const [file, list] of [['app.db', own ? ONE.APP : ONE.APP.concat(ONE.MARKET)], ['market.db', ONE.MARKET], ['holders.db', []], ['news.db', []]]) {
  const full = path.join(dir, file);
  if (!existsSync(full)) continue;
  const db = new DatabaseSync(pathToFileURL(full).href + '?mode=ro', { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const tables = ONE.survey(db), listed = new Set(ONE.MARKET.concat(ONE.APP).map((t) => t.table));
    console.log(file + ': ' + tables.length + ' tables, ' + tables.filter((t) => t.keyed).length + ' of them keyed by their own data');
    for (const t of list) {
      if (!tables.some((x) => x.name === t.table)) continue;
      const c = ONE.count(db, t); twice += c.twice;
      console.log('  ' + t.table.padEnd(20) + String(c.rows).padStart(9) + ' rows  ' + String(c.twice).padStart(5) + ' twice   ' + (tables.find((x) => x.name === t.table).keyed ? 'refused by the database' : 'NOT refused yet (the next start adds the key)') + ' · ' + t.what);
    }
    const rest = tables.filter((t) => !t.keyed && !listed.has(t.name)).map((t) => t.name + ' ' + db.prepare('SELECT COUNT(*) n FROM "' + t.name + '"').get().n);
    if (rest.length) console.log('  by row number, two alike can both be true: ' + rest.join(', '));
  } finally { db.close(); }
}
console.log(twice ? twice + ' row(s) are in a table twice.' : 'Nothing is in there twice.');
process.exit(twice ? 1 : 0);
