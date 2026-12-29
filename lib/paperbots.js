'use strict';
/* ===== Paper Bots: paper trading and backtests on the pools this site records ======================================
   Owner, 2026-12-08: "add in the paper trading bot we were working on and allow users to back test data based on the API
   data with paper trading bots so verified send users have access to paper trading"; then "Allow the test trading bot work
   on all chain and allow users to easily add in their own strategies to back test", "only allow verified send users to be
   able to use the paper trading feature", and "remove the live trading bot from the platform": nothing here reads, shows or
   drives a live trading engine, and no page names one.

   The strategies are the paper fleet of September 2026 (~/Desktop/Trading Bot/strategies.py), ported to the data this site
   keeps. One engine runs both:
     · a BACKTEST replays the pool snapshots in mkt_pool_snap: the Data API's `pools` resource, Robinhood Chain's most-traded
       pools as GeckoTerminal lists them (price, liquidity, volume, change, pool age), every 10 minutes for the last 7 days and
       hourly before that, to 90 days.
     · a PAPER BOT runs the same strategy forward, one step for each new batch the collector finishes (every 10 minutes).
   A fill is simulated with constant-product (Uniswap v2) math against the pool's recorded liquidity: half of reserve_usd on
   each side, a 0.3% swap fee, and a cost allowance on each side (1% unless the member sets another) for token taxes and
   anything else this data cannot see. A simulated trade does not move the recorded pool. For a v3 or v4 pool the formula is an
   approximation. No money moves and no wallet is touched.
   What the data cannot say is said, never filled in: a pool that drops off the most-traded list cannot be priced or sold
   until it comes back. After an hour unseen its position is `stale`: the value and the return leave it out (a pool that left
   the list has often died), and what it was worth at the last price seen is given beside them, never added in silently.
   Nothing here is advice. */

/* The chains (owner, 2026-12-08: "Allow the test trading bot work on all chain"): every network Market Data keeps pool
   snapshots for, by GeckoTerminal's id (mkt_pool_snap.network). What a backtest replays: Robinhood Chain's every 10 minutes
   for 7 days and hourly to 90; the others' hourly for 7 days and daily before that, and about 60 pools a batch (batchesIn:
   the same steps whether or not the database keeps every batch). */
const NETWORKS = [
  { id: 'robinhood', name: 'Robinhood Chain', cadence: 'every 10 minutes for the last 7 days, hourly before that, to 90 days' },
  { id: 'eth', name: 'Ethereum' }, { id: 'solana', name: 'Solana' }, { id: 'base', name: 'Base' }, { id: 'bsc', name: 'BNB Chain' },
  { id: 'arbitrum', name: 'Arbitrum' }, { id: 'polygon_pos', name: 'Polygon' }, { id: 'avax', name: 'Avalanche' }, { id: 'optimism', name: 'Optimism' },
].map((n) => Object.assign({ cadence: 'hourly for the last 7 days, daily before that' }, n));
const NET_BY_ID = new Map(NETWORKS.map((n) => [n.id, n]));
const netOf = (v) => (NET_BY_ID.has(v) ? v : 'robinhood');
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const FEE = 0.003;                      // a v2 pool's swap fee
const HIST_MS = 90 * MIN;               // what a step remembers of each pool: enough for "an hour ago" at a 10-minute or an hourly cadence
const STALE_MS = HOUR;                  // a position whose pool has not been seen for this long is `stale`
const MAX_BOTS = 5;                     // paper bots per member
const MAX_STRATEGIES = 20;              // strategies a member saves
const MAX_TRADES_KEPT = 2000;           // a bot's newest trades kept
const EQ_POINTS = 600;                  // an equity line is thinned to about this many points
const BACKTEST_PER_HOUR = 12;
const BACKTEST_QUEUE_MAX = 4;
const WINDOWS = { '1d': DAY, '3d': 3 * DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY };
const NOT_TOKENS = /^(W?ETH|W?SOL|W?BNB|W?AVAX|W?MATIC|W?POL|USD[A-Z0-9.]{0,4}|[A-Z]{0,2}USD|DAI|FRAX|PYUSD)$/i;   // a pool whose base is the chain's own coin or a dollar is not a token to trade

