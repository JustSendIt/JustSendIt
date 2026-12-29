/* ===== Quantum lean on a token's own chart (owner, 2026-12-13: "add the quantum lean and live prices to token charts too") =====

   The same small circuit as lib/predict.js, one for each pool and candle width somebody has switched it on for. It knows
   nothing of BTC, ETH or SOL: it is made from that pool's own candles and learns from that pool alone.

   MADE when it is first asked for: it walks the settled candles the chart itself is drawn from, oldest first, guessing each
   close before it sees it. That walk's count is the back-test. A candle nobody traded in is the last price standing still.
   A pool with too few candles gets no model and is told why. Nor does a quiet one: where the price stands still in most
   candles, "above" and "below" are both mostly wrong, so at least half of the newest must have moved.

   A GUESS is written when somebody is looking and the last one is over. It says whether the pool's price will be above or
   below where it stands at that moment, one candle's width later. The price is the pool's own (lib/poolprice.js). It reads
   settled candles only. Once written it is never changed or dropped. A model of a hundred and some candles is easily surer
   than it has earned to be (one said 97% on its first day, 2026-12-13), so the chance it states is never more than the share
   its own guesses have got right, back-test and live together, pulled toward a half while they are few (claim).

   SCORED when its time is up, looked at or not: the pool's price is read again, and the guess is right, wrong, or flat (the
   price did not move). A price that could not be read within SLACK of that moment makes it missed, and missed ones are
   counted and said. The model then learns one step.

   THE RECORD is this pool and width's, and every token's together. The 30-day test is lib/predict.js's, on the tokens'
   guesses alone, and is kept apart from the one the BTC, ETH and SOL lean is on. Price direction over one candle is close to
   a coin flip: expect about half. Nothing here says buy or sell. */
'use strict';

const P = require('./predict.js');
const SEC = 1000, MIN = 60 * SEC, DAY = 86400e3;
const TFS = ['1m', '5m', '15m', '1h', '4h'];
const TF_MS = { '1m': MIN, '5m': 5 * MIN, '15m': 15 * MIN, '1h': 60 * MIN, '4h': 240 * MIN };
const WALK_MAX = 500;         // settled candles a new model walks
const MOVED_SHARE = 0.5;      // at least this share of the newest MIN_BT closed somewhere else than the one before
const LATE = 5 * MIN;         // the newest settled candle may end this long before now, and a candle's width more
const KEEP_MODELS = 3000, KEEP_MS = 14 * DAY;   // a model nobody has asked for in this long is made again when somebody does. Its record stays
const OPEN_MAX = 2000;        // guesses waiting to be scored, in all
const MAKING_MAX = 2;         // models made at once
const slack = (ms) => Math.min(5 * MIN, Math.max(20 * SEC, ms * 0.05));   // how late a guess's closing price may be read

/* settled candles with the quiet ones filled in: no trade in a candle means the pool's price stood still, with nothing
   traded. cs: [[t, o, h, l, c, v], …] oldest first; until: candles that end after this are not settled. */
function steady(cs, ms, until, max) {
  const out = [];
  for (const c of cs) {
    if (!(c[4] > 0) || c[0] + ms > until) continue;
    for (let last = out[out.length - 1]; last && c[0] - last[0] > ms; last = out[out.length - 1]) {
      if ((c[0] - last[0]) / ms > max) { out.length = 0; break; }   // quieter than the whole walk is long: what came before is of no use
      out.push([last[0] + ms, last[4], last[4], last[4], last[4], 0]);
    }
    out.push([c[0], c[1], c[2], c[3], c[4], c[5] > 0 ? c[5] : 0]);
  }
  for (let last = out[out.length - 1], n = 0; last && last[0] + 2 * ms <= until && n < max; last = out[out.length - 1], n++) out.push([last[0] + ms, last[4], last[4], last[4], last[4], 0]);
  return out.slice(-max);
}
/* the chance a model may state, given how its own guesses have done: no further from a half than their share right, counted
   with forty made-up even ones so a lucky dozen does not read as skill, and never above three in four */
function claim(p, right, n) { const c = Math.min(0.75, Math.max(0.51, (right + 20) / (n + 40))); return Math.min(c, Math.max(1 - c, p)); }
const moved = (cs) => { let n = 0; for (let i = 1; i < cs.length; i++) if (cs[i][4] !== cs[i - 1][4]) n++; return n; };

