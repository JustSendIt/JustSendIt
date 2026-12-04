/* ===== sendcrypt.js — the browser's half of private Messages (owner, 2026-12-04: "Make the message fully encrypted so only the
   user on the other end receiving the message can read it not even the platform has access to read what the message says",
   then "have private messages turned on by default") =====
   Everything secret happens here, in the member's own browser (Web Crypto), and none of it is ever sent:
   · a key per browser, made on its own: the first time a signed-in page loads, this browser makes an ECDH P-256 key pair,
     keeps it in IndexedDB and registers the public half with the site (POST /api/msg/device). Nothing to set up, no passcode
     to pick. Signing out forgets it on this device.
   · a message (v2): a fresh content key seals the words once (AES-GCM); that content key is sealed again for every device of
     the recipient and of the sender (ECDH between this browser's key and that device's key → HKDF-SHA-256 with a fresh salt,
     info "sendrh-dm-v2" → AES-GCM). The site stores {v:2, c, k:[{p, s, w}]} and the sending device's public key, and
     refuses a message not sealed for exactly the devices both members have now.
   · older messages on a new device (optional): a member may set a message passcode; the browser locks its private key with
     it (PBKDF2-SHA-256, 600,000 rounds → AES-GCM) and the site keeps that locked copy (PUT /api/msg/key). Another browser
     given the passcode adopts that key and reads everything sealed for it. Without one, a device reads what arrives after
     it joined.
   · the safety code: SHA-256 of the two members' current device keys, as 20 digits both people can compare.
   · v1 messages (one key per account, before this change) still open here when this browser holds that key. */
