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
check('the live chart’s price scale is as wide as its widest price, and its time scale as tall as its text', /const AXIS = Math\.max\(56, Math\.ceil\(\(ctx\.measureText\(px\(top \* 1\.01\)\.replace\(\/\\d\/g, '0'\)\)\.width \+ 12\) \/ 6\) \* 6\), plotW = w - AXIS, plotH = h - FOOT;/.test(FC) && /const fs = textPx\(stage\), FOOT = fs \+ 14,/.test(FC));
check('  ...and the two drag strips over the scales follow', /axX\.style\.right = AXIS \+ 'px'; axX\.style\.height = FOOT \+ 'px'; axY\.style\.width = AXIS \+ 'px'; axY\.style\.bottom = FOOT \+ 'px';/.test(FC));
check('the Liquidity Map does the same, with room for the wide band’s highest price', /px\(Math\.max\(near \* 1\.35, yMode === 'own' \? yHi : 0\)\)\.replace\(\/\\d\/g, '0'\)/.test(LM) && /axX\.style\.right = AXIS \+ PROFILE \+ 'px'; axX\.style\.height = FOOT \+ 'px'; axY\.style\.width = AXIS \+ 'px'; axY\.style\.bottom = FOOT \+ 'px';/.test(LM));
check('labels are spaced by the text they hold: fewer price labels on a short chart, time labels a text-width apart', /clamp\(Math\.floor\(priceH \/ \(fs \* 3\.4\)\), 2, 6\)/.test(FC) && /clamp\(Math\.floor\(plotH \/ \(fs \* 3\.4\)\), 2, 6\)/.test(LM) && /\* 7\.7 \* fs <= plotW/.test(FC) && /\* 7 \* fs <= plotW/.test(LM) && /\/ \(6\.2 \* fs\)\)\)\);/.test(OC));
check('the pool chart keeps its least margins and widens them for a draw: the gutter to its widest price, the foot to two lines of text', /const PAD = \{ l: 8, r: 70, t: 12, b: 46 \};/.test(OC) && /const fs = textPx\(cv\), PAD = \{ l: PAD0\.l, r: PAD0\.r, t: PAD0\.t, b: Math\.max\(PAD0\.b, fs \* 2 \+ 22\) \};/.test(OC) && /PAD\.r = Math\.max\(PAD0\.r, Math\.ceil\(Math\.max\(\.\.\.yLabels\.map\(\(s\) => ctx\.measureText\(s\)\.width\)\)\) \+ 12\);/.test(OC));
{
  const fmtPrice = new Function('return ' + OC.match(/function fmtPrice\(v, usd, sym\) \{[\s\S]*?\n  \}/)[0])();
  const fmtAxis = new Function('fmtPrice', 'return ' + OC.match(/function fmtAxis\(v, usd, sym, step\) \{[\s\S]*?\n  \}/)[0])(fmtPrice);
  check('a price-scale label is only as long as the scale needs: $1,714 with gridlines $126 apart, cents when they are cents apart', fmtAxis(1714.0788, 1, 'USDC', 126.5) === '$1,714' && fmtAxis(1503.456, 1, 'USDC', 3) === '$1,503.5' && fmtAxis(12.3456, 1, 'USDC', 0.3) === '$12.35' && fmtAxis(2, 1500, 'WETH', 0.1) === '$3,000', [fmtAxis(1714.0788, 1, 'USDC', 126.5), fmtAxis(1503.456, 1, 'USDC', 3), fmtAxis(12.3456, 1, 'USDC', 0.3), fmtAxis(2, 1500, 'WETH', 0.1)].join(' '));
  check('  ...under a dollar, and in a pool’s own units, it is the full price, unchanged', fmtAxis(0.00001234, 1, 'USDC', 1e-7) === fmtPrice(0.00001234, 1, 'USDC') && fmtAxis(0.5, null, 'WETH', 0.1) === fmtPrice(0.5, null, 'WETH') && fmtAxis(0, 1, 'USDC', 1) === '—');
  check('  ...and only the scale is shortened: the hover card and the price line keep fmtPrice', /const yLabels = \[0, 1, 2, 3, 4\]\.map\(\(i\) => fmtAxis\(/.test(OC) && (OC.match(/fmtAxis\(/g) || []).length === 2);
}
check('  ...its drag strips follow the margins the draw left', /box\.style\.setProperty\('--oc-pad-r', P\.r \+ 'px'\); box\.style\.setProperty\('--oc-pad-b', P\.b \+ 'px'\);/.test(OC) && /\.oc-grab-x \{ right: var\(--oc-pad-r, 70px\); height: var\(--oc-pad-b, 46px\); \}/.test(CSS) && /\.oc-grab-y \{ bottom: var\(--oc-pad-b, 46px\); width: calc\(var\(--oc-pad-r, 70px\) - 12px\); \}/.test(CSS));
check('  ...and a drag reads the margins of the chart it is on, not another chart’s', /g\.span \/ Math\.max\(1, g\.W - g\.PAD\.l - g\.PAD\.r\)/.test(OC) && !/g\.W - PAD\.l - PAD\.r/.test(OC));
check('pattern and level labels are drawn at the chart’s own text size', /n = Math\.round\(\(g\.fs \|\| 12\) \* \(wide \? 1\.15 : 1\)\), hh = Math\.round\(n \* 0\.78\)/.test(CT) && /useClose: style === 'line' \|\| cw < 2\.4, fs,/.test(FC) && /useClose: true, fs,/.test(OC));
check('the README says how chart text is sized', /\*\*Chart text size:\*\*[^\n]*never under 12px/.test(readFileSync(path.join(ROOT, 'README.md'), 'utf8')));

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
