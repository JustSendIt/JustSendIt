'use strict';
/* ===== Coins this site shows but sends nobody to buy ===================================================================
   Owner, 2026-12-13: "Remove every buy path. No swap button, no featured slot, nothing that generates a trade. … Keep it visible
   as read-only." — "Freeze GWC-derived badge credit at a block. Nobody who already earned Gold or Diamond loses it. Existing
   GWC holdings keep counting." — and "keep the holder send boost though, don't take anything away that GWC gave users, just lock
   that into their account and don't push people to buy more GWC."

   One list, read by everything that could lead to a trade. For a coin on it:
     · no swap is quoted or built (lib/swapkit.js), no swap button is drawn (public/swapkit.js) and no outside trading page is
       linked; its price, its own chart, its safety facts and the block explorer stay;
     · no new Send Call, community, squad gate or chart prediction is made on it, and its community takes no new members;
     · what a member's wallets held at the freeze block is locked into their account (server.js gwc_lock): it keeps counting for
       the boost, the Diamond Hands clock and the tracker slots whatever they do with the coins since, and nothing bought after
       it counts (lib/bought.js makes the coin's verdicts AT that block).
   public/swapkit.js, newpairs.js and tracker.js carry the same address; tests/viewonly.mjs holds them together. ======= */

const GWC = '0x61339f11384dde4b2dc3a33e75b4dc23cc620f22';
/* The freeze: the first block of 3:45 PM EST on 2026-12-13, read from the chain (its hash is kept so the number can be checked
   against the block explorer). Buys in this block or before it count; nothing after does. */
const FREEZE = Object.freeze({ block: 137329285, at: Date.parse('2026-12-13T20:45:00Z'), hash: '0x3de8e0b9cbb3356b17fed5bcc09bc5c20e271190738873a726fbd43c9c2ca157' });
const VIEW_ONLY = Object.freeze({ [GWC]: Object.freeze({ chain: 'robinhood', symbol: 'GWC', freeze: FREEZE }) });

const coin = (token) => { const k = String(token || '').toLowerCase(); return Object.prototype.hasOwnProperty.call(VIEW_ONLY, k) ? VIEW_ONLY[k] : null; };
const isViewOnly = (chain, token) => { const c = coin(token); return !!c && (chain || 'robinhood') === c.chain; };
const freezeOf = (token) => { const c = coin(token); return c ? c.freeze : null; };

const NOSWAP_SAY = 'View only. SendRH has no swap and no buy link for $GWC.';
const NOCALL_SAY = '$GWC is view only on SendRH, so it takes no new Send Calls.';
const NOGATE_SAY = '$GWC is view only on SendRH, so a new squad cannot be gated on it.';
const CLOSED_SAY = 'The $GWC community is closed to new members. $GWC is view only on SendRH.';
const SUNSET_SAY = 'We’re sunsetting $GWC on SendRH to focus on $SEND. Everything it gave you is locked into your account: Send Boost, Diamond Hands, tracker slots, OG badge. You can still look it up, view only.';
const NOLEAN_SAY = 'No prediction here: $GWC is view only on SendRH.';

/* What some wallets held of a coin at a block, from its kept Transfers (rows: { block, i, from, to, value }, any order, repeats
   allowed). Moves between the wallets themselves change nothing. */
function heldAt(rows, wallets, block) {
  const own = new Set(wallets.map((w) => String(w).toLowerCase())), seen = new Set(); let wei = 0n;
  for (const r of rows) {
    if (r.block > block) continue;
    const k = r.block + ':' + r.i; if (seen.has(k)) continue; seen.add(k);
    const f = own.has(r.from), t = own.has(r.to);
    if (t && !f) wei += r.value; else if (f && !t) wei -= r.value;
  }
  return wei > 0n ? wei : 0n;
}

/* A coin's whole trading history, one line per wallet per transaction (owner, 2026-12-13: "keep all history of the trading data and
   cross reference with all verified users of the site"). rows: the tape's Transfers; pool: the coin's pool; skip: addresses that are
   not people (the token itself, the router, the burn addresses); who(address) → a member or null; timeOf(block) → ms or null.
   A wallet that ends a transaction with more coins while the pool ends it with fewer bought; the reverse sold; anything else moved.
   → { trades (newest first), members: one line each, over the wallets who() names }. A block with no kept time has at: null. */
function tradeHistory(rows, { pool, skip = [], who = () => null, timeOf = () => null, freeze = null }) {
  const P = String(pool).toLowerCase(), out = new Set(skip.map((a) => String(a).toLowerCase()).concat(P)), txs = new Map();
  for (const r of rows) {
    let t = txs.get(r.tx); if (!t) txs.set(r.tx, t = { block: r.block, i: r.i, net: new Map() });
    t.net.set(r.from, (t.net.get(r.from) || 0n) - r.value); t.net.set(r.to, (t.net.get(r.to) || 0n) + r.value);
  }
  const trades = [], members = new Map();
  for (const [tx, t] of [...txs].sort((a, b) => a[1].block - b[1].block || a[1].i - b[1].i)) {
    const p = t.net.get(P) || 0n;
    for (const [wallet, d] of t.net) {
      if (d === 0n || out.has(wallet)) continue;
      const kind = d > 0n ? (p < 0n ? 'buy' : 'in') : (p > 0n ? 'sell' : 'out'), m = who(wallet), wei = d < 0n ? -d : d, at = timeOf(t.block);
      trades.push({ at, block: t.block, tx, wallet, kind, wei, member: m ? m.username : null });
      if (!m) continue;
      let x = members.get(m.id); if (!x) members.set(m.id, x = { id: m.id, username: m.username, wallets: new Set(), buys: 0, sells: 0, bought: 0n, sold: 0n, movedIn: 0n, movedOut: 0n, atFreeze: 0n, held: 0n, firstBuyAt: null, lastAt: null });
      x.wallets.add(wallet); x.held += d; if (freeze != null && t.block <= freeze) x.atFreeze += d;
      if (kind === 'buy') { x.buys++; x.bought += wei; if (x.firstBuyAt == null) x.firstBuyAt = at; } else if (kind === 'sell') { x.sells++; x.sold += wei; } else if (kind === 'in') x.movedIn += wei; else x.movedOut += wei;
      if (at != null) x.lastAt = at;
    }
  }
  return { trades: trades.reverse(), members: [...members.values()].map((x) => Object.assign(x, { wallets: x.wallets.size })) };
}

module.exports = { VIEW_ONLY, FREEZE, isViewOnly, freezeOf, heldAt, tradeHistory, NOSWAP_SAY, NOCALL_SAY, NOGATE_SAY, CLOSED_SAY, NOLEAN_SAY, SUNSET_SAY };
