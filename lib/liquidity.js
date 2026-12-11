'use strict';
/* ===== The Liquidity Map: resting buy and sell orders across the venues people trade on ===========================
   Owner, 2026-12-08: "Build me a feature like [Bookmap] on the market data page that shows the global longs and shorts
   liquidity being placed on by going out and finding as many open source ways to find that liquidity from all the places
   people are trading."

   What it is: every venue below publishes its order book without a key. Each book is read in turn, cut to the prices near
   the market, and added into one grid of price levels: the dollars resting to BUY at each level (bids) and to SELL at each
   level (asks). One column of that grid is kept a minute while someone is watching (every five minutes otherwise), 48
   hours back, and drawn as a heat map: time across, price up, brighter where more is resting.
   What it is not: every venue (a venue that refuses this server is listed as refusing, never proxied around, never guessed),
   nor hidden or iceberg orders, nor a promise an order will still be there. An order book is intent, and it can be pulled.
   The same readings give a mark price (the median of three fast public tickers) that Paper Perps fills against.
   Every request carries the site's honest User-Agent through the fetch it is given. Nothing here is advice. */

const MIN = 60e3, HOUR = 60 * MIN;
const HALF = 140, ROWS = 2 * HALF + 1;     // price levels each side of the market in a column
const STEP_FRAC = 0.00025;                 // a level is about 0.025% of the price (0.0155% to 0.0425% as the price moves), so a column spans 2.2% to 6% each way
/* The wide band (owner, 2026-12-09: "show the full chart liquidity"). Beside its 281 fine levels a column keeps 161 wide
   ones, each ten fine levels tall (about 0.25% of the price), so it reaches 12% to 34% each way, with the price step
   (about 16% for BTC at $50,600). It is filled from the same answers: nothing more is asked of a venue, and a venue counts only as far as its public
   book goes, so far from the price fewer venues are in the sum (`wn` says how many reach past the fine levels). */
const WIDE = 10, WHALF = 80, WROWS = 2 * WHALF + 1;
const RANGE = STEP_FRAC * 1.7 * WIDE * (WHALF + 1); // how far from its own mid a venue's levels are kept: the widest the wide band can be
const BOOK_FRESH_MS = 6 * MIN;             // a venue's book counts toward a column this long (an idle cycle is 5 minutes)
const MARK_FRESH_MS = 20e3;                // a ticker reading counts toward the mark this long
const KEEP_MS = 48 * HOUR;
const WATCH_MS = 10 * MIN;                 // "someone is watching" lasts this long after the last request
const SYMS = ['BTC', 'ETH', 'SOL'];
const NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana' };

const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : null; };
// [[price, size]] in the base coin → [[price, usd]]
const pairs = (rows, pi = 0, si = 1) => (Array.isArray(rows) ? rows : []).map((r) => [num(r[pi]), num(r[si])]).filter((r) => r[0] > 0 && r[1] > 0).map(([p, s]) => [p, p * s]);
const objs = (rows, pk, sk) => (Array.isArray(rows) ? rows : []).map((r) => [num(r && r[pk]), num(r && r[sk])]).filter((r) => r[0] > 0 && r[1] > 0).map(([p, s]) => [p, p * s]);
const std = (m) => ({ BTC: m[0], ETH: m[1], SOL: m[2] });

/* The venues. `url(sym)` is the keyless public endpoint; `parse(json, sym, ctx)` answers { bids, asks } as [price, usd]
   or null when the answer is not a book. Measured from this server on 2026-12-08: every one of these answered. */
