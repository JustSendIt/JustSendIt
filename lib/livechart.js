/* ===== The live chart's collector: public trades on three venues, as they print =====
   Owner, 2026-12-09: "…take everything on the market data page and make it the best UI/UX trading dashboard … with the chart of
   ETH as the main view … the best place for people to watch the fastest charts on the internet."

   Market Data's main chart. One socket a venue, to its public trade channel, with no key and under the site's own name:
     Coinbase (spot)       wss://ws-feed.exchange.coinbase.com   channel "matches"
     Kraken (spot)         wss://ws.kraken.com/v2                channel "trade"
     Hyperliquid (perps)   wss://api.hyperliquid.xyz/ws          subscription "trades"
   These are three of the venues the Liquidity Map already reads. A trade is a price, a size and a time: nothing else is kept
   (Hyperliquid names the two wallets of a trade; they are dropped as the message is read and never stored or sent on).

   What it gives the page:
     - the trades of one venue and one market, sent on as they arrive (a server-sent stream, flushed every 50 ms), and
     - candles: 1s and 5s from the trades this server has heard itself (an hour of them, only since its sockets opened), and
       1m to 1d from the venue's own public candle endpoint, which the page then keeps up to date from the stream.
   A chart is one venue's own trades and that venue's own candles: nothing is blended, so a candle is a real candle.

   The sockets are open only while someone is watching (and two minutes after), and only where the collectors run. Nothing is
   written to the database. A venue that hangs up is tried again, slower each time; one that is down says so.
   Unknown is null, never 0. Not advice. */
'use strict';

const SEC = 1000, MIN = 60 * SEC;
const SYMS = ['BTC', 'ETH', 'SOL'];
const NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana' };
const TFS = ['1s', '5s', '1m', '5m', '15m', '1h', '1d'];
const TF_MS = { '1s': SEC, '5s': 5 * SEC, '1m': MIN, '5m': 5 * MIN, '15m': 15 * MIN, '1h': 60 * MIN, '1d': 1440 * MIN };
const OWN = new Set(['1s', '5s']);         // built here from the trades heard; the rest are the venue's own candles
const RING = 3600;                         // seconds of 1s candles kept a venue and market: an hour
const FLUSH_MS = 50;                       // trades are sent on at most this late
const IDLE_MS = 2 * MIN;                   // the sockets close this long after the last watcher
const QUIET_MS = 45 * SEC;                 // a socket that has said nothing for this long is hung up and tried again
const MAX_STREAMS = 300, MAX_PER_IP = 6;   // open streams in all, and from one address
const STREAM_MS = 30 * MIN;                // a stream is closed after this long; the page opens another
const HIST_MAX = 720;
const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : null; };

