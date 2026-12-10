// The news level: calm, watch or high. How much is going on, by rules written out below, each with its number.
//
// It came from the owner's trading bot, where it only ever made a bot more careful. On this site it is information: it is
// never a reason to buy or sell, and nothing here guesses where prices will go.
// Nothing in this file talks to the network or the database: readings in, a signal out.

import { ELLIPSIS } from './html.mjs';

export const SIGNAL_RULES = {
  event_before_min: 30,        // a top-importance release this close ahead is "high" ...
  event_after_min: 30,         // ... and stays "high" this long after its time
  event_watch_hours: 24,       // a top-importance release this close ahead is "watch"
  medium_event_min: 30,        // a medium-importance release within this long, before or after, is "watch"
  story_window_min: 90,        // a high-impact story counts for this long after it was first seen (or after it became high-impact)
  story_max_age_hours: 6,      // ... and only while the story itself is no older than this (old news read late is not news)
  story_sources: 2,            // "high" needs this many independent tier-1/2 sources, or an official source; fewer is "watch"
  hack_high_usd: 100e6,        // a hack this large on DeFiLlama's list is "high" ...
  hack_watch_usd: 20e6,        // ... this large is "watch"
  hack_window_hours: 24,       // ... for this long after this collector first saw it
  hack_max_age_days: 3,        // ... and only if the hack itself is no older than this (an old hack newly listed is not news)
  peg_high_pct: 1.0,           // USDT or USDC this far from $1 is "high"
  peg_watch_pct: 0.5,          // ... this far is "watch"
  peg_max_age_min: 30,         // a price reading older than this is ignored
  trouble_stories: 3,          // this many separate medium-or-high stories about hacks or exchange trouble ...
  trouble_window_min: 60,      // ... first seen within this long is "watch"
  stale_after_min: 30,         // a signal file older than this should be treated as "unknown" by whoever reads it
};

const RANK = { calm: 0, watch: 1, high: 2 };
const eastern = (t) => new Date(t * 1000).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
const mins = (s) => { const m = Math.round(Math.abs(s) / 60); return m >= 120 ? Math.round(m / 60) + ' hours' : m === 1 ? '1 minute' : m + ' minutes'; };
const money = (v) => (v >= 1e9 ? '$' + (v / 1e9).toFixed(v >= 1e10 ? 0 : 1) + ' billion' : '$' + Math.round(v / 1e6) + ' million');
const short = (s, n = 90) => (s.length > n ? s.slice(0, n - 1).trimEnd() + ELLIPSIS : s);

