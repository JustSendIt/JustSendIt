/* ===== Paper Trading (owner, 2026-12-08: "add in the paper trading bot we were working on and allow users to back test data
   based on the API data with paper trading bots so verified send users have access to paper trading"; "Allow the test trading
   bot work on all chain and allow users to easily add in their own strategies to back test"; "only allow verified send users
   to be able to use the paper trading feature"; "remove the live trading bot from the platform") =====
   The engine on its own (the fills, the rules, the books), then the real HTTP API on the runner's throwaway server against
   pool snapshots this suite writes: a backtest on two chains, a member's own strategies, a paper bot stepping through new
   batches, and who may do what. Everything it creates it deletes, and the batch pointers it moved go back. */
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ROOT, DB_PATH, MARKET_DB_PATH, SERVER_JS } from './_paths.mjs';

const require = createRequire(import.meta.url);
const PB = require(path.join(ROOT, 'lib', 'paperbots.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const SRC = readFileSync(SERVER_JS, 'utf8');
const PUB = (f) => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const close = (a, b, tol) => Math.abs(a - b) <= (tol || 1e-6) * Math.max(1, Math.abs(b));
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const mdb = new DatabaseSync(MARKET_DB_PATH); mdb.exec('PRAGMA busy_timeout = 5000');   // Market Data's tables: a database file of their own
const sha = (t) => createHash('sha256').update(String(t)).digest('hex');
const made = [];
function mkUser(name, { id, verified } = {}) {
  db.prepare('DELETE FROM users WHERE username = ?').run(name);
  const cols = 'username, created_at, avatar, auto_named' + (id ? ', id' : '') + (verified ? ', holder_verified_at, holder_state' : '');
  const vals = [name, Date.now(), '🧪', 0].concat(id ? [id] : [], verified ? [Date.now(), 'ok'] : []);
  db.prepare('INSERT INTO users (' + cols + ') VALUES (' + vals.map(() => '?').join(',') + ')').run(...vals);
  const uid = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id; made.push(uid);
  const raw = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(sha(raw), uid, Date.now(), Date.now() + 864e5);
  return { id: uid, cookie: 'sid=' + raw + '; jsi_age=18' };
}
async function api(p, o = {}) {
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: o.cookie || 'jsi_age=18' }, body: o.body ? JSON.stringify(o.body) : undefined });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ═══ 1. the engine on its own ═══ */
{
  const tok = PB.buyTokens(100, 1, 10000, 0);
  check('a buy is constant-product math on half the liquidity, after the 0.3% fee', close(tok, 5000 * 99.7 / (5000 + 99.7)), tok);
  check('  ...the cost allowance comes off the top', close(PB.buyTokens(100, 1, 10000, 1), 5000 * 99.7 * 0.99 / (5000 + 99.7 * 0.99)));
  const back = PB.sellUsd(tok, 1, 10000, 0);
  check('  ...and a round trip at an unchanged price loses the fees and the impact, never gains', back < 100 && back > 95, back);   // $100 through a $10,000 pool: about 2% of impact each way, plus the fees
  const P = PB.normParams({ size: 'x', maxPos: 99.6, sl: '', tp: -5, entry: 'nope' }, 'sniper');
  check('rules are clamped to their ranges: a non-number keeps the preset’s, an empty one is off, an unknown rule is the preset’s',
    P.size === 12.5 && P.maxPos === 20 && P.sl === null && P.tp === 1 && P.entry === 'fresh' && P.maxAgeMin === 60, JSON.stringify(P));
  check('ten presets, the September fleet’s (no whale, scalper or rug filter: the snapshots have no swaps or LP burns)', PB.PRESETS.length === 10 && ['sniper', 'trailer', 'papercut', 'momentum', 'dipbuyer', 'breakout', 'liqfollow', 'diamond', 'dca', 'monkey'].every((id) => PB.PRESETS.some((x) => x.id === id)));

  const T0 = 1.8e12, M = 60e3;
  const row = (pool, price, liq, created, extra) => Object.assign({ pool, base_addr: '0x' + pool.slice(2), base_symbol: pool.slice(2, 6).toUpperCase(), base_name: '', price_usd: price, reserve_usd: liq, vol_m5: 10, vol_h1: 500, chg_h1: 0, created_at: created }, extra || {});
  const st = PB.newState(100, 1), hist = new Map(), Sn = PB.normParams({}, 'sniper');
  const b1 = PB.marketOf([row('0xaaaa01', 1, 10000, T0 - 20 * M), row('0xbbbb01', 1, 10000, T0 - 300 * M), row('0xcccc01', 1, 500, T0 - 5 * M), { pool: '0xweth01', base_symbol: 'WETH', price_usd: 3000, reserve_usd: 1e6, created_at: T0 - M }], T0);
  check('a pool whose base is WETH or a stablecoin is not a token to trade', !b1.has('0xweth01'));
  const t1 = PB.step(st, Sn, T0, b1, hist); PB.histAdd(hist, T0, b1);
  check('the sniper buys only the new pool with enough liquidity ($12.50)', t1.length === 1 && t1[0].side === 'buy' && t1[0].pool === '0xaaaa01' && t1[0].usd === 12.5 && close(st.cash, 87.5), JSON.stringify(t1.map((t) => t.pool)));
  const b2 = PB.marketOf([row('0xaaaa01', 1.7, 17000, T0 - 20 * M)], T0 + 10 * M);
  const t2 = PB.step(st, Sn, T0 + 10 * M, b2, hist); PB.histAdd(hist, T0 + 10 * M, b2);
  const sold = t2.find((t) => t.side === 'sell');
  check('  ...and takes profit at +60% (+70% here), at the pool’s new reserves', sold && /take profit \+70\.0%/.test(sold.why) && close(sold.usd, PB.sellUsd(st.eq.length ? t1[0].tokens : 0, 1.7, 17000, 1)) && sold.pnl > 0, sold && sold.why);
  check('  ...the books add up: cash is the start, less the buy, plus the sale', close(st.cash, 100 - 12.5 + sold.usd, 1e-9) && close(st.realized, sold.usd - 12.5, 1e-9) && st.n === 1 && st.wins === 1);
  check('  ...and the pool is cooling down: not bought again for an hour', st.cool['0xaaaa01'] === T0 + 10 * M + 60 * M);
  // a pool off the list cannot be priced or sold
  const st2 = PB.newState(100, 1), h2 = new Map();
  PB.step(st2, Sn, T0, b1, h2); PB.histAdd(h2, T0, b1);
  for (let k = 1; k <= 7; k++) { const bk = PB.marketOf([row('0xbbbb01', 1, 10000, T0 - 300 * M)], T0 + k * 10 * M); PB.step(st2, Sn, T0 + k * 10 * M, bk, h2); PB.histAdd(h2, T0 + k * 10 * M, bk); }
  const s2 = PB.summary(st2);
  const lastWorth = PB.sellUsd(st2.pos['0xaaaa01'].tokens, 1, 10000, 0);
  check('a position whose pool left the data is kept and counted stale after an hour, at its last price', s2.open.length === 1 && s2.open[0].stale === true && s2.stale.count === 1 && close(s2.stale.value, lastWorth), JSON.stringify(s2.stale));
  check('  ...the value and the return leave a stale position out; its last-seen worth is given beside them, never added in', close(s2.equity, st2.cash, 1e-9) && close(s2.returnPct, (st2.cash / 100 - 1) * 100, 1e-9) && close(s2.equityAtLast, st2.cash + lastWorth, 1e-9) && close(st2.eq[st2.eq.length - 1][1], st2.cash, 1e-2) && st2.eq[4][1] > st2.cash, JSON.stringify([s2.equity, s2.equityAtLast, st2.eq.map((e) => e[1])]));
  // the same dice every time
  const runMonkey = () => { const s = PB.newState(100, 42), h = new Map(), Mk = PB.normParams({}, 'monkey'), out = [];
    for (let k = 0; k < 30; k++) { const at = T0 + k * 10 * M, b = PB.marketOf([row('0xaaaa01', 1 + k / 100, 9000, T0 - 99 * M), row('0xbbbb01', 1, 8000, T0 - 50 * M), row('0xdddd01', 2, 7000, T0 - 70 * M)], at); for (const t of PB.step(s, Mk, at, b, h)) out.push(t.side + t.pool); PB.histAdd(h, at, b); }
    return out.join(','); };
  const m1 = runMonkey();
  check('the monkey’s dice are seeded: the same run trades the same way', m1 === runMonkey() && m1.length > 0, m1.slice(0, 80));
}

