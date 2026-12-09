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

  /* ═══ 4. the real route ═══ */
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
