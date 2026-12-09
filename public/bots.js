/* ===== Paper Trading page: paper bots, backtests on any recorded chain, and a member's own strategies (lib/paperbots.js serves /api/bots…) ===== */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (n) => n == null || !Number.isFinite(n) ? '—' : (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (n) => n == null || !Number.isFinite(n) ? '—' : (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(1) + '%';
  const px = (n) => n == null || !Number.isFinite(n) ? '—' : '$' + (n >= 1 ? n.toLocaleString('en-US', { maximumFractionDigits: 4 }) : Number(n.toPrecision(4)).toString());
  const when = (t) => t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  const say = (t) => { if (window.sendToast) sendToast(t); };
  const J = (p, opt) => fetch(p, Object.assign({ credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }, opt || {})).then(async (r) => ({ ok: r.ok, status: r.status, j: await r.json().catch(() => null) }));
  let CAT = null, signedIn = false, MINE = [];

  /* ----- tabs ----- */
  const tabs = [...document.querySelectorAll('#pb-tabs .pb-tab')];
  function show(name) {
    for (const t of tabs) {
      const on = t.dataset.tab === name;
      t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    }
    if (name === 'paper') loadBots();
    $('pb-data').hidden = name === 'perps';   // the pool-history line is about the bots and backtests, not the perps
    if (window.PaperPerps) { if (name === 'perps') PaperPerps.show(); else PaperPerps.hide(); }
    if (history.replaceState) history.replaceState(null, '', name === 'paper' ? location.pathname : '#' + name);
  }
  for (const t of tabs) t.addEventListener('click', () => { if (!t.disabled) show(t.dataset.tab); });
  $('pb-tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const live = tabs.filter((t) => !t.disabled), i = live.indexOf(document.activeElement);
    if (i < 0) return;
    const n = live[(i + (e.key === 'ArrowRight' ? 1 : live.length - 1)) % live.length]; n.focus(); show(n.dataset.tab); e.preventDefault();
  });

  /* ----- the rules editor: one input per number the strategy takes ----- */
  function editor(box, prefix, params) {
    const s = CAT.spec;
    box.innerHTML = Object.keys(s).map((k) => {
      const f = s[k], id = prefix + '-' + k, v = params[k];
      if (f.of) return '<label class="pb-field"><span>' + esc(f.label) + '</span><select id="' + id + '" data-k="' + k + '">' + f.of.map((o) => '<option value="' + o + '"' + (o === v ? ' selected' : '') + '>' + esc(CAT.entries[o].split(':')[0]) + '</option>').join('') + '</select></label>';
      return '<label class="pb-field"><span>' + esc(f.label) + (f.opt ? ' <i>empty = off</i>' : '') + '</span><input id="' + id + '" data-k="' + k + '" type="number" inputmode="decimal" min="' + f.min + '" max="' + f.max + '" step="' + (f.int ? 1 : 'any') + '" value="' + (v == null ? '' : v) + '"' + (f.opt ? ' placeholder="off"' : '') + '></label>';
    }).join('') + '<p class="dk-note pb-entry-note" id="' + prefix + '-entry-note"></p>';
    const note = () => { const e = box.querySelector('[data-k="entry"]'); $(prefix + '-entry-note').textContent = CAT.entries[e.value] || ''; };
    box.querySelector('[data-k="entry"]').addEventListener('change', note); note();
  }
  function readParams(box) {
    const o = {};
    for (const el of box.querySelectorAll('[data-k]')) o[el.dataset.k] = el.tagName === 'SELECT' ? el.value : (el.value === '' ? null : Number(el.value));
    return o;
  }
  const presetOf = (id) => CAT.presets.find((x) => x.id === id) || CAT.presets[0];
  // a pick is a preset's id, or "mine:<id>" for one of the member's own saved strategies
  const pickOf = (v) => { const m = /^mine:(\d+)$/.exec(v || ''); const own = m && MINE.find((x) => x.id === Number(m[1])); return own ? { mine: true, id: own.id, preset: null, emoji: '🧩', name: own.name, params: own.params } : Object.assign({ mine: false, preset: presetOf(v).id }, presetOf(v)); };
  const netOf = (id) => CAT.networks.find((n) => n.network === id) || CAT.networks[0];
  const netOptions = () => CAT.networks.map((n) => '<option value="' + n.network + '">' + esc(n.name) + (n.batches ? '' : ' (no data yet)') + '</option>').join('');
  const netLine = (n) => n.batches ? n.name + ': ' + n.batches.toLocaleString('en-US') + ' snapshots, ' + when(n.from) + ' to ' + when(n.to) + ' (' + n.cadence + ').' : n.name + ': no pool history yet (' + (n.why || 'the collector has not finished a batch') + ').';

  /* ----- a result: the figures, the line, the trades ----- */
  function stats(s) {
    const cells = [
      ['Value now', usd(s.equity), 'cash plus what the priced positions would sell for'],
      ['Return', pct(s.returnPct), 'from ' + usd(s.start) + (s.stale.count ? ', stale positions left out' : '')],
    ].concat(s.stale.count ? [['With stale at last price', pct(s.returnAtLastPct), s.stale.count + ' stale, last seen worth ' + usd(s.stale.value)]] : []).concat([
      ['Closed trades', String(s.trades), s.trades ? s.wins + ' up, ' + s.losses + ' down' : 'none yet'],
      ['Win rate', s.winRate == null ? '—' : Math.round(s.winRate) + '%', 'of closed trades'],
      ['Biggest drop', s.maxDrawdownPct ? '−' + s.maxDrawdownPct.toFixed(1) + '%' : '0%', 'from a high to a low'],
      ['Open positions', String(s.open.length), s.stale.count ? s.stale.count + ' stale: their pools left the data' : 'all priced'],
    ]);
    return '<div class="pb-stats">' + cells.map((c) => '<div class="pb-stat"><span>' + c[0] + '</span><b class="' + (c[0] === 'Return' && s.returnPct != null ? (s.returnPct >= 0 ? 'pb-up' : 'pb-down') : '') + '">' + esc(c[1]) + '</b><small>' + esc(c[2]) + '</small></div>').join('') + '</div>';
  }
  function chart(eq, start) {
    if (!eq || eq.length < 2) return '<p class="dk-note">The value line appears after the second batch of data.</p>';
    const W = 640, H = 180, P = 8;
    const t0 = eq[0][0], t1 = eq[eq.length - 1][0], vs = eq.map((e) => e[1]).concat([start]);
    let lo = Math.min(...vs), hi = Math.max(...vs); if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
    const x = (t) => P + (t1 > t0 ? (t - t0) / (t1 - t0) : 0) * (W - 2 * P), y = (v) => H - P - (v - lo) / (hi - lo) * (H - 2 * P);
    const line = eq.map((e) => x(e[0]).toFixed(1) + ',' + y(e[1]).toFixed(1)).join(' ');
    const up = eq[eq.length - 1][1] >= start;
    return '<figure class="pb-chart"><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Value over time, from ' + esc(usd(eq[0][1])) + ' to ' + esc(usd(eq[eq.length - 1][1])) + '">' +
      '<line class="pb-base" x1="' + P + '" x2="' + (W - P) + '" y1="' + y(start).toFixed(1) + '" y2="' + y(start).toFixed(1) + '"></line>' +
      '<polygon class="' + (up ? 'pb-area-up' : 'pb-area-down') + '" points="' + x(t0).toFixed(1) + ',' + (H - P) + ' ' + line + ' ' + x(t1).toFixed(1) + ',' + (H - P) + '"></polygon>' +
      '<polyline class="' + (up ? 'pb-line-up' : 'pb-line-down') + '" points="' + line + '"></polyline></svg>' +
      '<figcaption>' + esc(when(t0)) + ' → ' + esc(when(t1)) + ' · high ' + esc(usd(Math.max(...eq.map((e) => e[1])))) + ' · low ' + esc(usd(Math.min(...eq.map((e) => e[1])))) + ' · dashed line = starting cash</figcaption></figure>';
  }
  function tradesTable(trades, total) {
    if (!trades || !trades.length) return '<p class="dk-note">No trades yet.</p>';
    return '<div class="pb-tablewrap"><table class="pb-table"><caption>' + (total && total > trades.length ? 'The newest ' + trades.length + ' of ' + total + ' trades' : trades.length + ' trade' + (trades.length === 1 ? '' : 's')) + '</caption><thead><tr><th scope="col">When</th><th scope="col">Side</th><th scope="col">Token</th><th scope="col">Amount</th><th scope="col">Result</th><th scope="col">Why</th></tr></thead><tbody>' +
      trades.map((t) => '<tr><td>' + esc(when(t.at)) + '</td><td class="' + (t.side === 'buy' ? 'pb-buy' : 'pb-sell') + '">' + (t.side === 'buy' ? 'Buy' : 'Sell') + '</td><td>' + esc(t.sym || t.symbol || '?') + '</td><td>' + usd(t.usd) + '</td><td class="' + (t.pnl == null ? '' : t.pnl >= 0 ? 'pb-up' : 'pb-down') + '">' + (t.pnl == null ? '' : usd(t.pnl)) + '</td><td class="pb-why">' + esc(t.why || '') + '</td></tr>').join('') + '</tbody></table></div>';
  }
  function openTable(open) {
    if (!open.length) return '';
    return '<div class="pb-tablewrap"><table class="pb-table"><caption>Open positions</caption><thead><tr><th scope="col">Token</th><th scope="col">Cost</th><th scope="col">Worth now</th><th scope="col">Entry</th><th scope="col">Last price</th></tr></thead><tbody>' +
      open.map((o) => '<tr><td>' + esc(o.sym) + (o.stale ? ' <span class="pb-stale" title="Not in the data since ' + esc(when(o.lastAt)) + ': valued at the last price seen">stale</span>' : '') + '</td><td>' + usd(o.cost) + '</td><td class="' + (o.value >= o.cost ? 'pb-up' : 'pb-down') + '">' + usd(o.value) + '</td><td>' + px(o.entry) + '</td><td>' + px(o.last) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  function gateFrom(r) {
    const g = $('pb-gate'), lock = () => document.querySelector('.pb-wrap').classList.add('pb-locked');
    if (r.status === 403 && r.j && (r.j.needsProof || r.j.readOnly)) lock();
    if (r.status === 401) { g.innerHTML = '🔒 <a href="/profile">Sign in</a> to use Paper Trading: it’s for verified Send members only.'; g.hidden = false; lock(); return true; }
    if (r.status === 403 && r.j && r.j.needsProof) { g.innerHTML = '🔒 Paper Trading is for verified Send members only. <a href="/profile">Verify on your dashboard</a>: a read-only wallet check.'; g.hidden = false; return true; }
    if (r.status === 403 && r.j && r.j.readOnly) { g.textContent = '🔒 ' + (r.j.error || 'Your account is in read-only mode.'); g.hidden = false; return true; }
    return false;
  }

  /* ----- backtest: a preset or one of your own, on any chain ----- */
  let btPick = null;
  const presetRadio = (value, emoji, name, desc, on) => '<label class="pb-preset"><input type="radio" name="bt-preset" value="' + value + '"' + (on ? ' checked' : '') + '><span class="pb-preset-t"><b>' + emoji + ' ' + esc(name) + '</b><span>' + esc(desc) + '</span></span></label>';
  const rulesLine = (p) => CAT.entries[p.entry].split(':')[0] + ' · $' + p.size + ' a trade, up to ' + p.maxPos + ' open' + (p.tp != null ? ' · take profit +' + p.tp + '%' : '') + (p.sl != null ? ' · stop −' + p.sl + '%' : '') + (p.trail != null ? ' · trail ' + p.trail + '%' : '');
  function pick(v) {
    btPick = pickOf(v);
    editor($('bt-params'), 'bt', btPick.params);
    for (const el of document.querySelectorAll('input[name="bt-preset"]')) el.checked = el.value === v;
  }
  function drawMine(selected) {
    $('bt-mine-box').hidden = !MINE.length;
    $('bt-mine').innerHTML = MINE.map((x) => '<div class="pb-preset-mine">' + presetRadio('mine:' + x.id, '🧩', x.name, rulesLine(x.params), selected === 'mine:' + x.id) +
      '<button class="pb-del" type="button" data-del="' + x.id + '" aria-label="Delete my strategy ' + esc(x.name) + '" data-tip="Deletes this saved strategy for good">🗑</button></div>').join('');
    const cur = $('pb-new-preset').value;
    $('pb-new-preset').innerHTML = '<optgroup label="Send strategies">' + CAT.presets.map((x) => '<option value="' + x.id + '">' + x.emoji + ' ' + esc(x.name) + '</option>').join('') + '</optgroup>' +
      (MINE.length ? '<optgroup label="My strategies">' + MINE.map((x) => '<option value="mine:' + x.id + '">🧩 ' + esc(x.name) + '</option>').join('') + '</optgroup>' : '');
    if ([...$('pb-new-preset').options].some((o) => o.value === cur)) $('pb-new-preset').value = cur;
  }
  async function loadMine(selected) {
    if (!signedIn) return;
    const r = await J('/api/bots/strategies');
    if (gateFrom(r)) return;
    if (r.ok && r.j) { MINE = r.j.strategies; drawMine(selected); }
  }
  function btPresets() {
    $('bt-presets').innerHTML = CAT.presets.map((x, i) => presetRadio(x.id, x.emoji, x.name, x.desc, i === 0)).join('');
    $('bt-network').innerHTML = netOptions();
    const note = () => { $('bt-net-note').textContent = netLine(netOf($('bt-network').value)); };
    $('bt-network').addEventListener('change', note); note();
    pick(CAT.presets[0].id);
    $('bt-form').addEventListener('change', (e) => { if (e.target.name === 'bt-preset') pick(e.target.value); });
    $('bt-save').addEventListener('click', async () => {
      const name = $('bt-save-name').value.trim();
      if (!name) { say('Give your strategy a name first'); $('bt-save-name').focus(); return; }
      const b = $('bt-save'); b.disabled = true;
      const r = await J('/api/bots/strategies', { method: 'POST', body: JSON.stringify({ name, params: readParams($('bt-params')), preset: btPick.preset }) });
      b.disabled = false;
      if (gateFrom(r)) return;
      if (!r.ok || !r.j) { say('⚠️ ' + ((r.j && r.j.error) || 'Could not save that strategy')); return; }
      if (window.SFX) SFX.play('success');
      say('Saved to My strategies');
      $('bt-save-name').value = '';
      await loadMine('mine:' + r.j.id); pick('mine:' + r.j.id);
    });
    $('bt-mine').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-del]'); if (!btn) return;
      if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = 'Sure?'; setTimeout(() => { if (btn.isConnected) { delete btn.dataset.sure; btn.textContent = '🗑'; } }, 4000); return; }
      const id = Number(btn.dataset.del), r = await J('/api/bots/strategies/' + id, { method: 'DELETE' });
      say(r.ok ? 'Strategy deleted' : '⚠️ ' + ((r.j && r.j.error) || 'Could not delete it'));
      const was = btPick && btPick.mine && btPick.id === id;
      await loadMine(was ? null : btPick && btPick.mine ? 'mine:' + btPick.id : null);
      if (was) pick(CAT.presets[0].id);
    });
  }
  $('bt-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const go = $('bt-go'), out = $('bt-result');
    go.disabled = true; go.textContent = 'Replaying…';
    out.innerHTML = '<p class="dk-note">Replaying the pool history… a long window takes a few seconds.</p>';
    const p = btPick;
    const r = await J('/api/bots/backtest', { method: 'POST', body: JSON.stringify({ preset: p.preset, params: readParams($('bt-params')), window: $('bt-window').value, cash: Number($('bt-cash').value), network: $('bt-network').value }) });
    go.disabled = false; go.textContent = 'Run backtest';
    if (gateFrom(r)) { out.innerHTML = ''; return; }
    if (!r.ok || !r.j) { out.innerHTML = '<p class="dk-note">⚠️ ' + esc((r.j && r.j.error) || 'The backtest could not run just now.') + '</p>'; return; }
    const b = r.j;
    if (window.SFX) SFX.play('success');
    out.innerHTML = '<section class="card pb-res"><h2 class="pb-h">' + p.emoji + ' ' + esc(p.name) + ' · backtest on ' + esc(b.networkName) + '</h2>' +
      (b.why ? '<p class="dk-note">⚠️ ' + esc(b.why) + '</p>' : '') +
      '<p class="dk-note">Replayed ' + b.batches + ' snapshot' + (b.batches === 1 ? '' : 's') + ' of ' + esc(b.networkName) + ' pools, ' + esc(when(b.from)) + ' to ' + esc(when(b.to)) + (b.cached ? ' (the same run as a moment ago)' : '') + '.</p>' +
      stats(b.summary) + chart(b.equity, b.summary.start) + openTable(b.summary.open) + tradesTable(b.trades, b.tradesTotal) +
      '<p class="dk-note pb-assume">' + esc(b.assumptions) + '</p></section>';
  });

  /* ----- paper bots ----- */
  let detailId = null;
  async function loadBots() {
    if (!signedIn) { $('pb-list').innerHTML = ''; return; }
    const r = await J('/api/bots');
    if (gateFrom(r)) return;
    if (!r.ok || !r.j) { $('pb-list').innerHTML = '<p class="dk-note">Your bots could not be read just now.</p>'; return; }
    const bots = r.j.bots;
    $('pb-new').hidden = bots.length >= r.j.max;
    $('pb-list').innerHTML = bots.length ? bots.map((b) => {
      const s = b.summary, p = b.preset ? presetOf(b.preset) : null;
      return '<article class="card pb-bot" data-id="' + b.id + '"><header class="pb-bot-h"><b>' + (p ? p.emoji + ' ' : '🤖 ') + esc(b.name) + '</b><span class="pb-chip ' + (b.status === 'running' ? 'pb-chip-on' : '') + '">' + (b.status === 'running' ? 'Running' : 'Stopped') + '</span></header>' +
        '<p class="pb-bot-sub">' + esc(p ? p.name : 'My own rules') + ' · ' + esc(b.networkName) + ' · started ' + esc(when(b.createdAt)) + ' with ' + usd(b.cash) + '</p>' +
        '<div class="pb-bot-figs"><span>Value <b>' + usd(s.equity) + '</b></span><span>Return <b class="' + (s.returnPct >= 0 ? 'pb-up' : 'pb-down') + '">' + pct(s.returnPct) + '</b></span><span>Trades <b>' + s.trades + '</b></span><span>Open <b>' + s.open.length + '</b></span></div>' +
        '<div class="dk-actions"><button class="btn btn-sm btn-primary" type="button" data-act="view" data-tip="Shows this bot’s value line, positions and trades">View</button>' +
        (b.status === 'running' ? '<button class="btn btn-sm btn-ghost" type="button" data-act="stop" data-tip="Stops this bot trading; its book is kept">Stop</button>' : '<button class="btn btn-sm btn-ghost" type="button" data-act="resume" data-tip="Starts this bot trading again from the next batch">Resume</button>') +
        '<button class="btn btn-sm btn-ghost" type="button" data-act="delete" data-tip="Deletes this bot and its trades for good">Delete</button></div></article>';
    }).join('') : '<p class="dk-note">No paper bots yet. Start one below: it trades pretend money as each new batch of its chain’s pool data arrives.</p>';
    if (detailId && bots.some((b) => b.id === detailId)) loadDetail(detailId); else { $('pb-detail').hidden = true; detailId = null; }
  }
  async function loadDetail(id) {
    const r = await J('/api/bots/' + id);
    const box = $('pb-detail');
    if (!r.ok || !r.j) { box.hidden = true; return; }
    const b = r.j, p = b.preset ? presetOf(b.preset) : null;
    detailId = id; box.hidden = false;
    box.innerHTML = '<section class="card pb-res"><h2 class="pb-h">' + (p ? p.emoji + ' ' : '🤖 ') + esc(b.name) + ' · ' + esc(b.networkName) + '</h2>' +
      '<p class="dk-note">' + (b.summary.at ? 'Last traded on the batch of ' + esc(when(b.summary.at)) + '.' : 'Waiting for its first batch of ' + esc(b.networkName) + ' pool data.') + '</p>' +
      stats(b.summary) + chart(b.equity, b.summary.start) + openTable(b.summary.open) + tradesTable(b.trades) + '</section>';
  }
  $('pb-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const id = Number(btn.closest('.pb-bot').dataset.id), act = btn.dataset.act;
    if (act === 'view') { await loadDetail(id); $('pb-detail').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (act === 'delete' && !btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = 'Tap again to delete'; setTimeout(() => { if (btn.isConnected) { delete btn.dataset.sure; btn.textContent = 'Delete'; } }, 4000); return; }
    btn.disabled = true;
    const r = await J('/api/bots/' + id + (act === 'delete' ? '' : '/' + act), { method: act === 'delete' ? 'DELETE' : 'POST', body: act === 'delete' ? undefined : '{}' });
    if (gateFrom(r)) return;
    say(r.ok ? (act === 'delete' ? 'Bot deleted' : act === 'stop' ? 'Bot stopped' : 'Bot running again') : '⚠️ ' + ((r.j && r.j.error) || 'Could not do that'));
    if (detailId === id && act === 'delete') detailId = null;
    loadBots();
  });
  function newForm() {
    drawMine(null);
    $('pb-new-network').innerHTML = netOptions();
    editor($('pb-new-params'), 'nb', CAT.presets[0].params);
    $('pb-new-preset').addEventListener('change', () => editor($('pb-new-params'), 'nb', pickOf($('pb-new-preset').value).params));
    $('pb-new-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const go = $('pb-new-go'); go.disabled = true;
      const r = await J('/api/bots', { method: 'POST', body: JSON.stringify({ name: $('pb-new-name').value, preset: pickOf($('pb-new-preset').value).preset, params: readParams($('pb-new-params')), cash: Number($('pb-new-cash').value), network: $('pb-new-network').value }) });
      go.disabled = false;
      if (gateFrom(r)) return;
      if (!r.ok) { say('⚠️ ' + ((r.j && r.j.error) || 'Could not start the bot')); return; }
      if (window.SFX) SFX.play('success');
      say('Paper bot started: it trades from the next batch');
      $('pb-new').open = false; $('pb-new-name').value = '';
      loadBots();
    });
  }

  /* ----- start ----- */
  async function start() {
    const r = await J('/api/bots/catalog');
    if (!r.ok || !r.j) { $('pb-data').textContent = 'The bots could not load just now. Reload to try again.'; return; }
    CAT = r.j;
    const have = CAT.networks.filter((n) => n.batches), d = CAT.data;
    $('pb-data').textContent = have.length ? 'Pool history on hand for ' + have.length + ' chain' + (have.length === 1 ? '' : 's') + ': ' + have.map((n) => n.name).join(', ') + '. ' + (d.batches ? netLine(d) : '') : 'No pool history yet: ' + (d.why || 'the collector has not finished a batch') + '.';
    btPresets(); newForm();
    if (window.AUTH && AUTH.ready) { try { await AUTH.ready; } catch {} }
    signedIn = !!(window.AUTH && AUTH.user && !AUTH.signedOut);
    if (!signedIn) { const g = $('pb-gate'); g.innerHTML = '🔒 <a href="/profile">Sign in</a> to use Paper Trading: it’s for verified Send members only.'; g.hidden = false; document.querySelector('.pb-wrap').classList.add('pb-locked'); }
    else await loadMine(null);
    const want = (location.hash || '').slice(1);
    show(want === 'backtest' || want === 'perps' ? want : 'paper');
    setInterval(() => { if (!document.hidden && !$('pb-paper').hidden) loadBots(); }, 60e3);
  }
  start();
})();
