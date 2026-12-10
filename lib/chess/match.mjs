/* Send Chess (owner, 2026-12-09: "Add in a game into the arcade that allows users to play chess against each other for send power").
   One game between two players, played here by the server on lib/chess/rules.mjs: a player opens a game for an amount of Send Power
   and a clock, another joins for the same amount, the colours are drawn, and the game runs to checkmate, a draw, a resignation or a
   clock that runs out. This file writes nothing: server.js keeps the Send Power (each player's amount leaves their Send Power when
   they open or join, and what the result sends back is in `result.back`) and keeps the moves, so a restart resumes the game.

   What a result sends back, in whole Send Power: a decided game sends both amounts to the player who took it, less the Arcade's 1%
   (rounded down); a draw sends each player their own amount; a game called off before anyone joined sends the opener theirs. */
import * as R from './rules.mjs';

export const TIMES = [
  { id: '3+2', base: 3 * 60000, inc: 2000, name: '3 min + 2 s a move' },
  { id: '5+3', base: 5 * 60000, inc: 3000, name: '5 min + 3 s a move' },
  { id: '10+5', base: 10 * 60000, inc: 5000, name: '10 min + 5 s a move' },
];
export const AMOUNTS = [10, 50, 100, 250, 500, 1000];   // Send Power each; the top is a Send Poker table's largest seat
export const OPEN_MS = 10 * 60000;   // an open game nobody joined is called off, and the Send Power goes back
export const KEEP_MS = 10 * 60000;   // a finished game stays on screen this long
export const RAKE_BPS = 100;         // 1% of a decided game stays with the Arcade, as in every Arcade game

export class ChessError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const other = (c) => (c === 'w' ? 'b' : 'w');
// the player slot ('a' opened the game, 'b' joined it) that plays a colour, and the colour a player key plays
const slotOf = (G, colour) => (colour === 'w' ? G.white : G.white === 'a' ? 'b' : 'a');
export const sideOf = (G, key) => (!key || !G.white ? null : G.a.key === key ? (G.white === 'a' ? 'w' : 'b') : G.b && G.b.key === key ? (G.white === 'b' ? 'w' : 'b') : null);

export function createGame({ id, kind, amount, time, a }, t) {
  const tc = TIMES.find((x) => x.id === time);
  if (!tc) throw new ChessError('Pick one of the clocks on the list');
  if (!AMOUNTS.includes(amount)) throw new ChessError('Pick one of the amounts on the list');
  const pos = R.start();
  return { id, kind, amount, time: tc, a: { key: a.key, name: a.name, net: a.net || null }, b: null, white: null, status: 'open', v: 1,
    createdAt: t, startedAt: null, pos, legal: R.legal(pos), seen: new Map([[R.key(pos), 1]]), moves: [], sans: [], last: null,
    clock: { w: tc.base, b: tc.base }, turnAt: null, offer: null, offered: { w: -1, b: -1 }, result: null, endedAt: null, settled: false };
}

/* a second player joins: the colours are drawn (rnd(2), the server's random number), and white's clock starts */
export function join(G, p, t, rnd) {
  if (G.status !== 'open') throw new ChessError('That game has already started', 409);
  if (p.key === G.a.key) throw new ChessError('That is your own game: it waits for another player', 409);
  if (p.net && G.a.net && p.net === G.a.net) throw new ChessError('Someone on your network opened this game: pick another one', 409);
  G.b = { key: p.key, name: p.name, net: p.net || null };
  G.white = rnd(2) === 0 ? 'a' : 'b';
  G.status = 'playing'; G.startedAt = G.turnAt = t; G.v++;
}

