/* Send Power matches from an app (lib/oidc.js POST /oauth/play + lib/appplays.js; owner, 2026-12-11: sendy.gg's sports, "so you
   can play right now with send power against each other also in every game"). Drives the real HTTP API on the runner's throwaway
   server as an app's server would: the send.play scope offered only to a reviewed server app, the client authentication, the
   member's answer on file, the amounts, one amount for everyone, all of it less 1% to whoever takes the match, a tie and a match
   called off whole, every step safe to ask twice, nothing ever made out of nothing, and the sweep. Everything it creates it deletes. */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, DB_PATH } from './_paths.mjs';
import { sendNoOf } from './_sendno.mjs';

const require = createRequire(import.meta.url);
const OL = require(path.join(ROOT, 'lib', 'oidc.js')), AP = require(path.join(ROOT, 'lib', 'appplays.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const made = [], apps = [];
const NET = '198.52.' + (150 + Math.floor(Math.random() * 50)) + '.';
let ipTick = 0;
const nextIp = () => NET + (10 + (ipTick++ % 200));

function mkUser(name, o = {}) {
  db.prepare('DELETE FROM users WHERE username = ?').run(name);
  db.prepare('INSERT INTO users (username, created_at, avatar) VALUES (?,?,?)').run(name, Date.now(), '🧪');
  const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
  made.push(id);
  db.prepare('UPDATE users SET points = ?, holder_state = ?, holder_verified_at = ? WHERE id = ?').run(o.points || 0, o.proved ? 'ok' : 'none', o.proved ? Date.now() : null, id);
  sendNoOf(db, id);
  const raw = 'tok_op_' + crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed, sudo_until, sudo_since) VALUES (?,?,?,?,1,?,?)')
    .run(sha(raw), id, Date.now() - 5000, Date.now() + 864e5, Date.now() + 36e5, Date.now() - 5000);
  return { id, name, cookie: 'sid=' + raw };
}
function mkApp(o = {}) {
  const clientId = 'sapp_' + crypto.randomBytes(12).toString('hex'), secret = crypto.randomBytes(32).toString('hex');
  const t = Date.now();
  db.prepare('INSERT INTO oauth_clients (client_id, owner_id, name, description, homepage, redirect_uris, kind, secret_hash, secret_at, created_at, updated_at, reviewed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(clientId, null, o.name || 'Play Test Game', '', 'https://wall-test.example', JSON.stringify(['https://wall-test.example/cb']), o.kind || 'confidential',
      o.kind === 'public' ? null : sha(secret), t, t, t, o.reviewed === false ? null : t);
  apps.push(clientId);
  return { clientId, secret, redirect: 'https://wall-test.example/cb', basic: 'Basic ' + Buffer.from(clientId + ':' + secret).toString('base64') };
}
// the member let the app in: their private id in it, and their answer on file
function letIn(u, app, scopes) {
  const sub = OL.b64url(crypto.randomBytes(32));
  db.prepare('INSERT OR REPLACE INTO oauth_subjects (user_id, client_id, sub) VALUES (?,?,?)').run(u.id, app.clientId, sub);
  db.prepare('INSERT OR REPLACE INTO oauth_consents (user_id, client_id, scopes, asked, granted_at, updated_at) VALUES (?,?,?,?,?,?)').run(u.id, app.clientId, scopes.join(' '), scopes.join(' '), Date.now(), Date.now());
  return sub;
}

async function play(app, body, o = {}) {
  const headers = { 'X-Forwarded-For': o.ip || nextIp(), 'Content-Type': o.type || 'application/json', ...(app && app !== 'none' ? { Authorization: o.auth || app.basic } : {}) };
  const r = await fetch(BASE + '/oauth/play', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text, h: r.headers };
}
async function get(p, cookie) {
  const r = await fetch(BASE + p, { headers: { 'X-Forwarded-For': nextIp(), ...(cookie ? { Cookie: cookie } : {}) }, redirect: 'manual' });
  return { status: r.status, text: await r.text() };
}
const points = (u) => db.prepare('SELECT points FROM users WHERE id = ?').get(u.id).points;
const all = (...us) => us.reduce((n, u) => n + points(u), 0);

try {
  check('the suite runs against the throwaway server', /jsi-test-/.test(DB_PATH) || process.env.JSI_DATA_DIR, DB_PATH);
  const sp = OL.SCOPES.find((s) => s.scope === 'send.play');
  check('send.play is a scope with no claims, for server apps only, and its words say how much, when, the 1% and that it comes back',
    sp && sp.claims.length === 0 && sp.serverOnly === true && /10 to 1,000/.test(sp.plain) && /lock in/.test(sp.plain) && /1%/.test(sp.plain) && /back/.test(sp.plain), JSON.stringify(sp));
  const good = mkApp(), unreviewed = mkApp({ reviewed: false }), browser = mkApp({ kind: 'public' });
  const a = mkUser('__op_a__', { points: 500 }), b = mkUser('__op_b__', { points: 500 }), c = mkUser('__op_c__', { points: 500 }), poor = mkUser('__op_poor__', { points: 5 });

  /* 1. the consent page */
  const pk = OL.b64url(crypto.createHash('sha256').update(crypto.randomBytes(32)).digest());
  const authz = (app) => '/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: app.clientId, redirect_uri: app.redirect, scope: 'openid send.handle send.play', state: 'st1', code_challenge: pk, code_challenge_method: 'S256' });
  const pages = await Promise.all([good, unreviewed, browser].map((x) => get(authz(x), a.cookie)));
  check('the consent page offers "Play other members with your Send Power" to a reviewed server app, unticked',
    pages[0].status === 200 && /<input type="checkbox" name="scope" value="send\.play">/.test(pages[0].text) && /Play other members with your Send Power/.test(pages[0].text), pages[0].status);
  check('  ...and leaves it out for an unreviewed server app and for a browser app', ![1, 2].some((i) => /value="send\.play"/.test(pages[i].text)) && /value="send\.handle"/.test(pages[1].text));

  /* 2. who may call it */
  const sa = letIn(a, good, ['send.play']), sb = letIn(b, good, ['send.play']), sc = letIn(c, good, ['send.handle']), sPoor = letIn(poor, good, ['send.play']);
  const hold = (match, sub, amount = 100, game = 'golf') => play(good, { op: 'hold', match, game, amount, sub });
  const r0 = await play('none', { op: 'hold', match: 'match-one', game: 'golf', amount: 100, sub: sa });
  check('no client authentication: 401 invalid_client', r0.status === 401 && r0.j.error === 'invalid_client', r0.status + ' ' + r0.text);
  const su = letIn(a, unreviewed, ['send.play']);
  const r1 = await play(unreviewed, { op: 'hold', match: 'match-one', game: 'golf', amount: 100, sub: su });
  check('an unreviewed server app: 403 unauthorized_client, even with the box ticked on file', r1.status === 403 && r1.j.error === 'unauthorized_client', r1.status + ' ' + r1.text);
  const r2 = await play(good, 'op=hold', { type: 'application/x-www-form-urlencoded' });
  check('a body that is not JSON: 415', r2.status === 415, r2.status);
  const no = [await hold('match-one', sc), await hold('match-one', 'x'.repeat(43))];
  check('a member who did not tick the box, and an id nobody has: the same 403 not_allowed', no.every((r) => r.status === 403 && r.j.error === 'not_allowed') && no[0].text === no[1].text, no.map((r) => r.text).join(' | '));
  const bad = [await hold('match-one', sa, 9), await hold('match-one', sa, 1001), await hold('match-one', sa, 10.5), await hold('match-one', sa, '100'), await hold('m', sa), await hold('match-one', sa, 100, 'No Good'), await play(good, { op: 'take', match: 'match-one', sub: sa }), await play(good, '[]')];
  check('an amount that is not a whole 10 to 1,000, a bad match or game, an unknown op: 400, and nothing moves', bad.every((r) => r.status === 400) && points(a) === 500, bad.map((r) => r.status).join(','));
  const few = await hold('match-one', sPoor);
  check('more Send Power than the member has: refused, in words', few.status >= 400 && few.j.error === 'not_enough' && /more Send Power than you have/.test(few.j.error_description) && points(poor) === 5, few.text);

  /* 3. a match */
  const h1 = await hold('match-one', sa), h1b = await hold('match-one', sa);
  check('locking in takes it out of their Send Power, once however often it is asked', h1.status === 200 && h1b.status === 200 && points(a) === 400 && h1.j.players[0].balance === 400, points(a));
  const diff = await hold('match-one', sb, 200), other = await hold('match-one', sb, 100, 'racing');
  check('everyone in a match puts in the same, in the same game', diff.status === 400 && other.status === 400 && points(b) === 500, diff.status + ' ' + other.status);
  const before = await play(good, { op: 'settle', match: 'match-one', winners: [sb] });
  check('a winner who is not in the match: refused', before.status === 400 && points(a) === 400, before.text);
  await hold('match-one', sb);
  const other2 = mkApp();
  const sa2 = letIn(a, other2, ['send.play']);
  const foreign = await play(other2, { op: 'settle', match: 'match-one', winners: [sa2] });
  check('another app cannot touch it', points(a) === 400 && points(b) === 400 && (!foreign.j.players || !foreign.j.players.length || foreign.status >= 400), foreign.text);
  const s1 = await play(good, { op: 'settle', match: 'match-one', winners: [sa] }), s1b = await play(good, { op: 'settle', match: 'match-one', winners: [sa] });
  check('whoever takes it gets everything put in, less 1%; asked again, nothing more', s1.status === 200 && s1b.j.already === true && points(a) === 598 && points(b) === 400, points(a) + ' ' + points(b));
  const me = s1.j.players.find((p) => p.sub === sa);
  check('  ...and the answer says each member\'s balance by their private id here', me && me.balance === 598 && me.back === 198 && s1.j.players.length === 2, s1.text);
  const late = await hold('match-one', sa);
  check('a match that is over takes nobody', late.status === 409 && points(a) === 598, late.text);
  const ev = db.prepare("SELECT kind, amount FROM points_events WHERE user_id = ? ORDER BY id").all(a.id);
  check('the moves are the Arcade\'s own kind, and add up', ev.every((e) => e.kind === 'arcade') && ev.reduce((n, e) => n + e.amount, 0) === 98, JSON.stringify(ev));
  const rows = db.prepare("SELECT game, stake, payout, params FROM arcade_plays WHERE user_id IN (?, ?) ORDER BY payout DESC").all(a.id, b.id);
  check('  ...with one row in each player\'s Arcade history', rows.length === 2 && rows.every((r) => r.game === 'sendygg' && r.stake === 100 && r.params === 'golf') && rows[0].payout === 198 && rows[1].payout === 0, JSON.stringify(rows));

  /* 4. a tie, one who leaves, one called off: everyone's own back */
  const t0 = all(a, b);
  await hold('match-two', sa, 50); await hold('match-two', sb, 50);
  check('in the match', all(a, b) === t0 - 100);
  await play(good, { op: 'settle', match: 'match-two', winners: [] });
  check('a tie: everyone\'s own back, whole', all(a, b) === t0 && points(a) === 598);
  await hold('match-three', sa, 50); await hold('match-three', sb, 50);
  await play(good, { op: 'settle', match: 'match-three', winners: [sa, sb] });
  check('everyone a winner: the same', points(a) === 598 && points(b) === 400);
  await hold('match-four', sa, 50);
  const bk = await play(good, { op: 'back', match: 'match-four', sub: sa }), bk2 = await play(good, { op: 'back', match: 'match-four', sub: sa });
  check('left before it began: their own back, once', bk.status === 200 && bk2.status === 200 && points(a) === 598);
  await hold('match-four', sa, 50); await hold('match-four', sb, 50);
  await play(good, { op: 'off', match: 'match-four' }); await play(good, { op: 'off', match: 'match-four' });
  check('back in, then called off: whole again, once', points(a) === 598 && points(b) === 400);

  /* 5. the member takes it back while a match is on: nothing more goes in, what is in still comes out */
  await hold('match-five', sa, 50); await hold('match-five', sb, 50);
  const rv = await fetch(BASE + '/api/oauth/grants/' + good.clientId, { method: 'DELETE', headers: { Cookie: a.cookie, Origin: BASE, 'Content-Type': 'application/json', 'X-Forwarded-For': nextIp() } });
  const after = await hold('match-six', sa, 50);
  check('revoked in Settings: not_allowed', rv.status === 200 && after.status === 403 && after.text === no[0].text, rv.status + ' ' + after.text);
  await play(good, { op: 'settle', match: 'match-five', winners: [sa] });
  check('  ...and the match under way still finishes', points(a) === 647 && points(b) === 350, points(a) + ' ' + points(b));

  /* 6. never finished: the sweep (on this suite's own copy of the module, over the same database, with a later clock) */
  await hold('match-sev', sb, 50);
  const later = AP.createAppPlays({ db, now: () => Date.now() + AP.KEEP_MS + 1000 });
  later.sweep(); later.sweep();
  check('a match nobody finished in six hours sends everyone\'s own back, once', points(b) === 350, points(b));
  check('no Send Power was made: what is there now is what there was, less the 1%', all(a, b) === 1000 - 2 - 1, all(a, b));

  /* 6b. the app says who played: one who left (and whose leaving never reached here) is out with their own, whatever the result */
  const d = mkUser('__op_d__', { points: 500 }), sd = letIn(d, good, ['send.play']), sa3 = letIn(a, good, ['send.play']), k0 = [points(a), points(b)];
  for (const s of [sa3, sb, sd]) await hold('match-hgt', s, 50);
  const odd = await play(good, { op: 'settle', match: 'match-hgt', winners: [sd], players: [sa3, sb] }), odd2 = await play(good, { op: 'settle', match: 'match-hgt', winners: [sb], players: ['x'.repeat(43)] });
  check('a winner who is not one of the players, or a player nobody knows: refused, and nothing moves', odd.status === 400 && odd2.status === 400 && points(d) === 450, odd.text + odd2.text);
  const st8 = await play(good, { op: 'settle', match: 'match-hgt', winners: [sb], players: [sa3, sb] });
  check('who played is named: the one who left gets their own back, and the match is the players\' alone', st8.status === 200 && points(d) === 500 && points(a) === k0[0] - 50 && points(b) === k0[1] + 49, [points(a), points(b), points(d)].join());

  /* 7. the words */
  const DEV = readFileSync(path.join(ROOT, 'public', 'developers.html'), 'utf8'), PRIV = readFileSync(path.join(ROOT, 'public', 'privacy.html'), 'utf8');
  check('/developers documents POST /oauth/play and the privacy page says what an app you play in can and cannot do', /\/oauth\/play/.test(DEV) && /send\.play/.test(DEV) && /Apps you play in/.test(PRIV), '');
} catch (e) {
  check('the suite ran without throwing', false, e && e.stack);
} finally {
  for (const id of made) { try { for (const t of ['app_plays', 'arcade_plays', 'points_events']) db.prepare('DELETE FROM ' + t + ' WHERE user_id = ?').run(id); db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {} }
  for (const c of apps) { for (const t of ['oauth_clients', 'oauth_subjects', 'oauth_consents', 'app_plays']) { try { db.prepare('DELETE FROM ' + t + ' WHERE client_id = ?').run(c); } catch {} } }
  db.close();
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
