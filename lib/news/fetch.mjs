// A slow, polite reader of public feeds and pages.
//
// What it does: plain GET requests over https, one at a time per site with a pause between them, under the name its caller
// gives it (on this site always the site's own honest name, HONEST_UA: lib/news.js passes it in).
// What it never does: send a cookie, a login or any personal detail; follow a redirect to a site that is not on the list;
// talk to an address on this computer or a private network; read more than 2 MB; run anything it receives.
// It asks each site's robots.txt before fetching from it, and stays away when the site says so.

import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';

export const AGENT = 'justsendit';                 // the name looked for in robots.txt: the product word of the site's User-Agent
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- addresses that are never talked to

function v4Private(a) {
  const p = a.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [x, y] = p;
  return x === 0 || x === 10 || x === 127 || (x === 100 && y >= 64 && y <= 127) || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31)
    || (x === 192 && y === 168) || (x === 192 && y === 0) || (x === 198 && (y === 18 || y === 19)) || (x === 198 && y === 51 && p[2] === 100)
    || (x === 203 && y === 0 && p[2] === 113) || x >= 224;
}

// True for this computer, private networks, link-local, multicast and reserved ranges, and for anything that is not an address at all.
export function isPrivateAddress(ip) {
  if (typeof ip !== 'string') return true;
  const a = ip.trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
  if (net.isIPv4(a)) return v4Private(a);
  if (!net.isIPv6(a)) return true;
  // Spell the address out as eight groups.
  let head = a, tail = '';
  if (a.includes('::')) [head, tail] = a.split('::');
  const part = (s) => (s ? s.split(':') : []);
  let h = part(head), t = part(tail);
  const last = t.length ? t : h;
  // An IPv4 address written at the end ("::ffff:10.0.0.1") counts as two groups.
  let v4 = null;
  if (last.length && last[last.length - 1].includes('.')) {
    v4 = last.pop();
    const n = v4.split('.').map(Number);
    last.push(((n[0] << 8) | n[1]).toString(16), ((n[2] << 8) | n[3]).toString(16));
  }
  const fill = 8 - h.length - t.length;
  const g = [...h, ...new Array(Math.max(0, a.includes('::') ? fill : 0)).fill('0'), ...t].map((x) => parseInt(x, 16));
  if (g.length !== 8 || g.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return true;
  const inner = (i) => `${g[i] >> 8}.${g[i] & 255}.${g[i + 1] >> 8}.${g[i + 1] & 255}`;
  if (g.slice(0, 7).every((n) => n === 0)) return true;                                  // :: and ::1
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return v4Private(inner(6)); // IPv4 written as IPv6
  if (g.slice(0, 6).every((n) => n === 0)) return true;                                  // the old "IPv4-compatible" form
  if (g[0] === 0x64 && g[1] === 0xff9b) return v4Private(inner(6));                       // NAT64
  if (g[0] === 0x2002) return v4Private(inner(1));                                        // 6to4
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00) return true;
  if (g[0] === 0x2001 && (g[1] === 0xdb8 || g[1] === 0)) return true;                     // documentation range, Teredo
  return false;
}

// Is this address one the reader may fetch? Throws a plain reason when it is not.
export function checkUrl(url, allow) {
  let u;
  try { u = new URL(url); } catch { throw new Error('refused: not an address'); }
  if (u.protocol !== 'https:') throw new Error('refused: only https addresses are read');
  if (u.username || u.password) throw new Error('refused: the address carries a login');
  if (u.port && u.port !== '443') throw new Error('refused: unusual port');
  const host = u.hostname.toLowerCase();
  if (net.isIP(host.replace(/^\[|\]$/g, '')) || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.')) {
    throw new Error('refused: that address is a bare number or a name on this computer or network');
  }
  if (!allow.has(host)) throw new Error(`refused: ${host} is not on the list of sources`);
  return u;
}

// ---------------------------------------------------------------- robots.txt

