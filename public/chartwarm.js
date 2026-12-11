/* The live chart's first read, begun while the rest of Market Data is still loading (public/fastchart.js takes the answer).
   Only when the page is opening on the chart view, for the venue and candle width this browser last chose (mktdash.js). */
(function () {
  try {
    const q = new URLSearchParams(location.search), v = q.get('view'), h = location.hash;
    if ((v && v !== 'chart') || q.get('tab') || q.get('token') || q.get('tchain') || q.get('chain') || q.get('q') || /^#mkt-(liq|map|fg|news)$/.test(h)) return;
    let p = {}; try { p = JSON.parse(localStorage.getItem('md-chart') || '{}') || {}; } catch {}
    const venue = p.v === 2 && ['all', 'coinbase', 'kraken', 'hyperliquid'].includes(p.venue) ? p.venue : 'all';
    const tf = ['1s', '5s', '1m', '5m', '15m', '1h', '1d'].includes(p.tf) ? p.tf : '1m';
    const s = String(q.get('sym') || '').toUpperCase(), sym = ['ETH', 'BTC', 'SOL'].includes(s) ? s : 'ETH';
    window.__fcWarm = { key: sym + '|' + venue + '|' + tf, at: Date.now(),
      p: fetch('/api/live/candles?sym=' + sym + '&venue=' + venue + '&tf=' + tf, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) };
  } catch {}
})();
