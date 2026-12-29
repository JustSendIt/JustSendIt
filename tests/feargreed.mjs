/* ===== The Send Fear & Greed Index (owner, 2026-12-09: "Create a greed fear index on the market data page") =====
   The six scores and how they are put together, worked by hand; the index against readings this suite makes up, in a database
   of its own in memory; then the real route on the runner's throwaway server (whose collectors are off, so it must say it has
   no reading rather than make one up), the page and the docs. Nothing is written to the runner's database. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, MARKET_DB_PATH, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const FG = require(path.join(ROOT, 'lib', 'feargreed.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-9);
const HOUR = 3600e3, DAY = 24 * HOUR;

/* ---------- 1. the six scores ---------- */
const flat = (n, v) => Array.from({ length: n }, () => v);
{
  const m = (last) => FG.momentum(flat(30, 100).concat([last]));
  check('momentum: level with the 30-day average is 50', m(100).score === 50 && m(100).value === 0);
  check('momentum: 10% over is 75, 20% over is 100, and it stops there', near(m(110).score, 75) && near(m(120).score, 100) && m(150).score === 100);
  check('momentum: 10% under is 25, 20% under is 0, and it stops there', near(m(90).score, 25) && near(m(80).score, 0) && m(40).score === 0);
  check('momentum: the average is of the 30 closes before the last one, not of the last one too', near(FG.momentum(flat(5, 900).concat(flat(30, 100), [110])).score, 75));
  check('momentum: says what it read', m(110).reading === '+10.0% against the 30-day average' && m(90).reading === '-10.0% against the 30-day average');
  check('momentum: fewer than 31 closes is no score, with the count', FG.momentum(flat(30, 100)).score === undefined && /needs 31 daily closes, has 30/.test(FG.momentum(flat(30, 100)).why) && /needs 31/.test(FG.momentum(null).why));
  check('momentum: a close of zero is a hole, not a number', /missing/.test(FG.momentum(flat(30, 0).concat([5])).why));

  // closes that swing by the same amount every day, then a last week that is still, the same, or twice as wild
  const swing = (n, a, start) => { const out = [start || 100]; for (let i = 1; i < n; i++) out.push(out[i - 1] * Math.exp(i % 2 ? a : -a)); return out; };
  const sd = (x) => { const mu = x.reduce((p, q) => p + q, 0) / x.length; return Math.sqrt(x.reduce((p, q) => p + (q - mu) * (q - mu), 0) / (x.length - 1)); };
  const same = swing(91, 0.02).concat([123]), rets = []; for (let i = 1; i < 91; i++) rets.push(Math.log(same[i] / same[i - 1]));
  const vSame = FG.volatility(same), ratio = sd(rets.slice(-7)) / sd(rets.slice(-90));
  check('volatility: a week as wild as the last 90 days is about 50', near(vSame.value, ratio, 1e-9) && near(vSame.score, 100 - 50 * ratio, 1e-9) && vSame.score > 40 && vSame.score < 55, vSame);
  const still = swing(84, 0.02); while (still.length < 91) still.push(still[still.length - 1]); still.push(50);
  check('volatility: a week that did not move is 100', FG.volatility(still).score === 100 && FG.volatility(still).value === 0);
  const base = swing(84, 0.01), wild = base.slice(); for (let i = 84; i < 91; i++) wild.push(wild[i - 1] * Math.exp(i % 2 ? 0.05 : -0.05)); wild.push(1);
  check('volatility: a week far wilder than usual is 0, and stops there', FG.volatility(wild).score === 0 && FG.volatility(wild).value > 2);
  check('volatility: the day being made is left out (its close is not a close yet)', FG.volatility(same.slice(0, -1).concat([5])).score === vSame.score);
  check('volatility: says what it read', /^\d+\.\d\d× the 90-day volatility$/.test(vSame.reading));
  check('volatility: fewer than 92 closes is no score', /needs 92 daily closes, has 91/.test(FG.volatility(flat(91, 100)).why));
  check('volatility: 90 days that never moved cannot be compared against', /90-day volatility is zero/.test(FG.volatility(flat(92, 100)).why));

  check('breadth: half the coins up is 50, none 0, all 100', FG.breadth({ up: 50, down: 40, flat: 10 }).score === 50 && FG.breadth({ up: 0, down: 90, flat: 10 }).score === 0 && FG.breadth({ up: 100, down: 0, flat: 0 }).score === 100);
  check('breadth: coins with no 24-hour change are not counted as down', FG.breadth({ up: 30, down: 10, flat: 0, none: 60, of: 100 }).score === 75 && FG.breadth({ up: 30, down: 10, flat: 0, none: 60, of: 100 }).reading === '30 of 40 coins up over 24 hours');
  check('breadth: fewer than 20 coins is no score', /fewer than 20/.test(FG.breadth({ up: 10, down: 9, flat: 0 }).why) && /fewer than 20/.test(FG.breadth(null).why));

  check('funding: zero is 50, +0.03% is 100, −0.03% is 0, and it stops at both ends', FG.funding([0]).score === 50 && near(FG.funding([0.03]).score, 100) && near(FG.funding([-0.03]).score, 0) && FG.funding([0.2]).score === 100 && FG.funding([-0.2]).score === 0);
  check('funding: the median of the markets read, the missing ones left out', near(FG.funding([0.01, 0.03, -0.02, null]).value, 0.01) && near(FG.funding([0.01, 0.03, -0.02]).score, 50 + (0.01 / 0.03) * 50) && FG.funding([0.01, 0.03, -0.02]).reading === '+0.0100% per 8 hours (median of 3 markets)');
  check('funding: nothing read is no score, never a 0% rate', FG.funding([null, undefined]).score === undefined && /no funding rate/.test(FG.funding([]).why));

  check('positioning: as many long as short is 50; 70% long is 100; 30% long is 0', FG.positioning(1).score === 50 && near(FG.positioning(7 / 3).score, 100, 1e-9) && near(FG.positioning(3 / 7).score, 0, 1e-9) && FG.positioning(9).score === 100);
  check('positioning: 1.5 long for each short is 60% long, 75', near(FG.positioning(1.5).score, 75, 1e-9) && FG.positioning(1.5).reading === '60% of OKX accounts net long');
  check('positioning: no ratio is no score', /has not been read/.test(FG.positioning(null).why) && /has not been read/.test(FG.positioning(0).why));

  check('order books: even is 50; 65% waiting to buy is 100; 35% is 0', FG.books([{ bid: 50, ask: 50 }]).score === 50 && near(FG.books([{ bid: 65, ask: 35 }]).score, 100, 1e-9) && near(FG.books([{ bid: 35, ask: 65 }]).score, 0, 1e-9) && FG.books([{ bid: 99, ask: 1 }]).score === 100);
  check('order books: the dollars of every market read are added before the share is taken', FG.books([{ bid: 10, ask: 30 }, { bid: 40, ask: 20 }, null]).score === 50);
  check('order books: none read is no score', /no order book/.test(FG.books([null]).why) && /no order book/.test(FG.books([{ bid: 0, ask: 0 }]).why));
}

