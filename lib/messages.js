'use strict';
/* ===== Messages and Rockets (owner, 2026-12-04) =====================================================================
   Owner: "allow people send a rocket to another user that has a message attached and could have some crypto inside it as
   well ... Make the message fully encrypted so only the user on the other end receiving the message can read it not even
   the platform has access to read what the message says ... setup a full message box system using this encryption that
   users can send messages back and forth to each other privately, and have the rocket message show up as a message
   received from the sender in the message box system." Then: "The reality of the Rocket is that it's just setting up a send
   transaction between one user's wallet and another user's wallet ... the platform just setting up the transaction between
   the wallets for the user for them to then confirm it in their own wallet."

   THE ENCRYPTION IS THE BROWSER'S (public/sendcrypt.js), AND IT IS ON BY DEFAULT (owner, 2026-12-04: "have private messages
   turned on by default"). Every browser a member signs in on makes its own ECDH P-256 key pair the first time a page loads,
   with nothing to set up, and registers the public half here (msg_devices). A message is sealed once, in the sender's
   browser, under a fresh content key, and that content key is sealed again for every device of the recipient and of the
   sender (ECDH → HKDF → AES-GCM), so each of those devices can open it and nothing else can. This file never sees a
   private key or a word of any message, and refuses a message that is not sealed for exactly the devices both members have
   now (so none of them misses it). A device that joins later reads what arrives after it joined. To read older messages on
   a new device, a member may set a message passcode (optional): the browser locks its private key with it (PBKDF2 →
   AES-GCM) and keeps that locked copy here (msg_keys), and a new device that is given the passcode adopts the key. Messages
   sealed before 2026-12-04's change (one key per account, v1) still open on a device holding that key.

   WHO MAY WRITE TO WHOM. Frens (a follow each way: server.js frenState) write freely. Anyone else lands in the other
   person's Requests and may send MSG_REQUEST_MAX messages until they accept or reply. A block (dm_blocks) stops messages,
   Rockets and Fren requests both ways. Nothing here pays Send Power.

   A ROCKET is a message (kind 'rocket') that can carry crypto. The crypto never passes through the site: POST
   /api/rockets/prepare hands the sender's browser the recipient's chosen wallet (rocket_wallets: a wallet they linked and
   picked to receive Rockets — off until they pick one, because it shows that address to the sender), the sender's own
   wallet signs and sends the transfer on Robinhood Chain, and the message carries the transaction hash. The amount shown is
   read from the chain afterwards (verify()): the ETH the transaction paid that wallet, or the $SEND its Transfer logs
   moved there; until then it says it is being checked, and a transaction that moved nothing there says so. */

const MSG_TEXT_MAX = 1000;            // characters, checked in the browser; the server checks the sealed size
const ENV_MAX = 24000;                // a sealed message: the text once, its key once per device (DEVICE_MAX a member)
const DEVICE_MAX = 10;                // devices a member's messages are sealed for; the longest unseen goes first
const DEVICE_IDLE_MS = 90 * 864e5;    // a device not seen for this long is no longer sealed for
const MSG_REQUEST_MAX = 3;            // messages to someone who has not accepted yet
const ROCKET_PREPARED_MS = 30 * 60e3; // a prepared Rocket nobody sent is dropped
const ROCKET_CHECK_MS = 2 * 3600e3;   // how long a sent Rocket is looked for on the chain
const PUB_RE = /^B[A-Za-z0-9_-]{86}$/;   // a raw uncompressed P-256 point (65 bytes, 0x04 first), base64url
const HASH_RE = /^0x[0-9a-f]{64}$/;
const TOKENS = { ETH: { symbol: 'ETH', decimals: 18, address: null }, SEND: { symbol: 'SEND', decimals: 18, address: null } };

