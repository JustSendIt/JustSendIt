/* ===== Market Data's live chart (owner, 2026-12-09: "…the best UI/UX trading dashboard with the features accessible through side
   tabs. With the chart of ETH as the main view … the best place for people to watch the fastest charts on the internet.") =====
   The collector on its own against sockets and answers this suite makes up (nothing leaves the machine), then its real routes
   on the runner's throwaway server, where the guard refuses its sockets and writes down the identity each one carried, then
   the dashboard's page. It writes nothing to the database, so there is nothing to delete. */
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ROOT, DATA_DIR, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const LC = require(path.join(ROOT, 'lib', 'livechart.js'));
const UA = require(path.join(ROOT, 'lib', 'marketdata.js')).HONEST_UA;
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SEC = 1000, MIN = 60 * SEC;

/* ---------- 1. the pure parts ---------- */
{
  const one = [[1000, 10, 12, 9, 11, 1], [2000, 11, 15, 11, 14, 2], [4000, 14, 14, 8, 9, 3], [5000, 9, 10, 9, 10, 4], [9000, 10, 11, 10, 11, 5]];
  const five = LC.widen(one, 5000);
  check('1s candles widen to 5s: first open, last close, the widest range, the sizes added', JSON.stringify(five) === JSON.stringify([[0, 10, 15, 8, 9, 6], [5000, 9, 11, 9, 11, 9]]), five);
  check('widening leaves the narrow candles as they were', one[0].length === 6 && one[0][5] === 1);

  const now = 1e12, rows = [[now - 120e3, 5, 6, 4, 5, 1], [now + 60e3, 5, 6, 4, 5, 1], [now - 60e3, 5, 6, 4, 5.5, 2], [now - 60e3, 5, 7, 4, 6, 3], [now - 30e3, 5, 4, 6, 5, 1], [now - 20e3, 5, 6, 4, null, 1], [now - 10e3, 0, 6, 4, 5, 1], [now - 5e3, 5, 6, 4, 5]];
  const t = LC.tidy(rows, now);
  check('a venue’s candles are made safe: none from the future, none with a hole, a high under its low or a price of zero', t.length === 2 && t[0][0] === now - 120e3 && t[1][0] === now - 60e3, t);
  check('two candles for one time: the later one in the answer is the one kept', t[1][4] === 6 && t[1][5] === 3);
  const many = Array.from({ length: 900 }, (_, i) => [now - (900 - i) * 60e3, 5, 6, 4, 5, 1]);
  check('at most 720 candles are served, the newest', LC.tidy(many, now).length === 720 && LC.tidy(many, now)[719][0] === now - 60e3);

  const venue = [[60e3, 100, 110, 95, 105, 50], [120e3, 105, 108, 101, 102, 20]];
  const ring = [[119e3, 1, 1, 1, 1, 9], [121e3, 103, 103, 103, 103, 1], [150e3, 111, 111, 100, 100, 2], [181e3, 99, 99, 99, 99, 4], [185e3, 98, 98, 97, 97, 1]];
  const up = LC.bringUp(venue, ring, 60e3);
  check('the venue’s candles are brought up to now with the trades heard here: a later close, a wider range', up.length === 3 && up[1][2] === 111 && up[1][3] === 100 && up[1][4] === 100, up);
  check('the candle being made keeps the larger size (the venue’s count is not added to twice)', up[1][5] === 20);
  check('a candle after the venue’s last is made from the trades heard', JSON.stringify(up[2]) === JSON.stringify([180e3, 99, 99, 97, 97, 5]));
  check('a settled candle is the venue’s own, untouched, and the venue’s answer is not changed', JSON.stringify(up[0]) === JSON.stringify(venue[0]) && venue[1][2] === 108);
  check('with no trade heard the venue’s candles are served as they are', LC.bringUp(venue, [], 60e3) === venue);

  const [cb, kr, hl] = LC.VENUES;
  check('three venues: Coinbase and Kraken spot, Hyperliquid perps', LC.VENUES.map((v) => v.id + ':' + v.kind).join() === 'coinbase:spot,kraken:spot,hyperliquid:perp');
  check('every venue is a wss:// address', LC.VENUES.every((v) => /^wss:\/\//.test(v.url)));
  check('Coinbase: a match is a market, a price, a size and a time', JSON.stringify(cb.read({ type: 'match', product_id: 'ETH-USD', price: '1500.5', size: '0.25', time: '2026-12-09T16:00:00.500Z', maker_order_id: 'x', taker_order_id: 'y', side: 'sell' })) === JSON.stringify([['ETH', 1500.5, 0.25, Date.parse('2026-12-09T16:00:00.500Z')]]));
  check('Coinbase: anything that is not a match is nothing', cb.read({ type: 'subscriptions' }).length === 0 && cb.read(null).length === 0);
  check('Kraken: each trade of a message is read', JSON.stringify(kr.read({ channel: 'trade', type: 'update', data: [{ symbol: 'BTC/USD', side: 'buy', price: 50000.1, qty: 0.01, timestamp: '2026-12-09T16:00:01.000Z' }, { symbol: 'SOL/USD', price: 70, qty: 3, timestamp: '2026-12-09T16:00:02.000Z' }] })) === JSON.stringify([['BTC', 50000.1, 0.01, Date.parse('2026-12-09T16:00:01.000Z')], ['SOL', 70, 3, Date.parse('2026-12-09T16:00:02.000Z')]]));
  const hlRead = hl.read({ channel: 'trades', data: [{ coin: 'ETH', side: 'B', px: '1500.1', sz: '2', time: 1796832000000, hash: '0xabc', tid: 7, users: ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222'] }] });
  check('Hyperliquid: the coin, the price, the size and the time are read', JSON.stringify(hlRead) === JSON.stringify([['ETH', 1500.1, 2, 1796832000000]]));
  check('Hyperliquid: the two wallets of a trade are left behind as it is read', !/0x1111|0x2222|0xabc/.test(JSON.stringify(hlRead)));
  check('no venue reads which side a trade was on (none is claimed on the page)', LC.VENUES.every((v) => !/side/.test(v.read.toString())));

  const T = Date.UTC(2026, 11, 9, 16, 0, 30), u = new URL(cb.histUrl('ETH', '1m', T));
  check('Coinbase candles: asked for by name with a time range ending at the candle being made', u.hostname === 'api.exchange.coinbase.com' && u.pathname === '/products/ETH-USD/candles' && u.searchParams.get('granularity') === '60' && Date.parse(u.searchParams.get('end')) === Math.floor(T / MIN) * MIN, u.search);
  check('Coinbase candles: 300 at most are asked for', (Date.parse(u.searchParams.get('end')) - Date.parse(u.searchParams.get('start'))) / MIN === 299);
  check('Coinbase candles: [time, low, high, open, close, volume] is read as open, high, low, close', JSON.stringify(cb.hist([[1700000000, 9, 12, 10, 11, 5]])) === JSON.stringify([[1700000000000, 10, 12, 9, 11, 5]]));
  check('Kraken candles: the pair and the minutes are named, and the volume is the seventh field', kr.histUrl('BTC', '1h') === 'https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=60' && JSON.stringify(kr.hist({ error: [], result: { XXBTZUSD: [[1700000000, '10', '12', '9', '11', '10.5', '5', 3]], last: 1 } })) === JSON.stringify([[1700000000000, 10, 12, 9, 11, 5]]));
  const body = hl.histBody('SOL', '1h', T);
  check('Hyperliquid candles: a candleSnapshot for the coin, 720 widths back to now', hl.histUrl() === 'https://api.hyperliquid.xyz/info' && body.type === 'candleSnapshot' && body.req.coin === 'SOL' && body.req.interval === '1h' && body.req.endTime === T && body.req.startTime === T - 720 * 3600e3 && JSON.stringify(hl.hist([{ t: 5, T: 9, s: 'SOL', i: '1h', o: '10', h: '12', l: '9', c: '11', v: '5', n: 2 }])) === JSON.stringify([[5, 10, 12, 9, 11, 5]]));
  check('seven candle widths, the two narrowest made here', LC.TFS.join() === '1s,5s,1m,5m,15m,1h,1d' && LC.TF_MS['1s'] === 1000 && LC.TF_MS['1d'] === 864e5);
}

/* ---------- 2. the collector, against sockets this suite makes up ---------- */
class FakeWS extends EventTarget {
  static all = [];
  constructor(url, opts) { super(); this.url = url; this.opts = opts; this.sent = []; this.closed = false; FakeWS.all.push(this); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; }
  up() { this.dispatchEvent(new Event('open')); }
  say(o) { const e = new Event('message'); e.data = typeof o === 'string' ? o : JSON.stringify(o); this.dispatchEvent(e); }
  hangUp() { this.dispatchEvent(new Event('close')); }
}
const fakeRes = () => ({ code: null, headers: null, chunks: [], ended: false, body: null, h: {}, writeHead(c, h) { this.code = c; this.headers = h; }, write(s) { if (this.ended) throw new Error('ended'); this.chunks.push(s); return true; }, end() { this.ended = true; }, on(ev, fn) { (this.h[ev] = this.h[ev] || []).push(fn); } });
const fakeReq = (ip, method) => ({ method: method || 'GET', ip, h: {}, on(ev, fn) { (this.h[ev] = this.h[ev] || []).push(fn); } });
const urlOf = (q) => new URL('http://x/api/live/x' + (q || ''));
{
  let T = Date.UTC(2026, 11, 9, 16, 0, 30), on = true, limited = false;
  const asked = [];
  const answers = {
    'api.exchange.coinbase.com': () => ({ ok: true, data: [[T / 1000 + 30, 1, 2, 1, 2, 1], [(T - 30e3) / 1000, 1490, 1502, 1495, 1500, 40], [(T - 90e3) / 1000, 1480, 1496, 1485, 1495, 30], 'junk', [(T - 150e3) / 1000, 1470, 1486, 1475, 1485, 20]] }),
    'api.kraken.com': () => ({ ok: false, status: 0, data: null, reason: 'refused by the venue' }),
    'api.hyperliquid.xyz': () => ({ ok: true, data: [{ t: T - 30e3 - 3600e3, o: '69', h: '71', l: '68', c: '70', v: '900' }] }),
  };
  const lc = LC.createLiveChart({
    now: () => T, WebSocket: FakeWS, userAgent: UA, enabled: () => on, clientIp: (req) => req.ip, rateLimit: () => !limited, secHeaders: { 'X-Content-Type-Options': 'nosniff' },
    send: (res, code, body) => { res.code = code; res.body = body; }, bad: (res, msg, code) => { res.code = code; res.body = { error: msg }; },
    fetchJson: async (url, o) => { asked.push([url, o]); return answers[new URL(url).hostname](); },
  });
  const get = (p, q, ip) => { const res = fakeRes(), req = fakeReq(ip || '10.0.0.1'); lc.api(req, res, p, urlOf(q)); return { res, req }; };

  check('nothing is open until someone watches', !lc.isOn() && FakeWS.all.length === 0);
  const mk = get('/api/live/markets');
  check('a look at the feeds opens no socket', mk.res.code === 200 && !lc.isOn() && FakeWS.all.length === 0 && mk.res.body.watching === 0);
  check('the feeds answer names the markets, the widths and the three venues, each down with nothing read', mk.res.body.markets.map((m) => m.sym).join() === 'BTC,ETH,SOL' && mk.res.body.tfs.length === 7 && mk.res.body.venues.length === 3 && mk.res.body.venues.every((v) => v.up === false && v.last.ETH === null));
  check('the feeds answer says nothing is blended, that a feed can lag, and that it is not advice', /nothing is blended/.test(mk.res.body.note) && /can lag or drop/.test(mk.res.body.note) && /Not advice/.test(mk.res.body.note));

  const a = get('/api/live/stream', '?sym=ETH&venue=coinbase');
  check('a stream is a server-sent stream, not cached, not indexed, with the site’s security headers', a.res.code === 200 && /^text\/event-stream/.test(a.res.headers['Content-Type']) && /no-store/.test(a.res.headers['Cache-Control']) && a.res.headers['X-Robots-Tag'] === 'noindex' && a.res.headers['X-Content-Type-Options'] === 'nosniff', a.res.headers);
  check('a dropped stream is opened again by the page after two seconds', a.res.chunks[0] === 'retry: 2000\n\n');
  check('the first watcher opens one socket a venue', lc.isOn() && FakeWS.all.length === 3 && FakeWS.all.map((w) => w.url).join() === 'wss://ws-feed.exchange.coinbase.com,wss://ws.kraken.com/v2,wss://api.hyperliquid.xyz/ws');
  check('every socket carries the site’s own name', FakeWS.all.every((w) => w.opts && w.opts.headers && w.opts.headers['User-Agent'] === UA) && /^JustSendIt\//.test(UA));
  const [cb, kr, hl] = FakeWS.all;
  check('nothing is said on a socket before it is open', FakeWS.all.every((w) => w.sent.length === 0));
  cb.up(); kr.up(); hl.up();
  check('Coinbase is asked for the matches of the three markets, and nothing else', cb.sent.length === 1 && cb.sent[0].type === 'subscribe' && cb.sent[0].product_ids.join() === 'BTC-USD,ETH-USD,SOL-USD' && cb.sent[0].channels.join() === 'matches');
  check('Kraken is asked for trades, with no replay of old ones', kr.sent.length === 1 && kr.sent[0].params.channel === 'trade' && kr.sent[0].params.symbol.join() === 'BTC/USD,ETH/USD,SOL/USD' && kr.sent[0].params.snapshot === false);
  check('Hyperliquid is asked for each coin’s trades', hl.sent.length === 3 && hl.sent.every((s) => s.subscription.type === 'trades') && hl.sent.map((s) => s.subscription.coin).join() === 'BTC,ETH,SOL');
  check('no key, no sign-in and no order is ever sent to a venue', !/key|secret|sign|auth|order/i.test(JSON.stringify([cb.sent, kr.sent, hl.sent]).replace(/product_ids/g, '')));

  const b = get('/api/live/stream', '?sym=ETH&venue=kraken'), c = get('/api/live/stream', '?sym=BTC&venue=coinbase');
  const iso = (ms) => new Date(ms).toISOString();
  cb.say({ type: 'match', product_id: 'ETH-USD', price: '1501', size: '0.5', time: iso(T - 400) });
  cb.say({ type: 'match', product_id: 'ETH-USD', price: '1503', size: '0.25', time: iso(T - 300) });
  cb.say({ type: 'match', product_id: 'BTC-USD', price: '50000', size: '0.01', time: iso(T - 200) });
  hl.say({ channel: 'trades', data: [{ coin: 'ETH', px: '1500.5', sz: '3', time: T - 100, users: ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222'] }] });
  check('a trade is held until the next flush (50 ms), not written one by one', a.res.chunks.length === 1 && LC.FLUSH_MS === 50);
  lc._flush();
  const sentTo = (r) => r.res.chunks.filter((x) => /^data: \{"t"/.test(x)).map((x) => JSON.parse(x.slice(6)).t).flat();
  check('a watcher is sent its venue’s trades for its market, as [time, price, size]', JSON.stringify(sentTo(a)) === JSON.stringify([[T - 400, 1501, 0.5], [T - 300, 1503, 0.25]]), sentTo(a));
  check('another market on the same venue goes to its own watcher', JSON.stringify(sentTo(c)) === JSON.stringify([[T - 200, 50000, 0.01]]));
  check('a venue that printed nothing sends its watcher nothing', sentTo(b).length === 0);
  check('a flush with nothing new writes nothing', (lc._flush(), a.res.chunks.length === 2));

  cb.say({ type: 'match', product_id: 'ETH-USD', price: '-5', size: '1', time: iso(T) });
  cb.say({ type: 'match', product_id: 'DOGE-USD', price: '1', size: '1', time: iso(T) });
  cb.say({ type: 'match', product_id: 'ETH-USD', price: '1400', size: '1', time: iso(T - 6 * MIN) });
  cb.say('not json'); cb.say({ type: 'match', product_id: 'ETH-USD', price: 'abc', size: '1', time: iso(T) });
  lc._flush();
  check('a price of nothing, an unknown market, a replay of old trades and a broken message are all left out', sentTo(a).length === 2 && !lc._rings.has('coinbase:DOGE'));
  cb.say({ type: 'match', product_id: 'ETH-USD', price: '1502', size: '1', time: iso(T + 5 * MIN) });
  lc._flush();
  check('a venue’s clock ahead of ours is not the future: the trade is timed now', sentTo(a).length === 3 && sentTo(a)[2][0] === T);

  const s1 = await lc.candles('coinbase', 'ETH', '1s');
  check('1s candles are made here from the trades heard: open, high, low, close and size', s1.own === true && s1.candles.length === 2 && JSON.stringify(s1.candles[0]) === JSON.stringify([Math.floor((T - 400) / SEC) * SEC, 1501, 1503, 1501, 1503, 0.75]) && s1.candles[1][4] === 1502, s1.candles);
  check('they say since when this server has been listening, and that they are its own', s1.since === T && s1.venueName === 'Coinbase' && s1.kind === 'spot' && s1.why === null && s1.collecting === true && s1.up === true);
  const s5 = await lc.candles('coinbase', 'ETH', '5s');
  check('5s candles are the 1s ones widened', s5.own === true && s5.candles.length === 2 && s5.candles[0][0] === Math.floor((T - 400) / 5000) * 5000 && s5.candles[0][5] === 0.75);
  const sk = await lc.candles('kraken', 'ETH', '1s');
  check('a venue with no trade heard has no candle and says why, never a made-up one', sk.candles.length === 0 && /No trade heard yet/.test(sk.why));
  check('nothing of a wallet is kept anywhere in the collector', !/0x1111|0x2222/.test(JSON.stringify([[...lc._rings], [...lc._lasts]])) && lc._rings.get('hyperliquid:ETH').length === 1 && lc._rings.get('hyperliquid:ETH')[0].length === 6);

  lc._beat();
  const beats = (r) => r.res.chunks.filter((x) => /^data: \{"v"/.test(x)).map((x) => JSON.parse(x.slice(6)));
  const bt = beats(a)[0];
  check('once a second a watcher is sent every venue’s last trade for its market and whether its feed is up', beats(a).length === 1 && JSON.stringify(bt.v) === JSON.stringify({ coinbase: [1502, T, true], kraken: [null, null, true], hyperliquid: [1500.5, T - 100, true] }) && bt.at === T, bt);
  check('a venue with nothing read is null, never 0', bt.v.kraken[0] === null && beats(c)[0].v.hyperliquid[0] === null);

  /* the venue's own candles */
  const m1 = await lc.candles('coinbase', 'ETH', '1m');
  check('1m candles are the venue’s own, oldest first, with the junk and the one from the future left out', m1.own === false && m1.source === 'Coinbase’s public candles' && m1.candles.length === 3 && m1.candles[0][0] === T - 150e3 && m1.candles[2][0] === T - 30e3, m1.candles);
  check('…and the candle being made is brought up to now with the trades heard here', m1.candles[2][4] === 1502 && m1.candles[2][2] === 1503 && m1.candles[2][3] === 1490 && m1.candles[2][5] === 40 && JSON.stringify(m1.candles[1]) === JSON.stringify([T - 90e3, 1485, 1496, 1480, 1495, 30]));
  const n = asked.length; await lc.candles('coinbase', 'ETH', '1m');
  check('a second read within the minute does not ask the venue again', asked.length === n);
  const two = await Promise.all([lc.candles('coinbase', 'BTC', '5m'), lc.candles('coinbase', 'BTC', '5m')]);
  check('two readers at once make one request', asked.length === n + 1 && two[0].candles.length === two[1].candles.length);
  const kf = await lc.candles('kraken', 'ETH', '1h');
  check('a venue that refuses is named as refusing: no candles, and the reason', kf.candles.length === 0 && /could not be read: refused by the venue/.test(kf.why));
  const n2 = asked.length; await lc.candles('kraken', 'ETH', '1h'); T += 11 * SEC; await lc.candles('kraken', 'ETH', '1h');
  check('a failed read is asked again after ten seconds, not before', asked.length === n2 + 1);
  const hc = await lc.candles('hyperliquid', 'SOL', '1h'), hreq = asked[asked.length - 1];
  check('Hyperliquid’s candles are asked for with a body, and read', hreq[0] === 'https://api.hyperliquid.xyz/info' && hreq[1].body.type === 'candleSnapshot' && hreq[1].body.req.coin === 'SOL' && hc.candles.length === 1 && hc.candles[0][4] === 70 && hc.kind === 'perp');
  check('every candle read is capped in size', asked.every((x) => x[1] && x[1].maxBytes === 4e6));

  /* the routes' refusals */
  check('only GET is answered', (() => { const res = fakeRes(); lc.api(fakeReq('10.0.0.1', 'POST'), res, '/api/live/candles', urlOf('?sym=ETH')); return res.code === 404; })());
  check('an unknown market, venue or width is a 400 that lists the known ones', get('/api/live/candles', '?sym=DOGE').res.code === 400 && get('/api/live/candles', '?venue=binance').res.code === 400 && /1s, 5s, 1m/.test(get('/api/live/candles', '?tf=2m').res.body.error) && get('/api/live/stream', '?sym=XRP').res.code === 400);
  check('an unknown route is a 404', get('/api/live/orders').res.code === 404);
  limited = true;
  check('chart reads are rate limited', get('/api/live/candles', '?sym=ETH&tf=1s').res.code === 429);
  limited = false;
  const dflt = get('/api/live/candles'); await wait(5);
  check('with nothing named the chart is ETH on Coinbase, 1m', dflt.res.code === 200 && dflt.res.body.sym === 'ETH' && dflt.res.body.venue === 'coinbase' && dflt.res.body.tf === '1m');

  /* limits */
  const more = [get('/api/live/stream', '?sym=SOL'), get('/api/live/stream', '?sym=SOL'), get('/api/live/stream', '?sym=SOL')];
  const seventh = get('/api/live/stream', '?sym=SOL');
  check('one address may hold six streams; the seventh is refused with a 429', LC.MAX_PER_IP === 6 && more.every((m) => m.res.code === 200) && seventh.res.code === 429 && lc._streams.size === 6);
  check('another address is not held to the first one’s count', get('/api/live/stream', '?sym=SOL', '10.0.0.2').res.code === 200 && lc._streams.size === 7);
  b.req.h.close[0]();
  check('a watcher that leaves is forgotten, once', lc._streams.size === 6 && b.res.ended && (b.req.h.close[0](), lc._streams.size === 6));
  for (let i = 0; lc._streams.size < LC.MAX_STREAMS; i++) get('/api/live/stream', '?sym=BTC', '10.1.' + (i >> 8) + '.' + (i & 255));
  check('300 streams in all; the next is told to try again', LC.MAX_STREAMS === 300 && lc._streams.size === 300 && get('/api/live/stream', '?sym=BTC', '10.9.9.9').res.code === 503);

  /* sockets that fail, streams that age, and the last watcher leaving */
  T += 46 * SEC; lc._beat();
  check('a socket that has said nothing for 45 seconds is hung up', [cb, kr, hl].every((w) => w.closed) && [...lc._feeds.values()].every((f) => !f.up && f.why === 'went quiet'));
  check('…and its watchers are told its feed is down', beats(a).pop().v.coinbase[2] === false);
  T += 30 * MIN; lc._beat();
  check('a stream is ended after 30 minutes with a bye (the page opens another)', a.res.ended && a.res.chunks.some((x) => /^event: bye/.test(x)) && lc._streams.size === 0);
  check('the sockets stay for two minutes after the last watcher', lc.isOn());
  T += 2 * MIN + SEC; lc._beat();
  check('…then everything closes', !lc.isOn() && [...lc._feeds.values()].every((f) => !f.ws && !f.up));
  const cold = await lc.candles('coinbase', 'ETH', '1s');
  check('reading candles opens no socket by itself', cold.own === true && !lc.isOn());

  /* a server whose collectors are off */
  on = false;
  const off = get('/api/live/stream', '?sym=ETH');
  check('with the collectors off a stream is refused (503) and no socket opens', off.res.code === 503 && !lc.isOn());
  const offC = await lc.candles('coinbase', 'ETH', '1m');
  check('…and candles are an empty answer that says so', offC.collecting === false && offC.candles.length === 0 && /collectors are off/.test(offC.why));
  lc.stop();
}
{
  // a socket that cannot connect is tried again, and says why meanwhile
  let T = 2e12; FakeWS.all.length = 0;
  const lc = LC.createLiveChart({ now: () => T, WebSocket: FakeWS, userAgent: UA, enabled: () => true, send: () => {}, bad: () => {}, fetchJson: async () => ({ ok: false }) });
  lc.touch();
  FakeWS.all[0].dispatchEvent(new Event('error'));
  const f = lc._feeds.get('coinbase');
  check('a socket that cannot connect: the venue is down with the reason, and a retry is set', f.up === false && f.why === 'could not connect' && f.retryT && lc.markets().venues[0].why === 'could not connect');
  FakeWS.all[1].up(); FakeWS.all[1].hangUp();
  check('a venue that hangs up is down as "hung up"', lc._feeds.get('kraken').why === 'hung up' && lc._feeds.get('kraken').up === false);
  lc.stop();
  check('stopping clears every retry and closes every socket', [...lc._feeds.values()].every((x) => !x.retryT && !x.ws) && !lc.isOn());
  const none = LC.createLiveChart({ now: () => T, WebSocket: null, userAgent: UA, enabled: () => true, send: () => {}, bad: () => {}, fetchJson: async () => ({ ok: false }) });
  const had = globalThis.WebSocket; globalThis.WebSocket = undefined;
  const none2 = LC.createLiveChart({ now: () => T, userAgent: UA, enabled: () => true, send: () => {}, bad: () => {}, fetchJson: async () => ({ ok: false }) });
  none2.touch(); globalThis.WebSocket = had;
  check('a server with no WebSocket client says so instead of failing', none2.markets().venues.every((v) => v.up === false && /no WebSocket client/.test(v.why)));
  none.stop(); none2.stop();
}

/* ---------- 3. the real routes, on the runner's server ---------- */
async function api(p, o = {}) {
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: 'jsi_age=18' }, body: o.body ? JSON.stringify(o.body) : undefined });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text, headers: r.headers };
}
async function openStream(q) {
  const ac = new AbortController();
  const r = await fetch(BASE + '/api/live/stream' + q, { headers: { Cookie: 'jsi_age=18' }, signal: ac.signal });
  return { r, ac, async read(re, ms) { const rd = r.body.getReader(); let text = ''; const until = Date.now() + ms; while (Date.now() < until && !re.test(text)) { const x = await Promise.race([rd.read(), wait(until - Date.now()).then(() => ({ done: true }))]); if (!x || x.done) break; text += Buffer.from(x.value).toString(); } return text; } };
}
{
  const mk = await api('/api/live/markets');
  check('GET /api/live/markets: the markets, the venues and whether this server collects', mk.status === 200 && mk.j.collecting === true && mk.j.venues.map((v) => v.id).join() === 'coinbase,kraken,hyperliquid' && mk.j.markets.length === 3, mk.text.slice(0, 200));
  check('the answers are JSON with the site’s security headers', /json/.test(mk.headers.get('content-type')) && mk.headers.get('x-content-type-options') === 'nosniff');
  const own = await api('/api/live/candles?sym=ETH&venue=coinbase&tf=1s');
  check('GET /api/live/candles (1s): this server’s own, empty until a trade is heard, with the reason', own.status === 200 && own.j.own === true && Array.isArray(own.j.candles) && own.j.candles.length === 0 && typeof own.j.why === 'string', own.text.slice(0, 200));
  check('bad names are 400s', (await api('/api/live/candles?sym=DOGE')).status === 400 && (await api('/api/live/candles?venue=binance')).status === 400 && (await api('/api/live/candles?tf=3m')).status === 400 && (await api('/api/live/stream?venue=nope')).status === 400);
  check('nothing but GET', (await api('/api/live/candles?sym=ETH', { method: 'POST', body: {} })).status !== 200);

  const s = await openStream('?sym=ETH&venue=kraken');
  check('GET /api/live/stream: a server-sent stream that is never cached', s.r.status === 200 && /^text\/event-stream/.test(s.r.headers.get('content-type')) && /no-store/.test(s.r.headers.get('cache-control')) && s.r.headers.get('x-content-type-options') === 'nosniff' && !s.r.headers.get('content-encoding'), [...s.r.headers].slice(0, 6));
  const text = await s.read(/"v":/, 4000);
  const beat = (() => { try { return JSON.parse(text.split('\n').find((l) => /^data: \{"v"/.test(l)).slice(6)); } catch { return null; } })();
  check('it opens with the retry time and sends a beat within moments', /^retry: 2000\n\n/.test(text) && !!beat, text.slice(0, 160));
  check('the beat names the three venues: a price or null, and whether each feed is up', !!beat && ['coinbase', 'kraken', 'hyperliquid'].every((v) => Array.isArray(beat.v[v]) && beat.v[v].length === 3 && (beat.v[v][0] === null || beat.v[v][0] > 0) && typeof beat.v[v][2] === 'boolean'));
  check('the server counts who is watching', (await api('/api/live/markets')).j.watching >= 1);
  const venueC = await api('/api/live/candles?sym=ETH&venue=coinbase&tf=1m');
  check('GET /api/live/candles (1m): the venue’s candles, or none with the reason — never a made-up candle', venueC.status === 200 && venueC.j.own === false && Array.isArray(venueC.j.candles) && (venueC.j.candles.length > 0 || /could not be read/.test(venueC.j.why)), venueC.text.slice(0, 200));
  const five = []; for (let i = 0; i < 5; i++) five.push(await openStream('?sym=BTC'));
  const over = await fetch(BASE + '/api/live/stream?sym=BTC', { headers: { Cookie: 'jsi_age=18' } });
  check('one address holds six streams at most', five.every((x) => x.r.status === 200) && over.status === 429, over.status);
  try { await over.text(); } catch {}
  for (const x of [s, ...five]) x.ac.abort();
  let left = -1; for (let i = 0; i < 40 && left !== 0; i++) { await wait(100); left = (await api('/api/live/markets')).j.watching; }
  check('a stream that is closed is forgotten', left === 0, left);

  // what the server tried off this machine for the chart: the three sockets, each under the site's own name (the runner's guard refused them)
  const logPath = path.join(DATA_DIR, 'netguard.log');
  if (process.env.CHAIN_LIVE !== '1' && existsSync(logPath)) {
    const tried = readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
    const sockets = ['ws-feed.exchange.coinbase.com/', 'ws.kraken.com/v2', 'api.hyperliquid.xyz/ws'].map((to) => tried.filter((x) => x.to === to));
    check('the server’s sockets to the three venues were tried under the site’s own name', sockets.every((x) => x.length >= 1 && x.every((y) => y.ua === UA)), sockets.map((x) => x.length));
    const candleAsk = tried.filter((x) => /^api\.exchange\.coinbase\.com\/products\/ETH-USD\/candles/.test(x.to || ''));
    check('…and so was its read of the venue’s candles', candleAsk.length >= 1 && candleAsk.every((y) => String(y.ua || '').startsWith(UA.slice(0, -1))), candleAsk.length);
  } else { check('the server’s sockets to the three venues were tried under the site’s own name', true, 'no guard in this run'); check('…and so was its read of the venue’s candles', true, 'no guard in this run'); }
}

/* ---------- 4. the wiring and the page ---------- */
{
  check('the server makes the chart with the site’s name, its pacing and its limits', /createLiveChart\(\{[\s\S]{0,300}userAgent: HONEST_UA[\s\S]{0,200}enabled: \(\) => LIVE_ON/.test(SRC) && /outboundTake\('live:' \+ new URL\(url\)\.hostname\)/.test(SRC) && /rateLimit, clientIp, secHeaders: SEC_HEADERS/.test(SRC));
  check('the chart runs only where the collectors run (LIVE_CHART switches it alone)', /const LIVE_ON = process\.env\.LIVE_CHART === '1' \|\| \(LIQ_ON && process\.env\.LIVE_CHART !== '0'\);/.test(SRC));
  check('its routes are public GETs', /if \(p\.startsWith\('\/api\/live\/'\)\) return LIVE\.api\(req, res, p, url\);/.test(SRC));
  check('a shutdown ends the streams so the server can close', /try \{ LIVE\.stop\(\); \} catch \{\}/.test(SRC));
  check('the collector writes nothing to the database', !/\bdb\b|prepare\(|exec\(/.test(readFileSync(path.join(ROOT, 'lib', 'livechart.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')));
  const RUN = readFileSync(path.join(ROOT, 'tests', 'run.mjs'), 'utf8');
  check('the test runner’s guard refuses sockets off the machine and writes down their identity', /globalThis\.WebSocket = class extends EventTarget/.test(RUN) && /LIVE_CHART: '1'/.test(RUN));

  const FC = PUB('fastchart.js'), MD = PUB('mktdash.js'), HTML = PUB('market.html'), CSS = PUB('mktdash.css'), LP = PUB('liqpage.js'), MJS = PUB('market.js');
  check('the page reads the chart from this site only: no venue address is in any of its scripts', [FC, MD, PUB('fgpage.js')].every((s) => !/coinbase\.com|kraken\.com|hyperliquid\.xyz|wss?:\/\//.test(s)));
  check('the chart listens to the stream and reads the candles', /new EventSource\('\/api\/live\/stream\?sym=' \+ sym \+ '&venue=' \+ venue\)/.test(FC) && /fetch\('\/api\/live\/candles\?sym=' \+ sym \+ '&venue=' \+ venue \+ '&tf=' \+ tf/.test(FC));
  check('a hidden tab closes its stream, and a shown one reads the candles again', /if \(document\.hidden\) \{ if \(es\) \{ try \{ es\.close\(\); \} catch \{\} es = null; \} \} else load\(false\);/.test(FC));
  check('the chart never says which side a trade was on, and never says buy or sell', !/\bbuy\b|\bsell\b/i.test(FC.replace(/\/\*[\s\S]*?\*\//g, '')));
  check('each venue’s button carries its own price and feed state; one row of candle widths sits above the chart', /class="lm-range fc-venue" data-venue="/.test(FC) && /fc-v-p/.test(FC) && /feed down/.test(FC) && (FC.match(/class="lm-bar/g) || []).length === 2);
  check('the chart’s scales stretch and pan like the Liquidity Map’s', /scaleDrag\(axY, true\); scaleDrag\(axX, false\);/.test(FC));
  check('the dashboard: a rail of ten side tabs, each with a tip', (HTML.match(/class="md-tab[^"]*"[^>]*data-view="/g) || []).length === 10 && (HTML.match(/<button class="md-tab[^>]*data-tip="[^"]{8,}"/g) || []).length === 10);
  const views = [...HTML.matchAll(/class="md-tab[^"]*"[^>]*data-view="([a-z]+)"/g)].map((m) => m[1]).join();
  check('the tabs: chart first, then the index, the two maps and the lists', views === 'chart,fg,liq,map,tokens,chains,rwa,watch,calls,search', views);
  check('the chart is the view the page opens on', /<button class="md-tab is-on" id="md-tab-chart"[^>]*aria-selected="true"/.test(HTML) && /<section class="md-card" id="md-v-chart" role="tabpanel" aria-labelledby="md-tab-chart">/.test(HTML) && ['md-v-fg', 'md-v-liq', 'md-v-map', 'md-v-markets'].every((id) => new RegExp('id="' + id + '"[^>]*hidden>').test(HTML)));
  check('the chart opens on ETH, with BTC and SOL beside it', /<h2 class="md-h" id="md-chart-h">Ethereum \(ETH\)<\/h2>/.test(HTML) && /data-sym="ETH" aria-pressed="true" data-tip="Shows Ethereum’s live chart"/.test(HTML) && /let view = null, sym = 'ETH'/.test(MD) && /return SYMS\.includes\(s\) \? s : 'ETH';/.test(MD));
  check('everything the page had is still on it, each in a view', ['id="mkt-glance"', 'id="mkt-search"', 'id="mkt-map"', 'id="mkt-liq"', 'id="mkt-liq-map"', 'class="mkt-layout"', 'id="mkt-view"', 'id="mkt-sr"'].every((x) => HTML.includes(x)));
  check('the page loads the chart, the index and the dashboard after the market script', /<script src="market\.js"><\/script>[\s\S]*<script src="liqpage\.js"><\/script>\n<script src="fastchart\.js"><\/script>\n<script src="fgpage\.js"><\/script>\n<script src="mktdash\.js"><\/script>/.test(HTML) && /<link rel="stylesheet" href="mktdash\.css">/.test(HTML));
  check('the view is in the address (the chart is the default and is left out), and old links still open their view', /if \(view === 'chart'\) u\.searchParams\.delete\('view'\); else u\.searchParams\.set\('view', view\);/.test(MD) && /if \(h === '#mkt-liq'\) return 'liq';/.test(MD) && /if \(viewOfTab\(t\)\) return viewOfTab\(t\);/.test(MD) && /if \(q\.get\('token'\) \|\| q\.get\('tchain'\)\) return 'tokens';/.test(MD));
  check('a view that is not the lists takes the lists’ words out of the address', /for \(const k of MKT_KEYS\) u\.searchParams\.delete\(k\);/.test(MD) && /MarketDex\.sync\(\)/.test(MD) && /sync: \(\) => writeURL\(false\)/.test(MJS));
  check('only the view on screen runs: the chart’s stream and the heat map stop when their view is left', /if \(v === 'chart'\) chartOn\(\); else if \(was === 'chart'\) chartOff\(\);/.test(MD) && /chart\.stop\(\); chart = null;/.test(MD) && /if \(e\.detail && e\.detail\.view === 'liq'\) on\(\); else off\(\);/.test(LP));
  check('the arrow keys move along the rail', /\['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'\]\.includes\(e\.key\)/.test(MD));
  check('the browser remembers the venue and the width, never the coin', /localStorage\.setItem\('md-chart', JSON\.stringify\(\{ venue: o\.venue, tf: o\.tf \}\)\)/.test(MD));
  check('Market Data’s script has a dashboard mode beside Send Dex’s', /const DASH = !!document\.getElementById\('md-rail'\), HOSTED = DEX \|\| DASH;/.test(MJS) && /if \(HOSTED\) window\.MarketDex = \{/.test(MJS) && /document\.dispatchEvent\(new CustomEvent\('market:open'\)\)/.test(MJS));
  check('the rail is a column beside the views on a wide screen and one scrolling row under the nav on a phone', /@media \(min-width: 1024px\)/.test(CSS) && /position: sticky/.test(CSS) && /overflow-x: auto/.test(CSS));
  check('every font size on the dashboard holds the text floor', (CSS.match(/font-size:[^;]+;/g) || []).every((d) => /max\(var\(--text-floor\)/.test(d)), (CSS.match(/font-size:[^;]+;/g) || []).filter((d) => !/max\(var\(--text-floor\)/.test(d)).slice(0, 3));
  const said = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');   // what is shown or run, not the notes that quote the owner's ask
  check('the page never calls its charts the fastest as a fact', !/fastest/i.test(said(HTML) + said(FC) + said(MD)));
}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + String(extra).slice(0, 400) + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
