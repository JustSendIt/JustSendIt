/* ===== The Liquidity Map: a heat map of resting buy and sell orders (lib/liquidity.js serves /api/liquidity/…) =====
   Time runs across, price runs up. Green is dollars waiting to buy (bids), red is dollars waiting to sell (asks),
   brighter where more is resting. The white line is the price. One column a minute while someone is watching.
   LiqMap.mount(box, { sym, lines }) draws one; .set({ sym, lines }) changes it; .stop() ends its polling. */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const big = (n) => n == null || !Number.isFinite(n) ? '—' : '$' + (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : n.toFixed(0));
  const px = (n) => n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: n < 1000 ? 2 : 0, maximumFractionDigits: n < 1000 ? 2 : 0 });
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dec = (b) => Math.pow(10, b / 30) - 1;
  const unb64 = (s) => { const bin = atob(s), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; };
  const RANGES = [['1h', 60], ['4h', 240], ['12h', 720]];
  const INK = [12, 14, 9], BID = [198, 240, 0], ASK = [255, 93, 93];
  const AXIS = 74, PROFILE = 54;   // the price labels, and the "resting now" bars beside them

  function mount(box, opt) {
    let sym = (opt && opt.sym) || 'BTC', lines = (opt && opt.lines) || [], range = 240, cols = [], view = null, last = null, timer = null, dead = false, hover = null, layout = null;
    box.classList.add('lm');
    box.innerHTML =
      '<div class="lm-bar"><div class="lm-ranges" role="group" aria-label="Time shown">' + RANGES.map(([n, m]) => '<button type="button" class="lm-range" data-min="' + m + '" aria-pressed="' + (m === range) + '" data-tip="Shows the last ' + n.replace('h', ' hours').replace('1 hours', 'hour') + ' of resting orders">' + n + '</button>').join('') + '</div>' +
      '<p class="lm-legend"><span class="lm-key lm-key-bid"></span>Waiting to buy <span class="lm-key lm-key-ask"></span>Waiting to sell <span class="lm-key lm-key-px"></span>Price</p></div>' +
      '<div class="lm-stage"><canvas class="lm-canvas" role="img" aria-label="Heat map of resting buy and sell orders by price over time"></canvas><div class="lm-tip" hidden></div><p class="lm-empty" hidden></p></div>' +
      '<div class="lm-depth" aria-live="polite"></div><div class="lm-perps"></div>' +
      '<details class="lm-venues"><summary data-tip="Lists every venue read, and the ones that refuse">Venues</summary><div class="lm-venue-list"></div></details>' +
      '<p class="lm-note"></p>';
    const cv = box.querySelector('canvas'), ctx = cv.getContext('2d'), tip = box.querySelector('.lm-tip'), empty = box.querySelector('.lm-empty'), stage = box.querySelector('.lm-stage');
    const off = document.createElement('canvas');

    function shown() { if (!cols.length) return []; const end = cols[cols.length - 1].at, from = end - range * 60e3; return cols.filter((c) => c.at >= from); }
    function draw() {
      const w = Math.max(280, Math.floor(stage.clientWidth)), h = Math.max(260, Math.floor(stage.clientHeight)), dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      const cs = shown(); layout = null;
      empty.hidden = cs.length > 0;
      if (!cs.length) { empty.textContent = view && !view.collecting ? 'The collectors are off on this server, so there is nothing to draw.' : 'Reading the order books. The first column takes about a minute.'; return; }
      // the price band: every price the line touched in the window, with room above and below
      let lo = Infinity, hi = -Infinity; for (const c of cs) { if (c.mid < lo) lo = c.mid; if (c.mid > hi) hi = c.mid; }
      for (const l of lines) if (l.price > 0 && l.price > lo * 0.9 && l.price < hi * 1.1) { if (l.price < lo) lo = l.price; if (l.price > hi) hi = l.price; }
      const cur = cs[cs.length - 1], pad = Math.max(cur.mid * 0.006, (hi - lo) * 0.25); lo -= pad; hi += pad;
      const vstep = cur.step, rows = Math.max(40, Math.min(900, Math.round((hi - lo) / vstep))), plotW = w - AXIS - PROFILE, n = cs.length;
      // brightness: against the strongest levels on screen, so a quiet market still shows its shape
      const hist = new Uint32Array(256); let cells = 0;
      const idx = (c, i) => Math.round(((c.lo + i + 0.5) * c.step - lo) / vstep);
      for (const c of cs) for (let i = 0; i < c.bids.length; i++) { const r = idx(c, i); if (r < 0 || r >= rows) continue; if (c.bids[i]) { hist[c.bids[i]]++; cells++; } if (c.asks[i]) { hist[c.asks[i]]++; cells++; } }
      let top = 255, floor = 0, acc = 0; for (let b = 255; b > 0; b--) { acc += hist[b]; if (acc >= cells * 0.01) { top = b; break; } }
      acc = 0; for (let b = 1; b < 256; b++) { acc += hist[b]; if (acc >= cells * 0.35) { floor = b; break; } }
      if (top <= floor) top = floor + 1;
      off.width = n; off.height = rows;
      const octx = off.getContext('2d'), img = octx.createImageData(n, rows), d = img.data;
      for (let p = 0; p < d.length; p += 4) { d[p] = INK[0]; d[p + 1] = INK[1]; d[p + 2] = INK[2]; d[p + 3] = 255; }
      const glow = (b) => { const a = (b - floor) / (top - floor); return a <= 0 ? 0 : a >= 1 ? 1 : a * a; };
      cs.forEach((c, x) => {
        const span = Math.max(1, Math.round(c.step / vstep));
        for (let i = 0; i < c.bids.length; i++) {
          const a = glow(c.bids[i]), s = glow(c.asks[i]); if (!a && !s) continue;
          const r0 = idx(c, i);
          for (let k = 0; k < span; k++) {
            const r = r0 + k - (span >> 1); if (r < 0 || r >= rows) continue;
            const p = ((rows - 1 - r) * n + x) * 4;
            for (let ch = 0; ch < 3; ch++) d[p + ch] = Math.min(255, Math.round(INK[ch] + a * (BID[ch] - INK[ch]) + s * (ASK[ch] - INK[ch])));
          }
        }
      });
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(off, 0, 0, n, rows, 0, 0, plotW, h);
      const y = (price) => h - ((price - lo) / (hi - lo)) * h, x = (i) => ((i + 0.5) / n) * plotW;
      // the price
      ctx.lineWidth = 2; ctx.strokeStyle = '#f2f6ec'; ctx.lineJoin = 'round'; ctx.beginPath();
      cs.forEach((c, i) => { if (i) ctx.lineTo(x(i), y(c.mid)); else ctx.moveTo(x(i), y(c.mid)); }); ctx.stroke();
      // resting now: the newest column as bars
      ctx.fillStyle = 'rgba(2,3,1,0.72)'; ctx.fillRect(plotW, 0, PROFILE + AXIS, h);
      let most = 1; const bidU = Array.from(cur.bids, dec), askU = Array.from(cur.asks, dec);
      for (let i = 0; i < bidU.length; i++) most = Math.max(most, bidU[i], askU[i]);
      const barH = Math.max(1, (cur.step / (hi - lo)) * h);
      for (let i = 0; i < bidU.length; i++) {
        const yy = y((cur.lo + i + 1) * cur.step); if (yy < -barH || yy > h) continue;
        if (bidU[i]) { ctx.fillStyle = 'rgba(198,240,0,0.85)'; ctx.fillRect(plotW, yy, Math.max(1, (bidU[i] / most) * PROFILE), barH); }
        if (askU[i]) { ctx.fillStyle = 'rgba(255,93,93,0.85)'; ctx.fillRect(plotW, yy, Math.max(1, (askU[i] / most) * PROFILE), barH); }
      }
      // the price axis
      ctx.font = '600 12px Rubik, system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
      const want = (hi - lo) / 6, mag = Math.pow(10, Math.floor(Math.log10(want))), tick = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((t) => t >= want) || want;
      for (let p = Math.ceil(lo / tick) * tick; p < hi; p += tick) { const yy = y(p); if (yy < 10 || yy > h - 10) continue; ctx.fillStyle = 'rgba(242,246,236,0.10)'; ctx.fillRect(0, yy, plotW, 1); ctx.fillStyle = '#b6beac'; ctx.fillText(px(p), w - 6, yy); }
      // lines a caller asks for (a position's entry, its liquidation price, its triggers)
      for (const l of lines) { if (!(l.price > lo && l.price < hi)) continue; const yy = y(l.price); ctx.setLineDash([6, 5]); ctx.strokeStyle = l.color || '#ffb340'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(plotW, yy); ctx.stroke(); ctx.setLineDash([]); ctx.textAlign = 'left'; ctx.fillStyle = l.color || '#ffb340'; ctx.fillText(l.label || '', 6, yy - 9); ctx.textAlign = 'right'; }
      // the price now
      const mark = view && view.mark ? view.mark : cur.mid, ym = Math.max(9, Math.min(h - 9, y(mark)));
      ctx.fillStyle = '#c6f000'; ctx.fillRect(plotW + PROFILE, ym - 10, AXIS, 20); ctx.fillStyle = '#020301'; ctx.font = '800 12px Rubik, system-ui, sans-serif'; ctx.fillText(px(mark), w - 6, ym);
      // the time axis
      ctx.font = '600 11px Rubik, system-ui, sans-serif'; ctx.fillStyle = '#949c8a'; ctx.textAlign = 'center';
      for (let k = 1; k < 5; k++) { const i = Math.round((n - 1) * k / 5); ctx.fillText(clock(cs[i].at), x(i), h - 9); }
      if (hover && hover.x < plotW) { ctx.fillStyle = 'rgba(242,246,236,0.35)'; ctx.fillRect(hover.x, 0, 1, h); ctx.fillRect(0, hover.y, plotW, 1); }
      layout = { cs, lo, hi, h, plotW, n };
    }
    function tell(e) {
      if (!layout) return;
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      if (mx < 0 || mx > layout.plotW || my < 0 || my > layout.h) { hover = null; tip.hidden = true; draw(); return; }
      hover = { x: mx, y: my };
      const c = layout.cs[Math.max(0, Math.min(layout.n - 1, Math.floor((mx / layout.plotW) * layout.n)))], price = layout.lo + (1 - my / layout.h) * (layout.hi - layout.lo), i = Math.floor(price / c.step) - c.lo;
      const b = i >= 0 && i < c.bids.length ? dec(c.bids[i]) : 0, a = i >= 0 && i < c.asks.length ? dec(c.asks[i]) : 0;
      tip.innerHTML = '<b>' + px(price) + '</b> · ' + esc(clock(c.at)) + '<br><span class="lm-bid">Buy ' + big(b) + '</span> · <span class="lm-ask">Sell ' + big(a) + '</span><br><i>' + c.venues + ' venues · price ' + px(c.mid) + '</i>';
      tip.hidden = false; tip.style.left = Math.min(layout.plotW - 170, Math.max(4, mx + 12)) + 'px'; tip.style.top = Math.max(4, Math.min(layout.h - 70, my - 60)) + 'px';
      draw();
    }
    cv.addEventListener('pointermove', tell); cv.addEventListener('pointerdown', tell);
    cv.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; draw(); });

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
    async function load(fresh) {
      if (dead || document.hidden) return;
      const since = !fresh && cols.length ? cols[cols.length - 1].at : 0;
      let j = null;
      try { const r = await fetch('/api/liquidity/book?sym=' + sym + (since ? '&since=' + since : '') + '&limit=' + Math.max(240, range), { credentials: 'same-origin' }); j = r.ok ? await r.json() : null; } catch {}
      if (dead || !j || j.sym !== sym) return;
      const add = j.cols.map((c) => ({ at: c[0], mid: c[1], step: c[2], lo: c[3], venues: c[4], bids: unb64(c[5]), asks: unb64(c[6]) }));
      cols = (since ? cols.concat(add.filter((c) => c.at > since)) : add).slice(-720);
      view = j; last = Date.now(); draw(); side();
      if (opt && opt.onData) opt.onData(j);
    }
    box.querySelector('.lm-ranges').addEventListener('click', (e) => {
      const b = e.target.closest('.lm-range'); if (!b) return;
      range = Number(b.dataset.min); for (const x of box.querySelectorAll('.lm-range')) x.setAttribute('aria-pressed', String(x === b));
      if (cols.length < range && cols.length < 720) load(true); else draw();
    });
    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => draw()) : null; if (ro) ro.observe(stage);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (last || 0) > 15e3) load(false); });
    load(true); timer = setInterval(() => load(false), 20e3);
    return {
      set(o) { if (o.lines) lines = o.lines; if (o.sym && o.sym !== sym) { sym = o.sym; cols = []; view = null; draw(); load(true); } else draw(); },
      refresh: () => load(false),
      stop() { dead = true; clearInterval(timer); if (ro) ro.disconnect(); },
    };
  }
  window.LiqMap = { mount };
})();
