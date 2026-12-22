/* ===== Break-in watch on the admin page =====
   Owner, 2026-12-22: "add in an account penetration testing trap tester that shows if anyone is or has tried to hack into an
   account especially the the main Send admin account. Add an on going report in the admin page".

   lib/trap.js records every refused sign-in, wrong second step, ask for the admin page by anyone else and scanner path, and
   each sign-in to an admin account that worked. This draws that record (GET /api/admin/trap): what was aimed at the admin
   account, the admin account's own sign-ins, a count by kind, attempts a day for 30 days, the connections trying the most,
   and the latest entries. Read again every minute while the page is in view. "Test the traps" (POST /api/admin/trap/test)
   runs each trap once with a made-up attempt and removes it again. Admin-only, like admin.js: the server answers 404 for
   this file and those routes to anyone else. Every number is a count of what was recorded; what was not recorded shows
   as —, never as 0. */
(function () {
  const sec = document.getElementById('adm-trap');
  if (!sec) return;
  const sum = document.getElementById('adm-trap-sum'), body = document.getElementById('adm-trap-body'), refresh = document.getElementById('adm-trap-refresh');
  const testBtn = document.getElementById('adm-trap-test'), testOut = document.getElementById('adm-trap-test-out');
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
  const when = (t) => { try { return new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
  const dayName = (t) => { try { return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }); } catch { return ''; } };
  const plural = (n, one, many) => num(n) + ' ' + (n === 1 ? one : many);
  let places = null; try { places = new Intl.DisplayNames(['en'], { type: 'region' }); } catch {}
  const place = (cc) => { if (!cc) return '—'; if (cc === 'T1') return 'Tor'; try { return (places && places.of(cc)) || cc; } catch { return cc; } };
  const KIND = {
    login_wrong: 'Wrong password', login_unknown: 'Sign-in as an account that does not exist', login_flood: 'Sign-in limit hit',
    trap_name: 'Sign-in as a decoy name', step2_wrong: 'Right password, wrong second step', step2_locked: 'Second-step limit tripped',
    wallet_wrong: 'Wallet sign-in that did not verify', confirm_wrong: 'Wrong answer to \u201cconfirm it\u2019s you\u201d', confirm_locked: '\u201cConfirm it\u2019s you\u201d limit tripped',
    admin_probe: 'Asked for the admin page or an admin route', trap_path: 'Scanner path', admin_signin: 'Signed in to the admin account',
  };
  const kindName = (k) => KIND[k] || k;
  let data = null, all = false, shownFor = null, timer = null;

  function status(d) {
    const a = d.admin, fresh = a.signins.find((s) => s.fresh === true && d.at - s.at < 7 * 864e5);
    if (a.aimed.h24) return ['is-bad', '⚠️ ' + plural(a.aimed.h24, 'attempt', 'attempts') + ' aimed at the admin account in the past 24 hours' + (a.last ? ', the latest ' + when(a.last.at) + ' (' + kindName(a.last.kind).toLowerCase() + ')' : '') + '.'];
    if (fresh) return ['is-bad', '⚠️ The admin account was signed in to from a new connection on ' + when(fresh.at) + '. If that was not you, change the password and end other sessions.'];
    if (!d.since) return ['is-ok', '✔ Nothing recorded yet. The traps are set.'];
    return ['is-ok', '✔ Nothing aimed at the admin account in the past 24 hours. ' + plural(d.totals.h24, 'other attempt', 'other attempts') + ' recorded in that time.'];
  }
  function tile(label, value, note, bad) { return '<div class="adm-ga-tile' + (bad ? ' is-bad' : '') + '"><b>' + esc(value) + '</b><span>' + esc(label) + '</span>' + (note ? '<i>' + esc(note) + '</i>' : '') + '</div>'; }
  function tiles(d) {
    const a = d.admin.aimed, t = d.totals, scan = d.kinds.find((k) => k.kind === 'trap_path') || {};
    return '<div class="adm-ga-tiles adm-wd-tiles">' +
      tile('at the admin account, 24 hours', num(a.h24), num(a.d7) + ' in 7 days · ' + num(a.all) + ' since the start', a.h24 > 0) +
      tile('all attempts, 24 hours', num(t.h24), num(t.d7) + ' in 7 days') +
      tile('all attempts, 30 days', num(t.d30), num(t.all) + ' since the start') +
      tile('scanner paths, 30 days', num(scan.d30), 'asks for files like /.env') +
      tile('recording since', d.since ? dayName(d.since + 'T12:00:00Z') : '—', d.since ? 'nothing earlier was recorded' : 'no attempt recorded yet') +
      tile('each entry is kept', d.keepDays + ' days', 'its connection hash for ' + d.connDays + ' days') +
    '</div>';
  }
  function accounts(d) {
    const a = d.admin;
    const rows = a.accounts.map((x) => '<li class="' + (x.twofa ? 'is-ok' : 'is-bad') + '"><b>@' + esc(x.username) + ' · two-factor ' + (x.twofa ? 'on ✔' : 'off ⚠️') + '</b> ' +
      (x.sessions == null ? '' : plural(x.sessions, 'session', 'sessions') + ' open · ') + (x.lastSignin ? 'last sign-in recorded ' + esc(when(x.lastSignin)) : 'no sign-in recorded yet') +
      (x.twofa ? '' : '<br>Turn two-factor on in Settings → Security: then a stolen password alone cannot sign in.') + '</li>').join('');
    const list = a.signins.length ? '<div class="adm-dau-table"><table class="adm-wd-log"><thead><tr><th scope="col">When</th><th scope="col">Account</th><th scope="col">Country</th><th scope="col">Connection</th><th scope="col">New connection?</th></tr></thead><tbody>' +
      a.signins.map((s) => '<tr><td>' + esc(when(s.at)) + '</td><td>' + (s.user ? '@' + esc(s.user) : '—') + '</td><td>' + esc(place(s.country)) + '</td><td><code>' + esc(s.conn || '—') + '</code></td><td' + (s.fresh === true ? ' class="adm-trap-new"' : '') + '>' +
        (s.fresh === true ? 'New' : s.fresh === false ? 'Seen before' : 'Unknown: nothing earlier to compare') + '</td></tr>').join('') + '</tbody></table></div>'
      : '<p class="modal-note">No sign-in to an admin account has been recorded yet. The next one will show here.</p>';
    return '<h3 class="adm-h3">The admin account</h3><ul class="adm-edge">' + (rows || '<li class="is-bad"><b>No admin account is set (ADMIN_USER_IDS).</b></li>') + '</ul>' + list;
  }
  function kinds(d) {
    return '<h3 class="adm-h3">By kind</h3><div class="adm-dau-table"><table><thead><tr><th scope="col">What</th><th scope="col">24 hours</th><th scope="col">7 days</th><th scope="col">30 days</th><th scope="col">Since the start</th></tr></thead><tbody>' +
      d.kinds.map((k) => '<tr><td>' + esc(kindName(k.kind)) + '</td><td>' + num(k.h24) + '</td><td>' + num(k.d7) + '</td><td>' + num(k.d30) + '</td><td>' + num(k.all) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  /* attempts a day, the past 30 days in this browser's own time: one bar a day, the part aimed at the admin account in red */
  function chart(d) {
    const DAY = 864e5, days = [], start = new Date(d.at); start.setHours(0, 0, 0, 0);
    for (let i = 29; i >= 0; i--) { const t0 = new Date(start); t0.setDate(t0.getDate() - i); days.push({ t: t0.getTime(), n: 0, a: 0 }); }
    for (const [t, n, a] of d.hours) { for (let i = days.length - 1; i >= 0; i--) if (t >= days[i].t) { days[i].n += n; days[i].a += a; break; } }
    const max = Math.max(1, ...days.map((x) => x.n)), top = days.reduce((m, x) => (x.n > m.n ? x : m), days[0]);
    const W = 300, H = 60, bw = W / days.length;
    const bars = days.map((x, i) => {
      const h = x.n ? Math.max(1.5, x.n / max * (H - 2)) : 0, ha = x.a ? Math.max(1.5, x.a / max * (H - 2)) : 0;
      return (h ? '<rect class="adm-trap-bar" x="' + (i * bw + 1).toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + (bw - 2).toFixed(1) + '" height="' + h.toFixed(1) + '"/>' : '') +
        (ha ? '<rect class="adm-trap-bar is-admin" x="' + (i * bw + 1).toFixed(1) + '" y="' + (H - ha).toFixed(1) + '" width="' + (bw - 2).toFixed(1) + '" height="' + ha.toFixed(1) + '"/>' : '');
    }).join('');
    const say = top.n ? 'Most in a day: ' + num(top.n) + ' on ' + dayName(top.t) + '.' : 'None recorded in the past 30 days.';
    return '<h3 class="adm-h3">Attempts a day, past 30 days</h3><div class="adm-trap-chart" role="img" aria-label="' + esc('Attempts a day for the past 30 days. ' + say) + '">' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true" focusable="false"><line class="adm-trap-base" x1="0" y1="' + H + '" x2="' + W + '" y2="' + H + '"/>' + bars + '</svg></div>' +
      '<p class="modal-note adm-trap-cap">' + esc(dayName(days[0].t)) + ' to today. ' + esc(say) + ' Red is the part aimed at the admin account.</p>';
  }
  function conns(d) {
    if (!d.conns.length) return '';
    return '<h3 class="adm-h3">Connections trying the most, past 30 days</h3><div class="adm-dau-table"><table class="adm-wd-log"><thead><tr><th scope="col">Connection</th><th scope="col">Country</th><th scope="col">Program</th><th scope="col">Attempts</th><th scope="col">At the admin account</th><th scope="col">What</th><th scope="col">Latest</th></tr></thead><tbody>' +
      d.conns.map((c) => '<tr class="' + (c.admin ? 'is-restart' : '') + '"><td><code>' + esc(c.conn) + '</code></td><td>' + esc(place(c.country)) + '</td><td>' + esc(c.agent || '—') + '</td><td>' + num(c.n) + '</td><td>' + num(c.admin) + '</td><td>' + esc(c.kinds.map(kindName).join(', ')) + '</td><td>' + esc(when(c.last)) + '</td></tr>').join('') +
      '</tbody></table></div><p class="modal-note adm-trap-cap">A connection is shown as the first letters of a keyed hash, never as an address.</p>';
  }
  function events(d) {
    if (!d.events.length) return '<h3 class="adm-h3">Latest</h3><p class="modal-note">Nothing recorded yet.</p>';
    const list = all ? d.events : d.events.slice(0, 25);
    return '<h3 class="adm-h3">Latest</h3><div class="adm-dau-table"><table class="adm-wd-log"><thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Times</th><th scope="col">Aimed at</th><th scope="col">From</th><th scope="col">Detail</th></tr></thead><tbody>' +
      list.map((e) => '<tr class="' + (e.kind === 'admin_signin' ? 'is-recovered' : e.admin ? 'is-restart' : '') + '"><td>' + esc(when(e.last)) + '</td><td>' + esc(kindName(e.kind)) + '</td><td>' + num(e.n) + '</td>' +
        '<td>' + (e.user ? '@' + esc(e.user) + (e.admin ? ' (admin)' : '') : '—') + '</td>' +
        '<td>' + esc(place(e.country)) + (e.conn ? ' · <code>' + esc(e.conn) + '</code>' : '') + (e.agent ? ' · ' + esc(e.agent) : '') + (e.actor ? ' · signed in as @' + esc(e.actor) : '') + '</td>' +
        '<td>' + esc(e.detail || (e.kind === 'admin_signin' ? (e.fresh === true ? 'new connection' : e.fresh === false ? 'connection seen before' : '') : '')) + '</td></tr>').join('') +
      '</tbody></table></div>' +
      (d.events.length > 25 ? '<button class="btn btn-sm" type="button" id="adm-trap-all" data-tip="' + (all ? 'Shows only the latest 25 entries' : 'Shows the latest 100 entries') + '">' + (all ? 'Show the latest 25' : 'Show the latest ' + d.events.length) + '</button>' : '') +
      '<p class="modal-note adm-trap-cap">Repeats in one hour from one connection are one line with a count. An admin page left open after its session ends shows here as repeated asks for the same route.</p>';
  }
  function paint() {
    if (!data) return;
    const [cls, text] = status(data);
    sum.className = 'modal-note adm-wd-sum ' + cls; sum.textContent = text;
    body.innerHTML = tiles(data) + accounts(data) + chart(data) + kinds(data) + conns(data) + events(data);
  }
  async function load() {
    try {
      const r = await fetch('/api/admin/trap', { credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'request failed (' + r.status + ')');
      data = j; paint();
    } catch (e) { sum.className = 'modal-note adm-wd-sum is-bad'; sum.textContent = '⚠️ The record of attempts could not be read: ' + ((e && e.message) || 'unknown error'); }
  }
  async function runTest() {
    testBtn.disabled = true; testBtn.title = 'The test is running';
    testOut.innerHTML = '<p class="modal-note">Testing the traps…</p>';
    try {
      const r = await fetch('/api/admin/trap/test', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'request failed (' + r.status + ')');
      const bad = j.checks.filter((c) => !c.ok).length;
      testOut.innerHTML = '<p class="modal-note adm-wd-sum ' + (j.ok ? 'is-ok' : 'is-bad') + '">' + (j.ok ? '✔ All ' + j.checks.length + ' traps caught their made-up attempt.' : '⚠️ ' + bad + ' of ' + j.checks.length + ' traps did not catch their made-up attempt.') +
        ' Tested ' + esc(when(j.at)) + '; the made-up attempts were removed again.</p>' +
        '<ul class="adm-wd-top adm-trap-checks">' + j.checks.map((c) => '<li class="' + (c.ok ? 'is-ok' : 'is-bad') + '">' + (c.ok ? '✔ ' : '✖ ') + esc(c.label) + (c.ok && c.aimed ? ' <span>· flagged as aimed at the admin</span>' : '') + '</li>').join('') + '</ul>';
    } catch (e) { testOut.innerHTML = '<p class="modal-note adm-wd-sum is-bad">⚠️ The test could not run: ' + esc((e && e.message) || 'unknown error') + '</p>'; }
    testBtn.disabled = false; testBtn.removeAttribute('title');
  }
  refresh.addEventListener('click', load);
  testBtn.addEventListener('click', runTest);
  body.addEventListener('click', (ev) => { if (ev.target.closest('#adm-trap-all')) { all = !all; paint(); } });

  // shown to an admin only; read once a visit, then every minute while the page is in view
  function boot() {
    const u = window.AUTH && AUTH.user, ok = !!(u && u.admin);
    sec.hidden = !ok;
    if (!ok) { data = null; shownFor = null; body.innerHTML = ''; testOut.innerHTML = ''; sum.textContent = ''; clearInterval(timer); timer = null; return; }
    const id = u.id || u.username;
    if (shownFor === id) return;
    shownFor = id; load();
    clearInterval(timer); timer = setInterval(() => { if (!document.hidden) load(); }, 60000);
  }
  if (window.AUTH && AUTH.ready && AUTH.ready.then) AUTH.ready.then(boot, boot); else boot();
  document.addEventListener('auth:change', boot);
})();
