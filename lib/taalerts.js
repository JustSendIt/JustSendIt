'use strict';
/* ===== Signal alerts on any chart (owner, 2026-12-09: "allow a user to set signal alerts on any chart they want") =====
   A verified member asks to be told when a new signal dot lands on a chart: one of the live chart's markets (a market, a
   venue and a candle width) or a pool chart (a chain, a pool, the token it is priced in and a candle width). The server
   then looks at that chart once a finished candle, never more often than once a minute, with the same candles and the same
   maths as the Signals switch (lib/ta.js), and puts one line in the member's bell when a dot of the colour they asked for
   lands on a candle that has just finished. Nothing leaves the site: no e-mail, no push, no message to anyone else.

   What an alert is and is not:
   - It is the Signals switch, watched for you. It says a dot landed, how many rules agree and that it is not advice. It
     promises nothing about what follows, and the member is never told to buy or to sell.
   - Only NEW dots are news. The newest dot already on the chart when the alert is set is remembered (last_t), so setting
     an alert never announces something that already happened. A dot found late (the server was restarting, the venue was
     down) is announced only while it is still recent (LATE candle widths); an older one is passed over in silence.
   - Verified members only, the same gate as the Signals switch, checked when the alert is set AND when it would fire: an
     account that has since lost that standing is told nothing.
   - The chart is named by the server from values it checked, never from the page's own words (a pool's name is the one
     exception: letters, digits and a few signs, 40 characters at most, and only its owner ever reads it).

   Bounds: MAX_USER alerts a member, MAX_CHARTS charts watched in all, BATCH charts looked at a tick (PAIR_BATCH of them
   pools at most: a pool's candles are a chain read or a GeckoTerminal read, and the charts people are looking at come
   first), one tick at a time. With more charts than that keeps up with, each is still looked at in turn, oldest look first.
   Candle widths under a minute are not watched (a 1s chart makes a dot's worth of noise every few seconds), and a pool is
   watched at 5 minutes or wider (its candles come from the chain, or from GeckoTerminal for another chain). */

const MAX_USER = 10, MAX_CHARTS = 300, BATCH = 4, PAIR_BATCH = 1, LATE = 3, MIN_GAP = 60e3, SETTLE = 4e3;
const LIVE_TF = { '1m': 60e3, '5m': 300e3, '15m': 900e3, '1h': 3600e3, '1d': 86400e3 };
const PAIR_TF = { '5m': 300e3, '15m': 900e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };
const DIRS = { both: 'green and red dots', up: 'green dots only', down: 'red dots only' };
const CHAIN_NAME = { robinhood: 'Robinhood Chain', ethereum: 'Ethereum', solana: 'Solana', base: 'Base', arbitrum: 'Arbitrum', bsc: 'BNB Chain', polygon: 'Polygon' };
const short = (a) => (a.length > 13 ? a.slice(0, 6) + '…' + a.slice(-4) : a);
// candles enough for the maths (60 finished ones) with room to spare, inside what the chart's reader gives (720 hours)
const hoursFor = (tfMs) => Math.min(720, Math.max(6, Math.ceil((tfMs * 300) / 3600e3)));
const cleanName = (s) => { s = String(s == null ? '' : s).normalize('NFKC').replace(/\s+/g, ' ').trim(); return /^[\p{L}\p{N} $./·:()+\-]{1,40}$/u.test(s) ? s : ''; };

/* The chart a member means, from the question their own chart asks /api/ta with: checked field by field and written out
   again by the server. { error } when it cannot be watched. The readers (the same two the Signals switch uses) have the
   last word on whether the market, venue, chain or addresses exist. */