const ENTRIES = {
  fresh: 'New pools: buys pools younger than the age limit, newest first',
  momentum: 'Momentum: buys pools up at least the trigger % in the last hour',
  dip: 'Dip: buys pools at least the trigger % below their 1-hour high, liquidity intact',
  breakout: 'Breakout: buys pools the trigger % above their prior 1-hour high, on rising volume',
  liqgrow: 'Liquidity growing: buys pools whose liquidity grew the trigger % in 30 minutes',
  topvol: 'Top volume on a timer: buys the pool with the most 1-hour volume, once every interval',
  random: 'Random: buys and sells at random, once every interval (the control group)',
};
// every number a strategy takes: its range and default. `opt` means it can be off (null).
const SPEC = {
  entry: { of: Object.keys(ENTRIES), def: 'fresh', label: 'Entry rule' },
  minLiq: { min: 0, max: 1e7, def: 1000, label: 'Minimum liquidity ($)' },
  minAgeMin: { min: 0, max: 129600, def: 0, label: 'Minimum pool age (minutes)' },
  maxAgeMin: { min: 10, max: 129600, def: null, opt: true, label: 'Maximum pool age (minutes)' },
  minVolH1: { min: 0, max: 1e9, def: 0, label: 'Minimum 1-hour volume ($)' },
  trigger: { min: 0, max: 1000, def: 10, label: 'Trigger (%)' },
  everyMin: { min: 10, max: 1440, def: 60, int: true, label: 'Interval (minutes, timer rules)' },
  size: { min: 1, max: 1e6, def: 12.5, label: 'Buy size ($)' },
  maxPos: { min: 1, max: 20, def: 6, int: true, label: 'Most open positions' },
  maxBuys: { min: 1, max: 10000, def: null, opt: true, int: true, label: 'Most buys ever' },
  tp: { min: 1, max: 100000, def: null, opt: true, label: 'Take profit (%)' },
  sl: { min: 1, max: 99, def: null, opt: true, label: 'Stop loss (%)' },
  trail: { min: 1, max: 99, def: null, opt: true, label: 'Trailing stop (% off the peak)' },
  maxHoldMin: { min: 10, max: 129600, def: null, opt: true, label: 'Most time held (minutes)' },
  liqExit: { min: 1, max: 99, def: null, opt: true, label: 'Sell when liquidity falls (% off its peak)' },
  cooldownMin: { min: 0, max: 10080, def: 60, int: true, label: 'Wait before buying the same pool again (minutes)' },
  costPct: { min: 0, max: 20, def: 1, label: 'Cost allowance per side (%: taxes, slippage)' },
};
// the September fleet, adapted to snapshots 10 minutes apart: "within 10 minutes of launch" became "under an hour old"
const PRESETS = [
  { id: 'sniper', name: 'Launch Sniper', emoji: '🎯', desc: 'Buys every pool under an hour old with $2,000+ liquidity. Sells at +60%, at −35%, or after 3 hours.',
    p: { entry: 'fresh', maxAgeMin: 60, minLiq: 2000, size: 12.5, maxPos: 8, tp: 60, sl: 35, maxHoldMin: 180 } },
  { id: 'trailer', name: 'Trail Rider', emoji: '🐎', desc: 'Buys better-funded new pools (under 2 hours, $2,000+ liquidity) with only a 25% trailing stop: no profit cap.',
    p: { entry: 'fresh', maxAgeMin: 120, minLiq: 2000, size: 16, maxPos: 6, trail: 25 } },
  { id: 'papercut', name: 'Paper-Hands Pete', emoji: '📄', desc: 'Buys new pools like the sniper but takes +15% and cuts at −10%, or sells after 6 hours.',
    p: { entry: 'fresh', maxAgeMin: 90, minLiq: 1000, size: 12.5, maxPos: 7, tp: 15, sl: 10, maxHoldMin: 360 } },
  { id: 'momentum', name: 'Momentum Rider', emoji: '🏄', desc: 'Buys pools over 30 minutes old that are up 10%+ in the hour on $150+ of volume. 20% trailing stop, −25% stop.',
    p: { entry: 'momentum', trigger: 10, minVolH1: 150, minAgeMin: 30, minLiq: 800, size: 20, maxPos: 5, trail: 20, sl: 25 } },
  { id: 'dipbuyer', name: 'Dip Buyer', emoji: '🩹', desc: 'Buys pools over 2 hours old that fell 35%+ off their 1-hour high with liquidity intact. Sells at +25%, −20% or after 4 hours.',
    p: { entry: 'dip', trigger: 35, minAgeMin: 120, minLiq: 600, minVolH1: 50, size: 20, maxPos: 5, tp: 25, sl: 20, maxHoldMin: 240 } },
  { id: 'breakout', name: 'Breakout Hunter', emoji: '🚀', desc: 'Buys pools breaking 5% above their prior 1-hour high while the last 5 minutes trade at twice the hour’s pace. 15% trailing stop.',
    p: { entry: 'breakout', trigger: 5, minAgeMin: 60, minLiq: 800, size: 20, maxPos: 5, trail: 15, sl: 20 } },
  { id: 'liqfollow', name: 'Liquidity Tracker', emoji: '🌊', desc: 'Buys pools whose liquidity grew 20%+ in 30 minutes; sells the moment liquidity falls 15% off its peak, or on a 25% trailing stop.',
    p: { entry: 'liqgrow', trigger: 20, minLiq: 1000, size: 20, maxPos: 5, trail: 25, liqExit: 15 } },
  { id: 'diamond', name: 'Diamond Hands', emoji: '💎', desc: 'Buys the first 8 new pools it sees and never sells: the “just hold” benchmark.',
    p: { entry: 'fresh', maxAgeMin: 60, minLiq: 1000, size: 12.5, maxPos: 8, maxBuys: 8 } },
  { id: 'dca', name: 'Hourly DCA', emoji: '⏰', desc: 'Buys $5 of the pool with the most 1-hour volume (under 2 days old) once an hour, and never sells.',
    p: { entry: 'topvol', everyMin: 60, maxAgeMin: 2880, minLiq: 1000, size: 5, maxPos: 20 } },
  { id: 'monkey', name: 'Random Monkey', emoji: '🐒', desc: 'Buys a random pool every 20 minutes and sells at random, about 45 minutes later. Every real strategy should beat it.',
    p: { entry: 'random', everyMin: 20, maxAgeMin: 1440, minLiq: 1000, size: 10, maxPos: 6 } },
];
const PRESET = new Map(PRESETS.map((x) => [x.id, x]));

