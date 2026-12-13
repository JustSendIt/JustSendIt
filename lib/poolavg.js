/* ===== The pool average: one price from a token's pools (owner, 2026-12-09: "have the prices of charts be an aggregate
   average of all platforms and all liquidity pools available so the price is always as accurate as possible and also allow
   people to see individually like it is now but as a secondary option all the platforms and pools its aggregating from") =====

   A pool chart opens on the average of the token's pools, and each pool can still be charted alone.

   WHICH POOLS COUNT. The pool that was opened, always. Beside it, the token's other pools as this site knows them (the
   kept market snapshot and GeckoTerminal's top pools for the token), when all of these hold:
     - it is paired with the SAME quote token, checked by address and never by ticker. A WETH pool and a USDC pool print
       prices in different units, and turning one into the other needs a rate this site would have to guess for every past
       candle, so the other pairing is listed and left out;
     - its size (the dollars of liquidity in it, as last read) is known and at least FLOOR of the largest such pool's.
       A tiny pool is cheap to push around, and a fake one is tiny, so neither may move the average;
     - it is among the MAX_POOLS largest (each extra pool is another read of the chain or of the chart source).
   Every pool left out is listed with its reason. A token whose other pools could not be read is "not known here", never
   "one pool".

   HOW THEY ARE WEIGHED. Each pool counts by its size, so the deepest pool moves the average most. A pool's price only
   changes when someone trades in it, so in a candle where a pool had no trade its last price stands still and still counts;
   before its first trade in the window its price is that trade's opening price, but only for a pool known to be older than
   the window (a pool made inside the window joins at its first trade). The sizes are today's, used for every candle.

   An average is a figure this site works out: no pool printed exactly that price. The trades list, the markers and the
   wallet figures under a chart stay the opened pool's own. */
'use strict';

const MAX_POOLS = 3, FLOOR = 0.1, SET_MS = 60 * 1000;   // a token's picked pools are kept a minute, so a chart and its live price agree
// an EVM address compares without case; a Solana one is case-sensitive and compares exactly
const norm = (a) => (a == null ? null : /^0x/i.test(String(a)) ? String(a).toLowerCase() : String(a));
const same = (a, b) => a != null && b != null && norm(a) === norm(b);
const size = (r) => (r && r.reserveUsd > 0 && Number.isFinite(r.reserveUsd) ? r.reserveUsd : null);

/* rows: [{ pool, dex, name, quoteAddr, quote, reserveUsd, createdAt }] for the token, or null when they could not be read.
   → { known, inIt: [pool…] (the opened one first), out: [{ …pool, why }], why } */
function pickPools(rows, own, ownQuote) {
  const mine = { pool: own, dex: null, name: null, reserveUsd: null, createdAt: null, own: true };
  if (!Array.isArray(rows)) return { known: false, inIt: [mine], out: [], why: 'The token’s other pools are not known here just now, so this is this pool alone.' };
  const row = rows.find((r) => r && same(r.pool, own));
  if (row) Object.assign(mine, { dex: row.dex || null, name: row.name || null, reserveUsd: size(row), createdAt: row.createdAt || null });
  const others = rows.filter((r) => r && r.pool && !same(r.pool, own));
  const line = (r, why) => ({ pool: r.pool, dex: r.dex || null, name: r.name || null, reserveUsd: size(r), why });
  if (!others.length) return { known: true, inIt: [mine], out: [], why: 'One pool of this token is known here, so the average is this pool.' };
  if (!ownQuote) return { known: true, inIt: [mine], out: others.map((r) => line(r, 'this pool’s quote token could not be read, so no other pool can be matched to it')), why: 'This pool’s quote token could not be read, so this is this pool alone.' };
  if (!mine.reserveUsd) return { known: true, inIt: [mine], out: others.map((r) => line(r, 'this pool’s size could not be read, so nothing can be weighed against it')), why: 'This pool’s size could not be read, so this is this pool alone.' };
  const top = Math.max(mine.reserveUsd, ...others.filter((r) => same(r.quoteAddr, ownQuote)).map((r) => size(r) || 0));
  const inIt = [mine], out = [];
  for (const r of others.slice().sort((a, b) => (size(b) || 0) - (size(a) || 0))) {
    if (!same(r.quoteAddr, ownQuote)) out.push(line(r, 'priced in ' + (r.quote || 'another token') + ', not in this pool’s quote token'));
    else if (!size(r)) out.push(line(r, 'its size could not be read'));
    else if (size(r) < FLOOR * top) out.push(line(r, 'too small to count: under a tenth of the largest pool'));
    else if (inIt.length >= MAX_POOLS) out.push(line(r, 'beyond the ' + MAX_POOLS + ' largest'));
    else inIt.push({ pool: r.pool, dex: r.dex || null, name: r.name || null, reserveUsd: size(r), createdAt: r.createdAt || null, own: false });
  }
  return { known: true, inIt, out, why: inIt.length > 1 ? null : 'No other pool of this token counts (each is listed with its reason), so the average is this pool.' };
}

