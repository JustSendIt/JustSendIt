'use strict';
/* Quantum lean and the learning signals (owner, 2026-12-11: "build a prediction model that uses quantum math to predict the
   direction of the chart … that gets smarter as it goes … and shows the overall correct prediction based on actual live
   data, don't go live until it has at least 30 days of real live prediction data from SendRH api data", then "Don't make the
   signals live to users until it has 30 days of data being accurate and have it learn like the prediction model is going to
   learn and have the signals tied into the prediction model. Only make both features available to the admin account for
   right now and show coming soon for all other users"). Then, the same day: "make the quantum lean for all users on all time
   durations of the chart and allow users to toggle it on and off like patterns and signals and indicators": the lean is
   now shown to everyone, at every width the chart store keeps, with its record and its test beside it. The signals stay
   as they were.

   THE LEAN. For BTC, ETH and SOL, at 1m, 5m, 15m, 1h and 1d, it guesses whether the candle now being made closes above or
   below the last close of this site's own average price (the candles /api/live/candles serves for venue=all, as
   lib/chartstore.js kept them). Every guess is written down early in its candle, scored when that candle has closed, and
   never rewritten or dropped. After each scored guess the model takes one small step of learning from it. A guess reads
   settled candles only: nothing of the candle it is about.

   THE SIGNALS. The green and red dots of lib/ta.js (four or more textbook rules agreeing on a finished candle) are read on
   the same candles (written down and scored at 15m and 1h). A dot that lands is written down in the next candle's first quarter and scored ten candles later: right
   when the close went the dot's way. The two are tied both ways. The lean READS the dots: four of its twelve figures are
   the freshest green dot, the freshest red one, how many rules the newest had, and how the last dots did. And every dot is
   scored by a second model of the same kind (the scorer), which reads which rules made the dot and whether the lean agreed,
   and learns one step from every scored dot. A dot the scorer gives half a chance or better is a KEPT dot.

   THE MATHS. Each model is a small variational quantum circuit, worked out exactly on this ordinary server. There is no
   quantum computer here, and nothing about this is faster or surer than ordinary statistics: it is the arithmetic of four
   qubits (sixteen complex amplitudes), done with plain numbers. The qubits start at |0000>. Twelve figures turn them (RY and
   RZ rotations: each angle is a figure times a weight the model learns, plus a learned offset); a ring of CNOT gates
   entangles the four; that is done LAYERS times, then one more learned turn each. The answer is read by the Born rule: the
   chance of measuring qubit 0 as 0. It learns by the parameter-shift rule: the exact slope of that chance for each angle,
   from two more runs of the circuit.

   THE BACK-TEST. When a model is first made it walks the candles already kept, oldest first: at each one it guesses, is
   marked, and only then learns. No guess ever saw its own answer, and a dot teaches the scorer only once the candle that
   decides it has closed. That walk's count is the back-test, and the model starts live as that walk left it.

   THE TEST AND THE GATE. A record has passed when it has NEED_DAYS (30) days of live, scored guesses AND is accurate: with
   luck allowed for (the lower end of a 95% interval) it still beats both a coin and the plain base rate. The numbers are
   in the code, not in a setting. The lean is shown to everyone while it is on test, and every answer says where the test
   stands (the day it is on, then passed or not) beside the live record. The signals are still gated by theirs: until it
   has passed, only an admin is shown them and everyone else is told "Coming soon". Nothing here says buy or sell. Records
   are shown right and wrong alike. Price direction over one candle is close to a coin flip: expect about half, and expect
   that neither test may ever pass. */

const TA = require('./ta.js');

const SEC = 1000, MIN = 60 * SEC, DAY = 86400e3;
const SYMS = ['BTC', 'ETH', 'SOL'];
const TFS = ['1m', '5m', '15m', '1h', '1d'];   // the widths the lean guesses: every width the chart store keeps
const SIG_TFS = ['15m', '1h'];                 // the widths the dots are written down and scored on
const TF_MS = { '1m': MIN, '5m': 5 * MIN, '15m': 15 * MIN, '1h': 60 * MIN, '1d': DAY };
const NEED_DAYS = 30;          // days of live, scored record a test needs (the signals: before anyone but an admin is shown them)
const QUBITS = 4, LAYERS = 3, DIM = 1 << QUBITS;
const FIGS = 12;               // the figures a circuit reads: each one turns two gates
const VER = 2;                 // which figures a kept model was taught on: a model of another version is made again
const LOOK = 26;               // settled candles a guess reads
const HORIZON = TA.HORIZON;    // a dot is scored on the close this many candles later (lib/ta.js: 10)
const DOT_WIN = 400;           // settled candles the rules are read on, live
const FORM_N = 12;             // "how have the dots done lately" looks at this many earlier dots
const BASE_N = 500;            // candles a dot's base rate is counted over
const MIN_LEAN = 300;          // scored guesses needed before the lean's record can be called accurate
const MIN_SIG = 60;            // kept, scored dots needed before the signals' record can be
const Z = 1.645;               // one-sided 95%
const SCORER = 'sig:all';      // the one model that scores every market's dots
const SCORER_WAIT = 10 * MIN;  // how long it waits for every market's model before it is made from those there are
const RULE_IDS = ['emaX', 'macd', 'rsiT', 'bb', 'brk', 'div', 'candle', 'pat', 'trend', 'rsi50', 'vol'];   // the scorer's first eleven figures; the twelfth is the lean
const MIN_BT = 120;            // kept candles needed before a model is made (its back-test walks them)
const EARLY = 0.25;            // a guess is only written while its candle is at most this far along
const EARLY_OF = { '1m': 0.5 };   // a minute's candles reach the store some seconds in: its guess has the first half
const SETTLE = 90 * SEC;       // a closed candle is scored once the store has had this long to hear a venue's correction
const GRACE = 6 * 3600e3;      // a candle the store never got is marked missed after this long
const LR = 0.06;               // one step of learning
const SHIFT = Math.PI / 2;

