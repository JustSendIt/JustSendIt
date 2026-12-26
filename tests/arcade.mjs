/* ===== The Arcade: SendArcade's nine games, played with Send Power (owner, 2026-11-29: "Fork the SendArcade code and make it the
   Arcade tab … Make it so that people can only gamble with their Send Power for right now") =====
   1. The games (lib/arcade.js), on chosen random values: each one's rule as SendArcade's contract has it (contracts/games/*.sol) —
      the 1% rake, coinflip's low bit, dice's roll under or over, the slot strip and its paytable, plinko's popcount bucket and its
      tables, roulette's 37 numbers and its 36× straight up, keno's draw of 10 of 40, rocket's crash point, the mines multiplier and
      its 1000× cap, blackjack's cards from keccak256(rand, i); the params each game takes and the ones it refuses; and every game's
      exact return (worked out, not sampled) at or under 99% of the stake.
   2. The runner's server: one member plays every game; the stake leaves Send Power and the payout comes back in the same request,
      one points_events row per play (kind 'arcade', never a Biggest Sender figure), one arcade_plays row each; a round of Mines
      and a hand of Blackjack across requests; a round left open is settled as it stands when a new one starts; more than you have,
      a fraction, a play the game does not take, a step with no round open and a guest are refused and change nothing.
   3. The pages: /arcade frames /arcade/play (frame-src 'self' there only), /arcade/play may be framed by this origin only (and is
      noindex); every other page still frames nothing of ours and may not be framed; the old Rocket Run, slot machine and
      competitions scripts are gone; the games' sounds follow the nav's pause; the frame asks the page to sign in.
   4. A muted headless Chrome: a signed-in member opens /arcade, plays Dice and Coinflip in the frame, and the balance the frame
      shows is the database's. Without a Chrome (a CI runner) this part is skipped and says so. */
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, DB_PATH, SERVER_JS } from './_paths.mjs';

const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const A = createRequire(import.meta.url)(path.join(ROOT, 'lib', 'arcade.js'));
const { keccak256, solidityPacked } = createRequire(import.meta.url)('ethers');
const SRC = readFileSync(SERVER_JS, 'utf8');
const read = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [], notes = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (t, v) => JSON.stringify({ t, v });
const js = (x) => JSON.stringify(x, (k, v) => (typeof v === 'bigint' ? String(v) : v));
const R = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const ONE = 10n ** 18n;

