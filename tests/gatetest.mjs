/* The door, the invite tree, and the beta campaign. Throwaway accounts only; deleted in the finally
   block, and the seed code is restored so 12345 still works afterwards. */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DB_PATH, SERVER_JS } from './_paths.mjs';
import { sendNoOf } from './_sendno.mjs';
const SRC = readFileSync(SERVER_JS, 'utf8');

const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');   // the server writes meanwhile: wait a moment, never fail with "database is locked"
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const made = { users: [], codes: [] };

async function api(path, opts = {}) {
  const r = await fetch(BASE + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', Origin: BASE, ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    redirect: 'manual',
  });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, j, setCookie: r.headers.get('set-cookie'), location: r.headers.get('location') };
}
const passOf = (sc) => { const m = /jsi_pass=([^;]+)/.exec(sc || ''); return m ? 'jsi_pass=' + m[1] : ''; };

/* Fixtures here start PAST the participation gate (holder_verified_at set): this suite is testing
   something other than the gate, and a fixture that trips it would be testing the gate by accident.
   proofgate.mjs is the suite that tests the gate itself. */

function mkUser(name) {
  db.prepare('INSERT INTO users (username, created_at, avatar, holder_verified_at, holder_state) VALUES (?,?,?,?,?)').run(name, Date.now(), '🧪', Date.now(), 'ok');
  const id = db.prepare('SELECT id FROM users WHERE username=?').get(name).id;
  made.users.push(id);
  const raw = 'tok_' + name + '_' + Math.random().toString(16).slice(2);
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)')
    .run(createHash('sha256').update(raw).digest('hex'), id, Date.now(), Date.now() + 864e5);
  return { id, sid: 'sid=' + raw };
}

