/* ===== Market Data's Liquidity Map: mounts liqmap.js on #mkt-liq-map and switches its market =====
   On the dashboard (mktdash.js) the map runs only while its view shows: it is mounted when the Liquidity tab opens and stopped
   when it is left, so a visitor on the chart is not polling a heat map nobody sees. It opens on ETH, the dashboard's main coin.

   Long or short, by coin (owner, 2026-12-09: "show big green or red balls depending on how much liquidity is long or short, so
   if more people are long then its a green ball and the size scales depending on the overall liquidity in leverage"). One ball
   a coin over the map, from /api/liquidity/markets, read again each minute while the view shows:
     colour  green when more OKX accounts are net long than net short, red when more are short, brighter the more one-sided
             (full colour from 65% one way). OKX's account count is the one public long/short reading: in dollars every
             leveraged position has a long side and a short side of the same size, so only the count of accounts can lean.
     size    the ball's AREA follows open interest (the dollars in open leveraged positions on the perp venues that publish
             it), against the largest of the three coins. Never under 30% across, so the smallest can still be seen.
   A reading that has not come is said so: a grey ball for no long/short, a dashed ring for no open interest. Never a guess.
   A ball is also a button: it shows that coin on the map. */
(function () {
  const UP = [198, 240, 0], DOWN = [255, 93, 93], DULL = [70, 78, 62], MIN_F = 0.3, FULL_AT = 15;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const big = (n) => '$' + (n >= 1e9 ? (n / 1e9).toFixed(n >= 1e10 ? 1 : 2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(0) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : n.toFixed(0));
  // how wide a ball is, as a share of the widest: its area follows open interest. Null when open interest has not been read
  function size(oi, most) { return oi > 0 && most > 0 ? Math.max(MIN_F, Math.min(1, Math.sqrt(oi / most))) : null; }
  // which way the accounts lean, by how much, and the ball's colour. Null when the share has not been read
  function lean(longPct) {
    if (!(longPct > 0 && longPct < 100)) return null;
    const dir = longPct > 50 ? 'long' : longPct < 50 ? 'short' : 'even', strength = Math.min(1, Math.abs(longPct - 50) / FULL_AT);
    const to = dir === 'long' ? UP : dir === 'short' ? DOWN : DULL, t = dir === 'even' ? 0 : 0.45 + 0.55 * strength;
    return { dir, pct: dir === 'short' ? 100 - longPct : longPct, strength, colour: 'rgb(' + DULL.map((c, i) => Math.round(c + (to[i] - c) * t)).join(',') + ')' };
  }
  function ballsHtml(ms, picked) {
    const most = Math.max(0, ...ms.map((m) => m.openInterestUsd || 0));
    return ms.map((m) => {
      const l = lean(m.longShort ? m.longShort.longPct : null), f = size(m.openInterestUsd, most);
      const words = !l ? 'long or short: not read' : l.dir === 'even' ? 'even: 50% long' : (l.dir === 'long' ? '▲ ' : '▼ ') + l.pct.toFixed(1) + '% ' + l.dir;
      const more = (l ? m.longShort.longPct.toFixed(1) + '% of OKX accounts are long' : 'OKX has not answered for long or short') + '. ' +
        (f ? 'Open interest ' + big(m.openInterestUsd) + ' on ' + (m.openInterestVenues || []).join(', ') : 'No venue has given its open interest yet');
      return '<button type="button" class="lb-item" data-ball="' + esc(m.sym) + '" aria-pressed="' + (m.sym === picked) + '" data-tip="Shows ' + esc(m.name) + ' on the map. ' + esc(more) + '">' +
        '<span class="lb-stage" aria-hidden="true"><span class="lb-ball' + (l ? '' : ' lb-unread') + (f ? '' : ' lb-nosize') + '" style="--f:' + (f || MIN_F).toFixed(3) + (l ? ';--c:' + l.colour : '') + '"></span></span>' +
        '<b class="lb-sym">' + esc(m.sym) + '</b>' +
        '<span class="lb-lean' + (l && l.dir !== 'even' ? ' lb-' + l.dir : '') + '">' + words + '</span>' +
        '<span class="lb-oi">' + (f ? big(m.openInterestUsd) + ' leveraged' : 'leverage: not read') + '</span></button>';
    }).join('');
  }
  /* ----- the same balls along a chart's price -----
     Owner, 2026-12-11: "Have the Liquidity balls also show on the chart line as well." The live chart (fastchart.js) and the
     Liquidity Map (liqmap.js) each attach one of these. A ball sits on the price at a moment and is that moment's own reading
     from /api/liquidity/lean: OKX's accounts for the colour, OKX's open interest for the size, against the largest of the three
     coins. The newest reading rides the price now, with its share written over it. As many are drawn as fit without touching,
     on round times, so they hold still while the chart is dragged. Each carries an arrow: its colour is not the only sign.
     attach({ sym, per, redraw }): .draw(ctx, g) with g = { W, right, bottom, fs, at(t) → {x, y} or null, live: {x, y} or null } */
  const PER = { '5m': 5 * 60e3, '1h': 3600e3, '1d': 86400e3 }, STEPS = [1, 2, 3, 4, 6, 12, 24, 48, 96, 144, 288], KEY = 'jsi:chart-balls';
  let shown = true; try { shown = localStorage.getItem(KEY) !== '0'; } catch {}
  const isOn = () => shown;
  function setOn(v) { shown = !!v; try { if (shown) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '0'); } catch {} }
  const arrow = (l) => (l.dir === 'long' ? '▲ ' : l.dir === 'short' ? '▼ ' : '');
  const says = (l) => (l.dir === 'even' ? 'even: 50% long' : arrow(l) + l.pct.toFixed(1) + '% ' + l.dir);
  // one reading in how many is drawn, when readings stand `px` apart and a ball needs `room`
  const stride = (px, room) => STEPS.find((k) => k * px >= room) || Math.ceil(room / Math.max(px, 1e-6));
  function attach(o) {
    let rows = [], most = null, key = '', timer = null, dead = false, hits = [], tries = 0;
    const last = () => rows[rows.length - 1] || null;
    async function poll() {
      clearTimeout(timer); if (dead || !shown) return;
      const k = o.sym() + '&per=' + o.per();
      if (k !== key) { key = k; rows = []; hits = []; tries = 0; }
      if (!document.hidden) try {
        const r = await fetch('/api/liquidity/lean?sym=' + k + (rows.length ? '&since=' + (last()[0] - 1) : ''), { credentials: 'same-origin' }), j = r.ok ? await r.json() : null;
        if (dead || k !== key) return;   // another coin or another width was asked for meanwhile
        if (j && Array.isArray(j.rows)) {
          const from = j.rows.length ? j.rows[0][0] : Infinity;
          rows = rows.filter((x) => x[0] < from).concat(j.rows).slice(-1500); most = j.most || null; o.redraw();
        }
      } catch {}
      if (dead || k !== key) return;
      timer = setTimeout(poll, rows.length || ++tries > 6 ? 60e3 : 6e3);   // the first read after a start can take a few seconds
    }
    function paint(ctx, x, y, r, l, sized, glow) {
      ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      if (!sized) { ctx.fillStyle = 'rgba(2,3,1,0.7)'; ctx.fill(); ctx.setLineDash([3, 3]); ctx.lineWidth = 2; ctx.strokeStyle = l.colour; ctx.stroke(); ctx.restore(); return; }
      if (glow) { ctx.shadowColor = l.colour; ctx.shadowBlur = r; }
      ctx.fillStyle = l.colour; ctx.fill(); ctx.shadowBlur = 0;
      const g = ctx.createRadialGradient(x - r * 0.32, y - r * 0.4, 0, x - r * 0.32, y - r * 0.4, r * 0.9);
      g.addColorStop(0, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(2,3,1,0.9)'; ctx.stroke();
      if (l.dir !== 'even') { const a = r * 0.46, up = l.dir === 'long' ? -1 : 1; ctx.beginPath(); ctx.moveTo(x, y + up * a); ctx.lineTo(x - a, y - up * a * 0.7); ctx.lineTo(x + a, y - up * a * 0.7); ctx.closePath(); ctx.fillStyle = 'rgba(2,3,1,0.85)'; ctx.fill(); }
      ctx.restore();
    }
    function draw(ctx, g) {
      hits = [];
      const end = last(); if (!shown || !end || key !== o.sym() + '&per=' + o.per()) return;
      const per = PER[o.per()], R = Math.max(16, Math.min(22, g.fs * 1.3)), wide = (oi) => { const f = size(oi, most); return Math.max(6, R * (f || MIN_F)); };   // never too small for its arrow
      const room = Math.max(26, wide(end[2]) * 2.9), k = stride((per / (g.W.t1 - g.W.t0)) * g.right, room);
      // the newest reading, on the price now: only while it is still a reading of now
      const age = Date.now() - end[0], live = g.live && end && age < Math.max(3 * per, 3600e3) && lean(end[1]) ? { x: Math.min(g.live.x, g.right - wide(end[2]) - 3), y: g.live.y, r: wide(end[2]), row: end, live: true } : null;
      for (const row of rows) {
        if (row[0] < g.W.t0 || row[0] > g.W.t1 || Math.floor(row[0] / per) % k) continue;
        const at = g.at(row[0]); if (!at || !lean(row[1])) continue;
        if (at.x < 4 || at.x > g.right - 4 || (live && Math.abs(at.x - live.x) < room)) continue;
        hits.push({ x: at.x, y: at.y, r: wide(row[2]), row });
      }
      let tag = null;
      if (live) {   // the newest one's share is written over it (under it near the top), and no other ball is drawn under the words
        const text = says(lean(end[1])); ctx.font = '800 ' + g.fs + 'px Rubik, system-ui, sans-serif';
        const tw = ctx.measureText(text).width + 12, th = Math.round(g.fs * 1.5), tx = Math.min(g.right - 4, live.x + tw / 2) - tw, over = live.y - live.r - 6 - th, ty = over > 2 ? over : live.y + live.r + 6;
        tag = { text, x: tx, y: ty, w: tw, h: th };
        hits = hits.filter((h) => h.x + h.r < tx || h.x - h.r > tx + tw || h.y + h.r < ty || h.y - h.r > ty + th);
        hits.push(live);
      }
      for (const h of hits) paint(ctx, h.x, h.y, h.r, lean(h.row[1]), !!size(h.row[2], most), !!h.live);
      if (tag) {
        const dir = lean(end[1]).dir; ctx.save(); ctx.font = '800 ' + g.fs + 'px Rubik, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(2,3,1,0.8)'; ctx.fillRect(tag.x, tag.y, tag.w, tag.h); ctx.fillStyle = dir === 'short' ? '#ff5d5d' : dir === 'long' ? '#c6f000' : '#f2f6ec'; ctx.fillText(tag.text, tag.x + 6, tag.y + tag.h / 2); ctx.restore();
      }
    }
    function tipAt(x, y) {
      let best = null, near = Infinity;
      for (const h of hits) { const d = Math.hypot(h.x - x, h.y - y); if (d <= Math.max(h.r + 3, 12) && d < near) { best = h; near = d; } }
      if (!best) return null;
      const [t, pct, oi] = best.row, l = lean(pct), d = new Date(t), today = d.toDateString() === new Date().toDateString();
      const when = o.per() === '1d' ? d.toLocaleDateString([], { month: 'short', day: 'numeric' }) : d.toLocaleString([], Object.assign(today ? {} : { month: 'short', day: 'numeric' }, { hour: 'numeric', minute: '2-digit' }));
      return { html: '<b>' + says(l) + '</b><br>' + esc(when) + ' · OKX accounts<br><i>' + (oi ? big(oi) + ' leveraged on OKX' : 'leverage: not read') + '</i>' };
    }
    poll();
    return { draw, tipAt, refresh: () => { if (o.sym() + '&per=' + o.per() !== key || !timer) poll(); }, flip: () => { if (shown) poll(); else { clearTimeout(timer); timer = null; hits = []; } o.redraw(); },
      says: () => { const e = last(), l = shown && e ? lean(e[1]) : null; return l ? ' ' + e[1].toFixed(1) + '% of OKX accounts are long.' : ''; }, stop: () => { dead = true; clearTimeout(timer); } };
  }
  window.LiqBalls = { size, lean, html: ballsHtml, MIN_F, FULL_AT, attach, stride, isOn, setOn, KEY };

  const box = document.getElementById('mkt-liq-map'), syms = document.getElementById('mkt-liq-syms'), balls = document.getElementById('mkt-liq-balls');
  if (!box || !syms || !window.LiqMap) return;
  let map = null, sym = 'ETH', watching = false, ballT = null, got = false;
  async function readBalls() {
    clearTimeout(ballT); if (!balls || !watching) return;
    try {
      const r = await fetch('/api/liquidity/markets', { credentials: 'same-origin' }), j = r.ok ? await r.json() : null;
      if (watching && j && Array.isArray(j.markets) && j.markets.length) { balls.innerHTML = ballsHtml(j.markets, sym); got = true; }
      else if (watching && !got) balls.innerHTML = '<p class="lb-wait">Long and short could not be read just now. Trying again in a minute.</p>';
    } catch { if (watching && !got) balls.innerHTML = '<p class="lb-wait">Long and short could not be read just now. Trying again in a minute.</p>'; }
    if (watching) ballT = setTimeout(readBalls, 60e3);
  }
  const on = () => { if (!map) map = LiqMap.mount(box, { sym, balls: true }); if (!watching) { watching = true; readBalls(); } };
  const off = () => { if (map) { map.stop(); map = null; box.innerHTML = ''; } watching = false; clearTimeout(ballT); };
  syms.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sym]'); if (!b) return;
    for (const x of syms.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    sym = b.dataset.sym; if (map) map.set({ sym });
    if (balls) for (const x of balls.querySelectorAll('[data-ball]')) x.setAttribute('aria-pressed', String(x.dataset.ball === sym));
  });
  // a ball shows its coin on the map: the same as pressing the coin's own button
  if (balls) balls.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ball]'), s = b && syms.querySelector('button[data-sym="' + b.dataset.ball + '"]');
    if (s) s.click();
  });
  if (document.getElementById('md-rail')) document.addEventListener('mktdash:view', (e) => { if (e.detail && e.detail.view === 'liq') on(); else off(); });
  else on();
})();
