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
  window.LiqBalls = { size, lean, html: ballsHtml, MIN_F, FULL_AT };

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
  const on = () => { if (!map) map = LiqMap.mount(box, { sym }); if (!watching) { watching = true; readBalls(); } };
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
