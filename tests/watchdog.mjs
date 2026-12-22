/* ===== The site watchdog (owner, 2026-12-03: "Build the watchdog and fix automatically no need for the alert", then "instead
   put all that info logs in the admin section") =====
   1. scripts/watchdog.sh, run against a stand-in server in a throwaway folder, with a stand-in for the restart (it never touches
      the real service): a good check writes the state and logs nothing; failed checks (an error answer, no answer) are logged;
      the third in a row restarts; while the site stays down the next restart waits; an answer again logs the recovery; a
      server that is not loaded in launchd is left alone; the log keeps its last 1,000 lines once it passes 2,000.
   2. GET /api/admin/watchdog and adminwatch.js are the admin's alone; the admin gets the state and the events newest first,
      with what the last 7 days add up to.
   3. The admin page: the section, hidden until the admin is known, its script after auth.js, every button described. */
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { ROOT, DB_PATH, DATA_DIR, SERVER_JS } from './_paths.mjs';

const PORT = process.argv[2];
const SRC = readFileSync(SERVER_JS, 'utf8'), SH = readFileSync(path.join(ROOT, 'scripts', 'watchdog.sh'), 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const made = [];
const sha = (s) => createHash('sha256').update(s).digest('hex');
function mkUser(name, id) {
  db.prepare('DELETE FROM users WHERE username=?').run(name);
  if (id) db.prepare('INSERT INTO users (id, username, created_at, avatar, holder_verified_at, holder_state, auto_named) VALUES (?,?,?,?,?,?,0)').run(id, name, Date.now(), '🧪', Date.now(), 'ok');
  else db.prepare('INSERT INTO users (username, created_at, avatar, holder_verified_at, holder_state, auto_named) VALUES (?,?,?,?,?,0)').run(name, Date.now(), '🧪', Date.now(), 'ok');
  const uid = db.prepare('SELECT id FROM users WHERE username=?').get(name).id;
  made.push(uid);
  const raw = 'tok_' + name + '_' + randomBytes(8).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(sha(raw), uid, Date.now(), Date.now() + 864e5);
  return { id: uid, cookie: 'sid=' + raw + '; jsi_age=18' };
}
const get = (p, cookie) => new Promise((resolve) => {
  const r = http.request({ host: 'localhost', port: PORT, method: 'GET', path: p, headers: cookie ? { Cookie: cookie } : {} }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, text: b, h: res.headers })); });
  r.on('error', () => resolve({ status: 0, text: '', h: {} })); r.end();
});

// 1. the script, against a stand-in server; the restart is a stand-in too (it touches a file), so the real service is never asked
const TMP = mkdtempSync(path.join(tmpdir(), 'jsi-watchdog-'));
let mode = 'ok';
const fake = http.createServer((q, r) => { if (mode === 'hang') return; r.writeHead(mode === 'ok' ? 200 : 503, { 'Content-Type': 'application/json' }); r.end('{"ok":' + (mode === 'ok') + '}'); });
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const MARK = path.join(TMP, 'restarted'), J = path.join(TMP, 'watchdog.json'), LOG = path.join(TMP, 'watchdog.log');
const NOSUCH = 'gui/' + process.getuid() + '/com.justsendit.no-such-service-' + randomBytes(3).toString('hex');
const runDog = (extra = {}) => new Promise((resolve) => execFile('/bin/bash', [path.join(ROOT, 'scripts', 'watchdog.sh')], {
  env: { HOME: process.env.HOME, WATCHDOG_URL: 'http://127.0.0.1:' + fake.address().port + '/healthz', WATCHDOG_DIR: TMP, WATCHDOG_SERVICE: NOSUCH, WATCHDOG_RESTART: 'touch "' + MARK + '"', WATCHDOG_TIMEOUT: '1', ...extra },
  timeout: 30000 }, (err, out, errOut) => resolve({ code: err ? err.code : 0, out: out + errOut })));
