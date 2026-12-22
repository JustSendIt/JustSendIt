/* ===== lib/cfstats.js — Cloudflare's count for the site's numbers pop-up (owner, 2026-12-22) =====
   "more stats from CloudFlare while filtering out the bots like on Sendy.GG", over "the lifetime of the application".
   No server and no network: Cloudflare is a function here. What a browser family counts as, a day's row, the people
   filter, the zone found by name, the three questions and their windows, what a round keeps, and every way a read fails
   (said once, never thrown, the last good numbers kept, the token never in a message). The server's side of it, and the
   pop-up, are in tests/navstats.mjs. */
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT } from './_paths.mjs';
const require = createRequire(import.meta.url);
const CF = require(path.join(ROOT, 'lib', 'cfstats.js'));
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);

const DAY = 864e5, T0 = Date.parse('2026-12-22T15:30:20Z');
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const ZONE = 'b'.repeat(32), TOKEN = 'cfut_unit_test_token';
/* Cloudflare, as a function: every call is kept; `plan` says what to answer */
function world(plan = {}) {
  const seen = [];
  const res = (code, j) => ({ ok: code >= 200 && code < 300, status: code, json: async () => j });
  const fetch = async (url, init) => {
    const u = new URL(url), body = init && init.body ? JSON.parse(init.body) : null;
    seen.push({ method: init.method, path: u.pathname, name: u.searchParams.get('name'), auth: init.headers.authorization, q: body && body.query, v: body && body.variables });
    if (plan.throws) throw new TypeError('fetch failed');
    if (plan.http) return res(plan.http, { success: false, errors: [] });
    if (plan.errors) return res(200, { data: null, errors: plan.errors.map((message) => ({ message })) });
    if (u.pathname.endsWith('/zones')) return res(200, { success: true, errors: [], result: u.searchParams.get('name') === (plan.zone || 'example.com') ? [{ id: ZONE }] : [] });
    const q = body.query, z = {};
    if (plan.noZone) return res(200, { data: { viewer: { zones: [] } }, errors: null });
    if (/g:httpRequests1dGroups/.test(q)) z.g = (plan.roll || []).map(([date, map, pageViews, uniques]) => ({ dimensions: { date }, sum: { pageViews, browserMap: Object.entries(map).map(([uaBrowserFamily, n]) => ({ uaBrowserFamily, pageViews: n })) }, uniq: { uniques } }));
    const days = (list) => (list || []).map(([date, count, visits]) => ({ count, sum: { visits }, dimensions: { date } }));
    const split = (list) => (list || []).map(([k, count]) => ({ count, dimensions: { k } }));
    if (/wide:httpRequestsAdaptiveGroups/.test(q)) z.wide = days(plan.wide);
    if (/near:httpRequestsAdaptiveGroups/.test(q)) Object.assign(z, { near: days(plan.near), day: [{ count: plan.day24 || 0 }], week: [{ count: plan.week || 0, sum: { visits: plan.visits || 0 } }], country: split(plan.country), device: split(plan.device), browser: split(plan.browser), page: split(plan.page) });
    return res(200, { data: { viewer: { zones: [z] } }, errors: null });
  };
  return { seen, fetch, plan };
}
const d = (n) => dayOf(T0 - n * DAY);
const FULL = { roll: [[d(40), { Chrome: 30, MobileSafari: 8, Unknown: 90, ChromeHeadless: 12, GoogleBot: 20 }, 160, 70], [d(1), { Chrome: 10, Curl: 3 }, 13, 9], ['2027-01-01', { Chrome: 999 }, 999, 9], ['not a day', { Chrome: 999 }, 999, 9]],
  wide: [[d(20), 44, 30], [d(3), 51, 40]], near: [[d(3), 55, 41], [d(0), 7, 5]], day24: 61, week: 300, visits: 180,
  country: [['US', 150], ['DE', 0], ['X'.repeat(300), 2]], device: [['desktop', 200], ['mobile', 100]], browser: [['Chrome', 250]], page: [['/', 120], ['/market', 60]] };