/* A member's numbers, made safe: each one is clamped to its range, a non-number is the default, an `opt` one is off when it
   is empty. Starts from the preset when one is named, so a form sends only what it changed. */
function normParams(raw, presetId) {
  const base = Object.assign({}, ...Object.entries(SPEC).map(([k, s]) => ({ [k]: s.def })), (PRESET.get(presetId) || {}).p || {});
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [k, s] of Object.entries(SPEC)) {
    const v = Object.prototype.hasOwnProperty.call(r, k) ? r[k] : base[k];
    if (s.of) { out[k] = s.of.includes(v) ? v : base[k]; continue; }
    if (s.opt && (v === null || v === '' || v === undefined || v === false)) { out[k] = null; continue; }
    let n = Number(v);
    if (!Number.isFinite(n)) n = base[k] == null ? (s.opt ? null : s.def) : base[k];
    if (n == null) { out[k] = null; continue; }
    n = Math.min(s.max, Math.max(s.min, n));
    out[k] = s.int ? Math.round(n) : Math.round(n * 1e4) / 1e4;
  }
  return out;
}

// a seeded random number (mulberry32) whose whole state is one integer, so a paper bot's dice survive a restart
function rnd(st) { st.rs = (st.rs + 0x6D2B79F5) | 0; let t = st.rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

// constant-product fills against the recorded liquidity: half of it on each side
function buyTokens(usd, price, liq, costPct) { const Q = liq / 2, B = Q / price, x = usd * (1 - FEE) * (1 - costPct / 100); return B * x / (Q + x); }
function sellUsd(tokens, price, liq, costPct) { const Q = liq / 2, B = Q / price, t = tokens * (1 - costPct / 100); return Q * t / (B + t) * (1 - FEE); }

function newState(cash, seed) {
  return { v: 1, cash, start: cash, pos: {}, cool: {}, buys: 0, lastEntryAt: 0, realized: 0, n: 0, wins: 0, losses: 0, eq: [], peakEq: cash, maxDd: 0, at: null, steps: 0, rs: seed | 0 };
}

// one batch of snapshot rows → what a step reads of each pool
function marketOf(rows, at) {
  const m = new Map();
  for (const r of rows) {
    if (!(r.price_usd > 0) || !(r.reserve_usd > 0) || !r.pool || m.has(r.pool)) continue;
    if (NOT_TOKENS.test(String(r.base_symbol || ''))) continue;
    m.set(r.pool, { pool: r.pool, sym: r.base_symbol || '?', name: r.base_name || '', base: r.base_addr || null, price: r.price_usd, liq: r.reserve_usd,
      volH1: r.vol_h1, volM5: r.vol_m5, chgH1: r.chg_h1, created: r.created_at || null, age: r.created_at ? at - r.created_at : null });
  }
  return m;
}
// the history a step reads: pool → [{at, price, liq}] within HIST_MS before `at`, oldest first
function histAdd(hist, at, market) {
  for (const [pool, x] of market) { let a = hist.get(pool); if (!a) hist.set(pool, a = []); a.push({ at, price: x.price, liq: x.liq }); }
  for (const [pool, a] of hist) { while (a.length && a[0].at < at - HIST_MS) a.shift(); if (!a.length) hist.delete(pool); }
}
// the newest reading at least `ago` old and no older than the memory: 30 minutes ago at a 10-minute cadence, the batch before at
// an hourly one, and nothing at a daily one (yesterday's liquidity is not "30 minutes ago", so the rule stays out)
const back = (a, at, ago) => { let best = null; for (const h of a || []) if (at - h.at >= ago && at - h.at <= HIST_MS && (!best || h.at > best.at)) best = h; return best; };

function posValue(p) { return p.tokens > 0 && p.last > 0 && p.lastLiq > 0 ? sellUsd(p.tokens, p.last, p.lastLiq, 0) : 0; }
const isStale = (p, at) => at != null && at - p.lastAt >= STALE_MS;
// cash plus the positions that can be priced; `all` adds the stale ones at the last price seen
function equityOf(st, at, all) { let e = st.cash; for (const p of Object.values(st.pos)) if (all || !isStale(p, at)) e += posValue(p); return e; }

/* One step: the exits first, then the entries, against one batch. `hist` holds the batches before this one (not this one).
   Returns the trades it made. */
function step(st, P, at, market, hist) {
  const trades = [];
  const sell = (pool, p, x, why) => {
    const usd = sellUsd(p.tokens, x.price, x.liq, P.costPct), pnl = usd - p.cost;
    st.cash += usd; st.realized += pnl; st.n++; if (pnl > 0) st.wins++; else st.losses++;
    trades.push({ at, side: 'sell', pool, sym: p.sym, usd, tokens: p.tokens, price: x.price, pnl, why });
    delete st.pos[pool]; if (P.cooldownMin) st.cool[pool] = at + P.cooldownMin * MIN;
  };
  // ---- exits
  for (const [pool, p] of Object.entries(st.pos)) {
    const x = market.get(pool);
    if (!x) continue;                                    // not in this batch: it cannot be priced, so it cannot be sold
    p.last = x.price; p.lastLiq = x.liq; p.lastAt = at;
    if (x.price > p.peak) p.peak = x.price;
    if (x.liq > p.peakLiq) p.peakLiq = x.liq;
    const chg = (x.price - p.price) / p.price * 100;
    if (P.liqExit != null && x.liq <= p.peakLiq * (1 - P.liqExit / 100)) sell(pool, p, x, 'liquidity fell to $' + Math.round(x.liq) + ' from its $' + Math.round(p.peakLiq) + ' peak');
    else if (P.tp != null && chg >= P.tp) sell(pool, p, x, 'take profit +' + chg.toFixed(1) + '% (target +' + P.tp + '%)');
    else if (P.sl != null && chg <= -P.sl) sell(pool, p, x, 'stop loss ' + chg.toFixed(1) + '% (limit −' + P.sl + '%)');
    else if (P.trail != null && x.price <= p.peak * (1 - P.trail / 100)) sell(pool, p, x, 'trailing stop: ' + P.trail + '% off the peak (' + (chg >= 0 ? '+' : '') + chg.toFixed(1) + '% from entry)');
    else if (P.maxHoldMin != null && at - p.at >= P.maxHoldMin * MIN) sell(pool, p, x, 'held ' + Math.round((at - p.at) / MIN) + ' minutes (limit ' + P.maxHoldMin + ')');
    else if (P.entry === 'random' && rnd(st) < Math.min(1, (st.at ? (at - st.at) : 10 * MIN) / (45 * MIN))) sell(pool, p, x, 'the monkey sold (random)');
  }
  for (const [pool, until] of Object.entries(st.cool)) if (until <= at) delete st.cool[pool];
  // ---- entries
  let slots = P.maxPos - Object.keys(st.pos).length;
  const capped = () => P.maxBuys != null && st.buys >= P.maxBuys;
  if (slots > 0 && !capped() && st.cash >= 1) {
    const ok = (x) => !st.pos[x.pool] && !st.cool[x.pool] && x.liq >= P.minLiq && (x.volH1 == null ? P.minVolH1 <= 0 : x.volH1 >= P.minVolH1)
      && (P.minAgeMin <= 0 || (x.age != null && x.age >= P.minAgeMin * MIN)) && (P.maxAgeMin == null || (x.age != null && x.age <= P.maxAgeMin * MIN));
    let cands = [];
    const timed = P.entry === 'topvol' || P.entry === 'random';
    if (timed && st.lastEntryAt && at - st.lastEntryAt < P.everyMin * MIN) cands = [];
    else for (const x of market.values()) {
      if (!ok(x)) continue;
      const h = hist.get(x.pool) || [];
      if (P.entry === 'fresh') cands.push({ x, k: x.created || 0, why: 'new pool ' + x.sym + ' (' + Math.round(x.age / MIN) + ' min old, liquidity $' + Math.round(x.liq) + ')' });
      else if (P.entry === 'momentum') { if (x.chgH1 != null && x.chgH1 >= P.trigger) cands.push({ x, k: x.chgH1, why: 'momentum: ' + x.sym + ' +' + x.chgH1.toFixed(1) + '% in the hour' }); }
      else if (P.entry === 'dip') {
        const prices = h.filter((q) => q.at >= at - HOUR).map((q) => q.price);
        if (x.chgH1 != null && x.chgH1 > -100) prices.push(x.price / (1 + x.chgH1 / 100));
        const hi = prices.length ? Math.max(...prices) : null, l1 = back(h, at, 50 * MIN);
        if (hi && l1 && x.price <= hi * (1 - P.trigger / 100) && x.liq >= 0.85 * l1.liq) { const drop = (1 - x.price / hi) * 100; cands.push({ x, k: drop, why: 'dip: ' + x.sym + ' −' + drop.toFixed(0) + '% off its 1-hour high, liquidity intact' }); }
      } else if (P.entry === 'breakout') {
        const prior = h.filter((q) => q.at >= at - HOUR).map((q) => q.price);
        if (x.chgH1 != null && x.chgH1 > -100) prior.push(x.price / (1 + x.chgH1 / 100));
        const hi = prior.length ? Math.max(...prior) : null, pace = x.volM5 != null && x.volH1 > 0 ? x.volM5 * 12 / x.volH1 : null;
        if (hi && x.price >= hi * (1 + P.trigger / 100) && pace != null && pace >= 2) cands.push({ x, k: pace, why: 'breakout: ' + x.sym + ' above its 1-hour high, trading at ' + pace.toFixed(1) + '× the hour’s pace' });
      } else if (P.entry === 'liqgrow') {
        const l30 = back(h, at, 25 * MIN);
        if (l30 && x.liq >= l30.liq * (1 + P.trigger / 100)) { const g = (x.liq / l30.liq - 1) * 100; cands.push({ x, k: g, why: 'liquidity growing: ' + x.sym + ' $' + Math.round(l30.liq) + ' → $' + Math.round(x.liq) + ' in ' + Math.round((at - l30.at) / MIN) + ' minutes' }); }
      } else if (P.entry === 'topvol') { if (x.volH1 > 0) cands.push({ x, k: x.volH1, why: 'top volume: ' + x.sym + ' ($' + Math.round(x.volH1) + ' in the hour)' }); }
      else if (P.entry === 'random') cands.push({ x, k: 0, why: 'the monkey picked ' + x.sym + ' at random' });
    }
    if (P.entry === 'random' && cands.length) { cands.sort((a, b) => (a.x.pool < b.x.pool ? -1 : 1)); cands = [cands[Math.floor(rnd(st) * cands.length)]]; }
    else cands.sort((a, b) => b.k - a.k || (a.x.pool < b.x.pool ? -1 : 1));
    if (timed) cands = cands.slice(0, 1);
    for (const c of cands) {
      if (slots <= 0 || capped()) break;
      const usd = Math.min(P.size, st.cash);
      if (usd < 1) break;
      const tokens = buyTokens(usd, c.x.price, c.x.liq, P.costPct);
      if (!(tokens > 0)) continue;
      st.cash -= usd; st.buys++; slots--; st.lastEntryAt = at;
      st.pos[c.x.pool] = { sym: c.x.sym, name: c.x.name, base: c.x.base, tokens, cost: usd, at, price: c.x.price, peak: c.x.price, peakLiq: c.x.liq, last: c.x.price, lastLiq: c.x.liq, lastAt: at };
      trades.push({ at, side: 'buy', pool: c.x.pool, sym: c.x.sym, usd, tokens, price: c.x.price, pnl: null, why: c.why });
    }
  }
  // ---- the books
  const eq = equityOf(st, at);
  st.eq.push([at, Math.round(eq * 100) / 100]);
  if (st.eq.length > EQ_POINTS) st.eq = st.eq.filter((_, i, a) => i === 0 || i === a.length - 1 || i % 2 === 0);
  if (eq > st.peakEq) st.peakEq = eq;
  if (st.peakEq > 0) st.maxDd = Math.max(st.maxDd, (st.peakEq - eq) / st.peakEq * 100);
  st.at = at; st.steps++;
  return trades;
}

// what a bot's book says, for a page: never a figure the data did not give
function summary(st) {
  const open = Object.entries(st.pos).map(([pool, p]) => ({ pool, sym: p.sym, name: p.name, base: p.base, cost: p.cost, value: posValue(p), entry: p.price, last: p.last, at: p.at, lastAt: p.lastAt, stale: isStale(p, st.at) }));
  const eq = equityOf(st, st.at), atLast = equityOf(st, st.at, true);
  return { cash: st.cash, start: st.start, equity: eq, returnPct: st.start > 0 ? (eq / st.start - 1) * 100 : null, equityAtLast: atLast, returnAtLastPct: st.start > 0 ? (atLast / st.start - 1) * 100 : null,
    realized: st.realized, trades: st.n, buys: st.buys, wins: st.wins, losses: st.losses,
    winRate: st.n ? st.wins / st.n * 100 : null, maxDrawdownPct: st.maxDd, steps: st.steps, at: st.at, open,
    stale: { count: open.filter((o) => o.stale).length, value: open.filter((o) => o.stale).reduce((t, o) => t + o.value, 0) } };
}

/* Which of a network's batch times (oldest first) a backtest replays at time t: every batch of the last 7 days; before that
   Robinhood Chain's first batch of each hour (of each UTC day past 90 days) and the other networks' first of each UTC day.
   The same times lib/marketdata.js FNS.prune leaves when it thins (tests/keepall.mjs holds the two side by side). */
function replaySteps(net, ats, t) {
  const rh = net === 'robinhood', near = rh ? HOUR : DAY;
  const c7 = Math.floor((t - 7 * DAY) / near) * near, c90 = Math.floor((t - 90 * DAY) / DAY) * DAY;
  const out = []; let was = null;
  for (const at of ats) {
    if (at >= c7) { out.push(at); continue; }
    const size = rh && at >= c90 ? HOUR : DAY, bucket = size + ':' + Math.floor(at / size);
    if (bucket !== was) { out.push(at); was = bucket; }
  }
  return out;
}

function createPaperBots(deps) {
  const { db, now, send, bad, readBody, rateLimit, blockReadOnly } = deps;
  const mdb = deps.marketDb || db;   // Market Data's tables: a database file of their own on the server (lib/marketdb.js)
  db.exec(`
CREATE TABLE IF NOT EXISTS paper_bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, preset TEXT, params TEXT NOT NULL, cash REAL NOT NULL,
  state TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', created_at INTEGER NOT NULL, last_at INTEGER, updated_at INTEGER NOT NULL,
  network TEXT NOT NULL DEFAULT 'robinhood'
);
CREATE INDEX IF NOT EXISTS idx_paper_bots_user ON paper_bots(user_id);
CREATE INDEX IF NOT EXISTS idx_paper_bots_status ON paper_bots(status, last_at);
CREATE TABLE IF NOT EXISTS paper_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id INTEGER NOT NULL, at INTEGER NOT NULL, side TEXT NOT NULL, pool TEXT NOT NULL, symbol TEXT,
  usd REAL NOT NULL, tokens REAL NOT NULL, price REAL NOT NULL, pnl REAL, why TEXT
);
CREATE INDEX IF NOT EXISTS idx_paper_trades_bot ON paper_trades(bot_id, id);
CREATE TABLE IF NOT EXISTS paper_strategies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, params TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_paper_strategies_user ON paper_strategies(user_id);
`);
  const batchStmt = mdb.prepare('SELECT pool, base_addr, base_symbol, base_name, price_usd, reserve_usd, vol_m5, vol_h1, chg_h1, created_at FROM mkt_pool_snap WHERE network = ? AND at = ?');
  // the newest batch the collector has FINISHED (a batch being written is never read)
  const stateStmt = mdb.prepare('SELECT value FROM mkt_state WHERE name = ?');
  function latestAt(net) {
    try { const r = stateStmt.get('pools:' + net); const v = r && JSON.parse(r.value); return v && Number.isFinite(v.at) ? v.at : null; } catch { return null; }
  }
  /* The batches of a network in (from, to], oldest first. A batch is 60 to 200 rows that share one `at`, so the times are
     read with one index seek per batch (a DISTINCT would walk every row of the stretch, and node:sqlite holds the server
     while it does).
     What is replayed is the same whether or not Market Data thins its history (the server's MARKET_KEEP_ALL keeps every
     batch): every batch of the last 7 days; before that Robinhood Chain's first batch of each hour (of each UTC day past
     90 days) and the other networks' first batch of each UTC day. Exactly what lib/marketdata.js FNS.prune leaves. */
  const batchTimes = mdb.prepare(`WITH RECURSIVE b(at) AS (
      SELECT MIN(at) FROM mkt_pool_snap WHERE network = ?1 AND at > ?2 AND at <= ?3
      UNION ALL
      SELECT (SELECT MIN(at) FROM mkt_pool_snap WHERE network = ?1 AND at > b.at AND at <= ?3) FROM b WHERE b.at IS NOT NULL
    ) SELECT at FROM b WHERE at IS NOT NULL`);
  // read from the start of `from`'s UTC day, so "the first batch of its hour or day" is judged on the whole hour or day
  const batchesIn = (net, from, to) => replaySteps(net, batchTimes.all(net, Math.floor(Math.max(0, from) / DAY) * DAY - 1, to).map((r) => r.at), now()).filter((at) => at > from);
  const covCache = new Map();   // net → { to, v }: counting a chain's batches reads one index entry per batch, so once per new batch
  function coverage(net) {
    const n = NET_BY_ID.get(net), last = latestAt(net);
    if (!last) return { network: net, name: n.name, batches: 0, from: null, to: null, cadence: n.cadence, why: 'no finished batch of ' + n.name + ' pools yet' };
    const hit = covCache.get(net); if (hit && hit.to === last) return hit.v;
    const ats = batchesIn(net, 0, last);   // what a backtest can replay (see batchesIn)
    const v = { network: net, name: n.name, batches: ats.length, from: ats.length ? ats[0] : null, to: last, cadence: n.cadence };
    covCache.set(net, { to: last, v }); return v;
  }

  /* ----- backtests: one at a time across the site, a few waiting, yielding to the server every 20 batches ----- */
  let chain = Promise.resolve(), waiting = 0;
  const cache = new Map();   // key → { at, body }
  async function backtest(P, win, cash, net) {
    const to = latestAt(net), netName = NET_BY_ID.get(net).name;
    if (!to) return { status: 503, body: { error: 'no pool data to replay yet: the collector has not finished a batch of ' + netName + ' pools' } };
    const key = JSON.stringify([P, win, cash, net, to]);
    const hit = cache.get(key); if (hit) return { status: 200, body: Object.assign({ cached: true }, hit.body) };
    if (waiting >= BACKTEST_QUEUE_MAX) return { status: 503, body: { error: 'the backtester is busy: try again in a minute' } };
    waiting++;
    const run = chain.then(async () => {
      const t0 = Date.now();
      const from = to - WINDOWS[win];
      // the batches before the window's start seed "an hour ago" for its first steps
      const ats = batchesIn(net, from - HIST_MS, to);
      const st = newState(cash, 1234567), hist = new Map(), trades = [];
      let used = 0, first = null;
      for (let i = 0; i < ats.length; i++) {
        const at = ats[i], market = marketOf(batchStmt.all(net, at), at);
        if (at > from) { for (const t of step(st, P, at, market, hist)) trades.push(t); used++; if (first == null) first = at; }
        histAdd(hist, at, market);
        if (i % 20 === 19) await new Promise((r) => setImmediate(r));
      }
      const body = { network: net, networkName: netName, window: win, from: first, to, batches: used, params: P, summary: summary(st), equity: st.eq, trades: trades.slice(-300).reverse(), tradesTotal: trades.length, ms: Date.now() - t0,
        assumptions: 'Simulated fills: constant-product math on half of each pool’s recorded liquidity, a 0.3% swap fee and ' + P.costPct + '% cost allowance per side. A pool off the most-traded list cannot be priced or sold while it is off it; after an hour its position is stale and left out of the value and the return. Where the snapshots are a day apart, the dip and liquidity rules have no hour-ago reading and make no trades (momentum and breakout use each snapshot’s own 1-hour figures). Past results say nothing about the future.' };
      if (!used) body.why = 'no snapshots in that window';
      if (cache.size > 200) cache.delete(cache.keys().next().value);
      cache.set(key, { at: now(), body });
      return { status: 200, body };
    });
    chain = run.catch(() => {}).then(() => { waiting--; });
    return run;
  }

  /* ----- paper bots: every running bot steps through each finished batch after its last one ----- */
  const rowBot = (r) => ({ id: r.id, name: r.name, preset: r.preset, network: r.network, networkName: (NET_BY_ID.get(r.network) || {}).name || r.network, params: JSON.parse(r.params), cash: r.cash, status: r.status, createdAt: r.created_at, lastAt: r.last_at, updatedAt: r.updated_at });
  let ticking = false, lastTick = 0;
  function tick(force) {
    if (ticking || (!force && now() - lastTick < 2000)) return 0;
    ticking = true; lastTick = now();
    let n = 0;
    try {
      const ins = db.prepare('INSERT INTO paper_trades (bot_id, at, side, pool, symbol, usd, tokens, price, pnl, why) VALUES (?,?,?,?,?,?,?,?,?,?)');
      for (const { network: net } of db.prepare("SELECT DISTINCT network FROM paper_bots WHERE status = 'running'").all()) {
        const latest = NET_BY_ID.has(net) ? latestAt(net) : null; if (!latest) continue;
        // only a verified member's bots step: one whose owner is no longer verified waits (and catches up at most 6 hours when they are again)
        const bots = db.prepare("SELECT b.* FROM paper_bots b JOIN users u ON u.id = b.user_id WHERE b.status = 'running' AND b.network = ? AND (b.last_at IS NULL OR b.last_at < ?) AND u.holder_verified_at IS NOT NULL AND u.deleted_at IS NULL").all(net, latest);
        if (!bots.length) continue;
        // a bot catches up at most 6 hours of batches (a server that was down for longer starts again from 6 hours back)
        const oldest = Math.max(latest - 6 * HOUR, Math.min(...bots.map((b) => b.last_at == null ? latest - 1 : b.last_at)));
        const ats = batchesIn(net, oldest - HIST_MS, latest);
        const markets = ats.map((at) => ({ at, market: marketOf(batchStmt.all(net, at), at) }));
        for (const b of bots) {
          const P = JSON.parse(b.params), st = JSON.parse(b.state), hist = new Map();
          const since = b.last_at == null ? latest - 1 : Math.max(b.last_at, latest - 6 * HOUR);
          const made = [];
          for (const { at, market } of markets) {
            if (at > since) for (const t of step(st, P, at, market, hist)) made.push(t);
            histAdd(hist, at, market);
          }
          db.exec('BEGIN');
          try {
            for (const t of made) ins.run(b.id, t.at, t.side, t.pool, t.sym, t.usd, t.tokens, t.price, t.pnl, t.why);
            db.prepare('UPDATE paper_bots SET state = ?, last_at = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(st), latest, now(), b.id);
            db.prepare('DELETE FROM paper_trades WHERE bot_id = ? AND id <= (SELECT id FROM paper_trades WHERE bot_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)').run(b.id, b.id, MAX_TRADES_KEPT);
            db.exec('COMMIT'); n++;
          } catch (e) { try { db.exec('ROLLBACK'); } catch {} console.error('paper bot ' + b.id, e && e.message); }
        }
      }
      return n;
    } finally { ticking = false; }
  }

  async function api(req, res, p, me, url) {
    if (p === '/api/bots/catalog' && req.method === 'GET') {
      return send(res, 200, { presets: PRESETS.map((x) => ({ id: x.id, name: x.name, emoji: x.emoji, desc: x.desc, params: normParams(x.p, x.id) })), entries: ENTRIES, spec: SPEC, windows: Object.keys(WINDOWS),
        data: coverage('robinhood'), networks: NETWORKS.map((n) => coverage(n.id)), limits: { bots: MAX_BOTS, strategies: MAX_STRATEGIES, backtestsPerHour: BACKTEST_PER_HOUR, cash: { min: 10, max: 1e6, def: 100 } } });
    }
    if (!me) return bad(res, 'sign in first', 401);
    /* Verified members only (owner, 2026-12-08: "only allow verified send users to be able to use the paper trading feature"):
       every use, reading your own bots included. Deleting your own stays open, so nobody is left holding rows they cannot remove. */
    if (req.method !== 'DELETE' && blockReadOnly(res, me)) return;
    if (p === '/api/bots/backtest' && req.method === 'POST') {
      if (!rateLimit('bt:' + me.id, BACKTEST_PER_HOUR, HOUR)) return bad(res, BACKTEST_PER_HOUR + ' backtests an hour: try again later', 429);
      const b = await readBody(req).catch(() => ({}));
      const win = Object.prototype.hasOwnProperty.call(WINDOWS, b.window) ? b.window : '7d';
      const cash = Math.min(1e6, Math.max(10, Number(b.cash) || 100));
      const r = await backtest(normParams(b.params, b.preset), win, cash, netOf(b.network));
      return send(res, r.status, r.body);
    }
    if (p === '/api/bots' && req.method === 'GET') {
      tick();
      const rows = db.prepare('SELECT * FROM paper_bots WHERE user_id = ? ORDER BY id DESC').all(me.id);
      return send(res, 200, { bots: rows.map((r) => Object.assign(rowBot(r), { summary: summary(JSON.parse(r.state)) })), max: MAX_BOTS });
    }
    if (p === '/api/bots' && req.method === 'POST') {
      if (blockReadOnly(res, me)) return;
      if (!rateLimit('botnew:' + me.id, 20, DAY)) return bad(res, 'too many new bots today: try again tomorrow', 429);
      const b = await readBody(req).catch(() => ({}));
      if (db.prepare('SELECT COUNT(*) n FROM paper_bots WHERE user_id = ?').get(me.id).n >= MAX_BOTS) return bad(res, MAX_BOTS + ' paper bots at most: delete one first', 409);
      const preset = PRESET.has(b.preset) ? b.preset : null;
      const P = normParams(b.params, preset);
      const name = String(b.name || (preset ? PRESET.get(preset).name : 'My bot')).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'My bot';
      const cash = Math.min(1e6, Math.max(10, Number(b.cash) || 100)), t = now();
      const st = newState(cash, (me.id * 7919 + t) | 0), net = netOf(b.network);
      const r = db.prepare('INSERT INTO paper_bots (user_id, name, preset, params, cash, state, status, created_at, last_at, updated_at, network) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(me.id, name, preset, JSON.stringify(P), cash, JSON.stringify(st), 'running', t, latestAt(net), t, net);
      return send(res, 200, { id: Number(r.lastInsertRowid), name, preset, network: net, params: P, cash, startsAfter: latestAt(net) });
    }
    /* a member's own strategies (owner, 2026-12-08: "allow users to easily add in their own strategies to back test"): a name and
       the rules, clamped like any others; picked like a preset on the page */
    if (p === '/api/bots/strategies' && req.method === 'GET') {
      return send(res, 200, { strategies: db.prepare('SELECT id, name, params, created_at FROM paper_strategies WHERE user_id = ? ORDER BY id DESC').all(me.id).map((r) => ({ id: r.id, name: r.name, params: JSON.parse(r.params), createdAt: r.created_at })), max: MAX_STRATEGIES });
    }
    if (p === '/api/bots/strategies' && req.method === 'POST') {
      if (blockReadOnly(res, me)) return;
      if (!rateLimit('botstrat:' + me.id, 40, DAY)) return bad(res, 'too many saved today: try again tomorrow', 429);
      const b = await readBody(req).catch(() => ({}));
      if (db.prepare('SELECT COUNT(*) n FROM paper_strategies WHERE user_id = ?').get(me.id).n >= MAX_STRATEGIES) return bad(res, MAX_STRATEGIES + ' saved strategies at most: delete one first', 409);
      const name = String(b.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
      if (!name) return bad(res, 'give your strategy a name');
      const P = normParams(b.params, PRESET.has(b.preset) ? b.preset : null);
      const r = db.prepare('INSERT INTO paper_strategies (user_id, name, params, created_at) VALUES (?,?,?,?)').run(me.id, name, JSON.stringify(P), now());
      return send(res, 200, { id: Number(r.lastInsertRowid), name, params: P });
    }
    const sm = /^\/api\/bots\/strategies\/(\d{1,12})$/.exec(p);
    if (sm && req.method === 'DELETE') {
      const r = db.prepare('DELETE FROM paper_strategies WHERE id = ? AND user_id = ?').run(Number(sm[1]), me.id);
      return r.changes ? send(res, 200, { ok: true }) : bad(res, 'no such strategy', 404);
    }
    const m = /^\/api\/bots\/(\d{1,12})(?:\/(stop|resume))?$/.exec(p);
    if (m) {
      const row = db.prepare('SELECT * FROM paper_bots WHERE id = ? AND user_id = ?').get(Number(m[1]), me.id);
      if (!row) return bad(res, 'no such bot', 404);
      if (!m[2] && req.method === 'GET') {
        if (row.status === 'running') { tick(); }
        const r = db.prepare('SELECT * FROM paper_bots WHERE id = ?').get(row.id), st = JSON.parse(r.state);
        const trades = db.prepare('SELECT at, side, pool, symbol, usd, tokens, price, pnl, why FROM paper_trades WHERE bot_id = ? ORDER BY id DESC LIMIT 200').all(r.id);
        return send(res, 200, Object.assign(rowBot(r), { summary: summary(st), equity: st.eq, trades }));
      }
      if (!m[2] && req.method === 'DELETE') {
        db.prepare('DELETE FROM paper_trades WHERE bot_id = ?').run(row.id);
        db.prepare('DELETE FROM paper_bots WHERE id = ?').run(row.id);
        return send(res, 200, { ok: true });
      }
      if (m[2] && req.method === 'POST') {
        if (m[2] === 'resume' && blockReadOnly(res, me)) return;
        // a resumed bot picks up from the newest batch: the time it was stopped is not traded after the fact
        if (m[2] === 'stop') db.prepare("UPDATE paper_bots SET status = 'stopped', updated_at = ? WHERE id = ?").run(now(), row.id);
        else db.prepare("UPDATE paper_bots SET status = 'running', last_at = ?, updated_at = ? WHERE id = ?").run(latestAt(row.network), now(), row.id);
        return send(res, 200, { ok: true, status: m[2] === 'stop' ? 'stopped' : 'running' });
      }
    }
    return bad(res, 'unknown bots endpoint', 404);
  }

  // an account's bots, for the data export; and gone with the account
  const exportOf = (uid) => ({
    bots: db.prepare('SELECT id, name, preset, network, params, cash, status, created_at, last_at FROM paper_bots WHERE user_id = ?').all(uid).map((r) => Object.assign(r, { params: JSON.parse(r.params), trades: db.prepare('SELECT at, side, pool, symbol, usd, tokens, price, pnl, why FROM paper_trades WHERE bot_id = ? ORDER BY id').all(r.id) })),
    strategies: db.prepare('SELECT id, name, params, created_at FROM paper_strategies WHERE user_id = ?').all(uid).map((r) => Object.assign(r, { params: JSON.parse(r.params) })),
  });
  function forget(uid) { db.prepare('DELETE FROM paper_trades WHERE bot_id IN (SELECT id FROM paper_bots WHERE user_id = ?)').run(uid); db.prepare('DELETE FROM paper_bots WHERE user_id = ?').run(uid); db.prepare('DELETE FROM paper_strategies WHERE user_id = ?').run(uid); }

  return { api, tick, backtest, exportOf, forget, coverage, latestAt };
}

module.exports = { createPaperBots, replaySteps, normParams, PRESETS, SPEC, ENTRIES, WINDOWS, NETWORKS, step, newState, summary, marketOf, histAdd, buyTokens, sellUsd, FEE };
