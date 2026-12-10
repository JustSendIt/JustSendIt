// Turns text from outside (feeds, pages) into plain text.
//
// Nothing here runs, renders or follows what it is given. Tags are dropped, never rewritten, so no attribute can survive
// (no onclick, no style, no src). The whole of a script, style, iframe and the like goes, contents and all.
// What comes out never holds a "<" that could start a tag, even if the input hid one behind entities.

// Named entities and the character each stands for (as a code point; 0 means "nothing").
const NAMED = {
  amp: 38, lt: 60, gt: 62, quot: 34, apos: 39, nbsp: 32, ensp: 32, emsp: 32, thinsp: 32, ndash: 0x2013, mdash: 0x2014,
  lsquo: 0x2018, rsquo: 0x2019, sbquo: 0x201a, ldquo: 0x201c, rdquo: 0x201d, bdquo: 0x201e, hellip: 0x2026, bull: 0x2022,
  middot: 0xb7, copy: 0xa9, reg: 0xae, trade: 0x2122, euro: 0x20ac, pound: 0xa3, yen: 0xa5, cent: 0xa2, deg: 0xb0, plusmn: 0xb1,
  times: 0xd7, divide: 0xf7, frac12: 0xbd, frac14: 0xbc, frac34: 0xbe, sect: 0xa7, para: 0xb6, laquo: 0xab, raquo: 0xbb,
  lsaquo: 0x2039, rsaquo: 0x203a, prime: 0x2032, Prime: 0x2033, micro: 0xb5, eacute: 0xe9, egrave: 0xe8, ecirc: 0xea, euml: 0xeb,
  aacute: 0xe1, agrave: 0xe0, acirc: 0xe2, auml: 0xe4, atilde: 0xe3, aring: 0xe5, ccedil: 0xe7, iacute: 0xed, icirc: 0xee, iuml: 0xef,
  ntilde: 0xf1, oacute: 0xf3, ograve: 0xf2, ocirc: 0xf4, ouml: 0xf6, otilde: 0xf5, oslash: 0xf8, uacute: 0xfa, ugrave: 0xf9, ucirc: 0xfb,
  uuml: 0xfc, szlig: 0xdf, Eacute: 0xc9, Auml: 0xc4, Ouml: 0xd6, Uuml: 0xdc, rarr: 0x2192, larr: 0x2190, uarr: 0x2191, darr: 0x2193,
  minus: 0x2212, le: 0x2264, ge: 0x2265, ne: 0x2260, zwnj: 0, zwj: 0, shy: 0, lrm: 0, rlm: 0,
};
export const ELLIPSIS = String.fromCodePoint(0x2026);

// One pass, left to right: "&amp;lt;" becomes "&lt;" and stays that way.
export function decodeEntities(s) {
  return String(s).replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,30});/g, (whole, body) => {
    if (body[0] !== '#') return Object.hasOwn(NAMED, body) ? (NAMED[body] ? String.fromCodePoint(NAMED[body]) : '') : whole;
    const code = /^#[xX]/.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    if (!Number.isFinite(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '';
    if (code < 32) return code === 9 || code === 10 || code === 13 ? ' ' : '';
    return String.fromCodePoint(code);
  });
}

// Elements that go with everything inside them.
const WHOLE = ['script', 'style', 'iframe', 'noscript', 'template', 'svg', 'math', 'object', 'embed', 'applet', 'frameset', 'frame', 'head',
  'canvas', 'audio', 'video', 'select', 'textarea', 'noembed', 'xmp', 'plaintext'];
const WHOLE_START = new RegExp(`<(${WHOLE.join('|')})(?=[\\s>/]|$)`, 'gi');
// Tags that end a paragraph, and tags that end a line.
const PARA = new Set(['p', 'div', 'section', 'article', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'tr', 'hr', 'pre',
  'figure', 'figcaption', 'header', 'footer', 'aside', 'main', 'nav', 'dl', 'dt', 'dd', 'address', 'form', 'fieldset']);
const LINE = new Set(['br', 'li', 'td', 'th']);

// Cut out script, style, iframe and friends, contents included. One with no closing tag takes the rest of the text with it.
function dropWhole(s) {
  let out = '', at = 0;
  WHOLE_START.lastIndex = 0;
  for (;;) {
    const m = WHOLE_START.exec(s);
    if (!m) { out += s.slice(at); break; }
    out += s.slice(at, m.index) + ' ';
    const close = new RegExp(`</${m[1]}\\s*>`, 'gi');
    close.lastIndex = m.index + m[0].length;
    const c = close.exec(s);
    if (!c) break;
    at = c.index + c[0].length;
    WHOLE_START.lastIndex = at;
  }
  return out;
}