/* ----- the circuit: its gates, in order. xi is the figure that turns the gate (-1: none) ----- */
const GATES = [];
for (let L = 0, k = 0; L < LAYERS; L++) for (let q = 0; q < QUBITS; q++) { GATES.push({ kind: 'ry', q, xi: k++ % FIGS }); GATES.push({ kind: 'rz', q, xi: k++ % FIGS }); }
for (let q = 0; q < QUBITS; q++) GATES.push({ kind: 'ry', q, xi: -1 });
const RING_AFTER = new Set(); for (let L = 0; L < LAYERS; L++) RING_AFTER.add((L + 1) * QUBITS * 2 - 1);   // a CNOT ring after each layer's last gate

/* the state after the circuit, for these angles (one per gate): { re, im }, sixteen amplitudes each */
function state(angles) {
  const re = new Float64Array(DIM), im = new Float64Array(DIM); re[0] = 1;
  for (let g = 0; g < GATES.length; g++) {
    const G = GATES[g], bit = 1 << G.q, c = Math.cos(angles[g] / 2), s = Math.sin(angles[g] / 2);
    if (G.kind === 'ry') {
      for (let i = 0; i < DIM; i++) {
        if (i & bit) continue;
        const j = i | bit, ar = re[i], ai = im[i], br = re[j], bi = im[j];
        re[i] = c * ar - s * br; im[i] = c * ai - s * bi; re[j] = s * ar + c * br; im[j] = s * ai + c * bi;
      }
    } else {   // rz: e^(-iθ/2) on |0>, e^(+iθ/2) on |1>
      for (let i = 0; i < DIM; i++) { const sg = i & bit ? s : -s, ar = re[i], ai = im[i]; re[i] = c * ar - sg * ai; im[i] = c * ai + sg * ar; }
    }
    if (RING_AFTER.has(g)) for (let q = 0; q < QUBITS; q++) {   // CNOT q → q+1, round the ring
      const cb = 1 << q, tb = 1 << ((q + 1) % QUBITS);
      for (let i = 0; i < DIM; i++) { if (!(i & cb) || (i & tb)) continue; const j = i | tb; let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
  }
  return { re, im };
}
// the Born rule: the chance of reading qubit 0 as 0
function chance0(angles) { const s = state(angles); let p = 0; for (let i = 0; i < DIM; i += 2) p += s.re[i] * s.re[i] + s.im[i] * s.im[i]; return p; }
const anglesOf = (m, x) => GATES.map((G, g) => (G.xi >= 0 ? m.w[g] * x[G.xi] : 0) + m.b[g]);
// the model's chance (qubit 0 read as 0) for these twelve figures: the lean's "closes higher", the scorer's "this dot holds"
const predict = (m, x) => chance0(anglesOf(m, x));
/* the exact slope of that chance for every gate's angle (the parameter-shift rule: two runs a gate) */
function slopes(m, x) {
  const a = anglesOf(m, x), out = new Array(GATES.length);
  for (let g = 0; g < GATES.length; g++) { const keep = a[g]; a[g] = keep + SHIFT; const up = chance0(a); a[g] = keep - SHIFT; const dn = chance0(a); a[g] = keep; out[g] = (up - dn) / 2; }
  return out;
}
// one step of learning from a scored guess: y is 1 when it came true (the candle closed higher; the dot held), 0 when not
function learn(m, x, y, said) {
  const p = said == null ? predict(m, x) : said, d = slopes(m, x), k = 2 * (p - y) * LR;
  for (let g = 0; g < GATES.length; g++) { m.b[g] -= k * d[g]; if (GATES[g].xi >= 0) m.w[g] -= k * d[g] * x[GATES[g].xi]; }
  m.steps++;
  return p;
}
// a new model: the same small starting turns every time for one market and width (a seeded generator, so a run can be repeated)
function fresh(key) {
  let h = 2166136261; for (const ch of String(key)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h |= 0; h = (h + 0x6D2B79F5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { key, w: GATES.map((G) => (G.xi >= 0 ? 1 : 0)), b: GATES.map(() => (rnd() - 0.5) * 0.4), steps: 0, bt: null };
}

/* ----- the eight price figures a guess reads, each between -1 and 1, from settled candles ([[t, o, h, l, c, v], …] oldest first).
   null when there are too few, or a hole in them. ----- */
function features(cs, ms) {
  const n = cs.length; if (n < LOOK) return null;
  if (cs[n - 1][0] - cs[n - LOOK][0] > (LOOK + 1) * ms) return null;   // candles are missing in the stretch read
  const c = (i) => cs[n - 1 - i][4], rets = [];
  for (let i = 0; i < 24; i++) rets.push(Math.log(c(i) / c(i + 1)));
  const sd = (a) => { let m = 0; for (const v of a) m += v; m /= a.length; let s = 0; for (const v of a) s += (v - m) * (v - m); return Math.sqrt(s / a.length); };
  const vol = Math.max(sd(rets), 1e-7), vol6 = Math.max(sd(rets.slice(0, 6)), 1e-7);
  let hi = -Infinity, lo = Infinity, vs = 0, up = 0, dn = 0;
  for (let i = 0; i < 24; i++) { const k = cs[n - 1 - i]; if (k[2] > hi) hi = k[2]; if (k[3] < lo) lo = k[3]; vs += k[5]; }
  for (let i = 0; i < 14; i++) { if (rets[i] > 0) up += rets[i]; else dn -= rets[i]; }
  const last = cs[n - 1], th = Math.tanh, lim = (v) => Math.max(-1, Math.min(1, v));
  const out = [
    th(rets[0] / vol),                                                       // the last candle's move, against the usual move
    th(Math.log(c(0) / c(3)) / (vol * Math.sqrt(3))),                        // the last three
    th(Math.log(c(0) / c(12)) / (vol * Math.sqrt(12))),                      // the last twelve
    up + dn > 0 ? (up / (up + dn)) * 2 - 1 : 0,                              // how much of the last fourteen moves was up (RSI's idea)
    hi > lo ? lim(((c(0) - lo) / (hi - lo)) * 2 - 1) : 0,                    // where the close sits in the last 24 candles' range
    vs > 0 && last[5] > 0 ? th(Math.log(last[5] / (vs / 24))) : 0,           // the last candle's size against the usual size
    last[2] > last[3] ? lim((last[4] - last[1]) / (last[2] - last[3])) : 0,  // its body against its whole range
    th(Math.log(vol6 / vol)),                                                // is the market moving more, or less, than usual
  ];
  return out.every(Number.isFinite) ? out : null;
}

/* ----- the dots (lib/ta.js) on settled candles, oldest first, each with what became of it where the candles say:
   { t, dir, n, ids, ref, end, res }. end is when the candle that decides it closes; res is right | wrong | flat, or null
   when that candle is not among these. A dot is placed from the candles up to its own, so a list made on more candles
   has the same earlier dots. ----- */
function dotsOf(cs, ms) {
  if (!cs.length) return [];
  const a = TA.analyse(cs, { tfMs: ms, now: cs[cs.length - 1][0] + ms });   // every candle given is a finished one
  if (!a.ok) return [];
  const at = new Map(cs.map((c) => [c[0], c[4]]));
  return a.signals.map((d) => {
    const close = at.get(d.t + HORIZON * ms), up = d.dir === 'up';
    return { t: d.t, dir: d.dir, n: d.n, ids: d.ids || [], ref: d.close, end: d.t + (HORIZON + 1) * ms, res: close == null ? null : close === d.close ? 'flat' : (close > d.close) === up ? 'right' : 'wrong' };
  });
}
/* the four figures the lean reads from the dots, as they stood when the candle that opened at t had closed: the freshest
   green dot (1 on its own candle, fading to 0 over HORIZON candles), the freshest red one (as a minus), how many rules the
   newest of them had (signed its way), and how the last dots whose outcome was known by then had done (signed the same way) */
function dotFigures(dots, t, ms) {
  let g = 0, r = 0, newest = null, k = 0, good = 0;
  for (let i = dots.length - 1; i >= 0; i--) {
    const d = dots[i]; if (d.t > t) continue;
    const age = Math.round((t - d.t) / ms);
    if (age < HORIZON) { const f = 1 - age / HORIZON; if (d.dir === 'up') { if (f > g) g = f; } else if (f > r) r = f; if (!newest) newest = d; }
    if (k < FORM_N && d.end <= t + ms && (d.res === 'right' || d.res === 'wrong')) { k++; if (d.res === 'right') good++; }
    if (k >= FORM_N && age >= HORIZON) break;
  }
  const sgn = newest ? (newest.dir === 'up' ? 1 : -1) : 0;
  return [g, -r, newest ? sgn * Math.min(1, (newest.n - TA.NEED + 1) / 4) : 0, k >= 4 ? sgn * ((2 * good - k) / k) : 0];
}
// the lean's twelve figures: eight from the price, four from the dots. null when the price figures cannot be read.
function figures(cs, ms, dots) { const a = features(cs, ms); return a ? a.concat(dotFigures(dots || [], cs[cs.length - 1][0], ms)) : null; }
/* the scorer's twelve figures for one dot: which rules made it (1 there, -1 not; the MACD figure is 1 for a cross on that
   candle, 0 for a line already on the dot's side), then whether the lean agreed (0 when there was no guess) */
function ruleFigures(ids, dir, pUp) {
  const has = new Set(ids), sgn = dir === 'up' ? 1 : -1;
  const x = RULE_IDS.map((id) => (id === 'macd' ? (has.has('macdX') ? 1 : has.has('macdS') ? 0 : -1) : has.has(id) ? 1 : -1));
  x.push(pUp == null ? 0 : Math.max(-1, Math.min(1, sgn * (2 * pUp - 1) * 3)));
  return x;
}
// Wilson's lower bound: the share that is still likely once luck is allowed for (null with nothing counted)
function lower(right, n) { if (!n) return null; const p = right / n, z2 = Z * Z; return (p + z2 / (2 * n) - Z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n); }

/* the walk: over settled candles, oldest first. At each one the model guesses the next close, is marked, then learns.
   Answers { out: { n, right, flat, ups, from, to }, dots, ps }: ps is the guess it made after each candle, as it stood
   then. `pause` (optional) is awaited every 40 candles so a long walk never holds the server. */
async function walkAll(m, cs, ms, pause) {
  const out = { n: 0, right: 0, flat: 0, ups: 0, from: null, to: null }, dots = dotsOf(cs, ms), ps = new Map();
  for (let i = LOOK - 1; i < cs.length - 1; i++) {
    if (cs[i + 1][0] - cs[i][0] !== ms) continue;                           // the next candle must be the very next one
    const x = figures(cs.slice(Math.max(0, i + 1 - LOOK - 2), i + 1), ms, dots); if (!x) continue;
    const ref = cs[i][4], close = cs[i + 1][4], p = predict(m, x);
    ps.set(cs[i][0], p);
    if (close === ref) { out.flat++; continue; }
    const y = close > ref ? 1 : 0; learn(m, x, y, p);                       // the guess came first; the step after it
    out.n++; if ((p >= 0.5) === (y === 1)) out.right++; if (y) out.ups++;
    if (out.from == null) out.from = cs[i + 1][0]; out.to = cs[i + 1][0];
    if (pause && out.n % 40 === 0) await pause();
  }
  return { out, dots, ps };
}
const walk = async (m, cs, ms, pause) => (await walkAll(m, cs, ms, pause)).out;
/* the scorer's walk: every dot given ([{ d, p, made }], p the lean beside it or null), in the order they were made. Each
   is guessed, then marked; it teaches only once the candle that decides it has closed, so no guess leans on an outcome
   that was not known yet. Answers { n, right, good, kept, keptRight, flat }. */
async function walkDots(m, items, pause) {
  const out = { n: 0, right: 0, good: 0, kept: 0, keptRight: 0, flat: 0, from: null, to: null }, wait = [];
  items = items.slice().sort((a, b) => a.made - b.made);
  const teach = (until) => { wait.sort((a, b) => a.end - b.end); while (wait.length && wait[0].end <= until) { const w = wait.shift(); learn(m, w.x, w.y); } };
  for (const it of items) {
    teach(it.made);
    if (!it.d.res) continue;                                                // what became of it is not in the candles kept
    if (it.d.res === 'flat') { out.flat++; continue; }
    const x = ruleFigures(it.d.ids, it.d.dir, it.p), y = it.d.res === 'right' ? 1 : 0, p = predict(m, x);
    out.n++; if (y) out.good++; if ((p >= 0.5) === (y === 1)) out.right++; if (p >= 0.5) { out.kept++; if (y) out.keptRight++; }
    if (out.from == null) out.from = it.d.t; out.to = it.d.t;
    wait.push({ end: it.d.end, x, y });
    if (pause && out.n % 20 === 0) await pause();
  }
  teach(Infinity);
  return out;
}

function createPredictor(deps) {
  const { db, now, store } = deps, log = deps.log || (() => {});
  const pause = deps.pause || (() => new Promise((ok) => setImmediate(ok)));
  db.exec(`
CREATE TABLE IF NOT EXISTS predict_model (key TEXT PRIMARY KEY, params TEXT NOT NULL, steps INTEGER NOT NULL, bt TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS predict_log (
  sym TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL,   -- the candle guessed: its opening time
  made_at INTEGER NOT NULL, p_up REAL NOT NULL, ref REAL NOT NULL,   -- when the guess was written, its chance of a higher close, the close it is measured from
  x TEXT,                                                     -- the twelve figures it read, kept until it is scored (the step of learning uses them)
  close REAL, result TEXT, scored_at INTEGER,                 -- filled once: right | wrong | flat | missed
  PRIMARY KEY (sym, tf, t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS signal_log (
  sym TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL,   -- the finished candle the dot landed on: its opening time
  dir TEXT NOT NULL, n INTEGER NOT NULL, rules TEXT NOT NULL, -- up (green) or down (red), how many rules agreed, which ones
  made_at INTEGER NOT NULL, ref REAL NOT NULL,                -- when it was written (the next candle's first quarter), the close it is measured from
  p_ok REAL, p_up REAL,                                       -- the scorer's chance that it holds; the lean's guess made beside it (null: none)
  base REAL, close REAL, result TEXT, scored_at INTEGER,      -- filled once: how often any candle went that way over the same stretch; the close HORIZON candles on; right | wrong | flat | missed
  PRIMARY KEY (sym, tf, t)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS predict_open ON predict_log (sym, tf, t) WHERE result IS NULL;   -- the guesses still waiting: a tick reads these, never the whole log
`);
  const models = new Map(), hist = new Map(), dotMemo = new Map(), born = now();
  let busy = false, memo = new Map(), agg = null, days = null;
  const series = (sym) => 'all:' + sym;
  const KEYS = SYMS.flatMap((sym) => SIG_TFS.map((tf) => sym + ':' + tf));   // the markets whose dots the scorer walks
  const q = {   // the statements a tick and an answer run, made once
    due: db.prepare('SELECT t, made_at, p_up, ref, x FROM predict_log INDEXED BY predict_open WHERE sym = ? AND tf = ? AND result IS NULL AND t <= ? ORDER BY t'),
    mark: db.prepare('UPDATE predict_log SET close = ?, result = ?, scored_at = ?, x = NULL WHERE sym = ? AND tf = ? AND t = ? AND result IS NULL'),
    had: db.prepare('SELECT p_up FROM predict_log WHERE sym = ? AND tf = ? AND t = ?'),
    put: db.prepare('INSERT OR IGNORE INTO predict_log (sym, tf, t, made_at, p_up, ref, x) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    last: db.prepare('SELECT t, made_at, p_up, ref, close, result FROM predict_log WHERE sym = ? AND tf = ? ORDER BY t DESC LIMIT 1'),
    open: db.prepare('SELECT COUNT(*) n FROM predict_log INDEXED BY predict_open WHERE sym = ? AND tf = ? AND result IS NULL'),
    openAll: db.prepare('SELECT COUNT(*) n FROM predict_log INDEXED BY predict_open WHERE result IS NULL'),
  };
  /* the record so far: counted once from the log, then kept in step as each guess is scored. By market and width, and the
     (UTC) days that have a counted guess. With a guess a minute the log grows by thousands of rows a day: the whole of it
     is read at a start, never for an answer. */
  function record() {
    if (agg) return agg;
    agg = new Map(); days = new Set();
    for (const r of db.prepare("SELECT sym, tf, SUM(result = 'right') r, SUM(result = 'wrong') w, SUM(result = 'flat') f, SUM(result = 'missed') x, SUM(result IN ('right', 'wrong') AND close > ref) ups, MIN(CASE WHEN result IN ('right', 'wrong') THEN made_at END) first FROM predict_log WHERE result IS NOT NULL GROUP BY sym, tf").all())
      agg.set(r.sym + ':' + r.tf, { right: Number(r.r) || 0, wrong: Number(r.w) || 0, flat: Number(r.f) || 0, missed: Number(r.x) || 0, ups: Number(r.ups) || 0, first: r.first || null });
    for (const r of db.prepare("SELECT DISTINCT t / 86400000 d FROM predict_log WHERE result IN ('right', 'wrong')").all()) days.add(Number(r.d));
    return agg;
  }
  function count(sym, tf, res, up, madeAt, t) {
    const A = record(), k = sym + ':' + tf; let a = A.get(k); if (!a) A.set(k, a = { right: 0, wrong: 0, flat: 0, missed: 0, ups: 0, first: null });
    a[res]++;
    if (res === 'right' || res === 'wrong') { if (up) a.ups++; if (a.first == null || madeAt < a.first) a.first = madeAt; days.add(Math.floor(t / DAY)); }
  }
  function load(key) {
    if (models.has(key)) return models.get(key);
    const r = db.prepare('SELECT params, steps, bt FROM predict_model WHERE key = ?').get(key); if (!r) return null;
    let m = null; try { const p = JSON.parse(r.params); if (p.v === VER && Array.isArray(p.w) && Array.isArray(p.b) && p.w.length === GATES.length && p.b.length === GATES.length && p.w.concat(p.b).every(Number.isFinite)) m = { key, w: p.w, b: p.b, steps: r.steps, bt: r.bt ? JSON.parse(r.bt) : null }; } catch {}
    if (m) models.set(key, m);
    return m;
  }
  function save(m) {
    db.prepare('INSERT INTO predict_model (key, params, steps, bt, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET params = excluded.params, steps = excluded.steps, bt = excluded.bt, at = excluded.at')
      .run(m.key, JSON.stringify({ v: VER, w: m.w, b: m.b }), m.steps, m.bt ? JSON.stringify(m.bt) : null, now());
    models.set(m.key, m);
  }
  // of the BASE_N candles before the one that decides a dot, the share that closed the dot's way HORIZON candles on (null with too few)
  function baseRate(S, tf, ms, tEnd, dir) {
    const rows = store.range(S, tf, tEnd - (BASE_N + HORIZON) * ms, tEnd + 1, BASE_N + HORIZON + 1), at = new Map(rows.map((c) => [c[0], c[4]]));
    let n = 0, k = 0;
    for (const c of rows) { const b = at.get(c[0] + HORIZON * ms); if (b == null) continue; n++; if (dir === 'up' ? b > c[4] : b < c[4]) k++; }
    return n >= 50 ? k / n : null;
  }
  async function one(sym, tf) {
    const ms = TF_MS[tf], t = now(), key = sym + ':' + tf, S = series(sym), sig = SIG_TFS.includes(tf);
    let m = load(key);
    if (!m) {
      const all = store.tail(S, tf, 5000);
      if (all.length < MIN_BT) return;   // too little kept yet: the model is made once there is a past to walk
      m = fresh(key);
      const w = await walkAll(m, all, ms, pause);
      m.bt = Object.assign(w.out, { at: t });
      if (sig && !load(SCORER)) hist.set(key, { ms, dots: w.dots, ps: w.ps });   // the scorer's back-test reads these: the dots, and the lean as it stood at each
      save(m);
      log('quantum lean: ' + sym + ' ' + tf + ' made; back-test ' + m.bt.right + ' of ' + m.bt.n);
    }
    record();   // counted before anything is marked, so a result is never counted twice
    let dirty = false, sdirty = false;
    // 1. score the guesses whose candle is over, and learn one step from each
    for (const g of q.due.all(sym, tf, t - ms - SETTLE)) {
      const got = store.range(S, tf, g.t, g.t + 1, 1)[0];
      if (!got) { if (t > g.t + ms + GRACE && Number(q.mark.run(null, 'missed', t, sym, tf, g.t).changes)) count(sym, tf, 'missed', false, g.made_at, g.t); continue; }
      const close = got[4], flat = close === g.ref, up = close > g.ref, res = flat ? 'flat' : (g.p_up >= 0.5) === up ? 'right' : 'wrong';
      if (!Number(q.mark.run(close, res, t, sym, tf, g.t).changes)) continue;
      count(sym, tf, res, up, g.made_at, g.t);
      let x = null; try { x = JSON.parse(g.x); } catch {}
      if (!flat && Array.isArray(x) && x.length === FIGS && x.every(Number.isFinite)) { learn(m, x, up ? 1 : 0); dirty = true; }
    }
    /* 2. early in the candle now being made (and only then, so most ticks read no candles at all): the dots on the settled
       candles, read once a candle */
    const top = store.newestOf ? store.newestOf(S, tf) : (store.tail(S, tf, 1)[0] || [null])[0], target = top == null ? null : top + ms;
    if (target != null && t >= target && t < target + ms * (EARLY_OF[tf] || EARLY)) {
      let dm = dotMemo.get(key);
      if (!dm || dm.last !== top) {
        const cs = store.tail(S, tf, DOT_WIN), last = cs[cs.length - 1];
        dm = last && last[0] === top ? { last: top, dots: dotsOf(cs, ms), cs: cs.slice(-(LOOK + 2)), close: last[4], guessed: false, dotted: !sig } : null;
        if (dm) dotMemo.set(key, dm); else dotMemo.delete(key);
      }
      if (dm && !(dm.guessed && dm.dotted)) {
        // 3. the guess for the candle now being made, written while it is still young
        const had = q.had.get(sym, tf, target);
        let pUp = had ? had.p_up : null;
        if (!had) {
          const x = figures(dm.cs, ms, dm.dots);
          if (x) { pUp = predict(m, x); q.put.run(sym, tf, target, t, pUp, dm.close, JSON.stringify(x.map((v) => Math.round(v * 1e6) / 1e6))); }
        }
        if (pUp != null) dm.guessed = true;
        // 4. a dot on the candle that has just closed: written down now, with the scorer's chance and the lean made beside it
        if (!dm.dotted) {
          const d = dm.dots[dm.dots.length - 1];
          if (d && d.t === top && !db.prepare('SELECT 1 FROM signal_log WHERE sym = ? AND tf = ? AND t = ?').get(sym, tf, d.t)) {
            const sc = load(SCORER);
            db.prepare('INSERT OR IGNORE INTO signal_log (sym, tf, t, dir, n, rules, made_at, ref, p_ok, p_up) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
              .run(sym, tf, d.t, d.dir, d.n, JSON.stringify(d.ids), t, d.ref, sc ? predict(sc, ruleFigures(d.ids, d.dir, pUp)) : null, pUp);
          }
          dm.dotted = true;
        }
      }
    }
    // 5. score the dots whose HORIZON candles are over, and teach the scorer one step from each
    if (sig) for (const g of db.prepare('SELECT t, dir, rules, ref, p_up FROM signal_log WHERE sym = ? AND tf = ? AND result IS NULL AND t <= ? ORDER BY t').all(sym, tf, t - (HORIZON + 1) * ms - SETTLE)) {
      const tEnd = g.t + HORIZON * ms, got = store.range(S, tf, tEnd, tEnd + 1, 1)[0];
      const mark = db.prepare('UPDATE signal_log SET close = ?, result = ?, base = ?, scored_at = ? WHERE sym = ? AND tf = ? AND t = ? AND result IS NULL');
      if (!got) { if (t > tEnd + ms + GRACE) mark.run(null, 'missed', null, t, sym, tf, g.t); continue; }
      const close = got[4], res = close === g.ref ? 'flat' : (close > g.ref) === (g.dir === 'up') ? 'right' : 'wrong';
      mark.run(close, res, baseRate(S, tf, ms, tEnd, g.dir), t, sym, tf, g.t);
      const sc = load(SCORER); let ids = null; try { ids = JSON.parse(g.rules); } catch {}
      if (sc && res !== 'flat' && Array.isArray(ids)) { learn(sc, ruleFigures(ids, g.dir, g.p_up), res === 'right' ? 1 : 0); sdirty = true; }
    }
    if (dirty) save(m);
    if (sdirty) save(load(SCORER));
  }
  /* the scorer is made once, when every market the dots are scored on has its model (or, after SCORER_WAIT, from those that
     do): it walks every dot in the candles kept, in the order they were made. */
  async function makeScorer() {
    if (load(SCORER)) return;
    const have = KEYS.filter((k) => load(k));
    if (!have.length || (have.length < KEYS.length && now() - born < SCORER_WAIT)) return;
    const items = [];
    for (const key of have) {
      const [sym, tf] = key.split(':'), ms = TF_MS[tf];
      /* after a restart the walk's own guesses are gone. They are not worked out again (the model has seen those candles
         since): those dots are walked with the lean left out. */
      const h = hist.get(key) || { ms, dots: dotsOf(store.tail(series(sym), tf, 5000), ms), ps: new Map() };
      for (const d of h.dots) items.push({ d, p: h.ps.has(d.t) ? h.ps.get(d.t) : null, made: d.t + ms });
    }
    const m = fresh(SCORER);
    m.bt = Object.assign(await walkDots(m, items, pause), { at: now(), markets: have.length });
    save(m); hist.clear();
    log('signals: the scorer is made from ' + have.length + ' market(s); back-test: ' + m.bt.good + ' of ' + m.bt.n + ' dots held, ' + m.bt.keptRight + ' of the ' + m.bt.kept + ' it kept');
  }
  async function tick() {
    if (busy) return; busy = true;
    try {
      for (const sym of SYMS) for (const tf of TFS) { try { await one(sym, tf); } catch (e) { log('quantum lean: ' + sym + ' ' + tf + ': ' + String((e && e.message) || e)); } await pause(); }   // fifteen models: the server is let go between them
      try { await makeScorer(); } catch (e) { log('signals: the scorer: ' + String((e && e.message) || e)); }
      memo = new Map();
    } finally { busy = false; }
  }

  /* ----- what is said about it ----- */
  const held = (k, ms, make) => { const t = now(), hit = memo.get(k); if (hit && t >= hit.at && t - hit.at < ms) return hit.v; const v = make(); memo.set(k, { at: t, v }); return v; };
  const pct = (x) => (x == null ? null : x * 100);
  /* the lean's test (it gates nothing now: the lean is shown to everyone, with this beside it). Time: a first scored guess
     at least NEED_DAYS ago, and scored guesses on NEED_DAYS different (UTC) days. Accurate: MIN_LEAN scored guesses, and
     the share right, with luck allowed for, above both a coin and what always guessing the commoner way would have
     scored. Every market and width is counted together. */
  const gate = () => held('gate', 20 * SEC, () => {
    let first = null, n = 0, right = 0, ups = 0;
    for (const a of record().values()) { n += a.right + a.wrong; right += a.right; ups += a.ups; if (a.first != null && (first == null || a.first < first)) first = a.first; }
    const t = now(), nd = days.size, lo = lower(right, n), floor = n ? Math.max(0.5, ups / n, 1 - ups / n) : 0.5;
    const time = !!first && t - first >= NEED_DAYS * DAY && nd >= NEED_DAYS, accurate = n >= MIN_LEAN && lo > floor;
    return { ready: time && accurate, time, accurate, need: NEED_DAYS, days: nd, first, scored: n, right, lower: pct(lo), floor: floor * 100, minScored: MIN_LEAN,
      opens: first ? Math.max(first + NEED_DAYS * DAY, t + Math.max(0, NEED_DAYS - nd) * DAY) : null,   // when the days are up
      why: !first ? 'No scored guess yet.' : !time ? 'Day ' + Math.min(nd, NEED_DAYS) + ' of ' + NEED_DAYS + '.' : accurate ? NEED_DAYS + ' days of live record, and it beats chance.'
        : NEED_DAYS + ' days reached, but the live record does not beat chance: ' + right + ' of ' + n + ' right, at least ' + (lo == null ? '—' : (lo * 100).toFixed(1) + '%') + ' once luck is allowed for, and it must beat ' + (floor * 100).toFixed(1) + '%.' };
  });
  /* one market and width's live record, or every one's with nothing named. pct: the share of counted guesses that were
     right. upPct: how often the candle simply closed higher (what "always up" would have scored). null with none counted. */
  function tally(sym, tf) {
    let right = 0, wrong = 0, flat = 0, missed = 0, ups = 0, since = null;
    for (const [k, a] of record()) {
      if (sym && k !== sym + ':' + tf) continue;
      right += a.right; wrong += a.wrong; flat += a.flat; missed += a.missed; ups += a.ups; if (a.first != null && (since == null || a.first < since)) since = a.first;
    }
    const n = right + wrong, open = Number((sym ? q.open.get(sym, tf) : q.openAll.get()).n) || 0;
    return { right, wrong, n, flat, missed, open, pct: n ? (right / n) * 100 : null, upPct: n ? (ups / n) * 100 : null, since };
  }
  /* the dots' live record: every scored dot, the ones the scorer kept (half a chance or better when it was written), and
     the ones the lean agreed with. base: how often any candle went the dot's way over the same stretch (null: not counted). */
  function sigTally(where, args) {
    const C = "result IN ('right', 'wrong')", K = C + ' AND p_ok >= 0.5', A = C + " AND p_up IS NOT NULL AND (p_up >= 0.5) = (dir = 'up')";
    const r = db.prepare("SELECT SUM(" + C + ") n, SUM(result = 'right') r, AVG(CASE WHEN " + C + " THEN base END) b, SUM(" + K + ") kn, SUM(result = 'right' AND p_ok >= 0.5) kr, AVG(CASE WHEN " + K + " THEN base END) kb, SUM(" + A + ") an, SUM(result = 'right' AND " + A + ") ar, SUM(result = 'flat') f, SUM(result = 'missed') x, SUM(result IS NULL) o, MIN(CASE WHEN " + C + " THEN made_at END) first FROM signal_log" + (where || '')).get(...(args || [])) || {};
    const part = (n, right, base) => ({ n: Number(n) || 0, right: Number(right) || 0, pct: Number(n) ? ((Number(right) || 0) / Number(n)) * 100 : null, basePct: base == null ? null : base * 100 });
    return { all: part(r.n, r.r, r.b), kept: part(r.kn, r.kr, r.kb), agree: part(r.an, r.ar, null), flat: Number(r.f) || 0, missed: Number(r.x) || 0, open: Number(r.o) || 0, since: r.first || null };
  }
  /* the signals' gate. Time: a first scored dot at least NEED_DAYS ago. Accurate: MIN_SIG kept dots scored, and the share of
     them that held, with luck allowed for, above both a coin and the base rate. */
  const sigGate = () => held('sgate', 20 * SEC, () => {
    const s = sigTally(), t = now(), first = s.since, lo = lower(s.kept.right, s.kept.n), floor = Math.max(0.5, s.kept.basePct == null ? 0 : s.kept.basePct / 100);
    const time = !!first && t - first >= NEED_DAYS * DAY, accurate = s.kept.n >= MIN_SIG && lo > floor;
    return { ready: time && accurate, time, accurate, need: NEED_DAYS, days: first ? Math.floor((t - first) / DAY) : 0, first, scored: s.all.n, kept: s.kept.n, right: s.kept.right, lower: pct(lo), floor: floor * 100, minScored: MIN_SIG,
      opens: first ? first + NEED_DAYS * DAY : null,
      why: !first ? 'No scored dot yet.' : !time ? 'Day ' + Math.floor((t - first) / DAY) + ' of ' + NEED_DAYS + '.' : accurate ? 'Open: ' + NEED_DAYS + ' days of live record, and the kept dots beat chance.'
        : NEED_DAYS + ' days reached, but the kept dots do not beat chance: ' + s.kept.right + ' of ' + s.kept.n + ' held' + (s.kept.n < MIN_SIG ? ' (' + MIN_SIG + ' are needed)' : ', at least ' + (lo * 100).toFixed(1) + '% once luck is allowed for, and it must beat ' + (floor * 100).toFixed(1) + '%') + '.' };
  });
  // who is shown the signals: 'open' to everyone they are for, 'admin' while only an admin may see them, 'soon' for everyone else. The lean is open to all.
  const modeOf = (g, isAdmin) => (g.ready ? 'open' : isAdmin ? 'admin' : 'soon');
  const access = (isAdmin) => ({ lean: 'open', signals: modeOf(sigGate(), isAdmin) });
  const NOTE = 'A model’s guess, on test and counted right and wrong alike. Quantum-circuit maths on an ordinary server: no quantum computer, and often no better than a coin. Not advice.';
  const SIG_NOTE = 'Dots are scored live on BTC, ETH and SOL (this site’s average price, 15m and 1h): a dot held when the close ten candles later went its way. A second model learns from every scored dot which mixes of rules have held, and reads the Quantum lean. It can be wrong and often is. Not advice.';
  /* the answer for one market and width, the same for everyone: this candle's guess (null when none was written), the
     ladder (every width's guess for the candle that width is making now, with that width's own live record: each runs to that
     candle's close, the day's the furthest), the live record, the back-test, and where the 30-day test stands. */
  function view(sym, tf) {
    return held('v:' + sym + ':' + tf, 5 * SEC, () => {
      const t = now(), g = gate(), m = load(sym + ':' + tf), ladder = [];
      for (const w of TFS) {
        const r = q.last.get(sym, w);   // the newest guess is this candle's, or there is none for it
        if (!(r && r.result == null && t < r.t + TF_MS[w])) continue;
        const c = tally(sym, w);   // that width's own live record: the chart shows it beside its guess
        ladder.push({ tf: w, t: r.t, until: r.t + TF_MS[w], madeAt: r.made_at, pUp: r.p_up, lean: r.p_up >= 0.5 ? 'up' : 'down', ref: r.ref, record: { n: c.n, right: c.right, pct: c.pct } });
      }
      const guess = ladder.find((x) => x.tf === tf) || null;
      return {
        ready: true, sym, tf, at: t, guess,
        why: guess ? null : 'No guess for this candle: the model writes one only early in a candle, from an unbroken run of settled candles.',
        ladder, record: tally(sym, tf), overall: tally(),
        backtest: m && m.bt ? { n: m.bt.n, right: m.bt.right, pct: m.bt.n ? (m.bt.right / m.bt.n) * 100 : null, upPct: m.bt.n ? (m.bt.ups / m.bt.n) * 100 : null, from: m.bt.from, to: m.bt.to } : null,
        test: { passed: g.ready, days: g.days, need: g.need, why: g.why }, days: g.days, note: NOTE,
      };
    });
  }
  /* what the scorer has learned, laid over a chart's dots (GET /api/ta, for an admin or once the signals are open).
     body.learned says the record; on the average's chart of a market it follows, each dot written down live carries the
     scorer's chance, whether it was kept, how it came out, and whether the lean agreed. */
  function dress(sym, tf, body, isAdmin) {
    const sg = sigGate(), mode = modeOf(sg, isAdmin), sc = load(SCORER), tracked = SYMS.includes(sym) && SIG_TFS.includes(tf);
    body.learned = { tracked, preview: mode === 'admin', record: sigTally(), backtest: sc && sc.bt ? { n: sc.bt.n, good: sc.bt.good, kept: sc.bt.kept, keptRight: sc.bt.keptRight } : null,
      steps: sc ? sc.steps : 0, gate: mode === 'admin' ? sg : { ready: sg.ready }, markets: SYMS.join(', ') + ' at ' + SIG_TFS.join(' and '), note: SIG_NOTE };
    if (!tracked || !Array.isArray(body.signals) || !body.signals.length) return body;
    const rows = new Map();
    for (const r of db.prepare('SELECT t, p_ok, p_up, result FROM signal_log WHERE sym = ? AND tf = ? AND t >= ?').all(sym, tf, body.signals[0].t)) rows.set(r.t, r);
    for (const d of body.signals) {
      const r = rows.get(d.t); if (!r) continue;
      d.chance = r.p_ok; d.kept = r.p_ok == null ? null : r.p_ok >= 0.5; d.live = r.result;
      d.lean = r.p_up == null ? null : (r.p_up >= 0.5) === (d.dir === 'up') ? 'agrees' : 'disagrees';
    }
    return body;
  }
  // the admin's answer: the lean's test, the signals' gate and every model's record
  function admin() {
    const sc = load(SCORER);
    return {
      gate: gate(), at: now(), note: NOTE,
      models: SYMS.flatMap((sym) => TFS.map((tf) => {
        const m = load(sym + ':' + tf), last = q.last.get(sym, tf) || null;
        return { sym, tf, made: !!m, steps: m ? m.steps : 0, backtest: m && m.bt ? m.bt : null, record: tally(sym, tf), last };
      })),
      overall: tally(),
      signals: { gate: sigGate(), record: sigTally(), scorer: { made: !!sc, steps: sc ? sc.steps : 0, backtest: sc && sc.bt ? sc.bt : null }, note: SIG_NOTE,
        last: db.prepare('SELECT sym, tf, t, dir, n, made_at, p_ok, p_up, result FROM signal_log ORDER BY made_at DESC LIMIT 8').all() },
    };
  }
  function api(req, res, url) {
    const sym = String(url.searchParams.get('sym') || 'ETH').toUpperCase(), tf = String(url.searchParams.get('tf') || '1h');
    if (!SYMS.includes(sym)) return deps.bad(res, 'unknown market: one of ' + SYMS.join(', '), 400);
    if (!TFS.includes(tf)) return deps.bad(res, 'unknown width: one of ' + TFS.join(', '), 400);
    return deps.send(res, 200, view(sym, tf), { 'Cache-Control': 'private, no-store' });
  }
  return { tick, gate, sigGate, access, view, dress, admin, api, _models: models, _one: one, _fresh: () => { memo = new Map(); agg = null; } };
}

module.exports = { createPredictor, SYMS, TFS, SIG_TFS, TF_MS, NEED_DAYS, QUBITS, LAYERS, FIGS, VER, LOOK, HORIZON, MIN_BT, MIN_LEAN, MIN_SIG, EARLY, EARLY_OF, SETTLE, GRACE, GATES, RULE_IDS, SCORER, SCORER_WAIT,
  state, chance0, predict, slopes, learn, fresh, features, figures, dotsOf, dotFigures, ruleFigures, lower, walk, walkDots };
