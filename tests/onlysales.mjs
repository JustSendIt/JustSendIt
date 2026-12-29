/* Only a SALE is punished (owner, 2026-12-12: "Yes, only sales").
   Three rules take something from a member when their $SEND goes: the first-day window (checkGateHold), the hold after buying out
   of read-only (checkProbation) and the OG badge (refreshHolder → ogAfterHolderRead, ogPauseWatch). Each used to read a lower
   balance as a sale. Now only a sale Diamond Hands has confirmed counts; coins that moved pause the rule, and their return
   resumes it; anything not known yet is never a sale.
   The real code is lifted out of server.js as it is — the ledger's eye (dhLedgerHook), the receipt check (dhResolveRun), dhSince,
   the three rules and refreshHolder — and run against a small made-up chain: transactions with real-shaped Transfer logs and
   $SEND's 1% fee, live balances, a ledger that can fall behind and a node that can go down. No server, no real chain, no real
   member. ONLYSALES_SRC=<an older server.js> runs the same story on older code (where a lower balance is a sale). */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { SERVER_JS, ROOT } from './_paths.mjs';

const SRC = readFileSync(process.env.ONLYSALES_SRC || SERVER_JS, 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const story = async (name, fn) => { try { await fn(); } catch (e) { check(name + ' ran to the end', false, (e && e.message) + ' ' + String((e && e.stack) || '').split('\n')[1]); } };

const HOUR = 36e5, DAY = 24 * HOUR;
const TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const WETH = '0x0bd7d308f8e1639fab988df18a8011f41eacad73', USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const ZERO = '0x' + '0'.repeat(40), DEAD = '0x000000000000000000000000000000000000dead';
const SEND = '0xa40a9c0e2e9bf7a3b9deb9ebed2b59e77d01e105', GWC = '0x61339f11384dde4b2dc3a33e75b4dc23cc620f22';
const POOL = { SEND: '0xf30bb531d0255969be155533abac34b22bd63414', GWC: '0x22df73eef683a93680dff3b51fdf3ee91e7352d9' };
const BATCH = '0x' + 'ba7c'.repeat(10);   // a batch-send contract
let nAddr = 0x1000; const addr = () => '0x' + 'c0de'.repeat(8) + (++nAddr).toString(16).padStart(8, '0');

/* ── the code, as it stands in server.js ── */
const fnSrc = (name) => {
  for (const re of ['(?:async )?function ' + name + '\\([^\\n]*\\) \\{[^\\n]*\\}(?: *//[^\\n]*)?(?=\\n)', '(?:async )?function ' + name + '\\([^\\n]*\\) \\{[^\\n]*\\n[\\s\\S]*?\\n\\}(?=\\n)', 'const ' + name + ' = [\\s\\S]*?;(?: *//[^\\n]*)?(?=\\n)']) {
    const m = new RegExp('\\n(' + re + ')').exec(SRC); if (m) return m[1];
  }
  return null;
};
const NEED = ['receiptLegs', 'sentBy', 'tradeLegs', 'dhInfo', 'dhSeen', 'dhHead', 'dhFollowGet', 'dhFollowPut', 'dhFollowDrop', 'dhFollowUse', 'dhFollowAdd', 'dhFollowLeaving', 'dhPauseHolder', 'dhLedgerHook', 'ledgerBalances',
  'dhPassedOn', '_poolishCache', 'dhIsPoolish', 'dhIsPoolishRead', 'dhCatchUp', 'dhSaleTime', 'dhForwarded', 'dhLetGo', 'dhResolveRun', 'dhResolve', 'dhResetNotice', 'dhStreakNext', 'holdDaysOf', 'gwcDaysOf',
  'walletAddresses', 'humanDur', 'redeemHoldMs', 'flagUser', 'checkProbation', 'checkGateHold', 'refreshHolder', 'probationOf', 'gwcAtFreeze', 'gwcLockedWei', 'gwcLockIn', 'gwcLockedView', 'salesThatCount',
  'OG_BONUS', 'OG_DIAMOND_MULT', 'OG_LAUNCH', 'OG_TIER', 'OG_TIER_MULT', 'OG_TIER_NAME', 'OG_TIER_NEEDS', 'OG_TIER_KEEPS', 'OG_DUST', 'OG_DUST_WEI',
  'ogTierForBuy', 'ogNeeds', 'ogSoldOut', 'ogLoss', 'ogCapped', 'ogDropPick', 'ogDropText', 'ogRevokedText', 'ogPausedText', 'ogGwcPausedText', 'ogPausedDropText', 'ogPauseRevokedText', 'ogAfterHolderRead', 'ogLeaveVerdict', 'ogLeaveOutcome', 'ogOnLeave', 'ogRequalSoon'];
// what "only sales" added: absent from older code, where the sweep's own steps stand in for holdsRead
const NEW = ['dhSince', 'holdStep', 'MOVE_FEES', 'OG_SOLD_SLACK', 'ogSoldCoin', 'ogSeen', 'ogWatchOf', 'ogRec', 'ogPauseSold', 'ogPauseWatch', 'ogMovedText', 'ogGwcMovedText', 'ogBackText', 'holdsRead', 'gateHoldOf', 'probationLinkFloor'];
const missing = NEED.filter((n) => !fnSrc(n)), absent = NEW.filter((n) => !fnSrc(n));
check('the rules and the detector can be lifted out of server.js', !missing.length, missing.join(', '));
check('the rules ask one place what was sold and what moved (dhSince, holdStep, ogSoldCoin)', !absent.length, 'absent: ' + absent.join(', '));

/* ── the world ── */
let NOW = 1_800_000_000_000;
const db = new DatabaseSync(':memory:');
const table = (name) => { const m = new RegExp('CREATE TABLE IF NOT EXISTS ' + name + ' \\([\\s\\S]*?\\n\\);').exec(SRC); if (!m) throw new Error('no table ' + name); return m[0].replace(/REFERENCES users\(id\) ON DELETE CASCADE/g, ''); };
db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, system INTEGER NOT NULL DEFAULT 0, strikes INTEGER NOT NULL DEFAULT 0, restrict_level INTEGER NOT NULL DEFAULT 0, restrict_reason TEXT, restricted_until INTEGER NOT NULL DEFAULT 0, flagged_at INTEGER,
  redeem_base_send REAL, redeem_dur INTEGER NOT NULL DEFAULT 0, redeem_mult REAL, redeem_hold_until INTEGER NOT NULL DEFAULT 0, redeem_floor REAL NOT NULL DEFAULT 0, redeem_since INTEGER,
  redeem_from INTEGER, redeem_paused_at INTEGER NOT NULL DEFAULT 0, redeem_low REAL,
  gate_hold_until INTEGER NOT NULL DEFAULT 0, gate_floor REAL NOT NULL DEFAULT 0, gate_wallets TEXT, gate_from INTEGER, gate_paused_at INTEGER NOT NULL DEFAULT 0, gate_low REAL, holder_verified_at INTEGER,
  og INTEGER NOT NULL DEFAULT 0, og_tier INTEGER NOT NULL DEFAULT 0, og_revoked INTEGER NOT NULL DEFAULT 0, og_buy_ms INTEGER NOT NULL DEFAULT 0, og_requal INTEGER NOT NULL DEFAULT 0, og_cap INTEGER NOT NULL DEFAULT 0,
  og_lift INTEGER NOT NULL DEFAULT 0, og_paused_tier INTEGER NOT NULL DEFAULT 0, og_paused_at INTEGER NOT NULL DEFAULT 0, og_watch TEXT);
  CREATE TABLE identities (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, type TEXT, identifier TEXT, identifier_enc TEXT, linked_at INTEGER);
  CREATE TABLE holder_balances (token_addr TEXT, wallet TEXT, balance TEXT, positive INTEGER, PRIMARY KEY (token_addr, wallet));
  CREATE TABLE holder_index (token_addr TEXT PRIMARY KEY, last_block INTEGER, updated_at INTEGER);
  CREATE TABLE holder_state (user_id INTEGER PRIMARY KEY, score_bp INTEGER, base_bp INTEGER, send_tok REAL, gwc_tok REAL, send_bp INTEGER, gwc_bp INTEGER, streak_start INTEGER, gwc_streak_start INTEGER, gwc_base_bp INTEGER,
    send_usd REAL, gwc_usd REAL, send_qual INTEGER, gwc_qual INTEGER, last_check INTEGER, updated_at INTEGER, paused_at INTEGER, paused_ms INTEGER, gwc_paused_at INTEGER, gwc_paused_ms INTEGER);`);
db.exec(table('dh_seen')); db.exec(table('dh_follow')); db.exec(table('dh_moves')); db.exec(table('gwc_lock'));

const enc = (s) => (s == null ? null : 'E:' + s), dec = (s) => (s && String(s).startsWith('E:') ? String(s).slice(2) : s || null), bidx = (s) => 'I:' + String(s).toLowerCase();
const E18 = 10n ** 18n, wei = (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
const live = new Map(), receipts = new Map(), blockTime = new Map(), notes = [], CODE = new Set([BATCH, SEND, GWC, WETH, USDG, POOL.SEND, POOL.GWC]);
let blk = 1000, li = 0, unread = [], nodeDown = false, receiptsDown = false;
const bal = (tok, a) => live.get(tok + a) || 0n, put = (tok, a, v) => live.set(tok + a, v);
const rpc = async (method, p) => {
  if (nodeDown) throw new Error('node down');
  if (method === 'eth_getCode') return CODE.has(p[0]) ? '0x6080' : '0x';
  if (method === 'eth_call') throw new Error('execution reverted');
  if (method === 'eth_getLogs') { const q = p[0], lo = parseInt(q.fromBlock, 16), hi = parseInt(q.toBlock, 16), from = new Set(q.topics[1]); return [...receipts.values()].flatMap((r) => r.logs).filter((l) => l.address === q.address && from.has(l.topics[1]) && parseInt(l.blockNumber, 16) >= lo && parseInt(l.blockNumber, 16) <= hi); }
  throw new Error('unexpected ' + method);
};
const TOK = { SEND, GWC };
const ENV = { db, ldb: db, bidx, encField: enc, decField: dec, now: () => NOW, TOK, OG_PAIR: POOL, ZERO_ADDR: ZERO, DEAD_ADDR: DEAD, WETH_ADDR: WETH, USDG_ADDR: USDG, TRANSFER_TOPIC: TOPIC, ENTRY_POINTS: new Set(), USEROP_TOPIC: '0x0',
  DH_COINS: { [SEND]: 'SEND', [GWC]: 'GWC' }, DH_FOLLOW_MAX: 200, DH_GIVE_UP_MS: 7 * DAY, DH_FWD_MAX: 50, pruneCache: () => {}, rpc, rpcRetry: (f) => f(), addrHasCode: async (x) => (await rpc('eth_getCode', [x])) !== '0x',
  chainBlockTime: async (b) => blockTime.get(b), chainTransient: (e) => /node down/.test(e.message), console: { log() {}, warn() {} }, setTimeout: (f, ms) => { const t = setTimeout(f, Math.min(ms, 400)); if (t.unref) t.unref(); return t; }, setImmediate,
  dhTxEntry: null, notify: (id, e, m, k) => notes.push({ id, m: String(m), k }), DAY_MS: DAY, PERM_UNTIL: 32503680000000, PERM_HOLD_MS: 40 * DAY, PROOF_SELL_WINDOW_MS: DAY, MAX_LINKED_WALLETS: 5, MIN_HOLD_USD: 100,
  oidcRevokeUser: () => {}, erc20Balance: async (t, a) => { if (nodeDown) throw new Error('node down'); return bal(t, String(a).toLowerCase()); }, totalSupply: async () => { if (nodeDown) throw new Error('node down'); return 10n ** 27n; },
  guardedPriceUsd: async () => null, boughtVerdict: () => true, boughtView: () => null, holderMultiplier: () => 1, diamondInfo: () => null, effHoldDays: () => 0, _ogRequalQueue: { tail: Promise.resolve() }, checkOg: async () => 0,
  VO: createRequire(import.meta.url)('../lib/viewonly.js'), TAPE_LIB: { transfersThrough: () => null, tapeRows: () => [] },   // nothing is locked in here: the $GWC lock has its own suite (tests/viewonly.mjs)
  indexHolders: async () => { sync(); }, OG_TIER_CLOSE: { 3: NOW - 60 * DAY, 2: NOW + DAY, 1: NOW + 2 * DAY } };
const receiptOf = async (h) => { if (nodeDown || receiptsDown) throw new Error('node down'); const rc = receipts.get(h); if (!rc) throw new Error('no receipt yet'); return { entry: R.receiptLegs(rc), raw: rc.logs.map((l) => [l.address, '0x' + l.topics[1].slice(-40), '0x' + l.topics[2].slice(-40), BigInt(l.data)]) }; };
ENV.dhTxEntry = receiptOf;
const LIFT = [...NEED, ...NEW].filter((n) => fnSrc(n)), EXPORT = LIFT.filter((n) => !/^OG_|^_/.test(n));
const ORDER = (n) => (/^(OG_|MOVE_|_)/.test(n) ? 0 : 1);
const R = new Function(...Object.keys(ENV), 'let dhResolving = null;\n' + [...LIFT].sort((a, b) => ORDER(a) - ORDER(b)).map(fnSrc).join('\n') + '\nreturn { ' + EXPORT.join(', ') + ' };')(...Object.values(ENV));

/* a transaction: legs [token, from, to, amount in tokens]; $SEND keeps 1% of every transfer (its own row, first, as the token does) */
const tx = (from, legs) => {
  const h = '0x' + (++blk).toString(16).padStart(64, '0'), logs = []; blockTime.set(blk, NOW);
  const row = (tok, f, t, v) => { put(tok, f, bal(tok, f) - v); put(tok, t, bal(tok, t) + v); logs.push({ address: tok, topics: [TOPIC, '0x' + '0'.repeat(24) + f.slice(2), '0x' + '0'.repeat(24) + t.slice(2)], data: '0x' + v.toString(16).padStart(64, '0'), transactionHash: h, blockNumber: '0x' + blk.toString(16), logIndex: '0x' + (li++).toString(16) }); };
  for (const [tok, f, t, n] of legs) { const v = typeof n === 'bigint' ? n : wei(n); if (tok === SEND && t !== SEND) { row(SEND, f, SEND, v / 100n); row(SEND, f, t, v - v / 100n); } else row(tok, f, t, v); }
  receipts.set(h, { from, logs }); unread.push(...logs); return h;
};
// the ledger reads everything it has not seen: balances first, then the hook (as ledgerApply runs them)
const sync = () => {
  const logs = unread; unread = [];
  const get = db.prepare('SELECT balance FROM holder_balances WHERE token_addr = ? AND wallet = ?'), set = db.prepare('INSERT INTO holder_balances (token_addr, wallet, balance, positive) VALUES (?,?,?,1) ON CONFLICT(token_addr, wallet) DO UPDATE SET balance = excluded.balance');
  for (const tok of [SEND, GWC]) {
    const mine = logs.filter((l) => l.address === tok);
    for (const l of mine) for (const [x, d] of [['0x' + l.topics[1].slice(-40), -BigInt(l.data)], ['0x' + l.topics[2].slice(-40), BigInt(l.data)]]) set.run(tok, x, (BigInt((get.get(tok, x) || { balance: '0' }).balance) + d).toString());
    R.dhLedgerHook(tok, mine);
    db.prepare('INSERT INTO holder_index (token_addr, last_block, updated_at) VALUES (?,?,?) ON CONFLICT(token_addr) DO UPDATE SET last_block = excluded.last_block, updated_at = excluded.updated_at').run(tok, blk, NOW);
  }
};
const settle = async () => { for (let i = 0; i < 3; i++) { await R.dhResolve().catch(() => {}); await new Promise((ok) => setTimeout(ok, 4)); } };
// the five-minute sweep's read of one member
const read = async (id) => { if (R.holdsRead) return R.holdsRead(id).catch(() => {}); try { const h = await R.refreshHolder(id); if (h && h.hasWallet === false) R.checkProbation(id, 0); await R.checkGateHold(id); } catch {} };
const pass = async (id, ms = 5 * 6e4, o = {}) => { NOW += ms; if (!o.lag) sync(); if (!o.noResolve) { db.prepare('UPDATE dh_moves SET next_try_at = NULL').run(); await settle(); } await read(id); };

const sell = (w, n, coin = 'SEND') => tx(w, [[TOK[coin], w, POOL[coin], n], [WETH, POOL[coin], w, 1]]);
const buy = (w, n, coin = 'SEND') => tx(w, [[WETH, w, POOL[coin], 1], [TOK[coin], POOL[coin], w, coin === 'SEND' ? n / 0.99 : n]]);
const move = (a, b, n, coin = 'SEND') => tx(a, [[TOK[coin], a, b, n]]);
const all = (w, coin = 'SEND') => bal(TOK[coin], w);   // every last wei of it
const user = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const link = (id, w) => { db.prepare("INSERT INTO identities (user_id, type, identifier, identifier_enc, linked_at) VALUES (?, 'wallet', ?, ?, ?)").run(id, bidx(w), enc(w), NOW); if (db.prepare('SELECT 1 FROM dh_follow WHERE user_id = ? AND addr_idx = ?').get(id, bidx(w))) { /* stays followed, as on the site */ } };
const unlink = (id, w) => { R.dhFollowLeaving(id, w); db.prepare('DELETE FROM identities WHERE user_id = ? AND identifier = ?').run(id, bidx(w)); if (!R.walletAddresses(id).length) R.dhPauseHolder(id); };
let uid = 0;
const member = async (send = 1000, gwc = 0) => {
  const id = ++uid, w = addr(); db.prepare('INSERT INTO users (id) VALUES (?)').run(id); link(id, w);
  put(WETH, w, 10n ** 24n); if (send) buy(w, send); if (gwc) buy(w, gwc, 'GWC'); sync(); await settle();
  db.prepare('UPDATE dh_moves SET next_try_at = NULL').run(); await read(id);
  return { id, w };
};
const said = (id, re) => notes.filter((n) => n.id === id && (!re || re.test(n.m)));
for (const p of [POOL.SEND, POOL.GWC]) { put(SEND, p, 10n ** 30n); put(GWC, p, 10n ** 30n); put(WETH, p, 10n ** 30n); }

/* ═══ 1. the two hold windows: the first day after the check, and the hold after a buy-out ═══
   The same stories for both. `open` starts the window over what the wallets hold now; `sanctioned` is the sanction as it always was. */
const RULES = [
  { name: 'first day', len: DAY,
    open: (m, o = {}) => db.prepare('UPDATE users SET gate_hold_until = ?, gate_floor = ?, gate_wallets = ?, gate_from = ?, holder_verified_at = ?, gate_paused_at = 0, gate_low = NULL WHERE id = ?').run(NOW + DAY, Number(all(m.w)) / 1e18, enc(JSON.stringify([m.w])), o.legacy ? null : NOW, NOW, m.id),
    until: (u) => u.gate_hold_until, paused: (u) => u.gate_paused_at > 0, floor: (u) => u.gate_floor,
    sanctioned: (u) => u.strikes === 1 && u.restrict_level === 1 && u.restricted_until > NOW && u.restricted_until <= NOW + DAY && u.gate_hold_until === 0 && /sold the \$SEND that got you in/i.test(u.restrict_reason || ''),
    cleared: (id) => user(id).gate_hold_until === 0 && said(id, /You kept the bag/).length === 1 },
  { name: 'buy-out hold', len: 2 * DAY,
    open: (m, o = {}) => db.prepare('UPDATE users SET redeem_hold_until = ?, redeem_floor = ?, redeem_dur = ?, redeem_base_send = ?, redeem_from = ?, restrict_level = 1, redeem_paused_at = 0, redeem_low = NULL WHERE id = ?').run(NOW + 2 * DAY, Number(all(m.w)) / 1e18, 2 * DAY, Number(all(m.w)) / 1e18, o.legacy ? null : NOW, m.id),
    until: (u) => u.redeem_hold_until, paused: (u) => u.redeem_paused_at > 0, floor: (u) => u.redeem_floor,
    sanctioned: (u) => u.redeem_hold_until === 0 && u.restricted_until > NOW + 3 * DAY && u.restricted_until <= NOW + 4 * DAY && u.redeem_dur === 4 * DAY && /before the hold was up/.test(u.restrict_reason || ''),
    cleared: (id) => user(id).redeem_hold_until === 0 && said(id, /fully cleared/).length === 1 },
];
const show = (id) => { const u = user(id); return JSON.stringify({ strikes: u.strikes, lvl: u.restrict_level, until: u.restricted_until - NOW, gate: [u.gate_hold_until && u.gate_hold_until - NOW, u.gate_paused_at, u.gate_low], redeem: [u.redeem_hold_until && u.redeem_hold_until - NOW, u.redeem_paused_at, u.redeem_low, u.redeem_floor], moves: db.prepare('SELECT src, quick, status FROM dh_moves WHERE user_id = ?').all(id).map((x) => x.src + '/' + x.quick + '/' + x.status) }); };
for (const r of RULES) {
  const T = (n) => r.name + ': ' + n;
  const free = (id) => { const u = user(id); return u.strikes === 0 && !(u.restricted_until > NOW) && r.until(u) > 0 && !said(id, /\bsold\b/i).length; };
  const start = async (o) => { const m = await member(1000); NOW += HOUR; r.open(m, o); await pass(m.id); return m; };

  await story(T('sold'), async () => {
    const m = await start(); const before = free(m.id) && !r.paused(user(m.id));
    sell(m.w, 500); await pass(m.id);
    check(T('a confirmed sale of half → the sanction, as it always was'), before && r.sanctioned(user(m.id)), show(m.id));
    check(T('  ...and they are told once'), said(m.id).filter((n) => n.k === 'restriction').length === 1, JSON.stringify(said(m.id)));
    const k = await start(); sell(k.w, 15); await pass(k.id);
    check(T('a sale inside the 2% tolerance is still no sanction'), free(k.id), show(k.id));
    const j = await start(); sell(j.w, 30); await pass(j.id);
    check(T('a sale of 3% is'), r.sanctioned(user(j.id)), show(j.id));
  });
  await story(T('moved'), async () => {
    const m = await start(), cold = addr(), end = r.until(user(m.id));
    move(m.w, cold, 1000); await pass(m.id);
    check(T('all of it moved to another wallet → no sanction, nobody is told they sold, the clock stands still'), free(m.id) && r.paused(user(m.id)), show(m.id));
    await pass(m.id, 30 * DAY); await pass(m.id, 300 * DAY);
    check(T('  ...parked there for 330 days: still no sanction, and still not cleared (the clock never runs out)'), free(m.id) && r.paused(user(m.id)) && !r.cleared(m.id), show(m.id));
    move(cold, m.w, all(cold)); await pass(m.id);
    const u = user(m.id), away = NOW - end;
    check(T('  ...back again (less the token\'s own 1% each way): the clock runs on, the end moved by as long as it stood still'), free(m.id) && !r.paused(u) && r.until(u) > NOW + r.len - 2 * HOUR && r.until(u) <= NOW + r.len, show(m.id) + ' ' + away);
    await pass(m.id, r.len - 2 * HOUR);
    check(T('  ...not cleared before its time'), free(m.id) && r.until(user(m.id)) > NOW, show(m.id));
    await pass(m.id, 3 * HOUR);
    check(T('  ...and held to the (later) end: cleared'), user(m.id).strikes === 0 && r.until(user(m.id)) === 0 && !(user(m.id).restricted_until > NOW), show(m.id));
  });
  await story(T('moved, then sold where it went'), async () => {
    const m = await start(), cold = addr(); put(WETH, cold, 10n ** 24n);
    move(m.w, cold, 1000); await pass(m.id); const mid = free(m.id) && r.paused(user(m.id));
    await pass(m.id, 20 * DAY);
    sell(cold, all(cold)); await pass(m.id);
    check(T('moved away, then sold from there weeks later → the sanction'), mid && r.sanctioned(user(m.id)), show(m.id));
    const n = await start(), c2 = addr(); put(WETH, c2, 10n ** 24n);
    move(n.w, c2, 500); sell(c2, all(c2)); await pass(n.id);
    check(T('  ...the move and the sale found together → the sanction'), r.sanctioned(user(n.id)), show(n.id));
  });
  await story(T('part moved, part sold'), async () => {
    const m = await start(), cold = addr();
    move(m.w, cold, 500); sell(m.w, 10); await pass(m.id);
    check(T('half moved and 1% sold → paused, not punished (the sale is inside the tolerance)'), free(m.id) && r.paused(user(m.id)), show(m.id));
    const k = await start(), c2 = addr();
    move(k.w, c2, 500); sell(k.w, 200); await pass(k.id);
    check(T('half moved and 20% sold → the sanction'), r.sanctioned(user(k.id)), show(k.id));
  });
  await story(T('a batch send'), async () => {
    const m = await start(), to = [addr(), addr(), addr()]; put(WETH, to[1], 10n ** 24n);
    tx(m.w, [[SEND, m.w, BATCH, 900n * E18], ...to.map((x) => [SEND, BATCH, x, 290n * E18])]); await pass(m.id);
    check(T('a batch send to three wallets → paused, not a sale'), free(m.id) && r.paused(user(m.id)), show(m.id));
    sell(to[1], all(to[1])); await pass(m.id);
    check(T('  ...one of the three sells its share → the sanction'), r.sanctioned(user(m.id)), show(m.id));
  });
  await story(T('unlinked'), async () => {
    const m = await start(); unlink(m.id, m.w); await pass(m.id);
    check(T('its wallet unlinked, still holding everything → no sanction'), free(m.id), show(m.id));
    await pass(m.id, 10 * HOUR); link(m.id, m.w); await pass(m.id);
    check(T('  ...linked again: the clock runs'), free(m.id) && !r.paused(user(m.id)), show(m.id));
    unlink(m.id, m.w); await pass(m.id); sell(m.w, 900); await pass(m.id);
    check(T('  ...unlinked and sold from → the sanction, though no wallet is linked'), r.sanctioned(user(m.id)), show(m.id));
  });
  await story(T('outage'), async () => {
    const m = await start(), end = r.until(user(m.id));
    sell(m.w, 600); nodeDown = true; await pass(m.id, 6e4, { lag: true });
    check(T('the node is down: nothing is decided'), free(m.id) && !r.paused(user(m.id)) && r.until(user(m.id)) === end, show(m.id));
    nodeDown = false; await pass(m.id, 6e4, { lag: true, noResolve: true });
    check(T('the balance is down but the ledger has not seen why → paused, never called a sale'), free(m.id) && r.paused(user(m.id)), show(m.id));
    receiptsDown = true; await pass(m.id); check(T('  ...the ledger has, the receipt cannot be read → still not a sale'), free(m.id) && r.paused(user(m.id)), show(m.id));
    buy(m.w, 600); await pass(m.id);
    check(T('  ...bought back meanwhile: it waits for the receipt, it does not resume'), free(m.id) && r.paused(user(m.id)), show(m.id));
    receiptsDown = false; await pass(m.id);
    check(T('  ...and the sale, confirmed late, still brings the sanction'), r.sanctioned(user(m.id)), show(m.id));
  });
  await story(T('a sale from before the window'), async () => {
    const m = await member(2000); sell(m.w, 900); sync(); await settle(); NOW += HOUR; r.open(m); await pass(m.id);
    move(m.w, addr(), 800); await pass(m.id);
    check(T('a sale made before the window opened never counts: coins moved now are only moved'), free(m.id) && r.paused(user(m.id)), show(m.id));
  });
  await story(T('a window open before this rule'), async () => {
    const m = await start({ legacy: true }), cold = addr(); move(m.w, cold, 1000); await pass(m.id);
    check(T('a member already mid-window at the deploy: coins moved → paused'), free(m.id) && r.paused(user(m.id)), show(m.id));
    move(cold, m.w, all(cold)); await pass(m.id); const back = free(m.id) && !r.paused(user(m.id));
    sell(m.w, 500); await pass(m.id);
    check(T('  ...back and then sold → the sanction'), back && r.sanctioned(user(m.id)), show(m.id));
  });
  await story(T('after the end'), async () => {
    const m = await start(); await pass(m.id, r.len - 10 * 6e4); NOW += 20 * 6e4; sell(m.w, 900); await pass(m.id);
    check(T('held to the end and sold after it, before the sweep looked → nothing'), user(m.id).strikes === 0 && !(user(m.id).restricted_until > NOW) && r.until(user(m.id)) === 0, show(m.id));
    const k = await start(); await pass(k.id, r.len - 20 * 6e4); sell(k.w, 900); NOW += 20 * 6e4; await pass(k.id);
    check(T('sold just before the end, found just after → the sanction'), r.sanctioned(user(k.id)), show(k.id));
  });
}
await story('buy-out hold, for good', async () => {
  const m = await member(1000); db.prepare('UPDATE users SET redeem_hold_until = ?, redeem_floor = 1000, redeem_from = ?, restrict_level = 3 WHERE id = ?').run(NOW + 40 * DAY, NOW, m.id);
  const cold = addr(); put(WETH, cold, 10n ** 24n); move(m.w, cold, 1000); await pass(m.id, DAY); const mid = !(user(m.id).restricted_until > NOW);
  sell(cold, all(cold)); await pass(m.id);
  check('buy-out hold: a permanent one bought out — moved is nothing, sold from there is permanent again', mid && user(m.id).restricted_until === ENV.PERM_UNTIL, show(m.id));
});
await story('what the member sees', async () => {
  const m = await member(1000); NOW += HOUR; RULES[1].open(m); RULES[0].open(m); await pass(m.id, HOUR);
  const p0 = R.probationOf(user(m.id)); move(m.w, addr(), 1000); await pass(m.id); await pass(m.id, 5 * DAY);
  const p = R.probationOf(user(m.id)), g = R.gateHoldOf ? R.gateHoldOf(user(m.id)) : null;
  check('the hold shown while it is paused: still there past its first end, paused, with the time left standing still', p0 && !p0.paused && p && p.paused === true && Math.abs(p.leftMs - (2 * DAY - HOUR)) < 11 * 6e4 && p.until > NOW, JSON.stringify({ p0, p }));
  check('  ...and the first-day watch the same', g && g.paused === true && Math.abs(g.leftMs - (DAY - HOUR)) < 11 * 6e4, JSON.stringify(g));
});
await story('linking mid-hold', async () => {
  const hold = async () => { const m = await member(1000); NOW += HOUR; RULES[1].open(m); await pass(m.id); return m; };
  const linkNow = async (m, w) => { link(m.id, w); await R.probationLinkFloor(m.id, w, Number(all(w)) / 1e18); await pass(m.id); };
  const m = await hold(), cold = addr(); move(m.w, cold, 1000); await pass(m.id); await linkNow(m, cold);
  check('linking the wallet the coins went to: they are back, the floor does not count them twice, the clock runs', user(m.id).redeem_floor <= 1000 && !RULES[1].paused(user(m.id)) && user(m.id).redeem_hold_until > NOW, show(m.id));
  const k = await hold(), other = addr(); put(WETH, other, 10n ** 24n); buy(other, 400); sync(); await linkNow(k, other);
  check('linking a wallet with $SEND of its own: the floor goes up by it, as before', Math.abs(user(k.id).redeem_floor - 1400) < 2, show(k.id));
  const s = await hold(), fresh = addr(); put(WETH, fresh, 10n ** 24n); buy(fresh, 500); sell(s.w, 500); sync(); await settle(); db.prepare('UPDATE users SET redeem_hold_until = ?, restricted_until = 0 WHERE id = ?').run(NOW + 2 * DAY, s.id);
  db.prepare('UPDATE users SET redeem_floor = 1000, redeem_dur = ? WHERE id = ?').run(2 * DAY, s.id); link(s.id, fresh); await R.probationLinkFloor(s.id, fresh, 500); await pass(s.id);
  check('a fresh bag linked to cover a sale covers nothing', RULES[1].sanctioned(user(s.id)), show(s.id));
});

/* ═══ 2. the OG badge ═══ */
const EARLY = ENV.OG_TIER_CLOSE[3] - DAY;   // a $SEND buy before the beta ended: Silver on its own
const badge = async (tier, send = 1000, gwc = tier >= 3 ? 500 : 0) => { const m = await member(send, gwc); db.prepare('UPDATE users SET og = 1, og_tier = ?, og_buy_ms = ? WHERE id = ?').run(tier, EARLY, m.id); await pass(m.id); return m; };
const og = (id) => { const u = user(id); return { og: u.og, tier: u.og_tier, revoked: u.og_revoked, cap: u.og_cap, paused: u.og_paused_tier }; };
const is = (id, o) => Object.entries(o).every(([k, v]) => og(id)[k] === v);
const ogShow = (id) => JSON.stringify({ ...og(id), watch: user(id).og_watch, notes: said(id).map((n) => n.m.slice(0, 90)), moves: db.prepare('SELECT token, src, status FROM dh_moves WHERE user_id = ?').all(id).map((x) => x.token + '/' + x.src + '/' + x.status) });
await story('OG sold', async () => {
  for (const t of [4, 3, 2, 1]) { const m = await badge(t); sell(m.w, all(m.w)); await pass(m.id); check('OG ' + t + ': sold out of $SEND, confirmed → revoked for good', is(m.id, { og: 0, tier: 0, revoked: 1, paused: 0 }), ogShow(m.id)); }
  const g = await badge(3); sell(g.w, all(g.w, 'GWC'), 'GWC'); await pass(g.id);
  check('OG Gold: sold out of $GWC alone → still Gold, uncapped (its half is frozen since 2026-12-13)', is(g.id, { og: 1, tier: 3, revoked: 0, cap: 0, paused: 0 }), ogShow(g.id));
  const h = await badge(2); sell(h.w, 900); await pass(h.id);
  check('OG: selling most of it, not all, changes nothing (as before)', is(h.id, { og: 1, tier: 2, revoked: 0, paused: 0 }), ogShow(h.id));
});
await story('OG moved', async () => {
  const m = await badge(3), cold = addr(); put(WETH, cold, 10n ** 24n);
  move(m.w, cold, all(m.w)); await pass(m.id);
  check('OG Gold: all its $SEND moved to another wallet → paused, not revoked, and told that moving is not selling', is(m.id, { og: 0, tier: 0, revoked: 0, cap: 0, paused: 3 }) && said(m.id, /^OG Gold paused — your linked wallets hold no \$SEND now\. Moving it is not selling/).length === 1 && said(m.id).length === 1, ogShow(m.id));
  await pass(m.id, 90 * DAY); await pass(m.id);
  check('  ...months later, still only paused, and not told again', is(m.id, { revoked: 0, paused: 3 }) && said(m.id).length === 1, ogShow(m.id));
  move(cold, m.w, all(cold)); await pass(m.id);
  check('  ...the $SEND back in the linked wallet → Gold again, as it was, and told so', is(m.id, { og: 1, tier: 3, revoked: 0, cap: 0, paused: 0 }) && user(m.id).og_buy_ms === EARLY && said(m.id, /^OG Gold is back!/).length === 1, ogShow(m.id));
  sell(m.w, all(m.w)); await pass(m.id);
  check('  ...and sold out after that → revoked', is(m.id, { og: 0, revoked: 1 }), ogShow(m.id));
  const k = await badge(2), c2 = addr(); move(k.w, c2, all(k.w)); await pass(k.id); link(k.id, c2); await pass(k.id);
  check('OG: linking the wallet the coins went to brings the badge back too', is(k.id, { og: 1, tier: 2, revoked: 0, paused: 0 }), ogShow(k.id));
});
await story('OG moved then sold', async () => {
  const m = await badge(3), cold = addr(); put(WETH, cold, 10n ** 24n);
  move(m.w, cold, all(m.w)); await pass(m.id); await pass(m.id, 60 * DAY); const mid = is(m.id, { revoked: 0, paused: 3 });
  sell(cold, all(cold)); await pass(m.id);
  check('OG: moved away, then sold out from there → revoked for good', mid && is(m.id, { og: 0, revoked: 1, paused: 0 }) && said(m.id, /^OG Gold removed — its \$SEND was sold while the badge was paused/).length === 1, ogShow(m.id));
  buy(m.w, 5000); await pass(m.id); check('  ...and no buy-back brings it back', is(m.id, { og: 0, revoked: 1 }), ogShow(m.id));
  const k = await badge(2), c2 = addr(); move(k.w, c2, 500); sell(k.w, all(k.w)); await pass(k.id);
  check('OG: half moved, half sold → paused, not "sold out"', is(k.id, { og: 0, revoked: 0, paused: 2 }), ogShow(k.id));
  put(WETH, c2, 10n ** 24n); sell(c2, all(c2)); await pass(k.id);
  check('  ...the other half sold too → revoked', is(k.id, { og: 0, revoked: 1 }), ogShow(k.id));
});
await story('OG $GWC moved', async () => {
  // since 2026-12-13 no badge needs its $GWC (frozen, lib/viewonly.js): whatever happens to it, the badge stays as it is
  const m = await badge(4), cold = addr(); put(WETH, cold, 10n ** 24n);
  move(m.w, cold, all(m.w, 'GWC'), 'GWC'); await pass(m.id);
  check('OG Diamond: its $GWC moved away → still Diamond, nothing paused, nothing said', is(m.id, { og: 1, tier: 4, revoked: 0, cap: 0, paused: 0 }) && said(m.id, /^OG Diamond (?:paused|removed)/).length === 0, ogShow(m.id));
  sell(cold, all(cold, 'GWC'), 'GWC'); await pass(m.id);
  check('  ...and sold from there → still Diamond', is(m.id, { og: 1, tier: 4, cap: 0, paused: 0, revoked: 0 }), ogShow(m.id));
  const d = await badge(3); sell(d.w, all(d.w, 'GWC'), 'GWC'); await pass(d.id); await pass(d.id, 30 * DAY);
  check('OG Gold: every $GWC sold from the linked wallet → still Gold, a month later too', is(d.id, { og: 1, tier: 3, cap: 0, paused: 0, revoked: 0 }) && said(d.id, /Silver/).length === 0, ogShow(d.id));
  const b = await badge(3), c2 = addr(); move(b.w, c2, all(b.w)); move(b.w, c2, all(b.w, 'GWC'), 'GWC'); await pass(b.id); const off = is(b.id, { og: 0, paused: 3, revoked: 0 });
  move(c2, b.w, all(c2)); await pass(b.id);
  check('OG Gold: both coins moved → off; $SEND back → Gold, its $GWC not asked for', off && is(b.id, { og: 1, tier: 3, paused: 0 }), JSON.stringify({ off }) + ogShow(b.id));
});
await story('OG unlinked', async () => {
  // the unlink handler's own steps, in its order: the verdict while every wallet is linked, the outcome written, the wallet gone
  const leave = async (m, w) => { const v = await R.ogLeaveVerdict(user(m.id), R.walletAddresses(m.id), w); const n = R.ogOnLeave(m.id, v, user(m.id)); if (n) notes.push({ id: m.id, m: n.text, k: 'og' }); unlink(m.id, w); return v; };
  const m = await badge(2); const v = await leave(m, m.w); await pass(m.id); await pass(m.id, 40 * DAY);
  check('OG: its wallet unlinked, the coins still in it → paused', v === 'pause' && is(m.id, { og: 0, revoked: 0, paused: 2 }), v + ogShow(m.id));
  sell(m.w, all(m.w)); await pass(m.id);
  check('  ...sold out of it while unlinked → revoked, with nothing linked to show it', is(m.id, { og: 0, revoked: 1 }), ogShow(m.id));
  const k = await badge(2), cold = addr(); move(k.w, cold, all(k.w)); sync(); const v2 = await leave(k, k.w); await pass(k.id);
  check('OG: the coins moved out and the empty wallet unlinked in the same minute → paused, not revoked', v2 === 'pause-moved' && is(k.id, { og: 0, revoked: 0, paused: 2 }), v2 + ogShow(k.id));
  link(k.id, cold); await pass(k.id); check('  ...the wallet they went to linked → back', is(k.id, { og: 1, tier: 2, paused: 0 }), ogShow(k.id));
  const s = await badge(2); sell(s.w, all(s.w)); NOW += 6e4; const v3 = await leave(s, s.w); await pass(s.id);
  check('OG: sold out and unlinked before the ledger saw the sale → paused at first, revoked once it has (no laundering)', v3 === 'pause-moved' && is(s.id, { og: 0, revoked: 1 }), v3 + ogShow(s.id));
});
await story('OG outage', async () => {
  const m = await badge(3); receiptsDown = true; sell(m.w, all(m.w)); await pass(m.id);
  check('OG: the wallets are empty but the receipt cannot be read → paused, never revoked on a guess', is(m.id, { og: 0, revoked: 0, paused: 3 }), ogShow(m.id));
  buy(m.w, 1000); await pass(m.id);
  check('  ...bought back meanwhile → it waits, it does not come back', is(m.id, { og: 0, revoked: 0, paused: 3 }), ogShow(m.id));
  receiptsDown = false; await pass(m.id);
  check('  ...the sale confirmed late → revoked', is(m.id, { og: 0, revoked: 1 }), ogShow(m.id));
  const k = await badge(2); nodeDown = true; move(k.w, addr(), all(k.w)); await pass(k.id, 6e4, { lag: true }); const still = is(k.id, { og: 1, tier: 2 }); nodeDown = false;
  await pass(k.id, 6e4, { lag: true, noResolve: true });
  check('OG: the node down → nothing; back up with the ledger behind → paused, not revoked', still && is(k.id, { og: 0, revoked: 0, paused: 2 }), ogShow(k.id));
  const b = await badge(2); sell(b.w, all(b.w)); await pass(b.id, 6e4, { lag: true, noResolve: true }); buy(b.w, 5); await pass(b.id, 6e4, { lag: true, noResolve: true }); const wait = is(b.id, { revoked: 0, og: 0 }); await pass(b.id);
  check('OG: sold out, a little bought back, all before the ledger looked → waits, then revoked', wait && is(b.id, { og: 0, revoked: 1 }), ogShow(b.id));
});
await story('OG paused before this rule', async () => {
  const m = await badge(2); unlink(m.id, m.w); db.prepare('UPDATE users SET og = 0, og_tier = 0, og_paused_tier = 2, og_paused_at = ?, og_watch = NULL WHERE id = ?').run(NOW, m.id);
  await pass(m.id); const mid = is(m.id, { revoked: 0, paused: 2 }); sell(m.w, all(m.w)); await pass(m.id);
  check('OG: a badge paused before the rule (no record of what it held) → still paused; its $SEND sold out → revoked', mid && is(m.id, { og: 0, revoked: 1 }), ogShow(m.id));
});

/* ═══ 3. the words ═══ */
if (!process.env.ONLYSALES_SRC) {
  const pub = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8'), README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const pages = { about: pub('about.html'), whitepaper: pub('whitepaper.html'), terms: pub('terms.html'), auth: pub('auth.js'), gamify: pub('gamify.js'), profile: pub('profile.js'), README };
  const old = [/unlinked wallet counts as a sale/i, /no linked wallet<\/em> counts as having sold/i, /partial sale and a (plain )?transfer out count the same/i, /unreadable wallet counts as a sell/i, /moving the coins to any other address is a drop like a sale/i, /Let the balance fall more than 2%/i, /If your \$SEND balance drops below the level you reached/i];
  const left = Object.entries(pages).flatMap(([k, t]) => old.filter((re) => re.test(t)).map((re) => k + ' ' + re));
  check('no page still says that moving coins, or unlinking a wallet, is a sale', !left.length, left.join(' | '));
  check('the Terms say a move pauses the hold, at a version of their own (the server\'s, and the Privacy Policy\'s)', /\(d\) .{0,400}is not selling it: the holding period pauses/s.test(pages.terms) && [pages.terms, pub('privacy.html')].every((t) => t.includes('Version ' + (/const TOS_VERSION = '([^']+)'/.exec(SRC) || [])[1] + ' ·')));
  check('the dashboard, the banner and the unlink toast know a paused hold and a badge whose coins moved', /pr\.paused/.test(pages.auth) && /p && p\.paused/.test(pages.gamify) && /ogPausedMoved/.test(pages.gamify) && /'moved'/.test(pages.profile) && /'all'/.test(pages.profile));
  const cols = ['gate_from', 'gate_paused_at', 'gate_low', 'redeem_from', 'redeem_paused_at', 'redeem_low', 'og_watch'];
  check('the new columns are only ever added (a boot on the live database changes no row)', cols.every((c) => new RegExp('"ALTER TABLE users ADD COLUMN ' + c + ' (INTEGER|REAL|TEXT)( NOT NULL DEFAULT 0)?",').test(SRC)), cols.filter((c) => !SRC.includes('ADD COLUMN ' + c)).join());
  check('  ...a deleted account keeps none of them', cols.every((c) => new RegExp(c + ' = (NULL|0)').test(SRC.slice(SRC.indexOf('gate_wallets = NULL, gate_hold_until = 0'), SRC.indexOf('gate_wallets = NULL, gate_hold_until = 0') + 700))));
  check('a settled move is kept while a hold or a paused badge may still need it', /DELETE FROM dh_moves WHERE status <> 'pending' AND created_at < \? AND user_id NOT IN \(SELECT id FROM users WHERE gate_hold_until > 0 OR redeem_hold_until > 0 OR \(og_paused_tier > 0 AND og_revoked = 0\)\)/.test(SRC));
}
let ok = 0;
for (const [n, good, extra] of results) { console.log((good ? 'PASS ' : 'FAIL ') + n + (good || !extra ? '' : '  [' + extra + ']')); if (good) ok++; }
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