/* a venue: where its socket is, what to say on it, how to read a message (→ [[sym, price, size, atMs], …]) and its candles */
const VENUES = [
  { id: 'coinbase', name: 'Coinbase', kind: 'spot', url: 'wss://ws-feed.exchange.coinbase.com',
    subs: () => [{ type: 'subscribe', product_ids: SYMS.map((s) => s + '-USD'), channels: ['matches'] }],
    read(m) {
      if (!m || (m.type !== 'match' && m.type !== 'last_match')) return [];
      return [[String(m.product_id || '').split('-')[0], num(m.price), num(m.size), Date.parse(m.time)]];
    },
    gran: { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 },
    // a time range is named, ending at the candle being made now: without one Coinbase answers from a five-minute cache (seen
    // 2026-12-09: the newest candle four minutes old), and with one it sends at most 300 candles
    histUrl: (sym, tf, nowMs) => { const g = VENUES[0].gran[tf], end = Math.floor(nowMs / 1000 / g) * g; return 'https://api.exchange.coinbase.com/products/' + sym + '-USD/candles?granularity=' + g + '&start=' + new Date((end - 299 * g) * 1000).toISOString() + '&end=' + new Date(end * 1000).toISOString(); },
    // [[time s, low, high, open, close, volume], …], newest first
    hist: (j) => (Array.isArray(j) ? j : []).map((r) => [num(r[0]) * 1000, num(r[3]), num(r[2]), num(r[1]), num(r[4]), num(r[5])]) },
  { id: 'kraken', name: 'Kraken', kind: 'spot', url: 'wss://ws.kraken.com/v2', ping: { method: 'ping' },
    subs: () => [{ method: 'subscribe', params: { channel: 'trade', symbol: SYMS.map((s) => s + '/USD'), snapshot: false } }],
    read(m) {
      if (!m || m.channel !== 'trade' || !Array.isArray(m.data)) return [];
      return m.data.map((t) => [String(t.symbol || '').split('/')[0], num(t.price), num(t.qty), Date.parse(t.timestamp)]);
    },
    pair: { BTC: 'XBTUSD', ETH: 'ETHUSD', SOL: 'SOLUSD' }, gran: { '1m': 1, '5m': 5, '15m': 15, '1h': 60, '1d': 1440 },
    histUrl: (sym, tf) => 'https://api.kraken.com/0/public/OHLC?pair=' + VENUES[1].pair[sym] + '&interval=' + VENUES[1].gran[tf],
    // { result: { <pair>: [[time s, open, high, low, close, vwap, volume, count], …], last } }, oldest first
    hist: (j) => { const r = j && j.result, k = r && Object.keys(r).find((x) => x !== 'last'); return (k && Array.isArray(r[k]) ? r[k] : []).map((c) => [num(c[0]) * 1000, num(c[1]), num(c[2]), num(c[3]), num(c[4]), num(c[6])]); } },
  { id: 'hyperliquid', name: 'Hyperliquid', kind: 'perp', url: 'wss://api.hyperliquid.xyz/ws', ping: { method: 'ping' },
    subs: () => SYMS.map((c) => ({ method: 'subscribe', subscription: { type: 'trades', coin: c } })),
    read(m) {   // only the coin, the price, the size and the time are read: the trade's two wallets ("users") are left behind here
      if (!m || m.channel !== 'trades' || !Array.isArray(m.data)) return [];
      return m.data.map((t) => [String(t.coin || ''), num(t.px), num(t.sz), num(t.time)]);
    },
    histUrl: () => 'https://api.hyperliquid.xyz/info',
    histBody: (sym, tf, nowMs) => ({ type: 'candleSnapshot', req: { coin: sym, interval: tf, startTime: nowMs - HIST_MAX * TF_MS[tf], endTime: nowMs } }),
    // [{ t ms, o, h, l, c, v }, …], oldest first
    hist: (j) => (Array.isArray(j) ? j : []).map((c) => [num(c.t), num(c.o), num(c.h), num(c.l), num(c.c), num(c.v)]) },
];
const VENUE = Object.fromEntries(VENUES.map((v) => [v.id, v]));

/* the venue's candles brought up to now with the trades heard here since: the candle being made takes the later close, the
   wider range and the larger size; candles after it are the ones heard here. A settled candle is the venue's own, untouched. */
function bringUp(cs, ring, ms) {
  if (!cs.length || !ring.length) return cs;
  const out = cs.map((c) => c.slice()), last = out[out.length - 1];
  for (const c of widen(ring.filter((r) => r[0] >= last[0]), ms)) {
    const end = out[out.length - 1];
    if (c[0] === end[0]) { if (c[2] > end[2]) end[2] = c[2]; if (c[3] < end[3]) end[3] = c[3]; end[4] = c[4]; if (c[5] > end[5]) end[5] = c[5]; }
    else if (c[0] > end[0]) out.push(c);
  }
  return out;
}
/* candles of a wider width from narrower ones (5s from 1s): [t, o, h, l, c, v], oldest first */
function widen(cs, ms) {
  const out = [];
  for (const c of cs) {
    const t = Math.floor(c[0] / ms) * ms, last = out[out.length - 1];
    if (last && last[0] === t) { if (c[2] > last[2]) last[2] = c[2]; if (c[3] < last[3]) last[3] = c[3]; last[4] = c[4]; last[5] += c[5]; }
    else out.push([t, c[1], c[2], c[3], c[4], c[5]]);
  }
  return out;
}
/* a venue's candle answer, made safe: whole rows only, none from the future, oldest first, one a time, the newest HIST_MAX */
function tidy(rows, nowMs) {
  const ok = rows.filter((c) => c.length === 6 && c.every((x) => x != null) && c[0] > 0 && !(c[0] > nowMs) && c[1] > 0 && c[2] >= c[3] && c[3] > 0 && c[4] > 0 && c[5] >= 0);
  ok.sort((a, b) => a[0] - b[0]);
  const out = []; for (const c of ok) { if (out.length && out[out.length - 1][0] === c[0]) out[out.length - 1] = c; else out.push(c); }
  return out.slice(-HIST_MAX);
}

