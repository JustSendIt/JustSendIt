// Reads RSS 2.0, RSS 1.0 (RDF) and Atom feeds into plain items. No outside parts: a small reader written for this job.
//
// A feed is text from outside. Every field is cut to a sane length, every piece of markup is reduced to plain text,
// and a link is kept only when it is a plain http(s) address. Nothing in a feed is ever run.

import { toText, toLine, safeLink, decodeEntities } from './html.mjs';

const MAX_FEED = 2_500_000;
const MAX_FIELD = 400_000;        // one element's raw text; longer is cut before any work is done on it

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
  january: 0, february: 1, march: 2, april: 3, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
// Hours behind (-) or ahead (+) of UTC for the zone names feeds still use.
const ZONES = { ut: 0, utc: 0, gmt: 0, z: 0, est: -5, edt: -4, cst: -6, cdt: -5, mst: -7, mdt: -6, pst: -8, pdt: -7, et: null, bst: 1, cet: 1, cest: 2 };

// US Eastern time for a given wall clock: how many minutes it is behind UTC on that day (300 in winter, 240 in summer).
export function easternOffsetMin(y, mo, d, h = 12) {
  // Daylight time runs from the second Sunday of March to the first Sunday of November, changing at 2 a.m.
  const nthSunday = (month, n) => { const first = new Date(Date.UTC(y, month, 1)).getUTCDay(); return 1 + ((7 - first) % 7) + (n - 1) * 7; };
  const start = Date.UTC(y, 2, nthSunday(2, 2), 2), end = Date.UTC(y, 10, nthSunday(10, 1), 2), wall = Date.UTC(y, mo, d, h);
  return wall >= start && wall < end ? 240 : 300;
}

