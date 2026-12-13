/* ===== The pool average (owner, 2026-12-09: "have the prices of charts be an aggregate average of all platforms and all
   liquidity pools available so the price is always as accurate as possible and also allow people to see individually like it
   is now but as a secondary option all the platforms and pools its aggregating from") =====
   lib/poolavg.js on its own with made-up pools and candles: which pools count and why the others do not, how they are
   weighed, what the chart answer says, and that nothing is claimed when a list could not be read. Then the other-chain read
   of another pool's candles against answers this suite makes up, the alert's name for an averaged chart, the wiring, the
   page and the words. Nothing leaves the machine and nothing is written to the database. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ROOT, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const P = require(path.join(ROOT, 'lib', 'poolavg.js')), MC = require(path.join(ROOT, 'lib', 'multichain.js')), AL = require(path.join(ROOT, 'lib', 'taalerts.js'));
const SRC = readFileSync(SERVER_JS, 'utf8');
const LIB = (f) => readFileSync(path.join(ROOT, 'lib', f), 'utf8'), PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-9);
const hex = (c) => '0x' + c.repeat(40);
const A = hex('a'), B = hex('b'), C = hex('c'), D = hex('d'), E = hex('e'), F = hex('f'), W = hex('1'), U = hex('2'), TOK = hex('9');
const rows = () => [
  { pool: A, dex: 'v2', name: 'T / WETH', quoteAddr: W, quote: 'WETH', reserveUsd: 100000, createdAt: 1 },
  { pool: B.toUpperCase().replace('0X', '0x'), dex: 'v3', name: 'T / WETH 0.3%', quoteAddr: W.toUpperCase().replace('0X', '0x'), quote: 'WETH', reserveUsd: 300000, createdAt: 1 },
  { pool: C, dex: 'v3', name: 'T / USDC', quoteAddr: U, quote: 'USDC', reserveUsd: 900000 },
  { pool: D, dex: 'x', name: 'T / WETH dust', quoteAddr: W, quote: 'WETH', reserveUsd: 2000 },
  { pool: E, dex: 'y', name: 'T / WETH ?', quoteAddr: W, quote: 'WETH', reserveUsd: null },
];
const ids = (list) => list.map((p) => p.pool.toLowerCase().slice(0, 4)).join();

/* ---------- 1. which pools count ---------- */
{
  const s = P.pickPools(rows(), A, W);
  check('the opened pool always counts, and comes first', s.known === true && s.inIt[0].pool === A && s.inIt[0].own === true && s.inIt[0].reserveUsd === 100000);
  check('another pool with the same quote token counts (an address compares without case)', ids(s.inIt) === '0xaa,0xbb' && s.inIt[1].own === false && s.why === null, ids(s.inIt));
  const why = Object.fromEntries(s.out.map((p) => [p.pool.slice(0, 4), p.why]));
  check('a pool priced in another token is left out, and says which', why['0xcc'] === 'priced in USDC, not in this pool’s quote token', why);
  check('a pool under a tenth of the largest is left out: a small pool is cheap to push around', why['0xdd'] === 'too small to count: under a tenth of the largest pool' && P.FLOOR === 0.1, why);
  check('a pool whose size could not be read is left out, never counted as nothing', why['0xee'] === 'its size could not be read', why);
  check('every pool of the token is in the average or listed as left out', s.inIt.length + s.out.length === 5);
  const many = P.pickPools([{ pool: A, quoteAddr: W, reserveUsd: 10 }, { pool: B, quoteAddr: W, reserveUsd: 9 }, { pool: C, quoteAddr: W, reserveUsd: 8 }, { pool: D, quoteAddr: W, reserveUsd: 7 }, { pool: F, quoteAddr: W, reserveUsd: 50 }], A, W);
  check('three pools at most: the opened one and the two largest others', P.MAX_POOLS === 3 && ids(many.inIt) === '0xaa,0xff,0xbb' && many.out.every((p) => p.why === 'beyond the 3 largest') && many.out.length === 2, [ids(many.inIt), many.out.map((p) => p.why)]);
  const small = P.pickPools([{ pool: A, quoteAddr: W, reserveUsd: 5 }, { pool: B, quoteAddr: W, reserveUsd: 1000 }], A, W);
  check('the opened pool counts even when it is the small one (its share is small with it)', ids(small.inIt) === '0xaa,0xbb');
  const none = P.pickPools(null, A, W);
  check('a pool list that could not be read is "not known", never "one pool"', none.known === false && none.inIt.length === 1 && none.out.length === 0 && /not known here just now/.test(none.why) && !/One pool/.test(none.why), none.why);
  const one = P.pickPools([rows()[0]], A, W);
  check('a token with one pool known: the average is that pool, and says so', one.known === true && one.inIt.length === 1 && one.why === 'One pool of this token is known here, so the average is this pool.');
  const noQ = P.pickPools(rows(), A, null);
  check('with this pool’s quote token unread, no other pool is matched to it by guess', noQ.inIt.length === 1 && noQ.out.length === 4 && /quote token could not be read/.test(noQ.why));
  const noSize = P.pickPools(rows(), E, W);
  check('with this pool’s size unread, nothing is weighed against it', noSize.inIt.length === 1 && noSize.out.length === 4 && /size could not be read/.test(noSize.why));
  const alone = P.pickPools(rows(), C, U);
  check('a pool whose pairing no other pool shares is charted alone, with the others listed and why', alone.inIt.length === 1 && alone.out.length === 4 && alone.out.every((p) => /priced in WETH/.test(p.why)) && /No other pool of this token counts/.test(alone.why));
  const sol1 = 'So11111111111111111111111111111111111111112', sol2 = 'so11111111111111111111111111111111111111112';
  check('a Solana address is compared exactly: capitals are part of it', P.pickPools([{ pool: 'PoolA1', quoteAddr: sol1, reserveUsd: 5 }, { pool: 'PoolB2', quoteAddr: sol2, reserveUsd: 5 }], 'PoolA1', sol1).inIt.length === 1);
}

