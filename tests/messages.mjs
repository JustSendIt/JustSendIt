/* ===== Frens, private Messages and Rockets (owner, 2026-12-04) =====
   1. Frens: a request, accept (Send Power once per pair), the counts and the Frens feed, cancel and unfren; /follow still toggles.
   2. Messages: keys are only ever public halves and passcode-wrapped blobs; a message sealed by public/sendcrypt.js (run here
      in node:vm against the live server) is opened by an independent implementation of the same format, and the other way
      round, so the format is what the comments say; the server stores ciphertext only. Requests: 3 messages until accepted,
      a reply accepts; blocks stop messages, Rockets and Fren requests; unread counts ride the bell's answer.
   3. Rockets: crypto needs the recipient's chosen Rocket wallet; prepare hands out that address; the message carries the
      hash; lib/messages.js verify() against a fake chain shows only what the chain moved there (ETH by value, $SEND by
      Transfer logs), and refuses a transaction older than the Rocket or one that paid someone else.
   4. The pages: Messages, the wall's Frens / Message / Rocket buttons, the composer's Rocket tab, the bell's 💬. */
import { readFileSync } from 'node:fs';
import { createHash, createHmac, createCipheriv, randomBytes, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import path from 'node:path';
import { ROOT, DB_PATH, KEY_PATH, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8'), PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const DATA_KEY = Buffer.from(readFileSync(KEY_PATH, 'utf8').trim(), 'hex');
const IDX = createHmac('sha256', DATA_KEY).update('blind-index').digest();
const bidx = (v) => createHmac('sha256', IDX).update(String(v)).digest('hex');
const encField = (s) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', DATA_KEY, iv); const ct = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
const made = [], tag = randomBytes(3).toString('hex');
const sha = (s) => createHash('sha256').update(s).digest('hex');
function mkUser(name) {
  const t = Date.now();
  db.prepare('INSERT INTO users (username, created_at, avatar, points, tos_at, tos_version, holder_verified_at, holder_state, auto_named) VALUES (?,?,?,0,?,?,?,?,0)').run(name, t, '🧪', t, '2026-11-24', t, 'ok');
  const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id; made.push(id);
  const raw = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(sha(raw), id, t, t + 864e5);
  return { id, name, cookie: 'sid=' + raw + '; jsi_age=18' };
}
const NET = '10.84.' + (1 + (process.pid % 200)) + '.';
let ipn = 1;
async function http(u, method, p, body) {
  const r = await fetch(BASE + p, { method: method || 'GET', headers: Object.assign({ Cookie: u ? u.cookie : 'jsi_age=18', Origin: BASE, 'X-Forwarded-For': NET + (u ? (u.id % 250) + 1 : ipn++) }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}

/* an independent implementation of the documented format (salt16‖iv12‖AES-GCM, ECDH P-256 → HKDF-SHA-256 "sendrh-dm-v1", AAD senderPub.recipientPub) */
const S = webcrypto.subtle, te = new TextEncoder(), td = new TextDecoder(), CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const b64u = (b) => Buffer.from(b).toString('base64url'), unb = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
async function keyPair() {
  const kp = await S.generateKey(CURVE, true, ['deriveBits']);
  return { kp, pub: b64u(await S.exportKey('raw', kp.publicKey)), pkcs8: new Uint8Array(await S.exportKey('pkcs8', kp.privateKey)) };
}
async function wrapped(pkcs8, pass) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16)), iv = webcrypto.getRandomValues(new Uint8Array(12));
  const k = await S.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, await S.importKey('raw', te.encode(pass), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  return JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iter: 100000, salt: b64u(salt), iv: b64u(iv), ct: b64u(await S.encrypt({ name: 'AES-GCM', iv }, k, pkcs8)) });
}
async function aes(me, theirPub, salt) {
  const bits = await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', unb(theirPub), CURVE, false, []) }, me.kp.privateKey, 256);
  return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('sendrh-dm-v1') }, await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(me, theirPub, text) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16)), iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(me.pub + '.' + theirPub) }, await aes(me, theirPub, salt), te.encode(JSON.stringify({ t: text }))));
  return { env: b64u(Buffer.concat([salt, iv, ct])), senderPub: me.pub, recipientPub: theirPub };
}
async function open(me, m) {
  const other = m.senderPub === me.pub ? m.recipientPub : m.senderPub, b = unb(m.env);
  return JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: b.slice(16, 28), additionalData: te.encode(m.senderPub + '.' + m.recipientPub) }, await aes(me, other, b.slice(0, 16)), b.slice(28)))).t;
}