function dropComments(s) {
  let out = '', at = 0;
  for (;;) {
    const a = s.indexOf('<!--', at);
    if (a < 0) { out += s.slice(at); break; }
    out += s.slice(at, a);
    const b = s.indexOf('-->', a + 4);
    if (b < 0) break;
    at = b + 3;
  }
  return out;
}

// Remove every tag, keeping only where lines and paragraphs break. Reads each character once: a "<" with no ">" after it
// swallows the rest, as it would in a browser.
function dropTags(s) {
  const out = [];
  let at = 0;
  for (;;) {
    const a = s.indexOf('<', at);
    if (a < 0) { out.push(s.slice(at)); break; }
    out.push(s.slice(at, a));
    const next = s.charCodeAt(a + 1);
    const letter = (next >= 65 && next <= 90) || (next >= 97 && next <= 122);
    if (!letter && next !== 47 && next !== 33 && next !== 63) { out.push('<'); at = a + 1; continue; }   // "< 5" or "<3": not a tag
    const b = s.indexOf('>', a + 1);
    if (b < 0) break;
    const name = /^<\/?([A-Za-z][A-Za-z0-9]*)/.exec(s.slice(a, a + 40))?.[1]?.toLowerCase();
    if (name && PARA.has(name)) out.push('\n\n'); else if (name && LINE.has(name)) out.push('\n'); else out.push(' ');
    at = b + 1;
  }
  return out.join('');
}

// Characters that have no place in plain text: control codes, zero-width marks, and the marks that flip the direction of text.
const JUNK = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2060}-\u{2069}\u{feff}\u{fff9}-\u{fffb}]/gu;
// Every kind of space that is not a line break.
const SPACES = /[ \t\xa0\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}]+/gu;

const HARD_CAP = 3_000_000;
// Shorten to at most max characters, ending on a whole word, with an ellipsis to show the cut.
const cutAtWord = (s, max) => { const head = s.slice(0, max), sp = head.lastIndexOf(' '); return (sp > max * 0.6 ? head.slice(0, sp) : head).trimEnd() + ELLIPSIS; };

// HTML (or text that may hold HTML) to plain text. Paragraphs are separated by one blank line.
export function toText(html, { max = 20000 } = {}) {
  if (typeof html !== 'string' || !html) return '';
  let s = html.length > HARD_CAP ? html.slice(0, HARD_CAP) : html;
  s = dropTags(dropWhole(dropComments(s)));
  s = decodeEntities(s);
  // Entities may have hidden markup ("&lt;script&gt;"): the same cleaning once more, then no "<" is left that could open a tag.
  if (s.includes('<')) s = dropTags(dropWhole(dropComments(s)));
  s = s.replace(JUNK, '').replace(/\r\n?/g, '\n').replace(SPACES, ' ');
  s = s.split(/\n[ \n]*\n/).map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean).join(' ')).filter(Boolean).join('\n\n').trim();
  if (s.length > max) s = cutAtWord(s, max);
  // Last of all, when nothing more will be taken out that could bring a "<" and a letter together.
  return plainOnly(s);
}

// The last guard: take away any "<" that could open a tag. Text that went through toText already has none; this is for
// text that reaches a file by some other road, so the promise "plain text" never depends on who called what first.
// A whole run of "<" goes at once ("<<<b" must not leave "<b"), and unseen control characters go first ("<" + NUL + "b").
export const plainOnly = (s) => (typeof s === 'string' ? s.replace(JUNK, '').replace(/<+(?=[A-Za-z/!?])/g, '') : '');

// One line of plain text (titles, names).
export const toLine = (html, max = 300) => {
  const s = toText(html, { max: max * 4 }).replace(/\s+/g, ' ').trim();
  return s.length > max ? cutAtWord(s, max - 1) : s;
};

export const paragraphsOf = (text) => (typeof text === 'string' ? text.split(/\n\n+/).map((p) => p.trim()).filter(Boolean) : []);

// A link is kept only when it is a plain http or https address. Anything else (javascript:, data:, file:, a login in the address) is dropped.
export function safeLink(href, base) {
  if (typeof href !== 'string') return null;
  const raw = decodeEntities(href).replace(JUNK, '').trim();
  if (!raw || raw.length > 2000) return null;
  let u;
  try { u = base ? new URL(raw, base) : new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || !u.hostname.includes('.')) return null;
  return u.href;
}

// ---------------------------------------------------------------- reader view: the main text of one article page
// Everything below reads forward through the page once per question it asks, so a page built to waste time cannot stall it.

