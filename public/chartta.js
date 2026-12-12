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
   Lines (owner, 2026-12-09: "allow users to draw lines and change the color of them through a simple edit feature when the
   line is being made or selected, and allow users to easily delete the lines as well"): a third switch, ✏️ Draw, for
   everyone. Tap two points on the chart, or press and drag. While a line is being made or is selected, a small bar under the
   switches offers six colours, Delete line and Delete all; a selected line's ends can be dragged, and Delete or Backspace
   removes it. Freehand (owner, 2026-12-11: "allow the user to free hand draw on the chart and easily delete the lines they
   draw as well and be able to change the color easily"): Draw opens on it. Drag to draw, as many strokes as you like; tap one
   to recolour or delete it; Undo takes back the last change, an erase included; the Eraser rubs out whatever it is dragged over; Line is the
   tool above. Lines and strokes are kept on this device only (localStorage jsi:chart-lines, by market), in time and price, so they stay
   where they were put when the candle width changes. Nothing about them is sent anywhere.
   ChartTA.attach({ bar, box, btnClass, canvas, query, linesKey, every, redraw, quiet, fmt }) → { draw(ctx, geo), tipAt(x, y), refresh(), stop() }.
   The chart calls draw() inside its own drawing with geo = { x(tMs), y(price), left, right, top, bottom, useClose } and,
   for the lines, lx(tMs) (time to pixels with no candle offset), tAt(x) and pAt(y) (pixels back to time and price); fs is the
   chart's text size, and span(x0, x1) says where the price runs between two pixels, so a label can keep off the candles. */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KEY = 'jsi:chart-ta';
  const UP = '#c6f000', DOWN = '#ff5d5d', FLAT = '#ffb340', LEVEL = '#38e8ff', HEART = '#f2f6ec';
  const NOTE_REST = 'Patterns and dots are a best estimate from maths on this chart’s own candles, using standard technical-analysis rules. They can be wrong and often are. Entertainment only.';
  const NOTE = 'Not financial advice. ' + NOTE_REST;
  /* A signal dot's radius, by the move predicted for it (owner, 2026-12-11: "make it scale in size based on how big the
     predicted move is"): its AREA grows with the move, the same on every chart, so twice the move is twice the dot. Between 4
     (still seen) and 14 pixels (the candles still show): 0.25% is 4, 1% is 8, 3% and over is 14. */
  const dotSize = (m) => (m && m.pct > 0 ? Math.min(14, Math.max(4, 8 * Math.sqrt(m.pct))) : 6.5);
  const LAYERS = [['patterns', '📐 Patterns', 'Verified members: draws chart patterns, support and resistance on this chart'], ['signals', '🚦 Signals', 'Verified members: green and red dots sized by their predicted move, 0.25% or more']];
  const STATE = { forming: 'forming', confirmed: 'confirmed', 'broke-up': 'broke upward', 'broke-down': 'broke downward' };
  // green is bullish, red is bearish, gold is neither: said in words and with an arrow too, so the colour is never the only sign
  const LEAN = { up: 'bullish (leans up)', down: 'bearish (leans down)', none: 'neutral (leans neither way)' };
  const ARROW = { up: '▲ ', down: '▼ ', none: '◆ ' };
  const colour = (bias) => (bias === 'up' ? UP : bias === 'down' ? DOWN : FLAT);
  const ALERT_TIP = 'For verified members: a line in your bell when a new signal dot lands on this chart';
  const SOON_TIP = 'Coming soon: signals are in testing and open after 30 days of accurate live record';
  /* Who is shown the signals (lib/predict.js): 'open', 'admin' (in testing: the admin alone) or 'soon'. The Quantum lean
     is open to everyone (public/fastchart.js has its switch). Asked once a page. Until the answer, and whenever it cannot
     be read, it is 'soon': nothing is offered here that the server would refuse. */
  let ACCESS = null;
  const SOON = { lean: 'soon', signals: 'soon' };
  const access = () => ACCESS || (ACCESS = fetch('/api/predict/state', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((j) => (j && typeof j.signals === 'string' && typeof j.lean === 'string' ? j : SOON)).catch(() => SOON));
  const pref = () => { try { const r = JSON.parse(localStorage.getItem(KEY) || 'null'); return { patterns: !!(r && r.patterns), signals: !!(r && r.signals) }; } catch { return { patterns: false, signals: false }; } };
  const save = (p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {} };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  /* Zoomed out, the shapes worth seeing are bigger (owner, 2026-12-09: "if a user zooms out re-adjust the patterns to show
     all the patterns on the bigger view"). A chart usually shows about WIDE_AT candles. Showing about twice that, the
     server is asked to read the patterns on blocks of two candles as well; about three times, on blocks of three; and so
     on (lib/ta.js widePatterns). The chart says how wide a candle is (opt.width); one that cannot is never asked wide. */
  const wideFor = (candles) => clamp(Math.floor(candles / WIDE_AT + 0.25), 1, WIDE_MAX);
  const WIDE_AT = 120, WIDE_MAX = 12;

  /* ----- the visitor's own lines: on this device only ----- */
  const LKEY = 'jsi:chart-lines', MAX_LINES = 100, MAX_CHARTS = 60, MAX_PTS = 160, MAX_KEPT = 24000;   // lines a chart, charts, points a stroke, points in all
  const COLOURS = [['#c6f000', 'Lime green'], ['#ff5d5d', 'Red'], ['#38e8ff', 'Cyan'], ['#ffb340', 'Gold'], ['#c9a6ff', 'Violet'], ['#f2f6ec', 'White']];
  const TOOLS = [['free', '〰️ Freehand', 'Draws freehand: drag on the chart'], ['line', '📏 Line', 'Draws a straight line between two points'], ['erase', '🧽 Eraser', 'Rubs out any drawing you tap or drag over']];
  // what was kept is read as data: anything that is not a line or a freehand stroke is dropped, a colour that is not one of the six becomes the first
  function cleanLines(a) {
    const ok = (p) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
    const col = (l) => (Number.isInteger(l.c) && COLOURS[l.c] ? l.c : 0), pts = (l) => (Array.isArray(l.p) ? l.p.filter(ok).slice(0, MAX_PTS) : []);
    return (Array.isArray(a) ? a : []).filter((l) => l && ((ok(l.a) && ok(l.b)) || pts(l).length > 1)).slice(-MAX_LINES)
      .map((l) => (ok(l.a) && ok(l.b) ? { a: [l.a[0], l.a[1]], b: [l.b[0], l.b[1]], c: col(l) } : { p: pts(l).map((q) => [q[0], q[1]]), c: col(l) }));
  }
  function loadLines() {
    const out = { color: 0, tool: 'free', charts: {} };
    try {
      const r = JSON.parse(localStorage.getItem(LKEY) || 'null');
      if (r && typeof r === 'object') {
        if (Number.isInteger(r.color) && COLOURS[r.color]) out.color = r.color;
        if (r.tool === 'line') out.tool = 'line';
        for (const k of Object.keys(r.charts || {}).slice(-MAX_CHARTS)) { const arr = cleanLines(r.charts[k]); if (arr.length) out.charts[k] = arr; }
      }
    } catch {}
    return out;
  }
  function saveLines(s, keep) {
    try {
      for (const k of Object.keys(s.charts)) if (!s.charts[k].length) delete s.charts[k];
      const ks = Object.keys(s.charts); for (const k of ks.slice(0, Math.max(0, ks.length - MAX_CHARTS))) delete s.charts[k];
      // freehand strokes are many points: past a fair share of the device's storage the oldest charts' drawings go first, never the one in hand
      const kept = () => Object.keys(s.charts).reduce((n, k) => n + s.charts[k].reduce((m, l) => m + (l.p ? l.p.length : 2), 0), 0);
      for (const k of Object.keys(s.charts)) { if (kept() <= MAX_KEPT) break; if (k !== keep && Object.keys(s.charts).length > 1) delete s.charts[k]; }
      localStorage.setItem(LKEY, JSON.stringify(s));
    } catch {}
  }
  // how far a point is from the line between two others
  function segDist(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, d2 = dx * dx + dy * dy, t = d2 ? clamp(((px - ax) * dx + (py - ay) * dy) / d2, 0, 1) : 0; return Math.hypot(px - (ax + t * dx), py - (ay + t * dy)); }
  /* A freehand stroke, thinned to the points that make its shape (Ramer-Douglas-Peucker): [[x, y, …], …] in pixels in, the
     same rows out, fewer. Every point left out lies within a pixel or so of the line that stays. Never more than MAX_PTS. */
  function thin(pts) {
    const run = (tol) => {
      const keep = new Set([0, pts.length - 1]), todo = [[0, pts.length - 1]];
      while (todo.length) {
        const [i, j] = todo.pop(), A = pts[i], B = pts[j]; let far = 0, at = -1;
        for (let k = i + 1; k < j; k++) { const d = segDist(pts[k][0], pts[k][1], A[0], A[1], B[0], B[1]); if (d > far) { far = d; at = k; } }
        if (at > 0 && far > tol) { keep.add(at); todo.push([i, at], [at, j]); }
      }
      return [...keep].sort((a, b) => a - b).map((k) => pts[k]);
    };
    if (pts.length < 3) return pts.slice();
    let tol = 0.8, out = run(tol);
    while (out.length > MAX_PTS) { tol *= 1.5; out = run(tol); }
    return out;
  }
  let STORE = null;   // one copy for every chart on the page

  /* Words keep off the candles (owner, 2026-12-09: "make sure no words from pattern are right over the current candles on a
     chart"). A label w wide and 2·hh tall is wanted with its left edge at x and its middle at y. g.span(x0, x1) is the chart's
     own answer to "where does the price run between these two pixels": [top, bottom] in pixels, or null for nowhere. A
     pattern's name moves above the price under it, or below when there is no room above, and steps to the left (away from
     the newest candles) until one of the two fits, then to the right. A level's label stays on its line and steps along it
     instead, inside the older half of the chart; with no room along it, it sits just above or below, as near its line as
     is clear of the candles and of every label.
     No words are ever drawn on a candle (owner, 2026-12-11: "no text should cover the view of any candles on the chart"):
     with no clear place anywhere the answer carries `off: true` and the caller draws nothing. The name is still in the
     list under the chart.
     `taken` is the labels already drawn ({ x, y, w, hh } each): a label keeps off those the same way, so no two overlap. */
  /* A label wider than the chart it is on (a long pattern name on a phone) is shortened to fit and ends in "…": the chart's
     edge never cuts a word in half. The full name is in the list under the chart and answers a tap or a pointer. */
  function fitText(ctx, text, room) {
    if (!(ctx.measureText(text).width > room)) return text;
    let t = text; while (t.length > 3 && ctx.measureText(t + '…').width > room) t = t.slice(0, -1);
    return t.replace(/[\s·✓]+$/, '') + '…';
  }
  function placeLabel(x, y, w, hh, g, along, taken) {
    const lo = g.left + 2, hi = g.right - w - 2, top = g.top + hh + 1, bot = g.bottom - hh - 1;
    x = clamp(x, lo, Math.max(lo, hi)); y = clamp(y, top, Math.max(top, bot));
    if (!g.span) return { x, y };
    const onPrice = (xx, yy) => { const b = g.span(xx - 3, xx + w + 3); return b && yy + hh + 3 > b[0] && yy - hh - 3 < b[1] ? b : null; };
    const onLabel = (xx, yy) => { for (const r of taken || []) if (xx < r.x + r.w + 4 && xx + w + 4 > r.x && yy + hh + 3 > r.y - r.hh && yy - hh - 3 < r.y + r.hh) return [r.y - r.hh, r.y + r.hh]; return null; };
    const under = (xx, yy) => onPrice(xx, yy) || onLabel(xx, yy);
    // at this x: where it was wanted, else over or under whatever is there, wherever that spot is itself clear (of the candles and of every label already there)
    const fitAt = (xx) => {
      const b = under(xx, y); if (!b) return y;
      const tried = [b];
      for (let n = 0; n < 4; n++) {
        const lo2 = Math.min(...tried.map((t) => t[0])) - hh - 4, hi2 = Math.max(...tried.map((t) => t[1])) + hh + 4;
        const a1 = lo2 >= top ? under(xx, lo2) : true, a2 = hi2 <= bot ? under(xx, hi2) : true;
        if (!a1) return lo2; if (!a2) return hi2;
        if (a1 !== true) tried.push(a1); if (a2 !== true) tried.push(a2); if (a1 === true && a2 === true) break;
      }
      return null;
    };
    let xx = x;
    for (let k = 0; k < 10; k++) {
      xx = clamp(along ? x + k * (w + 8) : x - k * w * 0.6, lo, Math.max(lo, hi));
      if (along && k && xx + w > g.left + (g.right - g.left) * 0.55) break;
      if (along) { if (!under(xx, y)) return { x: xx, y }; continue; }
      const spot = fitAt(xx);
      if (spot != null) return { x: xx, y: spot };
      if (xx <= lo) break;
    }
    if (!along) {
      // no room to the left: the same steps to the right, before giving up
      for (let k = 1; k < 10; k++) { const xr = clamp(x + k * w * 0.6, lo, Math.max(lo, hi)), spot = fitAt(xr); if (spot != null) return { x: xr, y: spot }; if (xr >= hi) break; }
      return { x: xx, y: top, off: true };   // candles wherever it could go: no words are drawn
    }
    /* A level with no room along its line (candles all along it, or zoomed out with several levels a few pixels apart):
       just above or below, as near its own line as is clear of the candles and of the labels there. */
    for (let n = 0; n <= 14; n++) {
      const c = (n ? [y - n * (hh + 2), y + n * (hh + 2)] : [y]).filter((yy) => yy >= top && yy <= bot && !onLabel(x, yy) && !onPrice(x, yy));
      if (c.length) return { x, y: c[0] };
    }
    return { x, y, off: true };
  }

  function attach(opt) {
    const bar = opt.bar, box = opt.box, fmt = opt.fmt || ((p) => String(p));
    let sigMode = 'soon';   // until the server says who this is
    let on = pref(), data = null, dataQ = null, gate = null, why = null, timer = null, dead = false, hits = [], placed = [], asked = 0, shown = null, wide = 1, wideT = null;
    bar.innerHTML = LAYERS.map(([k, label, tip]) => '<button type="button" class="' + esc(opt.btnClass || '') + ' cta-btn" data-ta="' + k + '" aria-pressed="false" data-tip="' + esc(tip) + '">' + label + '</button>').join('') +
      '<button type="button" class="' + esc(opt.btnClass || '') + ' cta-btn" data-draw aria-pressed="false" data-tip="Draws on the chart, freehand or straight. Tap a drawing to recolour or delete it">✏️ Draw</button>' +
      '<button type="button" class="' + esc(opt.btnClass || '') + ' cta-btn" data-alert aria-pressed="false" aria-expanded="false" data-tip="' + ALERT_TIP + '">🔔 Alerts</button>';
    on.signals = false;   // off until the server says this visitor may see them; their own choice stays saved for then
    const any = () => on.patterns || on.signals;
    function press() { for (const b of bar.querySelectorAll('[data-ta]')) { const v = !!on[b.dataset.ta]; b.setAttribute('aria-pressed', String(v)); b.classList.toggle('is-on', v); } }

    /* ----- the visitor's own lines: drawn with ✏️ Draw, recoloured and deleted from the bar under the switches ----- */
    const cvs = opt.canvas || null, edit = document.createElement('div');
    edit.className = 'cta-edit'; edit.hidden = true; edit.setAttribute('role', 'group'); edit.setAttribute('aria-label', 'Drawing tools, colour and delete');
    // right under the plot, so the colours and Delete are next to the hand that draws
    ((cvs && cvs.parentElement) || bar).insertAdjacentElement('afterend', edit);
    if (!STORE) STORE = loadLines();
    let geo = null, drawing = false, pend = null, sel = null, grab = null, held = false, sure = 0, lastKey = null, tool = STORE.tool, rub = null, pid = null, past = [];
    const lkey = () => (opt.linesKey ? opt.linesKey() : null);
    const lines = () => { const k = lkey(); return (k && STORE.charts[k]) || []; };
    const ptsPx = (p) => { const lx = geo.lx || geo.x; return p.map((q) => [lx(q[0]), geo.y(q[1])]); };
    const toPx = (l) => { const lx = geo.lx || geo.x; return [lx(l.a[0]), geo.y(l.a[1]), lx(l.b[0]), geo.y(l.b[1])]; };
    const persist = () => saveLines(STORE, lkey());
    // how far a point on the chart is from a line or a stroke, and the drawing it is on (the nearest within `reach` pixels; -1 for none)
    function offBy(l, x, y) {
      if (!l.p) { const p = toPx(l); return segDist(x, y, p[0], p[1], p[2], p[3]); }
      const q = ptsPx(l.p); let d = Infinity;
      for (let i = 1; i < q.length; i++) d = Math.min(d, segDist(x, y, q[i - 1][0], q[i - 1][1], q[i][0], q[i][1]));
      return d;
    }
    function hitAt(x, y, reach) { let hit = -1, best = reach; lines().forEach((l, i) => { const d = offBy(l, x, y); if (d <= best) { best = d; hit = i; } }); return hit; }
    // Undo: the chart's drawings as they were before each of the last 20 changes of this visit
    const snap = () => { past.push(lines().map((l) => ({ ...l }))); if (past.length > 20) past.shift(); };
    function undo() { const k = lkey(), was = past.pop(); if (!k || !was) return; STORE.charts[k] = was; sel = null; grab = null; pend = null; persist(); mode(); }
    function add(l) { const k = lkey(); if (!k) return; snap(); const arr = STORE.charts[k] || (STORE.charts[k] = []); if (arr.length >= MAX_LINES) arr.shift(); arr.push(l); persist(); return arr.length - 1; }
    function editBar() {
      const L = lines(), s = sel != null ? L[sel] : null, show = drawing || !!s;
      edit.hidden = !show; if (!show) { edit.innerHTML = ''; return; }
      const cur = s ? s.c : STORE.color, cls = esc(opt.btnClass || '') + ' cta-btn', word = s && s.p ? 'drawing' : 'line', rubbing = drawing && !s && tool === 'erase';
      const hint = s ? (s.p ? 'Drawing selected. Pick a colour, or delete it.' : 'Line selected. Drag an end to move it.')
        : rubbing ? 'Tap or drag over a drawing to erase it.' : tool === 'line' ? 'Tap two points, or press and drag.' : L.length ? 'Drag to draw. Tap a drawing to edit it.' : 'Drag on the chart to draw.';
      edit.innerHTML = '<span class="cta-hint">' + hint + '</span>' +
        (drawing ? '<span class="cta-tools" role="group" aria-label="Drawing tool">' + TOOLS.map(([k, label, tip]) => '<button type="button" class="' + cls + (k === tool ? ' is-on' : '') + '" data-tool="' + k + '" aria-pressed="' + (k === tool) + '" data-tip="' + tip + '">' + label + '</button>').join('') + '</span>' : '') +
        (rubbing ? '' : '<span class="cta-sws" role="group" aria-label="Colour">' + COLOURS.map(([, name], i) => '<button type="button" class="cta-sw" data-c="' + i + '" aria-pressed="' + (i === cur) + '" aria-label="' + name + ' line" data-tip="Makes ' + (s ? 'the selected line ' : 'the line you draw ') + name.toLowerCase() + '"><i aria-hidden="true"></i></button>').join('') + '</span>') +
        (s ? '<button type="button" class="' + cls + '" data-line="delete" data-tip="Deletes the selected ' + word + ' from this chart">🗑 Delete ' + word + '</button>'
          : past.length ? '<button type="button" class="' + cls + '" data-line="undo" data-tip="Takes back your last change, an erase included">↩️ Undo</button>' : '') +
        (drawing ? '<button type="button" class="' + cls + '" data-line="done" data-tip="Stops drawing and keeps what you drew">✅ Done</button>' : '') +
        (L.length > (s ? 1 : 0) ? '<button type="button" class="' + cls + '" data-line="all" data-tip="Deletes everything you drew on this chart">🧹 Delete all ' + L.length + '</button>' : '');
    }
    function mode() {
      const d = bar.querySelector('[data-draw]'); if (d) { d.setAttribute('aria-pressed', String(drawing)); d.classList.toggle('is-on', drawing); }
      if (cvs) cvs.classList.toggle('cta-busy', drawing || sel != null);
      sure = 0; editBar(); opt.redraw();
    }
    const toDraw = () => { const d = bar.querySelector('[data-draw]'); if (d) d.focus(); };
    function finish() {
      const l = pend; pend = null;
      // two taps on one spot are not a line: drawing goes on
      if (l && geo) { const p = toPx(l); if (Math.hypot(p[2] - p[0], p[3] - p[1]) < 6) { opt.redraw(); return; } }
      drawing = false;
      if (l) { const i = add({ a: l.a, b: l.b, c: STORE.color }); sel = i == null ? null : i; }
      mode();
    }
    function remove(all) {
      const k = lkey(); if (!k || !STORE.charts[k]) return;
      if (!all && sel == null) return;
      snap(); if (all) delete STORE.charts[k]; else STORE.charts[k].splice(sel, 1);
      sel = null; grab = null; persist(); mode();
    }
    edit.addEventListener('click', (e) => {
      const sw = e.target.closest('[data-c]'), act = e.target.closest('[data-line]'), tl = e.target.closest('[data-tool]');
      if (tl) {
        tool = tl.dataset.tool; pend = null; sel = null;
        if (tool !== 'erase') { STORE.tool = tool; persist(); }
        mode(); const b = edit.querySelector('[data-tool="' + tool + '"]'); if (b) b.focus();
        return;
      }
      if (sw) {
        // a colour: for the selected line, and for the next one drawn
        const i = Number(sw.dataset.c), s = sel != null ? lines()[sel] : null;
        if (!COLOURS[i]) return;
        if (s && s.c !== i) snap();
        STORE.color = i; if (s) s.c = i; persist();
        for (const b of edit.querySelectorAll('[data-c]')) b.setAttribute('aria-pressed', String(b === sw));
        opt.redraw(); return;
      }
      if (!act) return;
      const what = act.dataset.line;
      if (what === 'done') { drawing = false; pend = null; sel = null; mode(); toDraw(); }
      else if (what === 'delete') { remove(false); toDraw(); }
      else if (what === 'undo') { undo(); const b = edit.querySelector('[data-line="undo"]'); if (b) b.focus(); else toDraw(); }
      // every line at once asks twice
      else if (what === 'all') { if (sure && Date.now() - sure < 5000) { remove(true); toDraw(); } else { sure = Date.now(); act.textContent = 'Sure? Tap again to delete all ' + lines().length; } }
    });
    // a freehand stroke, its corners rounded: through the middles of its points
    function trace(ctx, q) {
      ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1]);
      for (let i = 1; i < q.length - 1; i++) ctx.quadraticCurveTo(q[i][0], q[i][1], (q[i][0] + q[i + 1][0]) / 2, (q[i][1] + q[i + 1][1]) / 2);
      ctx.lineTo(q[q.length - 1][0], q[q.length - 1][1]); ctx.stroke();
    }
    function drawLines(ctx, g) {
      const L = lines(); if (!L.length && !pend) return;
      ctx.save(); ctx.beginPath(); ctx.rect(g.left, g.top, g.right - g.left, g.bottom - g.top); ctx.clip(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      L.forEach((l, i) => {
        const picked = i === sel;
        if (l.p) {   // freehand: the selected one glows
          const q = ptsPx(l.p); ctx.strokeStyle = COLOURS[l.c][0];
          if (picked) { ctx.globalAlpha = 0.35; ctx.lineWidth = 11; trace(ctx, q); ctx.globalAlpha = 1; }
          ctx.lineWidth = 2.5; trace(ctx, q); return;
        }
        const p = toPx(l);
        ctx.strokeStyle = COLOURS[l.c][0]; ctx.lineWidth = picked ? 3 : 2; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[2], p[3]); ctx.stroke();
        // the selected line shows its two ends, which can be dragged
        if (picked) for (const [hx, hy] of [[p[0], p[1]], [p[2], p[3]]]) { ctx.beginPath(); ctx.arc(hx, hy, 6, 0, Math.PI * 2); ctx.fillStyle = '#020301'; ctx.fill(); ctx.lineWidth = 2; ctx.stroke(); }
      });
      if (pend && pend.s) { ctx.strokeStyle = COLOURS[STORE.color][0]; ctx.lineWidth = 2.5; trace(ctx, ptsPx(pend.s.map((q) => [q[2], q[3]]))); }
      else if (pend) {
        const p = toPx(pend), col = COLOURS[STORE.color][0];
        ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[2], p[3]); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    // the freehand stroke being made: one point of it, as [x, y, time, price], kept inside the chart
    function dab(x, y) {
      const g = geo, px = clamp(x, g.left, g.right), py = clamp(y, g.top, g.bottom), q = pend.s[pend.s.length - 1];
      if (q && Math.hypot(px - q[0], py - q[1]) < 1.5) return;
      if (pend.s.length < 4000) pend.s.push([px, py, Math.round(g.tAt(px)), Number(g.pAt(py).toPrecision(10))]);
      pend.far = Math.max(pend.far, Math.hypot(px - pend.s[0][0], py - pend.s[0][1]));
    }
    // the eraser, all along the way from where it last was: a quick flick leaves nothing out
    function rubAt(x, y) {
      const k = lkey(), L = lines(), n = Math.max(1, Math.ceil(Math.hypot(x - rub.x, y - rub.y) / 8)); let left = L;
      for (let i = 1; i <= n && left.length; i++) { const px = rub.x + (x - rub.x) * i / n, py = rub.y + (y - rub.y) * i / n; left = left.filter((l) => offBy(l, px, py) > 12); }
      rub.x = x; rub.y = y;
      if (left.length !== L.length) { if (!rub.cut) { rub.cut = true; snap(); } STORE.charts[k] = left; sel = null; opt.redraw(); }
    }
    /* A press, a move or a lift on the chart, in the chart's own pixels. True means the line layer used it, and the chart's
       own dragging and hover stay out of it. Freehand: drag, and lift to keep the stroke; a tap picks the drawing under it. Eraser:
       whatever is tapped or dragged over goes. Straight line: press and drag, or tap once and tap again. Otherwise: a press on a line
       selects it, a press on a selected line's end drags that end, and a press anywhere else lets the line go. */
    function pointer(kind, x, y) {
      const g = geo; if (!g || !g.tAt || !g.pAt) return false;
      const inPlot = x >= g.left && x <= g.right && y >= g.top && y <= g.bottom, at = () => [g.tAt(x), g.pAt(clamp(y, g.top, g.bottom))];
      if (kind === 'down') {
        if (drawing) {
          if (!inPlot) return false;
          held = true;
          if (tool === 'erase') { rub = { x, y, cut: false }; rubAt(x, y); return true; }
          if (tool === 'free') { pend = { s: [], far: 0 }; dab(x, y); opt.redraw(); return true; }
          if (pend && pend.tapped) { pend.b = at(); finish(); return true; }
          pend = { a: at(), b: at(), x0: x, y0: y, tapped: false, down: true };
          opt.redraw(); return true;
        }
        const L = lines();
        if (sel != null && L[sel] && !L[sel].p) { const p = toPx(L[sel]), end = Math.hypot(x - p[0], y - p[1]) <= 14 ? 'a' : Math.hypot(x - p[2], y - p[3]) <= 14 ? 'b' : null; if (end) { snap(); grab = { i: sel, end }; held = true; return true; } }
        const hit = inPlot ? hitAt(x, y, 10) : -1;
        if (hit >= 0) { sel = hit; held = true; mode(); return true; }
        if (sel != null) { sel = null; mode(); }
        return false;
      }
      if (kind === 'move') {
        if (grab) { const l = lines()[grab.i]; if (l) { l[grab.end] = at(); opt.redraw(); } return true; }
        if (rub) { rubAt(x, y); return true; }
        if (pend && pend.s) { dab(x, y); opt.redraw(); return true; }
        if (drawing && pend) { pend.b = at(); opt.redraw(); return true; }
        return drawing;
      }
      const was = held; held = false;
      if (grab) { grab = null; persist(); return true; }
      if (rub) { if (kind === 'up') rubAt(x, y); rub = null; persist(); if (!lines().length) tool = STORE.tool; mode(); return true; }   // nothing left to erase: back to the pen
      if (pend && pend.s) {
        if (kind === 'up') dab(x, y);
        const st = pend; pend = null;
        if (kind === 'cancel') { opt.redraw(); return true; }
        if (st.far < 6) { const i = hitAt(x, y, 12); sel = i >= 0 ? i : null; }   // a tap, not a stroke
        else { add({ p: thin(st.s).map((q) => [q[2], q[3]]), c: STORE.color }); sel = null; }
        mode(); return true;   // still drawing: the next stroke can start at once
      }
      if (drawing && pend && pend.down) {
        pend.down = false;
        if (kind === 'cancel') { pend = null; opt.redraw(); return true; }
        if (Math.hypot(x - pend.x0, y - pend.y0) < 8) { pend.tapped = true; return true; }
        pend.b = at(); finish(); return true;
      }
      return was;
    }
    // heard before the chart's own listeners, so a press the line layer uses never also starts a drag of the chart
    const onPtr = (e) => {
      if (dead || (e.type === 'pointerdown' && e.pointerType === 'mouse' && e.button !== 0)) return;
      // one finger draws: a second one landing while it does is left out, so a stroke is never cut short or joined to it
      if (e.type === 'pointerdown' && e.isPrimary !== false) pid = null;
      if (pid != null && e.pointerId !== pid) { e.stopImmediatePropagation(); return; }
      const r = cvs.getBoundingClientRect(), kind = e.type === 'pointerdown' ? 'down' : e.type === 'pointermove' ? 'move' : e.type === 'pointercancel' ? 'cancel' : 'up';
      // the points between two frames too, so a quick stroke keeps its curve
      if (kind === 'move' && pend && pend.s && geo && e.getCoalescedEvents) for (const c of e.getCoalescedEvents()) dab(c.clientX - r.left, c.clientY - r.top);
      const used = pointer(kind, e.clientX - r.left, e.clientY - r.top);
      pid = kind === 'down' ? (used ? e.pointerId : null) : kind === 'move' ? pid : null;
      if (!used) return;
      e.stopImmediatePropagation();
      if (kind === 'down') { try { cvs.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); }
      if (opt.quiet) opt.quiet();
    };
    const onDbl = (e) => { if (drawing || sel != null) e.stopImmediatePropagation(); };
    const onKey = (e) => {
      if (dead || !(drawing || sel != null)) return;
      const t = e.target, typing = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
      if (e.key === 'Escape') { drawing = false; pend = null; sel = null; mode(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && sel != null && !typing) { e.preventDefault(); remove(false); }
      else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && String(e.key).toLowerCase() === 'z' && !pend && !grab && !rub && !typing && past.length) { e.preventDefault(); undo(); }
    };
    const PTR = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
    if (cvs) { for (const t of PTR) cvs.addEventListener(t, onPtr, true); cvs.addEventListener('dblclick', onDbl, true); }
    document.addEventListener('keydown', onKey);
    function unwire() { if (cvs) { for (const t of PTR) cvs.removeEventListener(t, onPtr, true); cvs.removeEventListener('dblclick', onDbl, true); cvs.classList.remove('cta-busy'); } document.removeEventListener('keydown', onKey); }

    /* ----- the words under the chart: the notice, what followed the earlier dots, the patterns found ----- */
    function recordHTML(d) {
      const r = d.record, ups = d.signals.filter((s) => s.dir === 'up').length, downs = d.signals.length - ups;
      // what the earlier dots suggest for a new one, or the reason there is no estimate (said once the count itself can be said)
      const est = (x, way) => (x.pct == null || !x.est ? '' : ' ' + (x.est.ok ? 'Estimate for a new one: a ' + way + ' close ' + r.horizon + ' candles on, middle move ' + (x.est.med > 0 ? '+' : '') + x.est.med + '%. It can be wrong.' : esc(x.est.why)));
      const one = (cls, name, n, x, way, base) => '<span class="' + cls + '">● ' + name + '</span>: ' + n + ' on this chart. ' +
        (x.pct != null ? x.good + ' of ' + x.n + ' earlier ones were followed by a ' + way + ' close ' + r.horizon + ' candles later (' + x.pct + '%; any candle: ' + (base == null ? 'unknown' : base + '%') + ').' : esc(x.why || '')) + est(x, way);
      const m = d.move;   // only dots with a big enough predicted move are sent: what that means, how many were left out, and how the shown ones did
      const strong = !m ? '' : '<p class="cta-line"><b>🎯 Bigger dot, bigger predicted move.</b> The move is how far its way price has a ' + m.sure + '% chance of going within ' + m.horizon + ' candles, by this chart’s past. Only moves over ' + m.min + '% show. ' +
        (m.shown ? '' : 'None here right now; wider candles move further. ') + (m.hidden ? m.hidden + ' smaller hidden. ' : '') +
        (m.n ? 'Of the ' + m.n + ' shown with ' + m.horizon + ' candles after, ' + m.good + ' went that far, ' + m.clean + ' of them before going as far the other way.' : '') + '</p>';
      return strong + learnedHTML(d) + '<p class="cta-line">' + one('cta-up', 'Buy signals', ups, r.up, 'higher', r.base.upPct) + '</p>' +
        '<p class="cta-line">' + one('cta-down', 'Sell signals', downs, r.down, 'lower', r.base.downPct) + '</p>' +
        '<p class="cta-line cta-dim">A dot sits on the finished candle where ' + d.need + ' or more rules agree. ● Solid: the close went its way ' + r.horizon + ' candles later. ○ Hollow: it did not. A dashed ring: too new to count.</p>' +
        '<p class="cta-line cta-dim">The counts are this chart’s past only: a small sample, not a forecast. An estimate carries that past forward, and it can be wrong.</p>';
    }
    /* what the dots have done live, and what the scorer has learned from them (lib/predict.js): shown to an admin while
       the signals are in testing, to members once they are open */
    function learnedHTML(d) {
      const L = d.learned; if (!L || !L.record) return '';
      const part = (x) => (x && x.n ? x.right + ' of ' + x.n + ' held (' + x.pct.toFixed(1) + '%' + (x.basePct == null ? '' : '; any candle: ' + x.basePct.toFixed(1) + '%') + ')' : 'none scored yet');
      const b = L.backtest;
      return (L.preview ? '<p class="cta-line cta-dim">👑 Admin preview: everyone else sees “Coming soon”. ' + esc((L.gate && L.gate.why) || '') + '</p>' : '') +
        '<p class="cta-line"><b>🧠 Learning signals</b>, scored live on ' + esc(L.markets) + '. Dots the scorer kept: ' + part(L.record.kept) + '. Every dot, hidden ones too: ' + part(L.record.all) + '. Dots the Quantum lean agreed with: ' + part(L.record.agree) + '.' +
        (b && b.n ? ' Back-test: ' + b.keptRight + ' of ' + b.kept + ' kept dots held, ' + b.good + ' of ' + b.n + ' of all.' : '') + '</p>' +
        '<p class="cta-line cta-dim">' + esc(L.note || '') + '</p>';
    }
    function patternsHTML(d) {
      const li = d.patterns.map((p) => '<li><b>' + esc(p.name) + '</b> · <span class="' + (p.bias === 'up' ? 'cta-up' : p.bias === 'down' ? 'cta-down' : 'cta-flat') + '">' + LEAN[p.bias] + '</span> · ' + (STATE[p.state] || esc(p.state)) + '. ' + esc(p.what) +
        (p.target != null ? ' Textbook measured move from the break: ' + esc(fmt(p.target)) + '. Not a forecast.' : '') + '</li>');
      if (!li.length) li.push('<li>No classic pattern in the candles on this chart right now.</li>');
      // zoomed out: what the wider read was worked on, or why there is none
      if (d.wide) li.push('<li>' + (d.wide.ok ? 'Zoomed out: shapes are also read on blocks of ' + d.wide.scale + ' candles, so the bigger ones show. Zoom in for the smaller ones alone.' : 'Zoomed out: no wider read. ' + esc(d.wide.why || '')) + '</li>');
      else li.unshift('<li><span class="cta-up">▲ Green: bullish</span> · <span class="cta-down">▼ Red: bearish</span> · <span class="cta-flat">◆ Gold: neutral</span></li>');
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
      if (alOpen) h += alertsHTML();
      if (h !== shown) { box.innerHTML = h; shown = h; }
      box.hidden = !h;
    }

    /* ----- signal alerts: one line in the member's bell when a new dot lands on a chart they chose (lib/taalerts.js).
       The page sends the chart's own question; the server checks it, names the chart and does the watching. ----- */
    let alOpen = false, al = null, alDir = 'both', alMsg = '', alBusy = false, alGate = null;
    const alBtn = bar.querySelector('[data-alert]');
    async function alCall(method, body) {
      let r = null, j = null;
      try { r = await fetch('/api/ta/alerts', { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); j = await r.json().catch(() => null); } catch {}
      if (dead) return null;
      if (r && r.status === 403 && j && j.soon) { alGate = 'Coming soon. Signal alerts open with the signals.'; al = null; return null; }
      if (r && (r.status === 401 || (r.status === 403 && j && (j.needsProof || j.readOnly)))) {
        alGate = r.status === 401 ? 'Signal alerts are for verified Send members. <a href="/profile">Sign in</a> to use them.'
          : j.needsProof ? 'Signal alerts are for verified Send members. <a href="/profile">Verify on your dashboard</a>: a read-only wallet check.'
          : esc(j.error || 'Your account is in read-only mode.');
        al = null; return null;
      }
      alGate = null;
      if (r && r.ok && j && Array.isArray(j.alerts)) { al = j; return j; }
      alMsg = (j && j.error) || (r && r.status === 429 ? 'Asked too often. Try again in a minute.' : 'That could not be done just now. Try again.');
      return null;
    }
    function alertsHTML() {
      if (alGate) return '<div class="cta-al"><p class="cta-gate">🔒 ' + alGate + '</p></div>';
      const q = opt.query(), cls = esc(opt.btnClass || '') + ' cta-btn';
      const dirs = [['both', 'Both colours', 'Alerts on green and red dots alike'], ['up', '🟢 Green only', 'Alerts on green dots (buy signals) only'], ['down', '🔴 Red only', 'Alerts on red dots (sell signals) only']];
      return '<div class="cta-al"><p class="cta-line"><b>🔔 Signal alerts.</b> One line in your bell when a new dot lands on this chart, once its candle has finished. In-site only. Not advice.</p>' +
        '<div class="cta-al-row" role="group" aria-label="Which dots to be told about">' + dirs.map(([k, n, tip]) => '<button type="button" class="' + cls + (alDir === k ? ' is-on' : '') + '" data-al-dir="' + k + '" aria-pressed="' + (alDir === k) + '" data-tip="' + tip + '">' + n + '</button>').join('') +
        '<button type="button" class="' + cls + ' cta-al-set" data-al-set' + (q && !alBusy ? '' : ' disabled title="Waiting for this chart’s candles"') + ' data-tip="Sets an alert for new signal dots on this chart at this candle width">Set alert on this chart</button></div>' +
        (alMsg ? '<p class="cta-line cta-al-msg" role="status">' + esc(alMsg) + '</p>' : '') +
        (!al ? '<p class="cta-line cta-dim">Reading your alerts…</p>'
          : (al.alerts.length ? '<ul class="cta-al-list">' + al.alerts.map((a) => '<li><span><b>' + esc(a.label) + '</b> · ' + esc(a.dirWords) + (a.fired ? ' · told you ' + a.fired + ' time' + (a.fired === 1 ? '' : 's') : '') + '</span>' +
              '<button type="button" class="cta-al-x" data-al-del="' + a.id + '" aria-label="Delete the alert on ' + esc(a.label) + '" data-tip="Deletes this alert for good">✕</button></li>').join('') + '</ul>' : '<p class="cta-line cta-dim">No alerts set yet.</p>') +
            '<p class="cta-line cta-dim">' + al.alerts.length + ' of ' + al.max + ' alerts used. The list is every chart you set one on, not only this one.</p>') + '</div>';
    }
    // the box is written again after each press: the same control keeps the focus
    const alFocus = (sel) => { const el = box.querySelector(sel); if (el) el.focus(); };
    box.addEventListener('click', async (e) => {
      const d = e.target.closest('[data-al-dir]'), s = e.target.closest('[data-al-set]'), x = e.target.closest('[data-al-del]');
      if (d) { alDir = d.dataset.alDir; render(); alFocus('[data-al-dir="' + alDir + '"]'); return; }
      if (s && !s.disabled) {
        const q = opt.query(); if (!q) return;
        alBusy = true; alMsg = 'Setting the alert…'; render();
        const j = await alCall('POST', { query: q, dir: alDir, href: location.pathname + location.search, name: opt.name ? opt.name() : '' });
        alBusy = false; if (dead) return;
        if (j) alMsg = j.changed ? 'Alert changed for this chart.' : 'Alert set. New dots on this chart will show in your bell.';
        render(); alFocus('[data-al-set]'); return;
      }
      if (x) { alMsg = ''; const j = await alCall('DELETE', { id: Number(x.dataset.alDel) }); if (dead) return; if (j) alMsg = 'Alert deleted.'; render(); alFocus('[data-al-set]'); }
    });
    if (alBtn) alBtn.addEventListener('click', async () => {
      alOpen = !alOpen; alBtn.setAttribute('aria-pressed', String(alOpen)); alBtn.setAttribute('aria-expanded', String(alOpen)); alBtn.classList.toggle('is-on', alOpen); alMsg = '';
      render(); if (alOpen) { await alCall('GET'); if (!dead) render(); }
    });

    /* ----- asking the server: at a switch, at a change of chart, then once a candle (never faster than every 15 s) ----- */
    async function ask() {
      clearTimeout(timer); timer = null;
      if (dead || !any()) return;
      const q = opt.query();
      if (!q || document.hidden) { timer = setTimeout(ask, 4000); return; }
      const mine = ++asked;
      let r = null, j = null;
      try { r = await fetch('/api/ta?' + q + (on.patterns && wide > 1 ? '&wide=' + wide : ''), { credentials: 'same-origin' }); j = await r.json().catch(() => null); } catch {}
      if (dead || mine !== asked) return;
      if (r && (r.status === 401 || (r.status === 403 && j && (j.needsProof || j.readOnly)))) {
        const what = sigMode === 'soon' ? 'Patterns are' : 'Patterns and signals are';
        gate = r.status === 401 ? what + ' for verified Send members. <a href="/profile">Sign in</a> to use them.'
          : j.needsProof ? what + ' for verified Send members. <a href="/profile">Verify on your dashboard</a>: a read-only wallet check.'
          : esc(j.error || 'Your account is in read-only mode.');
        on = { patterns: false, signals: false }; save(on); data = null; dataQ = null; press(); render(); opt.redraw();
        return;
      }
      if (r && r.ok && j) { data = j; dataQ = q; why = null; if (j.signalsSoon && sigMode !== 'soon') { sigMode = 'soon'; gateSignals(); } }
      else why = r && r.status === 429 ? 'Asked too often. Trying again shortly.' : 'The analysis could not be read just now. Trying again.';
      render(); opt.redraw();
      timer = setTimeout(ask, clamp(opt.every ? opt.every() : 60e3, 15e3, 300e3));
    }
    function refresh() {
      // another market on this chart: its own lines, and nothing left selected or half drawn
      if (lkey() !== lastKey) { lastKey = lkey(); past = []; if (drawing || pend || sel != null) { drawing = false; pend = null; sel = null; grab = null; rub = null; mode(); } }
      if (dataQ !== opt.query()) { data = null; dataQ = null; }
      render(); if (any()) ask();
    }

    bar.addEventListener('click', (e) => {
      if (e.target.closest('[data-draw]')) { drawing = !drawing; pend = null; sel = null; rub = null; tool = STORE.tool; mode(); if (drawing && edit.scrollIntoView) edit.scrollIntoView({ block: 'nearest' }); return; }
      const b = e.target.closest('[data-ta]'); if (!b) return;
      on[b.dataset.ta] = !on[b.dataset.ta]; gate = null; save(sigMode === 'soon' ? { patterns: on.patterns, signals: pref().signals } : on); press();   // while the signals are closed, the choice saved for them is left as it was
      if (!any()) { clearTimeout(timer); timer = null; asked++; }
      render(); opt.redraw();
      if (on[b.dataset.ta] && !data) ask();
    });

    /* ----- drawing: called by the chart inside its own draw, in the chart's own pixels ----- */
    function label(ctx, text, x, y, col, g, along) {
      /* The chart's own text size (12px on a phone, more on a wide screen), and a step bigger again on a wide chart, where
         there is room. The words are dark on a solid tag of the label's own colour, with a dark edge: they read over
         candles, grid and lines alike. */
      const wide = g.right - g.left >= 600, n = Math.round((g.fs || 12) * (wide ? 1.15 : 1)), hh = Math.round(n * 0.78), pad = wide ? 8 : 6;
      ctx.font = '800 ' + n + 'px Rubik, system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      text = fitText(ctx, text, g.right - g.left - 4 - pad * 2);
      const w = ctx.measureText(text).width + pad * 2, at = placeLabel(x, y, w, hh, g, along, placed); x = at.x; y = at.y;   // never over the candles, never over another label
      if (at.off) return { x: x + w / 2, y, w, off: true };   // nowhere clear of the candles: the words are left off the chart
      placed.push({ x, y, w, hh });
      ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y - hh, w, hh * 2, 5); else ctx.rect(x, y - hh, w, hh * 2);
      ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(2,3,1,0.92)'; ctx.stroke();
      ctx.fillStyle = '#020301'; ctx.fillText(text, x + pad, y + 0.5);
      return { x: x + w / 2, y, w };
    }
    // a straight line's price at time t (it runs on past its ends), and how far ahead of now `runs` carry on: the chart's right
    // edge, or where two sides that close in meet. Null: nothing to carry on, or the right edge is not past the newest candle.
    const along = (l, t) => l[0][1] + ((l[1][1] - l[0][1]) * (t - l[0][0])) / ((l[1][0] - l[0][0]) || 1);
    function ahead(runs, g) {
      if (!runs.length || !g.tAt) return null;
      const end = Math.max(...runs.map((l) => l[1][0])); let far = g.tAt(g.right);
      if (runs.length === 2) {
        const [u, d] = runs, t0 = Math.max(u[0][0], d[0][0]), w0 = along(u, t0) - along(d, t0), w1 = along(u, end) - along(d, end);
        if (end > t0 && Math.sign(w0) === Math.sign(w1) && Math.abs(w1) < Math.abs(w0)) far = Math.min(far, end + (w1 * (end - t0)) / (w0 - w1));   // where they meet
      }
      return far > end ? far : null;
    }
    const runsOf = (p) => (p.runs || []).map((i) => p.lines[i]).filter(Boolean);
    /* the lowest and highest price the lines ahead of now pass through between two times, for the chart's price scale
       (owner, 2026-12-11: "Scale the charts to fit the patterns ahead"). Null: none drawn there. A price stops at zero. */
    function spanAhead(patterns, t0, t1) {
      let lo = Infinity, hi = -Infinity;
      for (const p of patterns) {
        const runs = runsOf(p), far = ahead(runs, { right: t1, tAt: (t) => t }); if (far == null) continue;
        const from = Math.max(t0, ...runs.map((l) => l[1][0])); if (from > far) continue;
        for (const l of runs) for (const t of [from, far]) { const v = Math.max(0, along(l, t)); if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      return hi >= lo ? [lo, hi] : null;
    }
    const range = (t0, t1) => (on.patterns && data && data.ok && dataQ === opt.query() ? spanAhead(data.patterns, t0, t1) : null);
    function draw(ctx, g) {
      hits = []; placed = []; geo = g;
      drawLines(ctx, g);
      // how many candles are on screen: when that crosses a step, the patterns are asked for again at the new width (once the zoom rests)
      const cw = opt.width ? opt.width() : 0;
      if (cw > 0 && on.patterns && g.tAt) {
        const w = wideFor((g.tAt(g.right) - g.tAt(g.left)) / cw);
        if (w !== wide) { wide = w; clearTimeout(wideT); wideT = setTimeout(() => { wideT = null; if (!dead && on.patterns) ask(); }, 500); }
      }
      if (!data || !data.ok || !any() || dataQ !== opt.query()) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(g.left, g.top, g.right - g.left, g.bottom - g.top); ctx.clip();
      if (on.patterns) {
        for (const l of data.levels) {
          const y = g.y(l.p); if (!(y > g.top + 2 && y < g.bottom - 2)) continue;
          ctx.setLineDash([6, 5]); ctx.strokeStyle = LEVEL; ctx.globalAlpha = 0.55; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(g.left, y + 0.5); ctx.lineTo(g.right, y + 0.5); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
          label(ctx, (l.kind === 'support' ? 'support' : 'resistance') + ' · ' + l.touches, g.left + 4, y - 10, LEVEL, g, true);
        }
        for (const p of data.patterns) {
          const col = colour(p.bias);   // green: bullish, red: bearish, gold: neither
          ctx.strokeStyle = col; ctx.lineJoin = 'round';
          // a shape between two lines (a triangle, wedge, channel or range) is tinted its colour, so its lean shows at a glance
          if (!p.path && p.lines.length === 2) { const [[a0, a1], [b0, b1]] = p.lines; ctx.globalAlpha = 0.1; ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(g.x(a0[0]), g.y(a0[1])); ctx.lineTo(g.x(a1[0]), g.y(a1[1])); ctx.lineTo(g.x(b1[0]), g.y(b1[1])); ctx.lineTo(g.x(b0[0]), g.y(b0[1])); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1; }
          if (p.path) {
            ctx.lineWidth = 2; ctx.globalAlpha = 0.9; ctx.beginPath(); p.path.forEach(([t, v], i) => { if (i) ctx.lineTo(g.x(t), g.y(v)); else ctx.moveTo(g.x(t), g.y(v)); }); ctx.stroke(); ctx.globalAlpha = 1;
            ctx.fillStyle = col; for (const [t, v] of p.path) { ctx.beginPath(); ctx.arc(g.x(t), g.y(v), 3, 0, Math.PI * 2); ctx.fill(); }
          }
          ctx.lineWidth = 2; if (p.path) ctx.setLineDash([4, 4]);
          for (const [a, b] of p.lines) { ctx.beginPath(); ctx.moveTo(g.x(a[0]), g.y(a[1])); ctx.lineTo(g.x(b[0]), g.y(b[1])); ctx.stroke(); }
          ctx.setLineDash([]);
          /* Ahead of now (owner, 2026-12-11: "extend the patterns into the full quantum lean future time frames"): the lines that
             reach the newest candle (`runs`, from lib/ta.js) carry on, dashed and paler, across the time to come, out to the
             chart's right edge (as far as it drags: the Quantum lean's furthest guess included). Two sides that close in stop
             where they meet; past that point the shape is over. */
          const runs = runsOf(p), far = ahead(runs, g);
          if (far != null) {
            if (runs.length === 2) { const [u, d] = runs; ctx.globalAlpha = 0.05; ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(g.x(u[1][0]), g.y(u[1][1])); ctx.lineTo(g.x(far), g.y(along(u, far))); ctx.lineTo(g.x(far), g.y(along(d, far))); ctx.lineTo(g.x(d[1][0]), g.y(d[1][1])); ctx.closePath(); ctx.fill(); }
            ctx.globalAlpha = 0.6; ctx.lineWidth = 1.5; ctx.setLineDash([6, 6]);
            for (const l of runs) { ctx.beginPath(); ctx.moveTo(g.x(l[1][0]), g.y(l[1][1])); ctx.lineTo(g.x(far), g.y(along(l, far))); ctx.stroke(); }
            ctx.setLineDash([]); ctx.globalAlpha = 1;
          }
          // the heart line of a shape with two sides (a range, triangle, wedge, channel or a flag's band), halfway between them: pale and dashed, on a dark edge so it reads over the candles
          if (p.heart) {
            const [[ta0, v0], [tb0, v1]] = p.heart, hx0 = g.x(ta0), hy0 = g.y(v0), hx1 = g.x(tb0), hy1 = g.y(v1);
            ctx.beginPath(); ctx.moveTo(hx0, hy0); ctx.lineTo(hx1, hy1);
            ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(2,3,1,0.7)'; ctx.stroke();
            ctx.lineWidth = 2; ctx.strokeStyle = HEART; ctx.setLineDash([8, 5]); ctx.stroke(); ctx.setLineDash([]);
            // its sides carry on ahead of now, and so does it: paler, as far as they go
            const hx2 = far != null && tb0 < far ? g.x(far) : hx1;
            if (hx2 > hx1) { const hy2 = g.y(along(p.heart, far)); ctx.beginPath(); ctx.moveTo(hx1, hy1); ctx.lineTo(hx2, hy2); ctx.globalAlpha = 0.6; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(2,3,1,0.7)'; ctx.stroke(); ctx.lineWidth = 1.5; ctx.strokeStyle = HEART; ctx.setLineDash([6, 6]); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
            const tip = '<b>Heart line</b> · ' + esc(p.name) + '<br>Halfway between its two sides: ' + esc(fmt(v1)) + ' at the newest candle' + (hx2 > hx1 ? ', carried on ahead of now' : '') + '.<br><i>A best estimate from maths. Not advice.</i>';
            // it answers a pointer all along the part that is on screen, the part ahead of now too
            const a = Math.max(hx0, g.left), b = Math.min(hx2, g.right); for (let x = a; x <= b; x += 16) hits.push({ x, y: hy0 + ((hy1 - hy0) * (x - hx0)) / Math.max(1, hx1 - hx0), r: 10, html: tip });
            if (b - a > 130) { const lx = a + 6, hl = label(ctx, '♥ heart line', lx, hy0 + ((hy1 - hy0) * (lx - hx0)) / Math.max(1, hx1 - hx0), HEART, g); if (!hl.off) hits.push({ x: hl.x, y: hl.y, r: Math.max(14, hl.w / 2), html: tip }); }
          }
          // the name sits at the top of the shape's newest end, and answers a pointer with what the shape is
          const ends = p.lines.map((l) => l[1]).concat(p.path ? [p.path[p.path.length - 1]] : []), top = ends.reduce((m, e) => (g.y(e[1]) < g.y(m[1]) ? e : m), ends[0]);
          const lb = label(ctx, ARROW[p.bias] + p.name + (p.state === 'forming' ? '' : ' ✓'), g.x(top[0]) - 90, g.y(top[1]) - 14, col, g);
          if (!lb.off) hits.push({ x: lb.x, y: lb.y, r: Math.max(14, lb.w / 2), html: '<b>' + esc(p.name) + '</b> · ' + LEAN[p.bias] + ' · ' + (STATE[p.state] || esc(p.state)) + '<br>' + esc(p.what) + '<br><i>A best estimate from maths. Not advice.</i>' });
        }
        for (const m of data.marks) {
          const x = g.x(m.t), up = m.dir === 'up', y = g.y(g.useClose ? m.close : m.p) + (up ? 8 : -8); if (x < g.left || x > g.right) continue;
          ctx.strokeStyle = up ? UP : DOWN; ctx.lineWidth = 1.5; ctx.beginPath();
          if (up) { ctx.moveTo(x, y - 4); ctx.lineTo(x + 4, y + 3); ctx.lineTo(x - 4, y + 3); } else { ctx.moveTo(x, y + 4); ctx.lineTo(x + 4, y - 3); ctx.lineTo(x - 4, y - 3); }
          ctx.closePath(); ctx.stroke();
          hits.push({ x, y, r: 8, html: '<b>' + esc(m.name) + '</b> candle · ' + LEAN[m.dir] + '<br><i>A candlestick pattern. Not advice.</i>' });
        }
      }
      if (on.signals) {
        const H = data.horizon, R = data.record || {}, tfMs = Number(data.tfMs) || 0;
        for (const s of data.signals) {
          const x = g.x(s.t); if (x < g.left - 8 || x > g.right + 8) continue;
          /* The dot sits ON its candle, at that candle's close. Solid: the close went the dot's way HORIZON candles later.
             Hollow: it did not. A dashed ring: too new to count. The record is on the chart, right and wrong alike. */
          const up = s.dir === 'up', y = clamp(g.y(s.close), g.top + 10, g.bottom - 10), r = dotSize(s.move), col = up ? UP : DOWN, fresh = s.after == null, miss = s.hit === false, e = (R[s.dir] || {}).est || null;
          if (fresh && e && e.ok && tfMs) {
            // what the earlier dots of this colour on this chart suggest: a dashed line to their middle move, HORIZON candles on
            const x1 = g.x(s.t + H * tfMs), y1 = g.y(s.close * (1 + e.med / 100));   // no words beside it: the dot's card says the move and the count behind it
            ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]);
          }
          if (s.kept === false) ctx.globalAlpha = 0.45;   // written down live, and the scorer gave it less than half a chance: drawn faint
          ctx.beginPath(); ctx.arc(x, y, r + 2, 0, Math.PI * 2); ctx.fillStyle = 'rgba(2,3,1,0.92)'; ctx.fill();   // a dark edge: a green dot reads on a green candle
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = miss ? '#020301' : col; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.stroke();
          // an arrow in the dot says its direction without the colour
          const a = r * 0.5, d = up ? -1 : 1; ctx.beginPath(); ctx.moveTo(x, y + d * a); ctx.lineTo(x + a, y - d * a * 0.8); ctx.lineTo(x - a, y - d * a * 0.8); ctx.closePath(); ctx.fillStyle = miss ? col : '#020301'; ctx.fill();
          if (fresh) { ctx.beginPath(); ctx.arc(x, y, r + 5, 0, Math.PI * 2); ctx.setLineDash([3, 3]); ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]); }
          ctx.globalAlpha = 1;
          const learnt = s.chance == null ? '' : '<br>🧠 Written down live. The scorer gave it ' + Math.round(s.chance * 100) + '% to hold' + (s.kept ? ' (kept)' : ' (not kept: drawn faint)') + (s.lean ? '; the Quantum lean ' + s.lean : '') + '.';
          const way = up ? 'higher' : 'lower', word = up ? 'green' : 'red';
          const told = fresh ? 'Too new to count: fewer than ' + H + ' candles after it.' + (!e ? '' : e.ok ? ' Estimate: a ' + way + ' close ' + H + ' candles on. ' + e.good + ' of ' + e.n + ' earlier ' + word + ' dots on this chart were followed by one (' + e.pct + '%; any candle: ' + e.basePct + '%), and their middle move was ' + (e.med > 0 ? '+' : '') + e.med + '%. A small sample: it can be wrong.' : ' ' + esc(e.why))
            : H + ' candles later the close was ' + (s.after >= 0 ? '+' : '') + s.after + '%: ' + (miss ? 'not the dot’s way.' : 'the dot’s way.');
          hits.push({ x, y, r: Math.max(12, r + 3), html: '<b class="' + (up ? 'cta-up' : 'cta-down') + '">' + (up ? 'Buy signal' : 'Sell signal') + '</b> · ' + s.n + ' rules agree<br>' + s.rules.map((x) => '• ' + esc(x)).join('<br>') + (s.move ? '<br>🎯 Predicted move: ' + s.move.pct.toFixed(2) + '% its way within ' + H + ' candles (' + (data.move || {}).sure + '% chance, from ' + s.move.n + ' earlier candles here). ' + (s.moved ? 'It went that far.' : s.moved === false ? 'It did not get there.' : 'Not there yet.') : '') + learnt + '<br><i>' + told + ' A best estimate from maths. Not advice.</i>' });
        }
      }
      ctx.restore();
    }
    // the mark, dot or pattern name under the pointer, as the words for the chart's own hover card
    function tipAt(x, y) { let best = null, bd = Infinity; for (const h of hits) { const d = Math.hypot(h.x - x, h.y - y); if (d <= h.r && d < bd) { bd = d; best = h; } } return best; }
    function stop() { dead = true; clearTimeout(timer); timer = null; clearTimeout(wideT); wideT = null; asked++; unwire(); }

    /* the Signals switch and the Alerts button, by who this is: "Coming soon" and switched off (with the reason as a native
       title too: nothing reaches a disabled button), marked for an admin while in testing, plain once open */
    function gateSignals() {
      const soon = sigMode === 'soon';
      for (const [b, name, tip] of [[bar.querySelector('[data-ta="signals"]'), LAYERS[1][1], LAYERS[1][2]], [alBtn, '🔔 Alerts', ALERT_TIP]]) {
        if (!b) continue;
        b.disabled = soon; b.textContent = name + (soon ? ' · Coming soon' : sigMode === 'admin' ? ' · admin preview' : '');
        b.dataset.tip = soon ? SOON_TIP : tip; if (soon) b.title = SOON_TIP; else b.removeAttribute('title');
      }
      if (soon) { if (on.signals) { on.signals = false; if (!any()) { clearTimeout(timer); timer = null; asked++; } } if (alOpen) { alOpen = false; alBtn.setAttribute('aria-pressed', 'false'); alBtn.setAttribute('aria-expanded', 'false'); alBtn.classList.remove('is-on'); } }
      else on.signals = pref().signals;
      press(); render(); opt.redraw();
    }
    lastKey = lkey();
    gateSignals();
    if (any()) ask();
    access().then((a) => { if (dead || a.signals === sigMode) return; sigMode = a.signals; gateSignals(); if (any() && !data) ask(); });
    return { draw, range, tipAt, refresh, stop, placed: () => placed, on: () => ({ patterns: on.patterns, signals: on.signals }) };
  }

  window.ChartTA = { attach, access, NOTE, place: placeLabel, fit: fitText, wideFor, lines: { clean: cleanLines, dist: segDist, thin, TOOLS, COLOURS, MAX_LINES, MAX_CHARTS, MAX_PTS, KEY: LKEY } };
})();
