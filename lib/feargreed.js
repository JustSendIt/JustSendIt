/* ===== The Send Fear & Greed Index: this site's own reading of the market's mood, 0 to 100 =====
   Owner, 2026-12-09: "Create a greed fear index on the market data page."

   One number from 0 (extreme fear) to 100 (extreme greed), worked out here from six things this site already reads. It is this
   site's own index: it is not the Alternative.me Crypto Fear & Greed Index or CNN's, and it will not match them.

     part          weight  what is read                                                   0 … 50 … 100
     momentum        25    the coin's price now against the average of its last 30 closes 20% under … level … 20% over
     volatility      20    its 7-day against its 90-day realised volatility (daily)       twice as wild … the same … still
     breadth         20    the share of CoinGecko's 100 largest coins up over 24 hours    none … half … all
     funding         15    the median perpetual funding rate, per 8 hours                 −0.03% … 0 … +0.03%
     positioning     10    OKX's long/short account ratio, as the share of accounts long  30% … 50% … 70%
     order books     10    the buy side's share of dollars resting within 2% of the price 35% … 50% … 65%

   Each part is a straight line between its two ends, held at 0 and 100. The index is the parts that could be read, weighted,
   and it is given only when at least three parts holding at least half the weight could be: otherwise it is null with the
   reason, never a guess. A part that could not be read is listed with why, and never counted as 50.

   "ALL" is the market: Bitcoin's momentum and volatility, the breadth of the 100, and funding, positioning (Bitcoin's, the
   only ratio of the three with the accounts to mean much) and order books across BTC, ETH and SOL. A coin's own index uses
   that coin's parts, with the same breadth.

   The thresholds are this site's choices, written here and in the docs, and they are not a forecast of anything.
   One reading an hour is kept (fg_hist): for good with deps.keepAll (the server's MARKET_KEEP_ALL), else for 90 days. The
   answer carries the last 90 days either way. Entertainment only. Not advice, and never a reason to buy or sell. */
'use strict';

