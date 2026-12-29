/* ===== The footer: every page in it, and nothing under it (owner, 2026-12-28) =====
   "Make sure all links are in the footer and there is no space gap underneath the footer with empty space. The bottom of
   the page should be the bottom of the footer."
   What was there: a list typed into each page by hand (18 links; Paper Trading only on its own page; Data API, Messages,
   Rocketize and Terms on none; no footer at all on the Privacy Policy, the Terms or the admin page), and three spacers
   stacked under the last link: 327px of nothing at 1440, 306px on a tablet, 263px on a phone.
   What this holds:
     · one list (scripts/footer-links.mjs), A to Z, on every page, each page's own link marked; the list is checked against
       the site's own table of pages (lib/routes.js), so a page added to the site must join it, and nothing in it is a
       page that is hidden for now or the admin's alone;
     · the list reaches every address the menu and the account menu offer;
     · no spacer under the footer in the styles or in Sendy: a pinned control that would stand on the footer's words at
       the end of a page steps aside instead (nav.js);
     · the server's own "page not found" ends in the same list;
     · in a real browser (muted headless Chrome) at 1440, 1280, 820 and 390 px, as a guest, a member and the admin: the page
       ends where the footer ends, the footer ends 2.4rem under its last line, every link is at least 44px tall, on a
       laptop or a desktop no pinned control touches a footer word, on a narrower screen one that would has stepped aside
       and is back after a scroll up, a short page's footer sits at the bottom of the screen, and the member's own wall
       and the admin's two pages are in the list where they fall.
   Everything it creates it deletes. Without Chrome (a CI runner with none) the browser walk says so and skips. */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { ROOT, DB_PATH } from './_paths.mjs';
import { sendNoOf } from './_sendno.mjs';
import { FOOT_LINKS, OWN_EXTRA, OWN_HREF, footLinks, fixed, pages, byName } from '../scripts/footer-links.mjs';

const require = createRequire(import.meta.url);
const ROUTES = require(path.join(ROOT, 'lib', 'routes.js'));
const PORT = process.argv[2], BASE = `http://localhost:${PORT}`;
const PUBDIR = path.join(ROOT, 'public');
const PUB = (f) => fs.readFileSync(path.join(PUBDIR, f), 'utf8');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const results = [], notes = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);

/* ═══ the list ═══ */
const names = FOOT_LINKS.map((l) => l[0]), hrefs = FOOT_LINKS.map((l) => l[1]);
check('the list is 23 pages, each named once and addressed once, A to Z by the name it shows',
  FOOT_LINKS.length === 23 && new Set(names).size === 23 && new Set(hrefs).size === 23 && hrefs.every((h) => /^\/[a-z]*$/.test(h))
  && FOOT_LINKS.every((l, i) => i === 0 || byName(FOOT_LINKS[i - 1], l) < 0), names.join(' · '));

/* Pages a visitor reaches only with a name or a number in the address, or never by a link: named here with the reason, so
   a new page that is none of these has to join the list. */
const NOT_LISTED = { community: 'one community: /community?id=…', squad: 'one squad: /squad?id=…', gate: 'a redirect left for old links' };
{
  const site = ROUTES.pageNames(PUBDIR);   // every page file the server answers at /<name> (u.html and admin.html are not pages there)
  const want = new Set([...site].filter((n) => !ROUTES.HIDDEN.has(n) && !(n in NOT_LISTED)).map((n) => ROUTES.cleanPath(n + '.html')).concat(ROUTES.HOME_SECTIONS.map((s) => '/' + s)));
  const missing = [...want].filter((h) => !hrefs.includes(h)), extra = hrefs.filter((h) => !want.has(h));
  check('the list is the site\'s own table of pages: every page and every home-page section with an address, nothing else', missing.length === 0 && extra.length === 0,
    'missing ' + (missing.join(' ') || 'none') + ' · extra ' + (extra.join(' ') || 'none'));
  check('  ...the three left out are still pages that need a name in the address or are never linked', Object.keys(NOT_LISTED).every((n) => site.has(n)), Object.keys(NOT_LISTED).filter((n) => !site.has(n)).join(' '));
  check('  ...a page hidden for now is not in it, and neither are the admin\'s pages or a member\'s wall', [...ROUTES.HIDDEN].every((n) => !hrefs.includes('/' + n)) && ROUTES.HIDDEN.has('dex')
    && !hrefs.some((h) => /^\/(admin|pitch|u)\b/.test(h)));
}

