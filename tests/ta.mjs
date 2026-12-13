/* ===== Chart patterns and signal dots (owner, 2026-12-09: "auto show patterns on a chart if a user wants … show high
   probability buy and sell signals with green and red dots on the chart that users can toggle on any chart. Make sure users
   know this is not financial advice and everything is a best estimate based on math"; then "make it only available to
   verified Send Users.") =====
   The maths on its own (lib/ta.js: the indicators, the shapes, the dots, what followed them), then the real route on the
   runner's throwaway server: who may ask, what a bad question gets, and that the maths is not handed out as a public file.
   Then the two charts' wiring and the words. Every account it makes it deletes. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, DB_PATH, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const TA = require(path.join(ROOT, 'lib', 'ta.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const LIB = readFileSync(path.join(ROOT, 'lib', 'ta.js'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const near = (a, b, tol) => Math.abs(a - b) <= (tol || 1e-9);
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const sha = (t) => createHash('sha256').update(String(t)).digest('hex');
const made = [];
function mkUser(name, verified, id) {   // id: the admin account on the runner's server (987654)
  db.prepare('DELETE FROM users WHERE username = ?').run(name);
  const cols = (id ? 'id, ' : '') + 'username, created_at, avatar, auto_named' + (verified ? ', holder_verified_at, holder_state' : '');
  const vals = (id ? [id] : []).concat([name, Date.now(), '🧪', 0], verified ? [Date.now(), 'ok'] : []);
  db.prepare('INSERT INTO users (' + cols + ') VALUES (' + vals.map(() => '?').join(',') + ')').run(...vals);
  const uid = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id; made.push(uid);
  const raw = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(sha(raw), uid, Date.now(), Date.now() + 864e5);
  return { id: uid, cookie: 'sid=' + raw + '; jsi_age=18' };
}
async function api(p, o = {}) {
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: o.cookie || 'jsi_age=18' } });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text, headers: r.headers };
}

/* candles from a list of closes: each opens at the close before it, with a small wick each side */
const T0 = 1.7e12, MIN = 60e3;
const mk = (closes, pad = 0.1, vol = 10) => closes.map((c, i) => { const o = i ? closes[i - 1] : c; return [T0 + i * MIN, o, Math.max(o, c) + pad, Math.min(o, c) - pad, c, vol]; });
const line = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * (i + 1)) / n);
const path2 = (start, legs) => { const out = [start]; let at = start; for (const [to, n] of legs) { out.push(...line(at, to, n)); at = to; } return out; };
const flip = (cs, about) => cs.map((c) => [c[0], about - c[1], about - c[3], about - c[2], about - c[4], c[5]]);
function rnd(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function walk(n, seed) {
  const r = rnd(seed), out = []; let c = 100;
  for (let i = 0; i < n; i++) { const o = c; c = o * (1 + (r() - 0.5) * 0.02); out.push([T0 + i * MIN, o, Math.max(o, c) * (1 + r() * 0.003), Math.min(o, c) * (1 - r() * 0.003), c, 5 + r() * 20]); }
  return out;
}

try {
  /* ═══ 1. the indicators, against values worked by hand ═══ */
  {
    const s = TA.sma([1, 2, 3, 4, 5], 3);
    check('a simple average is the mean of the last n, and nothing before there are n', s[0] === null && s[1] === null && s[2] === 2 && s[3] === 3 && s[4] === 4, JSON.stringify(s));
    const e = TA.ema([2, 4, 6, 8], 3);
    check('an EMA starts at the simple average of its first n, then weights 2/(n+1)', e[1] === null && e[2] === 4 && near(e[3], 8 * 0.5 + 4 * 0.5), JSON.stringify(e));
    const up = Array.from({ length: 30 }, (_, i) => 100 + i), flat = new Array(30).fill(100);
    check('RSI 14 of a rise that never falls is 100, of a flat line 50, and is unknown before 15 closes', TA.rsi(up, 14)[29] === 100 && TA.rsi(flat, 14)[29] === 50 && TA.rsi(up, 14)[13] === null && TA.rsi(up, 14)[14] === 100);
    const dn = Array.from({ length: 30 }, (_, i) => 100 - i);
    check('  ...and of a fall that never rises, 0', TA.rsi(dn, 14)[29] === 0);
    // Wilder's own smoothing: 14 moves of +1 then one of -1 gives avg gain 13/14, avg loss 1/14
    const w = Array.from({ length: 15 }, (_, i) => 100 + i).concat([113]);
    check('  ...smoothed the way Wilder did it', near(TA.rsi(w, 14)[15], 100 - 100 / (1 + (13 / 14) / (1 / 14)), 1e-9), TA.rsi(w, 14)[15]);
    const m = TA.macd(flat.concat(flat));
    check('MACD of a flat line is 0, with its signal line from the 34th close', m.line[25] === 0 && m.line[24] === null && m.sig[33] === 0 && m.sig[32] === null);
    const b = TA.bollinger([1, 1, 1, 3, 3, 3], 6, 2);
    check('Bollinger bands are the average and two standard deviations each side', near(b.mid[5], 2) && near(b.up[5], 4) && near(b.lo[5], 0), JSON.stringify([b.mid[5], b.up[5], b.lo[5]]));
    const H = new Array(20).fill(11), L = new Array(20).fill(9), C = new Array(20).fill(10);
    check('ATR 14 of candles that each span 2 is 2', near(TA.atr(H, L, C, 14)[19], 2) && TA.atr(H, L, C, 14)[13] === null);
    const f = TA.fit([[0, 1], [1, 3], [2, 5]]);
    check('the least-squares line through points on a line is that line', near(f.a, 1) && near(f.b, 2) && near(f.at(10), 21));
  }

  /* ═══ 2. what it will not do ═══ */
  {
    const few = TA.analyse(mk(line(100, 110, 40)), {});
    check('fewer than 60 finished candles: no analysis, and the answer says why', few.ok === false && /60/.test(few.why) && few.signals.length === 0 && few.patterns.length === 0 && few.record === null, few.why);
    check('  ...it still carries the notice', /Not financial advice/.test(few.note) && /best estimate/.test(few.note) && /can be wrong/.test(few.note));
    const cs = walk(120, 7), tEnd = cs[119][0];
    const open = TA.analyse(cs, { tfMs: MIN, now: tEnd + 30e3 }), shut = TA.analyse(cs, { tfMs: MIN, now: tEnd + MIN });
    check('the candle still being made is left out', open.n === 119 && shut.n === 120 && open.to === cs[118][0], open.n + ' ' + shut.n);
    const bad = TA.analyse(cs.concat([[tEnd + MIN, 0, 1, 1, 1, 1], [tEnd + 2 * MIN, NaN, 1, 1, 1, 1], null]), {});
    check('a candle with no price is dropped, not analysed', bad.n === 120);
  }

  /* ═══ 2b. the predicted move, the dot's size, and the bar (owner, 2026-12-11: "make it scale in size based on how big the predicted move is and only show if more than a .25% move") ═══ */
  {
    const H = TA.HORIZON, calm = (cs, k) => cs.map((c) => [c[0], ...c.slice(1, 5).map((p) => 100 * Math.pow(p / 100, k)), c[5]]);
    check('the bar is a predicted move over 0.25% within ten candles, the one 70% of at least 30 earlier runs reached', TA.MOVE === 0.25 && TA.SURE === 70 && TA.MIN_PAST === 30 && H === 10);
    let shown = 0, hidden = 0, sums = true, subset = true, tally = true, early = true, bad = '';
    for (const [seed, k] of [[42, 0.2], [5, 0.3], [9, 0.35], [11, 0.4], [23, 1], [31, 2]]) {
      const cs = calm(walk(500, seed), k), all = TA.analyse(cs, {}), st = TA.analyse(cs, { strong: true }), idx = new Map(cs.map((c, i) => [c[0], i]));
      const A = TA.atr(cs.map((c) => c[2]), cs.map((c) => c[3]), cs.map((c) => c[4]), 14), by = new Map(st.signals.map((s) => [s.t + s.dir, s]));
      const run = (i, up) => { let m = 0; for (let j = i + 1; j <= Math.min(cs.length - 1, i + H); j++) m = Math.max(m, up ? cs[j][2] - cs[i][4] : cs[i][4] - cs[j][3]); return m; };
      let n = 0, good = 0, clean = 0;
      for (const s of all.signals) {
        const i = idx.get(s.t), up = s.dir === 'up', past = []; for (let j = 0; j + H <= i; j++) if (A[j] > 0) past.push(run(j, up) / A[j]);
        // the long way: the largest earlier run that at least 70% of them reached, at the dot's own range
        let q = 0; for (const x of past) if (x > q && past.filter((y) => y >= x).length * 100 >= 70 * past.length) q = x;
        const step = q * A[i], est = (step / cs[i][4]) * 100, is = past.length >= 30 && est > 0.25, got = by.get(s.t + s.dir);
        if (is !== !!got) { sums = false; bad = [seed, i, est].join(' '); }
        if (!got) { hidden++; continue; }
        shown++; const hit = run(i, up) >= step, done = i + H < cs.length;
        if (!near(got.move.pct, est, 1e-9) || got.move.n !== past.length || got.moved !== (hit ? true : done ? false : null)) { sums = false; bad = JSON.stringify([got.move, got.moved, est, hit, done]); }
        if (done) { n++; if (hit) good++; let c = null; for (let j = i + 1; j <= i + H && c == null; j++) { const w = (up ? cs[j][2] - cs[i][4] : cs[i][4] - cs[j][3]) >= step, a = (up ? cs[i][4] - cs[j][3] : cs[j][2] - cs[i][4]) >= step; if (w || a) c = w && !a; } if (c) clean++; }
      }
      const m = st.move;
      if (m.shown !== st.signals.length || m.shown + m.hidden !== all.signals.length || m.n !== n || m.good !== good || m.clean !== clean || m.clean > m.good || st.record.up.n + st.record.down.n !== n) { tally = false; bad = JSON.stringify([m, n, good, clean]); }
      if (!st.signals.every((s) => all.signals.some((x) => x.t === s.t && x.dir === s.dir && x.n === s.n)) || 'move' in all || all.signals.some((s) => 'move' in s)) subset = false;
      // no hindsight: the chart cut short at any candle shows the same dots up to there, with the same predicted move
      const say = (s) => s.t + s.dir + s.move.pct.toFixed(9) + '/' + s.move.n;
      for (const e of [180, 300, 420]) if (TA.analyse(cs.slice(0, e), { strong: true }).signals.map(say).join() !== st.signals.filter((s) => s.t <= cs[e - 1][0]).map(say).join()) early = false;
    }
    check('a dot is given only when its predicted move is over 0.25%, worked the long way here from the candles before it', sums && shown > 5 && hidden > 5, [shown, hidden, bad]);
    check('  ...the shown ones are dots the rules made, none moved or invented, and without the filter nothing is different', subset);
    check('  ...later candles never change which dots are shown, or their predicted move', early);
    check('  ...and the answer counts its own: shown, hidden, how many went that far, and how many before going as far against', tally, bad);
    const still = TA.analyse(calm(walk(420, 42), 0.02), { strong: true });
    check('a chart that barely moves shows no dot at all, and says how many it left out', still.ok && still.signals.length === 0 && still.move.shown === 0 && still.move.hidden > 0 && still.record.up.pct === null, JSON.stringify(still.move));
    const CT = PUB('chartta.js'), ABOUT = PUB('about.html'), WP = PUB('whitepaper.html'), LLMS = PUB('llms.txt'), SENDY = PUB('sendy.js'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const src = (CT.match(/const dotSize = (\(m\) => .+);\n/) || [])[1], size = src ? new Function('return ' + src)() : () => 0, at = (pct) => size({ pct, n: 50 });
    check('the dot grows with the move: area in step with it, 4 px at 0.25% to 14 px from about 3%, and never larger', at(0.25) === 4 && at(1) === 8 && near((at(2) / at(1)) ** 2, 2, 1e-9) && at(0.5) > at(0.3) && at(3.1) === 14 && at(40) === 14 && /r = dotSize\(s\.move\), col/.test(CT) && /r: Math\.max\(12, r \+ 3\)/.test(CT), [at(0.25), at(1), at(2), at(40)]);
    check('the route and the page: members are only ever sent those, and the chart says what the size means', /analyse\(r\.candles \|\| \[\], \{ strong: true, tfMs/.test(LIB) && /delete body\.move;/.test(LIB) && /Bigger dot, bigger predicted move\./.test(CT) && /before going as far the other way/.test(CT) && /smaller hidden/.test(CT) && /Predicted move: /.test(CT));
    check('  ...the learning scorer still reads every dot', /TA\.analyse\(cs, \{ tfMs: ms, now: cs\[cs\.length - 1\]\[0\] \+ ms \}\)/.test(readFileSync(path.join(ROOT, 'lib', 'predict.js'), 'utf8')));
    check('  ...and the docs say the size, the bar, and that price can go the other way first', [ABOUT, WP, README, LLMS, SENDY].every((d) => /70%/.test(d) && /0\.25%/.test(d) && /predicted move/.test(d)) && [ABOUT, WP, LLMS].every((d) => /the other way first/.test(d)));
  }

  /* ═══ 3. the dots: placed on finished candles from the candles up to them, and never moved afterwards ═══ */
  {
    const cs = walk(420, 42), full = TA.analyse(cs, {});
    const key = (s) => [s.t, s.dir, s.n, s.rules.join('|')].join('#');
    check('a long random walk gets dots of both colours', full.ok && full.signals.some((s) => s.dir === 'up') && full.signals.some((s) => s.dir === 'down'), full.signals.length);
    let same = true, where = '';
    for (const e of [140, 199, 263, 331, 400]) {
      const part = TA.analyse(cs.slice(0, e), {}), want = full.signals.filter((s) => s.t <= cs[e - 1][0]).map(key).join('\n'), got = part.signals.map(key).join('\n');
      if (want !== got) { same = false; where = 'at ' + e; }
    }
    check('a dot uses only the candles up to its own: later candles never move, add or remove an earlier dot', same, where);
    const idx = new Map(cs.map((c, i) => [c[0], i]));
    check('every dot has at least ' + TA.NEED + ' rules, and says each one', full.signals.every((s) => s.n >= TA.NEED && s.rules.length === s.n && s.rules.every((r) => typeof r === 'string' && r.length > 5)));
    check('no dot before the slowest average has its 50 candles', full.signals.every((s) => idx.get(s.t) >= TA.WARM));
    const gaps = (dir) => { const at = full.signals.filter((s) => s.dir === dir).map((s) => idx.get(s.t)); return at.every((v, i) => !i || v - at[i - 1] >= TA.COOL); };
    check('two dots of one colour are at least ' + TA.COOL + ' candles apart', gaps('up') && gaps('down'));
    check('a green dot sits at its candle’s low and a red one at its high', full.signals.every((s) => { const c = cs[idx.get(s.t)]; return s.p === (s.dir === 'up' ? c[3] : c[2]) && s.close === c[4]; }));
    /* what followed: worked again here from the candles */
    const H = TA.HORIZON, last = cs.length - 1; let ok = true; const cnt = { up: [0, 0], down: [0, 0] };
    for (const s of full.signals) {
      const i = idx.get(s.t);
      if (i + H > last) { if (s.after !== null) ok = false; continue; }
      const mv = (cs[i + H][4] / cs[i][4] - 1) * 100; if (!near(s.after, Math.round(mv * 100) / 100, 1e-9)) ok = false;
      cnt[s.dir][0]++; if (s.dir === 'up' ? mv > 0 : mv < 0) cnt[s.dir][1]++;
    }
    const R = full.record;
    check('what followed a dot is the close ' + H + ' candles later against its own close; a dot too new for that says null', ok);
    check('the counts are the dots that have ' + H + ' candles after them, and how many went the dot’s way', R.up.n === cnt.up[0] && R.up.good === cnt.up[1] && R.down.n === cnt.down[0] && R.down.good === cnt.down[1], JSON.stringify(R));
    let bn = 0, bu = 0; for (let i = TA.WARM; i + H <= last; i++) { bn++; if (cs[i + H][4] > cs[i][4]) bu++; }
    check('beside them, what followed every candle (the base rate)', R.base.n === bn && R.base.upPct === Math.round((bu / bn) * 100), JSON.stringify(R.base));
    check('a share is worked out only from ' + TA.MIN_SAMPLE + ' dots or more: fewer is null with the reason',
      [R.up, R.down].every((x) => (x.n >= TA.MIN_SAMPLE ? x.pct === Math.round((x.good / x.n) * 100) && x.why === null : x.pct === null && /too few to count/.test(x.why))));
    const small = TA.analyse(walk(75, 3), {});
    check('  ...on a short chart both are null', small.ok && small.record.up.pct === null && small.record.down.pct === null && /too few/.test(small.record.up.why), JSON.stringify(small.record.up));
    check('the record says it is a sample of the past, not a forecast', /not a forecast/.test(R.note) && /sample/.test(R.note));
    /* the estimate (owner, 2026-12-09: "show the signal on the candle, try to be predictive but honest") */
    check('every dot with ' + H + ' candles after it says whether the close went its way; a newer one says null', full.signals.every((s) => (s.after === null ? s.hit === null : s.hit === (s.dir === 'up' ? cs[idx.get(s.t) + H][4] > cs[idx.get(s.t)][4] : cs[idx.get(s.t) + H][4] < cs[idx.get(s.t)][4]))));
    const med = (dir) => { const a = full.signals.filter((s) => s.dir === dir && s.after !== null).map((s) => { const i = idx.get(s.t); return (cs[i + H][4] / cs[i][4] - 1) * 100; }).sort((x, y) => x - y), m = a.length >> 1; return a.length ? (a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) : null; };
    const honest = (dir, x, basePct) => {
      const e = x.est; if (!e) return false;
      const pct = x.n ? Math.round((x.good / x.n) * 100) : null, m = x.n ? Math.round(med(dir) * 100) / 100 : null, goes = dir === 'up' ? m > 0 : m < 0;
      if (x.n < TA.MIN_SAMPLE) return e.ok === false && /No estimate/.test(e.why) && e.why.includes(TA.MIN_SAMPLE + ' are needed');
      if (pct <= basePct) return e.ok === false && /no better than any candle/.test(e.why);
      if (!goes) return e.ok === false && /the middle move/.test(e.why);
      return e.ok === true && e.n === x.n && e.good === x.good && e.pct === pct && e.basePct === basePct && near(e.med, m, 1e-9) && e.horizon === H;
    };
    check('an estimate is given only with ' + TA.MIN_SAMPLE + ' earlier dots, a share better than any candle’s and a middle move the dot’s way; otherwise the reason', honest('up', R.up, R.base.upPct) && honest('down', R.down, R.base.downPct), JSON.stringify([R.up.est, R.down.est]));
    // every branch, on made-up markets: at least one chart gives an estimate, one says too few, and one says no better or the wrong way
    { const seen = { ok: 0, few: 0, flat: 0, bad: 0 }; let all = true;
      for (let sd = 1; sd <= 40; sd++) { const cc = walk(sd % 2 ? 900 : 140, sd), a = TA.analyse(cc, {}); if (!a.ok) continue; const ix = new Map(cc.map((c, i) => [c[0], i]));
        for (const dir of ['up', 'down']) { const x = a.record[dir], e = x.est, b = dir === 'up' ? a.record.base.upPct : a.record.base.downPct;
          if (e.ok) { seen.ok++; if (!(x.n >= TA.MIN_SAMPLE && e.pct > b && (dir === 'up' ? e.med > 0 : e.med < 0))) all = false; }
          else { if (/are needed/.test(e.why)) seen.few++; else if (/no better/.test(e.why)) seen.flat++; else if (/middle move/.test(e.why)) seen.bad++; else all = false; if (typeof e.why !== 'string' || e.why.length < 20) all = false; } } }
      check('over 40 made-up markets no estimate is ever given without its three conditions, and every refusal says why', all && seen.ok > 0 && seen.few > 0 && seen.flat + seen.bad > 0, JSON.stringify(seen)); }
    check('no volume on the candles: the volume rule is never claimed', TA.analyse(cs.map((c) => c.slice(0, 5)), {}).signals.every((s) => !s.rules.some((r) => /volume/.test(r))) && full.now.volume === true);
    check('the state now: trend, RSI and the averages, read from the last finished candle', ['up', 'down', 'sideways'].includes(full.now.trend) && full.now.rsi >= 0 && full.now.rsi <= 100 && full.now.close === cs[last][4] && full.now.ema50 > 0);
  }

  /* ═══ 4. the shapes, each on candles drawn to be one ═══ */
  {
    const dt = mk(path2(106, [[100, 8], [120, 30], [110, 10], [120.2, 10], [98, 24], [99, 6]]));
    const a = TA.analyse(dt, {}), top = a.patterns.find((p) => p.kind === 'double-top');
    check('two matching highs and a close under the low between them: a double top, confirmed, leaning down', top && top.state === 'confirmed' && top.bias === 'down' && top.path.length === 3, JSON.stringify(a.patterns.map((p) => p.kind + ':' + p.state)));
    check('  ...its neckline is that low, and the textbook measured move is the pattern’s height below it', top && near(top.level, 109.9, 1e-6) && near(top.target, 109.9 - (120.1 - 109.9), 1e-6), top && top.level + ' ' + top.target);
    const b = TA.analyse(flip(dt, 220), {}), bot = b.patterns.find((p) => p.kind === 'double-bottom');
    check('the same upside down: a double bottom, confirmed, leaning up', bot && bot.state === 'confirmed' && bot.bias === 'up' && bot.target > bot.level, JSON.stringify(b.patterns.map((p) => p.kind + ':' + p.state)));
    const forming = TA.analyse(mk(path2(106, [[100, 8], [120, 30], [110, 10], [120.2, 10], [114, 6]])), {}).patterns.find((p) => p.kind === 'double-top');
    check('before the close under the neckline it is only forming, with no measured move', forming && forming.state === 'forming' && forming.target === null);
    const undone = TA.analyse(mk(path2(106, [[100, 8], [120, 30], [110, 10], [120.2, 10], [116, 4], [126, 10]])), {}).patterns.find((p) => p.kind === 'double-top');
    check('a close above both highs undoes it: it is not drawn', !undone);

    const hs = mk(path2(106, [[100, 8], [115, 15], [108, 8], [125, 14], [108.5, 14], [115.5, 8], [95, 20], [96, 5]]));
    const c = TA.analyse(hs, {}), h = c.patterns.find((p) => p.kind === 'head-shoulders');
    check('a peak between two lower peaks and a close under the line through the dips: head and shoulders, confirmed', h && h.state === 'confirmed' && h.bias === 'down' && h.path.length === 5 && h.target < h.level, JSON.stringify(c.patterns.map((p) => p.kind + ':' + p.state)));
    const ih = TA.analyse(flip(hs, 220), {}).patterns.find((p) => p.kind === 'inverse-head-shoulders');
    check('  ...and upside down, the inverse, leaning up', ih && ih.state === 'confirmed' && ih.bias === 'up');

    const zig = (n, upN, upBy, dnN, dnBy) => { const legs = []; let at = 100; for (let i = 0; i < n; i++) { at += upBy; legs.push([at, upN]); at -= dnBy; legs.push([at, dnN]); } return path2(100, legs); };
    const ch = TA.analyse(mk(zig(6, 12, 10.8, 6, 6)), {}).patterns.find((p) => /channel|wedge|triangle|range/.test(p.kind));
    check('highs and lows rising side by side: a rising channel, two lines', ch && ch.kind === 'rising-channel' && ch.bias === 'up' && ch.lines.length === 2 && ch.path === null, ch && ch.kind);
    const fc = TA.analyse(flip(mk(zig(6, 12, 10.8, 6, 6)), 400), {}).patterns.find((p) => /channel/.test(p.kind));
    check('  ...falling side by side: a falling channel', fc && fc.kind === 'falling-channel' && fc.bias === 'down', fc && fc.kind);
    const tri = mk(path2(110, [[100, 20], [120, 10], [104, 8], [120, 8], [108, 6], [120, 6], [112, 4], [120, 4], [115, 4], [118, 3]]));
    const at = TA.analyse(tri, {}).patterns.find((p) => /triangle|wedge|channel/.test(p.kind));
    check('flat highs over rising lows: an ascending triangle, leaning up', at && at.kind === 'ascending-triangle' && at.bias === 'up' && at.state === 'forming', at && at.kind + ':' + at.state);
    const dtri = TA.analyse(flip(tri, 220), {}).patterns.find((p) => /triangle|wedge|channel/.test(p.kind));
    check('  ...flat lows under falling highs: a descending triangle', dtri && dtri.kind === 'descending-triangle' && dtri.bias === 'down', dtri && dtri.kind);
    /* a wedge and its heart line (owner, 2026-12-11: "show the heart line on wedge signals"), then every shape that has
       two sides ("Show the heart lines on all signals that have one") */
    const wcs = mk(path2(108, [[99, 20], [112, 7], [104, 5], [115, 7], [109, 5], [118, 7], [114, 5], [121, 7], [119, 5], [121, 4]]));
    const rw = TA.analyse(wcs, {}).patterns.find((p) => /wedge/.test(p.kind)), fw = TA.analyse(flip(wcs, 220), {}).patterns.find((p) => /wedge/.test(p.kind));
    check('highs and lows rising but squeezing together: a rising wedge, and upside down a falling one', rw && rw.kind === 'rising-wedge' && rw.bias === 'down' && fw && fw.kind === 'falling-wedge' && fw.bias === 'up', rw && rw.kind + ' ' + (fw && fw.kind));
    const middle = (p) => [0, 1].every((k) => p.heart[k][0] === p.lines[0][k][0] && near(p.heart[k][1], (p.lines[0][k][1] + p.lines[1][k][1]) / 2, 1e-9));
    check('  ...each carries its heart line: halfway between its two sides at both ends, and says so', rw.heart && fw.heart && middle(rw) && middle(fw) && rw.lines.length === 2 && /The dashed heart line is halfway between the two sides\./.test(rw.what));
    check('  ...and so does every other shape with two sides: a channel and a triangle, halfway between them and saying so', [ch, fc, at, dtri].every((p) => p.heart && middle(p) && /The dashed heart line is halfway between the two sides\./.test(p.what)));
    const rg = TA.analyse(mk(zig(6, 8, 10, 8, 10)), {}).patterns.find((p) => /channel|wedge|triangle|range/.test(p.kind));
    check('  ...a sideways range too', rg && rg.kind === 'range' && rg.heart && middle(rg), rg && rg.kind);
    check('  ...a shape with no two sides has none: a double top or bottom, a head and shoulders', [top, bot, h, ih].every((p) => !p.heart && !/heart line/.test(p.what)));
    const long = []; for (const c of wcs) for (let q = 0; q < 2; q++) { const o = q ? (c[1] + c[4]) / 2 : c[1], e = q ? c[4] : (c[1] + c[4]) / 2; long.push([T0 + long.length * MIN, o, Math.max(o, e) + 0.1, Math.min(o, e) - 0.1, e, 10]); }
    const ww = TA.widePatterns(long, 2, MIN).patterns.find((p) => /wedge/.test(p.kind));
    check('  ...the wider view’s wedge too', ww && ww.heart && middle(ww), ww && ww.kind);
    const CTA = PUB('chartta.js');
    check('  ...drawn dashed and pale over a dark edge, named, with a pointer card that gives its price', /if \(p\.heart\) \{/.test(CTA) && /ctx\.strokeStyle = HEART; ctx\.setLineDash\(\[8, 5\]\)/.test(CTA) && /'♥ heart line'/.test(CTA) && /Halfway between its two sides: ' \+ esc\(fmt\(v1\)\)/.test(CTA));
    check('  ...and every guide says what it is and which shapes have one', ['about.html', 'whitepaper.html', 'llms.txt', 'sendy.js'].map(PUB).concat(readFileSync(path.join(ROOT, 'README.md'), 'utf8')).every((d) => /heart line/.test(d) && /halfway between/.test(d) && /two sides/.test(d) && /flag/.test(d) && !/A wedge also (gets|shows|carries)/.test(d)));
    const flat = Array.from({ length: 60 }, (_, i) => 100 + (i % 2 ? 0.1 : -0.1));
    const fl = TA.analyse(mk(flat.concat(line(100, 108, 8), line(108, 107.5, 10)), 0.05), {}).patterns.find((p) => /flag/.test(p.kind));
    check('a fast move then a tight drift against it: a bull flag, with its pole', fl && fl.kind === 'bull-flag' && fl.bias === 'up' && fl.lines.length === 3 && /pole/.test(fl.what), fl && fl.kind);
    check('  ...its band has a heart line too: halfway between the band’s two sides at both ends, not along the pole', fl && fl.heart && [0, 1].every((k) => fl.heart[k][0] === fl.lines[1][k][0] && near(fl.heart[k][1], (fl.lines[1][k][1] + fl.lines[2][k][1]) / 2, 1e-9)) && /heart line is halfway between the band’s two sides/.test(fl.what), fl && fl.heart);
    /* ahead of now (owner, 2026-12-11: "extend the patterns into the full quantum lean future time frames"): the lines that
       reach the newest candle are named in `runs`, and the chart carries them on to its right edge, or to where two sides meet */
    const reach = (r, p) => p.runs.every((i) => p.lines[i] && p.lines[i][1][0] === r.now.at);
    { const R = TA.analyse(wcs, {}); check('a shape’s two sides run on past the newest candle; its lines end there', JSON.stringify(rw.runs) === '[0,1]' && reach(R, rw), rw && JSON.stringify(rw.runs)); }
    check('  ...every shape with two sides, the wider view’s too', [ch, fc, at, dtri, rg, fw, ww].every((p) => JSON.stringify(p.runs) === '[0,1]'));
    check('  ...a flag’s band runs on, its pole does not', fl && JSON.stringify(fl.runs) === '[1,2]');
    check('  ...a neckline not yet broken runs on; a broken one stops where it broke', forming && JSON.stringify(forming.runs) === '[0]' && [top, bot, h, ih].every((p) => JSON.stringify(p.runs) === '[]'), forming && JSON.stringify(forming.runs));
    // the chart's own sums, taken from chartta.js and run here
    const AH = (CTA.match(/    const along = [^\n]+\n    function ahead\(runs, g\) \{[\s\S]*?\n    \}\n/) || [''])[0];
    const ahead = AH ? new Function(AH + '; return { along, ahead };')() : null;
    const G = (right) => ({ right, tAt: (x) => x });
    check('  ...out to the chart’s right edge for sides that do not meet', ahead && ahead.ahead([[[0, 10], [10, 12]], [[0, 0], [10, 2]]], G(50)) === 50 && near(ahead.along([[0, 10], [10, 12]], 50), 20, 1e-9));
    check('  ...no further than where two sides that close in meet', ahead && near(ahead.ahead([[[0, 10], [10, 8]], [[0, 0], [10, 2]]], G(500)), 25, 1e-9) && near(ahead.ahead([[[0, 10], [10, 10]], [[0, 0], [10, 5]]], G(500)), 20, 1e-9));
    check('  ...a shape widening apart runs to the edge, and nothing is drawn when the edge is not past the newest candle', ahead && ahead.ahead([[[0, 6], [10, 10]], [[0, 4], [10, 0]]], G(80)) === 80 && ahead.ahead([[[0, 10], [10, 12]]], G(10)) === null && ahead.ahead([], G(80)) === null);
    check('  ...drawn dashed and paler, the band between them faintly tinted, the heart line with them', /const runs = runsOf\(p\), far = ahead\(runs, g\);/.test(CTA) && /ctx\.globalAlpha = 0\.6; ctx\.lineWidth = 1\.5; ctx\.setLineDash\(\[6, 6\]\);/.test(CTA) && /ctx\.globalAlpha = 0\.05;/.test(CTA) && /const hx2 = far != null && tb0 < far \? g\.x\(far\) : hx1;/.test(CTA) && /const a = Math\.max\(hx0, g\.left\), b = Math\.min\(hx2, g\.right\);/.test(CTA));
    /* the price scale fits them (owner, 2026-12-11: "Scale the charts to fit the patterns ahead") */
    const SA = (CTA.match(/    const runsOf = [^\n]+\n[\s\S]*?function spanAhead\(patterns, t0, t1\) \{[\s\S]*?\n    \}\n/) || [''])[0];
    const spanAhead = AH && SA ? new Function(AH + SA + '; return spanAhead;')() : null;
    const chan = { lines: [[[0, 10], [10, 12]], [[0, 0], [10, 2]]], runs: [0, 1] }, shut = { lines: [[[0, 10], [10, 8]], [[0, 0], [10, 2]]], runs: [0, 1] }, done = { lines: [[[0, 900], [5, 900]]], runs: [] };
    const sp = (ps, a, b) => JSON.stringify(spanAhead(ps, a, b).map((v) => Math.round(v * 1e6) / 1e6));
    check('the prices the lines ahead pass through on this screen: from the newest candle, or the screen’s left edge, to its right', spanAhead && sp([chan], 0, 50) === '[2,20]' && sp([chan], 30, 50) === '[6,20]' && sp([chan, done], 0, 50) === '[2,20]');
    check('  ...sides that meet count only as far as they go, and a line that ends at the newest candle not at all', spanAhead && sp([shut], 0, 500) === '[2,8]' && spanAhead([shut], 40, 500) === null && spanAhead([done], 0, 500) === null && spanAhead([chan], 0, 10) === null && spanAhead([], 0, 50) === null);
    check('  ...and never under zero: no price is', spanAhead && sp([{ lines: [[[0, 10], [10, 5]]], runs: [0] }], 0, 100) === '[0,5]');
    { const LC = PUB('fastchart.js');
      check('  ...the live chart’s price scale and its width take them in, until the scale is dragged by hand; only while Patterns is on and for this chart', /const far = yMode !== 'own' && ta && ta\.range \? ta\.range\(W\.t0, W\.t1\) : null;/.test(LC) && /let top = yMode === 'own' \? yHi : far \? far\[1\] : 0;/.test(LC) && /if \(far\) \{ lo = Math\.min\(lo, far\[0\]\); hi = Math\.max\(hi, far\[1\]\); \}\n\s+if \(yMode === 'own'\) \{ lo = yLo; hi = yHi; \}/.test(LC) && /lo = Math\.max\(0, lo - pad\)/.test(LC) && /const range = \(t0, t1\) => \(on\.patterns && data && data\.ok && dataQ === opt\.query\(\) \? spanAhead\(data\.patterns, t0, t1\) : null\);/.test(CTA) && /return \{ draw, range, tipAt,/.test(CTA)); }
    check('  ...and every guide says the price scale fits them', ['about.html', 'whitepaper.html', 'llms.txt', 'sendy.js'].map(PUB).concat(readFileSync(path.join(ROOT, 'README.md'), 'utf8')).every((d) => /price scale fits/.test(d)));
    check('  ...and every guide says the lines carry on ahead of now', ['about.html', 'whitepaper.html', 'llms.txt', 'sendy.js'].map(PUB).concat(readFileSync(path.join(ROOT, 'README.md'), 'utf8')).every((d) => /carr(y|ies) on ahead of now/.test(d)));
    const noise = TA.analyse(walk(300, 11), {});
    check('every pattern says what it is, which way the textbook reads it and where its lines go', noise.patterns.every((p) => p.name && p.what.length > 30 && ['up', 'down', 'none'].includes(p.bias) && p.lines.every((l) => l.length === 2 && l[0].length === 2)));
    check('support and resistance are prices where three or more swings turned, four at most', noise.levels.length <= 4 && noise.levels.every((l) => l.touches >= 3 && (l.kind === 'support') === (l.p <= noise.now.close)), JSON.stringify(noise.levels));

    /* candlestick shapes */
    const O = [], Hh = [], Ll = [], C = [], A = [];
    const push = (o, h, l, c) => { O.push(o); Hh.push(h); Ll.push(l); C.push(c); A.push(1); };
    for (const c of [110, 109, 108, 106, 104]) push(c + 1, c + 1.1, c - 0.1, c);
    push(104, 104.3, 102, 104.2);
    check('after a fall, a small body on a long lower wick is a hammer', (TA.candleAt(5, O, Hh, Ll, C, A) || {}).name === 'Hammer' && TA.candleAt(5, O, Hh, Ll, C, A).dir === 'up');
    C[5] = 106.5; O[5] = 103.9; Hh[5] = 106.6; Ll[5] = 103.8;
    check('  ...a green body that swallows the red one before it, a bullish engulfing', (TA.candleAt(5, O, Hh, Ll, C, A) || {}).name === 'Bullish engulfing');
    C[1] = 111; C[2] = 112; C[3] = 113; C[4] = 114;
    check('  ...and neither counts without the fall before it', TA.candleAt(5, O, Hh, Ll, C, A) === null || TA.candleAt(5, O, Hh, Ll, C, A).dir !== 'up');
  }

  /* ═══ 4b. zoomed out: the same shapes on the wider view (owner, 2026-12-09) ═══ */
  {
    // a double top five times the usual size, with noise on every candle so the candle-by-candle swings make nothing of it
    const r = rnd(3), big = mk(path2(106, [[100, 40], [120, 150], [110, 50], [120.2, 50], [98, 120], [99, 30]]).map((c) => c + (r() - 0.5) * 0.9));
    const fine = TA.analyse(big, { tfMs: MIN });
    check('a shape several times the usual size is not seen candle by candle, and nothing wide is read unless asked', !fine.patterns.some((p) => p.kind === 'double-top') && fine.wide === null && !fine.patterns.some((p) => p.scale));
    const w = TA.analyse(big, { tfMs: MIN, wide: 5 }), top = w.patterns.find((p) => p.scale && p.kind === 'double-top');
    check('zoomed out, the candles are read in blocks and the big double top is found', w.wide && w.wide.ok && w.wide.scale === 5 && w.wide.blocks >= TA.MIN_BARS && top && top.state === 'confirmed' && top.bias === 'down', JSON.stringify(w.wide));
    check('  ...each of its swings sits on the very candle that made it', top && top.path.every(([t, v]) => { const c = big.find((k) => k[0] === t); return c && (c[2] === v || c[3] === v); }));
    check('  ...its lines stay inside the chart’s own candles, and it says what it was read on', top && top.lines.every((l) => l.every(([t]) => t >= big[0][0] && t <= big[big.length - 1][0])) && top.to <= big[big.length - 1][0] && / Read on the wider view, where each step is 5 candles\.$/.test(top.what) && top.id.startsWith('w5:'));
    check('  ...and the candle-by-candle shapes are still there beside it', JSON.stringify(w.patterns.filter((p) => !p.scale)) === JSON.stringify(fine.patterns) && JSON.stringify(w.signals) === JSON.stringify(fine.signals));
    const ids = (n) => TA.analyse(big.slice(0, n), { tfMs: MIN, wide: 5 }).patterns.filter((p) => p.scale).map((p) => p.id + p.state).join();
    check('a wide shape changes once a block, never candle by candle: only whole blocks count', [436, 437, 438, 439].every((n) => ids(n) === ids(435)) && ids(435).length > 0, ids(435));
    const far = TA.analyse(big, { tfMs: MIN, wide: 12 });
    check('asked wider than the chart has candles for, the read steps down to the widest that has enough', far.wide.ok && far.wide.asked === 12 && far.wide.scale < 12 && far.wide.scale >= 2 && far.wide.blocks >= TA.MIN_BARS, JSON.stringify(far.wide));
    const few = TA.analyse(big.slice(0, 100), { tfMs: MIN, wide: 4 });
    check('  ...and a chart with too few candles for any wider read says so, and keeps its own', few.ok && few.wide.ok === false && /Only 100 finished candles on this chart: the wider view needs 120\./.test(few.wide.why) && !few.patterns.some((p) => p.scale), JSON.stringify(few.wide));
    check('a width of 1 is the usual read, and an absurd one is capped', TA.analyse(big, { tfMs: MIN, wide: 1 }).wide === null && TA.analyse(big, { tfMs: MIN, wide: 999 }).wide.asked === TA.WIDE_MAX && TA.WIDE_MAX === 12);
    check('the page asks wide by how many candles are on screen: about twice the usual and up', /const wideFor = \(candles\) => clamp\(Math\.floor\(candles \/ WIDE_AT \+ 0\.25\), 1, WIDE_MAX\);/.test(PUB('chartta.js')) && /const WIDE_AT = 120, WIDE_MAX = 12;/.test(PUB('chartta.js')));
    {
      const WIDE_AT = 120, WIDE_MAX = 12, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), wideFor = (candles) => clamp(Math.floor(candles / WIDE_AT + 0.25), 1, WIDE_MAX);
      check('  ...120 or 192 candles is the usual read, 240 is blocks of two, 720 blocks of six', wideFor(120) === 1 && wideFor(192) === 1 && wideFor(209) === 1 && wideFor(210) === 2 && wideFor(240) === 2 && wideFor(360) === 3 && wideFor(720) === 6 && wideFor(5000) === 12);
    }
    const CT = PUB('chartta.js');
    check('  ...it asks again half a second after the zoom rests, with the width on the question, only while Patterns is on', /wideT = setTimeout\(\(\) => \{ wideT = null; if \(!dead && on\.patterns\) ask\(\); \}, 500\)/.test(CT) && /fetch\('\/api\/ta\?' \+ q \+ \(on\.patterns && wide > 1 \? '&wide=' \+ wide : ''\)/.test(CT));
    check('  ...the chart says how wide a candle is, a token’s too', /width: \(\) => ms\(\)/.test(PUB('fastchart.js')) && !/width: \(\) =>/.test(PUB('chart.js')));
    check('  ...the list under the chart says what the wider read was worked on, or why there is none', /Zoomed out: shapes are also read on blocks of ' \+ d\.wide\.scale \+ ' candles/.test(CT) && /Zoomed out: no wider read\. ' \+ esc\(d\.wide\.why/.test(CT));
    check('the route reads the width from the question and caps it', /wide: Math\.min\(WIDE_MAX, Math\.max\(0, Math\.floor\(Number\(q\.get\('wide'\)\) \|\| 0\)\)\)/.test(LIB));
  }

  /* ═══ 5. the route: verified members only ═══ */
  {
    const fan = mkUser('__ta_fan', true), fresh = mkUser('__ta_new', false), q = '/api/ta?kind=live&sym=ETH&venue=coinbase&tf=1s';
    const out = await api(q);
    check('a visitor who is not signed in is refused (401)', out.status === 401, out.status);
    const no = await api(q, { cookie: fresh.cookie });
    check('a member who has not verified is refused, and told it is the wallet check (403, needsProof)', no.status === 403 && no.j && no.j.needsProof === true && !no.j.signals, no.status);
    const yes = await api(q, { cookie: fan.cookie });
    check('a verified member is answered', yes.status === 200 && yes.j && Array.isArray(yes.j.signals) && Array.isArray(yes.j.patterns) && yes.j.kind === 'live' && yes.j.tf === '1s', yes.status + ' ' + yes.text.slice(0, 120));
    check('  ...with no candles heard yet it says so instead of inventing anything', yes.j && yes.j.ok === false && typeof yes.j.why === 'string' && yes.j.why.length > 10 && yes.j.signals.length === 0 && yes.j.record === null, yes.j && yes.j.why);
    check('  ...and while the signals are in testing a member gets the patterns, no dots, and “Coming soon”', yes.j && yes.j.signalsSoon === true && /^Coming soon\./.test(yes.j.soon) && /30 days/.test(yes.j.soon) && !yes.j.learned && yes.j.signals.length === 0, yes.j && yes.j.soon);
    const boss = mkUser('__ta_admin', true, 987654), adm = await api(q, { cookie: boss.cookie });
    check('  ...the admin alone is answered the dots, with what has been learned from them (nothing scored yet: a count of none, never 0%)', adm.status === 200 && adm.j && !adm.j.signalsSoon && adm.j.learned && adm.j.learned.preview === true && adm.j.learned.record.all.n === 0 && adm.j.learned.record.all.pct === null && adm.j.learned.gate.ready === false && adm.j.learned.gate.need === 30, adm.text.slice(0, 160));
    const st = await api('/api/predict/state'), st2 = await api('/api/predict/state', { cookie: fan.cookie }), st3 = await api('/api/predict/state', { cookie: boss.cookie });
    check('  ...and the page is told who it is: signals “soon” for a visitor and a member, “admin” for the admin; the Quantum lean open to all', st.j && st.j.signals === 'soon' && st.j.lean === 'open' && st2.j.signals === 'soon' && st2.j.lean === 'open' && st3.j.signals === 'admin' && st3.j.lean === 'open' && /no-store/.test(st3.headers.get('cache-control') || ''), [st.j, st2.j, st3.j]);
    check('  ...with the notice, and never kept by a cache', yes.j && /Not financial advice/.test(yes.j.note) && /no-store/.test(yes.headers.get('cache-control') || ''), yes.headers.get('cache-control'));
    db.prepare('UPDATE users SET holder_verified_at = NULL WHERE id = ?').run(fan.id);
    const lost = await api(q, { cookie: fan.cookie });
    db.prepare('UPDATE users SET holder_verified_at = ? WHERE id = ?').run(Date.now(), fan.id);
    check('a member who is no longer verified is refused again', lost.status === 403 && lost.j.needsProof === true, lost.status);
    for (const [name, bad] of [['an unknown market', 'kind=live&sym=DOGE&venue=coinbase&tf=1m'], ['an unknown venue', 'kind=live&sym=ETH&venue=nowhere&tf=1m'], ['an unknown candle width', 'kind=live&sym=ETH&venue=coinbase&tf=7m'],
      ['a pool address that is not one', 'kind=pair&pair=0x12&token=0x34&tf=1h'], ['an unknown chain', 'kind=pair&chain=dogechain&pair=0x' + 'a'.repeat(40) + '&token=0x' + 'b'.repeat(40) + '&tf=1h']]) {
      const r = await api('/api/ta?' + bad, { cookie: fan.cookie });
      check('  ...' + name + ' is a 400', r.status === 400, r.status + ' ' + r.text.slice(0, 80));
    }
    const post = await api(q, { cookie: fan.cookie, method: 'POST' });
    check('it only reads: a POST is not found', post.status === 404, post.status);
    const heavy = mkUser('__ta_heavy', true); let last = null, okN = 0;
    for (let i = 0; i < 95; i++) { last = await api(q, { cookie: heavy.cookie }); if (last.status === 200) okN++; }
    check('one member may ask 90 times a minute, then is told to slow down (429)', okN === 90 && last.status === 429, okN + ' ' + last.status);
    for (const f of ['/ta.js', '/lib/ta.js', '/../lib/ta.js']) { const r = await api(f); check('the maths is not handed out as a file: ' + f + ' is not served', r.status === 404 || !/function analyse/.test(r.text), r.status); }
    const client = await api('/chartta.js');
    check('the drawing code is public and holds no indicator maths', client.status === 200 && !/function rsi|function macd|function ema\b/.test(client.text));
  }

  /* ═══ 6. the wiring and the words ═══ */
  {
    const CT = PUB('chartta.js'), FC = PUB('fastchart.js'), OC = PUB('chart.js'), CSS = PUB('styles.css');
    const said = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    check('the route sits behind the sign-in check and the verified-member check, before anything is read', /if \(!me\) return bad\(res, 'sign in first', 401\);\s*\n\s*\/\/[^\n]*\n\s*if \(blockReadOnly\(res, me\)\) return;/.test(LIB) && LIB.indexOf('blockReadOnly(res, me)') < LIB.indexOf('await (kind ==='));
    check('the server hands it the same gate as Paper Trading', /createTA\(\{ send, bad, rateLimit, blockReadOnly, now, live: TA_READ\.live, pair: TA_READ\.pair, signalsFor,/.test(SRC) && /const signalsFor = \(u\) => PREDICT\.access\(isAdmin\(u\)\)\.signals;/.test(SRC) && /if \(p === '\/api\/ta'\) return TA\.api\(req, res, p, me, url\);/.test(SRC));
    check('it reads no new source: the live chart’s candles, the pool chart’s, GeckoTerminal’s through the existing reader', /LIVE\.candles\(venue, sym, tf\)/.test(SRC) && /let d = await homeChart\(pair, token, tf, hours\);\n[^\n]*POOLAVG\.chart\([^\n]*\n\s*return shape\(d, /.test(SRC) && /let d = await mc\(\)\.candles\(chain, pp\.addr, tf, hours, tq\.addr \|\| undefined\);\n[^\n]*POOLAVG\.chart\([^\n]*\n\s*return shape\(d, /.test(SRC) && !/fetch\(|https?:\/\//.test(said(LIB)));
    check('both switches are off until someone turns them on, and remembered on the device', /patterns: !!\(r && r\.patterns\), signals: !!\(r && r\.signals\)/.test(CT) && /'jsi:chart-ta'/.test(CT) && /return \{ patterns: false, signals: false \}/.test(CT));
    check('each switch is a button with a tip that says who it is for', /data-ta="' \+ k \+ '" aria-pressed="false" data-tip="/.test(CT) && (CT.match(/Verified members: /g) || []).length === 2);
    check('the notice is under the chart whenever a layer is on', /else if \(any\(\)\) \{\s*\n\s*h = '<p class="cta-note">⚠️ <b>Not financial advice\.<\/b> ' \+ NOTE_REST/.test(CT) && /best estimate from maths/.test(CT) && /can be wrong and often are/.test(CT));
    check('a visitor who may not use it is told why, with the way in, and the switches go back off', /for verified Send members\. <a href="\/profile">Sign in<\/a>/.test(CT) && /<a href="\/profile">Verify on your dashboard<\/a>/.test(CT) && /on = \{ patterns: false, signals: false \}; save\(on\); data = null/.test(CT));
    check('every dot’s card names its rules, what followed it, and that it is not advice', /' rules agree<br>'/.test(CT) && /candles later the close was/.test(CT) && /Too new to count/.test(CT) && (CT.match(/Not advice\./g) || []).length >= 3);
    check('the words under the chart count the earlier dots beside every candle, and call it a sample', /earlier ones were followed by a/.test(CT) && /any candle: /.test(CT) && /a small sample, not a forecast/.test(CT));
    check('a dot is drawn on its own candle, at the close: solid when the close went its way, hollow when it did not, ringed when too new', /y = clamp\(g\.y\(s\.close\), g\.top \+ 10, g\.bottom - 10\)/.test(CT) && !/\+ \(up \? 18 : -18\)/.test(CT) && /ctx\.fillStyle = miss \? '#020301' : col;/.test(CT) && /if \(fresh\) \{ ctx\.beginPath\(\); ctx\.arc\(x, y, r \+ 5/.test(CT) && /● Solid: the close went its way/.test(CT) && /○ Hollow: it did not/.test(CT));
    check('a new dot’s estimate is drawn only when the server gave one, as a dashed line to the middle move, with no words on the plot: the dot’s card has the count behind it', /if \(fresh && e && e\.ok && tfMs\)/.test(CT) && !/'est\. '/.test(CT) && /their middle move was ' \+ \(e\.med > 0 \? '\+' : ''\) \+ e\.med \+ '%\./.test(CT) && /A small sample: it can be wrong\./.test(CT) && /esc\(e\.why\)/.test(CT) && /tfMs: r\.tfMs \|\| null/.test(LIB));
    check('the estimate is worked on the server with the rest of the maths, never in the browser', /const est = \(dir, r, basePct\) =>/.test(LIB) && !/median|basePct <|pct <= /.test(said(CT)));
    check('a pattern is green when bullish, red when bearish and gold when neither, with the word and an arrow beside the colour', /const LEAN = \{ up: 'bullish \(leans up\)', down: 'bearish \(leans down\)', none: 'neutral \(leans neither way\)' \};/.test(CT) && /const ARROW = \{ up: '▲ ', down: '▼ ', none: '◆ ' \};/.test(CT) && /label\(ctx, ARROW\[p\.bias\] \+ p\.name/.test(CT) && /const colour = \(bias\) => \(bias === 'up' \? UP : bias === 'down' \? DOWN : FLAT\);/.test(CT) && /▲ Green: bullish/.test(CT) && /▼ Red: bearish/.test(CT));
    check('the words on a chart are dark on a solid tag of their own colour, and a step bigger on a wide chart', /const wide = g\.right - g\.left >= 600/.test(CT) && /ctx\.font = '800 ' \+ n \+ 'px Rubik/.test(CT) && /ctx\.fillStyle = col; ctx\.fill\(\);/.test(CT) && /ctx\.fillStyle = '#020301'; ctx\.fillText\(text, x \+ pad, y \+ 0\.5\);/.test(CT));
    const claims = /high[- ]probability|guarantee|sure thing|can.t lose|will (rise|fall|pump|dump|go up|go down)|perfect/i;
    check('nothing in the code’s own voice promises a result or calls the analysis perfect or high probability', !claims.test(said(CT)) && !claims.test(said(LIB)));
    check('the live chart draws the layer inside its own picture and asks for its own candles', /const geo = \{ x: \(t\) => x\(t \+ m \/ 2\), y,/.test(FC) && /if \(ta\) ta\.draw\(ctx, geo\);/.test(FC) && /'kind=live&sym=' \+ sym \+ '&venue=' \+ venue \+ '&tf=' \+ tf/.test(FC) && /if \(ta\) ta\.stop\(\);/.test(FC));
    check('a token’s chart is the same chart: it asks about its own candles, on every chain it draws, and the layer goes when it does', /\}, F \? F\.ta : null\)\);/.test(FC) && /ta: \{ query: \(\) => taQuery\(host\), every: \(\) => TA_EVERY\[/.test(OC) && /return 'kind=pair&'/.test(OC) && /'chain=' \+ encodeURIComponent\(host\.dataset\.chain\)/.test(OC) && /if \(ta\) ta\.stop\(\); if \(ind\) ind\.stop\(\);/.test(FC) && /host\._fc\.stop\(\); host\._fc = null;/.test(OC));
    check('  ...its marker switches leave the analysis switches alone', /if \(!mk \|\| !mk\.dataset\.mk\) return;/.test(OC) && !/data-mk=/.test(PUB('chartta.js') + PUB('indicators.js')));
    check('the chart fetches the drawing code itself, once a page; a token’s chart fetches the chart', (FC.match(/sc\.src = '\/chartta\.js'/g) || []).length === 1 && /window\.__chartTA = window\.__chartTA \|\|/.test(FC) && !/chartta\.js'|indicators\.js'/.test(OC) && (OC.match(/sc\.src = '\/fastchart\.js'/g) || []).length === 1 && /window\.__fastChart = window\.__fastChart \|\|/.test(OC));
    check('the live chart itself still never says buy or sell', !/\bbuy\b|\bsell\b/i.test(said(FC)));
    const rule = (CSS.match(/\.cta-box p, \.cta-list \{[^}]*\}/) || [''])[0];
    check('the words under the chart keep to the text floor and wrap', /font-size: max\(var\(--text-floor\)/.test(rule) && /overflow-wrap: anywhere/.test(rule), rule);
    const ABOUT = PUB('about.html'), WP = PUB('whitepaper.html'), LLMS = PUB('llms.txt'), SENDY = PUB('sendy.js'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    check('About, the White Paper, the README, llms.txt and Sendy all describe it', [ABOUT, WP, README, LLMS, SENDY].every((d) => /chart patterns/i.test(d) && /verified/i.test(d)));
    check('  ...each says it is not financial advice and a best estimate', [ABOUT, WP, README, LLMS].every((d) => /Patterns and (signals|dots)[^]{0,900}(not financial advice|Not financial advice)/.test(d) && /best estimate/.test(d)));
    check('  ...and the White Paper and README give the rules, the four-rule bar and the honest count', [WP, README].every((d) => /RSI/.test(d) && /MACD/.test(d) && /Bollinger/.test(d) && /four or more/.test(d) && /base rate|every candle|any candle/.test(d) && /60 finished candles/.test(d)));
  }
  /* ═══ 7. lines the visitor draws (owner, 2026-12-09: "allow users to draw lines and change the color of them through a simple
     edit feature when the line is being made or selected, and allow users to easily delete the lines as well") ═══ */
  {
    const CT = PUB('chartta.js'), FC = PUB('fastchart.js'), OC = PUB('chart.js'), CSS = PUB('styles.css');
    const win = {}; vm.runInNewContext(CT, { window: win, localStorage: { getItem: () => null, setItem() {} }, document: {}, Date, Math, JSON, Number, Array, Object, String });
    const LN = win.ChartTA.lines;
    check('six line colours, each with a name', LN.COLOURS.length === 6 && LN.COLOURS.every((c) => /^#[0-9a-f]{6}$/.test(c[0]) && c[1].length > 2) && new Set(LN.COLOURS.map((c) => c[0])).size === 6);
    const kept = LN.clean([{ a: [1, 2], b: [3, 4], c: 2 }, { a: [1, 2], b: [3, 'x'], c: 1 }, null, { a: [1, 2] }, { a: [5, 6], b: [7, 8], c: 99 }, { a: [5, 6], b: [7, 8], c: '<img>' }]);
    check('what was kept on the device is read as data: a thing that is not a line is dropped, an unknown colour becomes the first', kept.length === 3 && kept[0].c === 2 && kept[1].c === 0 && kept[2].c === 0 && JSON.stringify(kept[0]) === '{"a":[1,2],"b":[3,4],"c":2}', JSON.stringify(kept));
    check('  ...and never more than ' + LN.MAX_LINES + ' lines a chart: the newest are kept', LN.MAX_LINES === 100 && LN.clean(Array.from({ length: 115 }, (_, i) => ({ a: [i, 1], b: [i, 2], c: 0 }))).length === LN.MAX_LINES && LN.clean(Array.from({ length: 115 }, (_, i) => ({ a: [i, 1], b: [i, 2], c: 0 })))[0].a[0] === 15 && LN.clean('nope').length === 0);
    check('a press counts as on a line by its distance to the line between the two ends, not to the endless line', near(LN.dist(5, 3, 0, 0, 10, 0), 3) && near(LN.dist(13, 4, 0, 0, 10, 0), 5) && near(LN.dist(2, 2, 2, 2, 2, 2), 0));
    check('Draw is a third switch for everyone, off until pressed', /data-draw aria-pressed="false" data-tip="Draws on the chart, freehand or straight\. Tap a drawing to recolour or delete it">✏️ Draw<\/button>/.test(CT) && !/Verified members: [^']*[Dd]raws a line/.test(CT));
    check('the lines live on the device and nowhere else: one key, and no request carries them', LN.KEY === 'jsi:chart-lines' && /localStorage\.setItem\(LKEY, JSON\.stringify\(s\)\)/.test(CT) && (CT.match(/fetch\(/g) || []).length === 3 && /fetch\('\/api\/predict\/state', \{ credentials: 'same-origin' \}\)/.test(CT) && /fetch\('\/api\/ta\?' \+ q \+ \(on\.patterns && wide > 1 \? '&wide=' \+ wide : ''\),/.test(CT)
      // the only other request is a signal alert's, and it carries the chart's question, a colour and where the chart is: never a line
      && /fetch\('\/api\/ta\/alerts', \{ method,/.test(CT) && /alCall\('POST', \{ query: q, dir: alDir, href: location\.pathname \+ location\.search, name: opt\.name \? opt\.name\(\) : '' \}\)/.test(CT) && /alCall\('DELETE', \{ id: Number\(x\.dataset\.alDel\) \}\)/.test(CT) && /alCall\('GET'\)/.test(CT));
    check('while a line is being made or is selected the bar shows: the tools and six colours, then Undo or Delete, Done, and Delete all', /const L = lines\(\), s = sel != null \? L\[sel\] : null, show = drawing \|\| !!s;/.test(CT) && /data-line="delete"[^>]*>🗑 Delete ' \+ word \+ '</.test(CT) && /data-line="undo"[^>]*>↩️ Undo</.test(CT) && /data-line="done"[^>]*>✅ Done</.test(CT) && /data-line="all"[^>]*>🧹 Delete all /.test(CT));
    check('a colour pressed goes to the selected line and to the next one drawn', /STORE\.color = i; if \(s\) s\.c = i; persist\(\);/.test(CT));
    check('every colour button has a name and a tip', /class="cta-sw" data-c="' \+ i \+ '" aria-pressed="' \+ \(i === cur\) \+ '" aria-label="' \+ name \+ ' line" data-tip="Makes /.test(CT));
    check('deleting every line at once asks twice', /if \(sure && Date\.now\(\) - sure < 5000\) \{ remove\(true\);/.test(CT) && /Sure\? Tap again to delete all /.test(CT));
    check('Delete or Backspace removes the selected line (not while typing), and Escape lets go', /\(e\.key === 'Delete' \|\| e\.key === 'Backspace'\) && sel != null && !typing/.test(CT) && /if \(e\.key === 'Escape'\) \{ drawing = false; pend = null; sel = null; mode\(\); \}/.test(CT));
    check('a line can be made by press and drag or by two taps, and two taps on one spot are not a line', /if \(pend && pend\.tapped\) \{ pend\.b = at\(\); finish\(\); return true; \}/.test(CT) && /< 8\) \{ pend\.tapped = true; return true; \}/.test(CT) && /< 6\) \{ opt\.redraw\(\); return; \}/.test(CT));
    check('the layer hears the chart’s pointer first and keeps a press it uses from dragging the chart', /cvs\.addEventListener\(t, onPtr, true\)/.test(CT) && /e\.stopImmediatePropagation\(\);/.test(CT) && /cvs\.removeEventListener\(t, onPtr, true\)/.test(CT) && /document\.removeEventListener\('keydown', onKey\)/.test(CT));
    check('the chart hands it its canvas, a key for the market (a token’s is its chain, pool and address), and the way back from pixels to time and price',
      /canvas: cv, linesKey: \(\) => 'live:' \+ sym,/.test(FC) && /tAt: \(xx\) => W\.t0 \+ \(xx \/ plotW\) \* \(W\.t1 - W\.t0\), pAt: \(yy\) => lo \+ \(1 - yy \/ priceH\) \* \(hi - lo\)/.test(FC) &&
      /linesKey: \(\) => \(host\.dataset\.pair && host\.dataset\.token \? 'pair:' \+ \(host\.dataset\.chain \|\| 'robinhood'\) \+ ':'/.test(OC));
    check('the colour buttons are 44px, and a chart being drawn on keeps the finger', /\.cta-sw \{ width: 44px; height: 44px;/.test(CSS) && /canvas\.cta-busy \{ touch-action: none;/.test(CSS) && /\.cta-hint \{[^}]*font-size: max\(var\(--text-floor\)/.test(CSS));
    /* freehand (owner, 2026-12-11: "allow the user to free hand draw on the chart and easily delete the lines they draw as well
       and be able to change the color easily"): the real script, its pointer events sent to a made-up chart */
    const strokes = LN.clean([{ p: [[1, 2], [3, 4], [5, 'x'], null, [7, 8]], c: 3 }, { p: [[1, 2]], c: 1 }, { p: 'x', c: 1 }, { p: Array.from({ length: 900 }, (_, i) => [i, i]), c: 99 }]);
    check('a freehand stroke kept on the device is read as data too: bad points dropped, one point is no stroke, its length is capped', strokes.length === 2 && JSON.stringify(strokes[0]) === '{"p":[[1,2],[3,4],[7,8]],"c":3}' && strokes[1].p.length === LN.MAX_PTS && strokes[1].c === 0, JSON.stringify(strokes).slice(0, 200));
    const straight = LN.thin(Array.from({ length: 200 }, (_, i) => [i, 50, i, 1])), wave = Array.from({ length: 1500 }, (_, i) => [i, 100 + 60 * Math.sin(i / 25), i, 1]), thinned = LN.thin(wave);
    check('a stroke is thinned to the points that make its shape: a straight one to its two ends, a wave to no more than ' + LN.MAX_PTS + ' and still the wave', straight.length === 2 && straight[1][0] === 199 && thinned.length > 40 && thinned.length <= LN.MAX_PTS && thinned[0] === wave[0] && thinned[thinned.length - 1] === wave[wave.length - 1]
      && wave.every((q) => thinned.some((_, i) => i && LN.dist(q[0], q[1], thinned[i - 1][0], thinned[i - 1][1], thinned[i][0], thinned[i][1]) < 4)), [straight.length, thinned.length]);
    const mem = {}, els = [], docOn = {};
    const el = () => { const on = {}, e = { on, innerHTML: '', hidden: false, className: '', classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null, querySelector: () => null, querySelectorAll: () => [], insertAdjacentElement(_, x) { els.push(x); }, appendChild() {}, remove() {}, addEventListener(t, f) { on[t] = f; }, removeEventListener() {}, focus() {}, style: {}, dataset: {} }; return e; };
    const bar = el(), box = el(), cv = Object.assign(el(), { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {} });
    const w2 = { matchMedia: () => ({ matches: false }) };
    vm.runInNewContext(CT, { window: w2, localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; } }, document: { createElement: el, addEventListener: (t, f) => { docOn[t] = f; }, removeEventListener() {}, hidden: false }, fetch: async () => ({ ok: false, status: 0, json: async () => null }), location: { pathname: '/', search: '' }, Date, Math, JSON, Number, Array, Object, String, Set, Promise, setTimeout, clearTimeout, Infinity });
    let market = 'live:ETH';
    const TA2 = w2.ChartTA.attach({ bar, box, btnClass: 'b', canvas: cv, linesKey: () => market, query: () => null, redraw() {} });
    const nop = new Proxy({}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 10 }) : k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
    // ten seconds a pixel, a dollar a pixel
    TA2.refresh(); TA2.draw(nop, { left: 0, right: 600, top: 0, bottom: 300, fs: 12, x: (t) => t / 1e4, lx: (t) => t / 1e4, y: (p) => 300 - p, tAt: (x) => x * 1e4, pAt: (y) => 300 - y, span: () => null });
    const edit = els[0], kept2 = () => ((JSON.parse(mem['jsi:chart-lines'] || '{}').charts || {})[market] || []);
    const ptr = (type, x, y, o) => { let stopped = false; cv.on[type](Object.assign({ type, pointerType: 'mouse', button: 0, pointerId: 1, isPrimary: true, clientX: x, clientY: y, preventDefault() {}, stopImmediatePropagation() { stopped = true; } }, o)); return stopped; };
    const drag = (pts) => { ptr('pointerdown', ...pts[0]); for (const q of pts.slice(1)) ptr('pointermove', ...q); ptr('pointerup', ...pts[pts.length - 1]); };
    const tap = (x, y) => { ptr('pointerdown', x, y); ptr('pointerup', x, y); };
    const press = (attr, v) => edit.on.click({ target: { closest: (q) => (q === '[data-' + attr + ']' ? { dataset: { [attr]: String(v) }, setAttribute() {}, textContent: '' } : null) } });
    const drawBtn = () => bar.on.click({ target: { closest: (q) => (q === '[data-draw]' ? {} : null) } });
    const zig = (x0, y0) => Array.from({ length: 30 }, (_, i) => [x0 + i * 4, y0 + (i % 2 ? 20 : 0)]);
    check('with Draw off a drag on the chart is the chart’s own', ptr('pointerdown', 50, 50) === false && ptr('pointermove', 90, 60) === false && kept2().length === 0);
    ptr('pointerup', 90, 60); drawBtn();
    check('Draw opens on Freehand, with the three tools, six colours and Done', /Drag on the chart to draw\./.test(edit.innerHTML) && (edit.innerHTML.match(/data-tool="/g) || []).length === 3 && /is-on" data-tool="free" aria-pressed="true"/.test(edit.innerHTML) && (edit.innerHTML.match(/class="cta-sw"/g) || []).length === 6 && /✅ Done/.test(edit.innerHTML) && !/Undo/.test(edit.innerHTML), edit.innerHTML.slice(0, 300));
    drag(zig(50, 100));
    check('a drag leaves a freehand stroke, in time and price, with the shape that was drawn', kept2().length === 1 && kept2()[0].p.length >= 25 && JSON.stringify(kept2()[0].p[0]) === '[500000,200]' && JSON.stringify(kept2()[0].p[1]) === '[540000,180]' && kept2()[0].c === 0, JSON.stringify(kept2()).slice(0, 200));
    press('c', 2); drag(zig(300, 100));
    check('  ...drawing goes on: the colour is changed with one press, the next stroke takes it, and the one before keeps its own', kept2().length === 2 && kept2()[0].c === 0 && kept2()[1].c === 2);
    tap(52, 110);
    check('a tap on a stroke selects it, with its colours and Delete to hand', /Drawing selected\. Pick a colour, or delete it\./.test(edit.innerHTML) && /🗑 Delete drawing/.test(edit.innerHTML));
    press('c', 4);
    check('  ...a colour pressed then recolours that stroke alone', kept2()[0].c === 4 && kept2()[1].c === 2);
    press('line', 'delete');
    check('  ...and Delete takes that stroke alone', kept2().length === 1 && kept2()[0].c === 2);
    drag(zig(50, 200)); press('line', 'undo');
    check('Undo takes back the last change', kept2().length === 1 && kept2()[0].c === 2);
    drag(zig(50, 200)); docOn.keydown({ key: 'z', ctrlKey: true, target: null, preventDefault() {} });
    check('  ...and so do Ctrl+Z and ⌘Z while drawing', kept2().length === 1);
    ptr('pointerdown', 100, 250); ptr('pointermove', 140, 250); ptr('pointerdown', 400, 20, { pointerId: 2, isPrimary: false }); ptr('pointermove', 420, 30, { pointerId: 2, isPrimary: false }); ptr('pointerup', 420, 30, { pointerId: 2, isPrimary: false }); ptr('pointermove', 180, 250); ptr('pointerup', 180, 250);
    check('a second finger on the chart neither cuts the stroke short nor joins it', kept2().length === 2 && kept2()[1].p.every((q) => q[1] === 50) && kept2()[1].p[kept2()[1].p.length - 1][0] === 1800000, JSON.stringify(kept2()[1]));
    ptr('pointerdown', 100, 280); ptr('pointermove', 140, 280); ptr('pointercancel', 140, 280);
    check('a stroke the browser takes away is not kept', kept2().length === 2);
    press('tool', 'erase');
    check('the Eraser says what it does, and hides the colours', /Tap or drag over a drawing to erase it\./.test(edit.innerHTML) && !/cta-sw"/.test(edit.innerHTML));
    drag([[90, 290], [120, 260], [130, 245]]);
    check('  ...dragged over a stroke it rubs that stroke out, and leaves the rest', kept2().length === 1 && kept2()[0].c === 2, JSON.stringify(kept2()).slice(0, 120));
    press('line', 'undo');
    check('  ...and Undo brings it back', kept2().length === 2 && kept2()[1].p.every((q) => q[1] === 50));
    ptr('pointerdown', 150, 200); ptr('pointerup', 150, 290);
    check('  ...a quick flick rubs out what it crossed, with no point of it on the stroke itself', kept2().length === 1 && kept2()[0].c === 2);
    market = 'live:BTC'; TA2.refresh();
    check('another market has its own drawings, and drawing stops when the chart changes', kept2().length === 0 && edit.hidden === true);
    market = 'live:ETH'; TA2.refresh(); drawBtn(); press('tool', 'line'); drag([[10, 10], [200, 150]]);
    check('Line is still there: a drag makes one, selected', kept2().length === 2 && JSON.stringify(kept2()[1]) === '{"a":[100000,290],"b":[2000000,150],"c":4}' && /Line selected\. Drag an end to move it\./.test(edit.innerHTML) && JSON.parse(mem['jsi:chart-lines']).tool === 'line', JSON.stringify(kept2()[1]));
    press('line', 'all'); press('line', 'all');
    check('Delete all clears the chart on the second press', kept2().length === 0);
    drawBtn(); press('line', 'undo');
    check('  ...and Undo brings it all back', kept2().length === 2);
    TA2.stop();
    check('on a pool’s chart the drawing buttons are the tools’ own: pressing one never flips a marker', /if \(!mk \|\| !mk\.dataset\.mk\) return;/.test(OC) && /\.cta-edit \.cta-btn \{ min-height: 44px; \}/.test(CSS));
    const ABOUT = PUB('about.html'), WP = PUB('whitepaper.html'), LLMS = PUB('llms.txt'), SENDY = PUB('sendy.js'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    check('About, the White Paper, the README, llms.txt and Sendy say how to draw, recolour and delete a line, and that lines stay on the device',
      [ABOUT, WP, README, LLMS, SENDY].every((d) => /[Dd]raw/.test(d) && /[Ff]reehand/.test(d) && /[Ee]raser/.test(d) && /six colours/.test(d) && /delete/i.test(d) && /(on|to) (your|the|the visitor(&rsquo;|')s own) device|kept on the device/.test(d)));
  }
  /* ═══ 8. words keep off the candles (owner, 2026-12-09: "make sure no words from pattern are right over the current candles
     on a chart"; 2026-12-11: "no text should cover the view of any candles on the chart so the chart candles are clearly
     visible at all times") ═══ */
  {
    const CT = PUB('chartta.js'), FC = PUB('fastchart.js'), OC = PUB('chart.js');
    const win = {}; vm.runInNewContext(CT, { window: win, localStorage: { getItem: () => null, setItem() {} }, document: {} });
    const place = win.ChartTA.place, G = (span) => ({ left: 0, right: 600, top: 0, bottom: 300, span });
    const over = (p, w, hh, band) => band && p.y + hh > band[0] && p.y - hh < band[1];
    let p = place(400, 100, 80, 8, G(() => null));
    check('a label with no price under it stays where it was wanted', p.x === 400 && p.y === 100);
    p = place(400, 100, 80, 8, G(() => [90, 140]));
    check('a pattern’s name with candles under it moves above them', p.x === 400 && p.y === 90 - 8 - 4 && !over(p, 80, 8, [90, 140]), JSON.stringify(p));
    p = place(400, 20, 80, 8, G(() => [6, 140]));
    check('  ...or below them when there is no room above', p.x === 400 && p.y === 140 + 8 + 4 && !over(p, 80, 8, [6, 140]), JSON.stringify(p));
    // candles fill the height on the right (the newest), and leave room at the left
    const tall = (x0, x1) => (x1 > 300 ? [2, 298] : [120, 180]);
    p = place(500, 150, 80, 8, G(tall));
    check('  ...and with no room either way it steps left, away from the newest candles, until it is clear of them', p.x + 80 + 3 <= 300 && !over(p, 80, 8, tall(p.x - 3, p.x + 83)), JSON.stringify(p));
    p = place(500, 150, 80, 8, G(() => [2, 298]));
    check('  ...a chart full of candles from top to bottom gets no words at all: the placer says so, and nothing is drawn on a candle', p.off === true, JSON.stringify(p));
    p = place(300, 150, 80, 8, G((x0) => (x0 < 350 ? [2, 298] : null)));
    check('  ...with candles all the way to its left and empty chart to its right (time to come), it steps right into the room', !p.off && p.x >= 353 && p.y === 150, JSON.stringify(p));
    const lvl = (x0, x1) => (x0 < 100 ? [140, 170] : null);
    p = place(4, 150, 90, 8, G(lvl), true);
    check('a level’s label stays on its line and steps along it, off the candles', p.y === 150 && p.x >= 100 && p.x + 90 <= 330, JSON.stringify(p));
    p = place(4, 150, 90, 8, G(() => [140, 170]), true);
    check('  ...never past the older half of the chart: with candles all along its line, it goes just above or below them', p.x === 4 && !p.off && !over(p, 90, 8, [140, 170]) && Math.abs(p.y - 150) <= 40, JSON.stringify(p));
    p = place(4, 150, 90, 8, G(() => [2, 298]), true);
    check('  ...and with candles from top to bottom it is not drawn', p.off === true, JSON.stringify(p));
    p = place(590, 500, 80, 8, G(() => null));
    check('a label is always inside the plot', p.x === 600 - 80 - 2 && p.y === 300 - 8 - 1);
    {
      // a name wider than a phone's chart: 7px a letter here, 170px of room
      const fit = win.ChartTA.fit, ctx7 = { measureText: (t) => ({ width: [...t].length * 7 }) };
      const cut = fit(ctx7, '▲ Inverse head and shoulders ✓', 170);
      check('a name wider than its chart is shortened to fit and ends in an ellipsis, never cut by the chart’s edge', ctx7.measureText(cut).width <= 170 && cut.endsWith('…') && cut.startsWith('▲ Inverse head') && !/\s…$/.test(cut), cut);
      check('  ...one that fits is left alone', fit(ctx7, '▲ Bull flag', 170) === '▲ Bull flag' && /text = fitText\(ctx, text, g\.right - g\.left - 4 - pad \* 2\);/.test(CT));
    }
    /* and off each other (2026-12-09: two level labels and two estimates were drawn one over the other) */
    const hitRect = (q, w, hh, r) => q.x < r.x + r.w && q.x + w > r.x && q.y + hh > r.y - r.hh && q.y - hh < r.y + r.hh;
    const one = { x: 400, y: 100, w: 80, hh: 8 };
    p = place(400, 104, 80, 8, G(() => null), false, [one]);
    check('a label wanted where another already is moves clear of it', !hitRect(p, 80, 8, one) && p.x === 400, JSON.stringify(p));
    p = place(400, 100, 80, 8, G(() => null), false, [one, { x: 400, y: 80, w: 80, hh: 8 }, { x: 400, y: 120, w: 80, hh: 8 }]);
    check('  ...and clear of a stack of them', [one, { x: 400, y: 80, w: 80, hh: 8 }, { x: 400, y: 120, w: 80, hh: 8 }].every((r) => !hitRect(p, 80, 8, r)), JSON.stringify(p));
    p = place(400, 100, 80, 8, G(() => [90, 140]), false, [{ x: 400, y: 78, w: 80, hh: 8 }]);
    check('  ...and still never onto the candles to get away from one', !over(p, 80, 8, [90, 140]) && !hitRect(p, 80, 8, { x: 400, y: 78, w: 80, hh: 8 }), JSON.stringify(p));
    p = place(4, 150, 90, 8, G(() => null), true, [{ x: 4, y: 152, w: 90, hh: 8 }]);
    check('a level’s label steps along its own line past another level’s label', p.y === 150 && p.x >= 4 + 90 + 4, JSON.stringify(p));
    {
      // zoomed out: three levels a few pixels apart, with candles all along their lines past the first label's width
      const blocked = (x0, x1) => (x1 > 100 ? [100, 200] : null), put = [];
      for (const y of [150, 152, 154]) { const q = place(4, y, 90, 8, G(blocked), true, put); put.push({ x: q.x, y: q.y, w: 90, hh: 8 }); }
      check('three level labels a few pixels apart never sit on each other: each goes just above or below the ones there', put.every((r, n) => put.every((o, m) => m === n || !hitRect(r, 90, 8, o))) && put[0].y === 150 && put.every((r) => Math.abs(r.y - 150) <= 30), JSON.stringify(put.map((r) => [r.x, r.y])));
    }
    check('the overlay remembers each label it draws for the next one to avoid, afresh every drawing', /placed\.push\(\{ x, y, w, hh \}\);/.test(CT) && /hits = \[\]; placed = \[\]; geo = g;/.test(CT));
    check('every label the overlay draws goes through that placer', /const w = ctx\.measureText\(text\)\.width \+ pad \* 2, at = placeLabel\(x, y, w, hh, g, along, placed\);/.test(CT) && /LEVEL, g, true\);/.test(CT) && (CT.match(/ctx\.fillText\(/g) || []).length === 1);
    check('  ...and one with nowhere clear is left off: no words, no pointer card where the words would have been', /if \(at\.off\) return \{ x: x \+ w \/ 2, y, w, off: true \};/.test(CT) && /if \(!hl\.off\) hits\.push\(/.test(CT) && /if \(!lb\.off\) hits\.push\(/.test(CT) && /return \{ x: xx, y: top, off: true \};/.test(CT) && /return \{ x, y, off: true \};/.test(CT));
    {
      /* the live chart's own words: 'now' and 'later · Reset for now' */
      const words = (FC.match(/ctx\.fillText\(/g) || []).length;
      check('the live chart writes inside the plot only where its own check says no candle is: “now” and the pan note', words === 9 && /ctx\.fillText\(text, w - 6, open\.y \+ 4 \+ \(i \+ 0\.5\) \* open\.lh, AXIS - 10\);/.test(FC) && /if \(nx \+ wn < plotW && clearOf\(nx, nx \+ wn, yn, hn\)\) \{ ctx\.fillStyle = '#b6beac'; ctx\.fillText\('now', nx, yn\);/.test(FC) && /if \(clearOf\(xx, xx \+ wt, yy, ht\)\) at = \{ x: xx, y: yy \};/.test(FC) && /if \(at\) \{ ctx\.fillStyle = '#ffb340'; ctx\.fillText\(text, at\.x, at\.y\);/.test(FC) && /const taken = ta && ta\.placed \? ta\.placed\(\)\.slice\(\) : \[\];/.test(FC), words);
      check('  ...the other six are the price scale, the time scale, the price tag, the lean’s tags and the pointer’s two tags: all outside the plot', /ctx\.fillRect\(plotW \+ 1, k\.y - half, AXIS - 2, half \* 2\);/.test(FC) && /ctx\.fillText\(leanTag\(k\.G\), w - 6, k\.y\);/.test(FC) && /ctx\.fillText\(hv\.when, hv\.x, plotH \+ FOOT \/ 2\);/.test(FC) && /ctx\.fillText\(onAxis\(hp\), w - 6, hv\.y\);/.test(FC) && /ctx\.fillText\(onGrid\(p\), w - 6, yy\);/.test(FC) && /xx, plotH \+ FOOT \/ 2\);/.test(FC) && /ctx\.fillText\(onAxis\(lp\), w - 6, yl\);/.test(FC));
      check('nothing pops up at the pointer: its words go in one fixed line under the chart', !/lm-tip|putTip|seat\(/.test(FC) && /'<div class="lm-read fc-read"><\/div>'/.test(FC) && /if \(html !== said\) \{ said = html; read\.innerHTML = html; \}/.test(FC) && /if \(th\) return line\(th\.html\);/.test(FC));
    }
    check('the chart says where the price runs, so the placer and a token’s markers can ask', /span: \(x0, x1\) => \{ const ln = style === 'line' \|\| cw < 2\.4;/.test(FC) && /const t = y\(ln \? c\[4\] : c\[2\]\), u = y\(ln \? c\[4\] : c\[3\]\);/.test(FC) && /const free = \(x, y\) => \{ const s = geo\.span\(x - R - 1, x \+ R \+ 1\);/.test(OC));
  }
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to the end', false, e.message);
} finally {
  for (const id of made) {
    for (const t of ['sessions', 'notifications', 'identities', 'points_events']) { try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id); } catch {} }
    try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}
  }
  const left = db.prepare("SELECT COUNT(*) n FROM users WHERE username LIKE '\\_\\_ta\\_%' ESCAPE '\\'").get().n;
  check('cleanup: no test member left', left === 0, left);
  db.close();
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
