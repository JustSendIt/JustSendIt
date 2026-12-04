/* ===== messages.js — the Messages page (owner, 2026-12-04: "setup a full message box system using this encryption that users can
   send messages back and forth to each other privately, and have the rocket message show up as a message received from the
   sender in the message box system. Make it feel like any other messaging system on other social medias that is simple and
   intuitive with the best UI/UX and sendy branding") =====
   Three tabs on the left: Chats, Requests (people who are not your Frens, until you accept) and Frens (requests for you, your
   Frens, the requests you sent). The conversation on the right (the whole screen on a phone). Every message is sealed and
   opened in this browser by sendcrypt.js; the site hands back ciphertext (GET /api/msg/thread) and never sees the words. A
   Rocket shows as a message of its own, with the crypto it carried as the chain shows it. New messages are fetched every few
   seconds while the conversation is on screen. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const app = $('dm-app'), gateEl = $('dm-gate'), list = $('dm-list'), conv = $('dm-conv'), empty = $('dm-empty'), msgsEl = $('dm-msgs');
  const text = $('dm-text'), sendBtn = $('dm-send'), banner = $('dm-banner'), lockBar = $('dm-lock');
  if (!app) return;
  const MAX = 1000;
  let box = 'chats', convos = [], frens = null, cur = null, lastId = 0, firstId = 0, seen = 0, polling = null, listPoll = null, sending = false, finding = false;
  const sfx = (n) => { if (window.SFX) SFX.play(n); };
  async function call(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts && opts.body ? { method: opts.method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.body) } : opts || {}));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'that did not go through (' + r.status + ')'), { status: r.status, data: j });
    return j;
  }
  const ago = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); if (s < 60) return 'now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h'; if (s < 604800) return Math.floor(s / 86400) + 'd'; return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }); };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dayOf = (t) => { const d = new Date(t), n = new Date(); if (d.toDateString() === n.toDateString()) return 'Today'; const y = new Date(n - 864e5); if (d.toDateString() === y.toDateString()) return 'Yesterday'; return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }); };
  function amountOf(r) {
    if (!r || r.amount == null) return null;
    const s = String(r.amount).padStart(r.decimals + 1, '0'), w = s.slice(0, -r.decimals), f = s.slice(-r.decimals).replace(/0+$/, '').slice(0, 6);
    return Number(w).toLocaleString('en-US') + (f ? '.' + f : '') + ' ' + (r.token === 'ETH' ? 'ETH' : '$SEND');
  }
  const ava = (p) => '<span class="dm-ava" aria-hidden="true">' + esc((p && p.avatar) || '🚀') + '</span>';
  const plain = (s) => esc(s).replace(/\n/g, '<br>');
  async function opened(m) { if (!m.env) return { text: '' }; return window.SENDCRYPT ? SENDCRYPT.open(m) : { error: 'locked' }; }
  const lockedWord = (o) => (o.error === 'locked' ? '🔒 Loading…' : o.error === 'not-here' ? '🔒 Sent before this browser joined' : '⚠️ Can’t be opened');

  /* ---------- Messages are on by default: this bar only offers older messages on a new browser, or says the browser can't ---------- */
  const DISMISS = 'jsi-dm-restore-no';
  async function paintLock() {
    const st = window.SENDCRYPT ? await SENDCRYPT.ready() : 'unsupported';
    lockBar.hidden = true;
    if (st === 'unsupported') { lockBar.hidden = false; lockBar.innerHTML = '<span>This browser can’t do private messages. Try a current Chrome, Safari, Firefox or Edge.</span>'; return st; }
    if (st !== 'ready') return st;
    let info = null; try { info = await SENDCRYPT.backupInfo(); } catch {}
    let dismissed = false; try { dismissed = localStorage.getItem(DISMISS) === (info && info.key && info.key.pub); } catch {}
    if (info && info.key && !info.here && !dismissed) {
      lockBar.hidden = false;
      lockBar.innerHTML = '<span>📥 Your earlier messages are locked to another browser. Enter your message passcode to read them here too.</span>' +
        '<button class="btn btn-primary btn-sm" type="button" id="dm-unlock" data-tip="Opens your earlier messages in this browser with your message passcode">Enter passcode</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" id="dm-unlock-no" data-tip="Hides this; new messages work here either way">Not now</button>';
    }
    return st;
  }
  function askPasscode(mode) {   // mode 'restore' | 'set'
    return new Promise((resolve) => {
      const s = showSheet(mode === 'set' ? '🔐 Message passcode' : '📥 Your earlier messages',
        '<p class="dm-small">' + (mode === 'set'
          ? 'Optional. With a passcode, any browser you sign in on can read your earlier messages too. It locks this browser’s key before a copy is kept, so Just Send It still can’t read anything. Write it down: nobody can reset it.'
          : 'Enter the message passcode you set on your other browser.') + '</p>' +
        '<form class="sc-form" id="dm-pc"><label class="f-label" for="dm-pc-1">' + (mode === 'set' ? 'New passcode (6 or more characters)' : 'Message passcode') + '</label><input class="addr-input" id="dm-pc-1" type="password" minlength="6" maxlength="128" autocomplete="' + (mode === 'set' ? 'new-password' : 'current-password') + '">' +
        (mode === 'set' ? '<label class="f-label" for="dm-pc-2">Type it again</label><input class="addr-input" id="dm-pc-2" type="password" minlength="6" maxlength="128" autocomplete="new-password">' : '') +
        '<button class="btn btn-primary sc-go" type="submit" data-tip="' + (mode === 'set' ? 'Locks a copy of this browser’s key with your passcode' : 'Opens your earlier messages in this browser') + '">' + (mode === 'set' ? 'Save passcode 🔐' : 'Open 📥') + '</button><p class="sc-status" role="status" aria-live="polite"></p></form>');
      const f = s.querySelector('#dm-pc'), st = s.querySelector('.sc-status'), p1 = s.querySelector('#dm-pc-1'), p2 = s.querySelector('#dm-pc-2'), go = s.querySelector('.sc-go');
      let done = false;
      s.querySelectorAll('[data-close]').forEach((x) => x.addEventListener('click', () => { if (!done) { done = true; resolve(false); } }));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (p1.value.length < 6) { st.textContent = 'Use at least 6 characters.'; return; }
        if (p2 && p2.value !== p1.value) { st.textContent = 'The two passcodes don’t match.'; return; }
        go.disabled = true; st.textContent = mode === 'set' ? 'Locking…' : 'Opening…';
        try {
          if (mode === 'set') await SENDCRYPT.backup(p1.value); else await SENDCRYPT.restore(p1.value);
          sfx('success'); done = true; s.querySelector('[data-close]').click(); resolve(true);
        } catch (err) { st.textContent = err.message; go.disabled = false; }
      });
      setTimeout(() => p1.focus(), 30);
    });
  }
  async function ensureKey() {
    if (!window.SENDCRYPT) return false;
    return SENDCRYPT.gate();
  }
  lockBar.addEventListener('click', async (e) => {
    if (e.target.closest('#dm-unlock-no')) { try { const i = await SENDCRYPT.backupInfo(); localStorage.setItem(DISMISS, i && i.key ? i.key.pub : '1'); } catch {} lockBar.hidden = true; return; }
    if (e.target.closest('#dm-unlock') && await askPasscode('restore')) { await paintLock(); await renderList(); if (cur) await renderThread(true); }
  });

  /* ---------- the left side ---------- */
  function setBox(b, focus) {
    box = b;
    document.querySelectorAll('.dm-tab').forEach((t) => { const on = t.dataset.box === b; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; if (on && focus) t.focus(); });
    finding = false; $('dm-search').value = '';
    load();
  }
  document.querySelector('.dm-tabs').addEventListener('click', (e) => { const t = e.target.closest('.dm-tab'); if (t) { sfx('select'); setBox(t.dataset.box); } });
  document.querySelector('.dm-tabs').addEventListener('keydown', (e) => {
    const tabs = [...document.querySelectorAll('.dm-tab')], i = tabs.findIndex((t) => t.dataset.box === box);
    const n = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : -1;
    if (n >= 0) { e.preventDefault(); setBox(tabs[n].dataset.box, true); }
  });
  function counts(u) {
    const c = (id, n) => { const el = document.querySelector('#' + id + ' .dm-count'); if (el) { el.textContent = n ? String(n > 99 ? '99+' : n) : ''; el.hidden = !n; } };
    if (u) { c('dm-tab-chats', u.chats); c('dm-tab-requests', u.requests); }
    if (frens) c('dm-tab-frens', frens.incoming.length);
  }
  async function load() {
    try {
      if (box === 'frens') { frens = await call('/api/frens'); counts(); }
      else { const j = await call('/api/msg/convos?box=' + box); convos = j.convos; counts(j.unread); }
      if (!frens && box !== 'frens') call('/api/frens').then((f) => { frens = f; counts(); }).catch(() => {});
      await renderList();
    } catch (e) { list.innerHTML = '<p class="dm-note">' + esc(e.message) + '</p>'; }
  }
  async function renderList() {
    if (finding) return;
    if (box === 'frens') return renderFrens();
    if (!convos.length) {
      list.innerHTML = box === 'chats'
        ? '<div class="dm-hello"><div class="dm-sendy" aria-hidden="true">🚀</div><p><b>No chats yet.</b></p><p>Say hi to a Fren, or send someone a Rocket.</p><button class="btn btn-primary btn-sm" type="button" id="dm-hello-new" data-tip="Starts a new conversation with any member">✏️ New message</button></div>'
        : '<div class="dm-hello"><p><b>No requests.</b></p><p>Messages from people who aren’t your Frens wait here until you accept them.</p></div>';
      return;
    }
    const rows = await Promise.all(convos.map(async (c) => {
      let prev = '';
      if (c.last) {
        const o = await opened(c.last);
        const words = o.error ? lockedWord(o) : o.text;
        prev = (c.last.mine ? 'You: ' : '') + (c.last.kind === 'rocket' ? '🚀 ' + (words || (amountOf(c.last.rocket) || 'Rocket')) : words);
      }
      const name = c.with.username;
      return '<li><button type="button" class="dm-row' + (c.unread ? ' is-unread' : '') + (cur && cur.name === name ? ' is-on' : '') + '" data-with="' + esc(name) + '" data-tip="Opens your conversation with @' + esc(name) + '">' +
        ava(c.with) + '<span class="dm-row-main"><span class="dm-row-top"><b>@' + esc(name) + '</b><time>' + ago(c.at) + '</time></span><span class="dm-prev">' + esc(prev) + '</span></span>' +
        (c.unread ? '<span class="dm-dot" aria-label="unread"></span>' : '') + '</button></li>';
    }));
    list.innerHTML = '<ul class="dm-rows">' + rows.join('') + '</ul>';
  }
  function renderFrens() {
    const f = frens || { frens: [], incoming: [], outgoing: [] };
    const person = (p, acts) => '<li class="dm-fren">' + ava(p) + '<a class="dm-fren-name" href="/u/' + encodeURIComponent(p.username) + '">@' + esc(p.username) + '</a><span class="dm-fren-acts">' + acts + '</span></li>';
    const btn = (cls, u, label, tip) => '<button type="button" class="dm-mini ' + cls + '" data-u="' + esc(u) + '" data-tip="' + esc(tip) + '">' + label + '</button>';
    let h = '';
    if (f.incoming.length) h += '<h2 class="dm-h2">Fren requests</h2><ul class="dm-frens">' + f.incoming.map((p) => person(p, btn('dm-accept', p.username, '✓ Accept', 'Accepts @' + p.username + ' as your Fren') + btn('dm-decline', p.username, 'Decline', 'Turns down @' + p.username + '’s Fren request quietly'))).join('') + '</ul>';
    h += '<h2 class="dm-h2">Your Frens <span class="dm-n">' + f.frens.length + '</span></h2>' + (f.frens.length
      ? '<ul class="dm-frens">' + f.frens.map((p) => person(p, btn('dm-chat', p.username, '💬', 'Opens your chat with @' + p.username) + '<button type="button" class="dm-mini" data-rocket-to="' + esc(p.username) + '" data-tip="Sends @' + esc(p.username) + ' a Rocket">🚀</button>')).join('') + '</ul>'
      : '<p class="dm-note">No Frens yet. Send a Fren request from anyone’s Send Wall.</p>');
    if (f.outgoing.length) h += '<h2 class="dm-h2">Requests you sent</h2><ul class="dm-frens">' + f.outgoing.map((p) => person(p, btn('dm-cancel', p.username, 'Cancel', 'Takes back your Fren request to @' + p.username))).join('') + '</ul>';
    list.innerHTML = h;
  }
  async function fren(u, action, btn) {
    btn.disabled = true;
    try { await call('/api/users/' + encodeURIComponent(u) + '/fren', { body: { action } }); sfx(action === 'accept' ? 'follow' : 'tap'); if (action === 'accept' && window.sendToast) sendToast('You and @' + u + ' are Frens now 🤝'); frens = await call('/api/frens'); counts(); renderFrens(); }
    catch (e) { btn.disabled = false; if (window.sendToast) sendToast(e.message); }
  }
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.dm-row'); if (row) { openThread(row.dataset.with); return; }
    const b = e.target.closest('.dm-mini');
    if (b && b.dataset.u) {
      if (b.classList.contains('dm-chat')) openThread(b.dataset.u);
      else if (b.classList.contains('dm-accept')) fren(b.dataset.u, 'accept', b);
      else if (b.classList.contains('dm-decline')) fren(b.dataset.u, 'decline', b);
      else if (b.classList.contains('dm-cancel')) fren(b.dataset.u, 'cancel', b);
      return;
    }
    if (e.target.closest('#dm-hello-new')) startNew();
  });

  /* new message / search: chats you have by name, then any member */
  function startNew() { const s = $('dm-search'); s.focus(); s.select(); }
  $('dm-new').addEventListener('click', startNew);
  let findT = null, findSeq = 0;
  $('dm-search').addEventListener('input', (e) => {
    clearTimeout(findT);
    const q = e.target.value.trim().replace(/^@/, '').toLowerCase();
    if (!q) { finding = false; renderList(); return; }
    finding = true;
    findT = setTimeout(async () => {
      const n = ++findSeq;
      let users = [];
      try { users = (await call('/api/search?q=' + encodeURIComponent(q))).users || []; } catch {}
      if (n !== findSeq || !finding) return;
      const me = window.AUTH && AUTH.user ? AUTH.user.username : '';
      users = users.filter((u) => u.username !== me).slice(0, 8);
      list.innerHTML = '<p class="dm-h2">Start a chat</p>' + (users.length ? '<ul class="dm-rows">' + users.map((u) => '<li><button type="button" class="dm-row" data-with="' + esc(u.username) + '" data-tip="Opens a conversation with @' + esc(u.username) + '">' + ava(u) +
        '<span class="dm-row-main"><span class="dm-row-top"><b>@' + esc(u.username) + '</b></span><span class="dm-prev">' + (u.frens ? u.frens + ' Frens' : 'Send member') + '</span></span></button></li>').join('') + '</ul>' : '<p class="dm-note">No member by that name.</p>');
    }, 200);
  });

  /* ---------- the conversation ---------- */
  async function openThread(name) {
    if (!name) return;
    stopPoll();
    cur = { name, head: null };
    lastId = 0; firstId = 0; seen = 0;
    app.classList.add('show-thread');
    empty.hidden = true; conv.hidden = false;
    msgsEl.innerHTML = '<li class="dm-note">Loading…</li>';
    const u = new URL(location.href); u.searchParams.set('with', name); u.searchParams.delete('tab'); history.replaceState(null, '', u.pathname + u.search);
    list.querySelectorAll('.dm-row').forEach((r) => r.classList.toggle('is-on', r.dataset.with === name));
    await renderThread(true);
    startPoll();
    if (window.matchMedia('(min-width: 761px)').matches) text.focus({ preventScroll: true });
  }
  function closeThread() {
    stopPoll(); cur = null; app.classList.remove('show-thread'); conv.hidden = true; empty.hidden = false;
    const u = new URL(location.href); u.searchParams.delete('with'); history.replaceState(null, '', u.pathname + u.search);
    list.querySelectorAll('.dm-row.is-on').forEach((r) => r.classList.remove('is-on'));
  }
  $('dm-back').addEventListener('click', closeThread);

  async function bubble(m, prev) {
    let h = '';
    if (!prev || dayOf(prev.at) !== dayOf(m.at)) h += '<li class="dm-day"><span>' + dayOf(m.at) + '</span></li>';
    const o = await opened(m), words = o.error ? '<i class="dm-locked">' + lockedWord(o) + '</i>' : plain(o.text);
    const tail = '<span class="dm-time">' + clock(m.at) + '</span>';
    if (m.kind === 'rocket') {
      const r = m.rocket, amt = amountOf(r);
      const cr = !r ? '' : '<div class="dm-rk-crypto is-' + esc(r.status) + '">' +
        (r.status === 'landed' ? '<b>💸 ' + esc(amt) + '</b><span>landed in ' + (m.mine ? 'their' : 'your') + ' wallet</span>'
          : r.status === 'sent' ? '<b>⏳ ' + (m.mine && r.want ? 'Sending crypto' : 'Crypto on its way') + '</b><span>checking the chain…</span>'
          : '<b>⚠️ No crypto arrived</b><span>' + esc(r.note || 'the chain shows no transfer') + '</span>') +
        (r.txUrl ? '<a href="' + esc(r.txUrl) + '" target="_blank" rel="noopener noreferrer" data-tip="Opens this transfer on the Robinhood Chain explorer">View on chain ↗</a>' : '') + '</div>';
      h += '<li class="dm-msg dm-rk ' + (m.mine ? 'is-mine' : 'is-theirs') + '" data-id="' + m.id + '"><div class="dm-rk-card"><div class="dm-rk-head"><span class="dm-rk-ship" aria-hidden="true">🚀</span> ' + (m.mine ? 'You sent a Rocket' : 'Rocket from @' + esc(cur.name)) + '</div>' +
        (m.env ? '<p class="dm-rk-text">' + words + '</p>' : '') + cr + tail + '</div></li>';
    } else h += '<li class="dm-msg ' + (m.mine ? 'is-mine' : 'is-theirs') + '" data-id="' + m.id + '"><div class="dm-bub">' + words + tail + '</div></li>';
    return h;
  }
  async function renderThread(full) {
    if (!cur) return;
    const name = cur.name;
    let j;
    try { j = await call('/api/msg/thread?with=' + encodeURIComponent(name) + (full ? '' : '&after=' + lastId)); }
    catch (e) { if (full) msgsEl.innerHTML = '<li class="dm-note">' + esc(e.message) + '</li>'; return; }
    if (!cur || cur.name !== name) return;
    cur.head = j;
    paintHead(j);
    const atBottom = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 80;
    if (full) {
      let h = j.more ? '<li class="dm-older"><button type="button" id="dm-older" data-tip="Shows earlier messages in this conversation">Show earlier messages</button></li>' : '';
      let prev = null;
      for (const m of j.messages) { h += await bubble(m, prev); prev = m; }
      msgsEl.innerHTML = h || '<li class="dm-start"><div class="dm-sendy" aria-hidden="true">👋</div><p>This is the start of your chat with <b>@' + esc(name) + '</b>.</p><p class="dm-note">🔐 Messages here are locked in your browser: only the two of you can read them.</p></li>';
      firstId = j.messages.length ? j.messages[0].id : 0;
    } else if (j.messages.length) {
      const start = msgsEl.querySelector('.dm-start'); if (start) start.remove();
      const prevEl = msgsEl.querySelector('.dm-msg:last-of-type');
      let prev = prevEl ? { at: Number(prevEl.dataset.at) || Date.now() } : null, h = '';
      for (const m of j.messages) { if (msgsEl.querySelector('[data-id="' + m.id + '"]')) continue; h += await bubble(m, prev); prev = m; }
      msgsEl.insertAdjacentHTML('beforeend', h);
      if (j.messages.some((m) => !m.mine)) sfx('notify');
    }
    if (j.messages.length) lastId = Math.max(lastId, j.messages[j.messages.length - 1].id);
    msgsEl.querySelectorAll('.dm-msg').forEach((el) => { const m = j.messages.find((x) => String(x.id) === el.dataset.id); if (m) el.dataset.at = m.at; });
    refreshRockets(j.messages);
    seen = j.seen || 0; paintSeen();
    if (full || atBottom) msgsEl.scrollTop = msgsEl.scrollHeight;
    if (lastId && !document.hidden) call('/api/msg/read', { body: { with: name, upTo: lastId } }).then((r) => { if (r.unread) counts(r.unread); const row = list.querySelector('.dm-row[data-with="' + CSS.escape(name) + '"]'); if (row) { row.classList.remove('is-unread'); const d = row.querySelector('.dm-dot'); if (d) d.remove(); } }).catch(() => {});
  }
  function paintSeen() {
    msgsEl.querySelectorAll('.dm-seen').forEach((e) => e.remove());
    const mine = [...msgsEl.querySelectorAll('.dm-msg.is-mine')].pop();
    if (mine && seen >= Number(mine.dataset.id)) mine.insertAdjacentHTML('beforeend', '<span class="dm-seen">Seen</span>');
  }
  /* a Rocket still being checked: ask again until the chain answers */
  const watching = new Set();
  function refreshRockets(ms) {
    for (const m of ms) {
      if (!m.rocket || m.rocket.status !== 'sent' || watching.has(m.rocket.id)) continue;
      watching.add(m.rocket.id);
      const tick = async (n) => {
        if (!cur || n > 40) { watching.delete(m.rocket.id); return; }
        try {
          const r = (await call('/api/rockets/' + m.rocket.id)).rocket;
          if (r.status !== 'sent') {
            watching.delete(m.rocket.id); m.rocket = r;
            const el = msgsEl.querySelector('[data-id="' + m.id + '"]');
            if (el) { const tmp = document.createElement('ol'); tmp.innerHTML = await bubble(m, { at: m.at }); const fresh = tmp.querySelector('.dm-msg'); if (fresh) { fresh.dataset.at = m.at; el.replaceWith(fresh); paintSeen(); } }
            if (r.status === 'landed') sfx('coin');
            return;
          }
        } catch {}
        setTimeout(() => tick(n + 1), 6000);
      };
      setTimeout(() => tick(0), 5000);
    }
  }
  function paintHead(j) {
    const u = j.with;
    $('dm-who').innerHTML = ava(u) + '<span class="dm-who-t"><a href="/u/' + encodeURIComponent(u.username) + '" data-tip="Opens @' + esc(u.username) + '’s Send Wall">@' + esc(u.username) + '</a>' +
      '<span class="dm-who-s">' + (j.fren === 'frens' ? '🤝 Frens' : j.fren === 'requested' ? 'Fren request sent' : j.fren === 'incoming' ? 'Wants to be Frens' : 'Not Frens yet') + ' · 🔐 encrypted</span></span>';
    $('dm-conv-rocket').dataset.rocketTo = u.username;
    const st = j.state;
    let b = '';
    if (j.blocked) b = j.iBlocked ? '<span>You blocked @' + esc(u.username) + '.</span><button class="btn btn-sm" type="button" data-act="unblock" data-tip="Lets @' + esc(u.username) + ' message you and send you Rockets again">Unblock</button>' : '<span>You can’t message @' + esc(u.username) + '.</span>';
    else if (st === 'request') b = '<span><b>@' + esc(u.username) + '</b> wants to message you. They won’t know you’ve seen it until you reply or accept.</span><button class="btn btn-primary btn-sm" type="button" data-act="accept" data-tip="Moves this chat to your Chats; @' + esc(u.username) + ' can keep writing">Accept</button><button class="btn btn-ghost btn-sm" type="button" data-act="hide" data-tip="Removes this request from your list; it comes back if they write again">Delete</button><button class="btn btn-ghost btn-sm" type="button" data-act="block" data-tip="Stops @' + esc(u.username) + ' messaging you, sending Rockets or Fren requests">Block</button>';
    else if (!j.keys.length) b = '<span>@' + esc(u.username) + ' hasn’t been on Just Send It since private Messages arrived, so there’s nowhere to deliver a message yet. We’ve let them know you want to chat' + (j.crypto ? '; you can still send them a 🚀 Rocket with crypto.' : '.') + '</span>';
    else if (j.why) b = '<span>' + esc(j.why) + '</span>';
    banner.innerHTML = b; banner.hidden = !b;
    const canWrite = j.keys.length > 0 && !j.blocked && !j.why;
    text.disabled = !canWrite; sendBtn.disabled = !canWrite || !text.value.trim();
    text.placeholder = canWrite ? 'Message @' + u.username + '…' : '';
  }
  banner.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b || !cur) return;
    const act = b.dataset.act;
    if (act === 'block' && !b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to block'; return; }
    b.disabled = true;
    try {
      if (act === 'accept') await call('/api/msg/accept', { body: { with: cur.name } });
      else if (act === 'hide') { await call('/api/msg/hide', { body: { with: cur.name } }); closeThread(); load(); return; }
      else await call('/api/msg/block', { body: { with: cur.name, on: act === 'block' } });
      sfx('tap'); await renderThread(true); load();
    } catch (err) { b.disabled = false; if (window.sendToast) sendToast(err.message); }
  });
  msgsEl.addEventListener('click', async (e) => {
    if (!e.target.closest('#dm-older') || !cur) return;
    const j = await call('/api/msg/thread?with=' + encodeURIComponent(cur.name) + '&before=' + firstId).catch(() => null);
    if (!j || !j.messages.length) { e.target.closest('.dm-older').remove(); return; }
    let h = j.more ? '<li class="dm-older"><button type="button" id="dm-older" data-tip="Shows earlier messages in this conversation">Show earlier messages</button></li>' : '', prev = null;
    for (const m of j.messages) { h += await bubble(m, prev); prev = m; }
    const before = msgsEl.scrollHeight;
    e.target.closest('.dm-older').remove();
    msgsEl.insertAdjacentHTML('afterbegin', h);
    firstId = j.messages[0].id;
    msgsEl.scrollTop += msgsEl.scrollHeight - before;
  });

  /* writing */
  function grow() { text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 160) + 'px'; sendBtn.disabled = sending || text.disabled || !text.value.trim(); $('dm-left').textContent = text.value.length > MAX - 100 ? String(MAX - text.value.length) : ''; }
  text.addEventListener('input', grow);
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('dm-compose').requestSubmit(); } });
  $('dm-compose').addEventListener('submit', async (e) => {
    e.preventDefault();
    const words = text.value.trim();
    if (!words || sending || !cur || !cur.head) return;
    if (!(await ensureKey())) return;
    sending = true; grow();
    const send = async (head) => call('/api/msg/send', { body: Object.assign({ to: cur.name, kind: 'text' }, await SENDCRYPT.seal(head.keys, head.myKeys, words)) });
    try {
      let j;
      try { j = await send(cur.head); }
      catch (err) { if (err.status === 409 && err.data && err.data.keyChanged === 'devices') { await renderThread(true); j = await send(cur.head); } else throw err; }
      text.value = ''; grow(); sfx('send');
      await renderThread(false);
      msgsEl.scrollTop = msgsEl.scrollHeight;
      load();
    } catch (err) { sfx('error'); if (window.sendToast) sendToast(err.message); }
    finally { sending = false; grow(); text.focus({ preventScroll: true }); }
  });

  /* the ⋯ menu: safety code, report, block */
  const more = $('dm-more'), menu = $('dm-menu');
  more.addEventListener('click', () => { const open = menu.hidden; menu.hidden = !open; more.setAttribute('aria-expanded', String(open)); });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('#dm-menu, #dm-more')) { menu.hidden = true; more.setAttribute('aria-expanded', 'false'); } });
  menu.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-menu]'); if (!b || !cur || !cur.head) return;
    const what = b.dataset.menu;
    if (what === 'safety') {
      menu.hidden = true;
      if (!cur.head.keys.length) { if (window.sendToast) sendToast('@' + cur.name + ' has no device to seal for yet'); return; }
      const code = await SENDCRYPT.safetyCode(cur.head.myKeys, cur.head.keys);
      showSheet('🛡️ Safety code', '<p class="dm-code">' + esc(code) + '</p><p>Compare this code with @' + esc(cur.name) + ', in person or somewhere you trust. If both of you see the same 20 digits, your messages are locked to each other’s real devices and no one has slipped a different key in between. It changes when either of you signs in on a new browser.</p>');
      return;
    }
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.dataset.label = b.textContent; b.textContent = what === 'report' ? 'Tap again: report with their last messages' : 'Tap again to block @' + cur.name; return; }
    menu.hidden = true; b.textContent = b.dataset.label; delete b.dataset.armed;
    try {
      if (what === 'block') { await call('/api/msg/block', { body: { with: cur.name, on: true } }); if (window.sendToast) sendToast('@' + cur.name + ' is blocked'); await renderThread(true); load(); }
      else {
        // the moderators can't read sealed messages: a report carries the reporter's own copy of the latest ones from them
        const theirs = [...msgsEl.querySelectorAll('.dm-msg.is-theirs')].slice(-5).map((el) => (el.querySelector('.dm-bub, .dm-rk-text') || {}).innerText || '').map((s) => s.replace(/\s*\d{1,2}:\d{2}\s*[AP]M$/i, '').trim()).filter(Boolean);
        await call('/api/report', { body: { kind: 'user', username: cur.name, reason: ('Reported from Messages. Their latest messages, as the reporter saw them: ' + theirs.map((s) => '“' + s + '”').join(' ')).slice(0, 500) } });
        if (window.sendToast) sendToast('Thanks. The moderators will look at it.');
      }
    } catch (err) { if (window.sendToast) sendToast(err.message); }
  });
  function showSheet(title, html) {
    const s = document.createElement('div'); s.className = 'sc-modal dm-sheet';
    s.innerHTML = '<div class="modal-backdrop" data-close></div><div class="modal-card sc-card" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><button class="modal-x" type="button" data-close aria-label="Close" data-tip="Closes this box">✕</button><h2 class="sc-title">' + esc(title) + '</h2>' + html + '</div>';
    document.body.appendChild(s);
    const close = () => { s.remove(); document.removeEventListener('keydown', k); };
    const k = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', k);
    s.querySelectorAll('[data-close]').forEach((x) => x.addEventListener('click', close));
    const first = s.querySelector('button, select, input'); if (first) first.focus();
    return s;
  }

  /* settings: the Rocket wallet, the passcode, this device */
  $('dm-settings').addEventListener('click', async () => {
    let w = null; try { w = await call('/api/rockets/wallet'); } catch {}
    const opts = w ? '<option value="">Off: no crypto Rockets</option>' + w.wallets.map((x) => '<option value="' + x.id + '"' + (w.wallet && w.wallet.id === x.id ? ' selected' : '') + '>' + esc((x.label ? x.label + ' · ' : '') + x.short) + '</option>').join('') : '';
    const s = showSheet('Messages settings',
      '<h3 class="dm-h3">🚀 Crypto Rockets</h3><p class="dm-small">Pick one of your linked wallets to receive crypto in Rockets. Anyone who sends you crypto sees that wallet’s address in their own wallet when they confirm, so leave it off if you’d rather not share one.</p>' +
      (w && w.wallets.length ? '<label class="f-label" for="dm-rw">Receive crypto at</label><select class="ab-select" id="dm-rw" data-tip="Chooses the wallet crypto Rockets are sent to, or turns them off">' + opts + '</select><p class="dm-small" id="dm-rw-st" role="status" aria-live="polite"></p>'
        : '<p class="dm-small">Link a wallet on your <a href="/profile#connected-wallet">dashboard</a> first.</p>') +
      '<h3 class="dm-h3">🔐 Message passcode (optional)</h3><p class="dm-small">Messages work without one. Each browser reads what arrives after you first sign in on it; a passcode lets a new browser read your earlier messages too.</p>' +
      '<button class="btn btn-sm" type="button" id="dm-setpc" data-tip="Locks a copy of this browser’s key with a passcode, so your other browsers can read your earlier messages">Set or change passcode</button>');
    const sel = s.querySelector('#dm-rw');
    if (sel) sel.addEventListener('change', async () => {
      const st = s.querySelector('#dm-rw-st');
      try { const r = await call('/api/rockets/wallet', { body: { id: sel.value ? Number(sel.value) : null } }); st.textContent = r.wallet ? 'Crypto Rockets go to ' + r.wallet.short + '.' : 'Crypto Rockets are off.'; sfx('on'); }
      catch (e) { st.textContent = e.message; }
    });
    s.querySelector('#dm-setpc').addEventListener('click', async () => { s.querySelector('[data-close]').click(); if (await askPasscode('set') && window.sendToast) sendToast('Passcode saved: use it when you sign in on another browser'); });
  });

  /* polling: the open conversation every few seconds, the list now and then; paused while the tab is hidden */
  function startPoll() { stopPoll(); polling = setInterval(() => { if (!document.hidden && cur) renderThread(false); }, 3500); }
  function stopPoll() { if (polling) clearInterval(polling); polling = null; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { load(); if (cur) renderThread(false); } });

  async function boot() {
    const u = window.AUTH && AUTH.user;
    if (!u) {
      app.hidden = true; gateEl.hidden = false;
      gateEl.innerHTML = '<div class="dm-hello"><div class="dm-sendy" aria-hidden="true">💬</div><p><b>Sign in to use Messages.</b></p><p>Private chats with your Frens, and Rockets that can carry crypto.</p><button class="btn btn-primary" type="button" id="dm-signin" data-tip="Opens sign-in, then brings you back to Messages">Sign in 🚪</button></div>';
      $('dm-signin').addEventListener('click', () => AUTH.open && AUTH.open());
      stopPoll(); if (listPoll) clearInterval(listPoll); listPoll = null;
      return;
    }
    gateEl.hidden = true; app.hidden = false;
    await paintLock();
    const q = new URLSearchParams(location.search), tab = q.get('tab');
    if (tab === 'frens' || tab === 'requests') setBox(tab); else await load();
    if (q.get('with')) openThread(q.get('with'));
    if (!listPoll) listPoll = setInterval(() => { if (!document.hidden && !finding) load(); }, 15000);
  }
  if (window.AUTH && AUTH.ready && AUTH.ready.then) AUTH.ready.then(boot, boot); else boot();
  document.addEventListener('auth:change', boot);
})();