try {
  /* ═══ whose browser ═══ */
  const people = ['Chrome', 'MobileSafari', 'ChromeMobile', 'Firefox', 'Edge', 'Safari', 'SamsungInternet', 'Opera', 'ChromeDerivative'];
  const not = ['Unknown', 'ChromeHeadless', 'Curl', 'GoogleBot', 'bingbot', 'AppleBot', 'PythonRequests', 'FacebookExternalHit', 'WhatsApp', 'Lighthouse', 'okhttp', 'Go-http-client', 'YandexSpider', 'Slackbot-LinkExpanding', 'Claude', '', '  ', null, undefined];
  check('a browser family is a person\'s when it names no bot, crawler, headless browser, script or link-preview fetcher — and "Unknown", or no name at all, is nobody',
    people.every(CF.isPeopleFamily) && !not.some(CF.isPeopleFamily), people.filter((p) => !CF.isPeopleFamily(p)).concat(not.filter(CF.isPeopleFamily)).join());
  const r40 = CF.rollupDay({ sum: { pageViews: 160, browserMap: [{ uaBrowserFamily: 'Chrome', pageViews: 30 }, { uaBrowserFamily: 'MobileSafari', pageViews: 8 }, { uaBrowserFamily: 'Unknown', pageViews: 90 }, { uaBrowserFamily: 'GoogleBot', pageViews: 20 }, null, { uaBrowserFamily: 'Firefox', pageViews: -4 }] }, uniq: { uniques: 70 } });
  check('a day\'s row: views are the page views of people\'s browsers only (38 of Cloudflare\'s 160), its own total and its addresses kept beside them; a row with nothing in it is 0 people and unknown totals (null), never a guess',
    JSON.stringify(r40) === JSON.stringify({ views: 38, all: 160, uniques: 70 }) && JSON.stringify(CF.rollupDay({})) === JSON.stringify({ views: 0, all: null, uniques: null }) && JSON.stringify(CF.rollupDay(null)) === JSON.stringify({ views: 0, all: null, uniques: null }), JSON.stringify(r40));
  const F = CF.PEOPLE_FILTER;
  check('the people filter: a page (html) answered 200 or 304 to a browser (Mozilla/…), from a visitor and not the site\'s own fetches — no headless or unknown browser, no curl, nothing that names a bot, a spider, a crawler, a preview or the site\'s own checker',
    /^requestSource:"eyeball",edgeResponseContentTypeName:"html",edgeResponseStatus_in:\[200,304\],userAgentBrowser_notin:\["ChromeHeadless","Unknown","Curl"\],userAgent_like:"Mozilla\/%",AND:\[/.test(F)
      && ['%bot%', '%Bot%', '%spider%', '%crawl%', '% Claude/%', '%Headless%', '%preview%', '%facebookexternalhit%', '%WhatsApp%', '%Lighthouse%'].every((p) => F.includes('{userAgent_notlike:"' + p + '"}')));

  /* ═══ a round ═══ */
  let clock = T0;
  const logs = [];
  const w = world(FULL);
  const c = CF.create({ readToken: async () => TOKEN + '\n', zoneName: 'www.example.com', fetch: w.fetch, api: 'http://cf.test/', now: () => clock, log: (m) => logs.push(m) });
  check('before the first read there is nothing to show, and nothing is made up', c.snapshot() === null && c.problem() === null && w.seen.length === 0);
  const [a, b] = await Promise.all([c.refresh(), c.refresh()]);
  const zones = w.seen.filter((r) => r.path.endsWith('/zones')), asks = w.seen.filter((r) => r.path.endsWith('/graphql'));
  check('one round: the zone is found by the site\'s name — the name itself, then its parent (www.example.com, example.com) — then three questions; two rounds asked for at once are one; every call carries the token',
    a.ok && b.ok && zones.map((r) => r.name).join() === 'www.example.com,example.com' && asks.length === 3 && w.seen.every((r) => r.auth === 'Bearer ' + TOKEN && (r.path === '/zones' || r.path === '/graphql')), JSON.stringify(w.seen.map((r) => [r.path, r.name])));
  const vars = Object.assign({}, ...asks.map((r) => r.v));
  check('  ...their windows: a year of daily rows (364 days back, to today); the exact filter from midnight 28 days back, and again from midnight six days back (a week with today), each up to now; the past 24 hours to the second',
    asks[0].v.from === d(364) && asks[0].v.to === d(0) && vars.wide === d(28) + 'T00:00:00Z' && vars.near === d(6) + 'T00:00:00Z' && vars.day === '2026-12-21T15:30:20Z' && asks.every((r) => r.v.zone === ZONE) && asks.slice(1).every((r) => r.v.to === '2026-12-22T15:30:20Z'), JSON.stringify(asks.map((r) => r.v)));
  check('  ...every per-request question is filtered to people, and asks only for totals by day, country, device, browser family and page',
    asks.slice(1).every((r) => (r.q.match(/httpRequestsAdaptiveGroups\(/g) || []).length === r.q.split(F).length - 1) && (asks[2].q.match(/httpRequestsAdaptiveGroups\(/g) || []).length === 7
      && [...asks[2].q.matchAll(/dimensions\{k:([A-Za-z]+)\}/g)].map((m) => m[1]).join() === 'clientCountryName,clientDeviceType,userAgentBrowser,clientRequestPath' && !w.seen.some((r) => /clientIP|clientRequestQuery/.test(r.q || '')));
  const s = c.snapshot();
  check('what a round keeps: the daily rows (a day after today, or one that is not a day, is dropped), the exact count by day with the past week\'s own read over the wider one, the past 24 hours, and the week\'s total and four lists (a row of 0 dropped, a long name cut)',
    s && s.okAt === T0 && JSON.stringify(s.rollup) === JSON.stringify({ [d(40)]: { views: 38, all: 160, uniques: 70 }, [d(1)]: { views: 10, all: 13, uniques: 9 } })
      && JSON.stringify(s.people) === JSON.stringify({ [d(20)]: { views: 44, visits: 30 }, [d(3)]: { views: 55, visits: 41 }, [d(0)]: { views: 7, visits: 5 } }) && s.views24h === 61
      && s.week.from === d(6) && s.week.to === d(0) && s.week.views === 300 && s.week.visits === 180 && JSON.stringify(s.week.countries) === JSON.stringify([['US', 150], ['X'.repeat(200), 2]])
      && JSON.stringify(s.week.devices) === JSON.stringify([['desktop', 200], ['mobile', 100]]) && JSON.stringify(s.week.pages) === JSON.stringify([['/', 120], ['/market', 60]]), JSON.stringify(s).slice(0, 600));

  /* ═══ the next rounds ═══ */
  clock = T0 + 20 * 60e3; w.seen.length = 0;
  w.plan.roll = [[d(1), { Chrome: 11 }, 14, 9]];
  await c.refresh();
  const s2 = c.snapshot();
  check('a later round the same day asks the zone\'s name again of nobody, and only the last three days of daily rows: the older days are kept as they were read, the near ones read again',
    !w.seen.some((r) => r.path === '/zones') && w.seen.length === 3 && w.seen[0].v.from === dayOf(clock - 3 * DAY) && s2.okAt === clock && s2.rollup[d(40)].views === 38 && s2.rollup[d(1)].views === 11, JSON.stringify([w.seen[0].v, s2.rollup]));
  clock = T0 + DAY + 60e3; w.seen.length = 0;
  await c.refresh();
  check('  ...and once a day the whole year is read again (a day Cloudflare no longer has drops out of this copy; the server\'s table keeps it)',
    w.seen[0].v.from === dayOf(clock - 364 * DAY) && !(d(40) in c.snapshot().rollup) && c.snapshot().rollup[d(1)].views === 11 && c.snapshot().people[d(20)].views === 44, JSON.stringify([w.seen[0].v, Object.keys(c.snapshot().rollup)]));

  /* ═══ a read that fails ═══ */
  const kept = JSON.stringify(c.snapshot());
  w.plan.errors = ['Authentication error', 'not authorized for that account'];
  const f1 = await c.refresh(), f2 = await c.refresh();
  check('Cloudflare\'s own words when it refuses: { ok: false, why }, said in the log once for the same reason, the last good numbers untouched — and never the token',
    !f1.ok && f1.why === 'Cloudflare said: Authentication error; not authorized for that account' && !f2.ok && c.problem() === f1.why && logs.length === 1 && logs[0] === '[cfstats] ' + f1.why && JSON.stringify(c.snapshot()) === kept && !logs.join().includes(TOKEN) && !f1.why.includes(TOKEN), JSON.stringify([f1, logs]));
  delete w.plan.errors; w.plan.http = 503;
  const f3 = await c.refresh();
  delete w.plan.http; w.plan.throws = true;
  const f4 = await c.refresh();
  delete w.plan.throws; w.plan.noZone = true;
  const f5 = await c.refresh();
  delete w.plan.noZone;
  const ok = await c.refresh();
  check('  ...an error status, a network that is down and a zone the token cannot read each say so and never throw; a good read after them clears the problem',
    f3.why === 'Cloudflare said: HTTP 503' && !f4.ok && /fetch failed/.test(f4.why) && f5.why === 'the token cannot read this zone\'s analytics' && ok.ok && c.problem() === null && logs.length === 4, JSON.stringify([f3, f4, f5, ok, logs.length]));

  /* ═══ the token and the zone ═══ */
  let tok = '';
  const w2 = world(FULL);
  const c2 = CF.create({ readToken: async () => { if (tok === 'throw') throw new Error('ENOENT'); return tok; }, zoneId: ZONE, fetch: w2.fetch, now: () => T0 });
  const e1 = await c2.refresh(); tok = 'throw';
  const e2 = await c2.refresh(); tok = 'first-token';
  const o1 = await c2.refresh(); tok = 'second-token';
  const o2 = await c2.refresh();
  check('the token is read at every round (a replaced file needs no restart): an empty one and an unreadable one are said and nothing is asked; with the zone\'s id given, its name is never looked up; the default address is Cloudflare\'s own API',
    e1.why === 'the token file is empty' && /^the token could not be read: ENOENT/.test(e2.why) && o1.ok && o2.ok && w2.seen.length === 6 && !w2.seen.some((r) => r.path.endsWith('/zones'))
      && w2.seen.slice(0, 3).every((r) => r.auth === 'Bearer first-token') && w2.seen.slice(3).every((r) => r.auth === 'Bearer second-token') && w2.seen.every((r) => r.path === '/client/v4/graphql'), JSON.stringify([e1, e2, w2.seen.map((r) => r.path + ' ' + r.auth)]));
  const w3 = world({ ...FULL, zone: 'another.org' });
  const c3 = CF.create({ readToken: async () => TOKEN, zoneName: 'play.sendrh.com', fetch: w3.fetch, now: () => T0 });
  const z1 = await c3.refresh();
  const c4 = CF.create({ readToken: async () => TOKEN, zoneName: 'localhost', fetch: w3.fetch, now: () => T0 });
  const z2 = await c4.refresh();
  check('a zone the token cannot see is named, with what the token needs — after the site\'s name and its parent were both tried (never a bare "com"); a name with no domain asks nothing',
    z1.why === 'the token cannot see the zone play.sendrh.com: it needs Zone > Analytics > Read on it' && w3.seen.map((r) => r.name).join() === 'play.sendrh.com,sendrh.com' && /^the token cannot see the zone localhost/.test(z2.why) && w3.seen.length === 2, JSON.stringify([z1, z2, w3.seen.map((r) => r.name)]));
} catch (e) {
  console.error('ERROR', e && e.stack);
  check('the suite ran to the end', false, e && e.message);
}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