/* ---------- 2. the parts → the index ---------- */
{
  const W = Object.fromEntries(FG.PARTS.map((p) => [p.key, p.weight]));
  const part = (key, score) => ({ key, weight: W[key], score });
  check('six parts whose weights add to 100', FG.PARTS.length === 6 && FG.PARTS.reduce((a, p) => a + p.weight, 0) === 100 && FG.PARTS.map((p) => p.key + p.weight).join() === 'momentum25,volatility20,breadth20,funding15,positioning10,books10');
  check('every part says in words what it reads and where its ends are', FG.PARTS.every((p) => p.what.length > 30 && /is 0/.test(p.ends) && /is 100/.test(p.ends) && /is 50/.test(p.ends)));
  const all = FG.combine([part('momentum', 75), part('volatility', 50), part('breadth', 50), part('funding', 66.7), part('positioning', 75), part('books', 50)]);
  check('the index is the weighted average of the parts: 61.3, Greed', all.score === 61.3 && all.label === 'Greed' && all.weightRead === 100 && all.why === null, all);
  const some = FG.combine([part('momentum', 100), part('volatility', 100), part('breadth', 100), part('funding', null), part('positioning', null), part('books', null)]);
  check('a part that could not be read is left out, never counted as 50', some.score === 100 && some.weightRead === 65);
  const two = FG.combine([part('momentum', 80), part('volatility', 80), part('breadth', null), part('funding', null), part('positioning', null), part('books', null)]);
  check('two parts are not an index: null with the reason, never a guess', two.score === null && two.label === null && /Only 2 of 6 parts/.test(two.why) && /needs three parts holding half the weight/.test(two.why));
  const light = FG.combine([part('funding', 80), part('positioning', 80), part('books', 80), part('momentum', null), part('volatility', null), part('breadth', null)]);
  check('three parts holding under half the weight are not an index either', light.score === null && light.weightRead === 35 && /35 of 100/.test(light.why));
  check('three parts holding 55 of the weight are', FG.combine([part('momentum', 10), part('volatility', 20), part('books', 30), part('breadth', null), part('funding', null), part('positioning', null)]).score === Math.round(((10 * 25 + 20 * 20 + 30 * 10) / 55) * 10) / 10);
  const names = [0, 24, 25, 44, 45, 55, 56, 75, 76, 100].map(FG.labelOf).join('|');
  check('the five names: 0–24, 25–44, 45–55, 56–75, 76–100', names === 'Extreme fear|Extreme fear|Fear|Fear|Neutral|Neutral|Greed|Greed|Extreme greed|Extreme greed' && FG.labelOf(null) === null, names);
  const edge = (s) => FG.combine([part('momentum', s), part('volatility', s), part('breadth', s)]);
  check('the name is the whole number’s, the one the page shows (55.6 is shown as 56: Greed)', edge(55.6).score === 55.6 && edge(55.6).label === 'Greed' && edge(55.4).label === 'Neutral' && edge(24.5).label === 'Fear' && edge(24.4).label === 'Extreme fear');
}

