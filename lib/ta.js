'use strict';
/* ===== Chart patterns and signal dots: textbook technical analysis, worked out from a chart's own candles =====
   Owner, 2026-12-09: "auto show patterns on a chart if a user wants … show high probability buy and sell signals with green
   and red dots on the chart that users can toggle on any chart. Make sure users know this is not financial advice and
   everything is a best estimate based on math", then "make it only available to verified Send Users."

   What this is: published, standard definitions (moving averages, RSI, MACD, Bollinger bands, ATR, swing points, the classic
   chart and candlestick patterns) applied to the candles a chart already shows. Nothing is read from anywhere else.
   What it is not: a forecast. No rule here knows what happens next, so the answer never says how likely a dot is to work.
   Instead it counts what happened after the EARLIER dots on the same candles (record), beside what happened after every
   candle (the base rate), and says when that sample is too small to mean anything.

   A dot is placed only on a finished candle, from candles up to and including that one: the swing points behind a divergence
   or a neckline are the ones confirmed by then. The candle still being made never gets a dot.

   Served at GET /api/ta to verified members only (the same gate as Paper Trading), which is why the maths lives on the server
   and not in a public script.

   Owner, 2026-12-11: "Don't make the signals live to users until it has 30 days of data being accurate … Only make both
   features available to the admin account for right now and show coming soon for all other users." So the dots (and the
   record beside them) are answered only to those `signalsFor(me)` says may see them: an admin while they are in testing,
   verified members once lib/predict.js has opened them. Everyone else gets the patterns and `signalsSoon`. */

const MIN_BARS = 60;     // fewer finished candles than this: no analysis, and the answer says so
const WARM = 50;         // the slowest average (EMA 50) needs this many before a dot may be placed
const HORIZON = 10;      // "what happened after": the close this many candles later
const COOL = 6;          // candles before another dot of the same colour
const NEED = 4;          // rules that must agree, one of them something that happened on that candle
const K = 3;             // a swing high is the highest high of the K candles each side of it
const MIN_SAMPLE = 8;    // earlier dots needed before a share is worked out
const MOVE = 0.25;       // a dot is shown only when the move predicted for it is more than this many percent...
const SURE = 70;         // ...and the prediction is the move that had at least this chance, in percent, by the chart's own past
const MIN_PAST = 30;     // earlier candles that chance must be counted from: fewer, and the dot is not shown

const TOL = 1;           // how far (in average true ranges) a swing may sit from the line drawn through its side

const SOON = 'Coming soon. Signals are being tested against live prices and learn from every result. They open once they have 30 days of accurate live record.';
const NOTE = 'Not financial advice. Patterns and dots are a best estimate from maths on this chart’s own candles, using standard technical-analysis rules. They can be wrong and often are. Entertainment only.';

/* ----- the indicators, by their standard definitions ----- */
function sma(a, n) { const out = new Array(a.length).fill(null); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) out[i] = s / n; } return out; }
// seeded with the simple average of the first n values
function ema(a, n) { const out = new Array(a.length).fill(null); if (a.length < n) return out; const k = 2 / (n + 1); let e = 0; for (let i = 0; i < n; i++) e += a[i]; e /= n; out[n - 1] = e; for (let i = n; i < a.length; i++) { e = a[i] * k + e * (1 - k); out[i] = e; } return out; }
// Wilder's RSI
function rsi(c, n) {
  n = n || 14; const out = new Array(c.length).fill(null); if (c.length <= n) return out;
  let g = 0, l = 0; for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n; const val = () => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
  out[n] = val();
  for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; out[i] = val(); }
  return out;
}
function macd(c) {
  const a = ema(c, 12), b = ema(c, 26), line = c.map((_, i) => (a[i] == null || b[i] == null ? null : a[i] - b[i])), sig = new Array(c.length).fill(null);
  const start = line.findIndex((x) => x != null);
  if (start >= 0) { const s = ema(line.slice(start), 9); for (let i = 0; i < s.length; i++) sig[start + i] = s[i]; }
  return { line, sig };
}
function bollinger(c, n, k) {
  n = n || 20; k = k || 2; const mid = sma(c, n), up = new Array(c.length).fill(null), lo = new Array(c.length).fill(null);
  for (let i = n - 1; i < c.length; i++) { let v = 0; for (let j = i - n + 1; j <= i; j++) v += (c[j] - mid[i]) * (c[j] - mid[i]); const sd = Math.sqrt(v / n); up[i] = mid[i] + k * sd; lo[i] = mid[i] - k * sd; }
  return { mid, up, lo };
}
// Wilder's average true range
function atr(h, l, c, n) {
  n = n || 14; const out = new Array(c.length).fill(null); if (c.length <= n) return out;
  const tr = (i) => Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
  let a = 0; for (let i = 1; i <= n; i++) a += tr(i); a /= n; out[n] = a;
  for (let i = n + 1; i < c.length; i++) { a = (a * (n - 1) + tr(i)) / n; out[i] = a; }
  return out;
}
// the least-squares line through points [x, y]
function fit(pts) {
  const n = pts.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of pts) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const d = n * sxx - sx * sx, b = d ? (n * sxy - sx * sy) / d : 0, a = (sy - b * sx) / n;
  return { a, b, at: (x) => a + b * x };
}