function toWei(str, decimals) {
  const s = String(str == null ? '' : str).trim();
  if (!/^\d{1,12}(\.\d{1,18})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  if (f.length > decimals) return null;
  const v = BigInt(w) * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
  return v > 0n ? v : null;
}

function createMessages(d) {
  const { db, now, send, bad, readBody, rateLimit, blockReadOnly, notify, notifyOnce, encField, decField, bidx, walletList, rpc, rpcRetry,
    TRANSFER_TOPIC, addrTopic, frenState, log } = d;
  TOKENS.SEND.address = d.sendToken;
  const explorer = d.explorer || 'https://robinhoodchain.blockscout.com';

  db.exec(`
CREATE TABLE IF NOT EXISTS msg_keys (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, pub TEXT NOT NULL, wrapped TEXT NOT NULL,
  key_no INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS msg_devices (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, pub TEXT NOT NULL,
  created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (user_id, pub));
INSERT OR IGNORE INTO msg_devices (user_id, pub, created_at, seen_at) SELECT user_id, pub, created_at, updated_at FROM msg_keys;
CREATE TABLE IF NOT EXISTS dm_convos (id INTEGER PRIMARY KEY AUTOINCREMENT,
  a_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, b_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  a_state TEXT NOT NULL DEFAULT 'accepted', b_state TEXT NOT NULL DEFAULT 'accepted', a_read INTEGER NOT NULL DEFAULT 0, b_read INTEGER NOT NULL DEFAULT 0,
  last_id INTEGER NOT NULL DEFAULT 0, last_sender INTEGER, last_at INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE(a_id, b_id));
CREATE TABLE IF NOT EXISTS dm_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, convo_id INTEGER NOT NULL REFERENCES dm_convos(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'text', env TEXT, sender_pub TEXT, recipient_pub TEXT,
  rocket_id INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_dm_msgs_convo ON dm_msgs(convo_id, id);
CREATE TABLE IF NOT EXISTS dm_blocks (blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, PRIMARY KEY (blocker_id, blocked_id));
CREATE TABLE IF NOT EXISTS rockets (id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, token TEXT NOT NULL, to_enc TEXT NOT NULL, want TEXT NOT NULL,
  tx_enc TEXT, tx_idx TEXT UNIQUE, from_enc TEXT, status TEXT NOT NULL DEFAULT 'prepared', amount TEXT, note TEXT,
  created_at INTEGER NOT NULL, sent_at INTEGER, checked_at INTEGER, done_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_rockets_status ON rockets(status, sent_at);
CREATE TABLE IF NOT EXISTS rocket_wallets (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, identity_id INTEGER NOT NULL, updated_at INTEGER NOT NULL);
`);

  const userByName = (n) => db.prepare('SELECT id, username, avatar, deleted_at FROM users WHERE username = ? AND system = 0').get(String(n || ''));
  const userById = (id) => db.prepare('SELECT id, username, avatar, deleted_at FROM users WHERE id = ?').get(id);
  const keyOf = (uid) => db.prepare('SELECT pub, key_no FROM msg_keys WHERE user_id = ?').get(uid) || null;   // the passcode backup, if set
  const devicesOf = (uid) => db.prepare('SELECT pub FROM msg_devices WHERE user_id = ? AND seen_at > ? ORDER BY seen_at DESC LIMIT ?').all(uid, now() - DEVICE_IDLE_MS, DEVICE_MAX).map((r) => r.pub);
  function seen(uid, pub) {
    db.prepare('INSERT INTO msg_devices (user_id, pub, created_at, seen_at) VALUES (?,?,?,?) ON CONFLICT(user_id, pub) DO UPDATE SET seen_at = excluded.seen_at').run(uid, pub, now(), now());
    db.prepare('DELETE FROM msg_devices WHERE user_id = ? AND pub NOT IN (SELECT pub FROM msg_devices WHERE user_id = ? ORDER BY seen_at DESC LIMIT ?)').run(uid, uid, DEVICE_MAX);
  }
  /* a sealed message (v2): {v:2, c: iv‖ciphertext, k: [{p: device public key, s: salt, w: iv‖sealed content key}]} → its device keys, or null */
  function envKeys(env) {
    let e; try { e = JSON.parse(env); } catch { return null; }
    if (!e || e.v !== 2 || typeof e.c !== 'string' || !/^[A-Za-z0-9_-]{40,6000}$/.test(e.c) || !Array.isArray(e.k) || !e.k.length || e.k.length > 2 * DEVICE_MAX) return null;
    for (const k of e.k) if (!k || !PUB_RE.test(k.p || '') || !/^[A-Za-z0-9_-]{22}$/.test(k.s || '') || !/^[A-Za-z0-9_-]{80,90}$/.test(k.w || '')) return null;
    const ps = e.k.map((k) => k.p);
    return new Set(ps).size === ps.length ? ps : null;
  }
  const blocked = (a, b) => !!db.prepare('SELECT 1 FROM dm_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)').get(a, b, b, a);
  const iBlocked = (a, b) => !!db.prepare('SELECT 1 FROM dm_blocks WHERE blocker_id = ? AND blocked_id = ?').get(a, b);
  const pairOf = (x, y) => (x < y ? [x, y] : [y, x]);
  const convoGet = (x, y) => { const [a, b] = pairOf(x, y); return db.prepare('SELECT * FROM dm_convos WHERE a_id = ? AND b_id = ?').get(a, b) || null; };
  const sideOf = (c, uid) => (c.a_id === uid ? 'a' : 'b');
  const otherOf = (c, uid) => (c.a_id === uid ? c.b_id : c.a_id);

  /* The wallet a member picked to receive Rockets, if it is still linked to them */
  function rocketWallet(uid) {
    const r = db.prepare('SELECT identity_id FROM rocket_wallets WHERE user_id = ?').get(uid);
    if (!r) return null;
    return walletList(uid).find((w) => w.id === r.identity_id) || null;
  }
  const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');

  function rocketView(r, uid) {
    if (!r) return null;
    const t = TOKENS[r.token] || TOKENS.ETH, tx = r.tx_enc ? decField(r.tx_enc) : null;
    return { id: r.id, token: t.symbol, decimals: t.decimals, status: r.status, note: r.note || null,
      amount: r.status === 'landed' ? r.amount : null,                 // only what the chain showed; never the typed amount
      want: r.sender_id === uid ? r.want : null,                        // what the sender typed, shown to the sender only
      tx: tx || null, txUrl: tx ? explorer + '/tx/' + tx : null };
  }
  function msgView(m, uid) {
    const rk = m.rocket_id ? db.prepare('SELECT * FROM rockets WHERE id = ?').get(m.rocket_id) : null;
    return { id: m.id, mine: m.sender_id === uid, kind: m.kind, env: m.env || null, senderPub: m.sender_pub || null, recipientPub: m.recipient_pub || null,
      at: m.created_at, rocket: rocketView(rk, uid) };
  }
  function personView(u) { return u ? { username: u.deleted_at ? null : u.username, avatar: u.avatar || '🚀', deleted: !!u.deleted_at } : null; }

  /* May `me` write to `them` right now? → null, or the refusal [status, message, extra] */
  function refusal(me, them, kind) {
    if (them.id === me.id) return [400, 'you cannot message yourself'];
    if (them.deleted_at) return [404, 'that account is gone'];
    if (blocked(me.id, them.id)) return [403, iBlocked(me.id, them.id) ? 'you blocked @' + them.username + ': unblock them to write' : 'you cannot message @' + them.username, { blocked: true }];
    const c = convoGet(me.id, them.id);
    if (frenState(me.id, them.id) === 'frens' || (c && c[sideOf(c, them.id) + '_state'] === 'accepted')) return null;
    if (kind === 'rocket') return null;   // a Rocket to someone new lands in their Requests; Rockets have their own limit (20 an hour)
    if (c) {
      const sent = db.prepare('SELECT COUNT(*) n FROM dm_msgs WHERE convo_id = ? AND sender_id = ?').get(c.id, me.id).n;
      if (sent >= MSG_REQUEST_MAX && c[sideOf(c, them.id) + '_state'] !== 'accepted') return [429, '@' + them.username + ' has not accepted your messages yet: you can send ' + MSG_REQUEST_MAX + ' until they do', { waiting: true }];
    }
    return null;
  }

  function deliver(me, them, kind, env, spub, rpub, rocketId) {
    const t = now(), [a, b] = pairOf(me.id, them.id), frens = frenState(me.id, them.id) === 'frens';
    let c = convoGet(me.id, them.id);
    if (!c) {
      db.prepare('INSERT INTO dm_convos (a_id, b_id, a_state, b_state, last_at, created_at) VALUES (?,?,?,?,?,?)')
        .run(a, b, a === me.id || frens ? 'accepted' : 'request', b === me.id || frens ? 'accepted' : 'request', t, t);
      c = convoGet(me.id, them.id);
    }
    const ms = sideOf(c, me.id), ts = sideOf(c, them.id), theirState = c[ts + '_state'];
    const wasRead = c[ts + '_read'] >= c.last_id || c.last_sender === them.id;   // they had nothing unread from me
    const id = Number(db.prepare('INSERT INTO dm_msgs (convo_id, sender_id, kind, env, sender_pub, recipient_pub, rocket_id, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(c.id, me.id, kind, env, spub, rpub, rocketId || null, t).lastInsertRowid);
    const nextTheirs = theirState === 'hidden' ? (frens ? 'accepted' : 'request') : theirState;
    db.prepare(`UPDATE dm_convos SET last_id = ?, last_sender = ?, last_at = ?, ${ms}_read = ?, ${ms}_state = 'accepted', ${ts}_state = ? WHERE id = ?`).run(id, me.id, t, id, nextTheirs, c.id);
    const href = '/messages?with=' + encodeURIComponent(me.username);
    if (kind === 'rocket') notify(them.id, '🚀', '@' + me.username + ' sent you a Rocket!', 'social', me.id, href);
    else if (wasRead) notify(them.id, '💬', nextTheirs === 'request' ? '@' + me.username + ' sent you a message request.' : 'New message from @' + me.username + '.', 'social', me.id, href);
    return id;
  }

  function unreadOf(uid) {
    const row = db.prepare(`SELECT
      SUM(CASE WHEN ((a_id = ? AND a_state = 'accepted' AND a_read < last_id) OR (b_id = ? AND b_state = 'accepted' AND b_read < last_id)) AND last_sender <> ? THEN 1 ELSE 0 END) chats,
      SUM(CASE WHEN ((a_id = ? AND a_state = 'request') OR (b_id = ? AND b_state = 'request')) THEN 1 ELSE 0 END) requests
      FROM dm_convos WHERE a_id = ? OR b_id = ?`).get(uid, uid, uid, uid, uid, uid, uid);
    return { chats: row.chats || 0, requests: row.requests || 0 };
  }

  /* What the chain shows for a sent Rocket → its status. 'later' leaves it for the next look. */
  async function verify(r) {
    const hash = decField(r.tx_enc), to = String(decField(r.to_enc) || '').toLowerCase();
    db.prepare('UPDATE rockets SET checked_at = ? WHERE id = ?').run(now(), r.id);
    if (!hash || !to) return 'later';
    let rc;
    try { rc = await rpcRetry(() => rpc('eth_getTransactionReceipt', [hash])); } catch { return 'later'; }
    const settle = (status, note, amount, from) => {
      db.prepare('UPDATE rockets SET status = ?, note = ?, amount = ?, from_enc = ?, done_at = ? WHERE id = ? AND status = ?').run(status, note || null, amount || null, from ? encField(from) : null, now(), r.id, 'sent');
      return status;
    };
    if (!rc) {
      if (now() - (r.sent_at || r.created_at) > ROCKET_CHECK_MS) return settle('unconfirmed', 'the transaction never showed up on Robinhood Chain');
      return 'later';
    }
    if (rc.status !== '0x1') return settle('failed', 'the transaction failed on the chain, so nothing was sent');
    let blk; try { blk = await rpcRetry(() => rpc('eth_getBlockByNumber', [rc.blockNumber, false])); } catch { return 'later'; }
    if (blk && Number(BigInt(blk.timestamp || '0x0')) * 1000 < r.created_at - 120e3) return settle('failed', 'that transaction is older than this Rocket');
    let got = 0n, from = String(rc.from || '').toLowerCase();
    if (r.token === 'ETH') {
      let tx; try { tx = await rpcRetry(() => rpc('eth_getTransactionByHash', [hash])); } catch { return 'later'; }
      if (tx && String(tx.to || '').toLowerCase() === to) { try { got = BigInt(tx.value || '0x0'); } catch {} }
    } else {
      const want = addrTopic(to);
      for (const l of rc.logs || []) {
        if (String(l.address || '').toLowerCase() !== TOKENS.SEND.address) continue;
        if (!l.topics || String(l.topics[0] || '').toLowerCase() !== TRANSFER_TOPIC || String(l.topics[2] || '').toLowerCase() !== want) continue;
        try { got += BigInt(l.data || '0x0'); } catch {}
      }
    }
    if (!(got > 0n)) return settle('failed', 'the chain shows no ' + (r.token === 'ETH' ? 'ETH' : '$SEND') + ' reaching their wallet in that transaction');
    const st = settle('landed', null, got.toString(), from);
    if (st === 'landed') {
      const s = userById(r.sender_id), t = TOKENS[r.token];
      const amt = fmt(got, t.decimals) + ' ' + (r.token === 'ETH' ? 'ETH' : '$SEND');
      if (s) notify(r.recipient_id, '🚀', '@' + s.username + '’s Rocket landed in your wallet: ' + amt + '.', 'social', s.id, '/messages?with=' + encodeURIComponent(s.username));
    }
    return st;
  }
  function fmt(wei, dec) {
    const s = wei.toString().padStart(dec + 1, '0'), w = s.slice(0, -dec), f = s.slice(-dec).replace(/0+$/, '').slice(0, 6);
    return w.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  }
  let sweeping = false;
  async function sweep() {
    if (sweeping) return; sweeping = true;
    try {
      db.prepare("DELETE FROM rockets WHERE status = 'prepared' AND created_at < ?").run(now() - ROCKET_PREPARED_MS);
      const due = db.prepare("SELECT * FROM rockets WHERE status = 'sent' AND (checked_at IS NULL OR checked_at < ?) ORDER BY id LIMIT 10").all(now() - 20e3);
      for (const r of due) { try { await verify(r); } catch (e) { log('[rockets] check ' + r.id + ': ' + ((e && e.message) || e)); } }
    } finally { sweeping = false; }
  }

  async function api(req, res, p, me) {
    if (!p.startsWith('/api/msg/') && !p.startsWith('/api/rockets/')) return false;
    if (!me) { bad(res, 'sign in to use Messages', 401); return true; }
    const G = req.method === 'GET', P = req.method === 'POST' || req.method === 'PUT';
    const body = P ? await readBody(req) : null;
    const q = new URL(req.url, 'http://x').searchParams;

    /* ---- this browser's key (made by the browser on its own: Messages are on by default) ---- */
    if (p === '/api/msg/device' && P) {
      if (!rateLimit('msgdev:' + me.id, 60, 36e5)) { bad(res, 'slow down', 429); return true; }
      const pub = String(body.pub || '');
      if (!PUB_RE.test(pub)) { bad(res, 'that key is not in the expected form'); return true; }
      seen(me.id, pub);
      send(res, 200, { ok: true, devices: devicesOf(me.id).length }); return true;
    }
    /* ---- the optional passcode backup: one private key as a browser locked it, so another device can adopt it ---- */
    if (p === '/api/msg/key' && G) {
      const k = db.prepare('SELECT pub, wrapped, key_no FROM msg_keys WHERE user_id = ?').get(me.id);
      send(res, 200, { key: k ? { pub: k.pub, wrapped: k.wrapped, keyNo: k.key_no } : null, devices: devicesOf(me.id) }, { 'Cache-Control': 'no-store' }); return true;
    }
    if (p === '/api/msg/key' && P) {
      if (!rateLimit('msgkey:' + me.id, 10, 36e5)) { bad(res, 'slow down', 429); return true; }
      const pub = String(body.pub || ''), wrapped = String(body.wrapped || '');
      let w = null; try { w = JSON.parse(wrapped); } catch {}
      if (!PUB_RE.test(pub) || !w || w.v !== 1 || !/^[A-Za-z0-9_-]{16,64}$/.test(w.salt || '') || !/^[A-Za-z0-9_-]{16}$/.test(w.iv || '') || !/^[A-Za-z0-9_-]{100,400}$/.test(w.ct || '') || !(w.iter >= 100000) || wrapped.length > 1000) {
        bad(res, 'that key is not in the expected form'); return true;
      }
      const t = now();
      db.prepare('INSERT INTO msg_keys (user_id, pub, wrapped, key_no, created_at, updated_at) VALUES (?,?,?,1,?,?) ON CONFLICT(user_id) DO UPDATE SET key_no = key_no + (msg_keys.pub <> excluded.pub), pub = excluded.pub, wrapped = excluded.wrapped, updated_at = excluded.updated_at').run(me.id, pub, wrapped, t, t);
      seen(me.id, pub);
      send(res, 200, { ok: true }); return true;
    }
    if (p === '/api/msg/key/remove' && P) { db.prepare('DELETE FROM msg_keys WHERE user_id = ?').run(me.id); send(res, 200, { ok: true }); return true; }

    /* ---- someone to write to: their public key and what they accept ---- */
    let m = /^\/api\/msg\/to\/([^/]+)$/.exec(p);
    if (m && G) {
      let name; try { name = decodeURIComponent(m[1]); } catch { bad(res, 'bad username'); return true; }
      const u = userByName(name);
      if (!u || u.deleted_at) { bad(res, 'no such member', 404); return true; }
      const keys = devicesOf(u.id), no = refusal(me, u, 'text');
      // nobody to seal for: they have not signed in anywhere since Messages arrived — tell them someone wants to chat
      if (!keys.length && u.id !== me.id && !no) notifyOnce(u.id, '💬', '@' + me.username + ' wants to message you. Open Messages to read and reply.', 'social', me.id, { href: '/messages?with=' + encodeURIComponent(me.username), windowMs: 864e5 });
      send(res, 200, { user: personView(u), keys, myKeys: devicesOf(me.id), fren: frenState(me.id, u.id),
        canWrite: !no, why: no ? no[1] : null, blocked: blocked(me.id, u.id), iBlocked: iBlocked(me.id, u.id),
        crypto: !!rocketWallet(u.id) && !blocked(me.id, u.id), isMe: u.id === me.id }, { 'Cache-Control': 'no-store' });
      return true;
    }

    /* ---- the boxes: Chats (accepted) and Requests ---- */
    if (p === '/api/msg/convos' && G) {
      const box = q.get('box') === 'requests' ? 'request' : 'accepted';
      const rows = db.prepare(`SELECT c.*, m.kind lkind, m.env lenv, m.sender_pub lspub, m.recipient_pub lrpub, m.sender_id lsender, m.rocket_id lrocket FROM dm_convos c
        LEFT JOIN dm_msgs m ON m.id = c.last_id WHERE (c.a_id = ? AND c.a_state = ?) OR (c.b_id = ? AND c.b_state = ?) ORDER BY c.last_at DESC LIMIT 100`).all(me.id, box, me.id, box);
      const out = rows.map((c) => {
        const s = sideOf(c, me.id), o = userById(otherOf(c, me.id));
        const rk = c.lrocket ? db.prepare('SELECT * FROM rockets WHERE id = ?').get(c.lrocket) : null;
        return { with: personView(o), at: c.last_at, unread: c.last_sender !== me.id && c[s + '_read'] < c.last_id,
          last: c.last_id ? { mine: c.lsender === me.id, kind: c.lkind, env: c.lenv, senderPub: c.lspub, recipientPub: c.lrpub, rocket: rocketView(rk, me.id) } : null };
      }).filter((x) => x.with && !x.with.deleted);
      send(res, 200, { box: box === 'request' ? 'requests' : 'chats', convos: out, unread: unreadOf(me.id) }, { 'Cache-Control': 'no-store' }); return true;
    }
    if (p === '/api/msg/unread' && G) { send(res, 200, unreadOf(me.id), { 'Cache-Control': 'no-store' }); return true; }

    /* ---- one conversation, newest last; ?after= for what came since, ?before= for older ---- */
    if (p === '/api/msg/thread' && G) {
      const u = userByName(q.get('with'));
      if (!u) { bad(res, 'no such member', 404); return true; }
      const c = convoGet(me.id, u.id);
      const head = { with: personView(u), keys: devicesOf(u.id), myKeys: devicesOf(me.id), fren: frenState(me.id, u.id), blocked: blocked(me.id, u.id), iBlocked: iBlocked(me.id, u.id),
        crypto: !!rocketWallet(u.id) && !blocked(me.id, u.id), why: (refusal(me, u, 'text') || [])[1] || null };
      if (!c) { send(res, 200, Object.assign(head, { state: null, messages: [], seen: 0, more: false }), { 'Cache-Control': 'no-store' }); return true; }
      const after = Number(q.get('after')) || 0, before = Number(q.get('before')) || 0;
      let msgs;
      if (after) msgs = db.prepare('SELECT * FROM dm_msgs WHERE convo_id = ? AND id > ? ORDER BY id LIMIT 200').all(c.id, after);
      else msgs = db.prepare('SELECT * FROM dm_msgs WHERE convo_id = ? AND id < ? ORDER BY id DESC LIMIT 50').all(c.id, before || Number.MAX_SAFE_INTEGER).reverse();
      const s = sideOf(c, me.id), o = s === 'a' ? 'b' : 'a';
      send(res, 200, Object.assign(head, { state: c[s + '_state'], messages: msgs.map((x) => msgView(x, me.id)), seen: c[o + '_read'],
        more: !after && msgs.length === 50 && !!db.prepare('SELECT 1 FROM dm_msgs WHERE convo_id = ? AND id < ?').get(c.id, msgs[0].id) }), { 'Cache-Control': 'no-store' });
      return true;
    }

    /* ---- send: a sealed message, or a Rocket (sealed words, crypto, or both) ---- */
    if (p === '/api/msg/send' && P) {
      if (blockReadOnly(res, me)) return true;
      if (!rateLimit('msgs:' + me.id, 30, 6e4) || !rateLimit('msgsd:' + me.id, 600, 864e5)) { bad(res, 'slow down', 429); return true; }
      const u = userByName(body.to);
      if (!u) { bad(res, 'no such member', 404); return true; }
      const kind = body.kind === 'rocket' ? 'rocket' : 'text';
      const no = refusal(me, u, kind);
      if (no) { send(res, no[0], Object.assign({ error: no[1] }, no[2] || {})); return true; }
      const env = body.env == null || body.env === '' ? null : String(body.env);
      let spub = null;
      if (env) {
        const ps = env.length <= ENV_MAX ? envKeys(env) : null;
        if (!ps) { bad(res, 'that message is not sealed in the expected form'); return true; }
        const mine = devicesOf(me.id), theirs = devicesOf(u.id), from = String(body.from || '');
        if (!mine.includes(from)) { send(res, 409, { error: 'this browser’s message key is not registered yet: reload Messages', keyChanged: 'mine' }); return true; }
        if (!theirs.length) { send(res, 409, { error: '@' + u.username + ' has not been on since Messages arrived, so there is nothing to seal for yet', keyChanged: 'theirs' }); return true; }
        // sealed for exactly the devices both of you have now: nobody's device misses it, and nothing else can open it
        const want = new Set([...mine, ...theirs]);
        if (ps.length !== want.size || ps.some((x) => !want.has(x))) { send(res, 409, { error: 'a device joined or left: sending again', keyChanged: 'devices', keys: theirs, myKeys: mine }); return true; }
        spub = from;
      }
      let rocketId = null;
      if (kind === 'rocket' && body.rocket != null) {
        const r = db.prepare('SELECT * FROM rockets WHERE id = ? AND sender_id = ? AND recipient_id = ?').get(Number(body.rocket), me.id, u.id);
        const hash = String(body.tx || '').toLowerCase();
        if (!r || r.status !== 'prepared') { bad(res, 'that Rocket is not ready to send', 409); return true; }
        if (!HASH_RE.test(hash)) { bad(res, 'that is not a transaction hash'); return true; }
        if (db.prepare('SELECT 1 FROM rockets WHERE tx_idx = ?').get(bidx(hash))) { bad(res, 'that transaction is already on a Rocket', 409); return true; }
        db.prepare("UPDATE rockets SET tx_enc = ?, tx_idx = ?, status = 'sent', sent_at = ? WHERE id = ?").run(encField(hash), bidx(hash), now(), r.id);
        rocketId = r.id;
      }
      if (!env && !rocketId) { bad(res, kind === 'rocket' ? 'a Rocket needs a message, crypto, or both' : 'write something first'); return true; }
      const id = deliver(me, u, kind, env, spub, null, rocketId);
      if (rocketId) setTimeout(() => { const r = db.prepare('SELECT * FROM rockets WHERE id = ?').get(rocketId); if (r && r.status === 'sent') verify(r).catch(() => {}); }, 4000);
      const row = db.prepare('SELECT * FROM dm_msgs WHERE id = ?').get(id);
      send(res, 200, { ok: true, message: msgView(row, me.id) }); return true;
    }

    /* ---- read, accept, delete a request, block ---- */
    if ((p === '/api/msg/read' || p === '/api/msg/accept' || p === '/api/msg/hide' || p === '/api/msg/block') && P) {
      if (!rateLimit('msga:' + me.id, 240, 6e4)) { bad(res, 'slow down', 429); return true; }
      const u = userByName(body.with);
      if (!u || u.id === me.id) { bad(res, 'no such member', 404); return true; }
      const c = convoGet(me.id, u.id), s = c ? sideOf(c, me.id) : null;
      if (p === '/api/msg/block') {
        if (body.on === false) db.prepare('DELETE FROM dm_blocks WHERE blocker_id = ? AND blocked_id = ?').run(me.id, u.id);
        else {
          db.prepare('INSERT OR IGNORE INTO dm_blocks (blocker_id, blocked_id, created_at) VALUES (?,?,?)').run(me.id, u.id, now());
          if (d.onBlock) d.onBlock(me.id, u.id);   // ends a Fren connection or request either way
          if (c) db.prepare(`UPDATE dm_convos SET ${s}_state = 'hidden' WHERE id = ?`).run(c.id);
        }
        send(res, 200, { ok: true, blocked: body.on !== false }); return true;
      }
      if (!c) { send(res, 200, { ok: true }); return true; }
      if (p === '/api/msg/read') db.prepare(`UPDATE dm_convos SET ${s}_read = MAX(${s}_read, ?) WHERE id = ?`).run(Math.min(Number(body.upTo) || c.last_id, c.last_id), c.id);
      else if (p === '/api/msg/accept') db.prepare(`UPDATE dm_convos SET ${s}_state = 'accepted' WHERE id = ?`).run(c.id);
      else db.prepare(`UPDATE dm_convos SET ${s}_state = 'hidden', ${s}_read = last_id WHERE id = ?`).run(c.id);
      send(res, 200, { ok: true, unread: unreadOf(me.id) }); return true;
    }

    /* ---- Rockets: where you receive them, and setting one up ---- */
    if (p === '/api/rockets/wallet' && G) {
      const w = rocketWallet(me.id);
      send(res, 200, { wallet: w ? { id: w.id, short: short(w.address), label: w.label } : null,
        wallets: walletList(me.id).map((x) => ({ id: x.id, short: short(x.address), label: x.label })) }, { 'Cache-Control': 'no-store' });
      return true;
    }
    if (p === '/api/rockets/wallet' && P) {
      if (body.id == null) db.prepare('DELETE FROM rocket_wallets WHERE user_id = ?').run(me.id);
      else {
        const w = walletList(me.id).find((x) => x.id === Number(body.id));
        if (!w) { bad(res, 'that wallet is not linked to your account', 404); return true; }
        db.prepare('INSERT INTO rocket_wallets (user_id, identity_id, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET identity_id = excluded.identity_id, updated_at = excluded.updated_at').run(me.id, w.id, now());
      }
      const w = rocketWallet(me.id);
      send(res, 200, { ok: true, wallet: w ? { id: w.id, short: short(w.address), label: w.label } : null }); return true;
    }
    if (p === '/api/rockets/prepare' && P) {
      if (blockReadOnly(res, me)) return true;
      if (!rateLimit('rocketp:' + me.id, 20, 36e5)) { bad(res, 'slow down: 20 Rockets an hour', 429); return true; }
      const u = userByName(body.to);
      if (!u) { bad(res, 'no such member', 404); return true; }
      const no = refusal(me, u, 'rocket');
      if (no) { send(res, no[0], Object.assign({ error: no[1] }, no[2] || {})); return true; }
      const tok = body.token === 'SEND' ? 'SEND' : body.token === 'ETH' ? 'ETH' : null;
      if (!tok) { bad(res, 'choose ETH or $SEND'); return true; }
      const wei = toWei(body.amount, TOKENS[tok].decimals);
      if (!wei) { bad(res, 'enter an amount above 0'); return true; }
      const w = rocketWallet(u.id);
      if (!w) { bad(res, '@' + u.username + ' has not picked a wallet for Rockets yet, so you can send words but not crypto', 409); return true; }
      const id = Number(db.prepare('INSERT INTO rockets (sender_id, recipient_id, token, to_enc, want, created_at) VALUES (?,?,?,?,?,?)').run(me.id, u.id, tok, encField(w.address.toLowerCase()), wei.toString(), now()).lastInsertRowid);
      send(res, 200, { rocket: id, to: w.address, chainId: 4663, token: TOKENS[tok].symbol, tokenAddress: TOKENS[tok].address, decimals: TOKENS[tok].decimals, wei: '0x' + wei.toString(16) }, { 'Cache-Control': 'no-store' });
      return true;
    }
    m = /^\/api\/rockets\/(\d+)$/.exec(p);
    if (m && G) {
      const r = db.prepare('SELECT * FROM rockets WHERE id = ? AND (sender_id = ? OR recipient_id = ?)').get(Number(m[1]), me.id, me.id);
      if (!r) { bad(res, 'no such Rocket', 404); return true; }
      if (r.status === 'sent' && (!r.checked_at || now() - r.checked_at > 8000)) { try { await verify(r); } catch {} }
      send(res, 200, { rocket: rocketView(db.prepare('SELECT * FROM rockets WHERE id = ?').get(r.id), me.id) }, { 'Cache-Control': 'no-store' }); return true;
    }
    if (m && req.method === 'DELETE') {   // the sender's wallet declined: drop the prepared Rocket
      db.prepare("DELETE FROM rockets WHERE id = ? AND sender_id = ? AND status = 'prepared'").run(Number(m[1]), me.id);
      send(res, 200, { ok: true }); return true;
    }
    bad(res, 'unknown endpoint', 404); return true;
  }

  return { api, sweep, verify, unreadOf, blocked, devicesOf, MSG_TEXT_MAX, MSG_REQUEST_MAX };
}

module.exports = { createMessages, toWei, MSG_TEXT_MAX, MSG_REQUEST_MAX, PUB_RE };
