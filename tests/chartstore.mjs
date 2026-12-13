/* ===== The chart store, the keeper, charts answered from memory, and the chart dragged ahead of now (owner, 2026-12-11:
   "Allow user to move towards future times of the chart … make sure everything is being cached … in a streamlined way that
   stores all data about charts in the background. Also speed everything up so its even faster than it is now at showing
   charts and audit the speed of the rest of the app") =====
   lib/chartstore.js on a database in memory, lib/livechart.js with a stand-in for the venues and a clock of its own,
   lib/perfwatch.js on a profile written by hand, then the page's code, the words and the real routes on the runner's
   throwaway server. Nothing leaves the machine. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH } from './_paths.mjs';

const require = createRequire(import.meta.url);
const CS = require(path.join(ROOT, 'lib', 'chartstore.js'));
const LC = require(path.join(ROOT, 'lib', 'livechart.js'));
const PW = require(path.join(ROOT, 'lib', 'perfwatch.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const SEC = 1000, MIN = 60e3, DAY = 86400e3, UA = 'JustSendIt/1.0 (+https://sendrh.com)';
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
class FakeWS { constructor() { this.h = {}; FakeWS.all.push(this); } addEventListener(ev, fn) { (this.h[ev] = this.h[ev] || []).push(fn); } send() {} close() {} fire(ev, d) { for (const fn of this.h[ev] || []) fn(d || {}); } }
FakeWS.all = [];

try {
  /* ═══ 1. the store ═══ */
  {
    let T = Date.UTC(2026, 11, 11, 16, 0, 30);
    const db = new DatabaseSync(':memory:'), st = CS.createChartStore({ db, now: () => T });
    const m0 = Math.floor(T / MIN) * MIN, c = (i, px) => [m0 - i * MIN, px, px + 2, px - 2, px + 1, 5];
    const n1 = st.put('kraken:ETH', '1m', [c(3, 100), c(2, 101), c(1, 102), c(0, 103)]);
    check('a settled candle is kept; the one still being made is not', n1 === 3 && st.tail('kraken:ETH', '1m', 10).length === 3 && st.newestOf('kraken:ETH', '1m') === m0 - MIN, n1);
    check('  ...kept oldest first, as [time, open, high, low, close, size]', JSON.stringify(st.tail('kraken:ETH', '1m', 2)) === JSON.stringify([c(2, 101), c(1, 102)]));
    T += MIN;
    const n2 = st.put('kraken:ETH', '1m', [c(3, 999), c(2, 201), c(1, 202), c(0, 203), [m0 + MIN, 1, 2, 1, 2, 1]]);
    const rows = st.tail('kraken:ETH', '1m', 10);
    check('a later read writes what is new and the two newest kept again (a venue can still correct them), and nothing older', n2 === 3 && rows.length === 4 && rows[0][1] === 100 && rows[1][1] === 201 && rows[2][1] === 202 && rows[3][1] === 203, rows.map((r) => r[1]));
    check('a row that is not a candle is never kept (a price of zero, a high under the low, a missing figure)', st.put('x:ETH', '1m', [[m0 - 5 * MIN, 0, 1, 1, 1, 1], [m0 - 4 * MIN, 5, 4, 6, 5, 1], [m0 - 3 * MIN, 5, 6, 4, null, 1]]) === 0 && st.tail('x:ETH', '1m', 5).length === 0);
    check('  ...and a width the store does not keep is refused (1s and 5s stay in memory)', st.put('kraken:ETH', '1s', [[m0 - 5 * SEC, 1, 1, 1, 1, 1]]) === 0 && !('1s' in CS.KEEP) && !('5s' in CS.KEEP));
    check('a stretch of time is read back oldest first, its end left out', JSON.stringify(st.range('kraken:ETH', '1m', m0 - 2 * MIN, m0, 10).map((r) => r[0])) === JSON.stringify([m0 - 2 * MIN, m0 - MIN]));
    st.put('kraken:ETH', '1h', [[T - 800 * DAY, 9, 9, 9, 9, 1], [T - 3 * 3600e3, 9, 9, 9, 9, 1]]);
    st.put('kraken:ETH', '1d', [[T - 3000 * DAY, 9, 9, 9, 9, 1]]);
    T += 8 * DAY;
    const gone = st.prune();
    check('each width has a keep (1m 7 days, 5m 30, 15m 90, 1h two years; days are kept) and older rows are let go', CS.KEEP['1m'] === 7 * DAY && CS.KEEP['5m'] === 30 * DAY && CS.KEEP['15m'] === 90 * DAY && CS.KEEP['1h'] === 730 * DAY && CS.KEEP['1d'] === null && gone === 5 && st.tail('kraken:ETH', '1m', 9).length === 0 && st.tail('kraken:ETH', '1h', 9).length === 1 && st.tail('kraken:ETH', '1d', 9).length === 1, gone);
    const s = st.stats();
    check('what is kept is counted a series and width, for the admin page', s.length === 2 && s.every((r) => r.series === 'kraken:ETH' && r.n === 1 && r.first === r.last));
    const cols = db.prepare("SELECT name FROM pragma_table_info('chart_candles')").all().map((r) => r.name).join();
    check('the table holds a series, a width, a time and a candle: nothing about who looked', cols === 'series,tf,t,o,h,l,c,v', cols);
  }

  /* ═══ 2. the live chart with a store: kept, answered from memory, answered from the store after a restart ═══ */
  {
    let T = Date.UTC(2026, 11, 11, 16, 0, 30); const m0 = Math.floor(T / MIN) * MIN;
    const db = new DatabaseSync(':memory:'), st = CS.createChartStore({ db, now: () => T });
    const asked = []; let hold = null, down = new Set();
    // each venue answers with the newest `n` 1m candles up to the clock (Coinbase newest first, in seconds, as it does)
    const mk = (n, px, ms) => { const out = []; const end = Math.floor(T / ms) * ms; for (let i = n - 1; i >= 0; i--) out.push([end - i * ms, px, px + 2, px - 2, px + 1, 10]); return out; };
    const answers = {
      'api.exchange.coinbase.com': (u) => ({ ok: true, data: mk(40, 100, Number(u.searchParams.get('granularity')) * 1000).map((c) => [c[0] / 1000, c[3], c[2], c[1], c[4], c[5]]).reverse() }),
      'api.kraken.com': (u) => ({ ok: true, data: { result: { XETHZUSD: mk(60, 102, Number(u.searchParams.get('interval')) * MIN).map((c) => [c[0] / 1000, String(c[1]), String(c[2]), String(c[3]), String(c[4]), '0', String(c[5]), 1]), last: 0 } } }),
      'api.hyperliquid.xyz': (u, o) => ({ ok: true, data: mk(60, 104, LC.TF_MS[o.body.req.interval]).map((c) => ({ t: c[0], o: String(c[1]), h: String(c[2]), l: String(c[3]), c: String(c[4]), v: String(c[5]) })) }),
    };
    const fetchJson = async (url, o) => { const u = new URL(url), host = u.hostname; asked.push(host); if (hold) await hold; return down.has(host) ? { ok: false, status: 0, data: null, reason: 'refused by the venue' } : answers[host](u, o); };
    const make = (extra) => LC.createLiveChart(Object.assign({ now: () => T, WebSocket: FakeWS, userAgent: UA, enabled: () => true, send: (res, code, body) => { res.code = code; res.body = body; }, bad: (res, msg, code) => { res.code = code; res.body = { error: msg }; }, fetchJson, store: st }, extra || {}));
    let lc = make();
    const k1 = await lc.candles('kraken', 'ETH', '1m');
    check('a venue’s candles read for a chart are kept: the settled ones, under the venue’s own name', k1.candles.length === 60 && !k1.settling && st.tail('kraken:ETH', '1m', 100).length === 59 && st.tail('kraken:ETH', '1m', 1)[0][0] === m0 - MIN);
    const a1 = await lc.candles('all', 'ETH', '1m');
    const keptAll = st.tail('all:ETH', '1m', 100);
    check('the average’s settled candles are kept too, as the site worked them out', a1.candles.length === 60 && keptAll.length === 59 && Math.abs(keptAll[58][1] - 102) < 1e-9 && asked.length === 3, [keptAll.length, asked.length]);
    check('  ...sent with ten figures, not sixteen', LC.KEEP_LAG === 4 * SEC && a1.candles.every((c) => c.slice(1).every((x) => String(x).replace(/[-.]/g, '').replace(/^0+/, '').length <= 10)));
    const n0 = asked.length; await lc.candles('all', 'ETH', '1m'); await lc.candles('kraken', 'ETH', '1m');
    check('a read within twenty seconds asks no venue again', asked.length === n0);

    // older than twenty seconds, the same candle: answered at once from what is held, the venue read again behind it
    T += 25 * SEC; let release; hold = new Promise((ok) => { release = ok; });
    const t0 = Date.now(), k2 = await Promise.race([lc.candles('kraken', 'ETH', '1m'), wait(300).then(() => 'waited')]);
    check('a read a little older is answered at once from what is held, marked as settling, while the venue is read again', k2 !== 'waited' && k2.settling === true && k2.candles.length === 60 && asked.length === n0 + 1 && Date.now() - t0 < 250, k2 === 'waited' ? k2 : k2.settling);
    const a2 = await Promise.race([lc.candles('all', 'ETH', '1m'), wait(300).then(() => 'waited')]);
    check('  ...the average the same way, and one read a venue is shared by everyone waiting', a2 !== 'waited' && a2.settling === true && asked.length === n0 + 3);
    release(); hold = null; await wait(10);
    const k3 = await lc.candles('kraken', 'ETH', '1m');
    check('  ...and the next read is the venue’s fresh answer, no longer settling', !k3.settling && asked.length === n0 + 3);

    // the venue's feed up since before the read: every trade since is in the server's own ring, so it is exact with no new read
    T = m0 + 5 * MIN + 2 * SEC; await lc.candles('coinbase', 'ETH', '1m'); const n1 = asked.length; lc.start();
    for (const ws of FakeWS.all) ws.fire('open');
    T += 15 * SEC; lc._take('coinbase', 'ETH', 150, 2, T);
    T += 15 * SEC; const c2 = await lc.candles('coinbase', 'ETH', '1m');
    check('with the venue’s feed up since before the read, an older read is still exact (the trades heard are folded in) and asks nothing', asked.length === n1 && !c2.settling && c2.candles[c2.candles.length - 1][4] === 150, [asked.length - n1, c2.settling]);
    lc.stop();

    // two candles on: too far behind to answer from, so the venue is waited for
    T += 3 * MIN; const n2 = asked.length, k4 = await lc.candles('kraken', 'ETH', '1m');
    check('more than one candle behind, nothing held is answered: the venue is read first', asked.length === n2 + 1 && !k4.settling && k4.candles[k4.candles.length - 1][0] === Math.floor(T / MIN) * MIN);

    // a restart: memory is empty, the store stands in at once
    for (let i = 0; i < 2; i++) await lc.candles('all', 'ETH', '1m');
    lc = make(); const n3 = asked.length; let rel2; hold = new Promise((ok) => { rel2 = ok; });
    const r1 = await Promise.race([lc.candles('kraken', 'ETH', '1m'), wait(300).then(() => 'waited')]);
    check('after a restart a chart is answered from the store at once, marked as settling, with the venue read behind it', r1 !== 'waited' && r1.settling === true && r1.candles.length >= 59 && asked.length === n3 + 1, r1 === 'waited' ? r1 : [r1.candles.length, asked.length - n3]);
    rel2(); hold = null; await wait(10);
    const r2 = await lc.candles('kraken', 'ETH', '1m');
    check('  ...and what was held runs on behind the venue’s answer: more candles than one answer holds', !r2.settling && r2.candles.length > 60, r2.candles.length);
    T += 10 * MIN; lc = make(); const n4 = asked.length;
    const r3 = await lc.candles('kraken', 'ETH', '1m');
    check('a store that is too far behind is not answered from: the venue is read first, and its answer stands alone across the hole', asked.length === n4 + 1 && !r3.settling && r3.candles.length === 60, [r3.settling, r3.candles.length]);
    check('two lists of one series join oldest first, the later answer winning where both have a candle', JSON.stringify(LC.joinCandles([[1, 'a'], [2, 'a'], [3, 'a']], [[3, 'b'], [4, 'b']])) === JSON.stringify([[1, 'a'], [2, 'a'], [3, 'b'], [4, 'b']]) && LC.joinCandles([], [[1]]).length === 1 && LC.joinCandles([[1]], []).length === 1);

    /* the keeper */
    T = Date.UTC(2026, 11, 12, 9, 0, 10); asked.length = 0; let told = null;
    const st2 = CS.createChartStore({ db: new DatabaseSync(':memory:'), now: () => T });
    let on = true; lc = make({ store: st2, enabled: () => on, onKept: (list) => { told = list; } });
    const first = await lc.keep();
    check('the keeper reads every venue’s candles of 1m and wider once: 3 venues, 3 coins, 5 widths', first === 45 && asked.length === 45 && asked.filter((h) => h === 'api.kraken.com').length === 15, first);
    check('  ...keeps each venue’s and the average’s, and says which charts it touched', told && told.length === 15 && told.includes('ETH:1h') && st2.tail('all:ETH', '1m', 5).length === 5 && st2.tail('coinbase:ETH', '1m', 5).length === 5 && st2.stats().length === 60, told && told.length);
    check('  ...1s and 5s are never asked of a venue or kept', !st2.stats().some((r) => r.tf === '1s' || r.tf === '5s'));
    told = null; const again = await lc.keep();
    check('nothing is read again until a candle has closed', again === 0 && asked.length === 45 && told === null);
    T = Date.UTC(2026, 11, 12, 9, 1, 2); const early = await lc.keep();
    T = Date.UTC(2026, 11, 12, 9, 1, 5); const due = await lc.keep();
    check('a candle is read a few seconds after it closes, not the instant it does: the 1m ones, 9 reads', early === 0 && due === 9 && asked.length === 54, [early, due]);
    T += 5 * MIN + SEC; const wide = await lc.keep();
    check('no width goes unread longer than five minutes, so the candle being made stays close to now', LC.KEEP_MAX === 5 * MIN && wide === 45, wide);
    const n5 = asked.length; const c5 = await lc.candles('all', 'BTC', '1h');
    check('a chart opened after the keeper has read is answered from memory: no venue is asked', asked.length === n5 && c5.candles.length === 60 && !c5.settling);
    down.add('api.kraken.com'); T += MIN; const a = asked.length; await lc.keep(); const k1n = asked.length - a;
    T += 10 * SEC; const b = asked.length; await lc.keep();
    check('a venue that does not answer is asked once and then left alone (30 s, then longer, to 10 minutes at most)', k1n === 7 && asked.slice(a).filter((h) => h === 'api.kraken.com').length === 1 && asked.length === b && lc._fails.get('kraken').n === 1, [k1n, asked.length - b]);
    T += 31 * SEC; await lc.keep(); T += 61 * SEC; await lc.keep();
    check('  ...the wait doubling each time it fails', lc._fails.get('kraken').n === 3 && lc._fails.get('kraken').until - T === 2 * MIN, lc._fails.get('kraken'));
    down.clear(); T += 2 * MIN + SEC; await lc.keep();
    check('  ...and it is back in step once it answers', !lc._fails.has('kraken'));
    on = false; const offN = asked.length; const off = await lc.keep();
    check('where the collectors are off the keeper does nothing', off === 0 && asked.length === offN);
    const bare = LC.createLiveChart({ now: () => T, WebSocket: FakeWS, userAgent: UA, enabled: () => true, send: () => {}, bad: () => {}, fetchJson });
    const bc = await bare.candles('kraken', 'ETH', '1m');
    check('with no store given nothing is kept and a chart still reads', bc.candles.length === 60);
  }

  /* ═══ 3. the speed watch: a profile summed up ═══ */
  {
    const f = (id, name, url, line, children) => ({ id, callFrame: { functionName: name, url: url || '', lineNumber: line || 0 }, children: children || [] });
    const profile = { nodes: [f(1, '(root)', '', 0, [2, 3, 6]), f(2, '(idle)'), f(3, 'sweep', 'file:///srv/app/server.js', 99, [4]), f(4, 'prune', 'file:///srv/app/lib/marketdata.js', 1765, [5]), f(5, 'run', '', 0), f(6, 'send', 'file:///srv/app/server.js', 13100)],
      samples: [2, 2, 5, 5, 5, 5, 2, 6, 2], timeDeltas: [100e3, 100e3, 300e3, 300e3, 300e3, 300e3, 100e3, 50e3, 100e3] };
    const s = PW.sumProfile(profile);
    check('a profile is summed up as busy time and the call sites that used it: a database call counts for the site’s own function that made it', s.ms === 1650 && s.busyMs === 1250 && s.top[0].ms === 1200 && s.top[0].site === 'prune marketdata.js:1766 ← sweep server.js:100' && s.top[1].site === 'send server.js:13101', s.top);
    check('  ...and each stretch the thread was busy without a break is a hold, with when it began and what was running', s.runs.length === 1 && s.runs[0].ms === 1200 && s.runs[0].atS === 0.2 && s.runs[0].sites[0].site === s.top[0].site, s.runs);
    const w = PW.createPerfWatch({ now: () => Date.now(), profile: false }), v = w.view(); w.stop();
    check('the watch answers with its holds and says when no profile was run', Array.isArray(v.holds) && v.boot === null && /not run/.test(v.bootWhy) && v.holdMs === PW.HOLD_MS && PW.BOOT_MS === 180e3);
    const PWS = readFileSync(path.join(ROOT, 'lib', 'perfwatch.js'), 'utf8');
    check('it records times and this site’s own function names only: no request, address, cookie or header is read', !/req\b|headers|cookie|clientIp|remoteAddress/.test(PWS.replace(/\/\*[\s\S]*?\*\//g, '')) && /new inspector\.Session\(\)/.test(PWS) && !/inspector\.open/.test(PWS));
  }

  /* ═══ 4. the page ═══ */
  {
    const FC = PUB('fastchart.js'), WARM = PUB('chartwarm.js'), MK = PUB('market.html'), LIVE = readFileSync(path.join(ROOT, 'lib', 'livechart.js'), 'utf8');
    check('the chart can be dragged ahead of now until the whole screen is time to come: a blank chart (owner, 2026-12-11: “move the chart over the right further into the future just showing a blank chart”)', /const AHEAD = 1;/.test(FC) && /function reach\(\) \{ let far = edge\(\) \+ span \* AHEAD;/.test(FC) && /t = clamp\(t, Math\.min\(e, first \+ span \* 0\.2\), reach\(\)\);/.test(FC) && /else \{ tEnd = t; ahead = t > e; \}/.test(FC));
    check('  ...with no candle on screen it still draws: the scale holds on the newest stretch of the price', /let fit = seen;/.test(FC) && /if \(ahead && cs\.length\) \{ const from = edge\(\) - span \* 0\.3; if \(from < W\.t0\) \{ fit = \[\]; for \(const c of cs\) if \(c\[0\] \+ m > from && c\[0\] < W\.t1\) fit\.push\(c\); \} \}/.test(FC));
    check('  ...a dashed line says where now is, the label says later, and Reset or a double-click goes back to now', /ctx\.fillText\('now', nx, yn\)/.test(FC) && /ahead \? 'later · Reset for now' : 'earlier · Reset for now'/.test(FC) && /tEnd = null; ahead = false; yMode = 'fit'; moved1 = false;/.test(FC) && /b\.dataset\.act === 'reset'\) \{ home\(\); moved\(\); \}/.test(FC) && /else \{ tEnd = null; ahead = false; \} moved\(\);/.test(FC));
    check('  ...the chart follows the price again once now has caught up, and keeps drawing meanwhile', /if \(ahead && e >= tEnd\) \{ tEnd = null; ahead = false; \}/.test(FC) && /if \(tEnd == null \|\| ahead\) drawSoon\(\);/.test(FC));
    check('the first read begins in the page’s head, before the page’s styles and its other scripts', MK.indexOf('src="chartwarm.js"') > 0 && MK.indexOf('src="chartwarm.js"') < MK.indexOf('href="styles.css"') && MK.indexOf('src="chartwarm.js"') < MK.indexOf('src="fastchart.js"') && /window\.__fcWarm = \{ key: sym \+ '\|' \+ venue \+ '\|' \+ tf/.test(WARM));
    check('  ...only when the page opens on the chart, for the venue and width this browser last chose', /if \(\(v && v !== 'chart'\) \|\| q\.get\('tab'\)/.test(WARM) && /localStorage\.getItem\('md-chart'\)/.test(WARM) && /p\.v === 2/.test(WARM));
    check('  ...and the chart takes that answer once, if it is this chart’s and still fresh', /const takeWarm = \(key\) => \{ const w = window\.__fcWarm; if \(!w \|\| w\.key !== key \|\| Date\.now\(\) - w\.at > 5000\) return null; window\.__fcWarm = null; return w\.p; \};/.test(FC) && /j = await \(takeWarm\(key\) \|\| fetch\(/.test(FC));
    check('the live feed opens beside the read, not after it, and trades heard meanwhile are folded onto the answer', /listen\(mine\);   \/\/ the live feed opens beside the read, not after it/.test(FC) && /if \(pend\) into\(pend, at, price, size\);/.test(FC) && /const late = heardNow\.filter\(/.test(FC) && !/if \(!quiet && state !== 'down'\) listen\(mine\);/.test(FC));
    check('  ...until the candles are read a trade only moves the price, so the chart never opens on one candle', /if \(got\) into\(cs, at, price, size\);/.test(FC) && /\(state === 'loading' \|\| \(!got && state === 'live'\)\) \? 'Reading the chart…'/.test(FC));
    check('a chart read a moment ago is drawn at once and replaced by the fresh answer', /const SEEN = new Map\(\), SEEN_MS = 2 \* MIN;/.test(FC) && /const c = SEEN\.get\(key\); if \(c && Date\.now\(\) - c\.at < SEEN_MS && c\.candles\.length\)/.test(FC) && /if \(SEEN\.size > 24\) SEEN\.delete\(SEEN\.keys\(\)\.next\(\)\.value\);/.test(FC));
    check('an answer marked settling is asked for once more, quietly', /if \(j\.settling && !quiet\) setTimeout\(\(\) => \{ if \(mine === gen && !dead\) load\(true\); \}, 1500\);/.test(FC));
    check('the server only keeps the keeper going where the live chart runs, and never under test', /const CHART_KEEP_ON = LIVE_ON && process\.env\.CHART_KEEP !== '0' && process\.env\.NODE_ENV !== 'test';/.test(SRC) && /if \(CHART_KEEP_ON\) \{\n  setInterval\(\(\) => \{ LIVE\.keep\(\)\.catch\(\(\) => \{\}\); \}, 5e3\)\.unref\(\);/.test(SRC) && /store: CHARTS, onKept:/.test(SRC));
    check('the collector’s notes say what is kept and that no trade is', /The trades heard are never written to\s+the database\. The settled candles of 1m and wider are/.test(LIVE));
    const said = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    check('nothing here calls the charts the fastest, and nothing tells anyone to buy', !/fastest/i.test(said(FC) + said(WARM)) && !/\bbuy\b/i.test(said(WARM)));
  }

  /* ═══ 5. the real routes, and the words ═══ */
  {
    const r = await fetch(BASE + '/api/live/candles?sym=ETH&venue=all&tf=1m'), j = await r.json();
    check('the chart route still answers on the test server (no venue is reachable there: no candles, and why)', r.status === 200 && Array.isArray(j.candles) && j.venue === 'all' && (j.candles.length > 0 || typeof j.why === 'string'), j.why);
    const g = await fetch(BASE + '/api/admin/perf'), gs = await fetch(BASE + '/adminperf.js');
    check('the speed watch and its script are the admin’s alone: anyone else gets a 404', g.status === 404 && gs.status === 404, [g.status, gs.status]);
    // the admin (user 987654 on the runner's server): a row made for this check and taken away after it
    const adb = new DatabaseSync(DB_PATH); adb.exec('PRAGMA busy_timeout = 5000');
    const name = '__cs_admin__', raw = 'tok_' + name + '_' + randomBytes(8).toString('hex'), ck = { Cookie: 'sid=' + raw + '; jsi_age=18' };
    try {
      adb.prepare('DELETE FROM users WHERE username = ?').run(name);
      adb.prepare('INSERT INTO users (id, username, created_at, avatar, holder_verified_at, holder_state, auto_named) VALUES (?,?,?,?,?,?,0)').run(987654, name, Date.now(), '🧪', Date.now(), 'ok');
      adb.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(raw).digest('hex'), 987654, Date.now(), Date.now() + 864e5);
      const ar = await fetch(BASE + '/api/admin/perf', { headers: ck }), aj = await ar.json(), as = await fetch(BASE + '/adminperf.js', { headers: ck });
      check('the admin gets the holds, what the charts keep and the lean’s gate, kept by nobody (no-store)', ar.status === 200 && Array.isArray(aj.holds) && Array.isArray(aj.charts) && aj.keeper === false && aj.lean.gate.ready === false && aj.lean.gate.need === 30 && aj.lean.models.length === 15 && aj.lean.models.every((m) => m.made === false) && /no-store/.test(ar.headers.get('cache-control') || ''), [ar.status, ar.headers.get('cache-control')]);
      check('  ...and the script, the same way', as.status === 200 && /\/api\/admin\/perf/.test(await as.text()) && /private/.test(as.headers.get('cache-control') || '') && /no-store/.test(as.headers.get('cache-control') || ''));
    } finally {
      try { adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(987654); adb.prepare('DELETE FROM users WHERE id = ?').run(987654); } catch { /* nothing to take away */ }
      adb.close();
    }
    const A = PUB('admin.html'), AP = PUB('adminperf.js');
    check('the admin page has the Speed and charts section, hidden until the admin is known, its button described', /<section class="card adm-ov adm-perf" id="adm-perf" hidden aria-labelledby="adm-perf-h">/.test(A) && /id="adm-perf-refresh" type="button" data-tip="[^"]{8,}"/.test(A) && A.indexOf('src="auth.js"') < A.indexOf('src="adminperf.js"') && /fetch\('\/api\/admin\/perf'/.test(AP));
    const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8'), WP = PUB('whitepaper.html'), AB = PUB('about.html'), LL = PUB('llms.txt'), SY = PUB('sendy.js');
    check('what the first profile found is fixed in the code: the key rotation rests between backup copies (twice a copy’s time) and still checks each one', /const KEY_REST_FROM_MS = 50, KEY_REST_MAX_MS = 5000;/.test(SRC) && /const took = Date\.now\(\) - tf;\n\s+await new Promise\(\(res\) => \(took >= KEY_REST_FROM_MS \? setTimeout\(res, Math\.min\(KEY_REST_MAX_MS, took \* 2\)\) : setImmediate\(res\)\)\);/.test(SRC) && /for \(const f of files\) \{\n\s+const tf = Date\.now\(\);\n\s+const r = KEYLIB\.rekeyFile\(f, KEYS,/.test(SRC) && /KEY_REST_MAX_MS/.test(README));
    check('the README says what is kept, for how long, and how a chart is answered', /chart_candles/.test(README) && /lib\/chartstore\.js/.test(README) && /keeper/.test(README) && /settling/.test(README) && /7 days/.test(README) && /lib\/perfwatch\.js/.test(README) && /chartwarm\.js/.test(README));
    check('  ...and no longer says nothing of the chart is stored', !/Nothing of the chart is stored/.test(README) && !/Nothing of it is stored/.test(SRC));
    for (const [name, text] of [['the About page', AB], ['the White Paper', WP], ['llms.txt', LL], ['Sendy', SY]])
      check(name + ' says the chart can be dragged ahead of now and that its settled candles are kept', /ahead of now/.test(text) && /settled candles/.test(text));
  }
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to its end', false, e.message);
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
