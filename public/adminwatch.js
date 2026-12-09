/* ===== The site watchdog on the admin page =====
   Owner, 2026-12-03: "Build the watchdog and fix automatically no need for the alert", then "instead put all that info logs in
   the admin section". scripts/watchdog.sh asks /healthz every minute and restarts the server after three failed checks in a
   row; this draws what it wrote (GET /api/admin/watchdog): its last check, the Mac's load, swap and free memory, the server
   process, the heaviest processes, and its log of failed checks, restarts and recoveries, newest first. Read again every
   minute while the page is open. Admin-only, like admin.js: the server answers 404 for this file and that route to anyone
   else. A figure the watchdog could not read shows as —, never as 0. */
(function () {
  const sec = document.getElementById('adm-watch');
  if (!sec) return;
  const sum = document.getElementById('adm-watch-sum'), body = document.getElementById('adm-watch-body'), refresh = document.getElementById('adm-watch-refresh');
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (t) => { try { return new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
  const span = (s) => { s = Math.max(0, Math.round(s)); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? d + ' d ' + h + ' h' : h ? h + ' h ' + m + ' min' : m ? m + ' min' : s + ' s'; };
  const gb = (mbv) => (mbv == null ? '—' : (mbv / 1024).toFixed(1) + ' GB');
  const mem = (kB) => (kB == null ? '—' : kB >= 1048576 ? (kB / 1048576).toFixed(1) + ' GB' : Math.round(kB / 1024) + ' MB');
  const STAT = { R: 'running', S: 'sleeping', I: 'idle', U: 'waiting on the disk', T: 'stopped', Z: 'exited' };
  const statOf = (s) => (s && s.stat ? STAT[s.stat[0]] || s.stat : '—');
  const check = (e) => (e.code ? 'answered ' + e.code : 'no answer') + ' · ' + e.ms + ' ms';
  const KIND = { fail: 'Failed check', restart: 'Restarted', recovered: 'Answering again' };
  let data = null, all = false, shownFor = null, timer = null;

  function status(d) {
    if (!d.installed) return ['is-off', '○ The watchdog has not run on this server yet. On the Mac that serves the site, run scripts/watchdog.sh install in the live checkout.'];
    const s = d.state, age = (d.at - s.at) / 1000;
    if (age > 300) return ['is-bad', '⚠️ The watchdog last checked ' + span(age) + ' ago, so it may have stopped. Run scripts/watchdog.sh install in the live checkout.'];
    if (s.stopped) return ['is-off', '⏸ The server is stopped in launchd, so the watchdog leaves it alone.'];
    if (s.ok) return ['is-ok', '✔ The site is answering: checked ' + span(age) + ' ago, in ' + s.ms + ' ms. Three failed checks in a row restart the server.'];
    return ['is-bad', '⚠️ Not answering: ' + s.fails + ' failed check' + (s.fails === 1 ? '' : 's') + ' in a row since ' + when(s.downSince) + (s.restarts ? '; restarted ' + s.restarts + ' time' + (s.restarts === 1 ? '' : 's') + ' so far' : '; it restarts after ' + s.failsToRestart) + '.'];
  }
  function tile(label, value, note, bad) { return '<div class="adm-ga-tile' + (bad ? ' is-bad' : '') + '"><b>' + esc(value) + '</b><span>' + esc(label) + '</span>' + (note ? '<i>' + esc(note) + '</i>' : '') + '</div>'; }
  function tiles(d) {
    const s = d.state || {}, l = s.load, w = d.week, srv = s.server;
    const swapPct = s.swapTotalMB ? Math.round(s.swapUsedMB / s.swapTotalMB * 100) : null;
    return '<div class="adm-ga-tiles adm-wd-tiles">' +
      tile('load, last minute', l ? l[0].toFixed(1) : '—', l ? 'on ' + (s.cpus || '—') + ' CPUs · 5 min ' + l[1].toFixed(1) + ' · 15 min ' + l[2].toFixed(1) : '', !!(l && s.cpus && l[0] > 2 * s.cpus)) +
      tile('swap used', s.swapTotalMB ? gb(s.swapUsedMB) + ' of ' + gb(s.swapTotalMB) : '—', swapPct == null ? '' : swapPct + '% full', swapPct != null && swapPct >= 95) +
      tile('memory free', s.freePct == null ? '—' : s.freePct + '%', s.memBytes ? 'of ' + Math.round(s.memBytes / 1073741824) + ' GB' : '', s.freePct != null && s.freePct < 10) +
      tile('the server process', statOf(srv), srv ? 'pid ' + srv.pid + ' · ' + mem(srv.rssKB) + ' in memory' : '', !!(srv && srv.stat && srv.stat[0] === 'U')) +
      tile('up since', when(d.server.bootAt), span((d.at - d.server.bootAt) / 1000) + ' ago') +
      tile('restarts, last 7 days', String(w.restarts), w.outages + ' outage' + (w.outages === 1 ? '' : 's') + (w.longestS ? ', longest ' + span(w.longestS) : '') + ' · ' + w.failedChecks + ' failed check' + (w.failedChecks === 1 ? '' : 's'), w.restarts > 0) +
    '</div>';
  }
  const procs = (top) => (top && top.length ? '<ul class="adm-wd-top">' + top.map((p) => '<li><b>' + esc(p.name) + '</b>' + (p.dir ? ' <span>~/' + esc(p.dir) + '</span>' : '') + ' · ' + mem(p.rssKB) + '</li>').join('') + '</ul>' : '');
  function events(d) {
    if (!d.events.length) return '<p class="modal-note">Nothing logged yet: no failed check since the watchdog started.</p>';
    const list = all ? d.events : d.events.slice(0, 50);
    return '<div class="adm-dau-table"><table class="adm-wd-log"><thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Check</th><th scope="col">Load</th><th scope="col">Swap used</th><th scope="col">Server</th><th scope="col">Note</th></tr></thead><tbody>' +
      list.map((e) => '<tr class="is-' + esc(e.kind) + '"><td>' + esc(when(e.t)) + '</td><td>' + esc(KIND[e.kind] || e.kind) + '</td><td>' + esc(check(e)) + '</td><td>' + (e.load ? e.load[0].toFixed(1) : '—') + '</td><td>' + (e.swapTotalMB ? (e.swapUsedMB / 1024).toFixed(1) + ' / ' + gb(e.swapTotalMB) : '—') + '</td><td>' + esc(statOf(e.server)) + '</td>' +
        '<td>' + esc(e.note) + (e.kind === 'recovered' ? ' after ' + esc(span(e.downS)) : '') + (e.top && e.top.length ? '<details><summary>heaviest processes</summary>' + procs(e.top) + '</details>' : '') + '</td></tr>').join('') +
      '</tbody></table></div>' +
      (d.events.length > 50 ? '<button class="btn btn-sm" type="button" id="adm-watch-all" data-tip="' + (all ? 'Shows only the latest 50 entries' : 'Shows every entry the watchdog has kept') + '">' + (all ? 'Show the latest 50' : 'Show all ' + d.events.length) + '</button>' : '');
  }
  /* the edge check: is what Cloudflare serves for each site exactly what our servers send (scripts/edgecheck.mjs) */
  function edgeHTML(d) {
    const e = d.edge;
    if (!e) return '<h3 class="adm-h3">Edge check: what Cloudflare serves 🛡️</h3><p class="modal-note">Not run yet. On the Mac that serves the sites, run <code>node scripts/edgecheck.mjs install</code> in the live checkout.</p>';
    const age = (d.at - e.at) / 1000;
    const rows = e.sites.map((s) => {
      const bad = s.problems.filter((p) => p.kind !== 'stale'), stale = s.problems.filter((p) => p.kind === 'stale');
      const head = s.error ? '⚠️ ' + esc(s.name) + ': the check could not run (' + esc(s.error) + ')'
        : s.originDown ? '⚠️ ' + esc(s.name) + ': its own server did not answer, so nothing was compared'
        : s.ok ? '✔ ' + esc(s.name) + ': ' + s.pages + ' pages and ' + s.assets + ' scripts and stylesheets match what our server sends' + (stale.length ? ' (' + stale.length + ' old cached cop' + (stale.length === 1 ? 'y' : 'ies') + ' at Cloudflare)' : '')
        : '🚨 ' + esc(s.name) + ': Cloudflare is serving something our server did not send';
      return '<li class="' + (s.ok ? 'is-ok' : 'is-bad') + '"><b>' + head + '</b>' +
        (bad.length || stale.length ? '<ul class="adm-wd-top">' + bad.concat(stale).slice(0, 12).map((p) => '<li><b>' + esc(p.kind) + '</b> ' + esc(p.url.replace(/^https?:\/\/[^/]+/, '')) + ' · ' + esc(p.detail) + '</li>').join('') + '</ul>' : '') + '</li>';
    }).join('');
    const ev = (d.edgeEvents || []).slice(0, 20).map((x) => '<li>' + esc(when(x.t)) + ' · <b>' + esc(x.site) + '</b> · ' + esc(x.kind) + (x.problems && x.problems.length ? ': ' + esc(x.problems.slice(0, 3).map((p) => p.url.replace(/^https?:\/\/[^/]+/, '') + ' (' + p.kind + ')').join(', ')) : '') + '</li>').join('');
    return '<h3 class="adm-h3">Edge check: what Cloudflare serves 🛡️</h3>' +
      '<p class="modal-note">Once an hour, at a random time, each site\u2019s pages, scripts and stylesheets are fetched through Cloudflare and compared byte for byte with what our own server sends, security headers included. A difference means something between our server and visitors changed the site. Last checked ' + span(age) + ' ago' + (age > 2400 ? ' \u2014 the check may have stopped' : '') + '.</p>' +
      '<ul class="adm-edge">' + rows + '</ul>' + (ev ? '<details><summary>Earlier findings</summary><ul class="adm-wd-top">' + ev + '</ul></details>' : '');
  }
  function paint() {
    if (!data) return;
    const [cls, text] = status(data);
    sum.className = 'modal-note adm-wd-sum ' + cls; sum.textContent = text;
    body.innerHTML = !data.installed ? edgeHTML(data) : tiles(data) +
      '<h3 class="adm-h3">The heaviest processes now</h3>' + (procs(data.state.top) || '<p class="modal-note">The watchdog could not list them.</p>') +
      '<h3 class="adm-h3">Log: failed checks, restarts and recoveries</h3>' + events(data) + edgeHTML(data);
  }
  async function load() {
    try {
      const r = await fetch('/api/admin/watchdog', { credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'request failed (' + r.status + ')');
      data = j; paint();
    } catch (e) { sum.className = 'modal-note adm-wd-sum is-bad'; sum.textContent = '⚠️ The watchdog’s log could not be read: ' + ((e && e.message) || 'unknown error'); }
  }
  refresh.addEventListener('click', load);
  body.addEventListener('click', (ev) => { if (ev.target.closest('#adm-watch-all')) { all = !all; paint(); } });

  // shown to an admin only; read once a visit, then every minute while the page is in view
  function boot() {
    const u = window.AUTH && AUTH.user, ok = !!(u && u.admin);
    sec.hidden = !ok;
    if (!ok) { data = null; shownFor = null; body.innerHTML = ''; sum.textContent = ''; clearInterval(timer); timer = null; return; }
    const id = u.id || u.username;
    if (shownFor === id) return;
    shownFor = id; load();
    clearInterval(timer); timer = setInterval(() => { if (!document.hidden) load(); }, 60000);
  }
  if (window.AUTH && AUTH.ready && AUTH.ready.then) AUTH.ready.then(boot, boot); else boot();
  document.addEventListener('auth:change', boot);
})();