/* ═══ every page carries it ═══ */
const files = pages(), withList = [], bad = [];
for (const f of files) {
  const html = PUB(f), foots = html.match(/<footer\b/g) || [];
  if (!/class="nav-foot"/.test(html)) continue;
  withList.push(f);
  if (foots.length !== 1) bad.push(f + ': ' + foots.length + ' footers');
  else if (fixed(f, html) !== html) bad.push(f + ': differs from the list');
}
check('every page but the old gate redirect ends in a footer with the list, written exactly as scripts/footer-links.mjs writes it', bad.length === 0 && withList.length === files.length - 1 && !withList.includes('gate.html')
  && ['privacy.html', 'terms.html', 'admin.html', 'index.html', 'u.html'].every((f) => withList.includes(f)), bad.join(' | ') || (withList.length + ' of ' + files.length));
{
  const off = [];
  for (const f of withList) {
    const foot = /<footer[^>]*>[\s\S]*?<\/footer>/.exec(PUB(f))[0];
    const from = foot.indexOf('class="nav-foot"'), to = foot.indexOf('</div>', from);   // by where each link stands: the small print may link a page too
    const got = [...foot.matchAll(/<a href="([^"]+)"( aria-current="page")?>([^<]+)<\/a>/g)].filter((m) => m.index > from && m.index < to);
    const want = footLinks(f);
    const same = got.length === want.length && want.every(([name, href, own], i) => got[i][1] === href && got[i][3].replace(/&amp;/g, '&') === name && !!got[i][2] === own);
    const fine = foot.indexOf('<p class="fine">');
    if (!same) off.push(f + ': links');
    else if (fine >= 0 && fine < foot.indexOf('class="nav-foot"')) off.push(f + ': the small print is above the list');
    else if (want.length !== 23 + (OWN_EXTRA[f] ? 1 : 0)) off.push(f + ': ' + want.length + ' links');
  }
  check('  ...23 links on each (24 on the hidden Send Dex page, which names itself), a page\'s own link marked aria-current, the list above the small print', off.length === 0, off.join(' | '));
  check('  ...and no footer but its own links the hidden page', withList.every((f) => f === 'dex.html' || !/<footer[\s\S]*href="\/dex"[\s\S]*<\/footer>/.test(PUB(f))) && OWN_EXTRA['dex.html'][1] === '/dex' && OWN_HREF['dex.html'] === '/dex');
}
{
  /* what the menu at the top and the account menu offer is all in the footer */
  const missed = new Set();
  for (const f of withList) {
    const nav = /<nav class="nav[\s\S]*?<\/nav>/.exec(PUB(f));
    if (!nav) continue;
    for (const m of nav[0].matchAll(/href="(\/[a-z]*)(?:[?#][^"]*)?"/g)) if (!hrefs.includes(m[1]) && m[1] !== ROUTES.cleanPath(f)) missed.add(f + ' ' + m[1]);   // a page outside the list (the hidden one, the admin's) still names itself in its own menu
  }
  check('every address the menu at the top of a page links is in the footer\'s list', missed.size === 0, [...missed].slice(0, 6).join(' | '));
  const AUTH = PUB('auth.js'), menu = AUTH.slice(AUTH.indexOf('function mountProfileMenu('), AUTH.indexOf('WHAT "DISCONNECT" MEANS'));
  const offered = [...menu.matchAll(/\.href = '(\/[a-z]*)'/g)].map((m) => m[1]);
  const own = AUTH.slice(AUTH.indexOf('function footOwn()'), AUTH.indexOf('function renderNav()'));
  check('  ...and so is every address the account menu offers; the member\'s own wall and the admin\'s two pages join the list in the browser, for them alone',
    offered.length >= 7 && offered.every((h) => hrefs.includes(h) || /^\/(admin|pitch)$/.test(h))
    && /\[\['My Send Wall', '\/u\/' \+ encodeURIComponent\(u\.username\)\]\]\.concat\(u\.admin \? \[\['Admin', '\/admin'\], \['Pitch deck', '\/pitch'\]\] : \[\]\)/.test(own)
    && /nav\.querySelectorAll\('a\[data-own\]'\)\.forEach\(\(a\) => a\.remove\(\)\)/.test(own) && /function renderNav\(\) \{\n    footOwn\(\);/.test(AUTH), offered.join(' '));
}

/* ═══ nothing under it ═══ */
{
  const CSS = PUB('styles.css'), RESP = PUB('responsive.css'), GATE = PUB('gate.css'), SENDY = PUB('sendy.js'), NAV = PUB('nav.js');
  check('the footer ends 2.4rem under its last line: no pinned-control strip in its own rule, none added by Sendy, none under it on the body',
    /footer \{\s*\n\s*padding-bottom: calc\(2\.4rem \+ env\(safe-area-inset-bottom, 0px\)\);/.test(CSS) && !/(^|\n)footer \{[^}]*var\(--fab-clear\)/.test(CSS)
    && !/footer\{/.test(SENDY) && /\nbody:has\(> footer\) \{ padding-bottom: 0; \}/.test(RESP));
  check('  ...a page shorter than the screen still ends at its footer: the body is a screen tall and the footer sinks to its end',
    /\nbody:has\(> footer\) \{ min-height: 100vh; min-height: 100dvh; \}\nbody > footer \{ position: sticky; top: 100vh; \}/.test(CSS));
  check('  ...from 1024px the footer\'s words (the list, the tax note, the small print) stop short of the rocket\'s column on both sides, so the pinned controls stand beside them',
    /@media \(min-width: 1024px\) \{\n  footer \{ --foot-measure: calc\(100% - 2 \* \(var\(--sendy-size, 114px\) \+ 1\.6rem\)\); \}[^\n]*\n  footer \.nav-foot \{ max-width: var\(--foot-measure\); margin-inline: auto; \}\n  footer \.fine \{ max-width: min\(68ch, var\(--foot-measure\)\); \}\n  footer \.footer-tax \{ max-width: min\(62ch, var\(--foot-measure\)\); \}\n\}/.test(CSS));
  check('  ...elsewhere a pinned control standing on the footer\'s words at the very end of a page steps aside: it fades and lets a tap through, never while it holds keyboard focus',
    /\n\.foot-yield:not\(:focus-within\) \{ opacity: 0 !important; pointer-events: none !important; \}/.test(CSS)
    && /function footYield\(\) \{/.test(NAV) && /var IDS = \['music-player', 'compose-fab', 'sendy-widget'\], NEAR = 8, FAR = 48;/.test(NAV)
    && /var scrolls = room > FAR;\n      atEnd = !scrolls \|\| \(atEnd \? left <= FAR : left <= NEAR\);/.test(NAV) && /rg\.selectNodeContents\(els\[i\]\);/.test(NAV)
    && /if \(atEnd && \(scrolls \|\| IDS\[i\] === 'sendy-widget'\) && /.test(NAV)   // a page too short to scroll keeps its two controls; the rocket still steps off the small print
    && /!el\.matches\('\[aria-expanded="true"\]'\) && !el\.querySelector\('\[aria-expanded="true"\]'\)/.test(NAV) && /function start\(\) \{ init\(\); footYield\(\); \}/.test(NAV));
  check('every footer link is a 44px target, on the legal pages too (they load none of the site\'s own styles), and the page you are on is named in the list',
    /\nfooter \.nav-foot a \{ display: inline-flex; align-items: center; min-height: 44px; padding-inline: 0\.35rem; \}/.test(RESP)
    && /\n\.t-foot \.nav-foot a \{ display: inline-flex; align-items: center; min-height: 44px; padding-inline: 0\.35rem;/.test(GATE)
    && /\nfooter \.nav-foot a\[aria-current="page"\] \{ color: var\(--green-bright\); \}/.test(CSS) && /\.t-foot \.nav-foot a\[aria-current="page"\] \{ color: var\(--g-green-hi\); \}/.test(GATE)
    && /<footer class="t-foot">\n  <div class="nav-foot" role="navigation" aria-label="All pages">/.test(PUB('privacy.html')) && /<footer class="t-foot">\n  <div class="nav-foot"/.test(PUB('terms.html')));
}

/* ═══ the server's own "page not found" ═══ */
{
  const r = await fetch(BASE + '/no-such-page-' + crypto.randomBytes(4).toString('hex'), { headers: { Cookie: 'jsi_age=18' }, redirect: 'manual' });
  const html = await r.text(), foot = (/<footer>[\s\S]*<\/footer>/.exec(html) || [''])[0];
  const got = [...foot.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[2].replace(/&amp;/g, '&'), m[1]]);
  check('a wrong address answers 404 with the same 23 links under its words, and the page ends there', r.status === 404 && /<main><h1>🚀 That page didn’t send\.<\/h1>/.test(html)
    && got.length === 23 && got.every((g, i) => g[0] === FOOT_LINKS[i][0] && g[1] === FOOT_LINKS[i][1]) && /<\/footer><\/body><\/html>$/.test(html)
    && /\.nf a\{display:inline-flex;align-items:center;min-height:44px;/.test(html) && /main\{flex:1;/.test(html), r.status + ' · ' + got.length + ' links');
  const SRV = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  check('  ...written from the one list, not typed again', /require\('\.\/lib\/footlinks'\)\.FOOT_LINKS\.map\(/.test(SRV) && /FOOT_LINKS \} = createRequire\(import\.meta\.url\)\(path\.join\(ROOT, 'lib', 'footlinks\.js'\)\)/.test(fs.readFileSync(path.join(ROOT, 'scripts', 'footer-links.mjs'), 'utf8')));
}

/* ═══ in a real browser ═══ */
function findChrome() {
  const c = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'];
  return c.find((p) => p && fs.existsSync(p)) || null;
}
const CHROME = findChrome();
let ws = null, session = null, seq = 0, chromeProc = null, profile = null;
const pend = new Map(), errors = [];
const cdp = (method, params = {}, sid = session) => new Promise((ok, no) => { const id = ++seq; pend.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) })); });
async function ev(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
  return r.result.value;
}
async function startChrome() {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jsi-footer-chrome-'));
  const args = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--lang=en-US', '--hide-scrollbars', 'about:blank'];
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  chromeProc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let err = ''; chromeProc.stderr.on('data', (d) => { err += d; });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) throw new Error('Chrome did not open its debugging port: ' + err.slice(0, 300));
  const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
  ws = new WebSocket('ws://127.0.0.1:' + port + wsPath);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('could not connect to Chrome')); });
  ws.onmessage = (m) => {
    const d = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString());
    if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.no(new Error(JSON.stringify(d.error))) : p.ok(d.result); }
    else if (d.method === 'Runtime.exceptionThrown') errors.push((d.params.exceptionDetails.exception && d.params.exceptionDetails.exception.description || d.params.exceptionDetails.text || '').split('\n')[0]);
  };
  const t = await cdp('Target.createTarget', { url: 'about:blank' }, null);
  session = (await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }, null)).sessionId;
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
  // every visit a returning visitor who has answered the 18+ question, seen the intro and skipped the tour: the page itself, uncovered
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.clear(); localStorage.setItem('jsi-tour-v1', 'skipped'); sessionStorage.setItem('intro-seen', '1'); } catch (e) {}" });
}
async function who(sid) {
  await cdp('Network.clearBrowserCookies');
  await cdp('Network.setCookie', { name: 'jsi_age', value: '18', url: BASE });
  if (sid) await cdp('Network.setCookie', { name: 'sid', value: sid, url: BASE });
}
const EXPECT = `[['compose.js', 'compose-fab'], ['sendy.js', 'sendy-widget']].filter((x) => document.querySelector('script[src*="' + x[0] + '"]'))`;   // the controls this page's own scripts make
const MADE = EXPECT + `.every((x) => document.getElementById(x[1]))`;
async function open(p, w, h) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
  await cdp('Page.navigate', { url: BASE + p });
  const end = Date.now() + 15000;
  while (Date.now() < end) { try { if (await ev('document.readyState === "complete" && !!document.querySelector("footer .nav-foot a")')) break; } catch {} await sleep(100); }
  /* The pinned controls are made by scripts that load late, Sendy only in an idle moment after the page's load (up to two
     seconds later, more on a busy machine): wait for each one whose script this page loads. The music player is not waited
     for: with no song on the disk (a fresh checkout has none) it is not drawn at all. Then wait until the page stops growing. */
  const late = Date.now() + 10000;
  while (Date.now() < late) { try { if (await ev(MADE)) break; } catch {} await sleep(150); }
  await sleep(1100);
  let last = -1, same = 0;
  for (let i = 0; i < 14 && same < 2; i++) { const n = await ev('document.getElementsByTagName("*").length'); if (n === last) same++; else { same = 0; last = n; } await sleep(250); }
}
/* runs in the page: jump to the end, give the page its look, and measure the footer against the page and the pinned controls */
const END = `(async () => {
  const de = document.documentElement, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.scrollTo({ top: de.scrollHeight, left: 0, behavior: 'instant' });
  await wait(650);
  const sh = de.scrollHeight, sy = window.scrollY, vh = window.innerHeight, root = parseFloat(getComputedStyle(de).fontSize);
  const f = document.querySelector('body > footer'), r = f.getBoundingClientRect();
  const words = [];
  f.querySelectorAll('.disclaimer, .footer-tax, .fine, .nav-foot a, .foot-tour > *').forEach((e) => {
    const rg = document.createRange(); rg.selectNodeContents(e);
    for (const q of rg.getClientRects()) if (q.width > 1 && q.height > 1) words.push({ l: q.left, r: q.right, t: q.top, b: q.bottom, say: (e.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 24) });
  });
  const links = Array.from(f.querySelectorAll('.nav-foot a'));
  const pinned = Array.from(document.querySelectorAll('#music-player, #compose-fab, #sendy-widget')).map((e) => {
    const q = e.getBoundingClientRect(); if (!(q.width > 1 && q.height > 1)) return null;
    const on = words.filter((w) => q.left < w.r - 1 && q.right > w.l + 1 && q.top < w.b - 1 && q.bottom > w.t + 1), cs = getComputedStyle(e);
    return { id: e.id, on: on.length, says: on.length ? on[0].say : '', aside: e.classList.contains('foot-yield'), opacity: Number(cs.opacity), pe: cs.pointerEvents };
  }).filter(Boolean);
  const exp = ${EXPECT}.map((x) => document.getElementById(x[1]));   // the controls this page's own scripts make
  const out = { sh, vh, left: sh - vh - Math.round(sy), gap: Math.round(sh - (r.bottom + sy)), bare: Math.round(r.bottom - Math.max(...words.map((w) => w.b))), root,
    side: de.scrollWidth - de.clientWidth, links: links.map((a) => a.textContent.trim()), short: links.filter((a) => a.getBoundingClientRect().height < 43.5).length,
    current: links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent.trim()), pinned, expect: exp.length, made: exp.filter(Boolean).length,
    off: exp.filter((e) => e && getComputedStyle(e).display === 'none').map((e) => e.id) };   // made, but taken off the screen by the page's own rule
  window.scrollBy({ top: -160, left: 0, behavior: 'instant' });
  await wait(450);
  out.stillAside = Array.from(document.querySelectorAll('.foot-yield')).map((e) => e.id);
  return out;
})()`;