/* ═══ 2. the HTTP API against snapshots this suite writes ═══ */
const MIN = 60e3, NOW = Date.now(), T = Math.floor(NOW / (10 * MIN)) * 10 * MIN - 60 * MIN;   // six batches, the newest ten minutes ago
const prevState = mdb.prepare("SELECT value, at FROM mkt_state WHERE name = 'pools:robinhood'").get();
const prevSol = mdb.prepare("SELECT value, at FROM mkt_state WHERE name = 'pools:solana'").get();
const POOLS = { fresh: '0x' + 'f1'.repeat(20), old: '0x' + '0a'.repeat(20), late: '0x' + 'f2'.repeat(20) };
const snapIns = mdb.prepare('INSERT INTO mkt_pool_snap (network, pool, at, rank, base_addr, base_symbol, base_name, price_usd, reserve_usd, vol_m5, vol_h1, chg_h1, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
const snap = (at, pool, sym, price, liq, created) => snapIns.run('robinhood', pool, at, 1, '0x' + randomBytes(20).toString('hex'), sym, sym + ' token', price, liq, 20, 800, 0, created);
const setLatest = (at, net = 'robinhood') => mdb.prepare("INSERT INTO mkt_state (name, value, at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, at = excluded.at").run('pools:' + net, JSON.stringify({ at, pages: 1, pools: 2, wanted: 1, why: null, ended: false }), Date.now());
try {
  // the fresh pool appears at the first batch 15 minutes old and runs +80% by the fourth; the old one is flat
  for (let k = 0; k < 6; k++) {
    const at = T + k * 10 * MIN;
    snap(at, POOLS.fresh, 'PBFRESH', k < 3 ? 1 : 1.8, 20000, T - 15 * MIN);
    snap(at, POOLS.old, 'PBOLD', 0.5, 50000, T - 30 * 864e5);
  }
  setLatest(T + 50 * MIN);
  // another chain, at its own cadence (hourly): a pool that gains 30% in the hour, and the chain's own coin, which is never a token to trade
  const SOLP = { run: 'PBSOLRUN' + 'a'.repeat(34), wsol: 'PBSOLWSOL' + 'b'.repeat(33) }, S0 = T - 70 * MIN, S1 = T - 10 * MIN, S2 = T + 50 * MIN;
  for (const [at, price] of [[S0, 1], [S1, 1], [S2, 1.3]]) {
    snapIns.run('solana', SOLP.run, at, 1, 'PBSOLRUNmint', 'PBSOLRUN', 'PBSOLRUN token', price, 400000, 50, 9000, at === S2 ? 30 : 0, T - 40 * 864e5);
    snapIns.run('solana', SOLP.wsol, at, 2, 'PBSOLWSOLmint', 'SOL', 'Wrapped SOL', 200, 9e6, 500, 90000, at === S2 ? 30 : 0, T - 400 * 864e5);
  }
  setLatest(S2, 'solana');
  const admin = mkUser('__pb_admin__', { id: 987654, verified: true }), fan = mkUser('__pb_fan__', { verified: true }), newbie = mkUser('__pb_newbie__');

  const cat = await api('/api/bots/catalog');
  check('the catalog is public: the presets, the rules, the windows and what history there is', cat.status === 200 && cat.j.presets.length === 10 && cat.j.spec.trigger && cat.j.windows.join() === '1d,3d,7d,30d,90d' && cat.j.data.batches >= 6 && cat.j.data.to === T + 50 * MIN, cat.status + ' ' + JSON.stringify(cat.j && cat.j.data));
  const nets = cat.j && cat.j.networks, solN = nets && nets.find((n) => n.network === 'solana'), ethN = nets && nets.find((n) => n.network === 'eth');
  check('  ...for every chain Market Data records: nine, each with its own coverage, and a chain with none says so (never 0 as a fact)', nets && nets.map((n) => n.network).join() === 'robinhood,eth,solana,base,bsc,arbitrum,polygon_pos,avax,optimism'
    && solN.batches >= 3 && solN.to === S2 && solN.name === 'Solana' && /hourly/.test(solN.cadence) && (ethN.batches > 0 || (ethN.from === null && /no finished batch of Ethereum pools yet/.test(ethN.why))), JSON.stringify(nets && [solN, ethN]));
  /* the live trading bot is not on the platform (owner, 2026-12-08: "remove the live trading bot from the platform") */
  const lv = [await api('/api/bots/live'), await api('/api/bots/live', { cookie: admin.cookie })];
  const LIB = readFileSync(path.join(ROOT, 'lib', 'paperbots.js'), 'utf8');
  check('no live trading bot: no route for anyone (the admin included), nothing in the catalog, and the server reads no engine files', lv[0].status !== 200 && lv[1].status !== 200 && !(lv[1].j && 'connected' in lv[1].j) && cat.j.live === undefined
    && !/LIVE_BOT_DIR|liveView|Trading Bot', 'live'|require\('fs'\)|child_process/.test(LIB), lv.map((r) => r.status).join('/'));

  const bodyBt = { preset: 'sniper', window: '1d', cash: 100 };
  const bt0 = await api('/api/bots/backtest', { method: 'POST', body: bodyBt });
  const bt1 = await api('/api/bots/backtest', { method: 'POST', cookie: newbie.cookie, body: bodyBt });
  check('a backtest needs an account (401) and a verified one (403 needsProof)', bt0.status === 401 && bt1.status === 403 && bt1.j && bt1.j.needsProof === true, bt0.status + '/' + bt1.status);
  const ro = [await api('/api/bots', { cookie: newbie.cookie }), await api('/api/bots/strategies', { cookie: newbie.cookie }), await api('/api/bots/strategies', { method: 'POST', cookie: newbie.cookie, body: { name: 'x' } }), await api('/api/bots/1', { cookie: newbie.cookie }), await api('/api/bots'), await api('/api/bots/strategies')];
  check('  ...verified members only, for every use: an unverified account cannot list bots or strategies, save one or open one (403 needsProof); signed out is 401', ro.slice(0, 4).every((r) => r.status === 403 && r.j && r.j.needsProof === true) && ro[4].status === 401 && ro[5].status === 401, ro.map((r) => r.status).join('/'));
  const bt = await api('/api/bots/backtest', { method: 'POST', cookie: fan.cookie, body: bodyBt });
  const buys = bt.j && bt.j.trades.filter((t) => t.side === 'buy'), sells = bt.j && bt.j.trades.filter((t) => t.side === 'sell');
  check('a verified member backtests the sniper over the last day: it buys the new pool and takes profit when it runs', bt.status === 200 && bt.j.batches === 6 && buys.some((t) => t.pool === POOLS.fresh) && !buys.some((t) => t.pool === POOLS.old) && sells.some((t) => t.pool === POOLS.fresh && /take profit/.test(t.why) && t.pnl > 0), bt.status + ' ' + JSON.stringify(bt.j && { b: bt.j.batches, t: bt.j.trades.map((t) => t.side + ' ' + t.sym), e: bt.j.error }));
  const s = bt.j && bt.j.summary;
  check('  ...its figures add up from the trades it lists', s && close(s.equity, s.cash + s.open.reduce((t, o) => t + o.value, 0), 1e-9) && close(s.realized, sells.reduce((t, x) => t + x.pnl, 0), 1e-9) && s.trades === sells.length && bt.j.equity.length === 6, JSON.stringify(s && { eq: s.equity, cash: s.cash, r: s.realized }));
  check('  ...and it says what it assumed', /constant-product/.test(bt.j.assumptions) && /Past results say nothing about the future/.test(bt.j.assumptions));
  const again = await api('/api/bots/backtest', { method: 'POST', cookie: fan.cookie, body: bodyBt });
  check('  ...the same run again comes from the cache', again.status === 200 && again.j.cached === true && bt.j.network === 'robinhood' && bt.j.networkName === 'Robinhood Chain');

  /* ---- every chain ---- */
  const momo = { preset: 'momentum', window: '1d', cash: 100, network: 'solana', params: { minAgeMin: 0, minLiq: 1000, minVolH1: 0, trigger: 20 } };
  const sol = await api('/api/bots/backtest', { method: 'POST', cookie: fan.cookie, body: momo });
  const solBuys = sol.j && sol.j.trades ? sol.j.trades.filter((t) => t.side === 'buy') : [];
  check('a backtest on another chain replays that chain’s pools and no other: Solana’s mover is bought, never a Robinhood Chain pool', sol.status === 200 && sol.j.network === 'solana' && sol.j.networkName === 'Solana' && sol.j.batches === 3 && sol.j.to === S2
    && solBuys.length === 1 && solBuys[0].pool === SOLP.run && !sol.j.trades.some((t) => t.pool === POOLS.fresh || t.pool === POOLS.old), sol.status + ' ' + JSON.stringify(sol.j && { n: sol.j.network, b: sol.j.batches, t: sol.j.trades, why: sol.j.why }));
  check('  ...the chain’s own coin is not a token to trade (SOL up 30% is left alone)', !solBuys.some((t) => t.pool === SOLP.wsol));
  const liq = await api('/api/bots/backtest', { method: 'POST', cookie: fan.cookie, body: { preset: 'liqfollow', window: '1d', cash: 100, network: 'solana' } });
  check('  ...and it says where a sparse history leaves a rule out', liq.status === 200 && /a day apart, the dip and liquidity rules have no hour-ago reading and make no trades/.test(liq.j.assumptions));
  const odd = await api('/api/bots/backtest', { method: 'POST', cookie: fan.cookie, body: { preset: 'sniper', window: '1d', cash: 100, network: 'not-a-chain' } });
  check('  ...a chain it does not know is Robinhood Chain, never an error or another chain’s data', odd.status === 200 && odd.j.network === 'robinhood' && odd.j.cached === true);
  check('the hour-ago reading follows the data’s cadence: the newest reading at least that old, and nothing when none is', (() => {
    const st = PB.newState(100, 3), hist = new Map(), P = PB.normParams({ minLiq: 1000, trigger: 10, minAgeMin: 0 }, 'liqfollow'), t0 = 1e12, mk = (at, l) => PB.marketOf([{ pool: 'p1', base_addr: 'b', base_symbol: 'GROW', base_name: 'g', price_usd: 1, reserve_usd: l, vol_m5: 1, vol_h1: 1, chg_h1: 0, created_at: t0 - 864e5 }], at);
    const a = PB.step(st, P, t0, mk(t0, 10000), hist); PB.histAdd(hist, t0, mk(t0, 10000));
    const b = PB.step(st, P, t0 + 60 * MIN, mk(t0 + 60 * MIN, 13000), hist);                     // an hourly batch: the reading before is the one compared
    const st2 = PB.newState(100, 3), h2 = new Map(); PB.histAdd(h2, t0, mk(t0, 10000));
    const c = PB.step(st2, P, t0 + 24 * 60 * MIN, mk(t0 + 24 * 60 * MIN, 13000), h2);             // a day later: no reading to compare, so no trade
    return a.length === 0 && b.length === 1 && b[0].side === 'buy' && /in 60 minutes/.test(b[0].why) && c.length === 0;
  })());

  /* ---- a member's own strategies ---- */
  const mine0 = await api('/api/bots/strategies', { cookie: fan.cookie });
  const sv = await api('/api/bots/strategies', { method: 'POST', cookie: fan.cookie, body: { name: '  <i>Sol</i> movers  ', preset: 'momentum', params: Object.assign({ size: 1e9, tp: 5, bogus: 1 }, momo.params) } });
  check('a verified member saves their own strategy: named (cleaned), every rule clamped to its range, unknown ones dropped', mine0.status === 200 && mine0.j.strategies.length === 0 && mine0.j.max === 20 && sv.status === 200 && sv.j.name === 'iSol/i movers'
    && sv.j.params.entry === 'momentum' && sv.j.params.trigger === 20 && sv.j.params.size === cat.j.spec.size.max && sv.j.params.tp === 5 && !('bogus' in sv.j.params), sv.status + ' ' + JSON.stringify(sv.j));
  const mine1 = await api('/api/bots/strategies', { cookie: fan.cookie });
  const kept = mine1.j && mine1.j.strategies[0];
  check('  ...it is listed for them alone', mine1.j.strategies.length === 1 && kept.id === sv.j.id && kept.params.trigger === 20 && (await api('/api/bots/strategies', { cookie: admin.cookie })).j.strategies.length === 0);
  const own = await api('/api/bots/backtest', { method: 'POST', cookie: fan.cookie, body: { params: Object.assign({}, kept && kept.params, { size: 12.5, tp: 60 }), window: '1d', cash: 100, network: 'solana' } });
  check('  ...and backtests with no preset at all, on any chain: the rules alone decide', own.status === 200 && own.j.trades.some((t) => t.side === 'buy' && t.pool === SOLP.run) && own.j.params.entry === 'momentum', own.status + ' ' + JSON.stringify(own.j && own.j.trades));
  check('  ...a strategy needs a name', (await api('/api/bots/strategies', { method: 'POST', cookie: fan.cookie, body: { name: '   ', params: {} } })).status === 400);
  const cross = await api('/api/bots/strategies/' + sv.j.id, { method: 'DELETE', cookie: admin.cookie });
  check('  ...another member cannot delete it (404), its owner can', cross.status === 404 && (await api('/api/bots/strategies/' + sv.j.id, { method: 'DELETE', cookie: fan.cookie })).status === 200 && (await api('/api/bots/strategies', { cookie: fan.cookie })).j.strategies.length === 0);
  const tIns = db.prepare('INSERT INTO paper_strategies (user_id, name, params, created_at) VALUES (?,?,?,?)');
  for (let i = 0; i < 20; i++) tIns.run(fan.id, 'pb cap ' + i, JSON.stringify(PB.normParams({}, 'sniper')), Date.now());
  check('  ...twenty saved strategies at most (the next is 409)', (await api('/api/bots/strategies', { method: 'POST', cookie: fan.cookie, body: { name: 'one more', preset: 'sniper' } })).status === 409);

  /* ---- a paper bot, forward ---- */
  const nb0 = await api('/api/bots', { method: 'POST', cookie: newbie.cookie, body: { preset: 'sniper' } });
  check('a paper bot needs a verified member', nb0.status === 403 && nb0.j.needsProof === true, nb0.status);
  const nb = await api('/api/bots', { method: 'POST', cookie: fan.cookie, body: { preset: 'sniper', name: '<b>Sniper</b> one', cash: 250 } });
  check('a verified member starts one: it waits for the next batch, with the name cleaned', nb.status === 200 && nb.j.startsAfter === T + 50 * MIN && nb.j.name === 'bSniper/b one' && nb.j.cash === 250 && nb.j.network === 'robinhood', nb.status + ' ' + JSON.stringify(nb.j));
  const nbSol = await api('/api/bots', { method: 'POST', cookie: fan.cookie, body: { name: 'Sol momo', network: 'solana', params: momo.params, preset: 'momentum', cash: 100 } });
  const solId = nbSol.j && nbSol.j.id;
  const id = nb.j && nb.j.id;
  // the next batch: a brand-new pool appears
  const A6 = T + 60 * MIN, A7 = T + 70 * MIN;
  snap(A6, POOLS.late, 'PBLATE', 1, 30000, A6 - 5 * MIN); snap(A6, POOLS.old, 'PBOLD', 0.5, 50000, T - 30 * 864e5);
  setLatest(A6);
  await wait(2200);
  const l1 = await api('/api/bots', { cookie: fan.cookie });
  const b1 = l1.j && l1.j.bots.find((b) => b.id === id);
  check('  ...the next batch steps it: it bought the pool that appeared', b1 && b1.summary.at === A6 && b1.summary.open.length === 1 && b1.summary.open[0].pool === POOLS.late && b1.summary.cash === 250 - 12.5, JSON.stringify(b1 && b1.summary && { at: b1.summary.at, open: b1.summary.open.map((o) => o.sym), cash: b1.summary.cash }));
  check('  ...and it did not replay the history before it started (the fresh pool was not bought)', b1 && !b1.summary.open.some((o) => o.pool === POOLS.fresh));
  const bs0 = l1.j && l1.j.bots.find((b) => b.id === solId);
  check('a paper bot on another chain waits for THAT chain’s next batch: a Robinhood Chain batch does not step it', nbSol.status === 200 && nbSol.j.network === 'solana' && nbSol.j.startsAfter === S2 && bs0 && bs0.networkName === 'Solana' && bs0.summary.at == null && bs0.summary.open.length === 0, JSON.stringify(bs0 && bs0.summary && { at: bs0.summary.at }));
  const S3 = S2 + 60 * MIN;
  snapIns.run('solana', SOLP.run, S3, 1, 'PBSOLRUNmint', 'PBSOLRUN', 'PBSOLRUN token', 1.7, 400000, 50, 9000, 30, T - 40 * 864e5);
  setLatest(S3, 'solana');
  db.prepare('UPDATE users SET holder_verified_at = NULL WHERE id = ?').run(fan.id);
  await wait(2200);
  await api('/api/bots/catalog');   // any request may tick; the list itself is closed to an unverified account
  const heldBack = JSON.parse(db.prepare('SELECT state FROM paper_bots WHERE id = ?').get(solId).state);
  db.prepare('UPDATE users SET holder_verified_at = ? WHERE id = ?').run(Date.now(), fan.id);
  await wait(2200);
  const l2 = await api('/api/bots', { cookie: fan.cookie });
  const bs1 = l2.j && l2.j.bots.find((b) => b.id === solId);
  check('  ...its own chain’s next batch steps it, on that chain’s pools', bs1 && bs1.summary.at === S3 && bs1.summary.open.length === 1 && bs1.summary.open[0].pool === SOLP.run, JSON.stringify(bs1 && bs1.summary && { at: bs1.summary.at, open: bs1.summary.open.map((o) => o.sym) }));
  check('  ...and a bot whose owner is not verified does not trade: it waited until they were again', heldBack.at == null && Object.keys(heldBack.pos).length === 0, JSON.stringify({ at: heldBack.at }));
  snap(A7, POOLS.late, 'PBLATE', 2, 40000, A6 - 5 * MIN);
  setLatest(A7);
  await wait(2200);
  const d1 = await api('/api/bots/' + id, { cookie: fan.cookie });
  check('  ...the batch after: take profit, a sell in its trades, the value line two points long', d1.status === 200 && d1.j.summary.at === A7 && d1.j.summary.open.length === 0 && d1.j.trades.length === 2 && d1.j.trades[0].side === 'sell' && d1.j.trades[0].pnl > 0 && d1.j.equity.length === 2, JSON.stringify(d1.j && { at: d1.j.summary.at, t: d1.j.trades.map((t) => t.side) }));
  check('  ...another member cannot see it (404)', (await api('/api/bots/' + id, { cookie: admin.cookie })).status === 404);
  const stop = await api('/api/bots/' + id + '/stop', { method: 'POST', cookie: fan.cookie, body: {} });
  const res = await api('/api/bots/' + id + '/resume', { method: 'POST', cookie: fan.cookie, body: {} });
  const row = db.prepare('SELECT status, last_at FROM paper_bots WHERE id = ?').get(id);
  check('stop and resume: a resumed bot picks up at the newest batch, never trading the gap after the fact', stop.j.status === 'stopped' && res.j.status === 'running' && row.status === 'running' && row.last_at === A7);
  for (let i = 0; i < 3; i++) await api('/api/bots', { method: 'POST', cookie: fan.cookie, body: { preset: 'monkey' } });
  const six = await api('/api/bots', { method: 'POST', cookie: fan.cookie, body: { preset: 'monkey' } });
  check('five paper bots a member at most (the sixth is 409)', six.status === 409, six.status);
  const del = await api('/api/bots/' + id, { method: 'DELETE', cookie: fan.cookie });
  check('delete takes the bot and its trades', del.status === 200 && !db.prepare('SELECT 1 FROM paper_bots WHERE id = ?').get(id) && db.prepare('SELECT COUNT(*) n FROM paper_trades WHERE bot_id = ?').get(id).n === 0);
  db.prepare('UPDATE users SET holder_verified_at = NULL WHERE id = ?').run(fan.id);
  const delU = await api('/api/bots/' + solId, { method: 'DELETE', cookie: fan.cookie });
  db.prepare('UPDATE users SET holder_verified_at = ? WHERE id = ?').run(Date.now(), fan.id);
  check('  ...deleting your own stays open when you are no longer verified (nobody is left holding rows they cannot remove)', delU.status === 200 && !db.prepare('SELECT 1 FROM paper_bots WHERE id = ?').get(solId), delU.status);
  check('the data export carries the bots and the saved strategies, and account deletion clears both', /bots: db\.prepare\('SELECT id, name, preset, network, params/.test(LIB) && /strategies: db\.prepare\('SELECT id, name, params, created_at FROM paper_strategies WHERE user_id = \?'\)/.test(LIB) && /db\.prepare\('DELETE FROM paper_strategies WHERE user_id = \?'\)\.run\(uid\)/.test(LIB));

  /* ---- the page ---- */
  const page = await api('/paper');
  const HTML = PUB('paper.html'), JS = PUB('bots.js');
  check('/paper is a page', page.status === 200 && /<title>Paper Trading Bots and Backtests — Just Send It<\/title>/.test(page.text), page.status);
  check('  ...three tabs, Paper bots, Backtest and Perps (pretend positions, tests/perps.mjs), and no live trading bot anywhere on it: no tab, no panel, no “coming soon”', (HTML.match(/role="tab"/g) || []).length === 3 && /data-tab="paper"/.test(HTML) && /data-tab="backtest"/.test(HTML) && /data-tab="perps"/.test(HTML) && !/tab-live|pb-live|lv-body|Live bot|live trading|coming soon/i.test(HTML) && !/\/api\/bots\/live|loadLive|CAT\.live|Live bot|live trading/i.test(JS) && !/pb-live|pb-soon/.test(PUB('bots.css')));
  check('  ...a chain to pick on the backtest and on a new bot, filled from the catalog', /<select id="bt-network"><\/select>/.test(HTML) && /<select id="pb-new-network"><\/select>/.test(HTML) && /network: \$\('bt-network'\)\.value/.test(JS) && /network: \$\('pb-new-network'\)\.value/.test(JS) && /CAT\.networks\.map/.test(JS));
  check('  ...your own strategies: name and save the rules, pick one like a preset, delete with a second tap', /id="bt-save-name"/.test(HTML) && /<button class="btn btn-sm btn-ghost" id="bt-save" type="button" data-tip="[^"]{8,}">💾 Save strategy<\/button>/.test(HTML) && /id="bt-mine"/.test(HTML)
    && /J\('\/api\/bots\/strategies', \{ method: 'POST'/.test(JS) && /'mine:' \+ x\.id/.test(JS) && /btn\.dataset\.sure = '1'; btn\.textContent = 'Sure\?'/.test(JS));
  check('  ...signed out or unverified, the page locks: the gate says verified members only and the forms are hidden', /classList\.add\('pb-locked'\)/.test(JS) && /Paper Trading is for verified Send members only/.test(JS) && /\.pb-locked \.pb-panel > form, \.pb-locked \.pb-panel > details, \.pb-locked \.pb-list, \.pb-locked \.pb-tabs \{ display: none; \}/.test(PUB('bots.css')));
  check('  ...it says paper only, and nothing tells anyone to buy', /no money moves and no wallet is touched/.test(HTML) && /nothing here is advice or a reason to buy/.test(HTML) && !/\b(you should|go) buy\b/i.test(HTML + JS));
  check('the account menu links it, the export carries it, account deletion clears it', /href = '\/paper'/.test(PUB('auth.js')) && /paperBots: BOTS\.exportOf\(u\.id\)/.test(SRC) && /BOTS\.forget\(uid\)/.test(SRC));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to the end', false, e.message);
} finally {
  mdb.prepare("DELETE FROM mkt_pool_snap WHERE network = 'robinhood' AND base_symbol IN ('PBFRESH', 'PBOLD', 'PBLATE')").run();
  mdb.prepare("DELETE FROM mkt_pool_snap WHERE network = 'solana' AND base_addr IN ('PBSOLRUNmint', 'PBSOLWSOLmint')").run();
  if (prevSol) mdb.prepare("UPDATE mkt_state SET value = ?, at = ? WHERE name = 'pools:solana'").run(prevSol.value, prevSol.at);
  else mdb.prepare("DELETE FROM mkt_state WHERE name = 'pools:solana'").run();
  if (prevState) mdb.prepare("UPDATE mkt_state SET value = ?, at = ? WHERE name = 'pools:robinhood'").run(prevState.value, prevState.at);
  else mdb.prepare("DELETE FROM mkt_state WHERE name = 'pools:robinhood'").run();
  for (const id of made) {
    try { db.prepare('DELETE FROM paper_trades WHERE bot_id IN (SELECT id FROM paper_bots WHERE user_id = ?)').run(id); db.prepare('DELETE FROM paper_bots WHERE user_id = ?').run(id); db.prepare('DELETE FROM paper_strategies WHERE user_id = ?').run(id); } catch {}
    for (const t of ['sessions', 'notifications', 'identities', 'points_events']) { try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id); } catch {} }
    try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}
  }
  const left = db.prepare("SELECT COUNT(*) n FROM users WHERE username LIKE '\\_\\_pb\\_%' ESCAPE '\\'").get().n + mdb.prepare("SELECT COUNT(*) n FROM mkt_pool_snap WHERE base_symbol IN ('PBFRESH', 'PBOLD', 'PBLATE')").get().n;
  check('cleanup: no test user, bot or snapshot left', left === 0, left);
  db.close(); mdb.close();
}
let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
