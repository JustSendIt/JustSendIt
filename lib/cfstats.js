'use strict';
/* ===== Cloudflare's numbers for the site's numbers pop-up ===================================================
   Owner, 2026-12-22: "update the stats tracker with more stats from CloudFlare while filtering out the bots like on
   Sendy.GG", then: "Create a cloudflare token that covers Sendrh.com and use that to show accurate user data stats over
   the lifetime of the application being live."

   Cloudflare serves the site, so it has counted every request since the day the domain was put behind it, which is
   longer ago than the site's own counter (server.js countVisit, from 2026-10-13). This file reads that record through
   Cloudflare's GraphQL Analytics API. Read-only: it needs a token with Zone > Analytics > Read on the site's zone and
   nothing else, and it asks for totals only (no address, no request line, nobody's row).

   Two of Cloudflare's datasets, because they keep different things for different lengths of time:

     httpRequests1dGroups          one row a day, kept 365 days. Page views split by browser family, which is how the
                                   bots are left out of the old days: a family that is not a person's browser
                                   (NOT_PEOPLE: "Unknown", headless Chrome, curl, anything named a bot) is not counted.
     httpRequestsAdaptiveGroups    every request, kept about 30 days, filtered by PEOPLE_FILTER: a page served to a
                                   browser and answered 200 or 304, never to a crawler, a headless browser, a script or
                                   the site's own checks. The same filter sendy.gg uses (game/gate/stats.mjs), with
                                   curl and the link-preview fetchers added. Gives the day's page views and visits, the
                                   past 24 hours, and the past week by country, device, browser and page.

   Every figure is Cloudflare's own. A read that fails says why (problem()) and changes nothing: the last good numbers
   stay, and the caller decides when they are too old to show. Nothing here is a default: no token, no reads. */
const API = 'https://api.cloudflare.com/client/v4';
const DAY = 864e5;
const ROLLUP_DAYS = 364;     // httpRequests1dGroups: notOlderThan is 365 days and 1 hour (read from the zone's settings, 2026-12-22)
const ROLLUP_NEAR_DAYS = 3;  // a past day's row is final within a day or so: after the first whole read, only these are asked again
const WIDE_DAYS = 28;        // the adaptive dataset's widest window that is safely inside its 31 days
const NEAR_DAYS = 7;         // the past week (today and the six days before it) asked on its own, so its counts are not sampled
const TOP = 12;              // rows asked for in each breakdown (the caller shows fewer)

/* Not a person's browser. The site's own counter leaves out the same words (server.js VISIT_BOT); here they are read
   against Cloudflare's browser family ("ChromeHeadless", "Curl", "AppleBot", "Unknown" and so on). */
const NOT_PEOPLE = /unknown|bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|curl|wget|python|node|undici|axios|go-?http|java|okhttp|headless|lighthouse|pagespeed|uptime|pingdom|monitor|http|libwww|scrap|fetch|claude/i;
const isPeopleFamily = (name) => { const s = String(name == null ? '' : name).trim(); return !!s && !NOT_PEOPLE.test(s); };

const PEOPLE_FILTER =
  'requestSource:"eyeball",edgeResponseContentTypeName:"html",edgeResponseStatus_in:[200,304],userAgentBrowser_notin:["ChromeHeadless","Unknown","Curl"],userAgent_like:"Mozilla/%",' +
  'AND:[{userAgent_notlike:"%bot%"},{userAgent_notlike:"%Bot%"},{userAgent_notlike:"%spider%"},{userAgent_notlike:"%crawl%"},{userAgent_notlike:"% Claude/%"},' +
  '{userAgent_notlike:"%Headless%"},{userAgent_notlike:"%preview%"},{userAgent_notlike:"%facebookexternalhit%"},{userAgent_notlike:"%WhatsApp%"},{userAgent_notlike:"%Lighthouse%"}]';

const int = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : null; };   // nothing there is unknown (null), never 0
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const timeOf = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const midnight = (ms) => dayOf(ms) + 'T00:00:00Z';   // a window that opened mid-day would count part of its first day

