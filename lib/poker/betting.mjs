// SendArcade No-Limit Hold'em betting state machine (docs/poker/SPEC.md §5.3-§5.5). Exact mirror of
// contracts/poker/LibPokerRules.sol: same state, same validation codes, same transitions. The rules are
// documented on the Solidity library; in short:
//   - the button moves to the next seat in rotation; heads-up the button is the small blind and acts first
//     preflop, last postflop; otherwise the seat left of the big blind opens preflop and the first active
//     seat left of the button opens postflop
//   - short blinds are all-in, but the amount to call preflop stays the full big blind; `posters` post a live
//     big blind and keep the option like the big blind
//   - minimum opening wager = big blind; minimum raise-to = currentBet + lastFullRaise
//   - an all-in below the minimum is not a full raise and does not reopen the action for seats that already
//     acted, unless they now face a full raise in total (several short all-ins)
//   - nobody may raise when no other seat could answer
//
// Amounts are BigInt; seats, masks and codes are numbers. A state is a plain object (see newState).

export const MAX_SEATS = 9;
export const NO_SEAT = 255;

export const PREFLOP = 0;
export const FLOP = 1;
export const TURN = 2;
export const RIVER = 3;

// Actions. Player-facing labels: Fold, Check, Call, Raise, All-in. RAISE carries the raise-to total.
export const FOLD = 0;
export const CHECK = 1;
export const CALL = 2;
export const RAISE = 3;
export const ALL_IN = 4;
export const ACTION_LABELS = Object.freeze(['Fold', 'Check', 'Call', 'Raise', 'All-in']);

// Status after an action.
export const NEXT = 0;
export const STREET_DONE = 1;
export const RUNOUT = 2;
export const SHOWDOWN = 3;
export const ONE_LEFT = 4;

// IllegalAction codes.
export const OK = 0;
export const E_NO_ACTION = 1;
export const E_NOT_TURN = 2;
export const E_BAD_ACTION = 3;
export const E_CANNOT_CHECK = 4;
export const E_NOTHING_TO_CALL = 5;
export const E_CANNOT_RAISE = 6;
export const E_RAISE_TOO_SMALL = 7;
export const E_RAISE_TOO_BIG = 8;

// BadSetup codes.
export const S_SEATS = 1;
export const S_DEALT = 2;
export const S_BUTTON = 3;
export const S_BLINDS = 4;
export const S_STACK = 5;

/** Thrown where LibPokerRules reverts: code is 'IllegalAction' | 'BadSetup' | 'BadState'. */
export class PokerRulesError extends Error {
  constructor(code, value = 0) {
    super(`${code}(${value})`);
    this.name = 'PokerRulesError';
    this.code = code;
    this.value = value;
  }
}

const bitOf = (mask, s) => (mask >>> s) & 1;
const min = (a, b) => (a < b ? a : b);

export function popcount(x) {
  x &= 0xffff;
  x = x - ((x >>> 1) & 0x5555);
  x = (x & 0x3333) + ((x >>> 2) & 0x3333);
  x = (x + (x >>> 4)) & 0x0f0f;
  return (x + (x >>> 8)) & 0x1f;
}

/** A zeroed state (the Solidity `Betting` struct). */
export function newState() {
  return {
    nSeats: 0, button: 0, sbSeat: 0, bbSeat: 0, street: PREFLOP, toAct: NO_SEAT,
    dealt: 0, folded: 0, allIn: 0, acted: 0,
    bb: 0n, currentBet: 0n, lastFullRaise: 0n,
    stack: Array(MAX_SEATS).fill(0n), streetBet: Array(MAX_SEATS).fill(0n), committed: Array(MAX_SEATS).fill(0n),
  };
}

/** Deep copy of a state. */
export function cloneState(b) {
  return { ...b, stack: [...b.stack], streetBet: [...b.streetBet], committed: [...b.committed] };
}

function nextIn(mask, start, n) {
  for (let k = 0; k < n; k++) {
    const s = (start + k) % n;
    if (bitOf(mask, s)) return s;
  }
  return NO_SEAT;
}

/** The next button: first seat of `rotation` clockwise after prev (prev = NO_SEAT: the lowest seat). */
export function nextButton(prev, rotation, nSeats) {
  if (nSeats < 2 || nSeats > MAX_SEATS) throw new PokerRulesError('BadSetup', S_SEATS);
  rotation &= (1 << nSeats) - 1;
  if (rotation === 0) throw new PokerRulesError('BadSetup', S_DEALT);
  return nextIn(rotation, prev >= nSeats ? 0 : prev + 1, nSeats);
}

