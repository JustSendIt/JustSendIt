/* Signing in to an app with a wallet on the account (lib/oidc.js POST /oauth/wallet; owner, 2026-12-02: "Allow users to
   connect to the game with their wallet that verifies their SendRH.com account if a user used their wallet to create an
   account"). Drives the real HTTP API on the runner's throwaway server as an app's server would: the EIP-4361 message read
   strictly (its host, URI, chain, address, times and nonce), the signature proved before anything about the wallet is said,
   each message once, the account by its founding or a later wallet, and the answers — the userinfo claims for what was
   ticked, consent_required, login_required for a second step, no_account — and who may ask. Everything it creates it
   deletes. */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, DB_PATH, KEY_PATH, ETHERS } from './_paths.mjs';
import { sendNoOf } from './_sendno.mjs';

const require = createRequire(import.meta.url);
const OL = require(path.join(ROOT, 'lib', 'oidc.js'));
const { Wallet } = require(ETHERS);
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const DATA_KEY = Buffer.from(readFileSync(KEY_PATH, 'utf8').trim(), 'hex');
const IDX_KEY = crypto.createHmac('sha256', DATA_KEY).update('blind-index').digest();
const bidx = (v) => crypto.createHmac('sha256', IDX_KEY).update(String(v == null ? '' : v)).digest('hex');
const made = [], apps = [];
// this suite's own addresses (the throwaway server trusts X-Forwarded-For from loopback), so no other suite's budget is spent
const NET = '198.51.' + (200 + Math.floor(Math.random() * 50)) + '.';
let ipTick = 0;
const nextIp = () => NET + (10 + (ipTick++ % 200));
const tag = crypto.randomBytes(3).toString('hex');

