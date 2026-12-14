/* Sweep clusters, the trading gate and a locked-on tax (owner, 2026-12-13: "build the detection rules into SendRH").

   lib/devpatterns.js is pure, so it is tested exactly as it runs: hand-built flows of the shape bundleFold
   produces, with every expected figure worked out here rather than taken from the code under test.

   The shapes that must NOT trip it matter as much as the one that must. An exchange or a custodian is fed by
   many wallets too; what separates it from a sweep is that its feeders bought nowhere, or sold for themselves,
   or the group as a whole made money. Each of those is its own case below. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const require = createRequire(import.meta.url);
const DP = require(path.join(ROOT, 'lib', 'devpatterns.js'));
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);

const flow = (o = {}) => ({
  bought: 0n, cost: 0n, sold: 0n, proceeds: 0n, liquidity: 0n, sent: 0n, received: 0n, feeIn: 0n,
  sentTo: new Map(), buys: 0, sells: 0, firstBuy: null, ...o,
});
const A = (i) => '0x' + String(i).padStart(40, '0');
const COLLECTOR = A(999);

/* The measured $SEND shape, shrunk: N wallets each buy, forward 99% of it to one collector, never sell.
   The collector sells, and the group lands slightly DOWN on what it spent. */
function sweepFlows(n, { forwardPct = 99n, feederSells = 0, proceeds = 97n, collectorSells = 5 } = {}) {
  const flows = new Map();
  for (let i = 0; i < n; i++) {
    const bought = 1000n;
    flows.set(A(i), flow({ bought, cost: 10n, buys: 1, sells: feederSells, sold: feederSells ? 100n : 0n, sentTo: new Map([[COLLECTOR, (bought * forwardPct) / 100n]]) }));
  }
  flows.set(COLLECTOR, flow({ sells: collectorSells, sold: BigInt(n) * 900n, proceeds }));
  return { flows, routers: new Set(), fees: new Set() };
}

// 1. the real shape is found, and its numbers are right
{
  const fold = sweepFlows(10);
  const r = DP.sweepFind(fold, []);
  const c = r.clusters[0];
  check('a sweep of 10 feeders is found', r.clusters.length === 1 && c.feeders === 10, JSON.stringify(r.clusters.length));
  check('the collector is named', c && c.collector === COLLECTOR);
  check('cost is every feeder plus the collector (10 x 10)', c && c.cost === 100n, c && String(c.cost));
  check('net is proceeds minus cost, and negative (97 - 100)', c && c.net === -3n, c && String(c.net));
  check('the median forwarded share is read, not assumed (99%)', c && c.medianForwardedPct === 99, c && String(c.medianForwardedPct));
  check('every feeder is listed when there are few', c && c.listedAll === true && c.feederAddrs.length === 10);
  check('the buys are counted across the group', c && c.buys === 10, c && String(c.buys));
}

// 2. the four shapes that must not trip it
{
  const few = DP.sweepFind(sweepFlows(DP.LIMITS.MIN_FEEDERS - 1), []);
  check('fewer feeders than the floor is not a sweep', few.clusters.length === 0, JSON.stringify(few.clusters.length));

  const profitable = DP.sweepFind(sweepFlows(10, { proceeds: 150n }), []);
  check('a group that MADE money is trading, not a sweep', profitable.clusters.length === 0);

  const sellers = DP.sweepFind(sweepFlows(10, { feederSells: 2 }), []);
  check('feeders that sold for themselves are ordinary holders', sellers.clusters.length === 0);

  const kept = DP.sweepFind(sweepFlows(10, { forwardPct: 50n }), []);
  check('a feeder that kept half of it back is not forwarding everything', kept.clusters.length === 0);

  const quiet = DP.sweepFind(sweepFlows(10, { collectorSells: 0 }), []);
  check('a collector that never sells is a vault, not a sweep', quiet.clusters.length === 0);

  // fed by wallets that never bought from this pool: an airdrop being gathered up, not a sweep
  const airdrop = sweepFlows(10);
  for (const [a, f] of airdrop.flows) if (a !== COLLECTOR) { f.bought = 0n; f.cost = 0n; f.buys = 0; }
  check('feeders that were handed tokens, not bought them, are not a sweep', DP.sweepFind(airdrop, []).clusters.length === 0);

  // no quote side read at all: say nothing rather than guess
  const noQuote = sweepFlows(10);
  for (const [, f] of noQuote.flows) f.cost = 0n;
  check('with no cost read, it reports nothing rather than guessing', DP.sweepFind(noQuote, []).clusters.length === 0);
}