// one move on the board (no clock): the score-sheet text, the position, how often it has stood, and how the game stands after it
function apply(G, m) {
  G.sans.push(R.san(G.pos, m, G.legal)); G.moves.push(R.uci(m));
  G.last = { from: R.sqName(m.from), to: R.sqName(m.to) };
  G.pos = R.make(G.pos, m); G.legal = R.legal(G.pos);
  const k = R.key(G.pos), n = (G.seen.get(k) || 0) + 1; G.seen.set(k, n);
  return R.outcome(G.pos, n, G.legal);
}
function finish(G, out, t) {
  if (G.status === 'playing' && G.turnAt != null) { const c = G.pos.turn; G.clock[c] = Math.max(0, G.clock[c] - (t - G.turnAt)); }
  const pot = 2 * G.amount; let kept = 0, back;
  if (out.kind === 'off') back = { a: G.amount, b: 0 };
  else if (out.winner) { kept = Math.floor((pot * RAKE_BPS) / 10000); const s = slotOf(G, out.winner); back = { a: 0, b: 0 }; back[s] = pot - kept; }
  else back = { a: G.amount, b: G.amount };
  G.status = 'done'; G.turnAt = null; G.offer = null; G.endedAt = t;
  G.result = { kind: out.kind, winner: out.winner || null, back, kept, at: t };
  G.v++;
}
// a clock ran out: the game goes to the other side, unless that side has too little left to ever checkmate (then it is a draw)
function flag(G, side, t) { finish(G, { kind: 'time', winner: R.canMate(G.pos, other(side)) ? other(side) : null }, t); }

function seat(G, key) {
  if (G.status !== 'playing') throw new ChessError(G.status === 'open' ? 'This game has not started yet' : 'This game is over', 409);
  const side = sideOf(G, key);
  if (!side) throw new ChessError('You are not a player in this game', 403);
  return side;
}
/* a move, named by its two squares ("e2e4", and the new piece when a pawn reaches the last row: "e7e8q") */
export function move(G, key, text, t) {
  const side = seat(G, key);
  if (side !== G.pos.turn) throw new ChessError('It is not your move yet');
  const left = G.clock[side] - (t - G.turnAt);
  if (left <= 0) return flag(G, side, t);   // the move came after the clock ran out
  const m = R.find(G.pos, text, G.legal);
  if (!m) throw new ChessError('That is not a legal move here');
  if (G.offer && G.offer !== side) G.offer = null;   // moving on is a "no" to the other side's draw offer
  const out = apply(G, m);
  G.clock[side] = left + G.time.inc; G.turnAt = t; G.v++;
  if (out) finish(G, out, t);
}
export function resign(G, key, t) { const side = seat(G, key); finish(G, { kind: 'resign', winner: other(side) }, t); }
/* a draw by agreement: 'offer' (once a move, and an offer to someone who has offered is a yes), 'accept', 'decline' */
export function draw(G, key, action, t) {
  const side = seat(G, key), theirs = G.offer && G.offer !== side;
  if (action === 'accept' || (action === 'offer' && theirs)) {
    if (!theirs) throw new ChessError('No draw offer is open');
    return finish(G, { kind: 'agreed', winner: null }, t);
  }
  if (action === 'decline') { if (!theirs) throw new ChessError('No draw offer is open'); G.offer = null; G.v++; return; }
  if (action !== 'offer') throw new ChessError('That is not a move here');
  if (G.offer === side) throw new ChessError('Your draw offer is already open');
  if (G.offered[side] === G.moves.length) throw new ChessError('You offered a draw on this move already: play on first');
  G.offer = side; G.offered[side] = G.moves.length; G.v++;
}
/* the opener calls their open game off before anyone joins */
export function cancel(G, key, t) {
  if (G.status !== 'open') throw new ChessError('That game has already started: it is played out', 409);
  if (key !== G.a.key) throw new ChessError('Only the player who opened a game can call it off', 403);
  finish(G, { kind: 'off', winner: null }, t);
}
/* the clock: an open game nobody joined is called off, and a player whose time is gone is flagged. True when the game changed. */
export function tick(G, t) {
  if (G.status === 'open') { if (t - G.createdAt >= OPEN_MS) { finish(G, { kind: 'off', winner: null }, t); return true; } return false; }
  if (G.status !== 'playing') return false;
  const side = G.pos.turn;
  if (G.clock[side] - (t - G.turnAt) <= 0) { flag(G, side, t); return true; }
  return false;
}

