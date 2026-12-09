/* ===== Market Data's Liquidity Map: mounts liqmap.js on #mkt-liq-map and switches its market ===== */
(function () {
  const box = document.getElementById('mkt-liq-map'), syms = document.getElementById('mkt-liq-syms');
  if (!box || !syms || !window.LiqMap) return;
  const map = LiqMap.mount(box, { sym: 'BTC' });
  syms.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sym]'); if (!b) return;
    for (const x of syms.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    map.set({ sym: b.dataset.sym });
  });
})();
