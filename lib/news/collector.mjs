// Collects public news and scheduled events that can move crypto and the wider markets, for Market Data's News view.
// (Owner, 2026-12-10: "Add the news code from the trading bot to the market data page as a secondary tab on the left with the
// other market data features." This is the trading bot's collector, news/collect.mjs, without its command line and its files.)
//
// It only reads. Plain GET requests, slowly, with no login, no key and no personal detail, under the site's own name.
// Text from the internet is data: it is cut, cleaned to plain text and stored. Nothing in it is ever run or obeyed.
//
// What this site shows of a story is decided here, in publicStory():
//   - the headline, as the publisher wrote it, and a link to the publisher's own page;
//   - who carried it (official sources first), each with its link and the time it gave (and whether that time is the
//     source's own, its day only, an index's, or missing: this site's clock is never passed off as a publisher's);
//   - how well it is backed: an official source, several outlets, two, one, or an index only;
//   - the text itself only when it is a work of the US government (public domain). No outlet's description or article
//     is ever served: a news outlet's words stay on the outlet's page.

import { KEEP_DAYS } from './store.mjs';
import { SOURCES, CALENDARS, DROPPED, GDELT_DOMAINS, allowedHosts, sourceById, publisherOf } from './sources.mjs';
import { parseFeed, parseDate } from './rss.mjs';
import { toLine, toText, safeLink, extractArticle, plainOnly } from './html.mjs';
import { TOPICS, passesGate } from './classify.mjs';
import { canonicalUrl, titleTokens, sameStory, buildStory, detailParagraphs, sha, SAME_STORY, BACKLOG_AGE_S } from './stories.mjs';
import { parseFedCalendar, parseFomcPage, parseBlsIcs, parseBlsPage, parseBea, mergeEvents, calendarView } from './calendar.mjs';
import { makeSignal, SIGNAL_RULES } from './signal.mjs';

const nowS = () => Math.floor(Date.now() / 1000);

const FEED_TYPES = 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5';
const JSON_TYPE = 'application/json, */*;q=0.5';
// How much public-domain text one story's page shows.
export // The banner every .gov page opens with is the site's furniture, not the release.
const GOV_BANNER = /^(an official website of the united states government|official websites use \.gov|secure \.gov websites use https|here[’']s how you know)/i;
const TEXT_PER_STORY = 12000;
// The words GDELT is asked about.
export const GDELT_QUERY = '(bitcoin OR ethereum OR cryptocurrency OR stablecoin) sourcelang:english';
// How a story is backed, in the page's words. The key is the story's `confidence`.
export const BACKING = {
  'official': { label: 'Primary source', what: 'Published by the body itself: the original is linked below.' },
  'several sources': { label: 'Several outlets', what: 'Carried by three or more separate outlets, each linked below.' },
  'two sources': { label: 'Two outlets', what: 'Carried by two separate outlets, each linked below.' },
  'one source': { label: 'One outlet', what: 'Carried by one outlet. No second source here has it yet.' },
  'aggregate only': { label: 'Index only', what: 'Known here only from an index or a data list, linked below. No outlet or official source here has it.' },
};

const parseJson = (text, what) => {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try { return JSON.parse(body); } catch { throw new Error(what + ' did not answer with JSON'); }
};
// "20261209T234500Z" (GDELT) to seconds.
const gdeltTime = (s) => { const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(s ?? '')); return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000) : null; };
const money = (v) => (v >= 1e9 ? '$' + (v / 1e9).toFixed(2).replace(/\.?0+$/, '') + ' billion' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1).replace(/\.0$/, '') + ' million' : '$' + Math.round(v).toLocaleString('en-US'));

export class NewsCollector {
  constructor({ store, fetcher, clock = nowS, log = () => {}, sources = SOURCES, calendars = CALENDARS, officialPages = true }) {
    Object.assign(this, { store, fetcher, clock, sources, calendars, officialPages });
    this.say = log;
    this.started = clock();
    this.passes = 0;
    this.lastPass = null;
    this.hosts = allowedHosts(sources, calendars);
  }