const HOUR = 3600e3, DAY = 24 * HOUR;
const SYMS = ['ALL', 'BTC', 'ETH', 'SOL'];
const KEEP_MS = 90 * DAY;
const PARTS = [
  { key: 'momentum', name: 'Momentum', weight: 25, what: 'The price now (the daily candle being made) against the average of the 30 daily closes before it.', ends: '20% under the average is 0, level is 50, 20% over is 100' },
  { key: 'volatility', name: 'Volatility', weight: 20, what: 'The last 7 days’ realised volatility against the last 90 days’, from daily closes.', ends: 'twice as wild as usual is 0, the same is 50, perfectly still is 100' },
  { key: 'breadth', name: 'Breadth', weight: 20, what: 'The share of CoinGecko’s 100 largest coins that went up over 24 hours.', ends: 'none up is 0, half is 50, all up is 100' },
  { key: 'funding', name: 'Funding', weight: 15, what: 'The median perpetual funding rate, per 8 hours.', ends: '−0.03% is 0, zero is 50, +0.03% is 100' },
  { key: 'positioning', name: 'Positioning', weight: 10, what: 'OKX’s long/short account ratio, as the share of accounts net long.', ends: '30% long is 0, half is 50, 70% long is 100' },
  { key: 'books', name: 'Order books', weight: 10, what: 'The buy side’s share of the dollars resting within 2% of the price.', ends: '35% is 0, half is 50, 65% is 100' },
];
const BANDS = [[25, 'Extreme fear'], [45, 'Fear'], [56, 'Neutral'], [76, 'Greed'], [101, 'Extreme greed']];
const labelOf = (s) => (s == null ? null : BANDS.find((b) => s < b[0])[1]);
const clamp = (x) => Math.max(0, Math.min(100, x));
const round1 = (x) => Math.round(x * 10) / 10;
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/* ----- the six scores: each takes what was read and gives { value, score } or { why } ----- */
// closes: daily closes, oldest first, the last one the day being made
function momentum(closes) {
  if (!closes || closes.length < 31) return { why: 'needs 31 daily closes' + (closes ? ', has ' + closes.length : '') };
  const last = closes[closes.length - 1], prev = closes.slice(-31, -1), avg = prev.reduce((a, b) => a + b, 0) / prev.length;
  if (!(avg > 0) || !(last > 0)) return { why: 'a close is missing' };
  const pct = (last / avg - 1) * 100;
  return { value: pct, score: clamp(50 + (pct / 20) * 50), reading: (pct >= 0 ? '+' : '') + pct.toFixed(1) + '% against the 30-day average' };
}
function stdev(a) { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / (a.length - 1)); }
function volatility(closes) {
  if (!closes || closes.length < 92) return { why: 'needs 92 daily closes' + (closes ? ', has ' + closes.length : '') };
  const settled = closes.slice(0, -1), rets = [];   // the day being made is left out: its close is not a close yet
  for (let i = 1; i < settled.length; i++) { if (!(settled[i] > 0) || !(settled[i - 1] > 0)) return { why: 'a close is missing' }; rets.push(Math.log(settled[i] / settled[i - 1])); }
  const v7 = stdev(rets.slice(-7)), v90 = stdev(rets.slice(-90));
  if (!(v90 > 0)) return { why: 'the 90-day volatility is zero' };
  const ratio = v7 / v90;
  return { value: ratio, score: clamp(100 - 50 * ratio), reading: ratio.toFixed(2) + '× the 90-day volatility' };
}
// counts: { up, down, flat } of the 100 largest coins (those with no 24 h change are not among them)
function breadth(counts) {
  const n = counts ? counts.up + counts.down + counts.flat : 0;
  if (!counts || n < 20) return { why: 'fewer than 20 of the 100 coins have a 24-hour change' };
  const share = (counts.up / n) * 100;
  return { value: share, score: clamp(share), reading: counts.up + ' of ' + n + ' coins up over 24 hours' };
}
// rates: funding rates in percent per 8 hours, one a market
function funding(rates) {
  const r = (rates || []).filter((x) => x != null && Number.isFinite(x));
  if (!r.length) return { why: 'no funding rate has been read' };
  const f = median(r);
  return { value: f, score: clamp(50 + (f / 0.03) * 50), reading: (f >= 0 ? '+' : '') + f.toFixed(4) + '% per 8 hours' + (r.length > 1 ? ' (median of ' + r.length + ' markets)' : '') };
}
function positioning(ratio) {
  if (!(ratio > 0)) return { why: 'OKX’s long/short ratio has not been read' };
  const share = (ratio / (1 + ratio)) * 100;
  return { value: share, score: clamp(((share - 30) / 40) * 100), reading: share.toFixed(0) + '% of OKX accounts net long' };
}
// sides: [{ bid, ask }] dollars resting within 2% of the price, one a market
function books(sides) {
  let bid = 0, ask = 0; for (const s of sides || []) { if (s && s.bid >= 0 && s.ask >= 0) { bid += s.bid; ask += s.ask; } }
  if (!(bid + ask > 0)) return { why: 'no order book has been read' };
  const share = (bid / (bid + ask)) * 100;
  return { value: share, score: clamp(((share - 35) / 30) * 100), reading: share.toFixed(0) + '% of the dollars within 2% are waiting to buy' };
}
/* the parts → the index: weighted over the parts that have a score; null unless three parts holding half the weight do */
function combine(parts) {
  const have = parts.filter((p) => p.score != null), w = have.reduce((a, p) => a + p.weight, 0), all = PARTS.reduce((a, p) => a + p.weight, 0);
  if (have.length < 3 || w < all / 2) return { score: null, label: null, weightRead: w, why: 'Only ' + have.length + ' of ' + PARTS.length + ' parts could be read (' + w + ' of ' + all + ' of the weight): the index needs three parts holding half the weight.' };
  const s = have.reduce((a, p) => a + p.score * p.weight, 0) / w;
  return { score: round1(s), label: labelOf(Math.round(s)), weightRead: w, why: null };   // the label is the whole number's, the one the page shows
}

