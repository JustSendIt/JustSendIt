// SendArcade sounds. The engine is adapted from SendRH.com's sfx.js (same
// owner): Web Audio only, no audio files. Soft plucks, FM bells, pops,
// filtered-noise whooshes and thumps in a small generated room, through a
// compressor so stacked wins never clip. Pitched notes sit on C major
// pentatonic so overlapping sounds harmonise. Nothing plays before the
// player's first press. Mute is remembered on this device.
const C = { ctx: null, bus: null, out: null, wet: null, send: null, ir: null, noise: null, live: 0, born: 0 };
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const KEY = "sa:muted";
let muted = (() => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } })();

function roomIR(ctx, sec) {
  const len = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.4) * Math.min(1, i / 90);
  }
  return b;
}
function wire(ctx) {
  C.out = ctx.createGain(); C.out.gain.value = 0.85; C.out.connect(C.bus);
  const room = ctx.createConvolver(); room.buffer = C.ir;
  C.wet = ctx.createGain(); C.wet.gain.value = 0.3; room.connect(C.wet); C.wet.connect(C.bus);
  C.send = ctx.createGain(); C.send.connect(room);
}
function master(ctx) {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 14; comp.ratio.value = 4; comp.attack.value = 0.002; comp.release.value = 0.18;
  const shelf = ctx.createBiquadFilter(); shelf.type = "highshelf"; shelf.frequency.value = 9000; shelf.gain.value = -4;
  comp.connect(shelf); shelf.connect(ctx.destination);
  try { const k = ctx.createConstantSource(); k.offset.value = 0; k.connect(comp); k.start(); } catch {}
  C.bus = comp;
}
function engine() {
  if (C.ctx) { if (C.ctx.state === "suspended") C.ctx.resume().catch(() => {}); return C.ctx; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    const ctx = new AC();
    const nb = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    C.ctx = ctx; C.ir = roomIR(ctx, 1.3); C.noise = nb; C.born = performance.now();
    master(ctx); wire(ctx);
    return ctx;
  } catch { return null; }
}
function voiceOut(o) {
  const ctx = C.ctx, g = ctx.createGain();
  let tail = g;
  if (o.pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, o.pan)); g.connect(p); tail = p; }
  tail.connect(C.out);
  if (o.wet !== 0) { const s = ctx.createGain(); s.gain.value = o.wet == null ? 0.35 : o.wet; tail.connect(s); s.connect(C.send); }
  return g;
}
function env(g, t, peak, a, d) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}
const counted = (n, t, end) => { n.start(t); n.stop(end); C.live++; n.onended = () => { C.live--; }; return n; };
function osc(t, f, end, type = "sine") { const o = C.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); return counted(o, t, end); }
function hiss(t, end) { const s = C.ctx.createBufferSource(); s.buffer = C.noise; s.loop = true; return counted(s, t, end); }