  log(line) { try { this.say(line); } catch { /* the log is a convenience */ } }

  // ---------------------------------------------------------------- reading one source: each returns { items, etag, lastModified, notModified }

  async readFeed(src, st) {
    const got = await this.fetcher.get(src.url, { accept: FEED_TYPES, etag: st?.etag, lastModified: st?.last_modified });
    if (got.notModified) return { notModified: true, items: [] };
    const feed = parseFeed(got.text, { base: src.url });
    // Only a work of the US government is kept in full: an outlet's article stays with the outlet, even when its feed carries it.
    const keepFull = !!src.us_gov;
    return { etag: got.etag, lastModified: got.lastModified, items: feed.items.map((i) => ({ title: i.title, link: i.link, key: i.guid, t: i.t, descr: i.description, full: keepFull ? i.content : '' })) };
  }

  // Treasury keeps one list of press releases per year.
  async readTreasury(src, st, now) {
    const year = new Date(now * 1000).getUTCFullYear();
    let got, current = true;
    try { got = await this.fetcher.get(src.url.replace('{year}', year), { accept: JSON_TYPE, etag: st?.etag, lastModified: st?.last_modified }); }
    catch (e) {
      if (e.status !== 404) throw e;            // early January: this year's list is not there yet
      current = false;
      got = await this.fetcher.get(src.url.replace('{year}', year - 1), { accept: JSON_TYPE });
    }
    if (got.notModified) return { notModified: true, items: [] };
    const data = parseJson(got.text, 'Treasury');
    const rows = Array.isArray(data?.items) ? data.items.slice(0, 60) : [];
    return { etag: current ? got.etag : null, lastModified: current ? got.lastModified : null,
      items: rows.map((r) => ({ title: toLine(String(r?.title ?? ''), 300), link: safeLink(String(r?.url ?? ''), 'https://home.treasury.gov/'), t: parseDate(String(r?.datetime ?? r?.date ?? '')), descr: '', full: '' })) };
  }

  async readFedReg(src, st) {
    const got = await this.fetcher.get(src.url, { accept: JSON_TYPE, etag: st?.etag, lastModified: st?.last_modified });
    if (got.notModified) return { notModified: true, items: [] };
    const data = parseJson(got.text, 'The Federal Register');
    const rows = Array.isArray(data?.results) ? data.results.slice(0, 40) : [];
    return { etag: got.etag, lastModified: got.lastModified, items: rows.map((r) => {
      const abstract = toText(String(r?.abstract ?? ''), { max: 6000 });
      const day = parseDate(String(r?.publication_date ?? ''));
      // The Federal Register comes out at 6 a.m. Eastern; the list gives the day only.
      return { title: toLine(String(r?.title ?? ''), 300), link: safeLink(String(r?.html_url ?? '')), t: day === null ? null : day + 11 * 3600, descr: abstract, full: abstract.length > 200 ? abstract : '', extra: { time_kind: 'day' } };
    }) };
  }