// now: seconds. stories: story records (each with seen, impact, independent, tier, title, topics, amount_usd, t, backlog, and
// high_since when the collector noted the moment it became high-impact). events: calendar events. pegs: { USDT: { price, at } }.
// A story marked backlog was already old when it was first read (the collector's first run, or its first read after hours
// away). Nobody can say when such a story became known, so its windows are counted from when it was published, not from
// when it was read: a decision from an hour ago still counts for a while, last week's news does not.
export function makeSignal({ now, stories = [], events = [], pegs = {}, rules = SIGNAL_RULES } = {}) {
  const found = [];                                         // { level, text, until }
  const add = (level, text, until) => found.push({ level, text, until });
  const R = rules;

  // ---- scheduled releases
  for (const e of events) {
    if (!Number.isFinite(e?.t)) continue;
    const dt = e.t - now;
    if (e.importance === 3) {
      if (e.time_known && dt <= R.event_before_min * 60 && dt > 0) add('high', e.name + ' is due at ' + eastern(e.t) + ' Eastern (in ' + mins(dt) + ').', e.t + R.event_after_min * 60);
      else if (e.time_known && dt <= 0 && -dt <= R.event_after_min * 60) add('high', e.name + ' came out ' + mins(dt) + ' ago.', e.t + R.event_after_min * 60);
      else if (dt > 0 && dt <= R.event_watch_hours * 3600) add('watch', e.name + ' is due ' + eastern(e.t) + ' Eastern' + (e.time_known ? '' : ' (time not confirmed)') + '.', e.t + R.event_after_min * 60);
    } else if (e.importance === 2 && e.time_known && Math.abs(dt) <= R.medium_event_min * 60) {
      add('watch', dt > 0 ? e.name + ' is due at ' + eastern(e.t) + ' Eastern (in ' + mins(dt) + ').' : e.name + ' came out ' + mins(dt) + ' ago.', e.t + R.medium_event_min * 60);
    }
  }

  // ---- stories
  let trouble = 0, troubleUntil = 0;
  for (const s of stories) {
    if (!s || !Number.isFinite(s.seen) || !Number.isFinite(s.t)) continue;
    const first = s.backlog ? Math.min(s.t, s.seen) : s.seen;
    const since = s.backlog ? first : Math.max(s.seen, s.high_since ?? 0);
    // A story known only from a data list (no official source, no outlet) is left to that list's own rule below.
    const sourced = s.tier === 1 || (s.independent ?? 0) >= 1;
    if (s.impact === 'high' && sourced && now - since <= R.story_window_min * 60 && now >= since && now - s.t <= R.story_max_age_hours * 3600) {
      const n = s.independent ?? 1;
      const strong = s.tier === 1 || n >= R.story_sources;
      const who = s.tier === 1 ? 'an official source' : n + (n === 1 ? ' source' : ' sources');
      add(strong ? 'high' : 'watch', 'High-impact story from ' + who + ': "' + short(String(s.title)) + '"', since + R.story_window_min * 60);
    }
    const isTrouble = (s.topics ?? []).some((t) => t === 'hacks' || t === 'exchange');
    if ((s.impact === 'high' || s.impact === 'medium') && isTrouble && now - first <= R.trouble_window_min * 60 && now >= first) {
      trouble++;
      troubleUntil = Math.max(troubleUntil, first + R.trouble_window_min * 60);
    }
    // A large hack on DeFiLlama's list.
    const listed = (s.sources ?? []).some((x) => x.id === 'defillama-hacks');
    if (listed && Number.isFinite(s.amount_usd) && now - first <= R.hack_window_hours * 3600 && now >= first && first - s.t <= R.hack_max_age_days * 86400) {
      const until = first + R.hack_window_hours * 3600, what = short(String(s.title), 70) + ' (about ' + money(s.amount_usd) + ').';
      if (s.amount_usd >= R.hack_high_usd) add('high', 'Large hack on DeFiLlama\'s list: ' + what, until);
      else if (s.amount_usd >= R.hack_watch_usd) add('watch', 'Hack on DeFiLlama\'s list: ' + what, until);
    }
  }
  if (trouble >= R.trouble_stories) add('watch', trouble + ' separate stories about hacks or exchange trouble in the last ' + R.trouble_window_min + ' minutes.', troubleUntil);

  // ---- stablecoin prices
  for (const sym of ['USDT', 'USDC']) {
    const p = pegs?.[sym];
    if (!p || !Number.isFinite(p.price) || !Number.isFinite(p.at) || now - p.at > R.peg_max_age_min * 60 || p.at > now + 300) continue;
    const off = Math.abs(p.price - 1) * 100;
    if (off >= R.peg_high_pct) add('high', sym + ' is ' + off.toFixed(1) + '% away from $1.', p.at + R.peg_max_age_min * 60);
    else if (off >= R.peg_watch_pct) add('watch', sym + ' is ' + off.toFixed(1) + '% away from $1.', p.at + R.peg_max_age_min * 60);
  }

  const level = found.reduce((m, f) => (RANK[f.level] > RANK[m] ? f.level : m), 'calm');
  const mine = found.filter((f) => f.level === level).sort((a, b) => b.until - a.until);
  const others = level === 'high' ? found.filter((f) => f.level !== level) : [];
  // The next release worth knowing about: the next top-importance one, else the next medium one.
  const ahead = events.filter((e) => Number.isFinite(e?.t) && e.t > now).sort((a, b) => a.t - b.t);
  const next = ahead.find((e) => e.importance === 3) ?? ahead.find((e) => e.importance === 2) ?? null;
  return {
    level,
    reasons: level === 'calm' ? ['Nothing on the list right now.'] : [...new Set([...mine, ...others].map((f) => f.text))].slice(0, 8),
    until: level === 'calm' ? null : mine[0].until,
    next_event: next ? { name: next.name, t: next.t, importance: next.importance, time_known: !!next.time_known } : null,
  };
}
