/* ===== Send Poker, a test version (owner, 2026-12-01: "Add in a test version of the Send Poker from the SendArcade code that was
   recently pushed that just allows people to play with their send power and add it to the list of games to play on the Arcade tab";
   opponents: other members at live tables; free play like the other games) =====
   1. The table (lib/poker/table.mjs on SendArcade's rules): heads-up blinds and the button; a fold before the flop keeps nothing for
      the Arcade; three all-ins make a main pot and a side pot, 1% of the hand coming out of the main pot first; a turn that runs out
      checks if it is free and folds if not, and two in a row stand the seat up after the hand; standing up in a hand folds at the
      turn and hands the stack back when the hand ends; nobody sees another player's cards before a showdown; and over many random
      hands every Send Power sat down with is in a stack, stood up with, or the Arcade's 1%.
   2. The server: a member's seat comes out of their Send Power (one points_events row, kind poker, never a Biggest Sender figure)
      and goes back on standing up (one more, and an arcade_plays row); the refusals (a second seat, a free table, more than you
      have, a buy-in out of range, one network twice at a table, a move out of turn) change nothing; a hand is played over the API
      and the stacks kept in poker_seats are the table's; a signed-out visitor sits at a free table with the free stack (18+ first)
      and never at a Send Power table; a restart hands every seat back.
   3. The pages: Send Poker is on the Arcade's list, its screen loaded with its styles. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH, SERVER_JS } from './_paths.mjs';

const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const P = await import(path.join(ROOT, 'lib', 'poker', 'table.mjs'));
const SRC = readFileSync(SERVER_JS, 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (x) => JSON.stringify(x, (k, v) => (typeof v === 'bigint' ? String(v) : v));
const C = (s) => 13 * 'cdhs'.indexOf(s[1]) + '23456789TJQKA'.indexOf(s[0]);   // "As" → card number (13 × suit + rank, a deuce is rank 0)
const table = (o = {}) => P.createTable(Object.assign({ id: 't', kind: 'real', name: 'T', sb: 5, bb: 10, seats: 6, minBuy: 100, maxBuy: 1000 }, o));
// the next cards off the deck in order (a burn before each street): the deck is popped from its end
const stack = (holes, board) => { const used = new Set([...holes.flat(), ...board]), rest = [...Array(52).keys()].filter((c) => !used.has(c)), b = () => rest.pop();
  const order = [b(), board[0], board[1], board[2], b(), board[3], b(), board[4]]; return rest.concat(order.reverse()); };

/* ═══ 1. the table ═══ */
try {
  let t = 1000, T = table({ minBuy: 10 });
  P.sit(T, { key: 'a', name: 'ann' }, 1000, t); P.sit(T, { key: 'b', name: 'bo' }, 1000, t);
  check('a hand waits for its start: nothing before two seconds after the second player sits', P.tick(T, t + 500, randomInt).length === 0 && !T.hand);
  t += P.START_MS; P.tick(T, t, randomInt);
  let v = P.view(T, 'a', t);
  check('heads-up the button is the small blind (5) and acts first; the big blind posts 10; 15 is in the middle', T.hand && v.button === 0 && v.hand.sb === 0 && v.hand.bb === 1 && v.hand.toAct === 0 && v.hand.middle === 15 && v.seats[0].stack === 995 && v.seats[1].stack === 990, js(v.hand));
  check('  ...each player sees their own two cards and not the other\'s; the one to act sees their moves (call 5, raise to 20 up to all of it)', v.seats[0].cards.length === 2 && v.seats[1].cards === null && P.view(T, 'b', t).seats[1].cards.length === 2 && P.view(T, 'b', t).seats[0].cards === null
    && js(v.you.moves) === js({ check: false, call: 5, raise: true, minTo: 20, maxTo: 1000 }) && P.view(T, 'b', t).you.moves === null);
  const refusals = [['b', 'call', null], ['a', 'check', null], ['a', 'raise', '15'], ['a', 'raise', '5000'], ['a', 'bet', null], ['x', 'fold', null]].map(([k, a, to]) => { try { P.act(T, k, a, to, t); return 'played'; } catch (e) { return e.message; } });
  check('  ...out of turn, a check that owes Send Power, a raise under the minimum or over the stack, a move that is not one, and a player with no seat are refused', refusals.every((r) => r !== 'played') && /not your turn/.test(refusals[0]) && /call, raise or fold/.test(refusals[1]) && /under the minimum/.test(refusals[2]) && /more than your stack/.test(refusals[3]) && refusals[5] === 'You are not sitting at this table', refusals.join(' | '));
  P.act(T, 'a', 'fold', null, t);
  check('a fold before the flop: the big blind takes the 15 and nothing stays with the Arcade (no flop, no 1%)', !T.hand && T.last.kept === 0 && js(T.last.middles) === js([{ amount: 10, to: ['bo'] }]) && T.seats[0].stack === 995n && T.seats[1].stack === 1005n && T.last.nets.map((x) => x.net).join() === '-5,5', js(T.last));
  check('  ...the next hand waits out the result for six seconds, then the button moves', P.tick(T, t + P.GAP_MS - 1, randomInt).length === 0 && !T.hand && (P.tick(T, t + P.GAP_MS, randomInt), T.hand && T.hand.b.button === 1));

  // three all-ins: a main pot for all three, a side pot for the two deep stacks, the 1% from the main pot first
  t = 1000; T = table();
  P.sit(T, { key: 'a', name: 'ann' }, 100, t); P.sit(T, { key: 'b', name: 'bo' }, 300, t); P.sit(T, { key: 'c', name: 'cy' }, 300, t);
  P.tick(T, t + P.START_MS, randomInt); t += P.START_MS;
  const holes = [[C('As'), C('Ah')], [C('Ks'), C('Kh')], [C('Qs'), C('Qh')]], board = [C('2c'), C('7d'), C('9h'), C('Jc'), C('4c')];
  T.hand.hole = holes; T.hand.deck = stack(holes, board);
  const order = []; for (let i = 0; i < 3 && T.hand; i++) { const s = T.hand.b.toAct; order.push(s); P.act(T, ['a', 'b', 'c'][s], s === 2 ? 'call' : 'allin', null, t); }
  const L = T.last;
  check('three all-ins (100, 300, 300; the first to act sits left of the big blind) run the board out to a showdown', order.join() === '0,1,2' && L && L.showdown && js(L.board) === js(board) && L.shown.length === 3 && L.shown.every((x) => x.hand === 'Pair'), js([order, L && L.shown]));
  check('  ...the main pot (300) goes to the aces less the Arcade\'s 1% of the whole hand (7 of 700), the side pot (400) to the kings over the queens', js(L.middles) === js([{ amount: 293, to: ['ann'] }, { amount: 400, to: ['bo'] }]) && L.kept === 7, js(L.middles));
  check('  ...and every Send Power is accounted for: 293 + 400 + 0 + 7 = 700; the seat left with nothing stands up', T.seats[0].stack === 293n && T.seats[1].stack === 400n && T.seats[2] === null && L.nets.map((x) => x.net).join() === '193,100,-300', js(T.seats.map((x) => x && x.stack)));

  // turns that run out
  t = 1000; T = table();
  P.sit(T, { key: 'a', name: 'ann' }, 500, t); P.sit(T, { key: 'b', name: 'bo' }, 500, t);
  t += P.START_MS; P.tick(T, t, randomInt);
  const dl = T.hand.deadline;
  check('a turn lasts 25 seconds: one second before, nothing happens', dl === t + P.TURN_MS && P.tick(T, dl - 1, randomInt).length === 0 && T.hand.b.toAct === 0);
  P.tick(T, dl, randomInt);
  check('  ...then a turn that owes Send Power folds (the small blind\'s 5 goes to the big blind)', !T.hand && T.last.nets.map((x) => x.net).join() === '-5,5' && T.seats[0].missed === 1);
  t = dl + P.GAP_MS; P.tick(T, t, randomInt);   // hand 2: bo is the button and small blind, acts first
  P.act(T, 'b', 'call', null, t);
  let stood = [], guard = 0;
  while (T.hand && guard++ < 20) stood = stood.concat(T.hand.b.toAct === 1 ? P.act(T, 'b', 'check', null, t) : P.tick(T, T.hand.deadline, randomInt));
  check('  ...a turn that runs out when it is free checks, and two in a row stand the seat up when the hand ends, with its stack', stood.length === 1 && stood[0].key === 'a' && stood[0].missed === true && stood[0].stack + Number(T.seats[1].stack) + T.last.kept === 1000 && T.seats[0] === null, js(stood));

  // standing up in a hand
  t = 1000; T = table();
  P.sit(T, { key: 'a', name: 'ann' }, 500, t); P.sit(T, { key: 'b', name: 'bo' }, 500, t);
  t += P.START_MS; P.tick(T, t, randomInt);
  const left = P.leave(T, 'b', t), mid = P.view(T, 'b', t);
  const done = P.act(T, 'a', 'call', null, t);
  check('standing up in a hand waits: the seat folds when its turn comes and stands up with its stack when the hand ends', left.length === 0 && mid.seats[1].leaving && done.length === 1 && done[0].key === 'b' && done[0].stack === 490 && T.seats[1] === null && T.seats[0].stack === 510n, js([left, done]));
  check('  ...and standing up between hands is at once', P.leave(T, 'a', t).map((x) => x.stack).join() === '510' && T.seats.every((x) => !x));
  let sat = 'sat'; try { P.sit(T, { key: 'z', name: 'z' }, 50, t); } catch (e) { sat = e.message; }
  check('  ...a seat takes 100 to 1,000 Send Power', /100 to 1000/.test(sat), sat);

  // many random hands: every Send Power sat down with is in a stack, stood up with, or the Arcade's 1%
  let off = 0, hands = 0, refused = 0;
  for (let g = 0; g < 120; g++) {
    const R = table(); let tt = 0, total = 0, outSum = 0, kept = 0, lastNo = 0;
    for (let i = 0; i < 2 + (g % 5); i++) { const b = 100 + randomInt(901); total += b; P.sit(R, { key: 'k' + i, name: 'p' + i }, b, tt); }
    for (let step = 0; step < 1500; step++) {
      tt += 700;
      let out = P.tick(R, tt, randomInt);
      if (R.hand && R.hand.b.toAct !== 255 && randomInt(12)) {
        const s = R.hand.b.toAct, k = R.seats[s].key, m = P.view(R, k, tt).you.moves, opts = ['fold'];
        if (m.check) opts.push('check', 'check'); if (m.call) opts.push('call', 'call'); if (m.raise) opts.push('raise', 'allin');
        const a = opts[randomInt(opts.length)];
        try { out = out.concat(P.act(R, k, a, a === 'raise' ? String(m.minTo + randomInt(m.maxTo - m.minTo + 1)) : null, tt)); } catch { refused++; }
      }
      if (!randomInt(300) && R.seats.some(Boolean)) out = out.concat(P.leave(R, R.seats.find(Boolean).key, tt));
      for (const o of out) outSum += o.stack;
      if (R.last && R.last.no !== lastNo) { lastNo = R.last.no; kept += R.last.kept; }
    }
    hands += R.handNo;
    const seated = R.seats.reduce((a, x) => a + (x ? Number(x.stack) : 0), 0);
    if (seated + outSum + kept !== total) off++;
  }
  check(`over ${hands} random hands at 120 tables, every legal move is taken and every Send Power is in a stack, stood up with, or the Arcade's 1%`, off === 0 && refused === 0 && hands > 500, js({ off, refused, hands }));
} catch (e) { check('the table checks ran to the end', false, e && e.stack); }