/** [sbSeat, bbSeat] for `button`; heads-up the button is the small blind. */
export function blindSeats(button, dealt, nSeats) {
  const sb = popcount(dealt) === 2 ? button : nextIn(dealt, button + 1, nSeats);
  return [sb, nextIn(dealt, sb + 1, nSeats)];
}

export const activeMask = (b) => b.dealt & ~b.folded & ~b.allIn;
export const contenders = (b) => b.dealt & ~b.folded;

function pay(b, seat, amount) {
  b.stack[seat] -= amount;
  b.streetBet[seat] += amount;
  b.committed[seat] += amount;
  if (b.stack[seat] === 0n) b.allIn |= 1 << seat;
}

function post(b, seat, amount) {
  pay(b, seat, min(amount, b.stack[seat]));
}

function mayRaise(b, seat) {
  if ((activeMask(b) & ~(1 << seat)) === 0) return false;
  if (bitOf(b.acted, seat) === 0) return true;
  return b.currentBet - b.streetBet[seat] >= b.lastFullRaise;
}

function raiseTo(b, seat, to) {
  if (to >= b.currentBet + b.lastFullRaise) {
    b.lastFullRaise = to - b.currentBet;
    b.acted = 0;
  }
  b.currentBet = to;
  pay(b, seat, to - b.streetBet[seat]);
}

function maxOtherBet(b, seat) {
  const live = b.dealt & ~b.folded;
  let m = 0n;
  for (let s = 0; s < b.nSeats; s++) if (s !== seat && bitOf(live, s) && b.streetBet[s] > m) m = b.streetBet[s];
  return m;
}

function nextToAct(b, start) {
  const active = activeMask(b);
  const nActive = popcount(active);
  const n = b.nSeats;
  for (let k = 0; k < n; k++) {
    const s = (start + k) % n;
    if (!bitOf(active, s)) continue;
    if (nActive >= 2) {
      if (bitOf(b.acted, s) === 0 || b.streetBet[s] < b.currentBet) return s;
    } else if (b.streetBet[s] < maxOtherBet(b, s)) {
      return s;
    }
  }
  return NO_SEAT;
}

/** Where the hand goes next. */
export function status(b) {
  const live = b.dealt & ~b.folded;
  if (popcount(live) <= 1) return ONE_LEFT;
  if (b.toAct !== NO_SEAT) return NEXT;
  if (b.street === RIVER) return SHOWDOWN;
  if (popcount(live & ~b.allIn) >= 2) return STREET_DONE;
  return RUNOUT;
}

/**
 * Starts a hand (LibPokerRules.startHand). stacks: BigInt[nSeats or 9]; sb, bb: BigInt; posters: seat mask.
 * Returns { state, status }.
 */
export function startHand(nSeats, button, dealt, stacks, sb, bb, posters = 0) {
  if (nSeats < 2 || nSeats > MAX_SEATS) throw new PokerRulesError('BadSetup', S_SEATS);
  if (dealt >>> nSeats !== 0 || popcount(dealt) < 2) throw new PokerRulesError('BadSetup', S_DEALT);
  if (button >= nSeats || bitOf(dealt, button) === 0) throw new PokerRulesError('BadSetup', S_BUTTON);
  sb = BigInt(sb);
  bb = BigInt(bb);
  if (sb === 0n || sb > bb) throw new PokerRulesError('BadSetup', S_BLINDS);
  const b = newState();
  for (let s = 0; s < nSeats; s++) {
    const v = BigInt(stacks[s] ?? 0n);
    if (bitOf(dealt, s) && v === 0n) throw new PokerRulesError('BadSetup', S_STACK);
    b.stack[s] = v;
  }
  b.nSeats = nSeats;
  b.button = button;
  b.dealt = dealt;
  b.bb = bb;
  b.toAct = NO_SEAT;
  const [sbSeat, bbSeat] = blindSeats(button, dealt, nSeats);
  b.sbSeat = sbSeat;
  b.bbSeat = bbSeat;
  post(b, sbSeat, sb);
  post(b, bbSeat, bb);
  posters &= dealt;
  for (let s = 0; s < nSeats; s++) {
    if (bitOf(posters, s) && s !== bbSeat && b.streetBet[s] < bb) post(b, s, bb - b.streetBet[s]);
  }
  b.currentBet = bb;
  b.lastFullRaise = bb;
  b.toAct = nextToAct(b, bbSeat + 1);
  return { state: b, status: status(b) };
}

