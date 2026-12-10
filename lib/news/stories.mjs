// Turns separate feed items into stories: the same story from several outlets becomes one story with several sources.
// Nothing here talks to the network or the database: items in, a story out.

import { createHash } from 'node:crypto';
import { topicsOf, coinsOf, toneOf, impactOf, isRateDecision, isRoutineStatus } from './classify.mjs';

// A catch-up read (the first read of a source, or the first after hours away) brings old items: those older than this are "backlog".
export const BACKLOG_AGE_S = 1800;
import { paragraphsOf } from './html.mjs';
import { sourceById, publisherOf } from './sources.mjs';

export const sha = (s) => createHash('sha1').update(String(s)).digest('hex');

// Parts of an address that only track where a click came from.
const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|ref|ref_src|ref_url|source|src|cmpid|cmp|ncid|at_\w+|ito|taid|sref|guccounter|guce_\w+|smid|s_cid|partner|feed|rss|output|outputtype|amp|share|yptr|tsrc|icid|ocid|__twitter_impression|_ga|igshid|spm|trk)$/i;

// One spelling for an address, so the same page reached two ways is seen as the same page. Returns "host/path?query" or null.
export function canonicalUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|amp|mobile)\./, '');
  let path = u.pathname.replace(/\/{2,}/g, '/').replace(/\/(amp|index\.html?)\/?$/i, '/').replace(/\/+$/, '');
  const keep = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const query = keep.map(([k, v]) => `${k}=${v}`).join('&');
  return `${host}${path}${query ? `?${query}` : ''}`.slice(0, 600);
}

const STOP = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'as', 'at', 'by', 'with', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'has', 'have', 'had',
  'its', 'it', 'this', 'that', 'these', 'those', 'after', 'amid', 'say', 'says', 'said', 'will', 'would', 'could', 'may', 'might', 'into', 'about', 'than', 'how', 'why', 'what',
  'here', 'but', 'not', 'his', 'her', 'their', 'our', 'your', 'you', 'we', 'they', 'he', 'she', 'who', 'which', 'when', 'where', 'while', 'just', 'now', 'still', 'also']);
const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, tn: 1e12, trillion: 1e12 };

// The words of a title that carry its meaning, in one spelling: small words dropped, endings trimmed, "$1.5 billion" and
// "$1.5B" both written 1500000000. Returns a sorted list with no repeats.
export function titleTokens(title) {
  let s = String(title ?? '').slice(0, 400).toLowerCase();
  // An outlet's name stuck on the end ("... - CoinDesk", "... | Reuters") is not part of the headline.
  s = s.replace(/\s+[|\u{2013}\u{2014}-]\s+[^|\u{2013}\u{2014}-]{2,30}$/u, (tail) => (tail.trim().split(/\s+/).length <= 4 ? '' : tail));
  s = s.replace(/(?<![a-z0-9.])\$?\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(thousand|million|billion|trillion|bn|mn|tn|[kmbt])?(?![a-z0-9])/g, (whole, num, unit) => {
    const v = Number(num.replace(/,/g, '')) * (SCALE[unit ?? ''] ?? 1);
    return Number.isFinite(v) ? ` ${Math.round(v * 100) / 100} ` : ' ';
  });
  const out = new Set();
  for (let w of s.split(/[^a-z0-9.%&]+/)) {
    w = w.replace(/^[.&]+|[.&]+$/g, '');
    if (!w || STOP.has(w)) continue;
    if (/^[a-z]/.test(w)) {
      if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
      else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
      else if (w.length > 4 && w.endsWith('es')) w = w.slice(0, -2);
      else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
      if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
    }
    if (w.length > 1 || /\d/.test(w)) out.add(w);
  }
  return [...out].sort();
}

export const SAME_STORY = { min_tokens: 4, window_s: 48 * 3600, near_identical: 0.8, shared_min: 4, contained: 0.75, overlap: 0.5 };

// Are two headlines the same story? True when they are nearly word-for-word the same, or when one is mostly contained in
// the other and they share at least four meaningful words. Headlines whose numbers disagree are never the same story
// (one may give more numbers than the other, but every number in the shorter list must be in the longer one).
export function sameStory(a, b) {
  if (a.length < SAME_STORY.min_tokens || b.length < SAME_STORY.min_tokens) return false;
  const A = new Set(a);
  let inter = 0;
  for (const w of b) if (A.has(w)) inter++;
  const union = a.length + b.length - inter, jaccard = inter / union, contained = inter / Math.min(a.length, b.length);
  const numsA = a.filter((w) => /^\d/.test(w)), numsB = b.filter((w) => /^\d/.test(w));
  const [few, many] = numsA.length <= numsB.length ? [numsA, numsB] : [numsB, numsA];
  if (few.length && !few.every((n) => many.includes(n))) return false;
  return jaccard >= SAME_STORY.near_identical || (inter >= SAME_STORY.shared_min && contained >= SAME_STORY.contained && jaccard >= SAME_STORY.overlap);
}

