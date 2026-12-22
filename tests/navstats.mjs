/* ===== The site's numbers in the nav, and their pop-up (owner, 2026-10-29; redone 2026-12-22) ================================
   "only show how many users are currently on the site and how many total Users and views there have been. Show the rest of the
   data when users click on it and it pop's up with more data", with "a graph like Sendy.GG" and "more stats from CloudFlare
   while filtering out the bots".

   1. The files: the pill (a described <button> that says it opens a dialog) reading "● N Sending it · N users · N views", the
      first tier .is-snug, the pill as a 📊 alone in the open row at .is-tight, the lazily-loaded sitestats.js (in check.mjs's
      list and versioned by /api/config), the pop-up's code (FullView, hand-drawn SVG, no inline handlers, honest words), the
      short number format run as written, the privacy page, the README — and what Sendy answers from it.
   2. A server of this suite's own on a throwaway database. Empty first: a view count the site never made is null, never 0. Then
      seeded and started again with no Cloudflare token: visits_daily rows for 101 days with one day missing, accounts made on
      different days in every holder_state, a deleted and a system account that must not count — /api/presence (a script's
      heartbeat is nobody on the site) and /api/site-stats's shape and every number, its limit, and that it carries no names;
      an account made and a member passing the check while the pill's memo is a minute old: the pill and the pop-up agree.
      Then Cloudflare, played by a stand-in on this machine: a read that fails changes nothing and is logged once without the
      token; a read that works makes its days the views (the site's own for the days it lacks), kept in cf_daily, and its
      week is folded for the public (a small country, a profile path, a hidden page and a headless browser are never named).
   3. That server in a muted headless Chrome: the bar at 320–2048 px, signed out and in, never wider than the screen, the
      totals shown where there is room and .is-snug (only when it is needed) where not, always one way in to the pop-up; the
      pill's name and words; a re-fit that leaves a scrolled page in place, and a fresh /about#og-rules that lands; the pop-up
      at 320, 390, 641 and 1280 px and on the 📊 alone — the three numbers, the chart of five lines with its rows, picking a
      day by key and by pointer, the table, the other numbers and Cloudflare's week — no sideways scroll, no date broken
      inside, nothing under the text floor, controls 44px, focus kept in it (and after Try again), Esc closes it and focus
      goes back, and no script error. Without a browser (a CI runner with no Chrome) the third part is skipped and the run
      says so; on a machine that has one, a browser that will not start fails.
   Everything it makes is in its own temporary directories, deleted at the end. */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { ROOT } from './_paths.mjs';

const PUB = (f) => fs.readFileSync(path.join(ROOT, 'public', f), 'utf8');
const results = [], notes = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAV = PUB('nav.js'), SS = PUB('sitestats.js'), CSS = PUB('styles.css'), APP = PUB('app.js'), PRIV = PUB('privacy.html'), ADMIN = PUB('admin.js'), ABOUT = PUB('about.html'), WP = PUB('whitepaper.html');
const SRV = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), CHECK = fs.readFileSync(path.join(ROOT, 'scripts', 'check.mjs'), 'utf8'), README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const decomment = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

/* ═══ 1. the files ═══ */
const pill = NAV.slice(NAV.indexOf('    var notif = document.getElementById(\'nav-notif\');'), NAV.indexOf('  if (document.readyState === \'loading\')'));
check('the pill is a <button type="button"> that says it opens a dialog, with a description of what it does (data-tip, 8+ characters) instead of a title',
  /var live = document\.createElement\('button'\);\n      live\.type = 'button'; live\.id = 'nav-live'; live\.className = 'nav-live';/.test(pill) && /live\.setAttribute\('aria-haspopup', 'dialog'\);/.test(pill)
    && /live\.setAttribute\('data-tip', STATS_TIP\);/.test(pill) && (/var STATS_TIP = '([^']|\\')+';/.exec(pill) || [''])[0].length > 30 && !/live\.title\s*=/.test(pill) && !/live\.href/.test(pill));
check('  ...the count, the label, then the two totals in .nav-live-more — users and views, no ✓ and no "verified" in the bar — each a "·" until the first answer',
  pill.includes('<b class="nav-live-n">·</b><span class="nav-live-lbl">Sending&nbsp;it</span>') && pill.includes('<span class="nav-live-more">') && pill.includes('<b class="nav-live-un">·</b><span class="nav-live-word">users</span>')
    && pill.includes('<b class="nav-live-wn">·</b><span class="nav-live-word">views</span>') && !/nav-live-vn|nav-live-tick|>verified</.test(pill) && !/nav-live-vn|nav-live-tick/.test(CSS));