const state = () => JSON.parse(readFileSync(J, 'utf8'));
const MAC = process.platform === 'darwin';   // the Mac's figures come from macOS's sysctl; elsewhere (CI's Linux) they are null, never 0
const log = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
try {
  const r1 = await runDog(), s1 = state();
  check('a good check: the state says answering (200, no failures), with the Mac\'s load, CPUs and swap (null off macOS) and the heaviest processes, and nothing is logged',
    r1.code === 0 && s1.ok === true && s1.code === 200 && s1.fails === 0 && s1.downSince === null && s1.stopped === false && (MAC ? Array.isArray(s1.load) && s1.load.length === 3 && s1.cpus > 0 && s1.swapTotalMB >= 0 : [s1.load, s1.cpus, s1.swapTotalMB].every((v) => v === null || typeof v === 'number'))
    && Array.isArray(s1.top) && s1.top.length > 0 && s1.top.every((p) => p.pid > 0 && p.rssKB >= 0 && typeof p.name === 'string' && p.name) && !existsSync(LOG), r1.out + JSON.stringify(s1).slice(0, 300));
  mode = 'down'; await runDog(); mode = 'hang'; await runDog();
  const s3 = state(), l3 = log();
  check('failed checks are logged, an error answer and no answer alike, with what the Mac looked like; two in a row do not restart yet',
    s3.ok === false && s3.fails === 2 && s3.downSince > 0 && l3.length === 2 && l3[0].kind === 'fail' && l3[0].code === 503 && l3[0].note === 'answered 503' && l3[1].code === 0 && l3[1].note === 'no answer in 1 s'
    && l3.every((e) => Array.isArray(e.top) && 'swapUsedMB' in e && 'load' in e) && !existsSync(MARK), JSON.stringify(l3).slice(0, 400));
  mode = 'down'; await runDog();
  const s4 = state(), l4 = log();
  check('the third failed check in a row restarts the server, and says so', existsSync(MARK) && s4.fails === 3 && s4.restarts === 1 && s4.lastRestart > 0 && l4.length === 4 && l4[3].kind === 'restart' && l4[3].note === 'restarted after 3 failed checks', JSON.stringify(l4.slice(2)).slice(0, 400));
  rmSync(MARK); await runDog();
  const l5 = log();
  check('  ...and while it stays down the next restart waits (5 minutes more for each one so far): a fourth failed check only logs', !existsSync(MARK) && state().fails === 4 && state().restarts === 1 && l5.length === 5 && l5[4].kind === 'fail');
  await runDog({ WATCHDOG_GAP: '0' });
  check('  ...the wait is what holds it: with no wait the next failed check restarts again', existsSync(MARK) && state().restarts === 2 && log().at(-1).kind === 'restart');
  mode = 'ok'; await runDog();
  const s7 = state(), last = log().at(-1);
  check('an answer again logs the recovery (how long it was down, how many restarts) and clears the count', last.kind === 'recovered' && last.restarts === 2 && last.downS >= 0 && last.code === 200 && s7.ok && s7.fails === 0 && s7.restarts === 0 && s7.downSince === null, JSON.stringify(last).slice(0, 300));
  const n = log().length; mode = 'down';
  await runDog({ WATCHDOG_RESTART: '' }); await runDog({ WATCHDOG_RESTART: '' }); await runDog({ WATCHDOG_RESTART: '' });
  check('a server that is not loaded in launchd was stopped on purpose: it is left alone, nothing is logged and the state says stopped', state().stopped === true && state().fails === 0 && log().length === n);
  writeFileSync(LOG, Array.from({ length: 2001 }, (_, i) => JSON.stringify({ t: i, kind: 'fail' })).join('\n') + '\n');
  mode = 'ok'; await runDog();
  check('the log keeps its last 1,000 lines once it passes 2,000', log().length === 1000 && log()[0].t === 1001);
  check('the real restart is launchctl kickstart -k on the server\'s service, only when launchd has it loaded; installed, it runs every 60 seconds; restarts wait 30 minutes at most',
    /"\$LAUNCHCTL" print "\$SERVICE" >\/dev\/null 2>&1; then LOADED=false/.test(SH) && /LAUNCHCTL=\$\{LAUNCHCTL:-\/bin\/launchctl\}/.test(SH) && /else "\$LAUNCHCTL" kickstart -k "\$SERVICE"; RC=\$\?; fi/.test(SH) && /<key>StartInterval<\/key>\n\t<integer>60<\/integer>/.test(SH) && /GAP_MAX=1800/.test(SH) && /FAILS_TO_RESTART=\$\{WATCHDOG_FAILS:-3\}/.test(SH));
} catch (e) { check('the script checks ran to the end', false, e && e.stack); }
fake.close();
try { rmSync(TMP, { recursive: true, force: true }); } catch {}