/* ═══ 1. the games ═══ */
try {
  const p = (g, sp, params, st, r) => A.play(g, sp, params, st, r);
  let o = p('coinflip', 100, J(['uint256'], ['1']), null, R(3)), o2 = p('coinflip', 100, J(['uint256'], ['1']), null, R(2));
  check('the rake is 1% of the stake and the rest is played: coinflip pays 2× the net on its low bit (100 → 198, whole Send Power)', o.ok && o.net === 99n * ONE && o.paidSP === 198n && o2.paidSP === 0n, [o.paidSP, o2.paidSP]);
  o = p('dice', 100, J(['uint256', 'bool'], ['4950', false]), null, R(4949)); o2 = p('dice', 100, J(['uint256', 'bool'], ['4950', false]), null, R(4950));
  const o3 = p('dice', 100, J(['uint256', 'bool'], ['4950', true]), null, R(5050));
  check('dice rolls rand % 10000: under the chance wins net × 10000 / chance (4949 wins, 4950 loses), over wins from 10000 − chance', o.paidSP === 200n && o2.paidSP === 0n && o3.paidSP === 200n && o.events[0].event === 'DiceRolled' && o.events[0].roll === '4949', js([o.events, o3.paidSP]));
  // the slot strip: reel 1 stop s, reel 2 s+7, reel 3 s+13 (SlotsFacet.slotsSymbol); stops 4, 7, 1 are three rockets (code 4)
  const strip = (i) => Number((0x60253410523160543210n >> (BigInt(i % 20) * 4n)) & 0xFn);
  const rr = BigInt(4) | (BigInt(7) << 64n) | (BigInt(1) << 128n);
  o = p('slots', 300, '', null, R(rr));
  check('the slot machine: three reels from 64-bit slices of rand % 20, the strip offsets 0 / 7 / 13; three rockets pay 333.33×', strip(4) === 4 && strip(7 + 7) === 4 && strip(1 + 13) === 4 && o.events[0].multX100 === '33333' && o.paidSP === (297n * ONE * 33333n / 100n) / ONE, js(o.events));
  check('  ...and its paytable: cherries 2× / 5×, two rockets 10×, triples 25× to 250× (in thirds, ×100)', A.slotsMultX100([0, 13, 0]) === BigInt(Math.floor(500 / 3)) && A.slotsMultX100([0, 0, 0]) === BigInt(Math.floor(200 / 3)) && A.slotsMultX100([4, 7, 0]) === BigInt(Math.floor(1000 / 3)) && A.slotsMultX100([1, 1, 1]) === 0n, [A.slotsMultX100([0, 13, 0]), A.slotsMultX100([0, 0, 0]), A.slotsMultX100([4, 7, 0])]);
  o = p('plinko', 100, J(['uint256', 'uint256'], ['16', '2']), null, R(0xffff)); o2 = p('plinko', 100, J(['uint256', 'uint256'], ['8', '0']), null, R(0b10101));
  check('plinko: the ball\'s path is the low `rows` bits, its bucket their count; 16 rows, high risk, all right pays 647.51×', o.events[0].bucket === '16' && o.events[0].multX100 === '64751' && o2.events[0].bucket === '3' && o2.events[0].multX100 === '93', js([o.events, o2.events]));
  check('  ...and every table is symmetric, as the contract mirrors it', Object.values(A.PLINKO).every((byRisk) => byRisk.every((t) => t.join() === [...t].reverse().join())));
  o = p('roulette', 100, J(['uint64[]', 'uint16[]'], [[String(1n << 17n)], ['10000']]), null, R(37 + 17));
  o2 = p('roulette', 100, J(['uint64[]', 'uint16[]'], [[String((1n << 1n) | (1n << 2n)), String(1n << 0n)], ['5000', '5000']]), null, R(2));
  check('roulette: the number is rand % 37; a straight-up chip pays 36× the net, a split pays 18× its share', o.events[0].number === '17' && o.paidSP === 3564n && o2.paidSP === 891n, [o.paidSP, o2.paidSP]);
  const drawn = A.kenoDraw(R(42)); let bits = 0; for (let x = drawn; x; x &= x - 1n) bits++;
  let r = R(42), deck = [...Array(40).keys()], m = 0n;
  for (let i = 0; i < 10; i++) { r = keccak256(solidityPacked(['bytes32', 'uint256'], [r, BigInt(i)])); const j = i + Number(BigInt(r) % BigInt(40 - i)); [deck[i], deck[j]] = [deck[j], deck[i]]; m |= 1n << BigInt(deck[i]); }
  check('keno draws 10 of 40 by the contract\'s shuffle (keccak256(r, i), a partial Fisher-Yates), and pays by picks and hits', bits === 10 && drawn === m && A.kenoMult(10, 10) === 143242n && A.kenoMult(1, 1) === 396n && A.kenoMult(3, 1) === 0n);
  check('rocket\'s crash point: 100 × 2^52 / (2^52 − top 52 bits + 1) — under 1.00× at zero (0.99×); a target at or under the crash is paid target × net', A.rocketCrashX100(R(0)) === 99n && A.rocketCrashX100('0x8' + '0'.repeat(63)) === 199n && p('rocket', 100, J(['uint256'], ['101']), null, R(0)).paidSP === 0n
    && p('rocket', 100, J(['uint256'], ['200']), null, '0x' + 'f'.repeat(64)).paidSP === 198n, A.rocketCrashX100('0x' + '8' + '0'.repeat(63)));
  check('mines: the multiplier after k safe tiles is the product of (25 − i) / (25 − m − i), rounded down each step, capped at 1000×', A.minesMult(3n, 1n) === (ONE * 25n) / 22n && A.minesMult(24n, 1n) === 25n * ONE && A.minesMult(20n, 5n) === 1000n * ONE);
  o = p('mines', 100, J(['uint256', 'uint256', 'uint256'], ['0', '3', '7']), null, R(3));
  o2 = p('mines', 100, J(['uint256', 'uint256', 'uint256'], ['0', '3', '7']), null, R(2));
  const cash = A.play('mines', 0, J(['uint256', 'uint256', 'uint256'], ['2', '3', '0']), o.state, R(1));
  check('  ...a tile is a mine when rand % unrevealed < mines (25 left, 3 mines: 2 is a mine, 3 is safe); cashing out pays the net × the multiplier', o.ok && o.events[0].mine === false && o.state.active && o2.events[0].mine === true && !o2.state.active && cash.paidSP === (99n * ONE * ((ONE * 25n) / 22n) / ONE) / ONE && !cash.state.active, js([o.events, cash.paidSP]));
  check('  ...a step stakes nothing and needs a round open; a tile already shown is refused', !A.play('mines', 0, J(['uint256', 'uint256', 'uint256'], ['1', '3', '1']), null).ok && !A.play('mines', 5, J(['uint256', 'uint256', 'uint256'], ['1', '3', '1']), o.state).ok && !A.play('mines', 0, J(['uint256', 'uint256', 'uint256'], ['1', '3', '7']), o.state).ok);
  const card = (rand, i) => Number(BigInt(keccak256(solidityPacked(['bytes32', 'uint256'], [rand, BigInt(i)]))) % 13n) + 1;
  let deal = null, seed = 0; while (seed < 400) { const d = A.play('blackjack', 100, J(['uint256'], ['0']), null, R(seed)); if (d.state && d.state.active) { deal = { d, seed }; break; } seed++; }
  check('blackjack: cards are keccak256(rand, i) % 13 + 1 — yours 0 and 1, the dealer\'s up card 2 — and a hand stays open until you stand', deal && js(deal.d.events[0].playerCards) === js([card(R(deal.seed), 0), card(R(deal.seed), 1)].map(String)) && deal.d.events[0].dealerCards[0] === String(card(R(deal.seed), 2)), js(deal && deal.d.events));
  const stand = A.play('blackjack', 0, J(['uint256'], ['2']), deal.d.state, R(77));
  const res = stand.events.find((e) => e.event === 'BlackjackResult'), dc = stand.events.find((e) => e.event === 'BlackjackCards').dealerCards.map(Number);
  const best = (cs) => { let h = 0, a = 0; for (const c of cs) { h += c > 10 ? 10 : c; if (c === 1) a++; } return a && h + 10 <= 21 ? h + 10 : h; };
  check('  ...standing draws the dealer to 17 from the stand\'s own random value; a win pays 2×, a push the net back', stand.ok && best(dc) >= 17 && Number(res.dealerTotal) === best(dc) && !stand.state.active
    && stand.paidSP === (Number(res.dealerTotal) > 21 || Number(res.playerTotal) > Number(res.dealerTotal) ? 198n : Number(res.playerTotal) === Number(res.dealerTotal) ? 99n : 0n), js(stand.events));
  let nat = null; for (let s = 0; s < 5000 && !nat; s++) { const d = A.play('blackjack', 100, J(['uint256'], ['0']), null, R(s)); if (d.events.some((e) => e.event === 'BlackjackResult' && e.playerTotal === '21' && e.dealerTotal === '0')) nat = d; }
  check('  ...a natural blackjack against no dealer blackjack pays 3:2 on the spot (100 → 247 after the rake)', nat && nat.paidSP === 247n && !nat.state.active, nat && nat.paidSP);
  check('each game takes only its own params: a wrong type, a missing value, an out-of-range choice, roulette chips that do not add up', !A.play('dice', 10, J(['uint256'], ['50']), null).ok && !A.play('dice', 10, J(['uint256', 'bool'], ['99', true]), null).ok
    && !A.play('coinflip', 10, J(['uint256'], ['2']), null).ok && !A.play('plinko', 10, J(['uint256', 'uint256'], ['10', '0']), null).ok && !A.play('rocket', 10, J(['uint256'], ['100']), null).ok
    && !A.play('roulette', 10, J(['uint64[]', 'uint16[]'], [['2'], ['5000']]), null).ok && !A.play('keno', 10, J(['uint256'], [String((1n << 11n) - 1n)]), null).ok && !A.play('poker', 10, '', null).ok && !A.play('dice', 10, '{not json', null).ok);
  // the exact return of each game (worked out from its tables, not sampled): never more than the 99% the rake leaves
  const C = (n, k) => { let x = 1; for (let i = 0; i < k; i++) x = (x * (n - i)) / (i + 1); return x; };
  const plinkoRtp = Object.entries(A.PLINKO).flatMap(([rows, byRisk]) => byRisk.map((t) => 0.99 * t.reduce((s, mm, k) => s + (C(Number(rows), k) / 2 ** Number(rows)) * mm / 100, 0)));
  const kenoRtp = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => 0.99 * Array.from({ length: k + 1 }, (_, h) => (C(10, h) * C(30, k - h) / C(40, k)) * Number(A.kenoMult(k, h)) / 100).reduce((a, b) => a + b, 0));
  let slots = 0; for (let a = 0; a < 20; a++) for (let b = 0; b < 20; b++) for (let c = 0; c < 20; c++) slots += Number(A.slotsMultX100([a, b, c])) / 100 / 8000;
  const rocketRtp = [101, 150, 200, 1000, 10000].map((t) => 0.99 * (t / 100) * (1 / (t / 100)));
  check('every game returns at most 99% of what is staked (worked out exactly): plinko, keno, slots, dice, coinflip, rocket, roulette', [...plinkoRtp, ...kenoRtp, 0.99 * slots, ...rocketRtp, 0.99, 0.99 * 36 / 37].every((x) => x <= 0.990001) && Math.abs(0.99 * slots - 0.979) < 0.01,
    js({ plinko: plinkoRtp.map((x) => x.toFixed(4)), keno: kenoRtp.map((x) => x.toFixed(4)), slots: (0.99 * slots).toFixed(4) }));
} catch (e) { check('the game checks ran to the end', false, e && e.stack); }