try {
  /* ═══ THE SITE IS OPEN. THE DOOR IS ON JOINING. ═══
     The gate used to redirect every signed-out visitor — and every crawler — to gate.html, which closed
     the landing page and made every canonical, sitemap entry and og: tag unreachable. Reading is now
     open to everyone; the invite is enforced at the three doors that create an account. */
  for (const open of ['/', '/about', '/wall', '/newpairs', '/market', '/arcade', '/tracker', '/terms', '/robots.txt', '/sitemap.xml', '/healthz']) {
    const r = await fetch(BASE + open, { redirect: 'manual' });
    check('open to anyone: ' + open, r.status === 200, r.status + (r.headers.get('location') ? ' -> ' + r.headers.get('location') : ''));
  }
  const home = await fetch(BASE + '/', { redirect: 'manual' });
  const homeHtml = await home.text();
  check('  ...and the landing page still carries its SEO', /rel="canonical"/.test(homeHtml) && /og:title/.test(homeHtml) && /application\/ld\+json/.test(homeHtml));
  const apiOpen = await api('/api/posts');
  check('reading the API needs no invite either', apiOpen.status === 200, apiOpen.status);
  const gateOld = await fetch(BASE + '/gate', { redirect: 'manual' });
  const gateHtml = await gateOld.text();
  check('the old gate page is now a noindex pointer at the real site', /noindex/.test(gateHtml) && /invite=1/.test(gateHtml), gateOld.status);

  // ═══ joining needs no invite either (open sign-up, owner 2026-11-24): the one question left is 18+ ═══
  const noCode = await api('/api/auth/register', { method: 'POST', body: { username: '__gt_nocode__', email: 'gtnc@example.com', password: 'password123' } });
  check('signing up with no invite is not refused for want of one — only the 18+ answer is asked for', noCode.status === 403 && noCode.j.code === 'need_age', noCode.status + ' ' + (noCode.j && noCode.j.code));
  check('  ...and the refusal says what to do', /18 or older/.test(noCode.j.error || ''), noCode.j && noCode.j.error);
  const openState = await api('/api/gate/state');
  check('  ...and the gate state says the door is open to everyone (access, no invite required)', openState.j.access === true && openState.j.inviteRequired === false, JSON.stringify([openState.j.access, openState.j.inviteRequired]));

  // ═══ redeem ═══
  const bad1 = await api('/api/gate/redeem', { method: 'POST', body: { code: 'NOPE' } });
  check('a wrong code is refused', bad1.status !== 200 && /not one of ours/i.test(bad1.j.error || ''), bad1.j && bad1.j.error);
  const red = await api('/api/gate/redeem', { method: 'POST', body: { code: '12345' } });
  check('the seed code works', red.status === 200 && red.j.ok, red.status + ' ' + JSON.stringify(red.j));
  const pass = passOf(red.setCookie);
  check('  ...and sets a pass cookie', /^jsi_pass=/.test(pass));
  check('  ...HttpOnly', /HttpOnly/i.test(red.setCookie || ''));

  const halfWay = await api('/api/auth/register', { method: 'POST', cookie: pass, body: { username: '__gt_notos__', email: 'gtnt@example.com', password: 'password123' } });
  check('a member\'s code asks no terms step of its own: the only question left is 18+ (open sign-up)', halfWay.status === 403 && halfWay.j.code === 'need_age', halfWay.status + ' ' + (halfWay.j && halfWay.j.code));

  const acc = await api('/api/gate/accept', { method: 'POST', cookie: pass, body: {} });
  check('accepting the terms opens the door', acc.status === 200 && acc.j.access);
  // the 18+ question is asked before the site opens (agegate.js); a sign-up that never answered it is refused
  const noAge = await api('/api/auth/register', { method: 'POST', cookie: pass, body: { username: '__gt_noage__', email: 'gtna@example.com', password: 'password123' } });
  check('a code and the terms are NOT enough without the 18+ answer', noAge.status === 403 && noAge.j.code === 'need_age', noAge.status + ' ' + (noAge.j && noAge.j.code));
  check('  ...and the refusal says what to do', /18 or older/.test(noAge.j.error || ''), noAge.j && noAge.j.error);
  // through the gate state, which reads the same ageOk() — a sign-up here would spend one of the ten an
  // hour this address gets, and the whole run shares that budget (sybiltest needs its four)
  const wrongAge = await api('/api/gate/state', { cookie: pass + '; jsi_age=1' });
  check('  ...a cookie that does not say 18 does not count', wrongAge.status === 200 && wrongAge.j.ageConfirmed === false, JSON.stringify(wrongAge.j && wrongAge.j.ageConfirmed));
  const passAge = pass + '; jsi_age=18';
  const maxNoBefore = db.prepare('SELECT COALESCE(MAX(send_no), 0) m FROM users').get().m;
  const joined = await api('/api/auth/register', { method: 'POST', cookie: passAge, body: { username: '__gt_joined__', email: 'gtj@example.com', password: 'password123' } });
  check('  ...and with it the account can now be made', joined.status === 200 && joined.j.ok, joined.status + ' ' + (joined.j && joined.j.error || ''));
  if (joined.j && joined.j.username) {
    const r = db.prepare('SELECT id, age_at, send_no FROM users WHERE username=?').get(joined.j.username);
    if (r) made.users.push(r.id);
    check('  ...and the account records WHEN it confirmed its age', !!(r && r.age_at && Math.abs(r.age_at - Date.now()) < 60000), r && r.age_at);
    // the server's own path: the Send ID is set the moment the account is made, the next in line
    check('  ...and is given the next Send ID the moment it is made (the server\'s own path, not a test helper)', !!(r && r.send_no === maxNoBefore + 1), r && r.send_no + ' vs ' + (maxNoBefore + 1));
    const sidM = /sid=([^;]+)/.exec(joined.setCookie || '');
    const tk = sidM ? await api('/api/gate/invites', { cookie: 'sid=' + sidM[1] }) : null;
    check('  ...and its ticket prints that number', !!(tk && tk.j && tk.j.ticket && tk.j.ticket.sendId === maxNoBefore + 1 && tk.j.ticket.number === maxNoBefore + 1), tk && JSON.stringify(tk.j && tk.j.ticket && [tk.j.ticket.sendId, tk.j.ticket.number]));
  }
  // a code is no longer needed, so a second sign-up on it is just a sign-up — what matters is that it credits ONE account (no extra
  // account is made here: the run shares one address's sign-up budget)
  const credited = joined.j && joined.j.username ? db.prepare("SELECT u.username FROM invite_codes c JOIN users u ON u.id = c.user_id WHERE c.code = '12345'").get() : null;
  check('  ...and the code is credited to the account it was entered for, once', !!credited && credited.username === joined.j.username, credited && credited.username);

  const reuse = await api('/api/gate/redeem', { method: 'POST', body: { code: '12345' } });
  check('a used code cannot be used again', reuse.status !== 200 && /already been used/i.test(reuse.j.error || ''), reuse.j && reuse.j.error);

  // ═══ one code becomes ten ═══
  const u = mkUser('__gt_holder__');
  const inv = await api('/api/gate/invites', { cookie: u.sid });
  check('a signed-in account is given its own codes', inv.status === 200 && inv.j.ticket, inv.status);
  const t = inv.j.ticket;
  for (const c of t.codes) made.codes.push(c.code);
  check('  ...exactly ten of them', t.codes.length === 10, t.codes.length);
  check('  ...all unused', t.codesLeft === 10, t.codesLeft);
  const uNo = sendNoOf(db, u.id);
  check('  ...the ticket carries their number in line: the Send ID, not the row id', t.number === uNo && uNo > 0 && t.number !== undefined, t.number + ' vs Send ID ' + uNo + ' (row ' + u.id + ')');
  check('  ...and their name', t.username === '__gt_holder__');
  /* Send IDs are a member's place in line — 1, 2, 3 … in the order accounts were made, never the database row id (which
     counts the site's own account, every row a test or a deleted account took, and the gaps). Assigned when the
     account is made, backfilled once at boot in order of joining, never reassigned. */
  const sysNo = db.prepare('SELECT send_no FROM users WHERE system = 1').get();
  check('the site\'s own account has no Send ID', !sysNo || sysNo.send_no == null, JSON.stringify(sysNo));
  const sA = mkUser('__gt_seq_a__');
  const nA = sendNoOf(db, sA.id);
  const gap = mkUser('__gt_gap__'); db.prepare('DELETE FROM users WHERE id = ?').run(gap.id); made.users.splice(made.users.indexOf(gap.id), 1);   // a row id spent and gone: the row ids now skip one
  const sB = mkUser('__gt_seq_b__');
  const nB = sendNoOf(db, sB.id);
  check('Send IDs are handed out in sequence, one apart, whatever the row ids do', nA > 0 && nB === nA + 1 && sB.id > sA.id + 1, nA + ' then ' + nB + ' (rows ' + sA.id + ', ' + sB.id + ')');
  const tB = await api('/api/gate/invites', { cookie: sB.sid });
  check('  ...and the ticket prints that number', tB.status === 200 && tB.j.ticket && tB.j.ticket.sendId === nB && tB.j.ticket.number === nB, JSON.stringify(tB.j && tB.j.ticket && [tB.j.ticket.sendId, tB.j.ticket.number]));
  check('  ...the code: assigned the moment an account is made, backfilled at boot in order of joining, unique', /const id = Number\(r\.lastInsertRowid\);\s*\n\s*assignSendNo\(id\);/.test(SRC) && /SELECT id FROM users WHERE send_no IS NULL AND system = 0 ORDER BY created_at, id/.test(SRC) && /CREATE UNIQUE INDEX IF NOT EXISTS users_send_no ON users\(send_no\)/.test(SRC) && /assignSendNos\(\);/.test(SRC));
  check('  ...and the ticket page and card are found by the Send ID, which is what they print', /FROM users WHERE send_no = \? AND system = 0'\)\.get\(Number\(tc\[1\]\)\)/.test(SRC) && /FROM users WHERE send_no = \? AND system = 0'\)\.get\(Number\(tp\[1\]\)\)/.test(SRC) && /sendId: u\.send_no, joinedAt: u\.created_at/.test(SRC) && /const url = SITE_ORIGIN \+ '\/t\/' \+ sendNoOf\(me\);/.test(SRC));
  // either side of it: open until the deadline, closed after (this asserted "still ahead" and failed the day it passed)
  check('  ...with the Gold OG deadline for the rocket, open until it and closed after', typeof t.goldEndsAt === 'number' && t.goldOpen === (Date.now() <= t.goldEndsAt), t.goldEndsAt && new Date(t.goldEndsAt).toISOString().slice(0, 10) + ' open=' + t.goldOpen);
  const again = await api('/api/gate/invites', { cookie: u.sid });
  check('  ...asking twice does not mint more', again.j.ticket.codes.length === 10, again.j.ticket.codes.length);

  // a handed-out code admits someone else
  const child = await api('/api/gate/redeem', { method: 'POST', body: { code: t.codes[0].code } });
  check("a holder's code admits the next person", child.status === 200 && child.j.ok, child.status);
  const childPass = passOf(child.setCookie);
  await api('/api/gate/accept', { method: 'POST', cookie: childPass, body: {} });
  const childIn = await api('/', { cookie: childPass });
  check('  ...who then gets in', childIn.status === 200, childIn.status);
  const after = await api('/api/gate/invites', { cookie: u.sid });
  check('  ...and it shows as used on the inviter\'s ticket', after.j.ticket.codesLeft === 9, after.j.ticket.codesLeft);
  const usedRow = (after.j.ticket.codes || []).find(c => c.used);
  check('  ...a spent code has NO characters to copy', !!usedRow && usedRow.code === undefined && typeof usedRow.hint === 'string', JSON.stringify(usedRow));
  check('  ...and the ticket carries the Send ID under that name', after.j.ticket.sendId === uNo, after.j.ticket.sendId + ' vs ' + uNo);

  // ═══ the beta campaign ═══
  const beta = await api('/api/beta', { cookie: pass });
  check('the beta campaign is published', beta.status === 200 && beta.j.endsAt, beta.status);
  const silver = new Date(beta.j.endsAt).toISOString().slice(0, 10);
  // the beta's end is its own anchor now (BETA_END_MS); Gold closes with it and Silver 90 days after
  check('  ...ending on the published beta date (2026-11-17)', silver === '2026-11-17', silver);
  check('  ...90 days after the first coin launched', Math.round((beta.j.endsAt - 1787157963000) / 864e5) === 90, Math.round((beta.j.endsAt - 1787157963000) / 864e5) + ' days');
  check('  ...top 10, badge worth 2x', beta.j.topN === 10 && beta.j.badgeMult === 2);
  check('  ...and Gold OG closes with it: the rocket\'s deadline is the beta\'s end', t.goldEndsAt === beta.j.endsAt, t.goldEndsAt + ' vs ' + beta.j.endsAt);
  /* Either side of the end. Before it the beta is open and unsettled; after it, over AND settled — a server that comes up
     after the end settles at once, and one that was up through it on its next tick, so a test server is never "over but
     not settled". This asserted "not settled yet" until 2026-11-17 and failed from then on. */
  const isOver = Date.now() >= beta.j.endsAt;
  const settleRow = db.prepare('SELECT at FROM beta_settle WHERE id = 1').get();
  check(isOver ? '  ...over, and settled (the end has passed), with the settle recorded once in its own row' : '  ...open, and not settled yet (the end is still ahead)',
    beta.j.over === isOver && beta.j.settled === isOver && !!settleRow === isOver, JSON.stringify({ over: beta.j.over, settled: beta.j.settled, row: settleRow || null }));
  check('  ...the code: the settle runs as the server comes up as well as on the tick, and "once, ever" is that row — not members who may not exist yet',
    /\ntry \{ settleBeta\(\); \} catch \{\}\nassignSendNos\(\);/.test(SRC) && /if \(betaSettling \|\| !betaOver\(\) \|\| betaSettledAt\(\) != null\) return false;/.test(SRC)
    && /db\.prepare\('INSERT INTO beta_settle \(id, at, members\) VALUES \(1, \?, \?\)'\)\.run\(t, members\);\s*\n\s*db\.exec\('COMMIT'\);/.test(SRC) && /const settled = betaSettledAt\(\) != null;/.test(SRC));

  // the badge's boost joins the additive stack
  db.prepare('UPDATE users SET points = 5000 WHERE id = ?').run(u.id);
  const noBadge = await api('/api/me', { cookie: u.sid });
  const before = noBadge.j.user.boost;
  db.prepare('UPDATE users SET beta_rank = 3 WHERE id = ?').run(u.id);
  const withBadge = await api('/api/me', { cookie: u.sid });
  const b2 = withBadge.j.user.boost;
  check('a beta badge shows in the boost breakdown', b2 && b2.beta === 2, JSON.stringify(b2));
  check('  ...and adds exactly +1 to the stack (it adds, never multiplies)',
    Math.abs((b2.total - before.total) - 1) < 0.001, before.total + ' -> ' + b2.total);
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
} finally {
  for (const id of made.users) {
    for (const t of ['sessions', 'points_events', 'notifications', 'posts', 'calls', 'identities']) { try { db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(id); } catch {} }
    try { db.prepare('DELETE FROM invite_codes WHERE owner_id=? OR user_id=?').run(id, id); } catch {}
    try { db.prepare('DELETE FROM users WHERE id=?').run(id); } catch {}
  }
  /* Restore the seed. The user-cleanup loop above deletes codes by owner_id OR user_id, and redeeming
     the seed binds it to the throwaway account that used it — so deleting that account took the seed row
     with it, and the test left the site with no way in until the next restart re-seeded it. Re-insert
     first, then clear its usage: a test must put the DB back exactly as it found it. */
  try { db.prepare('INSERT OR IGNORE INTO invite_codes (code, owner_id, created_at) VALUES (?,NULL,?)').run('12345', Date.now()); } catch {}
  try { db.prepare("UPDATE invite_codes SET used_at=NULL, pass=NULL, user_id=NULL, tos_at=NULL, tos_version=NULL WHERE code='12345'").run(); } catch {}
  const left = db.prepare("SELECT COUNT(*) n FROM users WHERE username LIKE '\\_\\_gt\\_%' ESCAPE '\\'").get().n;
  const codes = db.prepare('SELECT COUNT(*) n FROM invite_codes').get().n;
  const seed = db.prepare("SELECT used_at FROM invite_codes WHERE code='12345'").get();
  console.log('\ncleanup — users left:', left, '| codes in table:', codes, '| seed 12345 usable again:', seed && seed.used_at == null);
  db.close();
}
let pass2 = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass2++; }
console.log(`\n${pass2}/${results.length} passed`);