/* ---------- 2. how they are weighed ---------- */
const a = [{ t: 10, o: 100, h: 102, l: 99, c: 101, n: 2 }, { t: 30, o: 101, h: 105, l: 101, c: 104, n: 1 }];
const b = [{ t: 20, o: 110, h: 112, l: 108, c: 109, n: 3 }, { t: 30, o: 109, h: 109, l: 107, c: 108, n: 1 }];
{
  const young = P.blendPools([a, b], [1, 3], [true, false]);
  check('before a pool’s first trade in the window it is not counted (it may not have existed)', JSON.stringify(young[0]) === JSON.stringify({ t: 10, o: 100, h: 102, l: 99, c: 101, n: 2, v: null }), young[0]);
  check('in a candle where a pool had no trade its last price stands still and still counts', near(young[1].o, (101 + 3 * 110) / 4) && near(young[1].h, (101 + 3 * 112) / 4) && near(young[1].l, (101 + 3 * 108) / 4) && near(young[1].c, (101 + 3 * 109) / 4) && young[1].n === 3, young[1]);
  check('where both traded, each counts by its size and the trades are added', near(young[2].o, (101 + 3 * 109) / 4) && near(young[2].c, (104 + 3 * 108) / 4) && young[2].n === 2, young[2]);
  const old = P.blendPools([a, b], [1, 3], [true, true]);
  check('a pool known to be older than the window counts from the start, at its first trade’s opening price', near(old[0].o, (100 + 3 * 110) / 4) && near(old[0].c, (101 + 3 * 110) / 4) && old[0].n === 2, old[0]);
  check('an averaged candle is still a candle: its high is its highest and its low its lowest', old.concat(young).every((c) => c.h >= Math.max(c.o, c.c) - 1e-9 && c.l <= Math.min(c.o, c.c) + 1e-9));
  check('the pools’ own candles are left as they were', a.length === 2 && a[0].o === 100 && b[0].c === 109);
  const vol = P.blendPools([[{ t: 1, o: 1, h: 1, l: 1, c: 1, v: 5, n: null }], [{ t: 1, o: 3, h: 3, l: 3, c: 3, v: 7, n: null }]], [1, 1], [false, false]);
  check('the size traded is the pools’ sum, and an unknown count stays unknown (null, never 0)', vol[0].v === 12 && vol[0].n === null && vol[0].c === 2);
  const gap = P.blendPools([[{ t: 1, o: 2, h: null, l: null, c: 4 }]], [1], [false]);
  check('a candle with no high or low read takes them from its open and close', gap[0].h === 4 && gap[0].l === 2);
  const sp = P.blendSpot([100, 110, null], [1, 3, 5]);
  check('the live price: each pool’s own by its size, and a pool with no price just now is left out', near(sp.price, 107.5) && sp.n === 2 && P.blendSpot([0], [1]) === null && P.blendSpot([], []) === null, sp);
}

