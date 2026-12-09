'use strict';
/* ===== Paper Perps: pretend longs and shorts, up to 100x, played with Send Power ================================
   Owner, 2026-12-08: "add in perps where people can paper trade with their send power and easily do longs and shorts
   at up to 100x."

   Nothing here is a trade. No order leaves this server and no market is touched: a position is a row in this database,
   marked to a public price (the median of public tickers the Liquidity Map reads). What moves is Send Power, the site's
   points: the collateral and the open fee leave it when an order is placed, and what the position is worth comes back
   when it closes. Whole Send Power only, and every rounding goes against the position (a fee rounds up, a payout down),
   so rounding can never be farmed.

   The rules, all of them:
   - An order fills at the NEXT price tick: the median of tickers read after the order arrived (two at least). So nobody
     can trade a price they have already seen move somewhere faster. No tick in 60 seconds: the order is cancelled and
     everything it took comes back.
   - Fees: 0.06% of the position's size to open and again to close, and 0.0015% of its size for each hour it is open.
   - Liquidation: at a tick where what the position is worth (collateral + profit or loss − hourly fees − the close fee)
     is at or under 0.5% of its size, it is closed there. What is left comes back; never less than nothing.
   - Take profit and stop loss fill at the tick that crosses them, at that tick's price (not at the price asked for).
   - When the tickers stop, nothing fills and nothing is liquidated until they come back.
   Verified Send members open positions; anyone who owns one can always close it. Entertainment only. */

const MIN = 60e3, HOUR = 60 * MIN;
const FEE = 0.0006;            // of size, to open and to close
const BORROW_H = 0.000015;     // of size, per hour open
const MAINT = 0.005;           // of size: the liquidation line
const LEV_MIN = 1.1, LEV_MAX = 100;
const COLL_MIN = 10, COLL_MAX = 1e6;
const MAX_OPEN = 10;
const PENDING_MS = 60e3;
const SIDES = ['long', 'short'];

const dir = (side) => (side === 'short' ? -1 : 1);
const pnlOf = (p, price) => p.size * (price / p.entry - 1) * dir(p.side);
const borrowOf = (p, at) => p.size * BORROW_H * Math.max(0, at - p.opened_at) / HOUR;
// what the position would pay back at this price, before rounding
const equityOf = (p, price, at) => p.collateral + pnlOf(p, price) - borrowOf(p, at) - p.size * FEE;
/* whole Send Power: a fee rounds up and a payout rounds down, on the figure to six decimals — so binary dust
   (178,125 at 17.6x is a fee of 1881.0000000000002) never turns a fee of 1,881 into 1,882 or a payout of 1,194 into 1,193 */
const fix6 = (x) => Math.round(x * 1e6) / 1e6;
const up = (x) => Math.ceil(fix6(x)), down = (x) => Math.floor(fix6(x));
const openFee = (size) => up(size * FEE);
// where it is liquidated if it were closed now (the hourly fee moves it a little further in as time passes)
function liqPrice(p, at) {
  const room = (p.collateral - borrowOf(p, at == null ? p.opened_at : at) - p.size * FEE - p.size * MAINT) / p.size;
  return Math.max(0, p.entry * (1 - dir(p.side) * room));
}
// an order as asked → the order as kept, or { error }
function normOrder(b, syms) {
  const sym = String((b && b.sym) || '').toUpperCase(), side = String((b && b.side) || '').toLowerCase();
  if (!syms.includes(sym)) return { error: 'unknown market: one of ' + syms.join(', ') };
  if (!SIDES.includes(side)) return { error: 'side is long or short' };
  const collateral = Number(b.collateral), lev = Math.round(Number(b.lev) * 10) / 10;
  if (!Number.isSafeInteger(collateral) || collateral < COLL_MIN || collateral > COLL_MAX) return { error: 'collateral is a whole number of Send Power from ' + COLL_MIN + ' to ' + COLL_MAX.toLocaleString('en-US') };
  if (!(lev >= LEV_MIN && lev <= LEV_MAX)) return { error: 'leverage is from ' + LEV_MIN + 'x to ' + LEV_MAX + 'x' };
  const trig = (v) => (v == null || v === '' ? null : Number(v));
  const tp = trig(b.tp), sl = trig(b.sl);
  for (const v of [tp, sl]) if (v != null && !(v > 0 && Number.isFinite(v))) return { error: 'take profit and stop loss are prices above zero, or left empty' };
  return { sym, side, collateral, lev, size: collateral * lev, tp, sl };
}
// take profit must be on the winning side of the entry and stop loss on the losing side, or it would fire at once
function trigError(side, ref, tp, sl) {
  const d = dir(side);
  if (tp != null && !((tp - ref) * d > 0)) return 'take profit must be ' + (d > 0 ? 'above' : 'below') + ' the price for a ' + side;
  if (sl != null && !((ref - sl) * d > 0)) return 'stop loss must be ' + (d > 0 ? 'below' : 'above') + ' the price for a ' + side;
  return null;
}

