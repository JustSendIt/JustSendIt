/* ===== The Send admin's Data API key: free, no expiry, no rate limit (owner, 2026-12-08: "Allow unlimited access to the
   API to the admin Send") =====
   Drives the real HTTP API on the runner's throwaway server (admin = user 987654, which run.mjs names in ADMIN_USER_IDS):
   the admin mints a key with no burn, it answers past the 120-a-minute limit every other key still meets, it never
   expires, it rotates, and an 'admin' key on an account that is not the admin opens nothing. Everything it creates it deletes. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH, SERVER_JS } from './_paths.mjs';

const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const sha = (t) => createHash('sha256').update(String(t)).digest('hex');
const made = [];
function mkUser(name, id) {
  db.prepare('DELETE FROM users WHERE username = ?').run(name);
  if (id) db.prepare('INSERT INTO users (id, username, created_at, avatar, holder_verified_at, holder_state, auto_named) VALUES (?,?,?,?,?,?,0)').run(id, name, Date.now(), '🧪', Date.now(), 'ok');
  else db.prepare('INSERT INTO users (username, created_at, avatar, holder_verified_at, holder_state, auto_named) VALUES (?,?,?,?,?,0)').run(name, Date.now(), '🧪', Date.now(), 'ok');
  const uid = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id; made.push(uid);
  const raw = randomBytes(24).toString('hex');
  // unlocked ("confirm it's you" done), so the mint and the rotation are about the key, not the proof
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed, sudo_until) VALUES (?,?,?,?,1,?)').run(sha(raw), uid, Date.now(), Date.now() + 864e5, Date.now() + 30 * 60e3);
  return { id: uid, cookie: 'sid=' + raw + '; jsi_age=18' };
}
async function api(p, o = {}) {
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', Origin: BASE, ...(o.cookie ? { Cookie: o.cookie } : {}), ...(o.key ? { Authorization: 'Bearer ' + o.key } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, j };
}
// a key put straight in the table, as a mint would leave it
function putKey(uid, source, expiresAt) {
  const plain = 'sk_' + randomBytes(24).toString('hex');
  db.prepare("INSERT INTO api_keys (key_hash, user_id, wallet, burned_wei, burned_usd, price_usd, minted_at, wallets_idx, expires_at, source, consumed_wei) VALUES (?,?,NULL,'0',0,0,?,'[]',?,?,'0')").run(sha(plain), uid, Date.now(), expiresAt, source);
  return plain;
}
// n reads of one key, ten at a time; the statuses that came back
async function burst(key, n) {
  const out = [];
  for (let i = 0; i < n; i += 10) out.push(...(await Promise.all(Array.from({ length: Math.min(10, n - i) }, () => api('/api/data/v1/me', { key })))).map((r) => r.status));
  return out;
}

try {
  check('the throwaway server names the admin in ADMIN_USER_IDS (run.mjs)', /ADMIN_USER_IDS: '987654'/.test(readFileSync(path.join(ROOT, 'tests', 'run.mjs'), 'utf8')));
  const admin = mkUser('__aapi_admin__', 987654), member = mkUser('__aapi_member__');

  /* ═══ 1. the admin's page answer: no burn, eligible ═══ */
  const el = await api('/api/data/eligibility', { cookie: admin.cookie });
  check('the admin\'s eligibility: free, eligible, unlimited, and no chain read for a burn', el.status === 200 && el.j && el.j.admin === true && el.j.unlimited === true && el.j.free === true && el.j.eligible === true && el.j.burn === null && el.j.threshold === 0, el.status + ' ' + JSON.stringify(el.j));
  const elm = await api('/api/data/eligibility', { cookie: member.cookie });
  check('  ...a member\'s does not say admin or unlimited', elm.status === 200 && elm.j && !elm.j.admin && !elm.j.unlimited, elm.status + ' ' + JSON.stringify(elm.j && { admin: elm.j.admin, unlimited: elm.j.unlimited }));

  /* ═══ 2. the mint: free, no expiry, no wallet behind it ═══ */
  const mint = await api('/api/data/key', { method: 'POST', cookie: admin.cookie, body: {} });
  const key = mint.j && mint.j.key;
  const row = key ? db.prepare('SELECT * FROM api_keys WHERE key_hash = ?').get(sha(key)) : null;
  check('the admin mints a key with no burn: source admin, no expiry, nothing spent', mint.status === 200 && /^sk_[0-9a-f]{48}$/.test(key || '') && mint.j.source === 'admin' && mint.j.expiresAt === null && mint.j.unlimited === true && mint.j.spentUsd === 0, mint.status + ' ' + JSON.stringify(mint.j));
  check('  ...stored as a hash, with no expiry, no wallet and no burn ledger', row && row.source === 'admin' && row.expires_at == null && row.wallets_idx === '[]' && row.consumed_wei === '0' && row.wallet == null && row.revoked_at == null
    && db.prepare('SELECT COUNT(*) n FROM api_key_burns WHERE key_hash = ?').get(sha(key)).n === 0, JSON.stringify(row));

  /* ═══ 3. no rate limit for the admin; every other key still has its 120 a minute ═══ */
  const a = await burst(key, 140);
  check('the admin\'s key answers 140 reads in under a minute, none refused', a.length === 140 && a.every((s) => s === 200), a.filter((s) => s !== 200).length + ' refused: ' + [...new Set(a)].join(','));
  const mkey = putKey(member.id, 'burn', Date.now() + 864e5);
  const m = await burst(mkey, 130);
  check('  ...a member\'s key still stops at 120 a minute (429 after)', m.filter((s) => s === 200).length === 120 && m.filter((s) => s === 429).length === 10, m.filter((s) => s === 200).length + ' ok / ' + m.filter((s) => s === 429).length + ' 429');

  /* ═══ 4. the admin's keys never expire; an 'admin' key elsewhere opens nothing ═══ */
  const old = putKey(admin.id, 'burn', Date.now() - 864e5);
  const r1 = await api('/api/data/v1/me', { key: old });
  check('a key the admin holds works past its expiry date', r1.status === 200, r1.status + ' ' + JSON.stringify(r1.j && r1.j.error));
  const fake = putKey(member.id, 'admin', null);
  const r2 = await api('/api/data/v1/me', { key: fake });
  check('an admin key on an account that is not the admin opens nothing (401)', r2.status === 401, r2.status);
  db.prepare('UPDATE api_keys SET revoked_at = ? WHERE user_id = ? AND key_hash != ?').run(Date.now(), member.id, sha(fake));   // the member now holds only that 'admin' key
  const elm2 = await api('/api/data/eligibility', { cookie: member.cookie });
  check('  ...and the member\'s page shows it as not live, not rotatable', elm2.j && elm2.j.key && elm2.j.key.source === 'admin' && elm2.j.key.live === false && elm2.j.key.rotatable === false, JSON.stringify(elm2.j && elm2.j.key));
  const rotm = await api('/api/data/key/rotate', { method: 'POST', cookie: member.cookie, body: {} });
  check('  ...and cannot be rotated into a live one', rotm.status === 409, rotm.status + ' ' + JSON.stringify(rotm.j));

  /* ═══ 5. rotation: a new secret, still the admin's ═══ */
  const rot = await api('/api/data/key/rotate', { method: 'POST', cookie: admin.cookie, body: {} });
  const nk = rot.j && rot.j.key;
  const [oldR, newR] = await Promise.all([api('/api/data/v1/me', { key }), api('/api/data/v1/me', { key: nk })]);
  check('the admin rotates: the old secret stops, the new one works, still source admin with no expiry', rot.status === 200 && rot.j.source === 'admin' && rot.j.expiresAt === null && oldR.status === 401 && newR.status === 200, rot.status + ' ' + oldR.status + '/' + newR.status);

  /* ═══ 6. the scope is every key's; the code and the page say so ═══ */
  check('the scope is unchanged: the switch only skips the expiry and the limit', /row\.admin = !row\.deleted_at && ADMIN_USER_IDS\.has\(row\.user_id\);/.test(SRC) && /if \(!k\.admin && !rateLimit\('dk:' \+ k\.key_hash, DATA_KEY_RATE, 60000\)\)/.test(SRC));
  const DJS = PUB('data.js');
  check('the Data page tells the admin, labels the mint and hides the chain re-check', /e\.admin\) h \+= '<p class="dk-note">🛡️ <b>Send admin: your key is free, never expires and has no rate limit<\/b>/.test(DJS) && /'Mint my admin key'/.test(DJS) && /\(e\.admin \? '' : '<button class="btn btn-sm btn-ghost" id="dk-retry"/.test(DJS));
  check('  ...and the docs say the admin\'s key has no limit', /the site admin’s own key has no limit/.test(PUB('data.html')) && /The Send admin's key \(an account in `ADMIN_USER_IDS`\) is free, never expires and has no rate limit/.test(readFileSync(path.join(ROOT, 'README.md'), 'utf8')));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to the end', false, e.message);
} finally {
  for (const id of made) {
    try { db.prepare('DELETE FROM api_key_burns WHERE key_hash IN (SELECT key_hash FROM api_keys WHERE user_id = ?)').run(id); } catch {}
    for (const t of ['api_keys', 'sessions', 'notifications', 'identities', 'points_events']) { try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id); } catch {} }
    try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}
  }
  const left = db.prepare("SELECT COUNT(*) n FROM users WHERE username LIKE '\\_\\_aapi\\_%' ESCAPE '\\'").get().n + db.prepare('SELECT COUNT(*) n FROM api_keys WHERE user_id IN (' + (made.join(',') || '0') + ')').get().n;
  check('cleanup: no test user or key left', left === 0, left);
  db.close();
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