// Does a robots.txt pattern ("/a/*/b$") match a path? No regular expressions: a pattern built to be slow cannot stall this.
export function robotsMatch(pattern, path) {
  let pat = pattern, whole = false;
  if (pat.endsWith('$')) { pat = pat.slice(0, -1); whole = true; }
  if (!whole) pat += '*';
  let p = 0, s = 0, star = -1, mark = 0;
  while (s < path.length) {
    if (p < pat.length && pat[p] === '*') { star = p++; mark = s; }
    else if (p < pat.length && pat[p] === path[s]) { p++; s++; }
    else if (star >= 0) { p = star + 1; s = ++mark; }
    else return false;
  }
  while (p < pat.length && pat[p] === '*') p++;
  return p === pat.length;
}

// robots.txt as groups of rules: [{ agents, rules: [{ allow, pattern }], delay }].
export function parseRobots(txt) {
  const groups = [];
  let cur = null, naming = false, count = 0;
  for (const raw of String(txt ?? '').slice(0, 500000).split(/\r\n|\n|\r/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const key = line.slice(0, i).trim().toLowerCase(), val = line.slice(i + 1).trim();
    if (key === 'user-agent') {
      if (!cur || !naming) { cur = { agents: [], rules: [], delay: null }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      naming = true;
    } else if (key === 'allow' || key === 'disallow') {
      naming = false;
      if (cur && val && val.length <= 500 && count++ < 5000) cur.rules.push({ allow: key === 'allow', pattern: val[0] === '/' || val[0] === '*' ? val : '/' + val });
    } else if (key === 'crawl-delay') {
      naming = false;
      const n = Number(val);
      if (cur && Number.isFinite(n) && n >= 0) cur.delay = n;
    }
  }
  return groups;
}

// May this reader fetch the path? The rules written for it by name are used if there are any, else the rules for everyone ("*").
// The longest matching rule wins; a tie goes to "allow"; no matching rule means yes. Also gives the pause the site asks for.
export function robotsVerdict(groups, path, agent = AGENT) {
  const mine = groups.filter((g) => g.agents.includes(agent));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  let best = null, delay = null;
  const p = path.slice(0, 2000);
  for (const g of use) {
    if (g.delay !== null) delay = Math.max(delay ?? 0, g.delay);
    for (const r of g.rules) {
      if (!robotsMatch(r.pattern, p)) continue;
      if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow)) best = r;
    }
  }
  return { allowed: best ? best.allow : true, delay, rule: best ? `${best.allow ? 'Allow' : 'Disallow'}: ${best.pattern}` : null };
}

// The body of an answer, unpacked if it came packed, and never more than maxBytes of it (counted both as it arrives and
// after unpacking, so a small packed answer cannot blow up into a huge one). `res` is the answer stream with statusCode and headers.
export function readBody(res, maxBytes = 2_000_000) {
  return new Promise((resolve, reject) => {
    const enc = String(res.headers?.['content-encoding'] || '').toLowerCase();
    // "Nothing new" (304), "no content" (204) and redirects carry no body worth reading, whatever their headers say.
    const bare = res.statusCode === 304 || res.statusCode === 204 || (res.statusCode >= 300 && res.statusCode < 400);
    let stream = res;
    if (bare) { /* read as it is, and thrown away by the caller */ }
    else if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
    else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
    else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
    else if (enc && enc !== 'identity') { reject(new Error('the answer was packed in a way this reader does not open (' + enc.slice(0, 20) + ')')); res.resume?.(); return; }
    const chunks = [];
    let size = 0, wire = 0, over = false;
    const tooBig = () => { over = true; reject(new Error('answer too large')); res.destroy?.(); };
    res.on('data', (c) => { wire += c.length; if (wire > maxBytes && !over) tooBig(); });
    if (stream !== res) stream.on('data', (c) => { size += c.length; if (over) return; if (size > maxBytes) tooBig(); else chunks.push(c); });
    else res.on('data', (c) => { if (!over && wire <= maxBytes) chunks.push(c); });
    // A packed answer with nothing in it is an empty answer, not a fault.
    stream.on('error', (e) => (wire === 0 ? resolve(Buffer.alloc(0)) : reject(new Error('the answer could not be read (' + (e.code || e.message) + ')'))));
    if (stream !== res) res.on('error', (e) => reject(new Error('the answer could not be read (' + (e.code || e.message) + ')')));
    stream.on('end', () => resolve(bare ? Buffer.alloc(0) : Buffer.concat(chunks)));
  });
}