/* ═══ 2. the runner's server ═══ */
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000'); db.exec('PRAGMA foreign_keys = ON');   // a deleted member takes their plays and sessions with them
function member(points) {
  const name = '__arc' + randomBytes(3).toString('hex'), t = Date.now(), sid = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO users (username, created_at, points, tos_at, tos_version) VALUES (?, ?, ?, ?, ?)').run(name, t, points, t, '2026-11-24');
  const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?, ?, ?, ?, 1)').run(createHash('sha256').update(sid).digest('hex'), id, t, t + 864e5);
  return { id, name, sid };
}
const ptsOf = (id) => db.prepare('SELECT points FROM users WHERE id = ?').get(id).points;
const H = (u) => ({ 'Content-Type': 'application/json', Origin: BASE, ...(u ? { Cookie: 'sid=' + u.sid + '; jsi_age=18' } : { Cookie: 'jsi_age=18' }) });
const play = async (u, game, stake, params) => { const r = await fetch(BASE + '/api/arcade/play', { method: 'POST', headers: H(u), body: JSON.stringify({ game, stake: String(stake), params }) }); return [r.status, await r.json()]; };
const made = [];
try {
  const u = member(1000); made.push(u.id);
  const cfg = await (await fetch(BASE + '/api/arcade/config', { headers: H(u) })).json();
  check('/api/arcade/config lists the eleven games (Send Power, 1% rake; Send Poker and Send Chess as live games) and your own Send Power', cfg.unit === 'Send Power' && cfg.rakeBps === 100 && cfg.games.map((g) => g.key).sort().join() === 'blackjack,chess,coinflip,dice,keno,mines,plinko,poker,rocket,roulette,slots' && cfg.games.find((g) => g.key === 'poker').live === true && cfg.games.find((g) => g.key === 'chess').live === true && cfg.me && cfg.me.points === 1000, JSON.stringify(cfg.me));
  const before = ptsOf(u.id); let staked = 0, paid = 0; const bad = [];
  for (const [g, s, prm] of [['coinflip', 10, J(['uint256'], ['0'])], ['dice', 10, J(['uint256', 'bool'], ['4950', true])], ['slots', 10, J([], [])], ['plinko', 10, J(['uint256', 'uint256'], ['8', '0'])],
    ['roulette', 10, J(['uint64[]', 'uint16[]'], [[String((1n << 37n) - 2n & ((1n << 19n) - 2n))], ['10000']])], ['keno', 10, J(['uint256'], ['31'])], ['rocket', 10, J(['uint256'], ['150'])]]) {
    const [st, j] = await play(u, g, s, prm);
    if (st !== 200 || !j.rand || !/^0x[0-9a-f]{64}$/.test(j.rand) || j.stake !== String(BigInt(s) * ONE)) bad.push(g + ' ' + st + ' ' + JSON.stringify(j).slice(0, 120));
    else { staked += s; paid += Number(BigInt(j.payout) / ONE); }
  }
  const after = ptsOf(u.id);
  check('a member plays seven games: each answer is the game\'s result (its stake and payout in the games\' unit, a fresh 32-byte random value) and Send Power moves by exactly stake out, payout in', !bad.length && after === before - staked + paid, bad.join(' | ') || [before, staked, paid, after]);
  const pe = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(amount), 0) s, COALESCE(SUM(comp_amount), 0) c, MIN(mult) mm FROM points_events WHERE user_id = ? AND kind = 'arcade'").get(u.id);
  const ap = db.prepare('SELECT COUNT(*) n, SUM(stake) s, SUM(payout) p FROM arcade_plays WHERE user_id = ?').get(u.id);
  check('  ...each play that changed it is one points_events row (kind arcade, the net change, never a Biggest Sender figure) and every play an arcade_plays row', pe.s === after - before && pe.c === 0 && pe.mm === 1 && ap.n === 7 && ap.s === staked && ap.p === paid, JSON.stringify([pe, ap]));
  check('  ...and the boot backfill that counts points for the Biggest Sender board leaves Arcade rows out', /kind NOT IN \('commxp','convxp','commact','squadxp','arcade','arcade_free','poker','perps'\)/.test(SRC));
  // a round of Mines across requests, and a hand of Blackjack
  const MP = (a, mm, t) => J(['uint256', 'uint256', 'uint256'], [String(a), String(mm), String(t)]);
  let [s1, m1] = await play(u, 'mines', 20, MP(0, 1, 0));
  let mineOk = s1 === 200 && m1.details[0].event === 'MinesStep';
  if (mineOk && !m1.details[0].mine) { const [s2, m2] = await play(u, 'mines', 0, MP(2, 1, 0)); mineOk = s2 === 200 && m2.details[0].payout === m2.payout && BigInt(m2.payout) > 0n; }
  const [b1, d1] = await play(u, 'blackjack', 20, J(['uint256'], ['0']));
  let bjOk = b1 === 200 && d1.details[0].event === 'BlackjackCards';
  if (bjOk && !d1.details.some((e) => e.event === 'BlackjackResult')) { const [b2, d2] = await play(u, 'blackjack', 0, J(['uint256'], ['2'])); bjOk = b2 === 200 && d2.details.some((e) => e.event === 'BlackjackResult'); }
  check('a round of Mines (start on a tile, cash out) and a hand of Blackjack (deal, stand) play across requests', mineOk && bjOk, JSON.stringify([m1, d1]).slice(0, 300));
  // a Mines round left open, then a new one: the open one is cashed out where it stands first
  const u2 = member(500); made.push(u2.id);
  let open = null; for (let i = 0; i < 6 && !open; i++) { const [, j] = await play(u2, 'mines', 10, MP(0, 1, 3)); if (j.details && !j.details[0].mine) open = j; }
  const p0 = ptsOf(u2.id), [s3, j3] = await play(u2, 'mines', 10, MP(0, 1, 4));
  const settledRow = db.prepare("SELECT stake, payout FROM arcade_plays WHERE user_id = ? AND params = 'settled-open' ORDER BY id DESC LIMIT 1").get(u2.id);
  check('a Mines board left open is settled as it stands when the next one starts (cashed out, its Send Power back, said in the answer), then the new one plays', open && s3 === 200 && j3.settled && j3.settled.game === 'Mines' && j3.settled.paid === settledRow.payout && settledRow.stake === 0 && j3.settled.paid >= 9
    && ptsOf(u2.id) === p0 + j3.settled.paid - 10 + Number(BigInt(j3.payout) / ONE), JSON.stringify([j3.settled, settledRow]));
  // the refusals change nothing
  const p1 = ptsOf(u.id), n1 = db.prepare('SELECT COUNT(*) n FROM arcade_plays WHERE user_id = ?').get(u.id).n;
  const over = await play(u, 'coinflip', p1 + 1, J(['uint256'], ['0'])), frac = await play(u, 'coinflip', '1.5', J(['uint256'], ['0'])), notTaken = await play(u, 'dice', 10, J(['uint256', 'bool'], ['20000', true]));
  const noRound = await play(u, 'blackjack', 0, J(['uint256'], ['1'])), noGame = await play(u, 'poker', 1, J([], []));
  // a visitor signed out who has not answered the 18+ question plays nothing (signed out and answered, they play free: below)
  const guestRes = await fetch(BASE + '/api/arcade/play', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ game: 'dice', stake: '1', params: J(['uint256', 'bool'], ['4950', true]) }) }), guest = [guestRes.status, await guestRes.json()];
  check('refused, and nothing changes: more than you have, a fraction, a play the game does not take, a step with no round open, no such game, a visitor who has not answered the 18+ question (403)',
    over[0] === 400 && /more Send Power than you have/.test(over[1].error) && frac[0] === 400 && notTaken[0] === 400 && noRound[0] === 400 && /no round open/.test(noRound[1].error) && noGame[0] === 404 && guest[0] === 403 && /18 or older/.test(guest[1].error)
    && ptsOf(u.id) === p1 && db.prepare('SELECT COUNT(*) n FROM arcade_plays WHERE user_id = ?').get(u.id).n === n1, JSON.stringify([over, frac, notTaken, noRound, noGame, guest].map((x) => x[0])));
  const broke = member(0); made.push(broke.id);
  const none = await play(broke, 'coinflip', 1, J(['uint256'], ['0']));
  check('  ...and a member with no Send Power is told to earn some first', none[0] === 400 && /no Send Power to play with yet/.test(none[1].error), none[1].error);
  const hist = await (await fetch(BASE + '/api/arcade/history', { headers: H(u) })).json();
  check('/api/arcade/history answers your own last plays and totals (a guest is refused)', Array.isArray(hist.plays) && hist.plays.length >= 9 && hist.totals.n === hist.plays.length && (await fetch(BASE + '/api/arcade/history', { headers: H(null) })).status === 401, JSON.stringify(hist.totals));
} catch (e) { check('the server checks ran to the end', false, e && e.stack); }

