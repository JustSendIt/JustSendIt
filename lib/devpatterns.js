'use strict';
/* ===== Sweep clusters: many wallets that buy, forward everything to one, and never sell =================
   Owner, 2026-12-13, after a forensic read of two tokens they had funded the development of: "take his
   strategies and track them so we can make money in the future with them some how" — then "build the
   detection rules into SendRH".

   What this catches is NOT a bundle. lib/bundles.js looks for a buy and a transfer in the SAME block, which
   is how a launch sprays supply across wallets in one go. This looks for the opposite shape, spread over
   weeks: a wallet buys from the pool through a router like anybody else, and some time later — in its own
   separate transaction — forwards the whole balance to one collecting wallet, which is the only address
   that ever sells. Each individual wallet looks like an ordinary buyer who transferred out. Only the shape
   of the group gives it away.

   Measured on $SEND (Robinhood Chain, read to block 137,288,980 on 2026-12-13): 801 wallets were fed by one
   254-byte router; 796 of them forwarded their entire balance into a single wallet in separate non-swap
   transactions, each passing on 99% of exactly what it had received — the missing 1% being the token's own
   transfer tax. All 796 ended at zero and not one ever sold for itself. The group made 850 buys and 76
   sells and finished 0.197 WETH DOWN.

   That last number is the rule's backbone. Trading seeks profit; volume and holder-count generation does
   not. A cluster that buys heavily, sells only through one mouth, and reliably lands flat or slightly
   negative is not trading badly — it is paying the spread and the tax on purpose, to buy the appearance of
   demand. So the test is never "did wallets send to the same place" (an exchange, a custodian and a
   payroll all do that). It is all five of these together:

     · the feeders BOUGHT from this pool, rather than merely being handed tokens;
     · each forwarded nearly everything it bought to the one collector;
     · not one of them ever sold for itself;
     · the collector does sell;
     · and the whole group's realised result is flat or negative despite all that buying.

   Pure, like lib/bundles.js: it reads the `flows` map that bundleFold already builds, so it needs no chain
   read of its own and is tested exactly as it runs (tests/devpatterns.mjs). */

const CF = require('./contractfacts.js');   // the dead addresses a renounce sends ownership to

const LIMITS = {
  MIN_FEEDERS: 6,        // wallets that must show the shape before a group is called a sweep. $SEND's had 796; six is
                         // low enough to catch a small operation and far above the two or three a person's own wallets make
  FORWARD_MIN_PCT: 85n,  // a feeder forwarded at least this share of what it bought. $SEND's median was 99% (a 1% transfer
                         // tax); 85 leaves room for a token taking more, and still excludes someone who kept most of it
  FLAT_PCT: 3n,          // the group's net may be at most this share of what it spent. Above it the group made money and is
                         // trading, not generating volume
  MAX_CLUSTERS: 12,      // clusters reported for one token
  MAX_FEEDERS_LISTED: 400, // feeder addresses listed per cluster (the count is always exact)
};

const lc = (a) => String(a || '').toLowerCase();
const pct = (part, whole) => (whole > 0n ? Number((part * 10000n) / whole) / 100 : null);

/* One candidate collector's group. `flows` is bundleFold's map; `skip` is every address that is not a
   wallet of this token (the pool, the token itself, routers, fee wallets, the dead address). */
function sweepOf(collector, flows, skip) {
  const col = flows.get(collector);
  if (!col || skip(collector)) return null;
  if (!(col.sells > 0)) return null;                       // the collector must be the group's mouth

  const feeders = [];
  for (const [addr, f] of flows) {
    if (addr === collector || skip(addr)) continue;
    const sentHere = f.sentTo && f.sentTo.get ? (f.sentTo.get(collector) || 0n) : 0n;
    if (sentHere <= 0n) continue;
    if (!(f.bought > 0n)) continue;                        // handed tokens, not bought: an airdrop, not this shape
    if (f.sells > 0) continue;                             // it sold for itself: an ordinary holder who also sent some on
    if (sentHere * 100n < f.bought * LIMITS.FORWARD_MIN_PCT) continue;   // kept a real share back
    feeders.push({ addr, bought: f.bought, cost: f.cost, forwarded: sentHere, buys: f.buys, forwardedPct: pct(sentHere, f.bought) });
  }
  if (feeders.length < LIMITS.MIN_FEEDERS) return null;

  let cost = col.cost, proceeds = col.proceeds, bought = col.bought, buys = col.buys;
  for (const f of feeders) { cost += f.cost; bought += f.bought; buys += f.buys; }
  if (!(cost > 0n)) return null;                           // the quote side never read: say nothing rather than guess
  const net = proceeds - cost;
  if (net * 100n > cost * LIMITS.FLAT_PCT) return null;    // the group made money: trading, not generating volume

  feeders.sort((a, b) => (b.bought > a.bought ? 1 : b.bought < a.bought ? -1 : 0));
  const ratios = feeders.map((f) => f.forwardedPct).filter((x) => x != null).sort((a, b) => a - b);
  return {
    collector,
    feeders: feeders.length,
    feederAddrs: feeders.slice(0, LIMITS.MAX_FEEDERS_LISTED).map((f) => f.addr),
    bought, cost, proceeds, net,
    buys, sells: col.sells,
    netPctOfCost: pct(net < 0n ? -net : net, cost) * (net < 0n ? -1 : 1),
    medianForwardedPct: ratios.length ? ratios[ratios.length >> 1] : null,
    listedAll: feeders.length <= LIMITS.MAX_FEEDERS_LISTED,
  };
}

