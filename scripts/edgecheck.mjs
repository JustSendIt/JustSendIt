#!/usr/bin/env node
/* ===== edgecheck.mjs — is what Cloudflare serves exactly what our servers send? (owner, 2026-12-08, after asking about the
   risks of a Cloudflare compromise: "Yes build what you suggested for both SendRH and Sendy.GG") =====
   Both sites reach people through Cloudflare (the tunnel), and both ask people to sign with their wallets. Anyone who took
   over the Cloudflare account, or one of its API tokens, could change a page or a script on the way out (a Worker, a Snippet,
   a rewrite) without touching either server. This compares, once an hour at a random moment of it (owner, 2026-12-08: "do the check every hour randomly not every 15
   minutes"; launchd keeps com.justsendit.edgecheck running, scripts/stay.sh, which wakes this every 5 minutes with `scheduled`, and it runs only when its hour's moment has come; `node
   scripts/edgecheck.mjs install`, `uninstall`), each site's pages and every script and stylesheet they load, following ES
   module imports, as Cloudflare serves them (https://<site>) against the same file from the site's own server on this Mac
   (127.0.0.1): status, bytes (SHA-256), and on pages the security headers (CSP and the rest the server sets).
     · a script or page that differs, even fetched past Cloudflare's cache: CHANGED, the alarm
     · one that differs only from Cloudflare's cache and matches when the cache is skipped: STALE, a warning (an old copy
       after a deploy)
     · a security header the server sends that Cloudflare drops or alters: HEADER
   A file is fetched again a few seconds later before it counts, so a deploy in progress is not an alarm. Results:
   data/edgecheck.json (the last run) and data/edgecheck.log (one JSON line per run that found something, and per recovery),
   shown on /admin under Site watchdog. It alerts no one, and it reads only public files: no account, no cookie but the 18+
   answer every visitor gives. Tests point it elsewhere with EDGECHECK_SITES (JSON) and EDGECHECK_DIR. */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, renameSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LABEL = 'com.justsendit.edgecheck';
const UA = 'JustSendIt-edgecheck/1.0 (+https://sendrh.com; checks that Cloudflare serves our own files)';
const HEADERS = ['content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy'];
const MAX_FILES = 900, CONCURRENCY = 6, TIMEOUT_MS = 20000;

