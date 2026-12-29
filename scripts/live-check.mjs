#!/usr/bin/env node
/* ===== npm run live-check -- https://sendrh.com ===================================================
 * The go-live probe. Run it against the DEPLOYED origin, from anywhere, after DNS and Cloudflare are set:
 * it asks the site the questions a launch can fail on and prints one line per answer.
 *
 *   PASS  what it should be
 *   WARN  works, but something worth knowing (not behind Cloudflare, a data vendor unreachable)
 *   FAIL  a visitor would hit this — fix before sharing a code
 *   SKIP  does not apply (an http:// origin has no HSTS to check)
 *
 * Dependency-free, read-only, and it creates nothing on the site: the one POST it makes is the 18+ answer,
 * which sets a cookie on this client and touches no account. Exit code 1 when anything FAILs, so it can
 * gate a deploy. Also runs against a local server (tests/livecheck.mjs does), where the https-only and
 * Cloudflare-only checks are skipped or warned rather than failed.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const PUB = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'public');
const ORIGIN = String(process.argv[2] || '').replace(/\/+$/, '');
if (!/^https?:\/\/[^/]+$/.test(ORIGIN)) { console.error('usage: npm run live-check -- https://your.domain'); process.exit(2); }
const HTTPS = ORIGIN.startsWith('https://');
const HOST = new URL(ORIGIN).host;
const SEND_TOKEN = '0xa40a9c0e2e9bf7a3b9deb9ebed2b59e77d01e105';   // $SEND — public, on every page of the site

const rows = [];
let fails = 0;
const say = (level, name, extra) => { rows.push([level, name, extra]); if (level === 'FAIL') fails++; };
const pass = (name, ok, extra) => say(ok ? 'PASS' : 'FAIL', name, extra);
const warn = (name, ok, extra) => say(ok ? 'PASS' : 'WARN', name, extra);

async function get(path, opts = {}) {
  const url = /^https?:/.test(path) ? path : ORIGIN + path;
  try {
    const r = await fetch(url, { method: opts.method || 'GET', redirect: 'manual', signal: AbortSignal.timeout(opts.timeout || 20000),
      headers: { 'User-Agent': 'JustSendIt-live-check', Accept: opts.accept || '*/*', ...(opts.headers || {}) }, body: opts.body });
    const buf = Buffer.from(await r.arrayBuffer());
    return { ok: true, status: r.status, headers: r.headers, buf, text: buf.toString('utf8') };
  } catch (e) { return { ok: false, status: 0, headers: new Headers(), buf: Buffer.alloc(0), text: '', err: e && (e.cause && e.cause.code || e.name || e.message) }; }
}
const h = (r, name) => (r.headers.get(name) || '');

/* ---- 1. the process is up and can write ---- */
const hz = await get('/healthz');
let hzj = null; try { hzj = JSON.parse(hz.text); } catch {}
pass('/healthz answers ok:true (the process is up and its disk is writable)', hz.status === 200 && hzj && hzj.ok === true, hz.ok ? hz.status + ' ' + hz.text.slice(0, 80) : 'unreachable: ' + hz.err);
if (!hz.ok) { print(); process.exit(1); }