/* public/sendcrypt.js in a vm, as member `u`, with this device's unlocked key already in a fake IndexedDB */
async function browserAs(u, key) {
  const store = new Map();
  store.set('u:' + u.id, { pub: key.pub, priv: await S.importKey('pkcs8', key.pkcs8, CURVE, false, ['deriveBits']) });
  const req = (fn) => { const r = {}; setTimeout(() => { r.result = fn(); if (r.onsuccess) r.onsuccess(); }, 0); return r; };
  const idb = { open: () => { const r = {}; setTimeout(() => { r.result = { transaction: () => { const t = { objectStore: () => ({ get: (k) => req(() => store.get(k)), put: (v, k) => req(() => store.set(k, v)), clear: () => req(() => store.clear()) }) }; setTimeout(() => t.oncomplete && t.oncomplete(), 5); return t; } }; if (r.onsuccess) r.onsuccess(); }, 0); return r; } };
  const win = { crypto: webcrypto, indexedDB: idb, AUTH: { user: { id: u.id, username: u.name } }, addEventListener() {} };
  const ctx = vm.createContext({ window: win, crypto: webcrypto, indexedDB: idb, TextEncoder, TextDecoder, btoa, atob, JSON, Uint8Array, Map, Promise, String, Error, Object, setTimeout,
    AUTH: win.AUTH, document: { addEventListener() {}, createElement() { return {}; }, body: { appendChild() {} } },
    fetch: (p, o) => fetch(BASE + p, Object.assign({}, o, { headers: Object.assign({}, (o && o.headers) || {}, { Cookie: u.cookie, Origin: BASE }) })) });
  vm.runInContext(PUB('sendcrypt.js'), ctx);
  return win.SENDCRYPT;
}

