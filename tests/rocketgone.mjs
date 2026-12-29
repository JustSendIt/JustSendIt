/* Rocket Run is gone from the server too (2026-12-29). The game left the site on 2026-11-29, but its routes still answered
   a direct call, and a cash-out still paid a 24-hour Send Power boost. Drives the real server: every one of its routes
   answers 410 for a member and for a guest, a flight left open cannot be cashed out, nothing is written, and the Arcade's
   own routes are untouched. The words in the terms and the privacy page that describe what the game kept are checked
   here too (they were checked by the two suites this one replaces). Throwaway rows only, removed at the end. */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { ROOT, DB_PATH, SERVER_JS } from './_paths.mjs';

const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8');
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const made = [];
// the server's own day key (server.js ymd(): UTC, month and day not zero-padded)
const ymd = () => { const d = new Date(); return d.getUTCFullYear() + '-' + (d.getUTCMonth() + 1) + '-' + d.getUTCDate(); };
function mkUser() {
  const name = '__rg_' + randomBytes(3).toString('hex');
  db.prepare('INSERT INTO users (username, created_at, avatar, holder_verified_at, holder_state) VALUES (?,?,?,?,?)').run(name, Date.now(), '🧪', Date.now(), 'ok');
  const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
  made.push(id);
  const raw = 'tok_' + name + '_' + randomBytes(8).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(raw).digest('hex'), id, Date.now(), Date.now() + 864e5);
  return { id, sid: raw };
}
const call = async (cookie, method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: BASE }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, j, t, setCookie: r.headers.get('set-cookie') || '' };
};
const ROUTES = [
  ['GET', '/api/arcade/state'], ['POST', '/api/arcade/start'], ['GET', '/api/arcade/watch?roundId=1'], ['POST', '/api/arcade/cashout'],
  ['GET', '/api/arcade/board'], ['POST', '/api/arcade/board'], ['GET', '/api/arcade/guest'], ['POST', '/api/arcade/guest/start'],
  ['GET', '/api/arcade/guest/watch?roundId=1'], ['POST', '/api/arcade/guest/cashout'], ['POST', '/api/arcade/guest/name'], ['POST', '/api/arcade/guest/claim'],
];

