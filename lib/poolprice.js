/* ===== A pool's price, now (owner, 2026-12-13: "add the quantum lean and live prices to token charts too") =====

   A token's chart draws its candles from the pool's own swaps (a v2 pair on Robinhood Chain, read by server.js spotPrice)
   or, for every other pool, from GeckoTerminal, whose candles are a minute or more behind. This file reads the price in
   between, in the same unit as the candles: one of the token, in the pool's other token.

   Robinhood Chain and Ethereum: from the pool itself, through the nodes this site already reads.
     v2   getReserves(): the other side's reserve over the token's
     v3   slot0(): the square root of the price, as the pool keeps it
     v4   the pool is an id inside one contract, the PoolManager; the same figure is read from its storage (extsload)
   What kind a pool is comes from what it answers, and which side the token is on from token0() and token1(). A v4 pool's
   two sides are Dexscreener's word, and its price is held against Dexscreener's once: a pool with code of its own (a hook)
   can trade at a price its storage does not say, and one that is far off is not read this way.
   Every other chain: Dexscreener's price for the pool. Dexscreener's answers are kept up to half a minute on their way here,
   so this price is that old at most, and is said to be.

   Every pool being watched on a chain is read in one request (Multicall3, as Market Data's own reads are): the reads asked for
   within GATHER of each other go together, so a hundred open charts ask the node about as often as two do. A node that
   refuses is left alone for REST.

   A read that failed is null with a reason, never the last price passed off as now. */
'use strict';

const { keccak256 } = require('ethers');

const SEL = { reserves: '0x0902f1ac', slot0: '0x3850c7bd', token0: '0x0dfe1681', token1: '0xd21220a7', decimals: '0x313ce567', extsload: '0x1e2eaeaf' };
const NATIVE = '0x' + '0'.repeat(40);
// where each chain's v4 pools live (Robinhood Chain's: lib/marketdata.js RH.poolManager, read from the chain on 2026-10-26)
const MANAGERS = { robinhood: '0x8366a39cc670b4001a1121b8f6a443a643e40951', ethereum: '0x000000000004444c5dc75cb358380d2e3de08a90' };
const EVERY = { robinhood: 2000, ethereum: 6000 };   // how often a chart asks, and how long an answer is kept (an Ethereum block is 12 s)
const DS_EVERY = 15000, DS_LAG = 30000;              // Dexscreener: asked this often; its answers are up to this old (its cache header, read 2026-12-13)
const NO_TTL = 60000;                                // a pool that cannot be read this way is asked about again after this long
const FAR_OFF = 1.5;                                 // a v4 pool whose own figure is this many times off Dexscreener's is not read from its storage
const GATHER = 500, GATHER_NEW = 40;                 // prices go out on the half second; the first look at a pool does not wait for it
const REST = 5000, PER_CALL = 100;                   // how long a node that refused is left alone; reads in one request
const MAX = 2000;

const lc = (a) => String(a || '').toLowerCase();
const word = (hex, i) => (typeof hex === 'string' && hex.length >= 2 + 64 * (i + 1) ? BigInt('0x' + hex.slice(2 + 64 * i, 2 + 64 * (i + 1))) : null);
const addrOf = (hex) => { const w = word(hex, 0); return w == null ? null : '0x' + w.toString(16).padStart(40, '0').slice(-40); };
// the storage slot of a v4 pool's first word: keccak256(id, 6), 6 being where the PoolManager keeps its pools
const v4Slot = (id) => keccak256('0x' + lc(id).slice(2) + '6'.padStart(64, '0'));
// token1 for one token0, in the two tokens' smallest units: from a square-root price, or from two reserves
const rawOfSqrt = (w) => { if (w == null) return null; const s = Number(w & ((1n << 160n) - 1n)) / 2 ** 96, p = s * s; return p > 0 && Number.isFinite(p) ? p : null; };
const rawOfReserves = (r0, r1) => (r0 > 0n && r1 > 0n ? Number(r1) / Number(r0) : null);
// the token's price in the pool's other token
function priceOf(raw, tokenIsZero, decT, decQ) {
  if (!(raw > 0) || decT == null || decQ == null) return null;
  const p = tokenIsZero ? raw * Math.pow(10, decT - decQ) : Math.pow(10, decT - decQ) / raw;
  return p > 0 && Number.isFinite(p) ? p : null;
}
// Dexscreener's price for a pool, the way round the token asked about needs it
function dsPrice(d, token, same) {
  const n = d ? Number(d.priceNative) : NaN; if (!(n > 0)) return null;
  if (d.baseToken && same(d.baseToken.address, token)) return n;
  if (d.quoteToken && same(d.quoteToken.address, token)) return 1 / n;
  return null;
}