const VOICES = {
  pluck(t, o) {
    const f = o.f || hz(o.n), d = o.d || 0.3, end = t + d + 0.1;
    const g = voiceOut(o); env(g, t, o.g || 0.1, 0.004, d);
    const a = osc(t, f * 1.006, end); a.frequency.exponentialRampToValueAtTime(f, t + 0.03); a.connect(g);
    const b = osc(t, f * 2, end), bg = C.ctx.createGain(); env(bg, t, 0.28, 0.003, d * 0.45); b.connect(bg); bg.connect(g);
  },
  bell(t, o) {
    const f = o.f || hz(o.n), d = o.d || 0.8, end = t + d + 0.1;
    const g = voiceOut(o); env(g, t, o.g || 0.08, 0.003, d);
    const car = osc(t, f, end), mod = osc(t, f * (o.ratio || 3.5), end), depth = C.ctx.createGain();
    depth.gain.setValueAtTime(f * (o.index || 1.6), t); depth.gain.exponentialRampToValueAtTime(f * 0.02, t + d * 0.6);
    mod.connect(depth); depth.connect(car.frequency); car.connect(g);
  },
  pop(t, o) {
    const d = o.d || 0.13, end = t + d + 0.05;
    const g = voiceOut(o); env(g, t, o.g || 0.12, 0.003, d);
    const a = osc(t, o.f0, end); a.frequency.exponentialRampToValueAtTime(o.f1, t + d * 0.6); a.connect(g);
  },
  whoosh(t, o) {
    const d = o.d || 0.3, end = t + d + 0.05, ctx = C.ctx;
    const g = voiceOut(Object.assign({ wet: 0.25 }, o));
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.g || 0.05, t + d * 0.45); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = o.q || 1.1;
    bp.frequency.setValueAtTime(o.f0, t); bp.frequency.exponentialRampToValueAtTime(o.f1, t + d);
    hiss(t, end).connect(bp); bp.connect(g);
  },
  thump(t, o) {
    const d = o.d || 0.25, end = t + d + 0.05, ctx = C.ctx, peak = o.g || 0.15;
    const g = voiceOut(Object.assign({ wet: 0.2 }, o)); env(g, t, peak, 0.004, d);
    const a = osc(t, o.f0, end); a.frequency.exponentialRampToValueAtTime(o.f1, t + d * 0.8); a.connect(g);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 700;
    const ng = ctx.createGain(); env(ng, t, 0.5, 0.002, 0.05);
    hiss(t, t + 0.08).connect(lp); lp.connect(ng); ng.connect(g);
  },
  tick(t, o) {
    const f = o.f || 1400, end = t + 0.08;
    const g = voiceOut(Object.assign({ wet: 0.15 }, o)); env(g, t, o.g || 0.05, 0.002, 0.05);
    const a = osc(t, f, end); a.frequency.exponentialRampToValueAtTime(f * 0.65, t + 0.04); a.connect(g);
  },
  // a rattle of short noise clicks (dice in a cup, a ball on a wheel)
  rattle(t, o) {
    const n = o.count || 6;
    for (let i = 0; i < n; i++) VOICES.tick(t + i * (o.gap || 0.045) * (1 + i * (o.slow || 0)), { f: (o.f || 900) + Math.random() * 600, g: (o.g || 0.04) * (1 - i / (n * 1.4)), pan: Math.random() - 0.5 });
  },
};
const run = (notes, at, each, v, extra) => notes.map((n, i) => Object.assign({ v, n }, extra, { at: at + i * each }));
const sparkle = (at, count, g, base) => [7, 12, 16, 19, 24].slice(0, count).map((st, i) => ({ v: "bell", n: (base || 84) + st, at: at + i * 0.045, g: g * (1 - i * 0.12), d: 0.5, ratio: 2, index: 0.8, pan: (i % 2 ? 0.5 : -0.5) * (0.6 + Math.random() * 0.4), wet: 0.55 }));

// Pentatonic scale steps above C5 (72), for pitched sequences (plinko pegs, keno balls, mines gems)
const PENTA = [0, 2, 4, 7, 9];
export const note = (step) => 72 + PENTA[((step % 5) + 5) % 5] + 12 * Math.floor(step / 5);