/* deps: db, now, send, bad, log; candles(q, tf) → { candles, readAt, lag } or { why }; price(q) → { price, src, every, why } */
function createPoolLean(deps) {
  const { db, now } = deps, log = deps.log || (() => {}), pause = deps.pause || (() => new Promise((ok) => setImmediate(ok)));
  db.exec(`
CREATE TABLE IF NOT EXISTS pool_lean_model (key TEXT PRIMARY KEY, params TEXT NOT NULL, steps INTEGER NOT NULL, bt TEXT, made_at INTEGER NOT NULL, used_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pool_lean_log (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL,                  -- chain|pool|token|width
  made_at INTEGER NOT NULL, until INTEGER NOT NULL,           -- when the guess was written, and the moment it is about
  p_up REAL NOT NULL, ref REAL NOT NULL,                      -- its chance of a higher price then, the pool's price when it was written
  x TEXT,                                                     -- the figures it read, kept until it is scored
  close REAL, result TEXT, scored_at INTEGER);                -- filled once: right | wrong | flat | missed
CREATE INDEX IF NOT EXISTS pool_lean_open ON pool_lean_log (until) WHERE result IS NULL;
`);
  { const ONE = require('./onerow.js'); ONE.guard(db, ONE.APP.filter((t) => t.table === 'pool_lean_log'), log); }   // one guess per pool and moment, kept by the database itself
  const q = {
    put: db.prepare('INSERT INTO pool_lean_log (key, made_at, until, p_up, ref, x) VALUES (?, ?, ?, ?, ?, ?)'),
    mark: db.prepare('UPDATE pool_lean_log SET close = ?, result = ?, scored_at = ?, x = NULL WHERE id = ? AND result IS NULL'),
    model: db.prepare('SELECT params, steps, bt, made_at FROM pool_lean_model WHERE key = ?'),
    save: db.prepare('INSERT INTO pool_lean_model (key, params, steps, bt, made_at, used_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET params = excluded.params, steps = excluded.steps, bt = excluded.bt, made_at = excluded.made_at, used_at = excluded.used_at'),
  };
  const idOf = (c) => c.chain + '|' + c.pair + '|' + c.token;
  const chartOf = (key) => { const [chain, pair, token, tf] = key.split('|'); return { chain, pair, token, tf }; };
  const open = new Map(), flying = new Map(), agg = new Map(), days = new Set(), models = new Map();
  let making = 0, busy = false, gateMemo = null;
  // the guesses still waiting, and the record so far: read once, then kept in step
  for (const r of db.prepare('SELECT id, key, made_at, until, p_up, ref, x FROM pool_lean_log INDEXED BY pool_lean_open WHERE result IS NULL').all()) open.set(r.key, r);
  for (const r of db.prepare("SELECT key, SUM(result = 'right') r, SUM(result = 'wrong') w, SUM(result = 'flat') f, SUM(result = 'missed') x, SUM(result IN ('right', 'wrong') AND close > ref) ups, MIN(CASE WHEN result IN ('right', 'wrong') THEN made_at END) first FROM pool_lean_log WHERE result IS NOT NULL GROUP BY key").all())
    agg.set(r.key, { right: Number(r.r) || 0, wrong: Number(r.w) || 0, flat: Number(r.f) || 0, missed: Number(r.x) || 0, ups: Number(r.ups) || 0, first: r.first || null });
  for (const r of db.prepare("SELECT DISTINCT until / 86400000 d FROM pool_lean_log WHERE result IN ('right', 'wrong')").all()) days.add(Number(r.d));

  function load(key) {
    if (models.has(key)) return models.get(key);
    const r = q.model.get(key); if (!r) return null;
    let m = null; try { const p = JSON.parse(r.params), n = P.GATES.length; if (p.v === P.VER && p.w.length === n && p.b.length === n && p.w.concat(p.b).every(Number.isFinite)) m = { key, w: p.w, b: p.b, steps: r.steps, bt: r.bt ? JSON.parse(r.bt) : null, madeAt: r.made_at }; } catch {}
    if (m) keepModel(m);
    return m;
  }
  function keepModel(m) { if (models.size >= 500 && !models.has(m.key)) models.delete(models.keys().next().value); models.set(m.key, m); }
  function save(m) { q.save.run(m.key, JSON.stringify({ v: P.VER, w: m.w, b: m.b }), m.steps, m.bt ? JSON.stringify(m.bt) : null, m.madeAt, now()); keepModel(m); }

  // the settled candles a guess reads, or why there are none to read
  async function settled(c, tf) {
    const ms = TF_MS[tf]; let r = null; try { r = await deps.candles(c, tf); } catch {}
    if (!r || !Array.isArray(r.candles)) return { why: (r && r.why) || 'This pool’s candles could not be read just now.' };
    const cs = steady(r.candles, ms, r.readAt - (r.lag || 0), WALK_MAX), last = cs[cs.length - 1];
    if (cs.length < P.MIN_BT) return { why: 'The model needs ' + P.MIN_BT + ' candles of history at this width, and this pool has ' + cs.length + '.' };
    if (now() - (last[0] + ms) > ms + LATE) return { why: 'This pool’s newest candles could not be read just now.' };
    const n = moved(cs.slice(-P.MIN_BT - 1)); if (n < MOVED_SHARE * P.MIN_BT) return { why: 'This pool is too quiet to guess at this width: its price moved in ' + n + ' of the last ' + P.MIN_BT + ' candles.' };
    return { cs, ms };
  }
  async function make(key, cs, ms) {
    if (making >= MAKING_MAX) return { why: 'The model is being made for other charts just now. Trying again.' };
    making++;
    try {
      const m = P.fresh(key); m.madeAt = now();
      m.bt = Object.assign(await P.walk(m, cs, ms, pause), { at: m.madeAt });
      save(m);
      return { m };
    } finally { making--; }
  }
  // one new guess for a pool and width whose last one is over. Answers why there is none, or null once it is written
  async function guess(c, tf) {
    const key = idOf(c) + '|' + tf, due = open.get(key);
    if (due) { if (due.until > now()) return null; await score(due); if (open.has(key)) return 'The last guess is being scored.'; }
    if (open.size >= OPEN_MAX) return 'Too many charts are being guessed at just now. Trying again.';
    const s = await settled(c, tf); if (s.why) return s.why;
    let m = load(key); if (!m) { const r = await make(key, s.cs, s.ms); if (r.why) return r.why; m = r.m; }
    const x = P.figures(s.cs.slice(-(P.LOOK + 2)), s.ms, P.dotsOf(s.cs, s.ms)); if (!x) return 'The model could not read this pool’s last candles.';
    const p = await deps.price(c); if (!(p && p.price > 0)) return 'The pool’s price could not be read just now, and a guess is measured from it.';
    if (open.has(key)) return null;
    const t = now(), a = agg.get(key), bt = m.bt || { right: 0, n: 0 },
      pUp = claim(P.predict(m, x), bt.right + (a ? a.right : 0), bt.n + (a ? a.right + a.wrong : 0)), row = { key, made_at: t, until: t + s.ms, p_up: pUp, ref: p.price, x: JSON.stringify(x.map((v) => Math.round(v * 1e6) / 1e6)) };
    row.id = Number(q.put.run(key, row.made_at, row.until, row.p_up, row.ref, row.x).lastInsertRowid);
    open.set(key, row); save(m);
    return null;
  }
  // a guess whose time is up, held against the pool's price now
  async function score(g) {
    const c = chartOf(g.key), ms = TF_MS[c.tf]; let close = null;
    if (now() - g.until <= slack(ms)) { try { const p = await deps.price(c); if (p && p.price > 0) close = p.price; } catch {} if (close == null && now() - g.until <= slack(ms)) return; }   // not read yet: asked again at the next tick
    if (open.get(g.key) !== g) return;   // scored while the price was being read
    const t = now(), up = close > g.ref, res = close == null ? 'missed' : close === g.ref ? 'flat' : (g.p_up >= 0.5) === up ? 'right' : 'wrong';
    q.mark.run(close, res, t, g.id); open.delete(g.key); gateMemo = null;
    let a = agg.get(g.key); if (!a) agg.set(g.key, a = { right: 0, wrong: 0, flat: 0, missed: 0, ups: 0, first: null });
    a[res]++;
    if (res !== 'right' && res !== 'wrong') return;
    if (up) a.ups++; if (a.first == null) a.first = g.made_at; days.add(Math.floor(g.until / DAY));
    const m = load(g.key); let x = null; try { x = JSON.parse(g.x); } catch {}
    if (m && Array.isArray(x) && x.length === P.FIGS && x.every(Number.isFinite)) { P.learn(m, x, up ? 1 : 0); q.save.run(m.key, JSON.stringify({ v: P.VER, w: m.w, b: m.b }), m.steps, m.bt ? JSON.stringify(m.bt) : null, m.madeAt, t); }
  }
  async function tick() {
    if (busy) return; busy = true;
    try {
      const t = now(), due = [...open.values()].filter((g) => g.until <= t);
      for (let i = 0; i < due.length; i += 5) await Promise.all(due.slice(i, i + 5).map((g) => score(g).catch((e) => log('token lean: ' + String((e && e.message) || e)))));
    } finally { busy = false; }
  }
  // once an hour: the models nobody has asked for lately. Guesses and their results are kept
  function sweep() {
    db.prepare('DELETE FROM pool_lean_model WHERE used_at < ?').run(now() - KEEP_MS);
    db.prepare('DELETE FROM pool_lean_model WHERE key IN (SELECT key FROM pool_lean_model ORDER BY used_at DESC LIMIT -1 OFFSET ?)').run(KEEP_MODELS);
    models.clear();
  }

  function tally(key) {
    const s = { right: 0, wrong: 0, flat: 0, missed: 0, ups: 0, since: null };
    for (const a of key ? [agg.get(key)].filter(Boolean) : agg.values()) { s.right += a.right; s.wrong += a.wrong; s.flat += a.flat; s.missed += a.missed; s.ups += a.ups; if (a.first != null && (s.since == null || a.first < s.since)) s.since = a.first; }
    const n = s.right + s.wrong;
    return { right: s.right, wrong: s.wrong, n, flat: s.flat, missed: s.missed, pct: n ? (s.right / n) * 100 : null, upPct: n ? (s.ups / n) * 100 : null, since: s.since };
  }
  // where the 30-day test stands, every token's guesses together: the same bar as lib/predict.js's
  function test() {
    const t = now(); if (gateMemo && t - gateMemo.at < 20 * SEC) return gateMemo.v;
    const a = tally(), nd = days.size, lo = P.lower(a.right, a.n), floor = a.n ? Math.max(0.5, a.upPct / 100, 1 - a.upPct / 100) : 0.5;
    const time = a.since != null && t - a.since >= P.NEED_DAYS * DAY && nd >= P.NEED_DAYS, passed = time && a.n >= P.MIN_LEAN && lo > floor;
    const v = { passed, days: nd, need: P.NEED_DAYS, why: !time ? 'Day ' + Math.min(nd, P.NEED_DAYS) + ' of ' + P.NEED_DAYS + '.' : passed ? P.NEED_DAYS + ' days of live record, and it beats chance.' : P.NEED_DAYS + ' days reached, but the live record does not beat chance.' };
    gateMemo = { at: t, v }; return v;
  }
  const NOTE = 'A model made from this pool’s own candles. Its guess is counted right or wrong against the pool’s price. Quantum-circuit maths on an ordinary server: no quantum computer, and often no better than a coin. Not advice.';
  function view(c, tf, why) {
    const t = now(), id = idOf(c), ladder = [];
    for (const w of TFS) { const g = open.get(id + '|' + w); if (g && g.until > t) { const r = tally(g.key); ladder.push({ tf: w, t: g.made_at, until: g.until, madeAt: g.made_at, pUp: g.p_up, lean: g.p_up >= 0.5 ? 'up' : 'down', ref: g.ref, record: { n: r.n, right: r.right, pct: r.pct } }); } }
    const m = load(id + '|' + tf), bt = m && m.bt, guessed = ladder.find((x) => x.tf === tf) || null;
    return { ready: true, pool: true, chain: c.chain, pair: c.pair, token: c.token, tf, at: t, guess: guessed, why: guessed ? null : why || 'No guess just now.', ladder, record: tally(id + '|' + tf), overall: tally(),
      backtest: bt ? { n: bt.n, right: bt.right, pct: bt.n ? (bt.right / bt.n) * 100 : null, upPct: bt.n ? (bt.ups / bt.n) * 100 : null, from: bt.from, to: bt.to } : null, test: test(), note: NOTE };
  }
  async function ask(c, tf) {
    const key = idOf(c) + '|' + tf, g = open.get(key); let why = null;
    if (!(g && g.until > now())) {
      if (!flying.has(key)) flying.set(key, guess(c, tf).catch((e) => { log('token lean: ' + String((e && e.message) || e)); return 'The model could not be read just now. Trying again.'; }).finally(() => flying.delete(key)));
      why = await flying.get(key);
    }
    return view(c, tf, why);
  }
  const admin = () => ({ models: Number(db.prepare('SELECT COUNT(*) n FROM pool_lean_model').get().n) || 0, open: open.size, pools: new Set([...agg.keys()].map((k) => k.slice(0, k.lastIndexOf('|')))).size, record: tally(), test: test() });
  return { ask, tick, sweep, view, admin, tally, test, _open: open, _score: score, _models: models };
}

module.exports = { createPoolLean, steady, moved, claim, slack, TFS, TF_MS, WALK_MAX, MOVED_SHARE };