const clockNow = (G, t) => { const c = { w: G.clock.w, b: G.clock.b }; if (G.status === 'playing') { const s = G.pos.turn; c[s] = Math.max(0, c[s] - (t - G.turnAt)); } return c; };
/* the game as one viewer sees it (a player, or anyone watching): chess hides nothing, so only "you" and your moves differ */
export function view(G, key, t) {
  const side = sideOf(G, key), host = G.status === 'open' && key === G.a.key;
  const who = (c) => (G.white ? { name: G[slotOf(G, c)].name, you: side === c } : null);
  const inCheck = G.status === 'playing' && R.inCheck(G.pos) ? R.sqName(G.pos.b.indexOf(G.pos.turn === 'w' ? 'K' : 'k')) : null;
  const mated = G.result && G.result.kind === 'mate' ? R.sqName(G.pos.b.indexOf(G.pos.turn === 'w' ? 'K' : 'k')) : null;
  const mySlot = side ? slotOf(G, side) : host || (G.status === 'done' && key === G.a.key) ? 'a' : null;
  return {
    id: G.id, v: G.v, kind: G.kind, amount: G.amount, time: { id: G.time.id, name: G.time.name, base: G.time.base, inc: G.time.inc }, status: G.status,
    host: G.a.name, white: who('w'), black: who('b'), you: side || (host ? 'host' : null),
    board: G.pos.b.map((p) => p || '.').join(''), turn: G.pos.turn, check: inCheck || mated, last: G.last, sans: G.sans,
    clock: clockNow(G, t), openLeft: G.status === 'open' ? Math.max(0, OPEN_MS - (t - G.createdAt)) : null,
    moves: side && G.status === 'playing' && side === G.pos.turn ? G.legal.map(R.uci) : null,
    offer: G.offer, canOffer: !!side && G.status === 'playing' && !G.offer && G.offered[side] !== G.moves.length,
    result: G.result && { kind: G.result.kind, winner: G.result.winner, kept: G.result.kept, back: mySlot ? G.result.back[mySlot] : null },
  };
}
export const summary = (G) => ({ id: G.id, kind: G.kind, amount: G.amount, time: G.time.id, timeName: G.time.name, status: G.status, host: G.a.name,
  white: G.white ? G[slotOf(G, 'w')].name : null, black: G.white ? G[slotOf(G, 'b')].name : null, moves: G.moves.length });

/* what a restart needs to resume a game, and the game rebuilt from it: the moves are played again from the first position, and
   the clocks start from what each side had left (the time the site was away is nobody's) */
export const kept = (G) => ({ moves: G.moves.join(' '), w: Math.round(G.clock.w), b: Math.round(G.clock.b) });
export function restore(o, t) {
  const G = createGame({ id: o.id, kind: o.kind, amount: o.amount, time: o.time, a: o.a }, o.createdAt);
  if (!o.b) return G;
  if (o.white !== 'a' && o.white !== 'b') throw new ChessError('a kept game has no colours');
  G.b = { key: o.b.key, name: o.b.name, net: null }; G.white = o.white; G.status = 'playing'; G.startedAt = o.startedAt || t;
  let out = null;
  for (const u of String(o.moves || '').split(' ').filter(Boolean)) {
    if (out) throw new ChessError('a kept game goes on past its end');
    const m = R.find(G.pos, u, G.legal);
    if (!m) throw new ChessError('a kept move is not a legal one');
    out = apply(G, m);
  }
  G.clock = { w: Math.max(1, Number(o.w) || G.time.base), b: Math.max(1, Number(o.bMs) || G.time.base) };
  G.turnAt = t;
  if (out) finish(G, out, t);
  return G;
}
