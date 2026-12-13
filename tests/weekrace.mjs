/* Arcade results are never part of the weekly Biggest Sender race. They carry comp_amount 0, which is what the other suites check,
   but the board ranks COALESCE(comp_base, base) and those rows have no comp_base: until 2026-12-13 a game's win or loss counted in
   full, so a member who lost at the Arcade dropped off a board they led. Runs the server's own query on a small database. */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, SERVER_JS } from './_paths.mjs';
const results = [], check = (n, ok, x) => results.push([n, !!ok, x === undefined ? '' : String(x).slice(0, 300)]);
try {
  const SRC = readFileSync(SERVER_JS, 'utf8');
  const m = /\nfunction competitionRows\(win\) \{[\s\S]*?\n\}\n/.exec(SRC);
  check('EXTRACT competitionRows', !!m);
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, avatar TEXT, avatar_img TEXT, accent TEXT, og_tier INTEGER, system INTEGER DEFAULT 0);
    CREATE TABLE points_events (id INTEGER PRIMARY KEY, user_id INTEGER, kind TEXT, amount INTEGER, base INTEGER, mult REAL, ref TEXT, created_at INTEGER, comp_amount INTEGER DEFAULT 0, comp_base REAL);`);
  for (const [id, n] of [[1, 'lost'], [2, 'steady'], [3, 'won'], [4, 'onlyplays']]) db.prepare('INSERT INTO users (id, username) VALUES (?,?)').run(id, n);
  const add = (u, kind, base, cb = null, t = 150) => db.prepare('INSERT INTO points_events (user_id, kind, amount, base, mult, created_at, comp_base) VALUES (?,?,?,?,1,?,?)').run(u, kind, base, base, t, cb);
  const rows = new Function('db', m[0] + 'return competitionRows;')(db), board = () => rows({ startsAt: 100, endsAt: 200 }).map((r) => r.username + ':' + r.pts + '#' + r.rank).join(' ');
  add(1, 'checkin', 200, 200); add(2, 'checkin', 180, 180); add(3, 'checkin', 20, 20); add(1, 'send_call', 5000, 120, 250);   // the last one is next week's
  const work = board();
  check('the board is what each member did that week', work === 'lost:200#1 steady:180#2 won:20#3', work);
  const GAMES = ['arcade', 'arcade_free', 'poker', 'perps'];
  for (const k of GAMES) { add(1, k, -90000); add(3, k, 90000); add(4, k, 500); }
  check('a loss or a win at the Arcade, free play, poker or Paper Perps moves nobody, and playing alone puts nobody on it', board() === work, board());
  // every kind a game or a paper trade writes is on the list the board leaves out, read from the code that writes them
  const files = [SRC, ...readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(ROOT, 'lib', f), 'utf8'))];
  const kinds = new Set(files.flatMap((s) => [...s.matchAll(/INSERT INTO points_events \(user_id, kind, amount, base, mult, ref, created_at, comp_amount\) VALUES \(\?, '([a-z_]+)', \?, \?, 1, NULL, \?, 0\)/g)].map((x) => x[1])));
  const out = new Set([.../e\.kind NOT IN \(([^)]*)\)/.exec(m[0])[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]));
  check('every kind the games write is one the board leaves out', GAMES.every((k) => kinds.has(k)) && [...kinds].every((k) => out.has(k)), [...kinds].join(',') + ' / ' + [...out].join(','));
} catch (e) { console.error('ERROR', e.message, e.stack && e.stack.split('\n').slice(1, 3).join('\n')); }
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length && results.length ? 0 : 1);
