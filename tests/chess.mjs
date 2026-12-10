/* ===== Send Chess (owner, 2026-12-09: "Add in a game into the arcade that allows users to play chess against each other for send
   power and put it with and make it feel like the other 10 main sendrh arcade games") =====
   1. The rules (lib/chess/rules.mjs): the move generator against the standard position counts, the score-sheet text, castling,
      taking in passing, promotion, checkmate, stalemate and the draws.
   2. One game (lib/chess/match.mjs): opening and joining, the colours, turns, clocks, draw offers, resigning, a clock that runs
      out, what each result sends back, a restart's resume, and many random games with every Send Power accounted for.
   3. The server: a game opened, joined and played over the API by two members, the Send Power ledger, the refusals, a long poll,
      free play between two visitors, and what a restart and a backup do.
   4. The pages: Send Chess is on the Arcade's list and its page, its screen holds no rules, and the documents say what it is. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH, SERVER_JS } from './_paths.mjs';

const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const R = await import(path.join(ROOT, 'lib', 'chess', 'rules.mjs'));
const M = await import(path.join(ROOT, 'lib', 'chess', 'match.mjs'));
const SRC = readFileSync(SERVER_JS, 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (x) => JSON.stringify(x);
const said = (fn) => { try { fn(); return 'played'; } catch (e) { return e.message; } };
const uci = (pos) => R.legal(pos).map(R.uci);

/* ═══ 1. the rules ═══ */
try {
  const counts = [
    ['the first position', R.START, [20, 400, 8902, 197281]],
    ['a middle game with every special move', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
    ['a rook ending with pins and taking in passing', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
    ['promotions and checks', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
    ['a promotion with a discovered check', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
  ];
  for (const [name, fen, want] of counts) {
    const got = want.map((_, i) => R.perft(R.parseFen(fen), i + 1));
    check(`the move generator counts ${name} right, ${want.length} moves deep (${want[want.length - 1].toLocaleString('en-US')} positions)`, got.join() === want.join(), got.join());
  }
  check('a position reads from and writes back to its standard text unchanged', counts.every(([, fen]) => R.toFen(R.parseFen(fen)) === fen) && R.sqName(0) === 'a8' && R.sqName(63) === 'h1' && R.sqOf('e4') === 36 && R.sqOf('z9') === -1);
  let p = R.start(); const sans = [];
  for (const u of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) { const m = R.find(p, u); sans.push(R.san(p, m)); p = R.make(p, m); }
  check('the shortest checkmate is written as a score sheet writes it, and ends the game for black', sans.join(' ') === 'f3 e5 g4 Qh4#' && js(R.outcome(p)) === js({ kind: 'mate', winner: 'b' }) && R.inCheck(p) && R.legal(p).length === 0);
  p = R.parseFen('r3k2r/1P6/8/3pP3/8/8/8/R3K2R w KQkq d6 0 1');
  check('castling both ways, a promotion with a capture and check, a promotion to a knight and a pawn taken in passing are legal and written right',
    ['e1g1', 'e1c1', 'b7a8q', 'b7b8n', 'e5d6'].map((u) => R.san(p, R.find(p, u))).join(' ') === 'O-O O-O-O bxa8=Q+ b8=N exd6');
  const ep = R.make(p, R.find(p, 'e5d6'));
  check('  ...taking in passing lifts the pawn that was passed, and the chance is gone a move later', ep.b[R.sqOf('d5')] === '' && ep.b[R.sqOf('d6')] === 'P' && !uci(R.make(R.make(p, R.find(p, 'a1b1')), R.find(R.make(p, R.find(p, 'a1b1')), 'a8b8'))).includes('e5d6'));
  p = R.parseFen('4k3/8/8/8/8/8/8/R2RK3 w - - 0 1');
  check('two pieces that could go to one square are told apart by file', R.san(p, R.find(p, 'a1b1')) === 'Rab1' && R.san(p, R.find(p, 'd1b1')) === 'Rdb1');
  p = R.parseFen('r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1');
  check('a king does not castle through an attacked square, and does castle the other way', !uci(p).includes('e1g1') && uci(p).includes('e1c1'));
  check('a king in check must answer it: only moves that end the check are legal', js(uci(R.parseFen('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1')).sort()) === js(['e1d1', 'e1e2', 'e1f1']));
  p = R.start();
  check('a move that is not legal, not a move or not written as one is not found', [R.find(p, 'e2e5'), R.find(p, 'e7e5'), R.find(p, 'e2e4q'), R.find(p, 'banana'), R.find(p, '')].every((x) => x === null) && !!R.find(p, 'E2E4'));
  check('stalemate is a draw, not a checkmate', js(R.outcome(R.parseFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'))) === js({ kind: 'stalemate', winner: null }));
  const bare = (f) => R.bare(R.parseFen(f));
  check('too little to checkmate: bare kings, one minor piece, or bishops all on one colour; not a pawn, a rook, or bishops on both colours',
    bare('4k3/8/8/8/8/8/8/4K3 w - - 0 1') && bare('4k3/8/8/8/8/8/8/4KB2 w - - 0 1') && bare('4k3/8/8/8/8/8/8/4KN2 w - - 0 1') && bare('2b1k3/8/8/8/8/8/8/4KB2 w - - 0 1')
    && !bare('1b2k3/8/8/8/8/8/8/4KB2 w - - 0 1') && !bare('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1') && !bare('4k3/8/8/8/8/8/8/4K2R w - - 0 1') && !bare('4k3/8/8/8/8/8/8/3NKN2 w - - 0 1'));
  p = R.parseFen('4k3/8/8/8/8/8/8/4K2R w - - 0 1');
  check('  ...and the draws by rule: the same position three times, fifty moves with no capture or pawn move', R.outcome(p, 2) === null && js(R.outcome(p, 3)) === js({ kind: 'threefold', winner: null })
    && js(R.outcome(R.parseFen('4k3/8/8/8/8/8/8/4K2R w - - 100 80'))) === js({ kind: 'fifty', winner: null }) && R.outcome(R.parseFen('4k3/8/8/8/8/8/8/4K2R w - - 99 80')) === null);
  check('a side can still checkmate with a pawn, a rook or two minor pieces, not with a king alone or one minor piece', R.canMate(p, 'w') && !R.canMate(p, 'b')
    && !R.canMate(R.parseFen('4k3/8/8/8/8/8/8/4KN2 w - - 0 1'), 'w') && R.canMate(R.parseFen('4k3/8/8/8/8/8/8/3BKN2 w - - 0 1'), 'w') && R.canMate(R.parseFen('4k3/4p3/8/8/8/8/8/4K3 w - - 0 1'), 'b'));
  check('two positions are the same only with the same pieces, the same side to move and the same castling rights', R.key(R.start()) === R.key(R.parseFen(R.START)) && R.key(R.start()) !== R.key(R.parseFen(R.START.replace(' w ', ' b ')))
    && R.key(R.start()) !== R.key(R.parseFen(R.START.replace('KQkq', 'KQk'))));
} catch (e) { check('the rules checks ran to the end', false, e && e.stack); }

/* ═══ 2. one game ═══ */
try {
  let t = 1e6;
  const mk = (o = {}) => M.createGame(Object.assign({ id: 'g', kind: 'real', amount: 100, time: '5+3', a: { key: 'a', name: 'ann', net: 'n1' } }, o), t);
  const both = (o = {}, white = 0) => { const G = mk(o); M.join(G, { key: 'b', name: 'bo', net: 'n2' }, t, () => white); return G; };
  const go = (G, moves) => { for (const mv of moves) { t += 1000; M.move(G, G.pos.turn === (G.white === 'a' ? 'w' : 'b') ? 'a' : 'b', mv, t); } };
  check('a game is opened for an amount and a clock from the lists, nothing else', /clocks on the list/.test(said(() => mk({ time: '9+9' }))) && /amounts on the list/.test(said(() => mk({ amount: 7 })))
    && js(M.AMOUNTS) === js([10, 50, 100, 250, 500, 1000]) && M.TIMES.map((x) => x.id).join() === '3+2,5+3,10+5' && M.RAKE_BPS === 100);
  let G = mk();
  const open = M.view(G, 'a', t), seen = M.view(G, 'x', t);
  check('an open game waits: its opener sees it as theirs, anyone sees who opened it, no colours are drawn and nobody has a move', G.status === 'open' && open.you === 'host' && seen.you === null && seen.host === 'ann' && seen.white === null && open.moves === null && open.openLeft === M.OPEN_MS);
  const refusedJoin = [said(() => M.join(G, { key: 'a', name: 'ann' }, t, () => 0)), said(() => M.join(G, { key: 'c', name: 'cy', net: 'n1' }, t, () => 0))];
  M.join(G, { key: 'b', name: 'bo', net: 'n2' }, t, () => 1);
  check('you cannot join your own game, nor one opened from your network; a third player cannot join a game that has started', /your own game/.test(refusedJoin[0]) && /your network/.test(refusedJoin[1]) && /already started/.test(said(() => M.join(G, { key: 'c', name: 'cy', net: 'n3' }, t, () => 0))));
  check('the colours are drawn when the second player joins (here the joiner is white), and white\'s clock starts', G.status === 'playing' && G.white === 'b' && M.sideOf(G, 'b') === 'w' && M.sideOf(G, 'a') === 'b' && M.sideOf(G, 'x') === null && both({}, 0).white === 'a' && G.turnAt === t);
  G = both();
  const vw = M.view(G, 'a', t), vb = M.view(G, 'b', t), vx = M.view(G, 'x', t);
  check('everyone sees the same board; only the player to move is told their moves (20 on the first move)', vw.board === vb.board && vb.board === vx.board && vw.board.length === 64 && vw.you === 'w' && vb.you === 'b' && vx.you === null
    && vw.moves.length === 20 && vb.moves === null && vx.moves === null && vw.white.you && !vw.black.you && vw.white.name === 'ann' && vw.black.name === 'bo');
  const refused = [said(() => M.move(G, 'b', 'e7e5', t)), said(() => M.move(G, 'a', 'e2e5', t)), said(() => M.move(G, 'x', 'e2e4', t)), said(() => M.resign(G, 'x', t)), said(() => M.cancel(G, 'a', t))];
  check('refused, changing nothing: a move out of turn, a move that is not legal, and a move, a resignation or a calling-off that is not yours to make', /not your move/.test(refused[0]) && /not a legal move/.test(refused[1]) && /not a player/.test(refused[2]) && /not a player/.test(refused[3]) && /already started/.test(refused[4]) && G.moves.length === 0 && G.v === 2, refused.join(' | '));
  t += 10000; M.move(G, 'a', 'e2e4', t);
  check('a move costs its thinking time and earns the clock\'s extra seconds (10 s spent, 3 s back); then the other clock runs', G.clock.w === 300000 - 10000 + 3000 && G.clock.b === 300000 && M.view(G, 'x', t + 4000).clock.b === 296000 && M.view(G, 'x', t + 4000).clock.w === 293000 && js(M.view(G, 'x', t).last) === js({ from: 'e2', to: 'e4' }));
  G = both(); go(G, ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7']);
  const won = M.view(G, 'a', t), beaten = M.view(G, 'b', t), watched = M.view(G, 'x', t);
  check('checkmate sends both amounts to the player who took the game, less the Arcade\'s 1% (198 of 200, 2 kept), and nothing to the other', G.status === 'done' && js(G.result.back) === js({ a: 198, b: 0 }) && G.result.kept === 2 && G.result.kind === 'mate' && G.result.winner === 'w'
    && won.result.back === 198 && beaten.result.back === 0 && watched.result.back === null && won.check === 'e8' && G.sans[6] === 'Qxf7#', js(G.result));
  check('  ...and a finished game takes no more moves, offers or resignations', [said(() => M.move(G, 'b', 'e8f7', t)), said(() => M.resign(G, 'a', t)), said(() => M.draw(G, 'a', 'offer', t))].every((x) => /game is over/.test(x)) && M.tick(G, t + 9e6) === false);
  G = both({ amount: 10 }, 1); go(G, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  check('1% of a 10 Send Power game is under one whole Send Power, so nothing is kept: the 20 goes to the player who took it (here the opener, playing black)', js(G.result.back) === js({ a: 20, b: 0 }) && G.result.kept === 0 && G.result.winner === 'b');
  // draw offers
  G = both(); M.draw(G, 'a', 'offer', t);
  const again = said(() => M.draw(G, 'a', 'offer', t)), own = said(() => M.draw(G, 'a', 'accept', t));
  check('a draw is offered to the other player, who sees it; the offer cannot be made twice, nor accepted by the one who made it', M.view(G, 'b', t).offer === 'w' && /already open/.test(again) && /No draw offer/.test(own) && !M.view(G, 'a', t).canOffer);
  M.draw(G, 'b', 'decline', t);
  check('  ...declined, it is gone, and the same player cannot offer again until a move has been made', G.offer === null && /play on first/.test(said(() => M.draw(G, 'a', 'offer', t))) && M.view(G, 'b', t).canOffer);
  go(G, ['e2e4']); M.draw(G, 'a', 'offer', t); go(G, ['e7e5']);
  check('  ...and a move by the other player is a "no" to an open offer', G.offer === null && G.status === 'playing');
  M.draw(G, 'b', 'offer', t); M.draw(G, 'a', 'accept', t);
  check('a draw by agreement sends each player their own amount, and nothing is kept', G.status === 'done' && G.result.kind === 'agreed' && G.result.winner === null && js(G.result.back) === js({ a: 100, b: 100 }) && G.result.kept === 0);
  G = both(); M.draw(G, 'a', 'offer', t); M.draw(G, 'b', 'offer', t);
  check('  ...and an offer made to a player who has offered is a yes', G.result && G.result.kind === 'agreed');
  G = both(); go(G, ['e2e4']); M.resign(G, 'a', t);
  check('a resignation gives the game to the other player, at any moment', G.result.kind === 'resign' && G.result.winner === 'b' && js(G.result.back) === js({ a: 0, b: 198 }));
  // the clock
  G = both({ time: '3+2' }); const t0 = t;
  check('a clock that still has time is left alone; the moment it runs out, the game goes to the other player', M.tick(G, t0 + 179999) === false && G.status === 'playing' && M.tick(G, t0 + 180000) === true && G.result.kind === 'time' && G.result.winner === 'b' && G.clock.w === 0 && js(G.result.back) === js({ a: 0, b: 198 }));
  G = both({ time: '3+2' }); M.move(G, 'a', 'e2e4', t0 + 200000);
  check('  ...and a move that arrives after the clock ran out does not count: the game is already over', G.status === 'done' && G.result.kind === 'time' && G.result.winner === 'b' && G.moves.length === 0);
  G = both(); G.pos = R.parseFen('4k3/8/8/8/8/8/8/4K2R w K - 0 1'); G.legal = R.legal(G.pos); M.tick(G, t + 4e5);
  const G2 = both(); G2.pos = R.parseFen('4k3/8/8/8/8/8/8/4K2R b K - 0 1'); G2.legal = R.legal(G2.pos); M.tick(G2, t + 4e5);
  check('  ...unless the other side has only a king left: then a clock that runs out is a draw (and with a rook it is not)', G.result.kind === 'time' && G.result.winner === null && js(G.result.back) === js({ a: 100, b: 100 }) && G2.result.winner === 'w' && js(G2.result.back) === js({ a: 198, b: 0 }));
  // open games
  G = mk();
  check('an open game nobody joins is called off after ten minutes, and the amount goes back to its opener', M.tick(G, t + M.OPEN_MS - 1) === false && M.tick(G, t + M.OPEN_MS) === true && G.status === 'done' && G.result.kind === 'off' && js(G.result.back) === js({ a: 100, b: 0 }) && G.result.kept === 0 && M.view(G, 'a', t).result.back === 100);
  G = mk();
  check('only its opener can call an open game off', /Only the player who opened/.test(said(() => M.cancel(G, 'b', t))) && (M.cancel(G, 'a', t), G.result.kind === 'off'));
  // the same position three times
  G = both(); go(G, ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1']);
  check('the same position for the third time is a draw at once', G.status === 'playing' && (go(G, ['f6g8']), G.status === 'done' && G.result.kind === 'threefold' && js(G.result.back) === js({ a: 100, b: 100 })));
  // a restart
  G = both({ id: 'keep' }, 1); go(G, ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'f1b5']);
  const k = M.kept(G), saved = (moves = k.moves) => ({ id: 'keep', kind: 'real', amount: 100, time: '5+3', a: { key: 'a', name: 'ann' }, b: { key: 'b', name: 'bo' }, white: 'b', moves, w: k.w, bMs: k.b, createdAt: G.createdAt, startedAt: G.startedAt });
  const back = M.restore(saved(), t + 60000);
  check('a restart resumes a game where it stood: the moves played again, the same position, the same clocks, and the time away is nobody\'s', k.moves === 'e2e4 c7c5 g1f3 d7d6 f1b5' && R.toFen(back.pos) === R.toFen(G.pos) && js(back.sans) === js(G.sans) && back.sans[4] === 'Bb5+'
    && back.clock.w === G.clock.w && back.clock.b === G.clock.b && back.turnAt === t + 60000 && back.status === 'playing' && back.white === 'b' && M.sideOf(back, 'a') === 'b' && M.view(back, 'a', t + 60000).moves.length === G.legal.length && M.view(back, 'a', t + 60000).check === 'e8', js([k, back.sans]));
  const ended = M.restore(saved('f2f3 e7e5 g2g4 d8h4'), t), fresh = M.restore(Object.assign(saved(''), { b: null, white: null }), t);
  check('  ...a kept game whose last move ended it is ended, one still waiting is still open, and one with a move that is not legal is refused', ended.status === 'done' && ended.result.kind === 'mate' && js(ended.result.back) === js({ a: 198, b: 0 }) && fresh.status === 'open' && fresh.b === null
    && /not a legal one/.test(said(() => M.restore(saved('e2e4 e2e4'), t))) && /no colours/.test(said(() => M.restore(Object.assign(saved(), { white: null }), t))));
  // many random games
  let games = 0, plies = 0, off = 0, refusedMoves = 0; const kinds = {};
  for (let i = 0; i < 160; i++) {
    const amount = M.AMOUNTS[randomInt(M.AMOUNTS.length)], Gr = M.createGame({ id: 'r' + i, kind: 'real', amount, time: '3+2', a: { key: 'a', name: 'ann' } }, t);
    M.join(Gr, { key: 'b', name: 'bo' }, t, randomInt);
    let tt = t, guard = 0;
    while (Gr.status === 'playing' && guard++ < 700) {
      tt += randomInt(1500);
      const key = M.sideOf(Gr, 'a') === Gr.pos.turn ? 'a' : 'b', mv = M.view(Gr, key, tt).moves;
      const dice = randomInt(400);
      try {
        if (dice === 0) M.resign(Gr, key, tt);
        else if (dice === 1 && M.view(Gr, key, tt).canOffer) { M.draw(Gr, key, 'offer', tt); M.draw(Gr, key === 'a' ? 'b' : 'a', randomInt(2) ? 'accept' : 'decline', tt); }
        else { M.move(Gr, key, mv[randomInt(mv.length)], tt); plies++; }
      } catch { refusedMoves++; }
    }
    if (Gr.status === 'playing') M.tick(Gr, tt + 1e7);
    games++; kinds[Gr.result.kind] = (kinds[Gr.result.kind] || 0) + 1;
    const r = Gr.result;
    if (r.back.a + r.back.b + r.kept !== 2 * amount || r.kept !== (r.winner ? Math.floor(amount / 50) : 0) || (r.winner && Math.min(r.back.a, r.back.b) !== 0) || (!r.winner && r.back.a !== r.back.b)) off++;
  }
  check(`over ${games} random games (${plies.toLocaleString('en-US')} moves) every move the server offered was taken, every game ended, and every Send Power is with a player or is the Arcade\'s 1%`, off === 0 && refusedMoves === 0 && games === 160 && plies > 3000, js({ off, refusedMoves, kinds }));
} catch (e) { check('the game checks ran to the end', false, e && e.stack); }

/* ═══ 3. the server ═══ */
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000'); db.exec('PRAGMA foreign_keys = ON');
const made = [], guests = [];
function member(points) {
  const name = '__cs' + randomBytes(3).toString('hex'), t = Date.now(), sid = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO users (username, created_at, points, tos_at, tos_version) VALUES (?, ?, ?, ?, ?)').run(name, t, points, t, '2026-11-24');
  const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?, ?, ?, ?, 1)').run(createHash('sha256').update(sid).digest('hex'), id, t, t + 864e5);
  made.push(id);
  return { id, name, c: 'jsi_age=18; sid=' + sid };
}
const NET = '10.83.' + (1 + (process.pid % 200)) + '.';
const call = async (p, body, cookie, ip) => { const r = await fetch(BASE + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: cookie, 'X-Forwarded-For': ip }, body: JSON.stringify(body) } : { headers: { Cookie: cookie, 'X-Forwarded-For': ip } });
  return [r.status, await r.json().catch(() => ({})), r.headers.get('set-cookie') || '']; };
const ptsOf = (id) => db.prepare('SELECT points FROM users WHERE id = ?').get(id).points;
const rowOf = (id) => db.prepare('SELECT * FROM chess_games WHERE id = ?').get(id);
const evOf = (id) => db.prepare('SELECT kind, amount, comp_amount FROM points_events WHERE user_id = ? ORDER BY id').all(id);
const playsOf = (id) => db.prepare('SELECT game, stake, payout, params FROM arcade_plays WHERE user_id = ? ORDER BY id').all(id);
try {
  const cfg = (await call('/api/arcade/config', null, 'jsi_age=18', NET + '9'))[1];
  const a = member(2000), b = member(1000), c = member(1000), poor = member(50);
  const A = [a.c, NET + '1'], B = [b.c, NET + '2'], C = [c.c, NET + '1'];   // c shares a's network
  const lob0 = (await call('/api/chess/lobby', null, ...A))[1];
  check('the Arcade lists Send Chess (a live game); its lobby gives a member the amounts, the clocks and their own Send Power', cfg.games.some((g) => g.key === 'chess' && g.name === 'Send Chess' && g.live) && lob0.kind === 'real' && lob0.signedIn && js(lob0.amounts) === js(M.AMOUNTS)
    && lob0.times.map((x) => x.id).join() === '3+2,5+3,10+5' && lob0.balance === 2000 && lob0.at === null, js(lob0));
  const [s1, j1] = await call('/api/chess/open', { amount: 100, time: '5+3' }, ...A), id = j1.id, row1 = rowOf(id);
  check('a member opens a game for 100: it leaves their Send Power at once (one points_events row, kind arcade, never a Biggest Sender figure), and chess_games keeps the open game', s1 === 200 && j1.status === 'open' && j1.you === 'host' && j1.balance === 1900 && ptsOf(a.id) === 1900
    && js(evOf(a.id)) === js([{ kind: 'arcade', amount: -100, comp_amount: 0 }]) && row1 && row1.a_user === a.id && row1.a_name === a.name && row1.white === null && row1.amount === 100 && row1.time === '5+3' && row1.kind === 'real' && row1.moves === '', js([s1, j1.error, row1]));
  const lobB = (await call('/api/chess/lobby', null, ...B))[1], lobA = (await call('/api/chess/lobby', null, ...A))[1];
  check('  ...other members see it on the list of games to join, and its opener is taken back to it', lobB.open.some((g) => g.id === id && g.host === a.name && g.amount === 100 && g.timeName === '5 min + 3 s a move') && lobB.at === null && lobA.at === id);
  const r = [];
  r.push(await call('/api/chess/open', { amount: 100, time: '5+3' }, ...A));
  r.push(await call('/api/chess/open', { amount: 7, time: '5+3' }, ...B));
  r.push(await call('/api/chess/open', { amount: 100, time: '9+9' }, ...B));
  r.push(await call('/api/chess/open', { amount: 100, time: '5+3' }, poor.c, NET + '4'));
  r.push(await call('/api/chess/join', { id }, ...A));
  r.push(await call('/api/chess/join', { id }, ...C));
  r.push(await call('/api/chess/join', { id: 'cnothere' }, ...B));
  r.push(await call('/api/chess/join', { id }, 'jsi_age=18', NET + '6'));
  r.push(await call('/api/chess/move', { id, move: 'e2e4' }, ...A));
  r.push(await call('/api/chess/cancel', { id }, ...B));
  check('refused, changing nothing: a second game of your own, an amount or a clock not on the list, more than you have, joining your own game, joining from the opener\'s network, a game that is not there, a visitor at a members\' game, a move before it starts, calling off someone else\'s game',
    r.map((x) => x[0]).join() === '409,400,400,400,409,409,404,401,409,403' && /in a game already/.test(r[0][1].error) && /amounts on the list/.test(r[1][1].error) && /clocks on the list/.test(r[2][1].error) && /more Send Power than you have/.test(r[3][1].error)
    && /in a game already/.test(r[4][1].error) && /your network/.test(r[5][1].error) && /Sign in to play/.test(r[7][1].error) && /not started yet/.test(r[8][1].error) && /Only the player who opened/.test(r[9][1].error)
    && ptsOf(b.id) === 1000 && ptsOf(c.id) === 1000 && ptsOf(poor.id) === 50 && ptsOf(a.id) === 1900 && evOf(b.id).length === 0 && evOf(c.id).length === 0 && db.prepare('SELECT COUNT(*) n FROM chess_games WHERE a_user IN (?, ?, ?)').get(b.id, c.id, poor.id).n === 0,
    r.map((x) => x[0] + ' ' + (x[1].error || '')).join(' | '));
  const [s2, j2] = await call('/api/chess/join', { id }, ...B), row2 = rowOf(id);
  const W = j2.you === 'w' ? B : A, Bl = j2.you === 'w' ? A : B, wm = j2.you === 'w' ? b : a, bm = j2.you === 'w' ? a : b;
  check('a second member joins for the same 100 from another network: the colours are drawn, the game is on, and the row keeps both players', s2 === 200 && j2.status === 'playing' && /^[wb]$/.test(j2.you) && j2.balance === 900 && ptsOf(b.id) === 900
    && row2.b_user === b.id && /^[ab]$/.test(row2.white) && row2.started_at > 0 && j2.white.name === wm.name && j2.black.name === bm.name && (await call('/api/chess/join', { id }, c.c, NET + '7'))[0] === 409 && ptsOf(c.id) === 1000, js([s2, j2.error, row2 && row2.white]));
  const oot = await call('/api/chess/move', { id, move: 'e7e5' }, ...Bl), bad = await call('/api/chess/move', { id, move: 'e2e5' }, ...W), out = await call('/api/chess/move', { id, move: 'e2e4' }, c.c, NET + '7');
  check('  ...a move out of turn, a move that is not legal and a move by someone who is not playing are refused in the rules\' own words', oot[0] === 400 && /not your move/.test(oot[1].error) && bad[0] === 400 && /not a legal move/.test(bad[1].error) && out[0] === 403 && /not a player/.test(out[1].error));
  const m1 = await call('/api/chess/move', { id, move: 'f2f3' }, ...W);
  await call('/api/chess/move', { id, move: 'e7e5' }, ...Bl);
  await call('/api/chess/move', { id, move: 'g2g4' }, ...W);
  const mid = (await call('/api/chess/game?id=' + id, null, c.c, NET + '7'))[1];
  check('the moves are played over the API and kept as they are made; anyone can watch, and a watcher has no moves and no balance', m1[0] === 200 && m1[1].sans.join() === 'f3' && m1[1].moves === null && rowOf(id).moves === 'f2f3 e7e5 g2g4' && rowOf(id).w_ms > 0
    && mid.sans.join(' ') === 'f3 e5 g4' && mid.you === null && mid.moves === null && mid.balance === undefined && mid.turn === 'b', js([m1[0], mid.sans]));
  // a long poll: the version the viewer has waits for the next change
  const t0 = Date.now(), waiting = call('/api/chess/game?id=' + id + '&v=' + mid.v, null, ...W);
  await sleep(350);
  const mate = await call('/api/chess/move', { id, move: 'd8h4' }, ...Bl), lp = await waiting;
  check('  ...a view asked for at the version already seen waits for the next move (a long poll), then answers', lp[0] === 200 && lp[1].v > mid.v && Date.now() - t0 >= 300 && lp[1].result && lp[1].result.kind === 'mate', Date.now() - t0);
  const wonPts = (bm === a ? 1900 : 900) + 198, beatPts = wm === a ? 1900 : 900;
  check('checkmate over the API: both amounts less the Arcade\'s 1% go to the player who took the game, each player gets one arcade_plays row, and the game\'s row is removed', mate[0] === 200 && mate[1].status === 'done' && mate[1].result.kind === 'mate' && mate[1].result.winner === 'b' && mate[1].result.back === 198 && mate[1].result.kept === 2
    && mate[1].balance === wonPts && ptsOf(bm.id) === wonPts && ptsOf(wm.id) === beatPts && ptsOf(a.id) + ptsOf(b.id) + 2 === 3000 && rowOf(id) === undefined
    && js(playsOf(bm.id)) === js([{ game: 'chess', stake: 100, payout: 198, params: 'mate' }]) && js(playsOf(wm.id)) === js([{ game: 'chess', stake: 100, payout: 0, params: 'mate' }])
    && js(evOf(bm.id)) === js([{ kind: 'arcade', amount: -100, comp_amount: 0 }, { kind: 'arcade', amount: 198, comp_amount: 0 }]) && evOf(wm.id).length === 1, js([mate[0], mate[1].result, ptsOf(a.id), ptsOf(b.id)]));
  const after = (await call('/api/chess/game?id=' + id, null, ...W))[1], lobEnd = (await call('/api/chess/lobby', null, ...A))[1];
  check('  ...the finished game stays on screen for its players (each sees what came back to them), and both are free to play again', after.result && after.result.back === 0 && after.balance === beatPts && lobEnd.at === null && !lobEnd.open.some((g) => g.id === id) && (await call('/api/chess/move', { id, move: 'e1f2' }, ...W))[0] === 409);
  // called off, a draw by agreement, a resignation
  const [so, jo] = await call('/api/chess/open', { amount: 250, time: '3+2' }, ...C), [sc, jc] = await call('/api/chess/cancel', { id: jo.id }, ...C);
  check('an open game called off by its opener sends the amount straight back, as no play at all', so === 200 && ptsOf(c.id) === 1000 && sc === 200 && jc.result.kind === 'off' && jc.result.back === 250 && jc.balance === 1000 && rowOf(jo.id) === undefined && playsOf(c.id).length === 0
    && js(evOf(c.id).map((x) => x.amount)) === js([-250, 250]) && (await call('/api/chess/lobby', null, ...C))[1].at === null, js([so, sc, jc.result]));
  const pa = ptsOf(a.id), pb = ptsOf(b.id);
  const g2 = (await call('/api/chess/open', { amount: 50, time: '10+5' }, ...A))[1]; await call('/api/chess/join', { id: g2.id }, ...B);
  const off1 = await call('/api/chess/draw', { id: g2.id, action: 'offer' }, ...A), seenOffer = (await call('/api/chess/game?id=' + g2.id, null, ...B))[1], acc = await call('/api/chess/draw', { id: g2.id, action: 'accept' }, ...B);
  check('a draw offered and agreed over the API sends each player their own amount back, with nothing kept', off1[0] === 200 && /^[wb]$/.test(seenOffer.offer) && acc[0] === 200 && acc[1].result.kind === 'agreed' && acc[1].result.back === 50 && acc[1].result.kept === 0
    && ptsOf(a.id) === pa && ptsOf(b.id) === pb && js(playsOf(a.id).slice(-1)) === js([{ game: 'chess', stake: 50, payout: 50, params: 'agreed' }]), js([off1[0], acc[0], acc[1].result]));
  const g3 = (await call('/api/chess/open', { amount: 500, time: '3+2' }, ...B))[1]; await call('/api/chess/join', { id: g3.id }, ...A);
  const res = await call('/api/chess/resign', { id: g3.id }, ...A);
  check('a resignation over the API gives the game to the other player: 990 of the 1,000, 10 kept', res[0] === 200 && res[1].result.kind === 'resign' && res[1].result.back === 0 && ptsOf(a.id) === pa - 500 && ptsOf(b.id) === pb + 490 && rowOf(g3.id) === undefined, js([res[0], res[1].result, ptsOf(a.id), ptsOf(b.id)]));
  // signed out: free games between visitors, with their free stacks
  const noAge = await call('/api/chess/open', { amount: 100, time: '5+3' }, 'x=1', NET + '20');
  const [gs, gj, gc] = await call('/api/chess/open', { amount: 100, time: '5+3' }, 'jsi_age=18', NET + '20');
  const tok = (/jsi_guest=([0-9a-f]{64})/.exec(gc) || [])[1], gk = tok ? createHash('sha256').update(tok).digest('hex') : '', jar = 'jsi_age=18; jsi_guest=' + tok;
  if (gk) guests.push(gk);
  const memberAtFree = await call('/api/chess/join', { id: gj.id }, c.c, NET + '21');
  const [hs, hj, hc] = await call('/api/chess/join', { id: gj.id }, 'jsi_age=18', NET + '22');
  const tok2 = (/jsi_guest=([0-9a-f]{64})/.exec(hc) || [])[1], gk2 = tok2 ? createHash('sha256').update(tok2).digest('hex') : '', jar2 = 'jsi_age=18; jsi_guest=' + tok2;
  if (gk2) guests.push(gk2);
  const freeOf = (k) => (db.prepare('SELECT points FROM arcade_free WHERE guest = ?').get(k) || {}).points;
  const lobG = (await call('/api/chess/lobby', null, jar, NET + '20'))[1];
  check('signed out: the 18+ question first; then a visitor opens a free game with 100 of their free stack (1,000 → 900) under a guest name, a member cannot join it, and a second visitor can',
    noAge[0] === 403 && gs === 200 && gj.kind === 'free' && gj.balance === 900 && freeOf(gk) === 900 && /^Guest \d{4}$/.test(gj.host) && memberAtFree[0] === 400 && /free game/.test(memberAtFree[1].error) && ptsOf(c.id) === 1000
    && hs === 200 && hj.status === 'playing' && hj.balance === 900 && freeOf(gk2) === 900 && lobG.kind === 'free' && lobG.at === gj.id && rowOf(gj.id).a_guest === gk && rowOf(gj.id).b_guest === gk2 && rowOf(gj.id).a_user === null, js([noAge[0], gs, gj.error, memberAtFree[0], hs, hj.error]));
  const nPlays = () => db.prepare("SELECT COUNT(*) n FROM arcade_plays WHERE game = 'chess'").get().n, before = nPlays();
  const gres = await call('/api/chess/resign', { id: gj.id }, jar, NET + '20');
  check('  ...and the result moves free Send Power only, between the two free stacks (900 and 1,098): no account is touched and no play is recorded', gres[0] === 200 && gres[1].balance === 900 && freeOf(gk) === 900 && freeOf(gk2) === 1098 && rowOf(gj.id) === undefined
    && nPlays() === before && ptsOf(a.id) + ptsOf(b.id) + ptsOf(c.id) === pa + pb - 10 + 1000, js([gres[0], freeOf(gk), freeOf(gk2), nPlays() - before]));
  const nobody = await call('/api/chess/move', { id: 'cnothere', move: 'e2e4' }, a.c, NET + '1'), noKey = await call('/api/chess/resign', { id: g3.id }, 'jsi_age=18', NET + '30'), gone = await call('/api/chess/game?id=cnothere', null, a.c, NET + '1');
  check('a game that is not there is a 404, and a step with no player behind it is refused', nobody[0] === 404 && gone[0] === 404 && noKey[0] === 403);
  check('a restart resumes every kept game (its moves played again) and calls off one it cannot resume with each player\'s amount sent back; an ended game is sent back once, tried again until it is kept',
    /\(function chessResumeAtBoot\(\) \{[\s\S]{0,600}const G = CHESS\.restore\(\{ id: r\.id, kind: r\.kind, amount: r\.amount, time: r\.time,[\s\S]{0,900}if \(ka\) chessCredit\(ka, r\.amount, t\); if \(kb && r\.white\) chessCredit\(kb, r\.amount, t\); db\.prepare\('DELETE FROM chess_games WHERE id = \?'\)\.run\(r\.id\);/.test(SRC)
    && /if \(G\.result && !G\.settled\) \{\s*db\.exec\('BEGIN IMMEDIATE'\);[\s\S]{0,900}G\.settled = true;/.test(SRC) && /if \(!G\.settled\) chessKeep\(G\);/.test(SRC));
  check('  ...a free stack is not topped up for a new day while it is in a game; a backup keeps no visitor\'s game; an account deleted mid-game is skipped, not an error; and a chess result is an Arcade row, never a Biggest Sender figure',
    /!chessWho\.has\('g:' \+ gk\) && r\.refilled !== ymd\(\)/.test(SRC) && /'DELETE FROM chess_games WHERE a_guest IS NOT NULL OR b_guest IS NOT NULL'/.test(SRC) && /const uid = chessUser\(key\); if \(!uid\) return;/.test(SRC)
    && /a_user INTEGER REFERENCES users\(id\) ON DELETE SET NULL/.test(SRC) && !/VALUES \(\?, 'chess', \?, \?, 1, NULL/.test(SRC) && (SRC.match(/VALUES \(\?, 'arcade', \?, \?, 1, NULL, \?, 0\)/g) || []).length >= 3);
} catch (e) { check('the server checks ran to the end', false, e && e.stack); }

/* ═══ 4. the pages ═══ */
try {
  const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
  const play = read('public/arcade/play.html'), idx = read('public/arcade/js/games/index.js'), CJ = read('public/arcade/js/games/chess.js'), CSS = read('public/arcade/css/games/chess.css'), ARC = read('public/arcade.html');
  const res = await fetch(BASE + '/arcade/js/games/chess.js'), css = await fetch(BASE + '/arcade/css/games/chess.css');
  check('Send Chess is on the Arcade\'s list, its screen and styles served to the frame', /import chess from "\.\/chess\.js";/.test(idx) && /coinflip, poker, chess\]/.test(idx) && /href="\/arcade\/css\/games\/chess\.css"/.test(play) && res.status === 200 && css.status === 200);
  check('  ...and on the Arcade page: a card on the hub, and how it works in a line', /data-game="chess" data-tip="Opens Send Chess in the Send Arcade tab"/.test(ARC) && /<li><b>Send Chess is player against player\.<\/b>[^<]*both players put in the same Send Power \(10 to 1,000\)[^<]*less the Arcade’s 1%[^<]*A draw sends each player their own back\.<\/li>/.test(ARC)
    && /eleven Send Arcade games played with Send Power only/.test(ARC) && !/\bten (?:Send Arcade )?games\b/i.test(ARC) && /eleven arcade games/.test(play));
  check('the screen holds no rules of its own: it plays the moves the server offers, asks which piece on a promotion, and says nothing a player has to take on trust', !/rules\.mjs|match\.mjs/.test(CJ) && /v\.moves\.filter\(\(m\) => m\.slice\(0, 2\) === S\.sel && m\.slice\(2, 4\) === sq\)/.test(CJ)
    && /if \(opts\.length > 1\) \{ S\.promo = S\.sel \+ sq;/.test(CJ) && /"\/api\/chess\/move", \{ move: m \}/.test(CJ) && /Tap again to resign/.test(CJ) && /keepalive: true/.test(CJ));
  check('  ...the board is 64 named squares (each says its piece, and when it is a move you can make), with one tab stop and the arrow keys between squares', /aria-label="\$\{label\}"/.test(CJ) && /", a move you can make"/.test(CJ) && /tabindex="\$\{live && S\.focus === sq \? 0 : -1\}"/.test(CJ)
    && /ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8/.test(CJ) && /role="group" aria-label="The chess board"/.test(CJ) && /\.cs-sq:focus-visible \{ outline: 3px solid #fff;/.test(CSS));
  check('  ...its pieces are this site\'s own drawings, and a phone gets the board at the screen\'s width with the page scrolling under it', /const SHAPES = \{\s*p: '<circle/.test(CJ) && !/[♔-♟]︎?<\/|chesspieces|cburnett|wikipedia/i.test(CJ)
    && /body\.playing:has\(\.cs-wrap\) \{ height: auto; min-height: 100dvh; overflow: visible; \}/.test(CSS) && /\.cs-g \{ width: 100%; min-height: 44px;/.test(CSS));
} catch (e) { check('the page checks ran', false, e && e.stack); }

// the throwaway members (their sessions, points_events and arcade_plays cascade), and the free stacks this suite made
for (const id of made) try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}
for (const gk of guests) try { db.prepare('DELETE FROM arcade_free WHERE guest = ?').run(gk); } catch {}
try { db.prepare("DELETE FROM chess_games WHERE a_name LIKE '\\_\\_cs%' ESCAPE '\\'").run(); } catch {}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