  // DeFiLlama's list of hacks. Each row becomes a short factual line; the amount goes along for the level.
  async readHacks(src, st, now) {
    const got = await this.fetcher.get(src.url, { accept: JSON_TYPE, etag: st?.etag, lastModified: st?.last_modified });
    if (got.notModified) return { notModified: true, items: [] };
    const data = parseJson(got.text, 'DeFiLlama');
    if (!Array.isArray(data)) throw new Error('DeFiLlama did not answer with a list');
    const items = [];
    for (const r of data) {
      const t = Number(r?.date);
      if (!Number.isFinite(t) || t < now - KEEP_DAYS * 86400 || t > now + 86400) continue;
      const name = toLine(String(r?.name ?? ''), 80);
      if (!name) continue;
      const amount = Number.isFinite(r?.amount) && r.amount > 0 ? r.amount : null;
      const technique = toLine(String(r?.technique ?? r?.classification ?? ''), 80);
      const chains = (Array.isArray(r?.chain) ? r.chain : []).slice(0, 3).map((c) => toLine(String(c), 30)).filter(Boolean).join(', ');
      const about = toText(String(r?.description ?? ''), { max: 3000 });
      const tail = [technique, chains].filter(Boolean).join('; ');
      const proof = safeLink(String(r?.source ?? ''));
      items.push({
        title: amount ? name + ': about ' + money(amount) + ' lost in a hack or exploit' : name + ': security incident reported',
        link: proof ?? 'https://defillama.com/hacks',
        key: 'hack:' + (r?.defillamaId ? String(r.defillamaId).slice(0, 40) : name) + ':' + t,
        solo: true, t, descr: about || ('Listed by DeFiLlama' + (tail ? ' (' + tail + ').' : '.')), full: '',
        extra: { amount_usd: amount, technique: technique || null, chains: chains || null, listed_link: proof, time_kind: 'day' },   // the list dates a hack by its day
      });
    }
    return { etag: got.etag, lastModified: got.lastModified, items };
  }

  // The price of the big dollar stablecoins. Not a story: a reading kept for the level.
  async readPegs(src, st, now) {
    const got = await this.fetcher.get(src.url, { accept: JSON_TYPE });
    const coins = parseJson(got.text, 'DeFiLlama')?.coins;
    if (!coins || typeof coins !== 'object') throw new Error('DeFiLlama sent no prices');
    const pegs = {};
    for (const c of Object.values(coins).slice(0, 10)) {
      const sym = toLine(String(c?.symbol ?? ''), 10).toUpperCase();
      if (!/^[A-Z0-9]{2,10}$/.test(sym) || !(c?.price > 0.2 && c.price < 5) || !Number.isFinite(c?.timestamp)) continue;
      pegs[sym] = { price: c.price, at: Math.min(Math.floor(c.timestamp), now) };
    }
    if (!Object.keys(pegs).length) throw new Error('DeFiLlama sent no usable price');
    this.store.kvSet('pegs', pegs, now);
    return { items: [], count: Object.keys(pegs).length };
  }

  // GDELT: headlines from a short list of large newsrooms. Only the headline and the link are kept from these.
  async readGdelt(src) {
    const url = src.url + '?query=' + encodeURIComponent(GDELT_QUERY) + '&mode=artlist&format=json&maxrecords=250&timespan=6h&sort=datedesc';
    const got = await this.fetcher.get(url, { accept: JSON_TYPE });
    const data = parseJson(got.text, 'GDELT');
    const items = [];
    for (const a of Array.isArray(data?.articles) ? data.articles.slice(0, 250) : []) {
      const domain = String(a?.domain ?? '').toLowerCase().replace(/^www\./, '');
      if (!Object.hasOwn(GDELT_DOMAINS, domain) || String(a?.language ?? '') !== 'English') continue;
      const link = safeLink(String(a?.url ?? ''));
      // GDELT spaces out punctuation ("401 ( k )"): close it up again.
      const title = toLine(String(a?.title ?? ''), 300).replace(/\s+([,.:;!?)%])/g, '$1').replace(/([($])\s+/g, '$1');
      if (!link || !title) continue;
      // the time is when GDELT's index saw the page, not when the newsroom published it
      items.push({ title, link, t: gdeltTime(a?.seendate), descr: '', full: '', extra: { name: GDELT_DOMAINS[domain] + ' (via GDELT)', tier: 3, publisher: domain, time_kind: 'index' } });
    }
    return { items };
  }

  read(src, st, now) {
    switch (src.kind) {
      case 'feed': return this.readFeed(src, st);
      case 'treasury': return this.readTreasury(src, st, now);
      case 'fedreg': return this.readFedReg(src, st);
      case 'hacks': return this.readHacks(src, st, now);
      case 'pegs': return this.readPegs(src, st, now);
      case 'gdelt': return this.readGdelt(src, st, now);
      default: return this.readCalendar(src, st, now);
    }
  }

  // ---------------------------------------------------------------- the calendar