/* A day's row of httpRequests1dGroups → { views, all, uniques }: views are the page views of people's browsers, all is
   Cloudflare's own pageViews (bots included), uniques its distinct addresses (bots included: kept for the admin page,
   never shown as people). */
function rollupDay(g) {
  const sum = (g && g.sum) || {};
  const map = Array.isArray(sum.browserMap) ? sum.browserMap : [];
  let views = 0;
  for (const b of map) if (b && isPeopleFamily(b.uaBrowserFamily)) views += int(b.pageViews) || 0;
  return { views, all: int(sum.pageViews), uniques: int(g && g.uniq && g.uniq.uniques) };
}

/* @param o.readToken  async () => the API token (read each round, so a replaced file needs no restart)
   @param o.zoneId     the zone's id, when the operator set it; otherwise it is looked up by o.zoneName once
   @param o.zoneName   the site's domain ("sendrh.com")
   @param o.fetch      (url, init) => Response (the caller adds its User-Agent and a time limit)
   @param o.api        another base address, for the tests' stand-in */
function create(o) {
  o = o || {};
  const api = String(o.api || API).replace(/\/+$/, '');
  const f = o.fetch || globalThis.fetch;
  const clock = o.now || Date.now;
  const log = o.log || (() => {});
  let zone = /^[0-9a-f]{32}$/i.test(String(o.zoneId || '')) ? String(o.zoneId) : null;
  let snap = null, why = null, fullAt = 0, busy = null;

  async function call(token, url, body) {
    const r = await f(url, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => null);
    const errs = j && Array.isArray(j.errors) ? j.errors.map((e) => e && e.message).filter(Boolean) : [];
    if (!r.ok || !j || errs.length) throw new Error('Cloudflare said: ' + (errs.join('; ') || 'HTTP ' + r.status).slice(0, 300));
    return j;
  }
  async function findZone(token) {
    if (zone) return zone;
    const name = String(o.zoneName || '').toLowerCase().replace(/[^a-z0-9.-]/g, '');
    const labels = name.split('.').filter(Boolean);
    // the site's own name first, then each parent of it down to the registered domain (www.sendrh.com → sendrh.com)
    for (let i = 0; i + 2 <= labels.length; i++) {
      const j = await call(token, api + '/zones?name=' + encodeURIComponent(labels.slice(i).join('.')));
      const z = Array.isArray(j.result) ? j.result[0] : null;
      if (z && /^[0-9a-f]{32}$/i.test(String(z.id))) { zone = String(z.id); return zone; }
    }
    throw new Error('the token cannot see the zone ' + (name || '(no name given)') + ': it needs Zone > Analytics > Read on it');
  }
  async function ask(token, query, variables) {
    const j = await call(token, api + '/graphql', { query, variables });
    const z = j.data && j.data.viewer && Array.isArray(j.data.viewer.zones) ? j.data.viewer.zones[0] : null;
    if (!z) throw new Error('the token cannot read this zone\'s analytics');
    return z;
  }

  async function round() {
    let token = '';
    try { token = String(await o.readToken() || '').trim(); } catch (e) { throw new Error('the token could not be read: ' + ((e && e.message) || e)); }
    if (!token) throw new Error('the token file is empty');
    const z = await findZone(token);
    const t = clock(), today = dayOf(t);
    const whole = !fullAt || t - fullAt >= DAY || !snap;
    const part = (alias, args, body) => alias + ':httpRequestsAdaptiveGroups(' + args + '){' + body + '}';
    const by = (alias, dim) => part(alias, 'limit:' + TOP + ',filter:{datetime_geq:$near,datetime_lt:$to,' + PEOPLE_FILTER + '},orderBy:[count_DESC]', 'count dimensions{k:' + dim + '}');
    const days = (alias, from) => part(alias, 'limit:40,filter:{datetime_geq:' + from + ',datetime_lt:$to,' + PEOPLE_FILTER + '},orderBy:[date_ASC]', 'count sum{visits} dimensions{date}');
    const [roll, wide, near] = await Promise.all([
      ask(token, 'query($zone:String!,$from:Date!,$to:Date!){viewer{zones(filter:{zoneTag:$zone}){g:httpRequests1dGroups(limit:400,filter:{date_geq:$from,date_leq:$to},orderBy:[date_ASC]){dimensions{date} sum{pageViews browserMap{uaBrowserFamily pageViews}} uniq{uniques}}}}}',
        { zone: z, from: dayOf(t - (whole ? ROLLUP_DAYS : ROLLUP_NEAR_DAYS) * DAY), to: today }),
      ask(token, 'query($zone:String!,$wide:Time!,$to:Time!){viewer{zones(filter:{zoneTag:$zone}){' + days('wide', '$wide') + '}}}',
        { zone: z, wide: midnight(t - WIDE_DAYS * DAY), to: timeOf(t) }),
      ask(token, 'query($zone:String!,$near:Time!,$day:Time!,$to:Time!){viewer{zones(filter:{zoneTag:$zone}){' +
          days('near', '$near') + part('day', 'limit:1,filter:{datetime_geq:$day,datetime_lt:$to,' + PEOPLE_FILTER + '}', 'count') +
          part('week', 'limit:1,filter:{datetime_geq:$near,datetime_lt:$to,' + PEOPLE_FILTER + '}', 'count sum{visits}') +
          by('country', 'clientCountryName') + by('device', 'clientDeviceType') + by('browser', 'userAgentBrowser') + by('page', 'clientRequestPath') + '}}}',
        { zone: z, near: midnight(t - (NEAR_DAYS - 1) * DAY), day: timeOf(t - DAY), to: timeOf(t) }),
    ]);
    const rollup = whole ? {} : { ...snap.rollup };
    for (const g of roll.g || []) { const d = g && g.dimensions && g.dimensions.date; if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today) rollup[d] = rollupDay(g); }
    const people = snap ? { ...snap.people } : {};
    for (const g of [...(wide.wide || []), ...(near.near || [])]) {   // the past week last: its counts are the unsampled ones
      const d = g && g.dimensions && g.dimensions.date;
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today) people[d] = { views: int(g.count) || 0, visits: int(g.sum && g.sum.visits) };
    }
    const rows = (list) => (list || []).map((g) => [String((g.dimensions && g.dimensions.k) == null ? '' : g.dimensions.k).slice(0, 200), int(g.count) || 0]).filter((r) => r[1] > 0);
    const wk = (near.week || [])[0] || {};
    if (whole) fullAt = t;
    snap = {
      okAt: t, rollup, people,
      views24h: (near.day || []).reduce((a, g) => a + (int(g.count) || 0), 0),
      week: { from: dayOf(t - (NEAR_DAYS - 1) * DAY), to: today, views: int(wk.count) || 0, visits: int(wk.sum && wk.sum.visits),
        countries: rows(near.country), devices: rows(near.device), browsers: rows(near.browser), pages: rows(near.page) },
    };
  }

  return {
    /* One round of reads. Never throws: { ok: true } or { ok: false, why }. Two rounds never run at once. */
    refresh() {
      if (!busy) busy = round().then(() => { why = null; return { ok: true }; }, (e) => {
        const m = String((e && e.message) || e).slice(0, 400);
        if (m !== why) log('[cfstats] ' + m);   // said once, not every round
        why = m;
        return { ok: false, why: m };
      }).finally(() => { busy = null; });
      return busy;
    },
    /* The last good numbers, or null before the first: { okAt, rollup: { day: { views, all, uniques } },
       people: { day: { views, visits } }, views24h, week: { from, to, views, visits, countries, devices, browsers, pages } }. */
    snapshot: () => snap,
    problem: () => why,
  };
}

module.exports = { create, PEOPLE_FILTER, NOT_PEOPLE, isPeopleFamily, rollupDay };