try {
  const u = mkUser(), member = 'sid=' + u.sid + '; jsi_age=18', guest = 'jsi_age=18';
  // a flight left open from before, a moment after take-off: on the old server this cash-out paid a boost
  const roundId = Number(db.prepare('INSERT INTO arcade_rounds (user_id, day, started_at, crash_x) VALUES (?,?,?,?)').run(u.id, ymd(), Date.now() - 8000, 40).lastInsertRowid);
  const guestsBefore = db.prepare('SELECT COUNT(*) n FROM arcade_guest_rounds').get().n, roundsBefore = db.prepare('SELECT COUNT(*) n FROM arcade_rounds').get().n;

  const asMember = [], asGuest = [];
  for (const [m, p] of ROUTES) {
    asMember.push((await call(member, m, p, m === 'POST' ? { roundId, on: true, name: 'rider_' + randomBytes(2).toString('hex') } : undefined)));
    asGuest.push((await call(guest, m, p, m === 'POST' ? { roundId, name: 'rider_' + randomBytes(2).toString('hex') } : undefined)));
  }
  check('every Rocket Run route answers 410 for a signed-in member, and says the game has left', asMember.every((r) => r.status === 410 && /Rocket Run has left the Arcade/.test(r.t)), asMember.map((r) => r.status).join(','));
  check('  ...and for a guest, who is given no guest cookie for asking', asGuest.every((r) => r.status === 410 && !/jsi_guest/.test(r.setCookie)), asGuest.map((r) => r.status).join(','));
  const after = db.prepare('SELECT arcade_boost, arcade_boost_until FROM users WHERE id = ?').get(u.id), round = db.prepare('SELECT ended_at, cashed_x, boost FROM arcade_rounds WHERE id = ?').get(roundId);
  check('a flight left open cannot be cashed out: no Send Power boost is paid and the round is not touched', after.arcade_boost === 0 && after.arcade_boost_until === 0 && round.ended_at === null && round.cashed_x === null && round.boost === null, JSON.stringify({ after, round }));
  check('  ...no flight is started or recorded, for a member or a guest, and nobody is notified',
    db.prepare('SELECT COUNT(*) n FROM arcade_rounds').get().n === roundsBefore && db.prepare('SELECT COUNT(*) n FROM arcade_guest_rounds').get().n === guestsBefore
    && db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ?').get(u.id).n === 0);
  const me = await call(member, 'GET', '/api/me');
  check('  ...and the member\'s multiplier stack shows no Rocket Run boost', me.status === 200 && me.j && me.j.user && (!me.j.user.arcade || me.j.user.arcade.boost === 1), me.t.slice(0, 200));
  const cfg = await call(member, 'GET', '/api/arcade/config'), hist = await call(member, 'GET', '/api/arcade/history');
  check('the Arcade\'s own routes are untouched (config and history still answer)', cfg.status === 200 && cfg.j && cfg.j.unit === 'Send Power' && hist.status === 200 && Array.isArray(hist.j.plays), cfg.status + ' ' + hist.status);
  check('the server holds no Rocket Run route any more: one answer for whatever is left under /api/arcade/',
    !/p === '\/api\/arcade\/(state|start|watch|cashout|board|guest)/.test(SRC) && /if \(p\.startsWith\('\/api\/arcade\/'\)\) return bad\(res, 'Rocket Run has left the Arcade', 410\);/.test(SRC)
    && !/UPDATE users SET arcade_boost=/.test(SRC));

  // what the game kept is still kept the way the pages say (carried over from the suites this one replaces)
  const KEYS = readFileSync(path.join(ROOT, 'lib', 'keys.js'), 'utf8'), PRIV = readFileSync(path.join(ROOT, 'public', 'privacy.html'), 'utf8'), TERMS = readFileSync(path.join(ROOT, 'public', 'terms.html'), 'utf8');
  check('the IP indexes of old guest flights are dropped after two days, an unclaimed guest flight after 30, and key rotation carries both indexes', /UPDATE arcade_guest_rounds SET ip = NULL, net = NULL WHERE \(ip IS NOT NULL OR net IS NOT NULL\) AND started_at < \?'\)\.run\(t - 2 \* DAY_MS\)/.test(SRC) && /DELETE FROM arcade_guest_rounds WHERE user_id IS NULL AND started_at < \?'\)\.run\(t - GUEST_KEEP_MS\)/.test(SRC) && /\{ t: 'arcade_guest_rounds', c: 'ip' \}, \{ t: 'arcade_guest_rounds', c: 'net' \}/.test(KEYS));
  check('the privacy page lists the guest cookie and what a guest flight kept, and for how long', /<code>jsi_guest<\/code>/.test(PRIV) && /loses its IP hash after two days and is deleted after 30 days/.test(PRIV));
  check('the terms cover the Arcade as it is since 2026-11-29 (played with Send Power, Send Poker, free play, beta), in scope and with no legal claim',
    /Send Power, the Arcade and its games \(Send Poker among them\), Frens, Messages and Rockets/.test(TERMS) && /<h3>31\. The Arcade is played with Send Power, which has no monetary value<\/h3>/.test(TERMS)
    && /<h3>45\. Send Power and the Arcade create no legal claim<\/h3>/.test(TERMS) && /Version 2026-12-22 ·/.test(TERMS) && /const TOS_VERSION = '2026-12-22';/.test(SRC));
  check('  ...and say what the games do: what comes back can be more, less or nothing; 1% stays with the Arcade; poker passes Send Power between players; free play; nothing of monetary value in or out; Rocket Run and Just Spin It retired',
    /more than you put in, less, or nothing/.test(TERMS) && /One per cent of every play stays with the Arcade/.test(TERMS) && /passes between players as the result of play \(section 31\)/.test(TERMS)
    && /a stack of 1,000 that exists only for play/.test(TERMS) && /Nothing of monetary value goes in, and nothing of monetary value comes out\./.test(TERMS) && /were retired on 29 November 2026/.test(TERMS));
} catch (e) {
  console.error('ERROR', e && e.stack);
  check('the suite ran to the end', false, e && e.message);
} finally {
  for (const id of made) { try { db.prepare('DELETE FROM arcade_rounds WHERE user_id = ?').run(id); db.prepare('DELETE FROM notifications WHERE user_id = ?').run(id); db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {} }
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
