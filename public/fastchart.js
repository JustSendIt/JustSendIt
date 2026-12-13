/* ===== The live chart: the venues' public trades, drawn as they print (lib/livechart.js serves /api/live/…) =====
   Owner, 2026-12-09: "…the chart of ETH as the main view … the best place for people to watch the fastest charts on the internet."
   Market Data's main view. Candles (or a line) of one market, with its volume underneath. It opens on the average of every
   venue (owner, 2026-12-09: "have the prices of charts be an aggregate average of all platforms"): each venue's last trade,
   weighted by what it traded in the last minute. The venues it averages are listed under the chart, each with its own
   price and its share, and pressing one charts that venue alone, as before. The history is the venue's own candles (the
   venues' candles averaged, on the average); from then on every trade the server hears is sent here within a twentieth of
   a second and folded into the candle being made. 1s and 5s candles are made from those trades alone, so they start when the server's feed did.
   Both scales move, the same way as the Liquidity Map: drag the chart through time, drag the price scale or the time scale to
   stretch it, pinch, Ctrl or ⌘ with the wheel; a double-click on a scale fits it again. The chart can also be dragged
   ahead of now (owner, 2026-12-11): the time to come is an empty band after a dashed "now" line, a whole blank screen of
   it and as far as the Quantum lean reaches, and the chart follows the price again once now has caught up, or on Reset.
   No words are drawn on a candle (owner, 2026-12-11: "no text should cover the view of any candles on the chart"): every
   label on the plot asks where the candles are first. Nothing pops up over the chart (owner, 2026-12-12): the pointer's
   date is on the time scale, its price on the price scale, and the candle's figures in one fixed line under the chart.
   Speed (owner, 2026-12-11): the first read is begun in the page's head (chartwarm.js), the live feed opens beside the read
   rather than after it, and a chart read a moment ago is drawn at once while its fresh answer is on the way.
   Quantum lean (lib/predict.js; owner, 2026-12-11: "for all users on all time durations … toggle it on and off like
   patterns and signals and indicators"): a switch with the chart tools, on until switched off. The model's guess for the
   candle being made is a dashed line at the close it is measured from, tagged with its width, an arrow and its chance;
   its record and its 30-day test are said under the chart. Dragged ahead of now, every width's guess runs out to its own
   candle's close (the day's the furthest).
   A token's chart is this chart too (owner, 2026-12-12: "put a chart view similar to the market data page chart views to
   every token that is scanned with the same functions as the market data charts"). There the page brings the candles
   (`feed`, public/chart.js: a pool's own swaps, or GeckoTerminal's candles) and this file draws them: the same candles,
   volume, scales, dragging, tools and line of figures. What only a followed market has is left out of it: the venues and the
   trades as they print. Its price is read by the page and given with .tick(). Its Quantum lean (owner, 2026-12-13: "add the
   quantum lean and live prices to token charts too") is a model of that pool's own (lib/poollean.js), asked for through feed.lean.
   The keyboard works it too: with the chart focused, ← → move through time, ↑ ↓ zoom it, with Shift the price scale, Home puts it back.
   FastChart.mount(box, { sym, venue, tf, onPrice }) draws one; .set({ sym, venue, tf }) changes it; .stop() ends it.
   FastChart.mount(box, { feed }) draws the page's own candles: .put(rows, fresh) gives them ([t, o, h, l, c, v] in ms, in any
   unit the feed can put in words), .tick(at, price, traded) a price read since, .redraw(), .refresh() (the patterns), .canvas. */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const SEC = 1000, MIN = 60e3;
  const TFS = [['1s', SEC, '1 second'], ['5s', 5 * SEC, '5 seconds'], ['1m', MIN, '1 minute'], ['5m', 5 * MIN, '5 minutes'], ['15m', 15 * MIN, '15 minutes'], ['1h', 60 * MIN, '1 hour'], ['1d', 1440 * MIN, '1 day']];
  const TF_MS = Object.fromEntries(TFS.map((t) => [t[0], t[1]]));
  const VENUES = [['coinbase', 'Coinbase', 'spot'], ['kraken', 'Kraken', 'spot'], ['hyperliquid', 'Hyperliquid', 'perps']];
  const ALL = 'all', ALL_NAME = 'All venues';   // the average of the venues: the chart's first view
  const nameOf = (id) => (id === ALL ? ALL_NAME : (VENUES.find((v) => v[0] === id) || VENUES[0])[1]);
  const SHOWN = 120;                   // candles on screen at first
  const AHEAD = 1;                     // dragged ahead of now, the whole screen can be time to come (and further: as far as the lean reaches)
  const SEEN = new Map(), SEEN_MS = 2 * MIN;   // "sym|venue|tf" → { at, candles }: a chart read a moment ago is drawn at once
  const LEAN_TFS = ['1m', '5m', '15m', '1h', '1d'];   // the widths the model guesses (lib/predict.js)
  const LEAN_OF = { '1s': '1m', '5s': '1m' };         // a chart of seconds shows the minute's lean: the model's narrowest
  const LEAN_KEY = 'jsi:chart-lean';                   // the Quantum lean switch, kept on this device ('1': on). Off until switched on (owner, 2026-12-11: "Make quantum lean off by default")
  const LEAN_BTN = '<button type="button" class="lm-range cta-btn" data-lean aria-pressed="false" data-tip="Shows a test model’s guess for where each candle closes. Not advice">⚛️ Quantum lean</button>';
  // the read chartwarm.js began in the page's head, if it is this chart's and still fresh: taken once
  const takeWarm = (key) => { const w = window.__fcWarm; if (!w || w.key !== key || Date.now() - w.at > 5000) return null; window.__fcWarm = null; return w.p; };
  const UP = '#c6f000', DOWN = '#ff5d5d', INK = '#f2f6ec';
  const VOL = 0.16;   // the share of the height the volume bars take
  /* The numbers on the chart follow the page's text (owner, 2026-12-09: "make sure the numbers on a chart are readable at
     all responsive sizes"): 12px on a phone, growing with the screen to 18px on a wide one. The price scale is as wide as
     its widest label and the time scale as tall as its text, so a number is never cut. */
  const textPx = (el) => clamp(Math.round((parseFloat(getComputedStyle(el).fontSize) || 16) * 0.72), 12, 20);
  const FONT = (wt, n) => wt + ' ' + n + 'px Rubik, system-ui, sans-serif';
  const TICKS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400, 172800, 604800, 2592000];   // seconds between two time labels
  const dp = (p) => (p >= 1000 ? 2 : p >= 1 ? 2 : 4);
  const money = (n) => (n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: dp(n), maximumFractionDigits: dp(n) }));
  const qty = (n) => (n == null || !Number.isFinite(n) ? '—' : n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n >= 1 ? n.toFixed(2) : n.toFixed(4));
  const clock = (t, secs) => new Date(t).toLocaleTimeString([], secs ? { hour: 'numeric', minute: '2-digit', second: '2-digit' } : { hour: 'numeric', minute: '2-digit' });
  const dayOf = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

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

  function mount(box, opt) {
    opt = opt || {};
    const F = opt.feed || null;   // the page's own candles (a token's pool), or null: a market this site follows
    const WIDTHS = F ? F.tfs : TFS, WIDE = F ? Object.fromEntries(F.tfs.map((t) => [t[0], t[1]])) : TF_MS;
    const px = F ? (n) => (n == null || !Number.isFinite(n) ? '—' : F.fmt(n)) : money;
    let sym = opt.sym || 'ETH', venue = opt.venue || ALL, tf = opt.tf || '1m', style = 'candles';
    let cs = [], meta = null, es = null, dead = false, layout = null, hover = null, gen = 0;
    let span = SHOWN * WIDE[tf], tEnd = null, ahead = false, yMode = 'fit', yLo = 0, yHi = 0;
    let got = false, pend = null, lean = null, leanKey = '', leanAt = 0, leanWhy = '', leanHits = [], leanPick = null;
    let leanOn = false; try { leanOn = localStorage.getItem(LEAN_KEY) === '1'; } catch {}
    if (F && !F.lean) leanOn = false;
    let moved1 = false;      // the visitor has moved this chart: it is no longer fitted to its box by itself
    let skew = 0, lastAt = 0, lastPrice = null, prevPrice = null, heard = [], venuesNow = null, avgNow = null, opened = 0, state = 'loading', why = '';
    let drawT = null, drawnAt = 0, factT = null;
    box.classList.add('fc');
    const venuesHTML = () => '<div class="lm-ranges fc-venues" role="group" aria-label="Price source">' +
        '<button type="button" class="lm-range fc-venue fc-avg" data-venue="' + ALL + '" aria-pressed="' + (venue === ALL) + '" data-tip="Charts one price from every venue, each counted by what it traded in the last minute"><span class="fc-v-s" aria-hidden="true">·</span> Average <b class="fc-v-p">—</b><span class="sr-only fc-v-w"></span></button>' +
        VENUES.map(([id, n, kind]) => '<button type="button" class="lm-range fc-venue" data-venue="' + id + '" aria-pressed="' + (id === venue) + '" data-tip="Charts ' + n + '’s own ' + kind + ' trades and candles"><span class="fc-v-s" aria-hidden="true">·</span> ' + n + (kind === 'perps' ? ' <i>perps</i>' : '') + ' <b class="fc-v-p">—</b><i class="fc-v-sh"></i><span class="sr-only fc-v-w"></span></button>').join('') + '</div>';
    box.innerHTML =
      '<div class="fc-head"><p class="fc-price"><b class="fc-px">—</b> <span class="fc-chg"></span></p>' +
        (F ? F.side || '' : '<p class="fc-live"><span class="fc-dot" aria-hidden="true"></span><span class="fc-live-t">Opening the feed…</span></p>') + '</div>' +
      // one row above the chart (the candle's width) so the candles are on the first screen; the venue and the drawing are under it
      '<div class="lm-bar"><div class="lm-ranges" role="group" aria-label="Candle width">' + WIDTHS.map(([n, , words]) => '<button type="button" class="lm-range" data-tf="' + n + '" aria-pressed="' + (n === tf) + '" data-tip="Each candle is ' + words + ' of trades">' + n + '</button>').join('') + '</div></div>' +
      '<div class="lm-stage fc-stage"><canvas class="lm-canvas" role="img" tabindex="0" aria-label="' + (F ? 'Price chart' : 'Live price chart') + '. Arrow keys move and zoom it, Home puts it back."></canvas>' +
        '<div class="lm-ax lm-ax-y" aria-hidden="true"></div>' +
        '<div class="lm-ax lm-ax-x" aria-hidden="true"></div>' +
        '<p class="lm-empty" hidden></p></div>' +
      '<div class="lm-read fc-read"></div>' +   // what the pointer is on, in words: the newest candle while it is on nothing
      // the average first, then every venue it is made from: each button carries that venue's own last trade, its share of the
      // average and whether its feed is up, and pressing one charts that venue alone
      '<div class="lm-bar fc-under">' + (F ? F.sources || '' : venuesHTML()) +
        '<div class="lm-ranges" role="group" aria-label="Chart">' +
          '<button type="button" class="lm-range" data-style="candles" aria-pressed="true" data-tip="Draws each stretch of time as a candle">Candles</button>' +
          '<button type="button" class="lm-range" data-style="line" aria-pressed="false" data-tip="Draws the closing prices as one line">Line</button>' +
          '<button type="button" class="lm-range" data-act="reset" data-tip="Back to the newest trades, fitted to the screen">Reset</button>' +
        '</div>' +
        // chart tools (public/chartta.js fills these): patterns and signal dots for verified members, and lines anyone can draw
        '<div class="lm-ranges fc-ta" role="group" aria-label="Chart tools">' + (F && !F.lean ? '' : LEAN_BTN) + '</div></div>' +
      (F ? F.below || '' : '') +
      '<div class="cta-box" hidden></div>' +
      (F ? '' : '<p class="sr-only fc-sr"></p>') +
      '<p class="lm-note fc-lean" hidden></p>' +
      (F ? '' : '<p class="lm-note fc-note"></p>');
    const $ = (q) => box.querySelector(q);
    const cv = $('canvas'), ctx = cv.getContext('2d'), stage = $('.fc-stage'), read = $('.fc-read'), empty = $('.lm-empty'), axY = $('.lm-ax-y'), axX = $('.lm-ax-x');
    const ms = () => WIDE[tf], nowS = () => Date.now() + skew;
    // a time under the pointer, read as its candle's start (a day's candle: the day pointed at), and that time with its date
    const slot = (t) => (ms() >= 1440 * MIN ? t : Math.floor(t / ms()) * ms());
    const stamp = (t) => (ms() >= 1440 * MIN ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : dayOf(t) + ', ' + clock(t, ms() < MIN));
    const edge = () => (cs.length ? Math.max(nowS(), cs[cs.length - 1][0]) : nowS());   // the live edge: now, on the server's clock

    /* How much time the chart opens on: SHOWN candles of it. A pool's chart opens on what its box has room to draw as candles,
       on a dozen candles at least however far apart its trades are, and on all of a new pool's without a blank stretch before it. */
    function opens() {
      if (!F || !cs.length) return SHOWN * ms();
      const n = clamp(Math.floor((stage.clientWidth - 80) / 6), 36, SHOWN), t = edge();
      return clamp((t - Math.max(cs[0][0] - ms(), Math.min(t - n * ms(), cs[Math.max(0, cs.length - 12)][0] - ms()))) / 0.96, 24 * ms(), 720 * ms());
    }
    function home() {
      span = opens(); tEnd = null; ahead = false; yMode = 'fit'; moved1 = false;
      const last = F && cs.length ? cs[cs.length - 1][0] + ms() : 0;
      if (last && edge() - last > span * 0.8) { span = clamp((last - cs[0][0]) / 0.9, 24 * ms(), SHOWN * ms()); tEnd = last + span * 0.06; }   // nobody has traded in a long while: it opens on the last trades there were
    }
    function win() {
      const e = edge() + span * 0.04;                             // a little room after the candle being made
      if (ahead && e >= tEnd) { tEnd = null; ahead = false; }     // dragged ahead, and now has caught up: follow the price again
      const t1 = tEnd == null ? e : tEnd;
      return { t0: t1 - span, t1 };
    }
    function press() {
      for (const b of box.querySelectorAll('[data-tf]')) b.setAttribute('aria-pressed', String(b.dataset.tf === tf));
      for (const b of box.querySelectorAll('[data-venue]')) b.setAttribute('aria-pressed', String(b.dataset.venue === venue));
      for (const b of box.querySelectorAll('[data-style]')) b.setAttribute('aria-pressed', String(b.dataset.style === style));
    }
    function draw() {
      clearTimeout(drawT); drawT = null; drawnAt = Date.now();
      const w = Math.max(200, Math.floor(stage.clientWidth)), h = Math.max(140, Math.floor(stage.clientHeight)), dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      layout = null; leanHits = [];
      const fs = textPx(stage), FOOT = fs + 14, W = win(), m = ms();
      const seen = []; for (const c of cs) if (c[0] + m > W.t0 && c[0] < W.t1) seen.push(c);
      /* dragged ahead of now, few candles are left on screen and then none: the price scale then stays on the newest
         stretch (a third of a screen of it), so the time to come has prices beside it and nothing jumps as the last candle leaves */
      let fit = seen;
      if (ahead && cs.length) { const from = edge() - span * 0.3; if (from < W.t0) { fit = []; for (const c of cs) if (c[0] + m > from && c[0] < W.t1) fit.push(c); } }
      // the pattern lines ahead of now fit on the price scale too (owner, 2026-12-11: "Scale the charts to fit the patterns ahead"), until the scale is dragged by hand
      const far = yMode !== 'own' && ta && ta.range ? ta.range(W.t0, W.t1) : null;
      let lo = Infinity, hi = -Infinity, vmax = 0;
      for (const c of fit) { if (c[3] < lo) lo = c[3]; if (c[2] > hi) hi = c[2]; if (c[5] > vmax) vmax = c[5]; }
      if (far) { lo = Math.min(lo, far[0]); hi = Math.max(hi, far[1]); }
      if (yMode === 'own') { lo = yLo; hi = yHi; } else { const pad = Math.max((hi - lo) * 0.08, hi * 0.0004); lo = Math.max(0, lo - pad); hi += pad; }
      const plotH = h - FOOT, priceH = plotH * (1 - VOL);
      const want = (hi - lo) / clamp(Math.floor(priceH / (fs * 3.4)), 2, 6), mag = Math.pow(10, Math.floor(Math.log10(want))), tick = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((t) => t >= want) || want;
      // a token can cost a millionth of a dollar, so a feed writes its scale in the digits that scale needs: its gridlines' prices, and the finer ones on it (the last price, the pointer's)
      const onGrid = (p) => (F ? F.axis(p, tick) : px(p)), onAxis = (p) => (F ? F.axis(p, tick / 10) : px(p));
      // the price scale is as wide as the widest price on it (each digit measured as a 0, so the scale holds still as prices tick)
      let top = yMode === 'own' ? yHi : far ? far[1] : 0; for (const c of fit) if (c[2] > top) top = c[2];
      ctx.font = FONT(800, fs);
      const gs = leans(), wide = (s) => ctx.measureText(s.replace(/\d/g, '0')).width, widest = F ? (fit.length ? Math.max(wide(onAxis(hi)), wide(onAxis(lo + tick))) : 0) : wide(px(top * 1.01));
      const AXIS = Math.max(56, Math.ceil((Math.max(widest, ...gs.map((G) => wide(leanTag(G))), gs.length ? wide('now −0.00%') : 0) + 12) / 6) * 6), plotW = w - AXIS;
      axX.style.right = AXIS + 'px'; axX.style.height = FOOT + 'px'; axY.style.width = AXIS + 'px'; axY.style.bottom = FOOT + 'px';
      empty.hidden = fit.length > 0;
      if (!fit.length) { empty.textContent = F && !cs.length ? F.empty() : !F && (state === 'loading' || (!got && state === 'live')) ? 'Reading the chart…' : why || (cs.length ? 'No trades in this stretch of time.' : 'No trades heard yet.'); say(); return; }
      const y = (p) => priceH - ((p - lo) / (hi - lo)) * priceH, x = (t) => ((t - W.t0) / (W.t1 - W.t0)) * plotW;
      const cw = (m / (W.t1 - W.t0)) * plotW;
      const spanMs = W.t1 - W.t0;
      /* where the pointer is, on both scales (owner, 2026-12-11: "show the date of where a user is hovering over a chart on the
         bottom x axis and the price on the y axis"; 2026-12-12: "no matter where a user hovers on the chart"): over the candles,
         the volume and the two scales themselves (there `hover` has the one that scale measures). A scale's own label is left
         out where one of these two sits. */
      const hx = hover && hover.x != null && hover.x < plotW ? hover.x : null, hp = hover && hover.y != null && hover.y < plotH ? lo + (1 - hover.y / priceH) * (hi - lo) : null, hy = hp > 0 ? hover.y : null;
      const hv = hx != null || hy != null ? { half: Math.round(fs * 0.85), x: null, y: null } : null;
      if (hx != null) { hv.when = stamp(slot(W.t0 + (hx / plotW) * spanMs)); ctx.font = FONT(800, fs); hv.w = ctx.measureText(hv.when).width + fs; hv.x = clamp(hx, hv.w / 2, Math.max(hv.w / 2, plotW - hv.w / 2)); }
      if (hy != null) hv.y = clamp(hy, hv.half, plotH - hv.half);
      /* The last price's tag, and the model's leans stacked on it (lib/predict.js; owner, 2026-12-11: "too cluttered near the
         current candles of the chart make them show on the Y axis"): the ones that lean up above it, the ones that lean down
         below, the narrowest candle nearest; a side with no room left hands its next one to the other side. They sit on the
         price scale, never on the plot, and the scale's own labels are left out under them. */
      const last = cs[cs.length - 1], lp = lastPrice != null ? lastPrice : last[4], half = Math.round(fs * 0.85), lpOn = lp > lo && lp < hi, yl = clamp(y(lp), half - 1, priceH - 2), tags = [];
      { const step = half * 2 + 2, n = { up: lpOn ? 1 : 0, down: lpOn ? 1 : 0 }, at0 = clamp(yl, half + 1, priceH - half);
        const slot1 = (d) => { const yy = at0 + (d === 'up' ? -1 : 1) * n[d] * step; return yy - half >= 0 && yy + half <= priceH ? yy : null; };
        for (const G of gs) { let d = G.lean === 'up' ? 'up' : 'down'; if (slot1(d) == null) d = d === 'up' ? 'down' : 'up'; const yy = slot1(d); if (yy == null) break; if (!n.up && !n.down) n[d === 'up' ? 'down' : 'up'] = 1; n[d]++; tags.push({ G, y: yy }); } }
      /* the tag pointed at opens its figures on the price scale too, past the end of the stack (owner, 2026-12-12: "Show the data
         of the quantum lean when you hover each one on the Y axis"): below it where there is room, else above */
      const pick = tags.find((k) => k.G.tf === leanPick); let open = null;
      if (pick) {
        const rows = leanRows(pick.G), lh = Math.round(fs * 1.35), ph = rows.length * lh + 8, at = tags.map((k) => k.y).concat(lpOn ? [yl] : []), b = Math.max(...at) + half + 3, t = Math.min(...at) - half - 3 - ph;
        open = { rows, lh, h: ph, y: b + ph <= plotH ? b : t >= 0 ? t : Math.max(0, plotH - ph) };
      }
      const under = (yy) => (open && yy > open.y - fs * 0.75 && yy < open.y + open.h + fs * 0.75) || (lpOn && Math.abs(yy - yl) < fs * 1.5) || tags.some((k) => Math.abs(yy - k.y) < fs * 1.5) || (hv && hv.y != null && Math.abs(yy - hv.y) < fs * 1.5);
      // the grid and the price scale
      ctx.font = FONT(600, fs); ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(2,3,1,0.72)'; ctx.fillRect(plotW, 0, AXIS, h); ctx.fillRect(0, plotH, plotW, FOOT);
      for (let p = Math.ceil(lo / tick) * tick; p < hi; p += tick) { const yy = y(p); if (yy < fs * 0.8 || yy > priceH - 4) continue; ctx.fillStyle = 'rgba(242,246,236,0.08)'; ctx.fillRect(0, yy, plotW, 1); if (under(yy)) continue; ctx.fillStyle = '#b6beac'; ctx.fillText(onGrid(p), w - 6, yy); }
      // the time scale: labels on round local times
      const tk = (TICKS.find((s) => (spanMs / (s * SEC)) * 7.7 * fs <= plotW) || 2592000) * SEC, tz = new Date(W.t1).getTimezoneOffset() * MIN;
      ctx.font = FONT(600, fs); ctx.textAlign = 'center';
      for (let t = Math.ceil((W.t0 - tz) / tk) * tk + tz; t <= W.t1; t += tk) { const xx = x(t); if (xx < fs * 2.9 || xx > plotW - fs * 2.9) continue; const d = new Date(t), mid0 = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0; ctx.fillStyle = 'rgba(242,246,236,0.06)'; ctx.fillRect(xx, 0, 1, plotH); if (hv && hv.x != null && Math.abs(xx - hv.x) < hv.w / 2 + fs * 2.9) continue; ctx.fillStyle = mid0 ? '#d7ddcd' : '#949c8a'; ctx.fillText(mid0 || tk >= 86400e3 ? dayOf(t) : clock(t, tk < MIN), xx, plotH + FOOT / 2); }
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, plotW, plotH); ctx.clip();
      // dragged ahead: the time to come is a faint band, and a dashed line says where now is
      if (ahead) {
        const xn = Math.round(x(edge())) + 0.5;
        ctx.fillStyle = 'rgba(242,246,236,0.04)'; ctx.fillRect(xn, 0, plotW - xn, plotH);
        ctx.setLineDash([2, 4]); ctx.strokeStyle = 'rgba(242,246,236,0.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xn, 0); ctx.lineTo(xn, plotH); ctx.stroke(); ctx.setLineDash([]);
      }
      // volume, under the prices
      if (vmax > 0) for (const c of seen) { const bh = (c[5] / vmax) * (plotH * VOL - 4); if (bh <= 0) continue; ctx.fillStyle = c[4] >= c[1] ? 'rgba(198,240,0,0.38)' : 'rgba(255,93,93,0.38)'; ctx.fillRect(x(c[0]) + Math.max(0, cw * 0.15), plotH - bh, Math.max(1, cw * 0.7), bh); }
      if (!seen.length) { /* dragged ahead of every candle: only the time to come is on screen */ }
      else if (style === 'line' || cw < 2.4) {   // a line, also when the candles would be thinner than a line
        ctx.beginPath(); seen.forEach((c, i) => { const xx = x(c[0] + m / 2), yy = y(c[4]); if (i) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy); });
        ctx.lineWidth = 2; ctx.strokeStyle = UP; ctx.lineJoin = 'round'; ctx.stroke();
        const a = seen[0], b = seen[seen.length - 1]; ctx.lineTo(x(b[0] + m / 2), priceH); ctx.lineTo(x(a[0] + m / 2), priceH); ctx.closePath();
        const g = ctx.createLinearGradient(0, 0, 0, priceH); g.addColorStop(0, 'rgba(198,240,0,0.22)'); g.addColorStop(1, 'rgba(198,240,0,0)'); ctx.fillStyle = g; ctx.fill();
      } else {
        const bw = Math.max(1, Math.min(cw * 0.7, 28));
        // a pool's price stands still while nobody trades: a faint level line joins its candles across such a stretch
        if (F) {
          ctx.fillStyle = 'rgba(242,246,236,0.3)'; const i0 = cs.indexOf(seen[0]), run = (i0 > 0 ? [cs[i0 - 1]] : []).concat(seen), flat = (c, t) => { const a = x(c[0] + m), b = x(t); if (b - a > cw * 0.5) ctx.fillRect(a, Math.round(y(c[4])), b - a, 1); };
          for (let i = 1; i < run.length; i++) flat(run[i - 1], run[i][0]);
          if (run[run.length - 1] === cs[cs.length - 1]) flat(run[run.length - 1], Math.min(edge(), W.t1));
        }
        for (const c of seen) {
          const up = c[4] >= c[1], xx = x(c[0] + m / 2), yo = y(c[1]), yc = y(c[4]);
          ctx.fillStyle = up ? UP : DOWN;
          ctx.fillRect(Math.round(xx) - 0.5, y(c[2]), 1, Math.max(1, y(c[3]) - y(c[2])));
          ctx.fillRect(xx - bw / 2, Math.min(yo, yc), bw, Math.max(1, Math.abs(yc - yo)));
        }
      }
      const geo = { x: (t) => x(t + m / 2), y, left: 0, right: plotW, top: 0, bottom: priceH, useClose: style === 'line' || cw < 2.4, fs,
        // where the price runs between two pixels (highs to lows, or the closes on a line chart): a label keeps off it
        span: (x0, x1) => { const ln = style === 'line' || cw < 2.4; let a = Infinity, b = -Infinity; for (const c of seen) { const xa = x(c[0]); if (xa + cw < x0 || xa > x1) continue; const t = y(ln ? c[4] : c[2]), u = y(ln ? c[4] : c[3]); if (t < a) a = t; if (u > b) b = u; } return b >= a ? [a, b] : null; },
        foot: plotH, lx: x, tAt: (xx) => W.t0 + (xx / plotW) * (W.t1 - W.t0), pAt: (yy) => lo + (1 - yy / priceH) * (hi - lo) };
      // indicators first (public/indicators.js), then the patterns, dots and drawn lines over them
      if (ind) ind.draw(ctx, geo); if (ta) ta.draw(ctx, geo);
      /* Every word on the plot keeps off the candles and off the other words. `taken` is the labels already drawn
         ({ x, y, w, hh }: left edge and middle), the patterns' and levels' first. */
      const taken = ta && ta.placed ? ta.placed().slice() : [];
      if (F && F.draw) taken.push(...F.draw(ctx, geo, taken));   // the page's own marks (a pool's Send Calls and Sent Its), which keep off them too
      const clearOf = (x0, x1, yy, hh) => { const b = geo.span(x0 - 3, x1 + 3); return !(b && yy + hh + 3 > b[0] && yy - hh - 3 < b[1]) && !taken.some((r) => x0 < r.x + r.w + 4 && x1 + 4 > r.x && yy + hh + 3 > r.y - r.hh && yy - hh - 3 < r.y + r.hh); };
      ctx.font = FONT(600, fs); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      // "now", at the foot of its line: after the candle being made when that is under it
      if (ahead) {
        const xn = x(edge()), wn = ctx.measureText('now').width, yn = plotH - fs * 0.9, hn = fs * 0.6;
        let nx = xn + 5; if (!clearOf(nx, nx + wn, yn, hn)) nx = Math.max(nx, x(cs[cs.length - 1][0] + m) + 5);
        if (nx + wn < plotW && clearOf(nx, nx + wn, yn, hn)) { ctx.fillStyle = '#b6beac'; ctx.fillText('now', nx, yn); taken.push({ x: nx, y: yn, w: wn, hh: hn }); }
      }
      // dragged off now: which way, and the way back. Along the top from the right, wherever no candle is under it; with candles all along the top, along the foot
      if (tEnd != null) {
        const text = ahead ? 'later · Reset for now' : 'earlier · Reset for now', wt = ctx.measureText(text).width, ht = fs * 0.6;
        let at = null;
        for (const yy of [fs, plotH - fs * 0.9]) { for (let k = 0; k < 16 && !at; k++) { const xx = plotW - 6 - wt - k * wt * 0.5; if (xx < 4) break; if (clearOf(xx, xx + wt, yy, ht)) at = { x: xx, y: yy }; } if (at) break; }
        if (at) { ctx.fillStyle = '#ffb340'; ctx.fillText(text, at.x, at.y); taken.push({ x: at.x, y: at.y, w: wt, hh: ht }); }
      }
      ctx.restore();
      // the last trade: a line across and its price on the scale
      if (lpOn) {
        const up = prevPrice == null || lp >= prevPrice;
        ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(242,246,236,0.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, yl); ctx.lineTo(plotW, yl); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = up ? UP : DOWN; ctx.fillRect(plotW, yl - half, AXIS, half * 2); ctx.fillStyle = '#020301'; ctx.font = FONT(800, fs); ctx.textAlign = 'right'; ctx.fillText(onAxis(lp), w - 6, yl);
      }
      // the leans, beside it: outlined, so none reads as a price
      for (const k of tags) {
        const col = k.G.lean === 'up' ? UP : DOWN, on = k.G.tf === leanPick;
        ctx.fillStyle = on ? col : '#0b0e08'; ctx.fillRect(plotW + 1, k.y - half, AXIS - 2, half * 2); ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.strokeRect(plotW + 1.5, k.y - half + 0.5, AXIS - 3, half * 2 - 1);
        ctx.font = FONT(800, fs); ctx.textBaseline = 'middle'; ctx.textAlign = 'right'; ctx.fillStyle = on ? '#020301' : col; ctx.fillText(leanTag(k.G), w - 6, k.y);
        leanHits.push({ y: k.y - half, h: half * 2, G: k.G });
      }
      if (open) {
        const col = pick.G.lean === 'up' ? UP : DOWN;
        ctx.fillStyle = '#0b0e08'; ctx.fillRect(plotW + 1, open.y, AXIS - 2, open.h); ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.strokeRect(plotW + 1.5, open.y + 0.5, AXIS - 3, open.h - 1);
        ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
        open.rows.forEach(([text, tone], i) => { ctx.font = FONT(tone ? 800 : 600, fs); ctx.fillStyle = tone === 'up' ? UP : tone === 'down' ? DOWN : tone ? INK : '#b6beac'; ctx.fillText(text, w - 6, open.y + 4 + (i + 0.5) * open.lh, AXIS - 10); });
      }
      // the pointer's lines, and its date and price on the two scales
      if (hv) {
        ctx.fillStyle = 'rgba(242,246,236,0.35)'; if (hx != null) ctx.fillRect(hx, 0, 1, plotH); if (hy != null) ctx.fillRect(0, hy, plotW, 1);
        ctx.font = FONT(800, fs); ctx.textBaseline = 'middle';
        if (hx != null) { ctx.fillStyle = INK; ctx.fillRect(hv.x - hv.w / 2, plotH + 1, hv.w, FOOT - 2); ctx.fillStyle = '#020301'; ctx.textAlign = 'center'; ctx.fillText(hv.when, hv.x, plotH + FOOT / 2); }
        if (hy != null) { ctx.fillStyle = INK; ctx.fillRect(plotW, hv.y - hv.half, AXIS, hv.half * 2); ctx.fillStyle = '#020301'; ctx.textAlign = 'right'; ctx.fillText(onAxis(hp), w - 6, hv.y); }
      }
      layout = { lo, hi, plotW, plotH, priceH, W, seen };
      say();
    }
    // a draw now, or soon if one has just happened. A timer, not an animation frame: a page in a hidden pane gets no frames
    function drawSoon() { if (drawT) return; const wait = 16 - (Date.now() - drawnAt); if (wait <= 0) draw(); else drawT = setTimeout(draw, wait); }

    /* ----- the figures above and under the chart ----- */
    function facts() {
      const p = lastPrice != null ? lastPrice : cs.length ? cs[cs.length - 1][4] : null;
      $('.fc-px').textContent = px(p);
      const L = layout, first = L && L.seen.length ? L.seen[0][1] : null, chg = p != null && first ? (p / first - 1) * 100 : null, c = $('.fc-chg'), flat = chg != null && Math.abs(chg) < 0.005;   // too small to round to a figure: flat, never "-0.00%"
      c.textContent = chg == null ? '' : (flat ? '0.00' : (chg > 0 ? '+' : '') + chg.toFixed(2)) + '% on screen'; c.className = 'fc-chg ' + (chg == null || flat ? '' : chg > 0 ? 'lm-bid' : 'lm-ask');
      if (F) return;   // the page says where its candles come from and how fresh they are
      const t = Date.now(); heard = heard.filter((x) => t - x < 10e3);
      const dot = $('.fc-dot'), lt = $('.fc-live-t'), age = lastAt ? (nowS() - lastAt) / 1000 : null, vn = nameOf(venue);
      const live = state === 'live' && age != null && age < 30;
      dot.className = 'fc-dot' + (live ? ' is-on' : state === 'down' ? ' is-off' : '');
      // a fresh feed says how fast it is printing; a quiet one says how long ago its last trade was
      lt.textContent = state === 'down' ? why || 'The feed is down. Trying again.' : state === 'loading' ? 'Opening the feed…' : age == null ? 'Waiting for a trade on ' + (venue === ALL ? 'any venue' : vn) + '…' : age < 5 ? vn + ' · ' + (heard.length / 10).toFixed(1) + ' trades a second' : vn + ' · last trade ' + (age < 90 ? Math.round(age) + ' s' : Math.round(age / 60) + ' min') + ' ago';
      if (venuesNow) for (const b of box.querySelectorAll('.fc-venue')) {
        if (b.dataset.venue === ALL) {   // the average: its price, and how many venues are in it right now
          const n = avgNow ? Object.keys(avgNow.w || {}).length : 0;
          b.classList.toggle('is-off', !n);
          b.querySelector('.fc-v-s').textContent = n ? '✓' : '✗'; b.querySelector('.fc-v-p').textContent = px(avgNow ? avgNow.p : null);
          b.querySelector('.fc-v-w').textContent = n ? ', the average of ' + n + ' venue' + (n === 1 ? '' : 's') : ', no venue has traded in the last minute';
          continue;
        }
        const v = venuesNow[b.dataset.venue] || [], up = !!v[2], sh = avgNow && avgNow.w && avgNow.w[b.dataset.venue] != null ? Math.round(avgNow.w[b.dataset.venue] * 100) : null;
        b.classList.toggle('is-off', !up);
        b.querySelector('.fc-v-s').textContent = up ? '✓' : '✗'; b.querySelector('.fc-v-p').textContent = px(v[0]);
        b.querySelector('.fc-v-sh').textContent = sh == null ? '' : ' ' + sh + '%';   // its share of the average right now
        b.querySelector('.fc-v-w').textContent = (up ? ', feed up' : ', feed down') + (sh == null ? ', not in the average just now' : ' of the average');
      }
      $('.fc-sr').textContent = p == null ? '' : sym + (venue === ALL ? ', the average of all venues: ' : ' on ' + vn + ': ') + px(p) + (chg == null ? '' : ', ' + (chg >= 0 ? 'up ' : 'down ') + Math.abs(chg).toFixed(2) + '% across the chart') + '.';
      if (opt.onPrice) opt.onPrice({ sym, venue, price: p });   // null until one is read
    }
    /* What the pointer is on, in one line under the chart, never on it (owner, 2026-12-12: "still shows as a pop up on the chart
       which is very distracting"): a pattern, a candle mark or a dot first, then the candle; the newest candle while the
       pointer is on nothing. Written with every drawing, so the candle being made keeps up under a still pointer. */
    const line = (html) => html.replace(/<br>• /g, ' · ').replace(/<br>/g, ' · ');
    function words() {
      const L = layout; if (!L) return '';
      const k = leanPick && leanHits.find((q) => q.G.tf === leanPick); if (k) return line(leanTip(k.G));
      const at = hover && hover.x != null ? hover.x : null, th = at != null && hover.y != null && ta ? ta.tipAt(at, hover.y) : null;
      if (th) return line(th.html);
      const mark = F && F.tipAt && at != null && hover.y != null ? F.tipAt(at, hover.y) : null; if (mark) return mark;
      const m = ms(), t = at == null ? null : L.W.t0 + (at / L.plotW) * (L.W.t1 - L.W.t0), c = t == null ? cs[cs.length - 1] : L.seen.find((q) => t >= q[0] && t < q[0] + m);
      return '<b>' + esc(t == null ? 'Newest candle' : stamp(c && m < 1440 * MIN ? c[0] : slot(t))) + '</b> · ' +
        (c ? 'O ' + px(c[1]) + ' · H ' + px(c[2]) + ' · L ' + px(c[3]) + ' · C <span class="' + (c[4] >= c[1] ? 'lm-bid' : 'lm-ask') + '">' + px(c[4]) + '</span> · ' + (F ? F.more(c, t == null || c === cs[cs.length - 1]) : '<i>volume ' + qty(c[5]) + ' ' + esc(sym) + '</i>') : t > edge() ? '<i>time to come</i>' : '<i>no trades in this ' + (m < MIN ? 'second' : 'stretch') + '</i>');
    }
    // while the pointer is on the chart the line only grows, so the buttons under it do not jump about
    let said = null, tall = 0;
    function say() {
      const html = words(), on = !!(hover || leanPick);
      if (!on && tall) { tall = 0; read.style.minHeight = ''; }
      if (html !== said) { said = html; read.innerHTML = html; }
      if (on && read.offsetHeight > tall) { tall = read.offsetHeight; read.style.minHeight = tall + 'px'; }
    }
    function tell(e) {
      if (!layout) return;
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, L = layout;
      leanPick = null; hover = mx < 0 || mx > L.plotW || my < 0 || my > L.plotH ? null : { x: mx, y: my };
      drawSoon();
    }

    /* ----- the scales (the same hands as the Liquidity Map) ----- */
    // how far ahead of now the chart can be dragged: a whole screen of time to come, and as far as the lean reaches (its furthest candle's close, with a little room after it)
    function reach() { let far = edge() + span * AHEAD; if (leanOn && lean) { const t = nowS(); for (const G of lean.ladder || []) if (G.until > t && G.until + span * 0.15 > far) far = G.until + span * 0.15; } return far; }
    // back to the oldest candle (a fifth of the screen kept) and ahead of now (as far as reach() says): within half a candle of now it follows the price
    function setEnd(t) { const e = edge() + span * 0.04, first = cs.length ? cs[0][0] : e - span; t = clamp(t, Math.min(e, first + span * 0.2), reach()); if (Math.abs(t - e) <= ms() * 0.5) { tEnd = null; ahead = false; } else { tEnd = t; ahead = t > e; } }
    function moved() { hover = null; leanPick = null; drawSoon(); }
    function zoomT(f, at, from) {
      const W = from ? from.W : layout && layout.W; if (!W) return;
      const s0 = W.t1 - W.t0, s1 = clamp(s0 * f, ms() * 8, ms() * 720), a = at == null ? W.t1 : at; moved1 = true;
      span = s1; setEnd(a + (W.t1 - a) * (s1 / s0)); moved();
    }
    function zoomP(f, at, from) {
      const L = from || layout; if (!L) return;
      const s0 = L.hi - L.lo, s1 = clamp(s0 * f, L.hi * 0.0002, L.hi * 2), k = s1 / s0, a = at == null ? (L.lo + L.hi) / 2 : at;
      yLo = a - (a - L.lo) * k; yHi = a + (L.hi - a) * k; yMode = 'own'; moved();
    }
    const ptrs = new Map(); let drag = null;
    const grab = () => { const L = layout; return L ? { W: { t0: L.W.t0, t1: L.W.t1 }, lo: L.lo, hi: L.hi, plotW: L.plotW, plotH: L.plotH, priceH: L.priceH } : null; };
    cv.addEventListener('pointerdown', (e) => {
      if (!layout) return;
      try { cv.setPointerCapture(e.pointerId); } catch {}
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const g = grab(), r = cv.getBoundingClientRect();
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; drag = { g, pinch: true, dx: Math.abs(a.x - b.x), dy: Math.abs(a.y - b.y), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top }; moved(); }
      else {
        drag = { g, x: e.clientX, y: e.clientY, on: false };
        // a finger's reading stays after it lifts; a second tap on the same spot, or a drag, clears it
        if (e.pointerType === 'touch' && hover && hover.x != null && Math.hypot(hover.x - (e.clientX - r.left), hover.y - (e.clientY - r.top)) < 24) moved(); else tell(e);
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId) || !drag) { if (!ptrs.size) tell(e); return; }
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const g = drag.g;
      if (drag.pinch) {
        if (ptrs.size < 2) return;
        const [a, b] = [...ptrs.values()];
        if (drag.dx >= drag.dy) zoomT(clamp(drag.dx / Math.max(12, Math.abs(a.x - b.x)), 0.05, 20), g.W.t0 + (drag.cx / g.plotW) * (g.W.t1 - g.W.t0), g);
        else zoomP(clamp(drag.dy / Math.max(12, Math.abs(a.y - b.y)), 0.05, 20), g.lo + (1 - drag.cy / g.priceH) * (g.hi - g.lo), g);
        return;
      }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      drag.on = true; moved1 = true; cv.classList.add('lm-drag');
      span = g.W.t1 - g.W.t0; setEnd(g.W.t1 - (dx / g.plotW) * span);
      if (yMode === 'own') { const dpx = (dy / g.priceH) * (g.hi - g.lo); yLo = g.lo + dpx; yHi = g.hi + dpx; }
      moved();
    });
    const lift = (e) => { ptrs.delete(e.pointerId); cv.classList.remove('lm-drag'); drag = null; if (ptrs.size === 1 && layout) { const [p] = [...ptrs.values()]; drag = { g: grab(), x: p.x, y: p.y, on: true }; } };
    cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', (e) => { lift(e); moved(); });   // cancelled: the finger was scrolling the page
    cv.addEventListener('pointerleave', (e) => { if (!ptrs.size && e.pointerType !== 'touch') moved(); });
    // the wheel stays the page's own, except with Ctrl or ⌘ held (a trackpad pinch arrives that way): then it is the time scale, the price scale with Shift
    cv.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !layout) return;
      e.preventDefault(); const r = cv.getBoundingClientRect(), L = layout, f = Math.exp(clamp(e.deltaY, -60, 60) / 120);
      if (e.shiftKey) zoomP(f, L.lo + (1 - (e.clientY - r.top) / L.priceH) * (L.hi - L.lo)); else zoomT(f, L.W.t0 + ((e.clientX - r.left) / L.plotW) * (L.W.t1 - L.W.t0));
    }, { passive: false });
    // the same hands from the keyboard, for anyone who cannot drag
    cv.addEventListener('keydown', (e) => {
      const L = layout, k = e.key; if (!L || e.altKey || e.ctrlKey || e.metaKey) return;
      if (k === 'ArrowLeft' || k === 'ArrowRight') { moved1 = true; setEnd(L.W.t1 + (k === 'ArrowLeft' ? -0.1 : 0.1) * (L.W.t1 - L.W.t0)); moved(); }
      else if (k === 'ArrowUp' || k === 'ArrowDown') { const f = k === 'ArrowUp' ? 0.8 : 1.25; if (e.shiftKey) zoomP(f); else zoomT(f); }
      else if (k === 'Home') { home(); moved(); }
      else return;
      e.preventDefault();
    });
    function scaleDrag(el, isY) {
      let g = null, at = 0, on = false;   // on: moved far enough to be a drag, not a tap
      el.addEventListener('pointerdown', (e) => { g = grab(); if (!g) return; on = false; at = isY ? e.clientY : e.clientX; try { el.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); });
      el.addEventListener('pointermove', (e) => { if (!g) return; const dd = (isY ? e.clientY : e.clientX) - at; if (!on && Math.abs(dd) < 4) return; on = true; if (isY) zoomP(Math.exp(dd / 140), null, g); else zoomT(Math.exp(-dd / 140), null, g); });
      const end = () => { g = null; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
      el.addEventListener('dblclick', () => { if (isY) yMode = 'fit'; else { tEnd = null; ahead = false; } moved(); });
      el.addEventListener('wheel', (e) => { if (!layout) return; e.preventDefault(); const f = Math.exp(clamp(e.deltaY, -60, 60) / 120); if (isY) zoomP(f); else zoomT(f); }, { passive: false });
    }
    scaleDrag(axY, true); scaleDrag(axX, false);
    // the two scales under the pointer: the price at that height, the date at that place; a lean's tag there opens its figures
    const overScale = (isY) => (e) => {
      if (!layout || (e.type === 'pointermove' && e.buttons)) return;
      const r = cv.getBoundingClientRect(), my = e.clientY - r.top, k = isY ? leanHits.find((q) => my >= q.y - 1 && my <= q.y + q.h + 1) : null;
      leanPick = k ? k.G.tf : null; hover = k ? null : isY ? { x: null, y: my } : { x: clamp(e.clientX - r.left, 0, layout.plotW - 1), y: null };
      drawSoon();
    };
    for (const [el, isY] of [[axY, true], [axX, false]]) {
      const over = overScale(isY); el.addEventListener('pointermove', over); el.addEventListener('pointerdown', over);
      el.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') moved(); });   // a finger's reading stays until the next touch
    }
    const onBar = (e) => {
      const b = e.target.closest('.lm-range'); if (!b) return;
      if (b.dataset.tf) api.set({ tf: b.dataset.tf });
      else if (b.dataset.venue) api.set({ venue: b.dataset.venue });
      else if (b.dataset.style) { style = b.dataset.style; press(); moved(); }
      else if (b.dataset.act === 'reset') { home(); moved(); }
      else if ('lean' in b.dataset) {   // the Quantum lean switch: kept on this device
        leanOn = !leanOn; try { localStorage.setItem(LEAN_KEY, leanOn ? '1' : '0'); } catch {}
        leanBtn(); leanKey = '';
        if (leanOn) askLean(); else { lean = null; leanWhy = ''; if (tEnd != null) setEnd(tEnd); }   // switched off: no further ahead than a screen
        sayLean(); moved();
      }
    };
    for (const bar of box.querySelectorAll('.lm-bar')) bar.addEventListener('click', onBar);
    let ta = null, ind = null;
    withTA((TA) => {
      if (dead) return;
      ta = TA.attach(Object.assign({ bar: $('.fc-ta'), box: $('.cta-box'), btnClass: 'lm-range', fmt: px, every: () => ms(), width: () => ms(), redraw: () => drawSoon(),
        canvas: cv, linesKey: () => 'live:' + sym, quiet: () => moved(),
        query: () => (cs.length && state !== 'loading' ? 'kind=live&sym=' + sym + '&venue=' + venue + '&tf=' + tf : null) }, F ? F.ta : null));   // a pool's chart asks about its own candles
      leanBtn();   // the tools' row was written afresh: the lean's switch goes back in it
      // the 📊 Indicators switch joins the same row of tools: worked in the browser from these candles, open to everyone
      withInd((I) => { if (dead || ind) return; ind = I.attach({ bar: $('.fc-ta'), after: $('.cta-box'), btnClass: 'lm-range', stage: $('.fc-stage'), candles: F ? F.rows : () => cs, scale: F ? F.scale : null, redraw: () => drawSoon() }); drawSoon(); });
    });

    /* ----- a trade heard: into the candle being made, or a new one ----- */
    function into(list, at, price, size) {
      const m = ms(), t = Math.floor(at / m) * m, last = list[list.length - 1];
      if (!last || t > last[0]) { list.push([t, price, price, price, price, size]); if (list.length > 1500) list.splice(0, list.length - 1500); }
      else if (t === last[0]) { if (price > last[2]) last[2] = price; if (price < last[3]) last[3] = price; last[4] = price; last[5] += size; }
      else { for (let i = list.length - 2; i >= Math.max(0, list.length - 4); i--) if (list[i][0] === t) { if (price > list[i][2]) list[i][2] = price; if (price < list[i][3]) list[i][3] = price; list[i][5] += size; break; } }
    }
    function fold(at, price, size) {
      if (got) into(cs, at, price, size);       // until the candles have been read, a trade only moves the price above the chart
      if (pend) into(pend, at, price, size);    // trades heard while a read is on its way are folded onto its answer
      if (at >= lastAt) { prevPrice = lastPrice; lastPrice = price; lastAt = at; }
    }
    /* ----- the model's lean (lib/predict.js): shown to everyone, on every width, while its switch is on (owner, 2026-12-11).
       One read answers this chart's guess, every width's guess (the ladder), the live record and where the 30-day test
       stands. Asked three times a minute, and again a few seconds into each new candle, when its guess has been written.
       On one venue's chart it is still the guess for the average of all venues, and the line says so. ----- */
    const leanTf = () => (F ? F.lean.of[tf] || tf : LEAN_OF[tf] || tf);
    const leanSym = () => (F ? F.lean.key() : sym);   // whose guess it is: a market's, or one pool's
    const liveG = (G) => (G && G.until > nowS() ? G : null);
    const leanWord = (G) => (G.lean === 'up' ? '▲ ' : '▼ ') + Math.round((G.lean === 'up' ? G.pUp : 1 - G.pUp) * 100) + '%';
    const leanTag = (G) => G.tf + ' ' + leanWord(G);
    // the guesses on the price scale: this chart's own width while it follows the price, every width's once dragged ahead of now, narrowest first
    function leans() { if (!leanOn || !lean) return []; const t = nowS(), own = leanTf(); return (lean.ladder || []).filter((G) => G.until > t && (ahead || G.tf === own)); }
    const whenT = (t) => (new Date(t).toDateString() === new Date().toDateString() ? '' : dayOf(t) + ', ') + clock(t);
    const leanLeft = (t) => { const s = Math.max(0, Math.ceil((t - nowS()) / 1000)); return s < 3600 ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm'; };
    /* one guess's figures, a row each ([text, tone]): the close it is measured from, the time its candle has left, where the
       average's price is from there now, and that width's live record. What is not known is left out, never a 0. */
    function leanRows(G) {
      // on a token's average the guess is still the opened pool's, and that pool's own price is not read here
      const at = F ? (F.lean.own() ? lastPrice : null) : venue === ALL ? (lastPrice != null ? lastPrice : avgNow ? avgNow.p : null) : avgNow ? avgNow.p : null, d = at != null && G.ref > 0 ? (at / G.ref - 1) * 100 : null, r = G.record;
      return [[G.lean === 'up' ? 'above' : 'below'], [px(G.ref), 'ink'], ['in ' + leanLeft(G.until)]]
        .concat(d == null ? [] : [['now ' + (d < 0 ? '−' : '+') + Math.abs(d).toFixed(2) + '%', d < 0 ? 'down' : 'up']])
        .concat(!r ? [] : r.n ? [[r.pct.toFixed(1) + '% right', 'ink'], ['of ' + r.n.toLocaleString('en-US')]] : [['none'], ['scored yet']]);
    }
    // a market's guess is about the candle being made; a pool's is about its price one candle's width after it was written
    const leanSays = (G) => (F ? (G.lean === 'up' ? 'above ' : 'below ') + px(G.ref) + ' at ' + whenT(G.until) : 'this candle closes ' + (G.lean === 'up' ? 'above ' : 'below ') + px(G.ref) + ' by ' + whenT(G.until));
    const leanWhose = () => (F ? (F.lean.own() ? '' : 'the pool you opened, not the average') : venue === ALL ? '' : 'the average of all venues');
    const leanTip = (G) => '<b>⚛️ Quantum lean · ' + esc(G.tf) + '</b><br>' + leanWord(G) + (F ? ' that the price is ' + esc(leanSays(G)) + '<br>Written ' + esc(whenT(G.madeAt)) : ' that this ' + esc(G.tf) + ' candle closes ' + (G.lean === 'up' ? 'above ' : 'below ') + px(G.ref) + '<br>It closes ' + esc(whenT(G.until))) + (G.record ? '<br>Live record: ' + (G.record.n ? G.record.right.toLocaleString('en-US') + ' of ' + G.record.n.toLocaleString('en-US') + ' right (' + G.record.pct.toFixed(1) + '%)' : 'none scored yet') : '') + (leanWhose() ? '<br>Guessed on ' + leanWhose() : '') + '<br><i>A test model’s guess. Not advice.</i>';
    function leanBtn() {
      if (F && !F.lean) return;
      const bar = $('.fc-ta'); let b = bar.querySelector('[data-lean]');
      if (!b) { const edit = bar.querySelector('.cta-edit'); if (edit) edit.insertAdjacentHTML('beforebegin', LEAN_BTN); else bar.insertAdjacentHTML('beforeend', LEAN_BTN); b = bar.querySelector('[data-lean]'); }
      b.setAttribute('aria-pressed', String(leanOn)); b.classList.toggle('is-on', leanOn);
    }
    function sayLean() {
      if (F && !F.lean) return;
      const el = $('.fc-lean'), w = leanTf(), L = lean && lean.tf === w && lean.of === leanSym() ? lean : null;   // never one width's guess, or one pool's, under another's name
      let text = '';
      if (F && !leanSym()) text = '';   // no candles on screen: the chart says why
      else if (leanOn && !L) text = '⚛️ Quantum lean · ' + (leanWhy || (F ? 'Reading this pool’s candles…' : 'Reading the model’s guesses…'));
      else if (leanOn && F && !liveG(L.guess) && !(L.record && L.record.n)) text = '⚛️ Quantum lean · ' + w + ': ' + (L.why || 'No guess just now.');   // nothing to say of it yet but why
      else if (leanOn) {
        const g = liveG(L.guess), r = L.record || {}, T = L.test || {};
        text = '⚛️ Quantum lean · ' + (g ? w + ' ' + leanWord(g) + ': ' + leanSays(g) : F ? w + ': ' + String(L.why || 'no guess just now').replace(/\.$/, '') : 'no guess for this ' + w + ' candle') +
          (leanWhose() && g ? ' (guessed on ' + leanWhose() + ')' : '') +
          ' · live record ' + (r.n ? r.right + ' of ' + r.n + ' right (' + (r.pct == null ? '—' : r.pct.toFixed(1) + '%') + ')' : 'none scored yet') +
          (F && L.overall && L.overall.n ? ' · every token ' + L.overall.right.toLocaleString('en-US') + ' of ' + L.overall.n.toLocaleString('en-US') : '') +
          (F && L.backtest && L.backtest.n ? ' · back-test ' + L.backtest.right + ' of ' + L.backtest.n : '') +
          ' · ' + (T.passed ? '' : 'On test: ') + (T.why || '') + ' A model’s guess, often no better than a coin. Not advice. Drag the chart left to look ahead.';
      }
      if (el.textContent !== text) el.textContent = text;
      el.hidden = !text;
    }
    async function askLean() {
      if (!leanOn || dead) return;
      const w = leanTf(), whose = leanSym(); if (!whose) { if (lean) { lean = null; leanKey = ''; sayLean(); drawSoon(); } return; }
      const key = whose + '|' + w, t = Date.now(), mine = lean && lean.of === whose && lean.tf === w ? lean : null;
      const into = nowS() % TF_MS[w];   // how far into this width's candle now is
      // read a moment ago: nothing is asked, unless this candle's guess is due (12 to 45 seconds in) and is not here yet
      // (a pool's next guess is written when it is asked for, so one that has just run out is asked for again at once)
      const over = F ? mine && mine.guess && !liveG(mine.guess) && t - leanAt >= 4e3 : mine && !liveG(mine.guess) && into >= 12e3 && into < 45e3 && t - leanAt >= 6e3;
      if (leanKey === key && t - leanAt < 20e3 && !over) return;
      leanKey = key; leanAt = t;
      if (lean && !mine) { lean = null; sayLean(); drawSoon(); }   // another chart's lean is not this one's
      let j = null; try { const r = await fetch((F ? '/api/predict/pool?' + F.lean.query() : '/api/predict?sym=' + sym) + '&tf=' + w, { credentials: 'same-origin' }); j = r.ok ? await r.json() : null; } catch {}
      if (dead || leanKey !== key || !leanOn) return;
      if (j && j.ready && Array.isArray(j.ladder)) { lean = j; j.of = whose; leanWhy = ''; if (F && j.at) skew = j.at - Date.now(); }
      else if (!lean) leanWhy = 'The model’s guesses could not be read just now. Trying again.';   // a read that failed keeps the last answer: its guesses end by themselves
      sayLean(); drawSoon();
    }
    leanBtn(); sayLean();
    function listen(mine) {
      if (es) { try { es.close(); } catch {} es = null; }
      if (dead || document.hidden || !('EventSource' in window)) return;
      opened = 0;
      es = new EventSource('/api/live/stream?sym=' + sym + '&venue=' + venue);
      es.onopen = () => { if (mine !== gen) return; if (opened++) load(true); state = 'live'; facts(); };   // a feed that came back reads the candles again: trades were missed
      es.onmessage = (e) => {
        if (mine !== gen) return;
        let j = null; try { j = JSON.parse(e.data); } catch { return; }
        if (j.t) { const t = Date.now(); for (const tr of j.t) { fold(tr[0], tr[1], tr[2]); heard.push(t); } state = 'live'; drawSoon(); }
        if (j.v) { venuesNow = j.v; avgNow = j.avg || null; if (j.at) skew = j.at - Date.now(); }
        if (j.px && opt.onPrices) opt.onPrices({ venue, prices: j.px });   // every coin's price from the source charted
      };
      es.addEventListener('bye', () => { if (mine === gen) listen(mine); });   // the server closes a stream after half an hour: open the next
      es.onerror = () => { if (mine !== gen) return; if (es && es.readyState === 2) { state = 'down'; why = why || 'The live feed could not be opened. Trying again.'; setTimeout(() => { if (mine === gen && !dead) listen(mine); }, 5000); } facts(); };
    }
    async function load(quiet) {
      const mine = quiet ? gen : ++gen, key = sym + '|' + venue + '|' + tf;
      if (!quiet) {
        state = 'loading'; why = ''; cs = []; got = false; lastPrice = prevPrice = null; lastAt = 0; heard = []; span = SHOWN * ms(); tEnd = null; ahead = false; yMode = 'fit';
        // the same chart read a moment ago is drawn at once, and replaced when the fresh answer lands
        const c = SEEN.get(key); if (c && Date.now() - c.at < SEEN_MS && c.candles.length) { cs = c.candles.map((k) => k.slice()); got = true; }
        press(); draw(); facts();
        listen(mine);   // the live feed opens beside the read, not after it
      }
      pend = [];
      let j = null;
      try { j = await (takeWarm(key) || fetch('/api/live/candles?sym=' + sym + '&venue=' + venue + '&tf=' + tf, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null))); } catch {}
      if (dead || mine !== gen) return;
      const heardNow = pend || []; pend = null;
      if (j && Array.isArray(j.candles)) {
        meta = j; if (j.at) skew = j.at - Date.now();
        // trades that arrived while the candles were being read are kept: they are folded onto the answer
        const late = heardNow.filter((c) => !j.candles.length || c[0] >= j.candles[j.candles.length - 1][0]);
        cs = j.candles.map((c) => c.slice()); got = true;
        SEEN.set(key, { at: Date.now(), candles: j.candles }); if (SEEN.size > 24) SEEN.delete(SEEN.keys().next().value);
        // answered from what the server held while it reads the venue again: that read is asked for once, quietly
        if (j.settling && !quiet) setTimeout(() => { if (mine === gen && !dead) load(true); }, 1500);
        for (const c of late) { const last = cs[cs.length - 1]; if (last && c[0] === last[0]) { last[2] = Math.max(last[2], c[2]); last[3] = Math.min(last[3], c[3]); last[4] = c[4]; last[5] = Math.max(last[5], c[5]); } else if (!last || c[0] > last[0]) cs.push(c); }
        why = j.why || ''; state = j.collecting === false ? 'down' : state === 'loading' ? 'ready' : state;
        if (lastPrice == null && cs.length) { lastPrice = cs[cs.length - 1][4]; prevPrice = cs.length > 1 ? cs[cs.length - 2][4] : null; }
        if (j.venue === ALL) {
          // the average says what it is made of, and which venue is missing from it and why
          const inIt = (j.parts || []).filter((x) => x.ok).map((x) => x.name), out = (j.parts || []).filter((x) => !x.ok).map((x) => x.name + (x.why ? ' (' + x.why + ')' : ''));
          const list = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || 'no venue');
          $('.fc-note').textContent = (j.own ? 'Candles made from the average of the trades this server has heard' + (j.since ? ' since ' + clock(j.since) : '') + '. ' : 'History: the public candles of ' + list(inIt) + (inIt.length > 1 ? ', averaged by the size each traded. ' : '. ')) +
            'Live: every venue’s last trade, weighted by what it traded in the last minute. An average is worked out here: no venue printed exactly this price. Hyperliquid is a perp market and can sit a little off spot.' +
            (out.length ? ' Not in it just now: ' + out.join(', ') + '.' : '') + ' Press a venue under the chart to see it alone. A feed can lag or drop. Not advice.';
        } else
        $('.fc-note').textContent = (j.own ? 'Candles made from the trades this server has heard on ' + j.venueName + (j.since ? ' since ' + clock(j.since) : '') + '. ' : 'History: ' + j.venueName + '’s own public candles. ') + 'Live: each ' + j.venueName + ' trade as it prints. A feed can lag or drop. Not advice.';
      } else { state = 'down'; why = 'The chart could not be read. Trying again.'; setTimeout(() => { if (mine === gen && !dead) load(false); }, 8000); }
      draw(); facts();
      if (ta && !quiet) ta.refresh();
      if (state === 'down' && j && es) { try { es.close(); } catch {} es = null; }   // the collectors are off: there is no feed to wait on
      if (!quiet) askLean();
    }
    // a fed chart between two reads: nothing of the last one is left on it
    function clear() { cs = []; got = false; lastPrice = prevPrice = null; home(); press(); draw(); facts(); }
    const api = {
      set(o) {
        const was = sym + venue + tf;
        if (o.sym) sym = o.sym; if (o.venue) venue = o.venue; if (o.tf && WIDE[o.tf]) tf = o.tf;
        if (sym + venue + tf !== was) { if (F) { clear(); F.onTf(tf); } else load(false); }
      },
      // the page's own candles: `fresh` is another width or another pool, so the chart opens again; the same chart read again keeps the visitor's place
      put(rows, fresh) {
        cs = rows || []; got = true; lastPrice = cs.length ? cs[cs.length - 1][4] : null; prevPrice = cs.length > 1 ? cs[cs.length - 2][4] : null;
        if (fresh || !moved1) home();
        draw(); facts();
      },
      /* a price read since the last candles. It moves the price line; only one the page says was traded at (`traded`) makes or
         stretches a candle, the next one opening where the last one closed. How much was traded is not known from a price, so a
         candle made here says so. */
      tick(at, price, traded) {
        const m = ms(), t = Math.floor(at / m) * m, last = cs[cs.length - 1]; if (!(price > 0) || !last || t < last[0] || (price === lastPrice && !traded)) return;
        if (!traded) { /* the pool's price at rest: a trade is struck a little off it (the fee), so it is never drawn as one */ }
        else if (t > last[0]) cs.push([t, last[4], Math.max(last[4], price), Math.min(last[4], price), price, null, null]);
        else { last[2] = Math.max(last[2], price); last[3] = Math.min(last[3], price); last[4] = price; }
        prevPrice = lastPrice; lastPrice = price; drawSoon(); facts();
      },
      redraw: () => drawSoon(), refresh: () => { if (ta) ta.refresh(); }, clear: () => clear(), canvas: cv,
      get: () => ({ sym, venue, tf }),
      stop() { dead = true; gen++; if (ta) ta.stop(); if (ind) ind.stop(); if (es) { try { es.close(); } catch {} es = null; } clearTimeout(drawT); clearInterval(factT); if (ro) ro.disconnect(); document.removeEventListener('visibilitychange', vis); },
    };
    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => { if (F && !moved1) span = opens(); draw(); }) : null; if (ro) ro.observe(stage);
    // a hidden tab lets its stream go and reads the chart again when it is looked at
    const vis = () => { if (dead) return; if (F) { if (!document.hidden) draw(); return; } if (document.hidden) { if (es) { try { es.close(); } catch {} es = null; } } else load(false); };
    document.addEventListener('visibilitychange', vis);
    factT = setInterval(() => { if (F && (document.hidden || !F.on())) return; facts(); if (tEnd == null || ahead) drawSoon(); if (leanOn) { askLean(); sayLean(); } }, 1000);
    if (F) clear(); else load(false);
    return api;
  }
  window.FastChart = { mount, px: money, TFS: TFS.map((t) => t[0]) };
})();
