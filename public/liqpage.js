/* ===== Market Data's Liquidity Map: mounts liqmap.js on #mkt-liq-map and switches its market =====
   On the dashboard (mktdash.js) the map runs only while its view shows: it is mounted when the Liquidity tab opens and stopped
   when it is left, so a visitor on the chart is not polling a heat map nobody sees. It opens on ETH, the dashboard's main coin. */
(function () {
  const box = document.getElementById('mkt-liq-map'), syms = document.getElementById('mkt-liq-syms');
  if (!box || !syms || !window.LiqMap) return;
  let map = null, sym = 'ETH';
  const on = () => { if (!map) map = LiqMap.mount(box, { sym }); };
  const off = () => { if (map) { map.stop(); map = null; box.innerHTML = ''; } };
  syms.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sym]'); if (!b) return;
    for (const x of syms.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    sym = b.dataset.sym; if (map) map.set({ sym });
  });
  if (document.getElementById('md-rail')) document.addEventListener('mktdash:view', (e) => { if (e.detail && e.detail.view === 'liq') on(); else off(); });
  else on();
})();