  async readCalendar(src, st, now) {
    const d = new Date(now * 1000);
    if (src.kind === 'cal-bls-next' && d.getUTCMonth() < 10) return { items: [], count: 0, skipped: true };     // only needed in November and December
    const url = src.url.replace('{nextyear}', d.getUTCFullYear() + 1);
    const got = await this.fetcher.get(url, { accept: src.page ? 'text/html, */*;q=0.5' : '*/*', etag: st?.etag, lastModified: st?.last_modified });
    if (got.notModified) return { notModified: true, items: [] };
    let events;
    if (src.kind === 'cal-fed') events = parseFedCalendar(parseJson(got.text, 'The Fed calendar'));
    else if (src.kind === 'cal-fomc') events = parseFomcPage(got.text);
    else if (src.kind === 'cal-bls') events = parseBlsIcs(got.text);
    else if (src.kind === 'cal-bls-next') events = parseBlsPage(got.text);
    else if (src.kind === 'cal-bea') events = parseBea(parseJson(got.text, 'The BEA schedule'));
    else throw new Error('unknown kind of source: ' + src.kind);
    if (!events.length) throw new Error('the schedule came back with no events this reader knows');
    this.store.replaceEvents(src.id, events, now);
    return { etag: got.etag, lastModified: got.lastModified, items: [], count: events.length };
  }

  events(from, to) { return mergeEvents([this.store.events(from, to)]); }

  // ---------------------------------------------------------------- items into stories

  recentStories(now) {
    if (!this.recent) this.recent = this.store.recentStories(now - KEEP_DAYS * 86400);
    return this.recent;
  }

  // Build the story again from its items. Returns the story.
  rebuild(id, now) {
    const before = this.store.story(id);
    const story = buildStory(id, this.store.itemsOf(id));
    // The moment a story first counted as high-impact (it may get there later, when a second outlet carries it).
    story.high_since = story.impact === 'high' ? (before?.impact === 'high' ? before.high_since ?? before.seen : now) : null;
    const tokens = titleTokens(story.title);
    this.store.putStory(story, tokens, now);
    if (this.recent) {
      const have = this.recent.find((r) => r.id === id);
      if (have) { have.tokens = tokens; have.t = story.t; } else this.recent.push({ id, t: story.t, tokens });
    }
    return story;
  }

  // Store what one source gave. Returns how many items were new. `catchUp` marks a read that follows a long gap (or is the
  // first ever): whatever it brings that is already old is stored as backlog, and the level dates it from when it was
  // published instead of from when it was read.
  ingest(src, rawItems, now, { catchUp = false } = {}) {
    let added = 0;
    const myPublisher = (raw) => raw.extra?.publisher ?? publisherOf(src.id);
    for (const raw of rawItems.slice(0, 250)) {
      const title = toLine(String(raw?.title ?? ''), 300);
      if (!title) continue;
      const link = raw.link ? safeLink(String(raw.link)) : null;
      const descr = typeof raw.descr === 'string' ? plainOnly(raw.descr.slice(0, 8000)) : '';
      // A time from outside is data: none, or one well in the future, becomes "now" (when it was first seen here), and the
      // item is marked as carrying no time of its source's, so the page never passes this site's clock off as the publisher's.
      // A time still ahead (a status page dates planned work by its start) is the source's own, and is shown as that.
      const timed = Number.isFinite(raw.t) && raw.t <= now + 3600, ahead = Number.isFinite(raw.t) && !timed && raw.t <= now + 366 * 86400;
      const t = timed ? Math.min(Math.floor(raw.t), now) : now;
      if (t < now - KEEP_DAYS * 86400) continue;
      const given = [...(src.topics ?? []), ...(raw.extra?.topics ?? [])];
      if (src.gate && !passesGate(title, descr, given)) continue;              // a general news feed: only what touches our subject
      const canon = raw.solo ? null : canonicalUrl(link);
      const id = sha(src.id + '|' + (raw.key ?? canon ?? title)).slice(0, 16);
      if (this.store.item(id)) continue;
      // The same page seen before (through another feed) is the same story; so is a near-identical headline in the last two days.
      let story = canon ? this.store.storyOfCanon(canon) : null;
      const tokens = titleTokens(title);
      if (!story && !raw.solo && !src.status) {
        for (const r of this.recentStories(now)) {
          if (Math.abs(r.t - t) > SAME_STORY.window_s || !sameStory(tokens, r.tokens)) continue;
          // Headlines are compared across outlets only: one outlet's own look-alike titles ("Market Notice 21 September",
          // "Market Notice 22 September") are different stories. The same page from one outlet is caught by its address above.
          if (this.store.itemsOf(r.id).some((it) => (it.extra?.publisher ?? publisherOf(it.source)) === myPublisher(raw))) continue;
          story = r.id;
          break;
        }
      }
      if (!story) story = sha(id).slice(0, 12);
      const full = typeof raw.full === 'string' && raw.full.length > 200 ? plainOnly(raw.full.slice(0, 60000)) : null;
      const extra = { ...(raw.extra ?? {}) };
      if (ahead) { extra.time_kind = 'ahead'; extra.t_given = Math.floor(raw.t); } else if (!timed) extra.time_kind = 'none';
      if (catchUp && now - t > BACKLOG_AGE_S) extra.backlog = true;
      if (!this.store.addItem({ id, story, source: src.id, url: link, canon, title, t, seen: now, descr, full, extra })) continue;
      this.rebuild(story, now);
      added++;
    }
    return added;
  }

