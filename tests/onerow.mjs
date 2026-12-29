/* ===== Nothing is saved twice, and one finished answer serves everyone (owner, 2026-12-29: "make sure the database checks
   for duplicate data before inputting it into the database so no duplicate data gets saved but all data is accessible …
   as quickly as possible for all users") =====
   lib/onerow.js on databases made here: the unique keys, the writers that pass over a repeat, a table that already holds
   something twice (reported, never deleted from). scripts/dup-check.mjs. Then a real server: databases made before the keys
   get them at a start; every table of the site is keyed by its own data or is on the list below with its reason; a double
   tap saves one post and one comment and pays once; the market answers are finished once and shared. Nothing leaves the machine. */
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const require = createRequire(import.meta.url);
const ONE = require(path.join(ROOT, 'lib', 'onerow.js'));
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const MD = readFileSync(path.join(ROOT, 'lib', 'marketdata.js'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const dir = mkdtempSync(path.join(os.tmpdir(), 'jsi-one-'));
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const idx = (db, table) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL ORDER BY name").all(table).map((r) => r.name);

/* tables whose only key is a row number, because two rows alike can both be true: a table made tomorrow has to be keyed by
   what its row is, or be added here with a reason */
const BY_NUMBER = {
  arcade_guest_rounds: 'a round played', arcade_plays: 'a play', arcade_rounds: 'a round played', beta_settle: 'the one settlement', burn_proofs: 'an attempt', chess_games: 'a game', comments: 'the same words can be said again (a double tap is caught in the route)',
  data_history: 'what a row was before each change', dm_msgs: 'the same words can be sent again', email_misses: 'each miss counts toward a limit', holder_snapshots: 'a snapshot asked for', hop_comments: 'as comments', mkt_runs: 'the job log', notifications: 'a notice (notifyOnce keeps repeats out)',
  paper_bots: 'a member\'s bot', paper_strategies: 'a member\'s strategy', paper_trades: 'a trade', perp_pos: 'a position', posts: 'as comments', proposals: 'a proposal', sendy_misses: 'a question asked', sendy_qa: 'a question answered', site_notices: 'a notice', squads: 'a squad', trap_events: 'folded by hour in lib/trap.js',
};

try {
  /* ═══ 1. the library ═══ */
  {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE mkt_pool_snap (id INTEGER PRIMARY KEY AUTOINCREMENT, network TEXT NOT NULL, pool TEXT NOT NULL, at INTEGER NOT NULL, price REAL); CREATE INDEX idx_mkt_pool_snap_net ON mkt_pool_snap(network, at);
      CREATE TABLE mkt_scan (id INTEGER PRIMARY KEY AUTOINCREMENT, chain TEXT, address TEXT, at INTEGER, src TEXT);
      CREATE TABLE mkt_rh_pulse (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, block INTEGER); CREATE INDEX idx_mkt_rh_pulse_at ON mkt_rh_pulse(at);
      INSERT INTO mkt_pool_snap (network, pool, at, price) VALUES ('rh','p1',100,1),('rh','p2',100,1),('rh','p1',200,1); INSERT INTO mkt_rh_pulse (at, block) VALUES (5,1),(5,1),(6,2);`);
    const said = [], g = ONE.guard(db, ONE.MARKET, (m) => said.push(m)), of = (t) => g.find((x) => x.table === t);
    check('a table made before the keys gets one on what its row is, in place of the plain index on the same columns', of('mkt_pool_snap').on && idx(db, 'mkt_pool_snap').join() === 'uq_mkt_pool_snap' && of('mkt_scan').on);
    const put = db.prepare('INSERT INTO mkt_pool_snap (network, pool, at, price) VALUES (?,?,?,?) ON CONFLICT DO NOTHING');
    check('  ...the same reading again is refused by the database and the first one stands; the next batch is kept', put.run('rh', 'p1', 200, 9).changes === 0 && put.run('rh', 'p1', 300, 2).changes === 1 && db.prepare("SELECT price FROM mkt_pool_snap WHERE pool = 'p1' AND at = 200").get().price === 1);
    let loud = false; try { put.run('rh', null, 400, 1); } catch { loud = true; }
    check('  ...a reading with a part missing still fails loudly', loud);
    const S = ONE.SCAN_FOLD_MS, sc = db.prepare('INSERT INTO mkt_scan (chain, address, at, src) VALUES (?,?,?,?) ON CONFLICT DO NOTHING');
    check('  ...a scan is one row per token, source and ten minutes of the clock', sc.run('rh', 'a', S * 7 + 5, 'scan').changes === 1 && sc.run('rh', 'a', S * 8 - 1, 'scan').changes === 0 && sc.run('rh', 'a', S * 7 + 9, 'radar').changes === 1 && sc.run('rh', 'a', S * 8, 'scan').changes === 1);
    check('a table that already holds something twice is reported and left whole, with its plain index', of('mkt_rh_pulse').on === false && of('mkt_rh_pulse').twice === 1 && idx(db, 'mkt_rh_pulse').join() === 'idx_mkt_rh_pulse_at' && db.prepare('SELECT COUNT(*) n FROM mkt_rh_pulse').get().n === 3 && said.length === 1 && /Nothing was deleted/.test(said[0]), said.join());
    db.exec('DELETE FROM mkt_rh_pulse WHERE id = 2');
    check('  ...once a person has settled it, the next start adds the key; running it again changes nothing', ONE.guard(db, ONE.MARKET).every((x) => x.on) && ONE.guard(db, ONE.MARKET).every((x) => x.on) && idx(db, 'mkt_rh_pulse').join() === 'uq_mkt_rh_pulse');
    db.close();
    check('every collector passes over a repeat, and none hides a missing value', ['mkt_chain_snap', 'mkt_pool_snap', 'mkt_scan'].every((t) => new RegExp('INSERT INTO ' + t + ' \\([^;]*?ON CONFLICT DO NOTHING').test(MD)) && /'INSERT INTO mkt_rh_pulse \(' [^\n]*ON CONFLICT DO NOTHING/.test(MD) && !/INSERT OR IGNORE INTO mkt_(chain_snap|pool_snap|rh_pulse|scan)\b/.test(MD)
      && (SRC.match(/INSERT INTO runner_snaps [^\n]*? ON CONFLICT DO NOTHING/g) || []).length >= 2 && /INSERT INTO call_price_samples [^\n]*ON CONFLICT DO NOTHING/.test(SRC));
  }

  /* ═══ 2. a real server ═══ */
  {
    const DATA = path.join(dir, 'data'), KV = path.join(dir, 'kv');
    for (const x of [DATA, path.join(DATA, 'uploads'), KV]) mkdirSync(x, { recursive: true, mode: 0o700 });
    const KEYFILE = path.join(KV, 'data_key'); writeFileSync(KEYFILE, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
    const PORT = await new Promise((res, rej) => { const sv = net.createServer(); sv.unref(); sv.on('error', rej); sv.listen(0, () => { const pt = sv.address().port; sv.close(() => res(pt)); }); });
    const BASE = 'http://localhost:' + PORT, APPDB = path.join(DATA, 'app.db'), MKT = path.join(DATA, 'market.db');
    const ENV = { ...process.env, PORT: String(PORT), JSI_DATA_DIR: DATA, DATA_DIR: DATA, BASE_URL: BASE, NODE_ENV: 'test', SEED_INVITE_CODE: '12345', TRUST_PROXY: '1', TRUST_PROXY_FROM: 'loopback', RPC_URL: 'http://127.0.0.1:9/', DATA_KEY: '', DATA_KEY_FILE: KEYFILE, BACKUP_DIR: path.join(dir, 'bk'), KEY_ROTATE_EXTRA_DBS: '', MARKET_COLLECT: '0', MARKET_COPY: '0', HOLDER_COPY: '0' };
    const boot = async () => {
      const pr = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server.js')], { cwd: ROOT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
      pr.log = ''; pr.stdout.on('data', (d) => { pr.log += d; }); pr.stderr.on('data', (d) => { pr.log += d; });
      pr.done = new Promise((res) => pr.on('exit', res));
      for (let i = 0; i < 400 && pr.exitCode == null; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {} await sleep(100); }
      return pr;
    };
    const stop = async (pr) => { if (pr.exitCode == null) { pr.kill('SIGTERM'); await Promise.race([pr.done, sleep(15000)]); if (pr.exitCode == null) { pr.kill('SIGKILL'); await pr.done; } } };
    let p = await boot(), db = null, mk = null;
    try {
      await stop(p);
      // the database as the live site has it today: plain indexes, no keys
      db = new DatabaseSync(APPDB); mk = new DatabaseSync(MKT);
      for (const [d, list] of [[db, ONE.APP], [mk, ONE.MARKET]]) for (const t of list) { d.exec('DROP INDEX IF EXISTS ' + t.index); if (t.was) d.exec('CREATE INDEX ' + t.was + ' ON ' + t.table + '(' + t.wasOn + ')'); }
      db.close(); mk.close();
      p = await boot();
      db = new DatabaseSync(APPDB); db.exec('PRAGMA busy_timeout = 5000'); mk = new DatabaseSync(MKT); mk.exec('PRAGMA busy_timeout = 5000');
      const wrong = [];
      for (const [d, list] of [[db, ONE.APP], [mk, ONE.MARKET]]) for (const t of list) { const have = idx(d, t.table); if (!have.includes(t.index) || (t.was && have.includes(t.was))) wrong.push(t.table + ': ' + have.join('+')); }
      check('databases made before the keys get every one of them at the next start', !wrong.length && !/\[one row\]/.test(p.log), wrong.join(' | ') || p.log.slice(-200));
      const loose = [db, mk].flatMap((d) => ONE.survey(d)).filter((t) => !t.keyed && !BY_NUMBER[t.name]).map((t) => t.name);
      check('every table of the site is keyed by what its row is, or is on this suite\'s list with the reason two alike can both be true', !loose.length, loose.join());

      // two members, signed in, made straight in the throwaway database
      const mk1 = (name) => { db.prepare('INSERT INTO users (username, created_at, avatar) VALUES (?,?,?)').run(name, Date.now(), '🧪'); const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id, raw = 'tok_' + randomBytes(8).toString('hex'); db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(raw).digest('hex'), id, Date.now(), Date.now() + 864e5); return { id, sid: raw }; };
      const A = mk1('onerowa'), B = mk1('onerowb');
      const post = async (who, url, body) => { const r = await fetch(BASE + url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: 'sid=' + who.sid + '; jsi_age=18' }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => null) }; };
      const posts = (id) => db.prepare('SELECT COUNT(*) n FROM posts WHERE user_id = ?').get(id).n;
      const two = await Promise.all([post(A, '/api/posts', { text: 'sent it twice' }), post(A, '/api/posts', { text: 'sent it twice' })]);
      check('a double tap on Post saves one post: both requests are answered with the same one', two.every((r) => r.status === 200 && r.j && r.j.post) && two[0].j.post.id === two[1].j.post.id && posts(A.id) === 1, two.map((r) => r.status + ' ' + JSON.stringify(r.j).slice(0, 120)).join(' | '));
      const other = await post(A, '/api/posts', { text: 'something else' }), b = await post(B, '/api/posts', { text: 'sent it twice' });
      check('  ...other words, or the same words from someone else, are posts of their own', other.status === 200 && b.status === 200 && posts(A.id) === 2 && posts(B.id) === 1);
      db.prepare("UPDATE posts SET created_at = created_at - 60000 WHERE user_id = ? AND text = 'sent it twice'").run(A.id);
      check('  ...and the same words a minute later are a new post', (await post(A, '/api/posts', { text: 'sent it twice' })).status === 200 && posts(A.id) === 3);
      const fresh = [/const twin = samePost\(me\.id, text, image, \{ board \}\)/, /const twin = samePost\(me\.id, text, image, \{ sid, priv: 1 \}\)/, /const twin = samePost\(me\.id, text, image, \{ cid, priv: isPrivate \}\)/, /if \(sameComment\(me\.id, Number\(m\[1\]\), text\)\) return/, /const twin = sameHopComment\(me\.id, hc\.id, hopper\.id, text\)/];
      check('  ...the wall, a squad\'s wall, a community\'s wall and both kinds of comment ask first, with no await before the save', fresh.every((re) => { const m = re.exec(SRC); return m && !/\bawait\b/.test(SRC.slice(m.index, SRC.indexOf('INSERT INTO', m.index))); }));

      // the market answers
      mk.prepare("INSERT INTO mkt_chain_snap (chain, name, at, tvl, src) VALUES ('robinhood','Robinhood Chain',?,1000,'{}')").run(Date.now() - 1000);
      mk.prepare("INSERT INTO mkt_runs (job, at, ok, ms, calls, note) VALUES ('chains',?,1,1,1,'t')").run(Date.now());
      const get = async (enc, q = '') => { const r = await fetch(BASE + '/api/market/chains' + q, { headers: { 'Accept-Encoding': enc } }); return { status: r.status, text: await r.text(), h: r.headers }; };
      const g1 = await get('br'), g2 = await get('gzip'), g3 = await get('identity');
      check('a market table reads the same for every visitor, in every encoding, with the site\'s own headers', g1.status === 200 && /robinhood/.test(g1.text) && g1.text === g2.text && g2.text === g3.text && g1.h.get('cache-control') === 'no-store' && g1.h.get('x-robots-tag') === 'noindex' && g1.h.get('x-content-type-options') === 'nosniff', g1.text.slice(0, 160));
      mk.prepare("UPDATE mkt_chain_snap SET tvl = 777123 WHERE chain = 'robinhood'").run();
      mk.prepare("INSERT INTO mkt_runs (job, at, ok, ms, calls, note) VALUES ('chains',?,1,1,1,'t')").run(Date.now());
      check('  ...and the moment a collector has written, the next reader gets the new figures', /777123/.test((await get('br')).text));
      check('  ...one finished answer, three seconds at most, a bounded number of them; nothing that belongs to one person is in the list', /const MKT_SHARED = new Map\(\), MKT_SHARED_MS = 3000, MKT_SHARED_MAX = 64;/.test(SRC) && /if \(ready\) return sendOnce\(res, ready\);/.test(SRC) && !/\bme\b/.test(SRC.slice(SRC.indexOf("if (p.startsWith('/api/market/') && p !== '/api/market/scan'"), SRC.indexOf('mktSharedPut(same, r.body)'))));

      const script = () => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'scripts', 'dup-check.mjs'), DATA], { encoding: 'utf8' });
      const s1 = script();
      mk.exec('DROP INDEX uq_mkt_rh_pulse'); mk.prepare('INSERT INTO mkt_rh_pulse (at, block) VALUES (77, 1), (77, 1)').run();
      const s2 = script();
      check('scripts/dup-check.mjs says nothing is in there twice, and finds the row that is when there is one (exit 1), beside a running server', s1.status === 0 && /Nothing is in there twice\./.test(s1.stdout) && s2.status === 1 && /mkt_rh_pulse +2 rows +1 twice/.test(s2.stdout), (s1.stdout + s1.stderr).slice(-300) + ' | ' + s2.stdout.slice(-200));
    } finally { try { db.close(); } catch {} try { mk.close(); } catch {} await stop(p); }
  }
} catch (e) { results.push(['suite error: ' + ((e && e.stack) || e), false, '']); }
finally { rmSync(dir, { recursive: true, force: true }); }

let ok = 0;
for (const [n, pass, extra] of results) { console.log((pass ? 'PASS ' : 'FAIL ') + n + (pass || !extra ? '' : '  [' + extra + ']')); if (pass) ok++; }
console.log(ok + '/' + results.length + ' passed');
process.exit(ok === results.length ? 0 : 1);
