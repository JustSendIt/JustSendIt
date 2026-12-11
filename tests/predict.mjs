/* ===== Quantum lean and the learning signals (owner, 2026-12-11: "build a prediction model that uses quantum math to predict
   the direction of the chart based on back tested proven data that gets smarter as it goes at predicting and shows the overall
   correct prediction based on actual live data, don't go live until it has at least 30 days of real live prediction data from
   SendRH api data", then "Don't make the signals live to users until it has 30 days of data being accurate and have it learn
   like the prediction model is going to learn and have the signals tied into the prediction model. Only make both features
   available to the admin account for right now and show coming soon for all other users") =====
   The circuit's arithmetic against what it must be, the figures a guess reads (the price's and the dots'), the walks, then
   the whole thing over 31 days of made-up hours on a database in memory with a clock of its own: when a guess or a dot may
   be written, how each is scored, that nothing is rewritten, that only an admin is shown anything before a gate opens, and
   that a gate opens on 30 days of record that beats chance and on nothing less. Then the page, the words and the real
   routes on the runner's throwaway server. Nothing leaves the machine. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { ROOT, DB_PATH } from './_paths.mjs';

const require = createRequire(import.meta.url);
const P = require(path.join(ROOT, 'lib', 'predict.js'));
const TA = require(path.join(ROOT, 'lib', 'ta.js'));
const CS = require(path.join(ROOT, 'lib', 'chartstore.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8'), LIB = readFileSync(path.join(ROOT, 'lib', 'predict.js'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const near = (a, b, tol) => Math.abs(a - b) <= (tol || 1e-9);
const HOUR = 3600e3, DAY = 86400e3, MIN = 60e3;
// a generator with a seed, so every run of this suite sees the same candles
const rng = (seed) => { let h = seed; return () => { h = (h + 0x6D2B79F5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
// hourly candles from t0: `kind` 'mom' keeps the last direction 72% of the time, 'coin' is a coin
function candles(kind, n, seed, t0) {
  const r = rng(seed), out = []; let p = 100, last = 1;
  for (let i = 0; i < n; i++) { const dir = kind === 'mom' ? (r() < 0.72 ? last : -last) : r() < 0.5 ? 1 : -1; last = dir; const o = p; p = p * (1 + dir * (0.001 + 0.002 * r())); out.push([(t0 || 0) + i * HOUR, o, Math.max(o, p) * 1.0005, Math.min(o, p) * 0.9995, p, 10 + r() * 5]); }
  return out;
}
// hourly candles that drift one way for a stretch, then another: the rules of lib/ta.js find dots on these
function drifting(n, seed, t0) {
  const r = rng(seed), out = []; let p = 100, drift = 0;
  for (let i = 0; i < n; i++) { if (i % 40 === 0) drift = (r() - 0.5) * 0.004; const o = p; p = p * (1 + drift + (r() - 0.5) * 0.012); out.push([(t0 || 0) + i * HOUR, o, Math.max(o, p) * (1 + r() * 0.003), Math.min(o, p) * (1 - r() * 0.003), p, 10 + r() * 30]); }
  return out;
}

try {
  /* ═══ 1. the circuit ═══ */
  {
    const G = P.GATES.length, zero = () => new Array(G).fill(0);
    const uses = new Map(); for (const g of P.GATES) if (g.xi >= 0) uses.set(g.xi, (uses.get(g.xi) || 0) + 1);
    check('four qubits, three layers: 24 turns the figures drive, 4 more learned turns, 28 angles', P.QUBITS === 4 && P.LAYERS === 3 && G === 28 && P.GATES.filter((g) => g.xi >= 0).length === 24);
    check('  ...twelve figures, each turning two gates', P.FIGS === 12 && uses.size === 12 && [...uses.values()].every((n) => n === 2));
    check('with no turn at all the qubits stay at |0000>: qubit 0 reads 0 for certain', P.chance0(zero()) === 1);
    const flip = zero(); flip[24] = Math.PI;
    check('a half turn (RY of π) on qubit 0 flips it: it reads 0 never', near(P.chance0(flip), 0, 1e-12));
    const half = zero(); half[24] = Math.PI / 2;
    check('a quarter turn leaves it an even chance: the Born rule', near(P.chance0(half), 0.5, 1e-12));
    const rz = zero(); rz[1] = 1.234; rz[3] = -0.7;
    check('an RZ turn alone changes a phase, not a chance', near(P.chance0(rz), 1, 1e-12));
    // a half turn on qubit 3 in the first layer travels round the CNOT rings: |1000> → |1001> → |0111> → |1100>
    const ring = zero(); ring[6] = Math.PI; const s = P.state(ring);
    check('the CNOT ring entangles the four: a flip of qubit 3 comes out as |1100> after three rings', near(Math.abs(s.re[12]), 1, 1e-12) && near(P.chance0(ring), 1, 1e-12), Array.from(s.re).map((x) => Math.round(x * 100) / 100));
    const m = P.fresh('ETH:1h'), x = [0.3, -0.5, 0.2, 0.9, -0.7, 0.1, 0.4, -0.2, 0.6, -0.3, 0.5, -0.8];
    const a = P.GATES.map((g, i) => (g.xi >= 0 ? m.w[i] * x[g.xi] : 0) + m.b[i]), st = P.state(a);
    let norm = 0; for (let i = 0; i < 16; i++) norm += st.re[i] ** 2 + st.im[i] ** 2;
    check('every run keeps the sixteen amplitudes at length one (the gates are unitary), and some are complex', near(norm, 1, 1e-12) && Array.from(st.im).some((v) => Math.abs(v) > 1e-3));
    const p0 = P.predict(m, x), d = P.slopes(m, x); let worst = 0;
    for (let g = 0; g < G; g++) { const e = 1e-5, b = m.b[g]; m.b[g] = b + e; const up = P.predict(m, x); m.b[g] = b - e; const dn = P.predict(m, x); m.b[g] = b; worst = Math.max(worst, Math.abs((up - dn) / (2 * e) - d[g])); }
    check('the parameter-shift rule gives the exact slope for every angle (checked against a small nudge)', p0 > 0 && p0 < 1 && worst < 1e-8, worst);
    const m2 = P.fresh('ETH:1h');
    check('a new model for one market and width starts the same every time, and differently from another’s', JSON.stringify(m2.b) === JSON.stringify(P.fresh('ETH:1h').b) && JSON.stringify(m2.b) !== JSON.stringify(P.fresh('BTC:1h').b) && m2.steps === 0);
    const before = P.predict(m2, x), said = P.learn(m2, x, 1), after = P.predict(m2, x);
    check('learning answers with the guess it made before the step, then moves toward what happened', said === before && after > before && m2.steps === 1, [before, after]);
    const m3 = P.fresh('ETH:1h'); P.learn(m3, x, 0);
    check('  ...and the other way when the candle closed lower', P.predict(m3, x) < before);
  }

  /* ═══ 2. the figures a guess reads, and the walk ═══ */
  {
    const cs = candles('coin', 60, 3), f = P.features(cs, HOUR);
    check('a guess reads eight figures from the price of settled candles, each between -1 and 1', Array.isArray(f) && f.length === 8 && f.every((v) => Number.isFinite(v) && v >= -1 && v <= 1), f);
    check('too few candles, or a hole in them, is no guess at all (null, never a made-up figure)', P.features(cs.slice(0, P.LOOK - 1), HOUR) === null && P.features(cs.slice(0, 40).concat(cs.slice(45)), HOUR) === null && P.LOOK === 26);
    const more = cs.concat([[60 * HOUR, 1, 2, 1, 2, 1]]);
    check('the figures are the candles given and nothing after them', JSON.stringify(P.features(more.slice(0, 60), HOUR)) === JSON.stringify(f));
    /* the dots, and the four figures the lean reads from them */
    const dr = drifting(1200, 5), dots = P.dotsOf(dr, HOUR), at = new Map(dr.map((c) => [c[0], c]));
    check('the dots of lib/ta.js are read on the same candles: both colours, each with the rules that made it', dots.length > 20 && dots.some((d) => d.dir === 'up') && dots.some((d) => d.dir === 'down') && dots.every((d) => Array.isArray(d.ids) && d.ids.length === d.n && d.n >= TA.NEED && d.ref === at.get(d.t)[4]), dots.length);
    check('  ...a dot is scored on the close ten candles later: right when it went the dot’s way, and unknown (null) while that candle is not there', P.HORIZON === 10 && dots.every((d) => { const c = at.get(d.t + 10 * HOUR); return d.end === d.t + 11 * HOUR && (c ? d.res === (c[4] === d.ref ? 'flat' : (c[4] > d.ref) === (d.dir === 'up') ? 'right' : 'wrong') : d.res === null); }) && dots.some((d) => d.res === null) && dots.some((d) => d.res === 'right') && dots.some((d) => d.res === 'wrong'));
    const cut = P.dotsOf(dr.slice(0, 800), HOUR), same = dots.filter((d) => d.t <= dr[799][0]);
    check('  ...and a dot is placed from the candles up to its own: more candles after it change no earlier dot', cut.length === same.length && cut.every((d, i) => d.t === same[i].t && d.dir === same[i].dir && d.n === same[i].n));
    const D = (t, dir, n, res) => ({ t: t * HOUR, dir, n, ids: [], ref: 1, end: (t + 11) * HOUR, res });
    const f0 = P.dotFigures([D(100, 'up', 5, 'right')], 100 * HOUR, HOUR), f5 = P.dotFigures([D(100, 'up', 5, 'right')], 105 * HOUR, HOUR), f10 = P.dotFigures([D(100, 'up', 5, 'right')], 110 * HOUR, HOUR), fB = P.dotFigures([D(100, 'up', 5, 'right')], 99 * HOUR, HOUR);
    check('the lean reads the freshest green dot at 1 on its own candle, fading to nothing over ten candles; a dot that has not landed yet is not read', near(f0[0], 1) && near(f0[2], 0.5) && near(f5[0], 0.5) && f10.every((v) => near(v, 0)) && fB.every((v) => near(v, 0)), [f0, f5, f10, fB]);
    const fr = P.dotFigures([D(100, 'up', 4, null), D(103, 'down', 8, null)], 104 * HOUR, HOUR);
    check('  ...the freshest red one as a minus, and how many rules the newest had, signed its way', near(fr[0], 0.6) && near(fr[1], -0.9) && near(fr[2], -1) && near(fr[3], 0), fr);
    const past = [D(10, 'up', 4, 'right'), D(20, 'up', 4, 'right'), D(30, 'down', 4, 'right'), D(40, 'up', 4, 'wrong'), D(95, 'up', 4, 'wrong'), D(100, 'down', 4, null)];
    const ff = P.dotFigures(past, 100 * HOUR, HOUR), fl = P.dotFigures(past, 105 * HOUR, HOUR);
    check('  ...and how the earlier dots did, counting only the ones decided by then (a dot five candles old is not)', near(ff[3], -0.5) && near(fl[3], -0.2), [ff[3], fl[3]]);
    const f12 = P.figures(cs, HOUR, [D(59, 'up', 6, null)]);
    check('twelve figures in all: the eight from the price, then the four from the dots', f12.length === 12 && JSON.stringify(f12.slice(0, 8)) === JSON.stringify(f) && near(f12[8], 1) && near(f12[10], 0.75) && P.figures(cs.slice(0, 10), HOUR, []) === null);
    /* the scorer's figures for one dot */
    const r1 = P.ruleFigures(['emaX', 'trend', 'macdS'], 'up', 0.6), r2 = P.ruleFigures(['macdX', 'vol'], 'down', 0.6), r3 = P.ruleFigures(['brk'], 'up', null);
    check('the scorer reads which rules made a dot (1 there, -1 not; MACD: 1 for a cross, 0 for a line on its side)', r1.length === 12 && P.RULE_IDS.length === 11 && r1[0] === 1 && r1[1] === 0 && r1[8] === 1 && r1[2] === -1 && r2[1] === 1 && r2[10] === 1 && r2[0] === -1 && r3[4] === 1, [r1, r2]);
    check('  ...and whether the lean agreed: with a green dot when it leans up, against a red one, nothing when there was no guess', near(r1[11], 0.6) && near(r2[11], -0.6) && r3[11] === 0 && P.ruleFigures([], 'up', 0.99)[11] === 1);
    check('luck is allowed for with Wilson’s lower bound: 52 of 100 could be a coin, 600 of 1,000 could not, and nothing counted is unknown', P.lower(0, 0) === null && P.lower(52, 100) < 0.5 && P.lower(600, 1000) > 0.57 && P.lower(600, 1000) < 0.6 && near(P.lower(50, 100), 0.4189, 0.001), [P.lower(52, 100), P.lower(600, 1000)]);
    /* the scorer's walk: dots made of one rule that holds and one that does not */
    const rr = rng(21), items = [];
    for (let i = 0; i < 400; i++) { const good = rr() < 0.5, held = rr() < (good ? 0.85 : 0.2), d = { t: i * 20 * HOUR, dir: rr() < 0.5 ? 'up' : 'down', n: 4, ids: good ? ['brk', 'trend'] : ['bb', 'rsi50'], ref: 1, end: i * 20 * HOUR + 11 * HOUR, res: held ? 'right' : 'wrong' }; items.push({ d, p: null, made: d.t + HOUR }); }
    const sm = P.fresh('t:sig'), a1 = await P.walkDots(sm, items.slice(0, 200)), a2 = await P.walkDots(sm, items.slice(200));
    check('the scorer learns which mixes of rules have held: the dots it keeps hold more often than the dots as a whole', a2.n === 200 && a2.keptRight / a2.kept > a2.good / a2.n + 0.15 && a2.kept > 50 && a2.kept < 150 && sm.steps === 400, [a2.good / a2.n, a2.keptRight / a2.kept, a2.kept]);
    const flatD = await P.walkDots(P.fresh('t:f'), [{ d: { t: 0, dir: 'up', n: 4, ids: [], ref: 1, end: 11, res: 'flat' }, p: null, made: 1 }, { d: { t: 5, dir: 'up', n: 4, ids: [], ref: 1, end: 16, res: null }, p: null, made: 6 }]);
    check('  ...a dot that closed level is set aside, and one with no outcome in the candles is not marked at all', flatD.n === 0 && flatD.flat === 1);
    check('  ...and a dot teaches only once the candle that decides it has closed', /teach\(it\.made\);/.test(LIB) && /while \(wait\.length && wait\[0\]\.end <= until\)/.test(LIB));

    const mom = candles('mom', 1500, 7), mm = P.fresh('t:mom');
    const first = await P.walk(mm, mom.slice(0, 750), HOUR), second = await P.walk(mm, mom.slice(724), HOUR);
    check('on candles with a pattern in them (the last move repeats 72% of the time) the walk learns it', second.right / second.n > 0.62 && first.n > 700 && second.n > 700, [first.right / first.n, second.right / second.n]);
    const coin = candles('coin', 1500, 7), wc = await P.walk(P.fresh('t:coin'), coin, HOUR);
    check('on coin flips it scores about half: it finds nothing where there is nothing', wc.right / wc.n > 0.45 && wc.right / wc.n < 0.55 && wc.ups / wc.n > 0.45 && wc.ups / wc.n < 0.55, wc);
    // no guess ever saw its answer: a different last candle changes the count by that one guess at most, and no earlier one
    const alt = coin.slice(); alt[alt.length - 1] = alt[alt.length - 1].slice(); alt[alt.length - 1][4] = alt[alt.length - 2][4] * (coin[coin.length - 1][4] > coin[coin.length - 2][4] ? 0.99 : 1.01);
    const wa = await P.walk(P.fresh('t:coin'), alt, HOUR), wb = await P.walk(P.fresh('t:coin'), coin.slice(0, -1), HOUR);
    check('the walk guesses each candle before learning from it: changing the last close moves only the last mark', wa.n === wc.n && Math.abs(wa.right - wc.right) === 1 && wb.n === wc.n - 1 && wc.right - wb.right >= 0 && wc.right - wb.right <= 1, [wc.right, wa.right, wb.right]);
    let flat = coin.slice(0, 200).map((c) => c.slice()); flat[150][4] = flat[149][4];
    const wf = await P.walk(P.fresh('t:coin'), flat, HOUR);
    check('a candle that closed exactly where the last one did is flat: set aside, not counted right or wrong', wf.flat === 1);
    let paused = 0; await P.walk(P.fresh('t:p'), coin.slice(0, 300), HOUR, async () => { paused++; });
    check('a long walk lets the server breathe every 40 candles', paused >= 6);
  }

  /* ═══ 3. thirty-one days, hour by hour (candles whose last move repeats 72% of the time: there is something to learn) ═══ */
  {
    const T0 = Date.UTC(2026, 11, 12, 0, 0, 0); let T = T0;
    const db = new DatabaseSync(':memory:'), store = CS.createChartStore({ db, now: () => T });
    const logs = [];
    const mk = (d, s) => P.createPredictor({ db: d, now: () => T, store: s, pause: async () => {}, log: (m) => logs.push(m), send: (res, code, body, h) => { res.code = code; res.body = body; res.h = h || {}; }, bad: (res, msg, code) => { res.code = code; res.body = { error: msg }; } });
    const lean = mk(db, store);
    const all = candles('mom', 200 + 33 * 24, 11, T0 - 200 * HOUR);   // 200 hours of past, then 33 days
    const upTo = (t) => all.filter((c) => c[0] + HOUR <= t);
    const rows = () => db.prepare('SELECT * FROM predict_log ORDER BY t').all(), sigs = () => db.prepare('SELECT * FROM signal_log ORDER BY t').all();
    await lean.tick();
    check('with no candles kept there is no model and no guess', rows().length === 0 && db.prepare('SELECT COUNT(*) n FROM predict_model').get().n === 0 && lean.gate().ready === false && lean.sigGate().ready === false);
    store.put('all:ETH', '1h', upTo(T).slice(0, 100)); await lean.tick();
    check('  ...nor with too few to walk (a model is made once 120 are kept)', db.prepare('SELECT COUNT(*) n FROM predict_model').get().n === 0 && P.MIN_BT === 120);
    store.put('all:ETH', '1h', upTo(T)); T = T0 + 5 * MIN; await lean.tick();
    const made = db.prepare('SELECT key, steps, bt, params FROM predict_model').all(), bt = JSON.parse(made[0].bt);
    check('once there is a past, the model is made by walking it: that walk is its back-test, kept with the model', made.length === 1 && made[0].key === 'ETH:1h' && bt.n > 150 && bt.right <= bt.n && bt.right > 0 && made[0].steps === bt.n && bt.to === T0 - HOUR && JSON.parse(made[0].params).v === P.VER, bt);
    let r = rows();
    const x0 = r[0] && JSON.parse(r[0].x);
    check('a guess for the candle being made is written in its first quarter: its chance, the close it is measured from, and the twelve figures it read', r.length === 1 && r[0].sym === 'ETH' && r[0].tf === '1h' && r[0].t === T0 && r[0].made_at === T && r[0].p_up > 0 && r[0].p_up < 1 && r[0].ref === upTo(T0).pop()[4] && r[0].result === null && r[0].close === null && Array.isArray(x0) && x0.length === 12 && x0.every((v) => v >= -1 && v <= 1), r[0]);
    check('the scorer waits for every market’s model, then (ten minutes on) is made from those there are', db.prepare("SELECT COUNT(*) n FROM predict_model WHERE key = 'sig:all'").get().n === 0 && P.SCORER_WAIT === 10 * MIN);
    T = T0 + 9 * MIN; await lean.tick(); await lean.tick();
    check('  ...one guess a candle, however often it is asked', rows().length === 1 && db.prepare("SELECT COUNT(*) n FROM predict_model WHERE key = 'sig:all'").get().n === 0);
    T = T0 + HOUR + 20 * MIN; store.put('all:ETH', '1h', upTo(T)); await lean.tick();
    r = rows();
    const c0 = all.find((c) => c[0] === T0), want0 = c0[4] > r[0].ref === r[0].p_up >= 0.5 ? 'right' : 'wrong';
    check('when its candle has closed the guess is scored against that close', r[0].result === want0 && r[0].close === c0[4] && r[0].scored_at === T && r[0].x === null, [r[0].result, want0]);
    check('  ...and a candle already more than a quarter over gets no guess: a late guess is not a guess', r.length === 1 && P.EARLY === 0.25);
    const stepsNow = db.prepare("SELECT steps FROM predict_model WHERE key = 'ETH:1h'").get().steps;
    check('  ...and the model took one step of learning from it', stepsNow === bt.n + 1);
    const sc0 = db.prepare("SELECT steps, bt FROM predict_model WHERE key = 'sig:all'").get(), sbt = sc0 && JSON.parse(sc0.bt);
    check('the scorer is made by walking every dot in the candles kept, each guessed before it teaches: that walk is its back-test', !!sc0 && sbt.n > 5 && sbt.good <= sbt.n && sbt.kept <= sbt.n && sbt.keptRight <= sbt.kept && sbt.markets === 1 && sc0.steps === sbt.n && logs.some((l) => /the scorer is made from 1 market/.test(l)), sbt);
    // a guess is not scored the instant its candle closes: the store has a moment to hear a correction
    T = T0 + 2 * HOUR + 2 * MIN; store.put('all:ETH', '1h', upTo(T)); await lean.tick();
    T = T0 + 3 * HOUR + 30 * 1000; store.put('all:ETH', '1h', upTo(T)); await lean.tick();
    r = rows();
    check('a guess waits 90 seconds after its candle closes before it is scored', r.length === 3 && r[1].t === T0 + 2 * HOUR && r[1].result === null && P.SETTLE === 90e3, r.map((x) => x.result));
    T = T0 + 3 * HOUR + 2 * MIN; await lean.tick(); r = rows();
    check('  ...then it is', r[1].result === 'right' || r[1].result === 'wrong');
    // nothing is rewritten: the kept candle changes afterwards, the mark does not
    const mark = r[0].result;
    db.prepare('UPDATE chart_candles SET c = ? WHERE series = ? AND tf = ? AND t = ?').run(r[0].ref * (c0[4] > r[0].ref ? 0.9 : 1.1), 'all:ETH', '1h', T0);
    await lean.tick();
    check('a mark is made once and never rewritten, whatever the kept candle says later', rows()[0].result === mark && rows()[0].close === c0[4]);
    db.prepare('UPDATE chart_candles SET c = ? WHERE series = ? AND tf = ? AND t = ?').run(c0[4], 'all:ETH', '1h', T0);
    const V0 = lean.view('ETH', '1h', false), A0 = lean.view('ETH', '1h', true);
    check('before a gate opens everyone but an admin is told “Coming soon” and nothing else: not a guess, not a count, not how far along it is', JSON.stringify(V0) === '{"ready":false,"soon":true,"note":"Coming soon."}' && JSON.stringify(lean.access(false)) === '{"lean":"soon","signals":"soon"}');
    check('  ...and the admin alone is shown it, marked as a preview, with how far it is from opening', A0.ready === false && A0.preview === true && A0.record.n === 2 && A0.gate.ready === false && /Day \d+ of 30/.test(A0.gate.why) && A0.backtest.n === bt.n && JSON.stringify(lean.access(true)) === '{"lean":"admin","signals":"admin"}', A0.gate);

    // a flat candle, a candle the store never got, then on to day 31
    let flatAt = null, missAt = null, h = 4;
    for (; h < 31 * 24 + 2; h++) {
      const open = T0 + h * HOUR;
      if (h === 40) { const prev = all.find((c) => c[0] === open - HOUR), cur = all.find((c) => c[0] === open); cur[4] = prev[4]; cur[2] = Math.max(cur[2], cur[4]); cur[3] = Math.min(cur[3], cur[4]); flatAt = open; }
      if (h === 60) missAt = open;
      T = open + 3 * MIN;
      store.put('all:ETH', '1h', upTo(T).filter((c) => c[0] !== missAt));
      await lean.tick();
      if (h === 29 * 24 + 23) {   // the last hour of day 30 (29 days and 23 hours since the first scored guess)
        const g = lean.gate();
        check('on day 30 it is still closed: 30 days must have passed since its first scored guess, however good the record', g.ready === false && g.time === false && g.accurate === true && g.need === 30 && g.days >= 29 && lean.view('ETH', '1h', false).soon === true && lean.admin().gate.days === g.days, g);
      }
    }
    r = rows();
    const fr = r.find((x) => x.t === flatAt), mr = r.find((x) => x.t === missAt), after = r.find((x) => x.t === missAt + HOUR);
    check('a flat candle is marked flat and counted neither way', fr && fr.result === 'flat', fr);
    check('a candle the store never got is marked missed once six hours have passed: never guessed at', mr && mr.result === 'missed' && mr.close === null && P.GRACE === 6 * HOUR, mr);
    check('  ...and the candle after it gets no guess (the close it would be measured from was never kept); the one after that does', !after && r.some((x) => x.t === missAt + 2 * HOUR));
    const g = lean.gate(), V = lean.view('ETH', '1h', false);
    const counted = r.filter((x) => x.result === 'right' || x.result === 'wrong'), right = counted.filter((x) => x.result === 'right').length;
    check('after 30 days of live, scored guesses that beat chance, it opens to everyone', g.ready === true && g.time === true && g.accurate === true && g.days >= 30 && T - g.first >= 30 * DAY && g.lower > g.floor && g.scored === counted.length && V.ready === true && !V.preview && !V.gate && lean.access(false).lean === 'open', g);
    check('  ...it learned the pattern as it went: well over half right, live', right / counted.length > 0.6, right / counted.length);
    check('  ...with its whole record: right and wrong counted, flat and missed set aside, and how often the candle simply closed up', V.record.right === right && V.record.n === counted.length && V.record.wrong === counted.length - right && V.record.flat === 1 && V.record.missed === 1 && near(V.record.pct, (right / counted.length) * 100, 1e-9) && V.record.upPct > 40 && V.record.upPct < 60 && V.record.since === r[0].made_at, V.record);
    check('  ...the guess for the candle being made, the back-test, and the words', V.guess && V.guess.t === T0 + (h - 1) * HOUR && V.guess.until === V.guess.t + HOUR && (V.guess.lean === 'up') === (V.guess.pUp >= 0.5) && V.backtest.n === bt.n && V.backtest.right === bt.right && /Not advice/.test(V.note) && /no quantum computer/.test(V.note) && /no better than a coin/.test(V.note), V.guess);
    check('  ...the other markets, with nothing kept, have no model, no guess and an empty record: null, never 0%', lean.view('BTC', '1h', false).record.n === 0 && lean.view('BTC', '1h', false).record.pct === null && lean.view('BTC', '1h', false).guess === null && lean.view('BTC', '1h', false).backtest === null);

    /* the dots, written down and scored live beside the lean */
    const S = sigs(), byT = new Map(r.map((x) => [x.t, x])), cAt = new Map(all.map((c) => [c[0], c]));
    const liveDots = P.dotsOf(upTo(T).filter((c) => c[0] !== missAt), HOUR);
    check('a dot that lands is written down in the next candle’s first quarter: its colour, its rules and the close it is measured from', S.length > 30 && S.every((d) => d.made_at >= d.t + HOUR && d.made_at < d.t + HOUR + 0.25 * HOUR && (d.dir === 'up' || d.dir === 'down') && JSON.parse(d.rules).length === d.n && d.n >= TA.NEED) && S.filter((d) => cAt.has(d.t) && d.t !== missAt).every((d) => d.ref === cAt.get(d.t)[4]), S.length);
    check('  ...with the lean’s guess made beside it, and the scorer’s chance that it holds', S.every((d) => (byT.has(d.t + HOUR) ? d.p_up === byT.get(d.t + HOUR).p_up : d.p_up === null) && d.p_ok > 0 && d.p_ok < 1));
    const scored = S.filter((d) => d.result === 'right' || d.result === 'wrong');
    check('  ...scored ten candles later against that close, and never before it has closed', scored.length > 25 && scored.every((d) => { const c = cAt.get(d.t + 10 * HOUR); return d.close === c[4] && d.result === ((c[4] > d.ref) === (d.dir === 'up') ? 'right' : 'wrong') && d.scored_at >= d.t + 11 * HOUR + P.SETTLE; }) && S.filter((d) => d.result === null).every((d) => T < d.t + 11 * HOUR + P.SETTLE + HOUR), scored.length);
    check('  ...beside how often any candle went that way over the same stretch (unknown while too few are kept)', scored.every((d) => d.base === null || (d.base > 0.2 && d.base < 0.8)) && scored.some((d) => d.base !== null));
    const sc1 = db.prepare("SELECT steps FROM predict_model WHERE key = 'sig:all'").get();
    check('  ...and the scorer took one step of learning from each scored dot', sc1.steps === sbt.n + scored.length, [sc1.steps, sbt.n, scored.length]);
    const sgt = lean.sigGate(), adm = lean.admin();
    check('the signals’ own gate is still closed: its 30 days run from the first scored dot', sgt.ready === false && sgt.scored === scored.length && sgt.need === 30 && JSON.stringify(lean.access(false)) === '{"lean":"open","signals":"soon"}' && lean.access(true).signals === 'admin', sgt);
    check('the admin sees every model, made or not, both gates, and the dots’ record: all, kept, and the ones the lean agreed with', adm.models.length === 6 && adm.models.filter((m) => m.made).length === 1 && adm.gate.ready === true && adm.overall.n === counted.length && adm.models.find((m) => m.sym === 'ETH' && m.tf === '1h').steps > bt.n + 600
      && adm.signals.record.all.n === scored.length && adm.signals.record.kept.n <= scored.length && adm.signals.record.agree.n <= scored.length && adm.signals.scorer.made === true && adm.signals.last.length === 8 && adm.signals.gate.ready === false, adm.signals.record);
    /* laid over a chart's dots (GET /api/ta) */
    const body = { signals: liveDots.slice(-12).map((d) => ({ t: d.t, dir: d.dir })) }, other = { signals: [{ t: S[S.length - 1].t, dir: 'up' }] };
    lean.dress('ETH', '1h', body, true); lean.dress(null, null, other, true);
    const logged = new Map(S.map((d) => [d.t, d])), dressed = body.signals.filter((d) => logged.has(d.t));
    check('on the average’s chart of a market it follows, each dot written down live carries the scorer’s chance, whether it was kept, how it came out and whether the lean agreed', dressed.length > 3 && dressed.every((d) => { const w = logged.get(d.t); return d.chance === w.p_ok && d.kept === (w.p_ok >= 0.5) && d.live === w.result && d.lean === (w.p_up == null ? null : (w.p_up >= 0.5) === (d.dir === 'up') ? 'agrees' : 'disagrees'); }) && body.learned.tracked === true && body.learned.preview === true && body.learned.record.all.n === scored.length && /Not advice/.test(body.learned.note), dressed.length);
    check('  ...on any other chart the dots are left as they are, with the record beside them', other.signals[0].chance === undefined && other.learned.tracked === false && other.learned.record.all.n === scored.length);
    T += 20 * MIN; lean._fresh();
    check('once its first quarter is over a candle with no guess says so', lean.view('ETH', '1h', false).guess !== null || /first quarter/.test(lean.view('ETH', '1h', false).why));
    const res = {}, bad = {}, bad2 = {};
    lean.api({}, res, new URL('http://x/api/predict?sym=eth&tf=1h'), false); lean.api({}, bad, new URL('http://x/api/predict?sym=DOGE'), false); lean.api({}, bad2, new URL('http://x/api/predict?sym=ETH&tf=1m'), false);
    check('the route answers for a market and width it guesses, kept by no cache, and refuses the rest', res.code === 200 && res.body.ready === true && /private/.test(res.h['Cache-Control']) && /no-store/.test(res.h['Cache-Control']) && bad.code === 400 && bad2.code === 400 && /15m, 1h/.test(bad2.body.error));
    check('a model’s angles are kept as numbers and read back whole after a restart', (() => { const again = mk(db, store); const a = again.admin().models.find((m) => m.sym === 'ETH' && m.tf === '1h'); return a.made && a.steps === adm.models.find((m) => m.sym === 'ETH' && m.tf === '1h').steps && again.admin().signals.scorer.steps === sc1.steps; })());
    db.prepare("UPDATE predict_model SET params = REPLACE(params, '\"v\":2', '\"v\":1') WHERE key = 'ETH:1h'").run();
    check('  ...and a model taught on other figures (an older version) is not read back: it is made again', mk(db, store).admin().models.find((m) => m.sym === 'ETH' && m.tf === '1h').made === false);
    const cols = db.prepare("SELECT name FROM pragma_table_info('predict_log')").all().map((x) => x.name).join(), scols = db.prepare("SELECT name FROM pragma_table_info('signal_log')").all().map((x) => x.name).join();
    check('the records hold a market, a candle, a chance and a result: nothing about any visitor', cols === 'sym,tf,t,made_at,p_up,ref,x,close,result,scored_at' && scols === 'sym,tf,t,dir,n,rules,made_at,ref,p_ok,p_up,base,close,result,scored_at', cols + ' | ' + scols);
  }

  /* ═══ 3b. what opens a gate, and what does not (records written by hand) ═══ */
  {
    const T = Date.UTC(2027, 1, 1), HOURS = 31 * 24;
    const fill = (rowOf, sigOf) => {
      const db = new DatabaseSync(':memory:'), store = CS.createChartStore({ db, now: () => T }), lean = P.createPredictor({ db, now: () => T, store, send() {}, bad() {} });
      const ins = db.prepare('INSERT INTO predict_log (sym, tf, t, made_at, p_up, ref, close, result, scored_at) VALUES (?,?,?,?,?,?,?,?,?)');
      const insS = db.prepare('INSERT INTO signal_log (sym, tf, t, dir, n, rules, made_at, ref, p_ok, p_up, base, close, result, scored_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
      for (let i = 0; i < HOURS; i++) { const t = T - (HOURS - i) * HOUR, g = rowOf && rowOf(i); if (g) ins.run('ETH', '1h', t, t + MIN, g.p, 100, g.up ? 101 : 99, (g.p >= 0.5) === g.up ? 'right' : 'wrong', t + HOUR + 2 * MIN); const d = sigOf && sigOf(i); if (d) insS.run('ETH', '1h', t, 'up', 4, '["brk"]', t + HOUR + MIN, 100, d.p, null, d.base, d.held ? 101 : 99, d.held ? 'right' : 'wrong', t + 11 * HOUR + 2 * MIN); }
      return lean;
    };
    const rr = rng(77);
    const good = fill(() => { const up = rr() < 0.5; return { up, p: rr() < 0.6 ? (up ? 0.7 : 0.3) : (up ? 0.3 : 0.7) }; }).gate();
    check('the lean opens on 30 days of live record that beats chance', good.ready === true && good.time && good.accurate && good.lower > 50 && good.floor < 55, good);
    const coin = fill(() => ({ up: rr() < 0.5, p: rr() < 0.5 ? 0.7 : 0.3 })).gate();
    check('  ...a record no better than a coin does not open it, however many days it has, and the reason is said', coin.ready === false && coin.time === true && coin.accurate === false && /does not beat chance/.test(coin.why) && /must beat/.test(coin.why), coin.why);
    const bull = fill(() => ({ up: rr() < 0.7, p: 0.8 })).gate();
    check('  ...always guessing “up” in a month that mostly rose does not open it either: it has to beat the plain base rate', bull.ready === false && bull.right / bull.scored > 0.65 && bull.floor > 65 && bull.lower < bull.floor, bull);
    const few = fill((i) => (i % 3 === 0 && i < 600 ? { up: true, p: 0.9 } : null)).gate();
    check('  ...nor do a few good guesses: ' + P.MIN_LEAN + ' scored guesses are needed', few.ready === false && few.scored === 200 && few.right === 200 && few.accurate === false && P.MIN_LEAN === 300);
    const sg = (o) => fill(null, o).sigGate();
    const sGood = sg((i) => (i % 8 === 0 ? { p: 0.6, base: 0.5, held: rr() < 0.72 } : null));
    check('the signals open on 30 days of live dots when the dots the scorer kept beat chance', sGood.ready === true && sGood.kept === 93 && sGood.lower > 50, sGood);
    const sCoin = sg((i) => (i % 8 === 0 ? { p: 0.6, base: 0.5, held: rr() < 0.5 } : null));
    check('  ...not when they hold about as often as a coin', sCoin.ready === false && sCoin.time === true && /do not beat chance/.test(sCoin.why), sCoin.why);
    const sBase = sg((i) => (i % 8 === 0 ? { p: 0.6, base: 0.75, held: rr() < 0.72 } : null));
    check('  ...not when any candle would have done as well (the base rate)', sBase.ready === false && sBase.floor === 75 && sBase.lower < 75, sBase);
    const sUnkept = sg((i) => (i % 8 === 0 ? { p: 0.4, base: 0.5, held: true } : null));
    check('  ...only the dots the scorer kept count: dots it gave under half a chance open nothing', sUnkept.ready === false && sUnkept.kept === 0 && sUnkept.scored === 93 && /60 are needed/.test(sUnkept.why) && P.MIN_SIG === 60, sUnkept.why);
    const sYoung = sg((i) => (i > 24 * 3 && i % 6 === 0 ? { p: 0.6, base: 0.5, held: true } : null));
    check('  ...and not before the first scored dot is 30 days old', sYoung.ready === false && sYoung.time === false && sYoung.accurate === true && /Day \d+ of 30/.test(sYoung.why), sYoung.why);
  }

  /* ═══ 4. the code, the page, the words, the real routes ═══ */
  {
    const code = LIB.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    check('thirty days is in the code, not in a setting: no environment switch can open it early', /const NEED_DAYS = 30;/.test(LIB) && P.NEED_DAYS === 30 && !/process\.env/.test(LIB) && /if \(mode === 'soon'\) return \{ ready: false, soon: true, note: SOON \};/.test(LIB) && /const modeOf = \(g, isAdmin\) => \(g\.ready \? 'open' : isAdmin \? 'admin' : 'soon'\);/.test(LIB));
    check('the gates count live records that were scored: 30 days of them, and a share right that beats chance with luck allowed for', /WHERE result IN \('right', 'wrong'\)/.test(LIB) && /t - first >= NEED_DAYS \* DAY && days >= NEED_DAYS, accurate = n >= MIN_LEAN && lo > floor/.test(LIB) && /time = !!first && t - first >= NEED_DAYS \* DAY, accurate = s\.kept\.n >= MIN_SIG && lo > floor/.test(LIB));
    check('it reads this site’s own average, as the chart store kept it, and the dots of lib/ta.js on those candles: nothing from outside', /const series = \(sym\) => 'all:' \+ sym;/.test(LIB) && !/fetch\(|https?:\/\//.test(code) && (code.match(/require\(/g) || []).length === 1 && /const TA = require\('\.\/ta\.js'\);/.test(code));
    check('it never says buy or sell, never promises, and says what it is', !/\b(buy|sell|guarantee|proven|profit)\b/i.test(code) && /no quantum computer/.test(LIB) && /close\s+to a coin flip/.test(LIB));
    check('the server gives the model the chart store and runs it where the keeper runs', /const PREDICT = require\('\.\/lib\/predict\.js'\)\.createPredictor\(\{ db, now, store: CHARTS, send, bad,/.test(SRC) && /onKept: \(\) => \{ PREDICT\.tick\(\)\.catch\(\(\) => \{\}\); \}/.test(SRC));
    check('  ...the route asks who is asking: the admin, or everyone else', /if \(\(p === '\/api\/predict' \|\| p === '\/api\/predict\/state'\) && req\.method === 'GET'\) \{\n\s+if \(!rateLimit\('predict:' \+ clientIp\(req\), 60, 6e4\)\) return bad\(res, 'slow down', 429\);/.test(SRC) && /return PREDICT\.api\(req, res, url, isAdmin\(me\)\);/.test(SRC) && /return send\(res, 200, PREDICT\.access\(isAdmin\(me\)\), \{ 'Cache-Control': 'private, no-store' \}\);/.test(SRC));
    check('  ...no bell line about a dot goes to anyone who may not see the dots', /mayUse: \(u\) => !restrictionOf\(u\) && !needsHolderProof\(u\) && signalsFor\(u\) !== 'soon', soon: \(u\) => signalsFor\(u\) === 'soon'/.test(SRC));
    const FC = PUB('fastchart.js'), CT = PUB('chartta.js');
    check('the chart draws a lean only from an answer that says it is open or an admin’s preview, for the average at the widths it guesses', /lean = j && \(j\.ready \|\| j\.preview\) \? j : null;/.test(FC) && /want = venue === ALL && LEAN_TFS\.includes\(tf\);/.test(FC) && /const LEAN_TFS = \['15m', '1h'\];/.test(FC) && /'<p class="lm-note fc-lean" hidden><\/p>'/.test(FC));
    check('  ...everyone else reads “Coming soon” under the chart, and the chart asks no more', /el\.hidden = !soon; el\.textContent = soon \? '⚛️ Quantum lean · Coming soon' : '';/.test(FC) && /if \(soon\) return;/.test(FC) && /if \(j && j\.soon\) \{ soon = true; lean = null; sayLean\(\); drawSoon\(\); return; \}/.test(FC) && /if \(!dead && a && a\.lean === 'soon'\) \{ soon = true;/.test(FC));
    check('  ...an admin’s preview is marked as one, and says everyone else sees “Coming soon”', /\(L\.preview \? ADMIN : ''\) \+ 'Quantum lean · '/.test(FC) && /const ADMIN = '👑 Admin preview · ', ELSE = ' Everyone else sees “Coming soon”\.';/.test(FC) && /Everyone else sees “Coming soon”\./.test(FC));
    check('  ...an admin is shown it under every live chart: where the model does not guess (another venue or width), the line gives its two guesses for the coin', /let soon = false, mine = false, also = null;/.test(FC) && /if \(mine\) return askAlso\(\);/.test(FC) && /else if \(!dead && a && a\.lean === 'admin'\) \{ mine = true; askLean\(\); \}/.test(FC) && /const LEAN_SYMS = \['BTC', 'ETH', 'SOL'\];/.test(FC) && JSON.stringify(P.SYMS) === '["BTC","ETH","SOL"]' && /if \(!L && also\) \{ el\.hidden = false; el\.textContent = also; return; \}/.test(FC) && /const ok = got\.filter\(\(j\) => j && \(j\.ready \|\| j\.preview\)\);/.test(FC) && /if \(lean \|\| also\) askLean\(\);/.test(FC));
    check('  ...and when shown it says the live record, how often candles closed up, the back-test and the note beside the guess', /' · live record ' \+/.test(FC) && /candles closed up/.test(FC) && /' · back-test '/.test(FC) && /L\.note \|\| 'Not advice\.'/.test(FC));
    check('the Signals switch is off and reads “Coming soon” until the server says who this is; an admin’s is marked as a preview', /let sigMode = 'soon';/.test(CT) && /on\.signals = false;   \/\/ off until the server says/.test(CT) && /sigMode === 'admin' \? ' · admin preview' : ''/.test(CT) && /if \(j\.signalsSoon && sigMode !== 'soon'\) \{ sigMode = 'soon'; gateSignals\(\); \}/.test(CT));
    check('  ...a visitor’s own saved choice is left as it was for the day the signals open', /save\(sigMode === 'soon' \? \{ patterns: on\.patterns, signals: pref\(\)\.signals \} : on\)/.test(CT) && /else on\.signals = pref\(\)\.signals;/.test(CT));
    check('  ...and what the dots have done live is said beside them: kept dots, all dots, the ones the lean agreed with, the back-test', /Dots the scorer kept: /.test(CT) && /All dots: /.test(CT) && /Dots the Quantum lean agreed with: /.test(CT) && /if \(s\.kept === false\) ctx\.globalAlpha = 0\.45;/.test(CT) && /The scorer gave it /.test(CT));
    const r = await fetch(BASE + '/api/predict?sym=ETH&tf=1h'), j = await r.json();
    check('the real route tells a visitor “Coming soon” and nothing else', r.status === 200 && JSON.stringify(j) === '{"ready":false,"soon":true,"note":"Coming soon."}' && /no-store/.test(r.headers.get('cache-control') || ''), j);
    const b1 = await fetch(BASE + '/api/predict?sym=DOGE'), b2 = await fetch(BASE + '/api/predict?sym=ETH&tf=1d'), b3 = await fetch(BASE + '/api/predict', { method: 'POST', headers: { Origin: BASE } });
    check('  ...it refuses a market or width it does not guess, and anything but a read', b1.status === 400 && b2.status === 400 && b3.status !== 200, [b1.status, b2.status, b3.status]);
    // the admin (user 987654 on the runner's server): a row made for this check and taken away after it
    const adb = new DatabaseSync(DB_PATH); adb.exec('PRAGMA busy_timeout = 5000');
    const name = '__pr_admin__', raw = 'tok_' + name + '_' + randomBytes(8).toString('hex'), ck = { Cookie: 'sid=' + raw + '; jsi_age=18' };
    try {
      adb.prepare('DELETE FROM users WHERE username = ?').run(name);
      adb.prepare('INSERT INTO users (id, username, created_at, avatar, holder_verified_at, holder_state, auto_named) VALUES (?,?,?,?,?,?,0)').run(987654, name, Date.now(), '🧪', Date.now(), 'ok');
      adb.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(raw).digest('hex'), 987654, Date.now(), Date.now() + 864e5);
      const ar = await fetch(BASE + '/api/predict?sym=ETH&tf=1h', { headers: ck }), aj = await ar.json(), st = await (await fetch(BASE + '/api/predict/state', { headers: ck })).json(), pf = await (await fetch(BASE + '/api/admin/perf', { headers: ck })).json();
      check('  ...the admin is answered a preview: no guess yet on the test server, an empty record (null, never 0%), and the gate', ar.status === 200 && aj.preview === true && aj.ready === false && aj.guess === null && aj.record.n === 0 && aj.record.pct === null && aj.backtest === null && aj.gate.ready === false && aj.gate.why === 'No scored guess yet.' && st.lean === 'admin' && st.signals === 'admin', aj.gate);
      check('  ...and the admin page’s figures carry the signals’ gate and record beside the lean’s', pf.lean && pf.lean.signals && pf.lean.signals.gate.ready === false && pf.lean.signals.gate.why === 'No scored dot yet.' && pf.lean.signals.record.all.n === 0 && pf.lean.signals.record.kept.pct === null && pf.lean.signals.scorer.made === false);
    } finally {
      try { adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(987654); adb.prepare('DELETE FROM users WHERE id = ?').run(987654); } catch { /* nothing to take away */ }
      adb.close();
    }
    const AP = PUB('adminperf.js');
    check('the admin page draws both: who is shown each, why it is not open yet, and the dots’ record', /Yours alone for now: everyone else sees “Coming soon”\. /.test(AP) && /Learning signals 🚦/.test(AP) && /Dots the scorer kept/.test(AP) && /sigHTML\(d\.lean\.signals\)/.test(AP));
    const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8'), WP = PUB('whitepaper.html'), AB = PUB('about.html'), LL = PUB('llms.txt'), SY = PUB('sendy.js');
    check('the README says how it works, what the back-test is, and the gate', /Quantum lean/.test(README) && /lib\/predict\.js/.test(README) && /parameter[-‑]shift/.test(README) && /no quantum computer/i.test(README) && /30 days/.test(README) && /predict_log/.test(README) && /signal_log/.test(README) && /\/api\/predict/.test(README) && /Coming soon/.test(README) && /beats chance/.test(README));
    for (const [name, text] of [['the About page', AB], ['the White Paper', WP], ['llms.txt', LL], ['Sendy', SY]])
      check(name + ' says the lean and the signals are in testing, “Coming soon” to everyone but the admin until 30 days of accurate live record, and that there is no quantum computer', /Quantum lean/.test(text) && /30 days/.test(text) && /no quantum computer/i.test(text) && /[Cc]oming soon/.test(text) && /[Ss]ignals/.test(text));
    check('none of the words call it proven, promise a result or tell anyone to buy', [README, WP, AB, LL].every((t) => { const m = t.match(/Quantum lean[\s\S]{0,700}/g) || []; return m.length > 0 && m.every((x) => !/\bproven\b|guarantee|\bwill (rise|fall|go up|go down)\b|\bbuy now\b/i.test(x)); }));
  }
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to its end', false, e.message);
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