/** Opens the next street after STREET_DONE. Mutates b; returns the status. */
export function startStreet(b) {
  if (status(b) !== STREET_DONE) throw new PokerRulesError('BadState');
  b.street += 1;
  b.currentBet = 0n;
  b.lastFullRaise = b.bb;
  b.acted = 0;
  for (let s = 0; s < b.nSeats; s++) b.streetBet[s] = 0n;
  b.toAct = nextToAct(b, b.button + 1);
  return status(b);
}

/** Validation code (OK = 0) for seat taking action (amount = raise-to total for RAISE). */
export function check(b, seat, action, amount = 0n) {
  amount = BigInt(amount);
  if (b.toAct === NO_SEAT) return E_NO_ACTION;
  if (seat !== b.toAct) return E_NOT_TURN;
  const bet = b.streetBet[seat];
  const stack = b.stack[seat];
  const owed = b.currentBet > bet ? b.currentBet - bet : 0n;
  if (action === FOLD) return OK;
  if (action === CHECK) return owed === 0n ? OK : E_CANNOT_CHECK;
  if (action === CALL) return owed !== 0n ? OK : E_NOTHING_TO_CALL;
  if (action !== RAISE && action !== ALL_IN) return E_BAD_ACTION;
  const to = action === ALL_IN ? bet + stack : amount;
  if (action === ALL_IN && to <= b.currentBet) return OK;
  if (!mayRaise(b, seat)) return E_CANNOT_RAISE;
  if (to <= b.currentBet) return E_RAISE_TOO_SMALL;
  if (to - bet > stack) return E_RAISE_TOO_BIG;
  if (to < b.currentBet + b.lastFullRaise && to - bet !== stack) return E_RAISE_TOO_SMALL;
  return OK;
}

/** Applies a legal action (throws IllegalAction otherwise). Mutates b; returns the status. */
export function act(b, seat, action, amount = 0n) {
  amount = BigInt(amount);
  const code = check(b, seat, action, amount);
  if (code !== OK) throw new PokerRulesError('IllegalAction', code);
  const bit = 1 << seat;
  if (action === FOLD) {
    b.folded |= bit;
  } else if (action === CALL || action === ALL_IN) {
    const bet = b.streetBet[seat];
    const stack = b.stack[seat];
    if (action === ALL_IN && bet + stack > b.currentBet) {
      raiseTo(b, seat, bet + stack);
    } else {
      pay(b, seat, min(b.currentBet - bet, stack));
    }
  } else if (action === RAISE) {
    raiseTo(b, seat, amount);
  }
  b.acted |= bit;
  b.toAct = popcount(b.dealt & ~b.folded) <= 1 ? NO_SEAT : nextToAct(b, seat + 1);
  return status(b);
}

/** Default action on an action timeout: check if possible, otherwise fold. */
export function timeoutAction(b) {
  if (b.toAct === NO_SEAT) throw new PokerRulesError('BadState');
  return b.streetBet[b.toAct] >= b.currentBet ? CHECK : FOLD;
}

/** Active seats that may raise if the action reaches them now. */
export function canRaiseMask(b) {
  let mask = 0;
  for (let s = 0; s < b.nSeats; s++) {
    if (bitOf(activeMask(b), s) && mayRaise(b, s) && b.streetBet[s] + b.stack[s] > b.currentBet) mask |= 1 << s;
  }
  return mask;
}

/** The legal choices of seat: { canCheck, canCall, canRaise, callAmount, minRaiseTo, maxRaiseTo }. */
export function legal(b, seat) {
  const bet = b.streetBet[seat];
  const stack = b.stack[seat];
  const owed = b.currentBet > bet ? b.currentBet - bet : 0n;
  const maxRaiseTo = bet + stack;
  return {
    canCheck: owed === 0n,
    canCall: owed !== 0n,
    canRaise: stack > owed && mayRaise(b, seat),
    callAmount: min(owed, stack),
    minRaiseTo: min(b.currentBet + b.lastFullRaise, maxRaiseTo),
    maxRaiseTo,
  };
}

/** SafeToPrepost (spec §5.4) on the state after a fold or all-in. */
export function prepostRequired(b) {
  const st = status(b);
  if (st === ONE_LEFT) return false;
  return popcount(activeMask(b)) >= 2 || st !== NEXT;
}
