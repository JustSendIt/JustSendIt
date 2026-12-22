/* The last artwork seen for a token (brandKept in server.js). Dexscreener's API leaves a pool out on a day nobody traded
   it (measured 2026-12-22 on $SEND's pool, while the same company's image host still served the logo), and the coin's
   picture went off every card; a restart on such a day lost it altogether. The server now remembers the two picture
   links per token and uses them again when Dexscreener lists nothing for it. The functions are lifted from server.js
   and driven against an in-memory database (no network, no server); the wiring and the live check are pinned in the
   source. */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, SERVER_JS } from './_paths.mjs';

const SRC = readFileSync(SERVER_JS, 'utf8');
const LIVE = readFileSync(path.join(ROOT, 'scripts', 'live-check.mjs'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);
const grab = (re, what) => { const m = SRC.match(re); if (!m) { console.error('could not lift ' + what); process.exit(1); } return m[0]; };
const brief = (o) => JSON.stringify(o === undefined ? null : o).slice(0, 300);

try {
  const code = grab(/db\.exec\('CREATE TABLE IF NOT EXISTS brand_seen [^\n]+\n/, 'the table') +
    grab(/const BRAND_SEEN_MAX = [^\n]+\n/, 'the cap').replace(/= 5000;/, '= S.max;') + grab(/const BRAND_SEEN_FRESH_MS = [^\n]+\n/, 'the re-stamp age') +
    grab(/function brandKept\(token, brand, listed\) \{[\s\S]*?\n\}\n/, 'brandKept') +
    grab(/function brandSeenBackfill\(\) \{[\s\S]*?\n\}\n/, 'brandSeenBackfill') +
    grab(/function dexCdnImg\(u\) \{[\s\S]*?\n\}\n/, 'dexCdnImg') +
    'this.brandKept = brandKept; this.brandSeenBackfill = brandSeenBackfill;';
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE scans (token_addr TEXT PRIMARY KEY, pair_json TEXT, read_at INTEGER NOT NULL)');
  const S = { t: 1_700_000_000_000, max: 5 };
  const errors = [];
  const ctx = vm.createContext({ db, S, now: () => S.t, console: { error: (...a) => errors.push(a.join(' ')) } });
  vm.runInContext(code, ctx);
  const rows = () => db.prepare('SELECT token_addr, image_url, header, seen_at FROM brand_seen ORDER BY token_addr').all();
  const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40), C = '0x' + 'c'.repeat(40), D = '0x' + 'd'.repeat(40), E = '0x' + 'e'.repeat(40), F = '0x' + 'f'.repeat(40);
  const LOGO = 'https://cdn.dexscreener.com/cms/images/logoA?width=800', HEAD = 'https://dd.dexscreener.com/cms/images/headA?width=1500';
  const none = () => ({ enhanced: false, boosted: 0, imageUrl: null, header: null, websites: [], socials: [], dextools: null });
  const some = (img, hdr) => ({ enhanced: true, boosted: 2, imageUrl: img, header: hdr, websites: [], socials: [], dextools: null });

  /* ═══ nothing seen yet ═══ */
  let out = ctx.brandKept(A, none(), false);
  check('a token with no artwork seen keeps none, listed or not: nothing is made up', out.imageUrl === null && out.header === null && !('seenAt' in out) && rows().length === 0, brief(out));

  /* ═══ a listing with artwork is remembered ═══ */
  out = ctx.brandKept(A.toUpperCase().replace('0X', '0x'), some(LOGO, HEAD), true);
  check('a listing that carries artwork is passed through unchanged...', out.imageUrl === LOGO && out.header === HEAD && out.enhanced === true && !('seenAt' in out), brief(out));
  check('  ...and its two links are kept under the lowercased token', rows().length === 1 && rows()[0].token_addr === A && rows()[0].image_url === LOGO && rows()[0].header === HEAD && rows()[0].seen_at === S.t, brief(rows()));
  S.t += 3600e3;
  ctx.brandKept(A, some(LOGO, HEAD), true);
  check('an unchanged listing within a day writes nothing (no write on every read)', rows()[0].seen_at === S.t - 3600e3, brief(rows()));
  S.t += 24 * 3600e3;
  ctx.brandKept(A, some(LOGO, HEAD), true);
  check('  ...and is re-stamped after a day', rows()[0].seen_at === S.t, brief(rows()));
  const LOGO2 = 'https://cdn.dexscreener.com/cms/images/logoA2';
  S.t += 60e3;
  ctx.brandKept(A, some(LOGO2, null), true);
  check('changed artwork replaces the row at once', rows()[0].image_url === LOGO2 && rows()[0].header === null && rows()[0].seen_at === S.t, brief(rows()));

  /* ═══ the quiet day: Dexscreener lists nothing ═══ */
  const seenAt = S.t; S.t += 5 * 3600e3;
  out = ctx.brandKept(A, none(), false);
  check('on a day Dexscreener lists nothing for the token, the last pictures seen are used again, with when they were seen', out.imageUrl === LOGO2 && out.header === null && out.seenAt === seenAt, brief(out));
  check('  ...only the pictures: "enhanced" and "boosted" stay what today\'s answer says', out.enhanced === false && out.boosted === 0, brief(out));
  check('  ...and the row is not touched by being read', rows()[0].seen_at === seenAt);

  /* ═══ listed, and the artwork is gone ═══ */
  out = ctx.brandKept(A, none(), true);
  check('a listing that has the pool and no artwork is believed: nothing is shown and the row is dropped', out.imageUrl === null && !('seenAt' in out) && rows().length === 0, brief(out) + ' ' + brief(rows()));
  out = ctx.brandKept(A, none(), false);
  check('  ...so a quiet day after that brings nothing back', out.imageUrl === null && !('seenAt' in out));

  /* ═══ only Dexscreener's two image hosts, in and out ═══ */
  db.prepare('INSERT INTO brand_seen (token_addr, image_url, header, seen_at) VALUES (?, ?, ?, ?)').run(B, 'https://evil.example/x.png', 'javascript:alert(1)', S.t);
  out = ctx.brandKept(B, none(), false);
  check('a stored link that is not on Dexscreener\'s image hosts is never served', out.imageUrl === null && out.header === null && !('seenAt' in out), brief(out));
  db.prepare('UPDATE brand_seen SET image_url = ?, header = ? WHERE token_addr = ?').run('https://cdn.dexscreener.com/a"onerror="x', null, B);
  check('  ...nor one that could break out of an attribute', ctx.brandKept(B, none(), false).imageUrl === null);
  db.exec('DELETE FROM brand_seen');
  check('a token that is not an address is left alone', ctx.brandKept('not-a-token', some(LOGO, null), true).imageUrl === LOGO && rows().length === 0 && ctx.brandKept(null, none(), false).imageUrl === null);
  check('no brand at all comes back as it went in', ctx.brandKept(A, null, false) === null);

  /* ═══ the cap ═══ */
  for (const [i, t] of [A, B, C, D, E, F].entries()) { S.t += 1000; ctx.brandKept(t, some('https://cdn.dexscreener.com/cms/images/n' + i, null), true); }
  check('the table holds a set number of tokens and the oldest goes first (5 here)', rows().length === 5 && !rows().some((r) => r.token_addr === A) && rows().some((r) => r.token_addr === F), brief(rows().map((r) => r.token_addr.slice(0, 4))));

  /* ═══ a broken table never breaks a profile ═══ */
  db.exec('DROP TABLE brand_seen');
  out = ctx.brandKept(A, some(LOGO, null), true);
  check('if the table cannot be read, the brand goes through as it came', out.imageUrl === LOGO);
  check('  ...and so does a quiet day (no picture, no error)', ctx.brandKept(A, none(), false).imageUrl === null);
  db.exec('CREATE TABLE brand_seen (token_addr TEXT PRIMARY KEY, image_url TEXT, header TEXT, seen_at INTEGER NOT NULL)');

  /* ═══ the one-time carry-over from the scans already saved ═══ */
  const scan = db.prepare('INSERT INTO scans (token_addr, pair_json, read_at) VALUES (?, ?, ?)');
  scan.run(A, JSON.stringify({ brand: some(LOGO, HEAD), links: { dex: 'https://dexscreener.com/robinhood/x' } }), 111);
  scan.run(B, JSON.stringify({ brand: none(), links: { dex: 'https://dexscreener.com/robinhood/y' } }), 222);          // the page link only: no artwork
  scan.run(C, JSON.stringify({ brand: some('/api/img?u=' + encodeURIComponent(LOGO2), null) }), 333);                  // our own proxy path, as a page sends it back
  scan.run(D, '{not json https://cdn.dexscreener.com/', 444);
  scan.run('0xnot', JSON.stringify({ brand: some(LOGO, null) }), 555);
  const n = ctx.brandSeenBackfill();
  check('the first start carries over the artwork already read for scanned tokens, and only real artwork', n === 2 && rows().length === 2 && rows()[0].token_addr === A && rows()[0].image_url === LOGO && rows()[0].header === HEAD && rows()[0].seen_at === 111, n + ' ' + brief(rows()) + ' ' + brief(errors));
  check('  ...a link stored as our own proxy path is kept as the CDN link it stands for', rows()[1].token_addr === C && rows()[1].image_url === LOGO2, brief(rows()[1]));
  check('  ...and a carried-over token shows its picture on a quiet day', ctx.brandKept(A, none(), false).imageUrl === LOGO && ctx.brandKept(A, none(), false).seenAt === 111);
  scan.run(E, JSON.stringify({ brand: some(LOGO, null) }), 666);
  check('the carry-over runs once: with rows in the table it adds nothing', ctx.brandSeenBackfill() === 0 && rows().length === 2);
  db.exec('DELETE FROM brand_seen; DROP TABLE scans');
  check('  ...and a missing scans table is an error in the log, not a crash', ctx.brandSeenBackfill() === 0 && errors.length === 1 && /could not be carried over/.test(errors[0]), brief(errors));

  /* ═══ the wiring ═══ */
  check('every profile built for the home chain passes through it, with whether Dexscreener listed the pool', /brand: brandKept\(t\.token, brandFromDex\(dex\), !!dex\),/.test(SRC) && !/brand: brandFromDex\(dex\)/.test(SRC));
  // the other chains' lists (pairFromDex) come straight from a listing and are keyed by chain: they are not remembered here
  check('  ...and only the home chain: the table is keyed by a token address alone', (SRC.match(/brandKept\(/g) || []).length === 2 && /brand: brandFromDex\(d\),/.test(SRC));
  check('the carry-over is run at the start, after the table is made', /\nbrandSeenBackfill\(\);\n/.test(SRC) && SRC.indexOf('CREATE TABLE IF NOT EXISTS brand_seen') < SRC.indexOf('\nbrandSeenBackfill();\n') && SRC.indexOf('CREATE TABLE IF NOT EXISTS scans (') < SRC.indexOf('CREATE TABLE IF NOT EXISTS brand_seen'));
  check('the artwork route still reads its link from our own lookup, never from the caller, and refuses a redirect', /url = dexCdnImg\(r && r\.pair && r\.pair\.brand && r\.pair\.brand\[field\]\)/.test(SRC) && /accept: 'image\/\*' \}, signal: ctrl\.signal, redirect: 'error' \}/.test(SRC));

  /* ═══ the live check measures reach, not a listing ═══ */
  check('the live check warns about the chart switch only when a site could not be asked (not listed today is an answer)', /typeof sOne\.dexscreener === 'boolean' && typeof sOne\.geckoterminal === 'boolean'/.test(LIVE) && !/sOne\.dexscreener === true && sOne\.geckoterminal === true/.test(LIVE));
  check('  ...and says which sites list the pool today', /const srcSay = \(v, name\) => \(v === true \? name \+ ' lists it' : v === false \? name \+ ' does not list it today' : name \+ ' could not be asked'\);/.test(LIVE));
  check('the live check still wants $SEND\'s artwork as a real image from the origin', /brand\.status === 200 && \/\^image\\\/\/\.test\(h\(brand, 'content-type'\)\)/.test(LIVE));
} catch (e) {
  check('the suite ran to the end', false, e && e.stack);
}

let pass = 0;
for (const [n, ok, x] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || !x ? '' : '  — ' + x)); if (ok) pass++; }
console.log(`${pass}/${results.length} passed`);
