/* ===== Market data in a database file of its own (owner, 2026-12-29: "now start the database split") =====
   lib/marketdb.js: data/market.db on a connection of its own. A site that holds market rows in app.db has them moved there
   once, at its first start with this code, with app.db only read and every row compared before the new file is put in
   place; the old tables are left exactly as they were.

   A database of its own in a temporary folder, made by the real libraries (so the tables and indexes are the real ones),
   with a users table beside them that must never go across. The move, a second open, a new site, a move that cannot
   finish; the script; then a real server: a new site, an old layout whose move is blocked (it runs on the old tables),
   the same data once the move can finish (it runs on the new file, the old tables untouched), a clean stop, a later
   start. Nothing leaves the machine. */
import { readFileSync, writeFileSync, mkdirSync, statSync, mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const require = createRequire(import.meta.url);
const MDB = require(path.join(ROOT, 'lib', 'marketdb.js'));
const MC = require(path.join(ROOT, 'lib', 'marketcopy.js'));
const MD = require(path.join(ROOT, 'lib', 'marketdata.js'));
const CS = require(path.join(ROOT, 'lib', 'chartstore.js'));
const LQ = require(path.join(ROOT, 'lib', 'liquidity.js'));
const FG = require(path.join(ROOT, 'lib', 'feargreed.js'));
const PB = require(path.join(ROOT, 'lib', 'paperbots.js'));
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const LIB = readFileSync(path.join(ROOT, 'lib', 'splitdb.js'), 'utf8');   // the move itself, shared with the holder ledger's file (lib/marketdb.js names the file and its tables)
const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const DEPLOY = readFileSync(path.join(ROOT, 'DEPLOY.md'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 29, 14, 0, 0);
const dir = mkdtempSync(path.join(os.tmpdir(), 'jsi-mdb-'));
const one = (file, sql, ...a) => { const d = new DatabaseSync(file); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
const all = (file, sql, ...a) => { const d = new DatabaseSync(file); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const cnt = (file, t) => one(file, 'SELECT COUNT(*) n FROM "' + t + '"').n;
// every row of a table as one hash: its columns in the table's own order, its rows in the order of all of them
const sum = (file, t) => { const h = createHash('sha256'); for (const r of all(file, 'SELECT * FROM "' + t + '" ORDER BY ' + all(file, 'PRAGMA table_info("' + t + '")').map((c) => '"' + c.name + '"').join(', '))) h.update(JSON.stringify(Object.values(r).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : typeof v === 'bigint' ? String(v) : v)))); return h.digest('hex'); };
const indexes = (file) => all(file, "SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND tbl_name IN (" + MDB.TABLES.map(() => '?').join(',') + ') ORDER BY name', ...MDB.TABLES).map((r) => r.name).join();
// the market tables as the real libraries make them, on one connection
const makeTables = (db) => { MD.createMarketData({ db, now: () => NOW, keepAll: true }).migrate(); CS.createChartStore({ db, now: () => NOW, keepAll: true }); LQ.createLiquidity({ db, now: () => NOW, keepAll: true, fetchJson: async () => ({ ok: false, status: 0, data: null }) }); FG.createFearGreed({ db, now: () => NOW, keepAll: true }); };
function seed(db, n) {
  const st = db.prepare('INSERT INTO mkt_state (name, value, at) VALUES (?,?,?)'); st.run('pools:robinhood', JSON.stringify({ at: NOW - HOUR }), NOW - HOUR); st.run('heatmap', '{"coins":{}}', NOW);
  const cs = db.prepare('INSERT INTO mkt_chain_snap (chain, name, at, tvl, src) VALUES (?,?,?,?,?)'); for (let i = 0; i < n; i++) cs.run(i % 2 ? 'base' : 'robinhood', 'Chain ' + (i % 2), NOW - i * 30 * MIN, 1e6 + i, 'llama');
  const ps = db.prepare('INSERT INTO mkt_pool_snap (network, pool, at, rank, base_addr, base_symbol, base_name, price_usd, reserve_usd) VALUES (?,?,?,?,?,?,?,?,?)'); for (let i = 0; i < n * 3; i++) ps.run('robinhood', '0xpool' + (i % 7), NOW - Math.floor(i / 7) * 10 * MIN, i % 7, '0xtok' + (i % 7), 'T' + (i % 7), 'Token ' + (i % 7), 1 + i / 100, 5000 + i);
  const np = db.prepare('INSERT INTO mkt_new_pool (chain, pool, dex, token0, token1, first_seen) VALUES (?,?,?,?,?,?)'); for (let i = 0; i < n; i++) np.run('robinhood', '0xnew' + i, 'v2', '0xa' + i, '0xb' + i, NOW - i * MIN);
  db.prepare('DELETE FROM mkt_new_pool WHERE id > ?').run(n - 5);   // ids given and taken away again: the counter is ahead of the rows
  const sc = db.prepare('INSERT INTO mkt_scan (chain, address, symbol, name, at, read_at, src, json) VALUES (?,?,?,?,?,?,?,?)'); for (let i = 0; i < n; i++) sc.run('robinhood', '0xscan' + i, 'S' + i, 'Scan ' + i, NOW - i * MIN, NOW - i * MIN, 'scanner', i % 3 ? JSON.stringify({ i }) : null);
  const ru = db.prepare("INSERT INTO mkt_runs (job, at, ok, ms, calls, note) VALUES (?,?,1,5,1,'seed')"); for (let i = 0; i < n; i++) ru.run(i % 2 ? 'pools' : 'chains', NOW - i * MIN);
  const cc = db.prepare('INSERT INTO chart_candles (series, tf, t, o, h, l, c, v) VALUES (?,?,?,?,?,?,?,?)'); for (let i = 0; i < n * 2; i++) cc.run(i % 2 ? 'all:ETH' : 'kraken:BTC', '1m', Math.floor(NOW / MIN) - i, 100 + i, 101 + i, 99 + i, 100.5 + i, 3 + i);
  const fg = db.prepare('INSERT INTO fg_hist (sym, at, score, parts) VALUES (?,?,?,?)'); for (let i = 0; i < n; i++) fg.run('ALL', NOW - i * HOUR, 40 + (i % 30), '[]');
  db.prepare('INSERT INTO liq_cols (sym, at, mid, step, lo, venues, bids, asks, depth) VALUES (?,?,?,?,?,?,?,?,?)').run('BTC', NOW - MIN, 50000, 10, 4860, 3, Buffer.alloc(281, 40), Buffer.alloc(281, 50), '{}');
}

try {
  /* ═══ 1. the move ═══ */
  const A = path.join(dir, 'a'); mkdirSync(A);
  const APP = path.join(A, 'app.db'), MKT = path.join(A, MDB.FILE);
  const app = new DatabaseSync(APP); app.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  app.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, email TEXT); INSERT INTO users (username, email) VALUES ('alice', 'alice@example.test');");
  makeTables(app); seed(app, 60);
  const have = MDB.TABLES.filter((t) => one(APP, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = ?", t));
  check('the list names every table the four market libraries make (and the job log), and nothing a member owns', have.length === MDB.TABLES.length && MDB.TABLES.length === MC.TABLES.length + 1 && MDB.TABLES.includes('mkt_runs') && !MDB.TABLES.some((t) => !/^(mkt_|liq_|chart_candles$|fg_hist$)/.test(t)), MDB.TABLES.filter((t) => !have.includes(t)).join());
  const before = { size: statSync(APP).size, sums: Object.fromEntries(have.map((t) => [t, sum(APP, t)])), counts: Object.fromEntries(have.map((t) => [t, cnt(APP, t)])) };
  const r = MDB.openMarketDb({ dir: A, app, from: APP, now: NOW });
  const total = have.reduce((s, t) => s + before.counts[t], 0);
  check('a site that holds market rows in app.db has them moved into market.db at the first open: every table, every row', !!r.moved && r.moved.ok === true && r.moved.rows === total && r.moved.tables.length === have.length && existsSync(MKT), r.moved ? r.moved.why || [r.moved.rows, total] : 'no move');
  check('  ...row for row the same (each table hashed on both sides)', have.every((t) => cnt(MKT, t) === before.counts[t] && sum(MKT, t) === before.sums[t]), have.filter((t) => sum(MKT, t) !== before.sums[t]).join());
  check('  ...with the same indexes, built after the rows', indexes(MKT) === indexes(APP) && indexes(APP).split(',').length >= 10 && /for \(const i of db\.prepare\("SELECT sql FROM s\.sqlite_master WHERE type = 'index'/.test(LIB), [indexes(MKT).split(',').length, indexes(APP).split(',').length]);
  const seqOf = (file, t) => (one(file, 'SELECT seq FROM sqlite_sequence WHERE name = ?', t) || {}).seq;
  check('  ...and the id counters: an id the site gave and deleted is never given again', seqOf(APP, 'mkt_new_pool') === 60 && seqOf(MKT, 'mkt_new_pool') === 60 && cnt(MKT, 'mkt_new_pool') === 55 && seqOf(MKT, 'mkt_pool_snap') === seqOf(APP, 'mkt_pool_snap'), [seqOf(APP, 'mkt_new_pool'), seqOf(MKT, 'mkt_new_pool')]);
  check('  ...nothing but market tables went across (no member, no other table)', all(MKT, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").every((x) => MDB.TABLES.includes(x.name) || x.name === MDB.META), all(MKT, "SELECT name FROM sqlite_master WHERE type = 'table'").map((x) => x.name).join());
  check('  ...app.db was only read: its old tables are there as they were, not one row less', statSync(APP).size === before.size && have.every((t) => cnt(APP, t) === before.counts[t] && sum(APP, t) === before.sums[t]) && cnt(APP, 'users') === 1);
  check('  ...the new file is a WAL database only its owner can read, and no half-made file is left beside it', r.db.prepare('PRAGMA journal_mode').get().journal_mode === 'wal' && (statSync(MKT).mode & 0o077) === 0 && !readdirSync(A).some((n) => /\.part/.test(n)), readdirSync(A).join());
  check('  ...it says when it was moved and how much', Number(one(MKT, 'SELECT v FROM ' + MDB.META + " WHERE k = 'moved_at'").v) === NOW && Number(one(MKT, 'SELECT v FROM ' + MDB.META + " WHERE k = 'moved_rows'").v) === total);
  // the libraries on the new connection: a row written now lands in market.db, and the old table does not move
  makeTables(r.db);
  r.db.prepare("INSERT INTO mkt_runs (job, at, ok, ms, calls, note) VALUES ('pools', ?, 1, 1, 1, 'after the move')").run(NOW + MIN);
  check('the libraries make nothing twice on the moved file, a new row gets the next id, and the old table stays as it was', cnt(MKT, 'mkt_runs') === before.counts.mkt_runs + 1 && cnt(APP, 'mkt_runs') === before.counts.mkt_runs && one(MKT, 'SELECT MAX(id) m FROM mkt_runs').m === seqOf(APP, 'mkt_runs') + 1 && indexes(MKT) === indexes(APP));
  r.db.close();
  const again = MDB.openMarketDb({ dir: A, app, from: APP, now: NOW + HOUR });
  check('a later open moves nothing: the file in place is the one that counts', again.moved === null && cnt(MKT, 'mkt_runs') === before.counts.mkt_runs + 1 && Number(one(MKT, 'SELECT v FROM ' + MDB.META + " WHERE k = 'moved_at'").v) === NOW);
  again.db.close();
  const no = MDB.moveMarketTables({ from: APP, to: MKT, now: NOW });
  check('  ...and a move is never written over a file that is there', no.ok === false && /already there/.test(no.why || '') && cnt(MKT, 'mkt_runs') === before.counts.mkt_runs + 1, no.why);

  /* ═══ 2. a new site ═══ */
  const B = path.join(dir, 'b'); mkdirSync(B);
  const appB = new DatabaseSync(path.join(B, 'app.db')); appB.exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
  const rb = MDB.openMarketDb({ dir: B, app: appB, from: path.join(B, 'app.db'), now: NOW });
  makeTables(rb.db);
  check('a new site has nothing to move: its market tables are made in market.db, never in app.db', rb.moved === null && MDB.TABLES.every((t) => rb.db.prepare("SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)) && !appB.prepare("SELECT 1 x FROM sqlite_master WHERE name LIKE 'mkt_%' OR name LIKE 'liq_%' OR name IN ('chart_candles', 'fg_hist')").get());
  // Paper Trading reads pool snapshots: its own tables on the members' connection, the snapshots on the market one
  let bots = null, botsWhy = ''; try { bots = PB.createPaperBots({ db: appB, marketDb: rb.db, now: () => NOW, send() {}, bad() {}, readBody: async () => ({}), rateLimit: () => true, blockReadOnly: () => false }); } catch (e) { botsWhy = e.message; }
  check('a library that reads a market table beside its own is handed both connections (Paper Trading: its bots in app.db, the pool snapshots in market.db)', !!bots && !!appB.prepare("SELECT 1 x FROM sqlite_master WHERE name = 'paper_bots'").get() && !rb.db.prepare("SELECT 1 x FROM sqlite_master WHERE name = 'paper_bots'").get(), botsWhy);
  rb.db.close(); appB.close();

  /* ═══ 3. a move that cannot finish ═══ */
  const C = path.join(dir, 'c'); mkdirSync(C);
  const APPC = path.join(C, 'app.db'), appC = new DatabaseSync(APPC); appC.exec('PRAGMA journal_mode = WAL'); makeTables(appC); seed(appC, 20);
  mkdirSync(path.join(C, MDB.FILE + '.part'));   // something in the way of the file it builds
  const sizeC = statSync(APPC).size; let err = null; try { MDB.openMarketDb({ dir: C, app: appC, from: APPC, now: NOW }); } catch (e) { err = e; }
  check('a move that cannot finish says why, leaves no market.db behind and app.db as it was (the server then runs on the old tables and tries again at its next start)', !!err && !!err.moved && err.moved.ok === false && !!err.message && !existsSync(path.join(C, MDB.FILE)) && statSync(APPC).size === sizeC && cnt(APPC, 'mkt_runs') === 20, err ? err.message : 'no error');
  rmSync(path.join(C, MDB.FILE + '.part'), { recursive: true });
  writeFileSync(path.join(C, MDB.FILE + '.part'), 'left by a start that was stopped half way');
  const rc = MDB.openMarketDb({ dir: C, app: appC, from: APPC, now: NOW });
  check('  ...a half-made file from a start that was stopped is thrown away and the move done over, whole', !!rc.moved && rc.moved.ok && cnt(path.join(C, MDB.FILE), 'mkt_runs') === 20 && !readdirSync(C).some((n) => /\.part/.test(n)), rc.moved && rc.moved.why);
  rc.db.close(); appC.close();
  check('the source is never written: it is attached read-only, and the library holds no statement that changes it', /attach\(db, o\.from, 's'\)/.test(LIB) && /\?mode=ro/.test(readFileSync(path.join(ROOT, 'lib', 'marketcopy.js'), 'utf8')) && !/(DELETE FROM|DROP TABLE|UPDATE|INSERT INTO|ALTER TABLE) s\./.test(LIB) && !/DROP TABLE|VACUUM/.test(LIB.replace(/\/\*[\s\S]*?\*\//g, '')));
  check('a table is across only when counted AND compared both ways, and the file passed its check; only then is it renamed into place', /SELECT \* FROM ' \+ a \+ '\.' \+ q\(name\) \+ ' EXCEPT SELECT \* FROM ' \+ b/.test(LIB) && /differ\(db, 's', 'main', row\.name\)\), b = timed\('compare', \(\) => differ\(db, 'main', 's', row\.name\)\)/.test(LIB) && /PRAGMA main\.quick_check/.test(LIB) && LIB.indexOf('quick_check') < LIB.indexOf('fs.renameSync(part, o.to)'));

  /* ═══ 4. the script ═══ */
  const script = path.join(ROOT, 'scripts', 'market-db.mjs');
  const st = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, 'status', A], { encoding: 'utf8' });
  const bad = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, 'move', A], { encoding: 'utf8' });
  check('the script shows rows in market.db beside the old rows in app.db, and has no "move" command (only a starting server moves)', st.status === 0 && new RegExp('mkt_runs\\s+' + (before.counts.mkt_runs + 1) + '\\s+' + before.counts.mkt_runs).test(st.stdout) && /moved out of app\.db/.test(st.stdout) && bad.status === 2, [st.status, bad.status, (st.stderr || '').slice(0, 120)]);
  app.close();

  /* ═══ 5. the real server ═══ */
  {
    const T = path.join(dir, 'srv'), DATA = path.join(T, 'data'), KV = path.join(T, 'keyvol'), BK = path.join(T, 'backups');
    for (const x of [DATA, path.join(DATA, 'uploads'), KV, BK]) mkdirSync(x, { recursive: true, mode: 0o700 });
    const KEYFILE = path.join(KV, 'data_key'); writeFileSync(KEYFILE, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
    const PORT = await new Promise((res, rej) => { const sv = net.createServer(); sv.unref(); sv.on('error', rej); sv.listen(0, () => { const pt = sv.address().port; sv.close(() => res(pt)); }); });
    const BASE = 'http://localhost:' + PORT, SAPP = path.join(DATA, 'app.db'), SMKT = path.join(DATA, MDB.FILE), HIST = path.join(BK, 'market-history', MC.FILE);
    const ADMIN = 987654;
    const ENV = { ...process.env, PORT: String(PORT), JSI_DATA_DIR: DATA, DATA_DIR: DATA, BASE_URL: BASE, NODE_ENV: 'test', SEED_INVITE_CODE: '12345', TRUST_PROXY: '1', TRUST_PROXY_FROM: 'loopback', ADMIN_USER_IDS: String(ADMIN), RPC_URL: 'http://127.0.0.1:9/',
      DATA_KEY: '', DATA_KEY_FILE: KEYFILE, BACKUP_DIR: BK, KEY_ROTATE_EXTRA_DBS: '', MARKET_COLLECT: '0', MARKET_KEEP_ALL: '', MARKET_COPY: '1', MARKET_COPY_DIR: path.join(BK, 'market-history'), MARKET_COPY_FIRST_MS: '1200' };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitFor = async (fn, ms) => { const until = Date.now() + ms; while (Date.now() < until) { try { const v = fn(); if (v) return v; } catch {} await sleep(150); } return null; };
    const boot = async () => {
      const pr = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server.js')], { cwd: ROOT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
      pr.log = ''; pr.stdout.on('data', (d) => { pr.log += d; }); pr.stderr.on('data', (d) => { pr.log += d; });
      pr.done = new Promise((res) => pr.on('exit', res));
      for (let i = 0; i < 400 && pr.exitCode == null; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {} await sleep(100); }
      return pr;
    };
    const stop = async (pr) => { if (pr.exitCode == null) { pr.kill('SIGTERM'); await Promise.race([pr.done, sleep(15000)]); if (pr.exitCode == null) { pr.kill('SIGKILL'); await pr.done; } } };
    const sid = 'tok_mdb_' + randomBytes(8).toString('hex');
    const rowsOf = async () => { const res = await fetch(BASE + '/api/admin/collected', { headers: { Cookie: 'sid=' + sid + '; jsi_age=18' } }); const j = await res.json().catch(() => null); return res.status === 200 && j && Array.isArray(j.datasets) ? Object.fromEntries(j.datasets.map((d) => [d.id, d.rows])) : { status: res.status }; };
    const marketNames = "name LIKE 'mkt_%' OR name LIKE 'liq_%' OR name IN ('chart_candles', 'fg_hist')";
    let p = await boot();
    try {
      // a new site
      check('a new site: the server makes market.db beside app.db, and app.db holds no market table at all', (await fetch(BASE + '/healthz')).ok && existsSync(SMKT) && MDB.TABLES.every((t) => one(SMKT, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = ?", t)) && !one(SAPP, 'SELECT 1 x FROM sqlite_master WHERE ' + marketNames) && !/\[market db\]/.test(p.log), p.log.slice(-300).replace(/\s+/g, ' '));
      await stop(p);
      // the layout from before the split: the market tables in app.db with rows in them, and no market.db
      for (const x of ['', '-wal', '-shm']) rmSync(SMKT + x, { force: true });
      { const d = new DatabaseSync(SAPP); d.exec('PRAGMA busy_timeout = 5000'); makeTables(d); seed(d, 40);
        d.prepare('INSERT INTO users (id, username, created_at, avatar, holder_verified_at, holder_state) VALUES (?,?,?,?,?,?)').run(ADMIN, '__mdb_admin__', Date.now(), '🧪', Date.now(), 'ok');
        d.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(sid).digest('hex'), ADMIN, Date.now(), Date.now() + DAY); d.close(); }
      const old = { chain: cnt(SAPP, 'mkt_chain_snap'), pool: cnt(SAPP, 'mkt_pool_snap'), runs: cnt(SAPP, 'mkt_runs'), sums: Object.fromEntries(MDB.TABLES.map((t) => [t, sum(SAPP, t)])) };
      // a start whose move is blocked: the site still comes up, on the tables in app.db
      mkdirSync(SMKT + '.part');
      p = await boot();
      const blocked = await rowsOf();
      check('a start that cannot finish the move still comes up, says so, and serves the market data from app.db as before', (await fetch(BASE + '/healthz')).ok && /\[market db\] the market tables could not be moved into market\.db/.test(p.log) && /the next start tries again/.test(p.log) && !existsSync(SMKT) && blocked.mkt_chain_snap === old.chain && blocked.mkt_pool_snap === old.pool, JSON.stringify(blocked).slice(0, 200) + ' ' + (p.log.match(/\[market db\][^\n]*/g) || []).join(' | '));
      await stop(p);
      rmSync(SMKT + '.part', { recursive: true });
      // the move
      p = await boot();
      const moved = (p.log.match(/\[market db\] moved (\d+) rows of (\d+) tables into market\.db[^\n]*/) || []);
      const after = await rowsOf();
      check('the next start moves every market row into market.db before it serves anything, and says how many', (await fetch(BASE + '/healthz')).ok && Number(moved[1]) === MDB.TABLES.reduce((s, t) => s + cnt(SAPP, t), 0) && Number(moved[2]) === MDB.TABLES.length && /every row compared/.test(moved[0] || '') && existsSync(SMKT) && (statSync(SMKT).mode & 0o077) === 0, moved[0] || p.log.slice(-300).replace(/\s+/g, ' '));
      check('  ...the site answers with the same data, now read from market.db (the admin page\'s Collected data)', after.mkt_chain_snap === old.chain && after.mkt_pool_snap === old.pool, JSON.stringify(after).slice(0, 200));
      // a row only market.db holds is served; the old table in app.db is not read any more
      { const d = new DatabaseSync(SMKT); d.exec('PRAGMA busy_timeout = 5000'); d.prepare('INSERT INTO mkt_chain_snap (chain, name, at, tvl, src) VALUES (?,?,?,?,?)').run('eth', 'Ethereum', Date.now(), 5e9, 'llama'); d.close(); }
      const plus = await rowsOf();
      check('  ...a reading written after the move is served from market.db, and the old tables in app.db are left exactly as they were', plus.mkt_chain_snap === old.chain + 1 && cnt(SAPP, 'mkt_chain_snap') === old.chain && MDB.TABLES.every((t) => sum(SAPP, t) === old.sums[t]), [plus.mkt_chain_snap, old.chain, cnt(SAPP, 'mkt_chain_snap')]);
      // the market history's backup reads the new file
      const copied = await waitFor(() => /\[market copy\] first copy: \d+ rows/.test(p.log) && existsSync(HIST), 60000);
      check('  ...the market history\'s backup is fed from market.db from then on (the row only it holds is in the copy)', !!copied && cnt(HIST, 'mkt_chain_snap') === old.chain + 1, (p.log.match(/\[market copy\][^\n]*/g) || []).join(' | '));
      await stop(p);
      check('  ...a stop is a clean one for both files (each closing checkpoint ran)', p.exitCode === 0 && !existsSync(SAPP + '-wal') && !existsSync(SMKT + '-wal') && Object.values(one(SMKT, 'PRAGMA quick_check'))[0] === 'ok', String(p.exitCode));
      p = await boot();
      const later = await rowsOf();
      check('  ...and a later start moves nothing again: market.db is the one that counts', (await fetch(BASE + '/healthz')).ok && !/\[market db\]/.test(p.log) && later.mkt_chain_snap === old.chain + 1 && cnt(SAPP, 'mkt_chain_snap') === old.chain, (p.log.match(/\[market db\][^\n]*/g) || []).join(' | '));
    } finally { await stop(p); }
  }

  /* ═══ 6. the server's own lines, and the words ═══ */
  check('the server opens market.db right after app.db\'s own setup, and falls back to app.db only when a MOVE failed (never when a file that is there cannot be opened)', /const mdb = ownFile\(MARKET_DB, MARKET_DB\.openMarketDb, 'market db', 'the market tables'\);/.test(SRC) && /const r = open\(\{ dir: DATA_DIR, app: db, from: path\.join\(DATA_DIR, 'app\.db'\), now: Date\.now\(\) \}\);/.test(SRC) && /if \(!e\.moved\) throw e;/.test(SRC) && /This start keeps them in app\.db; the next start tries again\./.test(SRC));
  check('every market library is handed the market connection', /MD\.createMarketData\(\{\n\s+db: mdb, now, keepAll: MARKET_KEEP_ALL,/.test(SRC) && /createLiquidity\(\{\n\s+db: mdb, now, keepAll: MARKET_KEEP_ALL,/.test(SRC) && /createChartStore\(\{ db: mdb, now, keepAll: MARKET_KEEP_ALL,/.test(SRC) && /createFearGreed\(\{\n\s+db: mdb, now, keepAll: MARKET_KEEP_ALL,/.test(SRC));
  check('  ...and the two other readers of a market table are handed it beside their own', /createPaperBots\(\{ db, marketDb: mdb, now,/.test(SRC) && /createSendyBrain\(\{\n\s+db, marketDb: mdb, now,/.test(SRC) && /const mdb = deps\.marketDb \|\| db;/.test(readFileSync(path.join(ROOT, 'lib', 'paperbots.js'), 'utf8')) && /const mdb = deps\.marketDb \|\| db;/.test(readFileSync(path.join(ROOT, 'lib', 'sendybrain.js'), 'utf8')));
  // no statement outside the market libraries names a market table through the members' connection
  { const names = new RegExp('\\b(' + MDB.TABLES.join('|') + ')\\b'), sql = /\b(SELECT|INSERT|UPDATE|DELETE)\b/;
    const stray = [];
    for (const f of ['paperbots.js', 'sendybrain.js']) { const L = readFileSync(path.join(ROOT, 'lib', f), 'utf8').split('\n'); let inMarket = false; L.forEach((l, i) => { if (/\bmdb\.prepare\(`/.test(l)) inMarket = true; if (names.test(l) && sql.test(l) && !/\bm(all|one|db)\b/.test(l) && !inMarket && !/^\s*(\/\/|\*|\/\*|·)/.test(l)) stray.push(f + ':' + (i + 1)); if (inMarket && /`\)/.test(l)) inMarket = false; }); }
    const scrub = SRC.slice(SRC.indexOf('const BACKUP_SCRUB = ['), SRC.indexOf('function scrubBackup(file)'));
    SRC.replace(scrub, '').split('\n').forEach((l, i) => { if (names.test(l) && /\b(prepare|exec)\(/.test(l) && sql.test(l)) stray.push('server.js:' + (i + 1)); });
    check('  ...no statement outside them reads a market table through the members\' connection', stray.length === 0, stray.join()); }
  check('the admin page reads Market Data\'s tables where they are, and is told the size of the file', /group: 'Market Data', db: mdb \}, d\)/.test(SRC) && /const admDb = \(d\) => d\.db \|\| db;/.test(SRC) && (SRC.match(/admDb\(d\)\.prepare\(/g) || []).length === 2 && /storage: \{ dbBytes, marketDbBytes,/.test(SRC) && /Market data \(its own file\)/.test(readFileSync(path.join(ROOT, 'public', 'admin.js'), 'utf8')));
  check('both files are folded back and closed: on the timer, and at a stop', /const OWN_DBS = \[\.\.\.new Set\(\[mdb, ldb\]\)\]\.filter\(\(x\) => x !== db\);/.test(SRC) && /for \(const x of OWN_DBS\) \{ try \{ x\.exec\('PRAGMA wal_checkpoint\(PASSIVE\); PRAGMA optimize;'\); \} catch \{\} \}/.test(SRC) && /for \(const x of OWN_DBS\) \{ try \{ x\.exec\('PRAGMA wal_checkpoint\(TRUNCATE\);'\); x\.close\(\); \}/.test(SRC));
  check('the server never removes the old tables: nowhere does it drop a market table', !new RegExp('DROP TABLE (IF EXISTS )?(' + MDB.TABLES.join('|') + ')\\b').test(SRC) && !/DROP TABLE/.test(LIB.replace(/\/\*[\s\S]*?\*\//g, '')));
  check('the README and the deploy guide say where market data lives, what to copy, and that the old tables are the operator\'s to remove', /data\/market\.db/.test(README) && /scripts\/market-db\.mjs status/.test(README) && /data\/market\.db/.test(DEPLOY) && /scripts\/market-history\.mjs restore data\/market\.db/.test(README) && /scripts\/market-history\.mjs restore data\/market\.db/.test(DEPLOY));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n').slice(1, 3).join(' | '));
  check('the suite ran to its end', false, e.message);
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
let pass = 0;
for (const [name, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