/* ----- candlestick patterns on candle j (standard shapes; each needs the move before it that gives it meaning) ----- */
function candleAt(j, O, H, L, C, A) {
  if (j < 5 || A[j] == null) return null;
  const body = (i) => Math.abs(C[i] - O[i]), range = (i) => H[i] - L[i], green = (i) => C[i] > O[i], red = (i) => C[i] < O[i];
  const upper = H[j] - Math.max(O[j], C[j]), lower = Math.min(O[j], C[j]) - L[j], a = A[j];
  // the move before it must be a real one: at least one average range over the three candles before
  const fell = C[j - 4] - C[j - 1] >= a, rose = C[j - 1] - C[j - 4] >= a;
  if (fell && red(j - 1) && green(j) && O[j] <= C[j - 1] && C[j] >= O[j - 1] && body(j) > body(j - 1) && body(j) >= 0.4 * a) return { dir: 'up', name: 'Bullish engulfing' };
  if (rose && green(j - 1) && red(j) && O[j] >= C[j - 1] && C[j] <= O[j - 1] && body(j) > body(j - 1) && body(j) >= 0.4 * a) return { dir: 'down', name: 'Bearish engulfing' };
  if (fell && range(j) >= 0.8 * a && lower >= 2 * body(j) && upper <= 0.25 * range(j) && body(j) > 0) return { dir: 'up', name: 'Hammer' };
  if (rose && range(j) >= 0.8 * a && upper >= 2 * body(j) && lower <= 0.25 * range(j) && body(j) > 0) return { dir: 'down', name: 'Shooting star' };
  const mid2 = (O[j - 2] + C[j - 2]) / 2;
  if (C[j - 5] - C[j - 2] >= a && red(j - 2) && body(j - 2) >= 0.7 * a && body(j - 1) <= 0.35 * body(j - 2) && green(j) && C[j] > mid2) return { dir: 'up', name: 'Morning star' };
  if (C[j - 2] - C[j - 5] >= a && green(j - 2) && body(j - 2) >= 0.7 * a && body(j - 1) <= 0.35 * body(j - 2) && red(j) && C[j] < mid2) return { dir: 'down', name: 'Evening star' };
  return null;
}

const RULES = {
  emaX: ['EMA 9 crossed above EMA 21', 'EMA 9 crossed below EMA 21'],
  macdX: ['MACD crossed above its signal line', 'MACD crossed below its signal line'],
  rsiT: ['RSI 14 climbed back above 30', 'RSI 14 fell back below 70'],
  bb: ['closed back above the lower Bollinger band', 'closed back below the upper Bollinger band'],
  brk: ['closed above the highest high of the 20 candles before', 'closed below the lowest low of the 20 candles before'],
  div: ['bullish RSI divergence: a lower low in price, a higher low in RSI', 'bearish RSI divergence: a higher high in price, a lower high in RSI'],
  trend: ['uptrend: close and EMA 21 both above EMA 50', 'downtrend: close and EMA 21 both below EMA 50'],
  rsi50: ['RSI 14 above 50', 'RSI 14 below 50'],
  macdS: ['MACD above its signal line', 'MACD below its signal line'],
  vol: ['volume over 1.5 times its 20-candle average', 'volume over 1.5 times its 20-candle average'],
};
// things that happen ON a candle (a dot needs one of these on its own candle); the rest are states that agree or do not
const EVENTS = new Set(['emaX', 'macdX', 'rsiT', 'bb', 'brk', 'div', 'candle', 'pat']);

