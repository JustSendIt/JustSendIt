/* ===== chart.js — a token's chart, from its own pool =====
 *
 * WHY THIS EXISTS: it replaces an embedded third-party chart. The candles come from the pair
 * contract's own Swap logs, which is the same data every aggregator derives its charts from — so
 * this is not a downgrade, it is one step closer to the source. It also removes a third-party
 * iframe, a rate limit we do not control, and a tracking surface.
 *
 * The picture is the Market Data page's chart (owner, 2026-12-12: "put a chart view similar to the market data page chart
 * views to every token that is scanned with the same functions as the market data charts. And also add it to the more details
 * of any token on site"). public/fastchart.js draws it, with the same candles, volume, scales, dragging, line of figures and
 * tools. This file brings it the pool's candles, its live price and (owner, 2026-12-13) its Quantum lean, and keeps what only a token's chart has: the average of its
 * pools, the markers, the numbers as a table, the trades, and the switch to Dexscreener's or CoinGecko's chart.
 * CSP-safe: no inline JS. Accessible: the canvas carries a text summary and answers the keyboard, and a table of the same
 * numbers is there for anyone who cannot see it. */
(function () {
  'use strict';

  const SEC = 1000, MIN = 60e3;
  // each width, how long one of its candles is, and that in words: what public/fastchart.js takes
  const TF = [['1s', SEC, '1 second'], ['1m', MIN, '1 minute'], ['5m', 5 * MIN, '5 minutes'], ['15m', 15 * MIN, '15 minutes'], ['1h', 60 * MIN, '1 hour'], ['4h', 240 * MIN, '4 hours'], ['1d', 1440 * MIN, '1 day']];
  const REREAD_MS = 60e3;              // a chart that has seen the price move reads its candles again, this far apart at least
  /* How much history each width loads. The short widths are deliberately SHORT windows: a second a
     candle over even an hour would be 3,600 candles to draw and — more to the point — more blocks than
     the server can put an exact timestamp on, which is what makes a 1s chart honest rather than merely
     precise-looking. Three minutes of 1s and three hours of 1m both land inside that budget. */
  const HOURS = { '1s': 0.05, '1m': 3, '5m': 12, '15m': 48, '1h': 168, '4h': 720, '1d': 720 };
  /* A one-second candle behind a two-second poll is stale as often as it is fresh, so the poll follows
     the candle. Anything the page asked for explicitly via data-poll still wins. */
  const TF_POLL = { '1s': 1000, '1m': 2000 };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* A pool on Ethereum or Solana (owner, 2026-10-23). Its host says so in data-chain, and three things follow. The candles
     come from GeckoTerminal, not from the pair contract's own logs, so every "reading the chain" sentence names GeckoTerminal
     there — a read this page never makes is never claimed. The marker layers (Send Calls, Sent Its, Conviction, the deployer,
     the first ten buys) are the home chain's and are not read, so no legend is built for them: five toggles saying "none in
     this window" over layers nobody looked at would be a result that was never read. And the chart switch learns which sites
     list the pool from the chart answer itself (see markSources). The home chain's words are kept exactly as they were. */
  // a candle missing its time or one of its prices is left out: a gap, never a made-up price
  const whole = (c) => !!c && c.t > 0 && c.o > 0 && c.h > 0 && c.l > 0 && c.c > 0;
  const farChain = (host) => !!(host && host.dataset && host.dataset.chain && host.dataset.chain !== 'robinhood');
  /* Drawn from GeckoTerminal: every pool on another chain, and a home-chain pool this site does not read swap by swap (a v4 pool,
     known by its 32-byte id, or a v3 one, which the answer says). */
  const fromGT = (host) => farChain(host) || !!(host && host.dataset && /^0x[0-9a-f]{64}$/i.test(host.dataset.pair || '')) || !!(host && host._data && host._data.via === 'geckoterminal');
  const readingWords = (host) => fromGT(host) ? 'Reading GeckoTerminal…' : 'Reading the chain…';
  const againWords = (host) => fromGT(host) ? 'Asking GeckoTerminal again…' : 'Asking the chain again…';
  const silentWords = (host) => fromGT(host) ? 'GeckoTerminal is not answering just now' : 'The chain is not answering reads just now';
  /* How often a far chart is asked for again, and in words. The ask is this page's; the candles behind it are GeckoTerminal's,
     which the server keeps up to 90 s (lib/multichain.js CHART_TTL), so "refreshed" alone would promise a freshness nobody
     measured. startTicking reads the same data-poll with the same 30 s floor. */
  const farEveryMs = (host) => farChain(host) ? Math.max(30000, Number(host.dataset.poll) || 60000) : 60000;
  const farEveryWords = (host) => { const s = Math.round(farEveryMs(host) / 1000); return s === 60 ? 'every minute' : 'every ' + s + ' s'; };

  /* ABSENT and NULL are different answers and must not share a branch. A payload with no `quoteUsd` key
     at all predates the field, and falling back to the ETH rate keeps a WETH pool — every pool on this
     chain today — rendering exactly as it did before. A payload that carries `quoteUsd: null` is the
     server saying it CANNOT value this pool's quote asset: either the pool prices in some third token,
     or our ETH rate has gone stale. Reading that as "absent" and multiplying by the ETH rate anyway is
     how a token/token ratio acquires a confident dollar sign. When there is no rate there is no dollar
     figure, and the chart says so in the pool's own units. */
  const quoteUsd = (d) => {
    if (!d) return null;
    if ('quoteUsd' in d) return d.quoteUsd;                       // null included — then nothing is in dollars
    return d.quote === 'USDG' ? 1 : (d.ethUsd || null);           // pre-quoteUsd cache entries only
  };
  /* `usd` is DOLLARS PER UNIT OF THE POOL'S QUOTE ASSET, not dollars per ETH. The two are the same on a
     WETH-quoted pool and nowhere else: a USDG-quoted pool is already priced in dollars, and multiplying
     it by the ETH rate drew the chart about three thousand times too high with a confident axis on it.
     The server now sends quoteUsd; when it is null the price cannot be valued and we say so in the
     pool's own units rather than inventing a dollar figure. */
  function fmtPrice(v, usd, sym) {
    if (!(v > 0)) return '—';
    const p = usd ? v * usd : v;
    if (!usd) return p.toExponential(3) + ' ' + (sym || 'quote');
    if (p >= 1) return '$' + p.toLocaleString('en-US', { maximumFractionDigits: 4 });
    // small numbers: show enough significant figures to be meaningful rather than $0.00
    const d = Math.max(2, Math.min(12, Math.ceil(-Math.log10(p)) + 3));
    return '$' + p.toFixed(d);
  }
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  /* A label on the price scale, with gridlines `step` apart. At a dollar or more it is shorter than fmtPrice: only the decimals
     that tell two gridlines apart (none when they are ten dollars or more apart), so the gutter stays narrow and the numbers in
     it can be large enough to read. Under a dollar, and in a pool's own units, it is fmtPrice, with more digits where the scale
     is stretched so far that two gridlines would otherwise say the same. */
  function fmtAxis(v, usd, sym, step) {
    const p = usd ? v * usd : v, s = usd ? step * usd : step;
    if (!(p > 0) || !(s > 0)) return fmtPrice(v, usd, sym);
    if (!usd) return p.toExponential(clamp(Math.ceil(Math.log10(p / s)) + 1, 3, 8)) + ' ' + (sym || 'quote');
    const need = Math.ceil(-Math.log10(s)) + 1;
    if (p < 1) return '$' + p.toFixed(clamp(Math.max(need, Math.ceil(-Math.log10(p)) + 3), 2, 16));
    const d = clamp(need, 0, 6);
    return '$' + p.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
  }

  /* MARKET CAP = price x supply, and the supply is TODAY'S. This chain's RPC keeps no archival state
     (eth_call at a past block answers "metadata is not found"), so the supply as it stood at an old
     candle cannot be read at any price. For a fixed-supply token the figure is exact; for one that has
     minted or burned since, it is not — so the label says which supply it used rather than printing a
     market cap the site cannot stand behind. When supply is unknown we show nothing, never a zero. */
  function fmtCap(priceUsd, supply) {
    if (!(priceUsd > 0) || !(supply > 0)) return null;
    const v = priceUsd * supply;
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + v.toFixed(0);
  }
  // the same precision ladder block0.js uses, so a share reads identically on the chart and in the panel
  const pct = (n) => (n == null || !isFinite(n)) ? '—' : (n >= 10 ? n.toFixed(1) : n >= 1 ? n.toFixed(2) : n.toFixed(3)) + '%';
  const fmtUsd = (v) => v == null ? '—' : v > 0 && v < 0.005 ? '<$0.01' : (v >= 1000 ? '$' + Math.round(v).toLocaleString('en-US')
    : v >= 1 ? '$' + v.toFixed(0) : '$' + v.toFixed(2));
  // Xs, the site's own convention everywhere else: +100% is 1x
  const fmtX = (x) => x == null ? null : (x >= 0 ? '+' : '') + x.toFixed(2) + 'x';
  const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
  // a moment in words, in the reader's own time like the chart's scale
  const whenOf = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  /* The five marker kinds. `pin` decides whether a marker sits at its own price or on the
     bottom rail: a Send Call and a Sent It happened AT a price we recorded, so they belong at that height;
     a conviction play is someone joining a community, which has no price of its own. */
  const MARKERS = {
    call:       { glyph: '📣', label: 'Send Calls',      colour: '#c6f000', pin: 'price' },
    sent:       { glyph: '🚀', label: 'Sent Its',        colour: '#38e8ff', pin: 'price' },
    conviction: { glyph: '💠', label: 'Conviction',      colour: '#c9a6ff', pin: 'rail' },
    dev:        { glyph: '🛠️', label: 'Dev wallet',      colour: '#ffb340', pin: 'rail' },
    /* "First 10 buys", not "first 10 blocks". The scan's window is SNIPE.EARLY_N = the first ten BUYS
       with block 0 as buy #1; on a pool that opened quietly the tenth of those can be a thousand blocks
       in, and the old label made the card beneath it read as a contradiction of itself. */
    block0:     { glyph: '🎯', label: 'First 10 buys',   colour: '#ff2e88', pin: 'rail' },
  };
  const MARKER_ORDER = ['call', 'sent', 'conviction', 'dev', 'block0'];
  /* Which layers are on, remembered per browser. Defaults to everything on: the markers are the reason
     this chart exists rather than an embedded one, so hiding them by default would be hiding the point.
     "Clean chart" turns every layer off in one press for anyone who just wants the price. */
  // the Market Data chart's code (public/fastchart.js): read once a page, and only when a token's chart is on it. A page that has its own tag for it is waited on
  function withFC(cb) {
    if (window.FastChart) return cb(window.FastChart);
    window.__fastChart = window.__fastChart || new Promise((res) => {
      const own = document.querySelector('script[src*="fastchart.js"]'), sc = own || document.createElement('script');
      sc.addEventListener('load', () => res(window.FastChart || null)); sc.addEventListener('error', () => { window.__fastChart = null; res(null); });
      if (!own) { sc.src = '/fastchart.js'; document.head.appendChild(sc); }
    });
    window.__fastChart.then(cb);
  }
  // the pool chart's candles for the indicators: the history the server sent, not the live ticks drawn after it
  function indRows(host) {
    const d = host._data;
    if (!d || !Array.isArray(d.candles) || d.tf !== (host.dataset.tf || '1h')) return [];
    return d._indRows || (d._indRows = d.candles.filter(whole).map((c) => [c.t * 1000, c.o, c.h, c.l, c.c, c.v > 0 ? c.v : null]));
  }
  /* The candles the chart draws: [start in ms, open, high, low, close, volume, swaps], in the pool's quote units (drawings,
     patterns and indicators are kept in them; the feed below puts them in dollars). A copy: the live price writes on it. */
  const rowsOf = (d) => (d.candles || []).filter(whole).map((c) => [c.t * 1000, c.o, c.h, c.l, c.c, c.v > 0 ? c.v : null, c.n > 0 ? c.n : null]);
  const rowsNow = (host) => (host._data && host._data.rows) || [];
  // the pool chart's question for the analysis: the same candles this chart has on screen (null while they are being read)
  function taQuery(host) {
    const d = host._data, tf = host.dataset.tf || '1h';
    if (!d || (d.rows || []).length < 2 || d.tf !== tf || !host.dataset.pair || !host.dataset.token) return null;
    return 'kind=pair&' + (host.dataset.chain && host.dataset.chain !== 'robinhood' ? 'chain=' + encodeURIComponent(host.dataset.chain) + '&' : '') + 'pair=' + encodeURIComponent(host.dataset.pair) + '&token=' + encodeURIComponent(host.dataset.token) + '&tf=' + encodeURIComponent(tf) + '&hours=' + (HOURS[tf] || 168) + (avgMany(host) ? '&avg=1' : '');   // the patterns and dots are read on the candles drawn
  }
  const TA_EVERY = { '1s': 15e3, '1m': 60e3 };
  function loadToggles() {
    try {
      const raw = JSON.parse(localStorage.getItem('jsi:chart-markers') || 'null');
      if (raw && typeof raw === 'object') return MARKER_ORDER.reduce((a, k) => (a[k] = raw[k] !== false, a), {});
    } catch {}
    return MARKER_ORDER.reduce((a, k) => (a[k] = true, a), {});
  }
  function saveToggles(t) { try { localStorage.setItem('jsi:chart-markers', JSON.stringify(t)); } catch {} }

  /* ═══ what the chart is told (public/fastchart.js, `feed`) ═══
     How this pool's prices are written, what the line of figures says after a candle's four prices, the marks drawn on it, and
     what the tools ask about. */
  const usdWhy = (d) => (d.quote === 'WETH' ? 'No dollar price right now — our ETH/USD rate is more than ten minutes old, so the chart is in WETH until it refreshes.'
    : 'No dollar price — this pool prices in a token we can’t value, so everything here is in pool units and there is no market cap.');
  function moreHTML(host, c, newest) {
    const d = host._data || {}, qu = quoteUsd(d), rows = rowsNow(host), last = rows[rows.length - 1], cap = qu ? fmtCap(c[4] * qu, d.supply) : null;
    // the move from here to now, which needs neither a dollar rate nor a supply to be true
    const mult = !newest && last && c[4] > 0 ? last[4] / c[4] - 1 : null;
    return ['<i>volume ' + (!(c[5] > 0) ? '—' : qu ? esc(fmtUsd(c[5] * qu)) : esc(amt(c[5]) + ' ' + (d.quote || 'quote'))) + '</i>']
      .concat(c[6] > 0 ? ['<i>' + c[6].toLocaleString('en-US') + (c[6] === 1 ? ' swap' : ' swaps') + '</i>'] : [],
        cap ? ['<i>market cap at today’s supply</i> ≈' + esc(cap)] : [],
        mult == null ? [] : ['<i>since then</i> <span class="' + (mult >= 0 ? 'lm-bid' : 'lm-ask') + '">' + (mult >= 1 ? esc(fmtX(mult)) : (Math.abs(mult) < 5e-5 ? '0.00' : (mult > 0 ? '+' : '') + (mult * 100).toFixed(2)) + '%') + '</span>'],
        qu == null && newest && d.candles ? ['<i>' + esc(usdWhy(d)) + '</i>'] : []).join(' · ');
  }
  // this pool, as the price and the lean are asked for it
  const poolQuery = (host) => (farChain(host) ? 'chain=' + encodeURIComponent(host.dataset.chain) + '&' : '') + 'pair=' + encodeURIComponent(host.dataset.pair) + '&token=' + encodeURIComponent(host.dataset.token);
  function feedOf(host) {
    const d = () => host._data || {}, far = fromGT(host);
    return {
      // another chain's candles come from GeckoTerminal, whose finest width is a minute: no 1s button there
      tfs: TF.filter(([k]) => !(k === '1s' && far)),
      fmt: (v) => fmtPrice(v, quoteUsd(d()), d().quote), axis: (v, step) => fmtAxis(v, quoteUsd(d()), d().quote, step),
      side: '<p class="fc-live oc-side-r"><span class="fc-dot" aria-hidden="true"></span><span class="oc-src" title="' + esc(srcSays(host, far)[1]) + '">' + esc(srcSays(host, far)[0]) + '</span>' +
        '<button class="cf-open" type="button" data-cf-open aria-haspopup="dialog" aria-label="Show the ' + esc(host.closest('[data-cf-unit]').getAttribute('data-cf-title') || 'price chart') + ' full screen" data-tip="Opens this chart full screen — Close or Esc brings it back"><i class="cf-ico" aria-hidden="true"></i></button></p>',
      // the average of the token's pools first, this pool alone second, and the list of pools behind both (renderAvg fills these)
      sources: '<div class="lm-ranges oc-avg" role="group" aria-label="Price source"></div>',
      below: '<div class="oc-avg-box" hidden></div>' +
        // the marker legend is the home chain's: no layer is read for a pool elsewhere, so no row of toggles is built for one (renderLegend guards the same)
        (farChain(host) ? '' : '<div class="oc-legend" role="group" aria-label="Which markers to show"></div>'),
      empty: () => d()._msg || readingWords(host),
      more: (c, newest) => moreHTML(host, c, newest),
      draw: (ctx, geo, taken) => drawMarkers(host, ctx, geo, taken),
      tipAt: (x, y) => { const hit = (host._hits || []).find((h) => Math.hypot(h.x - x, h.y - y) <= h.r); return hit ? markerHTML(hit) : null; },
      rows: () => indRows(host), scale: () => quoteUsd(d()) || 1,
      onTf: (tf) => { host.dataset.tf = tf; host._width = true; load(host); }, on: () => host._visible !== false,
      // the Quantum lean on this pool's own candles (lib/poollean.js): a chart of seconds shows the minute's, a chart of days the four hours'
      lean: { of: { '1s': '1m', '1d': '4h' }, own: () => !avgMany(host), query: () => poolQuery(host), key: () => ((host._data || {}).candles ? poolQuery(host) : null) },
      ta: { query: () => taQuery(host), every: () => TA_EVERY[host.dataset.tf || '1h'] || 300e3,
        // what a signal alert on this chart is called in the member's bell (the server checks it, and falls back to the pool's address)
        name: () => { const u = host.closest('[data-cf-unit]'), t = ((u && u.getAttribute('data-cf-title')) || '').replace(/\s*price chart$/i, '').trim(); return t; },
        linesKey: () => (host.dataset.pair && host.dataset.token ? 'pair:' + (host.dataset.chain || 'robinhood') + ':' + host.dataset.pair.toLowerCase() + ':' + host.dataset.token.toLowerCase() : null) },
    };
  }

  /* ---- markers ----
     Drawn over the candles' picture but never on a candle (owner, 2026-12-11: "no text should cover the view of any candles").
     A mark sits at its own price where that height is clear; otherwise just above its candle, then just below it. One with no
     price, or a price this scale does not reach, waits on a rail along the foot. A dashed stem ties each to its moment. The
     places are kept as they are drawn, so the line of figures can say what the pointer is on. */
  const MARK_R = 9;
  function drawMarkers(host, ctx, geo, taken) {
    const d = host._data, hits = host._hits = [], boxes = [], on = host._toggles || {}, sets = d && d.markers && d.markers.types;
    if (!sets) return boxes;
    const wide = (TF.find((t) => t[0] === (host.dataset.tf || '1h')) || TF[4])[1], R = Math.round(Math.max(MARK_R, geo.fs * 0.72)), step = R * 2 + 3, RAIL = geo.bottom - R - 2, qu = quoteUsd(d);
    const free = (x, y) => { const s = geo.span(x - R - 1, x + R + 1); return y - R >= geo.top + 1 && y + R <= geo.bottom && !(s && y + R + 2 > s[0] && y - R - 2 < s[1]) && !boxes.concat(taken || []).some((b) => x + R > b.x && x - R < b.x + b.w && y + R > b.y - b.hh && y - R < b.y + b.hh); };
    for (const kind of MARKER_ORDER) {
      if (!on[kind]) continue;
      const spec = MARKERS[kind];
      for (const m of sets[kind] || []) {
        const x = geo.x(Math.floor(m.t / wide) * wide); if (x < geo.left + R || x > geo.right - R) continue;
        const s = geo.span(x - R - 1, x + R + 1);
        /* Markers carry a DOLLAR price; the scale is in the pool's quote units, so it is divided before it is placed. When the
           quote cannot be valued there is no conversion to make, so it goes to the rail rather than to a made-up height. An
           entry outside the prices on screen is a real thing that happened: it goes to the rail too, and its words say why. */
        const at = spec.pin === 'price' && m.priceUsd > 0 && qu > 0 ? geo.y(m.priceUsd / qu) : null, off = at != null && (at < geo.top || at > geo.bottom);
        m._offScale = !!off;
        const tries = at != null && !off ? [at] : [];
        if (at == null || off) for (let k = 0; k < 6; k++) tries.push(RAIL - k * step);
        if (s) for (let k = 0; k < 6; k++) tries.push(s[0] - R - 3 - k * step, s[1] + R + 3 + k * step);
        for (let k = 0; k < 6; k++) tries.push(geo.top + R + 2 + k * step);
        const y = tries.find((v) => free(x, v)); if (y == null) continue;   // no clear place at this zoom: the legend still counts it
        ctx.save(); ctx.strokeStyle = ctx.fillStyle = spec.colour;
        const to = !s ? null : y < s[0] ? [y + R, s[0] - 1] : [s[1] + 1, y - R];
        if (to && to[1] - to[0] > 3) { ctx.globalAlpha = 0.35; ctx.lineWidth = 1; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, to[0]); ctx.lineTo(Math.round(x) + 0.5, to[1]); ctx.stroke(); ctx.setLineDash([]); }
        ctx.beginPath(); ctx.arc(x, y, R - 1, 0, Math.PI * 2); ctx.globalAlpha = 0.18; ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = 1.5; ctx.stroke();
        // a cluster shows its count rather than stacking identical glyphs nobody can separate
        ctx.font = '800 ' + Math.round(R * (m.n ? 1.2 : 1.1)) + 'px Rubik, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(m.n ? String(m.n) : spec.glyph, x, y + 0.5); ctx.restore();
        hits.push({ x, y, r: R + 2, kind, m }); boxes.push({ x: x - R, y, w: R * 2, hh: R });
      }
    }
    return boxes;
  }

  /* what a market cap on this chart is made of, under its numbers (tableHTML): the caveat is part of the figure */
  function capNote(data) {
    if (quoteUsd(data) == null) return '';
    return '<p class="oc-cap-note">' + (data.supply ? 'A market cap here is the price × today’s supply (' + Math.round(data.supply).toLocaleString('en-US') + ' tokens' + (data.supplyAsOf ? ', read ' + esc(hhmm(data.supplyAsOf)) + ' UTC' : '') + '). This chain keeps no archival state, so the supply as it stood then can’t be read: if the token has minted or burned since, an older figure is wrong.'
      : 'We couldn’t read this token’s total supply, so there is no market cap to show.') + '</p>';
  }
  /* A marker's words. Everything in it is already public on the call card and the Senders list, and it is
     shown at the same rounding — the server rounds anyone's figures but their own, and this never asks
     for more than the server is willing to send. */
  function markerHTML(hit) {
    const { kind, m } = hit, spec = MARKERS[kind];
    /* The dollar move on a position, and only ever on your own: the server sends `pnlUsd` for your rows
       and null for everyone else's, because every other row's stake is already rounded to two figures
       and a dollar PNL derived from it would wear a precision it does not have. */
    const pnl = (x) => x.pnlUsd == null ? ''
      : ' · <span class="' + (x.pnlUsd >= 0 ? 'oc-up' : 'oc-dn') + '">' +
        (x.pnlUsd >= 0 ? '+' : '−') + esc(fmtUsd(Math.abs(x.pnlUsd))) + '</span> on paper';
    const one = (x) => {
      if (kind === 'call') return '<b>@' + esc(x.who) + '</b> called it' +
        (x.usd ? ' with ' + esc(fmtUsd(x.usd)) + ' in' : '') +
        (x.mc > 0 ? ' at ' + esc(fmtCap(x.mc, 1) || '—') + ' market cap' : '') +
        (x.x != null ? ' · <span class="' + (x.x >= 0 ? 'oc-up' : 'oc-dn') + '">' + esc(fmtX(x.x)) + '</span> since' : '') + pnl(x);
      if (kind === 'sent') return '<b>@' + esc(x.who) + '</b> sent it' +
        (x.usd ? ' with ' + esc(fmtUsd(x.usd)) + ' in' : '') +
        (x.mc > 0 ? ' at ' + esc(fmtCap(x.mc, 1) || '—') + ' market cap' : '') +
        (x.x != null ? ' · <span class="' + (x.x >= 0 ? 'oc-up' : 'oc-dn') + '">' + esc(fmtX(x.x)) + '</span>' : '') + pnl(x) +
        (x.holding === false ? ' · sold out' : '');
      if (kind === 'conviction') return '<b>@' + esc(x.who) + '</b> joined the $' + esc(x.community || '') + ' community — verified holder';
      if (kind === 'dev') return '<b>Deployer</b> ' + (x.side === 'buy' ? 'bought' : 'sold') +
        (x.tokens ? ' ' + Math.round(x.tokens).toLocaleString('en-US') + ' tokens' : '');
      if (kind === 'block0') {
        /* Terse on purpose: four of these share the few lines under the chart, and the note after them already explains what
           "blocks in" is measured from. */
        const b = x.blocksAfterZero || 0;
        const when = x.atBlock0 ? 'the pool’s first block' : b.toLocaleString('en-US') + ' blocks in';
        // the block-0 panel's own words, so the two surfaces can never describe the same wallet differently
        const NET = { accumulator: ['oc-up', 'net accumulator'], seller: ['oc-dn', 'net seller'], 'fully out': ['oc-dn', 'fully out'] };
        const n = NET[x.net];
        return '<b>' + esc(x.addr) + '</b>' + (x.rank ? ' · buy #' + x.rank : '') + ' · ' + when +
          (x.tookPct != null ? ' · took ' + pct(x.tookPct) : '') +
          (x.holdsPct != null ? ' · holds ' + pct(x.holdsPct) : '') +
          (n ? ' · <span class="' + n[0] + '">' + n[1] + '</span>' : '');
      }
      return '';
    };
    /* A cluster of ten, at a line each, would push the page down under the chart. Four are said and the rest counted; for the
       chain layer the first-buyers panel on the token's own detail already lists every one of them in full. */
    const MAX_ROWS = 4;
    const all = m.members ? m.members : [m];
    const rows = all.slice(0, MAX_ROWS);
    const more = (m.n || all.length) - rows.length;
    const rounded = rows.some(r => r.rounded);
    return '<div class="oc-tip-t">' + spec.glyph + ' ' + esc(spec.label) + ' · ' + esc(whenOf(m.t)) + '</div>' +
      (m.n ? '<div class="oc-tip-row oc-tip-dim"><span>' + m.n + ' in this moment</span><b>showing ' + rows.length + '</b></div>' : '') +
      '<ul class="oc-tip-list">' + rows.map(r => '<li>' + one(r) + '</li>').join('') + '</ul>' +
      (more > 0 ? '<div class="oc-tip-note">' + more + ' more here' +
        (kind === 'block0' ? ' — the first-buyers panel on this token lists every one of them, with the full ledger.'
          : ' — switch to a shorter timeframe to separate them.') + '</div>' : '') +
      /* Kept SHORT on purpose. Each of these is load-bearing: where the number came from, and what it is not. */
      (rounded ? '<div class="oc-tip-note">Rounded to two figures — exact only for the person it belongs to.</div>' : '') +
      (m._offScale ? '<div class="oc-tip-note">Entry is outside the prices on screen, so it waits along the foot.</div>' : '') +
      /* These all sit at the moment the pool opened, because that is the only wall-clock time the scan
         establishes; what it measures per wallet is how many blocks later they bought. Saying so stops
         the shared timestamp reading as a claim that they all bought at once. */
      (kind === 'block0' ? '<div class="oc-tip-note">Percentages are of total supply. “Blocks in” counts from the pool’s first paid-out block — the scan records no separate clock time per buy, so all ten sit here. The window is the first ten buys, not the first ten blocks.</div>' : '') +
      (kind === 'sent' || kind === 'call'
        ? '<div class="oc-tip-note">Size read from their linked wallets, read-only. The x is the move from their own entry; the market cap is the one captured then. Measurements, not advice.</div>' : '');
  }
  /* A box that scrolls has to be reachable from a keyboard, and named when it is — but a tape that fits must not leave a dead
     tab stop behind. Decided from the rendered width: after each load, and again whenever the chart changes size (opened full
     screen and put back, a window resized). */
  function fitTape(host) {
    const sc = host.querySelector('.oc-tape-scroll'); if (!sc) return;
    const over = sc.scrollWidth > sc.clientWidth + 1;
    if (over) { sc.tabIndex = 0; sc.setAttribute('role', 'region'); sc.setAttribute('aria-label', 'Recent transactions, scrollable'); }
    else { sc.removeAttribute('tabindex'); sc.removeAttribute('role'); sc.removeAttribute('aria-label'); }
  }

  /* ═══ markers: fetch ═══
     One request per chart per timeframe change, not per tick. Charts appear in lists, so this is behind
     the same visibility gate the price poll uses: a chart nobody is looking at asks for nothing. */
  async function loadMarkers(host) {
    const d = host._data; if (!d) return;
    if (host.dataset.chain && host.dataset.chain !== 'robinhood') return;   // Send Calls and Sent Its are the home chain's; a pool elsewhere has no markers
    if (!rowsNow(host).length) return;
    /* Deliberately WIDER than the chart draws. A 5m chart covers twelve hours, and on a token whose
       calls are three days old it would come back empty and the legend would say "none in this window" —
       true, and useless. Asking for the server's full clamp instead lets the legend say "2 ↔ outside this
       timeframe, widen the window", which is the thing a reader can act on. Everything beyond t0..t1 is
       counted and never drawn. Same indexed reads either way. */
    const to = Date.now();
    // The deployer layer is the only one that costs the server a chain read, so it is only asked for
    // when it is switched on — and re-asked once, the moment somebody switches it on.
    const wantDev = !!(host._toggles && host._toggles.dev);
    try {
      const m = await fetch('/api/chart/markers?token=' + encodeURIComponent(host.dataset.token) +
        '&pair=' + encodeURIComponent(host.dataset.pair) + '&to=' + to +
        '&tf=' + encodeURIComponent(host.dataset.tf || '1h') + (wantDev ? '&dev=1' : ''),
        { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null);
      if (host._dead) return;   // the host was torn down while this was in flight (destroy): nothing to draw on
      if (m && m.types && host._data === d) { d.markers = m; host._devLoaded = wantDev; paint(host, true); renderLegend(host); }
    } catch { /* markers are an enhancement; a chart without them is still a chart */ }
  }

  /* ═══ the toggle row ═══ */
  function renderLegend(host) {
    /* No marker layer is read for a pool on another chain (loadMarkers returns before asking), so there is no legend to draw —
       not an empty one either. The host never gets an .oc-legend (see renderOnChainChart), and this guard stops every caller
       (each load, the 60 s re-ask, a legend click) from building five "none in this window" toggles over layers nobody read. */
    if (farChain(host)) return;
    const bar = host.querySelector('.oc-legend'); if (!bar) return;
    const d = host._data, sets = (d && d.markers && d.markers.types) || {};
    const notes = (d && d.markers && d.markers.notes) || {};
    const on = host._toggles;
    const rows = rowsNow(host), wide = (TF.find((t) => t[0] === (host.dataset.tf || '1h')) || TF[4])[1];
    const t0 = rows.length ? rows[0][0] : 0, t1 = rows.length ? Math.max(Date.now(), rows[rows.length - 1][0] + wide) : Date.now();
    // the window this chart has loaded: every one of these can be dragged to
    const count = (k) => (sets[k] || []).filter(m => m.t >= t0 && m.t <= t1).reduce((a, m) => a + (m.n || 1), 0);
    // Events the server found but this timeframe does not reach. A pool's first ten blocks are months
    // old on an established token, so "0" on a 7-day chart would read as "nobody sniped this" — which is
    // a different claim entirely, and not one we can make.
    const outside = (k) => (sets[k] || []).filter(m => m.t < t0 || m.t > t1).reduce((a, m) => a + (m.n || 1), 0);
    const anyOn = MARKER_ORDER.some(k => on[k]);
    bar.innerHTML = MARKER_ORDER.map(k => {
      const n = count(k), out = outside(k), note = notes[k === 'block0' ? 'chain' : k] || notes[k];
      const title = note ? note
        : n ? n + ' on this chart'
        : out ? out + ' — but outside this timeframe. Widen the window to see ' + (out === 1 ? 'it' : 'them') + '.'
        : 'none in this window';
      return '<button class="oc-mk' + (on[k] ? ' is-on' : '') + (n ? '' : ' is-empty') + '" type="button" data-tip="Shows or hides this kind of marker on the chart" data-mk="' + k + '"' +
        ' aria-pressed="' + !!on[k] + '" title="' + esc(title) + '">' +
        '<span class="oc-mk-g" aria-hidden="true">' + MARKERS[k].glyph + '</span>' + esc(MARKERS[k].label) +
        (n ? '<span class="oc-mk-n">' + n + '</span>' : out ? '<span class="oc-mk-n oc-mk-out">' + out + '↔</span>' : '') + '</button>';
    }).join('') +
      '<button class="oc-mk oc-mk-clean" type="button" data-tip="Turns every marker off, or all of them back on" data-mk="__clean" title="Hide every marker and just show the price">' +
      (anyOn ? '🧹 Clean chart' : '↩︎ Show markers') + '</button>';
  }

  function summarise(data) {
    const rows = data.rows || [];
    // nothing drawn: the status line says what the chart says ('Reading the chain…', 'Could not read…', the pool's own note)
    if (!rows.length) return data._msg || data.note || 'No trades to chart yet.';
    const first = rows[0][1], last = rows[rows.length - 1][4];
    const chg = first > 0 ? ((last - first) / first) * 100 : 0;
    return fmtPrice(last, quoteUsd(data), data.quote) + ' — ' + (Math.abs(chg) < 0.005 ? 'flat' : (chg > 0 ? 'up ' : 'down ') + Math.abs(chg).toFixed(2) + '%') +
      ' over this window' + (data.swaps != null ? ', from ' + data.swaps + (data.swaps === 1 ? ' on-chain swap' : ' on-chain swaps') : '') + '.';
  }

  function tableHTML(data) {
    const rows = (data.rows || []).slice(-40).reverse(), qu = quoteUsd(data), p = (v) => '<td>' + esc(fmtPrice(v, qu, data.quote)) + '</td>';
    if (!rows.length) return '';
    return '<table class="oc-table"><caption class="sr-only">Recent candles for this pair, newest first</caption>' +
      '<thead><tr><th scope="col">Time</th><th scope="col">Open</th><th scope="col">High</th><th scope="col">Low</th><th scope="col">Close</th><th scope="col">Volume</th><th scope="col">Swaps</th></tr></thead><tbody>' +
      rows.map((c) => '<tr><td>' + esc(whenOf(c[0])) + '</td>' + p(c[1]) + p(c[2]) + p(c[3]) + p(c[4]) +
        '<td>' + (!(c[5] > 0) ? '—' : esc(qu ? fmtUsd(c[5] * qu) : amt(c[5]) + ' ' + (data.quote || 'quote'))) + '</td><td>' + (c[6] || '—') + '</td></tr>').join('') + '</tbody></table>' + capNote(data);
  }

  /* ===== THE TAPE: recent transactions under the chart ==============================================
     Every row is one on-chain Swap the chart is already drawing — same logs, no extra chain reads. The
     hash links to the explorer, so any row can be checked against the chain in one click.

     THE THREE COLOURS, and why none of them is colour alone (WCAG 1.4.1): every wallet chip carries a
     word as well as a colour — "up" / "down" / "new" / "no entry here" — and the same word is in its
     title and its accessible name.
       blue   this row is that wallet's FIRST buy inside the window on screen
       green  the wallet is ahead on what it traded in this window, valued at the window's last price
       red    it is behind on the same measure
       grey   it sold without a visible buy, so there is no entry price here to judge it against */
  const short = (a) => (typeof a === 'string' && a.length > 12) ? a.slice(0, 6) + '…' + a.slice(-4) : (a || '');
  /* The word is the signal; the colour repeats it. Every state below names itself in the chip, so the
     tape reads identically to somebody who cannot tell the colours apart (WCAG 1.4.1). */
  const STATE = {
    first:    { cls: 'is-first',   word: 'new',            tip: 'This address’s first buy inside the window on screen.' },
    up:       { cls: 'is-up',      word: 'up',             tip: 'Ahead across all of this address’s trades in the window, valued at the window’s last price, before gas and before any transfer tax the token charges.' },
    down:     { cls: 'is-down',    word: 'down',           tip: 'Behind across all of this address’s trades in the window, valued at the window’s last price, before gas and before any transfer tax the token charges.' },
    flat:     { cls: 'is-flat',    word: 'flat',           tip: 'Level across its trades in the window — what it put in and what it is worth now come out the same.' },
    'no-buy': { cls: 'is-unknown', word: 'no entry here',  tip: 'This address sold without buying inside the window, so there is no entry price here to judge it against.' },
    'sold-more': { cls: 'is-unknown', word: 'bag from before', tip: 'This address sold more than it bought inside the window — the rest of that bag was acquired somewhere this window cannot see, at a price we do not know, so no profit is claimed.' },
    'no-mark': { cls: 'is-unknown', word: 'no price yet',  tip: 'There is no last price in this window to value the position against.' },
    contract:   { cls: 'is-unknown', word: 'contract',           tip: 'A router, an aggregator or the next pool on a multi-hop route — not a person’s own address, so nothing here is called anyone’s profit.' },
    unreadable: { cls: 'is-unknown', word: 'address unreadable', tip: 'This log did not carry a readable address.' },
  };
  const stateFor = (tr) => STATE[tr && (tr.basis === 'ok' ? tr.state : tr.basis)] || STATE['no-buy'];
  /* A tape nobody followed. Ethereum's and Solana's trades come from GeckoTerminal (lib/multichain.js), which says who traded
     but not what each address paid or took over the window, so the server sends `traders: null`. Before this every such row
     fell through stateFor(null) to "no entry here — sold without buying", a verdict about each address that was never
     measured. Outside STATE on purpose, so no server state word can ever map onto it. */
  const UNFOLLOWED = { cls: 'is-unknown', word: 'not followed', tip: 'Profit and loss are followed only where this site reads a pool’s swaps itself, on Robinhood Chain.' };
  /* Amounts are printed to significant figures, never to a fixed number of decimals: a real trade of
     0.0000004 tokens rounded to "0" is a figure that is not on the chain. */
  function amt(v) {
    if (!(v > 0)) return '0';
    if (v < 0.000001) return '<0.000001';
    if (v >= 1000) return Math.round(v).toLocaleString('en-US');
    return String(Number(v.toPrecision(4)));
  }
  function tapeHTML(data, host) {
    const rows = data.trades || [];
    if (!rows.length) return '';
    /* Followed = the home chain's own tape: every address's buys and sells over the window, read from the pair's Swap logs,
       which is what the up / down / new / no-entry words are measured from. A `traders: null` answer (another chain's tape,
       from GeckoTerminal) — or any pool on another chain, whatever its answer carries — is not followed: no row is given a
       verdict, and no "paid to the contract" count is printed for a tape where nobody counted. `tapeAddr: 'signer'` says the
       address on each row is the transaction's signer rather than whoever the pool paid, and the column says so too. The
       home chain's strings below are exactly what they were. */
    const followed = data.traders != null && !farChain(host);
    const signer = !followed && data.tapeAddr === 'signer';
    const far = farChain(host) || data.via === 'geckoterminal';
    const traders = data.traders || {};
    const exp = typeof data.explorer === 'string' ? data.explorer.replace(/\/+$/, '') : '';
    // the explorer's paths differ by chain (Solscan reads /account/, not /address/); the server says which
    const pAddr = (data.explorerPaths && data.explorerPaths.address) || '/address/', pTx = (data.explorerPaths && data.explorerPaths.tx) || '/tx/';
    const qsym = data.quote || '';
    const pct = (v) => (v == null || !isFinite(v)) ? '' : (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(Math.abs(v) < 10 ? 2 : 1) + '%';
    const body = rows.map((r) => {
      const tr = followed ? ((r.wallet && traders[r.wallet]) || null) : null;
      const st = !r.wallet ? STATE.unreadable : !followed ? UNFOLLOWED : (r.firstBuy ? STATE.first : stateFor(tr));
      const when = Number.isFinite(r.ts) ? new Date(r.ts).toISOString().slice(5, 16).replace('T', ' ') : '—';
      const side = r.isBuy ? 'Buy' : 'Sell';
      const walletTxt = r.wallet ? short(r.wallet) : 'unreadable';
      // "a contract" is only ever said where the tape was followed: elsewhere nobody checked which addresses are contracts
      const note = !followed ? (signer ? ' This is the address that signed the transaction.' : '')
        : (r.viaContract || (tr && tr.basis === 'contract')) ? ' This is a contract — a router, an aggregator or another pool — not a person’s own address.' : '';
      const pnlTxt = (followed && !r.firstBuy && tr && tr.basis === 'ok' && tr.pnlPct != null) ? pct(tr.pnlPct) : '';
      const wcell = r.wallet
        ? '<a class="oc-w ' + st.cls + '" href="' + esc(exp + pAddr + r.wallet) + '" target="_blank" rel="noopener"' +
          ' title="' + esc(st.tip + note + ' Opens this address on the explorer.') + '">' +
            '<span class="oc-w-a">' + esc(walletTxt) + '</span>' +
            '<span class="oc-w-s">' + esc(st.word) + (pnlTxt ? ' ' + esc(pnlTxt) : '') +
              (pnlTxt ? '<span class="sr-only"> across all of this address’s trades in the window, not this one row</span>' : '') +
            '</span>' +
          '</a>'
        : '<span class="oc-w ' + st.cls + '" title="' + esc(followed ? st.tip : 'The chart source’s record of this trade carried no readable address.') + '"><span class="oc-w-a">' + esc(walletTxt) + '</span></span>';
      const hcell = r.hash
        ? '<a class="oc-tx" href="' + esc(exp + pTx + r.hash) + '" target="_blank" rel="noopener"' +
          ' title="Opens this transaction on the chain explorer">' + esc(short(r.hash)) + ' ↗</a>'
        : '—';
      return '<tr class="' + (r.isBuy ? 'is-buy' : 'is-sell') + '">' +
        '<td>' + esc(when) + '</td>' +
        '<td><span class="oc-side">' + side + '</span></td>' +
        '<td class="oc-num">' + esc(amt(r.tok)) + '</td>' +
        '<td class="oc-num">' + esc(amt(r.quote)) + (qsym ? ' ' + esc(qsym) : '') + '</td>' +
        '<td>' + wcell + '</td>' +
        '<td>' + hcell + '</td></tr>';
    }).join('');
    /* The window is described from the rows that were ACTUALLY read, not from the hours that were asked
       for: at a one-second candle the request is a fraction of an hour, and rounding that to hours told
       the reader the figures covered "the last 0 hours". */
    const span = (data.tapeFrom != null && data.tapeTo != null) ? Math.max(0, data.tapeTo - data.tapeFrom) : null;
    const win = span == null ? 'this window'
      : span >= 36e5 * 36 ? Math.round(span / 864e5) + ' days'
      : span >= 36e5 ? (Math.round(span / 36e5) === 1 ? 'hour' : Math.round(span / 36e5) + ' hours')
      : Math.max(1, Math.round(span / 6e4)) + (Math.max(1, Math.round(span / 6e4)) === 1 ? ' minute' : ' minutes');
    const readAt = Number.isFinite(data.tapeAt) ? new Date(data.tapeAt).toISOString().slice(11, 16) + ' UTC' : null;
    if (!followed) {
      /* Another chain's tape: what the address is, that no verdict is given and why, and where the rows came from. Its rows
         ARE asked for again with the chart (each re-ask redraws the tape), so the home chain's "they do not follow the live
         price" is not said here — there is no live price on such a chart to follow. */
      return '<div class="oc-tape-scroll">' +
        '<table class="oc-tape"><caption class="sr-only">Recent transactions for this pool as the chart source records them, newest first. Each row links to the transaction and ' + (signer ? 'the address that signed it' : 'the address shown') + ' on the block explorer.</caption>' +
        '<thead><tr><th scope="col">Time (UTC)</th><th scope="col">Side</th><th scope="col">Tokens</th><th scope="col">Value</th><th scope="col">' + (signer ? 'Signer' : 'Address') + '</th><th scope="col">Transaction</th></tr></thead>' +
        '<tbody>' + body + '</tbody></table></div>' +
        '<p class="oc-tape-note">' +
        (signer ? 'The address shown is the one that signed the transaction — not necessarily the one the tokens or the proceeds went to. '
          : 'The address shown is the one the chart source records for the trade. ') +
        'Profit and loss are followed only where this site reads a pool’s swaps itself, on Robinhood Chain, so every address here is marked <b class="oc-k">not followed</b> and no profit or loss is claimed for anyone. ' +
        (readAt ? 'Rows read at ' + esc(readAt) + ' — they are asked for again with the chart. ' : '') +
        'Figures are best-effort from ' + (far ? 'GeckoTerminal’s' : 'the chart source’s') + ' record of public chain data over this window only. They are not a guarantee, not an audit and not advice, and copying a wallet’s trades can lose you money.' +
        '</p>';
    }
    const viaN = Number.isFinite(data.tapeViaContract) ? data.tapeViaContract : null;
    const viaLine = viaN == null ? ''
      : viaN === 0 ? 'None of these rows was paid to the contract that called the swap. '
      : viaN + ' of these ' + rows.length + ' rows ' + (viaN === 1 ? 'was' : 'were') + ' paid to the contract that called the swap — a router or a bot, not a person’s own address. ';
    return '<div class="oc-tape-scroll">' +
      '<table class="oc-tape"><caption class="sr-only">Recent on-chain transactions for this pair, newest first. Each row links to the transaction and the paid address on the block explorer.</caption>' +
      '<thead><tr><th scope="col">Time (UTC)</th><th scope="col">Side</th><th scope="col">Tokens</th><th scope="col">Value</th><th scope="col">Address paid</th><th scope="col">Transaction</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div>' +
      '<p class="oc-tape-note">' +
      'The address shown is the one the pool paid: on a buy whoever received the tokens, on a sell whoever received the proceeds. ' +
      esc(viaLine) + 'Rows marked <b class="oc-k">contract</b> were paid to a router, an aggregator or the next pool on a multi-hop route, so no profit is attributed to them. ' +
      'The transaction link shows who signed it. ' +
      '<b class="oc-k is-first">new</b> (blue) is that address’s first buy inside the window; ' +
      '<b class="oc-k is-up">up</b> (green) and <b class="oc-k is-down">down</b> (red) are ahead or behind across all of that address’s trades in the last ' + esc(win) + ', ' +
      'valued at the window’s last price — before gas, and before any transfer tax the token itself charges. ' +
      '<b class="oc-k">flat</b>, <b class="oc-k">no entry here</b> and <b class="oc-k">bag from before</b> (grey) mean no profit is claimed: the window does not contain a whole entry price, because the address sold tokens it did not buy here. ' +
      (readAt ? 'Rows read at ' + esc(readAt) + ' and they do not follow the live price above — change timeframe or reload to read them again. ' : '') +
      'Figures are best-effort from public chain data over this window only. They are not a guarantee, not an audit and not advice, and copying a wallet’s trades can lose you money.' +
      '</p>';
  }

  /* Ask for the history again later — but only while someone can see the chart. A hidden tab, or a chart
     scrolled out of view, checks again every 15 s without touching the network until it is shown. */
  function againLater(host, seq, ms) {
    clearTimeout(host._againTimer);
    host._reasking = true;               // what the stale line may promise: it says "asks again" only while this holds
    const fire = () => {
      if (host._dead || seq !== host._seq || !host.isConnected) return;
      if (document.hidden || host._visible === false) { host._againTimer = setTimeout(fire, 15000); return; }
      load(host, { again: true });
    };
    host._againTimer = setTimeout(fire, ms);
  }
  /* How a failed history read is asked for again. The server says when the chain is not answering ({ retry: true },
     sent as a 200 so nothing in between can swap its words for an error page): that is asked again after 5, 10 and
     15 seconds, then once a minute while the chart is on screen. An answer with no JSON at all (Cloudflare's own
     "error code: 502" when the server could not be reached) is asked again three times, then left. This site's own
     "slow down" (429) waits a minute. Anything else is the server's last word and is shown as it is. */
  function retryAfterFailure(host, seq, status, kind) {
    // each kind keeps its own count: three edge failures end the edge retries, not the chain's once-a-minute ones
    const n = kind === 'edge' ? (host._edgeRetries = (host._edgeRetries || 0) + 1) : (host._retries = (host._retries || 0) + 1);
    if (kind !== 'edge') host._edgeRetries = 0;
    const d0 = host._data || {};
    // a stale chart past the age the server allows is not shown any longer: the failure message takes its place
    if (d0.stale && d0._staleAt && d0.staleMaxMs && Date.now() - d0._staleAt > d0.staleMaxMs) { host._data = { rows: [] }; if (host._fc) host._fc.clear(); }
    const stale = !!(host._data && host._data.stale);
    let wait = 0;
    if (kind === 'chain') wait = n <= 3 ? 5000 * n : 60000;
    else if (kind === 'edge') wait = n <= 3 ? 5000 * n : stale ? 60000 : 0;   // a stale chart on screen keeps its promise to ask again
    else if (kind === 'slow') wait = 60000;
    const what = kind === 'slow' ? 'This network is sending too many requests just now'
      : kind === 'edge' ? 'The site could not be reached just now' : silentWords(host);   // another chain's "chain" read is GeckoTerminal's
    status.textContent = '⚠️ ' + what + (wait ? ' — trying again in ' + (wait >= 60000 ? 'a minute' : Math.round(wait / 1000) + ' seconds') + '.' : '. Reload the page to try again.');
    host._data._msg = what + ' — the explorer link above still works.';
    if (!wait) host._reasking = false;
    paint(host, true);
    if (wait) againLater(host, seq, wait);
  }
  /* ═══ the pool average (owner, 2026-12-09: "have the prices of charts be an aggregate average of … all liquidity pools
     available … and also allow people to see individually like it is now but as a secondary option") ═══
     A pool chart opens on the average of the token's pools. The server (lib/poolavg.js) picks the pools that count, weighs
     each by its size, and answers with the averaged candles and an `avg` block naming every pool in the average and every
     pool left out, with the reason. "This pool" charts the opened pool alone, as before. "Pools" lists them all, and any
     one can be charted alone from the list. The choice between the average and one pool is remembered (jsi:chart-avg);
     a pool picked from the list is this chart's only. The trades, markers and wallet figures are always one pool's own. */
  const AVG_KEY = 'jsi:chart-avg', AVG_OUT_SHOWN = 4;
  const avgPref = () => { try { return localStorage.getItem(AVG_KEY) !== '0'; } catch { return true; } };
  const avgOn = (host) => host.dataset.avg !== '0';
  // truly an average of two pools or more: only then do the live price, the patterns and an alert read the average
  const avgMany = (host) => { const a = host._data && host._data.avg; return !!(avgOn(host) && a && a.on && a.n > 1); };
  function avgListHTML(host) {
    const d = host._data || {}, a = d.avg;
    if (!a) return '<p class="oc-avg-say">The pools are listed once the chart has been read.</p>';
    const usd = quoteUsd(d);
    // two pools of one pair on one exchange share a name (two fee tiers), so the address is said as well
    const row = (p, inIt) => '<li><span><b>' + esc(p.name || 'Pool ' + short(p.pool)) + '</b>' + (p.dex ? ' · ' + esc(p.dex) : '') + (p.name ? ' · ' + esc(short(p.pool)) : '') +
      ' · ' + (p.reserveUsd > 0 ? fmtUsd(p.reserveUsd) + ' in it' : 'size not read') +
      (inIt && a.n > 1 && p.share != null ? ' · ' + Math.round(p.share * 100) + '% of the average' : '') +
      (inIt && p.last > 0 ? ' · last ' + esc(fmtPrice(p.last, usd, d.quote)) : '') +
      (inIt ? '' : ' · <i>' + esc(p.why || 'left out') + '</i>') + '</span>' +
      (p.own ? '<i class="oc-avg-me">' + (a.on ? 'the pool you opened' : 'charted now') + '</i>'
        : '<button class="oc-mk" type="button" data-avg-pool="' + esc(p.pool) + '" data-tip="Charts this one pool’s own trades alone">Chart alone</button>') + '</li>';
    const head = a.n > 1 ? (a.on ? 'The average is ' + a.n + ' pools, each counted by its size.' : 'This pool alone. The average would be ' + a.n + ' pools, each counted by its size.')
      : (a.on ? '' : 'This pool alone. ') + (a.why || 'The average is this pool.');
    // the left-out pools come largest first: the first few are shown, the rest sit behind one disclosure (a busy token has thirty)
    const outs = a.out || [], first = outs.slice(0, AVG_OUT_SHOWN), rest = outs.slice(AVG_OUT_SHOWN);
    return '<p class="oc-avg-say">' + esc(head) + '</p><ul class="oc-avg-list">' + a.pools.map((p) => row(p, true)).join('') + '</ul>' +
      (outs.length ? '<p class="oc-avg-say">Left out of the average:</p><ul class="oc-avg-list">' + first.map((p) => row(p, false)).join('') + '</ul>' +
        (rest.length ? '<details class="oc-avg-more"><summary>' + rest.length + ' more left out</summary><ul class="oc-avg-list">' + rest.map((p) => row(p, false)).join('') + '</ul></details>' : '') : '') +
      '<p class="oc-avg-say">An average is worked out here: no pool printed exactly this price. The trades and markers below are one pool’s own. Not advice.</p>';
  }
  function renderAvg(host) {
    const bar = host.querySelector('.oc-avg'), box = host.querySelector('.oc-avg-box');
    if (!bar || !box) return;
    const a = host._data && host._data.avg, on = avgOn(host), n = a && a.n ? a.n : null, away = !!host._home && host._home !== host.dataset.pair;
    // the row is rebuilt, so the control that had the keyboard gets it back (a press inside the list hands it to "Pools")
    const had = document.activeElement && bar.contains(document.activeElement) ? document.activeElement : null;
    const key = host._avgFocus || (had ? (had.dataset.avg != null ? '[data-avg="' + had.dataset.avg + '"]' : had.hasAttribute('data-avg-home') ? '[data-avg-home]' : '[data-avg-list]') : null);
    bar.innerHTML =
      '<button class="lm-range" type="button" data-avg="1" aria-pressed="' + on + '" data-tip="Charts one price from this token’s pools, each counted by its size">Average' + (n ? ' · ' + n + ' pool' + (n === 1 ? '' : 's') : '') + '</button>' +
      '<button class="lm-range" type="button" data-avg="0" aria-pressed="' + !on + '" data-tip="Charts this one pool’s own trades alone, as before">This pool</button>' +
      '<button class="lm-range" type="button" data-avg-list aria-expanded="' + !!host._avgOpen + '" data-tip="Lists the pools in the average, and those left out and why">Pools ' + (host._avgOpen ? '▴' : '▾') + '</button>' +
      (away ? '<button class="lm-range" type="button" data-avg-home data-tip="Goes back to the pool this chart opened on">↩ First pool</button>' : '');
    box.hidden = !host._avgOpen;
    const more = box.querySelector('.oc-avg-more'), wide = !!(more && more.open);
    box.innerHTML = host._avgOpen ? avgListHTML(host) : '';
    if (wide) { const m = box.querySelector('.oc-avg-more'); if (m) m.open = true; }
    if (key) { const f = bar.querySelector(key) || bar.querySelector('[data-avg-list]'); if (f) f.focus({ preventScroll: true }); }
    host._avgFocus = null;
  }

  async function load(host, opts) {
    // a re-ask of the same timeframe (a retry, or a stale chart's refresh) keeps the reader's zoom and words
    const again = !!(opts && opts.again);
    const pair = host.dataset.pair, token = host.dataset.token;
    if (!pair || !token) return;
    const tf = host.dataset.tf || '1h';
    /* EVERY load is stamped, and only the newest one is allowed to land. There was no sequencing here:
       whichever fetch resolved LAST wrote host._data, so switching timeframes quickly — or switching to
       a fast one while a slow one was still in flight — left the chart drawing the previous timeframe's
       candles under the new timeframe's label, with the button row and the axis both insisting otherwise.
       Reproduced by clicking through 5m → 1h → 15m → 1m → 1s: two of the five drew the previous payload.
       It is the timeframe SWITCH that is racy, so the guard belongs on the switch, not on the poll. */
    const seq = host._seq = (host._seq || 0) + 1;
    clearTimeout(host._againTimer);
    const status = host.querySelector('.oc-status');
    if (!again) {
      host._retries = 0;                 // a new timeframe gets its own retries
      host._sayNow = true;               // a fresh load (first paint or a timeframe change) is always announced
      stopTicking(host);                 // the old timeframe's live tick must not keep drawing under the new button
      status.textContent = readingWords(host);   // 'Reading the chain…' at home; 'Reading GeckoTerminal…' for a pool on another chain
    } else if (host._retries) status.textContent = againWords(host);
    // another width or another pool: the last one's candles are not left under the new button, and the chart says what is being read
    if (!again) { const was = host._data || {}; host._data = { rows: [], _msg: readingWords(host) }; if (was.avg) host._data.avg = was.avg; host._hits = []; if (host._fc) host._fc.clear(); }
    let res = null, d = null;
    try {
      // a pool on another chain (owner, 2026-10-23) names its chain; the server draws its candles from GeckoTerminal
      const chainQ = host.dataset.chain && host.dataset.chain !== 'robinhood' ? 'chain=' + encodeURIComponent(host.dataset.chain) + '&' : '';
      res = await fetch('/api/chart?' + chainQ + 'pair=' + encodeURIComponent(pair) + '&token=' + encodeURIComponent(token) +
        '&tf=' + encodeURIComponent(tf) + '&hours=' + (HOURS[tf] || 168) + '&avg=' + (avgOn(host) ? '1' : 'list'), { credentials: 'same-origin' });   // the average of the token's pools, or this pool alone with the pools listed
      d = await res.json().catch(() => null);
    } catch {}
    if (host._dead || seq !== host._seq) return;      // torn down (destroy), or a newer timeframe was chosen while this was in flight: a failed OLD one must not land
    if (!res) return retryAfterFailure(host, seq, status, 'chain');            // the connection dropped
    if (!d) return retryAfterFailure(host, seq, status, 'edge');               // no JSON: the edge answered in the server's place
    if (d.retry) return retryAfterFailure(host, seq, status, 'chain');         // the chain is not answering just now
    if (res.status === 429) return retryAfterFailure(host, seq, status, 'slow');
    if (d.error) { host._reasking = false; status.textContent = '⚠️ ' + d.error; host._data._msg = d.error; paint(host, true);
      /* GeckoTerminal's last word on a pool it does not chart — `retry: false` is a miss (a 404), not a busy signal — so its
         chart view leaves the switch too: an iframe of the same pool from the same site would show the same nothing. The
         Dexscreener view stays; the error answer says nothing about that listing. The home chain's answers carry no retry
         flag on a plain error and are not switches' concern here. */
      if (farChain(host) && d.retry === false) markSources(host, { geckoterminal: false });
      return;
    }
    // a width this pool is not drawn at (GeckoTerminal's finest candle is a minute): the chart moves to the one it was answered in
    if (d.tf && d.tf !== tf && TF.some((t) => t[0] === d.tf)) { host.dataset.tf = d.tf; if (host._fc) host._fc.set({ tf: d.tf }); else load(host); return; }
    d.rows = rowsOf(d);
    if (again && d.via && host._data && host._data.tf === d.tf && avgSame(host._data, d)) carry(host._data.rows, d.rows);
    // the answer says which sites list this pool (another chain's does; see markSources): the switch follows it, not an assumption
    if (farChain(host) && d.sources) markSources(host, d.sources);
    if (d.stale) d._staleAt = Date.now() - (Number(d.ageMs) || 0);   // the server measured the age; count on from it here
    /* An empty window is a fact about the pool only where the swaps were read from the pool itself. At home an empty answer IS
       the chain's own Swap logs saying nobody traded; elsewhere it is GeckoTerminal having no candles, which says nothing
       about whether anyone traded — so a far host says that, whatever the answer's own note claims. */
    d._msg = !(farChain(host) || d.via) ? (d.note || 'No swaps on this pool in this window. The pool exists; nobody traded it.')
      : !d.rows.length ? 'GeckoTerminal has no candles for this pool in this window — that says nothing about whether it traded.'
      : (d.note || null);
    // coming back from a failure, or a stale chart turning fresh (or the reverse), is said at once
    if (host._retries || !!d.stale !== !!(host._data && host._data.stale)) host._sayNow = true;
    host._retries = 0; host._edgeRetries = 0; host._reasking = false;
    // markers come from this site, not the chain: a re-ask of the same timeframe keeps the ones already drawn
    if (again && host._data && host._data.markers && host._data.tf === d.tf) { d.markers = host._data.markers; d._devLoaded = host._data._devLoaded; }   // same window only
    /* A stale chart is the server's last good one, sent because the chain is not answering just now. It is drawn —
       a chart from a few minutes ago beats an empty box — the status line says how old it is (see paint, which
       works the age out from the server-measured ageMs every time it draws), and it is asked for again every minute until a fresh
       one comes back. */
    if (d.stale) againLater(host, seq, 60000);
    host._data = d; host._readAt = Date.now(); host._moved = false;
    show(host, !again);
    paint(host);
    renderAvg(host);
    // a table or a home-chain tape someone has open is left as it is while the chart reads its candles again behind it
    const held = (q) => { const x = again && host.querySelector(q); return !!(x && x.open); };
    const tbl = host.querySelector('.oc-table-wrap');
    if (tbl && !held('.oc-numbers')) tbl.innerHTML = tableHTML(d);
    const tape = host.querySelector('.oc-tape-wrap');
    if (tape && (fromGT(host) || !held('.oc-trades'))) {
      tape.innerHTML = tapeHTML(d, host);
      const det = host.querySelector('.oc-trades');
      // no swaps in the window → no tape to open, so the disclosure goes away rather than opening on nothing
      if (det) det.hidden = !(d.trades && d.trades.length);
      /* A box that scrolls has to be reachable from a keyboard, and named when it is — but a tape that
         fits must not leave a dead tab stop behind, so this is decided from the rendered width. */
      requestAnimationFrame(() => fitTape(host));
    }
    renderLegend(host);
    if (!farChain(host)) saySource(host);
    if (!(again && d.markers)) loadMarkers(host);
    if (!again && host._fc) host._fc.refresh();   // the patterns of the new candles (they are asked for again by themselves after that)
    /* No live tick on a stale chart: it would join today's price to a chart from minutes ago with a
       straight line across a stretch nobody read. The tick starts again with the next fresh chart. */
    if (d.stale) stopTicking(host); else startTicking(host);
    if (!again && !d.stale) widen(host, seq, d);
  }
  /* GeckoTerminal's newest candle is a minute or more behind the pool. The candles the live price has drawn since (they have no
     volume: a price does not say how much was traded) stay on the end of a fresh answer until it has them itself. */
  const avgSame = (a, b) => !!(a.avg && a.avg.on && a.avg.n) === !!(b.avg && b.avg.on && b.avg.n) && (a.avg ? a.avg.n : 1) === (b.avg ? b.avg.n : 1);
  function carry(was, rows) {
    const last = rows[rows.length - 1]; if (!last || !was) return;
    for (const c of was) if (c[0] > last[0] && c[5] == null) rows.push(c.slice());
  }
  /* A pool that hardly trades has a candle or two in a week of hours: the chart then opens on a month of four-hour candles, if
     that shows more of them. Asked once, of a chart whose width nobody has chosen yet. */
  async function widen(host, seq, d) {
    if (host._width || d.tf !== '1h' || !d.rows.length || d.rows.length >= 12) return;
    host._width = true;
    const far = farChain(host) ? 'chain=' + encodeURIComponent(host.dataset.chain) + '&' : '';
    const w = await fetch('/api/chart?' + far + 'pair=' + encodeURIComponent(host.dataset.pair) + '&token=' + encodeURIComponent(host.dataset.token) + '&tf=4h&hours=' + HOURS['4h'] + '&avg=' + (avgOn(host) ? '1' : 'list'), { credentials: 'same-origin' }).then((r) => r.json()).catch(() => null);
    if (host._dead || seq !== host._seq || !host._fc || !w || rowsOf(w).length <= d.rows.length) return;
    host._fc.set({ tf: '4h' });
  }

  /* Where a home-chain pool's candles come from is known once its answer is (or the visitor picks another pool from the list):
     the chart's own label, its one-second width, the switch above and the note under it all follow. */
  const srcSays = (host, far) => {
    if (!far) return ['⛓️ on-chain · live', 'History from this pair contract’s own Swap events; the live price from its reserves, every ' + Math.round(Math.max(1000, Number(host.dataset.poll) || 1000) / 1000) + 's'];
    const L = host._live, cs = 'Candles and trades for this pool from GeckoTerminal, drawn by this site and asked for again ' + farEveryWords(host) + ' (GeckoTerminal’s data, cached up to 90 s)';
    if (!L || !L.src) return ['📊 GeckoTerminal · ' + farEveryWords(host), cs];
    const s = Math.round(L.every / 1000);
    return L.src === 'chain' ? ['📊 GeckoTerminal · ⛓️ live price', cs + '. The price between them is read from the pool on the chain, every ' + s + ' s']
      : ['📊 GeckoTerminal · price every ' + s + ' s', cs + '. The price between them is Dexscreener’s, up to ' + Math.round(L.lag / 1000) + ' s old'];
  };
  function saySource(host) {
    const far = fromGT(host), put = (el, text, tip) => { if (el && el.textContent !== text) { el.textContent = text; if (tip) el.setAttribute(el.hasAttribute('data-tip') ? 'data-tip' : 'title', tip); } };
    const why = srcSays(host, far)[1], lv = host._live && host._live.src, one = host.querySelector('[data-tf="1s"]'), wrap = host.closest('.chart-switch');
    const src = host.querySelector('.oc-src'); if (src) src.title = why;   // its words are paint()'s: they say a kept copy's age
    if (one) one.hidden = far;   // GeckoTerminal's finest candle is a minute
    if (!wrap) return;
    put(wrap.querySelector('[data-chartsrc="onchain"]'), far ? '📊 Candles' : '⛓️ On-chain', far ? 'Candles and trades for this pool from GeckoTerminal, drawn by this site — nothing loads in your browser from another company' : 'Our own chart, drawn from this pool’s swaps on the chain — nothing loads from another company');
    const n = wrap.querySelector('.np-chart-note'), w = n && n.firstChild;
    if (w && w.nodeType === 3) w.nodeValue = far ? 'Candles and trades from GeckoTerminal for this pool, drawn here; asked for again every minute (GeckoTerminal’s data, cached up to 90 s).' + (lv === 'chain' ? ' Live price from the pool itself.' : lv ? ' Price between them from Dexscreener.' : '') : 'Built live from on-chain swaps.';
  }
  /* The candles handed to the chart: `fresh` is another width or another pool, so the chart opens on it; the same chart read
     again keeps the visitor's place. A live price newer than the read stays on the end of it. */
  function show(host, fresh) {
    const d = host._data; if (!host._fc || !d || !d.candles) return;
    host._fc.put(d.rows, fresh);
    const s = host._spot; if (s && s.pair === host.dataset.pair && s.avg === avgMany(host) && s.at > (d.tapeAt || Infinity)) host._fc.tick(s.at, s.price, s.movedAt > d.tapeAt);
  }
  // `quiet` draws the picture again and leaves the words: a marker switched on or off must not restart the status line
  function paint(host, quiet) {
    const d = host._data; if (!d) return;
    if (host._fc) host._fc.redraw();
    if (quiet) return;
    // an old chart says so before anything else: the server marks it `stale`, with `asOf`, when the chain is not answering
    // a stale chart's age is worked out here on every draw (from the server's ageMs), so it never freezes at the minute it arrived
    const ago = d.stale && (d._staleAt || d.asOf) ? Math.max(1, Math.round((Date.now() - (d._staleAt || d.asOf)) / 60000)) : 0;
    const sum = (ago ? '⚠️ ' + silentWords(host) + ', so this is the chart as it stood ' + ago + ' minute' + (ago === 1 ? '' : 's') + ' ago. ' + (host._reasking ? 'This page asks again every minute while you are looking at it. ' : 'Reload the page to try again. ') : '') + (avgMany(host) ? 'Average of ' + d.avg.n + ' pools. ' : '') + summarise(d);
    const srcChip = host.querySelector('.oc-src');
    const far = fromGT(host);   // GeckoTerminal's candles, not a live reserves read
    const dot = host.querySelector('.fc-dot'), sp = host._spot, fresh = !ago && !!sp && sp.pair === host.dataset.pair && Date.now() - sp.read < Math.max(10000, 3 * ((host._live && host._live.every) || Number(host.dataset.poll) || 1000));
    if (dot) dot.className = 'fc-dot' + (fresh ? ' is-on' : '');   // lit while the price is being read
    if (srcChip) srcChip.textContent = ago ? (far ? '📊 GeckoTerminal · as of ' : '⛓️ on-chain · as of ') + new Date(d._staleAt || d.asOf).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : srcSays(host, far)[0];
    /* F004: this is a polite live region, and paint() runs on every 1s poll tick — so a screen reader was
       read the whole summary sentence once a second for as long as the chart was on screen. The canvas
       label follows every repaint silently; the SPOKEN line only changes when the summary text actually
       changed, and live ticks re-announce at most once every 30s. A timeframe load resets the throttle so
       "switch to 1d" is spoken at once. */
    if (host._fc) host._fc.canvas.setAttribute('aria-label', sum + ' Arrow keys move and zoom the chart, Home puts it back.');
    const st = host.querySelector('.oc-status');
    const nowMs = Date.now();
    if (st.textContent !== sum && (!host._saidAt || nowMs - host._saidAt >= 30000 || host._sayNow)) { st.textContent = sum; host._saidAt = nowMs; host._sayNow = false; }
    const rows = d.rows || [], up = !rows.length || rows[rows.length - 1][4] >= rows[0][1];
    host.classList.toggle('is-up', up); host.classList.toggle('is-down', !up);
  }

  /* ---------- the 1-second live tick ----------
     Polls a spot-price endpoint that costs ONE eth_call and is coalesced+cached server-side, not the
     full history endpoint. Stops entirely when the tab is hidden or the chart scrolls out of view,
     because a chart nobody is looking at should not be polling anything. */
  function startTicking(host) {
    stopTicking(host);
    const pair = host.dataset.pair, token = host.dataset.token;
    /* Candles from GeckoTerminal are asked for again once a minute at most, and only while someone can see the chart (served from
       the server's cache between refreshes). The price between them is read below, like any other pool's (owner, 2026-12-13). */
    const gecko = fromGT(host);
    if (gecko) host._again = setInterval(() => { if (!document.hidden && host.isConnected && host._visible) load(host, { again: true }); }, farEveryMs(host));   // the same chart read again: the visitor's place on it is kept
    let missed = 0; const mine = host._ticker;   // another width or another pool starts a ticker of its own: an answer to this one is then nobody's
    const tick = async () => {
      if (document.hidden || !host.isConnected || !host._visible) return;
      const avg = avgMany(host);
      try {
        // while the chart is the average of two pools or more, the price between candles is their average too
        const res = await fetch('/api/price?' + poolQuery(host) + (avg ? '&avg=1' : ''),
          { credentials: 'same-origin' });
        const r = await res.json().catch(() => null);
        if (host._dead || host._ticker !== mine) return;   // torn down mid-tick (destroy): the interval is already cleared, this answer is nobody's
        if (host.dataset.pair !== pair || avgMany(host) !== avg) return;   // the chart has moved to another pool, or to or from the average: this price is not its
        if (gecko && res.ok && r && r.every > 0) {
          const was = host._live; host._live = { every: r.every, src: r.price > 0 ? r.src : was && was.src, lag: r.lag || 0 };
          if (!was || was.src !== host._live.src) saySource(host);
          if (!was || was.every !== r.every) pace(r.every);   // as often as the price can change where it is read
        }
        // an average is of every pool in it: one that could not be read just now would move the price with nobody trading
        const part = gecko && avg && r && r.price > 0 && r.pools !== host._data.avg.n;
        if (part) { /* the next one */ }
        else if (res.ok && r && r.price > 0 && host._data) {
          missed = 0;
          /* The pool's price stands still until somebody trades, so a price that differs from the LAST ONE READ is a trade. The first
             one read has only the newest candle to be held against, and a trade is struck a fee and its own impact away from where it
             leaves the pool: that alone is no trade, so it makes no candle. */
          const at = r.at || Date.now(), rows = host._data.rows || [], s = host._spot, was = s && s.pair === pair && s.avg === avg ? s : null, moved = !!was && was.price !== r.price;
          if (r.ethUsd) host._data.ethUsd = r.ethUsd;
          if (r.quoteUsd !== undefined) host._data.quoteUsd = r.quoteUsd;   // null is an answer: no dollars
          if (r.quote) host._data.quote = r.quote;
          host._spot = { at, read: Date.now(), price: r.price, pair, avg, movedAt: moved ? at : was ? was.movedAt : 0 };
          if (host._fc && rows.length) host._fc.tick(at, r.price, moved);
          if (moved || (!was && rows.length && Math.abs(r.price / rows[rows.length - 1][4] - 1) > 0.02)) host._moved = true;
          paint(host);
          /* A price says where the pool stands, not what was traded: once it has moved, the swaps are read again (a minute apart
             at most), so the candles made since carry their own highs, lows and volume. */
          if (!gecko && host._moved && Date.now() - (host._readAt || 0) >= REREAD_MS) { host._moved = false; host._readAt = Date.now(); load(host, { again: true }); }
        } else if (++missed === (gecko ? 8 : 3)) {   // a pool read with the others is asked half as often, and its node is let rest when it refuses
          /* Three in a row is an outage, not a blip. A 429 body carries `error`, not `why`, so the old
             shape matched neither branch: `missed` never moved, the green live chip stayed lit, and the
             chart quietly stopped updating while still claiming to be live. */
          host.querySelector('.oc-status').textContent = res.status === 429
            ? '⚠️ Live price paused — too many requests from this network. The candles are still here.'
            : '⚠️ Live price paused: ' + ((r && (r.why || r.error)) || 'chain read failed') + '.';
        }
      } catch { if (++missed === 3) host.querySelector('.oc-status').textContent = '⚠️ Live price paused — connection trouble.'; }
    };
    /* Charts on a page that is mostly read, rather than watched, can say so with data-poll. Two charts
       polling once a second is 120 requests a minute from one visitor against a 240/min bucket — the
       landing page asks for 5s instead, and the chip below the chart is written to match. */
    /* The candle width wins over data-poll at the short end. A page that asked for a calm 5s poll was
       asking on behalf of a 1h chart; somebody who has switched that chart to 1s is watching it, and a
       one-second candle refreshed every five seconds is stale four times out of five. The 1000ms floor
       still holds, and the visibility gate above means a chart nobody is looking at polls nothing. */
    const pollMs = TF_POLL[host.dataset.tf] || Number(host.dataset.poll) || 1000;
    const pace = (ms) => { clearInterval(host._tick); host._tick = setInterval(tick, Math.max(1000, ms)); };
    pace(gecko ? (host._live && host._live.every) || 2000 : pollMs);
    tick();
  }
  function stopTicking(host) { clearInterval(host._tick); clearInterval(host._again); host._tick = host._again = null; host._ticker = (host._ticker || 0) + 1; const dot = host._dead ? null : host.querySelector('.fc-dot'); if (dot) dot.className = 'fc-dot'; }

  // One public entry point. Anywhere that used to embed a third-party chart calls this instead.
  window.renderOnChainChart = function (host) {
    if (!host || host._wired) { if (host && host._wired) load(host); return; }
    host._wired = true;
    host._dead = false;   // a host destroy() tore down can be wired again from scratch
    if (host.dataset.avg !== '0' && host.dataset.avg !== '1') host.dataset.avg = avgPref() ? '1' : '0';   // the average first, unless this reader chose one pool
    // the ⤢ in the head opens the full-screen view (app.js, ChartFull). Inside a .chart-switch the whole switch goes, so its
    // source buttons and Dexscreener / CoinGecko views go too; a chart on its own is its own unit
    if (!host.closest('[data-cf-unit]')) { host.setAttribute('data-cf-unit', ''); if (!host.hasAttribute('data-cf-title')) host.setAttribute('data-cf-title', 'Price chart'); }
    host.innerHTML =
      '<div class="oc-chart"></div>' +   // the Market Data chart, on this pool's candles (mounted below, once its code is here)
      '<p class="oc-status" role="status" aria-live="polite"></p>' +
      '<details class="oc-data oc-numbers"><summary>View the numbers</summary><div class="oc-table-wrap"></div></details>' +
      '<details class="oc-data oc-trades" hidden><summary>Recent transactions ⛓️</summary><div class="oc-tape-wrap"></div></details>';
    host._toggles = loadToggles();
    withFC((FC) => {
      if (host._dead || !host._wired || host._fc) return;
      if (!FC) { host.querySelector('.oc-status').textContent = '⚠️ The chart’s code could not be loaded. Reload the page to try again.'; return; }
      host._fc = FC.mount(host.querySelector('.oc-chart'), { tf: host.dataset.tf || '1h', feed: feedOf(host) });
      renderAvg(host); renderLegend(host);
      if (host._data && host._data.candles) { show(host, true); paint(host); host._fc.refresh(); }   // the candles came first
    });
    // kept on the host so destroy() can take it off again: a host wired twice must not answer every click twice
    host._onClick = (e) => {
      // the average, this pool alone, the list of pools, one pool from the list, or back to the pool the chart opened on
      const av = e.target.closest('[data-avg],[data-avg-list],[data-avg-pool],[data-avg-home]');
      if (av && host.contains(av)) {
        if (av.hasAttribute('data-avg-list')) { host._avgOpen = !host._avgOpen; renderAvg(host); return; }
        if (av.hasAttribute('data-avg-pool')) { if (!host._home) host._home = host.dataset.pair; host.dataset.pair = av.dataset.avgPool; host.dataset.avg = '0'; host._avgFocus = '[data-avg-list]'; }
        else if (av.hasAttribute('data-avg-home')) { host.dataset.pair = host._home; host.dataset.avg = avgPref() ? '1' : '0'; host._avgFocus = '[data-avg-list]'; }
        else { host.dataset.avg = av.dataset.avg === '0' ? '0' : '1'; try { localStorage.setItem(AVG_KEY, host.dataset.avg); } catch {} }
        renderAvg(host);   // the pressed state at once; the pools' figures follow with the chart
        load(host);
        return;
      }
      const mk = e.target.closest('.oc-mk');
      if (!mk || !mk.dataset.mk) return;   // the chart tools (patterns, drawing, alerts, indicators) wear the same look and are their own scripts'
      const k = mk.dataset.mk;
      if (k === '__clean') {
        // one press for "just the price", and the same press to bring it all back
        const anyOn = MARKER_ORDER.some(x => host._toggles[x]);
        MARKER_ORDER.forEach(x => { host._toggles[x] = !anyOn; });
      } else host._toggles[k] = !host._toggles[k];
      // the legend is redrawn below, so the generic switch sound would read the old button's state: say the new one here
      if (window.SFX) { if (k === '__clean' ? MARKER_ORDER.some(x => host._toggles[x]) : host._toggles[k]) SFX.play('on'); else SFX.play('off'); }
      saveToggles(host._toggles);
      renderLegend(host);
      paint(host, true);
      // the deployer layer is fetched on demand, so switching it on for the first time has to go and get it
      if (host._toggles.dev && !host._devLoaded) loadMarkers(host);
    };
    host.addEventListener('click', host._onClick);
    /* The window and document listeners, and the two observers, are kept BY REFERENCE on the host. Each one closes over the
       host, so an anonymous listener left on window after the host was discarded (the dashboard's pool switcher replaces the
       chart card's markup for another pool) kept the whole detached subtree alive for the life of the page, and kept firing
       its timer against it. destroy() takes every one of these off again. */
    let rt;
    host._onResize = () => { clearTimeout(rt); rt = setTimeout(() => { if (!host._dead) fitTape(host); }, 150); };
    window.addEventListener('resize', host._onResize);
    // ...and whenever its own box changes size with the window standing still (opened full screen, put back, a column reflowing). The chart redraws itself
    if (typeof ResizeObserver === 'function') { host._ro = new ResizeObserver(host._onResize); host._ro.observe(host); }
    // Only a chart actually on screen polls. Without this, every collapsed detail body on a long
    // list would hammer the endpoint once a second each.
    host._visible = true;
    if ('IntersectionObserver' in window) {
      host._visible = false;
      host._io = new IntersectionObserver((es) => { host._visible = es.some(e => e.isIntersecting); }, { rootMargin: '120px' });
      host._io.observe(host);
    }
    host._onVis = () => { if (!document.hidden && host._data && !host._dead) paint(host); };
    document.addEventListener('visibilitychange', host._onVis);
    load(host);
  };

  /* ═══ teardown ═══
     The dashboard's pool switcher (newpairs.js mountDashboard) replaces the chart card's markup for another pool, and before
     this there was nothing to call first: the discarded host lived on — its 60 s re-ask (another chain) or its price tick kept
     firing against a detached subtree, and its window and document listeners, closures over the host, kept that subtree in
     memory for as long as the page did. Every timer, listener and observer the host owns is let go here; a fetch already in
     flight lands on the _dead flag (checked after every await) and draws nothing; the sequence number moves on so an old
     answer is outrun as well as flagged. Safe to call twice, and on a host that was never wired. Callers:
       if (window.OnChainChart && OnChainChart.destroy) card.querySelectorAll('.onchain-chart').forEach((h) => OnChainChart.destroy(h)); */
  function destroy(host) {
    if (!host) return;
    host._dead = true;
    host._seq = (host._seq || 0) + 1;
    stopTicking(host);
    if (host._fc) { host._fc.stop(); host._fc = null; }   // the chart, its tools and its indicators with it
    clearTimeout(host._againTimer); host._againTimer = null;
    if (host._onResize) { window.removeEventListener('resize', host._onResize); host._onResize = null; }
    if (host._onVis) { document.removeEventListener('visibilitychange', host._onVis); host._onVis = null; }
    if (host._onClick) { try { host.removeEventListener('click', host._onClick); } catch {} host._onClick = null; }
    if (host._ro) { try { host._ro.disconnect(); } catch {} host._ro = null; }
    if (host._io) { try { host._io.disconnect(); } catch {} host._io = null; }
    host._wired = false;   // rendered again, it is wired from scratch rather than handed to a load() that would stand down at the flag
  }
  window.OnChainChart = Object.assign(window.OnChainChart || {}, { destroy });

  /* ===== Which chart: ours (on-chain), Dexscreener's, or CoinGecko's (GeckoTerminal) =====
     A token's chart can be shown from either of those as well as drawn here — the viewer's pick, remembered on this
     device (localStorage chart:src). Ours is the default. Another company's chart is an iframe created only when it is
     picked — that is when the browser first talks to dexscreener.com / geckoterminal.com — and removed again when the
     viewer switches back, so it does not keep running hidden. The CSP's frame-src admits exactly these two. Our chart
     stays mounted underneath; hidden, its IntersectionObserver stops it polling.
     A site's button shows only when that site lists the pool (owner, 2026-10-13: "If the dexscreener or coingecko chart
     is not available for a token then just have those two toggle buttons be not visible"). The buttons are drawn
     hidden; our server says which sites list the pool (/api/chart/sources — it asks them, the browser does not), and a
     button appears only for a yes. No yes, no switch: our chart alone needs no picker. "Could not ask" (null) keeps the
     button hidden and is asked once more a minute later. */
  // the slugs each site uses for a chain ride on the switch (data-ds, data-gt — newpairs.js chartHTML); the home chain's are the default
  const CHART_EMBEDS = {
    dexscreener: { name: 'Dexscreener', host: 'dexscreener.com',
      url: (pair, ds) => 'https://dexscreener.com/' + (ds || 'robinhood') + '/' + pair + '?embed=1&loadChartSettings=0&trades=0&tabs=0&info=0&chartLeftToolbar=0&chartDefaultOnMobile=1&chartTheme=dark&theme=dark&chartStyle=1&chartType=usd&interval=15' },
    geckoterminal: { name: 'CoinGecko (GeckoTerminal)', host: 'geckoterminal.com',
      url: (pair, gt) => 'https://www.geckoterminal.com/' + (gt || 'robinhood') + '/pools/' + pair + '?embed=1&info=0&swaps=0&grayscale=0&light_chart=0&chart_type=price&resolution=15m' },
  };
  // a pool address: 0x on the EVM chains (lower-cased), base58 on Solana (its case kept — the address IS the case)
  const poolAddr = (wrap) => { const raw = String(wrap.dataset.pair || ''); if (/^0x[0-9a-fA-F]{40}$/.test(raw)) return raw.toLowerCase(); return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw) && wrap.dataset.chain === 'solana' ? raw : ''; };
  const SRC_KEY = 'chart:src';
  function chartSrcPref() { try { const v = localStorage.getItem(SRC_KEY); return v && CHART_EMBEDS[v] ? v : 'onchain'; } catch { return 'onchain'; } }
  function showChartSrc(wrap, src) {
    const pair = poolAddr(wrap);
    if (!CHART_EMBEDS[src] || !pair) src = 'onchain';
    if (src !== 'onchain' && !(wrap._srcs && wrap._srcs[src])) src = 'onchain';   // only a site that lists this pool
    wrap._src = src;
    wrap.querySelectorAll('.chart-src-btn').forEach((b) => { const on = b.dataset.chartsrc === src; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
    const oc = wrap.querySelector('.onchain-chart'), em = wrap.querySelector('.chart-embed'), ours = wrap.querySelector('.np-chart-note'), note = wrap.querySelector('.chart-src-note');
    if (src === 'onchain') {
      if (em) { em.hidden = true; em.innerHTML = ''; }   // the other company's frame goes, not just out of sight
      if (note) note.hidden = true;
      if (ours) ours.hidden = false;
      if (oc) { const was = oc.hidden; oc.hidden = false; if (was && oc._wired) window.renderOnChainChart(oc); }   // drawn again at its real size
      return;
    }
    const E = CHART_EMBEDS[src], sym = wrap.dataset.sym ? ' of $' + wrap.dataset.sym : '';
    if (oc) oc.hidden = true;
    if (ours) ours.hidden = true;
    if (em) {
      em.hidden = false;
      em.innerHTML = '<iframe class="chart-embed-frame" src="' + esc(E.url(pair, src === 'dexscreener' ? wrap.dataset.ds : wrap.dataset.gt)) + '" title="' + esc(E.name + ' chart' + sym) + '" loading="lazy" referrerpolicy="no-referrer"' +
        ' sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>';
    }
    if (note) { note.hidden = false; note.textContent = E.name + '\u2019s chart, loaded from ' + E.host + ' — their data, which can trail a brand-new pool. Your pick is remembered on this device.'; }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.chart-src-btn'); if (!b) return;
    const wrap = b.closest('.chart-switch'); if (!wrap) return;
    wrap._picked = true;
    showChartSrc(wrap, b.dataset.chartsrc);
    const src = wrap._src;
    try { localStorage.setItem(SRC_KEY, src); } catch {}
    if (window.announce) announce(src === 'onchain' ? 'Showing the on-chain chart.' : 'Showing ' + CHART_EMBEDS[src].name + '\u2019s chart.');
  });

  // which sites list a pool: one ask for every switch mounted together (up to 30 pools), kept for this page
  const SRC_NO_MS = 10 * 60e3, SRC_UNSURE_MS = 65000;   // a yes is kept for the page; a no ten minutes (a new pool gets listed); "could not ask" a minute
  const srcKnown = new Map();   // pool -> { s: { dexscreener, geckoterminal }, at, sure }
  const srcWait = new Map();    // pool -> [switch…] waiting on the next ask
  let srcTimer = null;
  function askSources() {
    clearTimeout(srcTimer); srcTimer = null;
    const batch = [...srcWait.entries()].slice(0, 30);
    for (const [pool] of batch) srcWait.delete(pool);
    if (srcWait.size) srcTimer = setTimeout(askSources, 0);
    if (!batch.length) return;
    fetch('/api/chart/sources?pools=' + batch.map(([pool]) => pool).join(','), { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : null).catch(() => null)
      .then(j => {
        for (const [pool, wraps] of batch) {
          const got = j && j.pools && j.pools[pool], was = (srcKnown.get(pool) || {}).s || {};
          const pickOf = (k) => (got && got[k] != null ? got[k] : was[k] === true ? true : null);   // null never undoes a yes
          const s = { dexscreener: pickOf('dexscreener'), geckoterminal: pickOf('geckoterminal') };
          srcKnown.set(pool, { s, at: Date.now(), sure: s.dexscreener !== null && s.geckoterminal !== null });
          wraps.forEach(w => applySources(w, s));
        }
      });
  }
  function wantSources(wrap) {
    // a pool on another chain came from Dexscreener and is charted from GeckoTerminal, so both are assumed to list it — the
    // chart answer then says which really do (markSources: a GeckoTerminal miss takes its view away again); no ask needed here
    if (wrap.dataset.chain && wrap.dataset.chain !== 'robinhood') { if (poolAddr(wrap)) applySources(wrap, { dexscreener: true, geckoterminal: true }); return; }
    const pool = String(wrap.dataset.pair || '').toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(pool)) return;
    const k = srcKnown.get(pool);
    if (k && Date.now() - k.at < (!k.sure ? SRC_UNSURE_MS : k.s.dexscreener && k.s.geckoterminal ? Infinity : SRC_NO_MS)) return applySources(wrap, k.s);
    if (!srcWait.has(pool)) srcWait.set(pool, []);
    srcWait.get(pool).push(wrap);
    if (srcWait.size >= 30) askSources(); else if (!srcTimer) srcTimer = setTimeout(askSources, 60);
  }
  /* What a chart answer says about the pool's listings — sources: { dexscreener, geckoterminal }, a yes or a no per site —
     carried to the switch the chart sits in. A pool on another chain is assumed listed on both when the switch mounts
     (wantSources: it came from Dexscreener and is charted from GeckoTerminal), and the answer is the correction. Only
     booleans are passed on: a "could not ask" (null) would set applySources re-asking the home-chain route about a
     foreign pool, whose own wantSources would then put the assumption back. */
  function markSources(host, s) {
    const wrap = host.closest('.chart-switch'); if (!wrap || !s || typeof s !== 'object') return;
    const was = wrap._srcs || { dexscreener: true, geckoterminal: true };
    const pick = (k) => typeof s[k] === 'boolean' ? s[k] : !!was[k];
    applySources(wrap, { dexscreener: pick('dexscreener'), geckoterminal: pick('geckoterminal') });
  }
  function applySources(wrap, s) {
    if (!wrap.isConnected) return;
    const first = !wrap._srcs, prev = wrap._srcs || {};
    // a "could not ask" (null) on the retry keeps a yes already given: it never hides a chart the viewer may be looking at
    const keep = (k) => s[k] === true || (s[k] === null && !!prev[k]);
    wrap._srcs = { dexscreener: keep('dexscreener'), geckoterminal: keep('geckoterminal') };
    let any = false;
    wrap.querySelectorAll('.chart-src-btn').forEach((b) => { const k = b.dataset.chartsrc; if (k === 'onchain') return; b.hidden = !wrap._srcs[k]; if (wrap._srcs[k]) any = true; });
    const grp = wrap.querySelector('.chart-src'); if (grp) grp.hidden = !any;
    wrap.classList.toggle('has-src', any);   // the switch's own ⤢ (beside the source buttons) stands in for the chart head's
    const x = wrap.querySelector('.np-dex-xcheck'); if (x) x.hidden = s.dexscreener === false;   // a link to "pair not found" is no cross-check
    const cur = wrap._src || 'onchain';
    if (cur !== 'onchain' && !wrap._srcs[cur]) showChartSrc(wrap, 'onchain');
    // the remembered pick, where this pool has it — only while the chart is fresh and untouched: an answer that took a while
    // (the GeckoTerminal meter can hold one for seconds) must not swap the chart out from under someone already using it
    else if (first && !wrap._picked && !wrap._touched && Date.now() - (wrap._askAt || 0) < 2500) { const pick = chartSrcPref(); if (pick !== 'onchain' && wrap._srcs[pick]) showChartSrc(wrap, pick); }
    if ((s.dexscreener === null || s.geckoterminal === null) && !wrap._retried) { wrap._retried = true; setTimeout(() => { if (wrap.isConnected) wantSources(wrap); }, SRC_UNSURE_MS); }
  }

  // auto-mount anything already on the page (and ask which other sites chart each switch's pool)
  function mountAll(root) {
    (root || document).querySelectorAll('.onchain-chart:not([data-mounted])').forEach(h => { h.setAttribute('data-mounted', '1'); window.renderOnChainChart(h); });
    (root || document).querySelectorAll('.chart-switch:not([data-ready])').forEach(w => {
      w.setAttribute('data-ready', '1'); w._askAt = Date.now();
      for (const ev of ['pointerdown', 'wheel', 'keydown']) w.addEventListener(ev, () => { w._touched = true; }, { once: true, passive: true });
      wantSources(w);
    });
  }
  window.mountOnChainCharts = mountAll;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountAll()); else mountAll();
})();