const SOUNDS = {
  // ---- UI (from SendRH)
  tap: () => [{ v: "tick", f: 1400, g: 0.05 }],
  select: () => [{ v: "pluck", n: 76, g: 0.075, d: 0.22 }],
  open: () => [{ v: "whoosh", f0: 450, f1: 3200, d: 0.22, g: 0.03 }, { v: "pluck", n: 84, at: 0.08, g: 0.06, d: 0.28 }],
  error: () => [{ v: "pluck", n: 76, g: 0.075, d: 0.16 }, { v: "pluck", n: 69, at: 0.13, g: 0.08, d: 0.32 }, { v: "thump", f0: 220, f1: 150, g: 0.07, d: 0.2 }],
  coin: () => [{ v: "bell", n: 88, g: 0.085, d: 0.22 }, { v: "bell", n: 93, at: 0.08, g: 0.1, d: 0.95 }].concat(sparkle(0.1, 3, 0.03)),
  powerup: () => [{ v: "whoosh", f0: 250, f1: 4000, d: 0.55, g: 0.035 }].concat(run([72, 76, 79, 84, 88, 91, 96], 0, 0.06, "pluck", { g: 0.085, d: 0.32 }), [84, 88, 91].map((n, i) => ({ v: "bell", n, at: 0.46 + i * 0.012, g: 0.065, d: 1.5, pan: (i - 1) * 0.4 })), sparkle(0.5, 5, 0.035)),
  // ---- betting
  bet: () => [{ v: "pop", f0: 300, f1: 900, g: 0.09, d: 0.1 }, { v: "tick", at: 0.04, f: 2200, g: 0.03 }],
  lock: () => [{ v: "pluck", n: 79, g: 0.05, d: 0.18 }, { v: "pluck", n: 84, at: 0.06, g: 0.05, d: 0.2 }],
  lose: () => [{ v: "pluck", n: 72, g: 0.06, d: 0.2 }, { v: "pluck", n: 67, at: 0.1, g: 0.055, d: 0.35 }],
  push: () => [{ v: "pluck", n: 79, g: 0.06, d: 0.3 }],
  win: () => run([79, 84, 88], 0, 0.07, "bell", { g: 0.08, d: 0.7 }).concat(sparkle(0.2, 3, 0.03)),
  bigwin: () => [{ v: "whoosh", f0: 300, f1: 5000, d: 0.5, g: 0.05 }].concat(run([72, 76, 79, 84, 88, 91], 0.05, 0.06, "bell", { g: 0.085, d: 0.9 }), [84, 88, 91, 96].map((n, i) => ({ v: "bell", n, at: 0.45 + i * 0.012, g: 0.06, d: 1.6 })), sparkle(0.5, 5, 0.04)),
  megawin: () => [0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.48].map((at, i) => ({ v: "bell", n: i % 2 ? 93 : 88, at, g: 0.08, d: 0.4, pan: i % 2 ? 0.4 : -0.4 })).concat(SOUNDS.bigwin().map((o) => ({ ...o, at: (o.at || 0) + 0.55 })), sparkle(1.2, 5, 0.045, 96)),
  streak: () => run([84, 88, 91, 96], 0, 0.05, "pluck", { g: 0.07, d: 0.25 }),
  // ---- games
  flip: () => [{ v: "whoosh", f0: 900, f1: 3800, d: 0.35, g: 0.04 }, { v: "tick", at: 0.02, f: 3000, g: 0.04 }],
  diceRoll: () => [{ v: "rattle", count: 9, gap: 0.05, f: 700, g: 0.06, slow: 0.08 }],
  diceLand: () => [{ v: "thump", f0: 260, f1: 120, g: 0.12, d: 0.18 }],
  reelSpin: () => [{ v: "whoosh", f0: 400, f1: 1800, d: 0.5, g: 0.04 }, { v: "rattle", count: 10, gap: 0.04, f: 1200, g: 0.025 }],
  reelStop: () => [{ v: "thump", f0: 180, f1: 90, g: 0.12, d: 0.15 }, { v: "tick", f: 2600, g: 0.04 }],
  lever: () => [{ v: "pop", f0: 900, f1: 220, g: 0.1, d: 0.22 }, { v: "thump", at: 0.12, f0: 140, f1: 70, g: 0.12, d: 0.2 }],
  peg: (step) => [{ v: "pluck", n: note(step), g: 0.045, d: 0.12, wet: 0.2 }],
  slot: () => [{ v: "thump", f0: 200, f1: 100, g: 0.1, d: 0.2 }],
  wheelSpin: () => [{ v: "rattle", count: 16, gap: 0.05, f: 2400, g: 0.03, slow: 0.06 }],
  ball: (step) => [{ v: "pop", f0: hz(note(step)) * 0.5, f1: hz(note(step)), g: 0.08, d: 0.12 }],
  launch: () => [{ v: "thump", f0: 95, f1: 45, g: 0.13, d: 0.45 }, { v: "whoosh", f0: 160, f1: 6200, d: 0.75, g: 0.07 }].concat(run([72, 79, 84, 91], 0.25, 0.07, "pluck", { g: 0.075, d: 0.3 })),
  climb: (step) => [{ v: "pluck", n: note(step), g: 0.04, d: 0.18, wet: 0.4 }],
  cashout: () => [0, 0.07, 0.14, 0.21].map((at, i) => ({ v: "bell", n: i % 2 ? 93 : 88, at, g: 0.075, d: 0.35, pan: i % 2 ? 0.35 : -0.35 })).concat([84, 88, 91, 96].map((n, i) => ({ v: "bell", n, at: 0.3 + i * 0.012, g: 0.055, d: 1.3 })), sparkle(0.32, 4, 0.03)),
  crash: () => [{ v: "thump", f0: 115, f1: 38, g: 0.14, d: 0.8 }, { v: "whoosh", f0: 1800, f1: 300, d: 0.9, g: 0.05 }, { v: "pop", at: 0.02, f0: 760, f1: 190, g: 0.07, d: 0.4 }],
  gem: (step) => [{ v: "bell", n: note(step + 5), g: 0.08, d: 0.6, ratio: 2, index: 1 }].concat(sparkle(0.05, 2, 0.025)),
  boom: () => [{ v: "thump", f0: 130, f1: 35, g: 0.16, d: 0.9 }, { v: "whoosh", f0: 3000, f1: 200, d: 0.8, g: 0.06 }],
  deal: () => [{ v: "whoosh", f0: 2500, f1: 900, d: 0.12, g: 0.035 }, { v: "tick", at: 0.08, f: 1800, g: 0.04 }],
  chip: () => [{ v: "tick", f: 3200, g: 0.05 }, { v: "tick", at: 0.03, f: 2600, g: 0.04 }],
};