/* ═══ 2. the server ═══ */
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000'); db.exec('PRAGMA foreign_keys = ON');
const made = [], guests = [];
function member(points) {
  const name = '__pk' + randomBytes(3).toString('hex'), t = Date.now(), sid = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO users (username, created_at, points, tos_at, tos_version) VALUES (?, ?, ?, ?, ?)').run(name, t, points, t, '2026-11-24');
  const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?, ?, ?, ?, 1)').run(createHash('sha256').update(sid).digest('hex'), id, t, t + 864e5);
  made.push(id);
  return { id, name, c: 'jsi_age=18; sid=' + sid };
}
const NET = '10.81.' + (1 + (process.pid % 200)) + '.';
const call = async (p, body, cookie, ip) => { const r = await fetch(BASE + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: cookie, 'X-Forwarded-For': ip }, body: JSON.stringify(body) } : { headers: { Cookie: cookie, 'X-Forwarded-For': ip } });
  return [r.status, await r.json().catch(() => ({})), r.headers.get('set-cookie') || '']; };
const ptsOf = (id) => db.prepare('SELECT points FROM users WHERE id = ?').get(id).points;
const seatsDb = (id) => db.prepare('SELECT seat, user_id, guest, buy_in, stack FROM poker_seats WHERE table_id = ? ORDER BY seat').all(id);
try {
  const cfg = (await call('/api/arcade/config', null, 'jsi_age=18', NET + '9'))[1];
  const lobby = (await call('/api/poker/lobby', null, 'jsi_age=18', NET + '9'))[1];
  check('the Arcade lists Send Poker (a live table, a test version); its lobby has two Send Power tables and two free ones, blinds 5/10, six seats, 100 to 1,000', cfg.games.some((g) => g.key === 'poker' && g.live && g.test)
    && lobby.tables.map((x) => x.kind).join() === 'real,real,free,free' && lobby.tables.every((x) => x.sb === 5 && x.bb === 10 && x.nSeats === 6 && x.minBuy === 100 && x.maxBuy === 1000), js(lobby.tables));
  const free = lobby.tables.find((x) => x.kind === 'real' && x.taken === 0 && !x.playing), T = free && free.id;
  const a = member(2000), b = member(1000), c = member(1000);
  const [s1, j1] = await call('/api/poker/sit', { id: T, buyIn: '500' }, a.c, NET + '1');
  const ev1 = db.prepare("SELECT kind, amount, comp_amount FROM points_events WHERE user_id = ?").all(a.id);
  check('a member sits down with 500: it leaves their Send Power at once (one points_events row, kind poker, never a Biggest Sender figure), and poker_seats keeps the seat', s1 === 200 && j1.you && j1.balance === 1500 && ptsOf(a.id) === 1500
    && js(ev1) === js([{ kind: 'poker', amount: -500, comp_amount: 0 }]) && js(seatsDb(T)) === js([{ seat: j1.you.seat, user_id: a.id, guest: null, buy_in: 500, stack: 500 }]), js([s1, j1.error, ev1]));
  const r = [];
  r.push(await call('/api/poker/sit', { id: T, buyIn: '100' }, a.c, NET + '1'));
  r.push(await call('/api/poker/sit', { id: 'free-1', buyIn: '100' }, b.c, NET + '2'));
  r.push(await call('/api/poker/sit', { id: T, buyIn: '1001' }, b.c, NET + '2'));
  r.push(await call('/api/poker/sit', { id: T, buyIn: '99' }, b.c, NET + '2'));
  r.push(await call('/api/poker/sit', { id: T, buyIn: '12.5' }, b.c, NET + '2'));
  r.push(await call('/api/poker/sit', { id: T, buyIn: '100' }, c.c, NET + '1'));
  const pb = member(50); r.push(await call('/api/poker/sit', { id: T, buyIn: '100' }, pb.c, NET + '4'));
  check('refused, changing nothing: a second seat, a member at a free table, over 1,000, under 100, a fraction, a second seat from one network, more than you have', r.map((x) => x[0]).join() === '409,400,400,400,400,409,400'
    && /already sit/.test(r[0][1].error) && /free tables are for visitors/.test(r[1][1].error) && /network already sits/.test(r[5][1].error) && /more Send Power than you have/.test(r[6][1].error)
    && ptsOf(b.id) === 1000 && ptsOf(c.id) === 1000 && ptsOf(pb.id) === 50 && seatsDb(T).length === 1, r.map((x) => x[0] + ' ' + x[1].error).join(' | '));
  const [s2, j2] = await call('/api/poker/sit', { id: T, buyIn: '300' }, b.c, NET + '2');
  let v = null; for (let i = 0; i < 40 && !(v && v.hand); i++) { await sleep(150); v = (await call('/api/poker/table?id=' + T, null, a.c, NET + '1'))[1]; }
  const mine = v && v.seats[v.you.seat], theirs = v && v.seats.find((x) => x && !x.you);
  check('a second member sits (300) and a hand starts within seconds: each sees only their own cards', s2 === 200 && j2.balance === 700 && v && v.hand && mine.cards.length === 2 && theirs.cards === null && theirs.inHand, js([s2, v && v.hand]));
  const notMine = v.hand.toAct === v.you.seat ? b : a, notIp = notMine === a ? NET + '1' : NET + '2';
  const oot = await call('/api/poker/act', { id: T, action: 'call' }, notMine.c, notIp);
  check('  ...a move out of turn is refused in the rules\' own words', oot[0] === 400 && /not your turn/.test(oot[1].error), js(oot.slice(0, 2)));
  // a long poll: the version the viewer has waits for the next change
  const t0 = Date.now(), waiting = call('/api/poker/table?id=' + T + '&v=' + v.v, null, a.c, NET + '1');
  await sleep(300);
  let guard = 0, last = null;
  while (guard++ < 30) {
    const w = (await call('/api/poker/table?id=' + T, null, a.c, NET + '1'))[1];
    if (!w.hand) { last = w.last; break; }
    const who = w.hand.toAct === w.you.seat ? a : b, ip = who === a ? NET + '1' : NET + '2';
    const m = (await call('/api/poker/table?id=' + T, null, who.c, ip))[1].you.moves;
    await call('/api/poker/act', { id: T, action: m.check ? 'check' : 'call' }, who.c, ip);
  }
  const lp = await waiting;
  check('  ...a view asked for at the version already seen waits for the next move (a long poll), then answers', lp[0] === 200 && lp[1].v > v.v && Date.now() - t0 >= 250, Date.now() - t0);
  const vt = (await call('/api/poker/table?id=' + T, null, a.c, NET + '1'))[1], stacks = vt.seats.filter(Boolean).map((x) => x.stack), kept = seatsDb(T);
  check('the hand is played out over the API to a showdown: both hands are shown, the stacks add up to 800 less the Arcade\'s 1%, and poker_seats keeps them', last && last.showdown && last.shown.length === 2 && stacks.reduce((x, y) => x + y, 0) + last.kept === 800
    && js(kept.map((x) => x.stack).sort()) === js(stacks.slice().sort()), js([last, stacks, kept]));
  const bStack = vt.seats.find((x) => x && !x.you).stack;
  const [ls, lj] = await call('/api/poker/leave', { id: T }, b.c, NET + '2');
  const play = db.prepare("SELECT game, stake, payout, params FROM arcade_plays WHERE user_id = ?").all(b.id), evb = db.prepare("SELECT amount FROM points_events WHERE user_id = ? AND kind = 'poker' ORDER BY id").all(b.id).map((x) => x.amount);
  check('standing up between hands hands the stack back at once: Send Power, a points_events row, an arcade_plays row (game poker), and the notice', ls === 200 && !lj.you && lj.stood && lj.stood.stack === bStack && lj.stood.buyIn === 300 && lj.balance === 700 + bStack && ptsOf(b.id) === 700 + bStack
    && js(evb) === js([-300, bStack]) && js(play) === js([{ game: 'poker', stake: 300, payout: bStack, params: T }]) && seatsDb(T).length === 1, js([ls, lj.stood, evb, play]));
  await call('/api/poker/leave', { id: T }, a.c, NET + '1');
  check('  ...and the other stands up too: every Send Power the two sat down with is back but the Arcade\'s 1%', ptsOf(a.id) + ptsOf(b.id) + last.kept === 3000 && seatsDb(T).length === 0, [ptsOf(a.id), ptsOf(b.id), last.kept]);
  // signed out: the free tables, with the free stack
  const noAge = await call('/api/poker/sit', { id: 'free-1', buyIn: '100' }, 'x=1', NET + '5');
  const [gs, gj, gc] = await call('/api/poker/sit', { id: 'free-1', buyIn: '400' }, 'jsi_age=18', NET + '5');
  const tok = (/jsi_guest=([0-9a-f]{64})/.exec(gc) || [])[1], gk = tok ? createHash('sha256').update(tok).digest('hex') : '', jar = 'jsi_age=18; jsi_guest=' + tok;
  if (gk) guests.push(gk);
  const atReal = await call('/api/poker/sit', { id: T, buyIn: '100' }, jar, NET + '6');
  const gRow = gk ? db.prepare('SELECT points FROM arcade_free WHERE guest = ?').get(gk) : null;
  check('signed out: the 18+ question first; then a free table seats the visitor with 400 of their free stack (1,000 → 600) under a guest name, and a Send Power table asks them to sign in',
    noAge[0] === 403 && gs === 200 && gj.balance === 600 && gRow && gRow.points === 600 && /^Guest \d{4}$/.test(gj.seats[gj.you.seat].name) && atReal[0] === 401 && seatsDb('free-1').some((x) => x.guest === gk && x.user_id === null), js([noAge[0], gs, gj.error, atReal[0]]));
  const [gl, glj] = await call('/api/poker/leave', { id: 'free-1' }, jar, NET + '5');
  check('  ...and standing up puts it back in the free stack (no one\'s Send Power moves)', gl === 200 && glj.balance === 1000 && db.prepare('SELECT points FROM arcade_free WHERE guest = ?').get(gk).points === 1000 && seatsDb('free-1').length === 0, js([gl, glj.balance]));
  check('a restart hands every seat back: each poker_seats stack to its member\'s Send Power (and an arcade_plays row) or its free stack, then the table is cleared',
    /\(function pokerRefundAtBoot\(\) \{\s*const rows = db\.prepare\('SELECT \* FROM poker_seats'\)\.all\(\);[\s\S]{0,400}pokerCredit\(r\.user_id \? 'u:' \+ r\.user_id : 'g:' \+ r\.guest, r\.stack, t\);[\s\S]{0,400}DELETE FROM poker_seats/.test(SRC));
  check('  ...a free stack is not topped up for a new day while it sits at a table; a backup keeps no guest seat; this machine itself is no network',
    /r\.refilled !== ymd\(\) && !pokerWho\.has\('g:' \+ gk\)\)/.test(SRC) && /'DELETE FROM poker_seats WHERE guest IS NOT NULL'/.test(SRC) && /\/\^\(127\\\.\|::1\$\|::ffff:127\\\.\)\/\.test\(ip\)\) return null;/.test(SRC));
} catch (e) { check('the server checks ran to the end', false, e && e.stack); }

/* ═══ 3. the pages ═══ */
try {
  const play = readFileSync(path.join(ROOT, 'public', 'arcade', 'play.html'), 'utf8'), idx = readFileSync(path.join(ROOT, 'public', 'arcade', 'js', 'games', 'index.js'), 'utf8');
  const res = await fetch(BASE + '/arcade/js/games/poker.js'), css = await fetch(BASE + '/arcade/css/games/poker.css');
  check('Send Poker is on the Arcade\'s list, its screen and styles served to the frame', /import poker from "\.\/poker\.js";/.test(idx) && /coinflip, poker(?:, \w+)*\]/.test(idx) && /href="\/arcade\/css\/games\/poker\.css"/.test(play) && res.status === 200 && css.status === 200);
} catch (e) { check('the page checks ran', false, e && e.message); }

// the throwaway members (their sessions, points_events and arcade_plays cascade) and the free stacks this suite made
for (const id of made) try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}
for (const gk of guests) try { db.prepare('DELETE FROM arcade_free WHERE guest = ?').run(gk); } catch {}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