function createPerps(deps) {
  const { db, now, send, bad, readBody, rateLimit, blockReadOnly, liq, syms } = deps;
  db.exec(`
CREATE TABLE IF NOT EXISTS perp_pos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, sym TEXT NOT NULL, side TEXT NOT NULL,
  collateral INTEGER NOT NULL, lev REAL NOT NULL, size REAL NOT NULL, fee_open INTEGER NOT NULL,
  status TEXT NOT NULL,            -- pending, open, closing, closed, liquidated, cancelled
  created_at INTEGER NOT NULL, entry REAL, opened_at INTEGER, tp REAL, sl REAL,
  close_req_at INTEGER, exit REAL, closed_at INTEGER, payout INTEGER, borrow REAL, fee_close REAL, reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_perp_pos_user ON perp_pos(user_id, id);
CREATE INDEX IF NOT EXISTS idx_perp_pos_live ON perp_pos(status) WHERE status IN ('pending','open','closing');
`);
  const LIVE = "('pending','open','closing')";
  const liveStmt = db.prepare('SELECT * FROM perp_pos WHERE status IN ' + LIVE + ' ORDER BY id');
  const tx = (fn) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } };
  // Send Power in or out, the way the Arcade moves it: the balance and one history row, never a Biggest Sender figure
  function move(uid, delta, t) {
    if (!delta) return;
    db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(delta, uid);
    db.prepare("INSERT INTO points_events (user_id, kind, amount, base, mult, ref, created_at, comp_amount) VALUES (?, 'perps', ?, ?, 1, NULL, ?, 0)").run(uid, delta, delta, t);
  }
  function settle(p, price, t, status, reason) {
    const borrow = borrowOf(p, t), feeClose = p.size * FEE;
    let payout = down(Math.max(0, equityOf(p, price, t)));
    if (!Number.isSafeInteger(payout)) payout = 0;
    tx(() => {
      const r = db.prepare('UPDATE perp_pos SET status = ?, exit = ?, closed_at = ?, payout = ?, borrow = ?, fee_close = ?, reason = ? WHERE id = ? AND status IN ' + LIVE).run(status, price, t, payout, borrow, feeClose, reason, p.id);
      if (r.changes) move(p.user_id, payout, t);
    });
  }
  function refund(p, t, reason) {
    tx(() => {
      const r = db.prepare("UPDATE perp_pos SET status = 'cancelled', closed_at = ?, payout = ?, reason = ? WHERE id = ? AND status = 'pending'").run(t, p.collateral + p.fee_open, reason, p.id);
      if (r.changes) move(p.user_id, p.collateral + p.fee_open, t);
    });
  }
  /* One pass over everything live. Cheap when nothing is: one indexed read. */
  function tick() {
    const rows = liveStmt.all(); if (!rows.length) return 0;
    const t = now(); let n = 0;
    for (const p of rows) {
      try {
        if (p.status === 'pending') {
          const m = liq.markSince(p.sym, p.created_at);
          if (m) {
            // a trigger the fill price has already passed would fire at once: it is dropped, and the position says so
            const te = trigError(p.side, m.price, p.tp, p.sl);
            db.prepare("UPDATE perp_pos SET status = 'open', entry = ?, opened_at = ?, tp = ?, sl = ?, reason = ? WHERE id = ? AND status = 'pending'").run(m.price, t, te ? null : p.tp, te ? null : p.sl, te ? 'take profit and stop loss dropped: the fill price had passed them' : null, p.id); n++;
          } else if (t - p.created_at > PENDING_MS) { refund(p, t, 'no price tick in a minute: cancelled, and everything it took came back'); n++; }
          continue;
        }
        const m = liq.mark(p.sym);
        if (m && m.fresh && m.at > p.opened_at) {
          if (equityOf(p, m.price, t) <= p.size * MAINT) { settle(p, m.price, t, 'liquidated', 'liquidated'); n++; continue; }
          const d = dir(p.side);
          if (p.sl != null && (m.price - p.sl) * d <= 0) { settle(p, m.price, t, 'closed', 'stop loss'); n++; continue; }
          if (p.tp != null && (m.price - p.tp) * d >= 0) { settle(p, m.price, t, 'closed', 'take profit'); n++; continue; }
        }
        if (p.status === 'closing') {
          const c = liq.markSince(p.sym, p.close_req_at);
          if (c) { settle(p, c.price, t, 'closed', 'closed'); n++; }
          else if (t - p.close_req_at > PENDING_MS) { db.prepare("UPDATE perp_pos SET status = 'open', close_req_at = NULL, reason = ? WHERE id = ? AND status = 'closing'").run('no price tick in a minute: the close was dropped, the position is still open', p.id); n++; }
        }
      } catch (e) { if (deps.log) deps.log('perps tick: ' + (e && e.message)); }
    }
    return n;
  }
  const hasLive = () => !!db.prepare('SELECT 1 FROM perp_pos WHERE status IN ' + LIVE + ' LIMIT 1').get();

  const rules = () => ({ fee: FEE, borrowPerHour: BORROW_H, maintenance: MAINT, levMin: LEV_MIN, levMax: LEV_MAX, collateralMin: COLL_MIN, collateralMax: COLL_MAX, maxOpen: MAX_OPEN, pendingSec: PENDING_MS / 1000,
    notes: ['Pretend positions: no order is placed anywhere.', 'An order fills at the next price tick, the median of public tickers read after it arrived.', 'Fees: 0.06% of size to open and to close, 0.0015% of size an hour.', 'Liquidated when what it is worth falls to 0.5% of its size. What is left comes back.', 'Entertainment only. Nothing here is advice.'] });
  function shape(p, t) {
    const live = p.status === 'open' || p.status === 'closing', m = live ? liq.mark(p.sym) : null;
    const o = { id: p.id, sym: p.sym, side: p.side, collateral: p.collateral, lev: p.lev, size: p.size, feeOpen: p.fee_open, status: p.status, createdAt: p.created_at, entry: p.entry, openedAt: p.opened_at, tp: p.tp, sl: p.sl, reason: p.reason || null };
    if (live) {
      o.liq = liqPrice(p, t); o.borrow = borrowOf(p, t); o.mark = m ? m.price : null; o.markFresh = !!(m && m.fresh);
      // unknown without a price: null, never 0
      o.pnl = m ? pnlOf(p, m.price) : null; o.value = m ? down(Math.max(0, equityOf(p, m.price, t))) : null;
    }
    if (p.closed_at) { o.exit = p.exit; o.closedAt = p.closed_at; o.payout = p.payout; o.borrow = p.borrow; o.feeClose = p.fee_close; o.net = p.status === 'cancelled' ? 0 : p.payout - p.collateral - p.fee_open; }
    return o;
  }
  function stateOf(me) {
    const t = now(), out = { at: t, markets: liq.markets(), rules: rules(), signedIn: !!me };
    if (!me) return out;
    const u = db.prepare('SELECT points FROM users WHERE id = ?').get(me.id);
    out.balance = u ? u.points : 0;
    out.positions = db.prepare('SELECT * FROM perp_pos WHERE user_id = ? AND status IN ' + LIVE + ' ORDER BY id DESC').all(me.id).map((p) => shape(p, t));
    out.history = db.prepare('SELECT * FROM perp_pos WHERE user_id = ? AND status NOT IN ' + LIVE + ' ORDER BY closed_at DESC, id DESC LIMIT 30').all(me.id).map((p) => shape(p, t));
    return out;
  }
  async function api(req, res, p, me, url) {
    liq.touch();
    if (p === '/api/perps/state' && req.method === 'GET') {
      const s = stateOf(me);
      if (me) { const r = deps.gateOf ? deps.gateOf(me) : null; if (r) s.gate = r; }
      return send(res, 200, s);
    }
    if (!me) return bad(res, 'sign in to trade Paper Perps', 401);
    let m;
    if (p === '/api/perps/open' && req.method === 'POST') {
      if (blockReadOnly(res, me)) return;
      if (!rateLimit('perpopen:' + me.id, 30, 10 * MIN)) return bad(res, 'slow down: that is a lot of orders in ten minutes', 429);
      const o = normOrder(await readBody(req), syms);
      if (o.error) return bad(res, o.error, 400);
      const mk = liq.mark(o.sym);
      if (!mk || !mk.fresh) return bad(res, 'no fresh price for ' + o.sym + ' right now: try again in a moment', 503);
      const te = trigError(o.side, mk.price, o.tp, o.sl); if (te) return bad(res, te, 400);
      const fee = openFee(o.size), need = o.collateral + fee, t = now();
      const made = tx(() => {
        const u = db.prepare('SELECT points FROM users WHERE id = ?').get(me.id);
        if (!u || u.points < need) return { error: 'That takes ' + need.toLocaleString('en-US') + ' Send Power (collateral plus the open fee) and you have ' + (u ? u.points : 0).toLocaleString('en-US'), status: 400 };
        if (db.prepare('SELECT COUNT(*) n FROM perp_pos WHERE user_id = ? AND status IN ' + LIVE).get(me.id).n >= MAX_OPEN) return { error: MAX_OPEN + ' open positions at most: close one first', status: 409 };
        move(me.id, -need, t);
        const r = db.prepare("INSERT INTO perp_pos (user_id, sym, side, collateral, lev, size, fee_open, status, created_at, tp, sl) VALUES (?,?,?,?,?,?,?,'pending',?,?,?)").run(me.id, o.sym, o.side, o.collateral, o.lev, o.size, fee, t, o.tp, o.sl);
        return { id: Number(r.lastInsertRowid) };
      });
      if (made.error) return bad(res, made.error, made.status);
      return send(res, 200, Object.assign({ ok: true, id: made.id }, stateOf(me)));
    }
    if ((m = p.match(/^\/api\/perps\/(\d+)\/(close|tpsl)$/)) && req.method === 'POST') {
      const row = db.prepare('SELECT * FROM perp_pos WHERE id = ? AND user_id = ?').get(Number(m[1]), me.id);
      if (!row) return bad(res, 'no such position', 404);
      const t = now();
      if (m[2] === 'close') {   // always open to the owner: nobody is left holding a position they cannot close
        if (row.status === 'pending') refund(row, t, 'cancelled before it filled');
        else if (row.status === 'open') db.prepare("UPDATE perp_pos SET status = 'closing', close_req_at = ? WHERE id = ? AND status = 'open'").run(t, row.id);
        else if (row.status !== 'closing') return bad(res, 'that position is already closed', 409);
        return send(res, 200, Object.assign({ ok: true }, stateOf(me)));
      }
      if (blockReadOnly(res, me)) return;
      if (row.status !== 'open') return bad(res, 'take profit and stop loss are set on an open position', 409);
      const b = await readBody(req), trig = (v) => (v == null || v === '' ? null : Number(v)), tp = trig(b && b.tp), sl = trig(b && b.sl);
      for (const v of [tp, sl]) if (v != null && !(v > 0 && Number.isFinite(v))) return bad(res, 'take profit and stop loss are prices above zero, or left empty', 400);
      const mk = liq.mark(row.sym); if (!mk || !mk.fresh) return bad(res, 'no fresh price right now: try again in a moment', 503);
      const te = trigError(row.side, mk.price, tp, sl); if (te) return bad(res, te, 400);
      db.prepare("UPDATE perp_pos SET tp = ?, sl = ? WHERE id = ? AND status = 'open'").run(tp, sl, row.id);
      return send(res, 200, Object.assign({ ok: true }, stateOf(me)));
    }
    return bad(res, 'not found', 404);
  }
  const exportOf = (uid) => db.prepare('SELECT * FROM perp_pos WHERE user_id = ? ORDER BY id').all(uid).map((p) => shape(p, now()));
  // an account that is deleted: its live positions go with it (the Send Power went with the account), and so does its history
  const forget = (uid) => { db.prepare('DELETE FROM perp_pos WHERE user_id = ?').run(uid); };
  return { api, tick, hasLive, stateOf, exportOf, forget, rules };
}

module.exports = { createPerps, normOrder, trigError, pnlOf, borrowOf, equityOf, liqPrice, openFee, FEE, BORROW_H, MAINT, LEV_MIN, LEV_MAX, COLL_MIN, COLL_MAX, MAX_OPEN, PENDING_MS };