function chartOf(raw) {
  let q; try { q = new URLSearchParams(String(raw || '').slice(0, 600)); } catch { return { error: 'bad chart' }; }
  const tf = String(q.get('tf') || '');
  if (q.get('kind') === 'pair') {
    if (!Object.prototype.hasOwnProperty.call(PAIR_TF, tf)) return { error: 'Alerts on a pool read candles of 5 minutes or wider. Pick 5m, 15m, 1h, 4h or 1d on the chart first.' };
    const chain = String(q.get('chain') || 'robinhood').toLowerCase().trim(), fix = (a) => { a = String(a || '').trim(); return /^0x/i.test(a) ? a.toLowerCase() : a; };
    const pair = fix(q.get('pair')), token = fix(q.get('token'));
    if (!/^[a-z0-9-]{2,24}$/.test(chain) || !/^[A-Za-z0-9]{20,70}$/.test(pair) || (token && !/^[A-Za-z0-9]{20,70}$/.test(token))) return { error: 'bad chart' };
    const tfMs = PAIR_TF[tf], p = new URLSearchParams({ kind: 'pair', chain, pair, token, tf, hours: String(hoursFor(tfMs)) });
    // the chart's average of the token's pools (lib/poolavg.js) is a different set of candles from the pool alone, so a different chart
    const avg = q.get('avg') === '1'; if (avg) p.set('avg', '1');
    return { kind: 'pair', key: ['pair', chain, pair, token, tf].concat(avg ? ['avg'] : []).join(':'), query: p.toString(), tf, tfMs, chain, pair, avg };
  }
  if (!Object.prototype.hasOwnProperty.call(LIVE_TF, tf)) return { error: 'Alerts read candles of 1 minute or wider. Pick 1m, 5m, 15m, 1h or 1d on the chart first.' };
  const sym = String(q.get('sym') || '').toUpperCase().trim(), venue = String(q.get('venue') || '').toLowerCase().trim();
  if (!/^[A-Z0-9]{2,12}$/.test(sym) || !/^[a-z0-9]{2,24}$/.test(venue)) return { error: 'bad chart' };
  return { kind: 'live', key: ['live', sym, venue, tf].join(':'), query: new URLSearchParams({ kind: 'live', sym, venue, tf }).toString(), tf, tfMs: LIVE_TF[tf], sym, venue };
}

// when a chart is next worth a look: a little after its next candle finishes, and never within a minute of the last look
function nextLook(lastAt, tfMs) { return Math.max(lastAt + MIN_GAP, (Math.floor(lastAt / tfMs) + 1) * tfMs + SETTLE); }

/* What one look at a chart means for one alert on it: the dot to announce (or null) and the newest dot now known.
   `signals` are the analysis's dots, oldest first, each on a FINISHED candle. */
function newsFor(alert, signals, tfMs, nowMs) {
  let newest = alert.last_t, say = null;
  for (const s of signals || []) {
    if (!(s.t > alert.last_t)) continue;
    if (s.t > newest) newest = s.t;
    if (alert.dir !== 'both' && s.dir !== alert.dir) continue;
    if (s.t + (1 + LATE) * tfMs < nowMs) continue;   // its candle finished too long ago to be news
    say = s;                                          // the newest one that qualifies is the one line
  }
  return { say, newest };
}

function lineFor(s, label, kind) {
  const up = s.dir === 'up', at = kind === 'live' && s.close > 0 ? ' at $' + s.close.toLocaleString('en-US', { maximumFractionDigits: s.close >= 100 ? 2 : 6 }) : '';
  return { icon: up ? '🟢' : '🔴', text: (up ? 'Green dot (buy signal)' : 'Red dot (sell signal)') + ' on ' + label + at + ': ' + s.n + ' rules agree.' + (s.move ? ' Predicted move its way: ' + s.move.pct.toFixed(2) + '% (70% chance by this chart’s past).' : '') + ' A best estimate from maths. Not advice.' };
}