check('  ...its name reads all three numbers in words ("1 user", "2 users"), and a number the server could not read says so (never a 0)',
  /live\.setAttribute\('aria-label', j\.active \+ ' ' \+ \(j\.active === 1 \? 'person' : 'people'\) \+ ' Sending it right now, ' \+/.test(pill) && /'users not known just now'/.test(pill) && /'page views not known just now'/.test(pill)
    && /if \(known\(j\.users\)\) \{ uEl\.textContent = shortNum\(j\.users\); uWord\.textContent = j\.users === 1 \? 'user' : 'users'; \}/.test(pill) && /if \(known\(j\.views\)\) \{ wEl\.textContent = shortNum\(j\.views\); wWord\.textContent = j\.views === 1 \? 'view' : 'views'; \}/.test(pill));
// the short format, run as written
let shortNum = null;
try { shortNum = new Function(/(function shortNum\(n\) \{[\s\S]*?\n      \})/.exec(pill)[1] + '\nreturn shortNum;')(); } catch (e) { notes.push('could not run shortNum(): ' + e.message); }
const CASES = [[0, '0'], [7, '7'], [999, '999'], [1000, '1K'], [1234, '1.2K'], [2833, '2.8K'], [2899, '2.8K'], [9999, '9.9K'], [12345, '12K'], [999999, '999K'], [1000000, '1M'], [1234567, '1.2M'], [25e9, '25B']];
const wrong = shortNum ? CASES.filter(([n, s]) => shortNum(n) !== s).map(([n, s]) => n + '→' + shortNum(n) + ' (want ' + s + ')') : ['not run'];
check('the short number format: whole under 1,000, then 1.2K / 12K / 1.2M — cut, never rounded up (2,899 is 2.8K, never 2.9K)', !wrong.length, wrong.join(', '));
check('a press (Enter and Space are presses of a <button>) fetches public/sitestats.js once — versioned from /api/config — and opens it; a failed fetch says so',
  /live\.addEventListener\('click', function \(\) \{ openStats\(live\); \}\);/.test(pill) && /sc\.src = '\/sitestats\.js' \+ \(av\['sitestats\.js'\] \? '\?v=' \+ encodeURIComponent\(av\['sitestats\.js'\]\) : ''\);/.test(pill)
    && /if \(window\.SiteStats\) return Promise\.resolve\(window\.SiteStats\);/.test(pill) && /sendToast\('⚠️ The numbers could not load — reload the page and try again\.'\)/.test(pill)
    && /'sitestats\.js': assetVer\('sitestats\.js'\)/.test(SRV) && /\['sitestats\.js', 'nav\.js'\]/.test(CHECK) && fs.existsSync(path.join(ROOT, 'public', 'sitestats.js')));
check('where the bar has no room for the pill, the pop-down menu carries the same way in (a described button), shown only then',
  /var entry = document\.createElement\('button'\);\n      entry\.type = 'button'; entry\.className = 'nav-stats-open';/.test(pill) && /entry\.setAttribute\('data-tip', STATS_TIP\);/.test(pill) && /entry\.addEventListener\('click', function \(\) \{ close\(\); openStats\(toggle\); \}\);/.test(pill)
    && /\.nav-stats-open \{ display: none; \}/.test(CSS) && /\.nav\.is-compact\.is-tight \.nav-menu > \.nav-stats-open \{ display: flex; \}/.test(CSS) && /@media \(max-width: 560px\) \{ \.nav\.is-compact \.nav-menu > \.nav-stats-open \{ display: flex; \} \}/.test(CSS)
    && /:scope > a, :scope > \.nav-stats-open/.test(NAV));
check('the bar lets the new numbers go first: .is-snug heads the tiers, and on a wide screen the row is tried without them before it loses the live count',
  /var TIERS = \['is-snug', 'is-tight', 'is-tighter', 'is-tightest', 'is-bare'\];/.test(NAV) && /nav\.classList\.add\('is-snug'\);\n          if \(rowFits\(\)\) compact = false;/.test(NAV)
    && /\.nav\.is-snug \.nav-live-more \{ display: none; \}/.test(CSS) && /@media \(max-width: 700px\) \{ \.nav-live-lbl, \.nav-live-more \{ display: none; \}/.test(CSS));
const fitFn = NAV.slice(NAV.indexOf('    function fit() {'), NAV.indexOf('    function fitSoon()'));
check('  ...and measuring never moves the page: scroll anchoring is off while the row is tried, and fit() never scrolls — the one real change is made with anchoring back on, for the browser to follow (a scroll of ours cancelled its glide to a #section)',
  /var anchoring = function \(on\) \{ html\.style\.overflowAnchor = on \? anchor0\[0\] : 'none'; body\.style\.overflowAnchor = on \? anchor0\[1\] : 'none'; \};/.test(fitFn) && /anchoring\(false\);/.test(fitFn)
    && /nav\.className = before \+ ' is-measuring'; void nav\.offsetHeight;\n        anchoring\(true\);\n        nav\.className = after; void nav\.offsetHeight;/.test(fitFn) && /\} else anchoring\(true\);/.test(fitFn) && !/scroll(To|By)\s*\(/.test(decomment(fitFn)));
check('in the open row of links .is-tight leaves the pill as a 📊 button alone — the row\'s way in to the numbers, since only the pop-down carries 📊 Site numbers; in the pop-down form .is-tight hides it as before',
  /live\.innerHTML = '<span class="nav-live-ico" aria-hidden="true">📊<\/span><span class="nav-live-dot"/.test(pill) && /\.nav-live-ico \{ display: none;/.test(CSS)
    && /\.nav\.is-compact\.is-tight \.nav-live \{ display: none; \}/.test(CSS) && /\.nav\.is-tight \.nav-live > :not\(\.nav-live-ico\) \{ display: none; \}/.test(CSS) && /\.nav\.is-tight \.nav-live \.nav-live-ico \{ display: inline; \}/.test(CSS)
    && !/\.nav\.is-tight \.nav-live,/.test(CSS));
check('until the first answer each "·" stands in the room its number will take (so the new numbers never show and then vanish), and the first answer is measured again as a whole',
  /\.nav-live:not\(\.is-live\) \.nav-live-n, \.nav-live:not\(\.is-live\) \.nav-live-un, \.nav-live:not\(\.is-live\) \.nav-live-wn \{ display: inline-block; min-width: 1ch; text-align: center; \}/.test(CSS)
    && /\.nav-live:not\(\.is-live\) \.nav-live-un \{ min-width: 2ch; \}/.test(CSS) && /\.nav-live:not\(\.is-live\) \.nav-live-wn \{ min-width: 3\.4ch; \}/.test(CSS) && /var first = !live\.classList\.contains\('is-live'\);\n        live\.classList\.add\('is-live'\);\n        if \(first\) fitSoon\(\);/.test(pill));
const ssCode = decomment(SS);
check('the pop-up opens in FullView as a centred sheet with its heading, from GET /api/site-stats; FullView knows the sheet',
  /FullView\.open\(\{ title: 'Just Send It, in numbers', size: 'sheet', closeLabel: 'Close the numbers', opener: o\.opener,/.test(SS) && /fetch\('\/api\/site-stats', \{ credentials: 'same-origin' \}\)/.test(SS)
    && /root\.classList\.toggle\('is-sheet', o\.size === 'sheet'\);/.test(APP) && /\.cf\.is-sheet \.cf-dialog \{ max-width: 1200px; height: auto; max-height: 100%; \}/.test(CSS));
check('  ...CSP-safe and library-free: no inline handler, no <script>, no style attribute, no outside address; the chart and the share bars are SVG it draws itself',
  !/\son[a-z]+\s*=\s*\\?["']/i.test(ssCode) && !/<script/i.test(ssCode) && !/style="/.test(ssCode) && !/https?:\/\//.test(ssCode) && /<svg class="ss-svg" viewBox="0 0 ' \+ W \+ ' ' \+ H \+ '" preserveAspectRatio="none" aria-hidden="true" focusable="false">/.test(SS)
    && /<svg class="ss-share-bar" viewBox="0 0 100 6"/.test(SS));
check('  ...the chart is sendy.gg\'s: five lines, each in its own colour and on its own scale (the top of each is its own highest day), a day with no number a break in its line and never a 0',
  /\{ key: 'views', label: 'Views, all time'/.test(SS) && /\{ key: 'day', label: 'Views in the day'/.test(SS) && /\{ key: 'people', label: 'People in the day'/.test(SS) && /\{ key: 'users', label: 'Users'/.test(SS) && /\{ key: 'verified', label: 'Verified members'/.test(SS)
    && /hist\.forEach\(function \(r\) \{ if \(known\(r\[sr\.key\]\) && r\[sr\.key\] > max\) max = r\[sr\.key\]; \}\);/.test(SS) && /else if \(seg\.length\) \{ segs\.push\(seg\); seg = \[\]; \}/.test(SS)
    && /\.ss-l--views \{ stroke: var\(--neon-cyan\); \} \.ss-l--day \{ stroke: var\(--neon-violet\); \} \.ss-l--people \{ stroke: var\(--gold\); \} \.ss-l--users \{ stroke: var\(--green-bright\); \} \.ss-l--verified \{ stroke: var\(--text\); \}/.test(CSS)
    && /\.ss-row--views \{ --ss-k: var\(--neon-cyan\); \} \.ss-row--day \{ --ss-k: var\(--neon-violet\); \} \.ss-row--people \{ --ss-k: var\(--gold\); \} \.ss-row--users \{ --ss-k: var\(--green-bright\); \} \.ss-row--verified \{ --ss-k: var\(--text\); \}/.test(CSS));
check('  ...and a slider over its days for the keyboard: ← → ↑ ↓, PageUp and PageDown (a week), Home and End; a pointer over it or a tap picks a day, a mouse that leaves goes back to today',
  /class="ss-chart" role="slider" tabindex="0" aria-label="The day the rows above show" aria-orientation="horizontal" aria-valuemin="0"/.test(SS) && /chart\.addEventListener\('pointermove', pick\);/.test(SS) && /chart\.addEventListener\('pointerdown', pick\);/.test(SS)
    && /chart\.addEventListener\('pointerleave', function \(e\) \{ if \(e\.pointerType === 'mouse' && at != null\) show\(null\); \}\);/.test(SS)
    && ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].every((k) => SS.includes("e.key === '" + k + "'")) && /\.ss-mark\.is-off \{ display: none; \}/.test(CSS));
check('  ...honest copy: every date from the answer; the Users and Verified lines "are not a record of past counts"; who counted the views (Cloudflare, the site, or both); the foot line and the Wall link',
  /'Views are pages opened by people since ' \+ esc\(day\(v\.since, true\)\) \+ ', bots left out'/.test(SS) && /v\.source === 'site' \? '\.' : ': Cloudflare’s count, the network that serves the site'/.test(SS) && /and the site’s own for a day Cloudflare has none\./.test(SS)
    && /The Users and Verified lines place today’s accounts on the day each joined or last passed the wallet check: they are not a record of past counts\./.test(SS) && /Users are all accounts, verified or not\./.test(SS)
    && /Counted by this site from its own records — no tracker, no third party\./.test(SS) && /Views are Cloudflare’s count; people and accounts are counted by this site from its own records\. Totals only, nobody’s row\./.test(SS)
    && /<a class="ss-wall" href="\/wall">See who’s posting on the Wall →<\/a>/.test(SS) && !/\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/.test(ssCode));   // no date written in
check('  ...the people count says what it counts: once per network and browser a day (countVisit fingerprints the address and the browser string), never "once per device"',
  /once per network and browser a day \(a phone that changes network counts twice\)\./.test(SS) && !/once per device/.test(SS) && /'v:' \+ fp\(\(clientIp\(req\) \|\| ''\) \+ '\\n' \+ ua\)/.test(SRV));
check('  ...Cloudflare\'s week says whose count it is and that a small country is not named; a share under 1% reads "<1%", never 0%',
  /Cloudflare’s count, totals only\. A country with fewer than 5 views is under Elsewhere\./.test(SS) && /shown = pct > 0 && pct < 1 \? '<1%' : Math\.round\(pct\) \+ '%'/.test(SS) && /if \(k === 'other'\) return 'Elsewhere';/.test(SS));
check('  ...after Try again, focus stays in the dialog (the dialog itself, then the new Try again if that fails too), never on the page under it',
  /if \(dlg && box\.contains\(document\.activeElement\)\) \{ try \{ dlg\.focus\(\{ preventScroll: true \}\); \} catch \(e\) \{\} \}/.test(SS) && /b\.addEventListener\('click', function \(\) \{ load\(box, alive, true\); \}\);/.test(SS));
check('  ...while it is open, all three numbers now follow the bar\'s own poll, so the pill and the pop-up agree',
  /\[\['\.ss-live-num', j\.active\], \['\.ss-users-num', j\.users\], \['\.ss-views-num', j\.views\]\]/.test(SS) && /class="ss-num ss-users-num"/.test(SS) && /class="ss-num ss-views-num"/.test(SS));
check('the server: users = every account not the site\'s own and not deleted, verified among them; views = Cloudflare\'s day where it has one, else the site\'s own; kept a minute, the rows five, the live count never',
  /const SITE_TOTALS_MS = 60e3, SITE_SERIES_MS = 5 \* 60e3, SITE_SERIES_DAYS = 90;/.test(SRV) && /const SITE_USERS_WHERE = 'system = 0 AND deleted_at IS NULL';/.test(SRV) && /const SITE_VERIFIED_WHERE = SITE_USERS_WHERE \+ " AND holder_state = 'ok'";/.test(SRV)
    && /SELECT COUNT\(\*\) users, COALESCE\(SUM\(holder_state = 'ok'\), 0\) verified FROM users WHERE \$\{SITE_USERS_WHERE\}/.test(SRV) && /const viewsOn = \(d\) => \{ const c = cf\.get\(d\); if \(c\) return c\.n; const r = own\.get\(d\); return r \? r\.views : null; \};/.test(SRV)
    && /now: \{ active: presenceCount\(\), activeWindowSec: Math\.round\(PRESENCE_WINDOW \/ 1000\), users: t\.users, verified: t\.verified, views: t\.views, viewsSince: t\.viewsSince \}/.test(SRV)
    && /siteTotalsSet\(\{ users: usersTotal, verified: verifiedTotal, views: since \? cumViews : null, viewsSince: since \}\);/.test(SRV)
    && /if \(!rateLimit\('pres:' \+ clientIp\(req\), 240, 6e4\)\) return send\(res, 200, \{ active: presenceCount\(\), \.\.\.siteTotals\(\) \}\);/.test(SRV)
    && /if \(!rateLimit\('sstats:' \+ clientIp\(req\), 120, 6e4\)\) return send\(res, 429, \{ error: 'slow down' \}, \{ 'Retry-After': '60' \}\);/.test(SRV));
check('  ...a crawler or a script is nobody on the site: its heartbeat is answered and not counted (the same filter that keeps it out of the views), and the site\'s own checks are left out too',
  /const isBotUa = \(ua\) => \{ const u = String\(ua \|\| ''\); return !\/Mozilla\\\/\/\.test\(u\) \|\| VISIT_BOT\.test\(u\) \|\| VISIT_OWN\.test\(u\); \};/.test(SRV) && /if \(!isBotUa\(req\.headers\['user-agent'\]\)\) \{/.test(SRV)
    && /if \(isBotUa\(ua\)\) \{ db\.prepare\('UPDATE visits_daily SET bots = bots \+ 1 WHERE day = \?'\)\.run\(day\); return; \}/.test(SRV));
check('  ...Cloudflare is dormant until CF_ANALYTICS_TOKEN_FILE is set (no token, no request), read every 15 minutes with the site\'s honest name, kept by day in cf_daily, and its week shown only while fresh (3 hours)',
  /const CF_ANALYTICS_TOKEN_FILE = String\(process\.env\.CF_ANALYTICS_TOKEN_FILE \|\| ''\)\.trim\(\) \|\| null;/.test(SRV) && /const cfStats = CF_ANALYTICS_TOKEN_FILE \? CFSTATS\.create\(\{/.test(SRV) && /if \(cfStats\) \{ setTimeout\(cfStatsRound, 3000\)\.unref\(\); setInterval\(cfStatsRound, CF_STATS_MS\)\.unref\(\); \}/.test(SRV)
    && /const CF_STATS_MS = 15 \* 60e3, CF_STALE_MS = 3 \* 3600e3, CF_MIN_GROUP = 5;/.test(SRV) && /'User-Agent': HONEST_UA \}, signal: AbortSignal\.timeout\(20000\)/.test(SRV)
    && /CREATE TABLE IF NOT EXISTS cf_daily \(day TEXT PRIMARY KEY, rollup INTEGER, pageviews INTEGER, uniques INTEGER, people INTEGER, visits INTEGER\)/.test(SRV) && /if \(!s \|\| now\(\) - s\.okAt > CF_STALE_MS\) return null;/.test(SRV)
    && /^# CF_ANALYTICS_TOKEN_FILE=/m.test(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8')));
check('  ...and the admin page\'s Activity says whether Cloudflare is connected and puts its count beside the site\'s own, day by day',
  /\['cfViews', 'Cloudflare: people’s page views'\], \['cfAll', 'Cloudflare: all page views'\]/.test(ADMIN) && /<li><b>Cloudflare<\/b>: /.test(ADMIN) && /not connected\. Set CF_ANALYTICS_TOKEN_FILE/.test(ADMIN)
    && /cfViews: cf\[d\] \? cf\[d\]\.n : null, cfAll: cf\[d\] \? cf\[d\]\.pageviews : null/.test(SRV) && /cloudflare: cfStatsState\(\)/.test(SRV));
check('the privacy page says what the pop-up shows everyone: the daily totals, the number of accounts and of verified members with their day-by-day lines (one day\'s step can be one member\'s), and Cloudflare\'s counts — in the short version, its rows and section 7',
  /are also shown to everyone in the numbers pop-up behind the menu bar's &ldquo;Sending it&rdquo; count, and so are the number of accounts and of verified members, each with a day-by-day line of how many of them had joined, or had last passed the holder check, by each day: counts only, never who \(though while there are few members, one day's step in a line can be a single member's\)\./.test(PRIV)
    && /The pop-up also shows totals that <b>Cloudflare<\/b>, the network that serves the site, counts as it serves it: page views by day, and the past week's views by country, kind of device, browser and page \(section 7\)\./.test(PRIV)
    && /The number of accounts is public there too, with a line of how many of them had joined by each day, counted the same way\. A member who loses the pass leaves the verified count and its line; a deleted account leaves both\./.test(PRIV)
    && /<p id="p7-cf"><b>Cloudflare's counts, in the numbers pop-up\.<\/b>/.test(PRIV) && /never an IP address, never a single request, never anything about an account/.test(PRIV) && /A country with fewer than five views in the week is not named, and a page is named only when it is one of the site's own pages/.test(PRIV)
    && /everyone sees each day's totals of people and page views in the menu bar's numbers pop-up — totals only, never who/.test(PRIV) && /Version 2026-12-22 · \$Send/.test(PRIV) && !/shown only to the operator/.test(PRIV));
check('About and the White Paper describe the pill as it is — Sending it · users · views — and say who counts the views',
  /<b>● Sending it · users · views<\/b>/.test(ABOUT) && /<b>users<\/b>, every account a person has made, verified or not/.test(ABOUT) && /Views are counted by Cloudflare, the network that serves the site; people and accounts are counted by the site itself\./.test(ABOUT) && !/✓ verified/.test(ABOUT)
    && /<span class="mono">● N Sending it · N users · N views<\/span>/.test(WP) && /<li><strong>Users<\/strong> is how many accounts people have made/.test(WP) && /<h3>The past week, from Cloudflare<\/h3>/.test(WP) && /the lines are not comparable by height/.test(WP) && !/✓ N verified/.test(WP));
const readmeRow = (README.split('\n').find((l) => l.startsWith('| **● The site\'s numbers, in the nav** |')) || '');
check('the README describes the pill, the pop-up, the three definitions and /api/site-stats — the definitions first, the pill as a pattern (no example figures to drift from the site\'s, no "2.8K" for a sentence splitter to break)',
  /^\| \*\*● The site's numbers, in the nav\*\* \| The three numbers beside the 🔔 in the menu bar mean: \*\*Sending it\*\*, the people with a page of the site open in the last minute or so; \*\*users\*\*, every account a person has made, verified or not; \*\*views\*\*, the pages opened by people, bots left out, over the site's whole life\./.test(readmeRow)
    && readmeRow.includes('`● N Sending it · N users · N views`') && !/\d\.\d/.test(readmeRow.replace(/`[^`]*`/g, '')) && !/\b\d+ (Sending it|users\b)/.test(readmeRow)
    && /`CF_ANALYTICS_TOKEN_FILE`/.test(readmeRow) && /GET \/api\/site-stats/.test(readmeRow) && /not a record of the count on past days/.test(readmeRow) && /📊 Site numbers/.test(readmeRow) && /a country with fewer than five views is under Elsewhere/.test(readmeRow)
    && /^  - `CF_ANALYTICS_TOKEN_FILE` — the path of a file holding a Cloudflare API token with Zone, Analytics, Read on the site's zone and nothing else\./m.test(README));
// …and what Sendy (lib/sendybrain.js, which serves README §1–4 to everyone) answers from it, run over this tree's own files
let sendyNav = null;
try {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const SB = req(path.join(ROOT, 'lib', 'sendybrain.js')), MD = req(path.join(ROOT, 'lib', 'marketdata.js'));
  const sdb = new DatabaseSync(':memory:');
  sdb.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, points INTEGER DEFAULT 0, system INTEGER DEFAULT 0, deleted_at INTEGER, created_at INTEGER);
    CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INTEGER, text TEXT, board TEXT, community_id INTEGER, call_id INTEGER, private INTEGER DEFAULT 0, squad_id INTEGER, created_at INTEGER);
    CREATE TABLE comments (id INTEGER PRIMARY KEY, post_id INTEGER, user_id INTEGER, text TEXT, created_at INTEGER);
    CREATE TABLE calls (id INTEGER PRIMARY KEY, user_id INTEGER, token_addr TEXT, symbol TEXT, name TEXT, post_id INTEGER, squad_id INTEGER, wallet TEXT, created_at INTEGER);
    CREATE TABLE communities (id INTEGER PRIMARY KEY, symbol TEXT, name TEXT, token_addr TEXT, status TEXT, official INTEGER, demo INTEGER, member_count INTEGER, qual_count INTEGER, c_price REAL, c_mc REAL, c_liq REAL, c_holders INTEGER, c_at INTEGER, created_at INTEGER, went_live_at INTEGER);
    CREATE TABLE squads (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE token_cache (token_addr TEXT, pair_json TEXT, symbol TEXT, name TEXT, found INTEGER, reads INTEGER, updated_at INTEGER);
    CREATE TABLE sendy_qa (id INTEGER PRIMARY KEY, q TEXT, a TEXT, page TEXT, at INTEGER, up INTEGER DEFAULT 0, down INTEGER DEFAULT 0);`);
  MD.migrate(sdb);
  const brain = SB.createSendyBrain({ db: sdb, root: ROOT, siteMap: '' });
  brain.migrate(); await brain.tick();
  sendyNav = [];
  for (const q of ['what do the numbers in the nav mean?', 'what does users mean in the nav?']) sendyNav.push((await brain.answerBrain(q, '/', [])).answer || '');
  try { sdb.close(); } catch {}
} catch (e) { notes.push('could not run Sendy\'s brain: ' + e.message); }
check('  ...so Sendy, asked "what do the numbers in the nav mean?" (or what "users" means there), quotes the three definitions — not example figures, and no "2. 8K"',
  sendyNav && sendyNav.length === 2 && sendyNav.every((a) => /Sending it ?, the people with a page of the site open/.test(a) && /users ?, every account a person has made, verified or not/.test(a) && /views ?, the pages opened by people/.test(a)
    && !/\d\. \d/.test(a) && !/\b\d+ Sending it|✓ \d/.test(a)), JSON.stringify(sendyNav).slice(0, 400));

/* ═══ 2. a server of our own ═══ */
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const PORT = await freePort();
const B = 'http://localhost:' + PORT;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsi-navstats-'));
fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
fs.writeFileSync(path.join(dataDir, '.data_key'), randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
// nothing it does leaves this machine: a fetch to anywhere but here fails at once, as a dead address would
const guard = path.join(dataDir, 'guard.mjs');
fs.writeFileSync(guard, `const real = globalThis.fetch;
globalThis.fetch = async function (input, init) {
  let u = null; try { u = new URL(typeof input === 'string' ? input : (input && input.url) || String(input)); } catch {}
  if (u && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]')) return real.call(this, input, init);
  throw new TypeError('fetch failed');
};
`);
const DEAD = 'http://127.0.0.1:9/';
const env = { ...process.env, PORT: String(PORT), JSI_DATA_DIR: dataDir, DATA_DIR: dataDir, BASE_URL: B, NODE_ENV: 'test', SEED_INVITE_CODE: '12345', TOS_GATE: '1',
  TRUST_PROXY: '1', TRUST_PROXY_FROM: 'loopback', SEED_CODES_OPEN: '1', DATA_KEY: '', DATA_KEY_FILE: '', BACKUP_DIR: path.join(dataDir, 'backups'), KEY_ROTATE_EXTRA_DBS: '',
  RPC_URL: DEAD, CHART_SRC_DS_URL: DEAD, CHART_SRC_GT_URL: DEAD, TOKSEARCH_GT_URL: DEAD, TOKSEARCH_DS_URL: DEAD, MC_DEXSCREENER_URL: DEAD, MC_GECKO_URL: DEAD, MC_GOPLUS_URL: DEAD,
  ETH_RPC_URL: DEAD, SOL_RPC_URL: DEAD, JUPITER_URL: DEAD, MARKET_COLLECT: '0', BLOCKSCOUT_URL: '', OUTBOUND_MAX_WAIT_MS: '2000',
  CF_ANALYTICS_TOKEN_FILE: '', CF_ANALYTICS_API: '', CF_ZONE_ID: '', CF_ZONE_NAME: '' };   // no Cloudflare until the third start below
let server = null, slog = '';
async function boot(extra) {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', pathToFileURL(guard).href, 'server.js'], { cwd: ROOT, env: { ...env, ...(extra || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { slog += d; }); server.stderr.on('data', (d) => { slog += d; });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(B + '/healthz')).ok) return true; } catch {} await sleep(150); }
  return false;
}
async function halt() { if (!server) return; const s = server; server = null; const done = new Promise((r) => s.once('exit', r)); try { s.kill('SIGTERM'); } catch {} await Promise.race([done, sleep(4000)]); }
// TEST-NET-2: a fresh address for each limit that is counted — never one this run has used already (two picks landing on the
// same address put one request too many in the 120-a-minute count: CI, 2026-12-09, [200,429,429])
const ipsUsed = new Set();
const ip = () => { let a; do { a = '198.51.100.' + (1 + (randomBytes(1)[0] % 250)); } while (ipsUsed.has(a)); ipsUsed.add(a); return a; };
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function api(p, o = {}) {
  const r = await fetch(B + p, { headers: { 'X-Forwarded-For': o.ip || ip(), ...(o.ua ? { 'User-Agent': o.ua } : {}), ...(o.headers || {}) } });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text, h: (k) => r.headers.get(k) || '' };
}
const today = new Date().toISOString().slice(0, 10);
const dayOff = (n) => new Date(Date.parse(today + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const at = (n) => Date.parse(dayOff(n) + 'T12:00:00Z');
const range = (a, b) => { const o = []; for (let k = a; k >= b; k--) o.push(k); return o; };   // days ago, oldest first
const sum = (ks, f) => ks.reduce((t, k) => t + (f(k) || 0), 0);
const diff = (got, want) => Object.keys(want).filter((k) => JSON.stringify((got || {})[k]) !== JSON.stringify(want[k])).map((k) => k + ' ' + JSON.stringify((got || {})[k]) + ' (want ' + JSON.stringify(want[k]) + ')');

/* Cloudflare, played on this machine (the guard above lets nothing else out): GET /zones?name= and POST /graphql, answered
   from the day numbers below. It has days 130…2 ago, and one day before those when it served bots only; the last two days
   it does not have yet, so they are the site's own. A day's people count is the exact filter's for the last 28 days
   (the past week asked again on its own) and the daily rollup's before that. */
const CF_TOKEN = 'cfut_navstats_' + randomBytes(12).toString('hex');
const tokenFile = path.join(dataDir, 'cf-token');
fs.writeFileSync(tokenFile, CF_TOKEN + '\n', { mode: 0o600 });
const CF_FIRST = 130, CF_LAST = 2;
const cfRoll = (k) => 25 + (k % 5), cfWide = (k) => 40 + (k % 3), cfNear = (k) => 50 + k;
const cfN = (k) => (k <= 6 ? cfNear(k) : k <= 28 ? cfWide(k) : cfRoll(k));
const cfSeen = [];
let cfMode = 'fail';
const cfSrv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    let q = ''; try { q = JSON.parse(body).query || ''; } catch {}
    cfSeen.push({ method: req.method, path: u.pathname, name: u.searchParams.get('name'), auth: req.headers.authorization || '', ua: req.headers['user-agent'] || '', q });
    const out = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (cfMode === 'fail') return out(403, { success: false, errors: [{ message: 'Authentication error (stand-in)' }] });
    if (req.method === 'GET' && u.pathname === '/zones') return out(200, { success: true, errors: [], result: u.searchParams.get('name') === 'navstats.test' ? [{ id: 'a'.repeat(32), name: 'navstats.test' }] : [] });
    if (req.method !== 'POST' || u.pathname !== '/graphql') return out(404, { success: false, errors: [{ message: 'no such route' }] });
    const z = {};
    if (/g:httpRequests1dGroups/.test(q)) {
      z.g = range(CF_FIRST + 1, CF_LAST).map((k) => {
        const people = k > CF_FIRST ? 0 : cfRoll(k);
        return { dimensions: { date: dayOff(k) }, uniq: { uniques: 30 }, sum: { pageViews: people + 66, browserMap: [{ uaBrowserFamily: 'Chrome', pageViews: Math.max(0, people - 5) }, { uaBrowserFamily: 'MobileSafari', pageViews: Math.min(5, people) },
          { uaBrowserFamily: 'Unknown', pageViews: 50 }, { uaBrowserFamily: 'ChromeHeadless', pageViews: 7 }, { uaBrowserFamily: 'GoogleBot', pageViews: 9 }] } };
      });
    }
    const days = (a, f) => range(a, CF_LAST).map((k) => ({ count: f(k), sum: { visits: f(k) - 10 }, dimensions: { date: dayOff(k) } }));
    const split = (list) => list.map(([k, n]) => ({ count: n, dimensions: { k } }));
    if (/wide:httpRequestsAdaptiveGroups/.test(q)) z.wide = days(28, cfWide);
    if (/near:httpRequestsAdaptiveGroups/.test(q)) {
      z.near = days(6, cfNear); z.day = [{ count: 77 }]; z.week = [{ count: 400, sum: { visits: 250 } }];
      z.country = split([['US', 200], ['DE', 90], ['GB', 40], ['XX', 30], ['T1', 20], ['FR', 4]]);   // unknown, Tor and a country of 4 views: never named
      z.device = split([['desktop', 300], ['mobile', 90], ['tablet', 10]]);
      z.browser = split([['Chrome', 250], ['MobileSafari', 100], ['Firefox', 30], ['HeadlessChrome', 5]]);
      z.page = split([['/', 150], ['/market', 80], ['/u/ns_ok_b', 40], ['/wall', 30], ['/dex', 20], ['/t/SID123', 10]]);   // a profile, the hidden page and a ticket: never named
    }
    out(200, { data: { viewer: { zones: [z] } }, errors: null });
  });
});
await new Promise((ok) => cfSrv.listen(0, '127.0.0.1', ok));
const CF_ENV = { CF_ANALYTICS_TOKEN_FILE: tokenFile, CF_ANALYTICS_API: 'http://127.0.0.1:' + cfSrv.address().port, CF_ZONE_NAME: 'www.navstats.test' };
let db = null, chromeProc = null, profile = null;
let SEED = null;

try {
  /* — empty: nothing counted yet is null, never 0 — */
  check('the suite\'s own server comes up on an empty database', await boot(), slog.slice(-300));
  const e1 = await api('/api/presence'), e2 = await api('/api/site-stats');
  check('before the site has counted a page: /api/presence says views and since are not known (null), and 0 users is a real 0',
    e1.status === 200 && e1.j && typeof e1.j.active === 'number' && e1.j.views === null && e1.j.viewsSince === null && e1.j.users === 0 && e1.j.verified === 0, e1.text);
  const eh = (e2.j && e2.j.history) || [], em = (e2.j && e2.j.more) || {};
  check('  ...and /api/site-stats draws no day it did not count: one row, today\'s, with no views and no people (null, never 0), no since, no Cloudflare, and every other count it has not made is null',
    e2.status === 200 && e2.j && e2.j.now.views === null && e2.j.views.since === null && e2.j.views.source === 'site' && e2.j.views.cloudflare === null && e2.j.cloudflare === null
      && eh.length === 1 && eh[0].d === today && eh[0].views === null && eh[0].day === null && eh[0].people === null && eh[0].users === 0 && eh[0].verified === 0
      && em.viewsToday === null && em.views7d === null && em.bestDay === null && em.peopleToday === null && em.peopleAvg7 === null && em.busiestDay === null && em.pagesEach === null && em.botsLeftOut === null && em.posts === 0, e2.text.slice(0, 400));
  await halt();

  /* — seeded, then started again (the numbers are kept in memory, so a fresh start reads the seed) — */
  db = new DatabaseSync(path.join(dataDir, 'app.db')); db.exec('PRAGMA busy_timeout = 5000');
  const rows = [];
  for (let n = 100; n >= 0; n--) {
    if (n === 5) continue;   // a day the site served no page at all: no row
    const visitors = 10 + (n % 7), views = 3 * visitors + (n % 4);
    rows.push([dayOff(n), visitors, views]);
    db.prepare('INSERT INTO visits_daily (day, visitors, members, views, bots) VALUES (?,?,?,?,?)').run(dayOff(n), visitors, 1, views, 40);
  }
  // an account made `ago` days back (0: a second ago)
  const mk = (name, ago, extra) => {
    db.prepare('INSERT INTO users (username, created_at, avatar) VALUES (?,?,?)').run(name, ago ? at(ago) : Date.now() - 1000, '🧪');
    const id = db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
    const all = { onboard_state: 'done', ...extra };
    db.prepare('UPDATE users SET ' + Object.keys(all).map((k) => k + ' = ?').join(', ') + ' WHERE id = ?').run(...Object.values(all), id);
    return id;
  };
  mk('ns_ok_old', 120, { holder_state: 'ok', holder_verified_at: at(95) });   // made and verified before the 90 days shown: carried into the first
  const okB = mk('ns_ok_b', 60, { holder_state: 'ok', holder_verified_at: at(10) });
  const okC = mk('ns_ok_c', 25, { holder_state: 'ok', holder_verified_at: at(3) });
  mk('ns_ok_d', 25, { holder_state: 'ok', holder_verified_at: at(3) });
  mk('ns_ok_today', 4, { holder_state: 'ok', holder_verified_at: Date.now() - 1000 });
  mk('ns_ok_nodate', 120, { holder_state: 'ok' });   // verified, with no day kept
  mk('ns_pending', 20, { holder_state: 'pending', holder_verified_at: at(20) });   // a re-check under way: a user, not verified now
  mk('ns_failed', 120, { holder_state: 'failed' });
  mk('ns_none', 2, {});
  mk('ns_deleted', 120, { holder_state: 'ok', holder_verified_at: at(30), deleted_at: at(2) });
  const sys = mk('ns_system', 120, { holder_state: 'ok', holder_verified_at: at(40), system: 1 });
  const member = mk('ns_member', 0, {});
  // one post and one comment count; a private post, what hangs under it, and the site's own account's do not
  const post = (uid, priv) => Number(db.prepare('INSERT INTO posts (user_id, text, created_at, private) VALUES (?,?,?,?)').run(uid, 'navstats post', at(1), priv).lastInsertRowid);
  const pub = post(okB, 0), hid = post(okC, 1); post(sys, 0);
  for (const [pid, uid] of [[pub, okC], [hid, okC], [pub, sys]]) db.prepare('INSERT INTO comments (post_id, user_id, text, created_at) VALUES (?,?,?,?)').run(pid, uid, 'navstats comment', at(1));
  const sid = 'tok_ns_' + randomBytes(10).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(sid).digest('hex'), member, Date.now(), Date.now() + 864e5);
  const viewsTotal = rows.reduce((a, r) => a + r[2], 0);
  const byDay = new Map(rows.map((r) => [r[0], r]));
  const own = (k) => byDay.get(dayOff(k)), ownViews = (k) => (own(k) ? own(k)[2] : null), ownPeople = (k) => (own(k) ? own(k)[1] : null);
  const USERS = 10, VERIFIED = 6;
  // the users line: today's accounts by the day each was made; the verified line: today's verified members by their last pass
  const usersBy = (k) => 3 + (k <= 60) + 2 * (k <= 25) + (k <= 20) + (k <= 4) + (k <= 2) + (k <= 0);
  const verBy = (k) => 1 + (k <= 10) + 2 * (k <= 3) + (k <= 0);
  check('the seeded server comes up', await boot(), slog.slice(-300));

  const KEYS = 'active,users,verified,views,viewsSince';
  const p0 = await api('/api/presence?pid=navstatsscript');   // this suite's own fetch: a script, by its name
  const pr = await api('/api/presence?pid=navstatsprobe', { ua: BROWSER_UA });
  check('/api/presence answers { active, users, verified, views, viewsSince }: 10 users (the deleted and the site\'s own account left out; verified or not), 6 of them verified, every view since the first counted day',
    pr.status === 200 && pr.j && Object.keys(pr.j).sort().join() === KEYS && pr.j.users === USERS && pr.j.verified === VERIFIED && pr.j.views === viewsTotal && pr.j.viewsSince === dayOff(100), pr.text);
  const bots = [];
  for (const ua of ['curl/8.4.0', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36', 'Mozilla/5.0 (Macintosh) Claude/1.0 Safari/537.36'])
    bots.push((await api('/api/presence?pid=navstatsbot' + bots.length, { ua })).j.active);
  check('  ...a person\'s browser is on the site; a script, curl, a crawler, a headless browser and the site\'s own checker are answered and counted as nobody',
    p0.status === 200 && p0.j && p0.j.active === 0 && p0.j.users === USERS && pr.j.active === 1 && bots.every((n) => n === 1), JSON.stringify([p0.j && p0.j.active, pr.j.active, bots]));
  const one = ip();
  let last = null;
  for (let i = 0; i < 241; i++) last = await api('/api/presence', { ip: one });
  check('  ...and an address over its limit still gets the same answer (it is just not counted as present again)',
    last.status === 200 && last.j && Object.keys(last.j).sort().join() === KEYS && last.j.users === USERS && last.j.views === viewsTotal, last.text);

  const ss = await api('/api/site-stats');
  const j = ss.j || {};
  check('/api/site-stats: { at, maxDays, today, now, views, history, undated, more, cloudflare }, public, never cached by the browser',
    ss.status === 200 && Object.keys(j).sort().join() === 'at,cloudflare,history,maxDays,more,now,today,undated,views' && typeof j.at === 'number' && j.maxDays === 90 && j.today === today && /no-store/.test(ss.h('cache-control')), ss.status + ' ' + Object.keys(j).join());
  check('  ...now: the live count, its window, and the same 10 users, 6 verified and every view, with the day counting began',
    j.now && Object.keys(j.now).sort().join() === 'active,activeWindowSec,users,verified,views,viewsSince' && j.now.active === 1 && j.now.activeWindowSec === 75 && j.now.users === USERS && j.now.verified === VERIFIED && j.now.views === viewsTotal && j.now.viewsSince === dayOff(100), JSON.stringify(j.now));
  check('  ...with no Cloudflare token the views are the site\'s own count and the answer says so: source "site", no Cloudflare days, no week',
    JSON.stringify(j.views) === JSON.stringify({ since: dayOff(100), source: 'site', peopleSince: dayOff(100), cloudflare: null }) && j.cloudflare === null, JSON.stringify([j.views, j.cloudflare]));
  const H = j.history || [], row = (k) => H.find((r) => r.d === dayOff(k)) || {};
  const exact = H.length === 90 && H.every((r, i) => { const k = 89 - i; return Object.keys(r).join() === 'd,views,day,people,users,verified' && r.d === dayOff(k) && r.day === ownViews(k) && r.people === ownPeople(k) && r.views === sum(range(100, k), ownViews); });
  check('  ...history: one row a day for the last 90 days (101 were counted), today last — the day\'s views and people, and the views in all up to it (what came before the 90 days carried in); the day with no record is null, never 0, and adds nothing',
    exact && H[89].d === today && H[89].views === viewsTotal && row(5).day === null && row(5).people === null && row(5).views === row(6).views, JSON.stringify(H.slice(-7)));
  check('  ...the users line: each of today\'s 10 accounts on the day it was made, as a running total (the three from before the 90 days carried into the first; the deleted one and the site\'s own on no day)',
    H.length === 90 && H.every((r, i) => r.users === usersBy(89 - i)) && H[0].users === 3 && row(61).users === 3 && row(60).users === 4 && row(25).users === 6 && row(20).users === 7 && row(4).users === 8 && row(2).users === 9 && H[89].users === USERS,
    JSON.stringify(H.filter((r, i) => !i || r.users !== H[i - 1].users).map((r) => [r.d, r.users])));
  check('  ...the verified line: each of today\'s verified members on the day their wallet last passed, as a running total; the one with no day counted apart (undated), so the last day and it make the 6',
    H.length === 90 && H.every((r, i) => r.verified === verBy(89 - i)) && H[0].verified === 1 && row(11).verified === 1 && row(10).verified === 2 && row(4).verified === 2 && row(3).verified === 4 && row(1).verified === 4 && H[89].verified === 5 && j.undated === 1
      && H[89].verified + j.undated === j.now.verified, JSON.stringify(H.filter((r, i) => !i || r.verified !== H[i - 1].verified).map((r) => [r.d, r.verified])) + ' undated ' + j.undated);
  const best = rows.reduce((b, r) => (!b || r[2] > b[2] ? r : b), null), busiest = rows.reduce((b, r) => (!b || r[1] > b[1] ? r : b), null);   // the earliest of equals
  const wk = range(7, 1).map(own).filter(Boolean), l7 = range(6, 0).map(own).filter(Boolean);
  const moreOwn = { viewsToday: ownViews(0), views7d: sum(range(6, 0), ownViews), views30d: sum(range(29, 0), ownViews), bestDay: { d: best[0], n: best[2] },
    peopleToday: ownPeople(0), peopleAvg7: Math.round(wk.reduce((a, r) => a + r[1], 0) / wk.length), peopleAvgDays: 6, busiestDay: { d: busiest[0], n: busiest[1] },
    pagesEach: Math.round(l7.reduce((a, r) => a + r[2], 0) / l7.reduce((a, r) => a + r[1], 0) * 10) / 10, membersToday: 1, users7d: 3, users30d: 6, posts: 1, comments: 1, botsLeftOut: 40 * rows.length };
  check('  ...more: views today and in the past 7 and 30 days, the busiest day, people today, a day (the average of the six of the last seven whole days that have a record) and the most in a day, pages a person, new users, the one public post and comment a person made, the bots left out',
    Object.keys(j.more || {}).join() === Object.keys(moreOwn).join() && !diff(j.more, moreOwn).length, diff(j.more, moreOwn).join(' · '));
  const names = ['ns_ok_old', 'ns_ok_b', 'ns_member', 'ns_deleted', 'ns_system', 'navstatsprobe', 'navstats post', 'navstats comment'];
  check('  ...aggregates only: no name, no id, no per-person row anywhere in it', !names.some((n) => ss.text.includes(n)) && !/"(id|userId|username|user_id)"/.test(ss.text), names.filter((n) => ss.text.includes(n)).join());
  const two = ip();
  const codes = [];
  for (let i = 0; i < 121; i++) codes.push((await api('/api/site-stats', { ip: two })).status);
  const r429 = await api('/api/site-stats', { ip: two });
  // the other address is one ip() never picks (it picks .1–.250), so it can never be the limited one
  check('  ...limited per address: 120 a minute, then 429 with a Retry-After (another address is not affected)',
    codes.slice(0, 120).every((c) => c === 200) && codes[120] === 429 && r429.status === 429 && r429.h('retry-after') === '60' && (await api('/api/site-stats', { ip: '198.51.100.253' })).status === 200, codes.slice(118).join());
  const cfg = await api('/api/config');
  check('/api/config versions sitestats.js, so a deploy reaches the pop-up the moment it lands', cfg.j && cfg.j.assets && typeof cfg.j.assets['sitestats.js'] === 'string' && cfg.j.assets['sitestats.js'].length > 3, JSON.stringify(cfg.j && cfg.j.assets));
  check('  ...and with no token set, nothing was asked of Cloudflare', cfSeen.length === 0 && !/\[cfstats\]/.test(slog), cfSeen.length + ' requests');

  /* — the pill and the pop-up agree, and the rows are not made again on every ask: an account comes back and a member passes
     the check after the pill's minute-long memo has read 10 and 6; the pop-up's first ask makes the rows with 11 and 7 and
     hands them to that memo — so the next ask is the same answer (same `at`) and the pill says 11 and 7 too. (It used to
     compare its fresh count with the memo's and make the rows again on every ask, while the pill kept the old one.) Then
     back as it was, on a fresh start. — */
  await halt();
  check('  (started again, for a fresh memo)', await boot(), slog.slice(-300));
  const p6 = await api('/api/presence');
  db.prepare("UPDATE users SET holder_state = 'ok' WHERE username = 'ns_pending'").run();
  db.prepare("UPDATE users SET deleted_at = NULL WHERE username = 'ns_deleted'").run();
  const s1 = await api('/api/site-stats'), s2 = await api('/api/site-stats'), p7 = await api('/api/presence');
  const lastOf = (r) => (r.j && r.j.history ? r.j.history[r.j.history.length - 1] : {});
  check('an account that comes back and two members who pass the check while the pill\'s memo says 10 users, 6 verified: the pop-up says 11 and 8, asked twice it is the same answer (the rows made once), and the pill says 11 and 8 with it',
    p6.j && p6.j.users === 10 && p6.j.verified === 6 && s1.j && s1.j.now.users === 11 && s1.j.now.verified === 8 && s2.j && s2.j.now.users === 11 && s2.j.now.verified === 8 && s1.j.at === s2.j.at && p7.j && p7.j.users === 11 && p7.j.verified === 8
      && lastOf(s1).users === 11 && lastOf(s1).verified + s1.j.undated === 8,
    JSON.stringify({ p6: p6.j && [p6.j.users, p6.j.verified], s1: s1.j && [s1.j.now.users, s1.j.now.verified, s1.j.at], s2: s2.j && [s2.j.now.users, s2.j.now.verified, s2.j.at], p7: p7.j && [p7.j.users, p7.j.verified] }));
  db.prepare("UPDATE users SET holder_state = 'pending' WHERE username = 'ns_pending'").run();
  db.prepare("UPDATE users SET deleted_at = ? WHERE username = 'ns_deleted'").run(at(2));
  await halt();

  /* — Cloudflare. First a token it refuses: nothing changes, and the log says why once, without the token. — */
  const untilSrv = async (f, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await f(); if (v) return v; await sleep(250); } return null; };
  check('  (started again, with a Cloudflare token it refuses)', await boot(CF_ENV), slog.slice(-300));
  const said = await untilSrv(() => /\[cfstats\] /.test(slog));
  const f1 = await api('/api/site-stats');
  check('a read Cloudflare refuses changes nothing: the views stay the site\'s own (source "site", no week), the log says what Cloudflare said, once, and never the token',
    !!said && /\[cfstats\] Cloudflare said: Authentication error \(stand-in\)/.test(slog) && (slog.match(/\[cfstats\]/g) || []).length === 1 && !slog.includes(CF_TOKEN) && f1.j && f1.j.views.source === 'site' && f1.j.cloudflare === null && f1.j.now.views === viewsTotal
      && cfSeen.length === 1 && cfSeen[0].path === '/zones' && db.prepare('SELECT COUNT(*) n FROM cf_daily').get().n === 0, slog.split('\n').filter((l) => /cfstats/.test(l)).join(' | ').replace(CF_TOKEN, '<THE TOKEN>') + ' · ' + cfSeen.length + ' asks');
  await halt();

  /* — then one it accepts — */
  cfMode = 'ok'; cfSeen.length = 0;
  check('  (started again, with Cloudflare answering)', await boot(CF_ENV), slog.slice(-300));
  const c = await untilSrv(async () => { const r = await api('/api/site-stats'); return r.j && r.j.views && r.j.views.source !== 'site' ? r : null; });
  const cj = (c && c.j) || { now: {}, views: {}, more: {}, history: [] };
  const asks = cfSeen.filter((r) => r.path === '/graphql'), zones = cfSeen.filter((r) => r.path === '/zones');
  check('the server asks Cloudflare by the token alone, under the site\'s own name: the zone found by the site\'s domain (www.navstats.test, then navstats.test), then three questions',
    zones.map((r) => r.name).join() === 'www.navstats.test,navstats.test' && asks.length === 3 && cfSeen.every((r) => r.auth === 'Bearer ' + CF_TOKEN && r.ua === 'JustSendIt/1.0 (+https://sendrh.com)'), JSON.stringify(cfSeen.map((r) => [r.method, r.path, r.name, r.ua])));
  const dims = [...new Set(asks.flatMap((r) => [...r.q.matchAll(/dimensions\{(?:k:)?([A-Za-z]+)\}/g)].map((m) => m[1])))].sort();
  check('  ...totals only: every per-request question carries the people filter (a page, answered 200 or 304, to a browser; no crawler, headless browser or script), and none asks for an address, a query string or a user agent — only the day, the country, the device, the browser family and the page',
    asks.filter((r) => /httpRequestsAdaptiveGroups/.test(r.q)).length === 2 && asks.every((r) => (r.q.match(/httpRequestsAdaptiveGroups\(/g) || []).length === (r.q.match(/requestSource:"eyeball",edgeResponseContentTypeName:"html",edgeResponseStatus_in:\[200,304\]/g) || []).length)
      && asks.some((r) => /userAgent_notlike:"%bot%"/.test(r.q) && /userAgent_notlike:"%Headless%"/.test(r.q) && /userAgentBrowser_notin:\["ChromeHeadless","Unknown","Curl"\]/.test(r.q))
      && dims.join() === 'clientCountryName,clientDeviceType,clientRequestPath,date,userAgentBrowser' && !asks.some((r) => /clientIP|clientRequestQuery|clientRequestReferer|dimensions\{[^}]*userAgent\b[^B]/.test(r.q)), dims.join());
  const cfTotal = sum(range(CF_FIRST, CF_LAST), cfN) + ownViews(1) + ownViews(0);
  const dayV = (k) => (k >= CF_LAST ? cfN(k) : ownViews(k));
  check('its days become the views: Cloudflare\'s count for every day it has (from the first day it served a person, 130 days ago), the site\'s own for the two it has not — source "both", and the pill says the same',
    c && cj.now.views === cfTotal && cj.now.viewsSince === dayOff(CF_FIRST) && JSON.stringify(cj.views) === JSON.stringify({ since: dayOff(CF_FIRST), source: 'both', peopleSince: dayOff(100), cloudflare: { from: dayOff(CF_FIRST), to: dayOff(CF_LAST), days: CF_FIRST - CF_LAST + 1 } })
      && (await api('/api/presence')).j.views === cfTotal, JSON.stringify([cj.now, cj.views, cfTotal]));
  const CH = cj.history, crow = (k) => CH.find((r) => r.d === dayOff(k)) || {};
  check('  ...a day\'s views are the exact filter\'s for the past 28 days (the past week\'s own read over the wider one), the daily rollup\'s people before that — a browser family that is not a person\'s left out — and the day the site has no record of has Cloudflare\'s views and still no people',
    CH.length === 90 && CH.every((r, i) => { const k = 89 - i; return r.day === dayV(k) && r.people === ownPeople(k) && r.views === sum(range(CF_FIRST, k), dayV) && r.users === usersBy(k) && r.verified === verBy(k); })
      && crow(40).day === 25 && crow(10).day === 41 && crow(5).day === 55 && crow(5).people === null && crow(1).day === ownViews(1) && crow(0).day === ownViews(0) && CH[89].views === cfTotal, JSON.stringify(CH.slice(-8)));
  const moreCf = { ...moreOwn, viewsToday: ownViews(0), views7d: sum(range(6, 0), dayV), views30d: sum(range(29, 0), dayV), bestDay: { d: dayOff(6), n: 56 },
    botsLeftOut: 80 + sum(range(CF_FIRST, CF_LAST), (k) => cfRoll(k) + 66 - cfN(k)) };
  check('  ...more: the views by Cloudflare\'s days, the people still by the site\'s own, and the bots left out are Cloudflare\'s page views that were not a person\'s plus the site\'s own for its two days',
    !diff(cj.more, moreCf).length, diff(cj.more, moreCf).join(' · '));
  const wantCf = { views24h: 77, week: { from: dayOff(6), to: today, views: 400, visits: 250,
    countries: [{ k: 'US', n: 200 }, { k: 'DE', n: 90 }, { k: 'GB', n: 40 }, { k: 'other', n: 70 }], devices: [{ k: 'desktop', n: 300 }, { k: 'mobile', n: 90 }, { k: 'tablet', n: 10 }],
    browsers: [{ k: 'Chrome', n: 250 }, { k: 'MobileSafari', n: 100 }, { k: 'Firefox', n: 30 }, { k: 'other', n: 20 }], pages: [{ k: '/', n: 150 }, { k: '/market', n: 80 }, { k: '/wall', n: 30 }, { k: 'other', n: 140 }] } };
  check('  ...and its past week, folded for everyone: each list adds up to the week\'s views; a country of 4 views, an unknown one and Tor are under "other", and so are a profile, a ticket, the hidden page and a headless browser — never named',
    cj.cloudflare && typeof cj.cloudflare.asOf === 'number' && !diff(cj.cloudflare, wantCf).length && !/ns_ok_b|SID123|\/dex|"FR"|"XX"|"T1"|HeadlessChrome/.test(c.text) && !c.text.includes(CF_TOKEN)
      && ['countries', 'devices', 'browsers', 'pages'].every((k) => cj.cloudflare.week[k].reduce((a, r) => a + r.n, 0) === 400), JSON.stringify(cj.cloudflare).slice(0, 500));
  const kept = db.prepare('SELECT COUNT(*) n, SUM(people IS NOT NULL) p, MIN(day) first, MAX(day) last FROM cf_daily').get(), zero = db.prepare('SELECT rollup, pageviews, uniques, people FROM cf_daily WHERE day = ?').get(dayOff(CF_FIRST + 1));
  check('  ...kept by day in cf_daily, so the count outlives Cloudflare\'s year: 130 days, the exact count on the 27 it still has the requests for, and the day of bots only kept as 0 people (and not where the views begin)',
    kept.n === 130 && kept.p === 27 && kept.first === dayOff(CF_FIRST + 1) && kept.last === dayOff(CF_LAST) && zero && zero.rollup === 0 && zero.pageviews === 66 && zero.uniques === 30 && zero.people === null && !slog.includes(CF_TOKEN), JSON.stringify([kept, zero]));
  SEED = { rows, views: cfTotal, since: dayOff(CF_FIRST), users: USERS, verified: VERIFIED, sid, history: CH, more: cj.more, peopleSince: dayOff(100) };
} catch (e) {
  console.error('ERROR', e && e.stack);
  check('the server part ran to the end', false, e && e.message);
}

/* ═══ 3. in a browser ═══ */
function findChrome() {
  const c = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'];
  return c.find((p) => p && fs.existsSync(p)) || null;
}
const CHROME = findChrome();
let ws = null, session = null, seq = 0, fetchMode = 'pass';
const held = [];
const pend = new Map(), errors = [];
const cdp = (method, params = {}, sid = session) => new Promise((ok, bad) => { const id = ++seq; pend.set(id, { ok, bad }); ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) })); });
async function ev(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
  return r.result.value;
}
async function until(expr, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await ev(expr); if (v) return v; } catch {} await sleep(60); }
  return null;
}
async function startChrome() {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jsi-navstats-chrome-'));
  const args = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--lang=en-US', 'about:blank'];
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  chromeProc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; chromeProc.stderr.on('data', (d) => { err += d; });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) throw new Error('Chrome did not open its debugging port: ' + err.slice(0, 300));
  const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
  ws = new WebSocket('ws://127.0.0.1:' + port + wsPath);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(new Error('could not connect to Chrome')); });
  ws.onmessage = (m) => {
    const d = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString());
    if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.bad(new Error(d.method + ' ' + JSON.stringify(d.error))) : p.ok(d.result); }
    else if (d.method === 'Fetch.requestPaused' && fetchMode === 'hold') held.push(d.params.requestId);   // the first-answer check: /api/presence kept waiting
    else if (d.method === 'Fetch.requestPaused') {   // the Try again check: the numbers fail on purpose, then come
      cdp(fetchMode === 'fail' ? 'Fetch.fulfillRequest' : 'Fetch.continueRequest', fetchMode === 'fail'
        ? { requestId: d.params.requestId, responseCode: 500, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from('{"error":"test"}').toString('base64') }
        : { requestId: d.params.requestId }).catch(() => {});
    }
    else if (d.method === 'Runtime.exceptionThrown') errors.push((d.params.exceptionDetails.exception && d.params.exceptionDetails.exception.description || d.params.exceptionDetails.text || '').split('\n')[0]);
    else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push('console.error: ' + (d.params.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 160));
  };
  const t = await cdp('Target.createTarget', { url: 'about:blank' }, null);
  session = (await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }, null)).sessionId;
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
}
const KEYS = { Tab: 9, Escape: 27, Enter: 13, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, PageUp: 33, PageDown: 34 };
async function press(k, mods = 0) {
  const base = { key: k, code: k, windowsVirtualKeyCode: KEYS[k], nativeVirtualKeyCode: KEYS[k], modifiers: mods };
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(k === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
async function open(w, who) {
  await cdp('Network.clearBrowserCookies');
  await cdp('Network.setCookie', { name: 'jsi_age', value: '18', url: B });   // the 18+ answer, so the age question does not cover the page
  if (who === 'in') await cdp('Network.setCookie', { name: 'sid', value: SEED.sid, url: B });
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: w < 768 ? 740 : 860, deviceScaleFactor: 1, mobile: w < 768 });
  await cdp('Emulation.setTouchEmulationEnabled', w < 768 ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });   // a phone: pointer coarse, the 44px controls
  await cdp('Page.navigate', { url: B + '/wall' });
  await until('document.readyState === "complete" && !!document.getElementById("nav-live")');
  const painted = await until('document.querySelector("#nav-live.is-live") && /\\d/.test(document.querySelector(".nav-live-un").textContent)', 8000);
  if (who === 'in') await until('window.AUTH && AUTH.user && document.querySelector(".profile-link")', 6000);
  await sleep(500);   // the balances pill and the bell settle; nav.js re-fits on its own
  return !!painted;
}
const BAR = `(() => {
  const n = document.querySelector('nav.nav'), menu = document.getElementById('nav-menu'), l = document.getElementById('nav-live');
  const vis = (e) => !!e && e.getClientRects().length > 0, more = l && l.querySelector('.nav-live-more');
  const rowFits = () => { const a = menu.querySelectorAll('a'), f = a[0], z = a[a.length - 1]; const wrapped = f && z && (Math.abs(z.getBoundingClientRect().top - f.getBoundingClientRect().top) > 4 || menu.getBoundingClientRect().height > f.getBoundingClientRect().height * 1.5); return !wrapped && n.scrollWidth <= n.clientWidth; };
  // the open row at .is-tight: the pill as a 📊 button alone (there .is-snug is beside the point: the new numbers are not shown either way)
  const icon = n.classList.contains('is-tight') && !n.classList.contains('is-compact');
  let needed = null;   // was .is-snug needed? take it off for a moment and see whether the bar still holds
  if (n.classList.contains('is-snug') && !icon && vis(l) && innerWidth > 700) { n.classList.remove('is-snug'); needed = n.classList.contains('is-compact') ? n.scrollWidth > n.clientWidth : !rowFits(); n.classList.add('is-snug'); }
  const tiers = ['is-snug', 'is-tight', 'is-tighter', 'is-tightest', 'is-bare'].filter((t) => n.classList.contains(t));
  const lr = l && vis(l) ? l.getBoundingClientRect() : null, ctl = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-ctl')) || 0;
  return { cls: [...n.classList].join(' '), tiers, fits: n.scrollWidth <= n.clientWidth && document.documentElement.scrollWidth <= innerWidth, sw: n.scrollWidth, cw: n.clientWidth, doc: document.documentElement.scrollWidth,
    pill: vis(l), more: vis(more), needed, icon, ico: vis(l && l.querySelector('.nav-live-ico')), pw: lr ? Math.round(lr.width) : 0, ph: lr ? Math.round(lr.height) : 0, ctl,
    entry: vis(document.querySelector('.nav-stats-open')) || null, text: l ? l.innerText.replace(/\\s+/g, ' ').trim() : '', label: l ? l.getAttribute('aria-label') : '',
    tag: l && l.tagName, type: l && l.getAttribute('type'), pop: l && l.getAttribute('aria-haspopup'), tip: l && l.getAttribute('data-tip'), title: l && l.getAttribute('title') };
})()`;
// the dialog as a reader meets it: its parts, its chart, the floor, the edges, the controls
const POP = `(() => {
  const root = document.getElementById('full-view'), d = root && root.querySelector('.cf-dialog'), stage = root && root.querySelector('.cf-stage');
  const probe = document.createElement('span'); probe.style.fontSize = 'var(--text-floor)'; document.body.appendChild(probe);
  const floor = parseFloat(getComputedStyle(probe).fontSize); probe.remove();
  const small = [], out = [], tiny = [];
  const dr = d.getBoundingClientRect();
  for (const el of d.querySelectorAll('*')) {   // the dialog, not the dimmed edge around it
    if (el.closest('.sr-only') || el.closest('svg') || el.closest('details:not([open]) > :not(summary)') || !el.getClientRects().length) continue;
    const r = el.getBoundingClientRect();
    if (!el.closest('.ss-tbl') && (r.right > dr.right + 1 || r.left < dr.left - 1)) out.push((el.className || el.tagName) + ' ' + Math.round(r.left) + '–' + Math.round(r.right));
    if ([...el.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < floor - 0.5) small.push((el.className || el.tagName) + ' ' + getComputedStyle(el).fontSize);
    if (el.matches('button, summary, a[href]') && (r.height < 43.5)) tiny.push((el.className || el.tagName) + ' ' + Math.round(r.height));
  }
  const q = (sel, from) => [...(from || root).querySelectorAll(sel)], tx = (e) => (e ? e.textContent.replace(/\\s+/g, ' ').trim() : null), one = (sel, from) => (from || root).querySelector(sel);
  const chart = one('.ss-chart'), svg = one('.ss-svg'), card = one('.ss-trend'), KEYS = ['views', 'day', 'people', 'users', 'verified'];
  const lb = d.getAttribute('aria-labelledby');
  return { open: !root.hidden, role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), title: lb && document.getElementById(lb) ? document.getElementById(lb).textContent : null, inside: root.contains(document.activeElement),
    xTip: (root.querySelector('.cf-x') || {}).getAttribute && root.querySelector('.cf-x').getAttribute('data-tip'),
    top: q('.ss-big').map((b) => [tx(one('.ss-num', b)), tx(one('.ss-unit', b))]), cards: q('.ss-card').map((c) => [c.className.replace('ss-card ', ''), tx(one('h3', c))]),
    rows: q('.ss-row').map((r) => [tx(one('.ss-row-l', r)), tx(one('.ss-row-n', r))]), keys: q('.ss-row .ss-key').map((k) => getComputedStyle(k).backgroundColor),
    strokes: KEYS.map((k) => { const l = one('.ss-l--' + k); return l ? getComputedStyle(l).stroke : null; }), lines: KEYS.map((k) => q('.ss-l--' + k).map((l) => l.getAttribute('points').trim().split(' ').length)),
    chart: chart && { role: chart.getAttribute('role'), tab: chart.getAttribute('tabindex'), min: chart.getAttribute('aria-valuemin'), max: chart.getAttribute('aria-valuemax'), now: chart.getAttribute('aria-valuenow'), text: chart.getAttribute('aria-valuetext'),
      tip: chart.getAttribute('data-tip'), label: chart.getAttribute('aria-label'), w: Math.round(svg.getBoundingClientRect().width), h: Math.round(svg.getBoundingClientRect().height), cardW: Math.round(card.getBoundingClientRect().width) },
    x: q('.ss-x > span').map(tx), xRows: new Set(q('.ss-x > span').map((e) => Math.round(e.getBoundingClientRect().top))).size, broken: q('.ss-nb').filter((e) => e.getClientRects().length > 1).map(tx),
    day: tx(one('.ss-day-d')), hint: one('.ss-day-hint') && !one('.ss-day-hint').hidden ? tx(one('.ss-day-hint')) : null, mark: !one('.ss-mark').classList.contains('is-off'),
    summaries: q('details > summary').map((e) => [tx(e), (e.getAttribute('data-tip') || '').length]), notes: q('.ss-notes li').map(tx),
    stats: q('.ss-group').map((g) => [tx(one('h4', g)), q('.ss-stat', g).map((st) => [tx(one('dt', st)), tx(one('dd b', st)), tx(one('dd span', st))])]),
    cfWhat: tx(one('.ss-cf .ss-what')), cfMeta: tx(one('.ss-cf .ss-meta')),
    shares: q('.ss-share').map((sh) => [tx(one('h4', sh)), q('li', sh).map((li) => [tx(one('.ss-share-k', li)), tx(one('.ss-share-n', li)), tx(one('.sr-only', li)), one('.ss-share-fg', li).getAttribute('width')])]),
    wall: (root.querySelector('a.ss-wall') || {}).getAttribute && root.querySelector('a.ss-wall').getAttribute('href'), note: tx(one('.ss-note')),
    doc: document.documentElement.scrollWidth, iw: innerWidth, stageSW: stage.scrollWidth, stageCW: stage.clientWidth, floor, small: small.slice(0, 6), out: out.slice(0, 6), tiny: tiny.slice(0, 6) };
})()`;
// the day the chart shows now: the rows, the line under it, the mark, what a screen reader is told
const PICKED = `(() => {
  const r = document.getElementById('full-view'), c = r.querySelector('.ss-chart');
  return { day: r.querySelector('.ss-day-d').textContent, hint: !r.querySelector('.ss-day-hint').hidden, rows: [...r.querySelectorAll('.ss-row-n')].map((e) => e.textContent), now: Number(c.getAttribute('aria-valuenow')),
    text: c.getAttribute('aria-valuetext'), mark: !r.querySelector('.ss-mark').classList.contains('is-off'), focus: document.activeElement === c };
})()`;