// 3. routers, fee wallets and non-wallets can neither collect nor feed
{
  const asRouter = sweepFlows(10); asRouter.routers = new Set([COLLECTOR]);
  check('a router is never a collector', DP.sweepFind(asRouter, []).clusters.length === 0);
  const asFee = sweepFlows(10); asFee.fees = new Set([COLLECTOR]);
  check('a fee wallet is never a collector', DP.sweepFind(asFee, []).clusters.length === 0);
  check('an address the server says is not a wallet is never a collector', DP.sweepFind(sweepFlows(10), [COLLECTOR]).clusters.length === 0);
}

// 4. the gate: who could trade before it opened
{
  const g = DP.gateCheck({
    gateBlock: 46057493,
    exempt: new Map([[A(1), 45962319], [A(2), 45962799]]),
    firstBuy: new Map([[A(1), 46057000], [A(2), 46057100], [A(3), 46060000]]),
  });
  check('wallets that bought before the gate are found', g.early.length === 2, JSON.stringify(g.early.map((e) => e.addr)));
  check('a wallet that bought after the gate is not early', !g.early.some((e) => e.addr === A(3)));
  check('being exempted is recorded with the block it happened at', g.early[0].exempted === true && g.early[0].exemptedAtBlock === 45962319);
  check('the count of exempted-and-early is right', g.exemptedEarly === 2, String(g.exemptedEarly));
  check('early wallets are ordered by when they got in', g.early[0].firstBuyBlock <= g.early[1].firstBuyBlock);
  check('no gate block means no claim', DP.gateCheck({ gateBlock: null, firstBuy: new Map() }) === null);
  // a wallet that bought early WITHOUT an exemption is still early, and still reported
  const g2 = DP.gateCheck({ gateBlock: 100, exempt: new Map(), firstBuy: new Map([[A(4), 50]]) });
  check('an early buyer with no exemption event is still reported, marked unexempted', g2.early.length === 1 && g2.early[0].exempted === false && g2.exemptedEarly === 0);
}

// 5. the tax, and the order it was locked in
{
  const locked = DP.taxOrder({ renouncedAtBlock: 200, recipientSetAtBlock: 150, recipient: '0xAbC' });
  check('recipient set BEFORE renouncing is locked on forever', locked.locked === true);
  check('the recipient is lowercased', locked.recipient === '0xabc');
  const open = DP.taxOrder({ renouncedAtBlock: 100, recipientSetAtBlock: 150 });
  check('recipient set AFTER the renounce is not locked by it', open.locked === false);
  check('same block counts as locked', DP.taxOrder({ renouncedAtBlock: 100, recipientSetAtBlock: 100 }).locked === true);
  check('a token that never renounced makes no claim', DP.taxOrder({ renouncedAtBlock: null, recipientSetAtBlock: 10 }) === null);
}

// 6. several clusters, ordered, and the cap
{
  const fold = sweepFlows(8, { proceeds: 78n });   // 8 feeders cost 80, so 78 lands it just DOWN
  const second = '0x' + 'b'.padStart(40, 'b');
  for (let i = 100; i < 120; i++) fold.flows.set(A(i), flow({ bought: 1000n, cost: 10n, buys: 1, sentTo: new Map([[second, 990n]]) }));
  fold.flows.set(second, flow({ sells: 3, sold: 10000n, proceeds: 195n }));
  const r = DP.sweepFind(fold, []);
  check('two separate sweeps are both found', r.clusters.length === 2, JSON.stringify(r.clusters.map((c) => c.feeders)));
  check('the bigger cluster is listed first', r.clusters[0].feeders === 20 && r.clusters[1].feeders === 8);
  check('the total feeder count adds up', r.feeders === 28, String(r.feeders));
}