  // The full text of new US government releases. These are public-domain works, a handful a day; each page is asked for
  // once, slowly, and only when robots.txt allows: at most three a pass, the ones that matter most first, and only releases
  // from the last seven days. News outlets' article pages are never fetched.
  async fillOfficial(now, max = 3) {
    if (!this.officialPages) return 0;
    let n = 0, got = 0;
    const rank = { high: 0, medium: 1, low: 2 };
    const wanted = this.store.storiesSeenSince(now - 48 * 3600).filter((s) => s.t >= now - 7 * 86400 && s.tier === 1).sort((a, b) => rank[a.impact] - rank[b.impact] || b.t - a.t);
    for (const s of wanted) {
      if (n >= max || this.stopping) break;
      if (s.detail_kind === 'full' || s.routine) continue;
      const lead = this.store.itemsOf(s.id).find((it) => { const src = sourceById(it.source); return src?.us_gov && src.kind !== 'fedreg' && it.url && !it.full; });
      if (!lead || this.store.kvGet('page:' + lead.id)) continue;
      this.store.kvSet('page:' + lead.id, { tried: now }, now);
      n++;
      try {
        const page = await this.fetcher.get(lead.url, { accept: 'text/html, */*;q=0.5' });
        const art = extractArticle(page.text);
        const paras = art.ok ? art.paragraphs.filter((p) => !GOV_BANNER.test(p)) : [];
        if (paras.length) { this.store.setFull(lead.id, paras.join('\n\n').slice(0, 60000)); this.rebuild(s.id, this.clock()); got++; }
      } catch { /* the headline stays as it is; the page is not asked for again */ }
    }
    return got;
  }

  // ---------------------------------------------------------------- one pass

  due(src, st, now, minAge) {
    if (!st || !st.last_try || st.last_try > now + 5) return true;             // never read, or the clock went backwards
    if (st.fails > 0 || minAge === null || src.kind.startsWith('cal-')) return now >= (st.next_due ?? 0);   // a source in trouble is left alone until its time
    return now - st.last_try >= Math.min(minAge, src.every);
  }