/* ---------- 3. the index, against readings this suite makes up ---------- */
{
  const db = new DatabaseSync(':memory:');
  let T = Date.UTC(2026, 11, 9, 16, 20, 0), on = true, broken = false;
  const asked = [], liqAsked = [];
  const closes = (() => { const out = [100]; for (let i = 1; i < 91; i++) out.push(i % 2 ? 101 : 100); out.push(100.5 * 1.1); return out; })();   // the last 30 settled closes average 100.5; the price now is 10% over
  const fg = FG.createFearGreed({
    db, now: () => T, enabled: () => on,
    dailyCloses: async (coin) => { asked.push(coin); if (broken) throw new Error('down'); return coin === 'SOL' ? { why: 'the venue sent no candles' } : { closes, source: 'Coinbase’s daily candles' }; },
    breadth: () => (broken ? { why: 'the 100 largest coins have not been read' } : { counts: { up: 50, down: 40, flat: 10, none: 0, of: 100 }, at: T - 1000 }),
    liquidity: (c) => { liqAsked.push(c); return broken ? { fundingPct8h: null, longShort: null, depth2: null } : { fundingPct8h: { BTC: 0.01, ETH: 0.03, SOL: -0.02 }[c], longShort: { BTC: 1.5, ETH: 1, SOL: null }[c], depth2: { BTC: { bid: 50, ask: 50 }, ETH: { bid: 65, ask: 35 }, SOL: { bid: 35, ask: 65 } }[c] }; },
  });
  check('the readings are kept in a table of their own', !!db.prepare("SELECT name FROM sqlite_master WHERE name = 'fg_hist'").get());
  const P = (j) => Object.fromEntries(j.parts.map((p) => [p.key, p]));
  const all = await fg.index('ALL'), p = P(all);
  check('the market’s index reads Bitcoin’s closes', asked.join() === 'BTC');
  check('…with funding and order books across BTC, ETH and SOL', liqAsked.includes('BTC') && liqAsked.includes('ETH') && liqAsked.includes('SOL') && near(p.funding.score, 66.7) && p.funding.reading === '+0.0100% per 8 hours (median of 3 markets)' && p.books.score === 50);
  check('…and Bitcoin’s long/short ratio', p.positioning.score === 75);
  check('momentum 75, breadth 50, each with what it read and from where', p.momentum.score === 75 && p.momentum.source === 'Coinbase’s daily candles' && p.breadth.score === 50 && p.breadth.source === 'CoinGecko’s 100 largest coins' && p.volatility.score != null && p.volatility.source === 'Coinbase’s daily candles');
  const want = Math.round((all.parts.reduce((a, x) => a + x.score * x.weight, 0) / 100) * 10) / 10;
  check('the index is the six parts by their weights, with its name', all.score === want && all.label === FG.labelOf(Math.round(want)) && all.weightRead === 100 && all.weightAll === 100 && all.why === null, [all.score, want]);
  check('the answer lists the five names with their ranges', JSON.stringify(all.bands) === JSON.stringify([{ from: 0, to: 24, label: 'Extreme fear' }, { from: 25, to: 44, label: 'Fear' }, { from: 45, to: 55, label: 'Neutral' }, { from: 56, to: 75, label: 'Greed' }, { from: 76, to: 100, label: 'Extreme greed' }]));
  check('it says whose index it is, that it forecasts nothing, and that it is not advice or a reason to buy or sell', /This site’s own index/.test(all.note) && /not the Alternative\.me or CNN index/.test(all.note) && /forecast nothing/.test(all.note) && /not advice, and never a reason to buy or sell/.test(all.note));
  check('nothing kept yet: no history, and it says so with null', all.history.length === 0 && all.historySince === null);

  const eth = await fg.index('ETH'), pe = P(eth);
  check('a coin’s index uses that coin’s own closes, funding, ratio and book', asked.join() === 'BTC,ETH' && pe.funding.score === 100 && pe.funding.reading === '+0.0300% per 8 hours' && pe.positioning.score === 50 && near(pe.books.score, 100, 1e-9) && pe.breadth.score === 50);
  const sol = await fg.index('SOL'), ps = P(sol);
  check('a part that could not be read is listed with why, its score and value null (never 0, never 50)', ps.momentum.score === null && ps.momentum.value === null && ps.momentum.why === 'the venue sent no candles' && ps.volatility.score === null && ps.positioning.score === null && /has not been read/.test(ps.positioning.why));
  check('…and the index is made of the rest, saying how much of the weight it read', sol.weightRead === 45 && sol.score === null && /Only 3 of 6 parts could be read \(45 of 100 of the weight\)/.test(sol.why));
  const n = asked.length; await fg.index('ALL'); await fg.index('nonsense');
  check('a second read within the minute works nothing out again (and an unknown name is the market)', asked.length === n);
  T += 61e3; await fg.index('ALL');
  check('after a minute it is read again', asked.length === n + 1);

  /* one reading an hour */
  await fg.keep();
  const rows = () => db.prepare('SELECT sym, at, score, parts FROM fg_hist ORDER BY sym, at').all();
  const hour = Math.floor(T / HOUR) * HOUR;
  check('one reading an hour is kept for each market that has a score, on the hour', rows().map((r) => r.sym).join() === 'ALL,BTC,ETH' && rows().every((r) => r.at === hour) && rows()[0].score === want);
  check('a market with no score keeps no reading: a missing hour stays missing', !rows().some((r) => r.sym === 'SOL'));
  check('the reading keeps each part’s score beside it', JSON.parse(rows()[0].parts).length === 6 && JSON.parse(rows()[0].parts)[0][0] === 'momentum' && JSON.parse(rows()[0].parts)[0][1] === 75);
  await fg.keep(); T += 20 * 60e3; await fg.keep();
  check('the same hour is not kept twice', rows().length === 3);
  T += 45 * 60e3; await fg.keep();
  check('the next hour is kept', rows().length === 6 && rows()[1].at === hour + HOUR);
  const h = (await fg.index('ALL')).history;
  check('the answer carries the readings, oldest first, and since when', JSON.stringify(h) === JSON.stringify([[hour, want], [hour + HOUR, want]]) && (await fg.index('ALL')).historySince === hour);
  db.prepare('INSERT INTO fg_hist (sym, at, score, parts) VALUES (?,?,?,?)').run('ALL', T - 91 * DAY, 50, '[]');
  T += HOUR; await fg.keep();
  check('readings older than 90 days are deleted', !rows().some((r) => r.at < T - 90 * DAY) && rows().filter((r) => r.sym === 'ALL').length === 3);

  /* nothing readable */
  broken = true; T += 2 * 60e3;
  const none = await fg.index('ALL');
  check('with nothing readable there is no number: null, the reason, and every part saying why', none.score === null && none.label === null && /Only 0 of 6 parts/.test(none.why) && none.parts.every((x) => x.score === null && x.value === null && typeof x.why === 'string' && x.why.length > 5), none.parts.map((x) => x.why));
  const before = rows().length; T += HOUR; await fg.keep();
  check('…and no reading is kept for that hour', rows().length === before);

  /* the route */
  const call = (method, q) => new Promise((done) => { const res = {}; fg.api({ method }, res, '/api/feargreed', new URL('http://x/api/feargreed' + q), (r, code, body) => done({ code, body }), (r, msg, code) => done({ code, body: { error: msg } })); });
  check('GET /api/feargreed: the market by default', (await call('GET', '')).body.sym === 'ALL' && (await call('GET', '?sym=eth')).body.sym === 'ETH');
  check('an unknown market is a 400 that lists the known ones', (await call('GET', '?sym=DOGE')).code === 400 && /ALL, BTC, ETH, SOL/.test((await call('GET', '?sym=DOGE')).body.error));
  check('nothing but GET', (await call('POST', '')).code === 404);
  on = false;
  check('a server whose collectors are off says so in the answer', (T += 61e3, (await fg.index('BTC')).collecting === false));
  fg.stop(); db.close();
}

