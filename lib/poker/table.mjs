/* Send Poker, a test version (owner, 2026-12-01: "Add in a test version of the Send Poker from the SendArcade code that was recently
   pushed that just allows people to play with their send power"; opponents: other members at live tables). SendArcade's No-Limit
   Hold'em rules as it ships them — betting.mjs, evaluator.mjs and pots.mjs, copied unchanged from its web/js/poker/rules (2168785) —
   played here by the server: no chain and no proofs; the deck is shuffled with the server's cryptographic random numbers.
   This file is one table: seats, hands, streets, turns, timeouts, and what each viewer may see. It writes nothing; server.js keeps
   the Send Power (a seat's stack leaves the player's Send Power when they sit, and goes back when they stand up). Amounts are
   whole Send Power, as BigInt inside a hand. */
import * as B from './betting.mjs';
import { evaluateCards, category, CATEGORY_NAMES } from './evaluator.mjs';
import { settle } from './pots.mjs';

export const TURN_MS = 25000;   // a turn; then a check if it is free, else a fold
export const GAP_MS = 6000;     // between hands, while the last hand's result shows
export const START_MS = 2000;   // a first hand starts this long after the second player sits
export const MAX_MISSED = 2;    // turns run out in a row: the seat stands up when the hand ends
export const RAKE_BPS = 100;    // 1% of a hand that sees a flop stays with the Arcade (SendArcade's rake, uncapped here)
const RAKE_CAP = 10n ** 30n;
const ACTIONS = { fold: B.FOLD, check: B.CHECK, call: B.CALL, raise: B.RAISE, allin: B.ALL_IN };
const REFUSED = {
  [B.E_NO_ACTION]: 'No turn is open right now',
  [B.E_NOT_TURN]: 'It is not your turn yet',
  [B.E_BAD_ACTION]: 'That is not a move here',
  [B.E_CANNOT_CHECK]: 'There is Send Power to call: call, raise or fold',
  [B.E_NOTHING_TO_CALL]: 'Nothing to call: check instead',
  [B.E_CANNOT_RAISE]: 'No raise is open to you here',
  [B.E_RAISE_TOO_SMALL]: 'That raise is under the minimum',
  [B.E_RAISE_TOO_BIG]: 'That is more than your stack',
};

export class PokerError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

const bit = (mask, s) => (mask >>> s) & 1;
const N = (x) => Number(x);

export function createTable(o) {
  const n = o.seats || 6;
  return { id: o.id, kind: o.kind, name: o.name, sb: BigInt(o.sb), bb: BigInt(o.bb), nSeats: n, minBuy: o.minBuy, maxBuy: o.maxBuy,
    seats: Array(n).fill(null), button: B.NO_SEAT, handNo: 0, hand: null, last: null, nextAt: 0, v: 1 };
}
export const seatOf = (T, key) => T.seats.findIndex((x) => x && x.key === key);
const inHand = (T, s) => !!T.hand && bit(T.hand.b.dealt, s) === 1;
const bump = (T) => { T.v += 1; };

/* who: { key, name, net }; buyIn: whole Send Power the server has already taken from the player. Returns the seat. */
export function sit(T, who, buyIn, t, want = -1) {
  if (seatOf(T, who.key) >= 0) throw new PokerError('You already have a seat at this table');
  const stack = BigInt(buyIn);
  if (stack < BigInt(T.minBuy) || stack > BigInt(T.maxBuy)) throw new PokerError('Sit down with ' + T.minBuy + ' to ' + T.maxBuy + ' Send Power');
  const s = want >= 0 && want < T.nSeats && !T.seats[want] ? want : T.seats.findIndex((x) => !x);
  if (s < 0) throw new PokerError('This table is full: try another one', 409);
  T.seats[s] = { key: who.key, name: who.name, net: who.net || null, stack, missed: 0, leaving: false };
  if (!T.hand) T.nextAt = Math.max(T.nextAt, t + START_MS);
  bump(T);
  return s;
}

/* Stand up: at once between hands (or when not dealt in); in a hand, the seat folds when its turn comes and stands up when the
   hand ends. Returns the seats that stood up: [{ key, name, seat, stack }]. */