  async pass({ minAge = null } = {}) {
    const began = this.clock();
    this.recent = null;
    // The first source of every site first, then the second of each, so two requests to one site are far apart.
    const seenHost = {};
    const queue = [...this.sources, ...this.calendars].map((s, i) => { const h = s.url.split('/')[2]; seenHost[h] = (seenHost[h] ?? 0) + 1; return { s, i, k: seenHost[h] }; })
      .sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.s);
    const done = [], failed = [];
    let added = 0;
    for (const src of queue) {
      if (this.stopping) break;
      const now = this.clock(), st = this.store.feed(src.id);
      if (!this.due(src, st, now, minAge)) continue;
      try {
        const r = await this.read(src, st, now);
        // The first read of a source, or the first after six hours away, is a catch-up: most of what it brings is old news.
        const catchUp = !st?.last_ok || now - st.last_ok > 6 * 3600;
        // one source's items in one transaction: one write to the disk, not hundreds
        const n = r.items?.length ? this.store.tx(() => this.ingest(src, r.items, this.clock(), { catchUp }))() : 0;
        added += n;
        this.store.noteFeed(src.id, { etag: r.notModified ? st?.etag : r.etag, last_modified: r.notModified ? st?.last_modified : r.lastModified, last_try: now, last_ok: now,
          next_due: now + src.every, fails: 0, error: null, items: r.notModified || r.skipped ? null : (r.count ?? r.items.length), added: n });
        done.push(src.id + (r.notModified ? ' =' : ' ' + (r.count ?? r.items.length) + (n ? '/+' + n : '')));
      } catch (e) {
        // In trouble: wait twice as long each time (at most six hours), and at least as long as the site asked for.
        const fails = (st?.fails ?? 0) + 1;
        const wait = Math.min(6 * 3600, src.every * 2 ** Math.min(fails, 6));
        this.store.noteFeed(src.id, { etag: st?.etag, last_modified: st?.last_modified, last_try: now, last_ok: null,
          next_due: Math.max(now + wait, e.until ? Math.ceil(e.until / 1000) : 0), fails, error: e.message });
        failed.push(src.id + ': ' + e.message);
      }
    }
    if (!done.length && !failed.length) return { done, failed, added, read: 0 };
    let pages = 0;
    try { pages = await this.fillOfficial(this.clock()); } catch { /* never fatal */ }
    const now = this.clock();
    this.store.prune(now);
    this.passes++;
    this.lastPass = { t: now, read: done.length, failed: failed.length, added, pages, took_s: now - began };
    this.store.kvSet('last_pass', this.lastPass, now);                         // kept, so a later run that finds nothing due can still say when the last real pass was
    if (added || pages || failed.length) this.log('news: read ' + done.length + ' sources, ' + added + ' new items' + (pages ? ', ' + pages + ' official pages' : '') + (failed.length ? '; failed ' + failed.join('; ') : ''));
    return { done, failed, added, read: done.length };
  }

  // ---------------------------------------------------------------- what the page is given

  sourceRows(list, feeds) {
    return list.map((s) => {
      const f = feeds[s.id];
      return { id: s.id, name: s.name, tier: s.tier, what: s.what, every_s: s.every, ok: !!f && f.fails === 0 && f.last_ok !== null, last_ok: f?.last_ok ?? null, last_try: f?.last_try ?? null,
        error: f?.error ?? null, items: f?.items ?? null, next_try: f?.next_due ?? null };
    });
  }

  // The level: calm, watch or high, with its reasons. How much is going on, never a reason to buy or sell.
  signal(now) {
    const pegs = this.store.kvGet('pegs')?.v ?? {};
    const sig = makeSignal({ now, stories: this.store.storiesUpdatedSince(now - 86400), events: this.events(now - 86400, now + 30 * 86400), pegs });
    const feeds = this.store.feeds();
    const ok = this.sources.filter((s) => { const f = feeds.find((x) => x.id === s.id); return f && f.fails === 0 && f.last_ok !== null; }).length;
    return { written: now, ...sig, sources_ok: ok, sources_total: this.sources.length, stablecoins: pegs, rules: SIGNAL_RULES };
  }

  // Whether the text held for a story may be shown: only the full text of a work of the US government.
  textOf(s, maxChars = TEXT_PER_STORY) {
    if (!s || s.detail_kind !== 'full' || !s.detail_from) return null;
    const it = this.store.item(s.detail_from), src = it ? sourceById(it.source) : null;
    if (!it?.full || !src?.us_gov) return null;
    const d = detailParagraphs(it.full, maxChars);
    d.paragraphs = d.paragraphs.filter((p) => !GOV_BANNER.test(p));
    return d.paragraphs.length ? { paragraphs: d.paragraphs, cut: d.cut, source: src.name, link: it.url ?? null } : null;
  }

  // One story as the page may show it (see the top of this file). `full` adds the public-domain text and the listed facts.
  publicStory(s, { full = false } = {}) {
    const text = this.textOf(s);
    const out = {
      id: s.id, t: s.t, seen: s.seen, title: s.title, link: s.link,
      // t_kind says whose time t is: the source's own ('own'), its day only ('day'), an index's ('index'), the source's own but
      // still ahead ('ahead': planned work), or none given
      sources: s.sources.map((x) => { const k = x.t_kind ?? 'own', t = k === 'ahead' ? x.t_given : x.t; return { id: x.id, name: x.name, tier: x.tier, link: x.link ?? null, t: k !== 'none' && Number.isFinite(t) ? t : null, t_kind: k }; }),
      timed: s.sources.some((x) => !['none', 'ahead'].includes(x.t_kind ?? 'own')),   // false: the story's own time is when it was first seen here
      tier: s.tier, independent: s.independent, confidence: s.confidence, backing: BACKING[s.confidence]?.label ?? s.confidence,
      topics: s.topics, coins: s.coins, impact: s.impact, impact_why: s.impact_why, routine: !!s.routine, has_text: !!text,
    };
    if (!full) return out;
    out.backing_what = BACKING[s.confidence]?.what ?? null;
    if (text) { out.text = text.paragraphs; out.text_cut = text.cut; out.text_source = text.source; out.text_link = text.link; }
    // A row of the hacks list: what the list itself says, each figure the list's own.
    const hack = this.store.itemsOf(s.id).find((it) => it.source === 'defillama-hacks');
    if (hack) out.listed = { by: 'DeFiLlama', link: 'https://defillama.com/hacks', amount_usd: Number.isFinite(hack.extra?.amount_usd) ? hack.extra.amount_usd : null,
      technique: hack.extra?.technique ?? null, chains: hack.extra?.chains ?? null, source_link: hack.extra?.listed_link ?? null };
    return out;
  }

  story(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{12}$/.test(id)) return null;
    const s = this.store.story(id);
    return s ? this.publicStory(s, { full: true }) : null;
  }

  latest(limit = 200) {
    const now = this.clock(), feeds = Object.fromEntries(this.store.feeds().map((f) => [f.id, f]));
    return {
      written: now,
      sources: this.sourceRows(this.sources, feeds),
      schedules: this.sourceRows(this.calendars, feeds),
      topics: TOPICS,
      stories: this.store.latest(limit).map((s) => this.publicStory(s)),
      calendar: calendarView(this.events(now - 4 * 86400, now + 31 * 86400), now),
      not_read: DROPPED,
    };
  }

  status() {
    const now = this.clock(), feeds = Object.fromEntries(this.store.feeds().map((f) => [f.id, f]));
    const all = [...this.sources, ...this.calendars];
    return {
      written: now, started: this.started, passes: this.passes, last_pass: this.lastPass ?? this.store.kvGet('last_pass')?.v ?? null, requests: this.fetcher.calls,
      sources_total: all.length, sources_ok: all.filter((s) => feeds[s.id] && feeds[s.id].fails === 0 && feeds[s.id].last_ok !== null).length,
      failing: all.filter((s) => feeds[s.id]?.fails > 0).map((s) => ({ id: s.id, error: feeds[s.id].error, fails: feeds[s.id].fails, next_try: feeds[s.id].next_due })),
      ...this.store.counts(now), db_bytes: this.store.bytes(), keep_days: KEEP_DAYS,
    };
  }
}

export { allowedHosts, SOURCES, CALENDARS, KEEP_DAYS };
