'use strict';
/* ===== The Arcade: SendArcade's nine games, played with Send Power (owner, 2026-11-29) =====
 * "Fork the SendArcade code and make it the Arcade tab … Make it so that people can only gamble with their Send Power for right
 * now." The games and their odds are SendArcade's own (its contracts/games/*.sol), ported here
 * rule for rule: the same 1% rake on every stake, the same payout tables, the same events the game screens read. What changes
 * is the stake and the dice:
 *   - the stake is Send Power, never a coin: a play takes it from the member's Send Power and its payout goes back there
 *     (server.js /api/arcade/play does both in one database transaction), so levels and leaderboards move with the games
 *     (the owner's choice, 2026-11-29). Send Power has no monetary value (terms §30) and nothing here touches a wallet.
 *   - the random value of each play is 32 bytes from this server's cryptographic generator (crypto.randomBytes), kept with the
 *     play. No drand round, no contract: there is no on-chain proof, and the page says so.
 * Amounts inside the games are in the games' own 18-decimal unit (1 Send Power = 10^18), as SendArcade's screens count; a
 * payout is rounded DOWN to whole Send Power when it is paid (payoutSP). Mines and Blackjack keep a round between plays; the
 * caller stores `state` and hands it back.
 * Every function is pure but rand(), so the tests run each game on chosen random values. */
const crypto = require('crypto');
const { keccak256, solidityPacked } = require('ethers');

const ONE = 10n ** 18n;
const BPS = 10000n;
const RAKE_BPS = 100n;   // 1% of every stake: the house edge, as SendArcade's testnet parameters (config/games.json rakeBps)

const big = (x) => BigInt(x);
const popcount = (x) => { let c = 0; x = BigInt(x); while (x) { x &= x - 1n; c++; } return c; };
const word = (rand) => BigInt(rand);
const k256 = (rand, i) => BigInt(keccak256(solidityPacked(['bytes32', 'uint256'], [rand, BigInt(i)])));

/* ---- the params a game takes: SendArcade's ABI types, sent by the page as { t: [types], v: [values] } ---- */
const TYPES = {
  coinflip: ['uint256'], dice: ['uint256', 'bool'], slots: [], plinko: ['uint256', 'uint256'], roulette: ['uint64[]', 'uint16[]'],
  keno: ['uint256'], rocket: ['uint256'], mines: ['uint256', 'uint256', 'uint256'], blackjack: ['uint256'],
};
const UINT = /^\d{1,78}$/;
function decode(key, raw) {
  const want = TYPES[key]; if (!want) return null;
  let j = raw;
  if (typeof raw === 'string') { if (raw === '' || raw === '0x') j = { t: [], v: [] }; else try { j = JSON.parse(raw); } catch { return null; } }
  if (!j || !Array.isArray(j.t) || !Array.isArray(j.v) || j.t.length !== want.length || j.v.length !== want.length) return null;
  const out = [];
  for (let i = 0; i < want.length; i++) {
    if (j.t[i] !== want[i]) return null;
    const v = j.v[i];
    if (want[i] === 'bool') { if (typeof v !== 'boolean') return null; out.push(v); }
    else if (want[i].endsWith('[]')) { if (!Array.isArray(v) || v.length > 64 || !v.every((x) => UINT.test(String(x)))) return null; out.push(v.map(big)); }
    else { if (!UINT.test(String(v))) return null; out.push(big(v)); }
  }
  return out;
}

/* ---- the games ----
   validate(stake, params, state) → true when the play may be made (stake in the games' unit, 0 for a step of a round);
   play(rand, net, params, state) → { payout, events, state } where net is the stake after the rake. */
const coinflip = {
  validate: (stake, [side]) => stake > 0n && side <= 1n,
  play: (rand, net, [side]) => ({ payout: (word(rand) & 1n) === side ? (net * 200n) / 100n : 0n, events: [] }),
};

