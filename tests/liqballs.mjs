/* ===== Long or short balls over the Liquidity Map (owner, 2026-12-09: "show big green or red balls depending on how much
   liquidity is long or short, so if more people are long then its a green ball and the size scales depending on the overall
   liquidity in leverage") =====
   The collector's answer with a stand-in for the venues (lib/liquidity.js), the ball maths (public/liqpage.js, loaded on its
   own), then the page, the words and the real route on the runner's throwaway server. Nothing is written to the database. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './_paths.mjs';

const require = createRequire(import.meta.url);
const LQ = require(path.join(ROOT, 'lib', 'liquidity.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const near = (a, b, tol) => Math.abs(a - b) <= (tol || 1e-9);

try {
  /* ═══ 1. what the collector says ═══ */
  const T = 1.8e12;
  const fake = async (u) => {
    if (/long-short-account-ratio\?ccy=BTC/.test(u)) return { ok: true, data: { data: [[String(T - 60000), '1.5']] } };
    if (/long-short-account-ratio\?ccy=ETH/.test(u)) return { ok: true, data: { data: [[String(T - 60000), '0.25']] } };
    if (/long-short-account-ratio\?ccy=SOL/.test(u)) return { ok: true, data: { data: [[String(T - 60000), '0']] } };   // not a reading
    if (/open-interest\?instType=SWAP&instId=BTC/.test(u)) return { ok: true, data: { data: [{ oiUsd: '4000000000' }] } };
    if (/open-interest\?instType=SWAP&instId=ETH/.test(u)) return { ok: true, data: { data: [{ oiUsd: '1000000000' }] } };
    return { ok: false };
  };
  const liq = LQ.createLiquidity({ db: new DatabaseSync(':memory:'), now: () => T, fetchJson: fake });
  let ms = liq.markets();
  check('before anything is read, long/short and open interest are unknown: null and no venues, never 0', ms.length === 3 && ms.every((m) => m.longShort === null && m.openInterestUsd === null && Array.isArray(m.openInterestVenues) && m.openInterestVenues.length === 0), ms.map((m) => [m.longShort, m.openInterestUsd]));
  await liq._pollLongShort(); await liq._pollPerps();
  ms = liq.markets();
  const by = Object.fromEntries(ms.map((m) => [m.sym, m]));
  check('1.5 accounts long for each short is 60% of the accounts long, and the venue is named', by.BTC.longShort && by.BTC.longShort.venue === 'OKX' && by.BTC.longShort.ratio === 1.5 && near(by.BTC.longShort.longPct, 60) && by.BTC.longShort.at === T - 60000, by.BTC.longShort);
  check('  ...0.25 for each short is 20% long', near(by.ETH.longShort.longPct, 20), by.ETH.longShort);
  check('  ...and an answer that is not a ratio stays unknown', by.SOL.longShort === null);
  check('open interest is the sum over the venues that answered, and says which they were', by.BTC.openInterestUsd === 4e9 && by.BTC.openInterestVenues.join() === 'OKX' && by.ETH.openInterestUsd === 1e9 && by.SOL.openInterestUsd === null && by.SOL.openInterestVenues.length === 0, [by.BTC.openInterestUsd, by.BTC.openInterestVenues]);

  /* ═══ 2. the ball maths ═══ */
  const PAGE = PUB('liqpage.js'), win = {};
  vm.runInNewContext(PAGE, { window: win, document: { getElementById: () => null, addEventListener() {} }, Math, String, Array, Object, Number, JSON });
  const B = win.LiqBalls;
  check('a ball’s AREA follows open interest: a quarter of the dollars is half as wide', near(B.size(1e9, 4e9), 0.5) && near(B.size(4e9, 4e9), 1) && near(B.size(2e9, 4e9), Math.SQRT1_2));
  check('  ...never under ' + B.MIN_F * 100 + '% across, so the smallest can still be seen', B.size(1e6, 4e9) === B.MIN_F && B.MIN_F === 0.3);
  check('  ...and no open interest is no size (null), not the smallest', B.size(null, 4e9) === null && B.size(0, 4e9) === null && B.size(1e9, 0) === null);
  const up = B.lean(60), dn = B.lean(20), ev = B.lean(50);
  check('more accounts long is a green ball, more short a red one', up.dir === 'long' && near(up.pct, 60) && dn.dir === 'short' && near(dn.pct, 80) && ev.dir === 'even');
  const rgb = (s) => s.match(/\d+/g).map(Number);
  check('  ...green means green: more green than red in it, and the other way for red', rgb(up.colour)[1] > rgb(up.colour)[0] && rgb(dn.colour)[0] > rgb(dn.colour)[1], [up.colour, dn.colour]);
  check('  ...brighter the more one-sided, full colour from 65% one way', B.lean(65).colour === 'rgb(198,240,0)' && B.lean(90).colour === 'rgb(198,240,0)' && B.lean(35).colour === 'rgb(255,93,93)' && rgb(B.lean(52).colour)[1] < rgb(B.lean(60).colour)[1] && B.lean(52).strength < B.lean(60).strength);
  check('  ...exactly even is neither colour', ev.colour === 'rgb(70,78,62)');
  check('  ...and an unread share is no lean (null), never a colour', B.lean(null) === null && B.lean(undefined) === null && B.lean(0) === null && B.lean(100) === null && B.lean(NaN) === null);
  const html = B.html(ms, 'ETH');
  check('one ball a coin, each a button for its coin with a tip, the one on the map marked', (html.match(/<button type="button" class="lb-item"/g) || []).length === 3 && /data-ball="ETH" aria-pressed="true"/.test(html) && /data-ball="BTC" aria-pressed="false"/.test(html) && (html.match(/data-tip="Shows [A-Za-z]+ on the map\. /g) || []).length === 3);
  check('  ...BTC: green, the widest, 60.0% long, $4.00B leveraged, and its tip names OKX and the venues summed', /data-ball="BTC"[^>]*data-tip="Shows Bitcoin on the map\. 60\.0% of OKX accounts are long\. Open interest \$4\.00B on OKX"/.test(html) && /--f:1\.000;--c:rgb\(\d+,\d+,\d+\)"><\/span><\/span><b class="lb-sym">BTC<\/b><span class="lb-lean lb-long">▲ 60\.0% long<\/span><span class="lb-oi">\$4\.00B leveraged</.test(html), html.slice(0, 400));
  check('  ...ETH: red, half as wide, 80.0% short', /--f:0\.500;--c:rgb\(255,93,93\)"><\/span><\/span><b class="lb-sym">ETH<\/b><span class="lb-lean lb-short">▼ 80\.0% short</.test(html));
  check('  ...SOL: nothing read, and it says so: a grey dashed ring, no number made up', /class="lb-ball lb-unread lb-nosize" style="--f:0\.300"><\/span><\/span><b class="lb-sym">SOL<\/b><span class="lb-lean">long or short: not read<\/span><span class="lb-oi">leverage: not read</.test(html) && /OKX has not answered for long or short\. No venue has given its open interest yet/.test(html));

  /* ═══ 2b. the balls along a chart's price (owner, 2026-12-11: "Have the Liquidity balls also show on the chart line as well") ═══ */
  {
    const M5 = 300e3, asked = []; let down = false;
    const okx = async (u) => {
      asked.push(u); if (down) return { ok: false };
      const sym = (u.match(/ccy=([A-Z]+)/) || [])[1];
      if (/long-short-account-ratio/.test(u)) return sym === 'ETH' ? { ok: true, data: { data: [[String(T), '3'], [String(T - M5), '1'], [String(T - 2 * M5), '0.25'], ['x', '2'], [String(T - 3 * M5), '0']] } } : sym === 'BTC' ? { ok: true, data: { data: [[String(T), '2']] } } : { ok: false };
      if (/open-interest-volume/.test(u)) return sym === 'ETH' ? { ok: true, data: { data: [[String(T), '1000000000.4', '5'], [String(T - 2 * M5), '900000000', '5']] } } : sym === 'BTC' ? { ok: true, data: { data: [[String(T), '4000000000', '5']] } } : { ok: false };
      return { ok: false };
    };
    const L2 = LQ.createLiquidity({ db: new DatabaseSync(':memory:'), now: () => T, fetchJson: okx });
    const none = L2.leanOf('ETH', '5m', 0);
    check('before a reading there are none: an empty list and no size to set against, never a made-up ball', none.rows.length === 0 && none.most === null && none.venue === 'OKX' && none.every === M5);
    await L2._pollLongShort();
    const got = L2.leanOf('ETH', '5m', 0);
    check('each moment is its own reading, oldest first: the share long, and that moment’s open interest or null', JSON.stringify(got.rows) === JSON.stringify([[T - 2 * M5, 20, 900000000], [T - M5, 50, null], [T, 75, 1000000000]]), got.rows);
    check('  ...a row that is not a reading is left out, and so is a coin OKX did not answer for', got.rows.every((r) => r[0] > 0 && r[1] > 0 && r[1] < 100) && L2.leanOf('SOL', '5m', 0).rows.length === 0);
    check('  ...a size is set against the largest of the three coins', got.most === 4e9 && L2.leanOf('SOL', '5m', 0).most === 4e9);
    check('  ...only what is newer than the page already has, when it says so', JSON.stringify(L2.leanOf('ETH', '5m', T - M5).rows) === JSON.stringify([[T, 75, 1000000000]]));
    check('  ...the newest one is still the Liquidity tab’s own reading', L2.markets().find((m) => m.sym === 'ETH').longShort.longPct === 75);
    check('all of it is asked of OKX alone, five minutes apart', asked.length === 6 && asked.every((u) => /^https:\/\/www\.okx\.com\/api\/v5\/rubik\/stat\/contracts\/(long-short-account-ratio|open-interest-volume)\?ccy=(BTC|ETH|SOL)&period=5m$/.test(u)), asked.length);
    asked.length = 0; await L2._readLean('1h'); await L2._readLean('1d');
    check('  ...and for the hour and day charts, OKX’s hourly and daily readings', asked.some((u) => /period=1H$/.test(u)) && asked.some((u) => /period=1D$/.test(u)) && L2.leanOf('ETH', '1d', 0).rows.length === 3);
    down = true; await L2._pollLongShort();
    check('a read that fails keeps what was read: the past does not go away', L2.leanOf('ETH', '5m', 0).rows.length === 3 && L2.leanOf('ETH', '5m', 0).rows[2][2] === 1000000000);
    // the page asking where nothing is collecting asks nobody
    asked.length = 0; const ans = []; L2.api({ method: 'GET' }, {}, '/api/liquidity/lean', new URL('http://x/api/liquidity/lean?sym=ETH&per=1h'), (res, c, j) => ans.push([c, j]), (res, m, c) => ans.push([c || 400, m]));
    check('a page cannot make a server that is not collecting ask OKX', asked.length === 0 && ans[0][0] === 200 && ans[0][1].rows.length === 3);

    // drawn: real script, stand-in canvas
    const NOW = 1.8e12 + 60e3, calls = [], store = {};
    const ctxOf = () => { const log = { arcs: [], texts: [], dashes: 0 }; const c = new Proxy({}, { get: (o, k) => k === 'log' ? log : k === 'measureText' ? (t) => ({ width: String(t).length * 7 }) : k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : k === 'arc' ? (x, y, r) => log.arcs.push([x, y, r]) : k === 'fillText' ? (t) => log.texts.push(t) : k === 'setLineDash' ? () => { log.dashes++; } : k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } }); return c; };
    class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } }
    let answer = { rows: [], most: null };
    const w2 = {}, timers = [];
    vm.runInNewContext(PAGE, { window: w2, document: { hidden: false, getElementById: () => null, addEventListener() {} }, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } }, fetch: async (u) => { calls.push(u); return { ok: true, json: async () => answer }; }, setTimeout: (f, ms) => { timers.push(ms); return timers.length; }, clearTimeout() {}, Date: FakeDate, Math, String, Array, Object, Number, JSON, Infinity });
    const B2 = w2.LiqBalls, settle = () => new Promise((r) => setImmediate(r));
    let drew = 0, sym = 'ETH', per = '5m';
    answer = { rows: Array.from({ length: 40 }, (_, i) => [T - (39 - i) * M5, 70, 1e9]), most: 4e9 };
    answer.rows[20][2] = null; answer.rows[12][1] = 30;
    const A = B2.attach({ sym: () => sym, per: () => per, redraw: () => { drew++; } });
    await settle(); await settle();
    check('a chart reads its coin’s balls, and draws them when they come', calls[0] === '/api/liquidity/lean?sym=ETH&per=5m' && drew === 1 && timers[timers.length - 1] === 60e3, [calls, drew]);
    const W = { t0: T - 40 * M5, t1: T + M5 }, right = 1000, X = (t) => ((t - W.t0) / (W.t1 - W.t0)) * right;
    const g = { W, right, bottom: 500, fs: 16, at: (t) => ({ x: X(t), y: 200 }), live: { x: X(T), y: 210 } };
    let c = ctxOf(); A.draw(c, g);
    const xs = c.log.arcs.map((a) => a[0]).sort((a, b) => a - b), gaps = xs.slice(1).map((x, i) => x - xs[i]), rMax = Math.max(...c.log.arcs.map((a) => a[2]));
    check('balls sit on the price, as many as fit without touching, across the whole chart', c.log.arcs.length >= 8 && c.log.arcs.length < 40 && gaps.every((d) => d >= rMax * 2) && xs[0] < 120 && c.log.arcs.filter((a) => a[1] === 200).length === c.log.arcs.length - 1, [c.log.arcs.length, Math.min(...gaps), rMax]);
    check('  ...the newest rides the price now, with its share written over it', c.log.arcs.some((a) => a[1] === 210) && c.log.texts.includes('▲ 70.0% long'), c.log.texts);
    check('  ...as wide as its open interest: a quarter of the largest coin’s is half as wide', near(Math.max(...c.log.arcs.map((a) => a[2])), Math.max(16, Math.min(22, 16 * 1.3)) / 2, 0.01) && c.log.arcs.every((a) => a[2] >= 6), rMax);
    const moved = ctxOf(); A.draw(moved, { ...g, W: { t0: W.t0 + M5 * 0.4, t1: W.t1 + M5 * 0.4 }, at: g.at });
    check('  ...and hold their own times while the chart is dragged', moved.log.arcs.filter((a) => a[1] === 200).every((a) => c.log.arcs.some((b) => near(a[0], b[0], 1e-6))));
    const tip = A.tipAt(c.log.arcs[0][0] + 2, 201);
    check('pointing at one says its share, its time, whose accounts they are and its open interest', tip && /^<b>[▲▼] \d+\.\d% (long|short)<\/b><br>[^<]+ · OKX accounts<br><i>(\$1\.00B leveraged on OKX|leverage: not read)<\/i>$/.test(tip.html) && A.tipAt(2, 490) === null, tip);
    const gap = ctxOf(); A.draw(gap, { ...g, at: () => null });
    check('no candle at that moment is no ball there', gap.log.arcs.length === 1 && gap.log.arcs[0][1] === 210);
    const wide = { ...g, W: { t0: T - 6 * M5 - 20 * M5, t1: T - 16 * M5 }, live: null }, hole = ctxOf(); wide.at = (t) => ({ x: ((t - wide.W.t0) / (wide.W.t1 - wide.W.t0)) * right, y: 200 }); A.draw(hole, wide);
    check('a moment whose open interest was not read is a dashed ring, not a guessed size', hole.log.dashes >= 1 && B2.size(null, 4e9) === null, [hole.log.dashes, hole.log.arcs.length]);
    B2.setOn(false); const off = ctxOf(); A.flip(); A.draw(off, g);
    check('the button hides them, and the browser remembers', off.log.arcs.length === 0 && store['jsi:chart-balls'] === '0' && A.says() === '' && !B2.isOn());
    B2.setOn(true); A.flip(); await settle(); await settle();
    check('  ...and shows them again', B2.isOn() && !('jsi:chart-balls' in store) && A.says() === ' 70.0% of OKX accounts are long.' && /&since=\d+$/.test(calls[calls.length - 1]), calls.slice(-1));
    answer = { rows: [[T - 3 * 3600e3, 60, 1e9]], most: 4e9 }; sym = 'SOL'; A.refresh(); const other = ctxOf(); A.draw(other, g);
    check('another coin never wears the last one’s balls', other.log.arcs.length === 0);
    await settle(); await settle(); const old = ctxOf(); A.draw(old, { ...g, at: () => null });
    check('a reading three hours old is not drawn as now', calls[calls.length - 1] === '/api/liquidity/lean?sym=SOL&per=5m' && old.log.arcs.length === 0, calls.slice(-1));
    A.stop();
    const FC = PUB('fastchart.js'), LM = PUB('liqmap.js');
    check('the live chart and the Liquidity Map both draw them on their price, under the lines a visitor draws', /balls\.draw\(ctx, \{ W, right: plotW/.test(FC) && FC.indexOf('balls.draw(ctx') < FC.indexOf('ta.draw(ctx, geo)') && /balls\.draw\(ctx, \{ W, right: plotW/.test(LM) && /LiqMap\.mount\(box, \{ sym, balls: true \}\)/.test(PAGE) && /y: y\(k\.c\.mid\)/.test(LM) && /y: y\(c\[4\]\)/.test(FC));
    check('  ...each with a button that hides them, and a line that says what they are', /data-act="balls" aria-pressed="' \+ LiqBalls\.isOn\(\) \+ '" data-tip="[^"]{8,}">Liquidity balls<\/button>/.test(FC) && /data-balls aria-pressed="' \+ LiqBalls\.isOn\(\) \+ '" data-tip="[^"]{8,}">Balls<\/button>/.test(LM) && /🟢 More OKX accounts long\. 🔴 More short\. Bigger ball: more dollars in leverage\./.test(FC));
    check('  ...and stop reading when the chart does', /if \(balls\) balls\.stop\(\);/.test(FC) && /if \(balls\) balls\.stop\(\);/.test(LM));
  }

  /* ═══ 3. the page and the words ═══ */
  const HTML = PUB('market.html'), CSS = PUB('mktdash.css');
  check('the balls sit over the map, with a line that says what they are, whose count it is, and that it is not advice', /<div class="lb" id="mkt-liq-balls" role="group" aria-label="Long or short, by coin">[\s\S]{0,200}<p class="mkt-note lb-note">🟢 More accounts long than short\. 🔴 More short\. Bigger ball: more dollars in leverage\. Long\/short is OKX accounts only\. Not advice\.<\/p>\s*<div id="mkt-liq-map"><\/div>/.test(HTML));
  check('they are read only while the Liquidity view shows, once a minute', /if \(!watching\) \{ watching = true; readBalls\(\); \}/.test(PAGE) && /watching = false; clearTimeout\(ballT\);/.test(PAGE) && /ballT = setTimeout\(readBalls, 60e3\)/.test(PAGE) && /fetch\('\/api\/liquidity\/markets'/.test(PAGE));
  check('a ball shows its coin on the map', /const b = e\.target\.closest\('\[data-ball\]'\), s = b && syms\.querySelector\('button\[data-sym="' \+ b\.dataset\.ball \+ '"\]'\);\s*if \(s\) s\.click\(\);/.test(PAGE));
  check('a ball is a control: 44px at least, a real border, text at the floor, and three fit a phone', /\.lb-item \{[^}]*min-height: 44px;[^}]*border: 1\.5px solid var\(--edge-ctl\);[^}]*font-size: max\(var\(--text-floor\), 0\.85rem\);/.test(CSS) && /\.lb \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/.test(CSS));
  check('nothing here tells anyone to buy or sell, or calls a lean a signal', !/\b(buy|sell|signal)\b/i.test(PAGE.replace(/\/\*[\s\S]*?\*\//g, '')) && !/lb-note">[^<]*\b(buy|sell|signal)\b/i.test(HTML));
  const ABOUT = PUB('about.html'), WP = PUB('whitepaper.html'), LLMS = PUB('llms.txt'), SENDY = PUB('sendy.js'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  check('About, the White Paper, the README, llms.txt and Sendy say what the colour and the size mean, and that the count is OKX accounts only',
    [ABOUT, WP, README, LLMS, SENDY].every((d) => /[Ll]ong or short/.test(d) && /OKX/.test(d) && /open interest|leveraged positions/.test(d) && /more (OKX )?accounts are (net )?long|share of OKX accounts net long/.test(d)));

  check('  ...and that the balls also sit along the price, each its own moment’s reading', [ABOUT, WP, README, LLMS, SENDY].every((d) => /moment(?:’|'|\\'|&rsquo;)s own (?:OKX )?reading/.test(d)));

  /* ═══ 4. the real route ═══ */
  const lr = await fetch(BASE + '/api/liquidity/lean?sym=eth&per=5m'), lj = await lr.json();
  check('the balls’ route is public: a coin’s readings (none on the test server), and whose they are', lr.status === 200 && lj.sym === 'ETH' && lj.per === '5m' && Array.isArray(lj.rows) && lj.rows.length === 0 && lj.most === null && lj.venue === 'OKX', lj);
  const bads = await Promise.all(['sym=DOGE&per=5m', 'sym=ETH&per=2m', 'sym=ETH&per=toString', 'sym=__proto__'].map((q) => fetch(BASE + '/api/liquidity/lean?' + q).then((r) => r.status)));
  check('  ...and refuses a coin or a width it does not have', bads.every((s) => s === 400), bads);
  const r = await fetch(BASE + '/api/liquidity/markets'), j = await r.json();
  check('the route is public and carries the two readings for each coin (unread on the test server: null, and no venues)', r.status === 200 && j.markets.length === 3 && j.markets.every((m) => 'longShort' in m && Array.isArray(m.openInterestVenues) && (m.longShort === null || (m.longShort.longPct > 0 && m.longShort.longPct < 100))), j.markets && j.markets.map((m) => m.longShort));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to its end', false, e.message);
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
