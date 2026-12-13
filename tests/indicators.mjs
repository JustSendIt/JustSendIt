/* ===== Chart indicators (owner, 2026-12-09: "add in all the popular open source indicators that users can add to their charts
   through an easy filter search and toggle feature otherwise organize all the indicators in alphabetical order") =====
   The maths against values worked by hand (public/indicators.js, loaded on its own), that no value changes once its candle
   is done, the A to Z list and its search, then the wiring, the words and the served file. Nothing is written anywhere. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './_paths.mjs';

const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const near = (a, b, tol) => Math.abs(a - b) <= (tol || 1e-9);

try {
  const SRC = PUB('indicators.js'), win = {};
  vm.runInNewContext(SRC, { window: win });
  const I = win.Indicators, M = I.math;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /* ═══ 1. the building blocks, by hand ═══ */
  check('a simple average waits for its candles, then is their plain average', same(M.sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]), M.sma([1, 2, 3, 4, 5], 3));
  check('an exponential average begins as the plain average of its first values', same(M.ema([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]) && near(M.ema([2, 4, 6, 5], 2)[3], 5 * (2 / 3) + (6 * (2 / 3) + 3 * (1 / 3)) * (1 / 3)));
  check('a weighted average counts the newest most', near(M.wma([1, 2, 3], 3)[2], 14 / 6));
  check('RSI by Wilder’s smoothing: all gains is 100, then 50, then 75', same(M.rsi([1, 2, 3, 2, 3], 2), [null, null, 100, 50, 75]), M.rsi([1, 2, 3, 2, 3], 2));
  check('the standard deviation is the population one', near(M.stdev([2, 4, 4, 4, 5, 5, 7, 9], 8)[7], 2));
  check('the true range reaches back to the close before', same(M.trueRange({ h: [10, 12, 11], l: [8, 9, 9], c: [9, 11, 10] }), [2, 3, 2]));

  /* ═══ 2. every indicator, on a made-up market: whole, in range, and never changed afterwards ═══ */
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows = []; let p = 100;
  for (let i = 0; i < 320; i++) { const o = p; p = Math.max(1, p * (1 + (rnd() - 0.5) * 0.03)); rows.push([1.8e12 + i * 3600e3, o, Math.max(o, p) * (1 + rnd() * 0.005), Math.min(o, p) * (1 - rnd() * 0.005), p, 10 + rnd() * 90]); }
  const C = I.columns(rows), Cp = I.columns(rows.slice(0, 210));
  const series = (o) => [].concat((o.lines || []).map((l) => l.v), (o.bands || []).flatMap((b) => [b.hi, b.lo]), o.hist ? [o.hist.v] : [], o.dots ? [o.dots.v] : []);
  const bad = { empty: [], length: [], number: [], late: [], repaint: [], range: [] };
  for (const d of I.LIST) {
    const o = I.run(d.id, C), ss = series(o), sp = series(I.run(d.id, Cp));
    if (!ss.length) bad.empty.push(d.id);
    if (!ss.every((s) => s.length === 320) || !sp.every((s) => s.length === 210)) bad.length.push(d.id);
    if (!ss.every((s) => s.every((x) => x === null || Number.isFinite(x)))) bad.number.push(d.id);
    if (!ss.every((s) => s[319] !== null)) bad.late.push(d.id);
    if (!ss.every((s, k) => sp[k].every((x, i) => (x === null ? s[i] === null : near(x, s[i], 1e-7 * Math.max(1, Math.abs(x))))))) bad.repaint.push(d.id);
    if (o.lo != null && !ss.every((s) => s.every((x) => x === null || (x >= o.lo - 1e-9 && x <= o.hi + 1e-9)))) bad.range.push(d.id);
  }
  check('every indicator draws something', !bad.empty.length, bad.empty);
  check('every series is as long as the candles', !bad.length.length, bad.length);
  check('every value is a number, or null while there are too few candles', !bad.number.length, bad.number);
  check('every indicator has a value by the newest of 320 candles', !bad.late.length, bad.late);
  check('no value changes once its candle is done: 210 candles give the same first 210 values as 320', !bad.repaint.length, bad.repaint);
  check('an indicator with a fixed scale stays inside it', !bad.range.length, bad.range);
  check('no candles is no answer, and so is a name nobody gave', I.run('rsi', I.columns([])) === null && I.run('nope', C) === null);

  /* ═══ 3. each rule, by hand ═══ */
  const mk = (c, h, l, v, t) => ({ t: t || c.map((_, i) => i * 60e3), o: c.slice(), h: h || c.slice(), l: l || c.slice(), c, v: v || c.map(() => 1) });
  const up = Array.from({ length: 60 }, (_, i) => 100 + i), hh = up.map((x) => x + 1), ll = up.map((x) => x - 1), flat = up.map(() => 5);
  const dn = up.slice().reverse(), dh = dn.map((x) => x + 1), dl = dn.map((x) => x - 1);
  const vee = up.slice(0, 30).concat(up.slice(0, 30).reverse()), vh = vee.map((x) => x + 1), vl = vee.map((x) => x - 1);
  const L = (id, cc, k) => I.run(id, cc).lines[k || 0].v;
  check('On-Balance Volume adds an up candle’s volume and takes a down candle’s away', same(L('obv', mk([10, 11, 10, 10, 12], null, null, [5, 3, 2, 4, 6])), [0, 3, 1, 1, 7]));
  check('Rate of Change is the percent change over 9 candles', near(L('roc', mk(up))[9], 9) && L('roc', mk(up))[8] === null);
  check('Momentum is the close less the close 10 before', L('mom', mk(up))[10] === 10 && L('mom', mk(up))[9] === null);
  check('RSI (14) is 100 on a market that only rose, from its 15th candle', L('rsi', mk(up))[14] === 100 && L('rsi', mk(up))[13] === null);
  check('MACD is nothing on a flat market', L('macd', mk(flat))[40] === 0 && I.run('macd', mk(flat)).hist.v[40] === 0);
  check('Bollinger Bands close onto a flat price', (() => { const o = I.run('bb', mk(flat)); return o.lines[1].v[19] === 5 && o.lines[2].v[19] === 5 && o.lines[0].v[18] === null; })());
  check('Williams %R and the Stochastic read the close against the 14-candle range', near(L('willr', mk(up, hh, ll))[13], -100 / 15) && near(L('stoch', mk(up, hh, ll))[15], 100 * (14 / 15)));
  check('Donchian Channels are the highest high, the lowest low and the middle', (() => { const o = I.run('donchian', mk(up, hh, ll)); return o.lines[0].v[19] === 120 && o.lines[1].v[19] === 99 && o.lines[2].v[19] === 109.5; })());
  check('ATR is the true range where every candle has the same one', near(L('atr', mk(up, hh, ll))[13], 2) && near(L('atr', mk(up, hh, ll))[30], 2));
  check('ADX reads a market that only rose as all trend, all upward', (() => { const o = I.run('adx', mk(up, hh, ll)); return near(o.lines[0].v[40], 100) && o.lines[1].v[40] > 0 && o.lines[2].v[40] === 0; })());
  check('Aroon: a new high every candle is 100 up and 0 down', L('aroon', mk(up, hh, ll), 0)[30] === 100 && L('aroon', mk(up, hh, ll), 1)[30] === 0);
  check('Parabolic SAR trails under a rise, over a fall, and flips at a turn', (() => { const a = I.run('psar', mk(up, hh, ll)).dots, b = I.run('psar', mk(dn, dh, dl)).dots, c = I.run('psar', mk(vee, vh, vl)).dots; return a.up.slice(1).every((x) => x === true) && a.v.slice(1).every((x, i) => x < ll[i + 1]) && a.v[30] > a.v[10] && b.up.slice(1).every((x) => x === false) && b.v.slice(1).every((x, i) => x > dh[i + 1]) && c.up[20] === true && c.up[55] === false; })());
  check('Supertrend sits under a rise, over a fall, and changes side at a turn', (() => { const a = I.run('supertrend', mk(up, hh, ll)).dots, b = I.run('supertrend', mk(dn, dh, dl)).dots, c = I.run('supertrend', mk(vee, vh, vl)).dots; return a.up[40] === true && a.v[40] < up[40] && b.up[40] === false && b.v[40] > dn[40] && c.up[25] === true && c.up[58] === false; })());
  check('VWAP weighs each price by its volume and starts again at midnight UTC', (() => { const o = L('vwap', mk([10, 20, 30, 50], null, null, [1, 3, 2, 2], [0, 3600e3, 86400e3, 86400e3 + 60e3])); return near(o[0], 10) && near(o[1], 17.5) && near(o[2], 30) && near(o[3], 40); })());
  check('VWMA weighs each close by its volume', near(L('vwma', mk(up.map((x, i) => (i % 2 ? 10 : 20)), null, null, up.map((x, i) => (i % 2 ? 3 : 1))))[19], (10 * 30 + 20 * 10) / 40));
  check('Chaikin Money Flow is 1 when every candle closes on its high', near(L('cmf', mk(hh, hh, ll))[19], 1));
  check('Money Flow Index is 100 when the typical price only rose', L('mfi', mk(up, hh, ll))[14] === 100);
  check('Ichimoku: the conversion line is the middle of 9 candles, the cloud is drawn 26 ahead and the close 26 back', (() => { const o = I.run('ichimoku', mk(up, hh, ll)); return o.lines[0].v[8] === (109 + 99) / 2 && o.lines[2].shift === 26 && o.lines[3].shift === 26 && o.lines[4].shift === -26 && o.bands[0].shift === 26; })());
  check('CCI is nothing on a flat market', L('cci', mk(flat))[25] === 0);
  check('the Ultimate Oscillator is 50 when every candle closes in the middle of its range', near(L('uo', mk(up, hh, ll))[28], 50));

  /* ═══ 4. the list: A to Z, searched, and honest about what a chart cannot show ═══ */
  const names = I.LIST.map((d) => d.name);
  check('there are at least 40 indicators', I.LIST.length >= 40, I.LIST.length);
  check('the list is in alphabetical order', same(names, names.slice().sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }))));
  check('a number in a name is read as a number: EMA (9) comes before EMA (21), (50) and (200)', names.indexOf('EMA (9)') < names.indexOf('EMA (21)') && names.indexOf('EMA (21)') < names.indexOf('EMA (50)') && names.indexOf('EMA (50)') < names.indexOf('EMA (200)'));
  check('every indicator has its own id, a name, and says what it is in a sentence', new Set(I.LIST.map((d) => d.id)).size === I.LIST.length && I.LIST.every((d) => d.name.length >= 3 && d.what.length >= 30 && /^(price|pane)$/.test(d.on) && /^(|hl|v|hlv)$/.test(d.needs)));
  for (const want of ['RSI (14)', 'MACD (12, 26, 9)', 'Bollinger Bands (20, 2)', 'EMA (200)', 'SMA (50)', 'VWAP', 'Ichimoku Cloud (9, 26, 52)', 'Stochastic (14, 3, 3)', 'ATR (14)', 'ADX (14)', 'On-Balance Volume', 'Parabolic SAR (0.02, 0.2)', 'Supertrend (10, 3)']) check('the list has ' + want, names.includes(want));
  const ids = (t) => I.find(t).map((d) => d.id).join();
  check('the search finds by the start of any word, in any order, whatever the case', ids('rsi') === 'mfi,rsi,stochrsi' && ids('RSI stoch') === 'stochrsi' && ids('moving average weighted') === 'hma,vwma,wma' && ids('conv') === 'ichimoku', [ids('rsi'), ids('RSI stoch'), ids('moving average weighted'), ids('conv')]);
  check('an empty search is the whole list, and a word nothing has is an empty one', I.find('  ').length === I.LIST.length && I.find('').length === I.LIST.length && I.find('zzz').length === 0);
  check('a search keeps the A to Z order', same(I.find('average').map((d) => d.name), I.find('average').map((d) => d.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }))) && I.find('average').length > 5);
  check('a chart with closes only cannot show what needs highs, lows or volume', I.can('rsi', {}) && !I.can('atr', {}) && I.can('atr', { hl: true }) && !I.can('obv', { hl: true }) && !I.can('vwap', { hl: true }) && I.can('vwap', { hl: true, vol: true }) && !I.can('nope', { hl: true, vol: true }));
  check('each need has its words', I.LIST.every((d) => !d.needs || typeof I.NEEDS[d.needs] === 'string'));
  check('what was kept is read as data: known names only, each once, eight at most', same(I.clean(['rsi', 'rsi', 'nope', 5, null, 'macd']), ['rsi', 'macd']) && same(I.clean('rsi'), []) && same(I.clean(null), []) && I.clean(I.LIST.map((d) => d.id)).length === I.MAX_ON && I.MAX_ON === 8);
  check('a number is said short, and a missing one is a dash', I.num(null) === '—' && I.num(NaN) === '—' && I.num(0) === '0' && I.num(70) === '70' && I.num(-100) === '-100' && I.num(12.345) === '12.35' && I.num(1234.5) === '1,234.5' && I.num(2.5e6) === '2.50M' && I.num(3.2e9) === '3.20B' && I.num(0.01234) === '0.0123' && I.num(-45.678) === '-45.68', [I.num(12.345), I.num(1234.5), I.num(0.01234), I.num(-45.678)]);

  /* ═══ 5. the wiring and the words ═══ */
  const said = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const FC = PUB('fastchart.js'), OC = PUB('chart.js'), CSS = PUB('styles.css'), CODE = said(SRC);
  check('the maths runs in the browser alone: the script asks no server for anything', !/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/.test(CODE));
  check('what is switched on is kept on this device only', /localStorage\.setItem\(KEY/.test(CODE) && /const KEY = 'jsi:chart-ind'/.test(CODE) && !/document\.cookie/.test(CODE));
  check('the script says it is not advice and not a forecast, where the list is', /Arithmetic on past prices, not a forecast\. Not advice\./.test(CODE));
  check('the script tells nobody to buy or sell', !/\bbuy\b|\bsell\b|\bbullish\b|\bbearish\b|overbought|oversold|guarantee/i.test(CODE));
  check('the search box has a label, and every button its tip', /<label class="ind-find"><span>Find an indicator<\/span><input type="search" class="ind-q"/.test(CODE) && (CODE.match(/<button /g) || []).length === (CODE.match(/<button [^>]*data-tip="/g) || []).length && /setAttribute\('data-tip', 'Opens the indicator list/.test(CODE));
  check('an indicator a chart cannot show is switched off with a reason a pointer can read', /disabled title="' \+ why \+ '"/.test(CODE) && /Needs ' \+ NEEDS\[d\.needs\] \+ ', which this chart does not carry/.test(CODE));
  check('the names of what is on sit under the chart, never over the candles', /opt\.stage\.insertAdjacentElement\('afterend', under\)/.test(CODE) && !/fillText\([^)]*\.name/.test(CODE));
  check('a button is never rebuilt under a finger: the row is written only when what is on changes', /if \(b !== built\)/.test(CODE) && /v\._h !== h/.test(CODE));
  check('the chart loads the script only when it is wanted, and draws it with the geometry the pattern layer gets; a token’s chart hands it its own candles', /sc\.src = '\/indicators\.js'/.test(FC) && /if \(ind\) ind\.draw\(ctx, geo\); if \(ta\) ta\.draw\(ctx, geo\);/.test(FC) && /candles: F \? F\.rows : \(\) => cs, scale: F \? F\.scale : null/.test(FC) && /rows: \(\) => indRows\(host\), scale: \(\) => quoteUsd\(d\(\)\) \|\| 1,/.test(OC));
  check('the indicators go when the chart does, a token’s too', /if \(ind\) ind\.stop\(\)/.test(FC) && /if \(host\._fc\) \{ host\._fc\.stop\(\); host\._fc = null; \}/.test(OC));
  check('the pool chart works its indicators on its candles, not on the live ticks after them', /function indRows\(host\)/.test(OC) && /d\.candles/.test(OC.slice(OC.indexOf('function indRows(host)'), OC.indexOf('function indRows(host)') + 500)));
  check('the list’s buttons and the search box are 44px tall, with a border made for controls', /\.ind-item \{[^}]*min-height: 44px[^}]*border: 1px solid var\(--edge-ctl\)/.test(CSS) && /\.ind-q \{[^}]*min-height: 44px[^}]*border: 1px solid var\(--edge-ctl\)/.test(CSS) && /\.ind-x \{[^}]*min-width: 44px; min-height: 44px/.test(CSS));
  check('the list fits a 320px phone: one column when two do not fit', /\.ind-list \{[^}]*minmax\(min\(100%, 340px\), 1fr\)/.test(CSS));
  check('every text size in the indicator styles keeps the floor', (CSS.match(/\.ind-[^{]*\{[^}]*font-size:[^;}]*/g) || []).every((r) => /font-size: max\(var\(--text-floor\)/.test(r)) && (CSS.match(/\.ind-[^{]*\{[^}]*font-size:/g) || []).length >= 5);
  check('the drawing code of the patterns still holds no indicator maths', !/function rsi|function macd|function ema\b/.test(PUB('chartta.js')));
  const ABOUT = PUB('about.html'), WP = PUB('whitepaper.html'), LLMS = PUB('llms.txt'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8'), SENDY = PUB('sendy.js');
  check('About, the White Paper, the README, llms.txt and Sendy all tell of the indicators', [ABOUT, WP, README, LLMS, SENDY].every((s) => /indicators/i.test(s) && /A to Z|alphabetical/i.test(s)), [ABOUT, WP, README, LLMS, SENDY].map((s) => /indicators/i.test(s) && /A to Z|alphabetical/i.test(s)));
  check('the docs give the real count', [ABOUT, WP, README, LLMS].every((s) => new RegExp('\\b' + I.LIST.length + ' (standard |chart )?indicators').test(s)), I.LIST.length);

  /* ═══ 6. the served file ═══ */
  if (PORT) {
    const r = await fetch(BASE + '/indicators.js'); const t = await r.text();
    check('/indicators.js is served to everyone, as the file in the repository', r.status === 200 && t === SRC && /javascript/.test(r.headers.get('content-type') || ''), r.status);
  }
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to its end', false, e.message);
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
