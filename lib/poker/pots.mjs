// SendArcade pot settlement (docs/poker/SPEC.md §5.5). Exact mirror of contracts/poker/LibPots.sol:
//   1. chips above every contender's commitment go back to their owners (folded stallers only)
//   2. the uncalled wager (single top contributor's excess over the second highest) goes back
//   3. rake = floor(pot × rakeBps / 10,000) capped at rakeCap, only if the flop was dealt
//   4. pots from the sorted distinct commitment levels; eligible = contributors that did not fold;
//      consecutive slices with the same eligible set merge
//   5. rake comes out of the main pot first
//   6. best opened hand wins; a single eligible seat takes its pot; nobody opened → equal split;
//      ties split; odd chips one each clockwise from the first seat left of the button
//   7. Σ payout + rake == Σ committed
//
// Amounts are BigInt; seats and masks are numbers; scores are LibHandEval scores (numbers).

export const MAX_SEATS = 9;

/** Thrown where LibPots reverts: code is 'NoContenders' | 'BadSeats' | 'PotConservation'. */
export class PotsError extends Error {
  constructor(code) {
    super(code);
    this.name = 'PotsError';
    this.code = code;
  }
}

const bitOf = (mask, s) => (mask >>> s) & 1;

function popcount(x) {
  x &= 0xffff;
  x = x - ((x >>> 1) & 0x5555);
  x = (x & 0x3333) + ((x >>> 2) & 0x3333);
  x = (x + (x >>> 4)) & 0x0f0f;
  return (x + (x >>> 8)) & 0x1f;
}

function split(payout, amount, winners, button, n) {
  const w = BigInt(popcount(winners));
  const share = amount / w;
  let odd = amount % w;
  for (let k = 1; k <= n; k++) {
    const s = (button + k) % n;
    if (!bitOf(winners, s)) continue;
    let v = share;
    if (odd !== 0n) {
      v += 1n;
      odd -= 1n;
    }
    payout[s] += v;
  }
}

/** Hand-level conservation: Σ(stack + bond) after + rake + dust == Σ before (LibPots.checkConservation). */
export function checkConservation(before, afterSum, rake, dust) {
  if (BigInt(afterSum) + BigInt(rake) + BigInt(dust) !== BigInt(before)) throw new PotsError('PotConservation');
}

/**
 * Settles a hand (LibPots.settle).
 * input: { nSeats, button, contenders, opened, rakeBps, rakeCap, flopDealt, committed: BigInt[], score: number[] }
 * returns { payout: BigInt[9], rake, returned, pots: [{ amount, eligible, winners }] }
 */
export function settle(h) {
  const n = h.nSeats;
  const contendersMask = h.contenders;
  if (n < 2 || n > MAX_SEATS || h.button >= n || contendersMask >>> n !== 0) throw new PotsError('BadSeats');
  if (contendersMask === 0) throw new PotsError('NoContenders');
  const opened = h.opened ?? 0;
  const rakeBps = BigInt(h.rakeBps ?? 0);
  const rakeCap = BigInt(h.rakeCap ?? 0);
  const score = h.score ?? [];
  const payout = Array(MAX_SEATS).fill(0n);
  const c = Array(MAX_SEATS).fill(0n);
  let total = 0n;
  let top = 0n;
  let returned = 0n;
  for (let s = 0; s < n; s++) {
    const v = BigInt(h.committed[s] ?? 0n);
    c[s] = v;
    total += v;
    if (bitOf(contendersMask, s) && v > top) top = v;
  }

  // 1. Unwinnable chips.
  for (let s = 0; s < n; s++) {
    if (c[s] > top) {
      const back = c[s] - top;
      payout[s] = back;
      returned += back;
      c[s] = top;
    }
  }

  // 2. Uncalled wager.
  {
    let first = 0n;
    let second = 0n;
    let who = 0;
    for (let s = 0; s < n; s++) {
      const v = c[s];
      if (v > first) {
        second = first;
        first = v;
        who = s;
      } else if (v > second) {
        second = v;
      }
    }
    if (first > second) {
      const back = first - second;
      payout[who] += back;
      returned += back;
      c[who] = second;
    }
  }

  // 3. Rake.
  const pot = total - returned;
  let rake = 0n;
  if (h.flopDealt && rakeBps !== 0n) {
    const r = (pot * rakeBps) / 10000n;
    rake = r < rakeCap ? r : rakeCap;
  }

  // 4. Pots.
  const pots = [];
  let prev = 0n;
  for (;;) {
    let level = -1n;
    for (let s = 0; s < n; s++) {
      const v = c[s];
      if (v > prev && (level < 0n || v < level)) level = v;
    }
    if (level < 0n) break;
    let count = 0n;
    let eligible = 0;
    for (let s = 0; s < n; s++) {
      if (c[s] >= level) {
        count += 1n;
        if (bitOf(contendersMask, s)) eligible |= 1 << s;
      }
    }
    const amount = (level - prev) * count;
    if (pots.length !== 0 && pots[pots.length - 1].eligible === eligible) {
      pots[pots.length - 1].amount += amount;
    } else {
      pots.push({ amount, eligible, winners: 0 });
    }
    prev = level;
  }

  // 5. Rake from the main pot first.
  let owed = rake;
  for (let i = 0; i < pots.length && owed !== 0n; i++) {
    const take = owed < pots[i].amount ? owed : pots[i].amount;
    pots[i].amount -= take;
    owed -= take;
  }

  // 6. Award.
  for (const p of pots) {
    let winners = p.eligible;
    const shown = p.eligible & opened;
    if (shown !== 0 && popcount(p.eligible) > 1) {
      let best = 0;
      winners = 0;
      for (let s = 0; s < n; s++) {
        if (!bitOf(shown, s)) continue;
        const sc = score[s] ?? 0;
        if (winners === 0 || sc > best) {
          best = sc;
          winners = 1 << s;
        } else if (sc === best) {
          winners |= 1 << s;
        }
      }
    }
    p.winners = winners;
    split(payout, p.amount, winners, h.button, n);
  }

  // 7. Conservation.
  let out = rake;
  for (let s = 0; s < n; s++) out += payout[s];
  if (out !== total) throw new PotsError('PotConservation');
  return { payout, rake, returned, pots };
}
