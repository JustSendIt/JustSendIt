// SendArcade poker hand evaluator (docs/poker/SPEC.md §5.5). Exact mirror of contracts/poker/LibHandEval.sol:
// same algorithm, same scores, for 5 to 7 cards.
//
//   cards   k = 13·suit + rank, rank 0 = deuce … 12 = ace (spec §4.1); a set of cards is a 52-bit mask
//           (BigInt here) whose four 13-bit lanes are the suit rank masks
//   score   category << 20 | five 4-bit rank nibbles, most significant first; higher wins, equal ties
//
// Nibbles per category: straight (flush) = top rank (the wheel A-2-3-4-5 is five-high, rank 3);
// quads = quad, kicker; full house = trips, pair; flush and high card = five ranks; trips = trips, two
// kickers; two pair = high pair, low pair, kicker; pair = pair, three kickers. Unused nibbles are 0.

export const HIGH_CARD = 0;
export const PAIR = 1;
export const TWO_PAIR = 2;
export const TRIPS = 3;
export const STRAIGHT = 4;
export const FLUSH = 5;
export const FULL_HOUSE = 6;
export const QUADS = 7;
export const STRAIGHT_FLUSH = 8;

/** Player-facing category names, indexed by category. */
export const CATEGORY_NAMES = Object.freeze([
  'High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush',
]);

export class HandEvalError extends Error {
  constructor(name, value) {
    super(`${name}(${value})`);
    this.name = 'HandEvalError';
    this.code = name; // 'BadCard' | 'DuplicateCard' | 'BadCardCount', as the Solidity custom errors
    this.value = value;
  }
}

const SUIT = 0x1fff;

// Index of the highest set bit (0 for 0, as LibHandEval._msb).
const msb = (x) => (x === 0 ? 0 : 31 - Math.clz32(x));

// s when it has at least five bits, else 0.
function five(s) {
  let t = s & (s - 1);
  t &= t - 1;
  t &= t - 1;
  t &= t - 1;
  return t === 0 ? 0 : s;
}

// 1 + top rank of the best straight in rank mask m, or 0 (ace duplicated below the deuce).
function straight(m) {
  const x = (m << 1) | (m >> 12);
  const z = x & (x << 1) & (x << 2) & (x << 3) & (x << 4);
  return z === 0 ? 0 : msb(z);
}

// The k highest ranks of m packed as nibbles, highest first.
function top(m, k) {
  let out = 0;
  for (let i = 0; i < k; i++) {
    const r = msb(m);
    out = (out << 4) | r;
    m ^= 1 << r;
  }
  return out;
}

/** Score from the four 13-bit suit rank masks (numbers). */
export function evaluateSuits(s0, s1, s2, s3) {
  const f = five(s0) | five(s1) | five(s2) | five(s3);
  if (f !== 0) {
    const sf = straight(f);
    if (sf !== 0) return (STRAIGHT_FLUSH << 20) | ((sf - 1) << 16);
    return (FLUSH << 20) | top(f, 5);
  }
  const p01 = s0 & s1;
  const p23 = s2 & s3;
  const o01 = s0 | s1;
  const o23 = s2 | s3;
  const m1 = o01 | o23;
  const m2 = p01 | p23 | (o01 & o23);
  const m3 = (p01 & o23) | (p23 & o01);
  const m4 = p01 & p23;

  if (m4 !== 0) {
    const q = msb(m4);
    return (QUADS << 20) | (q << 16) | (msb(m1 & ~(1 << q)) << 12);
  }
  if (m3 !== 0) {
    const t = msb(m3);
    const rest = m2 & ~(1 << t);
    if (rest !== 0) return (FULL_HOUSE << 20) | (t << 16) | (msb(rest) << 12);
  }
  const st = straight(m1);
  if (st !== 0) return (STRAIGHT << 20) | ((st - 1) << 16);
  if (m3 !== 0) {
    const t = msb(m3);
    return (TRIPS << 20) | (t << 16) | (top(m1 & ~(1 << t), 2) << 8);
  }
  if (m2 !== 0) {
    const p1 = msb(m2);
    const r = m2 & ~(1 << p1);
    if (r !== 0) {
      const p2 = msb(r);
      return (TWO_PAIR << 20) | (p1 << 16) | (p2 << 12) | (msb(m1 & ~(1 << p1) & ~(1 << p2)) << 8);
    }
    return (PAIR << 20) | (p1 << 16) | (top(m1 & ~(1 << p1), 3) << 4);
  }
  return top(m1, 5);
}

/** Score of a 52-bit card set (BigInt), unchecked like LibHandEval.evaluate: 5 to 7 cards expected. */
export function evaluate(mask) {
  const m = BigInt(mask);
  return evaluateSuits(
    Number(m & 0x1fffn),
    Number((m >> 13n) & 0x1fffn),
    Number((m >> 26n) & 0x1fffn),
    Number((m >> 39n) & 0x1fffn),
  );
}

/** The 52-bit set (BigInt) of 5 to 7 distinct card indices; throws like LibHandEval.cardMask. */
export function cardMask(cards) {
  const n = cards.length;
  if (n < 5 || n > 7) throw new HandEvalError('BadCardCount', n);
  let mask = 0n;
  for (const c of cards) {
    if (!Number.isInteger(c) || c < 0 || c >= 52) throw new HandEvalError('BadCard', c);
    const bit = 1n << BigInt(c);
    if (mask & bit) throw new HandEvalError('DuplicateCard', c);
    mask |= bit;
  }
  return mask;
}

/** Checked score of 5 to 7 distinct card indices. */
export function evaluateCards(cards) {
  return evaluate(cardMask(cards));
}

/** Category (HIGH_CARD … STRAIGHT_FLUSH) of a score. */
export const category = (score) => score >>> 20;

/** The five rank nibbles of a score, most significant first. */
export const scoreRanks = (score) => [16, 12, 8, 4, 0].map((s) => (score >>> s) & 15);

export { SUIT as SUIT_MASK };