export function leave(T, key, t) {
  const s = seatOf(T, key);
  if (s < 0) return [];
  if (!inHand(T, s)) { const x = T.seats[s]; T.seats[s] = null; bump(T); return [{ key, name: x.name, seat: s, stack: N(x.stack) }]; }
  T.seats[s].leaving = true; bump(T);
  const b = T.hand.b;
  return b.toAct === s ? advance(T, t, B.act(b, s, B.FOLD)) : [];
}

/* A move by the seat whose turn it is: fold | check | call | raise (to = the street total to raise to) | allin. */
export function act(T, key, action, to, t) {
  const s = seatOf(T, key);
  if (s < 0) throw new PokerError('You are not sitting at this table', 403);
  if (!T.hand) throw new PokerError('No hand is being played right now');
  const a = ACTIONS[action];
  if (a === undefined) throw new PokerError('That is not a move here');
  const b = T.hand.b;
  let amount = 0n;
  if (a === B.RAISE) { if (!/^\d{1,12}$/.test(String(to))) throw new PokerError('Raise to a whole amount of Send Power'); amount = BigInt(to); }
  const code = B.check(b, s, a, amount);
  if (code !== B.OK) throw new PokerError(REFUSED[code] || 'That move is not open to you');
  T.seats[s].missed = 0;
  T.hand.log.push({ seat: s, a: action, to: a === B.RAISE ? N(amount) : null });
  bump(T);
  return advance(T, t, B.act(b, s, a, amount));
}

/* The clock: a turn that ran out (check if free, else fold), or the next hand once two players are ready. rnd(n) is a uniform
   integer in [0, n) from a cryptographic source. Returns the seats that stood up. */
