/* ===== Paper Perps (the ⚡ Perps tab of /paper): pretend longs and shorts on BTC, ETH and SOL, played with Send Power =====
   lib/perps.js serves /api/perps/…; the chart is the Liquidity Map (liqmap.js). Nothing here is a trade: see the rules list on the page. */
(function () {
  const $ = (id) => document.getElementById(id);
  if (!$('pb-perps')) return;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sp = (n) => n == null || !Number.isFinite(n) ? '—' : (n < 0 ? '−' : '') + Math.abs(Math.round(n)).toLocaleString('en-US');
  const px = (n) => n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: n < 1000 ? 2 : 0, maximumFractionDigits: n < 1000 ? 2 : 0 });
  const big = (n) => n == null || !Number.isFinite(n) ? '—' : '$' + (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n.toLocaleString('en-US', { maximumFractionDigits: 0 }));
  const pct = (n, d) => n == null || !Number.isFinite(n) ? '—' : (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(d == null ? 2 : d) + '%';
  const when = (t) => t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  const say = (t) => { if (window.sendToast) sendToast(t); };
  const J = (p, opt) => fetch(p, Object.assign({ credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }, opt || {})).then(async (r) => ({ ok: r.ok, status: r.status, j: await r.json().catch(() => null) })).catch(() => ({ ok: false, status: 0, j: null }));   // offline is an answer too, not an uncaught error
  let S = null, sym = 'BTC', side = 'long', map = null, timer = null, on = false, tab = 'open', busy = false;
  const mkt = () => (S && S.markets.find((m) => m.sym === sym)) || null;
  const lev = () => Math.round(Number($('pp-lev').value) * 10) / 10;
  const coll = () => { const n = Number($('pp-coll').value); return Number.isFinite(n) ? Math.floor(n) : 0; };

  function strip() {
    $('pp-mkts').innerHTML = S.markets.map((m) => '<button type="button" class="pp-mkt" role="tab" aria-selected="' + (m.sym === sym) + '" data-sym="' + m.sym + '" data-tip="Switches the chart and the ticket to ' + esc(m.name) + '"><b>' + m.sym + '</b><span>' + px(m.mark) + '</span><i class="' + (m.changePct > 0 ? 'pb-up' : m.changePct < 0 ? 'pb-down' : '') + '"' + (m.changePct == null ? ' title="' + esc(m.changeWhy || 'not known yet') + '"' : '') + '>' + (m.changePct == null ? '—' : pct(m.changePct)) + '</i></button>').join('');
    const m = mkt(); if (!m) return;
    $('pp-stats').innerHTML =
      '<div><span>Price</span><b>' + px(m.mark) + '</b><small>' + (m.mark == null ? 'no tickers answering' : m.fresh ? 'median of public tickers' : 'tickers are late: nothing fills until they answer') + '</small></div>' +
      '<div><span>24 h</span><b class="' + (m.changePct > 0 ? 'pb-up' : m.changePct < 0 ? 'pb-down' : '') + '">' + (m.changePct == null ? '—' : pct(m.changePct)) + '</b><small>' + (m.changePct == null ? esc(m.changeWhy || 'not known yet') : 'low ' + px(m.low) + ' · high ' + px(m.high)) + '</small></div>' +
      '<div><span>Funding, 8 h</span><b>' + (m.fundingPct8h == null ? '—' : pct(m.fundingPct8h, 4)) + '</b><small>' + (m.fundingPct8h == null ? 'not read yet' : 'median of the perp venues read') + '</small></div>' +
      '<div><span>Open interest</span><b>' + big(m.openInterestUsd) + '</b><small>' + (m.openInterestUsd == null ? 'not read yet' : 'the perp venues that publish it') + '</small></div>';
  }
  function ticket() {
    const R = S.rules, m = mkt(), c = coll(), l = lev(), size = c * l, fee = Math.ceil(Math.round(size * R.fee * 1e6) / 1e6), bal = S.balance;
    $('pp-lev-out').textContent = l.toFixed(l < 10 && l % 1 ? 1 : l % 1 ? 1 : 0) + 'x';
    for (const b of document.querySelectorAll('#pp-side button')) b.setAttribute('aria-pressed', String(b.dataset.side === side));
    $('pp-ticket').dataset.side = side;
    $('pp-bal').textContent = bal == null ? '' : 'You have ⚡ ' + sp(bal);
    let liq = null;
    if (m && m.mark && c > 0) { const room = (c - size * R.fee - size * R.maintenance) / size; liq = Math.max(0, m.mark * (1 - (side === 'short' ? -1 : 1) * room)); }
    $('pp-sum').innerHTML =
      '<div><dt>Position size</dt><dd>⚡ ' + sp(size) + '</dd></div>' +
      '<div><dt>Entry</dt><dd>' + (m && m.mark ? '≈ ' + px(m.mark) : '—') + ' <i>the next tick</i></dd></div>' +
      '<div><dt>Liquidation</dt><dd>' + (liq == null ? '—' : '≈ ' + px(liq)) + '</dd></div>' +
      '<div><dt>Open fee</dt><dd>⚡ ' + sp(fee) + '</dd></div>' +
      '<div><dt>Hourly fee</dt><dd>⚡ ' + (size * R.borrowPerHour).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '</dd></div>';
    const go = $('pp-go'); let why = '';
    if (!S.signedIn) why = 'Sign in first';
    else if (S.gate) why = S.gate;
    else if (!m || !m.fresh) why = 'No fresh price right now';
    else if (!(c >= R.collateralMin)) why = 'Put up at least ⚡ ' + R.collateralMin;
    else if (c > R.collateralMax) why = 'At most ⚡ ' + sp(R.collateralMax) + ' a position';
    else if (bal != null && c + fee > bal) why = 'That needs ⚡ ' + sp(c + fee) + ' and you have ⚡ ' + sp(bal);
    else if (S.positions && S.positions.length >= R.maxOpen) why = R.maxOpen + ' open positions at most';
    go.disabled = !!why || busy; go.title = why; go.textContent = why && !busy ? why : (side === 'long' ? '🚀 Long ' : '🪂 Short ') + sym;
    go.dataset.tip = side === 'long' ? 'Opens a pretend long: it gains when the price rises' : 'Opens a pretend short: it gains when the price falls';
  }
  let rowsKey = '';
  const netOf = (p) => (p.value == null ? null : p.value - p.collateral);
  const worthCls = (p) => { const n = netOf(p); return n > 0 ? 'pb-up' : n < 0 ? 'pb-down' : ''; };
  const worthHtml = (p) => { const n = netOf(p); return p.value == null ? '—' : '⚡ ' + sp(p.value) + '<br><small>' + (n >= 0 ? '+' : '−') + sp(Math.abs(n)) + ' (' + pct((n / p.collateral) * 100, 1) + ')</small>'; };
  function rows() {
    const open = S.positions || [], hist = S.history || [];
    for (const b of document.querySelectorAll('#pp-ptabs button')) b.setAttribute('aria-pressed', String(b.dataset.t === tab));
    $('pp-ptab-open').textContent = 'Positions' + (open.length ? ' (' + open.length + ')' : '');
    const box = $('pp-rows');
    if (!S.signedIn) { rowsKey = ''; box.innerHTML = '<p class="dk-note">Sign in to see your positions.</p>'; return; }
    /* the table is rebuilt only when what it lists has changed (a position arrived, filled, closed, or its triggers moved).
       Between those, a price tick rewrites two cells in place: a button that is replaced every four seconds drops clicks and
       focus, and a sideways-scrolled table jumped back to its start (seen in the first real run, 2026-12-08) */
    const key = tab + '|' + (tab === 'open' ? open.map((p) => [p.id, p.status, p.tp || '', p.sl || '', p.reason || '', p.entry || ''].join(':')) : hist.map((p) => p.id)).join(',');
    if (key === rowsKey) {
      if (tab === 'open') for (const p of open) {
        const tr = box.querySelector('tr[data-id="' + p.id + '"]'); if (!tr) continue;
        tr.querySelector('.pp-c-mark').textContent = px(p.mark);
        const w = tr.querySelector('.pp-c-worth'); w.className = 'pp-c-worth ' + worthCls(p); w.innerHTML = worthHtml(p);
      }
      return;
    }
    rowsKey = key;
    const wrap = box.querySelector('.pb-tablewrap'), left = wrap ? wrap.scrollLeft : 0;
    draw();
    const now = box.querySelector('.pb-tablewrap'); if (now && left) now.scrollLeft = left;
    function draw() {
    if (tab === 'open') {
      box.innerHTML = !open.length ? '<p class="dk-note">No open positions. Pick a side, set your leverage and send it.</p>' :
        '<div class="pb-tablewrap"><table class="pb-table pp-table"><caption class="sr-only">Open positions</caption><thead><tr><th scope="col">Position</th><th scope="col">Size</th><th scope="col">Entry</th><th scope="col">Price</th><th scope="col">Liquidation</th><th scope="col">Worth now</th><th scope="col">Triggers</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
        open.map((p) => {
          const state = p.status === 'pending' ? 'filling at the next tick…' : p.status === 'closing' ? 'closing at the next tick…' : '';
          return '<tr data-id="' + p.id + '"><td><b class="pp-side-' + p.side + '">' + p.sym + ' ' + p.side + '</b> ' + p.lev + 'x<br><small>⚡ ' + sp(p.collateral) + ' put up' + (state ? ' · ' + state : '') + (p.reason ? ' · ' + esc(p.reason) : '') + '</small></td>' +
            '<td>⚡ ' + sp(p.size) + '</td><td>' + px(p.entry) + '</td><td class="pp-c-mark">' + px(p.mark) + '</td><td>' + (p.liq == null ? '—' : px(p.liq)) + '</td>' +
            '<td class="pp-c-worth ' + worthCls(p) + '">' + worthHtml(p) + '</td>' +
            '<td>' + (p.status === 'open' ? '<details class="pp-trig"><summary data-tip="Sets a take profit and a stop loss for this position">' + (p.tp || p.sl ? 'TP ' + (p.tp ? px(p.tp) : '—') + ' · SL ' + (p.sl ? px(p.sl) : '—') : 'Set TP / SL') + '</summary><label>Take profit <input type="number" inputmode="decimal" step="any" min="0" class="pp-tp" value="' + (p.tp || '') + '"></label><label>Stop loss <input type="number" inputmode="decimal" step="any" min="0" class="pp-sl" value="' + (p.sl || '') + '"></label><button type="button" class="btn btn-xs pp-trig-save" data-tip="Saves these two trigger prices; empty clears one">Save</button></details>' : '—') + '</td>' +
            '<td><button type="button" class="btn btn-xs pp-close" data-tip="' + (p.status === 'pending' ? 'Cancels this order and returns everything it took' : 'Closes this position at the next price tick') + '"' + (p.status === 'closing' ? ' disabled title="Already closing at the next tick"' : '') + '>' + (p.status === 'pending' ? 'Cancel' : 'Close') + '</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    } else {
      box.innerHTML = !hist.length ? '<p class="dk-note">Nothing closed yet.</p>' :
        '<div class="pb-tablewrap"><table class="pb-table pp-table"><caption class="sr-only">Closed positions, newest first</caption><thead><tr><th scope="col">Position</th><th scope="col">Size</th><th scope="col">Entry</th><th scope="col">Exit</th><th scope="col">Result</th><th scope="col">How it ended</th><th scope="col">When</th></tr></thead><tbody>' +
        hist.map((p) => '<tr><td><b class="pp-side-' + p.side + '">' + p.sym + ' ' + p.side + '</b> ' + p.lev + 'x</td><td>⚡ ' + sp(p.size) + '</td><td>' + px(p.entry) + '</td><td>' + px(p.exit) + '</td><td class="' + (p.net > 0 ? 'pb-up' : p.net < 0 ? 'pb-down' : '') + '">' + (p.net >= 0 ? '+' : '−') + sp(Math.abs(p.net)) + '</td><td>' + esc(p.reason || p.status) + '</td><td>' + esc(when(p.closedAt)) + '</td></tr>').join('') + '</tbody></table></div>';
    }
    }
  }
  function lines() {
    const out = [];
    for (const p of (S.positions || [])) if (p.sym === sym && p.entry) {
      out.push({ price: p.entry, label: p.side + ' ' + p.lev + 'x entry', color: '#f2f6ec' });
      if (p.liq) out.push({ price: p.liq, label: 'liquidation', color: '#ff5d5d' });
      if (p.tp) out.push({ price: p.tp, label: 'take profit', color: '#c6f000' });
      if (p.sl) out.push({ price: p.sl, label: 'stop loss', color: '#ffb340' });
    }
    return out;
  }
  function paint(focusKeep) {
    if (!S) return;
    strip(); ticket();
    // a row being edited (its trigger box open) is left alone, so typing is never wiped by the poll
    if (!(focusKeep && document.querySelector('#pp-rows details[open]'))) rows();
    if (map) map.set({ sym, lines: lines() });
  }
  async function poll() {
    if (!on || document.hidden) return;
    const r = await J('/api/perps/state'); if (!r.ok || !r.j) return;
    S = r.j; paint(true);
  }
  function take(r) {
    if (r.ok && r.j) { S = r.j; paint(false); return true; }
    say((r.j && r.j.error) || 'That did not go through: try again'); return false;
  }
  $('pp-mkts').addEventListener('click', (e) => { const b = e.target.closest('.pp-mkt'); if (!b) return; sym = b.dataset.sym; paint(false); });
  $('pp-side').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; side = b.dataset.side; ticket(); });
  $('pp-lev').addEventListener('input', ticket); $('pp-coll').addEventListener('input', ticket);
  $('pp-levs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; $('pp-lev').value = b.dataset.lev; ticket(); });
  $('pp-quick').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || !S || S.balance == null) return;
    // "Max" leaves room for the open fee at the chosen leverage, so the order it makes is one that fits
    const f = Number(b.dataset.f), room = Math.floor(S.balance / (1 + lev() * S.rules.fee)) - 1;
    $('pp-coll').value = Math.max(0, Math.min(S.rules.collateralMax, Math.floor(f >= 1 ? room : S.balance * f))); ticket();
  });
  $('pp-ticket').addEventListener('submit', async (e) => {
    e.preventDefault(); if (busy || !S) return;
    busy = true; ticket();
    const tp = $('pp-tp').value.trim(), sl = $('pp-sl').value.trim();
    const r = await J('/api/perps/open', { method: 'POST', body: JSON.stringify({ sym, side, collateral: coll(), lev: lev(), tp: tp || null, sl: sl || null }) });
    busy = false;
    if (take(r)) { tab = 'open'; $('pp-tp').value = ''; $('pp-sl').value = ''; rows(); say((side === 'long' ? 'Long ' : 'Short ') + sym + ' placed: it fills at the next price tick'); } else ticket();
  });
  $('pp-ptabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; rows(); });
  $('pp-rows').addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    if (e.target.closest('.pp-close')) { e.target.closest('.pp-close').disabled = true; if (!take(await J('/api/perps/' + tr.dataset.id + '/close', { method: 'POST', body: '{}' }))) { rowsKey = ''; rows(); } }   // a refused close gives the button back
    if (e.target.closest('.pp-trig-save')) { if (take(await J('/api/perps/' + tr.dataset.id + '/tpsl', { method: 'POST', body: JSON.stringify({ tp: tr.querySelector('.pp-tp').value.trim() || null, sl: tr.querySelector('.pp-sl').value.trim() || null }) }))) say('Triggers saved'); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  window.PaperPerps = {
    show() { if (on) return; on = true; if (!map && window.LiqMap) map = LiqMap.mount($('pp-map'), { sym, lines: [] }); poll(); timer = setInterval(poll, 4000); },
    hide() { on = false; clearInterval(timer); },
  };
})();