// A date as feeds write them, to whole seconds since 1970 (UTC). Null when it cannot be read.
// A time with no zone is taken as UTC. "ET" means US Eastern on that day.
export function parseDate(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim().slice(0, 80);
  if (!s) return null;
  let y, mo, d, h = 0, mi = 0, sec = 0, off = 0, m;
  // 2026-12-09T14:30:00Z, 2026-12-09 14:30, 2026-12-09T14:30:00.123+0530, 2026-12-09
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?)?\s*(Z|[+-]\d{2}:?\d{2}|[+-]\d{2})?$/i.exec(s))) {
    [y, mo, d] = [+m[1], +m[2] - 1, +m[3]];
    if (m[4] !== undefined) [h, mi, sec] = [+m[4], +m[5], +(m[6] ?? 0)];
    const z = m[7];
    if (z && !/^z$/i.test(z)) { const zz = z.replace(':', ''); off = (zz[0] === '-' ? -1 : 1) * (+zz.slice(1, 3) * 60 + +(zz.slice(3, 5) || 0)); }
  } else if ((m = /^(?:[A-Za-z]{3,9},?\s+)?(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{2,4})(?:[\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(?:(am|pm|a\.m\.|p\.m\.))?\s*([A-Za-z]{1,5}|[+-]\d{2}:?\d{2})?$/i.exec(s))) {
    // Wed, 09 Dec 2026 14:30:00 +0000 / 9 Dec 26 14:30 EST
    [d, y] = [+m[1], +m[3]];
    mo = MONTHS[m[2].toLowerCase()];
    if (m[4] !== undefined) [h, mi, sec] = [+m[4], +m[5], +(m[6] ?? 0)];
    const half = m[7]?.toLowerCase().replace(/\./g, '');
    if (half === 'pm' && h < 12) h += 12; else if (half === 'am' && h === 12) h = 0;
    off = m[8];
  } else if ((m = /^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:[\s,]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(?:(am|pm|a\.m\.|p\.m\.))?\s*([A-Za-z]{1,5}|[+-]\d{2}:?\d{2})?$/i.exec(s))) {
    // December 9, 2026 2:30 PM ET
    [d, y] = [+m[2], +m[3]];
    mo = MONTHS[m[1].toLowerCase()];
    if (m[4] !== undefined) [h, mi, sec] = [+m[4], +m[5], +(m[6] ?? 0)];
    const half = m[7]?.toLowerCase().replace(/\./g, '');
    if (half === 'pm' && h < 12) h += 12; else if (half === 'am' && h === 12) h = 0;
    off = m[8];
  } else return null;
  if (mo === undefined || y === undefined) return null;
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (typeof off === 'string') {
    const z = off.toLowerCase();
    if (/^[+-]/.test(z)) { const zz = z.replace(':', ''); off = (zz[0] === '-' ? -1 : 1) * (+zz.slice(1, 3) * 60 + +(zz.slice(3, 5) || 0)); }
    else if (z === 'et') off = -easternOffsetMin(y, mo, d, h);
    else if (Object.hasOwn(ZONES, z)) off = ZONES[z] * 60;
    else return null;                             // a zone this reader does not know: better no time than a wrong one
  } else if (off === undefined) off = 0;
  if (y < 1990 || y > 2100 || mo < 0 || mo > 11 || d < 1 || d > 31 || h > 24 || mi > 59 || sec > 60 || Math.abs(off) > 14 * 60) return null;
  const t = Date.UTC(y, mo, d, h, mi, sec) - off * 60000;
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

// ---------------------------------------------------------------- finding elements (reads forward only; no slow patterns)

const isNameEnd = (c) => c === 32 || c === 9 || c === 10 || c === 13 || c === 62 || c === 47;

// The first <name ...>...</name> (or <name ... />) at or after `from`: { open, inner, end } or null. Names are matched as written, case ignored.
function element(xml, lower, name, from = 0) {
  const needle = '<' + name;
  let at = from;
  for (;;) {
    const a = lower.indexOf(needle, at);
    if (a < 0) return null;
    at = a + needle.length;
    if (!isNameEnd(lower.charCodeAt(at))) continue;
    const gt = lower.indexOf('>', at);
    if (gt < 0) return null;
    const open = xml.slice(a, Math.min(gt + 1, a + 2000));
    if (lower.charCodeAt(gt - 1) === 47) return { open, inner: '', end: gt + 1 };            // <link ... />
    // The closing tag is looked for outside any CDATA block that follows.
    let pos = gt + 1, close = -1;
    for (;;) {
      const c = lower.indexOf('</' + name, pos);
      if (c < 0) break;
      const cd = lower.indexOf('<![cdata[', pos);
      if (cd >= 0 && cd < c) { const ce = lower.indexOf(']]>', cd + 9); if (ce < 0) break; pos = ce + 3; continue; }
      close = c;
      break;
    }
    if (close < 0) return null;
    const endGt = lower.indexOf('>', close);
    return { open, inner: xml.slice(gt + 1, Math.min(close, gt + 1 + MAX_FIELD)), end: endGt < 0 ? xml.length : endGt + 1 };
  }
}

function elements(xml, lower, name, limit) {
  const out = [];
  let at = 0;
  while (out.length < limit) {
    const e = element(xml, lower, name, at);
    if (!e) break;
    out.push(e);
    at = e.end;
  }
  return out;
}

const attrOf = (open, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(open);
  return m ? decodeEntities(m[1] ?? m[2] ?? '') : null;
};

// The text inside an XML element: CDATA blocks taken as they are, the rest with its entities read once.
export function xmlText(inner) {
  if (!inner) return '';
  let out = '', at = 0;
  for (;;) {
    const a = inner.indexOf('<![CDATA[', at);
    if (a < 0) { out += decodeEntities(inner.slice(at)); break; }
    out += decodeEntities(inner.slice(at, a));
    const b = inner.indexOf(']]>', a + 9);
    if (b < 0) { out += inner.slice(a + 9); break; }
    out += inner.slice(a + 9, b);
    at = b + 3;
  }
  return out;
}

// ---------------------------------------------------------------- the feed

// Returns { kind, title, items: [{ title, link, guid, t, description, content, categories }] }.
//   title        one line of plain text
//   link         http(s) address or null
//   t            seconds (UTC) or null when the feed gave no readable time
//   description  the publisher's own short text, plain, paragraphs separated by a blank line
//   content      the full text when the feed carries one (content:encoded, Atom content), plain; else ''
export function parseFeed(xmlIn, { base = null, maxItems = 80, maxDescription = 6000, maxContent = 60000 } = {}) {
  if (typeof xmlIn !== 'string') throw new Error('the feed was not text');
  const xml = xmlIn.length > MAX_FEED ? xmlIn.slice(0, MAX_FEED) : xmlIn;
  const lower = xml.toLowerCase();
  const atom = lower.indexOf('<entry') >= 0 && lower.indexOf('<item') < 0;
  if (!atom && lower.indexOf('<item') < 0 && lower.indexOf('<rss') < 0 && lower.indexOf('<feed') < 0 && lower.indexOf('<rdf:rdf') < 0) throw new Error('the answer was not a feed');
  const blocks = elements(xml, lower, atom ? 'entry' : 'item', maxItems);
  const headEnd = blocks.length ? lower.indexOf(atom ? '<entry' : '<item') : xml.length;
  const head = xml.slice(0, headEnd), headLower = lower.slice(0, headEnd);
  const feedTitle = toLine(xmlText(element(head, headLower, 'title')?.inner ?? ''), 120);
  const items = [];
  for (const b of blocks) {
    const x = b.inner, xl = x.toLowerCase();
    const el = (name) => element(x, xl, name);
    const text = (name) => xmlText(el(name)?.inner ?? '');
    const title = toLine(text('title'), 300);
    // The link: Atom keeps it in an attribute (the "alternate" one is the page); RSS keeps it as text.
    let link = null;
    if (atom) {
      const links = elements(x, xl, 'link', 8);
      const pick = links.find((l) => (attrOf(l.open, 'rel') ?? 'alternate') === 'alternate' && !/xml|json/.test(attrOf(l.open, 'type') ?? '')) ?? links.find((l) => (attrOf(l.open, 'rel') ?? 'alternate') === 'alternate') ?? links[0];
      link = pick ? safeLink(attrOf(pick.open, 'href') ?? xmlText(pick.inner), base) : null;
    } else {
      link = safeLink(text('link'), base);
      if (!link) { const l = el('link'); if (l) link = safeLink(attrOf(l.open, 'href') ?? '', base); }
    }
    const guidEl = el(atom ? 'id' : 'guid');
    const guid = toLine(xmlText(guidEl?.inner ?? ''), 500);
    if (!link && guid && attrOf(guidEl?.open ?? '', 'isPermaLink') !== 'false') link = safeLink(guid, base);
    let t = null;
    for (const name of atom ? ['published', 'updated', 'dc:date'] : ['pubdate', 'dc:date', 'published', 'updated', 'date']) {
      t = parseDate(toLine(text(name), 80));
      if (t !== null) break;
    }
    const description = toText(text(atom ? 'summary' : 'description'), { max: maxDescription });
    const content = toText(text(atom ? 'content' : 'content:encoded'), { max: maxContent });
    const categories = [];
    for (const c of elements(x, xl, 'category', 12)) {
      const v = toLine(attrOf(c.open, 'term') ?? xmlText(c.inner), 60);
      if (v && !categories.includes(v)) categories.push(v);
    }
    if (!title && !description) continue;
    items.push({ title: title || toLine(description, 120), link, guid: guid || null, t, description, content, categories });
  }
  return { kind: atom ? 'atom' : 'rss', title: feedTitle, items };
}