export function tick(T, t, rnd) {
  const H = T.hand;
  if (H) {
    if (t < H.deadline) return [];
    const b = H.b, s = b.toAct, a = B.timeoutAction(b);
    T.seats[s].missed += 1;
    H.log.push({ seat: s, a: a === B.CHECK ? 'check' : 'fold', timeout: true });
    bump(T);
    return advance(T, t, B.act(b, s, a));
  }
  let dealt = 0;
  T.seats.forEach((x, s) => { if (x && x.stack > 0n && !x.leaving) dealt |= 1 << s; });
  if (B.popcount(dealt) < 2 || t < T.nextAt) return [];
  T.button = B.nextButton(T.button, dealt, T.nSeats);
  const start = T.seats.map((x, s) => (bit(dealt, s) ? x.stack : 0n));
  const { state, status } = B.startHand(T.nSeats, T.button, dealt, start, T.sb, T.bb);
  const deck = [...Array(52).keys()];
  for (let i = 51; i > 0; i--) { const j = rnd(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const hole = Array(T.nSeats).fill(null);
  for (let k = 1; k <= T.nSeats; k++) { const s = (T.button + k) % T.nSeats; if (bit(dealt, s)) hole[s] = [deck.pop()]; }
  for (let k = 1; k <= T.nSeats; k++) { const s = (T.button + k) % T.nSeats; if (bit(dealt, s)) hole[s].push(deck.pop()); }
  T.hand = { no: ++T.handNo, b: state, deck, hole, board: [], start, deadline: 0, log: [] };
  bump(T);
  return advance(T, t, status);
}

function advance(T, t, st) {
  const H = T.hand, b = H.b;
  for (;;) {
    if (st === B.NEXT) {
      const s = b.toAct;
      if (T.seats[s] && T.seats[s].leaving) { H.log.push({ seat: s, a: 'fold' }); st = B.act(b, s, B.FOLD); continue; }
      H.deadline = t + TURN_MS;
      return [];
    }
    if (st === B.STREET_DONE) { burnAndDeal(H, b.street === B.PREFLOP ? 3 : 1); st = B.startStreet(b); continue; }
    if (st === B.RUNOUT) { while (H.board.length < 5) burnAndDeal(H, H.board.length === 0 ? 3 : 1); return finish(T, t, true); }
    return finish(T, t, st === B.SHOWDOWN);
  }
}
function burnAndDeal(H, n) { H.deck.pop(); for (let i = 0; i < n; i++) H.board.push(H.deck.pop()); }

const handName = (score) => CATEGORY_NAMES[category(score)];
function finish(T, t, showdown) {
  const H = T.hand, b = H.b, live = B.contenders(b), score = Array(9).fill(0);
  let opened = 0;
  if (showdown) for (let s = 0; s < T.nSeats; s++) if (bit(live, s)) { score[s] = evaluateCards([...H.hole[s], ...H.board]); opened |= 1 << s; }
  const r = settle({ nSeats: T.nSeats, button: b.button, contenders: live, opened, rakeBps: RAKE_BPS, rakeCap: RAKE_CAP, flopDealt: H.board.length >= 3, committed: b.committed, score });
  const names = (mask) => T.seats.map((x, s) => (bit(mask, s) && x ? x.name : null)).filter(Boolean);
  const nets = [];
  for (let s = 0; s < T.nSeats; s++) {
    if (!bit(b.dealt, s)) continue;
    const x = T.seats[s], after = b.stack[s] + r.payout[s];
    nets.push({ seat: s, name: x.name, net: N(after - H.start[s]), takes: N(r.payout[s]) });
    x.stack = after;
  }
  T.last = { no: H.no, board: H.board.slice(), showdown,
    shown: showdown ? T.seats.map((x, s) => (bit(live, s) ? { seat: s, name: x.name, cards: H.hole[s], hand: handName(score[s]) } : null)).filter(Boolean) : [],
    middles: r.pots.map((p) => ({ amount: N(p.amount), to: names(p.winners) })), nets, kept: N(r.rake) };
  T.hand = null;
  T.nextAt = t + GAP_MS;
  const out = [];
  T.seats.forEach((x, s) => {
    if (x && (x.leaving || x.stack === 0n || x.missed >= MAX_MISSED)) { out.push({ key: x.key, name: x.name, seat: s, stack: N(x.stack), missed: x.missed >= MAX_MISSED && !x.leaving }); T.seats[s] = null; }
  });
  bump(T);
  return out;
}

/* What a viewer sees: everyone's stack, street total and state; the board; their own two cards only (others' show at a showdown,
   in `last`); their moves when it is their turn. */
export function view(T, key, t) {
  const H = T.hand, b = H && H.b, me = seatOf(T, key);
  const seats = T.seats.map((x, s) => {
    if (!x) return null;
    const d = inHand(T, s);
    return { seat: s, name: x.name, you: s === me, stack: N(d ? b.stack[s] : x.stack), bet: d ? N(b.streetBet[s]) : 0, inHand: d,
      folded: d && bit(b.folded, s) === 1, allIn: d && bit(b.allIn, s) === 1, leaving: x.leaving, missed: x.missed,
      cards: d && s === me ? H.hole[s] : null };
  });
  let you = null;
  if (me >= 0) {
    you = { seat: me, moves: null };
    if (H && b.toAct === me) {
      const l = B.legal(b, me);
      you.moves = { check: l.canCheck, call: l.canCall ? N(l.callAmount) : 0, raise: l.canRaise, minTo: N(l.minRaiseTo), maxTo: N(l.maxRaiseTo) };
    }
  }
  let ready = 0; for (const x of T.seats) if (x && x.stack > 0n && !x.leaving) ready++;
  return { id: T.id, kind: T.kind, name: T.name, v: T.v, sb: N(T.sb), bb: N(T.bb), minBuy: T.minBuy, maxBuy: T.maxBuy, nSeats: T.nSeats, seats, you,
    button: H ? b.button : T.button === B.NO_SEAT ? null : T.button,
    hand: H ? { no: H.no, street: b.street, board: H.board, middle: N(b.committed.reduce((a, v) => a + v, 0n)), toBet: N(b.currentBet),
      sb: b.sbSeat, bb: b.bbSeat, toAct: b.toAct === B.NO_SEAT ? null : b.toAct, turnLeft: Math.max(0, H.deadline - t) } : null,
    last: T.last, nextIn: H ? null : ready >= 2 ? Math.max(0, T.nextAt - t) : null, waiting: !H && ready < 2 };
}

/* The lobby line for a table. */
export const summary = (T) => ({ id: T.id, kind: T.kind, name: T.name, sb: N(T.sb), bb: N(T.bb), minBuy: T.minBuy, maxBuy: T.maxBuy,
  nSeats: T.nSeats, taken: T.seats.filter(Boolean).length, playing: !!T.hand });
