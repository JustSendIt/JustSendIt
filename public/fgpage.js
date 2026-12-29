/* ===== The Send Fear & Greed Index on the page (lib/feargreed.js serves /api/feargreed) =====
   Owner, 2026-12-09: "Create a greed fear index on the market data page."
   A dial from 0 (extreme fear) to 100 (extreme greed), the six parts it is made of with what each one read, and one reading
   an hour as a line. A part that could not be read says why and is never drawn as 50; with too few parts there is no number.
   FearGreed.mount(box, { sym }) draws one; .set({ sym }) changes the market; .stop() ends its reads.
   FearGreed.chip(el, sym) fills a small "62 · Greed" chip and keeps it fresh. */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SYMS = [['ALL', 'The market'], ['BTC', 'Bitcoin'], ['ETH', 'Ethereum'], ['SOL', 'Solana']];
  const COLORS = ['#ff5d5d', '#ff9a4d', '#b6beac', '#a6d400', '#c6f000'];   // extreme fear … extreme greed
  const bandOf = (x) => { const s = Math.round(x); return s < 25 ? 0 : s < 45 ? 1 : s < 56 ? 2 : s < 76 ? 3 : 4; };   // by the whole number shown, as the server names it
  const memo = new Map();   // sym → { at, p }: the dial and the chips share one read a minute
  const read = (sym) => { const m = memo.get(sym), t = Date.now(); if (m && t - m.at < 55e3) return m.p; const p = fetch('/api/feargreed?sym=' + sym, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null); memo.set(sym, { at: t, p }); return p; };
  const dayTime = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  // the dial: five bands on a half circle and a needle at the score
  function dialSVG(score) {
    const R = 90, cx = 110, cy = 108, pt = (v, r) => { const a = Math.PI * (1 - v / 100); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; };
    const edges = [0, 25, 45, 56, 76, 100];
    let s = '<svg class="fg-dial" viewBox="0 0 220 124" role="img" aria-label="' + (score == null ? 'No reading' : 'Reading ' + score + ' out of 100') + '">';
    for (let i = 0; i < 5; i++) { const a = pt(edges[i] + (i ? 0.8 : 0), R), b = pt(edges[i + 1] - (i < 4 ? 0.8 : 0), R); s += '<path d="M' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + ' A' + R + ' ' + R + ' 0 0 1 ' + b[0].toFixed(1) + ' ' + b[1].toFixed(1) + '" fill="none" stroke="' + COLORS[i] + '" stroke-width="16" opacity="' + (score != null && bandOf(score) === i ? 1 : 0.38) + '"/>'; }
    if (score != null) { const n = pt(score, R - 16), k = pt(score, 18); s += '<line x1="' + k[0].toFixed(1) + '" y1="' + k[1].toFixed(1) + '" x2="' + n[0].toFixed(1) + '" y2="' + n[1].toFixed(1) + '" stroke="#f2f6ec" stroke-width="4" stroke-linecap="round"/><circle cx="' + cx + '" cy="' + cy + '" r="7" fill="#f2f6ec"/>'; }
    return s + '</svg>';
  }
  // one reading an hour, as a line over the five bands
  function histSVG(h) {
    const W = 600, H = 120, t0 = h[0][0], t1 = h[h.length - 1][0], x = (t) => (t1 === t0 ? W / 2 : ((t - t0) / (t1 - t0)) * W), y = (v) => H - (v / 100) * H;
    let s = '<svg class="fg-hist-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="The index, one reading an hour, from ' + esc(dayTime(t0)) + ' to ' + esc(dayTime(t1)) + '">';
    const edges = [0, 25, 45, 56, 76, 100];
    for (let i = 0; i < 5; i++) s += '<rect x="0" y="' + y(edges[i + 1]).toFixed(1) + '" width="' + W + '" height="' + (y(edges[i]) - y(edges[i + 1])).toFixed(1) + '" fill="' + COLORS[i] + '" opacity="0.10"/>';
    s += '<polyline fill="none" stroke="#f2f6ec" stroke-width="2" vector-effect="non-scaling-stroke" points="' + h.map((p) => x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' ') + '"/>';
    return s + '</svg>';
  }
  function mount(box, opt) {
    let sym = (opt && opt.sym) || 'ALL', timer = null, dead = false, gen = 0;
    box.classList.add('fg');
    box.innerHTML =
      '<div class="lm-ranges fg-syms" role="group" aria-label="Market">' + SYMS.map(([k, n]) => '<button type="button" class="lm-range" data-sym="' + k + '" aria-pressed="' + (k === sym) + '" data-tip="Shows the index for ' + (k === 'ALL' ? 'the whole market' : n) + '">' + (k === 'ALL' ? 'Market' : k) + '</button>').join('') + '</div>' +
      '<div class="fg-top"><div class="fg-dial-box"></div><div class="fg-now"><p class="fg-score" aria-live="polite">—</p><p class="fg-label"></p><p class="fg-sub"></p></div></div>' +
      '<ul class="fg-bands" aria-label="What the numbers are called"></ul>' +
      '<h3 class="fg-h">What it is made of</h3><ul class="fg-parts"></ul>' +
      '<h3 class="fg-h">One reading an hour</h3><div class="fg-hist"></div>' +
      '<p class="lm-note fg-note"></p>';
    const $ = (q) => box.querySelector(q);
    function paint(j) {
      for (const b of box.querySelectorAll('.fg-syms [data-sym]')) b.setAttribute('aria-pressed', String(b.dataset.sym === sym));
      if (!j) { $('.fg-score').textContent = '—'; $('.fg-label').textContent = 'The index could not be read. Trying again.'; return; }
      const s = j.score;
      $('.fg-dial-box').innerHTML = dialSVG(s);
      $('.fg-score').textContent = s == null ? '—' : String(Math.round(s));
      $('.fg-score').style.color = s == null ? '' : COLORS[bandOf(s)];
      $('.fg-label').textContent = s == null ? 'No reading' : j.label;
      $('.fg-sub').textContent = s == null ? j.why || '' : 'From ' + j.parts.filter((p) => p.score != null).length + ' of ' + j.parts.length + ' parts (' + j.weightRead + ' of ' + j.weightAll + ' of the weight) · read ' + new Date(j.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      $('.fg-bands').innerHTML = j.bands.map((b, i) => '<li><span class="fg-sw" style="background:' + COLORS[i] + '"></span>' + b.from + '–' + b.to + ' ' + esc(b.label) + '</li>').join('');
      $('.fg-parts').innerHTML = j.parts.map((p) => '<li class="fg-part' + (p.score == null ? ' is-off' : '') + '"><div class="fg-part-h"><b>' + esc(p.name) + '</b><span>' + (p.score == null ? 'not read' : Math.round(p.score) + ' / 100') + ' · weight ' + p.weight + '</span></div>' +
        '<div class="fg-bar" role="img" aria-label="' + esc(p.score == null ? p.name + ' was not read' : p.name + ': ' + Math.round(p.score) + ' out of 100') + '">' + (p.score == null ? '' : '<i style="left:' + p.score + '%;background:' + COLORS[bandOf(p.score)] + '"></i>') + '</div>' +
        '<p class="fg-part-r">' + esc(p.score == null ? 'Left out: ' + (p.why || 'not read') + '.' : p.reading) + '</p><p class="fg-part-w">' + esc(p.what) + ' ' + esc(p.ends.charAt(0).toUpperCase() + p.ends.slice(1)) + '.' + (p.source ? ' From ' + esc(p.source) + '.' : '') + '</p></li>').join('');
      const h = j.history || [];
      $('.fg-hist').innerHTML = h.length >= 2 ? histSVG(h) + '<p class="fg-hist-cap">' + esc(dayTime(h[0][0])) + ' to ' + esc(dayTime(h[h.length - 1][0])) + ' · ' + h.length + ' readings · the last 90 days</p>'
        : '<p class="fg-hist-cap">' + (h.length ? 'One reading so far (' + esc(dayTime(h[0][0])) + '). ' : j.collecting === false ? 'The collectors are off on this server, so no readings are kept. ' : 'No reading kept yet. ') + 'One an hour is kept from now on; nothing is back-filled.</p>';
      $('.fg-note').textContent = j.note || '';
    }
    async function load() { const mine = ++gen, j = await read(sym); if (!dead && mine === gen) paint(j); }
    box.querySelector('.fg-syms').addEventListener('click', (e) => { const b = e.target.closest('[data-sym]'); if (!b || b.dataset.sym === sym) return; sym = b.dataset.sym; load(); });
    load(); timer = setInterval(() => { if (!document.hidden) load(); }, 60e3);
    return { set(o) { if (o.sym && o.sym !== sym) { sym = o.sym; load(); } }, refresh: load, stop() { dead = true; clearInterval(timer); } };
  }
  // a small chip: the number and its name, coloured by its band
  function chip(el, sym) {
    let dead = false;
    const go = async () => { const j = await read(sym || 'ALL'); if (dead || !el.isConnected) return; const s = j && j.score;
      el.innerHTML = s == null ? '<b>—</b> <span>not read</span>' : '<b style="color:' + COLORS[bandOf(s)] + '">' + Math.round(s) + '</b> <span>' + esc(j.label) + '</span>';
      el.title = s == null ? (j && j.why) || 'The index could not be read' : 'Send Fear & Greed: ' + Math.round(s) + ' of 100, ' + j.label + '. This site’s own index. Not advice.'; };
    go(); const t = setInterval(() => { if (!document.hidden) go(); }, 60e3);
    return { stop() { dead = true; clearInterval(t); }, set(s) { sym = s; go(); } };
  }
  window.FearGreed = { mount, chip };
})();