/* ═══ 2b. free play (owner, 2026-11-30: "allow users to play for free with a free stack of send power that can translate to real send
   power if they sign up and verify their Send holdings") ═══ */
try {
  const NET = '10.79.' + (1 + (process.pid % 200)) + '.';
  const gpost = async (path, body, cookie, ip) => { const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: cookie, 'X-Forwarded-For': ip || NET + '1' }, body: JSON.stringify(body) }); return [r.status, await r.json(), r.headers.get('set-cookie') || '']; };
  const gcfg = async (cookie, ip) => (await (await fetch(BASE + '/api/arcade/config', { headers: { Cookie: cookie, 'X-Forwarded-For': ip || NET + '1' } })).json()).free;
  const DICE = J(['uint256', 'bool'], ['4950', true]), FLIP = J(['uint256'], ['1']);
  const before = await gcfg('jsi_age=18');
  const [s1, p1, c1] = await gpost('/api/arcade/play', { game: 'dice', stake: '100', params: DICE }, 'jsi_age=18');
  const tok = (/jsi_guest=([0-9a-f]{64})/.exec(c1) || [])[1], jar = 'jsi_age=18; jsi_guest=' + tok, gk = tok ? createHash('sha256').update(tok).digest('hex') : '';
  const row = gk ? db.prepare('SELECT points, ip, claimed_by FROM arcade_free WHERE guest = ?').get(gk) : null;
  check('signed out, the Arcade plays a free stack: 1,000 free Send Power offered before the first play, then kept for the browser (a jsi_guest cookie, stored only as its hash) and moved by each play — no account touched',
    before && before.points === 1000 && before.cap === 10000 && !before.started && s1 === 200 && p1.free === true && !!tok && /HttpOnly/.test(c1) && row && row.points === p1.balance && p1.balance === 1000 - 100 + Number(BigInt(p1.payout) / ONE) && row.ip && !row.claimed_by,
    JSON.stringify([before, s1, p1.balance, !!tok, row]));
  let last = p1; for (let i = 0; i < 3; i++) last = (await gpost('/api/arcade/play', { game: 'coinflip', stake: '10', params: FLIP }, jar))[1];
  const over = await gpost('/api/arcade/play', { game: 'dice', stake: '99999999', params: DICE }, jar);
  check('  ...the next plays use the same stack, and a play bigger than it is refused, changing nothing', last.free && db.prepare('SELECT points FROM arcade_free WHERE guest = ?').get(gk).points === last.balance && over[0] === 400 && /more free Send Power than you have/.test(over[1].error), JSON.stringify([last.balance, over]));
  // a stack that ran low, on a later day, is topped back up to 1,000
  db.prepare("UPDATE arcade_free SET points = 5, refilled = '2000-1-1' WHERE guest = ?").run(gk);
  const topped = await gcfg(jar);
  check('  ...a stack that ran low is topped back up to 1,000 on a new day', topped.points === 1000 && db.prepare('SELECT points FROM arcade_free WHERE guest = ?').get(gk).points === 1000, JSON.stringify(topped));
  // a network starts only so many new stacks a day
  const NET2 = '10.78.' + (1 + (process.pid % 200)) + '.9', starts = [];
  for (let i = 0; i < 6; i++) starts.push((await gpost('/api/arcade/play', { game: 'coinflip', stake: '1', params: FLIP }, 'jsi_age=18', NET2))[0]);
  check('  ...one network starts at most 5 new free stacks a day (clearing cookies is not a new stack every time), then is told to sign in or come back tomorrow', starts.slice(0, 5).every((x) => x === 200) && starts[5] === 429, starts.join(','));
  // making it real
  const m = member(100); made.push(m.id);   // removed with the others at the end
  const mjar = jar + '; sid=' + m.sid, mcfg = await gcfg(mjar);
  check('signed in on that browser, the stack shows as one that can be made real, and the account as not yet verified', mcfg && mcfg.claimable === true && mcfg.verified === false && mcfg.points === 1000, JSON.stringify(mcfg));
  const unv = await gpost('/api/arcade/free/claim', {}, mjar);
  check('  ...making it real before the $SEND holdings are verified is refused (needVerify), and the free Send Power waits', unv[0] === 403 && unv[1].needVerify === true && /Verify your \$SEND holdings first/.test(unv[1].error) && ptsOf(m.id) === 100 && db.prepare('SELECT points FROM arcade_free WHERE guest = ?').get(gk).points === 1000, JSON.stringify(unv[1]));
  db.prepare('UPDATE users SET holder_verified_at = ? WHERE id = ?').run(Date.now(), m.id);
  db.prepare('UPDATE arcade_free SET points = 25000 WHERE guest = ?').run(gk);   // a lucky run: more than can be made real
  const ok = await gpost('/api/arcade/free/claim', {}, mjar);
  const pe = db.prepare("SELECT amount, comp_amount, mult FROM points_events WHERE user_id = ? AND kind = 'arcade_free'").all(m.id), after = db.prepare('SELECT points, claimed_by, claimed_points FROM arcade_free WHERE guest = ?').get(gk);
  check('  ...verified, "Make it real" adds the stack to the account\'s Send Power, at most 10,000 (25,000 played up → 10,000), as one arcade_free row that is never a Biggest Sender figure; the stack is spent and marked as made real',
    ok[0] === 200 && ok[1].amount === 10000 && ptsOf(m.id) === 10100 && pe.length === 1 && pe[0].amount === 10000 && pe[0].comp_amount === 0 && pe[0].mult === 1 && after.points === 0 && after.claimed_by === m.id && after.claimed_points === 10000
    && /kind NOT IN \('commxp','convxp','commact','squadxp','arcade','arcade_free','poker','perps'\)/.test(SRC), JSON.stringify([ok, pe, after]));
  const again = await gpost('/api/arcade/free/claim', {}, mjar);
  // another browser's stack, the same account: once per account
  const [, , c2] = await gpost('/api/arcade/play', { game: 'coinflip', stake: '1', params: FLIP }, 'jsi_age=18', NET + '7');
  const tok2 = (/jsi_guest=([0-9a-f]{64})/.exec(c2) || [])[1];
  const twice = await gpost('/api/arcade/free/claim', {}, 'jsi_age=18; jsi_guest=' + tok2 + '; sid=' + m.sid, NET + '7');
  check('  ...once per stack and once per account: the same stack again, and another browser\'s stack on the same account, are refused', again[0] === 400 && /already been made real/.test(again[1].error) && twice[0] === 409 && /once per account/.test(twice[1].error) && ptsOf(m.id) === 10100, JSON.stringify([again[1], twice[1]]));
  const signedOut = await gpost('/api/arcade/free/claim', {}, jar);
  check('  ...signed out there is nothing to make real on (401); and the free stacks\' network index is cleared after two days, an idle stack nobody made real deleted after 30, and a backup carries neither',
    signedOut[0] === 401 && /UPDATE arcade_free SET ip = NULL, net = NULL WHERE \(ip IS NOT NULL OR net IS NOT NULL\) AND created_at < \?'\)\.run\(t - 2 \* DAY_MS\)/.test(SRC) && /DELETE FROM arcade_free WHERE claimed_by IS NULL AND updated_at < \?'\)\.run\(t - GUEST_KEEP_MS\)/.test(SRC)
    && /'DELETE FROM arcade_free WHERE claimed_by IS NULL', 'UPDATE arcade_free SET ip = NULL, net = NULL',/.test(SRC), signedOut[0]);
  for (const k of [gk, tok2 ? createHash('sha256').update(tok2).digest('hex') : '']) if (k) db.prepare('DELETE FROM arcade_free WHERE guest = ?').run(k);
  db.prepare("DELETE FROM arcade_free WHERE ip IS NOT NULL AND claimed_by IS NULL AND created_at > ?").run(Date.now() - 10 * 60e3);   // this run's other stacks (the network cap's)
} catch (e) { check('the free play checks ran to the end', false, e && e.stack); }