const dice = {
  validate: (stake, [chance]) => stake > 0n && chance >= 100n && chance <= 9800n,
  play(rand, net, [chance, over]) {
    const roll = word(rand) % 10000n, won = over ? roll >= 10000n - chance : roll < chance;
    return { payout: won ? (net * 10000n) / chance : 0n, events: [{ event: 'DiceRolled', roll: String(roll), won }] };
  },
};

const SLOT_STRIP = 0x60253410523160543210n;   // 20 stops, 4 bits each (SlotsFacet.slotsSymbol)
const slotSym = (i) => Number((SLOT_STRIP >> (BigInt(i % 20) * 4n)) & 0xFn);
function slotsMultX100(stops) {
  const a = slotSym(stops[0]), b = slotSym(stops[1] + 7), c = slotSym(stops[2] + 13);
  const ROCKET = 4, CHERRY = 0;
  let pts = 0;
  if (a === b && b === c) pts = { 4: 1000, 6: 250, 2: 100, 5: 60, 3: 40, 1: 30 }[a] || 25;
  else {
    const rockets = [a, b, c].filter((s) => s === ROCKET).length;
    if (rockets === 2) pts = 10; else if (a === CHERRY && b === CHERRY) pts = 5; else if (a === CHERRY) pts = 2;
  }
  return BigInt(Math.floor((pts * 100) / 3));
}
const slots = {
  validate: (stake) => stake > 0n,
  play(rand, net) {
    const r = word(rand), low = (1n << 64n) - 1n;
    const stops = [0n, 64n, 128n].map((sh) => Number(((r >> sh) & low) % 20n));   // uint64(r >> sh) % 20, three reels
    const m = slotsMultX100(stops);
    return { payout: (net * m) / 100n, events: [{ event: 'SlotsSpun', stops: stops.map(String), multX100: String(m) }] };
  },
};

const mirror = (half) => half.concat(half.slice(0, -1).reverse());
const PLINKO = {
  8: [mirror([212, 160, 121, 93, 72]), mirror([843, 383, 166, 63, 15]), mirror([2042, 562, 149, 33, 1])],
  12: [mirror([345, 259, 194, 147, 111, 85, 66]), mirror([2574, 1206, 559, 254, 110, 42, 10]), mirror([11236, 3136, 873, 240, 63, 14, 0])],
  16: [mirror([576, 429, 320, 240, 180, 136, 103, 79, 61]), mirror([8100, 3819, 1797, 842, 390, 177, 77, 29, 7]), mirror([64751, 18092, 5053, 1410, 392, 108, 28, 6, 0])],
};
const plinko = {
  validate: (stake, [rows, risk]) => stake > 0n && [8n, 12n, 16n].includes(rows) && risk <= 2n,
  play(rand, net, [rows, risk]) {
    const path = word(rand) & ((1n << rows) - 1n), bucket = popcount(path), m = BigInt(PLINKO[Number(rows)][Number(risk)][bucket]);
    return { payout: (net * m) / 100n, events: [{ event: 'PlinkoDropped', path: String(path), bucket: String(bucket), multX100: String(m) }] };
  },
};

const ALL37 = (1n << 37n) - 1n;
function rouletteOk([masks, shares]) {
  if (!masks.length || masks.length > 10 || masks.length !== shares.length) return false;
  let total = 0n;
  for (let i = 0; i < masks.length; i++) {
    const m = masks[i];
    if (m === 0n || (m & ~ALL37) !== 0n || shares[i] === 0n || shares[i] > 10000n) return false;
    if (![1, 2, 3, 4, 6, 12, 18].includes(popcount(m))) return false;
    total += shares[i];
  }
  return total === 10000n;
}
const roulette = {
  validate: (stake, p) => stake > 0n && rouletteOk(p),
  play(rand, net, [masks, shares]) {
    const num = word(rand) % 37n;
    let payout = 0n;
    for (let i = 0; i < masks.length; i++) if ((masks[i] >> num) & 1n) payout += (net * shares[i] * 36n) / (10000n * BigInt(popcount(masks[i])));
    return { payout, events: [{ event: 'RouletteSpun', number: String(num) }] };
  },
};