/* ---------- 3. the chart answer ---------- */
const RAW = { a, b };
{
  let T = 1e12, asked = 0, candleAsks = [];
  const near1 = (cs) => cs.map((c) => Object.assign({}, c, { t: c.t + T / 1000 - 3600 })), a = near1(RAW.a), b = near1(RAW.b);   // the same candles, inside the last week on this clock
  const deps = { now: () => T, rows: async () => { asked++; return rows(); }, candles: async (q, pool) => { candleAsks.push(pool.toLowerCase()); return pool.toLowerCase() === B ? { candles: b } : { error: 'nope' }; }, spot: async (q, pool) => (pool.toLowerCase() === B ? 110 : null) };
  const pa = P.createPoolAvg(deps), q = { chain: 'ethereum', pair: A, token: TOK, tf: '1h', hours: 168, quoteAddr: W };
  const d = { pair: A, token: TOK, tf: '1h', candles: a, quote: 'WETH', trades: [{ hash: 'x' }] };
  const r = await pa.chart(q, d, 'avg');
  check('the average’s answer is the opened pool’s, with the candles averaged', r.pair === A && r.quote === 'WETH' && r.trades === d.trades && r.candles.length === 3 && near(r.candles[0].o, 107.5), r.candles[0]);
  check('  ...and the opened pool’s own answer is not changed (it is a cached object)', d.candles === a && d.avg === undefined);
  check('  ...it says what the average is made of: each pool, its size, its share and its own last price', r.avg.on === true && r.avg.n === 2 && r.avg.known === true && r.avg.why === null && r.avg.pools[0].own === true && near(r.avg.pools[0].share, 0.25) && r.avg.pools[0].last === 104 && near(r.avg.pools[1].share, 0.75) && r.avg.pools[1].last === 108 && r.avg.pools[1].dex === 'v3', r.avg.pools);
  check('  ...and every pool left out, with its reason', r.avg.out.length === 3 && r.avg.out.every((p) => p.why && p.pool) && r.avg.max === 3 && r.avg.floor === 0.1);
  check('only the pools that count are read (one read for the one other pool)', candleAsks.join() === B);
  const counted = await pa.chart(q, Object.assign({}, d, { swaps: 3 }), 'avg');
  check('  ...a count of swaps becomes the averaged pools’ together (3 + 4), and an answer with no count keeps none', counted.swaps === 7 && r.swaps === undefined && (await pa.chart(q, Object.assign({}, d, { swaps: 3 }), 'list')).swaps === 3, [counted.swaps, r.swaps]);
  const again = await pa.chart(q, d, 'avg');
  check('the picked pools are kept a minute, so a chart and its live price agree', asked === 1 && again.avg.n === 2 && P.SET_MS === 60000);
  const pr = await pa.price(q, 100);
  check('the live price is the same pools’ own, each by its size', near(pr.price, 107.5) && pr.n === 2 && asked === 1, pr);
  check('  ...and with no price of its own the opened pool’s answer stands (null stays null)', (await pa.price(q, null)).price === null && (await pa.price(q, null)).n === 1);
  T += 61e3; await pa.chart(q, d, 'avg');
  check('after a minute the list is read again', asked === 2);
  const l = await pa.chart(q, d, 'list');
  check('charted alone, the candles stay this pool’s own and the pools are only listed', l.candles === a && l.avg.on === false && l.avg.n === 2 && near(l.avg.pools[1].share, 0.75) && l.avg.pools[0].last === 104 && l.avg.pools[1].last === null && l.avg.out.length === 3, l.avg);
  const st = await pa.chart(q, Object.assign({}, d, { stale: true }), 'avg');
  check('a kept copy of a chart is not averaged with fresh ones: it is this pool alone, and says so', st.candles === a && st.avg.n === 1 && /kept copy/.test(st.avg.why));
  check('an answer with an error passes through as it is', (await pa.chart(q, { error: 'x' }, 'avg')).avg === undefined && (await pa.chart(q, null, 'avg')) === null);
  const unk = P.createPoolAvg({ now: () => T, rows: async () => { throw new Error('down'); }, candles: async () => null, spot: async () => null });
  const u = await unk.chart(q, d, 'avg');
  check('when the pool list cannot be read the chart is this pool alone and says the others are not known', u.candles === a && u.avg.n === 1 && u.avg.known === false && /not known here just now/.test(u.avg.why) && u.avg.out.length === 0);
  let unkAsks = 0; const unk2 = P.createPoolAvg({ now: () => T, rows: async () => { unkAsks++; return null; }, candles: async () => null, spot: async () => null });
  await unk2.chart(q, d, 'avg'); await unk2.chart(q, d, 'avg');
  check('  ...and an unread list is not kept: the next chart asks again', unkAsks === 2);
  const dead = P.createPoolAvg({ now: () => T, rows: async () => rows(), candles: async () => { throw new Error('x'); }, spot: async () => { throw new Error('x'); } });
  const dd = await dead.chart(q, d, 'avg');
  check('a pool that counts but cannot be read just now is listed as left out, and the chart is this pool alone', dd.candles === a && dd.avg.n === 1 && dd.avg.out.length === 4 && dd.avg.out.some((p) => p.pool.toLowerCase() === B && p.why === 'could not be read just now') && /No other pool could be read just now/.test(dd.avg.why), dd.avg.out.map((p) => p.why));
  check('  ...and its live price falls back to this pool’s own', (await dead.price(q, 100)).price === 100);
  const quiet = P.createPoolAvg({ now: () => T, rows: async () => rows(), candles: async () => ({ candles: [] }), spot: async () => null });
  check('a pool with no trade in the window is left out with that reason', (await quiet.chart(q, d, 'avg')).avg.out.some((p) => p.why === 'no trade in this window'));
  const back = P.createPoolAvg({ now: () => T, rows: async () => rows(), candles: async () => ({ candles: [{ t: T / 1000 - 200 * 3600, o: 1, h: 1, l: 1, c: 1 }].concat(b) }), spot: async () => null });
  const bk = await back.chart(q, d, 'avg');
  check('a quieter pool’s candles from before the window are left out (GeckoTerminal sends a number of candles, not a stretch of time)', bk.avg.n === 2 && bk.candles.length === 3 && bk.candles[0].t === a[0].t, bk.candles[0]);
  check('  ...and an opened pool that has not traded in the window is charted alone, with its own last candles', (await back.chart(q, Object.assign({}, d, { candles: [{ t: 10, o: 1, h: 1, l: 1, c: 1 }] }), 'avg')).avg.why === 'This pool has not traded in this window, so this is this pool alone.');
}