/* ═══ 3. the pages ═══ */
try {
  const ARC = read('arcade.html');
  const page = await fetch(BASE + '/arcade', { headers: { Cookie: 'jsi_age=18' } }), frame = await fetch(BASE + '/arcade/play', { headers: { Cookie: 'jsi_age=18' } }), other = await fetch(BASE + '/about', { headers: { Cookie: 'jsi_age=18' } });
  const cspOf = (r) => r.headers.get('content-security-policy') || '';
  check('/arcade frames this origin (frame-src \'self\') and may not itself be framed', page.status === 200 && /frame-src 'self' https:\/\/dexscreener\.com/.test(cspOf(page)) && /frame-ancestors 'none'/.test(cspOf(page)) && page.headers.get('x-frame-options') === 'DENY', cspOf(page));
  check('  .../arcade/play (the games) may be framed by this origin only, and is never a search result', frame.status === 200 && /frame-ancestors 'self'/.test(cspOf(frame)) && !/frame-ancestors 'none'/.test(cspOf(frame)) && frame.headers.get('x-frame-options') === 'SAMEORIGIN' && /noindex/.test(frame.headers.get('x-robots-tag') || ''), cspOf(frame));
  check('  ...and every other page still frames nothing of ours and may not be framed', !/frame-src 'self'/.test(cspOf(other)) && /frame-ancestors 'none'/.test(cspOf(other)) && other.headers.get('x-frame-options') === 'DENY');
  check('the Arcade page is the frame (described, fullscreen allowed) and its sign-in glue, with Rocket Run and the slot machine gone', /<iframe class="arc-frame" id="arc-frame" src="\/arcade\/play" title="[^"]{20,}" allow="fullscreen" allowfullscreen><\/iframe>/.test(ARC)
    && /<script src="arcadepage\.js"><\/script>/.test(ARC) && !/arcade\.js"|slots\.js|slots\.css|id="arc-game"|id="slots"/.test(ARC) && ['arcade.js', 'slots.js', 'slots.css'].every((f) => !existsSync(path.join(ROOT, 'public', f))));
  check('  ...and it says what is played: Send Power only, no monetary value, no coin, wallet or money, 18+', /Send Power only/.test(ARC) && /no monetary value/.test(ARC) && /no coin, wallet or money is involved in any play/.test(ARC) && /18\+/.test(ARC) && /1% of every play stays with the Arcade/.test(ARC));
  const PAGEJS = read('arcadepage.js'), MAIN = read('arcade/js/main.js'), SFXA = read('arcade/js/sfx.js'), PLAY = read('arcade/play.html');
  check('the frame asks the page to sign in, and the page takes that only from its own frame on this origin, then reloads it as the new member', /postMessage\(\{ type: "arcade:signin" \}, location\.origin\)/.test(MAIN) && /e\.origin !== location\.origin \|\| e\.source !== frame\.contentWindow/.test(PAGEJS) && /AUTH\.open\(\)/.test(PAGEJS) && /'auth:change'/.test(PAGEJS));
  check('  ...the games page loads only this site\'s files (its own scripts as modules, no inline script) and SendArcade\'s nine game screens', /<script type="module" src="\/arcade\/js\/main\.js"><\/script>/.test(PLAY) && !/<script>(?!\s*<\/script>)/.test(PLAY) && !/(src|href)="https?:\/\//.test(PLAY)
    && ['rocket', 'slots', 'dice', 'mines', 'plinko', 'blackjack', 'roulette', 'keno', 'coinflip'].every((g) => existsSync(path.join(ROOT, 'public', 'arcade', 'js', 'games', g + '.js')) && PLAY.includes('/arcade/css/games/' + g + '.css')));
  check('  ...every play goes to /api/arcade/play as whole Send Power, and the games\' sounds stop with the nav\'s pause', /fetch\("\/api\/arcade\/play"/.test(MAIN) && /stake: stake\.toString\(\)/.test(MAIN) && /classList\.contains\("motion-off"\)/.test(SFXA) && /if \(muted \|\| document\.hidden \|\| sitePaused\(\)\) return;/.test(SFXA));
  // the code, not its comments (which still tell where each piece came from)
  const GAMEJS = ['coinflip', 'dice', 'slots', 'plinko', 'rocket', 'keno', 'roulette', 'mines', 'blackjack'].map((g) => read('arcade/js/games/' + g + '.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`\\])\/\/[^\n]*/g, '$1')).join('\n');
  const said = [...GAMEJS.matchAll(/(["'`])((?:(?!\1).){0,200}?)\1/g)].map((m) => m[2]).filter((t) => /drand|on-chain|pool cap|another wallet|Multiplayer|rides the same rocket/i.test(t) && !/^\/|\\|^[\w.]+$/.test(t));
  check('  ...and nothing the game screens say is about a chain, drand, a pool or a wallet any more (none of it is true here)', said.length === 0, said.slice(0, 4).join(' | '));
  /* owner, 2026-12-02: "Add in all the sports games that have their own servers to the arcade tab under Sendy.GG as available games for
     people to play. Make it clear that all games in the arcade are in beta testing." */
  const sgg = (/<section class="sgg-games"[\s\S]*?<\/section>/.exec(ARC) || [''])[0], links = [...sgg.matchAll(/<a class="sgg-game" href="https:\/\/sendy\.gg\/(\w+)" target="_blank" rel="noopener" data-tip="[^"]{8,}">/g)].map((m) => m[1]);
  /* owner, 2026-12-04: "make racing like the other sports with it's own servers … Once done also add it as a playable sport on
     SendRH.com arcade page with the other sports" (Send Racing, sendy.gg/racing: game/meta/racing.mjs) */
  /* owner, 2026-12-11: "add the skiing option to the sports and to SendRH arcade under Sendy Universe" (Send Skiing,
     sendy.gg/skiing: game/meta/skiing.mjs) */
  check('under the Sendy.GG banner the Arcade lists the twelve sendy.gg games with a game server of their own (Send Golf, the eight Send Sports pages, Send Racing, Send Skiing and the Send Colosseum), each a new-tab link with its Beta chip; and says they are played against each other, with Send Power or practice $SEND and ETH',
    ARC.indexOf('id="arc-universe"') < ARC.indexOf('class="sgg-banner"') && ARC.indexOf('class="sgg-banner"') < ARC.indexOf('id="sgg-games"') && links.join() === 'golf,soccer,football,basketball,baseball,hockey,tennis,volleyball,bowling,racing,skiing,colosseum'
    && (sgg.match(/class="beta-chip">Beta</g) || []).length === 12 && /play each other right now/.test(sgg) && /Send&nbsp;Power/.test(sgg) && /practice \$SEND and ETH/.test(sgg) && !/no Send Power/.test(ARC) && /Play each other in every sport\./.test(ARC), links.join());
  /* owner, 2026-12-02: "have Sendy Universe games be a tab on the Send Arcade, make that the main game hub that shows all the games
     available to Send users" */
  const tabsHtml = (/<div class="arc-tabs" id="arc-tabs" role="tablist"[\s\S]*?<\/div>/.exec(ARC) || [''])[0], hub = (/<section class="arc-panel arc-hub" id="arc-hub"[\s\S]*?<\/section>/.exec(ARC) || [''])[0];
  const IDX = read('arcade/js/games/index.js'), keys = [...IDX.matchAll(/^import (\w+) from/gm)].map((m) => m[1]);
  const hubArc = [...hub.matchAll(/data-game="(\w+)"/g)].map((m) => m[1]), hubUni = [...hub.matchAll(/href="https:\/\/sendy\.gg\/(\w*)"/g)].map((m) => m[1]);
  const PJ = read('arcadepage.js');
  check('the Arcade is the game hub: its tabs (All games, Send Arcade, Sendy Universe, Leaderboards), All games first and shown, listing every Send Arcade game (each opening in the frame) and Sendy Universe with every sendy.gg game',
    /aria-controls="arc-hub" aria-selected="true"[^>]*>🎮 All games/.test(tabsHtml) && /aria-controls="arc-play"[^>]*>🕹️ Send Arcade/.test(tabsHtml) && /aria-controls="arc-universe"[^>]*>💎 Sendy Universe/.test(tabsHtml) && /aria-controls="cmp"[^>]*data-tab="leaderboards"[^>]*>🏆 Leaderboards<\/button>\s*<\/div>/.test(tabsHtml)
    && hubArc.join() === keys.join() && hubUni.join() === ',' + links.join() && /<section class="arc-play arc-panel" id="arc-play" role="tabpanel"[^>]*hidden>/.test(ARC) && /id="arc-universe" role="tabpanel"[^>]*hidden>/.test(ARC)
    && /frame\.contentWindow\.location\.hash = want/.test(PJ) && /e\.key === 'ArrowRight'/.test(PJ), JSON.stringify([hubArc, keys, hubUni]));
  /* owner, 2026-12-26: "add the SendRH leaderboards back to the arcade page as a tab … show all the opportunities to leaderboards on SendRH
     to participate in and show the results of the 90-day Beta as the last option"; then "show them as little icons like you do with the
     other games that then take the user to the leaderboard in the leaderboard tab". compete.js itself is run here, on the server's own
     answers with sample rows put on the boards, signed out and signed in: the menu, then each board opened from the address. */
  const COMP = read('compete.js'), drawn = {}, IDS = ['bs', 'calls', 'comm', 'squads', 'og', 'all', 'beta'];
  const real = {}; for (const p of ['/api/competitions', '/api/beta']) real[p] = await (await fetch(BASE + p, { headers: { Cookie: 'jsi_age=18' } })).json();
  const row = (n, i, x) => ({ rank: i + 1, username: n, avatar: '🧪', points: 900 - i, og: 0, ...x }), folk = ['Ann', 'Bob', 'Cat', 'Dee', 'Eve'];
  for (const as of [null, 'Bob']) {
    const asked = [], els = {}, on = {}; let moved = 0, focused = null;
    const el = (id) => (els[id] ||= { id, hidden: false, innerHTML: '', textContent: '', contains: () => false, getBoundingClientRect: () => ({ top: 0 }), scrollIntoView() { moved++; }, focus() { focused = id; }, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener() {} });
    ['cmp', 'cmp-menu', 'cmp-board', 'cmp-slot', 'cmp-note', 'cmp-live', 'cmp-back', 'arc-tabs', ...IDS.map((b) => 'cmp-now-' + b)].forEach(el); els.cmp.hidden = true;
    const answer = (p) => p === '/api/squads/weekly' ? { week: real['/api/competitions'].communities.week, board: [{ id: 7, name: 'Night Crew', xpWeek: 40, memberCount: 3, level: 2, rank: 1 }] }
      : p === '/api/beta' ? { ...real[p], over: true, settled: true, top: folk.map((n, i) => row(n, i, { avatar_img: '/uploads/' + n + '.webp' })), me: as ? { rank: 2, points: 899 } : null }
      : ((j) => ({ ...j, biggestSender: { ...j.biggestSender, top: folk.map((n, i) => row(n, i)), me: as ? { rank: 2, points: 899 } : null, last: { winners: [row('Ann', 0, { boost: 5 })] } },
        sendCalls: { ...j.sendCalls, top: folk.map((n, i) => row(n, i, { totalX: 3 - i / 2, calls: i + 1, bestGrade: null })) }, allTime: { top: folk.map((n, i) => row(n, i, { level: 9 })), me: as ? { rank: 2, points: 899, level: 9 } : null } }))(real[p]);
    const ctx = { document: { getElementById: (id) => els[id] || null, hidden: false, activeElement: null, documentElement: { classList: { contains: () => false } }, querySelector: () => null, addEventListener: (t, f) => { (on[t] ||= []).push(f); } },
      AUTH: { user: as ? { username: as } : null, ready: Promise.resolve() }, location: { hash: '' }, localStorage: { getItem: () => null, setItem() {} }, setInterval() {}, setTimeout() {},
      fetch: async (p) => { asked.push(p); return { ok: true, json: async () => JSON.parse(JSON.stringify(answer(p))) }; }, encodeURIComponent, Date, JSON, Math, Number, String, Promise, isFinite, console };
    ctx.avatarHTML = (src, cls) => '<img class="' + cls + '" src="' + src + '" alt="">'; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(COMP, ctx);
    await new Promise((ok) => setTimeout(ok, 30)); const before = asked.length;
    const to = (hash) => { ctx.location.hash = hash; (on['arcade:tab'] || []).forEach((f) => f({ detail: 'leaderboards' })); }, menu = () => !els['cmp-menu'].hidden && els['cmp-board'].hidden && !els['cmp-slot'].innerHTML;
    els.cmp.hidden = false; to('#leaderboards'); await new Promise((ok) => setTimeout(ok, 60));
    const steps = [menu()], html = [];
    for (const b of IDS) { moved = 0; to('#cmp-' + b); html.push(els['cmp-slot'].innerHTML); steps.push(els['cmp-menu'].hidden && !els['cmp-board'].hidden && moved === 1 && focused === 'cmp-back'); to('#leaderboards'); steps.push(menu()); }
    to('#cmp-nosuch'); steps.push(menu());
    drawn[as ? 'member' : 'guest'] = { before, asked, steps, boards: html, html: html.join('\n'), now: IDS.map((b) => els['cmp-now-' + b].textContent) };
  }
  const G = drawn.guest, M = drawn.member, order = (h) => [...h.matchAll(/<article class="card cmp-card cmp-card--(\w+)"/g)].map((m) => m[1]).join();
  const tilesOf = (id) => [...((new RegExp('<ul class="cmp-tiles" id="' + id + '">[\\s\\S]*?</ul>').exec(ARC) || [''])[0]).matchAll(/<li><a class="sgg-game arc-game cmp-tile"[^>]* href="#cmp-(\w+)" data-tip="[^"]{8,}"><span class="sgg-game-ico" aria-hidden="true">[^<]+<\/span><span class="sgg-game-t"><b>[^<]+<\/b><span>[^<]+<\/span>/g)].map((m) => m[1]).join();
  check('🏆 Leaderboards: a tile for every SendRH board, like the games\' own, on its tab and on the All games hub, the 90-day beta\'s results last; no Rocket Run',
    tilesOf('cmp-tiles') === IDS.join() && tilesOf('hub-boards') === IDS.join() && IDS.at(-1) === 'beta' && hub.includes('id="hub-boards"') && IDS.every((b) => ARC.includes('id="cmp-go-' + b + '"') && ARC.includes('id="cmp-now-' + b + '"')) && !/rocket run/i.test(G.html + M.html)
    && /<section class="arc-panel cmp" id="cmp" role="tabpanel" aria-labelledby="tab-leaderboards"[^>]*hidden>/.test(ARC) && /<link rel="stylesheet" href="compete\.css">/.test(ARC) && /<script src="arcadepage\.js"><\/script>\s*<script src="compete\.js"><\/script>/.test(ARC), tilesOf('cmp-tiles') + ' / ' + tilesOf('hub-boards'));
  check('  ...a tile opens its one board in the menu\'s place, brought into view, and "All leaderboards" brings the menu back; an address with no such board is the menu',
    [G, M].every((x) => x.steps.every(Boolean) && x.boards.every((h, i) => order(h) === IDS[i] && h.includes('id="cmp-' + IDS[i] + '"'))) && /id="cmp-back" href="#leaderboards"[^>]*>← All leaderboards</.test(ARC), JSON.stringify([G.steps, M.steps, G.boards.map(order)]));
  check('  ...each tile says who leads and, signed in, your own place', G.now.join(' | ') === '@Ann leads | @Ann leads | ' + G.now[2] + ' | 🔒 Members only | ' + G.now[4] + ' | @Ann leads | @Ann finished first' && /^(No points yet|\$.+ leads)$/.test(G.now[2]) && /(is open until [A-Z][a-z]{2} \d|Every window has closed)/.test(G.now[4])
    && M.now[0] === '@Ann leads · you’re #2' && M.now[3] === 'Night Crew leads' && M.now[6] === 'You finished #2', JSON.stringify([G.now, M.now]));
  check('  ...the beta\'s board shows members\' own pictures; how the games work is put away on this tab; the menu leaves no gap in its last row at any width',
    /class="cmp-ava" src="\/uploads\/Ann\.webp"/.test(G.boards[6]) && /if \(how\) how\.hidden = t\.dataset\.tab === 'leaderboards';/.test(PJ)
    && /\.cmp-tiles \{[^}]*repeat\(2, minmax\(0, 1fr\)\)[^}]*\}\s*\.cmp-tiles > li:last-child \{ grid-column: 1 \/ -1; \}/.test(read('compete.css')) && /repeat\(4, minmax\(0, 1fr\)\); \} \.cmp-tiles > li:last-child \{ grid-column: span 2; \}/.test(read('compete.css')));
  check('  ...nothing is read until the tab is opened, and the squads (private) only for a member; a guest is told so', G.before === 0 && M.before === 0 && G.asked.join() === '/api/competitions,/api/beta' && M.asked.join() === '/api/competitions,/api/squads/weekly,/api/beta'
    && /shown to members only/.test(G.html) && /href="\/squad\?id=7">Night Crew</.test(M.html), JSON.stringify([G.asked, M.asked]));
  check('  ...the beta card is the final board: "Final", when it ended, the top ten\'s places, and a member\'s own finish', /id="cmp-beta"[\s\S]*?>Final<[\s\S]*?Ended [A-Z][a-z]{2} \d{1,2}, 20\d\d\.[\s\S]*?@Ann[\s\S]*?#5/.test(G.html) && /You finished <b>#2<\/b>/.test(M.html) && !/You finished/.test(G.html));
  check('  ...a member sees where they stand on each board, a guest a way to sign in', /You are <b>#2<\/b> with <b>899<\/b> points, in line for <b>4\.5×<\/b>/.test(M.html) && !/data-cmp-signin/.test(M.html) && (G.html.match(/data-cmp-signin/g) || []).length === 6);
  check('  ...and #cmp-<board> in the address (where /beta sends people) opens the tab', /if \(\/\^cmp-\[a-z\]\+\$\/\.test\(n\)\) show\('leaderboards'\);/.test(PJ) && /new CustomEvent\('arcade:tab'/.test(PJ));
  const MAINJS = read('arcade/js/main.js');
  check('  ...and every game in the Arcade says it is in beta testing: the page\'s hero (with a feedback link to Support) and how-it-works, the frame\'s header, lede and footer, every card and every game\'s head',
    /<p class="arc-beta" id="arc-beta">🧪 <b>Every game in the Arcade is in beta testing<\/b>[\s\S]*?href="\/support#feedback"/.test(ARC) && /<li><b>Everything here is in beta\.<\/b>/.test(ARC)
    && /<div class="beta-pill"[^>]*>Beta<\/div>/.test(PLAY) && /<b>In beta testing:<\/b>/.test(PLAY) && /every game is in beta testing/.test(PLAY)
    && /<span class="tag beta">Beta<\/span>/.test(MAINJS) && /<h2><\/h2><span class="beta-pill"/.test(MAINJS));
  /* owner, 2026-11-30: "On the arcade tab do not use any gambling terms, use more play send type words" — every word the Arcade shows
     (the page, the frame, every game's screen, the result banners, Sendy's notes and tips for it) is a play or a send */
  const GAMBLE = /\b(?:stakes?|staked|bets?|betting|wager\w*|gambl\w*|odds|payouts?|pays|paid|jackpots?|cash[- ]?outs?|cashing|cashed|casino|house edge|rtp|chips?|profit|loss(?:es)?|winnings|prizes?|wins?|won|lose|lost)\b/i;
  const visible = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, ' ').replace(/<head>[\s\S]*?<\/head>/, ' ').replace(/<[^>]*>/g, ' ');
  const shown = [];
  for (const [n, t] of [['arcade.html', visible(ARC)], ['arcade/play.html', visible(PLAY)], ['Leaderboards, signed out', visible(G.html)], ['Leaderboards, signed in', visible(M.html)]]) for (const m of t.split(/(?<=[.!?])\s+/)) if (GAMBLE.test(m)) shown.push(n + ': ' + m.trim().slice(0, 90));
  const SHOWNJS = ['coinflip', 'dice', 'slots', 'plinko', 'rocket', 'keno', 'roulette', 'mines', 'blackjack', 'poker', 'chess'].map((g) => 'games/' + g).concat(['shell', 'fx', 'main']).map((f) => read('arcade/js/' + f + '.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`\\])\/\/[^\n]*/g, '$1')).join('\n');
  for (const m of SHOWNJS.matchAll(/(["'`])((?:(?!\1)[^\n\\]|\\.){0,240}?)\1/g)) {
    // (code inside a template is not words: a variable tested or read — won ?, profit !== hits, fl.won — is left out)
    const t = m[2].replace(/<[^>]*>/g, ' ').replace(/\$\{[^}]*\}/g, ' ').replace(/[\w.]+\s*(?:\?|!==|===|&&|\|\||>=?|<=?)/g, ' ').replace(/\.\w+/g, ' ').replace(/\b(?:class|id|data-[\w-]+)="[^"]*"?/g, ' ').replace(/\bg-[\w-]+/g, ' ');
    if (/\s/.test(t.trim()) && !/^[\w.#:\-, \[\]="]+$/.test(t.trim()) && GAMBLE.test(t)) shown.push('js: ' + t.trim().slice(0, 90));
  }
  const SY = read('sendy.js'), arcNote = (/'arcade': \{[\s\S]*?answer: '((?:[^'\\]|\\.)*)'/.exec(SY) || [])[1] || '', arcTips = (/'\/arcade': \{ tips: \[([^\]]*)\]/.exec(SY) || [])[1] || '';
  if (GAMBLE.test(arcNote)) shown.push('sendy note: ' + arcNote.slice(0, 90)); if (GAMBLE.test(arcTips)) shown.push('sendy tips: ' + arcTips.slice(0, 90));
  check('  ...and nothing the Arcade shows uses a gambling word (no stake, bet, odds, payout, jackpot, cash-out, house edge, RTP, chips, win or loss): plays and sends', shown.length === 0 && arcNote.length > 50 && arcTips.length > 20, shown.slice(0, 5).join(' | '));
} catch (e) { check('the page checks ran to the end', false, e && e.stack); }

/* ═══ 4. a muted headless Chrome ═══ */
function findChrome() { return [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p)) || null; }
const CHROME = findChrome();
if (!CHROME) { if (process.env.CI) notes.push('no Chrome on this runner: the browser part is skipped'); else check('a Chrome or Chromium to play in (set CHROME_PATH)', false, 'none found'); }
else {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'jsi-arcade-chrome-'));
  const args = ['--headless=new', '--mute-audio', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'];
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  const ch = spawn(CHROME, args, { stdio: 'ignore' });
  let ws = null;
  try {
    const port = await (async () => { for (let i = 0; i < 150; i++) { try { return readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} await sleep(100); } throw new Error('Chrome did not open its debugging port'); })();
    const tgt = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((t) => t.type === 'page');
    ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
    let n = 0; const wait = new Map(), errors = [];
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + ((m.params.exceptionDetails.exception || {}).description || '')); });
    const cdp = (method, params = {}) => new Promise((ok) => { const id = ++n; wait.set(id, ok); ws.send(JSON.stringify({ id, method, params })); });
    const ev = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const u = member(800); made.push(u.id);
    await cdp('Runtime.enable'); await cdp('Network.enable');
    await cdp('Network.setCookie', { name: 'jsi_age', value: '18', domain: 'localhost', path: '/' });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp('Page.enable'); await cdp('Page.navigate', { url: BASE + '/robots.txt' }); await sleep(400);
    await ev("try { localStorage.setItem('jsi-tour-v1', 'done'); } catch {}");
    // signed out first: free play
    await cdp('Page.navigate', { url: BASE + '/arcade#arcade' });
    let gview = null; for (let i = 0; i < 80 && !gview; i++) { await sleep(150); gview = await ev("(() => { const d = document.getElementById('arc-frame') && document.getElementById('arc-frame').contentDocument; const st = d && d.getElementById('freeStrip'); return st && !st.hidden && d.querySelectorAll('.card').length === 11 ? { strip: st.textContent.replace(/\\s+/g, ' ').trim(), label: d.getElementById('balLabel').textContent, bal: d.getElementById('balAmt').textContent, signup: d.getElementById('signinBtn').textContent } : null; })()"); }
    check('in Chrome, signed out: the frame offers free play — "Free Send Power" 1,000 in the header, and a strip saying how up to 10,000 of it becomes real (sign up, verify $SEND)',
      gview && gview.label === 'Free Send Power' && gview.bal === '1,000' && /You’re playing with 1,000 free Send Power/.test(gview.strip) && /up to 10,000 of it becomes real Send Power/.test(gview.strip) && gview.signup === 'Sign up', JSON.stringify(gview));
    await cdp('Network.setCookie', { name: 'sid', value: u.sid, domain: 'localhost', path: '/' });
    await cdp('Page.navigate', { url: BASE + '/arcade?as=member#arcade' });   // (a new address: the same one with only its #mark would not load the page again)
    let ready = null; for (let i = 0; i < 80 && !ready; i++) { await sleep(150); ready = await ev("(() => { const d = document.getElementById('arc-frame') && document.getElementById('arc-frame').contentDocument; return d && d.querySelectorAll('.card').length === 11 && d.getElementById('balAmt').textContent === '800' ? true : null; })()"); }
    const shown = await ev("(() => { const d = document.getElementById('arc-frame').contentDocument; return { cards: d.querySelectorAll('.card').length, bal: d.getElementById('balAmt').textContent, framed: d.documentElement.classList.contains('framed'), hero: getComputedStyle(d.getElementById('hero')).display, signin: d.getElementById('signinBtn').hidden }; })()");
    check('in Chrome, /arcade shows the eleven games in its frame with the member\'s own Send Power (800), the frame\'s own hero hidden under the page\'s', ready && shown.cards === 11 && shown.bal === '800' && shown.framed && shown.hero === 'none' && shown.signin, JSON.stringify(shown));
    const played = await ev(`(async () => {
      const f = document.getElementById('arc-frame'), w = f.contentWindow, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), out = [];
      for (const g of ['dice', 'coinflip']) {
        w.location.hash = '#/play/' + g; await sleep(700);
        const d = f.contentDocument; d.getElementById('play').click();
        for (let i = 0; i < 60 && !d.querySelector('.hchip'); i++) await sleep(150);
        out.push({ g, chips: d.querySelectorAll('.hchip').length, bal: d.getElementById('balAmt').textContent });
        await sleep(300);
      }
      return out;
    })()`);
    await sleep(500);
    const dbPts = ptsOf(u.id), last = played && played[played.length - 1];
    check('  ...a member plays Dice and Coinflip in it (10 Send Power each): each lands in the game\'s history strip, and the frame\'s balance is the database\'s', Array.isArray(played) && played.every((p) => p.chips === 1) && last && Number(last.bal.replace(/,/g, '')) === dbPts && db.prepare('SELECT COUNT(*) n FROM arcade_plays WHERE user_id = ?').get(u.id).n === 2, JSON.stringify([played, dbPts]));
    check('  ...with no script error on the page or in the frame', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) { check('the browser checks ran', false, e && e.message); }
  finally { try { ws && ws.close(); } catch {} ch.kill('SIGKILL'); await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
}

// the throwaway members and everything they made go (arcade_plays, arcade_open, points_events, sessions cascade with the user)
for (const id of made) try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
for (const n of notes) console.log('NOTE ' + n);
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