/* ---- 2. the front door ---- */
const home = await get('/', { accept: 'text/html' });
pass('the homepage is served', home.status === 200 && /text\/html/.test(h(home, 'content-type')), home.status + ' ' + h(home, 'content-type'));
const csp = h(home, 'content-security-policy');
pass("a strict Content-Security-Policy is on (script-src 'self', plus only Cloudflare's analytics beacon host; no nonce, no 'unsafe-inline')", /script-src 'self'( https:\/\/static\.cloudflareinsights\.com)?(;|$)/.test(csp), csp.slice(0, 120) || '(none)');
// frame-src is judged on its own line below: the two chart sites a viewer can switch a token's chart to
const cspNoFrames = csp.split(';').filter((d) => !/^\s*frame-src /.test(d)).join(';');
pass('the policy names no third party for scripts, fonts or images beside Cloudflare\'s analytics beacon (static.cloudflareinsights.com for the script, cloudflareinsights.com for its report)', csp && !/googleapis|gstatic|dexscreener|geckoterminal|blockscout/.test(cspNoFrames) && (!/cloudflareinsights/.test(csp) || (/script-src 'self' https:\/\/static\.cloudflareinsights\.com(;|$)/.test(csp) && /connect-src [^;]*https:\/\/cloudflareinsights\.com(;|$)/.test(csp))), csp.slice(0, 200));
pass('frames: none, or exactly Dexscreener\'s and CoinGecko\'s GeckoTerminal chart embeds (loaded only when a viewer picks one)', !/frame-src/.test(csp) || /(^|;)\s*frame-src ('none'|https:\/\/dexscreener\.com https:\/\/www\.geckoterminal\.com)\s*(;|$)/.test(csp), (csp.match(/frame-src[^;]*/) || ['(none)'])[0]);
pass('nothing was injected into the page that the policy would block (Rocket Loader off)', !/rocket-loader|rocketloader/i.test(home.text));
/* Reown (WalletConnect) is out (owner, 2026-12-28): wallet sign-in is the injected, read-only way only. A QR pairing would
   need their relay in connect-src, their hidden frame in frame-src and their client among the scripts; none may be there. */
const NO_REOWN = /reown\.(?:com|xyz)|@reown|walletconnect\.(?:com|org|network)|relay\.walletconnect|@walletconnect|web3modal|appkit/i;   // hosts and packages, not the bare word: "moreOwn" is not Reown
const walletJs = await get('/wallet.js');
const vendored = await get('/vendor/walletconnect/walletconnect-2.21.8.js');
pass('no Reown or WalletConnect host is allowed by the policy, the page and its wallet script name none, and no copy of their client is served',
  !!csp && !NO_REOWN.test(csp) && !/wss:/.test(csp) && !NO_REOWN.test(home.text) && walletJs.status === 200 && !NO_REOWN.test(walletJs.text) && vendored.status === 404,
  'policy ' + (NO_REOWN.test(csp) ? 'NAMES ONE' : 'clean') + ' · wallet.js ' + walletJs.status + ' · their client ' + vendored.status);
pass('if Cloudflare injected its analytics beacon, the policy allows it (Web Analytics automatic setup may be on; the privacy page says so)', !/beacon\.min\.js/i.test(home.text) || /static\.cloudflareinsights\.com/.test(csp));
pass('the age gate is on the page', /agegate\.js/.test(home.text));
pass('no X-Powered-By header', !h(home, 'x-powered-by'));
const cfRay = h(home, 'cf-ray');
warn('Cloudflare is in front of the origin (cf-ray present)', !!cfRay, cfRay ? 'cf-ray ' + cfRay : 'no cf-ray header — requests reach the origin directly');
if (cfRay) {
  pass('Cloudflare is not caching the page HTML', !/HIT/i.test(h(home, 'cf-cache-status')), h(home, 'cf-cache-status') || '(no cf-cache-status)');
}