/**
 * Let a game add its own sounds. `make(...args)` returns an array of voice
 * events: { v: "pluck"|"bell"|"pop"|"whoosh"|"thump"|"tick"|"rattle", at?: seconds,
 * n?: midi note | f?: Hz, g?: gain (keep <= 0.16), d?: seconds, pan?: -1..1, ...voice params }.
 * Names are global: prefix them with the game key (e.g. "rocket.boost").
 */
export function register(name, make, minGapMs = 0) {
  SOUNDS[name] = make;
  if (minGapMs) GAP[name] = minGapMs;
}

const GAP = { megawin: 900, bigwin: 600, powerup: 600, launch: 500, crash: 300 };
const last = {};
// On sendrh.com the Arcade sits in a frame of the Arcade page: the nav's ⏸ (html.motion-off on that page, app.js) pauses these
// sounds too, as it pauses every sound on the site
const sitePaused = () => { try { return window.parent !== window && window.parent.document.documentElement.classList.contains("motion-off"); } catch { return false; } };
export function play(name, ...args) {
  if (muted || document.hidden || sitePaused()) return;
  const make = SOUNDS[name];
  if (!make) return;
  const now = performance.now();
  if (GAP[name] && last[name] && now - last[name] < GAP[name]) return;
  if (C.live > 120) return;
  const ctx = engine();
  if (!ctx || ctx.state === "closed") return;
  last[name] = now;
  const t0 = ctx.currentTime + Math.max(0.005, (130 - (now - C.born)) / 1000);
  try {
    for (const o of make(...args)) {
      const v = VOICES[o.v];
      if (v) v(t0 + (o.at || 0), o);
    }
  } catch {}
}
export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem(KEY, m ? "1" : "0"); } catch {}
  if (m && C.ctx) C.ctx.suspend().catch(() => {});
  if (!m && C.ctx) C.ctx.resume().catch(() => {});
}
// Build the audio on the first press so it has settled by the click's own sound.
for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, () => { if (!muted) engine(); }, { capture: true, passive: true });
document.addEventListener("visibilitychange", () => { if (C.ctx) document.hidden ? C.ctx.suspend().catch(() => {}) : !muted && C.ctx.resume().catch(() => {}); });
