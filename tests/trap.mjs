/* ===== Break-in watch: the trap for attempts on accounts (owner, 2026-12-22) =====
   "add in an account penetration testing trap tester that shows if anyone is or has tried to hack into an account
   especially the the main Send admin account. Add an on going report in the admin page".

   lib/trap.js on a database in memory with a clock of its own (what is a scanner path, what is kept and what never is, how
   repeats fold, the admin flag, sign-ins that worked, the report's windows, the upkeep, the self-test that leaves nothing),
   then the real doors on the runner's throwaway server (a wrong password, an account that does not exist, a decoy name,
   the admin account, the admin page asked for by a stranger, a scanner path, the two-slash address), then the wiring and
   the words. Every row this suite makes is taken away again. Nothing leaves the machine. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH } from './_paths.mjs';

const require = createRequire(import.meta.url);
const T = require(path.join(ROOT, 'lib', 'trap.js'));
const KEYLIB = require(path.join(ROOT, 'lib', 'keys.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const LIB = readFileSync(path.join(ROOT, 'lib', 'trap.js'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const HOUR = 36e5, DAY = 864e5;
const sha = (s) => createHash('sha256').update(s).digest('hex');

/* a trap on a database in memory: users 1 (the admin, no two-factor) and 2 (a member), a clock that only moves when told */
function world(opts = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, twofa_method TEXT, deleted_at INTEGER); CREATE TABLE sessions (token TEXT, user_id INTEGER, expires_at INTEGER);');
  db.prepare('INSERT INTO users (id, username, twofa_method) VALUES (1, ?, NULL), (2, ?, ?)').run('send', 'member', 'totp');
  const w = { db, t: Date.UTC(2026, 11, 22, 15, 10, 0), told: [], logs: [] };
  w.trap = T.createTrap({
    db, now: () => w.t, connOf: (req) => (req && req.ip ? 'c'.repeat(8) + sha(req.ip).slice(0, 56) : null), countryOf: (req) => (req && req.cc) || null,
    isAdminId: (id) => id === 1, adminIds: () => [1], notify: opts.noNotify ? undefined : (id, text) => w.told.push([id, text]), log: (m) => w.logs.push(m),
  });
  w.req = (ip, ua, cc) => ({ ip, cc, headers: { 'user-agent': ua === undefined ? 'python-requests/2.31' : ua } });
  w.rows = (where) => db.prepare('SELECT * FROM trap_events' + (where ? ' WHERE ' + where : '') + ' ORDER BY id').all();
  return w;
}