const KENO = [null, [0, 396], [0, 193, 425], [0, 0, 606, 1333], [0, 0, 289, 809, 2266], [0, 0, 169, 475, 1330, 3726], [0, 0, 0, 470, 1318, 3692, 10338],
  [0, 0, 0, 276, 773, 2165, 6064, 16980], [0, 0, 0, 0, 808, 2263, 6338, 17746, 49690], [0, 0, 0, 0, 473, 1325, 3711, 10392, 29100, 81480],
  [0, 0, 0, 0, 297, 832, 2330, 6525, 18270, 51157, 143242]];
const kenoMult = (picks, hits) => BigInt((KENO[picks] && KENO[picks][hits]) || 0);
function kenoDraw(rand) {   // KenoFacet.kenoDraw: a partial Fisher-Yates over 0..39 with r = keccak256(r, i)
  const deck = Array.from({ length: 40 }, (_, i) => i);
  let r = rand, mask = 0n;
  for (let i = 0; i < 10; i++) {
    r = keccak256(solidityPacked(['bytes32', 'uint256'], [r, BigInt(i)]));
    const j = i + Number(BigInt(r) % BigInt(40 - i));
    [deck[i], deck[j]] = [deck[j], deck[i]];
    mask |= 1n << BigInt(deck[i]);
  }
  return mask;
}
const keno = {
  validate: (stake, [picks]) => stake > 0n && picks > 0n && (picks >> 40n) === 0n && popcount(picks) <= 10,
  play(rand, net, [picks]) {
    const drawn = kenoDraw(rand), hits = popcount(picks & drawn), m = kenoMult(popcount(picks), hits);
    return { payout: (net * m) / 100n, events: [{ event: 'KenoDrawn', drawnMask: String(drawn), hits: String(hits), multX100: String(m) }] };
  },
};

const E52 = 1n << 52n;
const rocketCrashX100 = (rand) => (100n * E52) / (E52 - (word(rand) >> 204n) + 1n);
const rocket = {
  validate: (stake, [target]) => stake > 0n && target >= 101n && target <= 10000n,
  play(rand, net, [target]) {
    const crash = rocketCrashX100(rand), won = crash >= target;
    return { payout: won ? (net * target) / 100n : 0n, events: [{ event: 'RocketResult', crashX100: String(crash), targetX100: String(target), won }] };
  },
};

/* Mines: a 5×5 board, `mines` of 25 tiles hide a mine. No layout exists: each reveal hits a mine with chance mines/unrevealed
   (MinesFacet). Multiplier after k safe reveals = prod (25-i)/(25-m-i), rounded down each step, capped at 1000×. */
const TILES = 25n, MAX_MULT = 1000n * ONE;
function minesMult(m, k) {
  let mult = ONE;
  for (let i = 0n; i < k; i++) { mult = (mult * (TILES - i)) / (TILES - m - i); if (mult >= MAX_MULT) return MAX_MULT; }
  return mult;
}
const minesStep = (o) => ({ event: 'MinesStep', tile: String(o.tile), mine: o.mine, revealed: String(o.revealed), multE18: String(o.mult), payout: String(o.payout) });
const mines = {
  validate(stake, [action, m, tile], st) {
    const r = st && st.active ? st : null;
    if (action === 0n) return stake > 0n && m > 0n && m < TILES && tile < TILES;   // a round still open is settled first (server.js)
    if (stake !== 0n || !r) return false;
    if (action === 1n) return tile < TILES && !((big(r.mask) >> tile) & 1n);
    return action === 2n;
  },
  play(rand, net, [action, m, tile], st) {
    let r = action === 0n ? { net: String(net), mines: String(m), revealed: '0', mask: '0', active: true } : Object.assign({}, st);
    if (action === 2n) return mines.cashout(r, 2n ** 256n - 1n);
    const left = TILES - big(r.revealed);
    if (word(rand) % left < big(r.mines)) {
      r.active = false;
      return { payout: 0n, state: r, events: [minesStep({ tile, mine: true, revealed: r.revealed, mult: 0n, payout: 0n })] };
    }
    r.mask = String(big(r.mask) | (1n << tile)); r.revealed = String(big(r.revealed) + 1n);
    if (big(r.revealed) === TILES - big(r.mines)) return mines.cashout(r, tile);   // every safe tile found
    return { payout: 0n, state: r, events: [minesStep({ tile, mine: false, revealed: r.revealed, mult: minesMult(big(r.mines), big(r.revealed)), payout: 0n })] };
  },
  cashout(r, tile) {
    const mult = minesMult(big(r.mines), big(r.revealed)), payout = (big(r.net) * mult) / ONE;
    return { payout, state: Object.assign({}, r, { active: false }), events: [minesStep({ tile, mine: false, revealed: r.revealed, mult, payout })] };
  },
  settleOpen: (st) => mines.cashout(st, 2n ** 256n - 1n),   // a new round over an open one: the open one is cashed out where it stands
};