const CONFIDENCE = ['aggregate only', 'one source', 'two sources', 'several sources'];

// One story from the items that tell it. `items` are rows as kept in the store:
//   { id, source, url, title, t, seen, descr, full, extra: { name?, tier?, amount_usd?, publisher?, topics? } }
// The story is written from its lead item: the one from the most official source, then the earliest.
export function buildStory(id, items) {
  const rows = items.map((it) => {
    const src = sourceById(it.source);
    return { ...it, tier: it.extra?.tier ?? src?.tier ?? 3, name: it.extra?.name ?? src?.name ?? it.source, src, publisher: it.extra?.publisher ?? publisherOf(it.source) };
  }).sort((a, b) => a.tier - b.tier || a.t - b.t || (a.id < b.id ? -1 : 1));
  const lead = rows[0];
  // Sources: one line per outlet, most official first.
  const sources = [], seenPub = new Set();
  for (const r of rows) {
    if (seenPub.has(r.publisher)) continue;
    seenPub.add(r.publisher);
    sources.push({ id: r.source, name: r.name, tier: r.tier, link: r.url ?? null, t: r.t, t_kind: r.extra?.time_kind ?? 'own', t_given: r.extra?.t_given ?? null });
  }
  const independent = sources.filter((s) => s.tier <= 2).length;
  const official = sources.some((s) => s.tier === 1);
  const given = [...new Set(rows.flatMap((r) => [...(r.src?.topics ?? []), ...(r.extra?.topics ?? [])]))];
  const topics = topicsOf(lead.title, lead.descr, given);
  const status = !!lead.src?.status;
  const routine = status && isRoutineStatus(lead.title, lead.descr);
  if (status && !routine && ['coinbase-status', 'kraken-status'].includes(lead.source) && !topics.includes('exchange')) topics.splice(0, topics.length, ...topicsOf(lead.title, lead.descr, [...given, 'exchange']));
  const amount = rows.map((r) => r.extra?.amount_usd).find((v) => Number.isFinite(v)) ?? null;
  const imp = impactOf({ tier: lead.tier, topics, independent, title: lead.title, description: lead.descr, routine, amount_usd: amount, rate_decision: rows.some((r) => isRateDecision(r.source, r.title)),
    status, cap: lead.src?.cap ?? null, composed: lead.src?.kind === 'hacks' });
  // Detail: the full text, kept only for a work of the US government (the collector keeps no other). An outlet's own
  // description is used for sorting and never shown, so a story carries no summary and no background text of this site's.
  const fullRow = rows.find((r) => r.full && r.full.length > 200);
  const detail_kind = fullRow ? 'full' : null;
  return {
    id,
    t: Math.min(...rows.map((r) => r.t)),
    seen: Math.min(...rows.map((r) => r.seen)),
    title: lead.title,
    link: lead.url ?? sources.find((s) => s.link)?.link ?? null,
    sources,
    tier: lead.tier,
    independent,
    confidence: official ? 'official' : CONFIDENCE[Math.min(independent, 3)],
    topics,
    coins: coinsOf(lead.title, lead.descr),
    impact: imp.impact,
    impact_points: imp.points,
    impact_why: imp.why,
    tone: toneOf(lead.title, lead.descr),
    has_detail: !!detail_kind,
    detail_kind,
    detail_from: fullRow?.id ?? null,
    amount_usd: amount,
    routine,
    // True when every item behind this story was old news at the moment it was first read (see BACKLOG_AGE_S): the signal
    // then counts its windows from when the story was published, not from when it was read.
    backlog: rows.every((r) => !!r.extra?.backlog),
  };
}

// The detail of a story as plain paragraphs, cut to a budget. Returns { paragraphs, cut }.
export function detailParagraphs(text, maxChars = 8000) {
  const all = paragraphsOf(text);
  const out = [];
  let used = 0;
  for (const p of all) {
    if (used + p.length > maxChars && out.length) return { paragraphs: out, cut: true };
    out.push(p.length > maxChars ? p.slice(0, maxChars) : p);
    used += p.length;
  }
  return { paragraphs: out, cut: false };
}
