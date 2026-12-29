'use strict';
/* The speed watch (owner, 2026-12-11: "audit the speed of the rest of the app and fix anything that can help"). For the admin
   page only (GET /api/admin/perf), and one line each in the log:

   - HOLDS. The server runs its own code on one thread, so while one long piece of work runs, every request waits. Each
     time that thread was held HOLD_MS or longer, the watch keeps when, and for how long (the newest HOLDS_MAX).
   - THE BOOT PROFILE. Restarts are where the long holds are, so for the first BOOT_MS after a start V8's own sampling
     profiler runs, and what it saw is summed up: the call sites that used the most time, and each stretch the thread was
     busy without a break, with the call sites inside it. That names what to fix.
   - AFTER THAT. The same profiler keeps running, a minute at a time. A minute in which the thread was busy for a second
     or more without a break is summed up the same way and its holds are logged with their call sites (the newest
     LATER_MAX are kept); any other minute's profile is thrown away. So a hold hours after a start has a name too.

   Nothing about a visitor or a request is recorded: only times, and the names of this site's own functions and files. */
const path = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const HOLD_MS = 250, HOLDS_MAX = 200, BOOT_MS = 180e3, SAMPLE_US = 5000, RUN_MS = 400, ROLL_MS = 60e3, LATER_RUN_MS = 1000, LATER_MAX = 50;

// where a profile node's time belongs: the nearest frames of the site's own files (a database or zlib call is its caller's time)
function siteOf(node, parent) {
  const out = [];
  for (let n = node; n && out.length < 3; n = parent.get(n.id)) {
    const f = n.callFrame || {}, url = String(f.url || '');
    if (!url.startsWith('file://') || url.includes('/node_modules/')) continue;
    out.push((f.functionName || '(anonymous)') + ' ' + path.basename(url) + ':' + (f.lineNumber + 1));
  }
  return out.length ? out.join(' ← ') : (node.callFrame && node.callFrame.functionName) || '(native)';
}
/* a V8 CPU profile summed up: { ms, busyMs, top: [{ site, ms }], runs: [{ atS, ms, sites: [{ site, ms }] }] } */
function sumProfile(profile, opt) {
  const nodes = profile.nodes || [], samples = profile.samples || [], deltas = profile.timeDeltas || [];
  const byId = new Map(), parent = new Map();
  for (const n of nodes) byId.set(n.id, n);
  for (const n of nodes) for (const c of n.children || []) parent.set(c, n);
  const idle = (n) => ((n && n.callFrame && n.callFrame.functionName) || '') === '(idle)';
  const label = new Map(), top = new Map(), runs = [];
  const siteFor = (id) => { if (!label.has(id)) label.set(id, siteOf(byId.get(id), parent)); return label.get(id); };
  let busyMs = 0, total = 0, run = null;
  const runMin = (opt && opt.runMs) || RUN_MS;
  const end = () => { if (run && run.ms >= runMin) runs.push({ atS: Math.round(run.at / 100) / 10, ms: Math.round(run.ms), sites: [...run.sites.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([site, ms]) => ({ site, ms: Math.round(ms) })) }); run = null; };
  for (let i = 0; i < samples.length; i++) {
    const ms = (deltas[i] || 0) / 1000, n = byId.get(samples[i]); total += ms;
    if (!n || idle(n)) { end(); continue; }
    const site = siteFor(n.id);
    busyMs += ms; top.set(site, (top.get(site) || 0) + ms);
    if (!run) run = { at: total - ms, ms: 0, sites: new Map() };
    run.ms += ms; run.sites.set(site, (run.sites.get(site) || 0) + ms);
  }
  end();
  runs.sort((a, b) => b.ms - a.ms);
  return { ms: Math.round(total), busyMs: Math.round(busyMs), top: [...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([site, ms]) => ({ site, ms: Math.round(ms) })), runs: runs.slice(0, 12) };
}

function createPerfWatch(deps) {
  const now = deps.now, log = deps.log || (() => {}), bootAt = now(), holds = [], later = [];
  let boot = null, bootWhy = deps.profile ? 'still running: the first three minutes after a start are profiled' : 'not run on this server';
  const h = monitorEventLoopDelay({ resolution: 20 }); h.enable();
  const t = setInterval(() => {
    const max = h.max / 1e6; h.reset();
    if (!(max >= HOLD_MS)) return;
    const e = { at: now(), ms: Math.round(max), afterBootS: Math.round((now() - bootAt) / 1000) };
    holds.push(e); if (holds.length > HOLDS_MAX) holds.shift();
    if (e.ms >= 1000) log('[speed] the server was held ' + e.ms + ' ms (' + e.afterBootS + ' s after its start)');
  }, 5000);
  if (t.unref) t.unref();
  if (deps.profile) {
    try {
      const inspector = require('node:inspector'), s = new inspector.Session();
      s.connect();
      // a minute at a time from here on: only a minute that held the thread LATER_RUN_MS or longer is summed up and logged
      const roll = () => s.post('Profiler.start', (e0) => {
        if (e0) return;
        const from = now(), rollT = setTimeout(() => s.post('Profiler.stop', (err, r) => {
          try {
            const sum = !err && r && r.profile ? sumProfile(r.profile, { runMs: LATER_RUN_MS }) : null;
            for (const x of sum ? sum.runs.slice(0, 3) : []) {
              const e = { at: Math.round(from + x.atS * 1000), ms: x.ms, sites: x.sites };
              later.push(e); if (later.length > LATER_MAX) later.shift();
              log('[speed]   held ' + x.ms + ' ms (' + Math.round((e.at - bootAt) / 1000) + ' s after its start): ' + x.sites.map((y) => y.site + ' (' + y.ms + ' ms)').join('; '));
            }
          } catch {}
          roll();
        }), (deps.rollMs || ROLL_MS));
        if (rollT.unref) rollT.unref();
      });
      s.post('Profiler.enable', () => s.post('Profiler.setSamplingInterval', { interval: SAMPLE_US }, () => s.post('Profiler.start', () => {
        const stopT = setTimeout(() => s.post('Profiler.stop', (err, r) => {
          try { if (!err && r && r.profile) boot = sumProfile(r.profile); else bootWhy = 'the profiler gave no profile'; } catch (e) { bootWhy = 'the profile could not be summed up'; }
          if (boot) {
            log('[speed] boot profile: busy ' + boot.busyMs + ' of ' + boot.ms + ' ms');
            for (const r of boot.runs.slice(0, 6)) log('[speed]   held ' + r.ms + ' ms at ' + r.atS + ' s: ' + r.sites.map((x) => x.site + ' (' + x.ms + ' ms)').join('; '));
            for (const x of boot.top.slice(0, 8)) log('[speed]   ' + x.ms + ' ms in ' + x.site);
          }
          roll();
        }), (deps.bootMs || BOOT_MS));
        if (stopT.unref) stopT.unref();
      })));
    } catch (e) { bootWhy = 'the profiler could not be started'; }
  }
  const view = () => ({ bootAt, at: now(), holdMs: HOLD_MS, holds: holds.slice().reverse(), later: later.slice().reverse(), boot, bootWhy: boot ? null : bootWhy });
  return { view, stop: () => { clearInterval(t); try { h.disable(); } catch {} } };
}

module.exports = { createPerfWatch, sumProfile, HOLD_MS, BOOT_MS };