/* Every sweep cluster in one token. `fold` is bundleFold's return; `notWallets` is what the server found to
   be something other than a holder (another pool of this token), which can neither collect nor feed. */
function sweepFind(fold, notWallets) {
  if (!fold || !fold.flows) return { clusters: [], feeders: 0 };
  const not = new Set([...(notWallets || [])].map(lc));
  const skip = (a) => not.has(a) || (fold.routers && fold.routers.has(a)) || (fold.fees && fold.fees.has(a));
  const seen = new Set();
  const clusters = [];
  // only an address somebody sent to can collect, so the candidates are the destinations in the flows
  for (const [, f] of fold.flows) {
    if (!f.sentTo || !f.sentTo.size) continue;
    for (const [to] of f.sentTo) {
      if (seen.has(to)) continue;
      seen.add(to);
      const c = sweepOf(to, fold.flows, skip);
      if (c) clusters.push(c);
    }
  }
  clusters.sort((a, b) => b.feeders - a.feeders);
  const kept = clusters.slice(0, LIMITS.MAX_CLUSTERS);
  return { clusters: kept, feeders: kept.reduce((s, c) => s + c.feeders, 0), more: Math.max(0, clusters.length - kept.length) };
}

/* ===== The contract's own admin events ==================================================================
   gateCheck and taxOrder answer questions a transfer log cannot: who was allowed to trade before everybody
   else, and whether a fee was pointed at a wallet and then locked there. Both are read from the token's OWN
   events — each one its own fact, with its own block — never inferred from timing.

   These four signatures are the ones the launchpad behind $SEND and $GWC emits (both were deployed by the
   same factory, 0x896cb155…, which is the first owner in each token's OwnershipTransferred). Every topic
   here was confirmed against the chain on 2026-12-13 and then checked against the public signature database,
   not guessed:

     · TradingEnabled()                                — the gate opens, once, for everybody
     · ExcludeFromTradingRestriction(address,bool)     — this address may trade before it does
     · OwnershipTransferred(address,address)           — OpenZeppelin's, which nearly every token has
     · WalletTaxAddressUpdated(uint8,address)          — the fee is paid to this address from now on

   A token that emits none of them is not accused of anything: adminRead returns nulls, gateCheck and
   taxOrder return null, and no flag is raised. Saying nothing is the correct answer for a template this
   does not recognise — the alternative is inventing a verdict out of a missing event. */
const ADMIN = {
  GATE:    '0x799663458a5ef2936f7fa0c99b3336c69c25890f82974f04e811e5bb359186c7',   // TradingEnabled()
  EXEMPT:  '0x38d2732664f4152f6b6754aa1afeaec7fa6618671b172e5430139b51dba2d1d6',   // ExcludeFromTradingRestriction(address indexed, bool)
  OWNER:   '0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0',   // OwnershipTransferred(address indexed, address indexed)
  TAXADDR: '0xf8e79c3705e6b93e151f4c2166fe019e81a78204037fb9913b261eeb877218d9',   // WalletTaxAddressUpdated(uint8 indexed, address)
};
// one topic per pass: this node caps a query that sends several values in one topic position at 100,000 blocks
const ADMIN_TOPIC_SETS = [[ADMIN.GATE], [ADMIN.EXEMPT], [ADMIN.OWNER], [ADMIN.TAXADDR]];

const blockOf = (l) => (typeof l.blockNumber === 'number' ? l.blockNumber : parseInt(l.blockNumber, 16));
const topicAddrOf = (t) => (typeof t === 'string' && t.length >= 42 ? lc('0x' + t.slice(-40)) : null);
const word = (d, i) => { const h = String(d || '0x').slice(2); const w = h.slice(64 * i, 64 * (i + 1)); return w.length === 64 ? w : null; };
const dataNum = (d, i) => { const w = word(d, i); return w == null ? null : BigInt('0x' + w); };
const dataAddr = (d, i) => { const w = word(d, i); return w == null ? null : lc('0x' + w.slice(24)); };   // the last 20 bytes of the word

/* The four event kinds, read in block order into the few facts the rules need. Logs may arrive in any order
   and from any number of windows, so everything here is decided by block, never by position in the array. */
