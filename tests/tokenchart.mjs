/* ===== Every token gets the Market Data chart (owner, 2026-12-12: "put a chart view similar to the market data page chart
   views to every token that is scanned with the same functions as the market data charts. And also add it to the more details
   of any token on site") =====
   The new parts are sliced out of the source and RUN: how big a swap was, where a home pool's candles come from, where a
   marker may sit. The drawn chart itself is walked in a real browser by tests/marketpage.mjs. Nothing is read from a chain. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, SERVER_JS } from './_paths.mjs';

const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const SRC = readFileSync(SERVER_JS, 'utf8'), OC = PUB('chart.js'), FC = PUB('fastchart.js'), NP = PUB('newpairs.js'), MK = PUB('market.js'), CSS = PUB('styles.css');
const fn = (src, name) => { const a = src.indexOf(name); return src.slice(a, src.indexOf('\n}\n', a) + 3); };

try {
  /* ---------- 1. the volume under a home pool's candles ---------- */
  {
    const swapQuote = new Function('hexToBig', fn(SRC, 'function swapQuote(') + 'return swapQuote;')((h) => BigInt('0x' + (h || '0')));
    const w = (n) => BigInt(n).toString(16).padStart(64, '0'), log = (a0, a1, b0, b1) => ({ data: '0x' + w(a0) + w(a1) + w(b0) + w(b1) });
    check('a swap’s size is what went into the pool’s quote side, whichever way it went', swapQuote(log(0, 5e6, 9e6, 0), true, 6) === 5 && swapQuote(log(9e6, 0, 0, 5e6), true, 6) === 5);
    check('  ...and is read from the right side when the token is the second one', swapQuote(log(5e6, 0, 0, 9e6), false, 6) === 5 && swapQuote(log(0, 9e6, 5e6, 0), false, 6) === 5);
    check('  ...a log with both legs on one side is counted once, net; one that cannot be read has no size, never 0', swapQuote(log(0, 7e6, 9e6, 2e6), true, 6) === 5 && swapQuote({ data: '0x12' }, true, 6) === null && swapQuote(log(3, 0, 0, 0), true, 6) === null);
  }

  /* ---------- 2. where a home pool's candles come from ---------- */
  {
    const mk = (answer) => { let asked = 0; const f = new Function('ethCallStrict', 'rpcRetry', 'pruneCache', 'const _geckoPools = new Map();\n' + fn(SRC, 'async function homeFromGecko(') + 'return homeFromGecko;')(async () => { asked++; if (answer instanceof Error) throw answer; return answer; }, (g) => g(), () => {}); return { f, asked: () => asked }; };
    const v2 = mk('0x' + '1'.repeat(192)), v3 = mk(new Error('execution reverted')), none = mk('0x'), busy = mk(new Error('HTTP 429'));
    check('a pair that answers getReserves() is read swap by swap, and asked once', (await v2.f('0xAB')) === false && (await v2.f('0xab')) === false && v2.asked() === 1, v2.asked());
    check('a pool that does not (Uniswap v3) is drawn from GeckoTerminal', (await v3.f('0xab')) === true && (await none.f('0xab')) === true);
    check('a Uniswap v4 pool is a 32-byte id: GeckoTerminal, without asking the chain', (await v2.f('0x' + 'aB'.repeat(32))) === true && v2.asked() === 1);
    let threw = 0; try { await busy.f('0xab'); } catch { threw++; } try { await busy.f('0xab'); } catch { threw++; }
    check('a refused read is a failure to try again, never "this is a v3 pool", and is not kept', threw === 2 && busy.asked() === 2);
  }

  /* ---------- 3. candles and markers on the page ---------- */
  {
    const whole = new Function('return ' + OC.match(/const whole = (\(c\) => [^;]+);/)[1])(), rowsOf = new Function('whole', 'return ' + OC.match(/const rowsOf = ([^\n]+);\n/)[1])(whole);
    const r = rowsOf({ candles: [{ t: 10, o: 1, h: 2, l: 0.5, c: 1.5, v: 7, n: 3 }, { t: 20, o: 1, h: 2, l: null, c: 1 }, { t: 0, o: 1, h: 1, l: 1, c: 1 }, null, { t: 30, o: 1, h: 1, l: 1, c: 1, v: 0 }] });
    check('a candle missing its time or a price is a gap; a volume or a count nobody gave is unknown, never 0', r.length === 2 && JSON.stringify(r[0]) === '[10000,1,2,0.5,1.5,7,3]' && r[1][5] === null && r[1][6] === null, JSON.stringify(r));

    const drawMarkers = (geo, taken, marks) => {
      const a = OC.indexOf('  function drawMarkers('), body = OC.slice(a, OC.indexOf('\n  }\n', a) + 5), order = ['call', 'sent'], spec = { glyph: 'x', colour: '#fff', pin: 'price' };
      const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
      const host = { dataset: { tf: '1h' }, _toggles: { call: true, sent: true }, _data: { markers: { types: marks } } };
      new Function('TF', 'MARK_R', 'MARKER_ORDER', 'MARKERS', 'quoteUsd', body + 'return drawMarkers;')([0, 0, 0, 0, ['1h', 36e5]].map((x) => x || ['x', 1]), 9, order, { call: spec, sent: spec }, () => 1)(host, ctx, geo, taken);
      return host._hits;
    };
    const H = 36e5, geo = { left: 0, right: 400, top: 0, bottom: 200, fs: 12, x: (t) => 50 + (t / H) * 20, y: (p) => 200 - p, span: () => [80, 120] };   // the candles run from 80 to 120 px down
    const on = drawMarkers(geo, [], { call: [{ t: 5 * H, priceUsd: 100 }], sent: [{ t: 5 * H, priceUsd: 100 }] });
    check('a marker whose price is inside a candle is drawn beside it, and two at one moment do not cover each other', on.length === 2 && on.every((h) => h.y + h.r - 2 < 80 || h.y - h.r + 2 > 120) && Math.abs(on[0].y - on[1].y) > on[0].r, JSON.stringify(on.map((h) => [h.x, h.y, h.r])));
    const clear = drawMarkers(geo, [], { call: [{ t: 5 * H, priceUsd: 160 }] });
    check('  ...one whose price is clear of the candles sits at its own price', clear.length === 1 && clear[0].y === 40, JSON.stringify(clear.map((h) => h.y)));
    const full = drawMarkers(geo, [{ x: 0, y: 100, w: 400, hh: 100 }], { call: [{ t: 5 * H, priceUsd: 160 }] });
    check('  ...and one with no clear place is left off the picture', full.length === 0);
  }

  /* ---------- 4. it is on every token, and one chart does it ---------- */
  check('the chart is Market Data’s own, given this pool’s candles: no second drawing is kept', /FC\.mount\(host\.querySelector\('\.oc-chart'\), \{ tf: host\.dataset\.tf \|\| '1h', feed: feedOf\(host\) \}\)/.test(OC) && !/fillRect|getContext\(/.test(OC));
  check('a token’s details carry it wherever they open (the Scanner, the pop-up, New Pairs), on every chain it can draw', /const CHART_META = Object\.fromEntries\(\[\['base', 'Base', 'base'\], \['bsc', 'BSC', 'bsc'\], \['arbitrum', 'Arbitrum', 'arbitrum'\], \['polygon', 'Polygon', 'polygon_pos'\], \['avalanche', 'Avalanche', 'avax'\], \['optimism', 'OP Mainnet', 'optimism'\]\]/.test(NP) && /chartHTML/.test(NP.slice(NP.indexOf('window.NPCard'))));
  check('Market Data’s token view has it too, and the Scanner’s read below drives that one instead of drawing a second', /NPCard\.chartHTML\(\{ indexed: true, chain: /.test(MK) && /chartAt: \$\(PC_BODY\) \? PC_BODY : null/.test(MK) && /data-chart-at/.test(NP));
  check('a token’s chart has a Quantum lean only where its page gives it one (tests/tokenlean.mjs)', /if \(F && !F\.lean\) leanOn = false;/.test(FC) && /lean: \{ of: /.test(OC));
  check('a pool that hardly trades opens on 4h candles, once, only if that shows more and nobody chose a width', /if \(host\._width \|\| d\.tf !== '1h' \|\| !d\.rows\.length \|\| d\.rows\.length >= 12\) return;/.test(OC) && /rowsOf\(w\)\.length <= d\.rows\.length\) return;/.test(OC) && /onTf: \(tf\) => \{ host\.dataset\.tf = tf; host\._width = true; load\(host\); \}/.test(OC));
  check('the old chart’s rules are gone from the styles', !/\.oc-canvas|\.oc-grab|\.oc-read|\.oc-plot/.test(CSS));
  for (const [n, d] of [['About', PUB('about.html')], ['the White Paper', PUB('whitepaper.html')], ['llms.txt', PUB('llms.txt')], ['Sendy', PUB('sendy.js')], ['the README', readFileSync(path.join(ROOT, 'README.md'), 'utf8')]]) check('the guides say it: ' + n, /full chart|One chart everywhere/i.test(d) && /GeckoTerminal(’|&rsquo;|')s candles|the pool itself, GeckoTerminal/.test(d));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to the end', false, e.message);
}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