const BOUNDARY = new Set([32, 9, 10, 13, 62, 47, 12]);
// The next opening or closing tag that starts with `needle` ("<p", "</article"), from `from` on: { at, end } or null.
function nextTag(lower, needle, from) {
  let at = from;
  for (;;) {
    const a = lower.indexOf(needle, at);
    if (a < 0) return null;
    at = a + needle.length;
    if (!BOUNDARY.has(lower.charCodeAt(at))) continue;       // "<pre" is not "<p"
    const b = lower.indexOf('>', at);
    return b < 0 ? null : { at: a, end: b + 1 };
  }
}

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag.slice(0, 3000));
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : null;
};

// Every <name ...>...</name> block: [{ open, inner, at, to }]. Blocks of the same name inside one another are matched by counting.
export function blocksOf(html, name, limit = 50) {
  const lower = html.toLowerCase(), out = [], openN = '<' + name, closeN = '</' + name;
  let at = 0;
  while (out.length < limit) {
    const o = nextTag(lower, openN, at);
    if (!o) break;
    let depth = 1, pos = o.end, end = -1, to = -1, nextOpen = nextTag(lower, openN, pos);
    for (;;) {
      const c = nextTag(lower, closeN, pos);
      if (!c) break;
      while (nextOpen && nextOpen.at < c.at) { depth++; nextOpen = nextTag(lower, openN, nextOpen.end); }
      depth--;
      pos = c.end;
      if (depth === 0) { end = c.at; to = c.end; break; }
    }
    if (end < 0) { out.push({ open: html.slice(o.at, o.end), inner: html.slice(o.end), at: o.at, to: html.length }); break; }
    out.push({ open: html.slice(o.at, o.end), inner: html.slice(o.end, end), at: o.at, to });
    at = to;
  }
  return out;
}

// The page with every block of the given names cut out.
function without(html, names) {
  for (const name of names) {
    const cuts = blocksOf(html, name, 60);
    if (!cuts.length) continue;
    let out = '', at = 0;
    for (const c of cuts) { out += html.slice(at, c.at) + ' '; at = c.to; }
    html = out + html.slice(at);
  }
  return html;
}

// Opening tags of one name, as text: used for <meta> and <script type=...>.
function tagsOf(html, lower, name, limit) {
  const out = [];
  let at = 0;
  while (out.length < limit) {
    const o = nextTag(lower, '<' + name, at);
    if (!o) break;
    out.push({ tag: html.slice(o.at, Math.min(o.end, o.at + 3000)), end: o.end });
    at = o.end;
  }
  return out;
}