/* The pools' candles as one: lists[i] is pool i's candles ({ t, o, h, l, c, n?, v? }, oldest first), weights[i] its size,
   older[i] whether it is known to be older than the window. The trades (n) and the size traded (v) are the pools' sums. */
function blendPools(lists, weights, older) {
  const times = [...new Set(lists.flatMap((cs) => cs.map((c) => c.t)))].sort((a, b) => a - b);
  const at = lists.map(() => 0);
  const prev = lists.map((cs, i) => (older && older[i] && cs.length ? (cs[0].o > 0 ? cs[0].o : cs[0].c) : null));
  const out = [];
  for (const t of times) {
    let w = 0, o = 0, h = 0, l = 0, c = 0, n = null, v = null;
    for (let i = 0; i < lists.length; i++) {
      const cs = lists[i]; let O, H, L, C;
      if (at[i] < cs.length && cs[at[i]].t === t) {
        const k = cs[at[i]++];
        C = k.c; O = k.o > 0 ? k.o : C; H = k.h > 0 ? Math.max(k.h, O, C) : Math.max(O, C); L = k.l > 0 ? Math.min(k.l, O, C) : Math.min(O, C);
        if (k.n != null) n = (n || 0) + k.n;
        if (k.v != null) v = (v || 0) + k.v;
        prev[i] = C;
      } else if (prev[i] != null) O = H = L = C = prev[i];   // no trade in this candle: the pool's price stood still
      else continue;                                          // before this pool's first trade: its price then is not known
      const W = weights[i]; w += W; o += W * O; h += W * H; l += W * L; c += W * C;
    }
    if (w > 0) out.push({ t, o: o / w, h: h / w, l: l / w, c: c / w, n, v });
  }
  return out;
}
/* One live price from the pools' own: each by its size. A pool with no price just now is left out. */
function blendSpot(prices, weights) {
  let s = 0, w = 0, n = 0;
  for (let i = 0; i < prices.length; i++) if (prices[i] > 0 && weights[i] > 0) { s += weights[i] * prices[i]; w += weights[i]; n++; }
  return w > 0 ? { price: s / w, n } : null;
}

/* deps: rows(chain, token) → the token's pools or null; candles(q, pool) → { candles } or { error } for ANOTHER pool of the
   token, refusing one paired with another quote token; spot(q, pool) → its live price or null (the home chain only). */
