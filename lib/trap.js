'use strict';
/* ===== Break-in watch: the trap for attempts on accounts =====================================================
   Owner, 2026-12-22: "add in an account penetration testing trap tester that shows if anyone is or has tried to hack
   into an account especially the the main Send admin account. Add an on going report in the admin page".

   The doors already refuse a wrong password, a wrong second step and a stranger at the admin page. This file keeps a
   record of each refusal, so the admin page can show who is trying and how often. It changes no answer: a caller gets
   exactly what they got before (the one exception is in server.js: an address that starts with two slashes is now a
   404, where it used to be read as the home page).

   WHAT IS KEPT, per attempt: when, which kind (KINDS), the account it was aimed at (when the door knows one), whether
   that account is an admin, the signed-in member who did it (admin probes only), the connection as the site's blind
   index (a keyed hash, never the address; erased after CONN_KEEP_MS), the country Cloudflare named, the family of the
   program that asked (a browser, or the first word a script calls itself), and for a scanner path or an admin probe the
   path asked for. NEVER kept: a password, a code, a signature, or the name somebody typed for an account that does not
   exist (a person sometimes types a password there); a name from DECOYS is a fixed word, so that one is kept.

   Repeats fold: the same kind from the same connection at the same account inside one clock hour is one row with a
   count (n), so a scanner asking 2,000 paths is one row, not 2,000. trap_daily keeps one count per day and kind for
   good, so the totals outlive the rows (KEEP_MS).

   Every number the report gives is a count of rows this file wrote. Before the day it was installed there is nothing
   to count, and the report says so (since). */
const HOUR = 36e5, DAY = 864e5;
const KEEP_MS = 400 * DAY;        // a row is kept this long; trap_daily keeps the day's counts after that
const CONN_KEEP_MS = 90 * DAY;    // the connection's blind index, like users.signup_ip
const MAX_ROWS = 100000;          // the oldest rows go first past this
const DETAIL_MAX = 80;

/* kind → what happened. `attempt: false` is a record of a sign-in that worked (an admin account's only). */
const KINDS = {
  login_wrong:    { attempt: true },   // an account that exists, the wrong password
  login_unknown:  { attempt: true },   // no such account
  login_flood:    { attempt: true },   // the connection ran into a sign-in limit
  trap_name:      { attempt: true },   // a sign-in as a name no member holds and break-in tools try first (DECOYS)
  step2_wrong:    { attempt: true },   // the password was right, the second step was wrong
  step2_locked:   { attempt: true },   // the account's second-step limit tripped
  wallet_wrong:   { attempt: true },   // a wallet sign-in whose signature did not verify
  confirm_wrong:  { attempt: true },   // signed in, the wrong answer to "confirm it's you"
  confirm_locked: { attempt: true },   // signed in, the limit on those answers tripped
  admin_probe:    { attempt: true },   // the admin page or an admin route, asked for by anyone who is not the admin
  trap_path:      { attempt: true },   // a path only a scanner asks for (/.env, /wp-login.php)
  admin_signin:   { attempt: false },  // a sign-in to an admin account that worked
};
const ATTEMPTS = Object.keys(KINDS).filter((k) => KINDS[k].attempt);

/* Names break-in tools try first. A sign-in as one of these, when no member holds it, is counted apart (trap_name). */
const DECOYS = new Set(['admin', 'administrator', 'root', 'superuser', 'sysadmin', 'superadmin', 'webmaster', 'postmaster', 'moderator', 'owner', 'support', 'test', 'guest', 'user', 'demo', 'sendadmin']);

/* Paths no page of this site links to and scanners ask every site for. Read against the path only (never the query),
   and never under /api/ or /u/, where a member's own name is part of the address. A match is counted; the answer is
   whatever the path always got. */