function mkUser(name, o = {}) {
  db.prepare('DELETE FROM users WHERE username = ?').run(name);
  db.prepare('INSERT INTO users (username, created_at, avatar) VALUES (?,?,?)').run(name, Date.now(), '🧪');
  const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
  made.push(id);
  db.prepare('UPDATE users SET points = ?, twofa_method = ?, twofa_enabled_at = ? WHERE id = ?').run(o.points || 0, o.twofa || null, o.twofa ? Date.now() - 60e3 : null, id);
  sendNoOf(db, id);
  return { id, name };
}
// a wallet on the account, as the site stores one: by its blind index (the encrypted copy is not read on this path)
function giveWallet(u, w, o = {}) {
  db.prepare("INSERT INTO identities (user_id, type, identifier, identifier_enc, linked_at, is_2fa) VALUES (?, 'wallet', ?, 'v1:test', ?, ?)")
    .run(u.id, bidx(w.address.toLowerCase()), o.linkedAt || Date.now() - 120e3, o.is2fa ? 1 : 0);
}
function mkApp(o = {}) {
  const clientId = 'sapp_' + crypto.randomBytes(12).toString('hex'), secret = crypto.randomBytes(32).toString('hex'), t = Date.now();
  db.prepare('INSERT INTO oauth_clients (client_id, owner_id, name, description, homepage, redirect_uris, kind, secret_hash, secret_at, created_at, updated_at, reviewed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(clientId, null, o.name || 'Wallet Test Game', '', 'https://wallet-test.example', JSON.stringify(['https://wallet-test.example/cb', 'http://127.0.0.1:4999/cb']), o.kind || 'confidential',
      o.kind === 'public' ? null : sha(secret), t, t, t, o.reviewed === false ? null : t);
  apps.push(clientId);
  return { clientId, secret, basic: 'Basic ' + Buffer.from(clientId + ':' + secret).toString('base64') };
}
function letIn(u, app, ticked, asked = ticked) {
  const sub = OL.b64url(crypto.randomBytes(32));
  db.prepare('INSERT OR REPLACE INTO oauth_subjects (user_id, client_id, sub) VALUES (?,?,?)').run(u.id, app.clientId, sub);
  db.prepare('INSERT OR REPLACE INTO oauth_consents (user_id, client_id, scopes, asked, granted_at, updated_at) VALUES (?,?,?,?,?,?)').run(u.id, app.clientId, ticked.join(' '), asked.join(' '), Date.now(), Date.now());
  return sub;
}
// the message an app's page has the wallet sign (EIP-4361)
function siwe(w, o = {}) {
  const at = o.at ?? Date.now(), domain = o.domain || 'wallet-test.example';
  return `${domain} wants you to sign in with your Ethereum account:\n${o.address || w.address}\n\n` +
    (o.statement === null ? '' : `${o.statement || 'Sign in to Wallet Test Game with the wallet on your SendRH.com account. This signature never moves funds.'}\n\n`) +
    `URI: ${o.uri || 'https://' + domain}\nVersion: 1\nChain ID: ${o.chain || 4663}\nNonce: ${o.nonce || crypto.randomBytes(12).toString('hex')}\n` +
    `Issued At: ${new Date(at).toISOString()}\nExpiration Time: ${new Date(at + (o.life ?? 5 * 60e3)).toISOString()}` + (o.resources ? '\nResources:\n- https://sendrh.com' : '');
}
async function signed(w, o = {}) { const message = siwe(w, o); return { address: w.address, message, signature: await (o.signer || w).signMessage(message) }; }
async function call(app, body, o = {}) {
  const headers = { 'X-Forwarded-For': o.ip || nextIp(), 'Content-Type': o.type || 'application/json', ...(app ? { Authorization: o.auth || app.basic } : {}) };
  const r = await fetch(BASE + '/oauth/wallet', { method: o.method || 'POST', headers, body: o.method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text, h: r.headers };
}
const SCOPE = 'openid send.handle send.id send.power';

try {
  const app = mkApp(), unreviewed = mkApp({ reviewed: false }), pub = mkApp({ kind: 'public' });
  const A = Wallet.createRandom(), A2 = Wallet.createRandom(), B = Wallet.createRandom(), C = Wallet.createRandom(), D = Wallet.createRandom(), E = Wallet.createRandom(), F = Wallet.createRandom(), F2 = Wallet.createRandom();
  const alice = mkUser('ow_alice_' + tag, { points: 4321 }), bob = mkUser('ow_bob_' + tag), carol = mkUser('ow_carol_' + tag, { twofa: 'totp' });
  const gone = mkUser('ow_gone_' + tag), fay = mkUser('ow_fay_' + tag, { twofa: 'wallet' });
  giveWallet(alice, A); giveWallet(alice, A2, { linkedAt: Date.now() - 1000 }); giveWallet(bob, B); giveWallet(carol, C); giveWallet(gone, E);
  giveWallet(fay, F); giveWallet(fay, F2, { linkedAt: Date.now() - 1000 });   // two-factor on a minute ago: F was there before it, F2 came after
  db.prepare('UPDATE users SET deleted_at = ? WHERE id = ?').run(Date.now(), gone.id);
  const aliceSub = letIn(alice, app, ['send.handle', 'send.id', 'send.power'], ['send.handle', 'send.id', 'send.power', 'send.picture']);
  letIn(carol, app, ['send.handle', 'send.id', 'send.power']); letIn(fay, app, ['send.handle', 'send.id', 'send.power']);
  const aliceRow = db.prepare('SELECT * FROM users WHERE id = ?').get(alice.id);

  /* ═══ 1. the sign-in ═══ */
  const a1body = await signed(A), a1 = await call(app, { ...a1body, scope: SCOPE });
  check('a member signs in to a reviewed server app with the wallet they made the account with: exactly what userinfo gives for what they ticked (sub, aud, client_id, handle, Send ID, Send Power), plus scope; no tokens, no CORS',
    a1.status === 200 && a1.j.sub === aliceSub && a1.j.aud === app.clientId && a1.j.client_id === app.clientId && a1.j.preferred_username === alice.name && a1.j.send_id === aliceRow.send_no
    && a1.j.send_power === 4321 && typeof a1.j.send_level === 'number' && a1.j.scope === SCOPE && !a1.j.access_token && !a1.j.email && !a1.h.get('access-control-allow-origin')
    && Object.keys(a1.j).sort().join(',') === 'aud,client_id,preferred_username,profile,scope,send_id,send_level,send_power,send_title,sub', a1.status + ' ' + a1.text);
  const a1again = await call(app, { ...a1body, scope: SCOPE });
  check('  ...each message once: the same message and signature sent again is refused', a1again.status === 400 && a1again.j.error === 'invalid_request' && /already/.test(a1again.j.error_description), a1again.status + ' ' + a1again.text);
  const a2 = await call(app, { ...(await signed(A2, { statement: null, resources: true })), scope: 'openid send.handle' });
  check('  ...a wallet linked to the account later signs in as the same member (no statement, a resources list); only the scopes asked are answered',
    a2.status === 200 && a2.j.sub === aliceSub && a2.j.preferred_username === alice.name && a2.j.send_id === undefined && a2.j.scope === 'openid send.handle', a2.status + ' ' + a2.text);
  const aPic = await call(app, { ...(await signed(A)), scope: 'openid send.picture' });
  const aPost = await call(app, { ...(await signed(A)), scope: SCOPE + ' send.post' });
  check('  ...their answer on file stands: a scope they left unticked, or one they were never shown (the app added it since), is simply not given',
    aPic.status === 200 && aPic.j.scope === 'openid' && aPic.j.picture === undefined && aPost.status === 200 && aPost.j.scope === SCOPE && aPost.j.preferred_username === alice.name, aPic.text + ' ' + aPost.text);
  const aNoScope = await call(app, await signed(A));
  check('  ...with no scope given, openid alone: the private id and nothing else', aNoScope.status === 200 && aNoScope.j.sub === aliceSub && aNoScope.j.scope === 'openid' && !aNoScope.j.preferred_username, aNoScope.text);

  /* ═══ 2. what is said, and when ═══ */
  const b1 = await call(app, { ...(await signed(B)), scope: SCOPE });
  check('an account that has not let the app in: consent_required', b1.status === 403 && b1.j.error === 'consent_required', b1.status + ' ' + b1.text);
  const d1 = await call(app, { ...(await signed(D)), scope: SCOPE }), e1 = await call(app, { ...(await signed(E)), scope: SCOPE });
  check('a wallet on no account — or on a deleted one — answers no_account, once its signature is proved',
    d1.status === 404 && d1.j.error === 'no_account' && e1.status === 404 && e1.j.error === 'no_account', d1.status + ' ' + e1.status);
  const forged = await call(app, { ...(await signed(A, { signer: D })), scope: SCOPE }), forgedNone = await call(app, { ...(await signed(D, { signer: B })), scope: SCOPE });
  /* a key's signature that does not recover to the address asks the chain whether the address is a contract account (here
     the runner's chain is a dead address: 503); either way the answer is the same for a wallet with an account and without */
  const refusedAlike = (r) => (r.status === 401 && r.j.error === 'invalid_signature') || (r.status === 503 && r.j.error === 'temporarily_unavailable');
  check('  ...a signature that is not the wallet\'s is refused the same way whether the wallet has an account or not: nothing about an account before the wallet is proved',
    refusedAlike(forged) && forged.status === forgedNone.status && forged.text === forgedNone.text, forged.text + ' ' + forgedNone.text);
  const c1 = await call(app, { ...(await signed(C)), scope: SCOPE });
  check('an account with a second step (an authenticator) is login_required even though it let the app in: a wallet is one factor', c1.status === 403 && c1.j.error === 'login_required', c1.status + ' ' + c1.text);
  const f1 = await call(app, { ...(await signed(F)), scope: SCOPE }), f2 = await call(app, { ...(await signed(F2)), scope: SCOPE });
  check('  ...on wallet two-factor, a wallet that was on the account when it was turned on signs in; one linked after is login_required (walletFactorRefusal, the site\'s own rule)',
    f1.status === 200 && f1.j.preferred_username === fay.name && f2.status === 403 && f2.j.error === 'login_required', f1.status + ' ' + f2.status);

  /* ═══ 3. the message ═══ */
  const bad = async (o) => (await call(app, { ...(await signed(A, o)), scope: SCOPE }));
  const wrongHost = await bad({ domain: 'evil.example' }), wrongUri = await bad({ uri: 'https://evil.example' }), httpUri = await bad({ uri: 'http://wallet-test.example' });
  const chain1 = await bad({ chain: 1 }), expired = await bad({ at: Date.now() - 20 * 60e3 }), longLife = await bad({ life: 11 * 60e3 }), future = await bad({ at: Date.now() + 5 * 60e3 });
  const shortNonce = await bad({ nonce: 'abc123' }), otherAddr = await bad({ address: B.address }), local = await call(app, { ...(await signed(A, { domain: '127.0.0.1:4999', uri: 'http://127.0.0.1:4999' })), scope: SCOPE });
  check('the message must be for one of the app\'s own hosts with a URI on it (https, or http on a local address the app registered), Robinhood Chain, the signing address, a 16+ character nonce, and live: issued now, expiring within ten minutes',
    [wrongHost, wrongUri, httpUri, chain1, expired, longLife, future, shortNonce, otherAddr].every((r) => r.status === 400 && r.j.error === 'invalid_request') && local.status === 200,
    [wrongHost, wrongUri, httpUri, chain1, expired, longLife, future, shortNonce, otherAddr, local].map((r) => r.status).join(' ') + ' ' + wrongHost.text);
  const S = OL.readSiwe;
  const good = siwe(A, { resources: true }), parsed = S(good);
  check('  ...readSiwe reads EIP-4361 strictly: the header, address, optional statement, each field once, resources; nothing with a CR, a repeated field or a missing one',
    parsed && parsed.domain === 'wallet-test.example' && parsed.address === A.address.toLowerCase() && parsed.chainId === '4663' && parsed.resources[0] === 'https://sendrh.com'
    && S(siwe(A, { statement: null })).statement === '' && !S(good.replace(/\n/g, '\r\n')) && !S(good.replace('Version: 1', 'Version: 1\nVersion: 1')) && !S(good.replace(/\nNonce: \S+/, ''))
    && !S('hello') && !S(good.replace('wants you', 'would like you')) && !S('x'.repeat(3000)), JSON.stringify(parsed));

  /* ═══ 4. who may ask ═══ */
  const body = { ...(await signed(A)), scope: SCOPE };
  const noAuth = await call(null, body), wrong = await call(app, body, { auth: 'Basic ' + Buffer.from(app.clientId + ':' + 'f'.repeat(64)).toString('base64') });
  const unrev = await call(unreviewed, body), pubR = await call(pub, body, { auth: 'Basic ' + Buffer.from(pub.clientId + ':').toString('base64') });
  const getR = await call(app, null, { method: 'GET' }), form = await call(app, 'address=' + A.address, { type: 'application/x-www-form-urlencoded' });
  check('only a reviewed server app proving its secret in the header may ask (none, a wrong secret, an unreviewed app and a browser app are refused with stable codes); JSON only; POST only',
    noAuth.status === 401 && noAuth.j.error === 'invalid_client' && wrong.status === 401 && /^Basic realm=/.test(wrong.h.get('www-authenticate') || '') && unrev.status === 403 && unrev.j.error === 'unauthorized_client'
    && pubR.status === 403 && pubR.j.error === 'unauthorized_client' && getR.status === 405 && getR.h.get('allow') === 'POST' && form.status === 415, [noAuth.status, wrong.status, unrev.status, pubR.status, getR.status, form.status].join(' '));
  const used = db.prepare('SELECT COUNT(*) n FROM oauth_wallet_nonces WHERE client_id = ?').get(app.clientId).n;
  check('  ...a nonce is kept only once its signature is proved (one per sign-in that got that far), with the message\'s own expiry', used >= 9 && used <= 13
    && db.prepare('SELECT MAX(expires_at) t FROM oauth_wallet_nonces WHERE client_id = ?').get(app.clientId).t <= Date.now() + 10 * 60e3, used);
  check('the limits: per app, per wallet once proved, and the address backstop', OL.LIMITS.walletApp === 300 && OL.LIMITS.walletAddr === 20 && OL.LIMITS.handlesAddr > OL.LIMITS.walletApp);

  /* ═══ 5. the docs ═══ */
  const DEV = readFileSync(path.join(ROOT, 'public', 'developers.html'), 'utf8'), PRIV = readFileSync(path.join(ROOT, 'public', 'privacy.html'), 'utf8'), AUTHJS = readFileSync(path.join(ROOT, 'public', 'auth.js'), 'utf8');
  check('/developers documents it (the message, the answers, ?join=wallet), the privacy notice says what an app learns and what is kept, and /?join=wallet opens the sign-up',
    /POST https:\/\/sendrh\.com\/oauth\/wallet/.test(DEV) && /consent_required/.test(DEV) && /join=wallet/.test(DEV) && /Signing in to an app with your wallet/.test(PRIV) && /one-time code until the message expires/.test(PRIV)
    && /q\.get\('join'\) === 'wallet'/.test(AUTHJS) && /AUTH\.startJoin\(\{ tab: 'wallet' \}\)/.test(AUTHJS));
} catch (e) {
  results.push(['the suite ran to the end', false, e && e.stack]);
} finally {
  for (const c of apps) for (const t of ['oauth_wallet_nonces', 'oauth_consents', 'oauth_subjects', 'oauth_tokens', 'oauth_codes', 'oauth_clients']) db.prepare(`DELETE FROM ${t} WHERE client_id = ?`).run(c);
  for (const id of made) { for (const t of ['identities', 'sessions', 'points_events']) { try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id); } catch {} } db.prepare('DELETE FROM users WHERE id = ?').run(id); }
}

let pass = 0;
for (const [n, ok, extra] of results) { if (ok) pass++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  → ' + extra)); }
console.log(`${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
