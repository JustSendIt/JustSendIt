/* ===== Chart patterns and signal dots, over any of this site's price charts (lib/ta.js works them out; GET /api/ta) =====
   Owner, 2026-12-09: "auto show patterns on a chart if a user wants … buy and sell signals with green and red dots on the
   chart that users can toggle on any chart. Make sure users know this is not financial advice and everything is a best
   estimate based on math", then "make it only available to verified Send Users."
   Two switches, both off until someone turns them on, remembered on this device for every chart: Patterns (the classic
   shapes, support and resistance, candlestick marks) and Signals (a green dot under a finished candle where four or more
   rules lean up, a red one over a candle where they lean down). The maths runs on the server and answers verified members
   only, so a visitor who is not one gets a line saying so and nothing is drawn.
   Nothing here says how likely a dot is to work: nobody knows. It shows the count of what followed the earlier dots on the
   same chart beside what followed every candle, and the notice under the chart stays up while a layer is on.
   ChartTA.attach({ bar, box, btnClass, query, every, redraw, fmt }) → { draw(ctx, geo), tipAt(x, y), refresh(), stop() }.
   The chart calls draw() inside its own drawing with geo = { x(tMs), y(price), left, right, top, bottom, useClose }. */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KEY = 'jsi:chart-ta';
  const UP = '#c6f000', DOWN = '#ff5d5d', FLAT = '#ffb340', LEVEL = '#38e8ff';
  const NOTE_REST = 'Patterns and dots are a best estimate from maths on this chart’s own candles, using standard technical-analysis rules. They can be wrong and often are. Entertainment only.';
  const NOTE = 'Not financial advice. ' + NOTE_REST;
  const LAYERS = [['patterns', '📐 Patterns', 'Verified members: draws chart patterns, support and resistance on this chart'], ['signals', '🚦 Signals', 'Verified members: green and red dots where four or more rules agree']];
  const STATE = { forming: 'forming', confirmed: 'confirmed', 'broke-up': 'broke upward', 'broke-down': 'broke downward' };
  const LEAN = { up: 'leans up', down: 'leans down', none: 'leans neither way' };
  const colour = (bias) => (bias === 'up' ? UP : bias === 'down' ? DOWN : FLAT);
  const pref = () => { try { const r = JSON.parse(localStorage.getItem(KEY) || 'null'); return { patterns: !!(r && r.patterns), signals: !!(r && r.signals) }; } catch { return { patterns: false, signals: false }; } };
  const save = (p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {} };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function attach(opt) {
    const bar = opt.bar, box = opt.box, fmt = opt.fmt || ((p) => String(p));
    let on = pref(), data = null, dataQ = null, gate = null, why = null, timer = null, dead = false, hits = [], asked = 0, shown = null;
    bar.innerHTML = LAYERS.map(([k, label, tip]) => '<button type="button" class="' + esc(opt.btnClass || '') + ' cta-btn" data-ta="' + k + '" aria-pressed="false" data-tip="' + esc(tip) + '">' + label + '</button>').join('');
    const any = () => on.patterns || on.signals;
    function press() { for (const b of bar.querySelectorAll('[data-ta]')) { const v = !!on[b.dataset.ta]; b.setAttribute('aria-pressed', String(v)); b.classList.toggle('is-on', v); } }

    /* ----- the words under the chart: the notice, what followed the earlier dots, the patterns found ----- */
    function recordHTML(d) {
      const r = d.record, ups = d.signals.filter((s) => s.dir === 'up').length, downs = d.signals.length - ups;
      const one = (cls, name, n, x, way, base) => '<span class="' + cls + '">● ' + name + '</span>: ' + n + ' on this chart. ' +
        (x.pct != null ? x.good + ' of ' + x.n + ' earlier ones were followed by a ' + way + ' close ' + r.horizon + ' candles later (' + x.pct + '%; any candle: ' + (base == null ? 'unknown' : base + '%') + ').' : esc(x.why || ''));
      return '<p class="cta-line">' + one('cta-up', 'Buy signals', ups, r.up, 'higher', r.base.upPct) + '</p>' +
        '<p class="cta-line">' + one('cta-down', 'Sell signals', downs, r.down, 'lower', r.base.downPct) + '</p>' +
        '<p class="cta-line cta-dim">A dot marks a finished candle where ' + d.need + ' or more rules agree. The counts are this chart’s past only: a small sample, not a forecast.</p>';
    }
    function patternsHTML(d) {
      const li = d.patterns.map((p) => '<li><b>' + esc(p.name) + '</b> · <span class="' + (p.bias === 'up' ? 'cta-up' : p.bias === 'down' ? 'cta-down' : 'cta-flat') + '">' + LEAN[p.bias] + '</span> · ' + (STATE[p.state] || esc(p.state)) + '. ' + esc(p.what) +
        (p.target != null ? ' Textbook measured move from the break: ' + esc(fmt(p.target)) + '. Not a forecast.' : '') + '</li>');
      if (!li.length) li.push('<li>No classic pattern in the candles on this chart right now.</li>');
      if (d.levels.length) li.push('<li>' + d.levels.map((l) => (l.kind === 'support' ? 'Support' : 'Resistance') + ' near ' + esc(fmt(l.p)) + ' (' + l.touches + ' swings turned there)').join(' · ') + '</li>');
      if (d.now) li.push('<li>Now: ' + (d.now.trend ? 'trend ' + d.now.trend : 'trend unknown') + (d.now.rsi == null ? '' : ' · RSI 14 at ' + d.now.rsi) + ' · read from ' + d.n + ' finished candles' + (d.source ? ' (' + esc(d.source) + ')' : '') + '</li>');
      return '<ul class="cta-list">' + li.join('') + '</ul>';
    }
    function render() {
      let h = '';
      if (gate) h = '<p class="cta-gate">🔒 ' + gate + '</p>';
      else if (any()) {
        h = '<p class="cta-note">⚠️ <b>Not financial advice.</b> ' + NOTE_REST + '</p>';
        if (!data) h += '<p class="cta-line">' + esc(why || (opt.query() ? 'Working out this chart…' : 'Waiting for this chart’s candles.')) + '</p>';
        else if (!data.ok) h += '<p class="cta-line">' + esc(data.why || 'Nothing to work out on this chart yet.') + '</p>';
        else h += (on.signals ? recordHTML(data) : '') + (on.patterns ? patternsHTML(data) : '');
      }
      if (h !== shown) { box.innerHTML = h; shown = h; }
      box.hidden = !h;
    }

    /* ----- asking the server: at a switch, at a change of chart, then once a candle (never faster than every 15 s) ----- */
    async function ask() {
      clearTimeout(timer); timer = null;
      if (dead || !any()) return;
      const q = opt.query();
      if (!q || document.hidden) { timer = setTimeout(ask, 4000); return; }
      const mine = ++asked;
      let r = null, j = null;
      try { r = await fetch('/api/ta?' + q, { credentials: 'same-origin' }); j = await r.json().catch(() => null); } catch {}
      if (dead || mine !== asked) return;
      if (r && (r.status === 401 || (r.status === 403 && j && (j.needsProof || j.readOnly)))) {
        gate = r.status === 401 ? 'Patterns and signals are for verified Send members. <a href="/profile">Sign in</a> to use them.'
          : j.needsProof ? 'Patterns and signals are for verified Send members. <a href="/profile">Verify on your dashboard</a>: a read-only wallet check.'
          : esc(j.error || 'Your account is in read-only mode.');
        on = { patterns: false, signals: false }; save(on); data = null; dataQ = null; press(); render(); opt.redraw();
        return;
      }
      if (r && r.ok && j) { data = j; dataQ = q; why = null; }
      else why = r && r.status === 429 ? 'Asked too often. Trying again shortly.' : 'The analysis could not be read just now. Trying again.';
      render(); opt.redraw();
      timer = setTimeout(ask, clamp(opt.every ? opt.every() : 60e3, 15e3, 300e3));
    }
    function refresh() { if (dataQ !== opt.query()) { data = null; dataQ = null; } render(); if (any()) ask(); }

    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ta]'); if (!b) return;
      on[b.dataset.ta] = !on[b.dataset.ta]; gate = null; save(on); press();
      if (!any()) { clearTimeout(timer); timer = null; asked++; }
      render(); opt.redraw();
      if (on[b.dataset.ta] && !data) ask();
    });

    /* ----- drawing: called by the chart inside its own draw, in the chart's own pixels ----- */
    function label(ctx, text, x, y, col, g) {
      ctx.font = '700 11px Rubik, system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      const w = ctx.measureText(text).width + 10; x = clamp(x, g.left + 2, g.right - w - 2); y = clamp(y, g.top + 9, g.bottom - 9);
      ctx.fillStyle = 'rgba(2,3,1,0.82)'; ctx.fillRect(x, y - 8, w, 16); ctx.fillStyle = col; ctx.fillText(text, x + 5, y + 0.5);
      return { x: x + w / 2, y, w };
    }
    function draw(ctx, g) {
      hits = [];
      if (!data || !data.ok || !any() || dataQ !== opt.query()) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(g.left, g.top, g.right - g.left, g.bottom - g.top); ctx.clip();
      if (on.patterns) {
        for (const l of data.levels) {
          const y = g.y(l.p); if (!(y > g.top + 2 && y < g.bottom - 2)) continue;
          ctx.setLineDash([6, 5]); ctx.strokeStyle = LEVEL; ctx.globalAlpha = 0.55; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(g.left, y + 0.5); ctx.lineTo(g.right, y + 0.5); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
          label(ctx, (l.kind === 'support' ? 'support' : 'resistance') + ' · ' + l.touches, g.left + 4, y - 10, LEVEL, g);
        }
        for (const p of data.patterns) {
          const col = colour(p.bias);
          ctx.strokeStyle = col; ctx.lineJoin = 'round';
          if (p.path) {
            ctx.lineWidth = 1.5; ctx.globalAlpha = 0.85; ctx.beginPath(); p.path.forEach(([t, v], i) => { if (i) ctx.lineTo(g.x(t), g.y(v)); else ctx.moveTo(g.x(t), g.y(v)); }); ctx.stroke(); ctx.globalAlpha = 1;
            ctx.fillStyle = col; for (const [t, v] of p.path) { ctx.beginPath(); ctx.arc(g.x(t), g.y(v), 3, 0, Math.PI * 2); ctx.fill(); }
          }
          ctx.lineWidth = 1.5; if (p.path) ctx.setLineDash([4, 4]);
          for (const [a, b] of p.lines) { ctx.beginPath(); ctx.moveTo(g.x(a[0]), g.y(a[1])); ctx.lineTo(g.x(b[0]), g.y(b[1])); ctx.stroke(); }
          ctx.setLineDash([]);
          // the name sits at the top of the shape's newest end, and answers a pointer with what the shape is
          const ends = p.lines.map((l) => l[1]).concat(p.path ? [p.path[p.path.length - 1]] : []), top = ends.reduce((m, e) => (g.y(e[1]) < g.y(m[1]) ? e : m), ends[0]);
          const lb = label(ctx, p.name + (p.state === 'forming' ? '' : ' ✓'), g.x(top[0]) - 90, g.y(top[1]) - 14, col, g);
          hits.push({ x: lb.x, y: lb.y, r: Math.max(14, lb.w / 2), html: '<b>' + esc(p.name) + '</b> · ' + LEAN[p.bias] + ' · ' + (STATE[p.state] || esc(p.state)) + '<br>' + esc(p.what) + '<br><i>A best estimate from maths. Not advice.</i>' });
        }
        for (const m of data.marks) {
          const x = g.x(m.t), up = m.dir === 'up', y = g.y(g.useClose ? m.close : m.p) + (up ? 8 : -8); if (x < g.left || x > g.right) continue;
          ctx.strokeStyle = up ? UP : DOWN; ctx.lineWidth = 1.5; ctx.beginPath();
          if (up) { ctx.moveTo(x, y - 4); ctx.lineTo(x + 4, y + 3); ctx.lineTo(x - 4, y + 3); } else { ctx.moveTo(x, y + 4); ctx.lineTo(x + 4, y - 3); ctx.lineTo(x - 4, y - 3); }
          ctx.closePath(); ctx.stroke();
          hits.push({ x, y, r: 8, html: '<b>' + esc(m.name) + '</b> candle · ' + LEAN[m.dir] + '<br><i>A candlestick pattern. Not advice.</i>' });
        }
      }
      if (on.signals) for (const s of data.signals) {
        const x = g.x(s.t); if (x < g.left - 8 || x > g.right + 8) continue;
        const up = s.dir === 'up', y = clamp(g.y(g.useClose ? s.close : s.p) + (up ? 18 : -18), g.top + 8, g.bottom - 8), r = s.n >= 5 ? 6 : 4.5, col = up ? UP : DOWN;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(2,3,1,0.9)'; ctx.stroke();
        if (s.n >= 6) { ctx.beginPath(); ctx.arc(x, y, r + 3, 0, Math.PI * 2); ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.stroke(); }
        hits.push({ x, y, r: 11, html: '<b class="' + (up ? 'cta-up' : 'cta-down') + '">' + (up ? 'Buy signal' : 'Sell signal') + '</b> · ' + s.n + ' rules agree<br>' + s.rules.map((x) => '• ' + esc(x)).join('<br>') + '<br><i>' +
          (s.after == null ? 'Too new to count: fewer than ' + data.horizon + ' candles after it.' : data.horizon + ' candles later the close was ' + (s.after >= 0 ? '+' : '') + s.after + '%.') + ' A best estimate from maths. Not advice.</i>' });
      }
      ctx.restore();
    }
    // the mark, dot or pattern name under the pointer, as the words for the chart's own hover card
    function tipAt(x, y) { let best = null, bd = Infinity; for (const h of hits) { const d = Math.hypot(h.x - x, h.y - y); if (d <= h.r && d < bd) { bd = d; best = h; } } return best; }
    function stop() { dead = true; clearTimeout(timer); timer = null; asked++; }

    press(); render();
    if (any()) ask();
    return { draw, tipAt, refresh, stop, on: () => ({ patterns: on.patterns, signals: on.signals }) };
  }

  window.ChartTA = { attach, NOTE };
})();