function createAlerts(deps) {
  const { db, now, send, bad, readBody, rateLimit, blockReadOnly, notify, notifyLink, analyse, live, pair, mayUse, userById, soon } = deps;
  db.exec(`
CREATE TABLE IF NOT EXISTS ta_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chart TEXT NOT NULL,
  kind TEXT NOT NULL,
  query TEXT NOT NULL,
  label TEXT NOT NULL,
  href TEXT,
  dir TEXT NOT NULL DEFAULT 'both',
  tf TEXT NOT NULL,
  tf_ms INTEGER NOT NULL,
  last_t INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  fired_at INTEGER,
  fired INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, chart)
);
CREATE INDEX IF NOT EXISTS ta_alerts_chart ON ta_alerts(chart);`);
  const looked = new Map();   // chart → when it was last looked at (this process only: a restart looks at everything once)
  let busy = false;

  const read = async (c) => { const q = new URLSearchParams(c.query); return c.kind === 'pair' ? pair(q) : live(q); };
  const view = (r) => ({ id: r.id, chart: r.chart, label: r.label, dir: r.dir, dirWords: DIRS[r.dir], tf: r.tf, href: r.href || null, createdAt: r.created_at, firedAt: r.fired_at || null, fired: r.fired });
  const listOf = (uid) => db.prepare('SELECT * FROM ta_alerts WHERE user_id = ? ORDER BY id DESC').all(uid).map(view);
  const answer = (res, uid, extra) => send(res, 200, Object.assign({ alerts: listOf(uid), max: MAX_USER, note: 'An alert is one line in your bell when a new dot lands on a finished candle. In-site only. Not advice.' }, extra || {}), { 'Cache-Control': 'private, no-store' });

  async function api(req, res, p, me) {
    if (p !== '/api/ta/alerts') return bad(res, 'not found', 404);
    if (!me) return bad(res, 'sign in first', 401);
    if (blockReadOnly(res, me)) return;   // verified members only: the same gate as the Signals switch
    // the dots are still in testing (lib/predict.js): only those who may see them may be told about them
    if (soon && soon(me)) return send(res, 403, { error: 'Coming soon. Signal alerts open with the signals.', soon: true }, { 'Cache-Control': 'private, no-store' });
    if (req.method === 'GET') return answer(res, me.id);
    if (!rateLimit('taal:' + me.id, 20, 60e3)) return bad(res, 'slow down', 429);
    const b = (await readBody(req)) || {};
    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM ta_alerts WHERE user_id = ? AND id = ?').run(me.id, Number(b.id) || 0);
      return answer(res, me.id, { ok: true });
    }
    if (req.method !== 'POST') return bad(res, 'not found', 404);
    const c = chartOf(b.query);
    if (c.error) return bad(res, c.error, 400);
    const dir = Object.prototype.hasOwnProperty.call(DIRS, b.dir) ? b.dir : 'both';
    const had = db.prepare('SELECT id FROM ta_alerts WHERE user_id = ? AND chart = ?').get(me.id, c.key);
    if (!had) {
      if (db.prepare('SELECT COUNT(*) n FROM ta_alerts WHERE user_id = ?').get(me.id).n >= MAX_USER) return bad(res, 'You have ' + MAX_USER + ' alerts, the most at once. Delete one first.', 400);
      if (!db.prepare('SELECT 1 FROM ta_alerts WHERE chart = ?').get(c.key) && db.prepare('SELECT COUNT(DISTINCT chart) n FROM ta_alerts').get().n >= MAX_CHARTS) return bad(res, 'The site is watching as many charts as it can right now. Try again later.', 503);
    }
    // the chart must be one the site can read, with enough finished candles for the maths: the same answer the switch gets
    let r; try { r = await read(c); } catch { r = { why: 'the chart’s candles could not be read just now' }; }
    if (r.bad) return bad(res, r.bad, r.status || 400);
    const a = analyse(r.candles || [], { strong: true, tfMs: r.tfMs || c.tfMs, now: now() });
    if (!a.ok) return bad(res, 'No alert set: ' + (a.why || r.why || 'this chart cannot be worked out just now') + ' Try a narrower candle or another chart.', 409);
    const lastT = a.signals.length ? a.signals[a.signals.length - 1].t : a.to || 0;
    const name = cleanName(b.name);
    const label = c.kind === 'live' ? c.sym + ' · ' + (cleanName(r.venueName) || c.venue) + ' · ' + c.tf
      : (name || 'Pool ' + short(c.pair)) + (c.avg ? ' (pool average)' : '') + ' · ' + (CHAIN_NAME[c.chain] || c.chain) + ' · ' + c.tf;
    const href = notifyLink(b.href) || (c.kind === 'live' ? '/market' : null);
    if (had) db.prepare('UPDATE ta_alerts SET dir = ?, label = ?, href = ?, query = ?, last_t = MAX(last_t, ?) WHERE id = ?').run(dir, label, href, c.query, lastT, had.id);
    else db.prepare('INSERT INTO ta_alerts (user_id, chart, kind, query, label, href, dir, tf, tf_ms, last_t, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(me.id, c.key, c.kind, c.query, label, href, dir, c.tf, c.tfMs, lastT, now());
    return answer(res, me.id, { ok: true, set: c.key, changed: !!had });
  }

  /* One round: the charts due a look, oldest look first, BATCH of them. Each is read once however many members watch it. */
  async function tick() {
    if (busy) return { skipped: true };
    busy = true;
    const out = { looked: 0, said: 0 };
    try {
      const t = now();
      const charts = db.prepare('SELECT chart, kind, query, tf_ms FROM ta_alerts GROUP BY chart').all()
        .filter((c) => !looked.has(c.chart) || t >= nextLook(looked.get(c.chart), c.tf_ms))
        .sort((x, y) => (looked.get(x.chart) || 0) - (looked.get(y.chart) || 0));
      // BATCH of them, oldest look first, and PAIR_BATCH pools at most
      { let pools = 0; const take = []; for (const c of charts) { if (take.length >= BATCH) break; if (c.kind === 'pair' && pools++ >= PAIR_BATCH) continue; take.push(c); } charts.length = 0; charts.push(...take); }
      for (const k of [...looked.keys()]) if (!db.prepare('SELECT 1 FROM ta_alerts WHERE chart = ?').get(k)) looked.delete(k);   // nobody watches it any more
      for (const c of charts) {
        looked.set(c.chart, now()); out.looked++;
        let r; try { r = await read(c); } catch { continue; }
        if (!r || r.bad) continue;
        const a = analyse(r.candles || [], { strong: true, tfMs: r.tfMs || c.tf_ms, now: now() });
        if (!a.ok) continue;   // too few candles just now, or the venue is down: said to nobody, looked at again next candle
        for (const al of db.prepare('SELECT * FROM ta_alerts WHERE chart = ?').all(c.chart)) {
          const n = newsFor(al, a.signals, c.tf_ms, now());
          if (n.newest === al.last_t) continue;
          const u = n.say ? userById(al.user_id) : null, may = !!(u && mayUse(u));
          if (n.say && may) { const l = lineFor(n.say, al.label, al.kind); notify(al.user_id, l.icon, l.text, 'alert', null, al.href || null); out.said++; }
          db.prepare('UPDATE ta_alerts SET last_t = ?, fired_at = CASE WHEN ? THEN ? ELSE fired_at END, fired = fired + ? WHERE id = ?').run(n.newest, n.say && may ? 1 : 0, now(), n.say && may ? 1 : 0, al.id);
        }
      }
    } finally { busy = false; }
    return out;
  }
  // the account's own copy (the data export), and its end (account deletion: the row is anonymised, not removed, so no cascade runs)
  const exportOf = (uid) => db.prepare('SELECT chart, label, dir, tf, href, created_at, fired_at, fired FROM ta_alerts WHERE user_id = ? ORDER BY id').all(uid);
  const forget = (uid) => { db.prepare('DELETE FROM ta_alerts WHERE user_id = ?').run(uid); };
  return { api, tick, exportOf, forget, _looked: looked };
}

module.exports = { createAlerts, chartOf, newsFor, nextLook, lineFor, cleanName, hoursFor, MAX_USER, MAX_CHARTS, BATCH, PAIR_BATCH, LATE, MIN_GAP, LIVE_TF, PAIR_TF, DIRS };