// ---------------------------------------------------------------- one request

// Bytes to text, using the character set the answer names (in its header, or in the first line of an XML file).
export function decodeBody(buf, contentType = '') {
  let label = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1];
  if (!label) label = /^\s*<\?xml[^>]{0,200}encoding\s*=\s*["']([\w.:-]+)["']/i.exec(buf.subarray(0, 300).toString('latin1'))?.[1];
  let dec;
  try { dec = new TextDecoder(label || 'utf-8'); } catch { dec = new TextDecoder('utf-8'); }
  return dec.decode(buf);
}

// One GET over https. The address the name resolves to is checked at the moment of connecting, so a name that
// points at this computer or a private network is refused even if it pointed elsewhere a second ago.
function request(url, headers, { timeoutMs, maxBytes, resolver }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    let done = false, timer = null;
    const finish = (err, value) => { if (done) return; done = true; clearTimeout(timer); if (err) { req.destroy(); reject(err); } else resolve(value); };
    const lookup = (hostname, options, cb) => resolver(hostname, options, (err, address, family) => {
      if (err) return cb(err);
      const list = Array.isArray(address) ? address : [{ address, family }];
      if (!list.length || list.some((a) => isPrivateAddress(a.address))) return cb(new Error('refused: that name points at this computer or a private network'));
      cb(null, address, family);
    });
    // ALPNProtocols: say plainly which protocol is spoken (HTTP/1.1), as ordinary clients do. Some sites turn away connections that leave it out.
    const req = https.request({ host: u.hostname, servername: u.hostname, port: 443, path: u.pathname + u.search, method: 'GET', headers, agent: false, lookup, ALPNProtocols: ['http/1.1'] }, (res) => {
      readBody(res, maxBytes).then((body) => finish(null, { status: res.statusCode, headers: res.headers, body }), finish);
    });
    timer = setTimeout(() => finish(new Error('no answer in time')), timeoutMs);
    req.on('error', (e) => finish(new Error(/^refused:/.test(e.message) ? e.message : `could not reach the site (${e.code || e.message})`)));
    req.end();
  });
}

const header = (h, name) => { const v = h?.[name]; return Array.isArray(v) ? v[0] : (typeof v === 'string' ? v : null); };

// ---------------------------------------------------------------- the reader