function analyse(raw, opts) {
  opts = opts || {};
  const tfMs = Number(opts.tfMs) || 0, nowMs = Number(opts.now) || 0;
  let cs = (raw || []).filter((c) => c && Number.isFinite(c[0]) && c[1] > 0 && c[2] > 0 && c[3] > 0 && c[4] > 0 && c[2] >= c[3]);
  // the candle still being made is left out
  if (cs.length && tfMs && nowMs && cs[cs.length - 1][0] + tfMs > nowMs) cs = cs.slice(0, -1);
  const n = cs.length;
  const out = { ok: false, why: null, n, horizon: HORIZON, need: NEED, from: n ? cs[0][0] : null, to: n ? cs[n - 1][0] : null, patterns: [], levels: [], marks: [], signals: [], record: null, now: null, wide: null, note: NOTE };
  if (n < MIN_BARS) { out.why = 'Only ' + n + ' finished candle' + (n === 1 ? '' : 's') + ' on this chart: the maths needs ' + MIN_BARS + '.'; return out; }
  const T = cs.map((c) => c[0]), O = cs.map((c) => c[1]), H = cs.map((c) => c[2]), L = cs.map((c) => c[3]), C = cs.map((c) => c[4]);
  const V = cs.map((c) => (Number.isFinite(c[5]) && c[5] >= 0 ? c[5] : null));
  const hasVol = V.filter((v) => v != null && v > 0).length >= n * 0.8;
  const e9 = ema(C, 9), e21 = ema(C, 21), e50 = ema(C, 50), R = rsi(C, 14), M = macd(C), B = bollinger(C, 20, 2), A = atr(H, L, C, 14);
  const VS = hasVol ? sma(V.map((v) => v || 0), 20) : null;
  const last = n - 1;

  /* ----- one walk through the candles: swing points as they are confirmed, and what each finished candle's rules say ----- */
  const sw = [];                       // alternating swing highs and lows: { i, p, type, at (the candle that confirmed it) }
  const found = [];                    // double tops and bottoms, head and shoulders: kept as they form, break or fail
  const sigs = [], marks = [];
  const recent = { up: [], down: [] }; // events of the last three candles: [candle, rule, words]
  const lastDot = { up: -1e9, down: -1e9 };
  const hi = (a, b) => { let m = -Infinity; for (let i = Math.max(0, a); i <= b; i++) if (H[i] > m) m = H[i]; return m; };
  const lo = (a, b) => { let m = Infinity; for (let i = Math.max(0, a); i <= b; i++) if (L[i] < m) m = L[i]; return m; };
  const pt = (s) => [T[s.i], s.p];

  function shapes(j) {
    // called when a swing is confirmed at candle j: does the newest run of swings make a classic reversal shape?
    const a = A[j]; if (a == null) return;
    const m = sw.length, s = (k) => sw[m - k];
    if (m >= 4) {
      const [p0, p1, p2, p3] = [s(4), s(3), s(2), s(1)];   // lead-in, first peak, the dip between, second peak (or the mirror)
      const top = p3.type === 'H', h = top ? Math.min(p1.p, p3.p) - p2.p : p2.p - Math.max(p1.p, p3.p);
      const came = top ? p2.p - p0.p : p0.p - p2.p;        // the move that led in: from below for a top, from above for a bottom
      if (h >= 2 * a && Math.abs(p1.p - p3.p) <= 0.2 * h && p3.i - p1.i >= 6 && came >= 0.5 * h) {
        found.push({ id: (top ? 'dt' : 'db') + p3.i, kind: top ? 'double-top' : 'double-bottom', name: top ? 'Double top' : 'Double bottom', bias: top ? 'down' : 'up', state: 'forming', pts: [p1, p2, p3], last: p3.i, made: j,
          neck: () => p2.p, height: h, edge: top ? Math.max(p1.p, p3.p) : Math.min(p1.p, p3.p),
          what: 'Two ' + (top ? 'highs' : 'lows') + ' within a fifth of the pattern’s height of each other, ' + (p3.i - p1.i) + ' candles apart. It counts once a candle closes ' + (top ? 'below' : 'above') + ' the ' + (top ? 'low' : 'high') + ' between them (the neckline).' });
      }
    }
    if (m >= 6) {
      const [p0, ls, n1, hd, n2, rs] = [s(6), s(5), s(4), s(3), s(2), s(1)];
      const top = rs.type === 'H', sgn = top ? 1 : -1, neckMid = (n1.p + n2.p) / 2, h = sgn * (hd.p - neckMid);
      const shoulders = sgn * (hd.p - (top ? Math.max(ls.p, rs.p) : Math.min(ls.p, rs.p)));
      if (h >= 2.5 * a && shoulders >= 0.15 * h && Math.abs(ls.p - rs.p) <= 0.35 * h && Math.abs(n1.p - n2.p) <= 0.4 * h && sgn * (n1.p - p0.p) >= 0.3 * h) {
        const slope = (n2.p - n1.p) / (n2.i - n1.i);
        found.push({ id: (top ? 'hs' : 'ihs') + rs.i, kind: top ? 'head-shoulders' : 'inverse-head-shoulders', name: top ? 'Head and shoulders' : 'Inverse head and shoulders', bias: top ? 'down' : 'up', state: 'forming', pts: [ls, n1, hd, n2, rs], last: rs.i, made: j,
          neck: (i) => n1.p + slope * (i - n1.i), neckFrom: n1, height: h, edge: hd.p,
          what: 'A ' + (top ? 'peak' : 'low') + ' (the head) between two ' + (top ? 'lower peaks' : 'higher lows') + ' (the shoulders). It counts once a candle closes ' + (top ? 'below' : 'above') + ' the line through the two ' + (top ? 'dips' : 'bounces') + ' (the neckline).' });
      }
    }
  }

  for (let j = 0; j < n; j++) {
    const ev = { up: [], down: [] };
    /* a swing at j - K is confirmed now: K candles have passed without beating it */
    const m = j - K;
    if (m >= K) {
      const isH = H[m] > hi(m - K, m - 1) && H[m] >= hi(m + 1, m + K), isL = L[m] < lo(m - K, m - 1) && L[m] <= lo(m + 1, m + K);
      const prev = sw[sw.length - 1];
      let type = isH && isL ? (prev && prev.type === 'H' ? 'L' : 'H') : isH ? 'H' : isL ? 'L' : null;
      if (type) {
        const p = type === 'H' ? H[m] : L[m];
        let added = false;
        if (prev && prev.type === type) { if (type === 'H' ? p > prev.p : p < prev.p) { sw[sw.length - 1] = { i: m, p, type, at: j }; added = true; } }
        else { sw.push({ i: m, p, type, at: j }); added = true; }
        if (added) {
          shapes(j);
          // divergence: this swing against the one of the same kind before it
          const a = sw[sw.length - 3], b = sw[sw.length - 1];
          if (a && R[a.i] != null && R[b.i] != null && b.i - a.i <= 60) {
            if (type === 'L' && b.p < a.p && R[b.i] > R[a.i] + 2 && R[a.i] < 40) ev.up.push(['div', RULES.div[0]]);
            if (type === 'H' && b.p > a.p && R[b.i] < R[a.i] - 2 && R[a.i] > 60) ev.down.push(['div', RULES.div[1]]);
          }
        }
      }
    }
    /* the reversal shapes: has this close broken a neckline, or undone the shape? */
    for (const f of found) {
      if (f.state !== 'forming' || j <= f.made) continue;
      const up = f.bias === 'up', nk = f.neck(j);
      if (up ? C[j] > nk : C[j] < nk) { f.state = 'confirmed'; f.brokeAt = j; f.level = nk; f.target = up ? nk + f.height : nk - f.height; ev[up ? 'up' : 'down'].push(['pat', f.name.toLowerCase() + ': closed ' + (up ? 'above' : 'below') + ' its neckline']); }
      else if (up ? C[j] < f.edge : C[j] > f.edge) f.state = 'failed';
      else if (j - f.last > 60) f.state = 'failed';
    }
    if (j < 1) continue;
    const X = (a, b, i) => a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null;
    if (X(e9, e21, j)) { if (e9[j] > e21[j] && e9[j - 1] <= e21[j - 1]) ev.up.push(['emaX', RULES.emaX[0]]); if (e9[j] < e21[j] && e9[j - 1] >= e21[j - 1]) ev.down.push(['emaX', RULES.emaX[1]]); }
    if (X(M.line, M.sig, j)) { if (M.line[j] > M.sig[j] && M.line[j - 1] <= M.sig[j - 1]) ev.up.push(['macdX', RULES.macdX[0]]); if (M.line[j] < M.sig[j] && M.line[j - 1] >= M.sig[j - 1]) ev.down.push(['macdX', RULES.macdX[1]]); }
    if (R[j] != null && R[j - 1] != null) { if (R[j] > 30 && R[j - 1] <= 30) ev.up.push(['rsiT', RULES.rsiT[0]]); if (R[j] < 70 && R[j - 1] >= 70) ev.down.push(['rsiT', RULES.rsiT[1]]); }
    if (B.lo[j] != null && B.lo[j - 1] != null) { if (C[j - 1] < B.lo[j - 1] && C[j] > B.lo[j]) ev.up.push(['bb', RULES.bb[0]]); if (C[j - 1] > B.up[j - 1] && C[j] < B.up[j]) ev.down.push(['bb', RULES.bb[1]]); }
    if (j >= 20) { if (C[j] > hi(j - 20, j - 1)) ev.up.push(['brk', RULES.brk[0]]); if (C[j] < lo(j - 20, j - 1)) ev.down.push(['brk', RULES.brk[1]]); }
    const cd = candleAt(j, O, H, L, C, A);
    if (cd) { ev[cd.dir].push(['candle', cd.name.toLowerCase() + ' candle']); marks.push({ t: T[j], p: cd.dir === 'up' ? L[j] : H[j], close: C[j], dir: cd.dir, name: cd.name }); }

    for (const dir of ['up', 'down']) {
      const k = dir === 'up' ? 0 : 1, sgn = k ? -1 : 1, rec = recent[dir];
      for (const e of ev[dir]) rec.push([j, e[0], e[1]]);
      while (rec.length && rec[0][0] < j - 2) rec.shift();
      if (j < WARM || !ev[dir].length || e50[j] == null) continue;
      // an event of the other colour on this same candle: the rules disagree, so no dot
      if (ev[dir === 'up' ? 'down' : 'up'].length) continue;
      if (j - lastDot[dir] < COOL) continue;
      const rules = new Map();
      for (const e of rec) if (!rules.has(e[1])) rules.set(e[1], e[2] + (e[0] < j ? ' (' + (j - e[0]) + ' candle' + (j - e[0] === 1 ? '' : 's') + ' earlier)' : ''));
      if (sgn * (C[j] - e50[j]) > 0 && sgn * (e21[j] - e50[j]) > 0) rules.set('trend', RULES.trend[k]);
      if (R[j] != null && sgn * (R[j] - 50) > 0) rules.set('rsi50', RULES.rsi50[k]);
      if (!rules.has('macdX') && M.line[j] != null && M.sig[j] != null && sgn * (M.line[j] - M.sig[j]) > 0) rules.set('macdS', RULES.macdS[k]);
      if (VS && VS[j] != null && VS[j] > 0 && V[j] != null && V[j] > 1.5 * VS[j]) rules.set('vol', RULES.vol[k]);
      if (rules.size < NEED) continue;
      lastDot[dir] = j;
      sigs.push({ i: j, t: T[j], p: dir === 'up' ? L[j] : H[j], close: C[j], dir, n: rules.size, rules: [...rules.values()], ids: [...rules.keys()] });
    }
  }

  /* ----- the move predicted for each dot, and only the dots worth showing (owner, 2026-12-11: "only show signals if it's a high
     probability to move over 1%", then "make it scale in size based on how big the predicted move is and only show if more
     than a .25% move") -----
     With `strong`, each dot carries `move.pct`: how far its way price has a SURE% chance of going at some point in the next
     HORIZON candles. It is counted from this chart: the furthest run its way after every earlier candle whose HORIZON candles
     had finished by the dot's own, each in the average true range of its time, and the distance SURE% of them reached, set
     against the range at the dot (so a chart that has gone quiet is not judged by its wild days). A dot is given only when that
     is more than MOVE%. No later candle plays a part. It says how far price tends to travel here, not that it goes the dot's
     way first: `clean` counts the ones that got there before going as far against. Without `strong` every dot is given: what
     the learning scorer (lib/predict.js) reads and scores. */
  if (opts.strong) {
    const far = (i, up) => { let m = 0; for (let j = i + 1; j <= i + HORIZON; j++) m = Math.max(m, up ? H[j] - C[i] : C[i] - L[j]); return m; };
    const runs = { up: [], down: [] };   // for each candle with HORIZON after it, its furthest run each way, in its own average true ranges
    for (let i = 0; i + HORIZON <= last; i++) for (const d of ['up', 'down']) runs[d].push(A[i] > 0 ? far(i, d === 'up') / A[i] : null);
    const kept = [], mv = { min: MOVE, sure: SURE, horizon: HORIZON, shown: 0, hidden: 0, n: 0, good: 0, clean: 0 };
    for (const s of sigs) {
      const up = s.dir === 'up', past = s.i >= HORIZON ? runs[s.dir].slice(0, s.i - HORIZON + 1).filter((r) => r != null).sort((x, y) => y - x) : [], k = past.length;
      const step = k >= MIN_PAST && A[s.i] > 0 ? past[Math.ceil(k * SURE / 100) - 1] * A[s.i] : 0, pct = (step / C[s.i]) * 100;
      if (!(pct > MOVE)) { mv.hidden++; continue; }
      // what came of it: did price go that far its way, and did it get there before going as far against
      let moved = false, clean = null;
      for (let j = s.i + 1; j <= Math.min(last, s.i + HORIZON) && !moved; j++) {
        const way = (up ? H[j] - C[s.i] : C[s.i] - L[j]) >= step, against = (up ? C[s.i] - L[j] : H[j] - C[s.i]) >= step;
        if (way) moved = true;
        if (clean == null && (way || against)) clean = way && !against;   // both on one candle: which came first is not known, so it is not counted as clean
      }
      const done = s.i + HORIZON <= last;
      s.move = { pct, n: k }; s.moved = moved ? true : done ? false : null;
      if (done) { mv.n++; if (moved) mv.good++; if (clean) mv.clean++; }
      kept.push(s);
    }
    mv.shown = kept.length;
    sigs.length = 0; sigs.push(...kept); out.move = mv;
  }

  /* ----- what happened after each dot that has HORIZON candles after it, and after every candle (the base rate) ----- */
  const rec = { up: { n: 0, good: 0, mv: [] }, down: { n: 0, good: 0, mv: [] } };
  for (const s of sigs) {
    if (s.i + HORIZON > last) { s.after = null; s.hit = null; continue; }
    const mv = (C[s.i + HORIZON] / C[s.i] - 1) * 100; s.after = Math.round(mv * 100) / 100;
    s.hit = s.dir === 'up' ? mv > 0 : mv < 0;   // did the close go the dot's way
    rec[s.dir].n++; rec[s.dir].mv.push(mv); if (s.hit) rec[s.dir].good++;
  }
  let bn = 0, bu = 0, bd = 0;
  for (let i = WARM; i + HORIZON <= last; i++) { bn++; if (C[i + HORIZON] > C[i]) bu++; else if (C[i + HORIZON] < C[i]) bd++; }
  const share = (r) => (r.n >= MIN_SAMPLE ? Math.round((r.good / r.n) * 100) : null);
  const why = (r) => (r.n >= MIN_SAMPLE ? null : r.n + ' earlier dot' + (r.n === 1 ? '' : 's') + ' with ' + HORIZON + ' candles after ' + (r.n === 1 ? 'it' : 'them') + ': too few to count (' + MIN_SAMPLE + ' needed).');
  const base = { n: bn, upPct: bn ? Math.round((bu / bn) * 100) : null, downPct: bn ? Math.round((bd / bn) * 100) : null };
  const median = (a) => { const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  /* What the earlier dots on this chart suggest for a new one (owner, 2026-12-09: "try to be predictive but honest"). An
     estimate is given only when there is something honest to give: enough earlier dots of that colour, a share of them
     better than any candle's, and a middle move that went the dot's way. Otherwise the answer is the reason there is none.
     It is this chart's own past carried forward: a small sample, and it can be wrong. */
  const est = (dir, r, basePct) => {
    const word = dir === 'up' ? 'green' : 'red', way = dir === 'up' ? 'higher' : 'lower';
    if (r.n < MIN_SAMPLE) return { ok: false, why: 'No estimate: ' + r.n + ' earlier ' + word + ' dot' + (r.n === 1 ? '' : 's') + ' with ' + HORIZON + ' candles after ' + (r.n === 1 ? 'it' : 'them') + ' on this chart, and ' + MIN_SAMPLE + ' are needed.' };
    const pct = Math.round((r.good / r.n) * 100), med = Math.round(median(r.mv) * 100) / 100;
    if (basePct == null || pct <= basePct) return { ok: false, why: 'No estimate: ' + r.good + ' of ' + r.n + ' earlier ' + word + ' dots on this chart were followed by a ' + way + ' close (' + pct + '%), no better than any candle (' + (basePct == null ? 'unknown' : basePct + '%') + ').' };
    if (dir === 'up' ? !(med > 0) : !(med < 0)) return { ok: false, why: 'No estimate: the middle move after earlier ' + word + ' dots on this chart was ' + (med > 0 ? '+' : '') + med + '%, not ' + way + '.' };
    return { ok: true, n: r.n, good: r.good, pct, basePct, med, horizon: HORIZON };
  };
  out.record = {
    horizon: HORIZON, minSample: MIN_SAMPLE,
    up: { n: rec.up.n, good: rec.up.good, pct: share(rec.up), why: why(rec.up), est: est('up', rec.up, base.upPct) },
    down: { n: rec.down.n, good: rec.down.good, pct: share(rec.down), why: why(rec.down), est: est('down', rec.down, base.downPct) },
    base,
    note: 'A count over the candles on this chart only: a small sample of the past, not a forecast.',
  };
  out.signals = sigs.map((s) => ({ t: s.t, p: s.p, close: s.close, dir: s.dir, n: s.n, rules: s.rules, ids: s.ids, after: s.after, hit: s.hit, ...(s.move ? { move: s.move, moved: s.moved } : {}) }));
  out.marks = marks.slice(-40);

  /* ----- the patterns to draw: the reversal shapes that held, and the structure the newest swings make -----
     `runs` names the lines (by their place in `lines`) that reach the newest candle, which the chart carries on into the
     time to come (owner, 2026-12-11: "extend the patterns into the full quantum lean future time frames"): a neckline not
     yet broken, a shape's two sides, a flag's band. A flag's pole and a broken neckline are done, and stop where they end. */
  const a = A[last];
  for (const f of found) {
    if (f.state === 'failed' || last - f.last > 80) continue;
    const lines = [], pts = f.pts.map(pt);
    if (f.neckFrom) lines.push([[T[f.neckFrom.i], f.neck(f.neckFrom.i)], [T[f.brokeAt != null ? f.brokeAt : last], f.neck(f.brokeAt != null ? f.brokeAt : last)]]);
    else lines.push([[T[f.pts[0].i], f.neck()], [T[f.brokeAt != null ? f.brokeAt : last], f.neck()]]);
    out.patterns.push({ id: f.id, kind: f.kind, name: f.name, bias: f.bias, state: f.state, from: T[f.pts[0].i], to: T[f.brokeAt != null ? f.brokeAt : f.last], path: pts, lines, runs: f.brokeAt == null ? [0] : [], level: f.state === 'confirmed' ? f.level : f.neck(last), target: f.state === 'confirmed' ? f.target : null, what: f.what });
  }
  // keep the newest of each kind, four at most
  { const seen = new Set(), keep = []; for (const p of out.patterns.slice().reverse()) { if (seen.has(p.kind)) continue; seen.add(p.kind); keep.push(p); } out.patterns = keep.slice(0, 4).reverse(); }

  const struct = structure(sw, { T, H, L, C, a, last });
  if (struct) out.patterns.push(struct);
  const flag = flagAt({ T, H, L, C, A, last });
  if (flag) out.patterns.push(flag);
  // zoomed out: the same shapes looked for on the wider view, beside the ones above
  const ws = Math.min(WIDE_MAX, Math.floor(Number(opts.wide) || 0));
  if (ws >= 2) {
    // the widest step asked for that leaves enough whole blocks for the maths: a chart with fewer candles is read a step narrower
    let w = null, k = ws; for (; k >= 2; k--) { w = widePatterns(cs, k, tfMs || stepOf(T)); if (w.ok) break; }
    out.wide = w.ok ? { asked: ws, scale: k, ok: true, blocks: w.blocks, why: null } : { asked: ws, scale: null, ok: false, blocks: w.blocks, why: 'Only ' + n + ' finished candles on this chart: the wider view needs ' + 2 * MIN_BARS + '.' };
    for (const p of w.patterns) out.patterns.push(p);
  }

  /* ----- support and resistance: prices where three or more swings turned ----- */
  if (a) {
    const pool = sw.slice(-40).sort((x, y) => x.p - y.p), groups = [];
    for (const s of pool) { const g = groups[groups.length - 1]; if (g && s.p - g.sum / g.n <= 0.5 * a) { g.sum += s.p; g.n++; g.lastI = Math.max(g.lastI, s.i); } else groups.push({ sum: s.p, n: 1, lastI: s.i }); }
    out.levels = groups.filter((g) => g.n >= 3).sort((x, y) => y.n - x.n || y.lastI - x.lastI).slice(0, 4)
      .map((g) => { const p = g.sum / g.n; return { p, touches: g.n, kind: p <= C[last] ? 'support' : 'resistance' }; }).sort((x, y) => y.p - x.p);
  }

  const trend = e50[last] == null ? null : C[last] > e50[last] && e21[last] > e50[last] ? 'up' : C[last] < e50[last] && e21[last] < e50[last] ? 'down' : 'sideways';
  out.now = { close: C[last], at: T[last], trend, rsi: R[last] == null ? null : Math.round(R[last] * 10) / 10, ema9: e9[last], ema21: e21[last], ema50: e50[last], macd: M.line[last], macdSignal: M.sig[last], bbUp: B.up[last], bbLo: B.lo[last], atr: a, volume: hasVol };
  out.ok = true;
  return out;
}

/* The same shapes on a wider view (owner, 2026-12-09: "if a user zooms out re-adjust the patterns to show all the patterns
   on the bigger view"). Zoomed out, a chart shows several times the candles, and the shapes worth seeing are several
   times the size. So the finished candles are joined into blocks of `s`, on round times as a wider chart's candles would
   be, the same rules are run on the blocks, and what they find is handed back in the chart's own times, each swing on
   the very candle that made it. Only whole blocks count: the block still being filled is left out, so a wide shape
   changes once every `s` candles and never candle by candle. Too few whole blocks: no wide shapes, and the reason. */
const WIDE_MAX = 12;
function stepOf(T) { const d = []; for (let i = 1; i < Math.min(T.length, 40); i++) d.push(T[i] - T[i - 1]); d.sort((x, y) => x - y); return d.length ? d[d.length >> 1] : 0; }
function widePatterns(cs, s, step) {
  const none = (why, blocks) => ({ ok: false, why, blocks: blocks || 0, patterns: [] });
  if (!(step > 0) || !cs.length) return none('The width of this chart’s candles is not known, so the wider view was not read.');
  const ms = s * step, blocks = [], at = new Map();   // a block's start → the block, and the candles that made its high and its low
  for (const c of cs) {
    const t = Math.floor(c[0] / ms) * ms, b = blocks[blocks.length - 1], v = Number.isFinite(c[5]) && c[5] >= 0 ? c[5] : null;
    if (b && b[0] === t) { const m = at.get(t); if (c[2] > b[2]) { b[2] = c[2]; m.hi = c[0]; } if (c[3] < b[3]) { b[3] = c[3]; m.lo = c[0]; } b[4] = c[4]; b[5] = b[5] == null || v == null ? null : b[5] + v; }
    else { const nb = [t, c[1], c[2], c[3], c[4], v]; blocks.push(nb); at.set(t, { b: nb, hi: c[0], lo: c[0] }); }
  }
  const lastT = cs[cs.length - 1][0];
  if (blocks.length && lastT + step < blocks[blocks.length - 1][0] + ms) blocks.pop();   // the block still being filled
  const a = analyse(blocks, {});
  if (!a.ok) return none('Only ' + blocks.length + ' whole block' + (blocks.length === 1 ? '' : 's') + ' of ' + s + ' candles on this chart: the wider view needs ' + MIN_BARS + '.', blocks.length);
  const mid = (t) => Math.min(lastT, t + (ms - step) / 2);   // a block's middle, in the chart's own candle times
  const spot = ([t, p]) => { const m = at.get(t); return [m ? (p === m.b[2] ? m.hi : p === m.b[3] ? m.lo : mid(t)) : t, p]; };
  const patterns = a.patterns.map((p) => Object.assign({}, p, { id: 'w' + s + ':' + p.id, scale: s, from: p.from, to: Math.min(lastT, p.to + ms - step),
    path: p.path ? p.path.map(spot) : null, lines: p.lines.map((l) => l.map(([t, v]) => [mid(t), v])), heart: p.heart ? p.heart.map(([t, v]) => [mid(t), v]) : null,
    what: p.what + ' Read on the wider view, where each step is ' + s + ' candles.' }));
  return { ok: true, why: null, blocks: blocks.length, patterns };
}

/* The structure the newest swings make: lines through the swing highs and the swing lows, named by how the two lines lean.
   A shape is named only when the swings sit on their lines and the closes stayed between them. */
function structure(sw, d) {
  if (!d.a) return null;
  // the widest run of the newest swings that makes a shape: eight of them, then seven, six, five
  for (let k = 8; k >= 5; k--) { const r = structureOf(sw.filter((s) => d.last - s.i <= 120).slice(-k), d); if (r) return r; }
  return null;
}
function structureOf(pool, d) {
  const { T, C, a, last } = d, hs = pool.filter((s) => s.type === 'H'), ls = pool.filter((s) => s.type === 'L');
  if (hs.length < 2 || ls.length < 2 || hs.length + ls.length < 5) return null;
  const fh = fit(hs.map((s) => [s.i, s.p])), fl = fit(ls.map((s) => [s.i, s.p]));
  const off = (f, set) => Math.max(...set.map((s) => Math.abs(s.p - f.at(s.i))));
  if (off(fh, hs) > TOL * a || off(fl, ls) > TOL * a) return null;
  const i0 = Math.min(hs[0].i, ls[0].i), w0 = fh.at(i0) - fl.at(i0), w1 = fh.at(last) - fl.at(last);
  if (w0 <= 0 || w1 <= 0 || last - i0 < 15) return null;
  // the closes kept to the band until the last three candles (those are where a break shows)
  let outside = 0; for (let i = i0; i <= last - 3; i++) if (C[i] > fh.at(i) + 0.5 * a || C[i] < fl.at(i) - 0.5 * a) outside++;
  if (outside > (last - i0) * 0.08) return null;
  const F = 0.025, sh = fh.b / a, sl = fl.b / a, flatH = Math.abs(sh) < F, flatL = Math.abs(sl) < F, r = w1 / w0;
  let kind = null, name = null, bias = 'none', what = '';
  if (flatH && flatL) { kind = 'range'; name = 'Range (rectangle)'; what = 'Swing highs and swing lows each near one price: a sideways range.'; }
  else if (flatH && sl >= F) { kind = 'ascending-triangle'; name = 'Ascending triangle'; bias = 'up'; what = 'Flat highs with rising lows. The textbook reads it as leaning up until the flat line gives way or the lows break.'; }
  else if (flatL && sh <= -F) { kind = 'descending-triangle'; name = 'Descending triangle'; bias = 'down'; what = 'Flat lows with falling highs. The textbook reads it as leaning down until the flat line gives way or the highs break.'; }
  else if (sh <= -F && sl >= F) { kind = 'symmetrical-triangle'; name = 'Symmetrical triangle'; what = 'Falling highs and rising lows squeezing together. It leans neither way until one line breaks.'; }
  else if (sh >= F && sl >= F) {
    if (r < 0.7) { kind = 'rising-wedge'; name = 'Rising wedge'; bias = 'down'; what = 'Highs and lows both rising but squeezing together. The textbook reads a rising wedge as leaning down.'; }
    else if (r <= 1.3) { kind = 'rising-channel'; name = 'Rising channel'; bias = 'up'; what = 'Highs and lows rising side by side: an uptrend, for as long as the lower line holds.'; }
  } else if (sh <= -F && sl <= -F) {
    if (r < 0.7) { kind = 'falling-wedge'; name = 'Falling wedge'; bias = 'up'; what = 'Highs and lows both falling but squeezing together. The textbook reads a falling wedge as leaning up.'; }
    else if (r <= 1.3) { kind = 'falling-channel'; name = 'Falling channel'; bias = 'down'; what = 'Highs and lows falling side by side: a downtrend, for as long as the upper line holds.'; }
  }
  if (!kind) return null;
  const up = C[last] > fh.at(last) + 0.25 * a, down = C[last] < fl.at(last) - 0.25 * a;
  /* the heart line: halfway between a shape's two sides, all the way along. First on wedges (owner, 2026-12-11: "show the
     heart line on wedge signals"), then on every shape that has two sides ("Show the heart lines on all signals that have
     one"): ranges, triangles, wedges and channels here, and a flag's band below. A shape with no two sides has none. */
  const half = (i) => (fh.at(i) + fl.at(i)) / 2, heart = [[T[i0], half(i0)], [T[last], half(last)]];
  return { id: kind + i0, kind, name, bias, state: up ? 'broke-up' : down ? 'broke-down' : 'forming', from: T[i0], to: T[last],
    path: null, lines: [[[T[i0], fh.at(i0)], [T[last], fh.at(last)]], [[T[i0], fl.at(i0)], [T[last], fl.at(last)]]], runs: [0, 1],
    level: up ? fh.at(last) : down ? fl.at(last) : null, target: up ? fh.at(last) + w0 : down ? fl.at(last) - w0 : null,
    heart, what: what + ' Drawn through ' + hs.length + ' swing highs and ' + ls.length + ' swing lows. The dashed heart line is halfway between the two sides.' };
}

/* A flag: a fast move (the pole) and then a tight drift against it. Looked for at the newest candles only. */
function flagAt(d) {
  const { T, H, L, C, A, last } = d, a = A[last]; if (!a || last < 40) return null;
  for (let fl = 18; fl >= 6; fl--) {
    const f0 = last - fl + 1;
    for (let pl = 4; pl <= 12; pl++) {
      const p0 = f0 - pl; if (p0 < 1) break;
      const move = C[f0 - 1] - C[p0 - 1], sgn = move > 0 ? 1 : -1;
      if (Math.abs(move) < 4 * a) continue;
      let top = -Infinity, bot = Infinity; for (let i = f0; i <= last; i++) { if (H[i] > top) top = H[i]; if (L[i] < bot) bot = L[i]; }
      if (top - bot > 0.5 * Math.abs(move)) continue;
      // it gave back no more than half the pole, and has not run on past the pole's end
      const back = sgn > 0 ? C[f0 - 1] - bot : top - C[f0 - 1], on = sgn > 0 ? top - C[f0 - 1] : C[f0 - 1] - bot;
      if (back > 0.5 * Math.abs(move) || on > 0.6 * a) continue;
      const idx = []; for (let i = f0; i <= last; i++) idx.push(i);
      const fh = fit(idx.map((i) => [i, H[i]])), fw = fit(idx.map((i) => [i, L[i]]));
      if (sgn * (fh.b + fw.b) > 0.02 * a) continue;   // the drift must not lean the pole's way
      return { id: 'flag' + f0, kind: sgn > 0 ? 'bull-flag' : 'bear-flag', name: sgn > 0 ? 'Bull flag' : 'Bear flag', bias: sgn > 0 ? 'up' : 'down', state: 'forming', from: T[p0 - 1], to: T[last], path: null,
        lines: [[[T[p0 - 1], C[p0 - 1]], [T[f0 - 1], C[f0 - 1]]], [[T[f0], fh.at(f0)], [T[last], fh.at(last)]], [[T[f0], fw.at(f0)], [T[last], fw.at(last)]]], runs: [1, 2],
        level: sgn > 0 ? fh.at(last) : fw.at(last), target: null,
        heart: [[T[f0], (fh.at(f0) + fw.at(f0)) / 2], [T[last], (fh.at(last) + fw.at(last)) / 2]],   // halfway between the band's two sides
        what: 'A fast move of ' + (Math.abs(move) / a).toFixed(1) + ' average ranges in ' + pl + ' candles (the pole), then ' + fl + ' candles drifting in a tight band. The textbook reads a flag as a pause in the move before it. The dashed heart line is halfway between the band’s two sides.' };
    }
  }
  return null;
}

/* ----- the route: verified members only ----- */
function createTA(deps) {
  const { send, bad, rateLimit, blockReadOnly, now, live, pair, signalsFor, learned } = deps;
  async function api(req, res, p, me, url) {
    if (p !== '/api/ta' || req.method !== 'GET') return bad(res, 'not found', 404);
    if (!me) return bad(res, 'sign in first', 401);
    // verified members only: the same check as Paper Trading (needsProof for an account that has not verified, readOnly for one that is paused)
    if (blockReadOnly(res, me)) return;
    if (!rateLimit('ta:' + me.id, 90, 60e3)) return bad(res, 'slow down', 429);
    const q = url.searchParams, kind = q.get('kind') === 'pair' ? 'pair' : 'live';
    let r; try { r = await (kind === 'pair' ? pair(q) : live(q)); } catch { r = { why: 'the chart’s candles could not be read just now' }; }
    if (r.bad) return bad(res, r.bad, r.status || 400);
    // &wide=N: the chart is zoomed out to about N times its usual candles, so the patterns are read on N-candle blocks too
    const body = analyse(r.candles || [], { strong: true, tfMs: r.tfMs, now: now(), wide: Math.min(WIDE_MAX, Math.max(0, Math.floor(Number(q.get('wide')) || 0))) });
    if (!body.ok && r.why) body.why = r.why;
    // the dots: 'open' (or no gate given), 'admin' while only an admin is shown them, 'soon' for everyone else
    const mode = signalsFor ? signalsFor(me) : 'open';
    if (mode === 'soon') { body.signals = []; body.record = null; delete body.move; body.signalsSoon = true; body.soon = SOON; }
    else if (learned) { try { learned(kind, q, body, me); } catch { /* the dots are answered without what was learned */ } }
    return send(res, 200, Object.assign(body, { kind, tf: r.tf || null, tfMs: r.tfMs || null, source: r.source || null, at: now() }), { 'Cache-Control': 'private, no-store' });
  }
  return { api };
}

module.exports = { analyse, createTA, SOON, sma, ema, rsi, macd, bollinger, atr, fit, candleAt, structure, flagAt, RULES, EVENTS, NOTE, MIN_BARS, WARM, HORIZON, COOL, NEED, K, MIN_SAMPLE, MOVE, SURE, MIN_PAST, WIDE_MAX, widePatterns };