// 2. the route: the admin's alone
const WJ = path.join(DATA_DIR, 'watchdog.json'), WL = path.join(DATA_DIR, 'watchdog.log');
try {
  const admin = mkUser('__wd_admin__', 987654), member = mkUser('__wd_member__');
  const leaks = [];
  for (const [who, ck] of [['visitor', null], ['member', member.cookie]]) {
    const a = await get('/api/admin/watchdog', ck), s = await get('/adminwatch.js', ck), s2 = await get('/AdminWatch.js', ck);
    if (a.status !== 404 || s.status !== 404 || s2.status !== 404 || /api\/admin\/watchdog/.test(s.text)) leaks.push(who + ' ' + a.status + '/' + s.status + '/' + s2.status);
  }
  check('the watchdog route and its script are the admin\'s alone: 404 for a visitor and a member', leaks.length === 0, leaks.join(' | '));
  const none = JSON.parse((await get('/api/admin/watchdog', admin.cookie)).text);
  check('  ...before the watchdog has run: not installed, no events', none.installed === false && none.state === null && none.events.length === 0 && none.week.restarts === 0 && none.server.bootAt > 0);
  const t = Date.now(), st = { at: t, ok: true, code: 200, ms: 4, fails: 0, restarts: 0, load: [1, 2, 3], cpus: 12, top: [] };
  writeFileSync(WJ, JSON.stringify(st));
  writeFileSync(WL, [{ t: t - 9 * 864e5, kind: 'restart' }, { t: t - 3000, kind: 'fail', code: 0, ms: 15000 }, { t: t - 2000, kind: 'restart' }, 'not json', { t: t - 1000, kind: 'recovered', downS: 180 }].map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n') + '\n');
  const res = await get('/api/admin/watchdog', admin.cookie), j = JSON.parse(res.text);
  check('  ...after: its last check, the events newest first (a broken line skipped), and the last 7 days: 1 failed check, 1 restart, 1 outage of 3 minutes',
    res.status === 200 && /no-store/.test(res.h['cache-control']) && j.installed && j.state.ms === 4 && j.events.map((e) => e.kind).join() === 'recovered,restart,fail,restart' && j.logged === 4
    && j.week.failedChecks === 1 && j.week.restarts === 1 && j.week.outages === 1 && j.week.longestS === 180, res.text.slice(0, 300));
  const sj = await get('/adminwatch.js', admin.cookie);
  check('  ...and the admin gets the script, kept by nobody (private, no-store)', sj.status === 200 && /\/api\/admin\/watchdog/.test(sj.text) && /private/.test(sj.h['cache-control'] || '') && /no-store/.test(sj.h['cache-control'] || ''));
} catch (e) { check('the route checks ran to the end', false, e && e.stack); }
for (const f of [WJ, WL]) try { rmSync(f, { force: true }); } catch {}

// 3. the admin page
try {
  const A = PUB('admin.html');
  const part = A.slice(A.indexOf('id="adm-watch"'), A.indexOf('id="adm-perf"'));
  check('the admin page has the watchdog section (hidden until the admin is known), its script after auth.js, every button described, and the gate keeps adminwatch.js to the admin',
    /<section class="card adm-ov adm-watch" id="adm-watch" hidden aria-labelledby="adm-watch-h">/.test(A) && A.indexOf('src="auth.js"') < A.indexOf('src="adminwatch.js"')
    && [...part.matchAll(/<button[^>]*>/g)].length === 1 && [...part.matchAll(/<button[^>]*>/g)].every((x) => /data-tip="[^"]{8,}"/.test(x[0]))
    && /'adminapps\.js', 'adminwatch\.js', 'adminperf\.js', 'admintrap\.js'\]\.find\(/.test(SRC) && /id="adm-watch-all" data-tip="/.test(PUB('adminwatch.js')));
} catch (e) { check('the page checks ran', false, e && e.message); }

for (const id of made) try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