if (!SEED) notes.push('skipping the browser checks: the seeded server did not come up');
else if (!CHROME) {
  if (process.env.CI) notes.push('skipping the browser checks: no Chrome or Chromium on this runner (set CHROME_PATH to run them)');
  else check('a Chrome or Chromium to drive the bar and the pop-up in (set CHROME_PATH)', false, 'none found');
} else {
  let up = false;
  try { await startChrome(); up = true; }
  catch (e) {
    if (process.env.CI) notes.push('skipping the browser checks: Chrome would not start here (' + e.message.slice(0, 160) + ')');
    else check('headless Chrome starts and takes commands', false, e.message);
  }
  if (up) {
    try {
      const short = (n) => shortNum ? shortNum(n) : String(n);
      const longDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });   // 'Oct 13, 2026'
      const shortDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      const whole = (n) => n.toLocaleString('en-US');
      /* — the bar, every width, signed out and in — */
      const bars = [];
      // up to 1440, and the wide screens where the open row of links has room for no count (the review found no way in at all
      // there: 1728 signed out — a MacBook Pro's — and 1920 signed in)
      const WIDTHS = [320, 360, 375, 390, 768, 1024, 1280, 1440, 1600, 1728, 1760, 1920, 1960, 2048];
      for (const who of ['out', 'in']) for (const w of WIDTHS) {
        const painted = await open(w, who);
        bars.push({ who, w, painted, ...(await ev(BAR)) });
      }
      const over = bars.filter((b) => !b.fits).map((b) => b.who + '@' + b.w + ' ' + b.sw + '/' + b.cw + ' doc ' + b.doc);
      check('the bar never runs past the screen — ' + WIDTHS.join(', ') + ' px, signed out and signed in (' + WIDTHS.length * 2 + ' loads, the numbers painted in each)', bars.length === WIDTHS.length * 2 && bars.every((b) => b.painted) && !over.length, over.join(' | ') || bars.filter((b) => !b.painted).map((b) => b.who + '@' + b.w).join());
      /* The open row's .is-tight band (between the pop-down and the roomy row) moves with the fonts and the number of links: on
         Linux with Send Dex hidden (2026-12-14) it fell between 1760 and 1920. When no fixed width lands in it, walk the wide
         widths 16 px at a time, each signed in or out, until it is seen or the row has room again. */
      const probe = [];
      if (!bars.some((b) => b.icon)) for (const who of ['out', 'in']) for (let w = 1616; w <= 2048; w += 16) {
        if (WIDTHS.includes(w)) continue;
        await open(w, who); const b = { who, w, ...(await ev(BAR)) }; probe.push(b);
        if (b.icon || (!/is-compact/.test(b.cls) && !b.icon)) break;
      }
      const icons = bars.concat(probe).filter((b) => b.icon), badIcon = icons.filter((b) => !b.pill || !b.ico || b.text !== '📊' || b.more || b.entry || b.ph < b.ctl - 1 || b.pw < b.ctl - 1);
      check('  ...where the open row of links has no room for the count (.is-tight), the pill stays as a 📊 button alone, as tall and as wide as the bar\'s other controls (--nav-ctl) — at ' + (icons.map((b) => b.who + '@' + b.w).join(', ') || 'none of these widths'),
        // seen at least once (which of signed in or out reaches it moves with the number of links: Send Dex hidden 2026-12-14 left
        // one fewer); wherever it is seen, signed in or out, it is right
        icons.length >= 1 && !badIcon.length && bars.concat(probe).filter((b) => !b.icon && b.ico).length === 0, JSON.stringify(badIcon.concat(icons.length ? [] : bars.concat(probe).filter((b) => b.w >= 1600).map((b) => b.who + '@' + b.w + ' ' + b.cls))).slice(0, 400));
      const shown = bars.filter((b) => b.more), snug = bars.filter((b) => b.pill && !b.icon && !b.more && b.w > 700);
      const badShown = shown.filter((b) => b.tiers.includes('is-snug') || !/Sending it · \d+ users · [\d.]+[KMB]? views$/.test(b.text) || /✓|verified/.test(b.text));
      const badSnug = snug.filter((b) => !b.tiers.includes('is-snug') || b.needed !== true);
      check('  ...the totals are shown where there is room ("· 10 users · 5.1K views", no ✓ and no "verified"), and where there is not the bar is .is-snug — only when it is needed (without it the bar would not hold)',
        shown.length >= 4 && snug.length >= 1 && !badShown.length && !badSnug.length, 'shown ' + shown.map((b) => b.who + '@' + b.w).join(',') + ' snug ' + snug.map((b) => b.who + '@' + b.w + ':' + b.needed).join(',') + ' bad ' + JSON.stringify(badShown.concat(badSnug)).slice(0, 300));
      const order = bars.filter((b) => b.tiers.length && b.tiers[0] !== 'is-snug');
      check('  ....is-snug is always the first tier on: no later tier without it', !order.length, order.map((b) => b.who + '@' + b.w + ' ' + b.tiers.join(' ')).join(' | '));
      const noWay = bars.filter((b) => !b.pill && !b.entry);
      check('  ...always exactly one way in: wherever the pill is not in the bar, the menu holds 📊 Site numbers; where it is (whole or as 📊), the menu does not', !noWay.length && bars.filter((b) => b.pill && b.entry).length === 0, noWay.map((b) => b.who + '@' + b.w + ' ' + b.cls).join());
      const p = bars.find((b) => b.who === 'out' && b.w === 1280);
      const wantLabel = new RegExp('^\\d+ (person|people) Sending it right now, ' + SEED.users + ' users, ' + whole(SEED.views) + ' page views since ' + longDay(SEED.since) + '$');
      check('the pill is a button (type="button", aria-haspopup="dialog") with a description and no title, named by all three numbers in words; its words say "' + SEED.users + ' users · ' + short(SEED.views) + ' views"',
        p && p.tag === 'BUTTON' && p.type === 'button' && p.pop === 'dialog' && p.tip && p.tip.length >= 8 && !p.title && wantLabel.test(p.label) && p.text.endsWith('Sending it · ' + SEED.users + ' users · ' + short(SEED.views) + ' views'), p && JSON.stringify({ label: p.label, text: p.text, tip: p.tip }));

      /* — the first answer. Before it the numbers are "·", each in about the room its real number takes, so the new numbers
         show before it only where they still show after it. (With bare "·" the bar was measured ~12px narrower than it would
         be: in that band they showed for a moment and vanished when the answer came.) The narrowest width that shows them is
         found by halving, signed in, first with /api/presence kept waiting, then with its answer in. — */
      await cdp('Network.clearBrowserCookies');
      await cdp('Network.setCookie', { name: 'jsi_age', value: '18', url: B });
      await cdp('Network.setCookie', { name: 'sid', value: SEED.sid, url: B });
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
      await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
      fetchMode = 'hold'; held.length = 0;
      await cdp('Fetch.enable', { patterns: [{ urlPattern: '*/api/presence*' }] });
      await cdp('Page.navigate', { url: B + '/wall' });
      await until('document.readyState === "complete" && !!document.getElementById("nav-live") && window.AUTH && AUTH.user && document.querySelector(".profile-link")', 8000);
      await sleep(600);
      const moreAt = async (w) => {
        await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 860, deviceScaleFactor: 1, mobile: false });
        await ev('dispatchEvent(new Event("resize")), true'); await sleep(180);
        return ev('(() => { const m = document.querySelector("#nav-live .nav-live-more"); return !!m && m.getClientRects().length > 0; })()');
      };
      const narrowest = async () => {
        let lo = 701, hi = 1400;
        if (await moreAt(lo) || !(await moreAt(hi))) return null;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (await moreAt(mid)) hi = mid; else lo = mid; }
        return hi;
      };
      const beforeLive = await ev('!document.querySelector("#nav-live.is-live") && document.querySelector(".nav-live-un").textContent === "·"');
      const tBefore = await narrowest();
      fetchMode = 'pass';
      while (held.length) await cdp('Fetch.continueRequest', { requestId: held.shift() }).catch(() => {});
      await cdp('Fetch.disable');
      const answered = await until('document.querySelector("#nav-live.is-live") && /\\d/.test(document.querySelector(".nav-live-un").textContent)', 8000);
      await sleep(300);
      const tAfter = await narrowest();
      check('the totals never show and then vanish when the first answer comes: before it they show from ' + tBefore + 'px, after it from ' + tAfter + 'px (signed in) — never from a narrower width before than after',
        beforeLive && !!answered && tBefore !== null && tAfter !== null && tBefore >= tAfter - 1, JSON.stringify({ beforeLive, answered: !!answered, tBefore, tAfter }));

      /* — a re-fit (a resize) on a long page scrolled down: the bar is measured again and the page stays where it was — */
      const kept = [];
      for (const w of [1024, 1280]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 860, deviceScaleFactor: 1, mobile: false });
        await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
        await cdp('Page.navigate', { url: B + '/about' });
        await until('document.readyState === "complete" && document.querySelector("#nav-live.is-live")', 8000); await sleep(600);
        await ev('window.scrollTo({ top: 1800, behavior: "instant" }), window.__fits = 0, new MutationObserver((r) => { window.__fits += r.filter((x) => x.attributeName === "class").length; }).observe(document.querySelector("nav.nav"), { attributes: true }), true');
        await sleep(300);
        const y0 = await ev('scrollY');
        await ev('dispatchEvent(new Event("resize")), true'); await sleep(500);
        kept.push({ w, y0, y1: await ev('scrollY'), refits: await ev('window.__fits') });
      }
      check('a re-fit of the bar on a long page scrolled down (a resize at 1024 and 1280 px) leaves the page where it was — it used to move up 42px for each way the row was tried',
        kept.every((k) => k.y0 >= 1000 && k.refits > 0 && k.y1 === k.y0), JSON.stringify(kept));
      /* — a fresh load of a link to a #section (the site links to /about#og-rules five times): the browser glides there, and the
         bar's fitting (fonts, the first answer) must not stop it — a scroll of fit()'s own once left it near the top — */
      const landed = [];
      for (const [w, who, url] of [[1024, 'out', '/about#og-rules'], [1280, 'out', '/about#og-rules'], [1600, 'out', '/about#og-rules'], [1280, 'in', '/about#og-rules']]) {
        await cdp('Page.navigate', { url: 'about:blank' }); await sleep(100);
        await cdp('Network.clearBrowserCookies');
        await cdp('Network.setCookie', { name: 'jsi_age', value: '18', url: B });
        if (who === 'in') await cdp('Network.setCookie', { name: 'sid', value: SEED.sid, url: B });
        await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 860, deviceScaleFactor: 1, mobile: false });
        await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
        await cdp('Page.navigate', { url: B + url });
        await until('document.readyState === "complete"');
        let y = -1, still = 0;
        for (let i = 0; i < 100 && still < 8; i++) { await sleep(100); const v = await ev('scrollY'); if (v === y) still++; else { still = 0; y = v; } }   // until the glide and the fitting are over
        const r = await ev('(() => { const el = document.getElementById("og-rules"); return { y: Math.round(scrollY), top: el ? Math.round(el.getBoundingClientRect().top) : null, live: !!document.querySelector("#nav-live.is-live"), cls: document.querySelector("nav.nav").className }; })()');
        landed.push({ w, who, ...r });
      }
      check('a fresh load of /about#og-rules (1024, 1280 and 1600 px; signed out and in) ends with that section at the top of the screen, under the bar — not stopped short by the bar\'s fitting',
        landed.every((l) => l.top !== null && l.top >= 0 && l.top <= 220 && l.y > 1000), JSON.stringify(landed));

      /* — the pop-up: Enter on the pill at 1280, the menu's 📊 Site numbers at 390 (signed in) and 320; at 641 (a tablet), and
         where the open row shows the pill as 📊 alone (Enter on it). The server is the one with Cloudflare answering. — */
      const HIST = SEED.history, M = SEED.more, LAST = HIST[HIST.length - 1];
      const NONE = ['not counted yet', 'no record', 'no record', '—', '—'], SAID = ['views in all', 'views in the day', 'people in the day', 'users', 'verified members'];
      const vals = (r) => [r.views, r.day, r.people, r.users, r.verified];
      const cells = (r) => vals(r).map((v, n) => (v == null ? NONE[n] : whole(v)));
      const whenOf = (r) => longDay(r.d) + (r.d === today ? ' (today so far)' : '');
      const spoken = (r) => whenOf(r) + ': ' + vals(r).map((v, n) => (v == null ? SAID[n] + ' ' + NONE[n] : whole(v) + ' ' + SAID[n])).join(', ');
      const iconAt = bars.find((b) => b.icon && b.who === 'in') || bars.find((b) => b.icon);
      const WALK = [[1280, 'out', 'pill'], [390, 'in', 'menu'], [320, 'out', 'menu'], [641, 'out', 'pill']].concat(iconAt ? [[iconAt.w, iconAt.who, 'pill']] : []);
      for (const [w, who, how] of WALK) {
        errors.length = 0;
        await open(w, who);
        const asIcon = how === 'pill' && (await ev('document.querySelector("nav.nav").classList.contains("is-tight") && !!(document.querySelector("#nav-live .nav-live-ico") || { getClientRects: () => [] }).getClientRects().length'));
        if (how === 'pill') { await ev('document.getElementById("nav-live").focus(), true'); await press('Enter'); }
        else { await ev('document.getElementById("nav-toggle").click(), true'); await until('document.getElementById("nav-menu").classList.contains("open")', 3000); await ev('document.querySelector(".nav-stats-open").click(), true'); }
        const ready = await until('document.querySelector("#full-view:not([hidden]) .ss-chart")', 8000);
        const s = ready ? await ev(POP) : null;
        const tag = w + 'px' + (who === 'in' ? ', signed in' : '') + (how === 'pill' ? (asIcon ? ' (Enter on the pill, a 📊 alone in the open row)' : ' (Enter on the pill)') : ' (📊 Site numbers in the menu)');
        check('at ' + tag + ': it opens as a modal dialog labelled "Just Send It, in numbers", with focus inside it and a described ✕',
          s && s.open && s.role === 'dialog' && s.modal === 'true' && s.title === 'Just Send It, in numbers' && s.inside && s.xTip && s.xTip.length > 10, s && JSON.stringify({ role: s.role, modal: s.modal, title: s.title, inside: s.inside }));
        if (!s) continue;
        check('  ...first the pill\'s three numbers, large — on the site now, ' + SEED.users + ' users, every view since the day Cloudflare first served a person — then three cards: Day by day, More numbers, The past week',
          s.top.length === 3 && /^\d+$/.test(s.top[0][0]) && s.top[0][1] === 'on the site now' && s.top[1].join() === SEED.users + ',users' && s.top[2][0] === whole(SEED.views) && s.top[2][1] === 'views since ' + longDay(SEED.since)
            && JSON.stringify(s.cards) === JSON.stringify([['ss-trend', 'Day by day'], ['ss-more', 'More numbers'], ['ss-cf', 'The past week']]), JSON.stringify([s.top, s.cards]));
        check('  ...the chart\'s rows read today so far: views in all, views in the day, people in the day, users, verified members — each beside the colour of its line, five different colours',
          JSON.stringify(s.rows) === JSON.stringify(['Views, all time', 'Views in the day', 'People in the day', 'Users', 'Verified members'].map((l, n) => [l, cells(LAST)[n]])) && new Set(s.strokes).size === 5 && s.strokes.every((c, n) => c && c === s.keys[n])
            && s.day === 'Today so far' && s.hint === '· each line on its own scale · pick a day' && !s.mark, JSON.stringify([s.rows, s.strokes, s.keys, s.day, s.hint]));
        check('  ...five lines drawn from the answer, one point a day: 90 for the views, the day\'s views, the users and the verified; the people line broken at the day with no record (84 days, then 5), never drawn through a 0',
          JSON.stringify(s.lines) === JSON.stringify([[90], [90], [84, 5], [90], [90]]), JSON.stringify(s.lines));
        check('  ...the chart is a slider over its 90 days that says what it shows (today\'s numbers in words) and how to use it; it is as wide as its card, with the first and last day under it on one row and no date broken',
          s.chart && s.chart.role === 'slider' && s.chart.tab === '0' && s.chart.min === '0' && s.chart.max === '89' && s.chart.now === '89' && s.chart.text === spoken(LAST) && s.chart.tip.length >= 8 && s.chart.label === 'The day the rows above show'
            && s.chart.w >= Math.min(280, w - 120) && s.chart.w <= s.chart.cardW && s.chart.w > s.chart.cardW * 0.8 && s.chart.h >= 120 && s.x.join('|') === shortDay(HIST[0].d) + '|' + shortDay(today) && s.xRows === 1 && !s.broken.length,
          JSON.stringify({ chart: s.chart, x: s.x, xRows: s.xRows, broken: s.broken, want: spoken(LAST) }));
        check('  ...under it, two described ways to more: Show the numbers and What these count — which says who counted the views and from when (from the data), how people are counted, that the Users and Verified lines are not a record of past counts, and the member with no recorded day',
          JSON.stringify(s.summaries.map((x) => x[0])) === JSON.stringify(['Show the numbers', 'What these count']) && s.summaries.every((x) => x[1] >= 8) && s.notes.every((n) => /^[A-Z0-9].*\.$/.test(n))
            && s.notes.includes('On the site now counts people with a page open in the last minute or so. Users are all accounts, verified or not.')
            && s.notes.includes('Views are pages opened by people since ' + longDay(SEED.since) + ', bots left out: Cloudflare’s count, the network that serves the site, and the site’s own for a day Cloudflare has none.')
            && s.notes.includes('People are counted from ' + longDay(SEED.peopleSince) + ', once per network and browser a day (a phone that changes network counts twice).')
            && s.notes.includes('The Users and Verified lines place today’s accounts on the day each joined or last passed the wallet check: they are not a record of past counts.')
            && s.notes.includes('1 verified member has no recorded day and is not in the line.') && s.notes.includes('The last 90 days shown.'), JSON.stringify([s.summaries, s.notes]).slice(0, 700));
        const wantStats = [['Views', [['Past 24 hours', '77', 'views'], ['Today', whole(M.viewsToday), 'so far'], ['Past 7 days', whole(M.views7d), 'views'], ['Past 30 days', whole(M.views30d), 'views'], ['Busiest day', whole(M.bestDay.n), 'on ' + longDay(M.bestDay.d)]]],
          ['People', [['Today', whole(M.peopleToday), 'so far'], ['A day', whole(M.peopleAvg7), 'average of the last 6 counted days'], ['Most in a day', whole(M.busiestDay.n), 'on ' + longDay(M.busiestDay.d)], ['Pages each', M.pagesEach.toFixed(1), 'a person, past 7 days'], ['Signed in today', '1', 'member among them']]],
          ['Users', [['Verified', String(SEED.verified), 'wallet passed the holder check'], ['New, past 7 days', '3', 'users'], ['New, past 30 days', '6', 'users'], ['Wall posts', '1', 'in all'], ['Comments', '1', 'in all'], ['Bots left out', whole(M.botsLeftOut), 'automated page requests, never counted']]]];
        check('  ...More numbers, every one the answer\'s: views (the past 24 hours, today, 7 and 30 days, the busiest day), people (today, a day, the most in a day, pages each, signed in) and users (verified, new, posts, comments, bots left out)',
          JSON.stringify(s.stats) === JSON.stringify(wantStats), JSON.stringify(s.stats).slice(0, 900));
        const wantShares = [['Where from', [['United States', '50%', '(200 views)', '50'], ['Germany', '23%', '(90 views)', '23'], ['United Kingdom', '10%', '(40 views)', '10'], ['Elsewhere', '18%', '(70 views)', '18']]],
          ['On what', [['Computer', '75%', '(300 views)', '75'], ['Phone', '23%', '(90 views)', '23'], ['Tablet', '3%', '(10 views)', '3']]],
          ['With what', [['Chrome', '63%', '(250 views)', '63'], ['Safari on iPhone', '25%', '(100 views)', '25'], ['Firefox', '8%', '(30 views)', '8'], ['Other', '5%', '(20 views)', '5']]],
          ['Which pages', [['Home', '38%', '(150 views)', '38'], ['/market', '20%', '(80 views)', '20'], ['/wall', '8%', '(30 views)', '8'], ['Other', '35%', '(140 views)', '35']]]];
        check('  ...The past week, Cloudflare\'s count split four ways — where from (countries by name, the rest "Elsewhere"), on what, with what, which pages — each a name, a bar as long as its share and the share, the count read out; and it says whose count it is',
          s.cfWhat === '400 views in 250 visits, ' + shortDay(dayOff(6)) + ' to ' + longDay(today) + ', split four ways.' && JSON.stringify(s.shares) === JSON.stringify(wantShares)
            && s.cfMeta === 'Cloudflare’s count, totals only. A country with fewer than 5 views is under Elsewhere.', JSON.stringify([s.cfWhat, s.shares, s.cfMeta]).slice(0, 900));
        check('  ...the foot: the way to the Wall, and who counted what', s.wall === '/wall' && /^Views are Cloudflare’s count; people and accounts are counted by this site from its own records\. Totals only, nobody’s row\. Days are UTC days;/.test(s.note), s.note);
        check('  ...no sideways scroll, nothing outside the dialog, no text under the floor (' + Math.round(s.floor * 10) / 10 + 'px here), every control at least 44px',
          s.doc <= s.iw && s.stageSW <= s.stageCW && !s.out.length && !s.small.length && !s.tiny.length, JSON.stringify({ doc: s.doc, iw: s.iw, stage: [s.stageSW, s.stageCW], out: s.out, small: s.small, tiny: s.tiny }));
        /* picking a day. Keys first: ← is yesterday, End today, PageDown a week back, and from there → → the day the site has
           no record of (Cloudflare's views, people "no record"), Home the first day shown. */
        await ev('document.querySelector("#full-view .ss-chart").focus(), true');
        const seen = [];
        for (const [keys, idx] of [[['ArrowLeft'], 88], [['End', 'PageDown'], 82], [['ArrowRight', 'ArrowRight'], 84], [['Home'], 0], [['PageUp', 'ArrowUp'], 8], [['ArrowDown'], 7]]) {
          for (const k of keys) await press(k);
          seen.push({ keys: keys.join(' '), idx, ...(await ev(PICKED)) });
        }
        const badKey = seen.filter((x) => { const r = HIST[x.idx]; return x.now !== x.idx || x.day !== whenOf(r) || x.hint || !x.mark || !x.focus || x.text !== spoken(r) || JSON.stringify(x.rows) !== JSON.stringify(cells(r)); });
        check('  ...the arrow keys pick a day (← → ↑ ↓ a day, PageUp and PageDown a week, Home and End the ends): the rows, the line under the chart and what a screen reader hears all read that day, a mark stands on it, and the day with no people count says "no record"',
          seen.length === 6 && !badKey.length && seen[2].rows[2] === 'no record' && /people in the day no record/.test(seen[2].text) && seen[2].rows[1] === '55', JSON.stringify(badKey.length ? badKey : seen[2]).slice(0, 500));
        // …then the pointer: a mouse over a quarter of the way along reads that day and, once it leaves, today again; a finger's tap stays
        const box = await ev('(() => { const b = document.querySelector("#full-view .ss-svg").getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()');
        const idxAt = (f) => Math.max(0, Math.min(89, Math.round((f * 300 - 5) / 290 * 89)));
        if (w >= 768) {
          await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + box.w * 0.25, y: box.y + box.h / 2 });
          const over = await ev(PICKED);
          await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + box.w * 0.25, y: Math.max(2, box.y - 60) });
          const left = await ev(PICKED);
          check('  ...a mouse over the chart reads the day under it (a quarter of the way along: ' + whenOf(HIST[idxAt(0.25)]) + '), and once it leaves the rows read today so far again',
            over.now === idxAt(0.25) && over.day === whenOf(HIST[idxAt(0.25)]) && over.mark && JSON.stringify(over.rows) === JSON.stringify(cells(HIST[idxAt(0.25)])) && left.now === 89 && left.day === 'Today so far' && left.hint && !left.mark && JSON.stringify(left.rows) === JSON.stringify(cells(LAST)),
            JSON.stringify({ over, left }).slice(0, 500));
        } else {
          await ev('document.querySelector("#full-view .ss-chart").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: ' + (box.x + box.w * 0.6) + ', clientY: ' + (box.y + box.h / 2) + ' })), document.querySelector("#full-view .ss-chart").dispatchEvent(new PointerEvent("pointerleave", { pointerType: "touch" })), true');
          const tap = await ev(PICKED);
          check('  ...a tap on the chart reads the day under the finger (' + whenOf(HIST[idxAt(0.6)]) + ') and it stays picked when the finger lifts',
            tap.now === idxAt(0.6) && tap.day === whenOf(HIST[idxAt(0.6)]) && tap.mark && JSON.stringify(tap.rows) === JSON.stringify(cells(HIST[idxAt(0.6)])), JSON.stringify(tap).slice(0, 400));
        }
        // the table: every day, newest first
        await ev('document.querySelector("#full-view details.ss-table").open = true, true');
        const t = await ev('(() => { const tx = (e) => e.innerText.replace(/\\s+/g, " ").trim(); const rows = [...document.querySelectorAll("#full-view .ss-table tbody tr")]; return { n: rows.length, head: [...document.querySelectorAll("#full-view .ss-table thead th")].map(tx), first: rows[0] && tx(rows[0]), last: rows[89] && tx(rows[89]), none: rows.filter((r) => /no record/.test(r.innerText)).length, sw: document.documentElement.scrollWidth, iw: innerWidth, region: document.querySelector("#full-view .ss-tbl").getAttribute("role") + " " + document.querySelector("#full-view .ss-tbl").getAttribute("tabindex") }; })()');
        check('  ..."Show the numbers" opens a table of every day, newest first, a column for each line (today so far at the top, the day with no people count "no record"); wide tables scroll in their own box (one the keyboard can reach), never the page',
          t.n === 90 && t.head.join('|') === 'Day (UTC)|All views|Views|People|Users|Verified' && t.first === [whenOf(LAST)].concat(cells(LAST)).join(' ') && t.last === [whenOf(HIST[0])].concat(cells(HIST[0])).join(' ') && t.none === 1 && t.sw <= t.iw && t.region === 'region 0', JSON.stringify(t));
        // Tab stays inside; Esc closes; focus goes back to what opened it
        const outs = [];
        for (let i = 0; i < 14; i++) { await press('Tab'); if (!(await ev('document.getElementById("full-view").contains(document.activeElement)'))) outs.push(i); }
        await press('Tab', 8);   // Shift+Tab
        const back = await ev('document.getElementById("full-view").contains(document.activeElement)');
        check('  ...Tab and Shift+Tab never leave it', !outs.length && back, outs.join());
        /* a description that Tab put up answers the first Esc (tips.js: dismissible without closing the dialog it sits in), so it
           takes two here; straight after opening, one (below, at 1280) */
        let escs = 0, closed = null;
        while (escs < 2 && !closed) { await press('Escape'); escs++; closed = await until('document.getElementById("full-view").hidden', 1500); }
        const focus = await ev('document.activeElement && (document.activeElement.id || document.activeElement.className)');
        const want = how === 'pill' ? 'nav-live' : 'nav-toggle';
        check('  ...Esc closes it (after the description a Tab put up, which the first Esc closes), and focus goes back to ' + (how === 'pill' ? 'the pill' : 'the ≡ menu button (the menu closed when the pop-up opened)'), !!closed && focus === want, escs + ' Esc · focus ' + focus);
        check('  ...and no script error or console error on the way', !errors.length, errors.slice(0, 4).join(' | '));
      }
      /* — Esc straight after opening, the backdrop and the ✕, at 1280 — */
      await open(1280, 'out');
      await ev('document.getElementById("nav-live").focus(), true'); await press('Enter');
      await until('document.querySelector("#full-view:not([hidden]) .ss-chart")', 8000);
      await press('Escape');
      const oneEsc = await until('document.getElementById("full-view").hidden', 1500);
      check('opened and closed at once: one Esc closes it, and focus is back on the pill', !!oneEsc && (await ev('document.activeElement && document.activeElement.id')) === 'nav-live');
      await ev('document.getElementById("nav-live").click(), true');
      await until('document.querySelector("#full-view:not([hidden]) .ss-chart")', 8000);
      await ev('document.querySelector("#full-view .cf-backdrop").click(), true');
      const byEdge = await until('document.getElementById("full-view").hidden', 3000);
      await ev('document.getElementById("nav-live").click(), true');
      await until('document.querySelector("#full-view:not([hidden]) .ss-chart")', 8000);
      await ev('document.querySelector("#full-view .cf-x").click(), true');
      const byX = await until('document.getElementById("full-view").hidden', 3000);
      check('a press on the dimmed edge closes it, and so does ✕ Close (the second open reads the already-loaded code)', !!byEdge && !!byX && (await ev('document.querySelectorAll("script[src*=\\"sitestats.js\\"]").length')) === 1);

      /* — Try again: the numbers do not come (a 500, held by the browser's own request interception), Enter on Try again; it
         fails again, then works. Focus never drops to the page under the dialog (it used to land on <body>). — */
      await open(1280, 'out');
      fetchMode = 'fail';
      await cdp('Fetch.enable', { patterns: [{ urlPattern: '*/api/site-stats*' }] });
      await ev('document.getElementById("nav-live").focus(), true'); await press('Enter');
      const errShown = await until('document.querySelector("#full-view:not([hidden]) .ss-retry")', 8000);
      await ev('document.querySelector("#full-view .ss-retry").focus(), true');
      const where = '({ inside: document.getElementById("full-view").contains(document.activeElement), on: document.activeElement ? document.activeElement.tagName + "." + document.activeElement.className : "" })';
      await press('Enter');   // fails again
      await sleep(150); await until('document.querySelector("#full-view .ss-retry") && !document.querySelector("#full-view .ss[aria-busy]")', 5000); await sleep(100);
      const f1 = await ev(where);
      fetchMode = 'pass';
      await press('Enter');   // on the new Try again: this time the numbers come
      await until('document.querySelector("#full-view .ss-chart")', 8000); await sleep(150);
      const f2 = await ev(where);
      await cdp('Fetch.disable');
      check('after Try again (Enter), focus stays in the dialog: on the new Try again when it fails again, on the dialog itself once the numbers are drawn — never on the page under it',
        !!errShown && f1.inside && /^BUTTON\..*ss-retry/.test(f1.on) && f2.inside && /cf-dialog/.test(f2.on), JSON.stringify({ errShown: !!errShown, f1, f2 }));
      // the numbers now follow the bar's poll while it is open: all three, as the pill shows them
      await ev('document.dispatchEvent(new CustomEvent("jsi:presence", { detail: { active: 2, users: 12, verified: 7, views: 99999, viewsSince: "' + SEED.since + '" } })), true');
      const follow = await ev('[".ss-live-num", ".ss-users-num", ".ss-views-num"].map((s) => (document.querySelector("#full-view " + s) || {}).textContent)');
      check('  ...and while it is open, the three numbers at its top follow the bar\'s own poll (the pill and the pop-up agree)', follow[0] === '2' && follow[1] === '12' && follow[2] === '99,999', JSON.stringify(follow));
      await ev('FullView.close(), true');
    } catch (e) {
      console.error('ERROR', e && e.stack);
      check('the browser part ran to the end', false, e && e.message);
    }
  }
}

try { if (ws) ws.close(); } catch {}
if (chromeProc) { try { chromeProc.kill('SIGKILL'); } catch {} await sleep(300); }
if (profile) { try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} }
try { if (db) db.close(); } catch {}
await halt();
try { cfSrv.closeAllConnections(); } catch {}
await new Promise((ok) => cfSrv.close(ok));
try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !extra ? '' : '  [' + extra + ']')); if (ok) pass++; }
for (const n of notes) console.log('NOTE ' + n);
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
