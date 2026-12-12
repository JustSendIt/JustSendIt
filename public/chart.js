/* ===== chart.js — our own candlestick chart, drawn from on-chain swap events =====
 *
 * WHY THIS EXISTS: it replaces an embedded third-party chart. The candles come from the pair
 * contract's own Swap logs, which is the same data every aggregator derives its charts from — so
 * this is not a downgrade, it is one step closer to the source. It also removes a third-party
 * iframe, a rate limit we do not control, and a tracking surface.
 *
 * Canvas rather than SVG because a few hundred candles as DOM nodes is wasteful, and canvas is what
 * the site already uses for the arcade.
 * CSP-safe: no inline JS. Accessible: the canvas carries a text summary, and a table of the same
 * numbers is available to screen readers rather than leaving them with an image they cannot read. */
(function () {
  'use strict';

  const TF = [['1s', '1s'], ['1m', '1m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h'], ['4h', '4h'], ['1d', '1D']];
  const TAIL_MAX = 900;                // live points kept behind the history; the history itself is never evicted
  /* b was 18, which was exactly enough for nothing: there was no time axis at all, so a reader could see
     a shape without ever learning what span it covered. 46 buys a labelled axis and a rail for the
     markers that do not belong at a price. r is the price gutter. Module scope because the two drag
     strips are DOM elements laid over exactly these two margins — if they and the renderer disagreed by
     a pixel, the grab area would sit off the axis it is supposed to grab. */
  const PAD = { l: 8, r: 70, t: 12, b: 46 };
  const ZOOM_MIN = 1, ZOOM_MAX = 60;   // 1 = the whole loaded window; 60 = about a hundredth of it
  const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
  /* The numbers on the chart follow the page's text (owner, 2026-12-09: "make sure the numbers on a chart are readable at
     all responsive sizes"): 12px on a phone, growing with the screen to 18px on a wide one. PAD above is the least each
     margin can be: a draw widens the price gutter to its widest label and deepens the foot to two lines of that text. */
  const textPx = (el) => clamp(Math.round((parseFloat(getComputedStyle(el).fontSize) || 16) * 0.72), 12, 20);
  const MONO = (n) => n + 'px ui-monospace, Menlo, monospace';
  const PAD0 = PAD;
  // the two drag strips sit over the margins a draw reserved (styles.css reads the two lengths from the chart's box)
  function setPad(cv, P) {
    const box = cv.parentNode; if (!box || !box.style || (cv._padR === P.r && cv._padB === P.b)) return;
    cv._padR = P.r; cv._padB = P.b; box.style.setProperty('--oc-pad-r', P.r + 'px'); box.style.setProperty('--oc-pad-b', P.b + 'px');
  }
  const defaultView = () => ({ x: 1, y: 1, tEnd: null });   // tEnd null = pinned to the live edge
  const isZoomed = (v) => !!v && (v.x !== 1 || v.y !== 1 || v.tEnd != null);
  /* How much history each width loads. The short widths are deliberately SHORT windows: a second a
     candle over even an hour would be 3,600 candles to draw and — more to the point — more blocks than
     the server can put an exact timestamp on, which is what makes a 1s chart honest rather than merely
     precise-looking. Three minutes of 1s and three hours of 1m both land inside that budget. */
  const HOURS = { '1s': 0.05, '1m': 3, '5m': 12, '15m': 48, '1h': 168, '4h': 720, '1d': 720 };
  /* A one-second candle behind a two-second poll is stale as often as it is fresh, so the poll follows
     the candle. Anything the page asked for explicitly via data-poll still wins. */
  const TF_POLL = { '1s': 1000, '1m': 2000 };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = () => !!(window.prefersReduced && window.prefersReduced());

  /* A pool on Ethereum or Solana (owner, 2026-10-23). Its host says so in data-chain, and three things follow. The candles
     come from GeckoTerminal, not from the pair contract's own logs, so every "reading the chain" sentence names GeckoTerminal
     there — a read this page never makes is never claimed. The marker layers (Send Calls, Sent Its, Conviction, the deployer,
     the first ten buys) are the home chain's and are not read, so no legend is built for them: five toggles saying "none in
     this window" over layers nobody looked at would be a result that was never read. And the chart switch learns which sites
     list the pool from the chart answer itself (see markSources). The home chain's words are kept exactly as they were. */
  const farChain = (host) => !!(host && host.dataset && host.dataset.chain && host.dataset.chain !== 'robinhood');
  const readingWords = (host) => farChain(host) ? 'Reading GeckoTerminal…' : 'Reading the chain…';
  const againWords = (host) => farChain(host) ? 'Asking GeckoTerminal again…' : 'Asking the chain again…';
  const silentWords = (host) => farChain(host) ? 'GeckoTerminal is not answering just now' : 'The chain is not answering reads just now';
  /* How often a far chart is asked for again, and in words. The ask is this page's; the candles behind it are GeckoTerminal's,
     which the server keeps up to 90 s (lib/multichain.js CHART_TTL), so "refreshed" alone would promise a freshness nobody
     measured. startTicking reads the same data-poll with the same 30 s floor. */
  const farEveryMs = (host) => Math.max(30000, Number(host.dataset.poll) || 60000);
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
  /* A label on the price scale. Where the scale allows it is shorter than fmtPrice: at a dollar or more, with gridlines
     `step` apart, it shows only the decimals that tell two gridlines apart (none when they are ten dollars or more apart),
     so the gutter stays narrow and the numbers in it can be large enough to read. Under a dollar, and in a pool's own
     units, it is fmtPrice unchanged. The hover card still gives the full price. */
  function fmtAxis(v, usd, sym, step) {
    const p = usd ? v * usd : v, s = usd ? step * usd : step;
    if (!usd || !(p >= 1) || !(s > 0)) return fmtPrice(v, usd, sym);
    const d = Math.max(0, Math.min(4, Math.ceil(-Math.log10(s)) + 1));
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
  const fmtUsd = (v) => v == null ? '—' : (v >= 1000 ? '$' + Math.round(v).toLocaleString('en-US')
    : v >= 1 ? '$' + v.toFixed(0) : '$' + v.toFixed(2));
  // Xs, the site's own convention everywhere else: +100% is 1x
  const fmtX = (x) => x == null ? null : (x >= 0 ? '+' : '') + x.toFixed(2) + 'x';
  /* Time labels sized to the window. A 12-hour chart wants clock time; a month wants dates. Labelling
     both the same way is how an axis stops meaning anything. */
  function tickLabel(ms, spanMs) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    /* The ladder had no rung below thirty HOURS, so a three-minute window labelled every tick with the
       same HH:MM and an axis under a 1s chart could not tell its own candles apart. Seconds appear when
       the whole window is short enough for them to mean something. */
    if (spanMs <= 18e5) return p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
    if (spanMs <= 36e5 * 30) return p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
    if (spanMs <= 864e5 * 10) return p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
    return ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()] + ' ' + d.getUTCDate();
  }
  /* `secs` when one candle is a second or a minute wide: "14:03" names sixty 1s candles, so the hover
     would be pointing at one and naming all of them. */
  const fullTime = (ms, secs) => new Date(ms).toISOString().slice(0, secs ? 19 : 16).replace('T', ' ') + ' UTC';
  const hhmm = (ms, secs) => new Date(ms).toISOString().slice(11, secs ? 19 : 16);

  /* The five marker kinds. `pin` decides whether a marker sits at its own price on the line or on the
     bottom rail: a Send Call and a Sent It happened AT a price we recorded, so they belong on the line;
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
  // the analysis layer's code (public/chartta.js): fetched once for every chart on the page, so no page needs a tag for it
  function withTA(cb) {
    if (window.ChartTA) return cb(window.ChartTA);
    window.__chartTA = window.__chartTA || new Promise((res) => { const sc = document.createElement('script'); sc.src = '/chartta.js'; sc.onload = () => res(window.ChartTA || null); sc.onerror = () => { window.__chartTA = null; res(null); }; document.head.appendChild(sc); });
    window.__chartTA.then((TA) => { if (TA) cb(TA); });
  }
  // the indicator list (public/indicators.js): read once a page, and only when a chart is on it
  function withInd(cb) {
    if (window.Indicators) return cb(window.Indicators);
    window.__chartInd = window.__chartInd || new Promise((res) => { const sc = document.createElement('script'); sc.src = '/indicators.js'; sc.onload = () => res(window.Indicators || null); sc.onerror = () => { window.__chartInd = null; res(null); }; document.head.appendChild(sc); });
    window.__chartInd.then((I) => { if (I) cb(I); });
  }
  // the pool chart's candles for the indicators: the history the server sent, not the live ticks drawn after it
  function indRows(host) {
    const d = host._data;
    if (!d || !Array.isArray(d.candles) || d.tf !== (host.dataset.tf || '1h')) return [];
    return d._indRows || (d._indRows = d.candles.filter((c) => c && c.c > 0).map((c) => [c.t * 1000, c.o > 0 ? c.o : c.c, c.h > 0 ? c.h : c.c, c.l > 0 ? c.l : c.c, c.c, c.v > 0 ? c.v : null]));
  }
  // the pool chart's question for the analysis: the same candles this chart has on screen (null while they are being read)
  function taQuery(host) {
    const d = host._data, tf = host.dataset.tf || '1h';
    if (!d || (d.points || []).length < 2 || d.tf !== tf || !host.dataset.pair || !host.dataset.token) return null;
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

  // Direction drives colour everywhere: green when the current price is at or above where the
  // window opened, red when it is below. One rule, applied to the line, the fill, the dot and the
  // readout, so the chart never contradicts itself.
  function dirOf(pts) {
    if (!pts.length) return 1;
    return pts[pts.length - 1].p >= pts[0].p ? 1 : -1;
  }

  /* The frame, with a sentence in the middle of it. Same gutter and gridlines as a real chart so the
     card does not change shape when the data arrives. */
  function drawEmpty(ctx, cv, data, W, H) {
    const css = getComputedStyle(document.documentElement);
    const axis = ((css.getPropertyValue('--text-mute') || '').trim()) || '#8a93bd';
    ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = PAD.t + (i / 4) * (H - PAD.t - PAD.b);
      ctx.beginPath(); ctx.moveTo(PAD.l, y + 0.5); ctx.lineTo(W - PAD.r, y + 0.5); ctx.stroke();
    }
    const efs = textPx(cv), lh = Math.round(efs * 1.4);
    ctx.fillStyle = axis; ctx.font = efs + 'px Rubik, system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // _reading is the host's own first-load sentence (paint() writes it): GeckoTerminal's on another chain, the chain's at home
    const msg = (data && (data._msg || data.note)) || (data && data._reading) || 'Reading the chain…';
    // wrap by hand: canvas has no line breaking, and a one-line sentence would run under the gutter
    const words = String(msg).split(' '); const max = W - PAD.l - PAD.r - 20; const lines = []; let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width > max && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    const cy = PAD.t + (H - PAD.t - PAD.b) / 2 - (lines.length - 1) * lh / 2;
    lines.slice(0, 4).forEach((ln, i) => ctx.fillText(ln, (PAD.l + W - PAD.r) / 2, cy + i * lh));
    ctx.textAlign = 'start'; ctx.textBaseline = 'middle';
  }

  function draw(cv, data) {
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const pts = data.points || [];
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = cv.getBoundingClientRect();
    const W = r.width >= 1 ? Math.round(r.width) : 240, H = r.height >= 1 ? Math.round(r.height) : 160;   // the box's own size: a bigger bitmap is squeezed into it
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // Fewer than two points is not a reason to hand back an empty rectangle. Draw the frame and say what
    // is actually going on — reading, nothing traded, or a chain we could not reach — because a blank
    // box reads as broken, and "broken" is a different claim from "this pool has had no swaps".
    if (pts.length < 2) { drawEmpty(ctx, cv, data, W, H); return; }
    // this draw's own margins: the foot holds two lines of the chart's text, and the price gutter is widened below to its widest label
    const fs = textPx(cv), PAD = { l: PAD0.l, r: PAD0.r, t: PAD0.t, b: Math.max(PAD0.b, fs * 2 + 22) };

    const css = getComputedStyle(document.documentElement);
    const tok = (n, f) => (css.getPropertyValue(n) || '').trim() || f;
    const up = tok('--green-bright', '#c6f000'), down = tok('--red', '#ff5d5d');
    const grid = 'rgba(255,255,255,0.07)', axis = tok('--text-mute', '#8a93bd');
    const dir = dirOf(pts);
    const col = dir >= 0 ? up : down;

    /* Just INSIDE the plot, not below it. The rail used to sit at H - PAD.b + 16, on top of the time
       labels — the markers collided with the axis text, and once the bottom margin became a drag strip
       they would also have stopped being hoverable. Inside the plot they sit over the area fill, which
       is dark, and the bottom margin is left to the axis and to the strip that grabs it. */
    const RAIL = H - PAD.b - 12;

    /* ---- the view ----
       The chart is drawn through a view rather than straight from the data, so dragging the time axis or
       the price gutter changes what is on screen without going back to the chain for it. view.x and
       view.y are zoom factors over the loaded window; view.tEnd is the right-hand edge, and null means
       "pinned to the live edge" so a chart nobody has touched keeps following the last trade. */
    const v = data._view || defaultView();
    const fullT0 = pts[0].t, fullT1 = pts[pts.length - 1].t || (fullT0 + 1);
    const fullSpan = Math.max(1, fullT1 - fullT0);
    const span = Math.max(1, fullSpan / clamp(v.x, ZOOM_MIN, ZOOM_MAX));
    const t1 = clamp(v.tEnd == null ? fullT1 : v.tEnd, fullT0 + span, fullT1);
    const t0 = t1 - span;
    /* Price autoscales to WHAT IS IN VIEW, then view.y stretches or compresses that around its middle.
       Scaling to the whole series instead would leave a zoomed-in window as a flat line halfway up a
       range it never reaches. */
    let lo = Infinity, hi = -Infinity;
    for (const q of pts) { if (q.t < t0 || q.t > t1) continue; if (q.p < lo) lo = q.p; if (q.p > hi) hi = q.p; }
    if (!(lo < Infinity)) { for (const q of pts) { if (q.p < lo) lo = q.p; if (q.p > hi) hi = q.p; } }
    const pad = (hi - lo) * 0.12 || hi * 0.12 || 1;
    const mid = (lo + hi) / 2;
    const half = Math.max(1e-18, ((hi - lo) / 2 + pad) / clamp(v.y, ZOOM_MIN, ZOOM_MAX));
    const yMin = Math.max(0, mid - half), yMax = mid + half;
    const px = (t) => PAD.l + ((t - t0) / (t1 - t0 || 1)) * (W - PAD.l - PAD.r);
    const py = (val) => PAD.t + (1 - (val - yMin) / (yMax - yMin || 1)) * (H - PAD.t - PAD.b);

    ctx.font = MONO(fs);
    ctx.textBaseline = 'middle';
    const yLabels = [0, 1, 2, 3, 4].map((i) => fmtAxis(yMin + (yMax - yMin) * (i / 4), quoteUsd(data), data.quote, (yMax - yMin) / 4));
    PAD.r = Math.max(PAD0.r, Math.ceil(Math.max(...yLabels.map((s) => ctx.measureText(s).width))) + 12);
    setPad(cv, PAD);
    for (let i = 0; i <= 4; i++) {
      const v = yMin + (yMax - yMin) * (i / 4), y = py(v);
      ctx.strokeStyle = grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(PAD.l, y + 0.5); ctx.lineTo(W - PAD.r, y + 0.5); ctx.stroke();
      ctx.fillStyle = axis; ctx.fillText(yLabels[i], W - PAD.r + 5, y);
    }

    /* Everything from here to the restore() below is clipped to the plot. Zoomed in, most of the series
       lies outside it, and without a clip the line would paint straight over the price gutter and the
       time axis. */
    ctx.save();
    ctx.beginPath(); ctx.rect(PAD.l, PAD.t, W - PAD.l - PAD.r, H - PAD.t - PAD.b); ctx.clip();

    // area fill under the line, in the direction colour
    ctx.beginPath();
    ctx.moveTo(px(pts[0].t), py(pts[0].p));
    for (const q of pts) ctx.lineTo(px(q.t), py(q.p));
    ctx.lineTo(px(pts[pts.length - 1].t), H - PAD.b);
    ctx.lineTo(px(pts[0].t), H - PAD.b);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, PAD.t, 0, H - PAD.b);
    g.addColorStop(0, dir >= 0 ? 'rgba(198,240,0,0.28)' : 'rgba(255,93,93,0.26)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fill();

    ctx.beginPath();
    ctx.moveTo(px(pts[0].t), py(pts[0].p));
    for (const q of pts) ctx.lineTo(px(q.t), py(q.p));
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.stroke();

    // the live end: a dot with a soft halo so "this is now" is obvious at a glance
    const lastP = pts[pts.length - 1];
    const lx = px(lastP.t), ly = py(lastP.p);
    ctx.beginPath(); ctx.arc(lx, ly, 7, 0, Math.PI * 2);
    ctx.fillStyle = dir >= 0 ? 'rgba(198,240,0,0.22)' : 'rgba(255,93,93,0.22)'; ctx.fill();
    ctx.beginPath(); ctx.arc(lx, ly, 3, 0, Math.PI * 2);
    ctx.fillStyle = col; ctx.fill();

    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.globalAlpha = 0.55;
    ctx.beginPath(); ctx.moveTo(PAD.l, ly + 0.5); ctx.lineTo(W - PAD.r, ly + 0.5); ctx.stroke();
    ctx.globalAlpha = 1; ctx.setLineDash([]);
    ctx.restore();

    /* ---- the time axis ----
       Ticks on round wall-clock boundaries, not on evenly-spaced sample indices: "14:00" is a time a
       reader recognises, "14:07" is an artefact of where the data happened to start. */
    const spanMs = (t1 - t0) * 1000;
    const STEPS = [60, 300, 900, 1800, 3600, 7200, 14400, 43200, 86400, 172800, 604800];
    const wantTicks = Math.max(2, Math.min(7, Math.floor((W - PAD.l - PAD.r) / (6.2 * fs))));
    const rawStep = (t1 - t0) / wantTicks;
    const step = STEPS.find(x => x >= rawStep) || STEPS[STEPS.length - 1];
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillStyle = axis; ctx.font = MONO(fs);
    for (let tt = Math.ceil(t0 / step) * step; tt <= t1; tt += step) {
      const x = px(tt);
      if (x < PAD.l + fs * 2.6 || x > W - PAD.r - fs * 2.6) continue;   // centred labels need half their own width of clearance
      ctx.strokeStyle = grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + 0.5, PAD.t); ctx.lineTo(x + 0.5, H - PAD.b); ctx.stroke();
      ctx.fillText(tickLabel(tt * 1000, spanMs), x, H - PAD.b + 4);
    }
    // the span, said once in words, because a row of clock times does not tell you it is a week
    ctx.textAlign = 'left';
    ctx.fillStyle = axis; ctx.globalAlpha = 0.8;
    ctx.fillText(tickLabel(t0 * 1000, spanMs) + ' → ' + tickLabel(t1 * 1000, spanMs) + ' UTC', PAD.l, H - fs - 3);
    ctx.globalAlpha = 1; ctx.textAlign = 'start'; ctx.textBaseline = 'middle';

    // geometry the hover, the marker layer and the two drag strips all reuse, so there is exactly one
    // source of truth for it — including the full extent, which panning has to clamp against
    cv._geo = { W, H, PAD, RAIL, t0, t1, yMin, yMax, px, py, col, fullT0, fullT1, fullSpan, span, fs };

    drawMarkers(ctx, cv, data);
    // chart patterns and signal dots, when a verified member has switched them on (public/chartta.js). A line chart: dots sit by the close
    const geo = { x: (t) => px(t / 1000), y: py, left: PAD.l, right: W - PAD.r, top: PAD.t, bottom: H - PAD.b, useClose: true, fs,
      // where the price line runs between two pixels, the stretch between two points included: a label keeps off it
      span: (x0, x1) => {
        let a = Infinity, b = -Infinity; const see = (yy) => { if (yy < a) a = yy; if (yy > b) b = yy; };
        for (let i = 0; i < pts.length; i++) {
          const xa = px(pts[i].t), ya = py(pts[i].p);
          if (xa >= x0 && xa <= x1) see(ya);
          if (i) { const xp = px(pts[i - 1].t), yp = py(pts[i - 1].p); for (const xc of [x0, x1]) if (xc > xp && xc < xa) see(yp + (ya - yp) * ((xc - xp) / (xa - xp))); }
        }
        return b >= a ? [a, b] : null;
      },
      tAt: (xx) => (t0 + ((xx - PAD.l) / Math.max(1, W - PAD.l - PAD.r)) * (t1 - t0)) * 1000, pAt: (yy) => yMin + (1 - (yy - PAD.t) / Math.max(1, H - PAD.t - PAD.b)) * (yMax - yMin) };
    // indicators first (public/indicators.js), then the patterns, dots and drawn lines over them
    if (cv._ind) cv._ind.draw(ctx, geo); if (cv._ta) cv._ta.draw(ctx, geo);
    drawCrosshair(ctx, cv, data);
  }

  /* ---- markers ----
     Drawn after the line so they sit on top of it, and hit-boxes are recorded in the same pass so the
     pointer code never has to recompute a position the renderer already worked out. */
  function drawMarkers(ctx, cv, data) {
    const g = cv._geo; if (!g) return;
    cv._hits = [];
    const on = data._toggles || {};
    const sets = data.markers && data.markers.types;
    if (!sets) return;
    for (const kind of MARKER_ORDER) {
      if (!on[kind]) continue;
      const spec = MARKERS[kind];
      for (const m of sets[kind] || []) {
        const ts = Math.floor(m.t / 1000);
        if (ts < g.t0 || ts > g.t1) continue;
        const x = g.px(ts);
        /* Markers carry a DOLLAR price; the y-axis is in the pool's quote units. Divide before plotting,
           or a marker lands thousands of times off the top of the chart — drawn, hit-testable, and
           invisible. When the quote cannot be valued there is no conversion to make, so it goes to the
           rail rather than to a made-up height. */
        const qu = quoteUsd(data);
        const yUnits = (m.priceUsd > 0 && qu > 0) ? m.priceUsd / qu : null;
        let y = (spec.pin === 'price' && yUnits > 0) ? g.py(yUnits) : g.RAIL;
        let pinned = spec.pin !== 'price';
        /* An entry outside this window's price range would otherwise be drawn above the top edge or
           below the bottom one — present in the hit-boxes, invisible on screen, and hoverable only by
           accident. A call made at a price the visible window never reaches is a real thing that
           happened; it goes to the rail, and the card says why it is there. */
        if (!pinned && (y < g.PAD.t + 8 || y > g.H - g.PAD.b - 8)) { y = g.RAIL; pinned = true; m._offScale = true; }
        else if (!pinned) m._offScale = false;
        // a stem from the rail markers up to the line, so an event is visibly tied to a moment
        if (pinned) {
          ctx.strokeStyle = spec.colour; ctx.globalAlpha = 0.28; ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath(); ctx.moveTo(x + 0.5, g.PAD.t); ctx.lineTo(x + 0.5, y - 8); ctx.stroke();
          ctx.setLineDash([]); ctx.globalAlpha = 1;
        }
        ctx.beginPath(); ctx.arc(x, y, m.n ? 9 : 7, 0, Math.PI * 2);
        ctx.fillStyle = spec.colour; ctx.globalAlpha = 0.18; ctx.fill();
        ctx.globalAlpha = 1; ctx.lineWidth = 1.5; ctx.strokeStyle = spec.colour; ctx.stroke();
        ctx.font = MONO(Math.round((m.n ? 10 : 11) * Math.max(1, (g.fs || 12) / 14)));
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        // a cluster shows its count rather than stacking identical glyphs nobody can separate
        ctx.fillStyle = spec.colour;
        ctx.fillText(m.n ? String(m.n) : spec.glyph, x, y + 0.5);
        ctx.textAlign = 'start'; ctx.textBaseline = 'middle';
        cv._hits.push({ x, y, r: 11, kind, m });
      }
    }
  }

  /* ---- the crosshair ----
     Follows the pointer along the series rather than floating free: the readout is about a real sample,
     so the line is drawn at the sample it is reading. */
  function drawCrosshair(ctx, cv, data) {
    const g = cv._geo, h = cv._hover;
    if (!g || !h) return;
    const q = h.i == null ? null : (data.points || [])[h.i]; if (h.i != null && !q) return;
    // on a marker or a pattern there is no sample being read: the lines then cross where the pointer is
    const R = g.W - g.PAD.r, B = g.H - g.PAD.b, x = q ? g.px(q.t) : h.x, y = q ? g.py(q.p) : h.y;
    if (!q && (x < g.PAD.l || x > R || y < g.PAD.t || y > B)) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.30)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(x + 0.5, g.PAD.t); ctx.lineTo(x + 0.5, g.H - g.PAD.b); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(g.PAD.l, y + 0.5); ctx.lineTo(g.W - g.PAD.r, y + 0.5); ctx.stroke();
    ctx.setLineDash([]);
    if (q) {
      ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = g.col; ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    /* where the lines meet the two scales (owner, 2026-12-11: "show the date of where a user is hovering over a chart on the
       bottom x axis and the price on the y axis"): the date and time on one, the price on the other */
    const fs = g.fs, secs = Number(data.tfSec) || 0, t = q ? q.t : g.t0 + ((x - g.PAD.l) / Math.max(1, R - g.PAD.l)) * (g.t1 - g.t0);
    const p = q ? q.p : g.yMin + (1 - (y - g.PAD.t) / Math.max(1, B - g.PAD.t)) * (g.yMax - g.yMin);
    ctx.font = MONO(fs); ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    const when = fullTime(t * 1000, secs > 0 && secs <= 60), ww = ctx.measureText(when).width + 10, inside = (v) => clamp(v, ww / 2 + 2, Math.max(ww / 2 + 2, g.W - ww / 2));
    let xc = inside(x);
    if (h.card && xc + ww / 2 > h.card[0] && xc - ww / 2 < h.card[1]) { const L = h.card[0] - ww / 2 - 4, r = h.card[1] + ww / 2 + 4; if (inside(L) === L) xc = L; else if (inside(r) === r) xc = r; }
    ctx.fillStyle = '#f2f6ec'; ctx.fillRect(xc - ww / 2, B + 1, ww, fs + 8); ctx.fillStyle = '#020301'; ctx.fillText(when, xc, B + 5 + fs / 2);
    if (y >= g.PAD.t && y <= B) {
      const say = fmtAxis(p, quoteUsd(data), data.quote, (g.yMax - g.yMin) / 40), pw = Math.max(g.PAD.r, ctx.measureText(say).width + 10), yc = clamp(y, g.PAD.t + fs / 2 + 3, B - fs / 2 - 3);
      ctx.fillStyle = '#f2f6ec'; ctx.fillRect(g.W - pw, yc - fs / 2 - 3, pw, fs + 6); ctx.fillStyle = '#020301'; ctx.textAlign = 'left'; ctx.fillText(say, g.W - pw + 5, yc);
    }
    ctx.restore();
  }

  /* ═══ the hover readout ═══════════════════════════════════════════════════════════════════════════
     A DOM tip rather than canvas text: it can be styled with the rest of the site, it can be read by a
     screen reader, and the numbers in it can be selected and copied. Positioned inside the host so it
     never escapes the card it belongs to. */
  function tipHTML(host, data, i) {
    const pts = data.points || [];
    const q = pts[i]; if (!q) return '';
    const qu = quoteUsd(data);
    const usd = qu ? q.p * qu : null;
    const cap = fmtCap(usd, data.supply);
    const last = pts[pts.length - 1];
    /* A candle is a SPAN, not an instant: its number is the last trade inside a bucket, and labelling it
       with a single clock time invites reading it as the price at that second. Live tail points (pushed
       by the poll, n === 0) really are instants, and are labelled as such. */
    const live = !q.n && q.live;
    const span = Number(data.tfSec) || 0;
    const fine = span > 0 && span <= 60;          // a second or a minute a candle
    const title = live ? fullTime(q.t * 1000, fine) + ' · live'
      : span ? fullTime(q.t * 1000, fine) + ' → ' + hhmm((q.t + span) * 1000, fine) + (i === pts.length - 1 ? ' · still open' : '')
      : fullTime(q.t * 1000, fine);
    // the move from here to now, which needs neither a dollar rate nor a supply to be true
    const mult = (i < pts.length - 1 && q.p > 0 && last && last.p > 0) ? fmtX(last.p / q.p - 1) : null;
    const hiLo = (!live && q.n > 0 && q.h > 0 && q.l > 0 && q.h !== q.l)
      ? esc(fmtPrice(q.h, qu, data.quote)) + ' / ' + esc(fmtPrice(q.l, qu, data.quote)) : null;
    /* Why there may be no dollar figure, said plainly rather than left as a dash. The two reasons are
       different and a reader can act on the difference: one is our rate being old, the other is a pool we
       have no way to value at all. */
    const noUsd = qu != null ? '' : '<div class="oc-tip-note">' + (data.quote === 'WETH'
      ? 'No dollar price right now — our ETH/USD rate is more than ten minutes old, so the chart is in WETH until it refreshes.'
      : 'No dollar price — this pool prices in a token we can’t value, so everything here is in pool units and there is no market cap.') + '</div>';
    return '<div class="oc-tip-t">' + esc(title) + '</div>' +
      '<div class="oc-tip-row"><span>' + (live ? 'Price' : 'Close') + '</span><b>' + esc(fmtPrice(q.p, qu, data.quote)) + '</b></div>' +
      (hiLo ? '<div class="oc-tip-row oc-tip-dim"><span>High / low</span><b>' + hiLo + '</b></div>' : '') +
      (mult ? '<div class="oc-tip-row"><span>Since then</span><b class="' + (last.p >= q.p ? 'oc-up' : 'oc-dn') + '">' + esc(mult) + '</b></div>' : '') +
      (cap ? '<div class="oc-tip-row"><span>Market cap</span><b>≈' + esc(cap) + '</b></div>'
           : qu != null ? '<div class="oc-tip-row oc-tip-dim"><span>Market cap</span><b>not known</b></div>' : '') +
      (q.n ? '<div class="oc-tip-row oc-tip-dim"><span>Swaps in this candle</span><b>' + q.n + '</b></div>' : '') +
      noUsd +
      (cap ? '<div class="oc-tip-note">Market cap is this price × today’s supply' +
        (data.supply ? ' (' + Math.round(data.supply).toLocaleString('en-US') + ' tokens' +
          (data.supplyAsOf ? ', read ' + esc(hhmm(data.supplyAsOf)) + ' UTC' : '') + ')' : '') +
        '. This chain keeps no archival state, so the supply as it stood then can’t be read — if the token has minted or burned since, this figure is wrong.</div>'
        : (qu != null && !data.supply) ? '<div class="oc-tip-note">We couldn’t read this token’s total supply, so there is no market cap to show.</div>' : '');
  }
  /* A marker's card. Everything in it is already public on the call card and the Senders list, and it is
     shown at the same rounding — the server rounds anyone's figures but their own, and this never asks
     for more than the server is willing to send. */
  function markerHTML(hit, data) {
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
        /* Terse on purpose: four of these have to fit in a card that sits inside the chart, and the note
           underneath already explains what "blocks in" is measured from. */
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
    /* A cluster of ten, at a line each, made a hover card taller than the card it lives in — it ran off
       the bottom of the chart and over the page below. Four is what fits; the rest are counted, and for
       the chain layer the first-buyers panel on the token's own detail already lists every one of them
       in full, which is a better place to read ten wallets than a tooltip. */
    const MAX_ROWS = 4;
    const all = m.members ? m.members : [m];
    const rows = all.slice(0, MAX_ROWS);
    const more = (m.n || all.length) - rows.length;
    const rounded = rows.some(r => r.rounded);
    return '<div class="oc-tip-t">' + spec.glyph + ' ' + esc(spec.label) + ' · ' + esc(fullTime(m.t)) + '</div>' +
      (m.n ? '<div class="oc-tip-row oc-tip-dim"><span>' + m.n + ' in this moment</span><b>showing ' + rows.length + '</b></div>' : '') +
      '<ul class="oc-tip-list">' + rows.map(r => '<li>' + one(r) + '</li>').join('') + '</ul>' +
      (more > 0 ? '<div class="oc-tip-note">' + more + ' more here' +
        (kind === 'block0' ? ' — the first-buyers panel on this token lists every one of them, with the full ledger.'
          : ' — switch to a shorter timeframe to separate them.') + '</div>' : '') +
      /* Kept SHORT on purpose: a card that covers the chart it is describing is worse than one that says
         less. Each of these is load-bearing — where the number came from, and what it is not. */
      (rounded ? '<div class="oc-tip-note">Rounded to two figures — exact only for the person it belongs to.</div>' : '') +
      (m._offScale ? '<div class="oc-tip-note">Entry is outside this window’s price range — pinned to the rail.</div>' : '') +
      /* These all sit at the moment the pool opened, because that is the only wall-clock time the scan
         establishes; what it measures per wallet is how many blocks later they bought. Saying so stops
         the shared timestamp reading as a claim that they all bought at once. */
      (kind === 'block0' ? '<div class="oc-tip-note">Percentages are of total supply. “Blocks in” counts from the pool’s first paid-out block — the scan records no separate clock time per buy, so all ten sit here. The window is the first ten buys, not the first ten blocks.</div>' : '') +
      (kind === 'sent' || kind === 'call'
        ? '<div class="oc-tip-note">Size read from their linked wallets, read-only. The x is the move from their own entry; the market cap is the one captured then. Measurements, not advice.</div>' : '');
  }
  /* The tip belongs to .oc-plot, not to the host. x and y arrive in CANVAS coordinates, and .oc-plot is
     the only ancestor that is both positioned and exactly the canvas's box — appending to the host put
     the tip in whatever card happened to be the nearest positioned ancestor instead, which floated it a
     couple of hundred pixels above the chart, over the buttons of the card above. */
  function showTip(host, html, x, y, wide) {
    const plot = host.querySelector('.oc-plot') || host;
    let tip = plot.querySelector('.oc-tip');
    /* Not a live region: it is rewritten on every pointermove, which as role=status streamed one announcement
       per pixel. The canvas aria-label and the "View the numbers" table are the AT surfaces; this is hover-only. */
    if (!tip) { tip = document.createElement('div'); tip.className = 'oc-tip'; tip.setAttribute('role', 'tooltip'); tip.setAttribute('aria-hidden', 'true'); plot.appendChild(tip); }
    tip.innerHTML = html;
    tip.classList.toggle('is-wide', !!wide);
    tip.hidden = false;
    /* Horizontally it is confined to the plot — a card hanging off the side of a chart in a list is worse
       than no card. Vertically it is allowed to spill past the canvas and over the legend below, because
       a card tall enough to need that is better read across the legend than squashed onto the price it is
       annotating. The limit is the CARD, which it never leaves. */
    const pb = plot.getBoundingClientRect(), hb = host.getBoundingClientRect(), tb = tip.getBoundingClientRect();
    const dy = pb.top - hb.top;                     // where the plot sits inside the card
    const g = (host.querySelector('canvas') || {})._geo;   // off the price scale too, where the pointer's price is, when there is room
    let left = x + 14;
    if (left + tb.width > (g ? g.W - g.PAD.r : pb.width - 6)) left = Math.max(6, x - tb.width - 14);
    let top = y - tb.height - 12;
    if (top < 4) top = y + 18;
    top = Math.min(top, hb.height - dy - tb.height - 4);
    top = Math.max(top, -dy + 4);
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
    return g && top + tb.height > g.H - g.PAD.b ? [left, left + tb.width] : null;   // the stretch of the time scale it covers, for the pointer's date to keep clear of
  }
  function hideTip(host) { const t = host.querySelector('.oc-tip'); if (t) t.hidden = true; }
  /* A box that scrolls has to be reachable from a keyboard, and named when it is — but a tape that fits must not leave a dead
     tab stop behind. Decided from the rendered width: after each load, and again whenever the chart changes size (opened full
     screen and put back, a window resized). */
  function fitTape(host) {
    const sc = host.querySelector('.oc-tape-scroll'); if (!sc) return;
    const over = sc.scrollWidth > sc.clientWidth + 1;
    if (over) { sc.tabIndex = 0; sc.setAttribute('role', 'region'); sc.setAttribute('aria-label', 'Recent transactions, scrollable'); }
    else { sc.removeAttribute('tabindex'); sc.removeAttribute('role'); sc.removeAttribute('aria-label'); }
  }

  /* Pointer handling. Markers win over the price readout when the pointer is on one, because a marker is
     the more specific thing the person is pointing at. */
  function wirePointer(host) {
    const cv = host.querySelector('canvas');
    if (!cv || cv._ptr) return;
    cv._ptr = true;
    const at = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    // the card first, then the lines: the date on the time scale keeps clear of the card
    const read = (h, html, x, y, wide) => { h.card = showTip(host, html, x, y, wide); cv._hover = h; paint(host, true); };
    const move = (e) => {
      const d = host._data; if (!d || !cv._geo) return;
      if (cv._panning) return;              // a pan is a different gesture; it owns the pointer while it lasts
      const { x, y } = at(e);
      const th = cv._ta && cv._ta.tipAt(x, y);
      if (th) { read({ x, y }, th.html, th.x, th.y, true); cv.style.cursor = 'help'; return; }
      const hit = (cv._hits || []).find(h => Math.hypot(h.x - x, h.y - y) <= h.r);
      if (hit) {
        read({ x, y }, markerHTML(hit, d), hit.x, hit.y, true);
        cv.style.cursor = 'pointer';
        return;
      }
      cv.style.cursor = 'crosshair';
      const pts = d.points || [];
      if (pts.length < 2) return;
      const g = cv._geo;
      const tGuess = g.t0 + ((x - g.PAD.l) / Math.max(1, g.W - g.PAD.l - g.PAD.r)) * (g.t1 - g.t0);
      // nearest sample, so the readout is always a real number and never an interpolation
      let i = 0, best = Infinity;
      for (let k = 0; k < pts.length; k++) { const dd = Math.abs(pts[k].t - tGuess); if (dd < best) { best = dd; i = k; } }
      /* The loop above always returns SOMETHING, so a pointer in the price gutter past the last candle was
         being answered with that candle's numbers as though it were pointing at them. Inside the plot the
         snap is fine and visible — the crosshair moves to the candle being read and the card names its
         time — but outside it there is nothing to read at all. Bound by the PLOT, not by distance to the
         nearest sample: a thinly-traded pool has real gaps between candles, and a distance rule turns
         those gaps into dead chart. */
      if (x < g.PAD.l - 4 || x > g.W - g.PAD.r + 4) { cv._hover = null; hideTip(host); paint(host, true); return; }
      read({ i }, tipHTML(host, d, i), g.px(pts[i].t), g.py(pts[i].p), false);
    };
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerdown', move);
    cv.addEventListener('pointerleave', () => { cv._hover = null; hideTip(host); paint(host, true); cv.style.cursor = ''; });
  }

  /* ═══ the two scales, and panning ═══════════════════════════════════════════════════════════════
     Zoom is a VIEW over data already loaded, not a new request: dragging the time axis does not go back
     to the chain, it changes which slice of the window the same points are drawn across. That keeps the
     gesture instant and costs the server nothing, and it is why the zoom stops at the edges of what was
     fetched rather than pretending to go further.

     Exponential, not linear: a fixed number of pixels should mean the same PROPORTIONAL change whether
     you are looking at a week or at ten minutes, which is what makes a drag feel like a scale rather
     than a slider. A full plot-width drag is about one e-fold either way.

     Panning lives on the canvas and only exists once you are zoomed in — with the whole window on screen
     there is nothing to pan to, and a drag that does nothing reads as a broken control. Let go at the
     live edge and the view re-pins itself there, so a chart left alone goes back to following the last
     trade instead of drifting quietly into the past. */
  const ZOOM_RATE = 2.2;
  function wireScales(host) {
    const cv = host.querySelector('canvas');
    const plot = host.querySelector('.oc-plot');
    if (!cv || !plot || plot._scales) return;
    plot._scales = true;
    const view = () => host._view || (host._view = defaultView());
    const redraw = () => paint(host, true);

    for (const g of plot.querySelectorAll('.oc-grab')) {
      const axis = g.dataset.grab;
      let from = null;
      g.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { g.setPointerCapture(e.pointerId); } catch {}
        from = { x: e.clientX, y: e.clientY, z: axis === 'x' ? view().x : view().y };
        g.classList.add('is-dragging');
        hideTip(host);
      });
      g.addEventListener('pointermove', (e) => {
        if (!from) return;
        // right stretches time, up stretches price — in both cases, away from where the scale's small end is
        const reach = Math.max(80, axis === 'x' ? plot.clientWidth : plot.clientHeight);
        const d = axis === 'x' ? (e.clientX - from.x) : (from.y - e.clientY);
        const z = clamp(from.z * Math.exp((d / reach) * ZOOM_RATE), ZOOM_MIN, ZOOM_MAX);
        if (axis === 'x') view().x = z; else view().y = z;
        redraw();
      });
      const end = (e) => {
        if (!from) return;
        from = null; g.classList.remove('is-dragging');
        try { g.releasePointerCapture(e.pointerId); } catch {}
      };
      g.addEventListener('pointerup', end);
      g.addEventListener('pointercancel', end);
      // the same control from the keyboard, because a drag is not available to everybody
      g.addEventListener('keydown', (e) => {
        const k = e.key;
        const step = (up) => {
          const z = clamp((axis === 'x' ? view().x : view().y) * (up ? 1.25 : 0.8), ZOOM_MIN, ZOOM_MAX);
          if (axis === 'x') view().x = z; else view().y = z;
          redraw();
        };
        if (axis === 'x' && (k === 'ArrowRight' || k === 'ArrowUp')) step(true);
        else if (axis === 'x' && (k === 'ArrowLeft' || k === 'ArrowDown')) step(false);
        else if (axis === 'y' && (k === 'ArrowUp' || k === 'ArrowRight')) step(true);
        else if (axis === 'y' && (k === 'ArrowDown' || k === 'ArrowLeft')) step(false);
        // Esc clears a zoom; with nothing to clear it is not the scale's, and travels on (closing the full-screen view, say)
        else if (k === 'Home' || (k === 'Escape' && isZoomed(host._view))) { host._view = defaultView(); redraw(); }
        else return;
        e.preventDefault();
      });
    }

    // panning: only meaningful once the window no longer fits on screen
    let pan = null;
    cv.addEventListener('pointerdown', (e) => {
      const g = cv._geo; if (!g || view().x <= 1) return;
      pan = { x: e.clientX, t1: g.t1, moved: false };
      try { cv.setPointerCapture(e.pointerId); } catch {}
    });
    cv.addEventListener('pointermove', (e) => {
      if (!pan) return;
      const g = cv._geo; if (!g) return;
      const dx = e.clientX - pan.x;
      if (!pan.moved && Math.abs(dx) < 4) return;       // a click is not a pan
      pan.moved = true;
      cv._panning = true;                               // the hover handler stands down while this is true
      cv.style.cursor = 'grabbing';
      hideTip(host); cv._hover = null;
      const perPx = g.span / Math.max(1, g.W - g.PAD.l - g.PAD.r);
      const t1 = clamp(pan.t1 - dx * perPx, g.fullT0 + g.span, g.fullT1);
      view().tEnd = (t1 >= g.fullT1 - 1) ? null : t1;   // back at the live edge: follow it again
      redraw();
    }, true);
    const endPan = (e) => {
      if (!pan) return;
      pan = null; cv._panning = false; cv.style.cursor = '';
      try { cv.releasePointerCapture(e.pointerId); } catch {}
    };
    cv.addEventListener('pointerup', endPan);
    cv.addEventListener('pointercancel', endPan);
    cv.addEventListener('dblclick', () => { host._view = defaultView(); redraw(); });

    const reset = plot.querySelector('.oc-reset');
    if (reset) reset.addEventListener('click', () => { host._view = defaultView(); redraw(); });
  }

  /* ═══ markers: fetch ═══
     One request per chart per timeframe change, not per tick. Charts appear in lists, so this is behind
     the same visibility gate the price poll uses: a chart nobody is looking at asks for nothing. */
  async function loadMarkers(host) {
    const d = host._data; if (!d) return;
    if (host.dataset.chain && host.dataset.chain !== 'robinhood') return;   // Send Calls and Sent Its are the home chain's; a pool elsewhere has no markers
    const pts = d.points || []; if (!pts.length) return;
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
      if (m && m.types) { d.markers = m; host._devLoaded = wantDev; paint(host); renderLegend(host); }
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
    const pts = (d && d.points) || [];
    const t0 = pts.length ? pts[0].t * 1000 : 0, t1 = pts.length ? pts[pts.length - 1].t * 1000 : Date.now();
    // in-window only: this number has to agree with what is actually drawn on the canvas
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
    const pts = data.points || [];
    // nothing drawn: the status line says what the canvas says ('Reading the chain…', 'Could not read…', the pool's own note)
    if (!pts.length) return data._msg || data.note || 'No trades to chart yet.';
    const first = pts[0].p, last = pts[pts.length - 1].p;
    const chg = first > 0 ? ((last - first) / first) * 100 : 0;
    return fmtPrice(last, quoteUsd(data), data.quote) + ' — ' + (chg >= 0 ? 'up ' : 'down ') + Math.abs(chg).toFixed(2) +
      '% over this window' + (data.swaps != null ? ', from ' + data.swaps + (data.swaps === 1 ? ' on-chain swap' : ' on-chain swaps') : '') + '.';
  }

  function tableHTML(data) {
    const pts = (data.points || []).slice(-40).reverse();
    if (!pts.length) return '';
    return '<table class="oc-table"><caption class="sr-only">Recent prices for this pair, newest first</caption>' +
      '<thead><tr><th scope="col">Time (UTC)</th><th scope="col">Price</th><th scope="col">Swaps</th></tr></thead><tbody>' +
      pts.map(q => {
        const t = new Date(q.t * 1000).toISOString().slice(5, 16).replace('T', ' ');
        return '<tr><td>' + t + '</td><td>' + esc(fmtPrice(q.p, quoteUsd(data), data.quote)) + '</td><td>' + (q.n || '') + '</td></tr>';
      }).join('') + '</tbody></table>';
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
  const UNFOLLOWED = { cls: 'is-unknown', word: 'not followed', tip: 'Profit and loss are followed on Robinhood Chain’s own tape only.' };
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
    const far = farChain(host);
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
        'Profit and loss are followed on Robinhood Chain’s own tape only, so every address here is marked <b class="oc-k">not followed</b> and no profit or loss is claimed for anyone. ' +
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

  // History becomes a point series; the live poll appends to the same series, so the line is one
  // continuous thing rather than a chart with a separate "live" gadget bolted on.
  function pointsFromCandles(cs) { return (cs || []).map(c => ({ t: c.t, p: c.c, n: c.n, h: c.h, l: c.l })); }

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
    if (d0.stale && d0._staleAt && d0.staleMaxMs && Date.now() - d0._staleAt > d0.staleMaxMs) host._data = { points: [] };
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
      '<button class="oc-mk' + (on ? ' is-on' : '') + '" type="button" data-avg="1" aria-pressed="' + on + '" data-tip="Charts one price from this token’s pools, each counted by its size">Average' + (n ? ' · ' + n + ' pool' + (n === 1 ? '' : 's') : '') + '</button>' +
      '<button class="oc-mk' + (on ? '' : ' is-on') + '" type="button" data-avg="0" aria-pressed="' + !on + '" data-tip="Charts this one pool’s own trades alone, as before">This pool</button>' +
      '<button class="oc-mk" type="button" data-avg-list aria-expanded="' + !!host._avgOpen + '" data-tip="Lists the pools in the average, and those left out and why">Pools ' + (host._avgOpen ? '▴' : '▾') + '</button>' +
      (away ? '<button class="oc-mk" type="button" data-avg-home data-tip="Goes back to the pool this chart opened on">↩ First pool</button>' : '');
    box.hidden = !host._avgOpen;
    box.innerHTML = host._avgOpen ? avgListHTML(host) : '';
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
      host._view = defaultView();        // a new timeframe is a new window — it starts where it fits
      host._sayNow = true;               // a fresh load (first paint or a timeframe change) is always announced
      stopTicking(host);                 // the old timeframe's live tick must not keep drawing under the new button
      status.textContent = readingWords(host);   // 'Reading the chain…' at home; 'Reading GeckoTerminal…' for a pool on another chain
    } else if (host._retries) status.textContent = againWords(host);
    const cv = host.querySelector('canvas');
    // something on the canvas while the source is being read, rather than an empty box that reads as broken
    host._data = host._data || { points: [] };
    if (!again) host._data._msg = readingWords(host);
    if ((host._data.points || []).length < 2) paint(host, true);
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
    d.points = pointsFromCandles(d.candles);
    // the answer says which sites list this pool (another chain's does; see markSources): the switch follows it, not an assumption
    if (farChain(host) && d.sources) markSources(host, d.sources);
    if (d.stale) d._staleAt = Date.now() - (Number(d.ageMs) || 0);   // the server measured the age; count on from it here
    /* An empty window is a fact about the pool only where the swaps were read from the pool itself. At home an empty answer IS
       the chain's own Swap logs saying nobody traded; elsewhere it is GeckoTerminal having no candles, which says nothing
       about whether anyone traded — so a far host says that, whatever the answer's own note claims. */
    d._msg = !farChain(host) ? (d.note || 'No swaps on this pool in this window. The pool exists; nobody traded it.')
      : !d.points.length ? 'GeckoTerminal has no candles for this pool in this window — that says nothing about whether it traded.'
      : d.points.length < 2 ? 'GeckoTerminal has a single candle for this pool in this window — too few to draw a line, and that says nothing about how much it traded.'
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
    /* How many of those points are HISTORY. The live tick appends behind this line and only ever
       trims what it appended — see TAIL_MAX. */
    host._hist = d.points.length;
    host._data = d;
    paint(host);
    renderAvg(host);
    const tbl = host.querySelector('.oc-table-wrap');
    if (tbl) tbl.innerHTML = tableHTML(d);
    const tape = host.querySelector('.oc-tape-wrap');
    if (tape) {
      tape.innerHTML = tapeHTML(d, host);
      const det = host.querySelector('.oc-trades');
      // no swaps in the window → no tape to open, so the disclosure goes away rather than opening on nothing
      if (det) det.hidden = !(d.trades && d.trades.length);
      /* A box that scrolls has to be reachable from a keyboard, and named when it is — but a tape that
         fits must not leave a dead tab stop behind, so this is decided from the rendered width. */
      requestAnimationFrame(() => fitTape(host));
    }
    wirePointer(host);
    wireScales(host);
    renderLegend(host);
    if (!(again && d.markers)) loadMarkers(host);
    if (host._ta) host._ta.refresh();
    /* No live tick on a stale chart: it would join today's price to a chart from minutes ago with a
       straight line across a stretch nobody read. The tick starts again with the next fresh chart. */
    if (d.stale) stopTicking(host); else startTicking(host);
  }

  function paint(host, hoverOnly) {
    const d = host._data; if (!d) return;
    const cv = host.querySelector('canvas');
    d._toggles = host._toggles;          // draw() reads these to decide which marker layers to render
    d._view = host._view || (host._view = defaultView());
    d._reading = readingWords(host);     // drawEmpty()'s fallback sentence while nothing is drawn: the host's own source, never "the chain" for GeckoTerminal's candles
    draw(cv, d);
    const rb = host.querySelector('.oc-reset');
    if (rb) rb.hidden = !isZoomed(host._view);
    if (hoverOnly) return;               // a crosshair repaint must not redo the status line and the table
    // an old chart says so before anything else: the server marks it `stale`, with `asOf`, when the chain is not answering
    // a stale chart's age is worked out here on every draw (from the server's ageMs), so it never freezes at the minute it arrived
    const ago = d.stale && (d._staleAt || d.asOf) ? Math.max(1, Math.round((Date.now() - (d._staleAt || d.asOf)) / 60000)) : 0;
    const sum = (ago ? '⚠️ ' + silentWords(host) + ', so this is the chart as it stood ' + ago + ' minute' + (ago === 1 ? '' : 's') + ' ago. ' + (host._reasking ? 'This page asks again every minute while you are looking at it. ' : 'Reload the page to try again. ') : '') + (avgMany(host) ? 'Average of ' + d.avg.n + ' pools. ' : '') + summarise(d);
    const srcChip = host.querySelector('.oc-src');
    const far = farChain(host);   // another chain's candles come from GeckoTerminal, not from a live reserves read
    if (srcChip) srcChip.textContent = ago ? (far ? '📊 GeckoTerminal · as of ' : '⛓️ on-chain · as of ') + new Date(d._staleAt || d.asOf).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : (far ? '📊 GeckoTerminal · ' + farEveryWords(host) : '⛓️ on-chain · live');
    /* F004: this is a polite live region, and paint() runs on every 1s poll tick — so a screen reader was
       read the whole summary sentence once a second for as long as the chart was on screen. The canvas
       label follows every repaint silently; the SPOKEN line only changes when the summary text actually
       changed, and live ticks re-announce at most once every 30s. A timeframe load resets the throttle so
       "switch to 1d" is spoken at once. */
    cv.setAttribute('aria-label', sum);
    const st = host.querySelector('.oc-status');
    const nowMs = Date.now();
    if (st.textContent !== sum && (!host._saidAt || nowMs - host._saidAt >= 30000 || host._sayNow)) { st.textContent = sum; host._saidAt = nowMs; host._sayNow = false; }
    const pts = d.points || [];
    const dir = pts.length ? dirOf(pts) : 1;
    host.classList.toggle('is-up', dir >= 0);
    host.classList.toggle('is-down', dir < 0);
    const live = host.querySelector('.oc-live');
    if (live && pts.length) {
      const last = pts[pts.length - 1].p;
      live.textContent = fmtPrice(last, quoteUsd(d), d.quote);
      live.classList.remove('tick'); void live.offsetWidth; if (!reduced()) live.classList.add('tick');
    }
  }

  /* ---------- the 1-second live tick ----------
     Polls a spot-price endpoint that costs ONE eth_call and is coalesced+cached server-side, not the
     full history endpoint. Stops entirely when the tab is hidden or the chart scrolls out of view,
     because a chart nobody is looking at should not be polling anything. */
  function startTicking(host) {
    stopTicking(host);
    const pair = host.dataset.pair, token = host.dataset.token;
    /* a pool on another chain has no reserves read of its own here: its candles are asked for again (served from the server's
       cache between refreshes), once a minute at most, and only while someone can see the chart */
    if (host.dataset.chain && host.dataset.chain !== 'robinhood') {
      const every = Math.max(30000, Number(host.dataset.poll) || 60000);
      host._tick = setInterval(() => { if (!document.hidden && host.isConnected && host._visible) load(host, true); }, every);
      return;
    }
    let missed = 0;
    const tick = async () => {
      if (document.hidden || !host.isConnected || !host._visible) return;
      try {
        // while the chart is the average of two pools or more, the price between candles is their average too
        const res = await fetch('/api/price?pair=' + encodeURIComponent(pair) + '&token=' + encodeURIComponent(token) + (avgMany(host) ? '&avg=1' : ''),
          { credentials: 'same-origin' });
        const r = await res.json().catch(() => null);
        if (host._dead) return;   // torn down mid-tick (destroy): the interval is already cleared, this answer is nobody's
        if (res.ok && r && r.price > 0 && host._data) {
          missed = 0;
          const pts = host._data.points;
          const t = Math.floor((r.at || Date.now()) / 1000);
          const last = pts[pts.length - 1];
          if (last && t - last.t < 1) { last.p = r.price; }   // same second — update in place
          else pts.push({ t, p: r.price, n: 0, live: true });
          /* Bound the LIVE TAIL, not the series. This was `splice(0, …)`, which evicts from the FRONT —
             so once the buffer filled (about twelve minutes on a 1h chart) every further tick deleted a
             history candle. The window silently shrank to the last few minutes while the timeframe
             button still said 1h, the summary and the table narrowed with it, and every marker older
             than the surviving head was dropped by the `ts < t0` test without a word. */
          const head = host._hist || 0;
          if (pts.length > head + TAIL_MAX) pts.splice(head, pts.length - head - TAIL_MAX);
          if (r.ethUsd) host._data.ethUsd = r.ethUsd;
          if (r.quoteUsd !== undefined) host._data.quoteUsd = r.quoteUsd;   // null is an answer: no dollars
          if (r.quote) host._data.quote = r.quote;
          paint(host);
        } else if (++missed === 3) {
          /* Three in a row is an outage, not a blip. A 429 body carries `error`, not `why`, so the old
             shape matched neither branch: `missed` never moved, the green live chip stayed lit, and the
             chart quietly stopped updating while still claiming to be live. */
          host.querySelector('.oc-status').textContent = res.status === 429
            ? '⚠️ Live price paused — too many requests from this network. The history below is still on-chain.'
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
    host._tick = setInterval(tick, Math.max(1000, pollMs));
    tick();
  }
  function stopTicking(host) { if (host._tick) { clearInterval(host._tick); host._tick = null; } }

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
      '<div class="oc-head">' +
        '<div class="oc-tfs" role="tablist" aria-label="Chart timeframe">' +
          // another chain's candles come from GeckoTerminal, whose finest width is a minute: no 1s button there
          TF.filter(([k]) => !(k === '1s' && host.dataset.chain && host.dataset.chain !== 'robinhood')).map(([k, lbl]) => '<button class="oc-tf' + (k === (host.dataset.tf || '1h') ? ' is-on' : '') +
            '" type="button" data-tip="Reloads the chart at this candle size and window" role="tab" aria-selected="' + (k === (host.dataset.tf || '1h')) + '" data-tf="' + k + '">' + lbl + '</button>').join('') +
        '</div>' +
        '<span class="oc-live" aria-live="off"></span>' +
        (host.dataset.chain && host.dataset.chain !== 'robinhood'
          ? '<span class="oc-src" title="Candles and trades for this pool from GeckoTerminal, drawn by this site and asked for again ' + farEveryWords(host) + ' (GeckoTerminal’s data, cached up to 90 s)">📊 GeckoTerminal · ' + farEveryWords(host) + '</span>'
          : '<span class="oc-src" title="History from this pair contract&#39;s own Swap events; the live price from its reserves, every ' +
          Math.round(Math.max(1000, Number(host.dataset.poll) || 1000) / 1000) + 's">⛓️ on-chain · live</span>') +
        '<button class="cf-open" type="button" data-cf-open aria-haspopup="dialog" aria-label="Show the ' + esc(host.closest('[data-cf-unit]').getAttribute('data-cf-title') || 'price chart') + ' full screen" data-tip="Opens this chart full screen — Close or Esc brings it back"><i class="cf-ico" aria-hidden="true"></i></button>' +
      '</div>' +
      '<div class="oc-plot">' +
        '<canvas class="oc-canvas" role="img" aria-label="Price chart"></canvas>' +
        /* The two scales are real controls, not decoration on the canvas: a button each, laid exactly over
           the margins the renderer reserves for them, so they can be dragged, tabbed to and driven from
           the keyboard. They are also the only elements here with touch-action:none — the canvas keeps
           pan-y so a phone can still scroll the page by dragging over the chart. */
        '<button class="oc-grab oc-grab-x" type="button" data-tip="Stretches or squeezes the time axis — drag or use arrow keys" data-grab="x"' +
          ' aria-label="Time scale. Drag right to stretch time and see less of it, left to fit more in. Arrow keys also work; press Home to fit the window."' +
          ' title="Drag to stretch or compress time"><span><i class="oc-grab-ico" aria-hidden="true"></i></span></button>' +
        '<button class="oc-grab oc-grab-y" type="button" data-tip="Stretches or squeezes the price scale — drag or use arrow keys" data-grab="y"' +
          ' aria-label="Price scale. Drag up to stretch the price range and see it in more detail, down to fit more in. Arrow keys also work; press Home to fit the window."' +
          ' title="Drag to stretch or compress the price scale"><span><i class="oc-grab-ico oc-grab-ico-y" aria-hidden="true"></i></span></button>' +
        '<button class="oc-reset" type="button" data-tip="Puts the whole window back and follows the live price" hidden>↺ Fit</button>' +
      '</div>' +
      // the average of the token's pools first, this pool alone second, and the list of pools behind both (renderAvg fills these)
      '<div class="oc-avg" role="group" aria-label="Price source"></div><div class="oc-avg-box" hidden></div>' +
      // the marker legend is the home chain's: no layer is read for a pool elsewhere, so no row of toggles is built for one (renderLegend guards the same)
      (farChain(host) ? '' : '<div class="oc-legend" role="group" aria-label="Which markers to show"></div>') +
      // chart tools (public/chartta.js fills these): patterns and signal dots for verified members, and lines anyone can draw
      '<div class="oc-ta" role="group" aria-label="Chart tools"></div><div class="cta-box" hidden></div>' +
      '<p class="oc-status" role="status" aria-live="polite"></p>' +
      '<details class="oc-data"><summary>View the numbers</summary><div class="oc-table-wrap"></div></details>' +
      '<details class="oc-data oc-trades" hidden><summary>Recent transactions ⛓️</summary><div class="oc-tape-wrap"></div></details>';
    host._toggles = loadToggles();
    withTA((TA) => {
      if (host._dead || !host._wired || host._ta) return;
      host._ta = TA.attach({ bar: host.querySelector('.oc-ta'), box: host.querySelector('.cta-box'), btnClass: 'oc-mk', query: () => taQuery(host), every: () => TA_EVERY[host.dataset.tf || '1h'] || 300e3,
        width: () => (Number((host._data || {}).tfSec) || 0) * 1000,   // a candle's width: zoomed out, the patterns are read on wider blocks too
        canvas: host.querySelector('canvas'), quiet: () => { const c = host.querySelector('canvas'); if (c) c._hover = null; hideTip(host); },
        // what a signal alert on this chart is called in the member's bell (the server checks it, and falls back to the pool's address)
        name: () => { const u = host.closest('[data-cf-unit]'), t = ((u && u.getAttribute('data-cf-title')) || '').replace(/\s*price chart$/i, '').trim(); return t; },
        linesKey: () => (host.dataset.pair && host.dataset.token ? 'pair:' + (host.dataset.chain || 'robinhood') + ':' + host.dataset.pair.toLowerCase() + ':' + host.dataset.token.toLowerCase() : null),
        fmt: (v) => fmtPrice(v, quoteUsd(host._data || {}), (host._data || {}).quote), redraw: () => { if (!host._dead && host._data) paint(host, true); } });
      host.querySelector('canvas')._ta = host._ta;
      // the 📊 Indicators switch joins the same row of tools: worked in the browser from this chart's candles, open to everyone
      withInd((I) => {
        if (host._dead || !host._wired || host._ind) return;
        host._ind = I.attach({ bar: host.querySelector('.oc-ta'), after: host.querySelector('.cta-box'), btnClass: 'oc-mk', stage: host.querySelector('.oc-plot'), candles: () => indRows(host),
          scale: () => quoteUsd(host._data || {}) || 1, redraw: () => { if (!host._dead && host._data) paint(host, true); } });
        host.querySelector('canvas')._ind = host._ind;
        if (host._data) paint(host, true);
      });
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
      const b = e.target.closest('.oc-tf');
      if (b) {
        host.dataset.tf = b.dataset.tf;
        host.querySelectorAll('.oc-tf').forEach(x => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-selected', String(on)); });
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
    host._onResize = () => { clearTimeout(rt); rt = setTimeout(() => { if (host._dead) return; if (host._data) paint(host); fitTape(host); }, 150); };
    window.addEventListener('resize', host._onResize);
    // ...and whenever its own box changes size with the window standing still (opened full screen, put back, a column
    // reflowing): redrawn sharp at the new size, not the old picture stretched
    if (typeof ResizeObserver === 'function') {
      let seen = '';
      host._ro = new ResizeObserver(() => {
        const r = host.querySelector('.oc-canvas').getBoundingClientRect(), k = Math.round(r.width) + 'x' + Math.round(r.height);
        if (!r.width || !r.height || k === seen) return;
        seen = k;
        // a crosshair and its card belong to a pointer position at the old size
        const cv = host.querySelector('.oc-canvas'); cv._hover = null; cv.style.cursor = ''; hideTip(host);
        if (host._data) paint(host, true);   // the picture only: the status line and the table do not change with the size
        fitTape(host);
      }).observe(host.querySelector('.oc-canvas'));
    }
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
    if (host._ta) { host._ta.stop(); host._ta = null; const c = host.querySelector('canvas'); if (c) c._ta = null; }
    if (host._ind) { host._ind.stop(); host._ind = null; const c = host.querySelector('canvas'); if (c) c._ind = null; }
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
