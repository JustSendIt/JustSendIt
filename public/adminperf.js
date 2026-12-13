/* ===== Speed, the chart store and Quantum lean on the admin page =====
   Owner, 2026-12-11: "audit the speed of the rest of the app", "stores all data about charts in the background", and a
   prediction model that must not "go live until it has at least 30 days of real live prediction data". This draws
   GET /api/admin/perf: each time the server's one thread was held (so every request waited), the profile of the first three
   minutes after a start (what was running in each hold), what the chart store keeps, and Quantum lean's and the learning
   signals' gates with every record, open or not (owner, later that day: both are the admin's alone for now). Admin-only, like admin.js: the server answers 404 for this file and that route to anyone
   else. A figure that is not known shows as —, never as 0. */
(function () {
  const sec = document.getElementById('adm-perf');
  if (!sec) return;
  const sum = document.getElementById('adm-perf-sum'), body = document.getElementById('adm-perf-body'), refresh = document.getElementById('adm-perf-refresh');
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (t) => { try { return t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'; } catch { return '—'; } };
  const pct = (v) => (v == null ? '—' : v.toFixed(1) + '%');
  const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
  const tile = (label, value, note, bad) => '<div class="adm-ga-tile' + (bad ? ' is-bad' : '') + '"><b>' + esc(value) + '</b><span>' + esc(label) + '</span>' + (note ? '<i>' + esc(note) + '</i>' : '') + '</div>';
  const table = (head, rows) => '<div class="adm-dau-table"><table><thead><tr>' + head.map((h) => '<th scope="col">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  let timer = null;

  // every token's own lean together (lib/poollean.js): kept apart from the markets' record above it
  const tokenLeanHTML = (T) => (!T ? '' : '<h3 class="adm-h3">Quantum lean on tokens ⚛️</h3><p class="modal-note">' + esc('Made when a visitor switches it on for a token. ' + num(T.models) + ' models kept, ' + num(T.pools) + ' pools scored, ' + num(T.open) + ' guesses waiting. ' +
    (T.record.n ? num(T.record.right) + ' of ' + num(T.record.n) + ' right (' + pct(T.record.pct) + ')' : 'None scored yet') + ', ' + num(T.record.flat) + ' flat, ' + num(T.record.missed) + ' missed. ' + (T.test.passed ? '✔ ' : 'On test: ') + T.test.why) + '</p>');
  function leanHTML(L) {
    const g = L.gate, o = L.overall;
    const head = 'Shown to everyone, at 1m, 5m, 15m, 1h and 1d, with this record beside it. ' + (g.ready ? '✔ Its 30-day test is passed: ' : 'On test: ') + g.why + (!g.ready && g.first && !g.time ? ' The ' + g.need + ' days are up about ' + when(g.opens) + '; the test passes then only if the record beats chance.' : '') +
      (g.scored ? ' With luck allowed for it is right at least ' + pct(g.lower) + ' of the time, and has to beat ' + pct(g.floor) + ' over ' + num(g.minScored) + ' guesses or more.' : '');
    const rec = (r) => (r.n ? r.right + ' of ' + r.n + ' (' + pct(r.pct) + ')' : '—');
    return '<h3 class="adm-h3">Quantum lean 🔮</h3><p class="modal-note">' + esc(head) + ' Live record, every market: ' + esc(rec(o)) + (o.n ? '; the candle closed up ' + esc(pct(o.upPct)) + ' of the time' : '') + '. About half is what a coin scores.</p>' +
      table(['Market', 'Made', 'Back-test', 'Live right', 'Closed up', 'Flat', 'Missed', 'Waiting', 'Steps learned', 'Last guess'],
        L.models.map((m) => [m.sym + ' ' + m.tf, m.made ? 'yes' : 'not yet', m.backtest ? m.backtest.right + ' of ' + m.backtest.n + ' (' + pct(m.backtest.n ? m.backtest.right / m.backtest.n * 100 : null) + ')' : '—', rec(m.record), pct(m.record.upPct), num(m.record.flat), num(m.record.missed), num(m.record.open), num(m.steps),
          m.last ? (m.last.p_up >= 0.5 ? '▲ ' : '▼ ') + Math.round((m.last.p_up >= 0.5 ? m.last.p_up : 1 - m.last.p_up) * 100) + '% · ' + when(m.last.t) + (m.last.result ? ' · ' + m.last.result : '') : '—']));
  }
  // the dots written down live, what the scorer kept, and how far the signals are from opening
  function sigHTML(S) {
    if (!S) return '';
    const g = S.gate, r = S.record, sc = S.scorer, part = (x) => (x.n ? x.right + ' of ' + x.n + ' (' + pct(x.pct) + ')' : '—');
    const head = (g.ready ? '✔ Open to verified members. ' : 'Yours alone for now: everyone else sees “Coming soon”. ') + g.why + (!g.ready && g.first && !g.time ? ' The ' + g.need + ' days are up about ' + when(g.opens) + '; they open then only if the kept dots beat chance.' : '') +
      (g.kept ? ' With luck allowed for the kept dots hold at least ' + pct(g.lower) + ' of the time, and have to beat ' + pct(g.floor) + ' over ' + num(g.minScored) + ' dots or more.' : '');
    return '<h3 class="adm-h3">Learning signals 🚦</h3><p class="modal-note">' + esc(head) + '</p>' +
      table(['Live record', 'Held', 'Any candle went that way'], [['Dots the scorer kept', part(r.kept), pct(r.kept.basePct)], ['All dots', part(r.all), pct(r.all.basePct)], ['Dots the lean agreed with', part(r.agree), '—']]) +
      '<p class="modal-note">' + esc('The scorer: ' + (sc.made ? num(sc.steps) + ' steps learned' + (sc.backtest ? '; back-test ' + sc.backtest.keptRight + ' of ' + sc.backtest.kept + ' kept dots held, ' + sc.backtest.good + ' of ' + sc.backtest.n + ' of all dots' : '') : 'not made yet') +
        '. Waiting to be scored: ' + num(r.open) + '. Flat: ' + num(r.flat) + '. Missed: ' + num(r.missed) + '.') + '</p>' +
      (S.last && S.last.length ? '<details><summary>Newest dots written down</summary>' + table(['Market', 'Dot', 'Rules', 'Scorer', 'Lean', 'Result'], S.last.map((d) => [d.sym + ' ' + d.tf + ' · ' + when(d.t), d.dir === 'up' ? '🟢 green' : '🔴 red', num(d.n), d.p_ok == null ? '—' : Math.round(d.p_ok * 100) + '%', d.p_up == null ? '—' : (d.p_up >= 0.5) === (d.dir === 'up') ? 'agrees' : 'disagrees', d.result || 'waiting'])) + '</details>' : '');
  }
  function storeHTML(d) {
    const rows = d.charts || [], total = rows.reduce((a, r) => a + r.n, 0);
    return '<h3 class="adm-h3">Chart store 🗄️</h3><p class="modal-note">' + esc(d.keeper ? 'The keeper is running: every venue’s candles are read again a few seconds after each candle closes.' : 'The keeper is off on this server, so candles are kept only when a chart is opened.') + ' ' + esc(num(total)) + ' settled candles kept.</p>' +
      (rows.length ? '<details><summary>Every series kept</summary>' + table(['Series', 'Width', 'Candles', 'First', 'Newest'], rows.map((r) => [r.series, r.tf, num(r.n), when(r.first), when(r.last)])) + '</details>' : '');
  }
  function speedHTML(d) {
    const b = d.boot, worst = d.holds.reduce((a, h) => Math.max(a, h.ms), 0);
    return '<div class="adm-ga-tiles">' +
      tile('up since', when(d.bootAt), '') +
      tile('holds of ' + d.holdMs + ' ms or more', String(d.holds.length), d.holds.length ? 'longest ' + num(worst) + ' ms' : 'none since the start', worst >= 1000) +
      tile('busy in the first 3 minutes', b ? num(b.busyMs) + ' ms' : '—', b ? 'of ' + num(b.ms) + ' ms profiled' : d.bootWhy || '') +
      '</div>' +
      (b && b.runs.length ? '<h3 class="adm-h3">Longest holds after the start ⏱️</h3>' + table(['At', 'Held', 'What was running'], b.runs.map((r) => [r.atS + ' s', num(r.ms) + ' ms', r.sites.map((x) => x.site + ' (' + x.ms + ' ms)').join('; ')])) : '') +
      (b && b.top.length ? '<details><summary>Where the first 3 minutes went</summary>' + table(['Time', 'Call site'], b.top.map((x) => [num(x.ms) + ' ms', x.site])) + '</details>' : '') +
      (d.holds.length ? '<details><summary>Every hold since the start</summary>' + table(['When', 'Held', 'After the start'], d.holds.map((h) => [when(h.at), num(h.ms) + ' ms', num(h.afterBootS) + ' s'])) + '</details>' : '');
  }
  async function load() {
    let d = null;
    try { const r = await fetch('/api/admin/perf', { credentials: 'same-origin' }); d = r.ok ? await r.json() : null; } catch {}
    if (!d) { sum.textContent = 'Could not be read just now.'; return; }
    sec.hidden = false;
    sum.textContent = 'Read ' + when(d.at) + '.';
    body.innerHTML = speedHTML(d) + storeHTML(d) + leanHTML(d.lean) + tokenLeanHTML(d.tokenLean) + sigHTML(d.lean.signals);
  }
  refresh.addEventListener('click', load);
  load();
  timer = setInterval(() => { if (!document.hidden && !sec.hidden) load(); }, 60e3);
  window.addEventListener('pagehide', () => clearInterval(timer));
})();