/* Blackjack: one hand, an infinite deck, no hole card (the dealer's second card is drawn when you stand), 3:2 blackjack, dealer
   stands on all 17s, double on the first two cards (BlackjackFacet). Cards are keccak256(rand, i) % 13 + 1. */
const bjVal = (c) => (c > 10 ? 10 : c);
const bjBest = (hard, aces) => (aces > 0 && hard + 10 <= 21 ? hard + 10 : hard);
const bjCard = (rand, i) => Number(k256(rand, i) % 13n) + 1;
const bjCards = (pc, dc) => ({ event: 'BlackjackCards', playerCards: pc.map(String), dealerCards: dc.map(String) });
const bjResult = (p, d, payout) => ({ event: 'BlackjackResult', playerTotal: String(p), dealerTotal: String(d), payout: String(payout) });
function bjAdd(h, c) { h.hard += bjVal(c); if (c === 1) h.aces += 1; h.cards += 1; }
function bjDealer(h, rand, from, events) {
  let dHard = bjVal(h.up), dAces = h.up === 1 ? 1 : 0, i = from;
  const dc = [h.up];
  while (bjBest(dHard, dAces) < 17) { const c = bjCard(rand, i++); dHard += bjVal(c); if (c === 1) dAces += 1; dc.push(c); }
  events.push(bjCards([], dc));
  const p = bjBest(h.hard, h.aces), d = bjBest(dHard, dAces), net = big(h.net);
  const payout = dc.length === 2 && d === 21 ? 0n : d > 21 || p > d ? net * 2n : p === d ? net : 0n;
  events.push(bjResult(p, d, payout));
  return { payout, state: Object.assign({}, h, { active: false }), events };
}
const blackjack = {
  validate(stake, [action], st) {
    const h = st && st.active ? st : null;
    if (action === 0n) return stake > 0n;
    if (!h) return false;
    if (action === 1n || action === 2n) return stake === 0n;
    if (action === 3n) return h.cards === 2 && !h.doubled && stake > 0n && stake <= big(h.baseNet);   // up to the deal's net stake, as the contract
    return false;
  },
  play(rand, net, [action], st) {
    const events = [];
    if (action === 0n) {
      const c0 = bjCard(rand, 0), c1 = bjCard(rand, 1), up = bjCard(rand, 2);
      const h = { baseNet: String(net), net: String(net), hard: 0, aces: 0, cards: 0, doubled: false, up, active: true };
      bjAdd(h, c0); bjAdd(h, c1);
      events.push(bjCards([c0, c1], [up]));
      if (bjBest(h.hard, h.aces) === 21) {
        const hole = bjCard(rand, 3), dealerBj = bjBest(bjVal(up) + bjVal(hole), (up === 1 ? 1 : 0) + (hole === 1 ? 1 : 0)) === 21;
        const payout = dealerBj ? net : (net * 5n) / 2n;
        events.push(bjResult(21, dealerBj ? 21 : 0, payout));
        return { payout, state: Object.assign(h, { active: false }), events };
      }
      return { payout: 0n, state: h, events };
    }
    const h = Object.assign({}, st);
    if (action === 2n) return bjDealer(h, rand, 0, events);
    if (action === 3n) { h.doubled = true; h.net = String(big(h.net) + net); }
    const c = bjCard(rand, 0); bjAdd(h, c); events.push(bjCards([c], []));
    const t = bjBest(h.hard, h.aces);
    if (t > 21) { events.push(bjResult(t, 0, 0n)); return { payout: 0n, state: Object.assign(h, { active: false }), events }; }
    if (t === 21 || action === 3n) return bjDealer(h, rand, 1, events);
    return { payout: 0n, state: h, events };
  },
  settleOpen: (st, rand) => blackjack.play(rand, 0n, [2n], st),   // a new hand over an open one: the open one stands
};

