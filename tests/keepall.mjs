/* ===== Keep all market and token data (owner, 2026-12-29: "make sure all market data is kept cached and all token data so
   nothing is removed there") =====
   One switch, MARKET_KEEP_ALL, on unless it is set to 0. Each library takes it as deps.keepAll:
     · with it ON nothing collected is thinned or deleted: chain and pool batches, the pulse, new pools, scans with their
       full profile, radar pairs, chart candles, liquidity columns, Fear & Greed readings;
     · with it OFF the older rules still run (the same seed, thinned), so the code behind the switch stays tested;
     · what a page READS did not change: a backtest replays exactly the batches the thinning would have left, the map
       reads its 48 hours, the pulse's bridge history is each hour's first reading past two days.
   Each library on a database in memory with a clock of its own, then the server's own lines. Nothing leaves the machine. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const require = createRequire(import.meta.url);
const MD = require(path.join(ROOT, 'lib', 'marketdata.js'));
const CS = require(path.join(ROOT, 'lib', 'chartstore.js'));
const LQ = require(path.join(ROOT, 'lib', 'liquidity.js'));
const PB = require(path.join(ROOT, 'lib', 'paperbots.js'));
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const LIB = (f) => readFileSync(path.join(ROOT, 'lib', f), 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 29, 7, 23, 45);   // mid-hour, mid-day: no boundary lines up by luck

/* One seed for both sides: 100 days of history.
   Robinhood Chain's pools every 10 minutes and Ethereum's hourly (one row a batch), a chain row every 30 minutes, a pulse
   row every minute for 4 days (a bridge reading every 15 minutes), new pools 40 and 10 days old on two chains, scans with
   a profile 2 and 60 days old (two of one token), radar pairs, and job-log rows 20 days and 1 day old. */
function seed(db) {
  const pool = db.prepare('INSERT INTO mkt_pool_snap (network, pool, at, rank, base_addr, price_usd) VALUES (?,?,?,?,?,?)');
  const chain = db.prepare('INSERT INTO mkt_chain_snap (chain, name, at, tvl) VALUES (?,?,?,?)');
  const pulse = db.prepare('INSERT INTO mkt_rh_pulse (at, block, gas_price_wei, bridge_eth, pools_created_v2, pools_created_v3, pools_created_v4) VALUES (?,?,?,?,?,?,?)');
  const np = db.prepare('INSERT INTO mkt_new_pool (chain, pool, dex, first_seen) VALUES (?,?,?,?)');
  const scan = db.prepare('INSERT INTO mkt_scan (chain, address, at, read_at, src, symbol, json) VALUES (?,?,?,?,?,?,?)');
  const radar = db.prepare('INSERT INTO mkt_radar (pair, token, symbol, json, first_seen, updated_at) VALUES (?,?,?,?,?,?)');
  const runs = db.prepare('INSERT INTO mkt_runs (job, at, ok, ms, note) VALUES (?,?,?,?,?)');
  db.exec('BEGIN');
  const start = NOW - 100 * DAY;
  for (let t = start; t <= NOW; t += 10 * MIN) pool.run('robinhood', '0xpool', t, 1, '0xbase', 1);
  for (let t = start + 7 * MIN; t <= NOW; t += HOUR) pool.run('eth', '0xethpool', t, 1, '0xethbase', 1);
  for (let t = start; t <= NOW; t += 30 * MIN) chain.run('robinhood', 'Robinhood Chain', t, 1);
  let block = 1000;
  for (let t = NOW - 4 * DAY; t <= NOW; t += MIN) { const m = Math.round((t - (NOW - 4 * DAY)) / MIN); pulse.run(t, block++, 5, m % 15 === 7 ? 2 : null, 1, 0, 0); }
  np.run('robinhood', '0xnp40', 'v2', NOW - 40 * DAY); np.run('robinhood', '0xnp10', 'v2', NOW - 10 * DAY);
  np.run('ethereum', '0xnp10', 'uni', NOW - 10 * DAY); np.run('ethereum', '0xnp1', 'uni', NOW - DAY);
  scan.run('robinhood', '0xaaa', NOW - 60 * DAY, NOW - 60 * DAY, 'scan', 'AAA', '{"old":1}');
  scan.run('robinhood', '0xaaa', NOW - 2 * DAY, NOW - 2 * DAY, 'scan', 'AAA', '{"new":1}');
  scan.run('robinhood', '0xbbb', NOW - 95 * DAY, NOW - 95 * DAY, 'scan', 'BBB', '{"only":1}');
  for (let i = 0; i < 12; i++) radar.run('0xpair' + i, '0xtok' + i, 'R' + i, '{"p":' + i + '}', NOW - i * DAY, NOW - i * DAY);
  runs.run('chains', NOW - 20 * DAY, 1, 5, 'old'); runs.run('chains', NOW - DAY, 1, 5, 'new');
  db.exec('COMMIT');
}
const n = (db, sql, ...a) => db.prepare(sql).get(...a).n;
const counts = (db) => ({
  pools: n(db, 'SELECT COUNT(*) n FROM mkt_pool_snap'), chains: n(db, 'SELECT COUNT(*) n FROM mkt_chain_snap'), pulse: n(db, 'SELECT COUNT(*) n FROM mkt_rh_pulse'),
  newPools: n(db, 'SELECT COUNT(*) n FROM mkt_new_pool'), scans: n(db, 'SELECT COUNT(*) n FROM mkt_scan'), scanJson: n(db, 'SELECT COUNT(json) n FROM mkt_scan'),
  radar: n(db, 'SELECT COUNT(*) n FROM mkt_radar'), radarJson: n(db, 'SELECT COUNT(json) n FROM mkt_radar'), oldRuns: n(db, "SELECT COUNT(*) n FROM mkt_runs WHERE note = 'old'"),
});
const batchTimes = (db, net) => db.prepare('SELECT DISTINCT at FROM mkt_pool_snap WHERE network = ? ORDER BY at').all(net).map((r) => r.at);