const VENUES = [
  { id: 'binanceus', name: 'Binance.US', kind: 'spot', s: std(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']), url: (s) => 'https://api.binance.us/api/v3/depth?symbol=' + s + '&limit=1000', parse: (j) => j && j.bids ? { bids: pairs(j.bids), asks: pairs(j.asks) } : null },
  { id: 'coinbase', name: 'Coinbase', kind: 'spot', s: std(['BTC-USD', 'ETH-USD', 'SOL-USD']), url: (s) => 'https://api.coinbase.com/api/v3/brokerage/market/product_book?product_id=' + s + '&limit=500', parse: (j) => j && j.pricebook ? { bids: objs(j.pricebook.bids, 'price', 'size'), asks: objs(j.pricebook.asks, 'price', 'size') } : null },
  { id: 'kraken', name: 'Kraken', kind: 'spot', s: std(['XBTUSD', 'ETHUSD', 'SOLUSD']), url: (s) => 'https://api.kraken.com/0/public/Depth?pair=' + s + '&count=500', parse: (j) => { const b = j && j.result && Object.values(j.result)[0]; return b && b.bids ? { bids: pairs(b.bids), asks: pairs(b.asks) } : null; } },
  { id: 'okx', name: 'OKX', kind: 'spot', s: std(['BTC-USDT', 'ETH-USDT', 'SOL-USDT']), url: (s) => 'https://www.okx.com/api/v5/market/books?instId=' + s + '&sz=400', parse: (j) => { const b = j && j.data && j.data[0]; return b && b.bids ? { bids: pairs(b.bids), asks: pairs(b.asks) } : null; } },
  { id: 'bitstamp', name: 'Bitstamp', kind: 'spot', s: std(['btcusd', 'ethusd', 'solusd']), url: (s) => 'https://www.bitstamp.net/api/v2/order_book/' + s + '/?group=1', parse: (j) => j && j.bids ? { bids: pairs(j.bids), asks: pairs(j.asks) } : null },
  { id: 'gemini', name: 'Gemini', kind: 'spot', s: std(['btcusd', 'ethusd', 'solusd']), url: (s) => 'https://api.gemini.com/v1/book/' + s + '?limit_bids=500&limit_asks=500', parse: (j) => j && j.bids ? { bids: objs(j.bids, 'price', 'amount'), asks: objs(j.asks, 'price', 'amount') } : null },
  { id: 'bitfinex', name: 'Bitfinex', kind: 'spot', s: std(['tBTCUSD', 'tETHUSD', 'tSOLUSD']), url: (s) => 'https://api-pub.bitfinex.com/v2/book/' + s + '/P1?len=100',
    parse: (j) => Array.isArray(j) && Array.isArray(j[0]) ? { bids: pairs(j.filter((r) => r[2] > 0), 0, 2), asks: pairs(j.filter((r) => r[2] < 0).map((r) => [r[0], r[1], -r[2]]), 0, 2) } : null },
  { id: 'kucoin', name: 'KuCoin', kind: 'spot', s: std(['BTC-USDT', 'ETH-USDT', 'SOL-USDT']), url: (s) => 'https://api.kucoin.com/api/v1/market/orderbook/level2_100?symbol=' + s, parse: (j) => j && j.data && j.data.bids ? { bids: pairs(j.data.bids), asks: pairs(j.data.asks) } : null },
  { id: 'gate', name: 'Gate.io', kind: 'spot', s: std(['BTC_USDT', 'ETH_USDT', 'SOL_USDT']), url: (s) => 'https://api.gateio.ws/api/v4/spot/order_book?currency_pair=' + s + '&limit=500', parse: (j) => j && j.bids ? { bids: pairs(j.bids), asks: pairs(j.asks) } : null },
  { id: 'mexc', name: 'MEXC', kind: 'spot', s: std(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']), url: (s) => 'https://api.mexc.com/api/v3/depth?symbol=' + s + '&limit=1000', parse: (j) => j && j.bids ? { bids: pairs(j.bids), asks: pairs(j.asks) } : null },
  { id: 'cryptocom', name: 'Crypto.com', kind: 'spot', s: std(['BTC_USDT', 'ETH_USDT', 'SOL_USDT']), url: (s) => 'https://api.crypto.com/exchange/v1/public/get-book?instrument_name=' + s + '&depth=150', parse: (j) => { const b = j && j.result && j.result.data && j.result.data[0]; return b && b.bids ? { bids: pairs(b.bids), asks: pairs(b.asks) } : null; } },
  { id: 'htx', name: 'HTX', kind: 'spot', s: std(['btcusdt', 'ethusdt', 'solusdt']), url: (s) => 'https://api.huobi.pro/market/depth?symbol=' + s + '&type=step1&depth=20', parse: (j) => j && j.tick && j.tick.bids ? { bids: pairs(j.tick.bids), asks: pairs(j.tick.asks) } : null },
  // perpetual futures: where the leveraged longs and shorts rest
  { id: 'okxswap', name: 'OKX perps', kind: 'perp', s: std(['BTC-USDT-SWAP', 'ETH-USDT-SWAP', 'SOL-USDT-SWAP']), url: (s) => 'https://www.okx.com/api/v5/market/books?instId=' + s + '&sz=400',
    // sizes are in contracts: one contract is `ctVal` of the coin, read from OKX's own instrument list (never assumed)
    parse: (j, sym, ctx) => { const b = j && j.data && j.data[0], cv = ctx.okxCtVal[sym]; if (!b || !b.bids || !(cv > 0)) return null; const f = (rows) => pairs(rows).map(([p, u]) => [p, u * cv]); return { bids: f(b.bids), asks: f(b.asks) }; } },
  { id: 'hyperliquid', name: 'Hyperliquid', kind: 'perp', s: std(['BTC', 'ETH', 'SOL']), url: () => 'https://api.hyperliquid.xyz/info', body: (s) => ({ type: 'l2Book', coin: s, nSigFigs: 4 }),
    parse: (j) => j && Array.isArray(j.levels) && j.levels.length === 2 ? { bids: objs(j.levels[0], 'px', 'sz'), asks: objs(j.levels[1], 'px', 'sz') } : null },
  { id: 'dydx', name: 'dYdX', kind: 'perp', s: std(['BTC-USD', 'ETH-USD', 'SOL-USD']), url: (s) => 'https://indexer.dydx.trade/v4/orderbooks/perpetualMarket/' + s, parse: (j) => j && j.bids ? { bids: objs(j.bids, 'price', 'size'), asks: objs(j.asks, 'price', 'size') } : null },
  { id: 'deribit', name: 'Deribit', kind: 'perp', s: std(['BTC-PERPETUAL', 'ETH-PERPETUAL', 'SOL_USDC-PERPETUAL']), url: (s) => 'https://www.deribit.com/api/v2/public/get_order_book?instrument_name=' + s + '&depth=1000',
    // BTC and ETH perpetuals are inverse: the amount is already dollars. SOL's is linear: the amount is in SOL.
    parse: (j, sym) => { const b = j && j.result; if (!b || !b.bids) return null; const f = (rows) => sym === 'SOL' ? pairs(rows) : (Array.isArray(rows) ? rows : []).map((r) => [num(r[0]), num(r[1])]).filter((r) => r[0] > 0 && r[1] > 0); return { bids: f(b.bids), asks: f(b.asks), extra: { funding8h: num(b.funding_8h), oiUsd: sym === 'SOL' ? (num(b.open_interest) != null && num(b.mark_price) != null ? num(b.open_interest) * num(b.mark_price) : null) : num(b.open_interest) } }; } },
  { id: 'krakenfut', name: 'Kraken Futures', kind: 'perp', s: std(['PF_XBTUSD', 'PF_ETHUSD', 'PF_SOLUSD']), url: (s) => 'https://futures.kraken.com/derivatives/api/v3/orderbook?symbol=' + s, parse: (j) => j && j.orderBook && j.orderBook.bids ? { bids: pairs(j.orderBook.bids), asks: pairs(j.orderBook.asks) } : null },
  { id: 'bitget', name: 'Bitget perps', kind: 'perp', s: std(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']), url: (s) => 'https://api.bitget.com/api/v2/mix/market/merge-depth?productType=usdt-futures&symbol=' + s + '&limit=max', parse: (j) => j && j.data && j.data.bids ? { bids: pairs(j.data.bids), asks: pairs(j.data.asks) } : null },
];
/* Venues that refuse this server (measured 2026-12-08). Listed so nobody takes "global" for more than it is; a refusal is
   respected: no proxy, no other region, no scraping. */
const REFUSED = [
  { name: 'Binance (global, spot and futures)', why: 'refuses requests from this server’s region (HTTP 451)' },
  { name: 'Bybit', why: 'refuses requests from this server’s region (HTTP 403)' },
];

const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// a price step of 1, 2, 2.5 or 5 times a power of ten, the nearest to 0.025% of the price
function niceStep(price) {
  const want = price * STEP_FRAC, p = Math.pow(10, Math.floor(Math.log10(want)));
  let best = p; for (const m of [1, 2, 2.5, 5, 10]) if (Math.abs(m * p - want) < Math.abs(best - want)) best = m * p;
  return Number(best.toPrecision(3));
}
const enc = (usd) => Math.max(0, Math.min(255, Math.round(Math.log10(1 + Math.max(0, usd)) * 30)));
const dec = (b) => Math.pow(10, b / 30) - 1;

// a venue's answer → its book near the market, or { why }
function readBook(v, sym, json, ctx) {
  let b = null; try { b = v.parse(json, sym, ctx || { okxCtVal: {} }); } catch { b = null; }
  if (!b || !b.bids.length || !b.asks.length) return { why: 'no order book in its answer' };
  let bid = 0, ask = Infinity; for (const [p] of b.bids) if (p > bid) bid = p; for (const [p] of b.asks) if (p < ask) ask = p;
  if (!(bid > 0) || !(ask > bid * 0.98) || ask > bid * 1.05) return { why: 'its best prices do not make a market' };
  const mid = (bid + ask) / 2, lo = mid * (1 - RANGE), hi = mid * (1 + RANGE);
  return { mid, bid, ask, bids: b.bids.filter(([p]) => p >= lo && p <= mid), asks: b.asks.filter(([p]) => p <= hi && p >= mid), extra: b.extra || null };
}
// the venues' books → one column: dollars resting to buy and to sell at each price level
function column(books, step) {
  const mids = books.map((b) => b.mid), mid = median(mids);
  if (mid == null) return null;
  const midB = Math.floor(mid / step), lo = midB - HALF, bids = new Float64Array(ROWS), asks = new Float64Array(ROWS);
  // the wide band: the levels past the fine ones, in rows ten fine levels tall. A level is in one or the other, never both,
  // so nothing is counted twice where the two meet (a wide row that straddles the edge holds only its outer part)
  const wstep = step * WIDE, wlo = Math.floor(mid / wstep) - WHALF, wbids = new Float64Array(WROWS), wasks = new Float64Array(WROWS);
  let n = 0, wn = 0;
  for (const b of books) {
    if (Math.abs(b.mid / mid - 1) > 0.02) continue;   // a venue 2% off the others is not the same market (a wrong pair, a frozen book): left out
    n++;
    let far = false;
    for (const [p, u] of b.bids) { const i = Math.floor(p / step) - lo; if (i >= 0 && i < ROWS) bids[i] += u; else { const j = Math.floor(p / wstep) - wlo; if (j >= 0 && j < WROWS) { wbids[j] += u; far = true; } } }
    for (const [p, u] of b.asks) { const i = Math.floor(p / step) - lo; if (i >= 0 && i < ROWS) asks[i] += u; else { const j = Math.floor(p / wstep) - wlo; if (j >= 0 && j < WROWS) { wasks[j] += u; far = true; } } }
    if (far) wn++;
  }
  return n ? { mid, lo, step, venues: n, bids, asks, wlo, wstep, wbids, wasks, wn } : null;
}
const pack = (arr) => { const b = Buffer.alloc(arr.length); for (let i = 0; i < arr.length; i++) b[i] = enc(arr[i]); return b; };
// dollars resting within pct% of the market, each side
function depthOf(col, pct) {
  let bid = 0, ask = 0; const lo = col.mid * (1 - pct / 100), hi = col.mid * (1 + pct / 100);
  for (let i = 0; i < ROWS; i++) { const p = (col.lo + i) * col.step; if (p + col.step > lo && p <= col.mid) bid += col.bids[i]; if (p >= col.mid - col.step && p < hi) ask += col.asks[i]; }
  return { bid, ask };
}

function createLiquidity(deps) {
  const { db, now, fetchJson } = deps, log = deps.log || (() => {});
  db.exec(`
CREATE TABLE IF NOT EXISTS liq_cols (
  sym TEXT NOT NULL, at INTEGER NOT NULL, mid REAL NOT NULL, step REAL NOT NULL, lo INTEGER NOT NULL, venues INTEGER NOT NULL, bids BLOB NOT NULL, asks BLOB NOT NULL, depth TEXT,   -- depth: dollars within 0.5%, 1% and 2%, summed before the levels are rounded to a byte
  PRIMARY KEY (sym, at)
);
CREATE TABLE IF NOT EXISTS liq_mark (
  sym TEXT PRIMARY KEY, price REAL NOT NULL, at INTEGER NOT NULL, min_at INTEGER NOT NULL, seq INTEGER NOT NULL, n INTEGER NOT NULL   -- min_at: when the oldest ticker reading in this median was read
);
CREATE TABLE IF NOT EXISTS liq_state (name TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL);
`);
  // the wide band's columns, added to a table that may already hold a day of fine-only columns (those stay as they are)
  { const have = new Set(db.prepare('PRAGMA table_info(liq_cols)').all().map((r) => r.name));
    for (const [name, type] of [['wlo', 'INTEGER'], ['wbids', 'BLOB'], ['wasks', 'BLOB'], ['wn', 'INTEGER']]) if (!have.has(name)) db.exec('ALTER TABLE liq_cols ADD COLUMN ' + name + ' ' + type); }
  const getState = (k) => { try { const r = db.prepare('SELECT value FROM liq_state WHERE name = ?').get(k); return r ? JSON.parse(r.value) : null; } catch { return null; } };
  const setState = (k, v) => db.prepare('INSERT INTO liq_state (name, value, at) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, at = excluded.at').run(k, JSON.stringify(v), now());
  const books = new Map();      // "venue:SYM" → { at, mid, bids, asks, extra } or { at, why }
  const ticks = new Map();      // "source:SYM" → { at, price }
  const perp = { hl: {}, okx: {}, dydx: {}, ls: {} };   // sym → readings
  const ctx = { okxCtVal: getState('okxCtVal') || {} };
  const steps = getState('steps') || {};
  let watchUntil = 0, started = false, timers = [], lastCol = {}, pairIdx = 0, holdOpen = () => false;
  const watching = () => now() < watchUntil;
  const fast = () => watching() || holdOpen();   // the tickers stay quick while a Paper Perps position is open: it must be marked and closed on time
  /* someone is looking. If nobody was, the tickers are on their idle 30 s step: read them now instead of leaving the first
     visitor at "Reading the price…" for up to half a minute (one read at a time, and only where the collector runs) */
  let kicking = false;
  const touch = () => {
    const was = watching(); watchUntil = now() + WATCH_MS;
    if (!was && started && !kicking) { kicking = true; pollMarks().catch(() => {}).then(() => { kicking = false; }); }
  };

  /* ----- the mark: the median of three fast public tickers, at least two of them fresh ----- */
  const markRow = db.prepare('SELECT sym, price, at, min_at, seq, n FROM liq_mark WHERE sym = ?');
  const markSet = db.prepare('INSERT INTO liq_mark (sym, price, at, min_at, seq, n) VALUES (?,?,?,?,1,?) ON CONFLICT(sym) DO UPDATE SET price = excluded.price, at = excluded.at, min_at = excluded.min_at, seq = liq_mark.seq + 1, n = excluded.n');
  function mark(sym) { const r = markRow.get(sym); return r ? { sym, price: r.price, at: r.at, minAt: r.min_at, seq: r.seq, n: r.n, fresh: now() - r.at <= MARK_FRESH_MS } : null; }
  // what an order placed at `t` fills at: the mark, once every ticker reading in it was read after `t` (so nobody trades a price they have already seen move)
  function markSince(sym, t) { const m = mark(sym); return m && m.fresh && m.minAt > t ? m : null; }
  // the median of this round's readings when two or more tickers answered in it; else of every reading still fresh
  function settleMarks(since) {
    const t = now();
    for (const sym of SYMS) {
      const all = [...ticks.entries()].filter(([k, v]) => k.endsWith(':' + sym) && t - v.at <= MARK_FRESH_MS).map(([, v]) => v);
      const round = since ? all.filter((v) => v.at >= since) : [], live = round.length >= 2 ? round : all;
      if (live.length >= 2) markSet.run(sym, median(live.map((v) => v.price)), t, Math.min(...live.map((v) => v.at)), live.length);
    }
  }
  const TICKERS = [
    { id: 'kraken', url: 'https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD,SOLUSD', read: (j) => { const r = (j && j.result) || {}, mid = (o) => o && num(o.a && o.a[0]) > 0 && num(o.b && o.b[0]) > 0 ? (num(o.a[0]) + num(o.b[0])) / 2 : null; return { BTC: mid(r.XXBTZUSD), ETH: mid(r.XETHZUSD), SOL: mid(r.SOLUSD) }; } },
    { id: 'hyperliquid', url: 'https://api.hyperliquid.xyz/info', body: { type: 'allMids' }, read: (j) => ({ BTC: num(j && j.BTC), ETH: num(j && j.ETH), SOL: num(j && j.SOL) }) },
    { id: 'coinbase', url: 'https://api.coinbase.com/api/v3/brokerage/market/products?product_ids=BTC-USD&product_ids=ETH-USD&product_ids=SOL-USD', read: (j) => { const o = {}; for (const p of (j && j.products) || []) o[String(p.product_id).split('-')[0]] = num(p.price); return o; } },
  ];
  async function pollMarks() {
    const t0 = now();
    await Promise.all(TICKERS.map(async (t) => {
      const r = await fetchJson(t.url, t.body ? { body: t.body, maxBytes: 4e6 } : { maxBytes: 4e6 });
      if (!r.ok) return;
      let o = {}; try { o = t.read(r.data) || {}; } catch {}
      for (const sym of SYMS) if (o[sym] > 0) ticks.set(t.id + ':' + sym, { at: now(), price: o[sym] });
    }));
    settleMarks(t0);
  }

  /* ----- the books, one venue and one market at a time ----- */
  const PAIRS = []; for (const sym of SYMS) for (const v of VENUES) PAIRS.push([v, sym]);
  async function pollPair(v, sym) {
    const key = v.id + ':' + sym, t = now();
    const r = await fetchJson(v.url(v.s[sym]), v.body ? { body: v.body(v.s[sym]) } : {});
    if (!r.ok) { books.set(key, { at: t, why: r.reason || 'unreachable', status: r.status }); return; }
    const b = readBook(v, sym, r.data, ctx);
    books.set(key, b.why ? { at: t, why: b.why } : Object.assign({ at: t }, b));
  }
  function buildColumn(sym) {
    const t = now(), fresh = [];
    for (const v of VENUES) { const b = books.get(v.id + ':' + sym); if (b && !b.why && t - b.at <= BOOK_FRESH_MS) fresh.push(b); }
    if (fresh.length < 2) return null;
    const mid = median(fresh.map((b) => b.mid));
    // the grid is fixed once per market, and moved only when the price has left it far behind (old columns keep their own step)
    const want = mid * STEP_FRAC;
    if (!steps[sym] || steps[sym] < want * 0.62 || steps[sym] > want * 1.7) { steps[sym] = niceStep(mid); setState('steps', steps); }
    return column(fresh, steps[sym]);
  }
  function saveColumns() {
    const t = Math.floor(now() / MIN) * MIN;
    for (const sym of SYMS) {
      const c = buildColumn(sym); if (!c) continue;
      lastCol[sym] = Object.assign({ at: t }, c);
      const depth = {}; for (const p of [0.5, 1, 2]) depth[p] = depthOf(c, p);
      db.prepare('INSERT OR REPLACE INTO liq_cols (sym, at, mid, step, lo, venues, bids, asks, depth, wlo, wbids, wasks, wn) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(sym, t, c.mid, c.step, c.lo, c.venues, pack(c.bids), pack(c.asks), JSON.stringify(depth), c.wlo, pack(c.wbids), pack(c.wasks), c.wn);
    }
    db.prepare('DELETE FROM liq_cols WHERE at < ?').run(now() - KEEP_MS);
  }

  /* ----- perpetuals: funding, open interest, and the one public long/short reading ----- */
  async function pollPerps() {
    const r = await fetchJson('https://api.hyperliquid.xyz/info', { body: { type: 'metaAndAssetCtxs' }, maxBytes: 4e6 });
    if (r.ok && Array.isArray(r.data) && r.data[0] && Array.isArray(r.data[0].universe)) {
      for (const sym of SYMS) { const i = r.data[0].universe.findIndex((u) => u.name === sym), c = i >= 0 ? r.data[1][i] : null; if (c) perp.hl[sym] = { at: now(), fundingH: num(c.funding), oiUsd: num(c.openInterest) != null && num(c.markPx) != null ? num(c.openInterest) * num(c.markPx) : null, vol24h: num(c.dayNtlVlm) }; }
    }
    for (const sym of SYMS) {
      const id = sym + '-USDT-SWAP';
      if (!(ctx.okxCtVal[sym] > 0)) { const q = await fetchJson('https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=' + id); const cv = q.ok && q.data && q.data.data && q.data.data[0] ? num(q.data.data[0].ctVal) : null; if (cv > 0) { ctx.okxCtVal[sym] = cv; setState('okxCtVal', ctx.okxCtVal); } }
      const f = await fetchJson('https://www.okx.com/api/v5/public/funding-rate?instId=' + id), o = await fetchJson('https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=' + id);
      const fr = f.ok && f.data && f.data.data && f.data.data[0], oi = o.ok && o.data && o.data.data && o.data.data[0];
      if (fr || oi) perp.okx[sym] = { at: now(), funding8h: fr ? num(fr.fundingRate) : null, oiUsd: oi ? num(oi.oiUsd) : null };
      const d = await fetchJson('https://indexer.dydx.trade/v4/perpetualMarkets?ticker=' + sym + '-USD'), m = d.ok && d.data && d.data.markets && d.data.markets[sym + '-USD'];
      if (m) perp.dydx[sym] = { at: now(), fundingH: num(m.nextFundingRate), oiUsd: num(m.openInterest) != null && num(m.oraclePrice) != null ? num(m.openInterest) * num(m.oraclePrice) : null };
    }
  }
  /* Long or short through time, for the balls along a chart's price (owner, 2026-12-11: "Have the Liquidity balls also show on
     the chart line as well"). OKX's answer already carries its earlier readings (5 minutes apart for two days, an hour apart
     for a month, a day apart for half a year); its open interest comes the same way. So a ball at a moment is that moment's
     own reading, and all of it is one venue's. Held in memory; the hour and day readings are asked for only by a chart. */
  const LEAN = { '5m': { okx: '5m', ms: 5 * MIN, fresh: 5 * MIN }, '1h': { okx: '1H', ms: HOUR, fresh: 20 * MIN }, '1d': { okx: '1D', ms: 24 * HOUR, fresh: 2 * HOUR } };
  const lean = {}, leanAt = {}, leanBusy = {};   // "SYM:per" → { rows: [[at, percent of accounts long, open interest in dollars or null]], oi: Map }
  async function readLean(per) {
    const L = LEAN[per], RUBIK = 'https://www.okx.com/api/v5/rubik/stat/contracts/';
    leanAt[per] = now();
    for (const sym of SYMS) {
      const key = sym + ':' + per, list = (r) => (r.ok && r.data && Array.isArray(r.data.data) ? r.data.data : []).filter((x) => Array.isArray(x) && Number(x[0]) > 0 && num(x[1]) > 0);
      const ratio = list(await fetchJson(RUBIK + 'long-short-account-ratio?ccy=' + sym + '&period=' + L.okx));
      if (per === '5m' && ratio.length) { const top = ratio.reduce((a, b) => (Number(b[0]) > Number(a[0]) ? b : a)); perp.ls[sym] = { at: Number(top[0]), ratio: num(top[1]) }; }
      const open = list(await fetchJson(RUBIK + 'open-interest-volume?ccy=' + sym + '&period=' + L.okx));
      const was = lean[key], oi = open.length ? new Map(open.map((x) => [Number(x[0]), Math.round(num(x[1]))])) : was ? was.oi : new Map();
      if (!ratio.length) continue;   // what was read before is still what it was then
      const rows = ratio.map((x) => [Number(x[0]), Math.round((num(x[1]) / (1 + num(x[1]))) * 1e4) / 100, oi.get(Number(x[0])) || null]).sort((a, b) => a[0] - b[0]);
      lean[key] = { rows, oi };
    }
  }
  const pollLongShort = () => readLean('5m');
  // a chart is asking: read again if what is held is old, one read at a time, and only where the collector runs
  function wantLean(per) {
    if (!started || leanBusy[per] || now() - (leanAt[per] || 0) < LEAN[per].fresh) return;
    leanBusy[per] = true; readLean(per).catch((e) => log('liquidity long-short: ' + (e && e.message))).then(() => { leanBusy[per] = false; });
  }
  function leanOf(sym, per, since) {
    const rows = (lean[sym + ':' + per] || { rows: [] }).rows;
    // what a ball's area is set against: the largest of the three coins' newest open interest, as on the Liquidity tab
    const tops = SYMS.map((s) => { const L = lean[s + ':' + per], got = L && L.rows.filter((r) => r[2]); return got && got.length ? got[got.length - 1][2] : 0; });
    return { sym, per, every: LEAN[per].ms, venue: 'OKX', rows: rows.filter((r) => r[0] > since), most: Math.max(...tops) || null, at: now(), collecting: started,
      note: 'Percent of OKX accounts holding a position that are net long, and the dollars in open positions on OKX. One venue. Not advice.' };
  }

  /* ----- the schedule: quick while someone watches, slow when nobody does ----- */
  let colAt = 0;   // when the last column was saved by the timer
  function start() {
    if (started) return; started = true;
    const loop = (fn, delay, name) => { let stop = false; const run = async () => { if (stop) return; try { await fn(); } catch (e) { log('liquidity ' + name + ': ' + (e && e.message)); } const t = setTimeout(run, delay()); if (t.unref) t.unref(); timers.push(t); }; const t0 = setTimeout(run, 2000 + Math.random() * 3000); if (t0.unref) t0.unref(); timers.push(t0); return () => { stop = true; }; };
    loop(pollMarks, () => (fast() ? 5000 : 30000), 'marks');
    // one venue-and-market a step: all of them once a minute while watched, once in five minutes when not
    loop(async () => { const [v, sym] = PAIRS[pairIdx++ % PAIRS.length]; await pollPair(v, sym); }, () => (watching() ? MIN : 5 * MIN) / PAIRS.length, 'books');
    /* a column a minute while someone is watching, one in five minutes when not. The clock is checked every ten seconds, so the
       first column is drawn as soon as a third of the venues have answered and a map that has just been opened is not left
       waiting out an idle five minutes (seen on the first real run, 2026-12-08: an empty map for five minutes) */
    loop(async () => {
      const t = now(), every = watching() ? MIN : 5 * MIN;
      const first = !colAt && SYMS.some((sym) => VENUES.filter((v) => { const b = books.get(v.id + ':' + sym); return b && !b.why; }).length >= Math.ceil(VENUES.length / 3));
      if (first || (colAt && t - colAt >= every - 2000)) { saveColumns(); colAt = t; }
    }, () => 10000, 'columns');
    loop(pollPerps, () => (watching() ? 2 * MIN : 10 * MIN), 'perps');
    loop(pollLongShort, () => (watching() ? 5 * MIN : 20 * MIN), 'long-short');
  }
  function stop() { for (const t of timers) clearTimeout(t); timers = []; started = false; }

  /* ----- what the pages read ----- */
  const lastDepthStmt = db.prepare('SELECT at, depth FROM liq_cols WHERE sym = ? ORDER BY at DESC LIMIT 1');
  // `every` minutes: the newest column in each stretch of that many minutes, so a long window still fits in one answer
  const colsStmt = db.prepare('SELECT at, mid, step, lo, venues, bids, asks, wlo, wbids, wasks, wn FROM liq_cols WHERE sym = ?1 AND at > ?2 AND at IN (SELECT MAX(at) FROM liq_cols WHERE sym = ?1 AND at > ?2 GROUP BY at / CAST(?3 AS INTEGER)) ORDER BY at DESC LIMIT ?4');   // CAST: a bound number is a real, and a real would divide into one group a column
  const firstStmt = db.prepare('SELECT MIN(at) a FROM liq_cols WHERE sym = ?');
  function stats24(sym) {
    const t = now(), r = db.prepare('SELECT MIN(mid) lo, MAX(mid) hi, MIN(at) a, COUNT(*) n FROM liq_cols WHERE sym = ? AND at > ?').get(sym, t - 24 * HOUR);
    const first = r && r.n ? db.prepare('SELECT mid, at FROM liq_cols WHERE sym = ? AND at > ? ORDER BY at LIMIT 1').get(sym, t - 24 * HOUR) : null;
    const m = mark(sym), full = first && t - first.at >= 23 * HOUR;
    // a 24-hour change needs 24 hours of our own readings: until then it is unknown, and says how far back it does go
    return { high: r && r.n ? r.hi : null, low: r && r.n ? r.lo : null, sinceMs: first ? t - first.at : null, changePct: full && m ? (m.price / first.mid - 1) * 100 : null, changeWhy: full ? null : 'not 24 hours of readings yet' };
  }
  function perpsOf(sym) {
    const t = now(), ok = (x, ms) => x && t - x.at <= ms, out = { funding: [], openInterest: [], longShort: null };
    const hl = perp.hl[sym], ox = perp.okx[sym], dy = perp.dydx[sym], db0 = books.get('deribit:' + sym);
    if (ok(hl, 30 * MIN)) { if (hl.fundingH != null) out.funding.push({ venue: 'Hyperliquid', ratePct8h: hl.fundingH * 8 * 100 }); if (hl.oiUsd != null) out.openInterest.push({ venue: 'Hyperliquid', usd: hl.oiUsd }); }
    if (ok(ox, 30 * MIN)) { if (ox.funding8h != null) out.funding.push({ venue: 'OKX', ratePct8h: ox.funding8h * 100 }); if (ox.oiUsd != null) out.openInterest.push({ venue: 'OKX', usd: ox.oiUsd }); }
    if (ok(dy, 30 * MIN)) { if (dy.fundingH != null) out.funding.push({ venue: 'dYdX', ratePct8h: dy.fundingH * 8 * 100 }); if (dy.oiUsd != null) out.openInterest.push({ venue: 'dYdX', usd: dy.oiUsd }); }
    if (db0 && !db0.why && db0.extra && t - db0.at <= 30 * MIN) { if (db0.extra.funding8h != null) out.funding.push({ venue: 'Deribit', ratePct8h: db0.extra.funding8h * 100 }); if (db0.extra.oiUsd != null) out.openInterest.push({ venue: 'Deribit', usd: db0.extra.oiUsd }); }
    if (ok(perp.ls[sym], HOUR)) out.longShort = { venue: 'OKX', ratio: perp.ls[sym].ratio, at: perp.ls[sym].at, what: 'accounts net long for each account net short, on OKX only' };
    out.fundingMedianPct8h = median(out.funding.map((f) => f.ratePct8h));
    out.openInterestUsd = out.openInterest.length ? out.openInterest.reduce((s, o) => s + o.usd, 0) : null;
    return out;
  }
  function venuesOf(sym) {
    const t = now();
    return VENUES.map((v) => { const b = books.get(v.id + ':' + sym); return { id: v.id, name: v.name, kind: v.kind, ok: !!(b && !b.why && t - b.at <= BOOK_FRESH_MS), ageSec: b ? Math.round((t - b.at) / 1000) : null, why: !b ? 'not read yet' : b.why || (t - b.at > BOOK_FRESH_MS ? 'its last reading is too old' : null) }; });
  }
  function markets() {
    return SYMS.map((sym) => { const m = mark(sym), s = stats24(sym), p = perpsOf(sym); return { sym, name: NAMES[sym], mark: m ? m.price : null, markAt: m ? m.at : null, fresh: !!(m && m.fresh), changePct: s.changePct, changeWhy: s.changeWhy, high: s.high, low: s.low, fundingPct8h: p.fundingMedianPct8h, openInterestUsd: p.openInterestUsd, openInterestVenues: p.openInterest.map((o) => o.venue),
      // the one public long/short reading (OKX: accounts net long for each account net short), also as the share of those accounts that are long. Null until read, never a guess
      longShort: p.longShort ? { venue: p.longShort.venue, ratio: p.longShort.ratio, longPct: (p.longShort.ratio / (1 + p.longShort.ratio)) * 100, at: p.longShort.at } : null }; });
  }
  function view(sym, since, limit, every) {
    const ev = Math.min(60, Math.max(1, Math.floor(Number(every) || 1)));
    const rows = colsStmt.all(sym, since || 0, ev * MIN, Math.min(720, Math.max(1, limit || 360))).reverse();
    const b64 = (x) => (x ? Buffer.from(x).toString('base64') : null), f0 = firstStmt.get(sym);
    // the depth is the newest column's whatever `since` asks for: a poll that brings no new column still shows what is resting
    const last = lastDepthStmt.get(sym) || null, m = mark(sym);
    let depth = null;
    if (last && last.depth) { try { depth = Object.assign({ at: last.at }, JSON.parse(last.depth)); } catch { depth = null; } }
    return { sym, name: NAMES[sym], rows: ROWS, half: HALF, scale: 'byte = round(log10(1 + dollars) × 30): each level is within about 4% of what was read', mark: m ? m.price : null, markAt: m ? m.at : null, fresh: !!(m && m.fresh),
      // a column: [at, mid, step, lo, venues, bids, asks, wlo, wide bids, wide asks, venues reaching past the fine levels]; the last four are null in a column saved before the wide band
      cols: rows.map((r) => [r.at, r.mid, r.step, r.lo, r.venues, b64(r.bids), b64(r.asks), r.wbids ? r.wlo : null, b64(r.wbids), b64(r.wasks), r.wbids ? r.wn : null]),
      wide: WIDE, wrows: WROWS, every: ev, first: f0 && f0.a ? f0.a : null,
      depth, stats: stats24(sym), perps: perpsOf(sym), venues: venuesOf(sym), refused: REFUSED, collecting: started,
      note: 'Resting orders on public order books: dollars waiting to buy (bids) and to sell (asks) at each price. Orders can be pulled at any moment, hidden orders are not shown, and a venue that refuses this server is left out and named. A venue counts only as far as its public book goes, so far from the price fewer venues are in the sum. Not advice.' };
  }
  function api(req, res, p, url, send, bad) {
    if (req.method !== 'GET') return bad(res, 'not found', 404);
    // the figures beside the live chart read this one: it is not "someone is watching the map", so it does not quicken the book reads
    if (p === '/api/liquidity/markets') return send(res, 200, { markets: markets(), at: now(), collecting: started });
    if (p === '/api/liquidity/lean') {
      const sym = String(url.searchParams.get('sym') || 'ETH').toUpperCase(), per = String(url.searchParams.get('per') || '5m');
      if (!SYMS.includes(sym)) return bad(res, 'unknown market: one of ' + SYMS.join(', '), 400);
      if (!Object.hasOwn(LEAN, per)) return bad(res, 'unknown width: one of ' + Object.keys(LEAN).join(', '), 400);
      wantLean(per);
      return send(res, 200, leanOf(sym, per, Number(url.searchParams.get('since')) || 0));
    }
    if (p === '/api/liquidity/book') {
      const sym = String(url.searchParams.get('sym') || 'BTC').toUpperCase();
      if (!SYMS.includes(sym)) return bad(res, 'unknown market: one of ' + SYMS.join(', '), 400);
      touch();
      return send(res, 200, view(sym, Number(url.searchParams.get('since')) || 0, Number(url.searchParams.get('limit')) || 360, Number(url.searchParams.get('every')) || 1));
    }
    return bad(res, 'not found', 404);
  }
  return { api, start, stop, mark, markSince, markets, view, touch, setHold: (fn) => { holdOpen = fn; }, _books: books, _ticks: ticks, _settleMarks: settleMarks, _saveColumns: saveColumns, _pollPair: pollPair, _pollMarks: pollMarks, _pollPerps: pollPerps, _pollLongShort: pollLongShort, _readLean: readLean, leanOf };
}

module.exports = { createLiquidity, VENUES, REFUSED, SYMS, NAMES, HALF, ROWS, WIDE, WHALF, WROWS, niceStep, enc, dec, readBook, column, depthOf, median, MARK_FRESH_MS };