try {
  /* ═══ 1. what is a scanner path, and what a program is called ═══ */
  {
    const yes = ['//.env', '/\\evil.example', '/.env', '/.env.production', '/lab/.env', '/.git/config', '/.aws/credentials.old', '/.ssh/authorized_keys', '/wp-login.php', '/wp-admin/install.php', '/WP-ADMIN/', '/xmlrpc.php',
      '/phpmyadmin/index.php', '/cgi-bin/luci', '/actuator/env', '/config.json', '/backup.sql', '/site.sql', '/dump.sql', '/index.php?x=1', '/testt.php', '/server-status', '/.htpasswd', '/a.aspx', '/old/wp-config.php.bak'];
    const no = ['/', '/scanner', '/market', '/admin', '/assets/logo-128.png', '/styles.css', '/u/x.php', '/u/.env', '/api/config', '/api/img?u=https%3A%2F%2Fx.example%2Fa.php', '/.well-known/openid-configuration', '/.well-known/security.txt',
      '/wall?gone=1', '/sitemap.xml', '/robots.txt', '/environment', '/git', '/backup', '/configure', '/phpinfo', '/wp', '/c/1'];
    check('a path only a scanner asks for is told from a page of the site: .env and .git files, WordPress and PHP paths, dumps, and an address that starts with two slashes', yes.every((p) => T.pathTrap(p)), yes.filter((p) => !T.pathTrap(p)));
    check('  ...and the site\u2019s own pages, files, profile addresses, API routes and /.well-known are never one (the query is not read)', no.every((p) => !T.pathTrap(p)), no.filter((p) => T.pathTrap(p)));
    check('  ...what is kept of the path is 80 printable characters at most', T.pathTrap('/.env.' + 'a'.repeat(300)).length === 80 && T.pathTrap('/wp-login.php\u0000\u202e%0a') === '/wp-login.php??%0a');
    check('the program that asked is "browser", "none", or the first word a script calls itself, never the whole line',
      T.agentOf('') === 'none' && T.agentOf(undefined) === 'none' && T.agentOf('python-requests/2.31.0') === 'python-requests' && T.agentOf('curl/8.4.0') === 'curl' && T.agentOf('Go-http-client/1.1') === 'go-http-client'
      && T.agentOf(['Moz' + 'illa/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'][0]) === 'browser'
      && T.agentOf(['Moz' + 'illa/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'][0]) === 'googlebot' && T.agentOf('sqlmap/1.7#stable (https://sqlmap.org)') === 'sqlmap' && T.agentOf('\u0000\u0001') === 'other');
    check('every kind but a sign-in that worked is an attempt', T.ATTEMPTS.length === 11 && !T.ATTEMPTS.includes('admin_signin') && T.KINDS.admin_signin.attempt === false && T.ATTEMPTS.every((k) => T.KINDS[k].attempt === true));
  }

  /* ═══ 2. what a refusal leaves ═══ */
  {
    const w = world(), a = w.req('203.0.113.9', 'python-requests/2.31', 'NL'), b = w.req('198.51.100.7', 'curl/8', 'US');
    check('one refusal is one row: when, the kind, the account aimed at, the connection as a hash, the country, the program', w.trap.note(a, 'login_wrong', { user: 2 }) === true && w.rows().length === 1
      && (() => { const r = w.rows()[0]; return r.kind === 'login_wrong' && r.user_id === 2 && r.admin === 0 && r.n === 1 && r.at === w.t && r.last_at === w.t && /^c{8}[0-9a-f]{56}$/.test(r.conn) && r.country === 'NL' && r.agent === 'python-requests' && r.detail === null && r.actor_id === null && r.hour === Math.floor(w.t / HOUR); })(), w.rows()[0]);
    w.t += 60e3; w.trap.note(a, 'login_wrong', { user: 2 }); w.t += 60e3; w.trap.note(a, 'login_wrong', { user: 2 });
    check('  ...the same kind from the same connection at the same account inside one hour folds into that row with a count', w.rows().length === 1 && w.rows()[0].n === 3 && w.rows()[0].last_at === w.t && w.rows()[0].at === w.t - 120e3);
    w.trap.note(b, 'login_wrong', { user: 2 }); w.trap.note(a, 'login_wrong', { user: 1 }); w.trap.note(a, 'login_unknown');
    check('  ...another connection, another account or another kind is its own row', w.rows().length === 4);
    check('  ...an attempt at an admin account is flagged, and only that', w.rows('admin = 1').length === 1 && w.rows('admin = 1')[0].user_id === 1);
    w.t += HOUR; w.trap.note(a, 'login_wrong', { user: 2 });
    check('  ...and the next clock hour starts a new row', w.rows("kind = 'login_wrong' AND user_id = 2 AND country = 'NL'").length === 2);
    for (let i = 0; i < 40; i++) w.trap.note(b, 'trap_path', { detail: '/probe-' + i + '.php' });
    check('a scanner asking 40 paths in an hour is one row with a count of 40, and the first path it asked for', w.rows("kind = 'trap_path'").length === 1 && w.rows("kind = 'trap_path'")[0].n === 40 && w.rows("kind = 'trap_path'")[0].detail === '/probe-0.php');
    w.trap.note(b, 'trap_name', { detail: 'admin' }); w.trap.note(b, 'trap_name', { detail: 'admin' }); w.trap.note(b, 'trap_name', { detail: 'root' });
    check('each decoy name is its own row', w.rows("kind = 'trap_name'").length === 2 && w.rows("kind = 'trap_name' AND detail = 'admin'")[0].n === 2);
    w.trap.note(b, 'admin_probe', { actor: 2, detail: '/api/admin/overview' }); w.trap.note(b, 'admin_probe', { detail: '/admin' });
    check('an admin probe keeps who was signed in (when somebody was) and the route', w.rows("kind = 'admin_probe'").length === 2 && w.rows("kind = 'admin_probe' AND actor_id = 2")[0].detail === '/api/admin/overview' && w.rows("kind = 'admin_probe' AND actor_id IS NULL")[0].detail === '/admin');
    const before = w.rows().length;
    check('a kind that does not exist is not recorded, and a sign-in that worked cannot be written as an attempt', w.trap.note(a, 'made_up') === false && w.trap.note(a, 'admin_signin', { user: 1 }) === false && w.rows().length === before);
    check('with no request the row still counts: the connection, country and program are unknown (NULL), never invented', w.trap.note(null, 'step2_locked', { user: 2 }) === true
      && (() => { const r = w.rows("kind = 'step2_locked'")[0]; return r.conn === null && r.country === null && r.agent === null && r.n === 1; })());
    const daily = w.db.prepare('SELECT day, kind, admin, n FROM trap_daily ORDER BY kind, admin').all();
    check('every attempt is also counted once in the day\u2019s tally, by kind and by whether it was aimed at an admin', daily.reduce((s, r) => s + r.n, 0) === w.rows().reduce((s, r) => s + r.n, 0) && daily.every((r) => r.day === '2026-12-22')
      && daily.find((r) => r.kind === 'login_wrong' && r.admin === 1).n === 1 && daily.find((r) => r.kind === 'login_wrong' && r.admin === 0).n === 5 && daily.find((r) => r.kind === 'trap_path').n === 40, daily);
    const cols = w.db.prepare("SELECT name FROM pragma_table_info('trap_events')").all().map((r) => r.name).sort().join(',');
    check('the table has no column for a password, a code, a typed name or an address', cols === 'actor_id,admin,agent,at,conn,country,detail,fresh,hour,id,kind,last_at,n,user_id', cols);
    const code = LIB.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");   // no comments, no words in quotes
    check('  ...and the recorder never reads a request body, a cookie, a password or the address itself', !/readBody|\.body\b|cookie|remoteAddress|x-forwarded|password/i.test(code), (code.match(/readBody|\.body\b|cookie|remoteAddress|x-forwarded|password/gi) || []).join(' '));
    const broke = world(); broke.db.exec('DROP TABLE trap_events');
    check('a table that cannot be written never breaks a door: the refusal is simply not recorded, and that is said once', broke.trap.note(broke.req('1.1.1.1'), 'login_wrong', { user: 2 }) === false && broke.trap.note(broke.req('1.1.1.1'), 'login_wrong', { user: 2 }) === false
      && broke.trap.signin(1, 'x') === null && broke.logs.length === 1 && /could not be recorded/.test(broke.logs[0]), broke.logs);
  }

  /* ═══ 3. a sign-in that worked ═══ */
  {
    const w = world(), home = 'c'.repeat(64), away = 'd'.repeat(64);
    check('a sign-in to an account that is not an admin\u2019s is not recorded at all', w.trap.signin(2, home) === null && w.rows().length === 0);
    check('the first sign-in ever recorded on an admin account cannot be called new or known: nothing to compare with', w.trap.signin(1, home) === null && w.rows()[0].fresh === null && w.rows()[0].kind === 'admin_signin' && w.rows()[0].admin === 1 && w.told.length === 0);
    w.t += DAY;
    check('  ...the same connection again is one seen before', w.trap.signin(1, home) === 0 && w.told.length === 0);
    w.trap.arrive({ ip: 'x', cc: 'ID', headers: { 'user-agent': 'curl/8' } });
    const arrived = 'c'.repeat(8) + sha('x').slice(0, 56);
    check('  ...a connection not seen before is new, and the member is told once, in the site\u2019s own notifications', w.trap.signin(1, away) === 1 && w.told.length === 1 && w.told[0][0] === 1 && /not seen in the past 90 days/.test(w.told[0][1]) && /change your password/.test(w.told[0][1]), w.told);
    check('  ...the country and program are the ones the sign-in door saw a moment before, for that connection only', w.trap.signin(1, arrived) === 1 && w.rows().at(-1).country === 'ID' && w.rows().at(-1).agent === 'curl' && w.rows().at(-2).country === null);
    w.t += 11 * 60e3;
    check('  ...and are unknown once that moment is 10 minutes old', w.trap.signin(1, arrived) === 0 && w.rows().at(-1).country === null);
    check('  ...a connection that could not be read is unknown, never "new"', w.trap.signin(1, null) === null && w.rows().at(-1).conn === null && w.told.length === 2);
    const r = w.trap.report();
    check('a sign-in that worked is never counted as an attempt', r.totals.h24 === 0 && r.totals.all === 0 && r.admin.aimed.all === 0 && r.kinds.every((k) => k.all === 0) && r.admin.signins.length === 6 && r.admin.signins[0].fresh === null && r.admin.signins[2].fresh === true && r.admin.signins[2].country === 'ID' && r.admin.signins[2].conn === arrived.slice(0, 8));
    const q = world({ noNotify: true });
    q.trap.signin(1, home); check('with no way to tell the member, a new connection is still recorded', q.trap.signin(1, away) === 1 && q.rows().length === 2);
  }

  /* ═══ 4. the report ═══ */
  {
    const w = world(), a = w.req('203.0.113.9', 'python-requests/2.31', 'NL'), b = w.req('198.51.100.7', 'curl/8', 'US'), t0 = w.t;
    const empty = w.trap.report();
    check('with nothing recorded the report says so: no start date, every count 0, the admin account listed with its two-factor state and open sessions', empty.since === null && empty.totals.all === 0 && empty.admin.last === null && empty.events.length === 0 && empty.hours.length === 0
      && empty.admin.accounts.length === 1 && empty.admin.accounts[0].username === 'send' && empty.admin.accounts[0].twofa === false && empty.admin.accounts[0].sessions === 0 && empty.admin.accounts[0].lastSignin === null && empty.keepDays === 400 && empty.connDays === 90, empty.admin);
    w.db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,1,?), (?,1,?)').run('a', w.t + DAY, 'b', w.t - 1);
    w.t = t0 - 40 * DAY; w.trap.note(a, 'login_wrong', { user: 1 });                                  // 40 days ago, at the admin
    w.t = t0 - 10 * DAY; w.trap.note(a, 'login_wrong', { user: 1 }); w.trap.note(a, 'trap_path', { detail: '/.env' });   // 10 days ago
    w.t = t0 - 3 * DAY; for (let i = 0; i < 5; i++) w.trap.note(b, 'login_unknown');                    // 3 days ago
    w.t = t0 - 2 * HOUR; w.trap.note(b, 'step2_wrong', { user: 1 }); w.trap.note(b, 'login_wrong', { user: 2 });   // 2 hours ago
    w.t = t0;
    const r = w.trap.report();
    check('the windows count what was recorded in them: 24 hours, 7 days, 30 days, and everything since the start', r.totals.h24 === 2 && r.totals.d7 === 7 && r.totals.d30 === 9 && r.totals.all === 10 && r.since === new Date(t0 - 40 * DAY).toISOString().slice(0, 10), r.totals);
    check('  ...what was aimed at the admin account apart, with the latest of those', r.admin.aimed.h24 === 1 && r.admin.aimed.d7 === 1 && r.admin.aimed.d30 === 2 && r.admin.aimed.all === 3 && r.admin.last.kind === 'step2_wrong' && r.admin.last.at === t0 - 2 * HOUR && r.admin.last.country === 'US', r.admin.aimed);
    check('  ...a count by kind', r.kinds.length === 11 && r.kinds.find((k) => k.kind === 'login_wrong').all === 3 && r.kinds.find((k) => k.kind === 'login_wrong').d30 === 2 && r.kinds.find((k) => k.kind === 'login_unknown').d7 === 5 && r.kinds.find((k) => k.kind === 'trap_path').h24 === 0 && r.kinds.find((k) => k.kind === 'confirm_wrong').all === 0);
    check('  ...attempts by the hour for 30 days (the page groups them into its own days), the admin\u2019s part apart', r.hours.length === 3 && r.hours.reduce((s, h) => s + h[1], 0) === 9 && r.hours.reduce((s, h) => s + h[2], 0) === 2 && r.hours.every((h) => h[0] % HOUR === 0));
    check('  ...the connections trying the most, the ones at the admin account first, each as 8 letters of its hash', r.conns.length === 2 && r.conns[0].admin === 1 && r.conns[0].n === 7 && r.conns[0].country === 'US' && r.conns[0].agent === 'curl' && r.conns[0].kinds.sort().join() === 'login_unknown,login_wrong,step2_wrong' && r.conns.every((c) => /^c{8}$/.test(c.conn)), r.conns);
    check('  ...the latest entries, newest first, with the account\u2019s name and never the whole hash', r.events.length === 6 && r.events[0].last === t0 - 2 * HOUR && r.events.find((e) => e.kind === 'step2_wrong').user === 'send' && r.events.find((e) => e.kind === 'step2_wrong').admin === true
      && r.events.find((e) => e.kind === 'login_unknown').n === 5 && r.events.find((e) => e.kind === 'login_unknown').user === null && r.events.every((e) => e.conn.length === 8) && !/[0-9a-f]{56}/.test(JSON.stringify(r)));
    check('  ...and the admin account\u2019s open sessions (an ended one is not open)', r.admin.accounts[0].sessions === 1);
    for (let i = 0; i < 130; i++) { w.t = t0 + i * HOUR; w.trap.note(a, 'trap_path', { detail: '/x.php' }); }
    check('the latest entries stop at 100', w.trap.report().events.length === 100);
  }

  /* ═══ 5. upkeep ═══ */
  {
    const w = world(), a = w.req('203.0.113.9'), t0 = w.t;
    w.t = t0 - 401 * DAY; w.trap.note(a, 'login_wrong', { user: 2 });
    w.t = t0 - 91 * DAY; w.trap.note(a, 'login_wrong', { user: 2 });
    w.t = t0 - 89 * DAY; w.trap.note(a, 'login_wrong', { user: 2 });
    w.t = t0; w.trap.note(a, 'admin_probe', { actor: 2, detail: '/admin' });
    w.trap.sweep(t0);
    const rows = w.rows();
    check('the connection is erased after 90 days and the row after 400', rows.length === 3 && rows[0].conn === null && rows[0].at === t0 - 91 * DAY && rows[1].conn !== null && rows[2].conn !== null, rows.map((r) => [Math.round((t0 - r.at) / DAY), !!r.conn]));
    check('  ...the day\u2019s tallies outlive the rows, so the total since the start does not shrink', w.trap.report().totals.all === 4 && w.trap.report().since === new Date(t0 - 401 * DAY).toISOString().slice(0, 10));
    check('  ...and past the row cap the oldest go first', T.MAX_ROWS === 100000 && /DELETE FROM trap_events WHERE id IN \(SELECT id FROM trap_events ORDER BY id DESC LIMIT -1 OFFSET \?\)'\)\.run\(MAX_ROWS\)/.test(LIB));
    w.trap.forget(2);
    check('a deleted account\u2019s rows stay as counts with no link to it', w.rows().length === 3 && w.rows().every((r) => r.user_id === null && r.actor_id === null) && w.trap.report().totals.all === 4);
  }

  /* ═══ 6. "Test the traps" ═══ */
  {
    const w = world(), a = w.req('203.0.113.9', undefined, 'NL');
    w.trap.note(a, 'login_wrong', { user: 1 }); w.trap.signin(1, 'e'.repeat(64));
    const rowsBefore = JSON.stringify(w.rows()), dailyBefore = JSON.stringify(w.db.prepare('SELECT * FROM trap_daily ORDER BY day, kind, admin').all()), told = w.told.length;
    const r = w.trap.selfTest(a, 1);
    check('the self-test runs every trap once with a made-up attempt and each one is caught', r.ok === true && r.checks.length === 13 && r.checks.every((c) => c.ok) && T.ATTEMPTS.every((k) => r.checks.some((c) => c.kind === k)) && r.checks.some((c) => c.kind === 'admin_signin') && r.checks.some((c) => c.kind === 'path'), r.checks.filter((c) => !c.ok));
    check('  ...the ones aimed at the admin account are flagged as that', r.checks.filter((c) => c.aimed).map((c) => c.kind).sort().join() === 'admin_signin,confirm_locked,confirm_wrong,login_wrong,step2_locked,step2_wrong');
    check('  ...and it leaves nothing behind: the same rows, the same tallies, nobody told', JSON.stringify(w.rows()) === rowsBefore && JSON.stringify(w.db.prepare('SELECT * FROM trap_daily ORDER BY day, kind, admin').all()) === dailyBefore && w.told.length === told);
    const fresh = world(), r2 = fresh.trap.selfTest(fresh.req('203.0.113.9'), 1);
    check('  ...on a record with nothing in it too', r2.ok === true && fresh.rows().length === 0 && fresh.trap.report().since === null, r2.checks.filter((c) => !c.ok));
  }

  /* ═══ 7. the real doors, on the runner's server ═══ */
  {
    const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
    const TOS_VERSION = (/const TOS_VERSION = '([^']+)'/.exec(SRC) || [])[1];
    const tag = randomBytes(3).toString('hex'), t0 = Date.now(), ADMIN = 987654;
    const NET = '10.' + (120 + Math.floor(Math.random() * 60)) + '.' + Math.floor(Math.random() * 250) + '.';
    const IP = { member: NET + '1', admin: NET + '2', ghost: NET + '3', scan: NET + '4', home: NET + '5', away: NET + '6', flood: NET + '7', guest: NET + '8' };
    const freshPass = () => { const c = 'TRAPTEST' + randomBytes(4).toString('hex').toUpperCase(), tok = randomBytes(24).toString('hex');
      db.prepare('INSERT INTO invite_codes (code, owner_id, created_at, used_at, pass, tos_at, tos_version) VALUES (?,NULL,?,?,?,?,?)').run(c, Date.now(), Date.now(), sha(tok), Date.now(), TOS_VERSION); return 'jsi_pass=' + tok + '; jsi_age=18'; };
    async function api(p, { method = 'GET', body, sid, pass, ip } = {}) {
      const headers = { Origin: BASE, 'X-Forwarded-For': ip || IP.guest, 'User-Agent': 'trap-suite/1.0' };
      if (body) headers['Content-Type'] = 'application/json';
      const ck = [sid ? 'sid=' + sid : '', pass || 'jsi_age=18'].filter(Boolean).join('; '); if (ck) headers.Cookie = ck;
      const r = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
      const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch {}
      const m = /sid=([^;]+)/.exec(r.headers.get('set-cookie') || '');
      return { status: r.status, j, text, sid: m ? m[1] : null, cc: r.headers.get('cache-control') || '' };
    }
    const mine = (where, ...args) => db.prepare('SELECT * FROM trap_events WHERE at >= ? AND ' + where + ' ORDER BY id').all(t0, ...args);
    const made = [];
    async function account(ip) {
      const n = 'trap' + tag + (made.length + 1), email = n + '@example.com', password = 'trap-pass-' + n;
      const r = await api('/api/auth/register', { method: 'POST', pass: freshPass(), ip, body: { username: n, email, password } });
      if (r.status !== 200 || !r.sid) throw new Error('could not make an account: ' + r.status + ' ' + JSON.stringify(r.j));
      const id = db.prepare('SELECT id FROM users WHERE username = ?').get(n).id; made.push(id);
      return { id, name: n, email, password, sid: r.sid };
    }
    const adminRaw = 'tok_trap_' + randomBytes(8).toString('hex');
    try {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(ADMIN); db.prepare('DELETE FROM users WHERE id = ?').run(ADMIN);
      const member = await account(IP.member), owner = await account(IP.admin);
      // the admin account (user 987654 on the runner's server), given the second account's email and password to sign in with
      db.prepare('INSERT INTO users (id, username, created_at, avatar, holder_verified_at, holder_state, auto_named) VALUES (?,?,?,?,?,?,0)').run(ADMIN, '__trap_admin_' + tag, Date.now(), '🧪', Date.now(), 'ok');
      db.prepare('UPDATE identities SET user_id = ? WHERE user_id = ?').run(ADMIN, owner.id);
      db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(sha(adminRaw), ADMIN, Date.now(), Date.now() + DAY);

      /* strangers at the admin's doors */
      const g1 = await api('/api/admin/trap'), g2 = await api('/admintrap.js'), g3 = await api('/api/admin/trap/test', { method: 'POST', body: {} }), g4 = await api('/api/admin/trap', { sid: member.sid, ip: IP.member });
      check('the record, its script and the test are the admin\u2019s alone: a visitor and a signed-in member get the 404 any missing page gets', g1.status === 404 && g2.status === 404 && g3.status === 404 && g4.status === 404 && !/trap_events|admin_probe/.test(g1.text + g2.text + g3.text + g4.text), [g1.status, g2.status, g3.status, g4.status]);
      const probes = mine("kind = 'admin_probe'");
      const guestRow = probes.find((r) => r.actor_id === null && r.detail === '/api/admin/trap'), memberRow = probes.find((r) => r.actor_id === member.id);
      check('  ...and each of those asks was counted: the visitor\u2019s three as one row, the member\u2019s under their account', !!guestRow && guestRow.n === 3 && guestRow.agent === 'trap-suite' && !!memberRow && memberRow.n === 1 && memberRow.detail === '/api/admin/trap' && guestRow.conn !== memberRow.conn && /^[0-9a-f]{64}$/.test(guestRow.conn), probes.map((r) => [r.actor_id, r.detail, r.n]));

      /* the password door */
      const w1 = await api('/api/auth/login', { method: 'POST', ip: IP.member, body: { identifier: member.name, password: 'not-the-password' } });
      const w2 = await api('/api/auth/login', { method: 'POST', ip: IP.member, body: { identifier: member.email, password: 'still-not-it' } });
      const ghostName = 'nobody' + tag + 'zz';
      const u1 = await api('/api/auth/login', { method: 'POST', ip: IP.ghost, body: { identifier: ghostName, password: 'Sup3rSecret-' + tag } });
      check('a wrong password and an account that does not exist still get the same answer as each other', w1.status === 401 && u1.status === 401 && w1.text === u1.text && w2.status === 401, [w1.status, u1.status]);
      const lw = mine("kind = 'login_wrong' AND user_id = ?", member.id);
      check('a wrong password is recorded against the account it was tried on, twice in the hour as one row', lw.length === 1 && lw[0].n === 2 && lw[0].admin === 0 && lw[0].agent === 'trap-suite' && lw[0].country === null, lw);
      const lu = mine("kind = 'login_unknown' AND conn <> ?", lw[0].conn);
      const everything = JSON.stringify(db.prepare('SELECT * FROM trap_events WHERE at >= ?').all(t0)) + JSON.stringify(db.prepare('SELECT * FROM trap_daily').all());
      check('a sign-in as an account that does not exist is recorded with no account, and neither the name typed nor any password is kept anywhere', lu.some((r) => r.user_id === null && r.detail === null) && !everything.includes(ghostName) && !everything.includes('Sup3rSecret') && !everything.includes('not-the-password') && !everything.includes(member.email));
      if (!db.prepare("SELECT 1 FROM users WHERE username = 'admin'").get()) {
        const d1 = await api('/api/auth/login', { method: 'POST', ip: IP.ghost, body: { identifier: 'admin', password: 'admin' } }), d2 = await api('/api/auth/login', { method: 'POST', ip: IP.ghost, body: { identifier: 'Admin@example.org', password: 'x' } });
        const dn = mine("kind = 'trap_name' AND detail = 'admin'");
        check('a sign-in as the decoy name "admin" (as a name or the start of an email) is counted apart, and answered like any other', d1.status === 401 && d1.text === u1.text && d2.status === 401 && dn.length === 1 && dn[0].n === 2 && dn[0].user_id === null, dn);
      }
      const official = await api('/api/auth/login', { method: 'POST', ip: IP.ghost, body: { identifier: 'JustSendIt', password: 'x' } });
      check('  ...and so is a sign-in as one of the site\u2019s reserved names', official.status === 401 && mine("kind = 'trap_name' AND detail = 'an official name'").length === 1);

      /* the admin account */
      const before = (await api('/api/admin/trap', { sid: adminRaw, ip: IP.home })).j;
      check('the admin reads the record: counts, the admin account, kinds, hours, connections and the latest entries, kept by nobody (no-store)', before.totals && before.admin && Array.isArray(before.kinds) && before.kinds.length === 11 && Array.isArray(before.hours) && Array.isArray(before.conns) && Array.isArray(before.events)
        && /^\d{4}-\d{2}-\d{2}$/.test(before.since) && before.keepDays === 400 && before.connDays === 90 && before.admin.accounts.length === 1 && before.admin.accounts[0].username === '__trap_admin_' + tag && before.admin.accounts[0].twofa === false && before.admin.accounts[0].sessions === 1, before.admin && before.admin.accounts);
      const hit1 = await api('/api/auth/login', { method: 'POST', ip: IP.away, body: { identifier: owner.email, password: 'guess-one' } }), hit2 = await api('/api/auth/login', { method: 'POST', ip: IP.away, body: { identifier: owner.email, password: 'guess-two' } });
      const after = (await api('/api/admin/trap', { sid: adminRaw, ip: IP.home })).j;
      const aimedRow = mine("kind = 'login_wrong' AND user_id = ?", ADMIN);
      check('a wrong password on the admin account is flagged as aimed at the admin, and the report\u2019s count goes up by exactly that', hit1.status === 401 && hit2.status === 401 && aimedRow.length === 1 && aimedRow[0].admin === 1 && aimedRow[0].n === 2
        && after.admin.aimed.h24 === before.admin.aimed.h24 + 2 && after.admin.aimed.all === before.admin.aimed.all + 2 && after.totals.h24 === before.totals.h24 + 2 && after.admin.last.kind === 'login_wrong' && after.admin.last.conn === aimedRow[0].conn.slice(0, 8), [before.admin.aimed, after.admin.aimed]);
      check('  ...it is in the latest entries under the admin\u2019s name, the connection as 8 letters', after.events.some((e) => e.kind === 'login_wrong' && e.admin === true && e.user === '__trap_admin_' + tag && e.n === 2 && e.conn === aimedRow[0].conn.slice(0, 8)) && !new RegExp(aimedRow[0].conn).test(JSON.stringify(after)));
      const in1 = await api('/api/auth/login', { method: 'POST', ip: IP.home, body: { identifier: owner.email, password: owner.password } });
      const in2 = await api('/api/auth/login', { method: 'POST', ip: IP.home, body: { identifier: owner.email, password: owner.password } });
      const in3 = await api('/api/auth/login', { method: 'POST', ip: IP.away, body: { identifier: owner.email, password: owner.password } });
      const signins = mine("kind = 'admin_signin' AND user_id = ?", ADMIN);
      check('each sign-in to the admin account that works is recorded: the first with nothing to compare, the same connection as seen before, another connection as new', in1.status === 200 && in2.status === 200 && in3.status === 200 && signins.length === 3
        && signins[0].fresh === null && signins[1].fresh === 0 && signins[2].fresh === 1 && signins[0].conn === signins[1].conn && signins[2].conn === aimedRow[0].conn && signins.every((r) => r.admin === 1 && r.agent === 'trap-suite'), signins.map((r) => r.fresh));
      const noteRows = db.prepare("SELECT icon, text, kind, href FROM notifications WHERE user_id = ? AND created_at >= ?").all(ADMIN, t0);
      check('  ...and the new connection tells the admin once, in the site\u2019s own notifications', noteRows.length === 1 && noteRows[0].icon === '🪤' && noteRows[0].kind === 'alert' && /not seen in the past 90 days/.test(noteRows[0].text), noteRows);
      const memberIn = await api('/api/auth/login', { method: 'POST', ip: IP.member, body: { identifier: member.name, password: member.password } });
      check('  ...a member\u2019s own sign-in is not recorded', memberIn.status === 200 && mine("kind = 'admin_signin' AND user_id = ?", member.id).length === 0);
      const rep = (await api('/api/admin/trap', { sid: adminRaw, ip: IP.home })).j;
      check('  ...the report lists the admin\u2019s sign-ins newest first and never counts them as attempts', rep.admin.signins.length >= 3 && rep.admin.signins[0].fresh === true && rep.admin.signins[2].fresh === null && rep.totals.h24 === after.totals.h24 && rep.admin.aimed.h24 === after.admin.aimed.h24 && rep.admin.accounts[0].lastSignin >= t0, rep.admin.signins.slice(0, 3));

      /* scanner paths, and the two-slash address */
      const scanPath = '/trap-suite-' + tag + '.php';
      const s1 = await api(scanPath, { ip: IP.scan }), s2 = await api('/wp-login.php', { ip: IP.scan }), s3 = await api('/.env', { ip: IP.scan });
      const sc = mine("kind = 'trap_path' AND detail = ?", scanPath);
      check('a scanner\u2019s paths get the 404 they always got and are counted: three asks, one row, the first path kept', s1.status === 404 && s2.status === 404 && s3.status === 404 && sc.length === 1 && sc[0].n === 3 && sc[0].user_id === null, sc);
      const d1 = await api('//.env', { ip: IP.scan }), d2 = await api('//xmlrpc.php', { ip: IP.scan }), home = await api('/', { ip: IP.scan });
      check('an address that starts with two slashes is a 404 now, not the home page, and is counted with the rest', d1.status === 404 && d2.status === 404 && home.status === 200 && !d1.text.includes(home.text.slice(0, 400)) && mine("kind = 'trap_path' AND detail = ?", scanPath)[0].n === 5, [d1.status, d2.status]);
      const n0 = mine("kind = 'trap_path'").reduce((s, r) => s + r.n, 0);
      await api('/u/x.php', { ip: IP.scan }); await api('/api/config', { ip: IP.scan }); await api('/market', { ip: IP.scan }); await api('/.well-known/openid-configuration', { ip: IP.scan });
      check('a profile address, an API route, a page and /.well-known are never counted as a scanner', mine("kind = 'trap_path'").reduce((s, r) => s + r.n, 0) === n0);

      /* the sign-in limit */
      let last = null; for (let i = 0; i < 21; i++) last = await api('/api/auth/login', { method: 'POST', ip: IP.flood, body: { identifier: 'nobody' + tag + i, password: 'x' } });
      const fl = mine("kind = 'login_flood'");
      check('a connection that runs into the sign-in limit is refused and counted as that', last.status === 429 && fl.length === 1 && fl[0].n === 1 && mine("kind = 'login_unknown' AND conn = ?", fl[0].conn)[0].n === 20, [last.status, fl.length]);

      /* the test, on the real record */
      const rowsBefore = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(n), 0) s FROM trap_events').get(), dailyBefore = db.prepare('SELECT COALESCE(SUM(n), 0) s FROM trap_daily').get().s, notesBefore = db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ?').get(ADMIN).n;
      const st = await api('/api/admin/trap/test', { method: 'POST', sid: adminRaw, ip: IP.home, body: {} });
      const rowsAfter = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(n), 0) s FROM trap_events').get();
      check('the admin\u2019s "Test the traps" catches all 13 made-up attempts on the real record and removes them again', st.status === 200 && st.j.ok === true && st.j.checks.length === 13 && st.j.checks.every((c) => c.ok) && /no-store/.test(st.cc)
        && rowsAfter.n === rowsBefore.n && rowsAfter.s === rowsBefore.s && db.prepare('SELECT COALESCE(SUM(n), 0) s FROM trap_daily').get().s === dailyBefore && db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ?').get(ADMIN).n === notesBefore, st.j.checks && st.j.checks.filter((c) => !c.ok));
      const as = await api('/admintrap.js', { sid: adminRaw, ip: IP.home }), ap = await api('/admin', { sid: adminRaw, ip: IP.home });
      check('the admin gets the script and the page with the section in it, kept by nobody', as.status === 200 && /\/api\/admin\/trap/.test(as.text) && /private/.test(as.cc) && /no-store/.test(as.cc) && ap.status === 200 && /id="adm-trap"/.test(ap.text) && /src="admintrap\.js/.test(ap.text));
    } finally {
      try {
        db.prepare('DELETE FROM trap_events WHERE at >= ? AND (conn IS NULL OR user_id IS NOT NULL OR agent = ?)').run(t0, 'trap-suite');
        for (const id of [ADMIN, ...made]) {
          db.prepare('DELETE FROM notifications WHERE user_id = ?').run(id); db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
          db.prepare('DELETE FROM identities WHERE user_id = ?').run(id);
        }
        db.prepare("DELETE FROM invite_codes WHERE code LIKE 'TRAPTEST%'").run();
        for (const id of [ADMIN, ...made]) { try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch { db.prepare("UPDATE users SET deleted_at = ? WHERE id = ?").run(Date.now(), id); } }
      } catch (e) { check('the suite took its own rows away', false, e.message); }
      db.close();
    }
  }

  /* ═══ 8. the wiring ═══ */
  {
    const has = (re) => re.test(SRC);
    check('every sign-in door reports its refusals: the password door (limit, no such account, wrong password, second-step lock)',
      has(/if \(!rateLimit\('login:' \+ clientIp\(req\), 20, 9e5\)\) \{ TRAP\.note\(req, 'login_flood'\); return bad\(res, 'slow down', 429\); \}/)
      && has(/TRAP\.note\(req, decoy \? 'trap_name' : 'login_unknown', decoy \? \{ detail: decoy \} : null\);\n\s+await dummyCheck\(password\); return bad\(res, 'wrong credentials', 401\);/)
      && has(/if \(!\(await checkPassword\(password, ident\.secret\)\)\) \{ TRAP\.note\(req, 'login_wrong', \{ user: ident\.user_id \}\); return bad\(res, 'wrong credentials', 401\); \}/)
      && has(/if \(!rateLimit\('pend:' \+ u\.id, 10, 9e5\)\) \{ TRAP\.note\(req, 'step2_locked', \{ user: u\.id \}\); lockoutAlert\(u\.id\);/));
    check('  ...the second-step doors (authenticator code, wallet, password) and the social sign-in\u2019s lock',
      (SRC.match(/pend\.tries = \(pend\.tries \|\| 0\) \+ 1;\n\s+TRAP\.note\(req, 'step2_wrong', \{ user: pend\.userId \}\);/g) || []).length === 2
      && has(/'totp-user:' \+ pend\.userId, 10, 9e5\)\) \{ TRAP\.note\(req, 'step2_locked', \{ user: pend\.userId \}\);/) && has(/'w2fa-user:' \+ u\.id, 10, 9e5\)\) \{ TRAP\.note\(req, 'step2_locked', \{ user: u\.id \}\);/)
      && has(/'pw2fa-user:' \+ u\.id, 10, 9e5\)\) \{ TRAP\.note\(req, 'step2_locked', \{ user: u\.id \}\);/) && has(/if \(v\.why === 'bad' \|\| v\.why === 'mismatch'\) TRAP\.note\(req, 'step2_wrong', \{ user: u\.id \}\);/)
      && has(/if \(!message\) \{ TRAP\.note\(req, 'step2_wrong', \{ user: u\.id \}\);/) && has(/'pend:' \+ userId, 10, 9e5\)\) \{ TRAP\.note\(null, 'step2_locked', \{ user: userId \}\);/)
      && ['totp', 'w2fa', 'pw2fa'].every((k) => new RegExp("if \\(!rateLimit\\('" + k + ":' \\+ clientIp\\(req\\), \\d+, 9e5\\)\\) \\{ TRAP\\.note\\(req, 'login_flood'\\);").test(SRC)));
    check('  ...the wallet door (a signature that does not verify; an expired challenge is not that), and "confirm it\u2019s you" on a signed-in session',
      has(/if \(!me && String\(b\.signature \|\| ''\) && !\/request a wallet signature first\/\.test\(sig\.error\)\) \{ const aimed = findIdentity\('wallet', address\); TRAP\.note\(req, 'wallet_wrong', \{ user: aimed && aimed\.user_id \}\); \}/)
      && has(/if \(!rateLimit\('own:' \+ me\.id, 12, 9e5\)\) \{ TRAP\.note\(me\.req, 'confirm_locked', \{ user: me\.id \}\);/) && has(/\{ if \(pick\('password'\)\) TRAP\.note\(me\.req, 'confirm_wrong', \{ user: me\.id \}\); return 'enter your account password to make this change'; \}/)
      && has(/if \(!rateLimit\('factor:' \+ me\.id, 12, 9e5\)\) \{ TRAP\.note\(me\.req, 'confirm_locked', \{ user: me\.id \}\);/) && has(/if \(b && b\.code\) TRAP\.note\(me\.req, 'confirm_wrong', \{ user: me\.id \}\);/)
      && has(/if \(me\) Object\.defineProperty\(me, 'req', \{ value: req \}\);/));
    check('a session made for an admin account is recorded where every session is made', has(/\n  TRAP\.signin\(userId, ipIdxVal\);   \/\/ Break-in watch/) && SRC.indexOf('TRAP.signin(userId, ipIdxVal)') > SRC.indexOf('function createSession(') && SRC.indexOf('TRAP.signin(userId, ipIdxVal)') < SRC.indexOf('const cookieSecure'));
    check('the admin\u2019s routes, page, scripts and pitch deck count a stranger before answering 404', has(/if \(p\.startsWith\('\/api\/admin\/'\) && !isAdmin\(me\)\) TRAP\.note\(req, 'admin_probe', \{ actor: me && me\.id, detail: p \}\);/)
      && has(/TRAP\.note\(req, 'admin_probe', \{ actor: \(getUser\(req\) \|\| \{\}\)\.id, detail: isPage \? '\/admin' : '\/' \+ adminScript \}\);/) && has(/TRAP\.note\(req, 'admin_probe', \{ actor: \(getUser\(req\) \|\| \{\}\)\.id, detail: '\/pitch' \}\);/)
      && has(/'adminwatch\.js', 'adminperf\.js', 'admintrap\.js'\]\.find\(/));
    check('the country is Cloudflare\u2019s and is read only when the request really came through it', has(/countryOf: \(req\) => \{\n\s+if \(!TRUST_CF \|\| !\(TRUST_PROXY_HOPS > 0\) \|\| !peerIsTrustedProxy\(req\.socket\.remoteAddress\)\) return null;/) && has(/connOf: \(req\) => ipIdx\(req\)/));
    check('the connection is a blind index like every other: moved by a key rotation, erased after 90 days, never in a backup', KEYLIB.IDX_COLUMNS.some((x) => x.t === 'trap_events' && x.c === 'conn' && !x.where && !x.pattern && !x.json)
      && has(/function sweepIpIndexes\(t\) \{\n  TRAP\.sweep\(t\);/) && SRC.slice(SRC.indexOf('const BACKUP_SCRUB = ['), SRC.indexOf('function scrubBackup(')).includes("'UPDATE trap_events SET conn = NULL'") && T.CONN_KEEP_MS === 90 * DAY && T.KEEP_MS === 400 * DAY);
    check('a deleted account is unlinked from the record', has(/TRAP\.forget\(uid\);/));
    check('the test is the admin\u2019s, at most 6 a minute', has(/if \(p === '\/api\/admin\/trap\/test' && req\.method === 'POST'\) \{\n\s+if \(!isAdmin\(me\)\) return bad\(res, 'not found', 404\);\n\s+if \(!rateLimit\('traptest:' \+ me\.id, 6, 6e4\)\) return bad\(res, 'slow down', 429\);/));
    const A = PUB('admin.html'), AT = PUB('admintrap.js'), CSS = PUB('styles.css');
    check('the admin page has the Break-in watch section, hidden until the admin is known, both buttons described', /<section class="card adm-ov adm-trap" id="adm-trap" hidden aria-labelledby="adm-trap-h">/.test(A)
      && /id="adm-trap-test" type="button" data-tip="[^"]{8,}"/.test(A) && /id="adm-trap-refresh" type="button" data-tip="[^"]{8,}"/.test(A) && /<script src="admintrap\.js"><\/script>/.test(A) && A.indexOf('id="adm-trap"') < A.indexOf('id="adm-watch"'));
    check('  ...read once a visit and again every minute while the page is in view', /setInterval\(\(\) => \{ if \(!document\.hidden\) load\(\); \}, 60000\)/.test(AT) && /fetch\('\/api\/admin\/trap', \{ credentials: 'same-origin' \}\)/.test(AT));
    check('  ...the disabled test button says why, the "show more" button is described, and nothing the server sent is written unescaped', /testBtn\.disabled = true; testBtn\.title = 'The test is running';/.test(AT) && /id="adm-trap-all" data-tip="/.test(AT)
      && !/\+ (?:e|c|s|x|k)\.(?:detail|agent|user|actor|username|label|conn|country) \+/.test(AT));
    check('  ...a warning when two-factor is off on an admin account', /two-factor ' \+ \(x\.twofa \? 'on ✔' : 'off ⚠️'\)/.test(AT) && /Turn two-factor on in Settings → Security/.test(AT));
    check('  ...every font size in its styles keeps the text floor', (CSS.match(/\.adm-trap[^{]*\{[^}]*font-size:[^;]+;/g) || []).every((r) => /font-size: max\(var\(--text-floor\)/.test(r)));
    check('nothing here promises safety: no "never hacked", "unhackable" or "guarantee"', !/never (?:been )?hacked|unhackable|guarantee|100% (?:safe|secure)/i.test(AT + LIB + A.slice(A.indexOf('id="adm-trap"'), A.indexOf('id="adm-watch"'))));
  }

  /* ═══ 9. the words ═══ */
  {
    const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8'), AB = PUB('about.html'), WP = PUB('whitepaper.html'), LL = PUB('llms.txt'), PR = PUB('privacy.html');
    for (const [name, text] of [['the README', README], ['the About page', AB], ['the White Paper', WP], ['llms.txt', LL]])
      check(name + ' says the admin page has Break-in watch and that no password or typed name is kept', /Break-in watch/.test(text) && /no password/i.test(text.slice(text.indexOf('Break-in watch'), text.indexOf('Break-in watch') + 900)), text.indexOf('Break-in watch'));
    check('the privacy policy says what a refused sign-in leaves and for how long', /refused sign-in/i.test(PR) && /90 days/.test(PR.slice(PR.search(/refused sign-in/i), PR.search(/refused sign-in/i) + 900)) && /400 days/.test(PR.slice(PR.search(/refused sign-in/i), PR.search(/refused sign-in/i) + 900)));
    check('the README names the module, the tables and this suite', /lib\/trap\.js/.test(README) && /trap_events/.test(README) && /trap_daily/.test(README) && /tests\/trap\.mjs/.test(README));
  }
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to its end', false, e.message);
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
