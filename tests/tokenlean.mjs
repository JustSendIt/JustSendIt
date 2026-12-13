/* ===== A token chart's live price and its own Quantum lean (owner, 2026-12-13: "add the quantum lean and live prices to token
   charts too") =====
   lib/poolprice.js and lib/poollean.js are RUN against made-up nodes, a made-up Dexscreener, made-up candles and a clock the
   test moves. Nothing is read from a chain, and the database is in memory. */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const PP = require(path.join(ROOT, 'lib', 'poolprice.js')), PL = require(path.join(ROOT, 'lib', 'poollean.js')), P = require(path.join(ROOT, 'lib', 'predict.js'));
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const near = (a, b, e = 1e-9) => Math.abs(a / b - 1) < e;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const w = (n) => BigInt(n).toString(16).padStart(64, '0');

try {
  /* ---------- 1. the arithmetic ---------- */
  const Q96 = 2n ** 96n;
  check('a price from reserves and from a square root agree, whichever side the token is on', near(PP.priceOf(PP.rawOfReserves(10n ** 18n, 4n * 10n ** 18n), true, 18, 18), 4) && near(PP.priceOf(PP.rawOfSqrt(2n * Q96), true, 18, 18), 4) && near(PP.priceOf(PP.rawOfSqrt(2n * Q96), false, 18, 18), 0.25));
  check('  ...the two tokens’ decimals are counted (1 token of 18 against 2.5 of 6)', near(PP.priceOf(PP.rawOfReserves(2n * 10n ** 18n, 5n * 10n ** 6n), true, 18, 6), 2.5) && near(PP.priceOf(PP.rawOfReserves(5n * 10n ** 6n, 2n * 10n ** 18n), false, 18, 6), 2.5));
  check('  ...and an empty pool, a zero or unread decimals have no price, never 0', PP.rawOfReserves(0n, 5n) === null && PP.rawOfSqrt(0n) === null && PP.priceOf(4, true, null, 18) === null && PP.priceOf(null, true, 18, 18) === null);
  check('Dexscreener’s price is turned round when the token asked about is its quote; another token’s is refused', PP.dsPrice({ priceNative: '4', baseToken: { address: 'A' }, quoteToken: { address: 'B' } }, 'B', (a, b) => a === b) === 0.25 && PP.dsPrice({ priceNative: '4', baseToken: { address: 'A' }, quoteToken: { address: 'B' } }, 'C', (a, b) => a === b) === null);

  /* ---------- 2. reading a pool ---------- */
  const A = '0x' + '1'.repeat(40), B = '0x' + '2'.repeat(40), V2 = '0x' + 'a'.repeat(40), V3 = '0x' + 'b'.repeat(40), NOT = '0x' + 'c'.repeat(40), ID = '0x' + 'd'.repeat(64), HOOK = '0x' + 'e'.repeat(64);
  let t = 1_800_000_000_000, calls = [], down = false, dsAsked = 0;
  const chainSays = ({ target, data }) => {
    const ok = (hex) => ({ ok: true, data: '0x' + hex }), no = { ok: false, data: '0x' };
    if (data === PP.SEL.decimals) return ok(w(18));
    if (target === V2) return data === PP.SEL.reserves ? ok(w(10n ** 18n) + w(3n * 10n ** 18n) + w(1)) : data === PP.SEL.token0 ? ok(w(BigInt(A))) : data === PP.SEL.token1 ? ok(w(BigInt(B))) : no;
    if (target === V3) return data === PP.SEL.slot0 ? ok(w(2n * Q96) + w(0).repeat(6)) : data === PP.SEL.token0 ? ok(w(BigInt(A))) : data === PP.SEL.token1 ? ok(w(BigInt(B))) : no;
    if (target === PP.MANAGERS.robinhood) return ok(w(2n * Q96));
    return no;
  };
  const pair = (native) => ({ priceNative: String(native), baseToken: { address: A }, quoteToken: { address: B } });
  const mk = () => PP.createPoolPrice({ now: () => t, many: async (chain, list) => { calls.push({ chain, n: list.length }); if (down) throw new Error('rpc http 429'); return list.map(chainSays); },
    ds: async (chain, pool) => { dsAsked++; return pool === ID ? pair(4.02) : pool === HOOK ? pair(90) : chain === 'solana' ? pair(7) : null; } });
  {
    const px = mk(), ask = (p, token = A, chain = 'robinhood') => px.live({ chain, pair: p, token });
    const [v2, v3, v4] = await Promise.all([ask(V2), ask(V3), ask(ID)]);
    check('a v2, a v3 and a v4 pool are each read from the chain, every two seconds on Robinhood Chain', near(v2.price, 3) && near(v3.price, 4) && near(v4.price, 4) && [v2, v3, v4].every((r) => r.src === 'chain' && r.every === 2000 && r.lag === 0), [v2.price, v3.price, v4.price]);
    const hook = await ask(HOOK), sol = await ask('poolSol', A, 'solana');
    check('a v4 pool whose storage says another price than it trades at is Dexscreener’s, and so is another chain’s: both said to be up to 30 seconds old', hook.price === 90 && sol.price === 7 && [hook, sol].every((r) => r.src === 'dexscreener' && r.every === 15000 && r.lag === 30000));
    const none = await ask(NOT);
    check('a pool nothing knows has no price and a reason, never 0', none.price === null && /no price for this pool/.test(none.why), none.why);
    const other = await ask(V3, '0x' + '9'.repeat(40));
    check('a token that is not in the pool has no price', other.price === null && /not in this pool/.test(other.why));
    calls = []; t += 2000; await Promise.all(Array.from({ length: 40 }, () => [ask(V2), ask(V3), ask(ID)]).flat());
    check('a hundred and twenty charts on three pools ask the node one request of three reads', calls.length === 1 && calls[0].n === 3, calls);
    calls = []; await ask(V2);
    check('  ...and one that asks again inside the two seconds is answered from that', calls.length === 0);
    t += 2000; down = true; const bad = await ask(V2); calls = []; t += 2000; const rest = await ask(V2);
    check('a node that refuses gives no price, with the reason, never the last one; and it is left alone for five seconds', bad.price === null && /not answering/.test(bad.why) && rest.price === null && calls.length === 0, bad.why);
    down = false; t += 4000; const back = await ask(V2);
    check('  ...then read again', near(back.price, 3) && calls.length === 1);
  }

  /* ---------- 3. what a guess is allowed to say ---------- */
  const H = 36e5;
  check('a quiet candle is the last price standing still, with nothing traded; an unfinished candle is not read', JSON.stringify(PL.steady([[0, 1, 2, 1, 2, 9], [3 * H, 2, 3, 2, 3, 4], [5 * H, 3, 3, 3, 3, 1]], H, 5.5 * H, 500)) === JSON.stringify([[0, 1, 2, 1, 2, 9], [H, 2, 2, 2, 2, 0], [2 * H, 2, 2, 2, 2, 0], [3 * H, 2, 3, 2, 3, 4], [4 * H, 3, 3, 3, 3, 0]]));
  check('a model may say no more than its own guesses have earned: 97% on 24 of 31 becomes 62%, 83% on 71 of 141 becomes 51%, and 100% on a perfect thousand stays at 75%', Math.round(PL.claim(0.97, 24, 31) * 100) === 62 && Math.round(PL.claim(0.83, 71, 141) * 100) === 51 && PL.claim(1, 1000, 1000) === 0.75 && Math.round(PL.claim(0.03, 24, 31) * 100) === 38);
  check('  ...and one that is less sure than that is left as it is', PL.claim(0.53, 90, 141) === 0.53);
  check('a guess may be scored 20 seconds late at a minute, and never more than five minutes', PL.slack(60e3) === 20e3 && PL.slack(4 * H) === 5 * 60e3);

  /* ---------- 4. made, guessed, scored, learned ---------- */
  {
    const db = new DatabaseSync(':memory:'), C = { chain: 'robinhood', pair: V3, token: A };
    let price = 1, n = 200, quiet = false, why = null; t = Math.floor(t / H) * H + 10 * 60e3;
    const candles = () => Array.from({ length: n }, (_, i) => { const c = quiet ? 1 : 1 + 0.05 * Math.sin(i * 1.7) + 0.01 * (i % 3), at = Math.floor(t / H) * H - (n - i) * H; return [at, c, c * 1.01, c * 0.99, c, 10]; });
    const make = () => PL.createPoolLean({ db, now: () => t, send: () => {}, bad: () => {}, price: async () => (price == null ? { price: null, why: 'down' } : { price, src: 'chain', every: 2000 }), candles: async () => (why ? { why } : { candles: candles(), readAt: t, lag: 0 }) });
    let L = make();
    const rows = () => db.prepare('SELECT * FROM pool_lean_log ORDER BY id').all();

    n = 60; let v = await L.ask(C, '1h');
    check('a pool with too few candles gets no guess and is told how many it has', v.guess === null && /needs 120 candles/.test(v.why) && /has 60\./.test(v.why) && !rows().length, v.why);
    n = 200; quiet = true; v = await L.ask(C, '1h');
    check('a pool whose price stands still gets none either', v.guess === null && /too quiet to guess/.test(v.why) && /moved in 0 of the last 120/.test(v.why) && !rows().length, v.why);
    quiet = false; why = 'GeckoTerminal said no.'; v = await L.ask(C, '1h');
    check('candles that could not be read are said to be, with the reason', v.guess === null && v.why === why); why = null;
    price = null; v = await L.ask(C, '1h');
    check('with no live price there is nothing to measure from, so no guess is written', v.guess === null && /could not be read/.test(v.why) && !rows().length, v.why); price = 1;

    const both = await Promise.all([L.ask(C, '1h'), L.ask(C, '1h'), L.ask(C, '1h')]); v = both[0];
    check('three people asking at once get one guess between them: the price now, one hour from now', rows().length === 1 && both.every((b) => b.guess && b.guess.madeAt === v.guess.madeAt) && v.guess.ref === 1 && v.guess.until - v.guess.madeAt === H && v.ladder.length === 1, v.guess);
    check('  ...with its back-test, an empty record said to be empty, and day 0 of 30', v.backtest.n > 100 && v.record.n === 0 && v.record.pct === null && v.test.why === 'Day 0 of 30.' && v.test.passed === false && /Not advice/.test(v.note), v.test);
    const cap = PL.claim(1, v.backtest.right, v.backtest.n);
    check('  ...and no surer than its back-test allows', v.guess.pUp <= cap + 1e-9 && v.guess.pUp >= 1 - cap - 1e-9, [v.guess.pUp, cap]);
    check('  ...nothing in the answer says what to do with the coin', !/\b(buy|sell)\b/i.test(JSON.stringify(v)));
    t += H / 2; price = 5; v = await L.ask(C, '1h'); await L.tick();
    check('an open guess is never rewritten, whatever the price does', rows().length === 1 && v.guess.ref === 1 && rows()[0].result === null);

    const up = v.guess.lean === 'up', steps = L._models.get(rows()[0].key).steps;
    t += H / 2 + 1000; price = up ? 1.1 : 0.9; await L.tick();
    let r = rows()[0];
    check('when its time is up it is scored on the price at that moment, with nobody looking', r.result === 'right' && r.close === price && r.scored_at === t && r.x === null, r.result);
    check('  ...and the model learns one step from it', L._models.get(r.key).steps === steps + 1 && Number(db.prepare('SELECT steps FROM pool_lean_model').get().steps) === steps + 1);
    v = await L.ask(C, '1h'); check('the next guess is written when somebody next asks, with the record so far', rows().length === 2 && v.record.n === 1 && v.record.right === 1 && v.overall.n === 1 && v.test.why === 'Day 1 of 30.');
    const g2 = v.guess; t = g2.until + 1000; price = g2.ref; await L.tick();
    check('a price that did not move is flat: counted, and neither right nor wrong', rows()[1].result === 'flat' && L.tally().n === 1 && L.tally().flat === 1);
    await L.ask(C, '1h'); t = rows()[2].until + 1000; price = null; await L.tick(); const still = rows()[2].result; t += 6 * 60e3; price = 2; await L.tick();
    check('a price that cannot be read is asked for again; past the few minutes allowed the guess is missed, not scored on a later price', still === null && rows()[2].result === 'missed' && rows()[2].close === null && L.tally().missed === 1);
    price = 1; await L.ask(C, '1h'); await L.ask(C, '4h'); const before = L.tally(), waiting = L._open.size; L = make();
    check('a restart keeps the record, the model and the guesses still waiting', JSON.stringify(L.tally()) === JSON.stringify(before) && L._open.size === waiting && (await L.ask(C, '1h')).guess !== null && rows().length === 3 + waiting, { waiting });
    const other = await L.ask({ chain: 'robinhood', pair: V2, token: A }, '1h');
    check('another pool has its own record, and every token’s together is said beside it', other.record.n === 0 && other.overall.n === 1);
    const ad = L.admin(); check('the admin’s line counts models, pools and guesses, and no people', ad.models >= 2 && ad.pools === 1 && ad.open >= 2 && Object.keys(ad).sort().join() === 'models,open,pools,record,test', ad);
    t += 15 * 864e5; L.sweep(); check('a model nobody has asked for in two weeks is dropped; its record is not', L.admin().models === 0 && rows().length >= 4 && L.tally().n === 1);

    /* the 30-day test: time and luck both */
    const fill = (right, total) => { const d2 = new DatabaseSync(':memory:'); const l0 = PL.createPoolLean({ db: d2, now: () => t, price: async () => null, candles: async () => null }); void l0; const ins = d2.prepare('INSERT INTO pool_lean_log (key, made_at, until, p_up, ref, close, result, scored_at) VALUES (?,?,?,?,?,?,?,?)');
      for (let i = 0; i < total; i++) { const at = t - 31 * 864e5 + i * (31 * 864e5 / total); ins.run('robinhood|p|t|1h', Math.round(at), Math.round(at + H), 0.6, 1, i % 2 ? 1.1 : 0.9, i < right ? 'right' : 'wrong', Math.round(at + H)); }
      return PL.createPoolLean({ db: d2, now: () => t, price: async () => null, candles: async () => null }).test(); };
    const coin = fill(305, 600), good = fill(400, 600);
    check('thirty days of a coin’s luck do not pass the test, and it says so; a record well clear of chance does', coin.passed === false && /does not beat chance/.test(coin.why) && good.passed === true && P.NEED_DAYS === 30, [coin, good]);
    db.close();
  }

  /* ---------- 5. the server and the page ---------- */
  const SRC = readFileSync(SERVER_JS, 'utf8'), FC = PUB('fastchart.js'), OC = PUB('chart.js');
  check('the server reads a v2 pair here as it did, and every other pool through this file', /if \(q\.chain === 'robinhood' && !\(await homeFromGecko\(q\.pair\)\)\) \{ const p = await spotPrice\(q\.pair, q\.token\);/.test(SRC) && /return POOLPRICE\.live\(q\);/.test(SRC));
  check('a one-minute guess is refused where the live price can be half a minute old', /if \(tf === '1m' && q\.chain !== 'robinhood' && q\.chain !== 'ethereum'\) return \{ why: /.test(SRC));
  check('a token’s chart has the switch, its own widths and its own key: never one width’s guess, or one pool’s, under another’s name', /lean: \{ of: \{ '1s': '1m', '1d': '4h' \}/.test(OC) && /L = lean && lean\.tf === w && lean\.of === leanSym\(\) \? lean : null;/.test(FC));
  check('  ...and on an average of pools it says whose guess it is', /'the pool you opened, not the average'/.test(FC));
  check('the chart says where its price comes from, and how old it can be', /⛓️ live price/.test(OC) && /price every /.test(OC) && /up to /.test(OC));
  check('when the price stops being read, the dot goes out', /function stopTicking\(host\) \{[^\n]*dot\.className = 'fc-dot'/.test(OC));
  check('the admin page has the tokens’ record, apart from the markets’', /tokenLeanHTML\(d\.tokenLean\)/.test(PUB('adminperf.js')) && /tokenLean: POOLLEAN\.admin\(\)/.test(SRC));
  for (const [n, d] of [['About', PUB('about.html')], ['the White Paper', PUB('whitepaper.html')], ['llms.txt', PUB('llms.txt')], ['Sendy', PUB('sendy.js')], ['the README', readFileSync(path.join(ROOT, 'README.md'), 'utf8')]])
    check('the guides say a token’s chart has a live price and a lean of its own: ' + n, /lean of its own|one of their own|own Quantum lean|model of that pool's own|own lean/.test(d) && /30 (seconds|s) old/.test(d) && !/no Quantum lean on a token|No Quantum lean and no venues|lean stays on the ETH/.test(d));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to the end', false, e.message);
}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra && !ok ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