function createPoolAvg(deps) {
  const now = deps.now || (() => Date.now()), sets = new Map();
  const rowsOf = async (q) => { try { return await deps.rows(q.chain, q.token); } catch { return null; } };
  /* the pools that count for this chart, kept SET_MS (a list that could not be read is asked for again at once) */
  async function setOf(q) {
    const k = q.chain + ':' + norm(q.token) + ':' + norm(q.pair) + ':' + norm(q.quoteAddr), hit = sets.get(k);
    if (hit && now() - hit.at < SET_MS) return hit.v;
    const v = pickPools(await rowsOf(q), q.pair, q.quoteAddr);
    if (v.known) { if (sets.size >= 500) sets.delete(sets.keys().next().value); sets.set(k, { at: now(), v }); }
    return v;
  }
  const listed = (p, extra) => Object.assign({ pool: p.pool, dex: p.dex, name: p.name, reserveUsd: p.reserveUsd }, extra);
  const lastOf = (cs) => (cs && cs.length ? cs[cs.length - 1].c : null);

  /* the opened pool's own chart answer `d`, with its candles turned into the average's and an `avg` block that says what
     the average is made of. q: { chain, pair, token, tf, hours, quoteAddr }. mode 'list': the candles stay this pool's own
     (it is being charted alone) and the block only lists the pools the average would be made of, with no further read. */
  async function chart(q, d, mode) {
    if (!d || d.error || !Array.isArray(d.candles)) return d;
    const set = d.stale ? pickPools(null, q.pair, q.quoteAddr) : await setOf(q), mine = set.inIt[0];
    const only = (why, out) => Object.assign({}, d, { avg: { on: true, n: 1, known: set.known, max: MAX_POOLS, floor: FLOOR, pools: [listed(mine, { own: true, share: 1, last: lastOf(d.candles) })], out: out || set.out, why } });
    if (mode === 'list') {
      const sum = set.inIt.reduce((a, p) => a + (p.reserveUsd || 0), 0);
      return Object.assign({}, d, { avg: { on: false, n: set.inIt.length, known: set.known, max: MAX_POOLS, floor: FLOOR, out: set.out, why: set.why,
        pools: set.inIt.map((p) => listed(p, { own: !!p.own, share: set.inIt.length > 1 && sum > 0 ? p.reserveUsd / sum : 1, last: p.own ? lastOf(d.candles) : null })) } });
    }
    if (d.stale) return only('This chart is a kept copy just now, so it is this pool alone.');
    if (set.inIt.length < 2) return only(set.why);
    /* GeckoTerminal sends a number of candles, not a stretch of time: for a pool that trades less, they reach back past the window
       the others were read over, where the others' prices are not known. So every pool is averaged over the same window. */
    const from = now() / 1000 - (Number(q.hours) || 168) * 3600, inWin = (cs) => cs.filter((c) => c.t >= from), own = inWin(d.candles);
    if (!own.length) return only('This pool has not traded in this window, so this is this pool alone.');
    const reads = await Promise.all(set.inIt.slice(1).map((p) => Promise.resolve().then(() => deps.candles(q, p.pool)).catch(() => null)));
    const used = [mine], lists = [own], out = set.out.slice();
    set.inIt.slice(1).forEach((p, i) => {
      const r = reads[i], cs = r && Array.isArray(r.candles) ? inWin(r.candles) : [];
      if (cs.length) { used.push(p); lists.push(cs); }
      else out.push(listed(p, { why: r && r.error ? r.error : r && Array.isArray(r.candles) ? 'no trade in this window' : 'could not be read just now' }));
    });
    if (used.length < 2) return only('No other pool could be read just now, so this is this pool alone.', out);
    const t0 = Math.min(...lists.filter((cs) => cs.length).map((cs) => cs[0].t)) * 1000, tot = used.reduce((s, p) => s + p.reserveUsd, 0);
    const candles = blendPools(lists, used.map((p) => p.reserveUsd), used.map((p) => p.createdAt != null && p.createdAt < t0));
    // where the answer counts its swaps (the home chain), the count is now the averaged pools' together, as the candles are
    const swaps = d.swaps != null ? candles.reduce((s, c) => s + (c.n || 0), 0) : d.swaps;
    return Object.assign({}, d, { candles, swaps, avg: { on: true, n: used.length, known: true, max: MAX_POOLS, floor: FLOOR, why: null, out,
      pools: used.map((p, i) => listed(p, { own: !!p.own, share: p.reserveUsd / tot, last: lastOf(lists[i]) })) } });
  }
  /* the live price between candles (the home chain): the pools' own live prices, each by its size. `own` is the opened
     pool's, already read. → { price, n } */
  async function price(q, own) {
    if (!(own > 0)) return { price: own, n: 1 };
    const set = await setOf(q);
    if (set.inIt.length < 2) return { price: own, n: 1 };
    const ps = await Promise.all(set.inIt.slice(1).map((p) => Promise.resolve().then(() => deps.spot(q, p.pool)).catch(() => null)));
    const b = blendSpot([own].concat(ps), set.inIt.map((p) => p.reserveUsd));
    return b || { price: own, n: 1 };
  }
  return { chart, price };
}

module.exports = { createPoolAvg, pickPools, blendPools, blendSpot, MAX_POOLS, FLOOR, SET_MS };