/* ---- 3. https, and one hostname ---- */
if (HTTPS) {
  pass('HSTS is sent over https', /max-age=\d+/.test(h(home, 'strict-transport-security')), h(home, 'strict-transport-security') || '(none)');
  const plain = await get('http://' + HOST + '/', { timeout: 10000 });
  if (!plain.ok) say('WARN', 'http:// redirects to https (could not connect on port 80)', plain.err);
  else pass('http:// redirects to https', plain.status >= 301 && plain.status <= 308 && /^https:\/\//.test(h(plain, 'location')), plain.status + ' → ' + h(plain, 'location'));
} else {
  say('SKIP', 'HSTS and the http→https redirect (this origin is http)', '');
}
if (!/^www\./.test(HOST) && !/^(localhost|127\.0\.0\.1)(:|$)/.test(HOST)) {
  const www = await get(ORIGIN.replace('://', '://www.') + '/about', { timeout: 10000 });
  if (!www.ok) say('WARN', 'www.' + HOST + ' redirects to the apex (www does not resolve or connect — fine if you never created the record)', www.err);
  else pass('www.' + HOST + ' redirects to the apex, keeping the path', www.status >= 301 && www.status <= 308 && new RegExp('^' + ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/about(?:[?#]|$)').test(h(www, 'location')), www.status + ' → ' + (h(www, 'location') || '(served the page on www: every POST there would fail the Origin check)'));
} else {
  say('SKIP', 'the www redirect (no apex domain here)', '');
}

/* ---- 4. BASE_URL matches the address people use (the CSRF check, cookies, SEO links) ---- */
const yes = await get('/api/age', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ confirm: true, age: 18 }) });
pass('a browser POST from this origin is accepted (BASE_URL matches the address in use)', yes.status === 200, yes.status + ' ' + yes.text.slice(0, 100));
if (yes.status === 200) {
  const sc = h(yes, 'set-cookie');
  pass('the cookie it sets is ' + (HTTPS ? 'Secure' : 'set (Secure would apply over https)'), /jsi_age=18/.test(sc) && (!HTTPS || /;\s*Secure/i.test(sc)), sc.slice(0, 120));
}
const evil = await get('/api/age', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ confirm: true, age: 18 }) });
pass('a POST from another origin is refused', evil.status === 403, evil.status);
const robots = await get('/robots.txt');
pass('robots.txt carries this origin (BASE_URL is set to it)', robots.status === 200 && robots.text.includes(HOST), robots.text.split('\n').find((l) => /sitemap/i.test(l)) || robots.status);
// the file the repo serves, byte for byte: Cloudflare's managed robots.txt or AI-crawler rules would show up here as a difference
let robotsWant = null;
try { robotsWant = readFileSync(path.join(PUB, 'robots.txt'), 'utf8').split('https://sendrh.com').join(ORIGIN); } catch {}
if (robotsWant == null) say('SKIP', 'robots.txt compared with the repo (no checkout beside this script)', '');
else pass('robots.txt is exactly this checkout\'s public/robots.txt (nothing at the edge adds rules for search or AI crawlers; run it from the deployed commit)', robots.status === 200 && robots.text === robotsWant, robots.text.slice(0, 80));
const llms = await get('/llms.txt');
pass('llms.txt is served as UTF-8 text and names the site', llms.status === 200 && /^# Just Send It\n/.test(llms.text) && /text\/plain; charset=utf-8/i.test(h(llms, 'content-type')), llms.status + ' ' + h(llms, 'content-type'));
let ixKey = null; try { ixKey = readdirSync(PUB).find((f) => /^[0-9a-f]{32}\.txt$/.test(f)); } catch {}
if (ixKey) { const ix = await get('/' + ixKey); pass('the IndexNow key file answers with its key', ix.status === 200 && ix.text.trim() === ixKey.slice(0, -4), ix.status); }
const sitemap = await get('/sitemap.xml');
pass('sitemap.xml carries this origin', sitemap.status === 200 && sitemap.text.includes(HOST), sitemap.status);

/* ---- 5. the API is served by the origin, uncached, and says the site's rules ---- */
const gs = await get('/api/gate/state');
let gsj = null; try { gsj = JSON.parse(gs.text); } catch {}
pass('/api/gate/state answers with the entry rules', gs.status === 200 && gsj && gsj.ageMin === 18 && gsj.rules && typeof gsj.rules.holdMinUsd === 'number', gs.status + ' ' + gs.text.slice(0, 100));
pass('API answers are not cached (no-store)', /no-store/.test(h(gs, 'cache-control')), h(gs, 'cache-control'));
if (cfRay) pass('Cloudflare does not cache the API', !/HIT/i.test(h(gs, 'cf-cache-status')), h(gs, 'cf-cache-status') || '(dynamic)');
const cfg = await get('/api/config');
let cfgj = null; try { cfgj = JSON.parse(cfg.text); } catch {}
pass('/api/config is served', cfg.status === 200 && cfgj && cfgj.features, cfg.status);
if (cfgj && cfgj.media) warn('the theme song is on the box (it ships outside git)', cfgj.media.audio !== false, JSON.stringify({ audio: cfgj.media.audio }));
/* the feature video (and its poster, a frame of it) came down on 2026-11-26: it is someone else's action-camera footage with the
   $Send logo laid over it, and nobody here holds a licence for it. The files wait outside public/ on the box until the owner has one */
if (cfgj && cfgj.media) warn('the feature video and its poster are not served (no licence for the footage)', cfgj.media.video === false && cfgj.media.poster === false, JSON.stringify({ video: cfgj.media.video, poster: cfgj.media.poster }));
/* the music player's songs ship outside git too (server.js PLAYLIST): each file has to be copied into the live box's public/assets by
   hand, and the server lists only the ones it found when it started — a song missing here is one the deploy did not bring */
if (cfgj && cfgj.media) {
  let songs = [];
  try { const pl = readFileSync(path.join(PUB, '..', 'server.js'), 'utf8').match(/const PLAYLIST = \[\n([\s\S]*?)\n\];/); songs = pl ? [...pl[1].matchAll(/\{ id: '([^']+)', file: '([^']+)'/g)].map((m) => ({ id: m[1], file: m[2] })) : []; } catch {}
  const have = Array.isArray(cfgj.media.tracks) ? cfgj.media.tracks.map((t) => t && t.id) : [];
  const missing = songs.filter((s) => !have.includes(s.id));
  warn('every song in the music player\'s list is on the box (public/assets, read at the server\'s start)', songs.length > 0 && !missing.length, missing.length ? 'missing: ' + missing.map((s) => s.file).join(', ') : have.join(', '));
}

/* ---- 6. the pages reach nothing but this site ---- */
const priv = await get('/privacy', { accept: 'text/html' });
pass('the privacy page is served', priv.status === 200, priv.status);
pass('the support email is readable (Email Address Obfuscation off)', /href="mailto:[^"]+"/.test(priv.text) && !/__cf_email__|data-cfemail/.test(priv.text), /data-cfemail/.test(priv.text) ? 'Cloudflare rewrote the address; its decoder script is blocked by the CSP, so visitors see [email protected]' : 'mailto link intact');
const fontsCss = await get('/fonts/fonts.css');
pass('fonts are served from this site', fontsCss.status === 200 && /text\/css/.test(h(fontsCss, 'content-type')), fontsCss.status + ' ' + h(fontsCss, 'content-type'));
const woffName = (fontsCss.text.match(/url\(([^)]+\.woff2)\)/) || [])[1];
if (woffName) {
  const woff = await get('/fonts/' + woffName);
  pass('a font file is served with the right type', woff.status === 200 && /font\/woff2/.test(h(woff, 'content-type')), woff.status + ' ' + h(woff, 'content-type'));
}
const asset = (home.text.match(/href="(\/?styles\.css\?v=[^"]+)"/) || [])[1];
if (asset) {
  const css = await get('/' + asset.replace(/^\//, ''));
  pass('versioned assets are cacheable for a year (immutable)', css.status === 200 && /immutable/.test(h(css, 'cache-control')), h(css, 'cache-control'));
}
const brand = await get('/api/brand/' + SEND_TOKEN + '/logo');
/* Dexscreener's API leaves a pool out on a day nobody traded it; the server then serves the last artwork it saw (brandKept in
   server.js). A 404 here means it has never seen any for $SEND, which its own JSON says: not a failure of the proxy. */
warn('token artwork comes through the origin (the brand proxy reaches the CDN; on a day Dexscreener leaves $SEND out, the last artwork seen)', brand.status === 200 && /^image\//.test(h(brand, 'content-type')),
  brand.status + ' ' + h(brand, 'content-type') + (brand.status === 404 && /no artwork/.test(brand.text) ? ' — the server has seen no artwork for $SEND yet (it keeps the next one Dexscreener lists)' : ''));

/* ---- 7. the data the pages need can be read from the origin ---- */
const pairs = await get('/api/chain/pairs');
warn('live $SEND / $GWC market data (Dexscreener reachable from the origin)', pairs.status === 200 && /pairAddress/.test(pairs.text), pairs.status + ' ' + pairs.text.slice(0, 80));
const look = await get('/api/pairs/lookup?token=' + SEND_TOKEN);
let lj = null; try { lj = JSON.parse(look.text); } catch {}
const holders = lj && lj.pair && lj.pair.holders && lj.pair.holders.count;
warn('holder counts and contract flags are readable (GoPlus / explorer reachable from the origin)', holders != null, holders != null ? holders + ' holders' : look.status + ' — holder data unknown: check BLOCKSCOUT_URL / GOPLUS_KEY and the outbound log');
const srcs = await get('/api/chart/sources?pools=' + (lj && lj.pair && lj.pair.pair && lj.pair.pair.address || '0xf30bb531d0255969be155533abac34b22bd63414').toLowerCase());
let sj = null; try { sj = JSON.parse(srcs.text); } catch {}
const sOne = sj && sj.pools && Object.values(sj.pools)[0];
/* true = listed there, false = asked and not listed, null = could not ask. Only null is the origin failing to reach a site:
   Dexscreener's API leaves a pool out on a day nobody traded it (2026-12-22: $SEND's, last traded the day before), and then
   the switch is right to hide that button. Which sites list it today is in the detail. */
const srcSay = (v, name) => (v === true ? name + ' lists it' : v === false ? name + ' does not list it today' : name + ' could not be asked');
warn('the chart switch can tell which sites list $SEND\'s pool (Dexscreener and GeckoTerminal both answered the origin)', !!sOne && typeof sOne.dexscreener === 'boolean' && typeof sOne.geckoterminal === 'boolean',
  sOne ? srcSay(sOne.dexscreener, 'Dexscreener') + '; ' + srcSay(sOne.geckoterminal, 'GeckoTerminal') : srcs.status + ' ' + srcs.text.slice(0, 120));

/* ---- 7b. the Scanner's other chains and the swap, read THROUGH the origin: Dexscreener, GeckoTerminal, GoPlus, the Ethereum and
   Solana nodes, and the home chain's router (lib/multichain.js, lib/swapkit.js). A vendor the origin cannot reach is a WARN — not
   the site's fault, and the server says so with {unavailable}; a wrong answer, a refusal or a proxy error is a FAIL. ---- */
const PEPE = '0x6982508145454ce325ddbe47a25d4ec3d2311933', BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', BONK_POOL = '5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9';
const V2_ROUTER = '0x89e5db8b5aa49aa85ac63f691524311aeb649eba';   // the public Uniswap v2 router on Robinhood Chain
const json = (r) => { try { return JSON.parse(r.text); } catch { return null; } };
const brief = (r) => r.status + ' ' + r.text.slice(0, 140);
const soft = (j) => !!(j && j.unavailable);   // the server's own word for "the vendor could not be reached" — a WARN, never a FAIL
const verdict = (ok, j) => (ok ? 'PASS' : soft(j) ? 'WARN' : 'FAIL');
const why = (r, j) => (soft(j) ? 'the origin could not reach its vendors just now: ' + String(j.reason || j.message || j.unavailable).slice(0, 110) : brief(r));
const pepe = await get('/api/scan?address=' + PEPE + '&chain=ethereum', { timeout: 45000 });
const pj = json(pepe);
say(verdict(pepe.status === 200 && pj && pj.kind === 'token' && pj.chain === 'ethereum' && pj.pair && pj.pair.token && pj.pair.token.symbol === 'PEPE', pj),
    'an Ethereum token scans through the origin (PEPE with ?chain=ethereum: Dexscreener, GoPlus and the Ethereum node reachable)', why(pepe, pj));
const bonk = await get('/api/scan?address=' + BONK, { timeout: 45000 });
const bj = json(bonk);
say(verdict(bonk.status === 200 && bj && bj.kind === 'token' && bj.chain === 'solana' && bj.pair && bj.pair.token && bj.pair.token.symbol === 'Bonk', bj),
    'a Solana token scans through the origin (Bonk, chain read from the address: Dexscreener, GoPlus and the Solana node reachable)', why(bonk, bj));
// PEPE trades on Ethereum, not on Robinhood Chain: pinned to the home chain it must be answered there — the probe the 2026-10-23 bug would fail
const pin = await get('/api/scan?address=' + PEPE + '&chain=robinhood', { timeout: 45000 });
const nj = json(pin);
pass('a 0x address pinned to Robinhood Chain (PEPE, ?chain=robinhood) is answered on Robinhood Chain — not found or unavailable, never its Ethereum profile', pin.status === 200 && nj && nj.chain === 'robinhood' && (nj.notFound === true || nj.unavailable === true) && !nj.pair && !/Ethereum profile/.test(String(nj.note || nj.message || '')), pin.status + ' chain=' + (nj && nj.chain) + ' ' + String(nj && nj.message || nj && nj.error || '').slice(0, 120));
const ch = await get('/api/chart?chain=solana&pair=' + BONK_POOL + '&tf=1h&hours=24', { timeout: 45000 });
const cj = json(ch);
say(ch.status === 200 && cj && Array.isArray(cj.candles) && cj.candles.length > 0 ? 'PASS' : ch.status === 200 && cj && cj.error && cj.retry === true ? 'WARN' : 'FAIL',
    'a Solana pool\'s chart is served through the origin (GeckoTerminal\'s candles for Bonk\'s pool)', ch.status === 200 && cj && cj.error ? 'the chart source could not be read just now: ' + String(cj.error).slice(0, 110) : ch.status + ' ' + (cj && Array.isArray(cj.candles) ? cj.candles.length + ' candles' : ch.text.slice(0, 100)));
const sq = await get('/api/swap/quote?chain=robinhood&token=' + SEND_TOKEN + '&amount=0.01', { timeout: 45000 });
const qj = json(sq);
say(verdict(sq.status === 200 && qj && typeof qj.amountOut === 'string' && /^\d+$/.test(qj.amountOut) && qj.route && qj.route.router === V2_ROUTER, qj),
    'a swap quote for 0.01 ETH → $SEND comes from the home chain\'s v2 router (the node answers getAmountsOut)', soft(qj) ? 'the chain could not be read just now: ' + String(qj.unavailable).slice(0, 110) : sq.status + ' ' + (qj && qj.amountOut ? 'amountOut ' + qj.amountOut + ' via ' + (qj.route && qj.route.router) : sq.text.slice(0, 100)));

/* ---- 8. uploads and unknown paths are answered by the origin, not a proxy error page ---- */
const missingUpload = await get('/uploads/000000000000000000000000.jpg');
pass('a missing upload is a 404 from the site, not a proxy error', missingUpload.status === 404 && /didn’t send|not found/i.test(missingUpload.text), missingUpload.status);
const nf = await get('/no-such-page-' + Date.now());
pass('an unknown page is the site’s own 404', nf.status === 404 && /text\/html/.test(h(nf, 'content-type')), nf.status);

print();
process.exit(fails ? 1 : 0);

function print() {
  const width = Math.max(...rows.map(([, n]) => n.length));
  for (const [level, name, extra] of rows) console.log(level.padEnd(5) + name.padEnd(width + 2) + (extra ? '  [' + String(extra).replace(/\s+/g, ' ').slice(0, 160) + ']' : ''));
  const counts = ['PASS', 'WARN', 'FAIL', 'SKIP'].map((l) => l + ' ' + rows.filter((r) => r[0] === l).length).join(' · ');
  console.log('\n' + (fails ? '✗ ' : '✓ ') + ORIGIN + ' — ' + counts + (fails ? '\n  fix every FAIL before sharing a code' : ''));
}
