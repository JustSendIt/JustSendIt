/* ===== The Liquidity Map: a heat map of resting buy and sell orders (lib/liquidity.js serves /api/liquidity/…) =====
   Time runs across, price runs up. Green is dollars waiting to buy (bids), red is dollars waiting to sell (asks),
   brighter where more is resting. The white line is the price. One column a minute while someone is watching.
   Every level collected is drawn (owner, 2026-12-09: "show the full chart liquidity and make the x and y scales
   adjustable"): the fine levels near the price and, past them, the wide band in rows ten levels tall. Both scales
   move: drag the chart through time, drag the price scale or the time scale to stretch it, pinch, or use the buttons;
   a double-click on a scale fits it again.
   LiqMap.mount(box, { sym, lines, balls }) draws one; .set({ sym, lines }) changes it; .stop() ends its polling. With `balls`
   the long or short balls (public/liqpage.js) sit on the price line. */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const big = (n) => n == null || !Number.isFinite(n) ? '—' : '$' + (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : n.toFixed(0));
  const px = (n) => n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: n < 1000 ? 2 : 0, maximumFractionDigits: n < 1000 ? 2 : 0 });
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dayOf = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const dec = (b) => Math.pow(10, b / 30) - 1;
  const enc = (usd) => Math.max(0, Math.min(255, Math.round(Math.log10(1 + Math.max(0, usd)) * 30)));
  const unb64 = (s) => { const bin = atob(s), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const MIN = 60e3, HOUR = 3600e3;
  const SPANS = [['15m', 15, '15 minutes'], ['1h', 60, 'hour'], ['4h', 240, '4 hours'], ['12h', 720, '12 hours'], ['24h', 1440, '24 hours'], ['48h', 2880, '48 hours']];
  const SPAN_LO = 10 * MIN, SPAN_HI = 48 * HOUR, SPAN_0 = 4 * HOUR;   // 48 hours is all the server keeps
  const TICKS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440];   // minutes between two time labels
  const INK = [12, 14, 9], BID = [198, 240, 0], ASK = [255, 93, 93];
  const BARS = 54;   // the "resting now" bars beside the price labels
  /* The numbers on the chart follow the page's text (owner, 2026-12-09: "make sure the numbers on a chart are readable at
     all responsive sizes"): 12px on a phone, growing with the screen to 18px on a wide one. The price scale is as wide as
     its widest label and the time scale as tall as its text, so a number is never cut. */
  const textPx = (el) => clamp(Math.round((parseFloat(getComputedStyle(el).fontSize) || 16) * 0.72), 12, 20);
  const FONT = (wt, n) => wt + ' ' + n + 'px Rubik, system-ui, sans-serif';

  function mount(box, opt) {
    let sym = (opt && opt.sym) || 'BTC', lines = (opt && opt.lines) || [], cols = [], view = null, last = null, timer = null, dead = false, hover = null, layout = null;
    let span = SPAN_0, tEnd = null;            // the time shown; tEnd null = the chart follows the newest column
    let yMode = 'fit', yLo = 0, yHi = 0;       // fit = every fine level on screen · wide = the wide band too · own = set by hand
    let loaded = { from: Infinity, every: 1 }, wide = 10, wideLut = null, busy = false, again = false, wantT = null, drawT = null, drawnAt = 0;
    const withBalls = !!(opt && opt.balls && window.LiqBalls);
    box.classList.add('lm');
    box.innerHTML =
      '<div class="lm-bar"><div class="lm-ranges" role="group" aria-label="Time shown">' + SPANS.map(([n, m, words]) => '<button type="button" class="lm-range" data-min="' + m + '" aria-pressed="' + (m * MIN === span) + '" data-tip="Shows the last ' + words + ' of resting orders">' + n + '</button>').join('') + '</div>' +
      '<div class="lm-ranges" role="group" aria-label="Price scale">' +
        '<button type="button" class="lm-range" data-y="in" data-tip="Stretches the price scale: fewer prices, more detail">Price +</button>' +
        '<button type="button" class="lm-range" data-y="out" data-tip="Squeezes the price scale: more prices on screen">Price −</button>' +
        '<button type="button" class="lm-range" data-y="fit" aria-pressed="true" data-tip="Fits every detailed price level collected">Fit</button>' +
        '<button type="button" class="lm-range" data-y="wide" aria-pressed="false" data-tip="Shows everything collected, far from the price">Wide</button>' +
        (withBalls ? '<button type="button" class="lm-range" data-balls aria-pressed="' + LiqBalls.isOn() + '" data-tip="Shows along the price if more accounts are long or short">Balls</button>' : '') +
        '<button type="button" class="lm-range" data-y="reset" data-tip="Back to the newest orders: four hours, fitted">Reset</button>' +
      '</div></div>' +
      '<p class="lm-legend"><span class="lm-key lm-key-bid"></span>Waiting to buy <span class="lm-key lm-key-ask"></span>Waiting to sell <span class="lm-key lm-key-px"></span>Price</p>' +
      '<div class="lm-stage"><canvas class="lm-canvas" role="img" aria-label="Heat map of resting buy and sell orders by price over time"></canvas>' +
        '<div class="lm-ax lm-ax-y" aria-hidden="true"></div>' +
        '<div class="lm-ax lm-ax-x" aria-hidden="true"></div>' +
        '<p class="lm-empty" hidden></p></div>' +
      '<p class="lm-read"></p>' +   // what the pointer is on, in words: never a card over the map (owner, 2026-12-12)
      '<div class="lm-depth" aria-live="polite"></div><div class="lm-perps"></div>' +
      '<details class="lm-venues"><summary data-tip="Lists every venue read, and the ones that refuse">Venues</summary><div class="lm-venue-list"></div></details>' +
      '<p class="lm-note"></p>';
    const cv = box.querySelector('canvas'), ctx = cv.getContext('2d'), read = box.querySelector('.lm-read'), empty = box.querySelector('.lm-empty'), stage = box.querySelector('.lm-stage');
    const axY = box.querySelector('.lm-ax-y'), axX = box.querySelector('.lm-ax-x');
    const off = document.createElement('canvas');
    const newest = () => (cols.length ? cols[cols.length - 1].at : 0);
    const firstAt = () => (view && view.first ? view.first : cols.length ? cols[0].at : 0);

    /* the window in time. Its right edge is the newest column unless the chart has been dragged back. While it follows the
       newest column and there is less history than the span asks for, what there is fills the chart */
    function win() {
      const end = newest(); if (!end) return null;
      const t1 = tEnd == null ? end : Math.min(tEnd, end);
      let t0 = t1 - span;
      if (tEnd == null) { const f = firstAt() - MIN; if (f > t0) t0 = Math.min(f, t1 - MIN); }
      return { t0, t1 };
    }
    function buttons() {
      for (const b of box.querySelectorAll('.lm-range[data-min]')) b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.min) * MIN - span) < 1000));
      box.querySelector('[data-y="fit"]').setAttribute('aria-pressed', String(yMode === 'fit'));
      box.querySelector('[data-y="wide"]').setAttribute('aria-pressed', String(yMode === 'wide'));
    }
    function draw() {
      clearTimeout(drawT); drawT = null; drawnAt = Date.now();
      const w = Math.max(200, Math.floor(stage.clientWidth)), h = Math.max(220, Math.floor(stage.clientHeight)), dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      layout = null; buttons();
      const PROFILE = w < 420 ? 26 : BARS;   // a phone keeps its width for the map
      const fs = textPx(stage), FOOT = fs + 14, near = view && view.mark ? view.mark : cols.length ? cols[cols.length - 1].mid : 0;
      // the price scale is as wide as the widest price it can show: the wide band reaches a third above the price (each digit measured as a 0)
      ctx.font = FONT(800, fs);
      const AXIS = Math.max(56, Math.ceil((ctx.measureText(px(Math.max(near * 1.35, yMode === 'own' ? yHi : 0)).replace(/\d/g, '0')).width + 12) / 6) * 6);
      const W = win(), plotW = w - AXIS - PROFILE, plotH = h - FOOT, cs = [];
      axX.style.right = AXIS + PROFILE + 'px'; axX.style.height = FOOT + 'px'; axY.style.width = AXIS + 'px'; axY.style.bottom = FOOT + 'px';
      // the columns on screen, each with the stretch of time it stands for (a gap in the collecting stays a gap)
      if (W) {
        const gapMax = Math.max(6.5 * MIN, loaded.every * 2.5 * MIN);
        for (let i = 0; i < cols.length; i++) {
          const c = cols[i], prev = i ? cols[i - 1].at : c.at - (cols.length > 1 ? Math.min(gapMax, cols[1].at - c.at) : MIN);
          const from = c.at - prev <= gapMax ? prev : c.at - Math.min(gapMax, loaded.every * MIN);
          if (c.at > W.t0 && from < W.t1) cs.push({ c, from });
        }
      }
      empty.hidden = cs.length > 0;
      if (!cs.length) { empty.textContent = view && !view.collecting && !cols.length ? 'The collectors are off on this server, so there is nothing to draw.' : cols.length ? 'Nothing was collected in this stretch of time.' : 'Reading the order books. The first column takes about a minute.'; say(); return; }
      const cur = cols[cols.length - 1], n = cs.length;
      // the prices shown
      let lo = Infinity, hi = -Infinity;
      if (yMode === 'own') { lo = yLo; hi = yHi; } else {
        for (const { c } of cs) {
          const far = yMode === 'wide' && c.wb, a = far ? c.wlo * c.step * wide : c.lo * c.step, b = far ? (c.wlo + c.wb.length) * c.step * wide : (c.lo + c.bids.length) * c.step;
          if (a < lo) lo = a; if (b > hi) hi = b;
        }
        const l0 = lo, h0 = hi;   // a position's own lines pull the fit out to them, when they are near
        for (const l of lines) if (l.price > l0 * 0.9 && l.price < h0 * 1.1) { if (l.price < lo) lo = l.price - cur.step * 4; if (l.price > hi) hi = l.price + cur.step * 4; }
      }
      const R = clamp(Math.round((hi - lo) / cur.step), 8, 560), rowSize = (hi - lo) / R;
      // each column's levels onto the rows: the brightest level a row holds, each side
      const bidR = new Uint8Array(n * R), askR = new Uint8Array(n * R);
      if (!wideLut || wideLut.wide !== wide) { wideLut = new Uint8Array(256); wideLut.wide = wide; for (let b = 1; b < 256; b++) wideLut[b] = enc(dec(b) / wide); }
      cs.forEach(({ c }, x) => {
        const base = x * R, fineLo = c.lo * c.step, fineHi = (c.lo + c.bids.length) * c.step;
        const put = (arr, pLo, pHi, b) => {
          if (!b || pHi <= lo || pLo >= hi) return;
          let r0 = Math.ceil((pLo - lo) / rowSize - 0.5), r1 = Math.ceil((pHi - lo) / rowSize - 0.5) - 1;
          if (r1 < r0) r0 = r1 = Math.floor(((pLo + pHi) / 2 - lo) / rowSize);
          if (r1 < 0 || r0 >= R) return; if (r0 < 0) r0 = 0; if (r1 >= R) r1 = R - 1;
          for (let r = r0; r <= r1; r++) if (arr[base + r] < b) arr[base + r] = b;
        };
        for (let i = 0; i < c.bids.length; i++) { if (!c.bids[i] && !c.asks[i]) continue; const p = (c.lo + i) * c.step; put(bidR, p, p + c.step, c.bids[i]); put(askR, p, p + c.step, c.asks[i]); }
        // the wide band, past the fine levels: its dollars spread over the fine levels it stands for, so both glow on one scale
        if (c.wb) {
          const ws = c.step * wide;
          for (let j = 0; j < c.wb.length; j++) {
            if (!c.wb[j] && !c.wa[j]) continue;
            let a = (c.wlo + j) * ws, b = a + ws;
            if (a >= fineLo && b <= fineHi) continue;
            if (a < fineLo && b > fineLo) b = fineLo; else if (a < fineHi && b > fineHi) a = fineHi;
            const whole = b - a > ws * 0.999, k = Math.max(1, (b - a) / c.step);
            put(bidR, a, b, whole ? wideLut[c.wb[j]] : enc(dec(c.wb[j]) / k)); put(askR, a, b, whole ? wideLut[c.wa[j]] : enc(dec(c.wa[j]) / k));
          }
        }
      });
      // brightness: against the strongest levels on screen, so a quiet market still shows its shape
      const hist = new Uint32Array(256); let cells = 0;
      for (let i = 0; i < bidR.length; i++) { if (bidR[i]) { hist[bidR[i]]++; cells++; } if (askR[i]) { hist[askR[i]]++; cells++; } }
      let top = 255, floor = 0, acc = 0; for (let b = 255; b > 0; b--) { acc += hist[b]; if (acc >= cells * 0.01) { top = b; break; } }
      acc = 0; for (let b = 1; b < 256; b++) { acc += hist[b]; if (acc >= cells * 0.35) { floor = b; break; } }
      if (top <= floor) top = floor + 1;
      const glow = new Float32Array(256); for (let b = 0; b < 256; b++) { const a = (b - floor) / (top - floor); glow[b] = a <= 0 ? 0 : a >= 1 ? 1 : a * a; }
      // one pixel across is one moment: it takes the column that covers that moment, or stays dark in a gap
      const iw = Math.max(1, Math.round(plotW)); off.width = iw; off.height = R;
      const octx = off.getContext('2d'), img = octx.createImageData(iw, R), d = img.data, colAt = new Int32Array(iw);
      for (let X = 0, k = 0; X < iw; X++) { const t = W.t0 + ((X + 0.5) / iw) * (W.t1 - W.t0); while (k < n - 1 && cs[k].c.at < t) k++; colAt[X] = t > cs[k].from && t <= cs[k].c.at ? k : -1; }
      for (let r = 0; r < R; r++) {
        let p = (R - 1 - r) * iw * 4;
        for (let X = 0; X < iw; X++, p += 4) {
          const k = colAt[X], a = k < 0 ? 0 : glow[bidR[k * R + r]], s = k < 0 ? 0 : glow[askR[k * R + r]];
          d[p] = INK[0] + a * (BID[0] - INK[0]) + s * (ASK[0] - INK[0]); d[p + 1] = INK[1] + a * (BID[1] - INK[1]) + s * (ASK[1] - INK[1]); d[p + 2] = INK[2] + a * (BID[2] - INK[2]) + s * (ASK[2] - INK[2]); d[p + 3] = 255;
        }
      }
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(off, 0, 0, iw, R, 0, 0, plotW, plotH);
      const y = (price) => plotH - ((price - lo) / (hi - lo)) * plotH, x = (t) => ((t - W.t0) / (W.t1 - W.t0)) * plotW;
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, plotW, plotH); ctx.clip();
      // the price (broken where the collecting was)
      ctx.lineWidth = 2; ctx.strokeStyle = '#f2f6ec'; ctx.lineJoin = 'round'; ctx.beginPath();
      cs.forEach(({ c, from }, i) => { if (i && from === cs[i - 1].c.at) ctx.lineTo(x(c.at), y(c.mid)); else { ctx.moveTo(x(from), y(c.mid)); ctx.lineTo(x(c.at), y(c.mid)); } }); ctx.stroke();
      // the long or short balls, on that line (where it is broken there is none)
      if (balls) { const now = newest(); balls.draw(ctx, { W, right: plotW, bottom: plotH, fs, at: (t) => { const k = cs.find((q) => t > q.from && t <= q.c.at); return k && { x: x(t), y: y(k.c.mid) }; }, live: now <= W.t1 ? { x: x(now), y: y(cur.mid) } : null }); }
      // lines a caller asks for (a position's entry, its liquidation price, its triggers)
      ctx.font = FONT(600, fs); ctx.textBaseline = 'middle';
      for (const l of lines) { if (!(l.price > lo && l.price < hi)) continue; const yy = y(l.price); ctx.setLineDash([6, 5]); ctx.strokeStyle = l.color || '#ffb340'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(plotW, yy); ctx.stroke(); ctx.setLineDash([]); ctx.textAlign = 'left'; ctx.fillStyle = l.color || '#ffb340'; ctx.fillText(l.label || '', 6, yy - Math.round(fs * 0.75)); }
      ctx.restore();
      // resting now: the newest column as bars, fine levels and wide rows on the one scale (dollars a fine level)
      ctx.fillStyle = 'rgba(2,3,1,0.72)'; ctx.fillRect(plotW, 0, PROFILE + AXIS, h); ctx.fillRect(0, plotH, plotW, FOOT);
      const bars = [];
      for (let i = 0; i < cur.bids.length; i++) if (cur.bids[i] || cur.asks[i]) bars.push([(cur.lo + i) * cur.step, (cur.lo + i + 1) * cur.step, dec(cur.bids[i]), dec(cur.asks[i])]);
      if (cur.wb) { const ws = cur.step * wide, fLo = cur.lo * cur.step, fHi = (cur.lo + cur.bids.length) * cur.step;
        for (let j = 0; j < cur.wb.length; j++) { if (!cur.wb[j] && !cur.wa[j]) continue; let a = (cur.wlo + j) * ws, b = a + ws; if (a >= fLo && b <= fHi) continue; if (a < fLo && b > fLo) b = fLo; else if (a < fHi && b > fHi) a = fHi; const k = Math.max(1, (b - a) / cur.step); bars.push([a, b, dec(cur.wb[j]) / k, dec(cur.wa[j]) / k]); } }
      let most = 1; for (const b of bars) if (b[1] > lo && b[0] < hi) most = Math.max(most, b[2], b[3]);
      ctx.save(); ctx.beginPath(); ctx.rect(plotW, 0, PROFILE, plotH); ctx.clip();
      for (const [a, b, bu, au] of bars) {
        if (b <= lo || a >= hi) continue; const yy = y(b), bh = Math.max(1, y(a) - yy);
        if (bu) { ctx.fillStyle = 'rgba(198,240,0,0.85)'; ctx.fillRect(plotW, yy, Math.max(1, (bu / most) * PROFILE), bh); }
        if (au) { ctx.fillStyle = 'rgba(255,93,93,0.85)'; ctx.fillRect(plotW, yy, Math.max(1, (au / most) * PROFILE), bh); }
      }
      ctx.restore();
      const spanMs = W.t1 - W.t0;
      // where the pointer is, on both scales: the date and time along the foot, the price on the price scale (as on every chart here). A scale's own label is left out where one of the two sits
      // Over the map, the bars beside it and the two scales: `hover` has only the one a scale measures when the pointer is on that scale
      const hx = hover && hover.x != null && hover.x < plotW ? hover.x : null, hy = hover && hover.y != null && hover.y < plotH ? hover.y : null;
      const hv = hx != null || hy != null ? { half: Math.round(fs * 0.85), x: null, y: null, t: hx == null ? null : W.t0 + (hx / plotW) * spanMs } : null;
      if (hx != null) { hv.when = dayOf(hv.t) + ', ' + clock(hv.t); ctx.font = FONT(800, fs); hv.w = ctx.measureText(hv.when).width + fs; hv.x = clamp(hx, hv.w / 2, Math.max(hv.w / 2, plotW - hv.w / 2)); }
      if (hy != null) hv.y = clamp(hy, hv.half, plotH - hv.half);
      // the price scale
      ctx.font = FONT(600, fs); ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
      const want = (hi - lo) / clamp(Math.floor(plotH / (fs * 3.4)), 2, 6), mag = Math.pow(10, Math.floor(Math.log10(want))), tick = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((t) => t >= want) || want;
      for (let p = Math.ceil(lo / tick) * tick; p < hi; p += tick) { const yy = y(p); if (yy < fs * 0.8 || yy > plotH - fs * 0.8) continue; ctx.fillStyle = 'rgba(242,246,236,0.10)'; ctx.fillRect(0, yy, plotW, 1); if (hv && hv.y != null && Math.abs(yy - hv.y) < fs * 1.5) continue; ctx.fillStyle = '#b6beac'; ctx.fillText(px(p), w - 6, yy); }
      // the price now
      const mark = view && view.mark ? view.mark : cur.mid;
      if (mark > lo && mark < hi) { const half = Math.round(fs * 0.85), ym = clamp(y(mark), half - 1, plotH - half + 1); ctx.fillStyle = '#c6f000'; ctx.fillRect(plotW + PROFILE, ym - half, AXIS, half * 2); ctx.fillStyle = '#020301'; ctx.font = FONT(800, fs); ctx.fillText(px(mark), w - 6, ym); }
      // the time scale: labels on round local times, the date where a day begins
      const tk = (TICKS.find((m) => (spanMs / (m * MIN)) * 7 * fs <= plotW) || 1440) * MIN, tz = new Date(W.t1).getTimezoneOffset() * MIN;
      ctx.font = FONT(600, fs); ctx.textAlign = 'center';
      for (let t = Math.ceil((W.t0 - tz) / tk) * tk + tz; t <= W.t1; t += tk) { const xx = x(t); if (xx < fs * 2.5 || xx > plotW - fs * 2.5) continue; const dt = new Date(t), mid0 = dt.getHours() === 0 && dt.getMinutes() === 0; ctx.fillStyle = 'rgba(242,246,236,0.07)'; ctx.fillRect(xx, 0, 1, plotH); if (hv && hv.x != null && Math.abs(xx - hv.x) < hv.w / 2 + fs * 2.5) continue; ctx.fillStyle = mid0 ? '#d7ddcd' : '#949c8a'; ctx.fillText(mid0 ? dayOf(t) : clock(t), xx, plotH + FOOT / 2); }
      if (tEnd != null) { ctx.textAlign = 'right'; ctx.fillStyle = '#ffb340'; ctx.fillText('earlier · Reset for now', plotW - 6, fs); }
      if (hv) {
        ctx.fillStyle = 'rgba(242,246,236,0.35)'; if (hx != null) ctx.fillRect(hx, 0, 1, plotH); if (hy != null) ctx.fillRect(0, hy, plotW, 1);
        ctx.font = FONT(800, fs); ctx.textBaseline = 'middle';
        if (hx != null) { ctx.fillStyle = '#f2f6ec'; ctx.fillRect(hv.x - hv.w / 2, plotH + 1, hv.w, FOOT - 2); ctx.fillStyle = '#020301'; ctx.textAlign = 'center'; ctx.fillText(hv.when, hv.x, plotH + FOOT / 2); }
        if (hy != null) { ctx.fillStyle = '#f2f6ec'; ctx.fillRect(plotW + PROFILE, hv.y - hv.half, AXIS, hv.half * 2); ctx.fillStyle = '#020301'; ctx.textAlign = 'right'; ctx.fillText(px(lo + (1 - hy / plotH) * (hi - lo)), w - 6, hv.y); }
      }
      layout = { cs, lo, hi, plotW, plotH, W, cur };
      say();
    }
    // a draw now, or soon if one has just happened (a drag asks for many). A timer, not an animation frame: a page in a hidden pane gets no frames
    function drawSoon() { if (drawT) return; const wait = 16 - (Date.now() - drawnAt); if (wait <= 0) draw(); else drawT = setTimeout(draw, wait); }

    /* ----- what is under the pointer ----- */
    const line = (html) => html.replace(/<br>/g, ' · ');
    function words() {
      const L = layout; if (!L) return '';
      if (!hover) return '<i>Point at the map to read it. Drag it to move through time; drag a scale to stretch it, double-click one to fit it.</i>';
      const ball = balls && hover.x != null && hover.y != null && balls.tipAt(hover.x, hover.y); if (ball) return line(ball.html);
      // on the price scale, or the bars beside the map: the newest reading, which is what the bars show
      const t = hover.x == null ? null : L.W.t0 + (hover.x / L.plotW) * (L.W.t1 - L.W.t0), price = hover.y == null ? null : L.lo + (1 - hover.y / L.plotH) * (L.hi - L.lo);
      const hit = t == null ? { c: L.cur } : L.cs.find((k) => t > k.from && t <= k.c.at), at = '<b>' + (t == null ? 'Newest reading' : esc(dayOf(t) + ', ' + clock(t))) + '</b>' + (price == null ? '' : ' · ' + px(price)) + ' · ';
      if (!hit) return at + '<i>nothing collected at this moment</i>';
      const c = hit.c; if (price == null) return at + '<i>' + c.venues + ' venues · price ' + px(c.mid) + '</i>';
      const i = Math.floor(price / c.step) - c.lo;
      if (i >= 0 && i < c.bids.length) return at + '<span class="lm-bid">Buy ' + big(dec(c.bids[i])) + '</span> · <span class="lm-ask">Sell ' + big(dec(c.asks[i])) + '</span> · <i>' + c.venues + ' venues · price ' + px(c.mid) + '</i>';
      if (!c.wb) return at + '<i>not collected this far out then</i>';
      const ws = c.step * wide, j = Math.floor(price / ws) - c.wlo;
      return at + (j >= 0 && j < c.wb.length ? '<span class="lm-bid">Buy ' + big(dec(c.wb[j])) + '</span> · <span class="lm-ask">Sell ' + big(dec(c.wa[j])) + '</span> · <i>the row ' + px((c.wlo + j) * ws) + ' to ' + px((c.wlo + j + 1) * ws) + ' · ' + c.wn + ' of ' + c.venues + ' venues reach past the fine levels</i>' : '<i>past what is collected</i>');
    }
    // while the pointer is on the map the line only grows, so what is under it does not jump about
    let said = null, tall = 0;
    function say() {
      const html = words();
      if (!hover && tall) { tall = 0; read.style.minHeight = ''; }
      if (html !== said) { said = html; read.innerHTML = html; }
      if (hover && read.offsetHeight > tall) { tall = read.offsetHeight; read.style.minHeight = tall + 'px'; }
    }
    function tell(e) {
      if (!layout) return;
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, L = layout;
      hover = mx < 0 || my < 0 || my > L.plotH ? null : { x: mx > L.plotW ? null : mx, y: my };
      drawSoon();
    }

    /* ----- the scales ----- */
    function setEnd(t) { const end = newest(), lo = Math.min(end, firstAt() + span * 0.2); t = clamp(t, lo, end); tEnd = t >= end - 1000 ? null : t; }
    function moved() { hover = null; drawSoon(); want(); }
    // f > 1 shows more time; the moment `at` stays where it is on screen
    function zoomT(f, at, from) {
      const W = from ? from.W : layout && layout.W; if (!W) return;
      const s0 = W.t1 - W.t0, s1 = clamp(s0 * f, SPAN_LO, SPAN_HI), a = at == null ? W.t1 : at;
      span = s1; setEnd(a + (W.t1 - a) * (s1 / s0)); moved();
    }
    // f > 1 shows more prices; the price `at` stays where it is on screen
    function zoomP(f, at, from) {
      const L = from || layout; if (!L) return;
      const s0 = L.hi - L.lo, s1 = clamp(s0 * f, L.cur.step * 8, L.cur.mid * 0.9), k = s1 / s0, a = at == null ? (L.lo + L.hi) / 2 : at;
      yLo = a - (a - L.lo) * k; yHi = a + (L.hi - a) * k; yMode = 'own'; moved();
    }
    const ptrs = new Map(); let drag = null;
    const grab = () => { const L = layout; return L ? { W: { t0: L.W.t0, t1: L.W.t1 }, lo: L.lo, hi: L.hi, cur: L.cur, plotW: L.plotW, plotH: L.plotH } : null; };
    cv.addEventListener('pointerdown', (e) => {
      if (!layout) return;
      try { cv.setPointerCapture(e.pointerId); } catch {}
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const g = grab(), r = cv.getBoundingClientRect();
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; drag = { g, pinch: true, dx: Math.abs(a.x - b.x), dy: Math.abs(a.y - b.y), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top }; hover = null; drawSoon(); }
      else {
        drag = { g, x: e.clientX, y: e.clientY, on: false };
        // a finger's reading stays after it lifts; a second tap on the same spot, or a drag, clears it
        if (e.pointerType === 'touch' && hover && hover.x != null && Math.hypot(hover.x - (e.clientX - r.left), hover.y - (e.clientY - r.top)) < 24) { hover = null; drawSoon(); } else tell(e);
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
        else zoomP(clamp(drag.dy / Math.max(12, Math.abs(a.y - b.y)), 0.05, 20), g.lo + (1 - drag.cy / g.plotH) * (g.hi - g.lo), g);
        return;
      }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      drag.on = true; cv.classList.add('lm-drag');
      // through time; and through the prices too once the price scale has been set by hand
      span = g.W.t1 - g.W.t0; setEnd(g.W.t1 - (dx / g.plotW) * span);
      if (yMode === 'own') { const dp = (dy / g.plotH) * (g.hi - g.lo); yLo = g.lo + dp; yHi = g.hi + dp; }
      moved();
    });
    const lift = (e) => { ptrs.delete(e.pointerId); cv.classList.remove('lm-drag'); drag = null; if (ptrs.size === 1 && layout) { const [p] = [...ptrs.values()]; drag = { g: grab(), x: p.x, y: p.y, on: true }; } };
    cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', (e) => { lift(e); hover = null; drawSoon(); });   // cancelled: the finger was scrolling the page
    cv.addEventListener('pointerleave', (e) => { if (ptrs.size || e.pointerType === 'touch') return; hover = null; drawSoon(); });
    // the wheel stays the page's own, except with Ctrl or ⌘ held (a trackpad pinch arrives that way): then it is the time scale, the price scale with Shift
    cv.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !layout) return;
      e.preventDefault(); const r = cv.getBoundingClientRect(), L = layout, f = Math.exp(clamp(e.deltaY, -60, 60) / 120);
      if (e.shiftKey) zoomP(f, L.lo + (1 - (e.clientY - r.top) / L.plotH) * (L.hi - L.lo)); else zoomT(f, L.W.t0 + ((e.clientX - r.left) / L.plotW) * (L.W.t1 - L.W.t0));
    }, { passive: false });
    // the price scale and the time scale: drag to stretch, the wheel too, a double-click to fit
    function scaleDrag(el, isY) {
      let g = null, at = 0;
      el.addEventListener('pointerdown', (e) => { g = grab(); if (!g) return; at = isY ? e.clientY : e.clientX; try { el.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); });
      el.addEventListener('pointermove', (e) => { if (!g) return; const dd = (isY ? e.clientY : e.clientX) - at; if (isY) zoomP(Math.exp(dd / 140), null, g); else zoomT(Math.exp(-dd / 140), null, g); });
      const end = () => { g = null; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
      el.addEventListener('dblclick', () => { if (isY) yMode = 'fit'; else tEnd = null; moved(); });
      el.addEventListener('wheel', (e) => { if (!layout) return; e.preventDefault(); const f = Math.exp(clamp(e.deltaY, -60, 60) / 120); if (isY) zoomP(f); else zoomT(f); }, { passive: false });
    }
    scaleDrag(axY, true); scaleDrag(axX, false);
    // the two scales under the pointer: the price at that height, the date at that place
    for (const [el, isY] of [[axY, true], [axX, false]]) {
      const over = (e) => {
        if (!layout || (e.type === 'pointermove' && e.buttons)) return;
        const r = cv.getBoundingClientRect();
        hover = isY ? { x: null, y: e.clientY - r.top } : { x: clamp(e.clientX - r.left, 0, layout.plotW - 1), y: null }; drawSoon();
      };
      el.addEventListener('pointermove', over); el.addEventListener('pointerdown', over);
      el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'touch') return; hover = null; drawSoon(); });   // a finger's reading stays until the next touch
    }
    box.querySelector('.lm-bar').addEventListener('click', (e) => {
      const b = e.target.closest('.lm-range'); if (!b) return;
      if (balls && b.hasAttribute('data-balls')) { LiqBalls.setOn(!LiqBalls.isOn()); b.setAttribute('aria-pressed', String(LiqBalls.isOn())); balls.flip(); return; }
      if (b.dataset.min) { span = Number(b.dataset.min) * MIN; tEnd = null; moved(); return; }
      const L = layout, mark = view && view.mark, at = L && mark > L.lo && mark < L.hi ? mark : null;
      if (b.dataset.y === 'in') zoomP(1 / 1.6, at); else if (b.dataset.y === 'out') zoomP(1.6, at);
      else { if (b.dataset.y === 'reset') { span = SPAN_0; tEnd = null; yMode = 'fit'; } else yMode = b.dataset.y; moved(); }
    });

    function side() {
      const v = view; if (!v) return;
      const dp = box.querySelector('.lm-depth'), d = v.depth;
      dp.innerHTML = d ? ['0.5', '1', '2'].map((k) => { const o = d[k], t = o.bid + o.ask, share = t > 0 ? Math.round((o.bid / t) * 100) : null;
        return '<div class="lm-tile"><span>Within ' + k + '% of the price</span><div class="lm-split" role="img" aria-label="' + (share == null ? 'No orders read' : share + '% waiting to buy, ' + (100 - share) + '% waiting to sell') + '"><i style="width:' + (share == null ? 50 : share) + '%"></i></div><p><b class="lm-bid">' + big(o.bid) + '</b> buy · <b class="lm-ask">' + big(o.ask) + '</b> sell</p></div>'; }).join('') : '';
      const p = v.perps || {}, f = p.fundingMedianPct8h, ls = p.longShort;
      box.querySelector('.lm-perps').innerHTML =
        '<div class="lm-fact" title="' + esc((p.funding || []).map((x) => x.venue + ' ' + x.ratePct8h.toFixed(4) + '%').join(' · ') || 'No venue has reported funding yet') + '"><span>Funding, 8 h</span><b>' + (f == null ? '—' : (f > 0 ? '+' : '') + f.toFixed(4) + '%') + '</b><small>' + (f == null ? 'not read yet' : f > 0 ? 'longs pay shorts' : f < 0 ? 'shorts pay longs' : 'flat') + ' · median of ' + (p.funding || []).length + '</small></div>' +
        '<div class="lm-fact" title="' + esc((p.openInterest || []).map((x) => x.venue + ' ' + big(x.usd)).join(' · ') || 'No venue has reported open interest yet') + '"><span>Open interest</span><b>' + big(p.openInterestUsd) + '</b><small>' + (p.openInterest || []).length + ' perp venues that publish it</small></div>' +
        '<div class="lm-fact" title="' + esc(ls ? ls.what : 'OKX has not reported it yet') + '"><span>Long / short accounts</span><b>' + (ls ? ls.ratio.toFixed(2) : '—') + '</b><small>' + (ls ? 'OKX only: ' + Math.round((ls.ratio / (1 + ls.ratio)) * 100) + '% of accounts net long' : 'not read yet') + '</small></div>';
      const okN = v.venues.filter((x) => x.ok).length;
      box.querySelector('.lm-venues summary').textContent = 'Venues: ' + okN + ' of ' + v.venues.length + ' answering';
      box.querySelector('.lm-venue-list').innerHTML = v.venues.map((x) => '<span class="lm-venue' + (x.ok ? '' : ' lm-venue-off') + '" title="' + esc(x.ok ? 'Read ' + x.ageSec + ' seconds ago' : x.why || 'not read') + '">' + (x.ok ? '✓ ' : '✗ ') + esc(x.name) + (x.kind === 'perp' ? ' <i>perps</i>' : '') + '</span>').join('') +
        (v.refused || []).map((x) => '<span class="lm-venue lm-venue-off" title="' + esc(x.why) + '">✗ ' + esc(x.name) + ' <i>refuses this server</i></span>').join('');
      box.querySelector('.lm-note').textContent = v.note || '';
    }

    /* ----- reading. What is held always runs from some moment to now, one column every `every` minutes: few enough for one
       answer (720), so a longer or an earlier window is read coarser. A poll adds what is new; a view that has moved past
       what is held, or that could be finer, reads its window again ----- */
    const everyFor = (from) => Math.max(1, Math.ceil((Date.now() - from) / MIN / 700));
    async function load(fresh) {
      if (dead || document.hidden) return;
      if (busy) { if (fresh) again = true; return; }
      busy = true;
      const whole = fresh || !cols.length, mine = sym;
      let since, ev;
      if (whole) { const end = tEnd == null ? Date.now() : tEnd, from = Math.floor(end - span * 1.5); ev = everyFor(from); since = Math.max(0, from); } else { since = newest(); ev = loaded.every; }
      let j = null;
      try { const r = await fetch('/api/liquidity/book?sym=' + mine + '&since=' + since + '&every=' + ev + '&limit=720', { credentials: 'same-origin' }); j = r.ok ? await r.json() : null; } catch {}
      busy = false;
      if (dead) return;
      if (j && j.sym === sym && mine === sym) {
        const add = j.cols.map((c) => ({ at: c[0], mid: c[1], step: c[2], lo: c[3], venues: c[4], bids: unb64(c[5]), asks: unb64(c[6]), wlo: c[7], wb: c[8] ? unb64(c[8]) : null, wa: c[9] ? unb64(c[9]) : null, wn: c[10] }));
        if (whole) { cols = add; loaded = { from: since, every: ev }; } else cols = cols.concat(add.filter((c) => c.at > since)).slice(-900);
        view = j; wide = j.wide || 10; last = Date.now(); draw(); side();
        if (opt && opt.onData) opt.onData(j);
      }
      if (again) { again = false; load(true); }
    }
    function want() {
      clearTimeout(wantT);
      wantT = setTimeout(() => { const end = tEnd == null ? Date.now() : tEnd, t0 = end - span; if (t0 < loaded.from - 30e3 || everyFor(t0 - span * 0.5) < loaded.every) load(true); }, 260);
    }
    const balls = withBalls ? LiqBalls.attach({ sym: () => sym, redraw: () => drawSoon() }) : null;
    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => draw()) : null; if (ro) ro.observe(stage);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (last || 0) > 15e3) load(false); });
    load(true); timer = setInterval(() => load(false), 20e3);
    return {
      set(o) { if (o.lines) lines = o.lines; if (o.sym && o.sym !== sym) { sym = o.sym; cols = []; view = null; tEnd = null; if (yMode === 'own') yMode = 'fit'; draw(); load(true); if (balls) balls.refresh(); } else draw(); },   // another market's prices are another scale
      refresh: () => load(false),
      stop() { dead = true; if (balls) balls.stop(); clearInterval(timer); clearTimeout(wantT); clearTimeout(drawT); if (ro) ro.disconnect(); },
    };
  }
  window.LiqMap = { mount };
})();
