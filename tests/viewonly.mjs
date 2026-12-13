/* 👀 $GWC is being sunset (owner, 2026-12-13): shown, never sold, and everything it gave a member locked into their account.
   1. One list of view-only coins, the same in lib/viewonly.js and in the three browser files that draw a token.
   2. The lock, with server.js's own functions on a database in memory: what the wallets held AT the freeze block counts for the
      boost and the clocks whatever the member does with it since; buying more adds nothing; one wallet is locked into one account.
   3. The trading history the admin page keeps, from hand-made Transfers, matched to members.
   4. Members are told once, in plain words, and the pages say the same.
   5. A running server refuses everything that would lead to a trade, and still answers the facts. Everything made is deleted. */
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gatePass, cleanupGatePass } from './gatepass.mjs';
import { DB_PATH, ROOT, SERVER_JS } from './_paths.mjs';
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const req = createRequire(import.meta.url), VO = req(path.join(ROOT, 'lib', 'viewonly.js')), SK = req(path.join(ROOT, 'lib', 'swapkit.js')), CF = req(path.join(ROOT, 'lib', 'contractfacts.js'));
const SRC = readFileSync(SERVER_JS, 'utf8'), pub = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const results = [], check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const GWC = '0x61339f11384dde4b2dc3a33e75b4dc23cc620f22', SEND = '0xa40a9c0e2e9bf7a3b9deb9ebed2b59e77d01e105', DAY = 864e5, E18 = 10n ** 18n, FZ = VO.FREEZE;
const A = (n) => '0x' + String(n).padStart(40, '0');

/* ═══ 1. one list ═══ */
check('$GWC is the one view-only coin, frozen at block 137,329,285 (3:45 PM EST, 2026-12-13)', Object.keys(VO.VIEW_ONLY).join() === GWC && FZ.block === 137329285 && FZ.at === Date.parse('2026-12-13T15:45:00-05:00') && /^0x[0-9a-f]{64}$/.test(FZ.hash));
for (const [f, name] of [['swapkit.js', 'VIEW_ONLY'], ['newpairs.js', 'VIEW_ONLY'], ['tracker.js', 'TRK_VIEW_ONLY']]) {
  const m = new RegExp('const ' + name + " = \\[([^\\]]*)\\];").exec(pub(f)), list = m ? [...m[1].matchAll(/'(0x[0-9a-f]{40})'/g)].map((x) => x[1]) : [];
  check('  ...public/' + f + ' carries the same list', list.join() === Object.keys(VO.VIEW_ONLY).join(), list.join());
}
check('only on its own chain, in any letter case; $SEND is not on it', VO.isViewOnly('robinhood', GWC.toUpperCase().replace('0X', '0x')) && VO.isViewOnly(null, GWC) && !VO.isViewOnly('ethereum', GWC) && !VO.isViewOnly('robinhood', SEND) && !VO.isViewOnly('robinhood', '') && !VO.isViewOnly('robinhood', 'constructor'));
{
  const pages = ['index', 'tracker', 'newpairs', 'dex', 'market', 'communities', 'community', 'about', 'whitepaper', 'dashboard', 'u', 'squad', 'squads', 'arcade', 'terms', 'privacy', 'developers', 'invite', 'admin'].flatMap((n) => { try { return [[n + '.html', pub(n + '.html')]]; } catch { return []; } });
  const scripts = ['chain.js', 'swapkit.js', 'newpairs.js', 'tracker.js', 'sendcall.js', 'watchlist.js', 'gamify.js', 'communities.js', 'community.js', 'squad.js', 'profile.js', 'app.js', 'auth.js'].map((n) => [n, pub(n)]);
  const bad = [...pages, ...scripts].filter(([, t]) => /GenerationalWealthCoin\.com|t\.me\/Generational|dexscreener\.com\/robinhood\/0x[0-9a-f]{40}[^"']*["'][^>]*>[^<]*GWC|app\.uniswap\.org[^"'\s]*61339f11/i.test(t)).map(([n]) => n);
  check('no page or script links the coin’s own site, its Telegram, or a place to trade it', pages.length >= 14 && !bad.length, pages.length + ' pages; ' + bad.join());
}