/* ═══ 7. the contract's own admin events ═══
   The logs below are the REAL ones, as they came off Robinhood Chain on 2026-12-13: the same blocks, the same
   addresses, the same data words. Two tokens from the same launchpad, and each trips exactly one of the two
   rules — $SEND let three wallets through its trading gate and paid its tax into liquidity; $GWC let nobody
   through and pointed its tax at a wallet, then locked it there. Neither trips the other's rule, which is the
   point: a rule that fired on both would be measuring "launched by this factory", not conduct. */
{
  const { id } = await import('ethers');
  // the topics, recomputed from the signatures — a typo in a 32-byte constant is otherwise invisible and silently
  // turns a rule into "this token emits nothing, so it is clean"
  check('the gate topic is keccak("TradingEnabled()")', DP.ADMIN.GATE === id('TradingEnabled()'));
  check('the exemption topic is keccak("ExcludeFromTradingRestriction(address,bool)")', DP.ADMIN.EXEMPT === id('ExcludeFromTradingRestriction(address,bool)'));
  check('the ownership topic is keccak("OwnershipTransferred(address,address)")', DP.ADMIN.OWNER === id('OwnershipTransferred(address,address)'));
  check('the fee-address topic is keccak("WalletTaxAddressUpdated(uint8,address)")', DP.ADMIN.TAXADDR === id('WalletTaxAddressUpdated(uint8,address)'));
  check('one topic value per pass, so the node allows its widest window', DP.ADMIN_TOPIC_SETS.length === 4 && DP.ADMIN_TOPIC_SETS.every((t) => t.length === 1 && t[0].length === 1 * 66));

  const W = (hex) => '0x' + String(hex).replace(/^0x/, '').padStart(64, '0');
  const log = (block, topics, data = '0x', logIndex = 0) => ({ blockNumber: '0x' + block.toString(16), logIndex: '0x' + logIndex.toString(16), topics, data });
  const ex = (block, addr, on = 1, i = 0) => log(block, [DP.ADMIN.EXEMPT, W(addr)], W(on), i);
  const own = (block, from, to, i = 0) => log(block, [DP.ADMIN.OWNER, W(from), W(to)], '0x', i);
  const ZERO = '0x0000000000000000000000000000000000000000';

  // --- $SEND, token 0xa40a9c0e…, as read on 2026-12-13 ---
  const D1 = '0x99e192d330b37d8858d8a32cea7916faf3c22e12';       // the deployer
  const SELF = '0xa40a9c0e2e9bf7a3b9deb9ebed2b59e77d01e105';     // the token contract itself
  const W1 = '0x30c8e80cd30eeb919c9bdd569a564c3eda2adacd';
  const W2 = '0x3363a9b431ccabb87bd076c05880279cc717b033';
  const W3 = '0xf3daae7ff154cdbdeb27bd3530514eda004ddd0e';
  const sendLogs = [
    own(45961397, ZERO, '0x896cb15542a50e084cb01138211daa110b1fe8f2', 1),   // the factory takes ownership
    ex(45961397, D1, 1, 2), ex(45961397, SELF, 1, 3),
    own(45961397, '0x896cb15542a50e084cb01138211daa110b1fe8f2', D1, 4),     // ...and hands it to the deployer
    ex(45962319, W1), ex(45962799, W2), ex(45963208, W3),                   // three wallets, 95,000 blocks before the gate
    log(46057493, [DP.ADMIN.GATE]),                                         // trading opens for everybody
    own(46095213, D1, ZERO),                                                // and ownership is renounced
  ];
  const a = DP.adminRead(sendLogs);
  check('$SEND: the gate opened at the block it really opened at', a.gateBlock === 46057493, String(a.gateBlock));
  check('$SEND: all five exemptions are found, each with its own block', a.exempt.size === 5 && a.exempt.get(W1) === 45962319 && a.exempt.get(W3) === 45963208, JSON.stringify([...a.exempt]));
  check('$SEND: ownership ended at the zero address', a.renouncedAtBlock === 46095213 && a.renouncedTo === ZERO && a.owner === ZERO);
  check('$SEND: no fee address was ever set, so nothing is claimed about one (its tax went into liquidity)', a.recipient === null && a.recipientSetAtBlock === null && a.recipients.size === 0);
  check('$SEND: and so the locked-fee rule says nothing at all', DP.taxOrder({ renouncedAtBlock: a.renouncedAtBlock, recipientSetAtBlock: a.recipientSetAtBlock, recipient: a.recipient }) === null);

  /* The whole finding, end to end: of the five exempted addresses, the three that BOUGHT before the gate are the
     three that are named — and the deployer, exempted at launch alongside the contract itself, never bought and is
     not among them. The buy blocks are the real ones (46,056,067 / 46,056,369 / 46,056,581): 1,426 blocks, about
     two minutes, before the gate opened to everybody else. */
  const fold = { flows: new Map([
    [D1, flow({ bought: 0n })],                                             // held the mint, never bought
    [W1, flow({ bought: 1000n, buys: 1, firstBuy: 46056067 })],
    [W2, flow({ bought: 1000n, buys: 1, firstBuy: 46056369 })],
    [W3, flow({ bought: 1000n, buys: 1, firstBuy: 46056581 })],
    [A(7), flow({ bought: 1000n, buys: 1, firstBuy: 46060000 })],           // an ordinary buyer, after the gate
  ]), routers: new Set(), fees: new Set() };
  const g = DP.gateCheck({ gateBlock: a.gateBlock, exempt: a.exempt, firstBuy: DP.buyBlocks(fold, []) });
  check('$SEND: exactly the three whitelisted wallets bought before the gate', g.early.length === 3 && g.exemptedEarly === 3 && g.early.map((e) => e.addr).join() === [W1, W2, W3].join(), JSON.stringify(g.early.map((e) => e.addr)));
  check('$SEND: each is shown with the block it was exempted at, long before it bought', g.early.every((e) => e.exempted && e.exemptedAtBlock < e.firstBuyBlock && e.firstBuyBlock < g.gateBlock));
  check('$SEND: the deployer was exempted too, but never bought, so it is not accused of buying', !g.early.some((e) => e.addr === D1));

  // --- $GWC, token 0x61339f11…: the fee pointed at a wallet, then locked there ---
  const taxTo = (block, kind, addr, i = 0) => log(block, [DP.ADMIN.TAXADDR, W(kind)], W(addr), i);
  const FIRST = '0x43d3e3be6ef6d6535a762cf156ddde1162c19277', CD1F = '0xcd1fbaa653178a567d9d9562f56ad37ea74ee03c';
  const GWCDEP = '0xbbb4a20d7c3a841676ba57d8bcfe5af8dd513237';
  const gwcLogs = [
    taxTo(40712856, 1, FIRST, 1), ex(40712856, GWCDEP, 1, 2),
    own(40712856, '0x896cb15542a50e084cb01138211daa110b1fe8f2', GWCDEP, 3),
    log(40769594, [DP.ADMIN.GATE]),
    taxTo(40985260, 1, CD1F),                                               // the fee is moved to one wallet...
    own(40990430, GWCDEP, ZERO),                                           // ...and 5,170 blocks later nobody can move it again
  ];
  const b = DP.adminRead(gwcLogs);
  const t = DP.taxOrder({ renouncedAtBlock: b.renouncedAtBlock, recipientSetAtBlock: b.recipientSetAtBlock, recipient: b.recipient });
  check('$GWC: the fee address in force is the LAST one set, not the first', b.recipient === CD1F && b.recipientSetAtBlock === 40985260 && b.recipients.get('1').addr === CD1F);
  check('$GWC: set before the renounce, so it is locked on for good', t.locked === true && t.recipient === CD1F, JSON.stringify(t));
  check('$GWC: nobody bought before its gate, so it is not accused of that', DP.gateCheck({ gateBlock: b.gateBlock, exempt: b.exempt, firstBuy: new Map([[A(8), 40800000]]) }).exemptedEarly === 0);

  // --- the shapes that must NOT trip either rule ---
  check('logs that arrive out of order, or from several windows, give the same answer', (() => {
    const shuffled = DP.adminRead([...sendLogs].reverse());
    return shuffled.gateBlock === a.gateBlock && shuffled.renouncedAtBlock === a.renouncedAtBlock && shuffled.exempt.size === a.exempt.size;
  })());
  check('an exemption that was taken away again is not an exemption', (() => {
    const r = DP.adminRead([ex(10, W1, 1), ex(20, W1, 0), log(30, [DP.ADMIN.GATE])]);
    return r.exempt.size === 0;
  })());
  check('an exemption granted, withdrawn, then granted again keeps the block it came back at', DP.adminRead([ex(10, W1, 1), ex(20, W1, 0), ex(25, W1, 1)]).exempt.get(W1) === 25);
  check('ownership handed to a live address is not a renounce', DP.adminRead([own(10, ZERO, D1)]).renouncedAtBlock === null);
  check('ownership taken BACK after a renounce un-renounces it', DP.adminRead([own(10, D1, ZERO), own(20, ZERO, D1)]).renouncedAtBlock === null);
  check('ownership renounced to 0x…dEaD counts as renounced', DP.adminRead([own(10, D1, '0x000000000000000000000000000000000000dead')]).renouncedAtBlock === 10);
  check('a token that emits none of these events is accused of nothing', (() => {
    const r = DP.adminRead([]);
    return r.gateBlock === null && r.renouncedAtBlock === null && r.recipient === null && r.exempt.size === 0
      && DP.gateCheck({ gateBlock: r.gateBlock, exempt: r.exempt, firstBuy: new Map([[A(1), 5]]) }) === null
      && DP.taxOrder({ renouncedAtBlock: r.renouncedAtBlock, recipientSetAtBlock: r.recipientSetAtBlock }) === null;
  })());
  check('logs that are not these events, or have no block, are ignored rather than guessed at', DP.adminRead([{ topics: ['0x' + '1'.repeat(64)], data: '0x', blockNumber: '0x1' }, { topics: [DP.ADMIN.GATE], data: '0x' }]).gateBlock === null);
  check('a re-opened gate keeps the FIRST opening, which is when trading really started', DP.adminRead([log(10, [DP.ADMIN.GATE]), log(99, [DP.ADMIN.GATE])]).gateBlock === 10);

  // --- buyBlocks: whose first buy counts ---
  const plumbing = { flows: new Map([
    [A(1), flow({ bought: 500n, buys: 1, firstBuy: 10 })],
    [A(2), flow({ bought: 0n })],                                           // only ever received tokens
    [A(3), flow({ bought: 900n, buys: 9, firstBuy: 3 })],                   // a router: bought for everybody
    [A(4), flow({ bought: 100n, buys: 1, firstBuy: 4 })],                   // a fee wallet
    [A(5), flow({ bought: 100n, buys: 1, firstBuy: 5 })],                   // another pool of this token
  ]), routers: new Set([A(3)]), fees: new Set([A(4)]) };
  const bb = DP.buyBlocks(plumbing, [A(5)]);
  check('a router is never the earliest buyer of a token it merely carried buys for', !bb.has(A(3)));
  check('fee wallets and other pools are left out of the gate read too', !bb.has(A(4)) && !bb.has(A(5)));
  check('a wallet that was only ever SENT tokens has no first buy', !bb.has(A(2)));
  check('an ordinary buyer keeps the block it first bought in', bb.size === 1 && bb.get(A(1)) === 10);
}

let pass = 0;
for (const [n, ok, x] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !x ? '' : '  — ' + x)); if (ok) pass++; }
console.log(`${pass}/${results.length} passed`);