(function () {
  'use strict';
  const subtle = window.crypto && window.crypto.subtle;
  const ITER = 600000, enc = new TextEncoder(), dec = new TextDecoder(), INFO2 = enc.encode('sendrh-dm-v2'), INFO1 = enc.encode('sendrh-dm-v1');
  const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
  function b64u(buf) { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64u(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
  const uid = () => (window.AUTH && AUTH.user ? AUTH.user.id || AUTH.user.username : null);
  const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const post = async (url, body, method) => {
    const r = await fetch(url, { method: method || 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'could not reach the site');
    return j;
  };

  /* ---- this device's keys: IndexedDB, one keyring per member ({ primary, keys: [{ pub, priv }] }) ---- */
  const DBN = 'sendrh-messages', ST = 'keys';
  function idb() { return new Promise((ok, no) => { const r = indexedDB.open(DBN, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
  async function idbDo(mode, fn) { const d = await idb(); return new Promise((ok, no) => { const t = d.transaction(ST, mode), r = fn(t.objectStore(ST)); t.oncomplete = () => ok(r && r.result); t.onerror = () => no(t.error); }); }
  const idbGet = (k) => idbDo('readonly', (s) => s.get(k)).catch(() => null);
  const idbPut = (k, v) => idbDo('readwrite', (s) => s.put(v, k)).catch(() => null);
  const idbClear = () => idbDo('readwrite', (s) => s.clear()).catch(() => null);

  let ring = null;          // { uid, primary, keys: [{ pub, priv }] }
  let readying = null;
  const bases = new Map();  // `${myPub}|${theirPub}` → HKDF base key
  const mine = (pub) => ring && ring.keys.find((k) => k.pub === pub);
  async function save() { await idbPut('u:' + ring.uid, { primary: ring.primary, keys: ring.keys }); }

  /* the browser's key, made the first time it is needed and registered with the site → 'ready' | 'unsupported' | 'signed-out' | 'offline' */
  function ready() {
    if (!subtle || !window.indexedDB) return Promise.resolve('unsupported');
    const u = uid();
    if (!u) return Promise.resolve('signed-out');
    if (ring && ring.uid === u && ring.registered) return Promise.resolve('ready');
    if (readying) return readying;
    readying = (async () => {
      if (!ring || ring.uid !== u) {
        bases.clear();
        const rec = await idbGet('u:' + u);
        if (rec && rec.keys && rec.keys.length) ring = { uid: u, primary: rec.primary, keys: rec.keys };
        else if (rec && rec.pub && rec.priv) ring = { uid: u, primary: rec.pub, keys: [{ pub: rec.pub, priv: rec.priv }] };   // a v1 record
        else {
          const kp = await subtle.generateKey(CURVE, true, ['deriveBits']);
          const pub = b64u(await subtle.exportKey('raw', kp.publicKey));
          ring = { uid: u, primary: pub, keys: [{ pub, priv: kp.privateKey }] };
          await save();
        }
      }
      try { await post('/api/msg/device', { pub: ring.primary }); ring.registered = true; return 'ready'; }
      catch { return 'offline'; }
    })().finally(() => { readying = null; });
    return readying;
  }
  const status = ready;

  /* ---- the optional passcode: a locked copy of this browser's key, for another device to adopt ---- */
  async function passKey(pass, salt, iter) {
    const base = await subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function backup(pass) {
    if ((await ready()) !== 'ready') throw new Error('Messages are not ready in this browser yet');
    const k = mine(ring.primary), salt = rnd(16), iv = rnd(12);
    let pkcs8; try { pkcs8 = await subtle.exportKey('pkcs8', k.priv); } catch { throw new Error('this browser’s key cannot be copied: set the passcode from the browser where you started'); }
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, await passKey(pass, salt, ITER), pkcs8);
    await post('/api/msg/key', { pub: ring.primary, wrapped: JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64u(salt), iv: b64u(iv), ct: b64u(ct) }) }, 'PUT');
  }
  async function backupInfo() {
    const r = await fetch('/api/msg/key', { credentials: 'same-origin' });
    if (!r.ok) return null;
    const j = await r.json();
    return { key: j.key, here: !!(j.key && mine(j.key.pub)) };
  }
  /* the passcode opens the locked copy: this browser adopts that key (and keeps its own for what was sealed to it) */
  async function restore(pass) {
    if ((await ready()) !== 'ready') throw new Error('Messages are not ready in this browser yet');
    const info = await backupInfo();
    if (!info || !info.key) throw new Error('there is no passcode set for your messages');
    if (info.here) return true;
    const w = JSON.parse(info.key.wrapped);
    let pkcs8;
    try { pkcs8 = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64u(w.iv) }, await passKey(pass, unb64u(w.salt), w.iter), unb64u(w.ct))); }
    catch { throw new Error('that passcode does not open your messages'); }
    const priv = await subtle.importKey('pkcs8', pkcs8, CURVE, true, ['deriveBits']);
    ring.keys.push({ pub: info.key.pub, priv }); ring.primary = info.key.pub; bases.clear();
    await save();
    await post('/api/msg/device', { pub: ring.primary });
    return true;
  }

  /* ---- sealing and opening ---- */
  async function base(myPub, theirPub) {
    const id = myPub + '|' + theirPub;
    if (bases.has(id)) return bases.get(id);
    const pk = await subtle.importKey('raw', unb64u(theirPub), CURVE, false, []);
    const bits = await subtle.deriveBits({ name: 'ECDH', public: pk }, mine(myPub).priv, 256);
    const k = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    bases.set(id, k); return k;
  }
  const wrapKey = async (myPub, theirPub, salt, info) => subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info }, await base(myPub, theirPub), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  /* seal `text` for every device of both members → { env, from } */
  async function seal(theirKeys, myKeys, text) {
    if ((await ready()) !== 'ready') throw new Error('Messages are not ready in this browser yet');
    const from = ring.primary, targets = [...new Set([...(theirKeys || []), ...(myKeys || [])])];
    if (!(theirKeys || []).length) throw new Error('they have no device to seal for yet');
    const cek = rnd(32), iv = rnd(12);
    const ck = await subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(from) }, ck, enc.encode(JSON.stringify({ t: String(text) }))));
    const c = new Uint8Array(12 + ct.length); c.set(iv, 0); c.set(ct, 12);
    const k = [];
    for (const p of targets) {
      const salt = rnd(16), wiv = rnd(12);
      const w = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: wiv, additionalData: enc.encode(from + '.' + p) }, await wrapKey(from, p, salt, INFO2), cek));
      const wb = new Uint8Array(12 + w.length); wb.set(wiv, 0); wb.set(w, 12);
      k.push({ p, s: b64u(salt), w: b64u(wb) });
    }
    return { env: JSON.stringify({ v: 2, c: b64u(c), k }), from };
  }
  /* → { text } | { error: 'not-here' | 'unreadable' | 'locked' } */
  async function open(m) {
    if (!m || !m.env) return { text: '' };
    if ((await ready()) !== 'ready') return { error: 'locked' };
    try {
      if (m.env.charAt(0) === '{') {
        const e = JSON.parse(m.env), from = m.senderPub;
        const slot = e.k.find((x) => mine(x.p));
        if (!slot) return { error: 'not-here' };
        const wb = unb64u(slot.w);
        const cek = await subtle.decrypt({ name: 'AES-GCM', iv: wb.slice(0, 12), additionalData: enc.encode(from + '.' + slot.p) }, await wrapKey(slot.p, from, unb64u(slot.s), INFO2), wb.slice(12));
        const ck = await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), c = unb64u(e.c);
        return { text: String(JSON.parse(dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: c.slice(0, 12), additionalData: enc.encode(from) }, ck, c.slice(12)))).t || '') };
      }
      // v1: one key per account, the two keys beside the message
      const me1 = mine(m.senderPub) ? m.senderPub : mine(m.recipientPub) ? m.recipientPub : null;
      if (!me1) return { error: 'not-here' };
      const other = me1 === m.senderPub ? m.recipientPub : m.senderPub, b = unb64u(m.env);
      const pt = await subtle.decrypt({ name: 'AES-GCM', iv: b.slice(16, 28), additionalData: enc.encode(m.senderPub + '.' + m.recipientPub) }, await wrapKey(me1, other, b.slice(0, 16), INFO1), b.slice(28));
      return { text: String(JSON.parse(dec.decode(pt)).t || '') };
    } catch { return { error: 'unreadable' }; }
  }
  async function safetyCode(myKeys, theirKeys) {
    const [x, y] = [[...(myKeys || [])].sort().join(','), [...(theirKeys || [])].sort().join(',')].sort();
    const h = new Uint8Array(await subtle.digest('SHA-256', enc.encode(x + '|' + y)));
    let s = ''; for (let i = 0; i < 4; i++) s += (((h[i * 3] << 16) | (h[i * 3 + 1] << 8) | h[i * 3 + 2]) % 100000).toString().padStart(5, '0') + ' ';
    return s.trim();
  }

  // gate(): kept for the callers that ask before sealing; there is nothing to set up, so it only makes sure the key exists
  async function gate() {
    const st = await ready();
    if (st === 'ready') return true;
    if (st === 'signed-out') { if (window.AUTH && AUTH.open) AUTH.open(); return false; }
    if (window.sendToast) sendToast(st === 'unsupported' ? 'This browser cannot do private messages: try a current Chrome, Safari, Firefox or Edge' : 'Could not reach the site. Try again in a moment.');
    return false;
  }

  document.addEventListener('auth:change', () => {
    if (window.AUTH && AUTH.user && ring && ring.uid === uid()) return;
    ring = null; bases.clear();
    if (!(window.AUTH && AUTH.user)) idbClear();   // signed out: this device forgets its keys
    else setTimeout(() => { ready().catch(() => {}); }, 400);
  });
  // on by default: once a signed-in page has loaded, make sure this browser has its key
  const boot = () => { if (window.AUTH && AUTH.user) ready().catch(() => {}); };
  if (window.AUTH && AUTH.ready && AUTH.ready.then) AUTH.ready.then(() => setTimeout(boot, 600), () => {});

  window.SENDCRYPT = { status, ready, gate, seal, open, safetyCode, backup, backupInfo, restore, myPub: () => (ring ? ring.primary : null), forget: () => { ring = null; bases.clear(); return idbClear(); } };
})();