const TRAP_PATH = new RegExp([
  '^[/\\\\]{2}',                                                                                  // //x and /\x: read by a URL parser as another host's address
  '\\.(?:php\\d?|phtml|aspx?|jsp|cgi|sql|bak|old|swp|pem)(?:$|[/.])',
  '/\\.(?:env|git|svn|hg|aws|ssh|docker|kube|npmrc|htaccess|htpasswd|vscode|idea|ds_store)(?:$|[/._-])',
  '/wp-(?:admin|login|content|includes|config|json)(?:$|[/.])',
  '/(?:xmlrpc|phpmyadmin|adminer|cgi-bin|actuator|server-status|_profiler|telescope|hnap1|boaform)(?:$|[/.])',
  '/(?:config|credentials|secrets?|dump|backup)\\.(?:json|ya?ml|sql|zip|tar|gz|ini)$',
].join('|'), 'i');
function pathTrap(rawUrl) {
  const raw = String(rawUrl == null ? '' : rawUrl).split(/[?#]/)[0].slice(0, 400);
  if (!raw || raw === '/') return null;
  if (/^\/(?:api|u)\//i.test(raw)) return null;
  if (!TRAP_PATH.test(raw)) return null;
  return clean(raw);
}
const clean = (s) => String(s == null ? '' : s).replace(/[^\x20-\x7e]/g, '?').slice(0, DETAIL_MAX);

/* The family of the program that asked: 'browser', 'none' (no User-Agent at all), or the first word a script calls
   itself ("python-requests", "curl", "go-http-client"). Never the whole line. */
function agentOf(ua) {
  const s = String(ua == null ? '' : ua).trim().slice(0, 300);
  if (!s) return 'none';
  if (/(?:AppleWebKit|Gecko|Firefox|Safari)\//.test(s) && !/bot|crawl|spider|headless|scan/i.test(s)) return 'browser';
  const m = /([A-Za-z][A-Za-z0-9_-]{1,23})/.exec(s.replace(/^[A-Za-z]+\/[\d.]+ \((?:compatible; )?/, ''));
  return m ? m[1].toLowerCase() : 'other';
}

/* @param o.db          the database (node:sqlite DatabaseSync)
   @param o.now         () => ms
   @param o.connOf      (req) => the connection's blind index, or null
   @param o.countryOf   (req) => the two letters Cloudflare named, or null
   @param o.isAdminId   (userId) => is this an admin account
   @param o.adminIds    () => every admin account's id
   @param o.notify      (userId, text) => tell that member in the site's own notifications (optional)
   @param o.log         (message) => void */
function createTrap(o) {
  const db = o.db, now = o.now || Date.now, log = o.log || (() => {});
  const connOf = (req) => { try { return o.connOf ? (o.connOf(req) || null) : null; } catch { return null; } };
  const countryOf = (req) => { try { return o.countryOf ? (o.countryOf(req) || null) : null; } catch { return null; } };
  const isAdminId = (id) => { try { return !!(o.isAdminId && o.isAdminId(id)); } catch { return false; } };

  db.exec(`CREATE TABLE IF NOT EXISTS trap_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hour INTEGER NOT NULL,
    at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    user_id INTEGER,
    admin INTEGER NOT NULL DEFAULT 0,
    actor_id INTEGER,
    conn TEXT,
    country TEXT,
    agent TEXT,
    detail TEXT,
    fresh INTEGER,
    n INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS idx_trap_events_hour ON trap_events(hour, kind);
  CREATE INDEX IF NOT EXISTS idx_trap_events_at ON trap_events(last_at);
  CREATE TABLE IF NOT EXISTS trap_daily (day TEXT NOT NULL, kind TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind, admin));`);

  const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const int = (v) => (Number.isInteger(v) && v > 0 ? v : null);
  const tally = (t, kind, admin) => db.prepare('INSERT INTO trap_daily (day, kind, admin, n) VALUES (?,?,?,1) ON CONFLICT(day, kind, admin) DO UPDATE SET n = n + 1').run(dayOf(t), kind, admin);

  /* what a sign-in door saw on its way in, so the record of a sign-in that worked (made where the session is made, which
     has no request) can still name the country and the program: connection → { country, agent, t }, a few minutes long */
  const arrivals = new Map();
  function arrive(req) {
    try {
      const conn = connOf(req); if (!conn) return;
      if (arrivals.size > 2000) arrivals.clear();
      arrivals.set(conn, { country: countryOf(req), agent: agentOf(req.headers && req.headers['user-agent']), t: now() });
    } catch {}
  }

  /* One refusal. Never throws and never slows a door down by more than one small write.
     @param req   the request (null when the door has none: the connection is then unknown)
     @param kind  one of ATTEMPTS
     @param x     { user: the account aimed at, actor: the signed-in member who asked, detail: a path or a decoy name } */
  function note(req, kind, x) {
    try {
      if (!KINDS[kind] || !KINDS[kind].attempt) return false;
      x = x || {};
      const t = now(), hour = Math.floor(t / HOUR);
      const user = int(x.user), actor = int(x.actor), admin = user && isAdminId(user) ? 1 : 0;
      const conn = req ? connOf(req) : null;
      const detail = x.detail == null || x.detail === '' ? null : clean(x.detail);
      const fold = kind === 'trap_name' ? detail : null;   // each decoy name is its own row; a scanner's paths and an admin's routes fold into one
      const row = db.prepare('SELECT id FROM trap_events WHERE hour = ? AND kind = ? AND conn IS ? AND user_id IS ? AND actor_id IS ?' + (fold ? ' AND detail = ?' : '') + ' LIMIT 1')
        .get(...[hour, kind, conn, user, actor].concat(fold ? [fold] : []));
      if (row) db.prepare('UPDATE trap_events SET n = n + 1, last_at = ? WHERE id = ?').run(t, row.id);
      else db.prepare('INSERT INTO trap_events (hour, at, last_at, kind, user_id, admin, actor_id, conn, country, agent, detail, n) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)')
        .run(hour, t, t, kind, user, admin, actor, conn, req ? countryOf(req) : null, req ? agentOf(req.headers && req.headers['user-agent']) : null, detail);
      tally(t, kind, admin);
      return true;
    } catch (e) { warn(e); return false; }
  }
  let warned = false;
  function warn(e) { if (!warned) { warned = true; log('[trap] an attempt could not be recorded: ' + ((e && e.message) || e)); } }

  /* A sign-in that worked. Kept for admin accounts only. fresh: 1 when this connection has not signed in to this account
     in the time a connection is remembered (CONN_KEEP_MS), 0 when it has, NULL when that cannot be told (the first one
     ever recorded, or a connection that could not be read). Only a fresh one tells the member. */
  function signin(userId, conn, x) {
    try {
      const user = int(userId);
      if (!user || !isAdminId(user)) return null;
      const t = now(), c = conn || null;
      const any = db.prepare("SELECT 1 FROM trap_events WHERE kind = 'admin_signin' AND user_id = ? LIMIT 1").get(user);
      const seen = c ? db.prepare("SELECT 1 FROM trap_events WHERE kind = 'admin_signin' AND user_id = ? AND conn = ? LIMIT 1").get(user, c) : null;
      const fresh = !c || !any ? null : seen ? 0 : 1;
      const a = (c && arrivals.get(c)) || null, near = a && t - a.t < 10 * 60e3 ? a : null;
      db.prepare('INSERT INTO trap_events (hour, at, last_at, kind, user_id, admin, conn, country, agent, fresh, n) VALUES (?,?,?,?,?,1,?,?,?,?,1)')
        .run(Math.floor(t / HOUR), t, t, 'admin_signin', user, c, near ? near.country : null, near ? near.agent : null, fresh);
      tally(t, 'admin_signin', 1);
      if (fresh === 1 && o.notify && !(x && x.quiet)) {
        try { o.notify(user, 'Your admin account was just signed in to from a connection not seen in the past 90 days. If that was not you, change your password and end other sessions in Settings → Security.'); } catch {}
      }
      return fresh;
    } catch (e) { warn(e); return null; }
  }

  /* an account is deleted: its rows stay as counts, the link to it goes */
  function forget(userId) {
    try { db.prepare('UPDATE trap_events SET user_id = NULL WHERE user_id = ?').run(userId); db.prepare('UPDATE trap_events SET actor_id = NULL WHERE actor_id = ?').run(userId); } catch {}
  }

  function sweep(t) {
    try {
      t = t || now();
      db.prepare('UPDATE trap_events SET conn = NULL WHERE conn IS NOT NULL AND at < ?').run(t - CONN_KEEP_MS);
      db.prepare('DELETE FROM trap_events WHERE at < ?').run(t - KEEP_MS);
      db.prepare('DELETE FROM trap_events WHERE id IN (SELECT id FROM trap_events ORDER BY id DESC LIMIT -1 OFFSET ?)').run(MAX_ROWS);
    } catch {}
  }

  /* The admin page's report. Windows count a row by its latest hit (last_at); "all" is trap_daily, every day since the
     trap was installed. */
  function report() {
    const t = now();
    const marks = ATTEMPTS.map(() => '?').join(',');
    const win = (ms, extra) => db.prepare('SELECT COALESCE(SUM(n), 0) n FROM trap_events WHERE last_at >= ? AND kind IN (' + marks + ')' + (extra || '')).get(t - ms, ...ATTEMPTS).n;
    const all = (extra) => db.prepare('SELECT COALESCE(SUM(n), 0) n FROM trap_daily WHERE kind IN (' + marks + ')' + (extra || '')).get(...ATTEMPTS).n;
    const first = db.prepare('SELECT MIN(day) d FROM trap_daily').get().d || null;
    const kinds = ATTEMPTS.map((kind) => {
      const w = (ms) => db.prepare('SELECT COALESCE(SUM(n), 0) n FROM trap_events WHERE last_at >= ? AND kind = ?').get(t - ms, kind).n;
      return { kind, h24: w(DAY), d7: w(7 * DAY), d30: w(30 * DAY), all: db.prepare('SELECT COALESCE(SUM(n), 0) n FROM trap_daily WHERE kind = ?').get(kind).n };
    });
    const username = (id) => { if (!id) return null; try { const u = db.prepare('SELECT username FROM users WHERE id = ?').get(id); return u ? u.username : null; } catch { return null; } };
    const tag = (c) => (c ? String(c).slice(0, 8) : null);
    const ids = (() => { try { return (o.adminIds ? o.adminIds() : []).filter((n) => Number.isInteger(n) && n > 0); } catch { return []; } })();
    const accounts = ids.map((id) => {
      let u = null, sessions = null;
      try { u = db.prepare('SELECT username, twofa_method, deleted_at FROM users WHERE id = ?').get(id); } catch {}
      try { sessions = db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id = ? AND expires_at > ?').get(id, t).n; } catch {}
      if (!u || u.deleted_at) return null;
      const last = db.prepare("SELECT at FROM trap_events WHERE kind = 'admin_signin' AND user_id = ? ORDER BY id DESC LIMIT 1").get(id);
      return { username: u.username, twofa: !!u.twofa_method, sessions, lastSignin: last ? last.at : null };
    }).filter(Boolean);
    const lastAimed = db.prepare('SELECT last_at at, kind, country, conn, n FROM trap_events WHERE admin = 1 AND kind IN (' + marks + ') ORDER BY last_at DESC LIMIT 1').get(...ATTEMPTS);
    const signins = db.prepare("SELECT at, user_id, country, conn, agent, fresh FROM trap_events WHERE kind = 'admin_signin' ORDER BY id DESC LIMIT 20").all()
      .map((r) => ({ at: r.at, user: username(r.user_id), country: r.country, conn: tag(r.conn), agent: r.agent, fresh: r.fresh == null ? null : !!r.fresh }));
    const hours = db.prepare('SELECT hour h, SUM(n) n, SUM(CASE WHEN admin = 1 THEN n ELSE 0 END) a FROM trap_events WHERE last_at >= ? AND kind IN (' + marks + ') GROUP BY hour ORDER BY hour').all(t - 30 * DAY, ...ATTEMPTS)
      .map((r) => [r.h * HOUR, r.n, r.a]);
    const conns = db.prepare('SELECT conn, MAX(country) country, MAX(agent) agent, SUM(n) n, SUM(CASE WHEN admin = 1 THEN n ELSE 0 END) a, MAX(last_at) last, GROUP_CONCAT(DISTINCT kind) kinds FROM trap_events WHERE last_at >= ? AND conn IS NOT NULL AND kind IN (' + marks + ') GROUP BY conn ORDER BY a DESC, n DESC LIMIT 12').all(t - 30 * DAY, ...ATTEMPTS)
      .map((r) => ({ conn: tag(r.conn), country: r.country, agent: r.agent, n: r.n, admin: r.a, last: r.last, kinds: String(r.kinds || '').split(',').filter(Boolean) }));
    const events = db.prepare('SELECT at, last_at, kind, user_id, admin, actor_id, conn, country, agent, detail, fresh, n FROM trap_events ORDER BY last_at DESC, id DESC LIMIT 100').all()
      .map((r) => ({ at: r.at, last: r.last_at, kind: r.kind, n: r.n, user: username(r.user_id), admin: !!r.admin, actor: username(r.actor_id), conn: tag(r.conn), country: r.country, agent: r.agent, detail: r.detail, fresh: r.fresh == null ? null : !!r.fresh }));
    return {
      at: t, since: first, keepDays: Math.round(KEEP_MS / DAY), connDays: Math.round(CONN_KEEP_MS / DAY),
      totals: { h24: win(DAY), d7: win(7 * DAY), d30: win(30 * DAY), all: all() },
      admin: {
        accounts, signins,
        aimed: { h24: win(DAY, ' AND admin = 1'), d7: win(7 * DAY, ' AND admin = 1'), d30: win(30 * DAY, ' AND admin = 1'), all: all(' AND admin = 1') },
        last: lastAimed ? { at: lastAimed.at, kind: lastAimed.kind, country: lastAimed.country, conn: tag(lastAimed.conn), n: lastAimed.n } : null,
      },
      kinds, hours, conns, events,
    };
  }

  /* "Test the traps": every detector is run once with a made-up attempt through the same recorder the doors use, the
     report is read to see that it shows up (and, aimed at the admin's own account, that it is flagged), and all of it is
     rolled back. Nothing is attacked and nothing is kept. */
  function selfTest(req, adminId) {
    const out = [];
    const cases = [
      ['login_wrong', 'A wrong password on the admin account', { user: adminId }, true],
      ['login_unknown', 'A sign-in as an account that does not exist', {}, false],
      ['trap_name', 'A sign-in as a decoy name (admin)', { detail: 'admin' }, false],
      ['login_flood', 'A connection that hits the sign-in limit', {}, false],
      ['step2_wrong', 'A wrong second step on the admin account', { user: adminId }, true],
      ['step2_locked', 'The second-step limit tripping on the admin account', { user: adminId }, true],
      ['wallet_wrong', 'A wallet sign-in that does not verify', {}, false],
      ['confirm_wrong', 'A wrong answer to "confirm it\u2019s you"', { user: adminId }, true],
      ['confirm_locked', 'The limit on those answers tripping', { user: adminId }, true],
      ['admin_probe', 'A stranger asking for an admin route', { detail: '/api/admin/overview' }, false],
      ['trap_path', 'A scanner path (/.env)', { detail: '/.env' }, false],
    ];
    db.exec('SAVEPOINT trap_selftest');
    try {
      for (const [kind, label, x, aimed] of cases) {
        const a = report();
        const one = note(req, kind, x), two = note(req, kind, x);
        const b = report();
        const ka = a.kinds.find((k) => k.kind === kind), kb = b.kinds.find((k) => k.kind === kind);
        const counted = one && two && kb.h24 === ka.h24 + 2 && kb.all === ka.all + 2 && b.totals.h24 === a.totals.h24 + 2;
        const flagged = b.admin.aimed.h24 === a.admin.aimed.h24 + (aimed ? 2 : 0);
        const shown = b.events.some((e) => e.kind === kind && e.n >= 2);
        out.push({ kind, label, ok: !!(counted && flagged && shown), aimed });
      }
      { const a = report(); const f = signin(adminId, 'selftest-' + now(), { quiet: true }); const b = report();
        out.push({ kind: 'admin_signin', label: 'A sign-in to the admin account from a new connection', ok: b.admin.signins.length >= 1 && b.admin.signins[0].conn === 'selftest' && (a.admin.signins.length ? f === 1 : f === null) && b.totals.h24 === a.totals.h24, aimed: true }); }
      out.push({ kind: 'path', label: 'The scanner-path list catches //.env, /wp-login.php and /.git/config, and leaves /scanner and /u/x.php alone',
        ok: !!pathTrap('//.env') && !!pathTrap('/wp-login.php') && !!pathTrap('/.git/config') && !pathTrap('/scanner') && !pathTrap('/u/x.php') && !pathTrap('/api/config'), aimed: false });
    } catch (e) { out.push({ kind: 'error', label: 'The test itself failed: ' + String((e && e.message) || e).slice(0, 160), ok: false, aimed: false }); }
    try { db.exec('ROLLBACK TO trap_selftest'); db.exec('RELEASE trap_selftest'); } catch (e) { out.push({ kind: 'cleanup', label: 'The made-up attempts could not be removed: ' + String((e && e.message) || e).slice(0, 160), ok: false, aimed: false }); }
    return { at: now(), ok: out.every((r) => r.ok), checks: out };
  }

  return { note, signin, arrive, forget, sweep, report, selfTest, pathTrap, isDecoy: (name) => DECOYS.has(String(name || '').trim().toLowerCase()) };
}

module.exports = { createTrap, pathTrap, agentOf, KINDS, ATTEMPTS, DECOYS, KEEP_MS, CONN_KEEP_MS, MAX_ROWS };
