/* ===== Market Data's News view: public news and scheduled releases, each story with its sources =====
   Owner, 2026-12-10: "Add the news code from the trading bot to the market data page as a secondary tab on the left with the
   other market data features." And: "Make sure all facts are correct and proven and proofs and sources are shown to users at
   the end of articles."

   The reading is the trading bot's collector (lib/news/, see collector.mjs): free public feeds, official bodies first, read
   slowly with plain GET requests under this site's own name, each site's robots.txt obeyed. A source that turns that name
   away is shown as failing and is never worked around.

   What "proven" can honestly mean here, and what the page says:
     - This site cannot check a claim. It can show who published it, when, and where to read the original. So every story
       ends with its sources: each one's name, kind (primary source, news outlet, index), its own time and a link.
     - A story is labelled by how it is backed: a primary source (the body's own document), several outlets, two, one, or an
       index only. Nothing is called confirmed because one outlet said it.
     - A headline is the publisher's own. An outlet's article and description are never served: they stay on its page. The
       text shown here is only ever a work of the US government (public domain), with a link to the original.
     - The level (calm, watch, high) says how much is going on by written rules. It is not a forecast and not advice.

   Storage: data/news.db, a file of its own. It holds what public feeds published and nothing about any visitor.
   It runs only where the collectors run; NEWS_COLLECT=0 switches it off alone, NEWS_COLLECT=1 on alone. */
'use strict';

const fs = require('node:fs');

const TICK_MS = 30e3;          // how often the reader looks for a source that is due (each source has its own beat: 5 to 60 minutes)
const VIEW_MS = 15e3;          // how long one built answer is served
const STORY_LIMIT = 200;

const TIERS = {
  1: { label: 'Primary source', what: 'The body’s own publication: a central bank, a regulator, a project or a company speaking for itself.' },
  2: { label: 'News outlet', what: 'A news outlet’s report. The outlet stands behind it, not this site.' },
  3: { label: 'Index', what: 'A data list or an index of headlines. It points at a report; it is not one.' },
};
const NOTE = 'Headlines are the publishers’ own words. This site shows who published a story, when, and where to read it. It does not check the claim itself. Not advice.';

