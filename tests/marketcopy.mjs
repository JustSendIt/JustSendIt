/* ===== The market history's own backup (owner, 2026-12-29: all market data is kept — so a backup has to carry it too) =====
   lib/marketcopy.js: one file beside the daily backups that only ever grows, brought up to date by new rows on a thread of
   its own, with the live database opened read-only. Public market tables only: nothing about a member or a visitor.

   A database of its own in a temporary folder, made by the real libraries (so the tables are the real ones), with a users
   and a sessions table beside them that must never go across. The first copy; a second run after new rows, late fills, a
   corrected candle and one written into the past; the live side thinned (the copy keeps it); a column the live table
   gained; a copy somebody put a foreign table into; the restore; the same code on a worker thread; the script; the
   server's own lines and the words. Nothing leaves the machine. */
import { readFileSync, writeFileSync, mkdirSync, statSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const require = createRequire(import.meta.url);
const MC = require(path.join(ROOT, 'lib', 'marketcopy.js'));
const MD = require(path.join(ROOT, 'lib', 'marketdata.js'));
const CS = require(path.join(ROOT, 'lib', 'chartstore.js'));
const LQ = require(path.join(ROOT, 'lib', 'liquidity.js'));
const FG = require(path.join(ROOT, 'lib', 'feargreed.js'));
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const LIB = readFileSync(path.join(ROOT, 'lib', 'marketcopy.js'), 'utf8');
const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const PRIV = readFileSync(path.join(ROOT, 'public', 'privacy.html'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const brief = (x) => JSON.stringify(x).slice(0, 300);
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
let NOW = Date.UTC(2026, 11, 29, 7, 23, 45);
const dir = mkdtempSync(path.join(os.tmpdir(), 'jsi-mcopy-'));
const LIVE = path.join(dir, 'app.db'), COPY = path.join(dir, 'market-history', MC.FILE);

// every row of a table, in key order, as one hash (the copy has no rowid promise of its own: order by the key)
function sum(file, table) {
  const d = new DatabaseSync(file);
  try {
    const cols = d.prepare('PRAGMA table_info("' + table + '")').all();
    const pk = cols.filter((c) => c.pk).sort((a, b) => a.pk - b.pk).map((c) => '"' + c.name + '"');
    const h = createHash('sha256'); let n = 0;
    for (const r of d.prepare('SELECT ' + cols.map((c) => '"' + c.name + '"').join(', ') + ' FROM "' + table + '" ORDER BY ' + (pk.length ? pk.join(', ') : 'rowid')).iterate()) {
      n++; for (const k of Object.keys(r)) { const v = r[k]; h.update(k + '='); h.update(v === null ? '\0null' : v instanceof Uint8Array ? Buffer.from(v) : typeof v + ':' + String(v)); h.update('\x1f'); }
    }
    return n + ':' + h.digest('hex').slice(0, 16);
  } finally { d.close(); }
}
const same = (table) => sum(LIVE, table) === sum(COPY, table);
const one = (file, sql, ...a) => { const d = new DatabaseSync(file); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
const tableOf = (r, name) => r.tables.find((t) => t.name === name);

try {
  /* ═══ the live side, made by the real libraries ═══ */
  const db = new DatabaseSync(LIVE);
  db.exec('PRAGMA journal_mode = WAL');
  MD.createMarketData({ db, now: () => NOW, keepAll: true }).migrate();
  CS.createChartStore({ db, now: () => NOW, keepAll: true });
  LQ.createLiquidity({ db, now: () => NOW, keepAll: true, fetchJson: async () => ({ ok: false, status: 0, data: null }) });
  FG.createFearGreed({ db, now: () => NOW, keepAll: true });
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, last_ip TEXT); INSERT INTO users VALUES (1, 'someone@example.com', '203.0.113.9'); CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER); INSERT INTO sessions VALUES ('secret-session', 1);");
  const pool = db.prepare('INSERT INTO mkt_pool_snap (network, pool, at, rank, base_addr, price_usd) VALUES (?,?,?,?,?,?)');
  const chain = db.prepare('INSERT INTO mkt_chain_snap (chain, name, at, tvl) VALUES (?,?,?,?)');
  const pulse = db.prepare('INSERT INTO mkt_rh_pulse (at, block, gas_price_wei, bridge_eth) VALUES (?,?,?,?)');
  const np = db.prepare('INSERT INTO mkt_new_pool (chain, pool, dex, first_seen) VALUES (?,?,?,?)');
  const scan = db.prepare('INSERT INTO mkt_scan (chain, address, at, read_at, src, symbol, json) VALUES (?,?,?,?,?,?,?)');
  const radar = db.prepare('INSERT INTO mkt_radar (pair, token, symbol, first_seen, updated_at) VALUES (?,?,?,?,?)');
  const series = db.prepare('INSERT INTO mkt_chain_series (chain, metric, day, value, src, at) VALUES (?,?,?,?,?,?)');
  const candle = db.prepare('INSERT OR REPLACE INTO chart_candles (series, tf, t, o, h, l, c, v) VALUES (?,?,?,?,?,?,?,?)');
  const liq = db.prepare('INSERT INTO liq_cols (sym, at, mid, step, lo, venues, bids, asks) VALUES (?,?,?,?,?,?,?,?)');
  const fg = db.prepare('INSERT INTO fg_hist (sym, at, score, parts) VALUES (?,?,?,?)');
  const state = db.prepare('INSERT INTO mkt_state (name, value, at) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, at = excluded.at');
  const coin = db.prepare('INSERT INTO mkt_coin_contract (coin, robinhood, ethereum, solana, at) VALUES (?,?,?,?,?)');
  const m1 = Math.floor(NOW / MIN) * MIN, blob = (b) => Buffer.alloc(LQ.ROWS, b);
  db.exec('BEGIN');
  for (let i = 0; i < 45000; i++) pool.run(i % 3 ? 'robinhood' : 'eth', '0xpool' + (i % 200), NOW - (45000 - i) * 30e3, i % 200, '0xbase' + (i % 200), 1 + i / 1e4);   // more than two chunks
  for (let i = 0; i < 900; i++) chain.run('robinhood', 'Robinhood Chain', NOW - (900 - i) * 30 * MIN, i);
  for (let i = 0; i < 3000; i++) pulse.run(NOW - (3000 - i) * MIN, 1000 + i, 5, i % 15 === 7 ? 2 : null);
  for (let i = 0; i < 400; i++) np.run(i % 2 ? 'robinhood' : 'ethereum', '0xnp' + i, 'v2', NOW - (400 - i) * HOUR);
  for (let i = 0; i < 300; i++) scan.run('robinhood', '0xscan' + (i % 60), NOW - (300 - i) * 20 * MIN, NOW - (300 - i) * 20 * MIN, 'scan', 'S' + (i % 60), JSON.stringify({ i, pad: 'x'.repeat(50) }));
  for (let i = 0; i < 120; i++) radar.run('0xpair' + i, '0xtok' + i, 'R' + i, NOW - i * HOUR, NOW - i * HOUR);
  for (let i = 0; i < 200; i++) series.run('robinhood', 'tvl', new Date(NOW - i * DAY).toISOString().slice(0, 10), i, 'defillama', NOW - DAY);
  for (let i = 1; i <= 500; i++) candle.run('kraken:ETH', '1m', m1 - i * MIN, 9, 9, 9, 9, 1);
  for (let i = 1; i <= 30; i++) candle.run('kraken:ETH', '1d', Math.floor(NOW / DAY) * DAY - i * DAY, 9, 9, 9, 9, 1);
  for (let i = 1; i <= 100; i++) liq.run('ETH', NOW - i * MIN, 3000, 1, 0, 2, blob(i % 250), blob(7));
  for (let i = 1; i <= 48; i++) fg.run('ALL', Math.floor(NOW / HOUR) * HOUR - i * HOUR, 50 + (i % 9), '[]');
  state.run('pools:robinhood', '{"at":1}', NOW - HOUR); state.run('prune', '{}', NOW - HOUR);
  for (let i = 0; i < 50; i++) coin.run('coin' + i, '0x' + i, null, null, NOW - DAY);
  db.exec('COMMIT');
  const TABLES = MC.TABLES.map((t) => t.name);

  /* ═══ 1. the first copy ═══ */
  mkdirSync(path.dirname(COPY), { recursive: true });
  const r1 = MC.syncMarketCopy({ from: LIVE, to: COPY, now: NOW });
  check('the first run brings every market table across whole, and says so table by table', r1.ok === true && r1.firstRun === true && r1.tables.length === TABLES.length && r1.tables.every((t) => t.ok && t.copy === t.live) && tableOf(r1, 'mkt_pool_snap').live === 45000 && r1.check === 'ok', brief(r1.tables.map((t) => [t.name, t.live, t.copy])));
  check('  ...row for row the same as the live tables: every table\'s rows hash the same on both sides (prices, profiles, the order-book bytes)', TABLES.every(same), TABLES.filter((t) => !same(t)).join());
  const copyTables = (() => { const d = new DatabaseSync(COPY); try { return d.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all(); } finally { d.close(); } })();
  check('the copy holds the market tables and nothing else: no member, no session, no IP — and none of the live indexes', copyTables.filter((x) => x.type === 'table').every((x) => TABLES.includes(x.name) || x.name === MC.META) && !copyTables.some((x) => /users|sessions|identities|tape_receipts/.test(x.name)) && !copyTables.some((x) => x.type === 'index')
    && !readFileSync(COPY).includes('someone@example.com') && !readFileSync(COPY).includes('secret-session') && !readFileSync(COPY).includes('203.0.113.9'), brief(copyTables.map((x) => x.name)));
  check('the list is the public market tables (collectors, charts, liquidity, Fear & Greed), state first, and never the job log or a member table', TABLES[0] === 'mkt_state' && ['mkt_chain_snap', 'mkt_pool_snap', 'mkt_new_pool', 'mkt_rh_pulse', 'mkt_scan', 'mkt_radar', 'mkt_chain_series', 'mkt_coin_contract', 'chart_candles', 'liq_cols', 'liq_mark', 'liq_state', 'fg_hist'].every((t) => TABLES.includes(t)) && !TABLES.includes('mkt_runs') && TABLES.every((t) => /^(mkt_|chart_candles$|liq_|fg_hist$)/.test(t)));
  check('the live database is only ever read: opened by a file: address with mode=ro, and no statement writes to it', /\?mode=ro/.test(LIB) && !/(INSERT (OR REPLACE )?INTO|DELETE FROM|UPDATE|ALTER TABLE|CREATE TABLE) s\./.test(LIB) && !/' \+ from \+ ' SET/.test(LIB)
    && (() => { const d = new DatabaseSync(COPY); try { d.exec("ATTACH DATABASE 'file:" + encodeURI(LIVE) + "?mode=ro' AS s"); try { d.exec('DELETE FROM s.mkt_state'); return false; } catch (e) { return /readonly/i.test(e.message); } } finally { d.close(); } })());

  /* ═══ 2. the next run: new rows only, late fills, a corrected candle, one written into the past ═══ */
  NOW += 6 * HOUR;
  db.exec('BEGIN');
  for (let i = 0; i < 700; i++) pool.run('robinhood', '0xpool' + (i % 200), NOW - (700 - i) * 30e3, i % 200, '0xbase', 2);
  for (let i = 0; i < 12; i++) chain.run('robinhood', 'Robinhood Chain', NOW - i * 30 * MIN, 5000 + i);
  for (let i = 0; i < 360; i++) pulse.run(NOW - (360 - i) * MIN, 9000 + i, 6, null);
  db.exec('UPDATE mkt_rh_pulse SET pools_created_v2 = 3, pools_created_v3 = 0, pools_created_v4 = 1 WHERE id BETWEEN 2800 AND 3000');   // filled in late, well behind the newest row
  np.run('robinhood', '0xnpNEW', 'v4', NOW);
  const lastScan = db.prepare('SELECT MAX(id) m FROM mkt_scan').get().m;
  db.prepare('UPDATE mkt_scan SET n = n + 1, at = ? WHERE id = ?').run(NOW, lastScan);   // the same token scanned again in its ten minutes
  scan.run('robinhood', '0xscanNEW', NOW, NOW, 'market', 'NEW', '{"new":1}');
  db.prepare("INSERT INTO mkt_radar (pair, token, symbol, first_seen, updated_at) VALUES ('0xpair5', '0xtok5', 'R5x', ?, ?) ON CONFLICT(pair) DO UPDATE SET symbol = excluded.symbol, updated_at = excluded.updated_at").run(NOW, NOW);
  radar.run('0xpairNEW', '0xtokNEW', 'RN', NOW, NOW);
  series.run('robinhood', 'fees', new Date(NOW).toISOString().slice(0, 10), 7, 'defillama', NOW);
  candle.run('kraken:ETH', '1m', m1 - MIN, 9, 12, 8, 11, 4);                            // the newest kept candle, corrected
  candle.run('kraken:ETH', '1h', Math.floor((NOW - 200 * DAY) / HOUR) * HOUR, 5, 5, 5, 5, 1);   // written into the past: older than any margin
  liq.run('ETH', NOW, 3100, 1, 0, 3, blob(9), blob(8));
  fg.run('ALL', Math.floor(NOW / HOUR) * HOUR, 61, '[]');
  state.run('pools:robinhood', '{"at":2}', NOW);
  db.exec('DELETE FROM mkt_coin_contract'); for (let i = 0; i < 20; i++) coin.run('coinB' + i, '0x' + i, null, null, NOW);   // the map is replaced whole by each good read
  db.exec('COMMIT');
  const r2 = MC.syncMarketCopy({ from: LIVE, to: COPY, now: NOW });
  check('the next run brings only what is new: the new rows of a table that only grows, plus a short tail written again', r2.ok === true && r2.firstRun === false && tableOf(r2, 'mkt_pool_snap').added === 700 && tableOf(r2, 'mkt_chain_snap').added === 12 && tableOf(r2, 'mkt_new_pool').added === 1 && !tableOf(r2, 'mkt_pool_snap').whole && r2.added < 12000, brief(r2.tables.map((t) => [t.name, t.added, t.whole ? 'whole' : ''])));
  check('  ...a value the collectors fill in late (the pulse\'s pool counts, a scan counted into its row), a corrected candle and a radar pair that moved all reach the copy', same('mkt_rh_pulse') && same('mkt_scan') && same('mkt_radar') && one(COPY, "SELECT h FROM chart_candles WHERE series = 'kraken:ETH' AND tf = '1m' AND t = ?", m1 - MIN).h === 12);
  check('  ...a candle written into the past is found by the count (the table came out one short) and that table goes across whole, once', tableOf(r2, 'chart_candles').whole === true && same('chart_candles') && r2.tables.filter((t) => t.whole).length === 1);
  check('  ...and current state is the live state: the cursors, and the coin-contract map as its last good read left it (20 rows, not 70)', same('mkt_state') && same('mkt_coin_contract') && one(COPY, 'SELECT COUNT(*) n FROM mkt_coin_contract').n === 20 && TABLES.every(same));
  const r2b = MC.syncMarketCopy({ from: LIVE, to: COPY, now: NOW + MIN });
  check('a run with nothing new writes only the tails again and leaves every table the same', r2b.ok && tableOf(r2b, 'mkt_pool_snap').added === 0 && tableOf(r2b, 'mkt_chain_snap').added === 0 && !r2b.tables.some((t) => t.whole) && TABLES.every(same) && r2b.check === null);

  /* ═══ 3. the copy never loses history ═══ */
  NOW += 6 * HOUR;
  const before = { pools: one(COPY, 'SELECT COUNT(*) n FROM mkt_pool_snap').n, np: one(COPY, 'SELECT COUNT(*) n FROM mkt_new_pool').n, radar: one(COPY, 'SELECT COUNT(*) n FROM mkt_radar').n, json: one(COPY, 'SELECT COUNT(json) n FROM mkt_scan').n };
  db.exec("DELETE FROM mkt_pool_snap WHERE id % 10 <> 0 AND id < 40000; DELETE FROM mkt_new_pool WHERE id < 300; DELETE FROM mkt_radar WHERE id > 20 AND id < 100; UPDATE mkt_scan SET json = NULL WHERE id < 100;");
  const r3 = MC.syncMarketCopy({ from: LIVE, to: COPY, now: NOW });
  const after = { pools: one(COPY, 'SELECT COUNT(*) n FROM mkt_pool_snap').n, np: one(COPY, 'SELECT COUNT(*) n FROM mkt_new_pool').n, radar: one(COPY, 'SELECT COUNT(*) n FROM mkt_radar').n, json: one(COPY, 'SELECT COUNT(json) n FROM mkt_scan').n };
  check('what the live site thins or deletes stays in the copy: batches, new pools, radar pairs and emptied profiles are all still there', r3.ok && JSON.stringify(after) === JSON.stringify(before) && tableOf(r3, 'mkt_pool_snap').copy > tableOf(r3, 'mkt_pool_snap').live && LIB.split("db.exec('DELETE FROM ' + to)").length === 2 && /if \(t\.how === 'state'\) \{\s+db\.exec\('BEGIN'\);\s+try \{ db\.exec\('DELETE FROM ' \+ to\);/.test(LIB), brief({ before, after }));

  /* ═══ 4. a column the live table gained ═══ */
  NOW += 6 * HOUR;
  db.exec('ALTER TABLE mkt_scan ADD COLUMN extra TEXT');
  db.prepare('INSERT INTO mkt_scan (chain, address, at, read_at, src, symbol, json, extra) VALUES (?,?,?,?,?,?,?,?)').run('robinhood', '0xscanX', NOW, NOW, 'scan', 'X', '{}', 'kept too');
  const r4 = MC.syncMarketCopy({ from: LIVE, to: COPY, now: NOW });
  check('a column the live table gains is added to the copy, and its values come across', r4.ok && one(COPY, "SELECT extra FROM mkt_scan WHERE address = '0xscanX'").extra === 'kept too');

  /* ═══ 5. the same code on a thread of its own, as the server runs it ═══ */
  NOW += 6 * HOUR;
  pool.run('robinhood', '0xpoolT', NOW, 1, '0xbase', 3);
  const src = /const src = ("'use strict';\\nconst \{ parentPort, workerData: w \} = require\('node:worker_threads'\);\\nparentPort\.postMessage\(require\(w\.lib\)\[w\.fn\]\(w\)\);");/.exec(SRC);
  const rT = src ? await new Promise((ok) => { const w = new Worker(JSON.parse(src[1]), { eval: true, workerData: { lib: path.join(ROOT, 'lib', 'marketcopy.js'), fn: 'syncMarketCopy', from: LIVE, to: COPY, now: NOW, restMs: 1 } }); w.once('message', ok); w.once('error', (e) => ok({ ok: false, why: e.message })); }) : { ok: false, why: 'the server\'s thread source was not found' };
  check('the server runs it on a worker thread (node:sqlite is synchronous): the same source brings the new row across off the main thread', rT.ok === true && tableOf(rT, 'mkt_pool_snap').added === 1 && typeof rT.bytes === 'number' && rT.bytes > 0, brief({ ok: rT.ok, why: rT.why }));

  /* ═══ 6. a copy that holds something else is refused, untouched ═══ */
  const BAD = path.join(dir, 'bad.sqlite');
  { const d = new DatabaseSync(BAD); d.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT)'); d.close(); }
  const rBad = MC.syncMarketCopy({ from: LIVE, to: BAD, now: NOW });
  check('a file that holds a table that is not market data is not written into, and the run says why', rBad.ok === false && /not market data \(users\)/.test(rBad.why || '') && one(BAD, "SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table' AND name LIKE 'mkt_%'").n === 0, rBad.why);

  /* ═══ 7. the restore ═══ */
  const REST = path.join(dir, 'restored.db');
  const rdb = new DatabaseSync(REST);
  MD.createMarketData({ db: rdb, now: () => NOW, keepAll: true }).migrate(); CS.createChartStore({ db: rdb, now: () => NOW }); LQ.createLiquidity({ db: rdb, now: () => NOW, fetchJson: async () => ({ ok: false }) }); FG.createFearGreed({ db: rdb, now: () => NOW });
  rdb.exec('ALTER TABLE mkt_scan ADD COLUMN extra TEXT');   // the server that made these tables is the one that gained the column
  // what a daily backup holds of it: a thin tier of old rows, a cursor older than the copy's and one newer
  rdb.exec("INSERT INTO mkt_pool_snap (id, network, pool, at, rank) SELECT 1, 'robinhood', '0xstale', 1, 1;");
  rdb.prepare('INSERT INTO mkt_state (name, value, at) VALUES (?,?,?)').run('pools:robinhood', '{"at":0}', NOW - 30 * DAY);
  rdb.prepare('INSERT INTO mkt_state (name, value, at) VALUES (?,?,?)').run('prune', '{"newer":1}', NOW + DAY);
  rdb.close();
  const rr = MC.restoreMarketCopy({ from: COPY, to: REST });
  const cnt = (f, t) => one(f, 'SELECT COUNT(*) n FROM "' + t + '"').n;
  check('a restore puts every row of the history back into a database restored from a daily backup, by key, deleting nothing', rr.ok === true && MC.TABLES.filter((t) => t.how !== 'state').every((t) => cnt(REST, t.name) === cnt(COPY, t.name) && sum(REST, t.name) === sum(COPY, t.name)), rr.why || MC.TABLES.filter((t) => t.how !== 'state' && sum(REST, t.name) !== sum(COPY, t.name)).map((t) => t.name).join());
  check('  ...a row of current state is taken from the copy only where the copy\'s is the newer one', one(REST, "SELECT value FROM mkt_state WHERE name = 'pools:robinhood'").value === '{"at":2}' && one(REST, "SELECT value FROM mkt_state WHERE name = 'prune'").value === '{"newer":1}');
  check('  ...and the id counters come with it, so a row written after a restore never takes an id that was used before', one(REST, "SELECT seq FROM sqlite_sequence WHERE name = 'mkt_pool_snap'").seq >= one(LIVE, "SELECT seq FROM sqlite_sequence WHERE name = 'mkt_pool_snap'").seq && one(REST, "SELECT seq FROM sqlite_sequence WHERE name = 'mkt_new_pool'").seq >= 401);
  db.close();

  /* ═══ 8. the script ═══ */
  const script = path.join(ROOT, 'scripts', 'market-history.mjs');
  const st = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, 'status', REST, COPY], { encoding: 'utf8' });
  const no = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, 'restore', REST, COPY], { encoding: 'utf8' });
  check('the script shows rows on both sides, and will not restore without --yes (the server has to be stopped first)', st.status === 0 && /mkt_pool_snap\s+\d+\s+\d+/.test(st.stdout) && /last brought up to date/.test(st.stdout) && no.status === 2 && /Stop the server first/.test(no.stderr), [st.status, no.status, (st.stderr || '').slice(0, 120)]);
  check('  ...there is no "copy" command in it: only the server writes the copy, so two writers never meet in the file', !/cmd === 'copy'|cmd === 'sync'/.test(readFileSync(script, 'utf8')) && /syncMarketCopy/.test(SRC));

  /* ═══ 9. the real server: its own thread, beside the daily backup, untouched by the key work ═══ */
  {
    const T = path.join(dir, 'srv'), DATA = path.join(T, 'data'), KV = path.join(T, 'keyvol'), BK = path.join(T, 'backups');
    for (const x of [DATA, path.join(DATA, 'uploads'), KV, BK]) mkdirSync(x, { recursive: true, mode: 0o700 });
    const KEYFILE = path.join(KV, 'data_key'); writeFileSync(KEYFILE, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
    const PORT = await new Promise((res, rej) => { const sv = net.createServer(); sv.unref(); sv.on('error', rej); sv.listen(0, () => { const pt = sv.address().port; sv.close(() => res(pt)); }); });
    const BASE = 'http://localhost:' + PORT, HIST = path.join(BK, 'market-history', MC.FILE);
    const ENV = { ...process.env, PORT: String(PORT), JSI_DATA_DIR: DATA, DATA_DIR: DATA, BASE_URL: BASE, NODE_ENV: 'test', SEED_INVITE_CODE: '12345', TRUST_PROXY: '1', TRUST_PROXY_FROM: 'loopback', ADMIN_USER_IDS: '', RPC_URL: 'http://127.0.0.1:9/',
      DATA_KEY: '', DATA_KEY_FILE: KEYFILE, BACKUP_DIR: BK, KEY_ROTATE_EXTRA_DBS: '', KEY_MAINT_DELAY_MS: '200', MARKET_COLLECT: '0', MARKET_KEEP_ALL: '', MARKET_COPY: '1', HOLDER_COPY: '1', MARKET_COPY_DIR: '', MARKET_COPY_FIRST_MS: '1500' };   // the holder ledger's copy too: it sits in the same folder (lib/holderdb.js)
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
    const maint = () => JSON.parse((one(path.join(DATA, 'app.db'), "SELECT v FROM key_meta WHERE k = 'last_maintenance'") || {}).v || 'null');
    let p1 = await boot();
    let cli = { status: null, stdout: '', stderr: '' };
    try {
      // the copy runs 1.5 s after this start (ten minutes on a real one); the first daily snapshot comes at 15 s
      const made = await waitFor(() => /\[market copy\] first copy: \d+ rows/.test(p1.log) && existsSync(HIST) && existsSync(path.join(BK, 'app-' + new Date().toISOString().slice(0, 10) + '.db')), 90000);
      const inCopy = made ? (() => { const d = new DatabaseSync(HIST); try { return d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name); } finally { d.close(); } })() : [];
      check('the real server makes the copy by itself, beside the daily backup: market tables only, a file only its owner can read, and the site answers meanwhile', !!made && TABLES.every((t) => inCopy.includes(t)) && inCopy.every((t) => TABLES.includes(t) || t === MC.META) && (statSync(HIST).mode & 0o077) === 0 && (await fetch(BASE + '/healthz')).ok, (p1.log.match(/\[market copy\][^\n]*/g) || []).join(' | ') || p1.log.slice(-300));
      await stop(p1);
      // a keyring, so the key work runs at the next start and walks the backup folder (scripts/keys.mjs init, server stopped)
      cli = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'scripts', 'keys.mjs'), 'init'], { cwd: ROOT, env: ENV, encoding: 'utf8' });
      const t0 = Date.now(); p1 = await boot();
      const m = await waitFor(() => { const x = maint(); return x && x.at >= t0 ? x : null; }, 90000);
      const names = m ? (m.files || []).map((f) => String(f.file)) : [];
      check('  ...and the key work walks past it and the holder ledger\'s copy beside it: the daily backup is brought along, neither copy is opened, nothing is blocked or failed', cli.status === 0 && !!m && !m.error && names.some((n) => /^app-\d{4}-\d{2}-\d{2}\.db$/.test(n)) && existsSync(path.join(BK, 'market-history', 'holders.sqlite')) && !names.some((n) => /market-history|holders\.sqlite/.test(n)) && !(m.blocked || []).length && (m.files || []).every((f) => f.status !== 'failed'), m ? JSON.stringify({ files: names, blocked: m.blocked, error: m.error }) : (cli.stderr || '').slice(0, 200) + ' | ' + p1.log.slice(-300));
      const again = await waitFor(() => /\[market copy\] \d+ rows brought across/.test(p1.log), 60000);
      check('  ...a later start brings it up to date (not a first copy again)', !!again && !/first copy/.test(p1.log), (p1.log.match(/\[market copy\][^\n]*/g) || []).join(' | '));
    } finally { await stop(p1); }
    check('  ...a stop is a clean one (the closing checkpoint ran), and the copy still reads through', p1.exitCode === 0 && !existsSync(path.join(DATA, 'app.db-wal')) && !existsSync(path.join(DATA, 'market.db-wal')) && Object.values(one(HIST, 'PRAGMA quick_check'))[0] === 'ok', String(p1.exitCode));
  }

  /* ═══ 10. the server's own lines, and the words ═══ */
  check('the server keeps the copy beside the daily backups, on with MARKET_KEEP_ALL, never under test unless asked', /const MARKET_COPY_DIR = process\.env\.MARKET_COPY_DIR \|\| path\.join\(BACKUP_DIR, 'market-history'\);/.test(SRC) && /const MARKET_COPY_ON = MARKET_KEEP_ALL && process\.env\.MARKET_COPY !== '0' && \(process\.env\.NODE_ENV !== 'test' \|\| process\.env\.MARKET_COPY === '1'\);/.test(SRC)
    && /from: MARKET_DB_FILE, to: MARKET_COPY_FILE, now: now\(\), restMs: 15/.test(SRC) && /const MARKET_COPY_EVERY_MS = 6 \* 3600e3/.test(SRC) && /if \(marketCopyRunning\) return Promise\.resolve\(null\);/.test(SRC));
  check('  ...it waits for the snapshot to make the backup folder (the folder carries the marker that says whose backups these are)', /if \(!process\.env\.MARKET_COPY_DIR && !fs\.existsSync\(BACKUP_DIR\)\) return/.test(SRC) && /if \(!process\.env\.MARKET_COPY_DIR && !KEYLIB\.backupMarkerOk\(BACKUP_DIR, KEYLIB\.getMeta\(db, 'backup_marker'\), KEYLIB\.getMeta\(db, 'db_id'\), DATA_DIR\)\) return/.test(SRC) && /fs\.mkdirSync\(MARKET_COPY_DIR, \{ recursive: !!process\.env\.MARKET_COPY_DIR, mode: 0o700 \}\)/.test(SRC));
  check('  ...it takes its turn with the daily snapshot and the key work, runs again after each new daily, and is stopped before the closing checkpoint', /return withKeyLock\(marketCopyNow\)\.finally\(\(\) => \{ marketCopyRunning = false; \}\);/.test(SRC) && /fs\.renameSync\(tmp, f\);\n    if \(COPIES_ON\) setTimeout\(\(\) => \{ marketCopy\(\)\.catch\(\(\) => \{\}\); \}, 60e3\)\.unref\(\);/.test(SRC)
    && /if \(copyThread\) copyThread\.terminate\(\); \} catch \{\}[^\n]*\n  for \(const x of OWN_DBS\) \{ try \{ x\.exec\('PRAGMA wal_checkpoint\(TRUNCATE\);'\); x\.close\(\);[^\n]*\n  try \{ db\.exec\('PRAGMA wal_checkpoint\(TRUNCATE\);'\); db\.close\(\);/.test(SRC) && /not enough free space for the first copy/.test(SRC));
  check('the key rotation leaves the copy alone (nothing in it is encrypted): that one file, and nothing else in its folder or the backup folder', /if \(path\.resolve\(p\) === path\.resolve\(MARKET_COPY_FILE\)\) continue;/.test(SRC) && !/resolve\(MARKET_COPY_DIR\)\) continue/.test(SRC) && !/encrypt|decrypt|KEYS\./.test(LIB.replace(/\/\*[\s\S]*?\*\//g, '')));
  check('a daily backup is scrubbed exactly as before: every privacy line is still there, and the bulk market history still stays out of it', ["'DELETE FROM sessions'", "'DELETE FROM wallet_challenges'", "'DELETE FROM visit_keys'", "'DELETE FROM tape_receipts'", "'DELETE FROM oauth_codes'", "'UPDATE users SET signup_ip = NULL, last_ip = NULL'", "'DELETE FROM email_misses'", "'DELETE FROM mkt_new_pool'"].every((l) => SRC.includes(l)) && /it has a copy of its own that holds every row/.test(SRC));
  check('the admin page is told how the last run went', /marketHistoryCopy: MARKET_COPY_ON \? \(marketCopyLast \|\| \{ at: null, why: 'not run yet since the server started' \}\) : null/.test(SRC));
  check('the README says where the history is kept and how it is put back', /market-history\.sqlite/.test(README) && /scripts\/market-history\.mjs restore/.test(README) && /MARKET_COPY/.test(README) && !/a restore brings back the daily rows, not every batch/.test(README));
  check('the privacy page says a copy of the public market history is kept beside the backups, and that it holds nothing about anyone', /public market history/.test(PRIV) && /nothing about any visitor or member/.test(PRIV));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n').slice(1, 3).join(' | '));
  check('the suite ran to its end', false, e.message);
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
let pass = 0;
for (const [name, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