function createLiveChart(deps) {
  const { now, fetchJson, send, bad } = deps, log = deps.log || (() => {});
  const WS = deps.WebSocket || globalThis.WebSocket;
  const rateLimit = deps.rateLimit || (() => true), clientIp = deps.clientIp || (() => '');
  const secHeaders = deps.secHeaders || {};
  let on = false, watchUntil = 0, idleT = null;
  const feeds = new Map();    // venue id → { ws, up, why, at (last message), tries, retryT, pingT, since }
  const rings = new Map();    // "venue:SYM" → [[t, o, h, l, c, v], …] 1s candles, oldest first
  const lasts = new Map();    // "venue:SYM" → { price, at }
  const heard = new Map();    // "venue:SYM" → trades heard since the socket opened
  const streams = new Set();  // { res, key, ip, buf, since }
  const hist = new Map();     // "venue:SYM:tf" → { at, candles } or { at, why }
  const histBusy = new Map();
  let flushT = null, beatT = null;

  /* ----- a trade heard: into the venue's 1s candles, and on to whoever is watching that venue and market ----- */
  function take(vid, sym, price, size, at) {
    if (!SYMS.includes(sym) || !(price > 0) || !(size >= 0)) return;
    const t = now(), key = vid + ':' + sym;
    if (!(at > 0) || at > t) at = t;            // a venue's clock ahead of ours is not the future
    if (at < t - 5 * MIN) return;               // a replay of old trades (a socket that reconnects) is not what is printing now
    lasts.set(key, { price, at });
    heard.set(key, (heard.get(key) || 0) + 1);
    let ring = rings.get(key); if (!ring) rings.set(key, (ring = []));
    const s = Math.floor(at / SEC) * SEC, last = ring[ring.length - 1];
    if (last && last[0] === s) { if (price > last[2]) last[2] = price; if (price < last[3]) last[3] = price; last[4] = price; last[5] += size; }
    else if (!last || s > last[0]) { ring.push([s, price, price, price, price, size]); if (ring.length > RING) ring.splice(0, ring.length - RING); }
    else { const c = ring.find((x) => x[0] === s); if (c) { if (price > c[2]) c[2] = price; if (price < c[3]) c[3] = price; c[5] += size; } }   // a trade a second late: its candle's range and size, not its close
    for (const st of streams) if (st.key === key) st.buf.push([at, price, size]);
  }
  function flush() {
    for (const st of streams) {
      if (!st.buf.length) continue;
      const out = st.buf.length > 400 ? st.buf.slice(-400) : st.buf; st.buf = [];
      try { st.res.write('data: ' + JSON.stringify({ t: out }) + '\n\n'); } catch { drop(st); }
    }
  }
  // once a second: every venue's last price for the market being watched, and whether its socket is up
  function beat() {
    const t = now();
    for (const [id, f] of feeds) if (f.up && t - f.at > QUIET_MS) { f.why = 'went quiet'; hang(id); }   // first, so this second's beat already says it is down
    for (const st of streams) {
      if (t - st.since > STREAM_MS) { try { st.res.write('event: bye\ndata: {}\n\n'); st.res.end(); } catch {} drop(st); continue; }
      const sym = st.key.split(':')[1], v = {};
      for (const ve of VENUES) { const l = lasts.get(ve.id + ':' + sym), f = feeds.get(ve.id); v[ve.id] = [l && t - l.at < 5 * MIN ? l.price : null, l ? l.at : null, !!(f && f.up)]; }
      try { st.res.write('data: ' + JSON.stringify({ v, at: t }) + '\n\n'); } catch { drop(st); }
    }
    if (!streams.size && t > watchUntil) stop();
  }
  function drop(st) { if (streams.delete(st)) { watchUntil = now() + IDLE_MS; try { st.res.end(); } catch {} } }

  /* ----- the sockets ----- */
  function hang(id) {   // close a socket and try again later (while anyone is watching)
    const f = feeds.get(id); if (!f) return;
    clearInterval(f.pingT); f.pingT = null; f.up = false;
    const ws = f.ws; f.ws = null;
    if (ws) { try { ws.close(); } catch {} }
    if (!on || f.retryT) return;
    const wait = Math.min(30 * SEC, SEC * Math.pow(2, Math.min(5, f.tries++)));
    f.retryT = setTimeout(() => { f.retryT = null; if (on) open(VENUE[id]); }, wait); if (f.retryT.unref) f.retryT.unref();
  }
  function open(v) {
    let f = feeds.get(v.id); if (!f) feeds.set(v.id, (f = { ws: null, up: false, why: null, at: 0, tries: 0, retryT: null, pingT: null, since: null }));
    if (f.ws || !WS) { if (!WS) f.why = 'this server has no WebSocket client'; return; }
    let ws;
    // the socket carries the identity this collector was given (the site's own: tests/honestua.mjs holds every library to that)
    try { ws = new WS(v.url, { headers: { 'User-Agent': String(deps.userAgent) } }); } catch (e) { f.why = 'could not connect'; hang(v.id); return; }
    f.ws = ws;
    ws.addEventListener('open', () => {
      if (f.ws !== ws) return;
      f.up = true; f.why = null; f.at = now(); f.since = now(); f.tries = 0;
      try { for (const s of v.subs()) ws.send(JSON.stringify(s)); } catch {}
      if (v.ping) { f.pingT = setInterval(() => { try { ws.send(JSON.stringify(v.ping)); } catch {} }, 25 * SEC); if (f.pingT.unref) f.pingT.unref(); }
    });
    ws.addEventListener('message', (e) => {
      if (f.ws !== ws) return;
      f.at = now();
      if (typeof e.data !== 'string' || e.data.length > 2e5) return;
      let m = null; try { m = JSON.parse(e.data); } catch { return; }
      let ts = []; try { ts = v.read(m) || []; } catch {}
      for (const t of ts) take(v.id, t[0], t[1], t[2], t[3]);
    });
    const gone = (why) => () => { if (f.ws !== ws) return; if (!f.why || f.up) f.why = why; f.ws = null; hang(v.id); };
    ws.addEventListener('close', gone('hung up'));
    ws.addEventListener('error', gone('could not connect'));
  }
  function start() {
    if (on || !deps.enabled()) return;
    on = true;
    for (const v of VENUES) open(v);
    flushT = setInterval(flush, FLUSH_MS); if (flushT.unref) flushT.unref();
    beatT = setInterval(beat, SEC); if (beatT.unref) beatT.unref();
  }
  function stop() {
    if (!on) return; on = false;
    clearInterval(flushT); clearInterval(beatT); flushT = beatT = null;
    for (const [id, f] of feeds) { clearTimeout(f.retryT); f.retryT = null; clearInterval(f.pingT); f.pingT = null; f.up = false; const ws = f.ws; f.ws = null; if (ws) { try { ws.close(); } catch {} } }
    for (const st of [...streams]) drop(st);
  }
  const touch = () => { watchUntil = now() + IDLE_MS; start(); };

  /* ----- candles ----- */
  async function venueCandles(v, sym, tf) {
    const key = v.id + ':' + sym + ':' + tf, t = now(), have = hist.get(key);
    const keep = have && have.candles ? Math.min(60 * SEC, Math.max(20 * SEC, TF_MS[tf] / 3)) : 10 * SEC;   // a failure is asked again sooner
    if (have && t - have.at < keep) return have;
    if (histBusy.has(key)) return histBusy.get(key);
    const p = (async () => {
      const r = await fetchJson(v.histUrl(sym, tf, t), v.histBody ? { body: v.histBody(sym, tf, t), maxBytes: 4e6 } : { maxBytes: 4e6 });
      let out;
      if (!r.ok) out = { at: now(), why: r.reason || 'unreachable' };
      else { let cs = []; try { cs = tidy(v.hist(r.data), now()); } catch {} out = cs.length ? { at: now(), candles: cs } : { at: now(), why: 'the venue sent no candles' }; }
      hist.set(key, out); histBusy.delete(key);
      return out;
    })();
    histBusy.set(key, p);
    return p;
  }
  async function candles(vid, sym, tf) {
    const v = VENUE[vid], t = now(), f = feeds.get(vid), base = { sym, venue: vid, venueName: v.name, kind: v.kind, tf, unit: sym, at: t, collecting: deps.enabled(), up: !!(f && f.up) };
    if (!deps.enabled()) return Object.assign(base, { candles: [], own: OWN.has(tf), why: 'The collectors are off on this server, so there is no live chart.' });
    if (OWN.has(tf)) {
      const ring = rings.get(vid + ':' + sym) || [], cs = tf === '1s' ? ring.slice(-900) : widen(ring, TF_MS[tf]).slice(-HIST_MAX);
      // these exist only since this server's socket to the venue opened: the answer says when that was
      return Object.assign(base, { candles: cs.map((c) => c.slice()), own: true, since: f && f.since ? f.since : null, why: cs.length ? null : f && f.up ? 'No trade heard yet on this venue.' : (f && f.why ? 'The venue’s feed is down: ' + f.why + '.' : 'Opening the venue’s feed.') });
    }
    const h = await venueCandles(v, sym, tf);
    return Object.assign(base, { candles: h.candles ? bringUp(h.candles, rings.get(vid + ':' + sym) || [], TF_MS[tf]).slice(-HIST_MAX) : [], own: false, source: v.name + '’s public candles', why: h.candles ? null : 'The venue’s candles could not be read: ' + h.why + '.' });
  }
  function markets() {
    const t = now();
    return {
      markets: SYMS.map((s) => ({ sym: s, name: NAMES[s] })), tfs: TFS, at: t, collecting: deps.enabled(), watching: streams.size,
      venues: VENUES.map((v) => { const f = feeds.get(v.id), last = {}; for (const s of SYMS) { const l = lasts.get(v.id + ':' + s); last[s] = l && t - l.at < 5 * MIN ? { price: l.price, at: l.at } : null; } return { id: v.id, name: v.name, kind: v.kind, up: !!(f && f.up), why: f && !f.up ? f.why : null, last }; }),
      note: 'Public trades on each venue, sent on as they print. One venue’s chart is that venue’s own trades and candles; nothing is blended. A feed can lag or drop, and says so. Not advice.',
    };
  }

  /* ----- the routes ----- */
  function stream(req, res, vid, sym) {
    const ip = clientIp(req);
    if (!deps.enabled()) return bad(res, 'the collectors are off on this server', 503);
    if (streams.size >= MAX_STREAMS) return bad(res, 'too many live charts are open right now — try again in a moment', 503);
    let mine = 0; for (const s of streams) if (s.ip === ip) mine++;
    if (mine >= MAX_PER_IP) return bad(res, 'too many live charts open from this address — close one', 429);
    touch();
    res.writeHead(200, Object.assign({}, secHeaders, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', 'X-Robots-Tag': 'noindex', Connection: 'keep-alive' }));
    const st = { res, key: vid + ':' + sym, ip, buf: [], since: now() };
    streams.add(st);
    try { res.write('retry: 2000\n\n'); } catch {}
    const end = () => drop(st);
    req.on('close', end); res.on('close', end); res.on('error', end);
  }
  function api(req, res, p, url) {
    if (req.method !== 'GET') return bad(res, 'not found', 404);
    if (p === '/api/live/markets') return send(res, 200, markets());   // a look at the feeds is not a watcher: it opens no socket
    const sym = String(url.searchParams.get('sym') || 'ETH').toUpperCase(), vid = String(url.searchParams.get('venue') || 'coinbase').toLowerCase();
    if (!SYMS.includes(sym)) return bad(res, 'unknown market: one of ' + SYMS.join(', '), 400);
    if (!VENUE[vid]) return bad(res, 'unknown venue: one of ' + VENUES.map((v) => v.id).join(', '), 400);
    if (p === '/api/live/stream') return stream(req, res, vid, sym);
    if (p === '/api/live/candles') {
      const tf = String(url.searchParams.get('tf') || '1m');
      if (!TFS.includes(tf)) return bad(res, 'unknown width: one of ' + TFS.join(', '), 400);
      if (!rateLimit('live:' + clientIp(req), 90, MIN)) return bad(res, 'too many chart reads — slow down', 429);
      if (deps.enabled()) touch();
      return candles(vid, sym, tf).then((j) => send(res, 200, j), () => bad(res, 'the chart could not be read', 502));
    }
    return bad(res, 'not found', 404);
  }
  return { api, start, stop, touch, markets, candles, _take: take, _flush: flush, _beat: beat, _feeds: feeds, _streams: streams, _rings: rings, _lasts: lasts, _hist: hist, isOn: () => on };
}

module.exports = { createLiveChart, VENUES, SYMS, NAMES, TFS, TF_MS, RING, FLUSH_MS, MAX_STREAMS, MAX_PER_IP, widen, tidy, bringUp };
