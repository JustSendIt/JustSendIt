/* ===== Send Dex: one page for the Scanner and Market Data (/dex) =====
 * Owner, 2026-11-29: "combine all the scanner and the market data page into the best Send UI/UX comparatively to all other sites
 * in the world … so that Robinhood users have the best access to on-chain data and charts and in wallet trading, non custodial".
 * The page is the two pages' parts in one place (dex.html): the Scanner's search on top (scanner.js), the market at a glance, and one
 * row of views over Market Data's lists and main view (market.js), the New Pairs radar (newpairs.js) and the bubble map (market.js).
 * This file only switches the views:
 *   - Trending, Chains, RWAs, Watchlist and Calls are Market Data's own tabs (Top tokens, Top chains, …), picked through
 *     window.MarketDex; Market Data's tab row stays in the page for its script, out of sight.
 *   - New Pairs is the radar: scanner.js gates it for members and parks it while another view shows (window.SendScanner).
 *   - Market Map is the bubble map, read the first time its view opens.
 * The view is in the address as ?view= (a shared link opens on it); the old addresses' keys still work — /market?tab=rwa and
 * /newpairs?tab=new arrive here through the server's redirect with their query, and open on RWAs and New Pairs.
 * CSP-safe: addEventListener only. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const bar = $('dex-tabs');
  if (!bar) return;
  const tabs = [...bar.querySelectorAll('.dex-tab[data-view]')];
  const panels = { markets: $('dex-v-markets'), map: $('dex-v-map'), new: $('dex-v-new') };
  // each view: the panel it shows and, for Market Data's lists, the tab it picks there
  const VIEWS = {
    trending: { panel: 'markets', tab: 'tokens' }, chains: { panel: 'markets', tab: 'chains' }, rwa: { panel: 'markets', tab: 'rwa' },
    watch: { panel: 'markets', tab: 'watch' }, calls: { panel: 'markets', tab: 'calls' }, new: { panel: 'new' }, map: { panel: 'map' },
  };
  const viewOfTab = (t) => Object.keys(VIEWS).find((k) => VIEWS[k].tab === t) || null;
  let view = null;
  // the row stays under the nav while the page scrolls (dex.css): anything scrolled to must land below both, so its height is
  // published as --dex-tabs-h while it is sticky (0 on a short landscape phone, where it scrolls away), as dashtabs.js does --dtabs-h
  const fitBar = () => { try { const on = getComputedStyle(bar).position === 'sticky'; document.documentElement.style.setProperty('--dex-tabs-h', on ? Math.round(bar.getBoundingClientRect().height) + 'px' : '0px'); } catch {} };
  fitBar();
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitBar).observe(bar);
  addEventListener('resize', fitBar);

  // the view an address asks for: ?view=, else an old page's tab (?tab=rwa|watch|calls from Market Data, ?tab=new from the Scanner)
  function wanted() {
    const q = new URLSearchParams(location.search);
    const v = q.get('view'), t = q.get('tab');
    if (VIEWS[v]) return v;
    if (t === 'new') return 'new';
    if (viewOfTab(t)) return viewOfTab(t);
    return 'trending';
  }
  function writeView(v) {
    try {
      const u = new URL(location.href);
      u.searchParams.set('view', v);
      if (u.searchParams.get('tab') === 'new') u.searchParams.delete('tab');   // the Scanner's old key, said now by view=new
      const next = u.pathname + u.search + u.hash;
      if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next);
    } catch {}
  }
  function setView(v, opts) {
    opts = opts || {};
    if (!VIEWS[v]) v = 'trending';
    const was = view; view = v;
    const want = VIEWS[v];
    tabs.forEach((t) => { const on = t.dataset.view === v; t.classList.toggle('is-on', on); t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; if (on && opts.focus) t.focus(); });
    for (const k of Object.keys(panels)) if (panels[k]) panels[k].hidden = k !== want.panel;
    const p = panels[want.panel]; if (p) p.setAttribute('aria-labelledby', 'dex-tab-' + v);
    // Market Data pushes RWAs, Watchlist and Calls into the address itself, with this view in it (window.SendDexView); the view is
    // written after, onto whatever entry is current then — written before, it rewrote the entry being left, and Back went wrong
    if (want.tab && window.MarketDex) MarketDex.pickTab(want.tab);
    if (opts.write !== false) writeView(v);
    if (window.SendScanner && (v === 'new' || was === 'new' || was === null)) SendScanner.show(v === 'new' ? 'new' : 'scan');   // the radar runs only while its view shows
    if (v === 'map' && window.MarketDex) MarketDex.openMap();
    if (opts.say && window.announce) announce(tabs.find((t) => t.dataset.view === v).textContent.replace(/^\W+/, '') + ' view.');
  }

  tabs.forEach((t) => t.addEventListener('click', () => { if (t.dataset.view !== view) setView(t.dataset.view, { say: false }); }));
  // the arrow keys move along the row, as a tablist promises (Home and End to its ends)
  bar.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const i = tabs.findIndex((t) => t.dataset.view === view);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    setView(tabs[n].dataset.view, { focus: true, say: true });
  });
  // a tab Market Data picks for itself (a glance tile, Back to an address with tab=…) brings its view along. Market Data is mid-way
  // through its own change here (its push, if any, comes after this event), so the view goes into the address once that is done
  document.addEventListener('market:tab', (e) => {
    const v = viewOfTab(e.detail && e.detail.tab);
    if (v && v !== view && VIEWS[view] && (VIEWS[view].panel !== 'markets' || VIEWS[view].tab !== e.detail.tab)) { setView(v, { write: false }); setTimeout(() => writeView(view), 0); }
  });
  window.SendDexView = () => view;
  // the glance's map tile, and a chain opened from the glance into the main view
  document.addEventListener('market:want-map', () => { if (view !== 'map') setView('map'); });
  const glance = $('mkt-glance-grid');
  if (glance) glance.addEventListener('click', (e) => {
    const b = e.target.closest('[data-glance="chain"]');
    if (b && VIEWS[view].panel !== 'markets') setView(viewOfTab(window.MarketDex ? MarketDex.tab() : 'tokens') || 'trending');
  }, true);
  // Back and Forward across Market Data's own entries (tab=rwa and the like) or a shared ?view=: the row follows the address
  window.addEventListener('popstate', () => { const v = wanted(); if (v !== view) setView(v, { write: false }); });

  /* A link to a scan on this page — a list's or the main view's "Scan it", a token named in a reading — scans here, at the top, rather
     than loading the page again; the token's full dashboard lands under the search, with the swap button on it. A new-tab click
     keeps its new tab, and a link inside a popup (the token popup's "Full page") still goes the long way, closing the popup. */
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !window.SendScanner) return;
    const a = e.target.closest && e.target.closest('a[href^="/dex?scan="]');
    if (!a || a.target === '_blank' || a.closest('[role="dialog"]')) return;
    let u; try { u = new URL(a.href); } catch { return; }
    const addr = u.searchParams.get('scan'), chain = u.searchParams.get('chain');
    if (!addr) return;
    e.preventDefault();
    const box = $('sc-scan'), still = window.prefersReduced ? prefersReduced() : false;
    if (box) { try { box.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' }); } catch { box.scrollIntoView(); } }
    SendScanner.scan(addr, ['robinhood', 'ethereum', 'solana'].includes(chain) ? chain : 'auto');
  });

  setView(wanted(), { write: true });
})();
