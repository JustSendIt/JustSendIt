/* ===== sendcrypt.js — the browser's half of private Messages (owner, 2026-12-04: "Make the message fully encrypted so only the
   user on the other end receiving the message can read it not even the platform has access to read what the message says") =====
   Everything secret happens here, in the member's own browser (Web Crypto), and none of it is ever sent:
   · a key pair per member: ECDH P-256. The public half goes to the site (PUT /api/msg/key). The private half goes only as
     this browser wrapped it with the member's message passcode (PBKDF2-SHA-256, 600,000 rounds → AES-GCM), so the site holds
     a locked box it has no key to; on this device the unlocked key is kept in IndexedDB as a non-extractable CryptoKey
     (unless the member unticks "Remember on this device"), and signing out forgets it.
   · a message: both ends derive the same secret from their two key pairs (ECDH), stretch it per message with a fresh salt
     (HKDF-SHA-256, info "sendrh-dm-v1"), and seal the words with AES-GCM; the two public keys are bound in as associated
     data. The site stores salt‖iv‖ciphertext and the two public keys, and passes them back.
   · the safety code: SHA-256 of the two public keys, as 20 digits both people can compare to be sure no one swapped a key.
   SENDCRYPT.gate() opens the set-up / unlock box when it is needed and resolves true once messages can be sealed. */