function createFearGreed(deps) {
  const { db, now } = deps, log = deps.log || (() => {});
  db.exec('CREATE TABLE IF NOT EXISTS fg_hist (sym TEXT NOT NULL, at INTEGER NOT NULL, score REAL NOT NULL, parts TEXT NOT NULL, PRIMARY KEY (sym, at))');
  const cache = new Map();   // sym → { at, j }
  let timer = null;

  // what the collectors hold now for one market (ALL = the market): every input with when it was read, or why it is missing
  async function read(sym) {
    const t = now(), coin = sym === 'ALL' ? 'BTC' : sym, coins = sym === 'ALL' ? ['BTC', 'ETH', 'SOL'] : [sym], out = {};
    let closes = null, closesWhy = null, closesFrom = null;
    try { const d = await deps.dailyCloses(coin); if (d && d.closes && d.closes.length) { closes = d.closes; closesFrom = d.source; } else closesWhy = (d && d.why) || 'the daily candles could not be read'; } catch { closesWhy = 'the daily candles could not be read'; }
    out.momentum = closes ? momentum(closes) : { why: closesWhy };
    out.volatility = closes ? volatility(closes) : { why: closesWhy };
    if (closesFrom) { out.momentum.source = closesFrom; out.volatility.source = closesFrom; }
    let mv = null; try { mv = deps.breadth(); } catch {}
    out.breadth = mv && mv.counts ? Object.assign(breadth(mv.counts), { source: 'CoinGecko’s 100 largest coins', at: mv.at || null }) : { why: (mv && mv.why) || 'the 100 largest coins have not been read' };
    const liq = coins.map((c) => { try { return deps.liquidity(c); } catch { return null; } });
    out.funding = Object.assign(funding(liq.map((l) => (l ? l.fundingPct8h : null))), { source: 'perpetual venues the Liquidity Map reads' });
    const ls = (() => { try { return deps.liquidity(coin); } catch { return null; } })();
    out.positioning = Object.assign(positioning(ls ? ls.longShort : null), { source: 'OKX' });
    out.books = Object.assign(books(liq.map((l) => (l ? l.depth2 : null))), { source: 'the Liquidity Map’s order books' });
    return out;
  }
  async function index(symIn) {
    const sym = SYMS.includes(symIn) ? symIn : 'ALL', t = now(), c = cache.get(sym);
    if (c && t - c.at < 60e3) return c.j;
    const r = await read(sym);
    const parts = PARTS.map((p) => { const x = r[p.key] || { why: 'not read' }; return { key: p.key, name: p.name, weight: p.weight, what: p.what, ends: p.ends, score: x.score == null ? null : round1(x.score), value: x.value == null ? null : x.value, reading: x.reading || null, why: x.score == null ? x.why || 'not read' : null, source: x.source || null }; });
    const top = combine(parts);
    const hist = db.prepare('SELECT at, score FROM fg_hist WHERE sym = ? AND at > ? ORDER BY at').all(sym, t - KEEP_MS).map((h) => [h.at, h.score]);
    const j = {
      sym, at: t, score: top.score, label: top.label, why: top.why, weightRead: top.weightRead, weightAll: PARTS.reduce((a, p) => a + p.weight, 0), parts,
      bands: BANDS.map((b, i) => ({ from: i ? BANDS[i - 1][0] : 0, to: b[0] === 101 ? 100 : b[0] - 1, label: b[1] })),
      history: hist, historySince: hist.length ? hist[0][0] : null, collecting: deps.enabled(),
      note: 'This site’s own index, from six things it already reads. It is not the Alternative.me or CNN index and will not match them. The thresholds are this site’s choices and forecast nothing. Entertainment only: not advice, and never a reason to buy or sell.',
    };
    cache.set(sym, { at: t, j });
    return j;
  }
  // one reading an hour, kept 90 days; only a reading that has a score is kept (a missing hour stays missing)
  async function keep() {
    const t = now(), hour = Math.floor(t / HOUR) * HOUR;
    for (const sym of SYMS) {
      try {
        if (db.prepare('SELECT 1 FROM fg_hist WHERE sym = ? AND at = ?').get(sym, hour)) continue;
        cache.delete(sym);
        const j = await index(sym);
        if (j.score != null) db.prepare('INSERT OR IGNORE INTO fg_hist (sym, at, score, parts) VALUES (?,?,?,?)').run(sym, hour, j.score, JSON.stringify(j.parts.map((p) => [p.key, p.score])));
      } catch (e) { log('fear & greed ' + sym + ': ' + (e && e.message)); }
    }
    if (!deps.keepAll) db.prepare('DELETE FROM fg_hist WHERE at < ?').run(t - KEEP_MS);
    for (const sym of SYMS) cache.delete(sym);
  }
  function start() {
    if (timer || !deps.enabled()) return;
    const run = () => { keep().catch(() => {}); };
    const first = setTimeout(run, 90e3); if (first.unref) first.unref();   // after the collectors have had a first read
    timer = setInterval(run, 10 * 60e3); if (timer.unref) timer.unref();   // checked every ten minutes, kept once an hour
  }
  function stop() { clearInterval(timer); timer = null; }
  function api(req, res, p, url, send, bad) {
    if (req.method !== 'GET' || p !== '/api/feargreed') return bad(res, 'not found', 404);
    const sym = String(url.searchParams.get('sym') || 'ALL').toUpperCase();
    if (!SYMS.includes(sym)) return bad(res, 'unknown market: one of ' + SYMS.join(', '), 400);
    return index(sym).then((j) => send(res, 200, j), () => bad(res, 'the index could not be read', 502));
  }
  return { api, index, keep, start, stop, _cache: cache };
}

module.exports = { createFearGreed, PARTS, BANDS, SYMS, labelOf, momentum, volatility, breadth, funding, positioning, books, combine };