function createNews(deps) {
  const { file, userAgent, enabled, rateLimit, clientIp } = deps;
  const log = deps.log || (() => {});
  const nowS = () => Math.floor(deps.now() / 1000);
  const L = {
    get collector() { return require('./news/collector.mjs'); },
    get store() { return require('./news/store.mjs'); },
    get fetch() { return require('./news/fetch.mjs'); },
  };
  let store = null, collector = null, timer = null, busy = false, stopped = false;
  let view = null, viewAt = 0;

  // the store opens where the reader runs, or where a file is already there to be read
  function open() {
    if (collector) return collector;
    if (!enabled() && !fs.existsSync(file)) return null;
    try {
      store = L.store.openStore(file);
      const gate = { last: (h) => (store.kvGet('hit:' + h) || { v: {} }).v.ms || 0, mark: (h, ms) => store.kvSet('hit:' + h, { ms }, Math.floor(ms / 1000)) };
      const cache = { get: (k) => { const r = store.kvGet(k); return r ? r.v : null; }, set: (k, v) => store.kvSet(k, v, nowS()) };
      const fetcher = deps.fetcher || L.fetch.makeFetcher({ allow: L.collector.allowedHosts(), userAgent: String(userAgent), gate, cache, hostGap: { 'api.gdeltproject.org': 8000 } });
      collector = new L.collector.NewsCollector({ store, fetcher, clock: nowS, log });
    } catch (e) { log('news: the store could not be opened: ' + (e && e.message)); store = null; collector = null; }
    return collector;
  }

  async function tick() {
    if (busy || stopped) return;
    const c = open();
    if (!c) return;
    busy = true;
    try { const r = await c.pass(); if (r.read || r.failed.length) view = null; }
    catch (e) { log('news: a pass failed: ' + (e && e.message)); }
    finally { busy = false; }
  }
  function start() {
    if (!enabled() || timer) return;
    stopped = false;
    timer = setInterval(() => { tick(); }, TICK_MS);
    timer.unref();
    setTimeout(() => { tick(); }, 5e3).unref();   // the first pass a few seconds after the server is up
  }
  function stop() {
    stopped = true;
    if (timer) { clearInterval(timer); timer = null; }
    if (collector) collector.stopping = true;
    try { if (store) store.close(); } catch {}
    store = null; collector = null; view = null;
  }

  // a scheduled release as the page shows it: its name, its time, whose schedule it is and where that schedule is
  const eventRow = (e) => ({ id: e.id, t: e.t, time_known: !!e.time_known, name: e.name, weight: e.importance_word || null, source: e.source || null, link: e.link || null, status: e.status });

  function latest() {
    const c = open();
    if (!c) return { on: false, why: 'The news reader is off on this server.', note: NOTE, stories: [], calendar: [], sources: [], schedules: [], topics: [], not_read: [], level: null };
    const t = deps.now();
    if (view && t - viewAt < VIEW_MS) return view;
    const j = c.latest(STORY_LIMIT), sig = c.signal(nowS());
    const all = j.sources.concat(j.schedules), tried = all.filter((s) => s.last_try !== null).length;
    view = {
      on: !!enabled(), times: 'seconds since 1970, UTC', written: j.written, note: NOTE,
      why: !enabled() ? 'The news reader is off on this server: this is what it last stored.' : tried >= all.length ? null : 'The first read is under way: sources are asked one at a time, slowly. ' + tried + ' of ' + all.length + ' so far.',
      level: { level: sig.level, reasons: sig.reasons, until: sig.until, next_event: sig.next_event, stablecoins: sig.stablecoins, sources_ok: sig.sources_ok, sources_total: sig.sources_total,
        what: 'How much is going on, by written rules: scheduled releases close by, well-backed stories, large listed hacks, a big dollar stablecoin off $1. Not a forecast, not advice.' },
      stories: j.stories,
      calendar: j.calendar.map(eventRow),
      sources: j.sources, schedules: j.schedules, topics: j.topics, tiers: TIERS, backing: L.collector.BACKING,
      not_read: j.not_read, keep_days: L.collector.KEEP_DAYS,
    };
    viewAt = t;
    return view;
  }

  function story(id) {
    const c = open();
    if (!c) return null;
    const s = c.story(id);
    return s ? { ...s, tiers: TIERS, note: NOTE } : null;
  }

  function api(req, res, p, url, send, bad) {
    if (req.method !== 'GET') return bad(res, 'not found', 404);
    if (rateLimit && !rateLimit('news:' + clientIp(req), 90, 60e3)) return bad(res, 'too many news reads: slow down', 429);
    try {
      if (p === '/api/news') return send(res, 200, latest());
      if (p === '/api/news/story') {
        const id = String(url.searchParams.get('id') || '');
        if (!/^[0-9a-f]{12}$/.test(id)) return bad(res, 'a story is named by twelve characters, 0-9 and a-f', 400);
        const s = story(id);
        return s ? send(res, 200, s) : bad(res, 'no such story: news is kept for ' + L.collector.KEEP_DAYS + ' days', 404);
      }
    } catch (e) { log('news: an answer failed: ' + (e && e.message)); return bad(res, 'the news could not be read', 502); }
    return bad(res, 'not found', 404);
  }

  // The admin page's Collected data: the same public answer as flat rows, times in milliseconds as that page reads them.
  function admin() {
    const j = latest(), ms = (t) => (Number.isFinite(t) ? t * 1000 : null);
    return {
      stories: (j.stories || []).map((s) => ({ at: ms(s.seen), title: s.title, backing: s.backing, sources: s.sources.map((x) => x.name).join(', '), sorting: s.impact, topics: (s.topics || []).join(', '), link: s.link })),
      sources: (j.sources || []).concat(j.schedules || []).map((s) => ({ at: ms(s.last_try), source: s.name, kind: TIERS[s.tier] ? TIERS[s.tier].label : 'Schedule', read: !!s.ok, answered_at: ms(s.last_ok), problem: s.error || null, items: s.items })),
    };
  }

  const status = () => { const c = open(); return c ? c.status() : null; };
  return { api, latest, story, admin, start, stop, status, tick, _open: open };
}

module.exports = { createNews, TIERS, NOTE };