const A = mkUser('__dmA' + tag), B = mkUser('__dmB' + tag), C = mkUser('__dmC' + tag);
try {
  // ---------- 1. Frens ----------
  const r1 = await http(A, 'POST', '/api/users/' + B.name + '/fren', { action: 'request' });
  const bView = await http(B, 'GET', '/api/users/' + A.name), aView = await http(A, 'GET', '/api/users/' + B.name);
  const list = await http(B, 'GET', '/api/frens');
  check('a Fren request: A asks, A sees "requested", B sees "incoming" and it in their requests; no Send Power for asking; neither counts a Fren yet',
    r1.status === 200 && r1.j.fren === 'requested' && r1.j.pointsEarned === 0 && aView.j.user.fren === 'requested' && bView.j.user.fren === 'incoming' && aView.j.user.frens === 0
    && list.j.incoming.some((p) => p.username === A.name) && !list.j.frens.length && !('followers' in aView.j.user), JSON.stringify([r1, aView.j.user && aView.j.user.fren]));
  const r2 = await http(B, 'POST', '/api/users/' + A.name + '/fren', { action: 'accept' });
  const pts = db.prepare("SELECT user_id, amount FROM points_events WHERE ref LIKE 'fren:%' AND user_id IN (?, ?)").all(A.id, B.id);
  const feedA = await http(A, 'GET', '/api/posts?feed=following');
  check('...accepting makes them Frens: both count 1, Send Power once per pair to each side, and B is told nothing new but A is notified',
    r2.j.fren === 'frens' && r2.j.frens === 1 && pts.length === 2 && feedA.status === 200
    && db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND text LIKE '%accepted your Fren request%'").get(A.id).n === 1, JSON.stringify([r2.j, pts]));
  const again = await http(A, 'POST', '/api/users/' + B.name + '/fren', { action: 'remove' });
  const re = await http(A, 'POST', '/api/users/' + B.name + '/fren', { action: 'request' }); await http(B, 'POST', '/api/users/' + A.name + '/fren', { action: 'accept' });
  check('...unfrenning ends it both ways; becoming Frens again pays nothing more (once per pair)', again.j.fren === 'none' && re.j.fren === 'requested'
    && db.prepare("SELECT COUNT(*) n FROM points_events WHERE ref LIKE 'fren:%' AND user_id IN (?, ?)").get(A.id, B.id).n === 2);
  const t1 = await http(C, 'POST', '/api/users/' + A.name + '/follow'), t2 = await http(C, 'POST', '/api/users/' + A.name + '/follow');
  check('the old one-button /follow still works: it asks, then takes the request back', t1.j.fren === 'requested' && t2.j.fren === 'none');
  check('the Frens feed is posts by mutual follows only; the counts everywhere are Frens (wall, JSON-LD, Sendy, search)',
    /AND f\.follower_id = \? AND EXISTS \(SELECT 1 FROM follows g WHERE g\.follower_id = po\.user_id AND g\.followee_id = f\.follower_id\)/.test(SRC)
    && /userInteractionCount: f\.frens/.test(SRC) && /frens: frenCount\(u\.id\),\n        twitter/.test(SRC) && /ORDER BY \$\{order\}frens DESC/.test(SRC));

  // ---------- 2. Messages ----------
  const kA = await keyPair(), kB = await keyPair(), kC = await keyPair();
  const bad = await http(A, 'PUT', '/api/msg/key', { pub: 'not-a-key', wrapped: '{}' });
  const ka = await http(A, 'PUT', '/api/msg/key', { pub: kA.pub, wrapped: await wrapped(kA.pkcs8, 'hunter22') });
  const dup = await http(A, 'PUT', '/api/msg/key', { pub: kB.pub, wrapped: await wrapped(kB.pkcs8, 'x123456') });
  await http(B, 'PUT', '/api/msg/key', { pub: kB.pub, wrapped: await wrapped(kB.pkcs8, 'b-pass-1') });
  const stored = db.prepare('SELECT pub, wrapped FROM msg_keys WHERE user_id = ?').get(A.id);
  check('a key: only the public half and the passcode-wrapped private half reach the server; a malformed key is refused; a second key needs an explicit start-over',
    bad.status === 400 && ka.status === 200 && dup.status === 409 && stored.pub === kA.pub && !stored.wrapped.includes(Buffer.from(kA.pkcs8).toString('base64')), JSON.stringify([bad.status, ka.status, dup.status]));
  const SA = await browserAs(A, kA);
  const st = await SA.status();
  const to = await http(A, 'GET', '/api/msg/to/' + B.name);
  const sealed = await SA.seal(to.j.pub, 'gm fren 🚀 ' + tag);
  const sent = await http(A, 'POST', '/api/msg/send', Object.assign({ to: B.name, kind: 'text' }, sealed));
  const row = db.prepare('SELECT env FROM dm_msgs WHERE id = ?').get(sent.j.message && sent.j.message.id);
  const thB = await http(B, 'GET', '/api/msg/thread?with=' + A.name);
  const got = thB.j.messages ? await open(kB, thB.j.messages[0]) : null;
  check('sendcrypt.js (in the browser) seals a message the other side opens with an independent implementation of the format; the server holds only ciphertext',
    st === 'ready' && sent.status === 200 && row && !row.env.includes('gm fren') && !Buffer.from(row.env, 'base64url').toString('utf8').includes('gm fren') && got === 'gm fren 🚀 ' + tag, JSON.stringify([st, sent.status, sent.j.error, got]));
  const reply = await seal(kB, kA.pub, 'wagmi ' + tag);
  const sr = await http(B, 'POST', '/api/msg/send', Object.assign({ to: A.name, kind: 'text' }, reply));
  const thA = await http(A, 'GET', '/api/msg/thread?with=' + B.name);
  const o = await SA.open(thA.j.messages[1]), mine = await SA.open(thA.j.messages[0]);
  check('...and the other way: a reply sealed outside the browser opens in sendcrypt.js, and the sender can read their own message back', sr.status === 200 && o.text === 'wagmi ' + tag && mine.text === 'gm fren 🚀 ' + tag, JSON.stringify([o, mine]));
  const stale = await http(A, 'POST', '/api/msg/send', Object.assign({ to: B.name, kind: 'text' }, sealed, { recipientPub: kC.pub }));
  check('a message sealed to a key the recipient no longer has is refused (409), so nothing goes up that they cannot open', stale.status === 409 && stale.j.keyChanged === 'theirs');
  await SA.changePasscode('hunter22', 'new-pass-9');
  const w2 = db.prepare('SELECT pub, wrapped FROM msg_keys WHERE user_id = ?').get(A.id);
  check('changing the passcode in the browser re-wraps the same key (it opened the blob this test wrapped, so the formats agree)', w2.pub === kA.pub && w2.wrapped !== stored.wrapped);

  // requests: C is not A's Fren
  await http(C, 'PUT', '/api/msg/key', { pub: kC.pub, wrapped: await wrapped(kC.pkcs8, 'c-pass-1') });
  const outs = [];
  for (let i = 0; i < 4; i++) outs.push((await http(C, 'POST', '/api/msg/send', Object.assign({ to: A.name, kind: 'text' }, await seal(kC, kA.pub, 'hi ' + i)))).status);
  const reqs = await http(A, 'GET', '/api/msg/convos?box=requests'), chats = await http(A, 'GET', '/api/msg/convos?box=chats');
  check('someone who is not a Fren lands in Requests and may send 3 until accepted; the bell carries the counts',
    outs.join() === '200,200,200,429' && reqs.j.convos.some((c) => c.with.username === C.name) && !chats.j.convos.some((c) => c.with.username === C.name)
    && (await http(A, 'GET', '/api/notifications')).j.dm.requests >= 1, outs.join());
  await http(A, 'POST', '/api/msg/send', Object.assign({ to: C.name, kind: 'text' }, await seal(kA, kC.pub, 'hey')));
  const more = await http(C, 'POST', '/api/msg/send', Object.assign({ to: A.name, kind: 'text' }, await seal(kC, kA.pub, 'yay')));
  const chats2 = await http(A, 'GET', '/api/msg/convos?box=chats');
  check('...a reply accepts the chat: it moves to Chats and they can write freely', more.status === 200 && chats2.j.convos.some((c) => c.with.username === C.name));
  await http(A, 'POST', '/api/msg/block', { with: C.name, on: true });
  const blockedMsg = await http(C, 'POST', '/api/msg/send', Object.assign({ to: A.name, kind: 'text' }, await seal(kC, kA.pub, 'hello?')));
  const blockedFren = await http(C, 'POST', '/api/users/' + A.name + '/fren', { action: 'request' });
  const blockedRocket = await http(C, 'POST', '/api/rockets/prepare', { to: A.name, token: 'ETH', amount: '0.01' });
  check('a block stops messages, Fren requests and Rockets from them', blockedMsg.status === 403 && blockedFren.status === 403 && blockedRocket.status === 403, [blockedMsg.status, blockedFren.status, blockedRocket.status].join());
  const unread = await http(A, 'GET', '/api/msg/unread');
  await http(A, 'POST', '/api/msg/read', { with: B.name });
  const after = await http(A, 'GET', '/api/msg/unread');
  check('a chat whose last message is theirs counts as unread until it is read (B replied to A)', unread.j.chats === 1 && after.j.chats === 0, JSON.stringify([unread.j, after.j]));

  // ---------- 3. Rockets ----------
  const noWallet = await http(A, 'POST', '/api/rockets/prepare', { to: B.name, token: 'ETH', amount: '0.01' });
  const addr = '0x' + randomBytes(20).toString('hex');
  db.prepare("INSERT INTO identities (user_id, type, identifier, identifier_enc, linked_at) VALUES (?, 'wallet', ?, ?, ?)").run(B.id, bidx(addr), encField(addr), Date.now());
  const wid = db.prepare("SELECT id FROM identities WHERE user_id = ? AND type = 'wallet'").get(B.id).id;
  const notMine = await http(A, 'POST', '/api/rockets/wallet', { id: wid });
  const pick = await http(B, 'POST', '/api/rockets/wallet', { id: wid });
  const toB = await http(A, 'GET', '/api/msg/to/' + B.name);
  const prep = await http(A, 'POST', '/api/rockets/prepare', { to: B.name, token: 'SEND', amount: '12.5' });
  check('crypto Rockets are off until the recipient picks one of their own wallets; then prepare hands the sender that address and the amount in wei',
    noWallet.status === 409 && notMine.status === 404 && pick.j.wallet && toB.j.crypto === true && prep.status === 200 && prep.j.to.toLowerCase() === addr
    && prep.j.wei === '0x' + (125n * 10n ** 17n).toString(16) && prep.j.tokenAddress === '0xa40a9c0e2e9bf7a3b9deb9ebed2b59e77d01e105', JSON.stringify([noWallet.status, notMine.status, prep.j]));
  const hash = '0x' + randomBytes(32).toString('hex');
  const rs = await http(A, 'POST', '/api/msg/send', Object.assign({ to: B.name, kind: 'rocket', rocket: prep.j.rocket, tx: hash }, await seal(kA, kB.pub, 'for you ' + tag)));
  const twice = await http(A, 'POST', '/api/msg/send', { to: B.name, kind: 'rocket', rocket: prep.j.rocket, tx: hash });
  const rrow = db.prepare('SELECT * FROM rockets WHERE id = ?').get(prep.j.rocket);
  const seenB = (await http(B, 'GET', '/api/msg/thread?with=' + A.name)).j.messages.find((m) => m.kind === 'rocket');
  check('the Rocket message carries the hash (kept encrypted, with a blind index); it shows "sent" and no amount until the chain says so; the recipient never sees the typed amount',
    rs.status === 200 && twice.status === 409 && rrow.status === 'sent' && rrow.tx_enc && !rrow.tx_enc.includes(hash) && rrow.tx_idx === bidx(hash)
    && seenB.rocket.status === 'sent' && seenB.rocket.amount === null && seenB.rocket.want === null && rs.j.message.rocket.want === '12500000000000000000', JSON.stringify([rs.status, twice.status, seenB && seenB.rocket]));
} catch (e) { check('the server checks ran to the end', false, e && e.stack); }

// ---------- 3b. verify() against a fake chain ----------
try {
  const { createMessages, toWei } = require(path.join(ROOT, 'lib', 'messages.js'));
  const mdb = new DatabaseSync(':memory:');
  mdb.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, avatar TEXT, deleted_at INTEGER, system INTEGER DEFAULT 0); INSERT INTO users (id, username) VALUES (1, \'s\'), (2, \'r\');');
  let chain = {};
  const notes = [];
  const M = createMessages({ db: mdb, now: () => 1_000_000_000_000, send() {}, bad() {}, readBody: async () => ({}), rateLimit: () => true, blockReadOnly: () => false,
    notify: (...a) => notes.push(a), encField: (s) => 'E' + s, decField: (s) => String(s).slice(1), bidx: (s) => 'I' + s, walletList: () => [], frenState: () => 'none',
    rpc: async (m, p) => { const v = chain[m]; return typeof v === 'function' ? v(p) : v; }, rpcRetry: (f) => f(),
    TRANSFER_TOPIC: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', addrTopic: (a) => '0x' + a.toLowerCase().replace('0x', '').padStart(64, '0'),
    sendToken: '0xa40a9c0e2e9bf7a3b9deb9ebed2b59e77d01e105', log() {} });
  const TO = '0x' + 'ab'.repeat(20), ELSE = '0x' + 'cd'.repeat(20), T0 = 1_000_000_000_000;
  const mk = (token) => { const id = Number(mdb.prepare("INSERT INTO rockets (sender_id, recipient_id, token, to_enc, want, tx_enc, status, created_at, sent_at) VALUES (1, 2, ?, ?, '1', ?, 'sent', ?, ?)").run(token, 'E' + TO, 'E0x' + '11'.repeat(32), T0, T0).lastInsertRowid); return mdb.prepare('SELECT * FROM rockets WHERE id = ?').get(id); };
  const block = { 'eth_getBlockByNumber': { timestamp: '0x' + Math.floor(T0 / 1000).toString(16) } };
  chain = Object.assign({ eth_getTransactionReceipt: { status: '0x1', blockNumber: '0x10', from: '0x' + '01'.repeat(20), logs: [] }, eth_getTransactionByHash: { to: TO, value: '0x' + (5n * 10n ** 16n).toString(16) } }, block);
  const r1 = mk('ETH'), s1 = await M.verify(r1), v1 = mdb.prepare('SELECT * FROM rockets WHERE id = ?').get(r1.id);
  chain.eth_getTransactionByHash = { to: ELSE, value: '0x1' };
  const s2 = await M.verify(mk('ETH'));
  const tlog = (to, v) => ({ address: '0xa40a9c0e2e9bf7a3b9deb9ebed2b59e77d01e105', topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', '0x' + '0'.repeat(64), '0x' + to.replace('0x', '').padStart(64, '0')], data: '0x' + v.toString(16) });
  chain.eth_getTransactionReceipt = { status: '0x1', blockNumber: '0x10', from: '0x01', logs: [tlog(TO, 99n * 10n ** 17n), tlog(ELSE, 10n ** 18n), Object.assign(tlog(TO, 10n ** 20n), { address: '0x' + 'ee'.repeat(20) })] };
  const r3 = mk('SEND'), s3 = await M.verify(r3), v3 = mdb.prepare('SELECT * FROM rockets WHERE id = ?').get(r3.id);
  chain.eth_getBlockByNumber = { timestamp: '0x' + Math.floor((T0 - 3600e3) / 1000).toString(16) };
  const s4 = await M.verify(mk('SEND'));
  chain = { eth_getTransactionReceipt: { status: '0x0', blockNumber: '0x1', logs: [] } };
  const s5 = await M.verify(mk('ETH'));
  chain = { eth_getTransactionReceipt: null };
  const s6 = await M.verify(mk('ETH'));
  check('verify(): ETH lands with the value the transaction paid the Rocket wallet; ETH to anyone else is "failed"; $SEND counts only its own Transfer logs into the wallet; a transaction older than the Rocket or one that reverted is "failed"; not found yet is "later"',
    s1 === 'landed' && v1.amount === String(5n * 10n ** 16n) && s2 === 'failed' && s3 === 'landed' && v3.amount === String(99n * 10n ** 17n) && s4 === 'failed' && s5 === 'failed' && s6 === 'later'
    && notes.some((n) => /landed in your wallet: 0\.05 ETH/.test(n[2])) && notes.some((n) => /9\.9 \$SEND/.test(n[2])), JSON.stringify([s1, s2, s3, s4, s5, s6, v1.amount, v3.amount]));
  check('amounts in wei: 18 decimals, no more, above 0', toWei('12.5', 18) === 125n * 10n ** 17n && toWei('0', 18) === null && toWei('1.0000000000000000001', 18) === null && toWei('abc', 18) === null);
} catch (e) { check('verify() ran', false, e && e.stack); }

// ---------- 4. the pages ----------
try {
  const H = PUB('messages.html'), U = PUB('u.html'), CJ = PUB('compose.js'), N = PUB('notifications.js'), R = PUB('rocket.js');
  const tips = (h) => [...h.matchAll(/<button[^>]*>/g)].every((x) => /data-tip="[^"]{8,}"/.test(x[0]));
  check('the Messages page: noindex, its tabs (Chats, Requests, Frens), the conversation and composer, sendcrypt.js before rocket.js before messages.js, every button described',
    /<meta name="robots" content="noindex, follow">/.test(H) && /id="dm-tab-chats"[\s\S]*id="dm-tab-requests"[\s\S]*id="dm-tab-frens"/.test(H) && /id="dm-compose"/.test(H)
    && H.indexOf('src="sendcrypt.js"') < H.indexOf('src="rocket.js"') && H.indexOf('src="rocket.js"') < H.indexOf('src="messages.js"') && tips(H));
  check('the wall: Add Fren, 💬 Message and 🚀 Send a Rocket, and a Frens count instead of followers/following', /id="follow-btn"[^>]*>＋ Add Fren/.test(U) && /id="msg-btn"/.test(U) && /id="rocket-btn"/.test(U) && /id="st-frens"/.test(U) && !/st-followers/.test(U) && /src="\/rocket\.js"/.test(U));
  check('the bottom-right composer has a 🚀 Rocket tab drawn by rocket.js; the bell carries a 💬 Messages link with the unread count', /id="cmp-mode-rocket"[^>]*>🚀 Rocket/.test(CJ) && /ROCKET\.mount\(rp, \{\}\)/.test(CJ) && /class="dm-link-nav" id="dm-nav" href="\/messages"/.test(N) && /if \(j\.dm\) dm = j\.dm;/.test(N));
  check('the Rocket: the wallet signs a plain transfer (ETH by value, $SEND by transfer(to, amount)) on Robinhood Chain; a declined wallet drops the prepared Rocket',
    /prep\.token === 'ETH' \? \{ from, to: prep\.to, value: prep\.wei, chainId: RH\.hexId \}/.test(R) && /data: '0xa9059cbb' \+ word\(prep\.to\) \+ word\(prep\.wei\)/.test(R) && /method: 'eth_sendTransaction'/.test(R) && /call\('\/api\/rockets\/' \+ prep\.rocket, \{ method: 'DELETE' \}\)/.test(R));
} catch (e) { check('the page checks ran', false, e && e.message); }

// what this suite made: the members (their keys, chats, Rockets, follows and wallets go with them), then anything left by name
for (const id of made) {
  for (const q of ['DELETE FROM dm_msgs WHERE sender_id = ?', 'DELETE FROM dm_convos WHERE a_id = ?1 OR b_id = ?1', 'DELETE FROM rockets WHERE sender_id = ?1 OR recipient_id = ?1', 'DELETE FROM msg_keys WHERE user_id = ?',
    'DELETE FROM rocket_wallets WHERE user_id = ?', 'DELETE FROM dm_blocks WHERE blocker_id = ?1 OR blocked_id = ?1', 'DELETE FROM follows WHERE follower_id = ?1 OR followee_id = ?1',
    "DELETE FROM identities WHERE user_id = ?", 'DELETE FROM notifications WHERE user_id = ?1 OR actor_id = ?1', 'DELETE FROM points_events WHERE user_id = ?', 'DELETE FROM sessions WHERE user_id = ?', 'DELETE FROM users WHERE id = ?']) {
    try { db.prepare(q).run(id); } catch {}
  }
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
