'use strict';
/* ===== Page routes: sendrh.com/about, not sendrh.com/about.html =========================================
   Owner, 2026-10-15: "Fix all the domain page routes so they just say their name in the website domain so its
   sendrh.com/about not sendrh.com/about.html ... make sure every page is just their name and not the . file name or
   a # [symbol] in front of it but make sure all functionality and page routes still work as they currently do".

   One table, used by the server (what a path serves or where it redirects) and by scripts/check.mjs (which links on
   the site resolve), so the check passes exactly the links the server answers.
   - Every page is /<name> (public/<name>.html on disk; the files keep their names). The home page is /.
   - The home page's sections are addresses of their own: /guide (how to buy), /swap, /tokens, /rocketize (add
     rockets to a picture; owner, 2026-10-21). They serve the home page, which scrolls to the section; its canonical stays /.
   - Every old form redirects (301) to the clean one in a single hop, its query kept: /about.html, /About, /about/,
     /index, /index.html, /community.html?id=5 → /community?id=5. The part after # is the browser's and survives the
     redirect, so an old /profile.html#sec-account still lands on the Account card.
   - Never a page at a nested or slash-ended path: every page links its styles and scripts relatively, and at /about/
     those would resolve to /about/styles.css. Those paths redirect instead.
   - u.html is the template for /u/<name> and admin.html is behind the admin gate (server.js): neither is a page here. */
const fs = require('fs');
const path = require('path');

const HOME_SECTIONS = ['guide', 'swap', 'tokens', 'rocketize'];
// never a page name: real paths of their own (/u/<name>, /p/<id>, /t/<n>, /uploads, /assets, /fonts, /api, /oauth/* — Sign in with Send)
const RESERVED = new Set(['u', 'p', 't', 'uploads', 'assets', 'fonts', 'api', 'admin', 'oauth', 'pitch']);   // pitch: the admin's deck, served from the data folder
/* Another name for a page: every form of it answers 301 to the page, its query kept (the caller adds it). The Scanner's page is
   /newpairs, so /scanner?scan=0x… opens it. (From 2026-11-29 to 11-30 /market and /newpairs pointed at Send Dex; the owner asked
   for them back as pages of their own, beside Send Dex, which combines them.) */
const ALIASES = { scanner: 'newpairs' };
/* A section that moved to another page: every form of its old address answers 301 to the page and the part of it that holds it now.
   The beta's board left the home page for the Arcade's Leaderboards tab (owner, 2026-12-26). The caller puts the query before the #. */
const MOVED = { beta: { redirect: '/arcade', hash: '#cmp-beta' } };
/* Pages hidden for now (owner, 2026-12-14: "hide the send dex page for now"): the file stays, but no link names it and its
   address is a temporary (302) hop to the page that holds the part a link asked for, so an old or shared link still lands.
   Send Dex's parts are the Scanner (/newpairs: ?scan=, the New Pairs radar) and Market Data (/market: the lists, a coin, a
   chain or token's market data, the RWAs). */
const HIDDEN = new Set(['dex']);
const DEX_MARKET_VIEWS = { trending: '', chains: '', rwa: 'rwa', watch: 'watch', calls: 'calls', map: '' };
function hiddenTarget(name, searchParams) {
  const q = new URLSearchParams(searchParams || '');
  if (name !== 'dex') return '/';
  const view = q.get('view') || '', out = new URLSearchParams();
  const keep = (...ks) => { for (const k of ks) if (q.get(k)) out.set(k, q.get(k)); };
  const toScanner = q.get('scan') || view === 'new' || q.get('tab') === 'new' ||
    !(Object.prototype.hasOwnProperty.call(DEX_MARKET_VIEWS, view) || q.get('coin') || q.get('token') || q.get('chain') || ['rwa', 'watch', 'calls'].includes(q.get('tab')));
  if (toScanner) {
    keep('scan', 'chain');
    if (!q.get('scan') && (view === 'new' || q.get('tab') === 'new')) out.set('tab', 'new');
    return '/newpairs' + (out.toString() ? '?' + out : '');
  }
  keep('chain', 'token', 'coin', 'window', 'from', 'to', 'tchain');
  // an own key only: ?view=constructor must not read Object's own members off the table
  const tab = (Object.prototype.hasOwnProperty.call(DEX_MARKET_VIEWS, view) && DEX_MARKET_VIEWS[view]) || (['rwa', 'watch', 'calls'].includes(q.get('tab')) ? q.get('tab') : '');
  if (tab) out.set('tab', tab);
  for (const [k, v] of q) if (/^(?:r(?:view|sort|dir|kind|issuer)|cwin)$/.test(k)) out.set(k, v);   // the RWA list's and Calls' own choices
  return '/market' + (out.toString() ? '?' + out : '');
}

function pageNames(publicDir) {
  return new Set(fs.readdirSync(publicDir).filter((f) => /^[a-z0-9-]+\.html$/.test(f)).map((f) => f.slice(0, -5))
    .filter((n) => !RESERVED.has(n)));
}

/* What a request path is. `pages` = pageNames(); `p` = the URL's pathname, not decoded (as the server sees it).
   Returns { page: name } to serve public/<name>.html (name 'index' is the home page, at /), { hidden: name } for a page hidden
   for now (the caller redirects with hiddenTarget),
   { section: name } to serve the home page at a section's own path, { redirect: '/clean' } (the caller adds the
   query, then the redirect's `hash` when it has one), or null when it is not a page path at all (an asset, an API, an unknown name: the caller's business). */
function resolve(pages, p) {
  // normalise the way the static fallback does: resolve dot segments, drop the trailing separators, lower-case the name
  const norm = path.posix.normalize('/' + String(p || '/')).replace(/\/+$/, '') || '/';
  if (norm === '/') return p === '/' ? { page: 'index' } : { redirect: '/' };
  const m = /^\/([A-Za-z0-9-]+)(\.html)?$/i.exec(norm);   // /ABOUT.HTML too
  if (!m) return null;
  const name = m[1].toLowerCase();
  if (name === 'index') return { redirect: '/' };
  const want = '/' + name;
  if (HOME_SECTIONS.includes(name) && !m[2]) return p === want ? { section: name } : { redirect: want };
  if (Object.prototype.hasOwnProperty.call(ALIASES, name)) return { redirect: '/' + ALIASES[name] };
  if (Object.prototype.hasOwnProperty.call(MOVED, name)) return { ...MOVED[name] };
  if (HIDDEN.has(name)) return { hidden: name };   // the caller sends it on with hiddenTarget(name, query): 302, not kept in caches
  if (!pages.has(name)) return null;
  return p === want ? { page: name } : { redirect: want };
}

// the clean address for a page file name ('about.html' → '/about', 'index.html' → '/')
const cleanPath = (file) => (file === 'index.html' ? '/' : '/' + file.replace(/\.html$/, ''));

module.exports = { HOME_SECTIONS, RESERVED, ALIASES, MOVED, HIDDEN, hiddenTarget, pageNames, resolve, cleanPath };
