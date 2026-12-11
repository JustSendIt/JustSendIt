/* ===== Market Data as a trading dashboard (/market) =====
 * Owner, 2026-12-09: "take everything on the market data page and make it the best UI/UX trading dashboard with the features
 * accessible through side tabs. With the chart of ETH as the main view and all the data easily accessible for all coins that we
 * have been tracking."
 * The page is the same parts in one frame: a rail of side tabs (a scrolling row on a phone) and one view at a time.
 *   - Chart is the main view: the live chart (fastchart.js), on ETH unless the address names BTC or SOL, with each coin's
 *     live price on its button (owner, 2026-12-11) and that coin's figures under it (the Liquidity Map's perps figures and the Fear & Greed chip).
 *   - Fear & Greed is the index (fgpage.js). Liquidity is the heat map (liqmap.js, mounted by liqpage.js while its view shows).
 *   - Market map is the bubble map, read the first time its view opens (market.js, through window.MarketDex).
 *   - News is the news reader (newspage.js): stories with their sources, read while its view shows; an open story is ?story=.
 *   - Chains, Tokens, RWAs, Watchlist and Calls are Market Data's own lists and main view; Search is its search box.
 * The view is in the address as ?view= (and the chart's coin as ?sym=), so a link opens where it was copied. Old links keep
 * working: ?tab=rwa|watch|calls, ?token=, ?chain= open their list, #mkt-liq the Liquidity view and #mkt-map the map.
 * Only what is on screen runs: the chart's stream, the map's polling and the index's reads stop when their view is left.
 * CSP-safe: addEventListener only. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const rail = $('md-rail');
  if (!rail) return;
  const tabs = [...rail.querySelectorAll('.md-tab[data-view]')];
  const panels = { chart: $('md-v-chart'), fg: $('md-v-fg'), liq: $('md-v-liq'), map: $('md-v-map'), news: $('md-v-news'), markets: $('md-v-markets') };
  const VIEWS = {
    chart: { panel: 'chart' }, fg: { panel: 'fg' }, liq: { panel: 'liq' }, map: { panel: 'map' }, news: { panel: 'news' },
    chains: { panel: 'markets', tab: 'chains' }, tokens: { panel: 'markets', tab: 'tokens' }, rwa: { panel: 'markets', tab: 'rwa' },
    watch: { panel: 'markets', tab: 'watch' }, calls: { panel: 'markets', tab: 'calls' }, search: { panel: 'markets', focus: 'mkt-q' },
  };
  const SYMS = ['ETH', 'BTC', 'SOL'], NAMES = { ETH: 'Ethereum', BTC: 'Bitcoin', SOL: 'Solana' };
  const viewOfTab = (t) => Object.keys(VIEWS).find((k) => VIEWS[k].tab === t) || null;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const big = (n) => (n == null || !Number.isFinite(n) ? '—' : '$' + (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : n.toFixed(0)));
  let view = null, sym = 'ETH', chart = null, fg = null, news = null, chip = null, statT = null;
  // what this browser last chose for the chart's venue and candle width (never the coin: the page opens on ETH)
  const pref = { get() { try { const j = JSON.parse(localStorage.getItem('md-chart') || '{}'); return { venue: j.v === 2 && ['all', 'coinbase', 'kraken', 'hyperliquid'].includes(j.venue) ? j.venue : 'all', tf: ['1s', '5s', '1m', '5m', '15m', '1h', '1d'].includes(j.tf) ? j.tf : '1m' }; } catch { return { venue: 'all', tf: '1m' }; } },
    set(o) { try { localStorage.setItem('md-chart', JSON.stringify({ v: 2, venue: o.venue, tf: o.tf })); } catch {} } };

  // the rail sits under the nav while the page scrolls: anything scrolled to must land below both
  const fitRail = () => { try { const cs = getComputedStyle(rail), row = cs.position === 'sticky' && cs.flexDirection !== 'column'; document.documentElement.style.setProperty('--md-rail-h', row ? Math.round(rail.getBoundingClientRect().height) + 'px' : '0px'); } catch {} };
  fitRail();
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitRail).observe(rail);
  addEventListener('resize', fitRail);

  function wanted() {
    const q = new URLSearchParams(location.search), v = q.get('view'), t = q.get('tab'), h = location.hash;
    if (VIEWS[v]) return v;
    if (viewOfTab(t)) return viewOfTab(t);
    if (q.get('token') || q.get('tchain')) return 'tokens';
    if (q.get('chain') || q.get('q')) return q.get('q') ? 'search' : 'chains';
    if (h === '#mkt-liq') return 'liq';
    if (h === '#mkt-map') return 'map';
    if (h === '#mkt-fg') return 'fg';
    if (h === '#mkt-news') return 'news';
    return 'chart';
  }
  function wantedSym() { const s = String(new URLSearchParams(location.search).get('sym') || '').toUpperCase(); return SYMS.includes(s) ? s : 'ETH'; }
  // Market Data's own address words: they name what its lists and main view show, so they go when another view is on screen
  const MKT_KEYS = ['chain', 'token', 'window', 'from', 'to', 'tchain', 'tab', 'rview', 'rsort', 'rdir', 'rkind', 'rissuer', 'cwin', 'q'];
  const TITLES = { fg: 'Fear & Greed Index', liq: 'Liquidity Map', map: 'Market map', news: 'News' }, TAIL = ' · Market Data — Just Send It';
  function writeTitle() { const mk = VIEWS[view].panel === 'markets'; document.title = mk ? ((window.MarketDex && MarketDex.title && MarketDex.title()) || 'Market Data — Just Send It') : (view === 'chart' ? sym + ' live chart' : TITLES[view]) + TAIL; }
  function writeView() {
    writeTitle();
    try {
      if (VIEWS[view].panel === 'markets' && window.MarketDex && MarketDex.sync) return MarketDex.sync();   // market.js writes the lists' address, this view in it
      const u = new URL(location.href);
      for (const k of MKT_KEYS) u.searchParams.delete(k);
      if (view !== 'news') u.searchParams.delete('story');   // an open story belongs to the News view (newspage.js writes it)
      if (view === 'chart') u.searchParams.delete('view'); else u.searchParams.set('view', view);
      if (view === 'chart' && sym !== 'ETH') u.searchParams.set('sym', sym); else u.searchParams.delete('sym');
      if (['#mkt-liq', '#mkt-map', '#mkt-fg', '#mkt-news'].includes(u.hash)) u.hash = '';
      const next = u.pathname + u.search + u.hash;
      if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next);
    } catch {}
  }

  /* ----- the chart view: the coin, the live chart, the coin's figures ----- */
  function paintSyms() { for (const b of document.querySelectorAll('#md-syms [data-sym]')) b.setAttribute('aria-pressed', String(b.dataset.sym === sym)); const h = $('md-chart-h'); if (h) h.textContent = NAMES[sym] + ' (' + sym + ')'; }
  /* every coin's price on its button, from the source being charted (the average, or the one venue picked), so a button and the
     chart's own price never disagree. A price that stops arriving goes back to a dash: an old one is not the price. */
  const QUOTE_MS = 15e3;
  let quotes = { venue: null, at: 0, px: {}, main: null };
  function paintPx() {
    const fresh = Date.now() - quotes.at < QUOTE_MS;
    for (const b of document.querySelectorAll('#md-syms [data-sym]')) {
      const el = b.querySelector('.md-px'), s = b.dataset.sym, p = s === sym && quotes.main != null ? quotes.main : fresh ? quotes.px[s] : null;
      if (el && window.FastChart) { const t = FastChart.px(p == null ? null : p); if (el.textContent !== t) el.textContent = t; }
    }
  }
  function source(venue) { if (quotes.venue !== venue) quotes = { venue, at: 0, px: {}, main: null }; }
  function onPrices(e) { source(e.venue); quotes.px = e.prices || {}; quotes.at = Date.now(); paintPx(); }
  function onPrice(e) { source(e.venue); quotes.main = e.sym === sym ? e.price : null; paintPx(); }   // the charted coin: the price over its chart
  async function stats() {
    const box = $('md-stats'); if (!box) return;
    let j = null; try { const r = await fetch('/api/liquidity/markets', { credentials: 'same-origin' }); j = r.ok ? await r.json() : null; } catch {}
    if (view !== 'chart') return;
    const m = j && (j.markets || []).find((x) => x.sym === sym), f = m ? m.fundingPct8h : null;
    const fact = (label, value, sub) => '<div class="lm-fact"><span>' + esc(label) + '</span><b>' + value + '</b><small>' + esc(sub) + '</small></div>';
    box.innerHTML =
      fact('24 h range', m && m.low != null ? '$' + Number(m.low).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' – $' + Number(m.high).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—', m && m.low != null ? 'this site’s own readings' : 'not read yet') +
      fact('24 h change', m && m.changePct != null ? '<span class="' + (m.changePct >= 0 ? 'lm-bid' : 'lm-ask') + '">' + (m.changePct >= 0 ? '+' : '') + m.changePct.toFixed(2) + '%</span>' : '—', m && m.changePct != null ? 'median of three tickers' : (m && m.changeWhy) || 'not read yet') +
      fact('Funding, 8 h', f == null ? '—' : (f > 0 ? '+' : '') + f.toFixed(4) + '%', f == null ? 'not read yet' : f > 0 ? 'longs pay shorts' : f < 0 ? 'shorts pay longs' : 'flat') +
      fact('Open interest', big(m ? m.openInterestUsd : null), 'perp venues that publish it') +
      '<button type="button" class="lm-fact md-fg-chip" id="md-fg-chip" data-tip="Opens the Send Fear &amp; Greed Index"><span>Fear &amp; Greed · ' + esc(sym) + '</span><b class="md-fg-now">—</b><small>this site’s own index</small></button>';
    if (chip) chip.stop();
    chip = window.FearGreed ? FearGreed.chip(box.querySelector('.md-fg-now'), sym) : null;
  }
  function chartOn() {
    paintSyms();
    const host = $('md-chart');
    if (host && !chart && window.FastChart) { const p = pref.get(); chart = FastChart.mount(host, { sym, venue: p.venue, tf: p.tf, onPrice, onPrices }); host.addEventListener('click', savePref); }
    else if (chart) chart.set({ sym });
    stats(); clearInterval(statT); statT = setInterval(() => { if (!document.hidden) stats(); }, 30e3);
  }
  function savePref() { if (chart) pref.set(chart.get()); }
  function chartOff() { clearInterval(statT); statT = null; if (chip) { chip.stop(); chip = null; } if (chart) { savePref(); chart.stop(); chart = null; const host = $('md-chart'); if (host) { host.removeEventListener('click', savePref); host.innerHTML = ''; } } }
  function setSym(s) { if (!SYMS.includes(s) || s === sym) return; sym = s; quotes.main = null; paintSyms(); paintPx(); if (chart) chart.set({ sym }); stats(); writeView(); }

  function setView(v, opts) {
    opts = opts || {};
    if (!VIEWS[v]) v = 'chart';
    const was = view; view = v;
    const want = VIEWS[v];
    tabs.forEach((t) => { const on = t.dataset.view === v; t.classList.toggle('is-on', on); t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; if (on && opts.focus) t.focus(); if (on && t.scrollIntoView && rail.scrollWidth > rail.clientWidth) { try { t.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch {} } });
    for (const k of Object.keys(panels)) if (panels[k]) panels[k].hidden = k !== want.panel;
    const p = panels[want.panel]; if (p) p.setAttribute('aria-labelledby', 'md-tab-' + v);
    // Market Data pushes RWAs, Watchlist and Calls into the address itself, with this view in it (window.SendDexView)
    if (want.tab && window.MarketDex) MarketDex.pickTab(want.tab);
    if (opts.write !== false) writeView(); else writeTitle();
    if (v === 'chart') chartOn(); else if (was === 'chart') chartOff();
    if (v === 'fg') { const host = $('md-fg'); if (host && !fg && window.FearGreed) fg = FearGreed.mount(host, { sym: 'ALL' }); } else if (fg) { fg.stop(); fg = null; const host = $('md-fg'); if (host) host.innerHTML = ''; }
    if (v === 'news') { const host = $('md-news'); if (host && !news && window.NewsDesk) news = NewsDesk.mount(host); } else if (news) { news.stop(); news = null; const host = $('md-news'); if (host) host.innerHTML = ''; }
    if (v === 'map' && window.MarketDex) MarketDex.openMap();
    document.dispatchEvent(new CustomEvent('mktdash:view', { detail: { view: v, was } }));   // liqpage.js runs the heat map only while its view shows
    // a press on Search goes to the search box; the arrow keys stay on the rail
    if (want.focus && opts.user && !opts.focus) { const f = $(want.focus); if (f) { try { f.focus({ preventScroll: true }); } catch { f.focus(); } } }
    if (opts.user && was !== null && matchMedia('(max-width: 1023px)').matches) { const m = $('md-main'); if (m) { try { m.scrollIntoView({ block: 'start', behavior: 'auto' }); } catch {} } }
    if (opts.say && window.announce) announce(tabs.find((t) => t.dataset.view === v).textContent.trim() + ' view.');
  }

  tabs.forEach((t) => t.addEventListener('click', () => { if (t.dataset.view !== view) setView(t.dataset.view, { user: true }); else if (VIEWS[view].focus) { const f = $(VIEWS[view].focus); if (f) f.focus(); } }));
  // the arrow keys move along the rail, as a tablist promises (Home and End to its ends)
  rail.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const i = tabs.findIndex((t) => t.dataset.view === view);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    setView(tabs[n].dataset.view, { focus: true, say: true, user: true });
  });
  const syms = $('md-syms');
  if (syms) syms.addEventListener('click', (e) => { const b = e.target.closest('[data-sym]'); if (b) setSym(b.dataset.sym); const more = e.target.closest('[data-go]'); if (more) setView(more.dataset.go, { user: true }); });
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#md-fg-chip')) setView('fg', { user: true }); });
  // a tab Market Data picks for itself (a glance tile, Back to an address with tab=…) brings its view along
  document.addEventListener('market:tab', (e) => {
    const v = viewOfTab(e.detail && e.detail.tab);
    if (v && v !== view && VIEWS[view] && (VIEWS[view].panel !== 'markets' || (VIEWS[view].tab && VIEWS[view].tab !== e.detail.tab))) { setView(v, { write: false }); setTimeout(writeView, 0); }
  });
  window.SendDexView = () => (view === 'chart' ? '' : view);   // market.js writes it into its own addresses (chart is the default, so it is left out)
  document.addEventListener('market:want-map', () => { if (view !== 'map') setView('map', { user: true }); });
  // a chain opened from a glance tile, or anything else opened into the main view, shows the lists and that view
  document.addEventListener('market:open', () => { if (VIEWS[view].panel !== 'markets') { setView(viewOfTab(window.MarketDex ? MarketDex.tab() : 'chains') || 'chains', { write: false }); setTimeout(writeView, 0); } });
  window.addEventListener('popstate', () => { const v = wanted(), s = wantedSym(); if (s !== sym) { sym = s; paintSyms(); if (chart) chart.set({ sym }); } if (v !== view) setView(v, { write: false }); });
  window.addEventListener('hashchange', () => { const h = location.hash; if (h === '#mkt-liq') setView('liq'); else if (h === '#mkt-map') setView('map'); else if (h === '#mkt-fg') setView('fg'); else if (h === '#mkt-news') setView('news'); });

  sym = wantedSym();
  setView(wanted(), { write: true });
  window.MarketDash = { view: () => view, setView: (v) => setView(v, { user: true }), sym: () => sym, markets: () => VIEWS[view].panel === 'markets' };
})();