/* deps: now; many(chain, [{ target, data }]) → [{ ok, data }] in order, or a throw when the node does not answer; ds(chain, pool) → Dexscreener's pair, at most DS_EVERY old, or null */
function createPoolPrice(deps) {
  const now = deps.now || (() => Date.now()), kinds = new Map(), cache = new Map(), flying = new Map();
  const lines = {};   // chain → { waiting: [{ target, data, ok, no }], timer, at, rest }
  /* one read, sent with whatever else is waiting: the answer, '0x' when the contract refuses (a fact), a throw when the node does not answer */
  function ask(chain, target, data, wait) {
    const L = lines[chain] || (lines[chain] = { waiting: [], timer: null, at: 0, rest: 0 });
    if (now() < L.rest) return Promise.reject(new Error('the node refused a read a moment ago'));
    return new Promise((ok, no) => {
      L.waiting.push({ target, data, ok, no });
      const t = Date.now(), at = wait ? t + GATHER - (t % GATHER) : t + GATHER_NEW;
      if (L.timer && L.at <= at) return;
      clearTimeout(L.timer); L.at = at; L.timer = setTimeout(() => flush(chain, L), at - t);
    });
  }
  async function flush(chain, L) {
    const all = L.waiting; L.waiting = []; L.timer = null;
    for (let i = 0; i < all.length; i += PER_CALL) {
      const part = all.slice(i, i + PER_CALL);
      try {
        const out = await deps.many(chain, part.map(({ target, data }) => ({ target, data }))); if (!Array.isArray(out) || out.length !== part.length) throw new Error('the node did not answer');
        part.forEach((w, j) => w.ok(out[j] && out[j].ok ? out[j].data : '0x'));
      } catch (e) { L.rest = now() + REST; for (const w of part) w.no(e); }
    }
  }
  const put = (m, k, v) => { if (m.size >= MAX && !m.has(k)) m.delete(m.keys().next().value); m.set(k, v); return v; };
  const same = (chain) => (a, b) => (chain === 'solana' ? String(a || '') === String(b || '') : lc(a) === lc(b));
  const viaDs = async (q) => {
    const d = await deps.ds(q.chain, q.pair), p = dsPrice(d, q.token, same(q.chain));
    return p ? { price: p, src: 'dexscreener', every: DS_EVERY, lag: DS_LAG } : { price: null, why: 'Dexscreener gave no price for this pool just now', every: DS_EVERY };
  };
  /* what the pool is, asked once: { kind: 'v2' | 'v3' | 'v4' | null, t0, t1, d0, d1, at }. null: it cannot be read here */
  async function kindOf(q) {
    const k = q.chain + ':' + lc(q.pair), hit = kinds.get(k);
    if (hit && (hit.kind || now() - hit.at < NO_TTL)) return hit;
    const read = (to, data) => ask(q.chain, to, data, false);
    const dec = async (t) => { if (t === NATIVE) return 18; const w = word(await read(t, SEL.decimals), 0); return w != null && w <= 36n ? Number(w) : null; };
    let v = { kind: null, at: now() };
    if (/^0x[0-9a-f]{64}$/.test(lc(q.pair))) {
      const d = MANAGERS[q.chain] ? await deps.ds(q.chain, q.pair) : null, a = d && d.baseToken && lc(d.baseToken.address), b = d && d.quoteToken && lc(d.quoteToken.address);
      if (a && b && a !== b) {
        const [t0, t1] = a < b ? [a, b] : [b, a], [d0, d1, w] = await Promise.all([dec(t0), dec(t1), read(MANAGERS[q.chain], SEL.extsload + v4Slot(q.pair).slice(2))]);
        const base = priceOf(rawOfSqrt(word(w, 0)), t0 === a, t0 === a ? d0 : d1, t0 === a ? d1 : d0), says = Number(d.priceNative);
        if (base && says > 0 && base / says < FAR_OFF && says / base < FAR_OFF) v = { kind: 'v4', t0, t1, d0, d1, at: now() };
      }
    } else {
      const [r, s, a, b] = await Promise.all([read(q.pair, SEL.reserves), read(q.pair, SEL.slot0), read(q.pair, SEL.token0), read(q.pair, SEL.token1)]);
      const isV2 = word(r, 2) != null && word(r, 0) > 0n, isV3 = word(s, 5) != null && word(s, 0) > 0n, t0 = addrOf(a), t1 = addrOf(b);
      if (isV2 !== isV3 && t0 && t1) { const [d0, d1] = await Promise.all([dec(t0), dec(t1)]); if (d0 != null && d1 != null) v = { kind: isV2 ? 'v2' : 'v3', t0, t1, d0, d1, at: now() }; }
    }
    return put(kinds, k, v);
  }
  async function viaChain(q) {
    const K = await kindOf(q), t = lc(q.token); if (!K.kind) return null;
    if (K.t0 !== t && K.t1 !== t) return { price: null, why: 'this token is not in this pool' };
    const r = K.kind === 'v4' ? await ask(q.chain, MANAGERS[q.chain], SEL.extsload + v4Slot(q.pair).slice(2), true) : await ask(q.chain, q.pair, K.kind === 'v2' ? SEL.reserves : SEL.slot0, true);
    const raw = K.kind === 'v2' ? (word(r, 1) == null ? null : rawOfReserves(word(r, 0), word(r, 1))) : rawOfSqrt(word(r, 0)), zero = K.t0 === t;
    const p = priceOf(raw, zero, zero ? K.d0 : K.d1, zero ? K.d1 : K.d0);
    return p ? { price: p, src: 'chain', every: EVERY[q.chain], lag: 0 } : { price: null, why: 'the pool holds no price just now', every: EVERY[q.chain] };
  }
  /* q: { chain, pair, token } → { price, src: 'chain' | 'dexscreener', every, lag, at } or { price: null, why, every, at } */
  async function live(q) {
    const k = q.chain + ':' + q.pair + ':' + q.token, hit = cache.get(k);
    if (hit && now() - hit.at < hit.every * 0.9) return hit;
    if (flying.has(k)) return flying.get(k);
    const p = (async () => {
      let v = null;
      if (EVERY[q.chain]) { try { v = await viaChain(q); } catch { v = { price: null, why: 'the chain is not answering reads just now', every: EVERY[q.chain] }; } }
      if (!v) { try { v = await viaDs(q); } catch { v = { price: null, why: 'Dexscreener is not answering just now', every: DS_EVERY }; } }
      return put(cache, k, Object.assign({ every: DS_EVERY }, v, { at: now() }));
    })().finally(() => flying.delete(k));
    flying.set(k, p);
    return p;
  }
  return { live, kindOf, _cache: cache, _kinds: kinds };
}

module.exports = { createPoolPrice, priceOf, rawOfSqrt, rawOfReserves, dsPrice, v4Slot, MANAGERS, NATIVE, SEL, EVERY, DS_EVERY, DS_LAG };