/* The registry the page shows (ids and names are SendArcade's config/games.json); maxMultX100 is each game's best case. */
const GAMES = [
  { id: 7, key: 'rocket', name: 'Rocket Ride', game: rocket, maxMultX100: 10000 },
  { id: 3, key: 'slots', name: 'Just Spin It', game: slots, maxMultX100: 33333 },
  { id: 2, key: 'dice', name: 'Dice', game: dice, maxMultX100: 10000 },
  { id: 8, key: 'mines', name: 'Mines', game: mines, maxMultX100: 100000, rounds: true },
  { id: 4, key: 'plinko', name: 'Plinko', game: plinko, maxMultX100: 64751 },
  { id: 9, key: 'blackjack', name: 'Blackjack', game: blackjack, maxMultX100: 400, rounds: true },
  { id: 5, key: 'roulette', name: 'Roulette', game: roulette, maxMultX100: 3600 },
  { id: 6, key: 'keno', name: 'Keno', game: keno, maxMultX100: 143242 },
  { id: 1, key: 'coinflip', name: 'Coinflip', game: coinflip, maxMultX100: 200 },
];
const BY_KEY = new Map(GAMES.map((g) => [g.key, g]));

const rand = () => '0x' + crypto.randomBytes(32).toString('hex');
// an event that names a payout (a Mines cash-out, a Blackjack result) names what was paid: whole Send Power, as the answer's own payout
const paidIn = (events, paidSP) => events.map((e) => (e.payout && e.payout !== '0' ? Object.assign({}, e, { payout: String(paidSP * ONE) }) : e));
const rake = (stake) => (stake * RAKE_BPS) / BPS;
const payoutSP = (wei) => (wei > 0n ? wei / ONE : 0n);   // paid in whole Send Power, rounded down

/* One play: { ok, error } or { ok, rand, stake, net, payout (games' unit, as paid), paidSP, events, state }.
   stakeSP is whole Send Power (a step of a Mines or Blackjack round stakes 0). */
function play(key, stakeSP, rawParams, state, r) {
  const g = BY_KEY.get(key); if (!g) return { ok: false, error: 'no such game' };
  const params = decode(key, rawParams); if (!params) return { ok: false, error: 'that play is not one this game takes' };
  const stake = BigInt(stakeSP) * ONE;
  if (!g.game.validate(stake, params, state)) return { ok: false, error: g.rounds && !(state && state.active) && params[0] !== 0n ? 'there is no round open to play — start one first' : 'that play is not one this game takes' };
  r = r || rand();
  const net = stake - rake(stake);
  const out = g.game.play(r, net, params, state);
  const paidSP = payoutSP(out.payout);
  return { ok: true, rand: r, stake, net, payout: paidSP * ONE, paidSP, events: paidIn(out.events, paidSP), state: out.state };
}
/* A round left open (a Mines board, a Blackjack hand) when a new one starts: settled as it stands, so nobody loses a stake to it */
function settleOpen(key, state, r) {
  const g = BY_KEY.get(key);
  if (!g || !g.rounds || !state || !state.active) return null;
  r = r || rand();
  const out = g.game.settleOpen(state, r), paidSP = payoutSP(out.payout);
  return { rand: r, paidSP, events: paidIn(out.events, paidSP), state: out.state };
}

module.exports = { ONE, RAKE_BPS, GAMES, TYPES, decode, play, settleOpen, rand, minesMult, slotsMultX100, kenoMult, rocketCrashX100, kenoDraw, bjCard, PLINKO };