// allow: the set of host names that may be talked to. gate: where "when was this site last asked" is kept, so that two
// programs on this computer still leave the pause between them. cache: where robots.txt answers are kept for a day.
export function makeFetcher({ allow, userAgent, agent = AGENT, gapMs = 5000, hostGap = {}, timeoutMs = 20000, maxBytes = 2_000_000, maxHops = 4, transport = request,
  resolver = dns.lookup, pause = sleep, clock = Date.now, gate = null, cache = null } = {}) {
  if (typeof userAgent !== 'string' || !userAgent) throw new Error('the reader needs the name it is to give');
  const lastHit = new Map(), quiet = new Map(), robots = new Map();
  let calls = 0;
  const gateOf = gate ?? { last: (h) => lastHit.get(h) ?? 0, mark: (h, t) => lastHit.set(h, t) };

  async function wait(host) {
    const asked = robots.get(host)?.delay;
    const gap = Math.max(gapMs, hostGap[host] ?? 0, asked ? Math.min(asked * 1000, 60000) : 0);
    for (let i = 0; i < 3; i++) {
      const w = gateOf.last(host) + gap - clock();
      if (w <= 0 || w > 120000) break;           // a time far ahead means a clock that jumped: do not sleep on it
      await pause(w);
    }
    gateOf.mark(host, clock());
  }

  // The raw exchange with redirects followed by hand, each hop checked against the list.
  async function fetchOnce(url, { accept, etag, lastModified, robots: ask = true }) {
    let current = checkUrl(url, allow).href;
    for (let hop = 0; hop <= maxHops; hop++) {
      const u = checkUrl(current, allow), host = u.hostname.toLowerCase();
      const until = quiet.get(host) ?? 0;
      if (clock() < until) throw Object.assign(new Error(`holding off: ${host} asked this reader to slow down`), { busy: true, until });
      if (ask && u.pathname !== '/robots.txt') {
        const v = await allowed(current);
        if (!v.allowed) throw Object.assign(new Error(`refused: the robots.txt of ${host} does not let this reader fetch that address${v.why ? ` (${v.why})` : ''}`), { robots: true });
      }
      await wait(host);
      calls++;
      const headers = { 'user-agent': String(userAgent), accept: accept || '*/*', 'accept-encoding': 'gzip, br', 'accept-language': 'en' };
      if (hop === 0 && etag) headers['if-none-match'] = etag;
      if (hop === 0 && lastModified) headers['if-modified-since'] = lastModified;
      const res = await transport(current, headers, { timeoutMs, maxBytes, resolver });
      const status = res.status;
      if (status === 429 || status === 503) {
        // Asked to slow down: leave the whole site alone for as long as it says (at least five minutes, at most six hours).
        const ra = Number(header(res.headers, 'retry-after'));
        const waitS = Math.min(21600, Math.max(300, Number.isFinite(ra) && ra > 0 ? ra : 300));
        quiet.set(host, clock() + waitS * 1000);
        throw Object.assign(new Error(`the site answered ${status} (busy); leaving it alone for ${Math.round(waitS / 60)} minutes`), { busy: true, status, until: clock() + waitS * 1000 });
      }
      if ([301, 302, 303, 307, 308].includes(status)) {
        const loc = header(res.headers, 'location');
        if (!loc) throw new Error(`the site answered ${status} with nowhere to go`);
        let next;
        try { next = new URL(loc, current); } catch { throw new Error('refused: the redirect is not an address'); }
        next.hash = '';
        checkUrl(next.href, allow);              // throws when the redirect leaves the list, drops https, or names a private place
        current = next.href;
        continue;
      }
      if (status === 304) return { status, notModified: true, url: current, etag: etag ?? null, lastModified: lastModified ?? null, text: '', type: '' };
      if (status < 200 || status > 299) throw Object.assign(new Error(`the site answered ${status}`), { status });
      const type = header(res.headers, 'content-type') || '';
      return { status, notModified: false, url: current, etag: header(res.headers, 'etag'), lastModified: header(res.headers, 'last-modified'), type, text: decodeBody(res.body, type) };
    }
    throw new Error('refused: too many redirects');
  }

  // What the site's robots.txt says about one address. Kept for a day (an hour when it could not be read).
  async function allowed(url) {
    const u = new URL(url), host = u.hostname.toLowerCase(), now = clock();
    let r = robots.get(host);
    if (!r || now >= r.until) {
      const kept = cache?.get(`robots:${host}`);
      if (kept && now < kept.until) r = { ...kept, groups: parseRobots(kept.txt ?? '') };
      else {
        r = { until: now + 86400000, txt: '', state: 'none' };
        try {
          const got = await fetchOnce(`https://${host}/robots.txt`, { accept: 'text/plain, */*;q=0.5', robots: false });
          r.txt = got.text.slice(0, 500000);
          r.state = 'read';
        } catch (e) {
          // No robots.txt (a 4xx answer) means no rules. Anything else (the site is down, busy, or sends us elsewhere)
          // means the rules are unknown, and unknown counts as "no" until it can be read.
          if (e.status >= 400 && e.status < 500 && !e.busy) r.state = 'none';
          else { r.state = 'unknown'; r.until = now + 3600000; r.why = e.message; }
        }
        cache?.set(`robots:${host}`, { until: r.until, txt: r.txt, state: r.state, why: r.why ?? null });
        r.groups = parseRobots(r.txt);
      }
      r.delay = robotsVerdict(r.groups, '/', agent).delay;
      robots.set(host, r);
    }
    if (r.state === 'unknown') return { allowed: false, why: 'its robots.txt could not be read just now' };
    const v = robotsVerdict(r.groups, u.pathname + u.search, agent);
    return { allowed: v.allowed, why: v.rule, delay: v.delay };
  }

  return {
    get calls() { return calls; },
    allowed,
    // Fetch one address. Returns { status, notModified, url, etag, lastModified, type, text }.
    get: (url, opts = {}) => fetchOnce(url, opts),
    quietUntil: (host) => quiet.get(host) ?? 0,
  };
}