// Facts a page states about itself in its JSON-LD block. The block is read as data; nothing in it is run.
function ldFacts(html, lower) {
  const facts = { free: null, body: '', headline: '' };
  const walk = (x, depth) => {
    if (!x || typeof x !== 'object' || depth > 6) return;
    if (Array.isArray(x)) { for (const y of x.slice(0, 50)) walk(y, depth + 1); return; }
    const type = [].concat(x['@type'] ?? []).join(' ');
    if (/Article|Posting|Report|WebPage/i.test(type)) {
      const f = x.isAccessibleForFree;
      if (f === false || /^false$/i.test(String(f))) facts.free = false; else if ((f === true || /^true$/i.test(String(f))) && facts.free === null) facts.free = true;
      if (typeof x.articleBody === 'string' && x.articleBody.length > facts.body.length) facts.body = x.articleBody;
      if (typeof x.headline === 'string' && !facts.headline) facts.headline = x.headline;
    }
    for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'hasPart']) walk(x[k], depth + 1);
  };
  let n = 0;
  for (const s of tagsOf(html, lower, 'script', 400)) {
    if (!/type\s*=\s*["']?application\/ld\+json/i.test(s.tag)) continue;
    const c = lower.indexOf('</script', s.end);
    if (c < 0 || n++ >= 12) break;
    if (c - s.end > 600000) continue;
    try { walk(JSON.parse(html.slice(s.end, c)), 0); } catch { /* not valid JSON: ignored */ }
  }
  return facts;
}

const WALL_WORDS = /\b(subscribe to (continue|read|unlock|keep reading)|subscribers? only|for subscribers|sign in to (continue|read)|log in to (continue|read)|create (a free |an )?account to (continue|read)|already a (subscriber|member)\?|this (article|content|story) is (for|reserved for|exclusive to) (paying |premium )?(subscribers|members)|to continue reading|unlock this (article|story)|become a (member|subscriber) to)/i;
const BOILER = /^(advertisement|sponsored|share( this)?( article| story)?|follow us|sign up|subscribe|read more|related( articles| stories)?:?|recommended|newsletter|disclaimer:?|disclosure:?|copy link|listen|tags?:|topics?:|by |updated |published |photo|image|source:|credit:|most read|trending|comments?|leave a (reply|comment)|all rights reserved|more (on|about) this|[\w' ]{1,40} newsletter$|\xa9)/i;
const WALL_NOTE = 'Open the link to read it on the publisher\'s site.';

// The main text of an article page as plain paragraphs, or the plain reason it cannot be given.
// Returns { ok, wall, paragraphs, title, why }. "wall" is true when the page says it sits behind a paywall or a login.
export function extractArticle(html, { maxChars = 60000 } = {}) {
  if (typeof html !== 'string' || !html.trim()) return { ok: false, wall: false, paragraphs: [], title: '', why: 'The page came back empty.' };
  if (html.length > HARD_CAP) html = html.slice(0, HARD_CAP);
  let lower = html.toLowerCase();
  const facts = ldFacts(html, lower);
  const metas = tagsOf(html, lower, 'meta', 400).map((m) => m.tag);
  const meta = (key) => { for (const t of metas) { if ((attr(t, 'property') || attr(t, 'name') || '').toLowerCase() === key) return attr(t, 'content') || ''; } return ''; };
  const pageTitle = blocksOf(html.slice(0, 200000), 'title', 1)[0]?.inner ?? '';
  const title = toLine(meta('og:title') || facts.headline || pageTitle, 300);
  const tier = meta('article:content_tier').toLowerCase();
  if (facts.free === false || tier === 'locked' || tier === 'metered') return { ok: false, wall: true, paragraphs: [], title, why: `This story is behind a paywall, so the reader view stops here. ${WALL_NOTE}` };

  const clean = dropWhole(dropComments(html));
  // The article block with the most paragraphs wins; else the main block; else the whole body.
  let best = '', bestP = 0;
  for (const b of [...blocksOf(clean, 'article', 12), ...blocksOf(clean, 'main', 3)]) {
    const p = b.inner.toLowerCase().split('<p').length - 1;
    if (p > bestP) { best = b.inner; bestP = p; }
  }
  if (!best) best = blocksOf(clean, 'body', 1)[0]?.inner ?? clean;
  // Menus, sidebars, forms and picture captions are not the story.
  best = without(best, ['nav', 'aside', 'footer', 'header', 'form', 'figure', 'button', 'label']);
  lower = best.toLowerCase();
  const found = [];
  for (const name of ['p', 'h2', 'h3', 'li', 'blockquote']) {
    let at = 0, n = 0;
    while (n++ < 3000) {
      const o = nextTag(lower, '<' + name, at);
      if (!o) break;
      const c = lower.indexOf('</' + name, o.end);
      if (c < 0) break;
      found.push({ at: o.at, name, inner: best.slice(o.end, c) });
      at = c + name.length + 2;
    }
  }
  found.sort((a, b) => a.at - b.at);
  const paras = [], seen = new Set();
  let total = 0;
  for (const f of found) {
    const t = toText(f.inner, { max: 4000 }).replace(/\s+/g, ' ').trim();
    const words = t ? t.split(' ').length : 0, heading = f.name[0] === 'h';
    // Page furniture ("Share this article", "Read more") is short; a real sentence that happens to start the same way is not dropped.
    if (!t || seen.has(t) || (words < 14 && BOILER.test(t))) continue;
    if (heading ? (words > 16 || words < 2) : words < 8) continue;
    seen.add(t);
    paras.push(t);
    total += t.length;
    if (total > maxChars) break;
  }
  let body = paras;
  // Some pages carry the whole story in their data block instead of in paragraphs.
  if (facts.body && facts.body.length > total * 1.3) {
    body = paragraphsOf(toText(facts.body.replace(/\n+/g, '\n\n'), { max: maxChars }));
    total = body.join('').length;
  }
  const wallish = WALL_WORDS.test(toText(clean.slice(0, 400000), { max: 400000 }));
  if (total < 600 || body.length < 3) {
    return wallish
      ? { ok: false, wall: true, paragraphs: [], title, why: `This story asks readers to sign in or subscribe, so the reader view stops here. ${WALL_NOTE}` }
      : { ok: false, wall: false, paragraphs: [], title, why: `The story text could not be found on that page (it may be drawn by the page's own program, which this reader never runs). ${WALL_NOTE}` };
  }
  if (wallish && total < 1500) return { ok: false, wall: true, paragraphs: [], title, why: `Only the opening of this story is public; the rest asks readers to sign in or subscribe. ${WALL_NOTE}` };
  return { ok: true, wall: false, paragraphs: body, title, why: '' };
}