const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 5000');
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const ADMIN_ID = 987654, made = [];   // the runner names this id the admin (ADMIN_USER_IDS)
function mkUser(name, id) {
  db.prepare('DELETE FROM users WHERE username = ?').run(name);
  if (id) { db.prepare('DELETE FROM users WHERE id = ?').run(id); db.prepare('INSERT INTO users (id, username, created_at, avatar) VALUES (?,?,?,?)').run(id, name, Date.now() - 40 * 864e5, '🧪'); }
  else db.prepare('INSERT INTO users (username, created_at, avatar) VALUES (?,?,?)').run(name, Date.now() - 40 * 864e5, '🧪');
  const uid = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
  made.push(uid);
  db.prepare("UPDATE users SET holder_state = 'ok', holder_verified_at = ?, onboard_state = 'done' WHERE id = ?").run(Date.now(), uid);   // verified, and the welcome tour done, so nothing stands over the page
  sendNoOf(db, uid);
  const raw = 'tok_ft_' + crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed, sudo_until, sudo_since) VALUES (?,?,?,?,1,?,?)').run(sha(raw), uid, Date.now() - 5000, Date.now() + 864e5, 0, 0);
  return raw;
}

const AZ = (list) => list.every((n, i) => i === 0 || list[i - 1].localeCompare(n, 'en', { sensitivity: 'base' }) < 0);
try {
  if (!CHROME) {
    if (process.env.CI) notes.push('skipping the browser walk: no Chrome or Chromium on this runner (set CHROME_PATH to run it)');
    else check('a Chrome or Chromium to load the pages in (set CHROME_PATH)', false, 'none found');
  } else {
    try { await startChrome(); } catch (e) { e.noChrome = true; throw e; }   // a runner whose Chrome will not start skips the walk, as the other browser suites do
    const member = mkUser('__ft_member'), admin = mkUser('__ft_admin', ADMIN_ID);
    const SIZES = [['1440', 1440, 900, ['/', '/wall', '/about', '/market', '/privacy']], ['1280', 1280, 800, ['/', '/wall', '/market']],
      ['820', 820, 1180, ['/', '/wall', '/about', '/market', '/privacy']], ['390', 390, 844, ['/', '/wall', '/about', '/market', '/privacy']]];
    const rows = [];
    await who(null);
    for (const [label, w, h, paths] of SIZES) for (const p of paths) {
      try { await open(p, w, h); rows.push({ at: label + ' ' + p, w, p, ...(await ev(END)) }); }
      catch (e) { rows.push({ at: label + ' ' + p, w, p, error: String((e && e.message) || e).slice(0, 160) }); }
    }
    const ok = rows.filter((r) => !r.error), list = (f) => rows.filter((r) => r.error || !f(r)).map((r) => r.at + (r.error ? ' ' + r.error : '')).slice(0, 6).join(' | ');
    check('18 pages loaded and measured at their end (five pages at 1440, 820 and 390 px, three at 1280)', ok.length === 18 && ok.every((r) => r.left <= 1), list((r) => r.left <= 1));
    check('the page ends where the footer ends: not one pixel of page under the footer, at any width', ok.every((r) => Math.abs(r.gap) <= 1), ok.map((r) => r.at + ' ' + r.gap).filter((x) => !/ -?[01]$/.test(x)).join(' | '));
    check('  ...and the footer ends 2.4rem under its last line (it was 186 to 232px)', ok.every((r) => r.bare >= r.root * 2.4 - 2 && r.bare <= r.root * 2.4 + 22), ok.map((r) => r.at + ' ' + r.bare + '/' + Math.round(r.root * 2.4)).join(' | '));
    check('  ...nothing runs off the side of the screen', ok.every((r) => r.side <= 0), list((r) => r.side <= 0));
    check('a guest sees the 23 links, A to Z, each at least 44px tall, the page they are on marked', ok.every((r) => r.links.length === 23 && AZ(r.links) && r.short === 0
      && r.links.join('|') === names.join('|') && r.current.join() === ({ '/': 'Home', '/wall': 'Send Wall', '/about': 'About', '/market': 'Market Data', '/privacy': 'Privacy' })[r.p]),
      list((r) => r.links.length === 23 && r.short === 0));
    const all = ok.flatMap((r) => r.pinned.map((c) => ({ ...c, at: r.at, w: r.w })));
    /* Every control a page's scripts make is there, and each is either measured or off the screen by the page's own rule. There is
       one such rule: on the Send Wall the Send It button is hidden while the page's own composer is on screen (compose.js). The
       music player is extra: with no song on the disk (a fresh checkout) it is not drawn, so it is never asked for. */
    const mine = (r) => r.pinned.filter((c) => c.id !== 'music-player').length, whole = (r) => r.made === r.expect && mine(r) + r.off.length === r.expect;
    const tally = (rs) => rs.filter((r) => !whole(r) || r.off.length).map((r) => r.at + ' ' + mine(r) + ' measured, ' + r.off.length + ' off, ' + r.made + '/' + r.expect + ' made').join(' | ');
    const offs = ok.filter((r) => r.off.length).map((r) => r.at);   // where the Send Wall's own composer is still in view at the end of the page
    check('at the end of a page no pinned control is left standing on the footer\'s words: one that would be has stepped aside (faded, a tap goes through it)',
      ok.every(whole) && ok.every((r) => r.off.every((id) => id === 'compose-fab' && r.p === '/wall')) && all.length >= 20 && all.every((c) => !c.on || (c.aside && c.opacity < 0.05 && c.pe === 'none')),
      all.filter((c) => c.on && !(c.aside && c.opacity < 0.05)).map((c) => c.at + ' ' + c.id + ' on "' + c.says + '"').slice(0, 5).join(' | ') || all.length + ' controls' + (ok.every(whole) ? (offs.length ? ' · Send It hidden by the wall\'s own composer on ' + offs.join(', ') : '') : ' · ' + tally(ok)));

    check('  ...and one that stands beside the words stays where it is', all.every((c) => c.on || (!c.aside && c.opacity > 0.9)), all.filter((c) => !c.on && c.aside).map((c) => c.at + ' ' + c.id).slice(0, 5).join(' | '));
    check('  ...on a desktop (1440) and a laptop (1280) none of the three has to move: the footer\'s words stop short of their corners', ok.filter((r) => r.w >= 1024).every(whole) && all.filter((c) => c.w >= 1024).length >= 12 && all.filter((c) => c.w >= 1024).every((c) => !c.on && !c.aside),
      all.filter((c) => c.w >= 1024 && (c.on || c.aside)).map((c) => c.at + ' ' + c.id + ' on "' + c.says + '"').slice(0, 5).join(' | ') || all.filter((c) => c.w >= 1024).length + ' controls' + (ok.filter((r) => r.w >= 1024).every(whole) ? '' : ' · ' + tally(ok.filter((r) => r.w >= 1024))));
    check('  ...on a phone the ones in the footer\'s way do step aside, and every one is back after a scroll up of 160px', all.some((c) => c.w === 390 && c.aside) && ok.every((r) => r.stillAside.length === 0),
      ok.filter((r) => r.stillAside.length).map((r) => r.at + ' ' + r.stillAside.join(',')).slice(0, 5).join(' | '));

    /* a page shorter than the screen: everything but the bar and the footer taken away */
    try {
      await open('/wall', 1440, 900);
      const s = await ev(`(async () => { document.querySelectorAll('body > *:not(nav):not(footer)').forEach((e) => { e.style.display = 'none'; }); await new Promise((r) => setTimeout(r, 300));
        const de = document.documentElement, f = document.querySelector('body > footer').getBoundingClientRect(), nav = document.querySelector('nav.nav').getBoundingClientRect();
        return { sh: de.scrollHeight, vh: innerHeight, bottom: Math.round(f.bottom), top: Math.round(f.top), navBottom: Math.round(nav.bottom) }; })()`);
      check('a page shorter than the screen: it does not scroll, the footer\'s end is the screen\'s end, and the spare room is above the footer', s.sh === s.vh && Math.abs(s.bottom - s.vh) <= 1 && s.top - s.navBottom > 100, JSON.stringify(s));
    } catch (e) { check('the short page ran to the end', false, e && e.message); }

    /* the member's own wall and the admin's two pages join the list, where they fall in the alphabet */
    try {
      await who(member); await open('/wall', 1440, 900);
      const m = await ev(END);
      const mine = await ev(`(() => { const a = document.querySelector('footer .nav-foot a[data-own]'); return a ? a.getAttribute('href') : null; })()`);
      check('signed in, the list gains My Send Wall (your own, after My Profile) and nothing of the admin\'s; the page still ends at its footer', m.links.length === 24 && AZ(m.links)
        && m.links[m.links.indexOf('My Profile') + 1] === 'My Send Wall' && mine === '/u/__ft_member' && !m.links.includes('Admin') && !m.links.includes('Pitch deck') && Math.abs(m.gap) <= 1 && m.short === 0, m.links.join(' · ') + ' gap ' + m.gap);
      await open('/u/__ft_member', 390, 844);
      const u = await ev(END);
      check('  ...on your own wall that link is the one marked as the page you are on', u.current.join() === 'My Send Wall' && Math.abs(u.gap) <= 1, u.current.join() + ' gap ' + u.gap);
      await who(admin); await open('/admin', 1440, 900);
      const a = await ev(END);
      check('the admin sees Admin (after About) and Pitch deck (after Paper Trading) too, 26 links in all; the admin page now ends in the same footer, with nothing under it',
        a.links.length === 26 && AZ(a.links) && a.links[1] === 'Admin' && a.links[a.links.indexOf('Paper Trading') + 1] === 'Pitch deck' && a.current.join() === 'Admin' && Math.abs(a.gap) <= 1, a.links.join(' · ') + ' gap ' + a.gap);
    } catch (e) { check('the signed-in walk ran to the end', false, e && e.message); }
    check('no script error on any load', errors.length === 0, errors.slice(0, 4).join(' | '));
  }
} catch (e) {
  if (e && e.noChrome && process.env.CI) notes.push('skipping the browser walk: Chrome would not start here (' + String(e.message).slice(0, 160) + ')');
  else check('the suite ran to the end', false, (e && e.stack) || e);
} finally {
  try { if (ws) ws.close(); } catch {}
  if (chromeProc) { try { process.kill(-chromeProc.pid, 'SIGKILL'); } catch {} try { chromeProc.kill('SIGKILL'); } catch {} await sleep(300); }
  if (profile) { try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} }
  for (const id of made) {
    for (const t of ['sessions', 'notifications', 'points_events', 'data_history']) { try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id); } catch {} }
    try { db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch {}
  }
  check('everything it made is gone again', db.prepare("SELECT COUNT(*) n FROM users WHERE username LIKE '\\_\\_ft\\_%' ESCAPE '\\'").get().n === 0);
  db.close();
}

let pass = 0;
const SHOW = !!process.env.FOOT_SHOW;   // FOOT_SHOW=1 with the runner's --verbose: a passing check prints what it measured too
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + ((ok && !SHOW) || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
for (const n of notes) console.log('NOTE ' + n);
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
