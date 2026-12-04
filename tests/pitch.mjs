/* ===== The pitch deck, the admin's alone (owner, 2026-12-04: "make the pitch deck page only visible to the Send Admin account for
   right now") =====
   /pitch and /pitch/<file> are served from DATA_DIR/pitch to the admin account only: a visitor and a member get the same 404 as
   a page that does not exist, for any spelling; a name outside the one flat folder cannot be reached; nothing is kept by the
   edge; and the deck is in no file of this (public) repository. */
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import path from 'node:path';
import { ROOT, DB_PATH, DATA_DIR, SERVER_JS } from './_paths.mjs';

const PORT = process.argv[2];
const SRC = readFileSync(SERVER_JS, 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const made = [];
function mkUser(name, id) {
  db.prepare('DELETE FROM users WHERE username = ?').run(name);
  if (id) db.prepare('INSERT INTO users (id, username, created_at, avatar, auto_named) VALUES (?,?,?,?,0)').run(id, name, Date.now(), '🧪');
  else db.prepare('INSERT INTO users (username, created_at, avatar, auto_named) VALUES (?,?,?,0)').run(name, Date.now(), '🧪');
  const uid = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id; made.push(uid);
  const raw = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(raw).digest('hex'), uid, Date.now(), Date.now() + 864e5);
  return 'sid=' + raw + '; jsi_age=18';
}
const get = (p, cookie, method) => new Promise((resolve) => {
  const r = http.request({ host: 'localhost', port: PORT, method: method || 'GET', path: p, headers: cookie ? { Cookie: cookie } : {} }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, text: b, h: res.headers })); });
  r.on('error', () => resolve({ status: 0, text: '', h: {} })); r.end();
});

const DIR = path.join(DATA_DIR, 'pitch'), had = existsSync(DIR), MARK = 'PITCH-' + randomBytes(4).toString('hex');
try {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(path.join(DIR, 'deck.html'), '<!doctype html><title>Pitch</title><p>' + MARK + '</p>');
  writeFileSync(path.join(DIR, 'deck.css'), '.x{color:red}/*' + MARK + '*/');
  writeFileSync(path.join(DATA_DIR, 'pitch-secret.txt'), MARK);
  const admin = mkUser('__pitch_admin__', 987654), member = mkUser('__pitch_member__');
  const leaks = [];
  for (const [who, ck] of [['visitor', null], ['member', member]]) {
    for (const u of ['/pitch', '/pitch/', '/PITCH', '/pitch.html', '/pitch/deck.css', '/Pitch/Deck.css']) {
      const r = await get(u, ck);
      if (r.status !== 404 || r.text.includes(MARK) || !/no-store/.test(r.h['cache-control'] || '')) leaks.push(who + ' ' + u + ' ' + r.status);
    }
  }
  check('the deck is the admin\'s alone: a visitor and a member get a 404 for every spelling of /pitch and its files, never kept by the edge', leaks.length === 0, leaks.join(' | '));
  const page = await get('/pitch', admin), css = await get('/pitch/deck.css', admin), post = await get('/pitch', admin, 'POST');
  check('  ...the admin gets the deck page and its files from the data folder, private and no-store; any other method is a 404', page.status === 200 && page.text.includes(MARK) && /private/.test(page.h['cache-control']) && /no-store/.test(page.h['cache-control'])
    && css.status === 200 && css.text.includes(MARK) && post.status === 404, JSON.stringify([page.status, css.status, post.status, page.h['cache-control']]));
  const out = [];
  for (const u of ['/pitch/../pitch-secret.txt', '/pitch/..%2fpitch-secret.txt', '/pitch/%2e%2e/app.db', '/pitch/sub/deck.css', '/pitch/.env', '/pitch/deck.css.map']) {
    const r = await get(u, admin);
    if (r.status === 200 || r.text.includes(MARK + '\n') || r.text === MARK) out.push(u + ' ' + r.status);
  }
  check('  ...and only the one flat folder can be named: no way out of it, even for the admin', out.length === 0, out.join(' | '));
  const pub = readdirSync(path.join(ROOT, 'public')).filter((f) => /^pitch/i.test(f));
  check('the deck is in no file of the public repository: nothing under public/ is named pitch, and the route reads DATA_DIR/pitch',
    pub.length === 0 && /path\.join\(DATA_DIR, 'pitch', \(pm\[1\] \|\| 'deck\.html'\)\.toLowerCase\(\)\)/.test(SRC) && /'admin', 'oauth', 'pitch'\]/.test(readFileSync(path.join(ROOT, 'lib', 'routes.js'), 'utf8')), pub.join(','));
} catch (e) { check('the suite ran to the end', false, e && e.stack); }

try { rmSync(path.join(DATA_DIR, 'pitch-secret.txt'), { force: true }); } catch {}
if (!had) { try { rmSync(DIR, { recursive: true, force: true }); } catch {} } else { for (const f of ['deck.html', 'deck.css']) try { rmSync(path.join(DIR, f), { force: true }); } catch {} }
for (const id of made) { try { db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {} }
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