(function () {
  'use strict';
  const subtle = window.crypto && window.crypto.subtle;
  const ITER = 600000, enc = new TextEncoder(), dec = new TextDecoder(), INFO = enc.encode('sendrh-dm-v1');
  const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function b64u(buf) { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64u(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
  const uid = () => (window.AUTH && AUTH.user ? AUTH.user.id || AUTH.user.username : null);

  /* ---- this device's copy: IndexedDB, one record per member ---- */
  const DBN = 'sendrh-messages', ST = 'keys';
  function idb() { return new Promise((ok, no) => { const r = indexedDB.open(DBN, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
  async function idbDo(mode, fn) { const d = await idb(); return new Promise((ok, no) => { const t = d.transaction(ST, mode), r = fn(t.objectStore(ST)); t.oncomplete = () => ok(r && r.result); t.onerror = () => no(t.error); }); }
  const idbGet = (k) => idbDo('readonly', (s) => s.get(k)).catch(() => null);
  const idbPut = (k, v) => idbDo('readwrite', (s) => s.put(v, k)).catch(() => null);
  const idbClear = () => idbDo('readwrite', (s) => s.clear()).catch(() => null);

  let me = null;            // { uid, pub, priv }
  let server = undefined;   // the server's record of my key: undefined = not read yet, null = none
  const bases = new Map();  // their public key → HKDF base key (one ECDH per person)

  async function readServer() {
    const r = await fetch('/api/msg/key', { credentials: 'same-origin' });
    if (!r.ok) throw new Error(r.status === 401 ? 'sign in first' : 'could not reach the site');
    server = (await r.json()).key; return server;
  }
  async function status() {
    if (!subtle || !window.indexedDB) return 'unsupported';
    if (!uid()) return 'signed-out';
    if (server === undefined) { try { await readServer(); } catch { return 'offline'; } }
    if (!server) return 'none';
    if (me && me.uid === uid() && me.pub === server.pub) return 'ready';
    const rec = await idbGet('u:' + uid());
    if (rec && rec.pub === server.pub && rec.priv) { me = { uid: uid(), pub: rec.pub, priv: rec.priv }; bases.clear(); return 'ready'; }
    return 'locked';
  }
  async function passKey(pass, salt, iter) {
    const base = await subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function wrap(pkcs8, pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, await passKey(pass, salt, ITER), pkcs8);
    return JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64u(salt), iv: b64u(iv), ct: b64u(ct) });
  }
  async function unwrap(wrapped, pass) {
    const w = JSON.parse(wrapped);
    try { return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64u(w.iv) }, await passKey(pass, unb64u(w.salt), w.iter), unb64u(w.ct))); }
    catch { throw new Error('that passcode does not open your messages'); }
  }
  async function keep(pub, pkcs8, remember) {
    const priv = await subtle.importKey('pkcs8', pkcs8, CURVE, false, ['deriveBits']);
    me = { uid: uid(), pub, priv }; bases.clear();
    if (remember) await idbPut('u:' + uid(), { pub, priv });
  }
  async function create(pass, remember, reset) {
    const kp = await subtle.generateKey(CURVE, true, ['deriveBits']);
    const pub = b64u(await subtle.exportKey('raw', kp.publicKey)), pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', kp.privateKey));
    const r = await fetch('/api/msg/key', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pub, wrapped: await wrap(pkcs8, pass), reset: !!reset }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'the key could not be saved');
    server = { pub, keyNo: j.keyNo };
    await keep(pub, pkcs8, remember);
  }
  async function unlock(pass, remember) {
    if (!server) await readServer();
    await keep(server.pub, await unwrap(server.wrapped, pass), remember);
  }
  async function changePasscode(oldPass, newPass) {
    await readServer();
    const pkcs8 = await unwrap(server.wrapped, oldPass);
    const r = await fetch('/api/msg/key', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pub: server.pub, wrapped: await wrap(pkcs8, newPass) }) });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || 'the new passcode could not be saved');
    server = undefined;
  }

  /* ---- sealing and opening ---- */
  async function base(theirPub) {
    if (bases.has(theirPub)) return bases.get(theirPub);
    const pk = await subtle.importKey('raw', unb64u(theirPub), CURVE, false, []);
    const bits = await subtle.deriveBits({ name: 'ECDH', public: pk }, me.priv, 256);
    const k = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    bases.set(theirPub, k); return k;
  }
  const aesKey = async (theirPub, salt) => subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: INFO }, await base(theirPub), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  async function seal(theirPub, text) {
    if (!me) throw new Error('unlock your messages first');
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(me.pub + '.' + theirPub) }, await aesKey(theirPub, salt), enc.encode(JSON.stringify({ t: String(text) }))));
    const out = new Uint8Array(28 + ct.length); out.set(salt, 0); out.set(iv, 16); out.set(ct, 28);
    return { env: b64u(out), senderPub: me.pub, recipientPub: theirPub };
  }
  /* → { text } | { error: 'locked' | 'old-key' | 'unreadable' } */
  async function open(m) {
    if (!m || !m.env) return { text: '' };
    if (!me) return { error: 'locked' };
    const other = m.senderPub === me.pub ? m.recipientPub : m.recipientPub === me.pub ? m.senderPub : null;
    if (!other) return { error: 'old-key' };
    try {
      const b = unb64u(m.env);
      const pt = await subtle.decrypt({ name: 'AES-GCM', iv: b.slice(16, 28), additionalData: enc.encode(m.senderPub + '.' + m.recipientPub) }, await aesKey(other, b.slice(0, 16)), b.slice(28));
      return { text: String(JSON.parse(dec.decode(pt)).t || '') };
    } catch { return { error: 'unreadable' }; }
  }
  async function safetyCode(a, b) {
    const [x, y] = [a, b].sort();
    const h = new Uint8Array(await subtle.digest('SHA-256', enc.encode(x + '|' + y)));
    let s = ''; for (let i = 0; i < 4; i++) s += (((h[i * 3] << 16) | (h[i * 3 + 1] << 8) | h[i * 3 + 2]) % 100000).toString().padStart(5, '0') + ' ';
    return s.trim();
  }

  /* ---- the set-up / unlock box ---- */
  let gating = null;
  function gate(opts) {
    if (gating) return gating;
    gating = (async () => {
      const st = await status();
      if (st === 'ready') return true;
      if (st === 'signed-out') { if (window.AUTH && AUTH.open) AUTH.open(); return false; }
      if (st === 'unsupported') { if (window.sendToast) sendToast('This browser cannot do private messages: try a current Chrome, Safari, Firefox or Edge'); return false; }
      if (st === 'offline') { if (window.sendToast) sendToast('Could not reach the site. Try again in a moment.'); return false; }
      return dialog(st, opts || {});
    })().finally(() => { gating = null; });
    return gating;
  }
  function dialog(st, opts) {
    return new Promise((resolve) => {
      const fresh = st === 'none';
      const wrap = document.createElement('div');
      wrap.className = 'sc-modal'; wrap.id = 'sc-modal';
      wrap.innerHTML = '<div class="modal-backdrop" data-close></div>' +
        '<div class="modal-card sc-card" role="dialog" aria-modal="true" aria-labelledby="sc-title">' +
          '<button class="modal-x" type="button" data-close aria-label="Close" data-tip="Closes this box; your messages stay locked">✕</button>' +
          '<div class="sc-lock" aria-hidden="true">🔐</div>' +
          '<h2 id="sc-title" class="sc-title">' + (fresh ? 'Turn on private Messages' : 'Unlock your Messages') + '</h2>' +
          '<p class="sc-lede">' + (fresh
            ? (opts.why ? esc(opts.why) + ' ' : '') + 'Your messages are locked in your own browser before they leave it. Only you and the person you write to can read them: Just Send It stores scrambled text it has no key to. Pick a passcode to protect your key.'
            : 'Enter your message passcode to read your messages on this device.') + '</p>' +
          '<form class="sc-form" novalidate>' +
            '<label class="f-label" for="sc-pass">' + (fresh ? 'Message passcode (6 or more characters)' : 'Message passcode') + '</label>' +
            '<input class="addr-input" id="sc-pass" type="password" autocomplete="' + (fresh ? 'new-password' : 'current-password') + '" minlength="6" maxlength="128" required>' +
            (fresh ? '<label class="f-label" for="sc-pass2">Type it again</label><input class="addr-input" id="sc-pass2" type="password" autocomplete="new-password" minlength="6" maxlength="128" required>' : '') +
            '<label class="sc-remember"><input type="checkbox" id="sc-remember" checked> Remember on this device</label>' +
            '<button class="btn btn-primary sc-go" type="submit" data-tip="' + (fresh ? 'Makes your private key in this browser and locks it with your passcode' : 'Opens your private key on this device with your passcode') + '">' + (fresh ? 'Turn on Messages 🔐' : 'Unlock 🔓') + '</button>' +
            '<p class="sc-status" role="status" aria-live="polite"></p>' +
          '</form>' +
          (fresh ? '<p class="sc-fine">Write your passcode down. We can’t see it or reset it: if it’s lost, you start over with a new key and older messages can’t be opened.</p>'
            : '<button class="sc-forgot" type="button" data-tip="Makes a new key with a new passcode; messages sealed to your old key can no longer be opened">Forgot it? Start over</button>') +
        '</div>';
      document.body.appendChild(wrap);
      const form = wrap.querySelector('form'), say = wrap.querySelector('.sc-status'), pass = wrap.querySelector('#sc-pass'), go = wrap.querySelector('.sc-go');
      let resetting = false, done = false;
      const close = (ok) => { if (done) return; done = true; wrap.remove(); document.removeEventListener('keydown', onKey); resolve(ok); };
      const onKey = (e) => { if (e.key === 'Escape') close(false); };
      document.addEventListener('keydown', onKey);
      wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => close(false)));
      const forgot = wrap.querySelector('.sc-forgot');
      if (forgot) forgot.addEventListener('click', () => {
        if (!resetting) { resetting = true; forgot.textContent = 'Tap again: older messages will stay locked for good'; return; }
        wrap.querySelector('.sc-title').textContent = 'Start over with a new key';
        wrap.querySelector('.sc-lede').textContent = 'Pick a new passcode. Messages sealed to your old key can’t be opened any more; new ones will work as usual.';
        forgot.remove();
        pass.value = ''; pass.autocomplete = 'new-password';
        pass.insertAdjacentHTML('afterend', '<label class="f-label" for="sc-pass2">Type it again</label><input class="addr-input" id="sc-pass2" type="password" autocomplete="new-password" minlength="6" maxlength="128" required>');
        go.textContent = 'Make a new key 🔐'; go.dataset.tip = 'Makes a new private key in this browser, locked with your new passcode';
        pass.focus();
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const p1 = pass.value, p2El = wrap.querySelector('#sc-pass2'), remember = wrap.querySelector('#sc-remember').checked;
        if (p1.length < 6) { say.textContent = 'Use at least 6 characters.'; pass.focus(); return; }
        if (p2El && p2El.value !== p1) { say.textContent = 'The two passcodes don’t match.'; p2El.focus(); return; }
        go.disabled = true; say.textContent = p2El ? 'Making your key…' : 'Unlocking…';
        try {
          if (p2El) await create(p1, remember, !fresh); else await unlock(p1, remember);
          if (window.SFX) SFX.play('success');
          close(true);
        } catch (err) { say.textContent = (err && err.message) || 'That did not work. Try again.'; go.disabled = false; pass.select(); }
      });
      setTimeout(() => pass.focus(), 30);
    });
  }

  document.addEventListener('auth:change', () => {
    if (window.AUTH && AUTH.user && me && me.uid === uid()) return;
    me = null; server = undefined; bases.clear();
    if (!(window.AUTH && AUTH.user)) idbClear();   // signed out: this device forgets every unlocked key
  });

  window.SENDCRYPT = { status, gate, seal, open, safetyCode, changePasscode, myPub: () => (me ? me.pub : null), forget: () => { me = null; server = undefined; bases.clear(); return idbClear(); } };
})();
