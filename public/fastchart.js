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
   ahead of now (owner, 2026-12-11): the time to come is an empty band after a dashed "now" line, and the chart follows
   the price again once now has caught up, or on Reset.
   Speed (owner, 2026-12-11): the first read is begun in the page's head (chartwarm.js), the live feed opens beside the read
   rather than after it, and a chart read a moment ago is drawn at once while its fresh answer is on the way.
   Quantum lean (lib/predict.js): once its live record is open, the model's guess for the candle being made is a dashed
   line at the last close with an arrow and its chance, and its whole record is said under the chart. Until then: nothing.
   FastChart.mount(box, { sym, venue, tf, onPrice }) draws one; .set({ sym, venue, tf }) changes it; .stop() ends it. */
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
  const AHEAD = 0.85;                  // how much of the screen can be time to come, with the chart dragged ahead of now
  const SEEN = new Map(), SEEN_MS = 2 * MIN;   // "sym|venue|tf" → { at, candles }: a chart read a moment ago is drawn at once
  const LEAN_TFS = ['15m', '1h'];      // the widths the model guesses (lib/predict.js)
  const LEAN_SYMS = ['BTC', 'ETH', 'SOL'];   // and the coins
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
  const px = (n) => (n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: dp(n), maximumFractionDigits: dp(n) }));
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
    let sym = opt.sym || 'ETH', venue = opt.venue || ALL, tf = opt.tf || '1m', style = 'candles';
    let cs = [], meta = null, es = null, dead = false, layout = null, hover = null, gen = 0;
    let span = SHOWN * TF_MS[tf], tEnd = null, ahead = false, yMode = 'fit', yLo = 0, yHi = 0;
    let got = false, pend = null, lean = null, leanKey = '', leanAt = 0;
    let skew = 0, lastAt = 0, lastPrice = null, prevPrice = null, heard = [], venuesNow = null, avgNow = null, opened = 0, state = 'loading', why = '';
    let drawT = null, drawnAt = 0, factT = null;
    box.classList.add('fc');
    box.innerHTML =
      '<div class="fc-head"><p class="fc-price"><b class="fc-px">—</b> <span class="fc-chg"></span></p>' +
        '<p class="fc-live"><span class="fc-dot" aria-hidden="true"></span><span class="fc-live-t">Opening the feed…</span></p></div>' +
      // one row above the chart (the candle's width) so the candles are on the first screen; the venue and the drawing are under it
      '<div class="lm-bar"><div class="lm-ranges" role="group" aria-label="Candle width">' + TFS.map(([n, , words]) => '<button type="button" class="lm-range" data-tf="' + n + '" aria-pressed="' + (n === tf) + '" data-tip="Each candle is ' + words + ' of trades">' + n + '</button>').join('') + '</div></div>' +
      '<div class="lm-stage fc-stage"><canvas class="lm-canvas" role="img" aria-label="Live price chart"></canvas>' +
        '<div class="lm-ax lm-ax-y" aria-hidden="true" title="Drag up or down to stretch the price scale. Double-click to fit it."></div>' +
        '<div class="lm-ax lm-ax-x" aria-hidden="true" title="Drag left or right to stretch the time scale. Double-click to go back to now."></div>' +
        '<div class="lm-tip" hidden></div><p class="lm-empty" hidden></p></div>' +
      // the average first, then every venue it is made from: each button carries that venue's own last trade, its share of the
      // average and whether its feed is up, and pressing one charts that venue alone
      '<div class="lm-bar fc-under"><div class="lm-ranges fc-venues" role="group" aria-label="Price source">' +
        '<button type="button" class="lm-range fc-venue fc-avg" data-venue="' + ALL + '" aria-pressed="' + (venue === ALL) + '" data-tip="Charts one price from every venue, each counted by what it traded in the last minute"><span class="fc-v-s" aria-hidden="true">·</span> Average <b class="fc-v-p">—</b><span class="sr-only fc-v-w"></span></button>' +
        VENUES.map(([id, n, kind]) => '<button type="button" class="lm-range fc-venue" data-venue="' + id + '" aria-pressed="' + (id === venue) + '" data-tip="Charts ' + n + '’s own ' + kind + ' trades and candles"><span class="fc-v-s" aria-hidden="true">·</span> ' + n + (kind === 'perps' ? ' <i>perps</i>' : '') + ' <b class="fc-v-p">—</b><i class="fc-v-sh"></i><span class="sr-only fc-v-w"></span></button>').join('') + '</div>' +
        '<div class="lm-ranges" role="group" aria-label="Chart">' +
          '<button type="button" class="lm-range" data-style="candles" aria-pressed="true" data-tip="Draws each stretch of time as a candle">Candles</button>' +
          '<button type="button" class="lm-range" data-style="line" aria-pressed="false" data-tip="Draws the closing prices as one line">Line</button>' +
          '<button type="button" class="lm-range" data-act="reset" data-tip="Back to the newest trades, fitted to the screen">Reset</button>' +
        '</div>' +
        // chart tools (public/chartta.js fills these): patterns and signal dots for verified members, and lines anyone can draw
        '<div class="lm-ranges fc-ta" role="group" aria-label="Chart tools"></div></div>' +
      '<div class="cta-box" hidden></div>' +
      '<p class="sr-only fc-sr"></p>' +
      '<p class="lm-note fc-lean" hidden></p>' +
      '<p class="lm-note fc-note"></p>';
    const $ = (q) => box.querySelector(q);
    const cv = $('canvas'), ctx = cv.getContext('2d'), stage = $('.fc-stage'), tip = $('.lm-tip'), empty = $('.lm-empty'), axY = $('.lm-ax-y'), axX = $('.lm-ax-x');
    const ms = () => TF_MS[tf], nowS = () => Date.now() + skew;
    const edge = () => (cs.length ? Math.max(nowS(), cs[cs.length - 1][0]) : nowS());   // the live edge: now, on the server's clock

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
      const w = Math.max(200, Math.floor(stage.clientWidth)), h = Math.max(220, Math.floor(stage.clientHeight)), dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      layout = null;
      const fs = textPx(stage), FOOT = fs + 14, W = win(), m = ms();
      const seen = []; for (const c of cs) if (c[0] + m > W.t0 && c[0] < W.t1) seen.push(c);
      // the price scale is as wide as the widest price on it (each digit measured as a 0, so the scale holds still as prices tick)
      let top = yMode === 'own' ? yHi : 0; for (const c of seen) if (c[2] > top) top = c[2];
      ctx.font = FONT(800, fs);
      const AXIS = Math.max(56, Math.ceil((ctx.measureText(px(top * 1.01).replace(/\d/g, '0')).width + 12) / 6) * 6), plotW = w - AXIS, plotH = h - FOOT;
      axX.style.right = AXIS + 'px'; axX.style.height = FOOT + 'px'; axY.style.width = AXIS + 'px'; axY.style.bottom = FOOT + 'px';
      empty.hidden = seen.length > 0;
      if (!seen.length) { empty.textContent = state === 'loading' || (!got && state === 'live') ? 'Reading the chart…' : why || (cs.length ? 'No trades in this stretch of time.' : 'No trades heard yet.'); return; }
      let lo = Infinity, hi = -Infinity, vmax = 0;
      for (const c of seen) { if (c[3] < lo) lo = c[3]; if (c[2] > hi) hi = c[2]; if (c[5] > vmax) vmax = c[5]; }
      if (yMode === 'own') { lo = yLo; hi = yHi; } else { const pad = Math.max((hi - lo) * 0.08, hi * 0.0004); lo -= pad; hi += pad; }
      const priceH = plotH * (1 - VOL), y = (p) => priceH - ((p - lo) / (hi - lo)) * priceH, x = (t) => ((t - W.t0) / (W.t1 - W.t0)) * plotW;
      const cw = (m / (W.t1 - W.t0)) * plotW;
      // the grid and the price scale
      ctx.font = FONT(600, fs); ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
      const want = (hi - lo) / clamp(Math.floor(priceH / (fs * 3.4)), 2, 6), mag = Math.pow(10, Math.floor(Math.log10(want))), tick = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((t) => t >= want) || want;
      ctx.fillStyle = 'rgba(2,3,1,0.72)'; ctx.fillRect(plotW, 0, AXIS, h); ctx.fillRect(0, plotH, plotW, FOOT);
      for (let p = Math.ceil(lo / tick) * tick; p < hi; p += tick) { const yy = y(p); if (yy < fs * 0.8 || yy > priceH - 4) continue; ctx.fillStyle = 'rgba(242,246,236,0.08)'; ctx.fillRect(0, yy, plotW, 1); ctx.fillStyle = '#b6beac'; ctx.fillText(px(p), w - 6, yy); }
      // the time scale: labels on round local times
      const spanMs = W.t1 - W.t0, tk = (TICKS.find((s) => (spanMs / (s * SEC)) * 7.7 * fs <= plotW) || 2592000) * SEC, tz = new Date(W.t1).getTimezoneOffset() * MIN;
      ctx.font = FONT(600, fs); ctx.textAlign = 'center';
      for (let t = Math.ceil((W.t0 - tz) / tk) * tk + tz; t <= W.t1; t += tk) { const xx = x(t); if (xx < fs * 2.9 || xx > plotW - fs * 2.9) continue; const d = new Date(t), mid0 = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0; ctx.fillStyle = 'rgba(242,246,236,0.06)'; ctx.fillRect(xx, 0, 1, plotH); ctx.fillStyle = mid0 ? '#d7ddcd' : '#949c8a'; ctx.fillText(mid0 || tk >= 86400e3 ? dayOf(t) : clock(t, tk < MIN), xx, plotH + FOOT / 2); }
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, plotW, plotH); ctx.clip();
      // dragged ahead: the time to come is a faint band, and a dashed line says where now is
      if (ahead) {
        const xn = Math.round(x(edge())) + 0.5;
        ctx.fillStyle = 'rgba(242,246,236,0.04)'; ctx.fillRect(xn, 0, plotW - xn, plotH);
        ctx.setLineDash([2, 4]); ctx.strokeStyle = 'rgba(242,246,236,0.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xn, 0); ctx.lineTo(xn, plotH); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = FONT(600, fs); ctx.textAlign = 'left'; ctx.fillStyle = '#b6beac'; ctx.fillText('now', xn + 5, plotH - fs * 0.9);
      }
      // volume, under the prices
      if (vmax > 0) for (const c of seen) { const bh = (c[5] / vmax) * (plotH * VOL - 4); if (bh <= 0) continue; ctx.fillStyle = c[4] >= c[1] ? 'rgba(198,240,0,0.38)' : 'rgba(255,93,93,0.38)'; ctx.fillRect(x(c[0]) + Math.max(0, cw * 0.15), plotH - bh, Math.max(1, cw * 0.7), bh); }
      if (style === 'line' || cw < 2.4) {   // a line, also when the candles would be thinner than a line
        ctx.beginPath(); seen.forEach((c, i) => { const xx = x(c[0] + m / 2), yy = y(c[4]); if (i) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy); });
        ctx.lineWidth = 2; ctx.strokeStyle = UP; ctx.lineJoin = 'round'; ctx.stroke();
        const a = seen[0], b = seen[seen.length - 1]; ctx.lineTo(x(b[0] + m / 2), priceH); ctx.lineTo(x(a[0] + m / 2), priceH); ctx.closePath();
        const g = ctx.createLinearGradient(0, 0, 0, priceH); g.addColorStop(0, 'rgba(198,240,0,0.22)'); g.addColorStop(1, 'rgba(198,240,0,0)'); ctx.fillStyle = g; ctx.fill();
      } else {
        const bw = Math.max(1, Math.min(cw * 0.7, 28));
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
        lx: x, tAt: (xx) => W.t0 + (xx / plotW) * (W.t1 - W.t0), pAt: (yy) => lo + (1 - yy / priceH) * (hi - lo) };
      // indicators first (public/indicators.js), then the patterns, dots and drawn lines over them
      if (ind) ind.draw(ctx, geo); if (ta) ta.draw(ctx, geo);
      // the model's lean for the candle being made: a dashed line at the close it is measured from, an arrow and its chance
      const G = lean && lean.guess, newest = cs[cs.length - 1];
      if (G && newest && G.t === newest[0] && G.ref > lo && G.ref < hi) {
        const up = G.lean === 'up', yy = Math.round(y(G.ref)) + 0.5, label = (up ? '▲ ' : '▼ ') + Math.round((up ? G.pUp : 1 - G.pUp) * 100) + '%';
        ctx.font = FONT(800, fs);
        const tx = Math.max(4, Math.min(x(G.t + m) + 6, plotW - 6 - ctx.measureText(label).width));
        ctx.setLineDash([4, 4]); ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x(G.t), yy); ctx.lineTo(plotW, yy); ctx.stroke(); ctx.setLineDash([]);
        ctx.textAlign = 'left'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(2,3,1,0.85)'; ctx.strokeText(label, tx, yy + (up ? -fs : fs)); ctx.fillStyle = up ? UP : DOWN; ctx.fillText(label, tx, yy + (up ? -fs : fs));
      }
      ctx.restore();
      // the last trade: a line across and its price on the scale
      const last = cs[cs.length - 1], lp = lastPrice != null ? lastPrice : last[4];
      if (lp > lo && lp < hi) {
        const half = Math.round(fs * 0.85), yl = clamp(y(lp), half - 1, priceH - 2), up = prevPrice == null || lp >= prevPrice;
        ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(242,246,236,0.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, yl); ctx.lineTo(plotW, yl); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = up ? UP : DOWN; ctx.fillRect(plotW, yl - half, AXIS, half * 2); ctx.fillStyle = '#020301'; ctx.font = FONT(800, fs); ctx.textAlign = 'right'; ctx.fillText(px(lp), w - 6, yl);
      }
      if (tEnd != null) { ctx.font = FONT(600, fs); ctx.textAlign = 'right'; ctx.fillStyle = '#ffb340'; ctx.fillText(ahead ? 'later · Reset for now' : 'earlier · Reset for now', plotW - 6, fs); }
      if (hover && hover.x < plotW && hover.y < plotH) { ctx.fillStyle = 'rgba(242,246,236,0.35)'; ctx.fillRect(hover.x, 0, 1, plotH); ctx.fillRect(0, hover.y, plotW, 1); }
      layout = { lo, hi, plotW, plotH, priceH, W, seen, axis: AXIS };
    }
    // a draw now, or soon if one has just happened. A timer, not an animation frame: a page in a hidden pane gets no frames
    function drawSoon() { if (drawT) return; const wait = 16 - (Date.now() - drawnAt); if (wait <= 0) draw(); else drawT = setTimeout(draw, wait); }

    /* ----- the figures above and under the chart ----- */
    function facts() {
      const p = lastPrice != null ? lastPrice : cs.length ? cs[cs.length - 1][4] : null;
      $('.fc-px').textContent = px(p);
      const L = layout, first = L && L.seen.length ? L.seen[0][1] : null, chg = p != null && first ? (p / first - 1) * 100 : null, c = $('.fc-chg');
      c.textContent = chg == null ? '' : (chg >= 0 ? '+' : '') + chg.toFixed(2) + '% on screen'; c.className = 'fc-chg ' + (chg == null ? '' : chg >= 0 ? 'lm-bid' : 'lm-ask');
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
    function tell(e) {
      if (!layout) return;
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, L = layout;
      if (mx < 0 || mx > L.plotW || my < 0 || my > L.plotH) { hover = null; tip.hidden = true; drawSoon(); return; }
      hover = { x: mx, y: my };
      // a pattern's name, a candle mark or a dot under the pointer answers first
      const th = ta && ta.tipAt(mx, my);
      tip.classList.toggle('cta-tip', !!th);
      if (th) { tip.innerHTML = th.html; tip.hidden = false; tip.style.left = '0px'; tip.style.top = '0px'; /* measured at the left edge: its width follows the room to its right */ tip.style.left = Math.max(4, Math.min(L.plotW + L.axis - tip.offsetWidth - 4, mx + 14)) + 'px'; tip.style.top = Math.max(4, Math.min(L.plotH - tip.offsetHeight - 4, my - 60)) + 'px'; drawSoon(); return; }
      const t = L.W.t0 + (mx / L.plotW) * (L.W.t1 - L.W.t0), m = ms(), c = L.seen.find((k) => t >= k[0] && t < k[0] + m);
      const price = my <= L.priceH ? L.lo + (1 - my / L.priceH) * (L.hi - L.lo) : null;
      tip.innerHTML = '<b>' + esc(m >= 1440 * MIN ? dayOf(t) : clock(c ? c[0] : t, m < MIN)) + '</b>' + (price == null ? '' : ' · ' + px(price)) + '<br>' +
        (c ? 'O ' + px(c[1]) + ' · H ' + px(c[2]) + '<br>L ' + px(c[3]) + ' · C <span class="' + (c[4] >= c[1] ? 'lm-bid' : 'lm-ask') + '">' + px(c[4]) + '</span><br><i>volume ' + qty(c[5]) + ' ' + esc(sym) + '</i>' : '<i>no trades in this ' + (m < MIN ? 'second' : 'stretch') + '</i>');
      tip.hidden = false; tip.style.left = Math.max(4, Math.min(L.plotW - 190, mx + 12)) + 'px'; tip.style.top = Math.max(4, Math.min(L.plotH - 100, my - 80)) + 'px';
      drawSoon();
    }

    /* ----- the scales (the same hands as the Liquidity Map) ----- */
    // back to the oldest candle (a fifth of the screen kept) and ahead of now (AHEAD of the screen): within half a candle of now it follows the price
    function setEnd(t) { const e = edge() + span * 0.04, first = cs.length ? cs[0][0] : e - span; t = clamp(t, Math.min(e, first + span * 0.2), edge() + span * AHEAD); if (Math.abs(t - e) <= ms() * 0.5) { tEnd = null; ahead = false; } else { tEnd = t; ahead = t > e; } }
    function moved() { hover = null; tip.hidden = true; drawSoon(); }
    function zoomT(f, at, from) {
      const W = from ? from.W : layout && layout.W; if (!W) return;
      const s0 = W.t1 - W.t0, s1 = clamp(s0 * f, ms() * 8, ms() * 720), a = at == null ? W.t1 : at;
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
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; drag = { g, pinch: true, dx: Math.abs(a.x - b.x), dy: Math.abs(a.y - b.y), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top }; hover = null; tip.hidden = true; }
      else { drag = { g, x: e.clientX, y: e.clientY, on: false }; tell(e); }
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
      drag.on = true; cv.classList.add('lm-drag');
      span = g.W.t1 - g.W.t0; setEnd(g.W.t1 - (dx / g.plotW) * span);
      if (yMode === 'own') { const dpx = (dy / g.priceH) * (g.hi - g.lo); yLo = g.lo + dpx; yHi = g.hi + dpx; }
      moved();
    });
    const lift = (e) => { ptrs.delete(e.pointerId); cv.classList.remove('lm-drag'); drag = null; if (ptrs.size === 1 && layout) { const [p] = [...ptrs.values()]; drag = { g: grab(), x: p.x, y: p.y, on: true }; } };
    cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift);
    cv.addEventListener('pointerleave', () => { if (ptrs.size) return; hover = null; tip.hidden = true; drawSoon(); });
    // the wheel stays the page's own, except with Ctrl or ⌘ held (a trackpad pinch arrives that way): then it is the time scale, the price scale with Shift
    cv.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !layout) return;
      e.preventDefault(); const r = cv.getBoundingClientRect(), L = layout, f = Math.exp(clamp(e.deltaY, -60, 60) / 120);
      if (e.shiftKey) zoomP(f, L.lo + (1 - (e.clientY - r.top) / L.priceH) * (L.hi - L.lo)); else zoomT(f, L.W.t0 + ((e.clientX - r.left) / L.plotW) * (L.W.t1 - L.W.t0));
    }, { passive: false });
    function scaleDrag(el, isY) {
      let g = null, at = 0;
      el.addEventListener('pointerdown', (e) => { g = grab(); if (!g) return; at = isY ? e.clientY : e.clientX; try { el.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); });
      el.addEventListener('pointermove', (e) => { if (!g) return; const dd = (isY ? e.clientY : e.clientX) - at; if (isY) zoomP(Math.exp(dd / 140), null, g); else zoomT(Math.exp(-dd / 140), null, g); });
      const end = () => { g = null; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
      el.addEventListener('dblclick', () => { if (isY) yMode = 'fit'; else { tEnd = null; ahead = false; } moved(); });
      el.addEventListener('wheel', (e) => { if (!layout) return; e.preventDefault(); const f = Math.exp(clamp(e.deltaY, -60, 60) / 120); if (isY) zoomP(f); else zoomT(f); }, { passive: false });
    }
    scaleDrag(axY, true); scaleDrag(axX, false);
    const onBar = (e) => {
      const b = e.target.closest('.lm-range'); if (!b) return;
      if (b.dataset.tf) api.set({ tf: b.dataset.tf });
      else if (b.dataset.venue) api.set({ venue: b.dataset.venue });
      else if (b.dataset.style) { style = b.dataset.style; press(); moved(); }
      else if (b.dataset.act === 'reset') { span = SHOWN * ms(); tEnd = null; ahead = false; yMode = 'fit'; moved(); }
    };
    for (const bar of box.querySelectorAll('.lm-bar')) bar.addEventListener('click', onBar);
    let ta = null, ind = null;
    withTA((TA) => {
      if (dead) return;
      ta = TA.attach({ bar: $('.fc-ta'), box: $('.cta-box'), btnClass: 'lm-range', fmt: px, every: () => ms(), width: () => ms(), redraw: () => drawSoon(),
        canvas: cv, linesKey: () => 'live:' + sym, quiet: () => { hover = null; tip.hidden = true; },
        query: () => (cs.length && state !== 'loading' ? 'kind=live&sym=' + sym + '&venue=' + venue + '&tf=' + tf : null) });
      // the 📊 Indicators switch joins the same row of tools: worked in the browser from these candles, open to everyone
      withInd((I) => { if (dead || ind) return; ind = I.attach({ bar: $('.fc-ta'), after: $('.cta-box'), btnClass: 'lm-range', stage: $('.fc-stage'), candles: () => cs, redraw: () => drawSoon() }); drawSoon(); });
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
    /* ----- the model's lean (lib/predict.js): asked for the average at the widths it guesses. Until it has 30 days of live
       record that beats chance, only an admin is shown it (marked as a preview) and everyone else reads "Coming soon";
       then this chart asks no more than twice a minute. An admin is shown it under EVERY live chart (owner 2026-12-11:
       "show the quantum lean just to the admin account"): on a chart the model does not guess (another venue or width),
       the line gives its two guesses for the coin instead. ----- */
    let soon = false, mine = false, also = null;   // mine: this is an admin; also: the admin's line on a chart the model does not guess
    const ADMIN = '👑 Admin preview · ', ELSE = ' Everyone else sees “Coming soon”.';
    const leanWord = (g) => (g ? (g.lean === 'up' ? '▲ ' : '▼ ') + Math.round((g.lean === 'up' ? g.pUp : 1 - g.pUp) * 100) + '%' : 'no guess yet');
    function sayLean() {
      const el = $('.fc-lean'), L = lean;
      if (!L && also) { el.hidden = false; el.textContent = also; return; }
      if (!L) { el.hidden = !soon; el.textContent = soon ? '⚛️ Quantum lean · Coming soon' : ''; return; }
      const pct = (v) => (v == null ? '—' : v.toFixed(1) + '%'), day = (t) => { try { return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }); } catch { return ''; } };
      const g = L.guess, r = L.record || {}, o = L.overall || {}, b = L.backtest;
      el.textContent = (L.preview ? ADMIN : '') + 'Quantum lean · ' + (g ? (g.lean === 'up' ? '▲ ' : '▼ ') + Math.round((g.lean === 'up' ? g.pUp : 1 - g.pUp) * 100) + '% this ' + L.tf + ' candle closes ' + (g.lean === 'up' ? 'above ' : 'below ') + px(g.ref) : 'no guess for this candle') +
        ' · live record ' + (r.n ? r.right + ' of ' + r.n + ' right (' + pct(r.pct) + ')' + (r.since ? ' since ' + day(r.since) : '') + ', candles closed up ' + pct(r.upPct) : 'none scored yet') +
        (o.n ? ' · all markets ' + o.right + ' of ' + o.n + ' (' + pct(o.pct) + ')' : '') +
        (b && b.n ? ' · back-test ' + b.right + ' of ' + b.n + ' (' + pct(b.pct) + ')' : '') + ' · ' + (L.note || 'Not advice.') +
        (L.preview ? ELSE + ' ' + ((L.gate && L.gate.why) || '') : '');
      el.hidden = false;
    }
    async function askLean() {
      if (soon) return;   // told once: nothing more is asked, and "Coming soon" stays under every chart
      const key = sym + '|' + tf, want = venue === ALL && LEAN_TFS.includes(tf);
      if (!want) { if (lean) { lean = null; sayLean(); drawSoon(); } if (mine) return askAlso(); leanKey = ''; return; }
      if (also) { also = null; sayLean(); }
      if (leanKey === key && (lean === null || Date.now() - leanAt < 30e3)) return;   // not open: asked once a chart; open: twice a minute
      leanKey = key; leanAt = Date.now();
      if (lean && (lean.sym !== sym || lean.tf !== tf)) { lean = null; sayLean(); }   // another chart's lean is not this one's
      let j = null; try { const r = await fetch('/api/predict?sym=' + sym + '&tf=' + tf, { credentials: 'same-origin' }); j = r.ok ? await r.json() : null; } catch {}
      if (dead || leanKey !== key) return;
      if (j && j.soon) { soon = true; lean = null; sayLean(); drawSoon(); return; }
      lean = j && (j.ready || j.preview) ? j : null; sayLean(); drawSoon();
    }
    // an admin, on a chart the model does not guess: its guesses for this coin (the average, 15m and 1h), in words, twice a minute
    async function askAlso() {
      const key = 'also|' + sym;
      if (!LEAN_SYMS.includes(sym)) { if (leanKey !== key) { leanKey = key; also = ADMIN + 'Quantum lean guesses ' + LEAN_SYMS.join(', ') + ' only: nothing for ' + sym + '.' + ELSE; sayLean(); } return; }
      if (leanKey === key && Date.now() - leanAt < 30e3) return;
      if (leanKey !== key && also) { also = null; sayLean(); }   // another coin's guesses are not this one's
      leanKey = key; leanAt = Date.now();
      const got = await Promise.all(LEAN_TFS.map(async (w) => { try { const r = await fetch('/api/predict?sym=' + sym + '&tf=' + w, { credentials: 'same-origin' }); return r.ok ? await r.json() : null; } catch { return null; } }));
      if (dead || leanKey !== key) return;
      const ok = got.filter((j) => j && (j.ready || j.preview));
      also = ok.length ? ADMIN + 'Quantum lean · ' + sym + ' on All venues: ' + ok.map((j) => j.tf + ' ' + leanWord(j.guess)).join(' · ') + '. Open All venues at ' + LEAN_TFS.join(' or ') + ' for the tag on the chart and its record. ' + ((ok[0].note) || 'Not advice.') + ELSE : null;
      sayLean();
    }
    // who is shown it is asked once a page (public/chartta.js keeps the answer), so "Coming soon" shows at any venue and width
    withTA((TA) => { if (TA.access) TA.access().then((a) => { if (!dead && a && a.lean === 'soon') { soon = true; lean = null; sayLean(); } else if (!dead && a && a.lean === 'admin') { mine = true; askLean(); } }); });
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
    const api = {
      set(o) {
        const was = sym + venue + tf;
        if (o.sym) sym = o.sym; if (o.venue) venue = o.venue; if (o.tf && TF_MS[o.tf]) tf = o.tf;
        if (sym + venue + tf !== was) load(false);
      },
      get: () => ({ sym, venue, tf }),
      stop() { dead = true; gen++; if (ta) ta.stop(); if (ind) ind.stop(); if (es) { try { es.close(); } catch {} es = null; } clearTimeout(drawT); clearInterval(factT); if (ro) ro.disconnect(); document.removeEventListener('visibilitychange', vis); },
    };
    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => draw()) : null; if (ro) ro.observe(stage);
    // a hidden tab lets its stream go and reads the chart again when it is looked at
    const vis = () => { if (dead) return; if (document.hidden) { if (es) { try { es.close(); } catch {} es = null; } } else load(false); };
    document.addEventListener('visibilitychange', vis);
    factT = setInterval(() => { facts(); if (tEnd == null || ahead) drawSoon(); if (lean || also) askLean(); }, 1000);
    load(false);
    return api;
  }
  window.FastChart = { mount, px, TFS: TFS.map((t) => t[0]) };
})();