if (process.argv[2] === 'install' || process.argv[2] === 'uninstall') {
  const uid = process.getuid(), lc = process.env.LAUNCHCTL || '/bin/launchctl', pl = path.join(os.homedir(), 'Library/LaunchAgents', LABEL + '.plist');
  try { execFileSync(lc, ['bootout', 'gui/' + uid + '/' + LABEL], { stdio: 'ignore' }); } catch {}
  for (let i = 0; i < 20; i++) { try { execFileSync(lc, ['print', 'gui/' + uid + '/' + LABEL], { stdio: 'ignore' }); } catch { break; } execFileSync('sleep', ['0.5']); }   // the one that was running has ended
  if (process.argv[2] === 'uninstall') { try { execFileSync('rm', ['-f', pl]); } catch {} console.log('edgecheck off'); process.exit(0); }
  writeFileSync(pl, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${LABEL}</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/bash</string>
		<string>${path.join(ROOT, 'scripts/stay.sh')}</string>
		<string>300</string>
		<string>${process.execPath}</string>
		<string>${path.join(ROOT, 'scripts/edgecheck.mjs')}</string>
		<string>scheduled</string>
	</array>
	<key>WorkingDirectory</key>
	<string>${ROOT}</string>
	<key>StartInterval</key>
	<integer>300</integer>
	<key>KeepAlive</key>
	<true/>
	<key>RunAtLoad</key>
	<true/>
	<key>Nice</key>
	<integer>10</integer>
	<key>StandardOutPath</key>
	<string>${path.join(os.homedir(), 'Library/Logs/justsendit-edgecheck.log')}</string>
	<key>StandardErrorPath</key>
	<string>${path.join(os.homedir(), 'Library/Logs/justsendit-edgecheck.log')}</string>
</dict>
</plist>
`);
  execFileSync(lc, ['bootstrap', 'gui/' + uid, pl]);
  execFileSync(lc, ['kickstart', 'gui/' + uid + '/' + LABEL]);   // launchd can hold back even the first start (scripts/watchdog.sh install)
  console.log('edgecheck on: ' + pl + ' (once an hour, at a random time)');
  process.exit(0);
}

const envPort = (() => { try { return (/^PORT=(\d+)\s*$/m.exec(readFileSync(path.join(ROOT, '.env'), 'utf8')) || [])[1]; } catch { return null; } })();
const SITES = process.env.EDGECHECK_SITES ? JSON.parse(process.env.EDGECHECK_SITES) : [
  { name: 'sendrh.com', edge: 'https://sendrh.com', origin: 'http://127.0.0.1:' + (envPort || 8642), host: 'sendrh.com',
    pages: ['/', '/about', '/messages', '/wall', '/arcade', '/support', '/dex', '/profile', '/communities', '/terms', '/privacy'] },
  { name: 'sendy.gg', edge: 'https://sendy.gg', origin: 'http://127.0.0.1:4800', host: 'sendy.gg',
    pages: ['/', '/world', '/golf', '/racing', '/market', '/about', '/launch'] },
];
const DIR = process.env.EDGECHECK_DIR || path.join(ROOT, 'data');
/* The schedule: one check in each clock hour, at a moment of it picked at random when the check before it ended (so nobody
   watching the clock knows when the next one reads the edge). scripts/stay.sh wakes this every 5 minutes with `scheduled`; a wake
   before the moment exits at once, having fetched nothing. A run by hand (no argument) checks now and leaves the schedule alone. */
const HOUR = 3600e3, NEXT = path.join(DIR, '.edgecheck-next');
const nextMoment = (t, rnd = Math.random()) => (Math.floor(t / HOUR) + 1) * HOUR + Math.floor(rnd * HOUR);
if (process.argv[2] === 'scheduled') {
  let due = 0; try { due = Number(readFileSync(NEXT, 'utf8')) || 0; } catch {}
  if (Date.now() < due) process.exit(0);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(NEXT, String(nextMoment(Date.now())));   // written before the check, so a run that dies is not retried every 5 minutes
}
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, site, fromOrigin) {
  const u = new URL(url);
  const target = fromOrigin ? site.origin + u.pathname + u.search : url;
  const headers = { 'User-Agent': UA, Cookie: 'jsi_age=18', 'Accept-Encoding': 'gzip, br' };
  if (fromOrigin) Object.assign(headers, { Host: site.host, 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '127.0.0.1' });
  const r = await fetch(target, { headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = Buffer.from(await r.arrayBuffer());
  const h = {}; for (const k of HEADERS) h[k] = r.headers.get(k);
  return { status: r.status, hash: sha(body), size: body.length, text: /text\/html|javascript|css/.test(r.headers.get('content-type') || '') ? body.toString('utf8') : '', headers: h };
}

/* the files a page or a script loads, on the same site: script src, stylesheets, module preloads, the import map's files,
   and a module's static and literal dynamic imports */
function refsOf(text, base, site, importMap) {
  // fromHtml: an src or href, where "app.js" is a path; in a module, "three" is a name only the import map can resolve
  const out = new Set(), add = (spec, fromHtml) => {
    if (!spec || /^(data:|blob:|#|mailto:|javascript:)/i.test(spec)) return;
    for (const [k, v] of Object.entries(importMap)) { if (spec === k) spec = v; else if (k.endsWith('/') && spec.startsWith(k)) spec = v + spec.slice(k.length); }
    if (!fromHtml && !/^(\.{0,2}\/|https?:)/.test(spec)) return;   // a bare name the import map does not cover
    let u; try { u = new URL(spec, base); } catch { return; }
    if (u.origin !== new URL(site.edge).origin) return;
    if (!/\.(m?js|css)$/i.test(u.pathname)) return;
    out.add(u.origin + u.pathname + u.search);
  };
  for (const m of text.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) add(m[1], true);
  for (const m of text.matchAll(/<link\b[^>]*\brel=["'](?:stylesheet|modulepreload)["'][^>]*\bhref=["']([^"']+)["']/gi)) add(m[1], true);
  for (const m of text.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["'](?:stylesheet|modulepreload)["']/gi)) add(m[1], true);
  for (const m of text.matchAll(/(?:^|[;\n}\s])(?:import|export)\s[^'"`;]*?\bfrom\s*["']([^"']+)["']/g)) add(m[1]);
  for (const m of text.matchAll(/(?:^|[;\n}\s])import\s*["']([^"']+)["']/g)) add(m[1]);
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) add(m[1]);
  for (const m of text.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)) add(m[1], true);
  return out;
}
function importMapOf(html, base) {
  const m = /<script\b[^>]*type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return {};
  try { const j = JSON.parse(m[1]).imports || {}; const o = {}; for (const [k, v] of Object.entries(j)) o[k] = new URL(v, base).href; return o; } catch { return {}; }
}

async function pool(items, n, fn) { const q = items.slice(); await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }

async function checkSite(site) {
  const t0 = Date.now(), problems = [], seen = new Set();
  let pages = 0, assets = 0, bytes = 0, originDown = false, importMap = {};
  const compare = async (url, isPage) => {
    let o, e;
    try { o = await get(url, site, true); } catch (err) { originDown = true; return null; }
    if (o.status >= 500) { originDown = true; return null; }   // the site's own server is failing: not Cloudflare's doing
    if (isPage && o.status === 404) return null;   // no such page on this site
    try { e = await get(url, site, false); } catch (err) { problems.push({ url, kind: 'unreachable', detail: String(err && err.message || err).slice(0, 120) }); return o; }
    bytes += o.size + e.size;
    const why = (a, b) => a.status !== b.status ? 'status ' + b.status + ' (our server: ' + a.status + ')' : a.hash !== b.hash ? 'different bytes (' + b.size + ' vs our ' + a.size + ')' : null;
    let d = why(o, e);
    if (d) {   // once more, a few seconds on: a deploy in progress settles
      await sleep(3000);
      try { o = await get(url, site, true); e = await get(url, site, false); d = why(o, e); } catch {}
    }
    if (d && !isPage) {   // past Cloudflare's cache: the same file fresh from our server, through Cloudflare
      const sep = url.includes('?') ? '&' : '?';
      try { const b = await get(url + sep + 'edgecheck=' + randomBytes(6).toString('hex'), site, false); if (b.status === o.status && b.hash === o.hash) { problems.push({ url, kind: 'stale', detail: d + '; matches past the cache' }); d = null; } } catch {}
    }
    if (d) problems.push({ url, kind: 'changed', detail: d });
    if (isPage) for (const k of HEADERS) if (o.headers[k] && o.headers[k] !== e.headers[k]) problems.push({ url, kind: 'header', detail: k + (e.headers[k] ? ' changed' : ' dropped') });
    return o;
  };
  const queue = [];
  await pool(site.pages.map((p) => site.edge + p), CONCURRENCY, async (url) => {
    const o = await compare(url, true);
    if (!o) return;
    pages++;
    const im = importMapOf(o.text, url); Object.assign(importMap, im);
    for (const v of Object.values(im)) if (/\.(m?js|css)$/i.test(new URL(v).pathname)) queue.push(v);
    for (const r of refsOf(o.text, url, site, importMap)) queue.push(r);
  });
  while (queue.length && seen.size < MAX_FILES) {
    const batch = [];
    while (queue.length && batch.length < 60) { const u = queue.shift(); if (!seen.has(u)) { seen.add(u); batch.push(u); } }
    await pool(batch, CONCURRENCY, async (url) => {
      const o = await compare(url, false);
      if (!o) return;
      assets++;
      if (/\.m?js$/i.test(new URL(url).pathname) || /\.css$/i.test(new URL(url).pathname)) for (const r of refsOf(o.text, url, site, importMap)) if (!seen.has(r)) queue.push(r);
    });
  }
  const changed = problems.filter((p) => p.kind === 'changed' || p.kind === 'header' || p.kind === 'unreachable');
  return { name: site.name, ok: !changed.length && !originDown && pages > 0, originDown, pages, assets, capped: seen.size >= MAX_FILES, bytes, ms: Date.now() - t0, problems: problems.slice(0, 50) };
}

const started = Date.now();
const sites = [];
for (const s of SITES) { try { sites.push(await checkSite(s)); } catch (e) { sites.push({ name: s.name, ok: false, error: String(e && e.message || e).slice(0, 200), problems: [] }); } }
const state = { at: started, ms: Date.now() - started, ok: sites.every((s) => s.ok), sites };
mkdirSync(DIR, { recursive: true });
const J = path.join(DIR, 'edgecheck.json'), LOG = path.join(DIR, 'edgecheck.log');
let prev = null; try { prev = JSON.parse(readFileSync(J, 'utf8')); } catch {}
writeFileSync(J + '.tmp', JSON.stringify(state)); renameSync(J + '.tmp', J);
for (const s of sites) {
  const before = prev && prev.sites && prev.sites.find((x) => x.name === s.name);
  if (s.problems.length || s.error || s.originDown || (before && !before.ok && s.ok)) {
    appendFileSync(LOG, JSON.stringify({ t: started, site: s.name, ok: s.ok, kind: s.ok && before && !before.ok ? 'recovered' : s.originDown ? 'origin-down' : s.problems.some((p) => p.kind !== 'stale') ? 'changed' : 'stale', problems: s.problems.slice(0, 20), error: s.error || null }) + '\n');
  }
}
try { if (existsSync(LOG) && statSync(LOG).size > 2e6) { const lines = readFileSync(LOG, 'utf8').trim().split('\n'); writeFileSync(LOG, lines.slice(-1000).join('\n') + '\n'); } } catch {}
console.log(new Date(started).toISOString() + ' ' + sites.map((s) => s.name + ': ' + (s.ok ? 'ok' : 'PROBLEM') + ' (' + (s.pages || 0) + ' pages, ' + (s.assets || 0) + ' files, ' + s.problems.length + ' notes)').join(' · '));
process.exit(0);
