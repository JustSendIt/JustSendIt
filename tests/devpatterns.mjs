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
  sentTo: new Map(), buys: 0, sells: 0, ...o,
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

let pass = 0;
for (const [n, ok, x] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !x ? '' : '  — ' + x)); if (ok) pass++; }
console.log(`${pass}/${results.length} passed`);