/* ---------- 4. another chain: another pool's candles alone ---------- */
{
  const WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  let asked = [], T = 1e12, mode = 'ok';
  const jgetR = async (url) => {
    asked.push(url);
    if (!/ohlcv/.test(url) || mode === 'down') return { ok: false, reason: 'unreachable' };
    return { ok: true, data: { data: { attributes: { ohlcv_list: [[1700003600, '2', '3', '1', '2.5', '10'], [1700000000, '1', '2', '1', '2', '5'], ['x', 1, 1, 1, 1, 1]] } },
      meta: { base: { address: mode === 'flip' ? WETH : TOK.toUpperCase().replace('0X', '0x') }, quote: { address: mode === 'usdc' ? USDC : WETH } } } };
  };
  const mc = MC.createMultichain({ jgetR, applyRisk: () => {}, pairFromDex: () => null, riskFinish: () => {}, now: () => T, urls: { gt: 'https://gt.test', ds: 'https://ds.test' } });
  let r = await mc.poolCandles('ethereum', B, '1h', 168, TOK, WETH);
  check('another pool’s candles: one read, in our token, oldest first, junk rows dropped', asked.length === 1 && /\/pools\/0xb+\/ohlcv\/hour\?aggregate=1&limit=168&currency=token&token=0x9+$/.test(asked[0]) && JSON.stringify(r.candles) === JSON.stringify([{ t: 1700000000, o: 1, h: 2, l: 1, c: 2, v: 5, n: null }, { t: 1700003600, o: 2, h: 3, l: 1, c: 2.5, v: 10, n: null }]), [asked[0], r]);
  await mc.poolCandles('ethereum', B, '1h', 168, TOK, WETH);
  check('  ...kept as long as a chart is, so a second ask reads nothing', asked.length === 1);
  T += 91e3; mode = 'down'; r = await mc.poolCandles('ethereum', B, '1h', 168, TOK, WETH);
  check('  ...and when the source is down the last good answer stands', asked.length === 2 && r.candles.length === 2);
  check('  ...with no earlier answer, it says it could not be read', (await mc.poolCandles('ethereum', C, '1h', 168, TOK, WETH)).error === 'the chart source could not be read just now');
  mode = 'usdc';
  check('a pool the source prices in another token is refused (checked by address)', (await mc.poolCandles('ethereum', D, '5m', 24, TOK, WETH)).error === 'the chart source prices this pool in another token');
  mode = 'flip';
  check('a pool the source prices the other way round is refused', (await mc.poolCandles('ethereum', E, '5m', 24, TOK, WETH)).error === 'the chart source did not price this pool in this token');
  const n = asked.length;
  check('a quote token that is not known, or a chain with no chart, reads nothing', !!(await mc.poolCandles('nochain', A, '1h', 1, TOK, WETH)).error && !!(await mc.poolCandles('ethereum', A, '1h', 1, TOK, null)).error && asked.length === n);
  mode = 'ok'; const v4 = '0x' + '9c'.repeat(32), hc = await mc.poolCandles('robinhood', v4, '1h', 168, TOK, WETH);
  check('  ...a home-chain v4 pool is read by its 32-byte id, on GeckoTerminal’s own name for the chain', hc.candles.length === 2 && asked[asked.length - 1].includes('/networks/robinhood/pools/' + v4 + '/ohlcv/hour'), asked[asked.length - 1]);
  const M = LIB('multichain.js');
  check('a chart answer on another chain carries its quote token’s address, for the match', /let quoteSym = null, quoteUsd = null, quoteAddr = null;/.test(M) && /quoteAddr = dQuote;/.test(M) && /quoteAddr = dBase;/.test(M) && /quote: quoteSym, quoteUsd, quoteAddr,/.test(M));
}