function adminRead(logs) {
  const out = { gateBlock: null, exempt: new Map(), renouncedAtBlock: null, renouncedTo: null, owner: null,
    recipient: null, recipientSetAtBlock: null, recipients: new Map(), events: 0 };
  if (!Array.isArray(logs)) return out;
  const ordered = logs.filter((l) => l && l.topics && l.topics.length).slice()
    .sort((a, b) => (blockOf(a) - blockOf(b)) || (parseInt(a.logIndex || '0x0', 16) - parseInt(b.logIndex || '0x0', 16)));
  const exemptNow = new Map();   // address -> { on, since } as the events stand at this point in the history
  for (const l of ordered) {
    const t0 = lc(l.topics[0]), b = blockOf(l);
    if (!Number.isFinite(b)) continue;
    out.events++;
    if (t0 === ADMIN.GATE) { if (out.gateBlock == null) out.gateBlock = b; }           // the gate opens once; a later one is a re-open
    else if (t0 === ADMIN.EXEMPT) {
      const a = topicAddrOf(l.topics[1]); if (!a) continue;
      const on = (dataNum(l.data, 0) || 0n) !== 0n;
      // an exemption taken away again is NOT an exemption: keep the block it was first turned on, drop it when turned off
      if (!on) exemptNow.delete(a);
      else if (!exemptNow.has(a)) exemptNow.set(a, b);
    } else if (t0 === ADMIN.OWNER) {
      const to = topicAddrOf(l.topics[2]); if (!to) continue;
      out.owner = to;
      // a renounce is ownership handed to a DEAD address. Handing it to a new person is not one, and it un-renounces
      // nothing that came before: the latest transfer is what stands, so the answer is recomputed, not accumulated.
      if (CF.isDead(to)) { out.renouncedAtBlock = b; out.renouncedTo = to; }
      else { out.renouncedAtBlock = null; out.renouncedTo = null; }
    } else if (t0 === ADMIN.TAXADDR) {
      const kind = /^0x[0-9a-fA-F]{64}$/.test(String(l.topics[1] || '')) ? BigInt(l.topics[1]).toString() : '0';   // the indexed fee bucket
      const a = dataAddr(l.data, 0); if (!a) continue;
      out.recipients.set(kind, { addr: a, block: b });
      out.recipient = a; out.recipientSetAtBlock = b;                                  // the last one set is the one in force
    }
  }
  out.exempt = exemptNow;
  return out;
}

/* Each wallet's first buy from this pool, from the flows bundleFold already built — routers, fee wallets and
   other pools left out, because a router "buys" on everybody's behalf and would read as the earliest buyer of
   every token ever launched. */
function buyBlocks(fold, notWallets) {
  const m = new Map();
  if (!fold || !fold.flows) return m;
  const not = new Set([...(notWallets || [])].map(lc));
  const skip = (a) => not.has(a) || (fold.routers && fold.routers.has(a)) || (fold.fees && fold.fees.has(a));
  for (const [addr, f] of fold.flows) if (f.firstBuy != null && !skip(addr)) m.set(addr, f.firstBuy);
  return m;
}

/* ===== Who could trade before the gate opened ==========================================================
   A fee-token template can hold trading shut until the owner opens it, and exempt chosen addresses from
   that gate first. Measured on $SEND: three wallets were exempted at 18:59 and 19:00 on 2026-08-25, bought
   at 21:36 and 21:37, and the gate opened at 21:39 — and those three wallets account for 89% of all
   dev-side trading profit in that token.

   This is stronger evidence than a block-0 read, because it does not infer anything from timing: the
   exemption is its own event, and so is the gate. `exempt` is address -> the block it was exempted at,
   `firstBuy` is address -> the first block it bought in, `gateBlock` is the block trading opened. */
function gateCheck({ gateBlock, exempt, firstBuy }) {
  if (gateBlock == null || !firstBuy) return null;
  const ex = exempt instanceof Map ? exempt : new Map(Object.entries(exempt || {}));
  const early = [];
  for (const [addr, block] of (firstBuy instanceof Map ? firstBuy : new Map(Object.entries(firstBuy)))) {
    if (block == null || block >= gateBlock) continue;
    const at = ex.has(lc(addr)) ? ex.get(lc(addr)) : null;
    early.push({ addr: lc(addr), firstBuyBlock: block, exemptedAtBlock: at, exempted: at != null });
  }
  early.sort((a, b) => a.firstBuyBlock - b.firstBuyBlock);
  return { gateBlock, early, exemptedEarly: early.filter((e) => e.exempted).length };
}

/* ===== A fee pointed at a wallet, then locked on ========================================================
   Order decides everything. A token that sets its tax recipient and THEN renounces ownership has made that
   recipient permanent: nobody can change it afterwards, the person who set it included. Measured on $GWC:
   the recipient was moved to one wallet and ownership was renounced on the same day, in that order, so 5%
   of every trade has been paid to that wallet ever since and always will be.

   Renouncing is usually read as reassurance. Where a fee is paid out to a wallet, it is the opposite. */
function taxOrder({ renouncedAtBlock, recipientSetAtBlock, recipient }) {
  if (renouncedAtBlock == null || recipientSetAtBlock == null) return null;
  const locked = recipientSetAtBlock <= renouncedAtBlock;
  return { locked, recipient: recipient ? lc(recipient) : null, renouncedAtBlock, recipientSetAtBlock };
}

module.exports = { sweepFind, sweepOf, gateCheck, taxOrder, adminRead, buyBlocks, ADMIN, ADMIN_TOPIC_SETS, LIMITS };