/* ---------- 4. the real route, on the runner's server (its collectors are off) ---------- */
{
  const get = async (p, method) => { const r = await fetch(BASE + p, { method: method || 'GET', headers: { Origin: BASE, Cookie: 'jsi_age=18', 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined }); const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {} return { status: r.status, j, text }; };
  const a = await get('/api/feargreed');
  check('GET /api/feargreed answers without signing in', a.status === 200 && a.j.sym === 'ALL' && a.j.parts.length === 6 && a.j.bands.length === 5 && a.j.weightAll === 100, a.text.slice(0, 200));
  check('with nothing collected it has no number and says why: it does not make one up', a.j.score === null && a.j.label === null && typeof a.j.why === 'string' && a.j.parts.every((p) => p.score === null && p.value === null && p.why) && a.j.collecting === false, [a.j.score, a.j.why]);
  check('each market has its own', (await get('/api/feargreed?sym=ETH')).j.sym === 'ETH' && (await get('/api/feargreed?sym=sol')).j.sym === 'SOL');
  check('an unknown market is a 400', (await get('/api/feargreed?sym=DOGE')).status === 400);
  check('nothing but GET', (await get('/api/feargreed', 'POST')).status !== 200);
  const db = new DatabaseSync(MARKET_DB_PATH); db.exec('PRAGMA busy_timeout = 5000');   // market data's own file
  check('the suite leaves nothing behind', db.prepare('SELECT COUNT(*) n FROM fg_hist').get().n === 0);
  db.close();
}

/* ---------- 5. the wiring, the page and the docs ---------- */
{
  check('the server gives the index what the collectors already hold, and keeps readings only where they run', /createFearGreed\(\{\s*db: mdb, now, keepAll: MARKET_KEEP_ALL, log: [^\n]*enabled: \(\) => LIQ_ON,/.test(SRC) && /LIVE\.candles\(v, sym, '1d'\)/.test(SRC) && /MKT\.movers\(\)\.body/.test(SRC) && /LIQ\.view\(sym, now\(\), 1\)/.test(SRC) && /FG\.start\(\);/.test(SRC));
  check('an order book over 30 minutes old is not read as the book now', /fresh = v\.depth && now\(\) - v\.depth\.at < 30 \* 60e3/.test(SRC) && /depth2: fresh \? v\.depth\['2'\] : null/.test(SRC));
  check('its route is a public GET', /if \(p === '\/api\/feargreed'\) return FG\.api\(req, res, p, url, send, bad\);/.test(SRC));
  const LIB = readFileSync(path.join(ROOT, 'lib', 'feargreed.js'), 'utf8');
  check('the index asks no new source for anything', !/fetch\(|https?:\/\//.test(LIB));
  const PG = PUB('fgpage.js'), HTML = PUB('market.html'), MD = PUB('mktdash.js'), CSS = PUB('mktdash.css');
  check('the page reads the index from this site, once a minute at most, and not while hidden', /fetch\('\/api\/feargreed\?sym=' \+ sym/.test(PG) && /t - m\.at < 55e3/.test(PG) && /if \(!document\.hidden\) load\(\);/.test(PG));
  check('the page shows the whole number, coloured and named by it', /String\(Math\.round\(s\)\)/.test(PG) && /const s = Math\.round\(x\); return s < 25 \? 0 : s < 45 \? 1 : s < 56 \? 2 : s < 76 \? 3 : 4;/.test(PG));
  check('a part that was not read is drawn as left out with its reason, with no marker on its bar', /'Left out: ' \+ \(p\.why \|\| 'not read'\)/.test(PG) && /p\.score == null \? '' : '<i style="left:'/.test(PG));
  check('with no score the page shows a dash and the reason, never a number', /s == null \? '—' : String/.test(PG) && /s == null \? 'No reading' : j\.label/.test(PG) && /s == null \? j\.why \|\| ''/.test(PG));
  check('the history is drawn only from kept readings, and says nothing is back-filled', /nothing is back-filled/.test(PG) && /the last 90 days/.test(PG));
  check('Market Data has the index as a view of its own, with whose index it is in one line', /id="md-tab-fg"[^>]*data-view="fg"[^>]*data-tip="Shows the Send Fear and Greed Index, 0 to 100"/.test(HTML) && /<h2 class="md-h" id="mkt-fg">🌡️ Send Fear &amp; Greed Index<\/h2>/.test(HTML) && /This site’s own index, not Alternative\.me’s or CNN’s\. Not advice\./.test(HTML));
  check('the chart view carries the coin’s index as a chip that opens the view', /id="md-fg-chip" data-tip="Opens the Send Fear &amp; Greed Index"/.test(MD) && /FearGreed\.chip\(box\.querySelector\('\.md-fg-now'\), sym\)/.test(MD) && /closest\('#md-fg-chip'\)\) setView\('fg', \{ user: true \}\)/.test(MD));
  check('the index’s view is read only while it shows', /if \(v === 'fg'\) \{[^\n]*FearGreed\.mount\(host, \{ sym: 'ALL' \}\)[^\n]*else if \(fg\) \{ fg\.stop\(\); fg = null;/.test(MD));
  check('nothing on the page tells anyone to buy', !/\bbuy now\b|\btime to buy\b|\bbuy the dip\b|\bbuy signal\b|\bsell signal\b/i.test(PG + HTML + MD + LIB));
  const ABOUT = PUB('about.html'), WP = PUB('whitepaper.html'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8'), LLMS = PUB('llms.txt'), SENDY = PUB('sendy.js');
  check('About, the White Paper, the README, llms.txt and Sendy all tell of the index and the live chart', [ABOUT, WP, README, LLMS, SENDY].every((d) => /Fear (&amp;|&) Greed Index/.test(d) && /live chart/.test(d)));
  check('…each saying whose index it is', [ABOUT, WP, README, LLMS, SENDY].every((d) => /not (the )?Alternative\.me/.test(d.replace(/\\'/g, "'"))));
  check('the White Paper and the README give every weight and both ends of every part', [WP, README].every((d) => ['Momentum', 'Volatility', 'Breadth', 'Funding', 'Positioning', 'Order books'].every((n) => d.includes(n)) && /three parts holding at least half the weight/.test(d) && /never counted as 50/.test(d) && /56(–|&ndash;)75/.test(d)) && FG.PARTS.every((p) => new RegExp(p.name + '[^\\n]{0,30}' + p.weight).test(README)));
  check('the docs promise no speed and call nothing the fastest in the site’s own voice', /no speed is promised/i.test(WP) && /No speed is promised/.test(README) && !/fastest/i.test(ABOUT + WP + LLMS + SENDY));
  check('the dial and the bars have their styles', /\.fg-dial \{/.test(CSS) && /\.fg-score \{/.test(CSS) && /\.fg-part/.test(CSS));
}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + String(extra).slice(0, 400) + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
