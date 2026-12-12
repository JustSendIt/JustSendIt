/* ===== The numbers on a chart are readable at every size (owner, 2026-12-09: "make sure the numbers on a chart are readable
   at all responsive sizes") =====
   The site's text grows with the screen (14px to 25px), and the charts drew their numbers at a fixed 9 to 12px. Now every
   number a chart draws follows the page's text: never under 12px, 18px on a wide screen, with scales that make room for it.
   Source checks only: nothing is read from the server or written anywhere. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const FC = PUB('fastchart.js'), LM = PUB('liqmap.js'), OC = PUB('chart.js'), CT = PUB('chartta.js'), CSS = PUB('styles.css');

const SIZE = /const textPx = \(el\) => clamp\(Math\.round\(\(parseFloat\(getComputedStyle\(el\)\.fontSize\) \|\| 16\) \* 0\.72\), 12, 20\);/;
check('the three charts size their numbers the one way: 72% of the chart’s own text, 12px at least', SIZE.test(FC) && SIZE.test(LM) && SIZE.test(OC));
{
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mk = (fs) => new Function('clamp', 'getComputedStyle', 'return ' + FC.match(SIZE)[0].replace('const textPx = ', '').replace(/;$/, ''))(clamp, () => ({ fontSize: fs }));
  const at = (fs) => mk(fs)({});
  check('  ...a phone (16px text) draws 12px numbers, a mid screen (19.3px) 14px, a wide one (25.3px) 18px', at('16px') === 12 && at('19.3px') === 14 && at('25.3px') === 18, [at('16px'), at('19.3px'), at('25.3px')].join());
  check('  ...never under 12px and never over 20px, and a size that cannot be read is taken as 16px', at('9px') === 12 && at('60px') === 20 && at('') === 12);
}
for (const [name, src] of [['fastchart.js', FC], ['liqmap.js', LM], ['chart.js', OC], ['chartta.js', CT]]) {
  const fixed = src.match(/\.font = [^;]*'[^']*\b\d+px[^;]*;/g) || [];
  check(name + ' draws no text at a fixed pixel size', fixed.length === 0, fixed.join(' | ').slice(0, 200));
}
check('the live chart’s price scale is as wide as its widest price, and its time scale as tall as its text', /wide = \(s\) => ctx\.measureText\(s\.replace\(\/\\d\/g, '0'\)\)\.width;\s+const AXIS = Math\.max\(56, Math\.ceil\(\(Math\.max\(wide\(px\(top \* 1\.01\)\), \.\.\.gs\.map\(\(G\) => wide\(leanTag\(G\)\)\), gs\.length \? wide\('now −0\.00%'\) : 0\) \+ 12\) \/ 6\) \* 6\), plotW = w - AXIS, plotH = h - FOOT;/.test(FC) && /const fs = textPx\(stage\), FOOT = fs \+ 14,/.test(FC));
check('  ...and the two drag strips over the scales follow', /axX\.style\.right = AXIS \+ 'px'; axX\.style\.height = FOOT \+ 'px'; axY\.style\.width = AXIS \+ 'px'; axY\.style\.bottom = FOOT \+ 'px';/.test(FC));
check('the Liquidity Map does the same, with room for the wide band’s highest price', /px\(Math\.max\(near \* 1\.35, yMode === 'own' \? yHi : 0\)\)\.replace\(\/\\d\/g, '0'\)/.test(LM) && /axX\.style\.right = AXIS \+ PROFILE \+ 'px'; axX\.style\.height = FOOT \+ 'px'; axY\.style\.width = AXIS \+ 'px'; axY\.style\.bottom = FOOT \+ 'px';/.test(LM));
check('labels are spaced by the text they hold: fewer price labels on a short chart, time labels a text-width apart', /clamp\(Math\.floor\(priceH \/ \(fs \* 3\.4\)\), 2, 6\)/.test(FC) && /clamp\(Math\.floor\(plotH \/ \(fs \* 3\.4\)\), 2, 6\)/.test(LM) && /\* 7\.7 \* fs <= plotW/.test(FC) && /\* 7 \* fs <= plotW/.test(LM) && /\/ \(6\.2 \* fs\)\)\)\);/.test(OC));
check('the pool chart keeps its least margins and widens them for a draw: the gutter to its widest price, the foot to two lines of text', /const PAD = \{ l: 8, r: 70, t: 12, b: 46 \};/.test(OC) && /const fs = textPx\(cv\), PAD = \{ l: PAD0\.l, r: PAD0\.r, t: PAD0\.t, b: Math\.max\(PAD0\.b, fs \* 2 \+ 22\) \};/.test(OC) && /PAD\.r = Math\.max\(PAD0\.r, Math\.ceil\(Math\.max\(\.\.\.yLabels\.map\(\(s\) => ctx\.measureText\(s\)\.width\)\)\) \+ 12\);/.test(OC));
{
  const fmtPrice = new Function('return ' + OC.match(/function fmtPrice\(v, usd, sym\) \{[\s\S]*?\n  \}/)[0])();
  const fmtAxis = new Function('fmtPrice', 'return ' + OC.match(/function fmtAxis\(v, usd, sym, step\) \{[\s\S]*?\n  \}/)[0])(fmtPrice);
  check('a price-scale label is only as long as the scale needs: $1,714 with gridlines $126 apart, cents when they are cents apart', fmtAxis(1714.0788, 1, 'USDC', 126.5) === '$1,714' && fmtAxis(1503.456, 1, 'USDC', 3) === '$1,503.5' && fmtAxis(12.3456, 1, 'USDC', 0.3) === '$12.35' && fmtAxis(2, 1500, 'WETH', 0.1) === '$3,000', [fmtAxis(1714.0788, 1, 'USDC', 126.5), fmtAxis(1503.456, 1, 'USDC', 3), fmtAxis(12.3456, 1, 'USDC', 0.3), fmtAxis(2, 1500, 'WETH', 0.1)].join(' '));
  check('  ...under a dollar, and in a pool’s own units, it is the full price, unchanged', fmtAxis(0.00001234, 1, 'USDC', 1e-7) === fmtPrice(0.00001234, 1, 'USDC') && fmtAxis(0.5, null, 'WETH', 0.1) === fmtPrice(0.5, null, 'WETH') && fmtAxis(0, 1, 'USDC', 1) === '—');
  check('  ...and only the scale is shortened: the line under the chart and the price line keep fmtPrice', /const yLabels = \[0, 1, 2, 3, 4\]\.map\(\(i\) => fmtAxis\(/.test(OC) && (OC.match(/fmtAxis\(/g) || []).length === 3 && /const say = fmtAxis\(p, quoteUsd\(data\), data\.quote, \(g\.yMax - g\.yMin\) \/ 40\)/.test(OC));
}
check('  ...its drag strips follow the margins the draw left', /box\.style\.setProperty\('--oc-pad-r', P\.r \+ 'px'\); box\.style\.setProperty\('--oc-pad-b', P\.b \+ 'px'\);/.test(OC) && /\.oc-grab-x \{ right: var\(--oc-pad-r, 70px\); height: var\(--oc-pad-b, 46px\); \}/.test(CSS) && /\.oc-grab-y \{ bottom: var\(--oc-pad-b, 46px\); width: calc\(var\(--oc-pad-r, 70px\) - 12px\); \}/.test(CSS));
check('  ...and a drag reads the margins of the chart it is on, not another chart’s', /g\.span \/ Math\.max\(1, g\.W - g\.PAD\.l - g\.PAD\.r\)/.test(OC) && !/g\.W - PAD\.l - PAD\.r/.test(OC));
check('pattern and level labels are drawn at the chart’s own text size', /n = Math\.round\(\(g\.fs \|\| 12\) \* \(wide \? 1\.15 : 1\)\), hh = Math\.round\(n \* 0\.78\)/.test(CT) && /useClose: style === 'line' \|\| cw < 2\.4, fs,/.test(FC) && /useClose: true, fs,/.test(OC));
/* ═══ the pointer on both scales (owner, 2026-12-11: "show the date of where a user is hovering over a chart on the bottom x
   axis and the price on the y axis") ═══ */
{
  const WC = PUB('walletchart.js'), MK = PUB('market.js'), MC = PUB('market.css');
  const MIN = 60e3, mk = (w) => new Function('ms', 'MIN', 'dayOf', 'clock', FC.match(/const slot = [^\n]+\n\s+const stamp = [^\n]+/)[0] + '; return { slot, stamp };')(() => w, MIN, (t) => 'D' + Math.floor(t / 864e5), (t, s) => 'T' + (t % 864e5) / 1000 + (s ? 's' : ''));
  const t = 20000 * 864e5 + 3723e3 + 450;
  check('the live chart reads the pointer as its candle’s start, with its date; seconds on a chart of seconds', mk(300e3).slot(t) === 20000 * 864e5 + 3600e3 && mk(300e3).stamp(mk(300e3).slot(t)) === 'D20000, T3600' && mk(1000).stamp(mk(1000).slot(t)) === 'D20000, T3723s');
  check('  ...a chart of days says the day and the year', mk(864e5).slot(t) === t && /\d{4}/.test(mk(864e5).stamp(t)));
  check('  ...the date on the time scale, kept inside it, and the price on the price scale, beside the volume too', /hv\.when = stamp\(slot\(W\.t0 \+ \(hx \/ plotW\) \* spanMs\)\)/.test(FC) && /hv\.x = clamp\(hx, hv\.w \/ 2, Math\.max\(hv\.w \/ 2, plotW - hv\.w \/ 2\)\)/.test(FC) && /hover\.y < plotH \? lo \+ \(1 - hover\.y \/ priceH\) \* \(hi - lo\) : null, hy = hp > 0 \? hover\.y : null;/.test(FC) && /hv\.y = clamp\(hy, hv\.half, plotH - hv\.half\);/.test(FC));
  check('  ...and on the scales themselves: the price at that height, the date at that place (both charts)', /hover = k \? null : isY \? \{ x: null, y: my \} : \{ x: clamp\(e\.clientX - r\.left, 0, layout\.plotW - 1\), y: null \};/.test(FC) && /hover = isY \? \{ x: null, y: e\.clientY - r\.top \} : \{ x: clamp\(e\.clientX - r\.left, 0, layout\.plotW - 1\), y: null \};/.test(LM));
  check('  ...the line under the chart says the same time, and the newest candle while the pointer is on nothing', /t == null \? 'Newest candle' : stamp\(c && m < 1440 \* MIN \? c\[0\] : slot\(t\)\)/.test(FC));
  check('the Liquidity Map does the same', /hv\.when = dayOf\(hv\.t\) \+ ', ' \+ clock\(hv\.t\)/.test(LM) && /ctx\.fillText\(px\(lo \+ \(1 - hy \/ plotH\) \* \(hi - lo\)\), w - 6, hv\.y\);/.test(LM));
  check('  ...and on both, a scale’s own label is left out where the pointer’s sits, never half covered', /const under = \(yy\) => \(open && yy > open\.y - fs \* 0\.75 && yy < open\.y \+ open\.h \+ fs \* 0\.75\) \|\| \(lpOn && Math\.abs\(yy - yl\) < fs \* 1\.5\) \|\| tags\.some\(\(k\) => Math\.abs\(yy - k\.y\) < fs \* 1\.5\) \|\| \(hv && hv\.y != null && Math\.abs\(yy - hv\.y\) < fs \* 1\.5\);/.test(FC) && /if \(hv && hv\.x != null && Math\.abs\(xx - hv\.x\) < hv\.w \/ 2 \+ fs \* 2\.9\) continue;/.test(FC) && /if \(hv && hv\.y != null && Math\.abs\(yy - hv\.y\) < fs \* 1\.5\) continue;/.test(LM) && /if \(hv && hv\.x != null && Math\.abs\(xx - hv\.x\) < hv\.w \/ 2 \+ fs \* 2\.5\) continue;/.test(LM));
  check('  ...and no chart has a card that pops up over it (owner, 2026-12-12): what the pointer is on is one line under the plot', ![FC, LM, OC, WC].some((d) => /lm-tip|class="wc-tip|className = 'oc-tip'|role="tooltip"/.test(d)) && /'<p class="lm-read"><\/p>'/.test(LM) && /'<div class="oc-read"><\/div>'/.test(OC) && /'<p class="wc-read"><\/p>'/.test(WC) && !/title="Drag/.test(FC + LM + OC));
  check('  ...a tap’s reading stays after the finger lifts, and scrolling the page clears it', [FC, LM, OC, WC].every((d) => /e\.pointerType !== 'touch'|e\.pointerType === 'touch'\) return/.test(d) && /'pointercancel'/.test(d)));
  check('the pool chart says the candle’s date and the pointer’s own price, over the plot, the marks and both scales', /const when = fullTime\(\(q \? q\.t : g\.t0 \+/.test(OC) && /const p = g\.yMin \+ \(1 - \(y - g\.PAD\.t\)/.test(OC) && /show\(y >= g\.PAD\.t && y <= B && x > R \? \{ x: null, y \} : null\)/.test(OC) && /show\(\{ i, x, y: y >= g\.PAD\.t && y <= B \? y : null \}\);/.test(OC) && /plot\.addEventListener\('pointermove', move\);/.test(OC));
  check('  ...its scales’ own labels make way for the two tags, and its handles’ tooltips wait for the keyboard or a long press', /if \(hy == null \|\| Math\.abs\(y - hy\) >= fs \* 1\.5\)/.test(OC) && /if \(dx == null \|\| Math\.abs\(x - dx\) >= \(dw \+ ctx\.measureText\(word\)\.width\) \/ 2 \+ 4\)/.test(OC) && /el\.classList\.contains\('oc-grab'\)\) return;/.test(PUB('tips.js')));
  check('  ...a market cap says it is at today’s supply where it is read, and the numbers say why', /Market cap at today’s supply/.test(OC) && /This chain keeps no archival state/.test(OC) && /<\/table>' \+ capNote\(data\);/.test(OC));
  check('the wallet chart and the Market Data history charts tag the point being read: its date and its value', /const when = dateOf\(q\.ms\)/.test(WC) && /say = fmtAxis\(q\.value, usd\)/.test(WC) && /s\.tag\[0\]\.put\(xLong\(r\[0\], s\.tf\), x, s\.geo\.foot\); s\.tag\[1\]\.put\(s\.fmt\(r\[k\]\)/.test(MK) && /s\.tag\.forEach\(\(t\) => t\.g\.setAttribute\('visibility', 'hidden'\)\)/.test(MK) && /\.mkt-tag rect \{ fill: var\(--text\); \}/.test(MC));
  check('  ...and every guide says so', ['about.html', 'whitepaper.html', 'llms.txt', 'sendy.js'].map(PUB).concat(readFileSync(path.join(ROOT, 'README.md'), 'utf8')).every((d) => /date on the bottom axis/.test(d)));
}
check('the README says how chart text is sized', /\*\*Chart text size:\*\*[^\n]*never under 12px/.test(readFileSync(path.join(ROOT, 'README.md'), 'utf8')));

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