/* ---------- 5. an alert on the average is its own chart ---------- */
{
  const base = 'kind=pair&chain=ethereum&pair=' + A + '&token=' + TOK + '&tf=1h';
  const x = AL.chartOf(base + '&avg=1'), y = AL.chartOf(base), z = AL.chartOf(base + '&avg=yes');
  check('an alert set on the average watches the average: a different chart from the pool alone', x.avg === true && x.key === y.key + ':avg' && /&avg=1$/.test(x.query) && !/avg/.test(y.query) && y.avg === false);
  check('  ...and only avg=1 means the average', z.key === y.key && z.query === y.query);
  check('  ...its name in the bell says so', /\(c\.avg \? ' \(pool average\)' : ''\)/.test(LIB('taalerts.js')));
}

/* ---------- 6. the wiring, the page and the words ---------- */
{
  check('the server makes the average from its own reads: the home chain’s pools, Dexscreener’s list elsewhere', /const POOLAVG = require\('\.\/lib\/poolavg\.js'\)\.createPoolAvg\(\{/.test(SRC) && /if \(chain === 'robinhood'\) return MKT\.poolsOf\('robinhood', token\);/.test(SRC) && /const r = await mc\(\)\.pools\(chain, token\);/.test(SRC));
  check('on the home chain another pool is read only after the chain shows the same quote token', /if \(\(await pairQuote\(pool, q\.token\)\) !== q\.quoteAddr\) return \{ error: /.test(SRC) && /\(await pairQuote\(pool, q\.token\)\) === q\.quoteAddr \? spotPrice\(pool, q\.token\) : null/.test(SRC));
  check('the chart route: ?avg=1 is the average, ?avg=list this pool with the pools listed, and no avg is the answer as before', /const avgMode = \(v\) => \(v === '1' \? 'avg' : v === 'list' \? 'list' : null\);/.test(SRC) && (SRC.match(/avgMode\(url\.searchParams\.get\('avg'\)\)/g) || []).length === 2 && (SRC.match(/POOLAVG\.chart\(/g) || []).length === 4);
  check('  ...a failure of the average leaves this pool’s own chart', /if \(mode\) \{ try \{ data = await POOLAVG\.chart\([\s\S]{0,200}\} catch \(e\) \{ console\.error\('\[chart avg\]/.test(SRC));
  check('the price between candles follows: ?avg=1 answers the pools’ average and how many', /url\.searchParams\.get\('avg'\) === '1' && price > 0\) \{ try \{ const b = await POOLAVG\.price\(/.test(SRC) && /\{ pair, token, price, why, pools, quote: qv\.symbol/.test(SRC));
  check('Patterns, Signals and alerts read the candles the chart draws', /const avg = q\.get\('avg'\) === '1', avgWords = /.test(SRC) && /'the average of ' \+ d\.avg\.n \+ ' pools of this token'/.test(SRC));
  check('the home chain’s pool list is unknown when neither read could say', /if \(!read && !by\.size\) return null;/.test(LIB('marketdata.js')) && /chains, chain, chainHistory, tokens, token, poolsOf, search,/.test(LIB('marketdata.js')));
  const PA = LIB('poolavg.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  check('the module reads nothing itself and writes nothing: every read is handed to it', !/fetch\(|https?:\/\/|\bdb\b|prepare\(|require\(/.test(PA));

  const CH = PUB('chart.js'), CSS = PUB('styles.css');
  check('a pool chart asks for the average first, and for this pool alone when the reader chose it', /\+ '&avg=' \+ \(avgOn\(host\) \? '1' : 'list'\)/.test(CH) && /const avgPref = \(\) => \{ try \{ return localStorage\.getItem\(AVG_KEY\) !== '0'; \} catch \{ return true; \} \};/.test(CH) && /host\.dataset\.avg = avgPref\(\) \? '1' : '0';/.test(CH));
  check('the row under the chart: Average, This pool, Pools, each with a tip', /data-avg="1" aria-pressed="' \+ on \+ '" data-tip="Charts one price from this token’s pools, each counted by its size"/.test(CH) && /data-avg="0" aria-pressed="' \+ !on \+ '" data-tip="Charts this one pool’s own trades alone, as before"/.test(CH) && /data-avg-list aria-expanded="/.test(CH) && /data-avg-home data-tip="Goes back to the pool this chart opened on"/.test(CH));
  check('the list names each pool, its size, its share and its own last price, and any pool can be charted alone', /' in it' : 'size not read'/.test(CH) && /'% of the average'/.test(CH) && /data-avg-pool="' \+ esc\(p\.pool\) \+ '" data-tip="Charts this one pool’s own trades alone">Chart alone</.test(CH) && /Left out of the average:/.test(CH));
  check('  ...two pools with one name are told apart by address, and a long left-out list is folded after the first four', /\(p\.name \? ' · ' \+ esc\(short\(p\.pool\)\) : ''\)/.test(CH) && /AVG_OUT_SHOWN = 4;/.test(CH) && /<details class="oc-avg-more"><summary>' \+ rest\.length \+ ' more left out<\/summary>/.test(CH) && /\.oc-avg-more summary \{[^}]*min-height: 44px;[^}]*font-size: max\(var\(--text-floor\), 0\.85rem\)/.test(CSS));
  check('  ...and says an average is the site’s own figure, and never advice', /An average is worked out here: no pool printed exactly this price\. The trades and markers below are one pool’s own\. Not advice\./.test(CH));
  check('the live price, the patterns and an alert read the average only while it truly is one (two pools or more)', /const avgMany = \(host\) => \{ const a = host\._data && host\._data\.avg; return !!\(avgOn\(host\) && a && a\.on && a\.n > 1\); \};/.test(CH) && /const avg = avgMany\(host\);/.test(CH) && /\+ \(avg \? '&avg=1' : ''\),/.test(CH) && /\(avgMany\(host\) \? '&avg=1' : ''\)/.test(CH) && /if \(host\.dataset\.pair !== pair \|\| avgMany\(host\) !== avg\) return;/.test(CH));
  check('the status line says when the chart is an average', /\(avgMany\(host\) \? 'Average of ' \+ d\.avg\.n \+ ' pools\. ' : ''\) \+ summarise\(d\)/.test(CH));
  check('pool text is escaped before it reaches the page', /esc\(p\.name \|\| 'Pool ' \+ short\(p\.pool\)\)/.test(CH) && /esc\(p\.dex\)/.test(CH) && /esc\(p\.why \|\| 'left out'\)/.test(CH) && /esc\(head\)/.test(CH));
  check('its controls are 44px and its text keeps the floor', /\.lm-range \{ min-height: 44px;/.test(CSS) && /\.oc-avg-box \.oc-mk \{ min-height: 44px;/.test(CSS) && /\.oc-avg-list \{[^}]*font-size: max\(var\(--text-floor\), 0\.85rem\)/.test(CSS) && /\.oc-avg-say \{[^}]*font-size: max\(var\(--text-floor\), 0\.85rem\)/.test(CSS));

  const docs = { about: PUB('about.html'), paper: PUB('whitepaper.html'), readme: readFileSync(path.join(ROOT, 'README.md'), 'utf8'), llms: PUB('llms.txt'), sendy: PUB('sendy.js') };
  check('About says it short', /<b>⚖️ One price from every pool\.<\/b> A pool chart opens on the average of the token’s pools, each counted by its size\./.test(docs.about));
  check('the White Paper gives the rule in full: same quote token by address, a tenth of the largest, three at most, weighed by size', /<b>The pool average\.<\/b>/.test(docs.paper) && /checked by contract address, never by ticker/.test(docs.paper) && /at least a tenth of the largest such pool/.test(docs.paper) && /among the three largest/.test(docs.paper) && /never that there are none/.test(docs.paper) && /no pool printed exactly that price/.test(docs.paper));
  check('the README names the module, the routes and the rule', /\*\*The pool average\*\* \(`lib\/poolavg\.js`, everyone\)/.test(docs.readme) && /`avg=list`/.test(docs.readme) && /`MAX_POOLS` \(3\)/.test(docs.readme) && /`SET_MS`/.test(docs.readme));
  check('llms.txt and Sendy say it too, and that it is the site’s own figure', /- The pool average: a pool chart opens on one price from the token's pools/.test(docs.llms) && /'pool average': \{/.test(docs.sendy) && /no pool or venue printed exactly that price/.test(docs.sendy));
  check('nothing claims the average is the true or the best price', Object.values(docs).every((s) => !/(true|real|correct|best|most accurate) price/i.test(s.slice(Math.max(0, s.indexOf('pool average') - 200), s.indexOf('pool average') + 2500))));
}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