try {
  /* ═══ 1. Market Data: on keeps every row, off thins the same seed ═══ */
  const dbOn = new DatabaseSync(':memory:'), mdOn = MD.createMarketData({ db: dbOn, now: () => NOW, keepAll: true }); mdOn.migrate(); seed(dbOn);
  const dbOff = new DatabaseSync(':memory:'), mdOff = MD.createMarketData({ db: dbOff, now: () => NOW }); mdOff.migrate(); seed(dbOff);
  const before = counts(dbOn), allRh = batchTimes(dbOn, 'robinhood'), allEth = batchTimes(dbOn, 'eth');
  const bridgeOnBefore = JSON.stringify(mdOn.pulseView().history.bridgeEth);
  const rOn = await mdOn.runJob('prune'), rOff = await mdOff.runJob('prune');
  const on = counts(dbOn), off = counts(dbOff);
  check('with the switch on, the hourly tidy removes no market data: every chain and pool batch, pulse row, new pool, scan and radar pair is still there', on.pools === before.pools && on.chains === before.chains && on.pulse === before.pulse && on.newPools === before.newPools && on.scans === before.scans && on.radar === before.radar, brief(on));
  check('  ...and every scan and radar pair keeps its full profile (no json is emptied)', on.scanJson === before.scanJson && on.scanJson === 3 && on.radarJson === before.radarJson && on.radarJson === 12, [on.scanJson, on.radarJson]);
  check('  ...the run says so, and still tidies the job log (14 days)', /market data: nothing \(all of it is kept\), runs 1/.test(rOn.note || '') && on.oldRuns === 0 && before.oldRuns === 1, rOn.note);
  check('with the switch off, the same seed is thinned as before: fewer pool, chain and pulse rows, old new pools gone, old profiles emptied', off.pools < before.pools / 3 && off.chains < before.chains / 3 && off.pulse < before.pulse && off.newPools === 2 && off.scans === 2 && off.scanJson < before.scanJson && off.oldRuns === 0 && !/all of it is kept/.test(rOff.note || ''), brief(off));
  check('a library made without the switch thins (the server is what turns keep-all on): deps.keepAll is the only way in', /const KEEP_ALL = !!deps\.keepAll;/.test(LIB('marketdata.js')) && /if \(KEEP_ALL\) notes\.push\('market data: nothing \(all of it is kept\)'\);\n\s+else \{/.test(LIB('marketdata.js')) && /function scanTrim\(\) \{\n\s+if \(KEEP_ALL\) return 0;/.test(LIB('marketdata.js')));

  // scans past the cap: 250 scans against a cap of 50
  const dbS = new DatabaseSync(':memory:'), mdS = MD.createMarketData({ db: dbS, now: () => NOW, keepAll: true, scanKeep: 50, scanJsonBudget: 2000 }); mdS.migrate();
  const insS = dbS.prepare('INSERT INTO mkt_scan (chain, address, at, read_at, src, symbol, json) VALUES (?,?,?,?,?,?,?)');
  for (let i = 0; i < 250; i++) insS.run('ethereum', '0x' + String(i).padStart(40, '0'), NOW - i * 1000, NOW - i * 1000, 'scan', 'S' + i, JSON.stringify({ i, pad: 'x'.repeat(100) }));
  await mdS.runJob('prune');
  check('scans past the cap and past the profile budget all stay, each with its profile', n(dbS, 'SELECT COUNT(*) n FROM mkt_scan') === 250 && n(dbS, 'SELECT COUNT(json) n FROM mkt_scan') === 250);

  /* ═══ 2. what a page reads did not change ═══ */
  const leftRh = batchTimes(dbOff, 'robinhood'), leftEth = batchTimes(dbOff, 'eth');
  const stepRh = PB.replaySteps('robinhood', allRh, NOW), stepEth = PB.replaySteps('eth', allEth, NOW);
  check('a backtest replays, of everything kept, exactly the batches the thinning leaves: Robinhood Chain every batch for 7 days, hourly to 90, daily past that', JSON.stringify(stepRh) === JSON.stringify(leftRh) && stepRh.length < allRh.length / 3 && stepRh.length > 3000, [stepRh.length, leftRh.length, allRh.length]);
  check('  ...and the other networks every batch for 7 days, then the first of each UTC day', JSON.stringify(stepEth) === JSON.stringify(leftEth) && stepEth.length < allEth.length / 2 && stepEth.length > 250, [stepEth.length, leftEth.length, allEth.length]);
  check('  ...the batch times are read one index seek a batch, from the start of the window\'s UTC day (so "first of its hour or day" is judged on the whole of it)', /WITH RECURSIVE b\(at\) AS \(/.test(LIB('paperbots.js')) && /replaySteps\(net, batchTimes\.all\(net, Math\.floor\(Math\.max\(0, from\) \/ DAY\) \* DAY - 1, to\)\.map\(\(r\) => r\.at\), now\(\)\)\.filter\(\(at\) => at > from\)/.test(LIB('paperbots.js')) && !/COUNT\(DISTINCT at\)/.test(LIB('paperbots.js')) && !/SELECT DISTINCT at FROM mkt_pool_snap/.test(LIB('paperbots.js')));
  const bridgeOn = mdOn.pulseView().history.bridgeEth, bridgeOff = mdOff.pulseView().history.bridgeEth;
  check('the pulse\'s bridge history is the same answer kept or thinned: every reading of the last 2 days, each hour\'s first before that', JSON.stringify(bridgeOn) === JSON.stringify(bridgeOff) && JSON.stringify(bridgeOn) === bridgeOnBefore && bridgeOn.length > 190 && bridgeOn.length < n(dbOn, 'SELECT COUNT(bridge_eth) n FROM mkt_rh_pulse'), [bridgeOn.length, bridgeOff.length, n(dbOn, 'SELECT COUNT(bridge_eth) n FROM mkt_rh_pulse')]);
  const stOn = mdOn.status().body.tables, rowsOf = (name) => stOn.find((t) => t.name === name);
  check('the table counts are right without reading a whole table each time: only the rows added since the last count are counted', rowsOf('mkt_pool_snap').rows === on.pools && rowsOf('mkt_chain_snap').rows === on.chains && rowsOf('mkt_rh_pulse').rows === on.pulse && rowsOf('mkt_scan').rows === 3 && rowsOf('mkt_pool_snap').oldestAt === NOW - 100 * DAY && rowsOf('mkt_pool_snap').newestAt === allRh[allRh.length - 1]
    && /SELECT COUNT\(\*\) n, MAX\(id\) id FROM ' \+ name \+ ' WHERE id > \?/.test(LIB('marketdata.js')), brief(stOn.map((t) => [t.name, t.rows])));

  const idx = dbOn.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('mkt_radar', 'mkt_rh_pulse')").all().map((r) => r.name);
  const planOf = (sql, ...a) => dbOn.prepare('EXPLAIN QUERY PLAN ' + sql).all(...a).map((r) => r.detail).join(' | ');
  check('the radar keeps every pair, so its reads go by index: the newest blocks, a token by address, and a name search over the newest 5,000 only (as when only those were kept)', ['idx_mkt_radar_block', 'idx_mkt_radar_token', 'idx_mkt_rh_pulse_bridge'].every((x) => idx.includes(x))
    && /idx_mkt_radar_token/.test(planOf('SELECT token FROM mkt_radar WHERE token IS NOT NULL AND token = ? ORDER BY updated_at DESC LIMIT 10', '0xtok1')) && /idx_mkt_radar_block/.test(planOf('SELECT pair FROM mkt_radar WHERE token0 IS NOT NULL AND token1 IS NOT NULL AND created_block IS NOT NULL ORDER BY created_block DESC LIMIT 5'))
    && /const RADAR_NEWEST = 'updated_at >= \(SELECT MIN\(updated_at\) FROM \(SELECT updated_at FROM mkt_radar ORDER BY updated_at DESC LIMIT 5000\)\)';/.test(LIB('marketdata.js')) && /\(isAddr \? 'token = \?' : RADAR_NEWEST \+ /.test(LIB('marketdata.js')), idx.join());

  /* ═══ 3. the chart store ═══ */
  {
    let T = NOW; const mk = (keepAll) => { const db = new DatabaseSync(':memory:'), st = CS.createChartStore({ db, now: () => T, keepAll }); st.put('kraken:ETH', '1m', [[Math.floor((NOW - 30 * DAY) / MIN) * MIN, 9, 9, 9, 9, 1], [Math.floor((NOW - 3 * MIN) / MIN) * MIN, 9, 9, 9, 9, 1]]); return { db, st }; };
    const a = mk(true), b = mk(false);
    const goneA = a.st.prune(), goneB = b.st.prune();
    check('every chart candle stays with the switch on; with it off a one-minute candle 30 days old is let go', goneA === 0 && n(a.db, 'SELECT COUNT(*) n FROM chart_candles') === 2 && goneB === 1 && n(b.db, 'SELECT COUNT(*) n FROM chart_candles') === 1, [goneA, goneB]);
  }

  /* ═══ 4. the liquidity map ═══ */
  {
    const mk = (keepAll) => { const db = new DatabaseSync(':memory:'), lq = LQ.createLiquidity({ db, now: () => NOW, keepAll, fetchJson: async () => ({ ok: false, status: 0, data: null }) });
      const ins = db.prepare('INSERT INTO liq_cols (sym, at, mid, step, lo, venues, bids, asks) VALUES (?,?,?,?,?,?,?,?)'), z = Buffer.alloc(LQ.ROWS);
      ins.run('ETH', NOW - 72 * HOUR, 3000, 1, 0, 2, z, z); ins.run('ETH', NOW - HOUR, 3000, 1, 0, 2, z, z); return { db, lq }; };
    const a = mk(true), b = mk(false);
    a.lq._saveColumns(); b.lq._saveColumns();
    const va = a.lq.view('ETH', 0, 720, 1);
    check('every liquidity column stays with the switch on (with it off a column 72 hours old is let go at the next write)', n(a.db, "SELECT COUNT(*) n FROM liq_cols WHERE sym = 'ETH'") === 2 && n(b.db, "SELECT COUNT(*) n FROM liq_cols WHERE sym = 'ETH'") === 1);
    check('  ...and the map still reads its 48 hours: the older column is in the database, not in the answer, and `first` is the oldest column read', va.cols.length === 1 && va.cols[0][0] === NOW - HOUR && va.first === NOW - HOUR, [va.cols.length, va.first]);
  }

  /* ═══ 5. the server's own lines, and the words ═══ */
  check('one switch, on unless MARKET_KEEP_ALL=0, handed to every store that used to thin', /const MARKET_KEEP_ALL = process\.env\.MARKET_KEEP_ALL !== '0';/.test(SRC) && /MD\.createMarketData\(\{\n\s+db: mdb, now, keepAll: MARKET_KEEP_ALL,/.test(SRC) && /createLiquidity\(\{\n\s+db: mdb, now, keepAll: MARKET_KEEP_ALL,/.test(SRC) && /createChartStore\(\{ db: mdb, now, keepAll: MARKET_KEEP_ALL,/.test(SRC) && /createFearGreed\(\{\n\s+db: mdb, now, keepAll: MARKET_KEEP_ALL,/.test(SRC));
  check('the Scanner\'s own stores keep every token: no scan is dropped at 5,000, no token row for being unviewed a week or past 3,000', /const n = MARKET_KEEP_ALL \? 0 : db\.prepare\('SELECT COUNT\(\*\) n FROM scans'\)\.get\(\)\.n;/.test(SRC) && /const n = MARKET_KEEP_ALL \? 0 : db\.prepare\('SELECT COUNT\(\*\) n FROM scans_mc'\)\.get\(\)\.n;/.test(SRC)
    && /if \(!MARKET_KEEP_ALL\) try \{ db\.prepare\('DELETE FROM token_cache WHERE last_read_at < \?'\)/.test(SRC) && /if \(!MARKET_KEEP_ALL\) try \{ \/\/ cap the total/.test(SRC));
  check('  ...a "nothing found" marker holds no token data and still expires (the one row a stranger can make at will)', /\n    try \{ db\.prepare\('DELETE FROM token_cache WHERE found=0 AND updated_at < \?'\)/.test(SRC));
  check('a Fear & Greed reading stays too, and the page says what it shows (the last 90 days)', /if \(!deps\.keepAll\) db\.prepare\('DELETE FROM fg_hist WHERE at < \?'\)/.test(LIB('feargreed.js')) && /the last 90 days/.test(PUB('fgpage.js')) && !/kept 90 days/.test(PUB('fgpage.js')));
  check('a daily backup copy is still slimmed, and the history has a backup of its own that holds every row (tests/marketcopy.mjs); the README says so', /'DELETE FROM mkt_pool_snap WHERE \(network, at\) NOT IN/.test(SRC) && /in the daily copy/.test(README) && /market-history\.sqlite/.test(README) && /MARKET_KEEP_ALL/.test(README));
  const DOCS = PUB('data.html'), WP = PUB('whitepaper.html');
  check('the Data API page no longer promises thinning: every row is kept since 2026-12-29, and it says what the older rows are', !/then one a day, kept\./.test(DOCS) && !/kept 90 days \(the newest 100,000 rows at most\)/.test(DOCS) && !/and kept 30 days;/.test(DOCS) && (DOCS.match(/kept since 2026-12-29/g) || []).length >= 4 && /Rows from before were thinned/.test(DOCS));
  check('the White Paper and the README say the same', /every width for good since 2026-12-29/.test(WP) && /Every batch read since 2026-12-29 stays in the database/.test(WP) && /the last 48 hours are drawn/.test(WP) && !/for 48 hours, and drawn/.test(WP) && /Nothing they collect is thinned or deleted/.test(README) && /Every width is kept for good while `MARKET_KEEP_ALL` is on/.test(README));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n').slice(1, 3).join(' | '));
  check('the suite ran to its end', false, e.message);
}
function brief(x) { return JSON.stringify(x).slice(0, 300); }
let pass = 0;
for (const [name, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