check('no page offers a Send Call or a new pin on it: every button that makes one asks first', /SwapKit\.viewOnly\('robinhood', tok\)\) return '';/.test(pub('compose.js'))
  && (pub('newpairs.js').match(/if \(!on && viewOnlyOf\(p\)\) return '';/g) || []).length === 2 && /liq >= CALL_MIN_LIQ\) \|\| viewOnlyOf\(p\)\) return '';/.test(pub('newpairs.js')) && /r\.liq >= CALL_MIN_LIQ && !shown\)/.test(pub('newpairs.js')) && /shown && !pinOn \? ''/.test(pub('newpairs.js')));

/* ═══ 2. the lock ═══ */
{
  const R = (block, i, from, to, value) => ({ block, i, from, to, value: value * E18 });
  const rows = [R(10, 0, A(9), A(1), 100n), R(10, 0, A(9), A(1), 100n), R(11, 0, A(1), A(2), 40n), R(12, 0, A(1), A(9), 10n), R(20, 0, A(9), A(1), 999n)];
  check('what a wallet held at a block: in minus out, a repeated row once, nothing after the block', VO.heldAt(rows, [A(1)], 12) === 50n * E18 && VO.heldAt(rows, [A(1)], 11) === 60n * E18 && VO.heldAt(rows, [A(1)], 9) === 0n);
  check('  ...a move between two of their wallets changes nothing', VO.heldAt(rows, [A(1), A(2)], 12) === 90n * E18);
}
const fnSrc = (name) => { for (const re of ['(?:async )?function ' + name + '\\([^\\n]*\\) \\{[^\\n]*\\}(?: *//[^\\n]*)?(?=\\n)', '(?:async )?function ' + name + '\\([^\\n]*\\) \\{[^\\n]*\\n[\\s\\S]*?\\n\\}(?=\\n)', 'const ' + name + ' = [\\s\\S]*?;(?: *//[^\\n]*)?(?=\\n)']) { const m = new RegExp('\\n(' + re + ')').exec(SRC); if (m) return m[1]; } return null; };
const LIFT = ['gwcAtFreeze', 'gwcLockedWei', 'gwcLockIn', 'gwcLockedView', 'salesThatCount', 'dhStreakNext', 'holdDaysOf', 'gwcDaysOf', 'refreshHolder', 'qualGwcBp', 'retireHouseSquad', 'tellSunset'];
const missing = LIFT.filter((n) => !fnSrc(n));
check('the lock can be lifted out of server.js', !missing.length, missing.join());
if (!missing.length) {
  const mem = new DatabaseSync(':memory:'); let NOW = FZ.at + 3 * DAY;
  const table = (t) => new RegExp('CREATE TABLE IF NOT EXISTS ' + t + ' \\([\\s\\S]*?\\n\\);').exec(SRC)[0].replace(/ REFERENCES users\(id\) ON DELETE CASCADE/g, '');
  mem.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, system INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER);
    CREATE TABLE squads (id INTEGER PRIMARY KEY, gate_token TEXT, official INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE dh_moves (id INTEGER PRIMARY KEY, user_id INTEGER, token TEXT, status TEXT, sale_at INTEGER, applied INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE holder_state (user_id INTEGER PRIMARY KEY, score_bp INTEGER, base_bp INTEGER, send_tok REAL, gwc_tok REAL, send_bp INTEGER, gwc_bp INTEGER, streak_start INTEGER, gwc_streak_start INTEGER, gwc_base_bp INTEGER,
      send_usd REAL, gwc_usd REAL, send_qual INTEGER, gwc_qual INTEGER, last_check INTEGER, updated_at INTEGER, paused_at INTEGER, paused_ms INTEGER, gwc_paused_at INTEGER, gwc_paused_ms INTEGER);`);
  mem.exec(table('gwc_lock'));
  const wallets = new Map(), bal = new Map(), tape = [], verdict = new Map(), said = [], resets = []; let through = FZ.block + 10, bi = 0;
  const bidx = (s) => 'I:' + s, TOK = { SEND, GWC };
  const ENV = { db: mem, VO, TOK, bidx, encField: (s) => 'E:' + s, decField: (s) => String(s).slice(2), now: () => NOW, DAY_MS: DAY, MAX_LINKED_WALLETS: 5, MIN_HOLD_USD: 100, OG_DUST: 1,
    TAPE_LIB: { transfersThrough: () => through, tapeRows: (d, t, o) => tape.filter((r) => (r.from === o.wallet || r.to === o.wallet) && r.block <= o.toBlock) },
    walletAddresses: (id) => wallets.get(id) || [], erc20Balance: async (t, a) => bal.get(t + a) || 0n, totalSupply: async () => 10n ** 9n * E18, guardedPriceUsd: async () => null,
    boughtVerdict: (id, t) => { const v = verdict.get(id + t); return v === undefined ? null : v; }, boughtView: () => null, dhResolve: async () => {}, dhPauseHolder: () => {}, dhResetNotice: (id, r) => resets.push([id, r]),
    checkProbation: () => {}, ogAfterHolderRead: () => {}, ogPauseWatch: () => {}, holderMultiplier: () => 1, diamondInfo: () => null, effHoldDays: () => 0, notify: (id, e, text, kind, x, link) => said.push({ id, e, text, kind, link }), console: { log() {}, error(m) { said.push({ error: m }); } } };
  const L = new Function(...Object.keys(ENV), LIFT.map(fnSrc).join('\n') + '\nreturn { ' + LIFT.join(', ') + ' };')(...Object.values(ENV));
  const got = (a, n, block) => tape.push({ block, i: ++bi, from: A(99), to: a, value: BigInt(n) * E18 });
  const row = (id) => mem.prepare('SELECT * FROM holder_state WHERE user_id = ?').get(id);
  const member = (id, a, gwc, block = FZ.block - 5) => { mem.prepare('INSERT INTO users (id) VALUES (?)').run(id); wallets.set(id, [a]); if (gwc) { got(a, gwc, block); bal.set(GWC + a, BigInt(gwc) * E18); } };

  member(1, A(1), 5_000_000); verdict.set(1 + GWC, true);
  const h1 = await L.refreshHolder(1), r1 = row(1);
  check('a member whose $GWC counts is locked in on the next read: 5M of 1B is 0.5% of supply', h1.gwcLocked && h1.gwcLocked.tokens === 5_000_000 && h1.gwcLocked.block === FZ.block && r1.gwc_bp === 5000 && r1.gwc_qual === 1, JSON.stringify(h1.gwcLocked) + r1.gwc_bp);
  check('  ...the amount is stored encrypted, beside a blind index of the wallet, never the address', (() => { const x = mem.prepare('SELECT * FROM gwc_lock').all(); return x.length === 1 && x[0].addr_idx === 'I:' + A(1) && x[0].amount_enc.startsWith('E:') && /\['gwc_lock', *'amount_enc'\]/.test(readFileSync(path.join(ROOT, 'lib', 'keys.js'), 'utf8')) && /t: *'gwc_lock', *c: *'addr_idx'/.test(readFileSync(path.join(ROOT, 'lib', 'keys.js'), 'utf8')); })());
  const clock = r1.streak_start, gclock = r1.gwc_streak_start;
  bal.set(GWC + A(1), 0n); verdict.set(1 + GWC, false);
  mem.prepare("INSERT INTO dh_moves (user_id, token, status, sale_at) VALUES (1, 'GWC', 'sale', ?)").run(FZ.at + DAY); NOW += 30 * DAY;
  const h2 = await L.refreshHolder(1), r2 = row(1);
  check('they sell every $GWC: the boost’s share, the qualifying mark and both clocks stay as they were', r2.gwc_tok === 0 && r2.gwc_bp === 5000 && r2.gwc_qual === 1 && r2.streak_start === clock && r2.gwc_streak_start === gclock && !r2.paused_at && !r2.gwc_paused_at && !resets.length, JSON.stringify(r2));
  check('  ...and the clocks went on: 30 more days held', Math.round(h2.holdDays - h1.holdDays) === 30 && Math.round(h2.gwcDays - h1.gwcDays) === 30, h1.holdDays + ' → ' + h2.holdDays);
  bal.set(GWC + A(1), 400_000_000n * E18); got(A(1), 400_000_000, FZ.block + 50); verdict.set(1 + GWC, true);
  await L.refreshHolder(1); const r3 = row(1);
  check('they buy 400M more: it adds nothing', r3.gwc_bp === 5000 && r3.gwc_tok === 400_000_000, r3.gwc_bp);
  mem.prepare("INSERT INTO dh_moves (user_id, token, status, sale_at) VALUES (1, 'SEND', 'sale', ?)").run(NOW - 1000);
  await L.refreshHolder(1);
  check('a $SEND sale still resets the clock, as it always did', resets.length === 1 && row(1).streak_start > clock, JSON.stringify(resets));
  check('only a $GWC sale made after the freeze is let off; one made before still counts', L.salesThatCount([{ token: 'GWC', sale_at: FZ.at + 1 }, { token: 'GWC', sale_at: FZ.at - 1 }, { token: 'SEND', sale_at: FZ.at + 1 }]).length === 2);

  member(2, A(2), 0); wallets.set(2, [A(1)]); verdict.set(2 + GWC, true); wallets.set(1, [A(3)]);
  await L.refreshHolder(2);
  check('the same wallet linked to a second account later locks nothing in there', L.gwcLockedWei(2) === null && L.gwcLockedWei(1) === 5_000_000n * E18);
  member(3, A(4), 7_000_000, FZ.block + 1); verdict.set(3 + GWC, true); await L.refreshHolder(3);
  check('bought one block after the freeze: nothing is locked in', L.gwcLockedWei(3) === null);
  member(4, A(5), 8_000_000); verdict.set(4 + GWC, false); await L.refreshHolder(4);
  check('a holding that never counted ($100 bought: no) is not locked in, and still counts for nothing', L.gwcLockedWei(4) === null && row(4).gwc_qual === 0);
  member(5, A(6), 9_000_000); verdict.set(5 + GWC, true); through = FZ.block - 1; await L.refreshHolder(5);
  const early = L.gwcLockedWei(5), bpEarly = row(5).gwc_bp; through = FZ.block; await L.refreshHolder(5);
  check('until the ledger is read to the freeze block nothing is guessed: the holding now is used, then locked in', early === null && bpEarly === 9000 && L.gwcLockedWei(5) === 9_000_000n * E18);

  /* ═══ 4a. told once; the house squad steps down ═══ */
  mem.prepare('INSERT INTO users (id, system) VALUES (90, 1)').run(); mem.prepare('INSERT INTO users (id, deleted_at) VALUES (91, 5)').run();
  L.tellSunset(); const first = said.length; L.tellSunset();
  check('every live member gets one note, the site’s own account and deleted ones none, and a restart never repeats it', first === 5 && said.length === 5 && said.every((s) => s.text === VO.SUNSET_SAY && s.link === '/about#sunset'), JSON.stringify(said.map((s) => s.id || s.error)));
  mem.prepare('INSERT INTO squads (id, gate_token, official) VALUES (1, ?, 1), (2, ?, 1)').run(GWC, SEND); L.retireHouseSquad();
  check('the $GWC house squad is no longer the site’s own; another one would stay', mem.prepare('SELECT group_concat(official) g FROM (SELECT official FROM squads ORDER BY id)').get().g === '0,1');
  mem.close();
}

/* ═══ 3. the history kept for the owner ═══ */
{
  const POOL = A(50), X = (block, i, tx, from, to, v) => ({ block, i, tx, from, to, value: v });
  const rows = [X(10, 0, 't1', POOL, A(1), 100n), X(20, 0, 't2', A(1), A(51), 5n), X(20, 1, 't2', A(1), POOL, 55n), X(30, 0, 't3', A(1), A(2), 20n), X(40, 0, 't4', POOL, A(2), 7n)];
  const h = VO.tradeHistory(rows, { pool: POOL, skip: [A(51)], who: (a) => (a === A(1) ? { id: 1, username: 'ann' } : null), timeOf: (b) => (b === 40 ? null : b * 1000), freeze: 25 });
  check('every trade is kept, newest first: bought, sold, sent, received', h.trades.map((t) => t.kind + ':' + t.wallet.slice(-1) + ':' + t.wei).join(' ') === 'buy:2:7 in:2:20 out:1:20 sell:1:60 buy:1:100', h.trades.map((t) => t.kind + t.wallet.slice(-1) + t.wei).join(' '));
  const m = h.members[0];
  check('  ...matched to the member who linked the wallet, with what they held at the freeze and hold now', h.members.length === 1 && m.username === 'ann' && m.bought === 100n && m.sold === 60n && m.movedOut === 20n && m.atFreeze === 40n && m.held === 20n && m.wallets === 1, JSON.stringify(m, (k, v) => (typeof v === 'bigint' ? String(v) : v)));
  check('  ...a time that was never read is null, never zero', h.trades[0].at === null && h.trades[1].at === 30000);
  check('  ...and both lists are in the admin data library', /id: 'gwc_members'/.test(SRC) && /id: 'gwc_trades'/.test(SRC));
}

/* ═══ 4b. the pages say it ═══ */
{
  const about = pub('about.html'), wp = pub('whitepaper.html'), text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  check('About and the White Paper each have a section on the sunset that the note links to', /id="sunset"/.test(about) && /id="sunset"/.test(wp) && /sunsetting \$GWC/i.test(README));
  for (const [n, t] of [['About', text(about.slice(about.indexOf('id="sunset"'), about.indexOf('id="sunset"') + 4000))], ['the White Paper', text(wp.slice(wp.indexOf('id="sunset"'), wp.indexOf('id="sunset"') + 5000))]]) {
    check('  ...' + n + ' says what changed, that it is locked in, and the 5% tax to one wallet', /sunsetting/i.test(t) && /locked/i.test(t) && /5%/.test(t) && /one wallet/i.test(t) && /renounced/i.test(t), t.slice(0, 160));
  }
  check('the same tax rule for every coin: 5% or more is flagged, word for word on the page and the server', /High trading tax/.test(pub('newpairs.js')) && /High trading tax/.test(readFileSync(path.join(ROOT, 'lib', 'contractfacts.js'), 'utf8')) && typeof CF === 'object');
  check('nothing here tells anyone to buy or to sell', [VO.SUNSET_SAY, VO.NOSWAP_SAY, VO.NOCALL_SAY, VO.CLOSED_SAY, VO.NOGATE_SAY, VO.NOLEAN_SAY].every((s) => !/\b(buy now|should (buy|sell)|sell (it|now|your))\b/i.test(s)) && VO.SUNSET_SAY.length <= 240);
}

/* ═══ 5. a running server ═══ */
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const tag = randomBytes(3).toString('hex'); let uid = 0;
try {
  const GATE = await gatePass(BASE), sid = 'tok_vo_' + randomBytes(8).toString('hex');
  db.prepare('INSERT INTO users (username, created_at, avatar, holder_verified_at, holder_state) VALUES (?,?,?,?,?)').run('__vo_' + tag, Date.now(), '🧪', Date.now(), 'ok');
  uid = db.prepare('SELECT id FROM users WHERE username = ?').get('__vo_' + tag).id;
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(sid).digest('hex'), uid, Date.now(), Date.now() + DAY);
  const api = async (p, o = {}) => { const r = await fetch(BASE + p, { method: o.body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: GATE + '; sid=' + sid }, body: o.body ? JSON.stringify(o.body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  const call = await api('/api/calls', { body: { token: GWC, text: 'x' } });
  check('a new Send Call on $GWC is refused, and says why', call.status === 403 && call.j.error === VO.NOCALL_SAY, call.status + ' ' + JSON.stringify(call.j));
  const q = await api('/api/swap/quote?chain=robinhood&token=' + GWC + '&amount=0.01'), qs = JSON.stringify(q.j);
  check('no swap is quoted', !/"(amountOut|out|minOut)":"?\d/.test(qs) && /view only/i.test(qs), q.status + ' ' + qs.slice(0, 200));
  const b = await api('/api/swap/build', { body: { chain: 'robinhood', token: GWC, amount: '0.01', from: A(1) } }), bs = JSON.stringify(b.j);
  check('  ...or built, for anyone asking the route directly', !/"data":"0x/.test(bs) && b.status !== 200 || /view only/i.test(bs), b.status + ' ' + bs.slice(0, 200));
  const lean = await api('/api/predict/pool?chain=robinhood&tf=1h&token=' + GWC + '&pair=' + GWC);
  check('no prediction is drawn on its chart', lean.status === 200 && JSON.stringify(lean.j).includes(VO.NOLEAN_SAY), lean.status + ' ' + JSON.stringify(lean.j).slice(0, 160));
  const had = db.prepare('SELECT id FROM communities WHERE token_addr = ? COLLATE NOCASE').get(GWC);
  if (!had) { const c = await api('/api/communities', { body: { token: GWC } }); check('no community can be started on it', c.status === 403 && /view only/.test(c.j.error || ''), c.status + ' ' + JSON.stringify(c.j)); }
  else { const c = await api('/api/communities/' + had.id + '/join', { body: {} }); check('its community takes no new member', c.status === 403 && /closed to new members/.test(c.j.error || ''), c.status + ' ' + JSON.stringify(c.j)); }
  const camp = await api('/api/og/campaign');
  check('the OG rules served: what each tier needed, and that every tier is kept on $SEND alone', camp.status === 200 && camp.j.needs['3'].join() === 'SEND,GWC' && [1, 2, 3, 4].every((t) => camp.j.keeps[t].join() === 'SEND') && JSON.stringify(camp.j.frozen).includes(String(FZ.block)), JSON.stringify(camp.j && [camp.j.keeps, camp.j.frozen]));
  let told = null; for (let i = 0; i < 24 && !told; i++) { try { told = db.prepare("SELECT 1 FROM site_notices WHERE id = 'gwc-sunset'").get(); } catch {} if (!told) await new Promise((ok) => setTimeout(ok, 250)); }   // 2.5 s after the start
  check('the boot wrote down that the note went out, without waiting for the chain', !!told);
  check('no community or squad on $GWC is marked as the site’s own', !db.prepare('SELECT 1 FROM communities WHERE token_addr = ? COLLATE NOCASE AND official = 1').get(GWC) && !db.prepare('SELECT 1 FROM squads WHERE gate_token = ? COLLATE NOCASE AND official = 1').get(GWC));
} catch (e) { check('the suite ran to the end', false, e.message + ' ' + (e.stack || '').split('\n')[1]); }
finally {
  if (uid) for (const t of ['sessions', 'notifications', 'points_events', 'holder_state', 'gwc_lock']) { try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(uid); } catch {} }
  if (uid) try { db.prepare('DELETE FROM users WHERE id = ?').run(uid); } catch {}
  cleanupGatePass(); db.close();
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
