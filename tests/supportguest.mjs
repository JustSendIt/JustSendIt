/* ===== The help desk for visitors with no account (owner, 2026-12-02: "Provide a simple link to provide feedback on the support page,
   allow non users to make a post on the support page once per hour. If they post the same thing over and over again put them on read
   only mode.") =====
   1. The server: a visitor who answered the 18+ question asks one question an hour, counted for the browser and for its address; the
      question is filed under the site's own account and shows the visitor's guest name, on the help desk only; asking the same thing
      again is refused with a warning, and again after that puts the browser (and its address) on read-only; a member uses the normal
      box; an upvote or a reaction on a guest's question pays and notifies no one; the addresses are cleared after two days.
   2. The page: a "Send feedback" link, the guest's box and its script, and a guest's question drawn without a profile link. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH, SERVER_JS } from './_paths.mjs';

const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8');
const read = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000'); db.exec('PRAGMA foreign_keys = ON');
const NET = '10.83.' + (1 + (process.pid % 200)) + '.';
const call = async (body, cookie, ip) => { const r = await fetch(BASE + '/api/support/guest', body ? { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: cookie, 'X-Forwarded-For': ip }, body: JSON.stringify(body) } : { headers: { Cookie: cookie, 'X-Forwarded-For': ip } });
  return [r.status, await r.json().catch(() => ({})), r.headers.get('set-cookie') || '']; };
const tokOf = (sc) => (/jsi_guest=([0-9a-f]{64})/.exec(sc) || [])[1];
const hash = (t) => createHash('sha256').update(t).digest('hex');
const guests = [], made = [];

try {
  const q1 = 'How do I link my wallet? ' + randomBytes(3).toString('hex');
  const noAge = await call({ text: q1 }, 'x=1', NET + '1');
  const [s1, j1, c1] = await call({ text: q1 }, 'jsi_age=18', NET + '1');
  const tok = tokOf(c1), gk = tok ? hash(tok) : '', jar = 'jsi_age=18; jsi_guest=' + tok;
  if (gk) guests.push(gk);
  const row = j1.post ? db.prepare('SELECT p.*, u.system FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?').get(j1.post.id) : null;
  check('a visitor with no account asks a question (after the 18+ question): it goes up on the help desk under their guest name, filed under the site\'s own account, with their browser and a blind index of their address',
    noAge[0] === 403 && s1 === 200 && j1.post.guest === true && /^Guest \d{4}$/.test(j1.post.username) && j1.post.avatar === '👤' && row && row.system === 1 && row.board === 'support' && row.guest === gk && row.guest_name === j1.post.username && row.guest_ip && row.text === q1,
    JSON.stringify([noAge[0], s1, j1.error, row && { system: row.system, board: row.board, guest: !!row.guest }]));
  const feed = await (await fetch(BASE + '/api/posts?board=support&sort=new')).json(), wall = await (await fetch(BASE + '/api/posts?sort=new')).json();
  check('  ...it is in the help desk\'s feed as a guest\'s question, never on the Send Wall', feed.posts.some((p) => p.id === j1.post.id && p.guest && p.username === j1.post.username) && !wall.posts.some((p) => p.id === j1.post.id));
  const [s2, j2] = await call({ text: 'Something else ' + randomBytes(2).toString('hex') }, jar, NET + '1');
  const [s3, j3, c3] = await call({ text: 'From a new browser ' + randomBytes(2).toString('hex') }, 'jsi_age=18', NET + '1');
  const st = (await call(null, jar, NET + '1'))[1];
  check('one question an hour: a second one from the browser, or from a new browser on the same address, waits for the hour (and says when)',
    s2 === 429 && Math.abs(j2.until - (row.created_at + 3600e3)) < 5 && /ask again in (59|60) min/.test(j2.error) && s3 === 429 && !tokOf(c3) && st.nextAt === j2.until && st.readOnlyUntil === null, JSON.stringify([s2, j2, s3]));
  const [s4, j4] = await call({ text: '  how do I LINK my wallet ' + q1.split(' ').pop() + '!!' }, jar, NET + '1');
  check('asking the same thing again (case, spacing and punctuation aside) is refused with a warning, before the hour is even counted', s4 === 409 && j4.repeat && /read-only/.test(j4.error), JSON.stringify([s4, j4]));
  const [s5, j5] = await call({ text: q1 }, jar, NET + '1');
  const ro = (await call(null, jar, NET + '1'))[1], fresh = await call({ text: 'New browser, same address ' + randomBytes(2).toString('hex') }, 'jsi_age=18', NET + '1');
  const later = await call({ text: 'A different question ' + randomBytes(2).toString('hex') }, jar, NET + '9');
  check('  ...and asking it again after that puts the browser on read-only for 7 days, and its address for 2: nothing more goes up from either',
    s5 === 403 && j5.readOnly && Math.abs(j5.until - Date.now() - 7 * 864e5) < 6e4 && Math.abs(ro.readOnlyUntil - j5.until) < 5 && fresh[0] === 403 && fresh[1].readOnly && later[0] === 403 && later[1].readOnly
    && db.prepare("SELECT COUNT(*) n FROM posts WHERE guest = ?").get(gk).n === 1, JSON.stringify([s5, j5, fresh[0], later[0]]));
  // a member: the normal box; an upvote or reaction on a guest's question pays and tells no one
  const name = '__sg' + randomBytes(3).toString('hex'), t = Date.now(), sid = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO users (username, created_at, points, tos_at, tos_version, holder_verified_at) VALUES (?, ?, 0, ?, ?, ?)').run(name, t, t, '2026-11-24', t);
  const uid = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id; made.push(uid);
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?, ?, ?, ?, 1)').run(hash(sid), uid, t, t + 864e5);
  const mjar = 'jsi_age=18; sid=' + sid, H = { 'Content-Type': 'application/json', Origin: BASE, Cookie: mjar, 'X-Forwarded-For': NET + '20' };
  const asMember = await call({ text: 'member question' }, mjar, NET + '20');
  const sys = db.prepare('SELECT id FROM users WHERE system = 1').get().id, before = db.prepare('SELECT COUNT(*) n FROM points_events WHERE user_id = ?').get(sys).n, nBefore = db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ?').get(sys).n;
  const v = await fetch(BASE + '/api/posts/' + j1.post.id + '/vote', { method: 'POST', headers: H, body: JSON.stringify({ dir: 'up' }) });
  const rx = await fetch(BASE + '/api/posts/' + j1.post.id + '/react', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'fire' }) });
  check('a member asks with the normal box (the guest one refuses them); upvoting or reacting to a guest\'s question pays and notifies no one',
    asMember[0] === 400 && v.status === 200 && rx.status === 200 && db.prepare('SELECT COUNT(*) n FROM points_events WHERE user_id = ?').get(sys).n === before && db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ?').get(sys).n === nBefore,
    JSON.stringify([asMember[0], v.status, rx.status]));
  check('the addresses go after two days (and never into a backup); a browser\'s read-only row goes 30 days after it ends',
    /UPDATE posts SET guest_ip = NULL WHERE guest_ip IS NOT NULL AND created_at < \?'\)\.run\(t - 2 \* DAY_MS\)/.test(SRC) && /DELETE FROM support_guests WHERE \(key LIKE 'ip:%' AND updated_at < \?\) OR \(\(ro_until IS NULL OR ro_until < \?\) AND updated_at < \?\)/.test(SRC)
    && /'UPDATE posts SET guest_ip = NULL', "DELETE FROM support_guests WHERE key LIKE 'ip:%'"/.test(SRC));
} catch (e) { check('the server checks ran to the end', false, e && e.stack); }

try {
  const S = read('support.html'), G = read('supportguest.js'), W = read('wall.js'), U = read('upage.js');
  check('the page: a "Send feedback" link at #feedback that starts a post with "Feedback: ", and the guest\'s box (one question an hour, read-only for repeats) with its script',
    /<p class="sup-feedback" id="feedback">[\s\S]*?<a href="#composer-card" id="feedback-link" data-tip="[^"]{8,}">Send feedback<\/a>/.test(S) && /id="guest-text" maxlength="500"/.test(S) && /id="guest-btn">Ask as a guest/.test(S)
    && /<script src="supportguest\.js"><\/script>/.test(S) && /href="support\.css"/.test(S) && /'Feedback: ' \+ area\.value/.test(G) && /\/api\/support\/guest/.test(G) && /post:created/.test(G));
  const branch = "const ava = p.guest ? '<span class=\"post-avatar\" aria-hidden=\"true\">' + esc(p.avatar) + '</span>'";
  check('  ...and a guest\'s question is drawn with its name and a "guest" mark, no profile link (wall.js and upage.js alike)', W.includes(branch) && U.includes(branch) && /<span class="post-guest" data-tip="[^"]{8,}">guest<\/span>/.test(W));
} catch (e) { check('the page checks ran', false, e && e.message); }

// what this suite made: the guests' questions (and their votes, reactions), the read-only rows for its browsers and addresses, the member
for (const gk of guests) try { db.prepare('DELETE FROM posts WHERE guest = ?').run(gk); db.prepare('DELETE FROM support_guests WHERE key = ?').run('g:' + gk); } catch {}
try { db.prepare("DELETE FROM support_guests WHERE key LIKE 'ip:%'").run(); } catch {}
for (const id of made) try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
