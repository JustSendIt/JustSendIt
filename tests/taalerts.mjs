/* ===== Signal alerts on any chart (owner, 2026-12-09: "allow a user to set signal alerts on any chart they want") =====
   lib/taalerts.js on its own with a database in memory, a clock it is handed and made-up candles: which chart a question
   names, when a chart is looked at, what counts as news, who is told and who is not. Then the real route on the runner's
   throwaway server (who may ask), the wiring and the words. Every account it makes it deletes. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const AL = require(path.join(ROOT, 'lib', 'taalerts.js')), TA = require(path.join(ROOT, 'lib', 'ta.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8'), LIB = readFileSync(path.join(ROOT, 'lib', 'taalerts.js'), 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const sha = (t) => createHash('sha256').update(String(t)).digest('hex');
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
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
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: o.cookie || 'jsi_age=18' }, body: o.body ? JSON.stringify(o.body) : undefined });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text };
}
const T0 = 1.7e12, MIN = 60e3;
function rnd(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function walk(n, seed) { const r = rnd(seed), out = []; let c = 100; for (let i = 0; i < n; i++) { const o = c; c = o * (1 + (r() - 0.5) * 0.02); out.push([T0 + i * MIN, o, Math.max(o, c) * (1 + r() * 0.003), Math.min(o, c) * (1 - r() * 0.003), c, 5 + r() * 20]); } return out; }

try {
  /* ═══ 1. which chart a question names ═══ */
  {
    const a = AL.chartOf('kind=live&sym=eth&venue=Coinbase&tf=5m&hours=99999&x=<b>');
    check('a live chart is named by market, venue and candle width, written out again by the server', a.key === 'live:ETH:coinbase:5m' && a.query === 'kind=live&sym=ETH&venue=coinbase&tf=5m' && a.tfMs === 300e3 && a.kind === 'live', a);
    check('a candle under a minute is not watched, and the answer says what to pick', /1 minute or wider/.test(AL.chartOf('kind=live&sym=ETH&venue=coinbase&tf=1s').error) && /1 minute or wider/.test(AL.chartOf('kind=live&sym=ETH&venue=coinbase&tf=5s').error));
    const P = '0x88E6A0c2dDD26FEEb64F039a2c41296FcB3f5640', K = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
    const b = AL.chartOf('kind=pair&chain=Ethereum&pair=' + P + '&token=' + K + '&tf=1h&hours=1');
    check('a pool chart is named by chain, pool, token and candle width; hex addresses in lower case', b.key === 'pair:ethereum:' + P.toLowerCase() + ':' + K.toLowerCase() + ':1h' && b.kind === 'pair' && b.tfMs === 3600e3, b.key);
    check('  ...and asks for enough hours for the maths, whatever the page asked for', new URLSearchParams(b.query).get('hours') === '300' && AL.hoursFor(300e3) === 25 && AL.hoursFor(86400e3) === 720);
    const sol = AL.chartOf('kind=pair&chain=solana&pair=58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2&token=So11111111111111111111111111111111111111112&tf=15m');
    check('  ...a Solana address keeps its capitals (they are part of it)', sol.key === 'pair:solana:58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2:So11111111111111111111111111111111111111112:15m', sol.key);
    check('a pool is watched at 5 minutes or wider', /5 minutes or wider/.test(AL.chartOf('kind=pair&pair=' + P + '&token=' + K + '&tf=1m').error));
    check('a question that names no chart is refused', [AL.chartOf(''), AL.chartOf(null), AL.chartOf('kind=live&sym=<script>&venue=coinbase&tf=1m'), AL.chartOf('kind=pair&chain=ethereum&pair=../etc&token=' + K + '&tf=1h'), AL.chartOf('kind=pair&chain=eth ereum&pair=' + P + '&token=' + K + '&tf=1h')].every((x) => typeof x.error === 'string'));
    check('a pool’s name is letters, digits and a few signs, 40 at most, or nothing', AL.cleanName(' $SEND / WETH ') === '$SEND / WETH' && AL.cleanName('<img src=x>') === '' && AL.cleanName('a'.repeat(41)) === '' && AL.cleanName(null) === '' && AL.cleanName('Sendy (v2)') === 'Sendy (v2)');
  }

  /* ═══ 2. when a chart is looked at, and what is news ═══ */
  {
    const t = 1.8e12 + 17e3;   // 17 s into a minute
    check('a chart is looked at a little after its next candle finishes', AL.nextLook(t, 300e3) === (Math.floor(t / 300e3) + 1) * 300e3 + 4000);
    check('  ...and never within a minute of the last look', AL.nextLook(1.8e12 + 58e3, 60e3) === 1.8e12 + 58e3 + 60e3 && AL.MIN_GAP === 60e3);
    const sig = (m, dir) => ({ t: T0 + m * MIN, dir, n: 4, close: 100 }), al = (dir, last) => ({ dir, last_t: T0 + last * MIN });
    const now = T0 + 12 * MIN;
    let n = AL.newsFor(al('both', 5), [sig(3, 'up'), sig(5, 'down'), sig(10, 'up')], MIN, now);
    check('a dot later than the newest one known is news', n.say && n.say.t === T0 + 10 * MIN && n.newest === T0 + 10 * MIN);
    n = AL.newsFor(al('both', 10), [sig(3, 'up'), sig(10, 'up')], MIN, now);
    check('  ...the same dot again is not', n.say === null && n.newest === T0 + 10 * MIN);
    n = AL.newsFor(al('down', 5), [sig(10, 'up')], MIN, now);
    check('a dot of the other colour is not told, but is remembered', n.say === null && n.newest === T0 + 10 * MIN);
    n = AL.newsFor(al('up', 5), [sig(9, 'up'), sig(10, 'down'), sig(11, 'up')], MIN, now);
    check('several new dots are one line: the newest of the colour asked for', n.say.t === T0 + 11 * MIN && n.newest === T0 + 11 * MIN);
    n = AL.newsFor(al('both', 1), [sig(6, 'up')], MIN, now);
    check('a dot found long after its candle finished is passed over in silence, and remembered', n.say === null && n.newest === T0 + 6 * MIN && AL.LATE === 3);
    n = AL.newsFor(al('both', 1), [sig(8, 'up')], MIN, now);
    check('  ...one found within ' + AL.LATE + ' candles of finishing is still told', n.say && n.say.t === T0 + 8 * MIN);
    const up = AL.lineFor({ dir: 'up', n: 5, close: 1506.129 }, 'ETH · Coinbase · 5m', 'live'), dn = AL.lineFor({ dir: 'down', n: 4, close: 0.000123 }, 'Pool 0x88e6…5640 · Ethereum · 1h', 'pair');
    check('the line names the dot, the chart, the rules and that it is not advice', up.icon === '🟢' && up.text === 'Green dot (buy signal) on ETH · Coinbase · 5m at $1,506.13: 5 rules agree. A best estimate from maths. Not advice.', up.text);
    check('  ...a pool’s line gives no dollar price (its candles are in the pool’s own unit)', dn.icon === '🔴' && dn.text === 'Red dot (sell signal) on Pool 0x88e6…5640 · Ethereum · 1h: 4 rules agree. A best estimate from maths. Not advice.', dn.text);
    check('  ...and never tells anyone what to do', ![up.text, dn.text].some((s) => /you should|buy now|sell now|will (rise|fall)|guarantee/i.test(s)));
  }

  /* ═══ 3. the module with a database in memory: setting, listing, deleting, the caps ═══ */
  const mem = new DatabaseSync(':memory:');
  mem.exec('PRAGMA foreign_keys = ON; CREATE TABLE users (id INTEGER PRIMARY KEY, ok INTEGER NOT NULL DEFAULT 1)');
  for (const id of [1, 2, 3]) mem.prepare('INSERT INTO users (id) VALUES (?)').run(id);
  const full = walk(900, 5).map((c) => [c[0], ...c.slice(1, 5).map((p) => p * p / 100), c[5]]), all = TA.analyse(full, { strong: true }).signals,   // squared: a livelier market
    idx = new Map(full.map((c, i) => [c[0], i]));
  const pick = all.filter((s) => idx.get(s.t) > 400), sK = pick[0], iK = idx.get(sK.t);   // a dot well into the walk
  let clock = full[iK][0] + 1000, upTo = iK, reads = 0, liveBad = null, limit = true;
  const told = [];
  const res = () => ({});
  const deps = {
    db: mem, now: () => clock,
    send: (r, status, body) => { r.status = status; r.body = body; }, bad: (r, error, status) => { r.status = status || 400; r.body = { error }; },
    readBody: async (req) => req.body, rateLimit: () => limit,
    blockReadOnly: (r, me) => { if (!me.verified) { r.status = 403; r.body = { needsProof: true }; return true; } return false; },
    notify: (...a) => told.push(a), notifyLink: (h) => (typeof h === 'string' && /^\/[A-Za-z0-9/_\-.~%?#=&+]*$/.test(h) && !h.startsWith('//') ? h : null),
    analyse: TA.analyse,
    live: async (q) => { reads++; if (liveBad) return { bad: liveBad }; if (q.get('sym') !== 'ETH') return { bad: 'unknown market' }; return { candles: full.slice(0, upTo), tfMs: MIN, tf: q.get('tf'), venueName: 'Coinbase', source: 'Coinbase’s own candles' }; },
    pair: async () => { reads++; return { candles: full.slice(0, 30), tfMs: 300e3, tf: '5m', source: 'test' }; },
    mayUse: (u) => !!u.ok, userById: (id) => mem.prepare('SELECT * FROM users WHERE id = ?').get(id),
  };
  const A = AL.createAlerts(deps);
  const call = async (method, me, body) => { const r = res(); await A.api({ method, body }, r, '/api/ta/alerts', me); return r; };
  const fan = { id: 1, verified: true }, two = { id: 2, verified: true }, Q = 'kind=live&sym=ETH&venue=coinbase&tf=1m';
  {
    check('only dots with a predicted move over 0.25% ring: both reads ask for them', (LIB.match(/analyse\(r\.candles \|\| \[\], \{ strong: true, /g) || []).length === 2);
    check('signed out: 401', (await call('GET', null)).status === 401);
    const no = await call('POST', { id: 3, verified: false }, { query: Q });
    check('a member who has not verified is refused by the same gate as the Signals switch, and nothing is kept', no.status === 403 && no.body.needsProof === true && mem.prepare('SELECT COUNT(*) n FROM ta_alerts').get().n === 0);
    const empty = await call('GET', fan);
    check('a verified member with no alerts gets an empty list, the cap and the words', empty.status === 200 && empty.body.alerts.length === 0 && empty.body.max === AL.MAX_USER && /In-site only\. Not advice\./.test(empty.body.note));
    const set = await call('POST', fan, { query: Q + '&junk=1', dir: 'up', href: '/market', name: 'ignored for a live chart' });
    const row = mem.prepare('SELECT * FROM ta_alerts WHERE user_id = 1').get();
    const before = TA.analyse(full.slice(0, iK), { strong: true, tfMs: MIN, now: clock }).signals;
    check('setting an alert keeps the chart as the server wrote it, the colour, and where the bell’s line leads', set.status === 200 && set.body.ok && set.body.changed === false && row.chart === 'live:ETH:coinbase:1m' && row.query === Q && row.dir === 'up' && row.href === '/market' && row.tf_ms === MIN, row);
    check('  ...named by the server: market, venue, candle width', row.label === 'ETH · Coinbase · 1m' && set.body.alerts[0].label === 'ETH · Coinbase · 1m' && set.body.alerts[0].dirWords === 'green dots only', row.label);
    check('  ...and the newest dot already on the chart is remembered, so it is never announced', row.last_t === before[before.length - 1].t && row.last_t < sK.t, [row.last_t, sK.t]);
    const again = await call('POST', fan, { query: Q, dir: 'both', href: '//evil.example/x' });
    check('setting it again on the same chart changes it: one row, never two, and a link off the site is dropped', again.body.changed === true && mem.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE user_id = 1').get().n === 1 && mem.prepare('SELECT dir, href FROM ta_alerts WHERE user_id = 1').get().dir === 'both' && mem.prepare('SELECT href FROM ta_alerts WHERE user_id = 1').get().href === '/market');
    check('a candle width that is not watched is refused with what to pick', (await call('POST', fan, { query: 'kind=live&sym=ETH&venue=coinbase&tf=1s' })).status === 400);
    const unk = await call('POST', fan, { query: 'kind=live&sym=DOGE&venue=coinbase&tf=1m' });
    check('a market the chart’s own reader does not know is refused by that reader', unk.status === 400 && unk.body.error === 'unknown market');
    const few = await call('POST', fan, { query: 'kind=pair&chain=ethereum&pair=0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640&token=0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2&tf=5m' });
    check('a chart with too few finished candles for the maths gets no alert, and the reason', few.status === 409 && /No alert set: Only \d+ finished candle/.test(few.body.error) && mem.prepare('SELECT COUNT(*) n FROM ta_alerts').get().n === 1, few.body);
    limit = false; check('setting is rate limited', (await call('POST', fan, { query: Q })).status === 429); limit = true;
    await call('POST', two, { query: Q, dir: 'down' });
    const mine = mem.prepare('SELECT id FROM ta_alerts WHERE user_id = 1').get().id, theirs = mem.prepare('SELECT id FROM ta_alerts WHERE user_id = 2').get().id;
    await call('DELETE', fan, { id: theirs });
    check('a member cannot delete another member’s alert', mem.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE id = ?').get(theirs).n === 1);
    check('a member sees only their own', (await call('GET', fan)).body.alerts.every((a) => a.id === mine) && (await call('GET', two)).body.alerts.every((a) => a.id === theirs));
    for (let i = 0; i < AL.MAX_USER - 1; i++) mem.prepare('INSERT INTO ta_alerts (user_id, chart, kind, query, label, dir, tf, tf_ms, created_at) VALUES (1,?,?,?,?,?,?,?,?)').run('live:X' + i + ':coinbase:1d', 'live', 'kind=live&sym=X' + i + '&venue=coinbase&tf=1d', 'x', 'both', '1d', 86400e3, clock);
    const capped = await call('POST', fan, { query: 'kind=live&sym=ETH&venue=coinbase&tf=5m' });
    check('a member has ' + AL.MAX_USER + ' alerts at most, and is told to delete one', capped.status === 400 && new RegExp(AL.MAX_USER + ' alerts').test(capped.body.error));
    mem.prepare("DELETE FROM ta_alerts WHERE chart LIKE 'live:X%'").run();
  }

  /* ═══ 4. the round: who is told, once, and who is not ═══ */
  {
    const before = reads; let r = await A.tick();
    check('the first round looks at each chart once, however many members watch it', r.looked === 1 && reads === before + 1, r);
    check('  ...and with no new dot, nobody is told', told.length === 0 && r.said === 0);
    r = await A.tick();
    check('a chart just looked at is left alone until its next candle', r.looked === 0);
    // the dot's candle finishes
    upTo = iK + 1; clock = full[iK][0] + MIN + 5000;
    r = await A.tick();
    const want = sK.dir === 'up' ? 1 : 2, other = want === 1 ? 2 : 1;   // member 1 set 'both' (changed from up), member 2 'down'
    const toldTo = told.map((a) => a[0]).sort();
    check('when a new dot lands on a finished candle, each member who asked for that colour gets one line', r.said === toldTo.length && toldTo.includes(1) && (sK.dir === 'down') === toldTo.includes(2), [sK.dir, toldTo]);
    const line = told.find((a) => a[0] === 1);
    check('  ...in their bell, as an alert, leading back to the chart', line && line[3] === 'alert' && line[4] === null && line[5] === '/market' && /^(Green|Red) dot \((buy|sell) signal\) on ETH · Coinbase · 1m at \$[\d,.]+: \d+ rules agree\. Predicted move its way: \d+\.\d\d% \(70% chance by this chart’s past\)\. A best estimate from maths\. Not advice\.$/.test(line[2]), line);
    check('  ...and every watcher of the chart now knows that dot, told or not', mem.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE last_t = ?').get(sK.t).n === 2);
    const n0 = told.length; clock += 2 * MIN; upTo = iK + 3; r = await A.tick();
    const later = all.filter((s) => idx.get(s.t) > iK && idx.get(s.t) < iK + 3).length;
    check('the same dot is never told twice', told.length === n0 + (later ? told.length - n0 : 0) && told.filter((a) => a[0] === 1 && a[2] === line[2]).length === 1);
    // a member who has since lost the standing is told nothing
    const sN = pick.find((s) => idx.get(s.t) > iK + 20), iN = idx.get(sN.t);
    mem.prepare('UPDATE ta_alerts SET dir = ?').run('both'); mem.prepare('UPDATE users SET ok = 0 WHERE id = 2').run();
    upTo = iN + 1; clock = full[iN][0] + MIN + 5000; const n1 = told.length; r = await A.tick();
    check('a member who is no longer verified is told nothing, and the dot is still remembered for them', told.slice(n1).every((a) => a[0] !== 2) && told.slice(n1).some((a) => a[0] === 1) && mem.prepare('SELECT last_t FROM ta_alerts WHERE user_id = 2').get().last_t === sN.t, told.slice(n1).map((a) => a[0]));
    // a dot found long after its candle
    const sL = pick.find((s) => idx.get(s.t) > iN + 20), iL = idx.get(sL.t);
    mem.prepare('UPDATE users SET ok = 1 WHERE id = 2').run();
    upTo = iL + 1; clock = full[iL][0] + 30 * MIN; const n2 = told.length; r = await A.tick();
    check('a dot first seen half an hour after its one-minute candle is told to nobody, and remembered', told.length === n2 && mem.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE last_t >= ?').get(sL.t).n === 2, told.slice(n2));
    liveBad = 'unknown venue'; clock += 5 * MIN; const n3 = told.length; r = await A.tick();
    check('a chart that cannot be read is told to nobody and looked at again later', told.length === n3 && r.looked === 1); liveBad = null;
    mem.prepare('DELETE FROM users WHERE id = 2').run();
    check('a deleted account takes its alerts with it', mem.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE user_id = 2').get().n === 0);
    mem.prepare('DELETE FROM ta_alerts').run(); clock += 5 * MIN; const rd = reads; r = await A.tick();
    check('with no alerts set, a round reads nothing', r.looked === 0 && reads === rd && A._looked.size === 0);
    {
      // many charts due at once: a round looks at BATCH of them, and one pool at most
      const ins = mem.prepare('INSERT INTO ta_alerts (user_id, chart, kind, query, label, dir, tf, tf_ms, created_at) VALUES (1,?,?,?,?,?,?,?,?)');
      for (let i = 0; i < 3; i++) ins.run('pair:ethereum:0x' + String(i).repeat(40) + '::1h', 'pair', 'kind=pair&chain=ethereum&pair=0x' + String(i).repeat(40) + '&token=&tf=1h&hours=300', 'p' + i, 'both', '1h', 3600e3, clock);
      for (let i = 0; i < 6; i++) ins.run('live:L' + i + ':coinbase:1d', 'live', 'kind=live&sym=L' + i + '&venue=coinbase&tf=1d', 'l' + i, 'both', '1d', 86400e3, clock);
      const r1 = await A.tick(), seen1 = [...A._looked.keys()];
      check('a round looks at ' + AL.BATCH + ' charts at most, and ' + AL.PAIR_BATCH + ' pool among them', r1.looked === AL.BATCH && seen1.filter((k) => k.startsWith('pair:')).length <= AL.PAIR_BATCH, seen1);
      const r2 = await A.tick(), pools2 = [...A._looked.keys()].filter((k) => k.startsWith('pair:')).length - seen1.filter((k) => k.startsWith('pair:')).length;
      check('  ...a round with pools due reads one of them, however many are waiting', r2.looked >= 1 && pools2 === AL.PAIR_BATCH, [r2.looked, pools2]);
      for (let i = 0; i < 4; i++) await A.tick();
      check('  ...and the rest get their look on the next rounds, each chart once', A._looked.size === 9 && [...A._looked.keys()].filter((k) => k.startsWith('pair:')).length === 3, A._looked.size);
      mem.prepare('DELETE FROM ta_alerts').run(); clock += 86400e3 + 5 * MIN; await A.tick();
    }
    const [x, y] = await Promise.all([A.tick(), A.tick()]);
    check('two rounds never run at once', !!x.skipped !== !!y.skipped || (x.looked === 0 && y.looked === 0));
  }
  mem.close();

  /* ═══ 5. the real route: verified members only ═══ */
  if (PORT) {
    const fanU = mkUser('__taal_fan', true), fresh = mkUser('__taal_new', false);
    check('a visitor who is not signed in is refused (401)', (await api('/api/ta/alerts')).status === 401);
    const no = await api('/api/ta/alerts', { cookie: fresh.cookie });
    check('a member who has not verified is refused with the way in (403 needsProof)', no.status === 403 && no.j && no.j.needsProof === true, no.status);
    const soon = await api('/api/ta/alerts', { cookie: fanU.cookie }), soonSet = await api('/api/ta/alerts', { method: 'POST', cookie: fanU.cookie, body: { query: 'kind=live&sym=ETH&venue=coinbase&tf=1m' } });
    check('while the signals are in testing a verified member is told “Coming soon” (403, soon) and no alert is kept', soon.status === 403 && soon.j && soon.j.soon === true && /^Coming soon\./.test(soon.j.error) && soonSet.status === 403 && soonSet.j.soon === true && db.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE user_id = ?').get(fanU.id).n === 0, soon.status + ' ' + soonSet.status);
    const boss = mkUser('__taal_admin', true, 987654);
    const yes = await api('/api/ta/alerts', { cookie: boss.cookie });
    check('the admin gets their list', yes.status === 200 && Array.isArray(yes.j.alerts) && yes.j.alerts.length === 0 && yes.j.max === AL.MAX_USER, yes.status);
    const bad = await api('/api/ta/alerts', { method: 'POST', cookie: boss.cookie, body: { query: 'kind=live&sym=ETH&venue=coinbase&tf=1s' } });
    check('  ...and a width that is not watched is refused there too, with nothing kept', bad.status === 400 && /1 minute or wider/.test(bad.j.error) && db.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE user_id = ?').get(boss.id).n === 0, bad.status);
    const unk = await api('/api/ta/alerts', { method: 'POST', cookie: boss.cookie, body: { query: 'kind=live&sym=NOPE&venue=coinbase&tf=1m' } });
    check('  ...as is a market the site does not chart', unk.status === 400 && db.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE user_id = ?').get(boss.id).n === 0, unk.status + ' ' + unk.text.slice(0, 80));
  }

  /* ═══ 6. the wiring and the words ═══ */
  {
    const said = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const CT = PUB('chartta.js'), CSS = PUB('styles.css');
    check('the server gives the alerts the same two readers as the Signals switch, and the same gate', /createAlerts\(\{[^}]*live: TA_READ\.live, pair: TA_READ\.pair/.test(SRC) && /createTA\(\{[^}]*live: TA_READ\.live, pair: TA_READ\.pair/.test(SRC) && /if \(p === '\/api\/ta\/alerts'\) return TAA\.api\(req, res, p, me\);/.test(SRC) && /if \(blockReadOnly\(res, me\)\) return;/.test(LIB));
    check('the rounds run on a timer that never holds the server open, and a failed round is only logged', /setInterval\(\(\) => \{ TAA\.tick\(\)\.catch\(/.test(SRC) && /\}, 20000\)\.unref\(\);/.test(SRC));
    check('who may be told is asked again when a dot lands: not paused, and verified', /mayUse: \(u\) => !restrictionOf\(u\) && !needsHolderProof\(u\)/.test(SRC) && /may = !!\(u && mayUse\(u\)\)/.test(LIB));
    check('an alert goes to the bell and nowhere else', /notify\(al\.user_id, l\.icon, l\.text, 'alert', null, al\.href \|\| null\)/.test(LIB) && !/fetch\(|https?:\/\/|sendMail|smtp|webhook|web-?push|apns|telegram/i.test(said(LIB)));
    check('the chart tools have the 🔔 switch, with a tip that says who it is for', /const ALERT_TIP = 'For verified members: /.test(CT) && /data-alert aria-pressed="false" aria-expanded="false" data-tip="' \+ ALERT_TIP \+ '">🔔 Alerts<\/button>/.test(CT));
    check('  ...switched off and marked “Coming soon”, with the reason as a native title, until the server says this visitor may use it', /b\.disabled = soon; b\.textContent = name \+ \(soon \? ' · Coming soon' :/.test(CT) && /if \(soon\) b\.title = SOON_TIP; else b\.removeAttribute\('title'\);/.test(CT) && /let sigMode = 'soon';/.test(CT));
    check('the panel says what an alert is, that it stays on the site and that it is not advice', /One line in your bell when a new dot lands on this chart, once its candle has finished\. In-site only\. Not advice\./.test(CT));
    check('the member picks the colour, sets it on the chart in front of them, and deletes any with one tap', /data-al-dir="' \+ k \+ '"/.test(CT) && /data-al-set/.test(CT) && /data-al-del="' \+ a\.id \+ '"/.test(CT) && /Deletes this alert for good/.test(CT));
    check('the page asks with the chart’s own question and never names the chart itself', /alCall\('POST', \{ query: q, dir: alDir, href: location\.pathname \+ location\.search/.test(CT));
    check('a visitor who may not use alerts is told why, with the way in', /Signal alerts are for verified Send members\. <a href="\/profile">Sign in<\/a>/.test(CT) && /Signal alerts are for verified Send members\. <a href="\/profile">Verify on your dashboard<\/a>/.test(CT));
    check('the delete buttons are 44px, and the list’s text keeps the floor', /\.cta-al-x \{[^}]*min-width: 44px; min-height: 44px/.test(CSS) && /\.cta-al-list \{[^}]*font-size: max\(var\(--text-floor\)/.test(CSS));
    const claims = /high[- ]probability|guarantee|sure thing|can.t lose|will (rise|fall|pump|dump|go up|go down)|perfect/i;
    check('nothing in the alerts’ own voice promises a result', !claims.test(said(LIB)));
    const ABOUT = PUB('about.html'), WP = PUB('whitepaper.html'), LLMS = PUB('llms.txt'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8'), SENDY = PUB('sendy.js');
    check('About, the White Paper, the README, llms.txt and Sendy all tell of signal alerts', [ABOUT, WP, README, LLMS, SENDY].every((s) => /signal alerts?/i.test(s) && /bell/i.test(s)), [ABOUT, WP, README, LLMS, SENDY].map((s) => /signal alerts?/i.test(s) && /bell/i.test(s)));
  }
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to its end', false, e.message);
} finally {
  for (const id of made) {
    for (const t of ['ta_alerts', 'sessions', 'notifications', 'identities', 'points_events']) { try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id); } catch {} }
    try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}
  }
  const left = db.prepare("SELECT COUNT(*) n FROM users WHERE username LIKE '\\_\\_taal\\_%' ESCAPE '\\'").get().n;
  check('cleanup: no test member left', left === 0, left);
  db.close();
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
