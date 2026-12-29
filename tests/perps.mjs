/* ===== The Liquidity Map and Paper Perps (owner, 2026-12-08: "Build me a feature like [Bookmap] on the market data page that
   shows the global longs and shorts liquidity being placed … from all the places people are trading. Also add this into the
   paper trading feature and make the look and feel be like trading on Jupiter … and add in perps where people can paper trade
   with their send power and easily do longs and shorts at up to 100x.") =====
   The collector on its own against answers this suite makes up (no request leaves the machine), the perps maths, then the
   real HTTP API on the runner's throwaway server with prices this suite writes. Everything it creates it deletes. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH, MARKET_DB_PATH, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const LQ = require(path.join(ROOT, 'lib', 'liquidity.js'));
const PP = require(path.join(ROOT, 'lib', 'perps.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const mdb = new DatabaseSync(MARKET_DB_PATH); mdb.exec('PRAGMA busy_timeout = 5000');   // Market Data's tables: a database file of their own
const sha = (t) => createHash('sha256').update(String(t)).digest('hex');
const made = [];
function mkUser(name, { verified, points } = {}) {
  db.prepare('DELETE FROM users WHERE username = ?').run(name);
  const cols = 'username, created_at, avatar, auto_named, points' + (verified ? ', holder_verified_at, holder_state' : '');
  const vals = [name, Date.now(), '🧪', 0, points || 0].concat(verified ? [Date.now(), 'ok'] : []);
  db.prepare('INSERT INTO users (' + cols + ') VALUES (' + vals.map(() => '?').join(',') + ')').run(...vals);
  const uid = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id; made.push(uid);
  const raw = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(sha(raw), uid, Date.now(), Date.now() + 864e5);
  return { id: uid, cookie: 'sid=' + raw + '; jsi_age=18' };
}
async function api(p, o = {}) {
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: o.cookie || 'jsi_age=18' }, body: o.body ? JSON.stringify(o.body) : undefined });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pts = (uid) => db.prepare('SELECT points FROM users WHERE id = ?').get(uid).points;
// the price the server's perps engine reads: this suite is the ticker (the collectors are off on the test server)
const setMark = (sym, price) => { const t = Date.now(); mdb.prepare('INSERT INTO liq_mark (sym, price, at, min_at, seq, n) VALUES (?,?,?,?,1,3) ON CONFLICT(sym) DO UPDATE SET price = excluded.price, at = excluded.at, min_at = excluded.min_at, seq = liq_mark.seq + 1, n = 3').run(sym, price, t, t); };
async function until(fn, ms = 9000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(250); } }

/* ═══ 1. the collector on its own ═══ */
{
  check('eighteen venues, twelve spot and six perpetual, each with all three markets and a parser', LQ.VENUES.length === 18 && LQ.VENUES.filter((v) => v.kind === 'spot').length === 12 && LQ.VENUES.filter((v) => v.kind === 'perp').length === 6
    && LQ.VENUES.every((v) => LQ.SYMS.every((s) => typeof v.s[s] === 'string' && /^https:\/\//.test(v.url(v.s[s]))) && typeof v.parse === 'function'), LQ.VENUES.length);
  check('  ...the venues that refuse this server are named, with why (never proxied, never guessed)', LQ.REFUSED.length >= 2 && LQ.REFUSED.every((r) => r.name && /refuses/.test(r.why)));
  const V = (id) => LQ.VENUES.find((v) => v.id === id), ctx = { okxCtVal: { BTC: 0.01 } };
  const bk = LQ.readBook(V('binanceus'), 'BTC', { bids: [['100.00', '2'], ['99.00', '1'], ['50.00', '9']], asks: [['100.10', '3'], ['130.00', '9'], ['140.00', '9']] }, ctx);
  check('a book is cut to the prices the wide band can hold (about a third each way), sizes become dollars', Math.abs(bk.mid - 100.05) < 1e-9 && bk.bids.length === 2 && bk.asks.length === 2 && bk.bids[0][1] === 200 && Math.abs(bk.asks[0][1] - 300.3) < 1e-9 && bk.asks[1][0] === 130, bk);
  check('  ...an answer with no book says so, it is not a zero', !!LQ.readBook(V('kraken'), 'BTC', { error: ['EService:Busy'] }, ctx).why && !!LQ.readBook(V('okx'), 'BTC', { data: [] }, ctx).why);
  check('  ...a crossed or absurd book is refused', !!LQ.readBook(V('binanceus'), 'BTC', { bids: [['100', '1']], asks: [['200', '1']] }, ctx).why);
  const sw = LQ.readBook(V('okxswap'), 'BTC', { data: [{ bids: [['100', '50']], asks: [['100.1', '50']] }] }, ctx);
  check('OKX perps: contracts are turned into coins with the contract size OKX publishes (50 × 0.01 BTC × $100 = $50)', sw.bids[0][1] === 50, sw);
  check('  ...and without that size the book is left out, never assumed', !!LQ.readBook(V('okxswap'), 'BTC', { data: [{ bids: [['100', '50']], asks: [['100.1', '50']] }] }, { okxCtVal: {} }).why);
  const dr = LQ.readBook(V('deribit'), 'BTC', { result: { bids: [[100, 5000]], asks: [[100.1, 7000]], funding_8h: 0.0001, open_interest: 9e8 } }, ctx);
  check('Deribit’s BTC perpetual is quoted in dollars already', dr.bids[0][1] === 5000 && dr.extra.funding8h === 0.0001 && dr.extra.oiUsd === 9e8, dr);
  const bf = LQ.readBook(V('bitfinex'), 'BTC', [[100, 2, 1.5], [100.1, 1, -2]], ctx);
  check('Bitfinex: a negative amount is an ask', bf.bids.length === 1 && bf.asks.length === 1 && Math.abs(bf.asks[0][1] - 200.2) < 1e-9, bf);
  const col = LQ.column([{ mid: 100, bids: [[99.99, 5000], [99.5, 1000]], asks: [[100.01, 7000]] }, { mid: 100.02, bids: [[100, 2000]], asks: [[100.5, 3000]] }, { mid: 110, bids: [[109, 9e9]], asks: [[111, 9e9]] }], 0.02);
  check('a column adds the venues up by price level, and a venue 2% off the others is left out', col.venues === 2 && Math.abs(col.mid - 100.02) < 1e-9 && col.bids.reduce((a, b) => a + b, 0) === 8000 && col.asks.reduce((a, b) => a + b, 0) === 10000, [col.venues, col.mid]);
  const d1 = LQ.depthOf(col, 1), d01 = LQ.depthOf(col, 0.1);
  check('  ...depth within 1% and within 0.1% of the price', d1.bid === 8000 && d1.ask === 10000 && d01.bid === 7000 && d01.ask === 7000, [d1, d01]);
  check('a level is kept as one byte on a log scale: within about 4%', [1, 950, 123456, 5e7].every((u) => Math.abs(LQ.dec(LQ.enc(u)) / u - 1) < 0.045) && LQ.enc(0) === 0);
  check('the price step is a round number near 0.025% of the price', LQ.niceStep(47400) === 10 && LQ.niceStep(1426) === 0.25 && LQ.niceStep(59.8) === 0.01);
  // the wide band (owner, 2026-12-09: "show the full chart liquidity"): the levels past the fine ones, in rows ten levels tall
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const wcol = LQ.column([{ mid: 100, bids: [[99.99, 5000], [90.05, 700], [80, 9]], asks: [[100.01, 7000], [110.05, 300], [120, 11]] }, { mid: 100.02, bids: [[100, 2000]], asks: [[100.5, 3000]] }], 0.02);
  check('a column keeps a wide band too: 161 rows, each ten fine levels tall', LQ.WIDE === 10 && LQ.WROWS === 161 && wcol.wbids.length === 161 && wcol.wasks.length === 161 && Math.abs(wcol.wstep - 0.2) < 1e-12, [wcol.wstep, wcol.wbids.length]);
  check('  ...a level past the fine ones lands in its wide row (a bid 10% under, an ask 10% over)', wcol.wbids[Math.floor(90.05 / 0.2) - wcol.wlo] === 700 && wcol.wasks[Math.floor(110.05 / 0.2) - wcol.wlo] === 300, [wcol.wlo]);
  check('  ...a level is in the fine band or the wide one, never both: nothing is counted twice', sum(wcol.bids) === 7000 && sum(wcol.wbids) === 700 && sum(wcol.asks) === 10000 && sum(wcol.wasks) === 300);
  check('  ...a level past the wide band is left out, and the column says how many venues reach past the fine levels (one of two)', wcol.wn === 1 && wcol.venues === 2);
  check('  ...the depth totals near the price are what they were', LQ.depthOf(wcol, 1).bid === 7000 && LQ.depthOf(wcol, 1).ask === 10000);

  // the whole collector against made-up answers: nothing leaves the machine
  const mem = new DatabaseSync(':memory:'); let T = 1.8e12; const asked = [];
  const fake = async (url, o) => {
    asked.push(url);
    if (/kraken\.com\/0\/public\/Ticker/.test(url)) return { ok: true, data: { result: { XXBTZUSD: { a: ['50010'], b: ['50000'] }, XETHZUSD: { a: ['1500.2'], b: ['1500'] }, SOLUSD: { a: ['60.02'], b: ['60'] } } } };
    if (o && o.body && o.body.type === 'allMids') return { ok: true, data: { BTC: '50020', ETH: '1500.5', SOL: '60.05' } };
    if (/coinbase\.com.*products\?/.test(url)) return { ok: false, status: 503, reason: 'upstream 503' };
    if (/binance\.us/.test(url)) return { ok: true, data: { bids: [['50000', '1']], asks: [['50010', '2']] } };
    if (/api\.kraken\.com\/0\/public\/Depth/.test(url)) return { ok: true, data: { result: { X: { bids: [['49990', '2', 1]], asks: [['50020', '1', 1]] } } } };
    return { ok: false, status: 451, reason: 'upstream 451' };
  };
  const liq = LQ.createLiquidity({ db: mem, now: () => T, fetchJson: fake });
  check('no price before two tickers have answered: unknown, never 0', liq.mark('BTC') === null && liq.markets()[0].mark === null);
  await liq._pollMarks();
  const m = liq.mark('BTC');
  check('the mark is the median of the tickers that answered (two of three here), and says how many', m && m.price === 50012.5 && m.n === 2 && m.fresh, m);
  check('  ...an order placed before that round fills at it; one placed after waits for the next', !!liq.markSince('BTC', T - 1) && !liq.markSince('BTC', T));
  T += 30000; check('  ...and a mark the tickers have not renewed in 20 seconds is not fresh', liq.mark('BTC').fresh === false && !liq.markSince('BTC', 0));
  for (const v of LQ.VENUES) await liq._pollPair(v, 'BTC');
  liq._saveColumns();
  const view = liq.view('BTC', 0, 10);
  check('one column from the two venues that answered; the sixteen that refused are listed with their reason', view.cols.length === 1 && view.cols[0][4] === 2 && view.venues.filter((x) => x.ok).length === 2 && view.venues.filter((x) => !x.ok).every((x) => x.why === 'upstream 451'), view.venues.map((x) => x.id + ':' + x.ok).join(' '));
  check('  ...its depth is the dollars read, each side (1 + 2 BTC to buy, 2 + 1 to sell)', view.depth && Math.round(view.depth['1'].bid) === 50000 + 99980 && Math.round(view.depth['1'].ask) === 100020 + 50020, view.depth);
  const later = liq.view('BTC', view.cols[view.cols.length - 1][0], 10);
  check('  ...and a poll that brings no new column still carries that depth (the map kept losing its depth tiles between columns)', later.cols.length === 0 && later.depth && later.depth.at === view.depth.at && later.depth['1'].bid === view.depth['1'].bid, later.depth);
  check('a column is served with its wide band: eleven fields, the row size and the oldest column kept', view.cols[0].length === 11 && typeof view.cols[0][8] === 'string' && Buffer.from(view.cols[0][8], 'base64').length === 161 && view.cols[0][10] === 0 && view.wide === 10 && view.wrows === 161 && view.first === view.cols[0][0] && view.every === 1, [view.cols[0].length, view.wide, view.first]);
  check('  ...and the note says a venue counts only as far as its book goes', /only as far as its public book goes/.test(view.note));
  { // a long window: one column for each stretch of `every` minutes, the newest in it
    const m2 = new DatabaseSync(':memory:'); let T2 = Math.floor(1.8e12 / 3e5) * 3e5; const T0 = T2;
    const l2 = LQ.createLiquidity({ db: m2, now: () => T2, fetchJson: async () => ({ ok: false }) });
    const bk = (mid) => ({ at: T2, mid, bid: mid - 1, ask: mid + 1, bids: [[mid - 1, 1000], [mid * 0.9, 5000]], asks: [[mid + 1, 2000], [mid * 1.1, 3000]] });
    l2._books.set('kraken:BTC', bk(50000)); l2._books.set('coinbase:BTC', bk(50010));
    for (let k = 0; k < 12; k++) { T2 += 60000; for (const b of l2._books.values()) b.at = T2; l2._saveColumns(); }
    const mins = (v) => v.cols.map((c) => (c[0] - T0) / 60000).join(',');
    check('every=5 answers with the newest column of each five minutes (12 columns → 3)', mins(l2.view('BTC', 0, 50, 5)) === '4,9,12' && l2.view('BTC', 0, 50, 5).every === 5 && l2.view('BTC', 0, 50, 1).cols.length === 12, mins(l2.view('BTC', 0, 50, 5)));
    check('  ...together with since', mins(l2.view('BTC', T0 + 7 * 60000, 50, 5)) === '9,12');
    check('  ...and every is held between 1 and 60', l2.view('BTC', 0, 50, 0).every === 1 && l2.view('BTC', 0, 50, 999).every === 60 && l2.view('BTC', 0, 50, 'x').every === 1);
    const far = l2.view('BTC', 0, 1, 1).cols[0];
    check('  ...both venues reach past the fine levels here, and the column says so', far[10] === 2 && Buffer.from(far[8], 'base64').some((b) => b > 0) && Buffer.from(far[9], 'base64').some((b) => b > 0), far[10]);
  }
  { // a table from before the wide band gets its columns added, and its old columns are served as they are
    const m3 = new DatabaseSync(':memory:');
    m3.exec('CREATE TABLE liq_cols (sym TEXT NOT NULL, at INTEGER NOT NULL, mid REAL NOT NULL, step REAL NOT NULL, lo INTEGER NOT NULL, venues INTEGER NOT NULL, bids BLOB NOT NULL, asks BLOB NOT NULL, depth TEXT, PRIMARY KEY (sym, at))');
    m3.prepare('INSERT INTO liq_cols VALUES (?,?,?,?,?,?,?,?,?)').run('BTC', 1.8e12 - 60000, 50000, 10, 4860, 3, Buffer.alloc(281, 40), Buffer.alloc(281, 50), '{"0.5":{"bid":1,"ask":1},"1":{"bid":1,"ask":1},"2":{"bid":1,"ask":1}}');
    const l3 = LQ.createLiquidity({ db: m3, now: () => 1.8e12, fetchJson: async () => ({ ok: false }) });
    const old = l3.view('BTC', 0, 10).cols;
    check('a column saved before the wide band is still served: its wide fields are null, never zeros', old.length === 1 && old[0].length === 11 && old[0][7] === null && old[0][8] === null && old[0][9] === null && old[0][10] === null && Buffer.from(old[0][5], 'base64').length === 281, old[0] && old[0].slice(7));
    check('  ...and making the collector twice adds nothing twice', (() => { try { LQ.createLiquidity({ db: m3, now: () => 1.8e12, fetchJson: async () => ({ ok: false }) }); return m3.prepare('PRAGMA table_info(liq_cols)').all().length === 13; } catch { return false; } })());
  }
  check('  ...funding, open interest and long/short are unknown until read: null and empty, not 0', view.perps.fundingMedianPct8h === null && view.perps.openInterestUsd === null && view.perps.longShort === null && view.stats.changePct === null && /24 hours/.test(view.stats.changeWhy));
  check('  ...a market with one venue or none draws no column', liq.view('ETH', 0, 10).cols.length === 0);
  check('every request went to a venue’s own public endpoint over https', asked.length > 18 && asked.every((u) => /^https:\/\/[a-z0-9.-]+\//.test(u)));
  const src = readFileSync(path.join(ROOT, 'lib', 'liquidity.js'), 'utf8');
  check('the collector asks only through the fetch it is given (the honest User-Agent): no fetch of its own, no key, no proxy', !/\bfetch\(|https?\.request|require\('(?:node:)?(?:https?|net|child_process)'\)|api[_-]?key|proxy/i.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
  check('binance.com and bybit are named as refusing, and never asked', !/api\.binance\.com|fapi\.binance\.com|api\.bybit\.com/.test(src) && asked.every((u) => !/binance\.com|bybit/.test(u)));
}

/* ═══ 2. the perps maths ═══ */
{
  const p = { side: 'long', collateral: 1000, size: 10000, entry: 50000, opened_at: 0 };
  check('profit and loss is size × the move, signed by the side; a fee rounds up from the figure itself, not from binary dust (178,125 at 17.6x is 1,881, not 1,882)', Math.abs(PP.pnlOf(p, 51000) - 200) < 1e-6 && Math.abs(PP.pnlOf(Object.assign({}, p, { side: 'short' }), 51000) + 200) < 1e-6 && PP.openFee(178125 * 17.6) === 1881 && PP.openFee(45000) === 27 && PP.openFee(45001) === 28);
  check('the hourly fee is 0.0015% of size an hour; the open fee 0.06% of size, rounded up', Math.abs(PP.borrowOf(p, 3600e3) - 0.15) < 1e-9 && PP.openFee(10000) === 6 && PP.openFee(10001) === 7);
  check('what comes back = collateral + profit − hourly fee − close fee', Math.abs(PP.equityOf(p, 51000, 3600e3) - (1000 + 200 - 0.15 - 6)) < 1e-9);
  const lq = PP.liqPrice(p), sl = PP.liqPrice(Object.assign({}, p, { side: 'short' }));
  check('liquidation sits where that falls to 0.5% of size: 9.44% under a 10x long, 9.44% over a 10x short', Math.abs(lq - 50000 * (1 - 0.0944)) < 0.01 && Math.abs(sl - 50000 * (1 + 0.0944)) < 0.01 && Math.abs(PP.equityOf(p, lq, 0) - 50) < 1e-6, [lq, sl]);
  check('the limits: 1.1x to 100x, 10 to 1,000,000 Send Power, 10 open', PP.LEV_MIN === 1.1 && PP.LEV_MAX === 100 && PP.COLL_MIN === 10 && PP.COLL_MAX === 1e6 && PP.MAX_OPEN === 10);
  const S = ['BTC', 'ETH', 'SOL'];
  check('an order is checked: market, side, whole collateral, leverage', !!PP.normOrder({ sym: 'DOGE', side: 'long', collateral: 100, lev: 2 }, S).error && !!PP.normOrder({ sym: 'BTC', side: 'up', collateral: 100, lev: 2 }, S).error
    && !!PP.normOrder({ sym: 'BTC', side: 'long', collateral: 10.5, lev: 2 }, S).error && !!PP.normOrder({ sym: 'BTC', side: 'long', collateral: 100, lev: 100.1 }, S).error && !!PP.normOrder({ sym: 'BTC', side: 'long', collateral: 100, lev: 1 }, S).error
    && PP.normOrder({ sym: 'btc', side: 'SHORT', collateral: 100, lev: 100 }, S).size === 10000);
  check('a take profit on the losing side, or a stop loss on the winning side, is refused', !!PP.trigError('long', 100, 90, null) && !!PP.trigError('long', 100, null, 110) && !!PP.trigError('short', 100, 110, null) && PP.trigError('long', 100, 110, 90) === null && PP.trigError('short', 100, 90, 110) === null);
}

/* ═══ 3. the real API ═══ */
const mem = mkUser('pp_member', { verified: true, points: 100000 }), guest = mkUser('pp_unverified', { points: 5000 });
try {
  mdb.prepare("DELETE FROM liq_mark WHERE sym IN ('BTC','ETH','SOL')").run();
  let r = await api('/api/liquidity/markets');
  check('the markets are public: BTC, ETH, SOL, and a price that has not been read is null', r.status === 200 && r.j.markets.map((m) => m.sym).join() === 'BTC,ETH,SOL' && r.j.markets.every((m) => m.mark === null && m.changePct === null), r.j);
  r = await api('/api/liquidity/book?sym=BTC');
  check('the book is public: its venues (none read on the test server, each saying so), the refusals, a plain note', r.status === 200 && Array.isArray(r.j.cols) && r.j.venues.length === 18 && r.j.venues.every((v) => !v.ok && v.why) && r.j.refused.length >= 2 && /Not advice/.test(r.j.note) && r.j.collecting === false, r.status);
  check('  ...an unknown market is a 400', (await api('/api/liquidity/book?sym=DOGE')).status === 400);
  r = await api('/api/perps/state');
  check('signed out: the state is the markets and the rules, nothing of anyone’s', r.status === 200 && r.j.signedIn === false && r.j.positions === undefined && r.j.rules.levMax === 100 && r.j.rules.fee === 0.0006, r.j && r.j.rules);
  check('  ...and an order is a 401', (await api('/api/perps/open', { method: 'POST', body: { sym: 'BTC', side: 'long', collateral: 100, lev: 2 } })).status === 401);
  setMark('BTC', 50000);
  r = await api('/api/perps/open', { method: 'POST', cookie: guest.cookie, body: { sym: 'BTC', side: 'long', collateral: 100, lev: 2 } });
  check('not a verified Send member: refused (needsProof), and no Send Power moves', r.status === 403 && r.j.needsProof === true && pts(guest.id) === 5000, r.status);
  r = await api('/api/perps/state', { cookie: guest.cookie });
  check('  ...their state says why', r.status === 200 && /verified/i.test(r.j.gate || ''), r.j && r.j.gate);

  // a long, opened, marked, closed
  r = await api('/api/perps/open', { method: 'POST', cookie: mem.cookie, body: { sym: 'BTC', side: 'long', collateral: 1000, lev: 10 } });
  const id1 = r.j && r.j.id;
  check('an order takes the collateral and the open fee at once (1,000 + 6), and waits for the next tick', r.status === 200 && pts(mem.id) === 100000 - 1006 && r.j.positions[0].status === 'pending' && r.j.positions[0].entry === null && r.j.balance === 98994, [r.status, pts(mem.id)]);
  await wait(1200);
  r = await api('/api/perps/state', { cookie: mem.cookie });
  check('  ...a price read BEFORE the order never fills it', r.j.positions[0].status === 'pending');
  setMark('BTC', 50100);
  let s = await until(async () => { const x = await api('/api/perps/state', { cookie: mem.cookie }); return x.j.positions[0].status === 'open' ? x.j : null; });
  check('  ...it fills at the next price, not the one on screen when it was placed', s && s.positions[0].entry === 50100 && Math.abs(s.positions[0].liq - 50100 * (1 - 0.0944)) < 1, s && s.positions[0]);
  r = await api('/api/perps/' + id1 + '/tpsl', { method: 'POST', cookie: mem.cookie, body: { tp: 49000 } });
  check('a take profit under the price of a long is refused', r.status === 400);
  r = await api('/api/perps/' + id1 + '/tpsl', { method: 'POST', cookie: mem.cookie, body: { tp: 60000, sl: 48000 } });
  check('  ...a sound pair is kept', r.status === 200 && r.j.positions[0].tp === 60000 && r.j.positions[0].sl === 48000);
  check('nobody else can touch it', (await api('/api/perps/' + id1 + '/close', { method: 'POST', cookie: guest.cookie, body: {} })).status === 404);
  r = await api('/api/perps/' + id1 + '/close', { method: 'POST', cookie: mem.cookie, body: {} });
  check('a close waits for the next tick too', r.status === 200 && r.j.positions[0].status === 'closing' && pts(mem.id) === 98994);
  await wait(300); setMark('BTC', 51102);
  s = await until(async () => { const x = await api('/api/perps/state', { cookie: mem.cookie }); return x.j.positions.length === 0 ? x.j : null; });
  const h = s && s.history[0];
  check('  ...+2% at 10x: 1,000 + 200 − the close fee 6 − the hourly fee, rounded down → 1,193 back', h && h.status === 'closed' && h.exit === 51102 && h.payout === 1193 && h.net === 187 && pts(mem.id) === 98994 + 1193, h);

  // a 100x short, liquidated
  setMark('ETH', 1500); await wait(50);
  r = await api('/api/perps/open', { method: 'POST', cookie: mem.cookie, body: { sym: 'ETH', side: 'short', collateral: 500, lev: 100 } });
  const b0 = pts(mem.id);
  await wait(300); setMark('ETH', 1500);
  await until(async () => (await api('/api/perps/state', { cookie: mem.cookie })).j.positions[0].status === 'open');
  await wait(300); setMark('ETH', 1509);
  s = await until(async () => { const x = await api('/api/perps/state', { cookie: mem.cookie }); return x.j.positions.length === 0 ? x.j : null; });
  check('a 100x short is liquidated by a 0.6% move against it; what is left comes back, never less than nothing', s && s.history[0].status === 'liquidated' && s.history[0].payout === 169 && pts(mem.id) === b0 + 169, s && s.history[0]);

  // refusals that move nothing
  const b1 = pts(mem.id);
  setMark('BTC', 50000);
  for (const [why, body] of [['over 100x', { sym: 'BTC', side: 'long', collateral: 100, lev: 101 }], ['a fraction of a Send Power', { sym: 'BTC', side: 'long', collateral: 10.5, lev: 2 }], ['more than they have', { sym: 'BTC', side: 'long', collateral: 999999, lev: 2 }], ['an unknown market', { sym: 'DOGE', side: 'long', collateral: 100, lev: 2 }], ['a stop loss above a long', { sym: 'BTC', side: 'long', collateral: 100, lev: 2, sl: 60000 }]]) {
    r = await api('/api/perps/open', { method: 'POST', cookie: mem.cookie, body });
    check('refused, and nothing moves: ' + why, r.status === 400 && pts(mem.id) === b1, r.status);
  }
  mdb.prepare("DELETE FROM liq_mark WHERE sym = 'SOL'").run();
  r = await api('/api/perps/open', { method: 'POST', cookie: mem.cookie, body: { sym: 'SOL', side: 'long', collateral: 100, lev: 2 } });
  check('no fresh price for a market: the order is not taken', r.status === 503 && pts(mem.id) === b1, r.status);
  // a pending order cancelled by its owner gets everything back
  r = await api('/api/perps/open', { method: 'POST', cookie: mem.cookie, body: { sym: 'BTC', side: 'short', collateral: 300, lev: 3 } });
  r = await api('/api/perps/' + r.j.id + '/close', { method: 'POST', cookie: mem.cookie, body: {} });
  check('an order cancelled before it fills returns the collateral and the fee', r.status === 200 && r.j.history[0].status === 'cancelled' && r.j.history[0].net === 0 && pts(mem.id) === b1, r.j && r.j.history[0]);
  // an owner who is no longer verified can still close
  r = await api('/api/perps/open', { method: 'POST', cookie: mem.cookie, body: { sym: 'BTC', side: 'long', collateral: 200, lev: 2 } }); const id3 = r.j.id;
  await wait(300); setMark('BTC', 50000);
  await until(async () => (await api('/api/perps/state', { cookie: mem.cookie })).j.positions[0].status === 'open');
  db.prepare('UPDATE users SET holder_verified_at = NULL WHERE id = ?').run(mem.id);
  r = await api('/api/perps/' + id3 + '/close', { method: 'POST', cookie: mem.cookie, body: {} });
  check('a member who is no longer verified can still close what they hold (and cannot open more)', r.status === 200 && (await api('/api/perps/open', { method: 'POST', cookie: mem.cookie, body: { sym: 'BTC', side: 'long', collateral: 100, lev: 2 } })).status === 403, r.status);
  await wait(300); setMark('BTC', 50000);
  await until(async () => (await api('/api/perps/state', { cookie: mem.cookie })).j.positions.length === 0);
  const ev = db.prepare("SELECT COUNT(*) n, SUM(amount) s, SUM(comp_amount) c FROM points_events WHERE user_id = ? AND kind = 'perps'").get(mem.id);
  check('every move is a Send Power history row of its own kind, they add up to the balance change, and none is a Biggest Sender figure', ev.n >= 8 && ev.s === pts(mem.id) - 100000 && ev.c === 0, ev);
  check('  ...the boot backfill leaves perps rows out of the weekly board too', /kind NOT IN \('commxp','convxp','commact','squadxp','arcade','arcade_free','poker','perps'\)/.test(SRC));

  /* ═══ 4. the pages and the wiring ═══ */
  const page = PUB('paper.html'), mk = PUB('market.html');
  check('/paper has a third tab, ⚡ Perps, with its ticket: side, collateral, a 1.1x to 100x slider, take profit and stop loss', /id="tab-perps"[^>]*data-tab="perps"/.test(page) && /id="pb-perps"/.test(page) && /id="pp-lev"[^>]*min="1\.1"[^>]*max="100"/.test(page) && /data-side="long"/.test(page) && /data-side="short"/.test(page) && /id="pp-tp"/.test(page) && /id="pp-sl"/.test(page));
  check('  ...it says plainly that nothing is traded and that Send Power is not money', /No order is placed anywhere/.test(page) && /no monetary value/.test(page) && /Entertainment only/.test(page));
  check('  ...and it never tells anyone to buy, and names no exchange as a partner', !/\bbuy (?:now|btc|eth|sol|bitcoin)\b|partner|powered by|official/i.test(page.slice(page.indexOf('id="pb-perps"'), page.indexOf('</main>'))));
  check('Market Data has the Liquidity Map, with its three markets and what it is not', /id="mkt-liq"/.test(mk) && /id="mkt-liq-map"/.test(mk) && ['BTC', 'ETH', 'SOL'].every((s) => new RegExp('data-sym="' + s + '"').test(mk)) && /can be pulled/.test(mk) && /Not advice/.test(mk));
  check('a wide positions table scrolls inside its own wrap: the one-column layout cannot grow with it, and its screen-reader labels stay inside', /\.pp \{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(PUB('perps.css')) && /\.pp > \* \{ min-width: 0; \}/.test(PUB('perps.css')) && /\.pp \.pb-tablewrap \{ position: relative; \}/.test(PUB('perps.css')));
  check('the pool-history line is hidden on the Perps tab, and an offline poll is not an uncaught error', /\$\('pb-data'\)\.hidden = name === 'perps'/.test(PUB('bots.js')) && /\.catch\(\(\) => \(\{ ok: false, status: 0, j: null \}\)\)/.test(PUB('perps.js')));
  check('the positions table is rebuilt only when what it lists changes; a price tick rewrites two cells in place, and a refused close gives its button back', /if \(key === rowsKey\) \{/.test(PUB('perps.js')) && /tr\.querySelector\('\.pp-c-mark'\)\.textContent = px\(p\.mark\)/.test(PUB('perps.js')) && /\{ rowsKey = ''; rows\(\); \}/.test(PUB('perps.js')) && /now\.scrollLeft = left/.test(PUB('perps.js')));
  check('the first visitor after an idle spell gets a price at once: a view that starts the watching reads the tickers then, one read at a time', /if \(!was && started && !kicking\) \{ kicking = true; pollMarks\(\)\.catch\(\(\) => \{\}\)\.then\(\(\) => \{ kicking = false; \}\); \}/.test(readFileSync(path.join(ROOT, 'lib/liquidity.js'), 'utf8')));
  check('the column clock is checked every ten seconds, so a map just opened is not left waiting out an idle five minutes', /if \(first \|\| \(colAt && t - colAt >= every - 2000\)\) \{ saveColumns\(\); colAt = t; \}/.test(readFileSync(path.join(ROOT, 'lib/liquidity.js'), 'utf8')));
  check('both pages load the map script and its stylesheet; nothing inline', /src="liqmap\.js"/.test(page) && /src="perps\.js"/.test(page) && /href="perps\.css"/.test(page) && /src="liqmap\.js"/.test(mk) && /src="liqpage\.js"/.test(mk) && /href="perps\.css"/.test(mk));
  check('the server wires both: the routes, the two-second perps tick, the collector only where collectors run, and the account export and deletion', /p\.startsWith\('\/api\/liquidity\/'\)/.test(SRC) && /p\.startsWith\('\/api\/perps\/'\)/.test(SRC) && /PERPS\.tick\(\)/.test(SRC) && /const LIQ_ON = process\.env\.LIQ_COLLECT === '1' \|\| \(MKT_COLLECT_ON && process\.env\.LIQ_COLLECT !== '0'\);\nif \(LIQ_ON\) LIQ\.start\(\);/.test(SRC) && /paperPerps: PERPS\.exportOf\(u\.id\)/.test(SRC) && /PERPS\.forget\(uid\)/.test(SRC));
  { // the map's scales (owner, 2026-12-09: "show the full chart liquidity and make the x and y scales adjustable")
    const lm = PUB('liqmap.js'), lcss = PUB('styles.css');   // the chart's rules are every page's: styles.css section 13
    check('the map offers six windows of time, 15 minutes to the 48 hours the server keeps', /SPANS = \[\['15m', 15, /.test(lm) && /\['48h', 2880, '48 hours'\]\]/.test(lm) && /SPAN_HI = 48 \* HOUR/.test(lm));
    check('  ...and buttons for the price scale: in, out, fit, wide, reset', ['in', 'out', 'fit', 'wide', 'reset'].every((k) => lm.includes('data-y="' + k + '"')));
    const tips = [...lm.matchAll(/data-tip="([^"]*)"/g)].map((x) => x[1]);
    check('  ...every button the map draws says what it does', tips.length >= 7 && tips.every((t) => t.length >= 8), tips);
    check('by default every fine level collected is on screen (the union of the columns shown), and Wide adds the wide band', /let yMode = 'fit'/.test(lm) && /const far = yMode === 'wide' && c\.wb, a = far \? c\.wlo \* c\.step \* wide : c\.lo \* c\.step/.test(lm));
    check('  ...the wide band is drawn only past the fine levels, its dollars spread over the fine levels a row stands for', /if \(a >= fineLo && b <= fineHi\) continue;/.test(lm) && /wideLut\[b\] = enc\(dec\(b\) \/ wide\)/.test(lm));
    check('time is a real scale: a pixel takes the column that covers its moment, and a gap in the collecting stays dark', /colAt\[X\] = t > cs\[k\]\.from && t <= cs\[k\]\.c\.at \? k : -1;/.test(lm));
    check('both scales take a drag, the wheel and a double-click', /scaleDrag\(axY, true\); scaleDrag\(axX, false\);/.test(lm) && /el\.addEventListener\('dblclick', \(\) => \{ if \(isY\) yMode = 'fit'; else tEnd = null; moved\(\); \}\);/.test(lm));
    check('  ...a drag on the chart moves through time, and two fingers stretch it', /span = g\.W\.t1 - g\.W\.t0; setEnd\(g\.W\.t1 - \(dx \/ g\.plotW\) \* span\);/.test(lm) && /if \(ptrs\.size === 2\)/.test(lm));
    check('  ...a drag that hands zoomT its start reads the window from it (the first build read the wrong object: the time went NaN and the map went blank)', /const W = from \? from\.W : layout && layout\.W; if \(!W\) return;/.test(lm));
    check('the page keeps its own scrolling: the wheel over the chart is the map’s only with Ctrl or ⌘, and a finger still scrolls the page', /if \(!\(e\.ctrlKey \|\| e\.metaKey\) \|\| !layout\) return;/.test(lm) && /\.lm-canvas \{[^}]*touch-action: pan-y;/.test(lcss));
    check('  ...the scale strips sit over the labels and take the touch themselves', /\.lm-ax \{ position: absolute; z-index: 1; touch-action: none; \}/.test(lcss) && /\.lm-ax-y \{[^}]*width: 74px; cursor: ns-resize; \}/.test(lcss) && /\.lm-ax-x \{[^}]*height: 26px; cursor: ew-resize; \}/.test(lcss));
    check('a long or an earlier window is read coarser, never more than 720 columns an answer', /const everyFor = \(from\) => Math\.max\(1, Math\.ceil\(\(Date\.now\(\) - from\) \/ MIN \/ 700\)\);/.test(lm) && /'&every=' \+ ev \+ '&limit=720'/.test(lm));
    check('redraws wait on a timer, not an animation frame (a hidden pane gets no frames)', /drawT = setTimeout\(draw, wait\)/.test(lm) && !/requestAnimationFrame/.test(lm));
    check('the map never draws wider than its box, and a phone keeps its width for the map', /const w = Math\.max\(200, Math\.floor\(stage\.clientWidth\)\)/.test(lm) && /const PROFILE = w < 420 \? 26 : BARS;/.test(lm));
    check('the line under the map and the wrapped buttons use the text floor', /\.lm-read \{[^}]*font-size: max\(var\(--text-floor\), 0\.9rem\);/.test(lcss) && /\.lm-ranges \{ display: flex; flex-wrap: wrap; gap: 0\.35rem; \}/.test(lcss));
  }
  for (const f of ['about.html', 'whitepaper.html', 'llms.txt']) check('the docs say it: ' + f, /Liquidity Map/.test(PUB(f)) && /Paper Perps/.test(PUB(f)));
  check('  ...and the README and Sendy', /Liquidity Map/.test(readFileSync(path.join(ROOT, 'README.md'), 'utf8')) && /Paper Perps/.test(readFileSync(path.join(ROOT, 'README.md'), 'utf8')) && /Paper Perps/.test(PUB('sendy.js')) && /Liquidity Map/.test(PUB('sendy.js')));
} finally {
  /* ═══ clean up: everything this suite made ═══ */
  for (const uid of made) {
    for (const t of ['perp_pos', 'points_events', 'sessions']) db.prepare('DELETE FROM ' + t + ' WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  }
  mdb.prepare("DELETE FROM liq_mark WHERE sym IN ('BTC','ETH','SOL')").run();
}
check('the suite leaves nothing behind', db.prepare("SELECT COUNT(*) n FROM users WHERE username LIKE 'pp\\_%' ESCAPE '\\'").get().n === 0 && mdb.prepare('SELECT COUNT(*) n FROM liq_mark').get().n === 0);

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + String(extra).slice(0, 400) + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
