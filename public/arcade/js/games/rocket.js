// SendArcade game: rocket ("Rocket Ride"). Mounted by app.js through the Shell (see ../shell.js).
//
// Every Rocket bet in one batch rides the SAME rocket: the crash point comes
// from the batch's shared round value. The player locks an auto cash-out
// before launch. Everything a reveal shows comes from the settled result: the
// RocketResult event's crashX100 / targetX100 / won (if the event were ever
// missing: the contract's own crash formula on r.rand, and payout > 0).
// While a bet waits for its drand round the rocket counts down and holds on
// the pad with its engines hot; it never leaves the ground before the result
// exists. In flight every round follows the same curve,
// m(t) = e^(0.30 t + 0.034 t^2), so the climb speed gives nothing away; the
// flight simply stops where the chain says it crashed.
import { Shell, surface, ev, h, E } from "./util.js";
import { play, register, note } from "../sfx.js";
import { burst, shake } from "../fx.js";

// ------------------------------------------------------------------ sounds (each one is tied to something on screen)
register("rocket.count", (i = 0) => [ // a countdown number pops and the engines spool up a notch
  { v: "tick", f: 1900, g: 0.05 },
  { v: "pluck", n: [67, 72, 76][i] ?? 72, g: 0.07, d: 0.24, wet: 0.3 },
  { v: "thump", f0: 70 + i * 12, f1: 42, g: 0.05 + i * 0.025, d: 0.32, wet: 0.15 },
]);
register("rocket.rumble", (k = 0.6) => [ // engines strain against the clamps: the rocket shakes, a ring pulses off the pad
  { v: "thump", f0: 66, f1: 36, g: 0.06 + 0.04 * k, d: 0.42, wet: 0.12 },
  { v: "whoosh", f0: 140, f1: 380, d: 0.5, g: 0.018 + 0.014 * k, q: 0.7, wet: 0.1 },
], 200);
register("rocket.beam", () => [ // the drand beacon fires its beam into the rocket
  { v: "pop", f0: 1800, f1: 600, g: 0.06, d: 0.12 },
  { v: "bell", n: 96, g: 0.045, d: 0.5, ratio: 2, index: 0.7, wet: 0.5 },
  { v: "whoosh", f0: 5000, f1: 1200, d: 0.25, g: 0.03 },
]);
register("rocket.liftoff", () => [ // clamps swing open, the rocket leaves the pad
  { v: "thump", f0: 92, f1: 32, g: 0.15, d: 0.8, wet: 0.2 },
  { v: "whoosh", f0: 140, f1: 3800, d: 1.0, g: 0.07 },
  { v: "whoosh", at: 0.06, f0: 260, f1: 900, d: 0.7, g: 0.045, q: 0.6 },
  { v: "pluck", n: 72, at: 0.14, g: 0.05, d: 0.25 },
  { v: "pluck", n: 79, at: 0.22, g: 0.05, d: 0.3 },
], 300);
register("rocket.thrust", (sp = 0) => [ // the flame flares; it roars higher as the rocket speeds up
  { v: "whoosh", f0: 160 + sp * 220, f1: 520 + sp * 900, d: 0.55, g: Math.min(0.045, 0.018 + sp * 0.01), q: 0.7, wet: 0.1 },
]);
register("rocket.mile", (step = 0) => [ // the multiplier passes a gridline and the line flashes
  { v: "pluck", n: note(step), g: 0.06, d: 0.24, wet: 0.35 },
  { v: "tick", at: 0.01, f: 2600, g: 0.022 },
]);
register("rocket.near", (k = 0) => [{ v: "tick", f: 1500 + k * 1300, g: 0.028 + k * 0.022 }]); // the cash-out line pulses as the rocket closes in
register("rocket.cloud", () => [{ v: "whoosh", f0: 2600, f1: 420, d: 0.7, g: 0.055 }]); // punching through the cloud deck
register("rocket.vista", (i = 0) => { // the moon, the planets, the galaxy, warp: each slides into view
  const n = [84, 88, 91, 96][i] ?? 91;
  return [
    { v: "bell", n, g: 0.05, d: 1.1, ratio: 2, index: 0.8, wet: 0.6, pan: -0.3 },
    { v: "bell", n: n + 7, at: 0.09, g: 0.035, d: 1.2, ratio: 2, index: 0.8, wet: 0.6, pan: 0.4 },
  ];
});
register("rocket.chute", () => [ // the escape pod pops its parachute at your cash-out
  { v: "pop", f0: 420, f1: 1300, g: 0.07, d: 0.1 },
  { v: "whoosh", at: 0.05, f0: 1600, f1: 500, d: 0.4, g: 0.03 },
]);
register("rocket.flag", () => [ // same round replay: your flag plants on the curve
  { v: "pop", f0: 500, f1: 1200, g: 0.06, d: 0.09 },
  { v: "bell", n: 88, at: 0.04, g: 0.06, d: 0.5 },
  { v: "bell", n: 93, at: 0.1, g: 0.06, d: 0.7 },
]);
register("rocket.miss", () => [ // same round replay: a miss marker drops on your cash-out line
  { v: "pluck", n: 69, g: 0.055, d: 0.3 },
  { v: "tick", f: 900, g: 0.03 },
]);
register("rocket.crash", (hard = 1) => [ // fireball, shockwave, debris
  { v: "thump", f0: 125, f1: 30, g: 0.16, d: 1.0, wet: 0.25 },
  { v: "whoosh", f0: 2800, f1: 150, d: 1.0, g: 0.06 },
  { v: "pop", at: 0.02, f0: 820, f1: 140, g: 0.07, d: 0.42 },
  { v: "rattle", at: 0.12, count: hard ? 9 : 6, gap: 0.05, f: 520, g: 0.045, slow: 0.12 },
], 250);
register("rocket.scrub", () => [ // engines shut down: launch scrubbed
  { v: "whoosh", f0: 900, f1: 120, d: 0.8, g: 0.045 },
  { v: "pluck", n: 72, g: 0.05, d: 0.2 },
  { v: "pluck", n: 67, at: 0.13, g: 0.05, d: 0.32 },
]);
register("rocket.dock", () => [ // a fresh rocket rises onto the pad and locks in
  { v: "thump", f0: 200, f1: 90, g: 0.06, d: 0.16 },
  { v: "tick", at: 0.02, f: 2400, g: 0.03 },
]);

// ------------------------------------------------------------------ helpers
const RM = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const calm = () => !!(RM && RM.matches);
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * k;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const backOut = (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
const mix = (p, q, k) => [lerp(p[0], q[0], k), lerp(p[1], q[1], k), lerp(p[2], q[2], k)];
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.round(clamp(a, 0, 1) * 1000) / 1000})`;
const rnd = (a, b) => a + Math.random() * (b - a);
const C = {
  lime: [198, 240, 0], gold: [255, 179, 64], dia: [159, 224, 255], mag: [255, 59, 167], vio: [164, 92, 255],
  cyan: [69, 229, 255], red: [255, 93, 93], text: [242, 246, 236],
};
const DISP = `"Luckiest Guy", Impact, system-ui, sans-serif`;
const BODY = `Rubik, system-ui, -apple-system, "Segoe UI", sans-serif`;
const DEBRIS = ["#f2f6ec", "#c4cbb8", "#ff3ba7", "#a45cff", "#c6f000", "#ffb340"];
const STAR_COL = ["#f2f6ec", "#f2f6ec", "#f2f6ec", "#9fe0ff", "#ffd27a", "#ff9ad5"];
const NEB = [[0.22, 0.3, 0.55, C.mag], [0.78, 0.6, 0.6, C.vio], [0.55, 0.12, 0.45, C.cyan]];
const MAXP = 240, MAXPUFF = 90, MAXLINES = 70;

// The one curve every round follows. Its speed never depends on the crash point.
const A1 = 0.3, B1 = 0.034;
const lnAt = (t) => A1 * t + B1 * t * t;
const tOfLn = (L) => (L <= 0 ? 0 : (-A1 + Math.sqrt(A1 * A1 + 4 * B1 * L)) / (2 * B1));
const T100 = tOfLn(Math.log(100));
const MIN_T = 101, MAX_T = 10000; // the contract's cash-out range (x100)
const fmtX = (x100) => { const v = x100 / 100; return (v >= 1e4 ? Math.floor(v).toLocaleString() : v.toFixed(2)) + "×"; };
const gridLabel = (v) => (v >= 1e6 ? v / 1e6 + "M" : v >= 1e3 ? v / 1e3 + "k" : String(v)) + "×";
const MILES = [1.5, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000, 1e4, 1e5, 1e6];
const GRID = [1.1, 1.2, 1.5, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9];
const VISTAS = [
  [Math.log(1.5), "☁️ Through the clouds"],
  [Math.log(3), "🌙 Passing the moon"],
  [Math.log(10), "🪐 Among the planets"],
  [Math.log(25), "🌌 Deep space"],
  [Math.log(100), "✨ Warp speed"],
];
const PRESETS = [1.5, 2, 3, 5, 10, 50];
const LADDER = [1.01, 1.1, 1.2, 1.25, 1.3, 1.4, 1.5, 1.75, 2, 2.5, 3, 4, 5, 7.5, 10, 15, 20, 25, 30, 50, 75, 100];
// multiplier colour ramp: white -> lime -> cyan -> gold -> magenta -> violet
const RAMP = [[0, C.text], [Math.log(1.5), C.lime], [Math.log(3), C.cyan], [Math.log(10), C.gold], [Math.log(25), C.mag], [Math.log(100), C.vio]];
const ramp = (ln) => {
  for (let i = 1; i < RAMP.length; i++) if (ln <= RAMP[i][0]) { const [a, ca] = RAMP[i - 1], [b, cb] = RAMP[i]; return mix(ca, cb, clamp((ln - a) / (b - a), 0, 1)); }
  return C.vio;
};
// sky by camera altitude (ln of the multiplier): synthwave dusk -> night -> space
const SKY = [[0, [26, 12, 48], [78, 22, 80]], [0.55, [12, 9, 32], [30, 14, 58]], [1.3, [4, 4, 13], [10, 8, 26]], [3, [3, 2, 9], [7, 4, 18]]];
const skyAt = (A) => {
  for (let i = 1; i < SKY.length; i++) if (A <= SKY[i][0]) { const [a, t0, b0] = SKY[i - 1], [b, t1, b1] = SKY[i], k = sstep(a, b, A); return [mix(t0, t1, k), mix(b0, b1, k)]; }
  const z = SKY[SKY.length - 1];
  return [z[1], z[2]];
};
/** The contract's crash formula, used only if the RocketResult event were missing. */
const crashFromRand = (rand) => {
  try { const E52 = 1n << 52n, u = BigInt(rand) >> 204n; return Number((100n * E52) / (E52 - u + 1n)); } catch { return NaN; }
};
const toNum = (v) => { if (v == null) return NaN; try { return Number(BigInt(v)); } catch { return Number(v); } };
// haptics only once the page has had a real tap/press (otherwise the browser blocks the call and logs an error)
const buzz = (p) => { try { if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function" && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate(p); } catch {} };
const stepArr = (a, f) => { let j = 0; for (let i = 0; i < a.length; i++) if (f(a[i])) a[j++] = a[i]; a.length = j; };
const rrect = (g, x, y, w, hh, r) => {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, hh, r);
  else { g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
};
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ------------------------------------------------------------------ pre-rendered scenery (rebuilt only on big resizes)
function sprite(w, hh, draw) {
  const c = document.createElement("canvas"), d = Math.min(2, devicePixelRatio || 1);
  c.width = Math.max(1, Math.ceil(w * d));
  c.height = Math.max(1, Math.ceil(hh * d));
  const g = c.getContext("2d");
  g.scale(d, d);
  draw(g, w, hh);
  return { c, w, h: hh };
}
const blit = (g, sp, x, y, k = 1) => g.drawImage(sp.c, x - (sp.w * k) / 2, y - (sp.h * k) / 2, sp.w * k, sp.h * k);

function makeCloud(W, seed) {
  const r = rng(seed), H = W * 0.46, P = [];
  for (let i = 0; i < 11; i++) {
    const t = i / 10, hump = Math.sin(t * Math.PI);
    P.push([W * (0.1 + 0.8 * t + (r() - 0.5) * 0.06), H * (0.66 - hump * 0.26 + (r() - 0.5) * 0.08), H * (0.16 + hump * 0.2 + r() * 0.07)]);
  }
  return sprite(W, H, (g) => {
    for (const [x, y, R] of P) { // magenta-lit underside
      const gr = g.createRadialGradient(x, y + R * 0.3, R * 0.1, x, y + R * 0.3, R);
      gr.addColorStop(0, "rgba(255,59,167,.32)");
      gr.addColorStop(1, "rgba(120,40,140,0)");
      g.fillStyle = gr;
      g.beginPath(); g.arc(x, y + R * 0.3, R, 0, TAU); g.fill();
    }
    for (const [x, y, R] of P) { // lavender tops
      const gr = g.createRadialGradient(x - R * 0.2, y - R * 0.35, R * 0.05, x, y, R * 0.95);
      gr.addColorStop(0, "rgba(246,232,255,.82)");
      gr.addColorStop(0.5, "rgba(206,170,236,.6)");
      gr.addColorStop(1, "rgba(140,100,190,0)");
      g.fillStyle = gr;
      g.beginPath(); g.arc(x, y, R * 0.95, 0, TAU); g.fill();
    }
  });
}

function makeMoon(R) {
  const S = R * 3.2, r = rng(11);
  return sprite(S, S, (g) => {
    const c = S / 2;
    let gr = g.createRadialGradient(c, c, R * 0.8, c, c, R * 1.6);
    gr.addColorStop(0, "rgba(159,224,255,.28)");
    gr.addColorStop(1, "rgba(159,224,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    gr = g.createRadialGradient(c - R * 0.35, c - R * 0.35, R * 0.1, c, c, R);
    gr.addColorStop(0, "#f6faff"); gr.addColorStop(0.55, "#c4d2e2"); gr.addColorStop(1, "#7a8aa3");
    g.fillStyle = gr;
    g.beginPath(); g.arc(c, c, R, 0, TAU); g.fill();
    g.save();
    g.beginPath(); g.arc(c, c, R, 0, TAU); g.clip();
    for (let i = 0; i < 9; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * R * 0.8, cr = R * (0.07 + r() * 0.16), x = c + Math.cos(a) * d, y = c + Math.sin(a) * d;
      g.fillStyle = "rgba(70,86,112,.32)";
      g.beginPath(); g.arc(x, y, cr, 0, TAU); g.fill();
      g.strokeStyle = "rgba(255,255,255,.28)";
      g.lineWidth = Math.max(1, cr * 0.18);
      g.beginPath(); g.arc(x, y, cr, Math.PI * 0.9, Math.PI * 1.7); g.stroke();
    }
    gr = g.createRadialGradient(c + R * 0.6, c + R * 0.55, R * 0.2, c + R * 0.3, c + R * 0.3, R * 1.5);
    gr.addColorStop(0, "rgba(6,6,24,.6)"); gr.addColorStop(1, "rgba(6,6,24,0)");
    g.fillStyle = gr; g.fillRect(c - R, c - R, R * 2, R * 2);
    g.restore();
  });
}

function makeRinged(R) {
  const S = R * 4.2, tilt = -0.38;
  return sprite(S, S, (g) => {
    const c = S / 2;
    const ring = (front) => {
      g.save();
      g.translate(c, c);
      g.rotate(tilt);
      if (front) { g.beginPath(); g.rect(-S, 0, S * 2, S); g.clip(); }
      for (const [rx, lw, col] of [[R * 1.75, R * 0.16, "rgba(255,179,64,.55)"], [R * 1.5, R * 0.1, "rgba(255,59,167,.5)"], [R * 1.95, R * 0.06, "rgba(159,224,255,.35)"]]) {
        g.strokeStyle = col; g.lineWidth = lw;
        g.beginPath(); g.ellipse(0, 0, rx, rx * 0.26, 0, 0, TAU); g.stroke();
      }
      g.restore();
    };
    let gr = g.createRadialGradient(c, c, R * 0.9, c, c, R * 1.7);
    gr.addColorStop(0, "rgba(255,59,167,.22)"); gr.addColorStop(1, "rgba(255,59,167,0)");
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    ring(false);
    gr = g.createRadialGradient(c - R * 0.35, c - R * 0.4, R * 0.1, c, c, R);
    gr.addColorStop(0, "#ffe2a8"); gr.addColorStop(0.45, "#ffb340"); gr.addColorStop(0.8, "#e0458f"); gr.addColorStop(1, "#4a1240");
    g.fillStyle = gr;
    g.beginPath(); g.arc(c, c, R, 0, TAU); g.fill();
    g.save();
    g.beginPath(); g.arc(c, c, R, 0, TAU); g.clip();
    g.translate(c, c); g.rotate(tilt);
    for (let i = -4; i <= 4; i++) { g.fillStyle = i % 2 ? "rgba(255,255,255,.07)" : "rgba(90,20,70,.16)"; g.fillRect(-R, i * R * 0.22, R * 2, R * 0.11); }
    g.restore();
    ring(true);
  });
}

function makeSmall(R) {
  const S = R * 3.2;
  return sprite(S, S, (g) => {
    const c = S / 2;
    let gr = g.createRadialGradient(c, c, R * 0.85, c, c, R * 1.55);
    gr.addColorStop(0, "rgba(69,229,255,.3)"); gr.addColorStop(1, "rgba(69,229,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    gr = g.createRadialGradient(c - R * 0.35, c - R * 0.35, R * 0.1, c, c, R);
    gr.addColorStop(0, "#e6fdff"); gr.addColorStop(0.4, "#45e5ff"); gr.addColorStop(0.8, "#2a7fb0"); gr.addColorStop(1, "#081a33");
    g.fillStyle = gr;
    g.beginPath(); g.arc(c, c, R, 0, TAU); g.fill();
  });
}

function makeGalaxy(G) {
  const r = rng(29);
  return sprite(G, G, (g) => {
    const c = G / 2;
    g.globalCompositeOperation = "lighter";
    const gr = g.createRadialGradient(c, c, 0, c, c, G * 0.5);
    gr.addColorStop(0, "rgba(255,240,210,.9)"); gr.addColorStop(0.08, "rgba(255,179,64,.45)");
    gr.addColorStop(0.3, "rgba(164,92,255,.16)"); gr.addColorStop(1, "rgba(164,92,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, G, G);
    const cols = [[255, 236, 200], [255, 59, 167], [164, 92, 255], [69, 229, 255], [159, 224, 255]];
    for (let i = 0; i < 1500; i++) {
      const arm = i % 3, t = Math.pow(r(), 0.75), spread = (r() - 0.5) * (0.55 - t * 0.25);
      const a = arm * (TAU / 3) + t * 3.4 * Math.PI * 0.62 + spread, d = t * G * 0.46 + (r() - 0.5) * G * 0.02;
      const col = t < 0.18 ? cols[0] : cols[1 + ((r() * 4) | 0)];
      g.fillStyle = rgba(col, (0.25 + r() * 0.6) * (1 - t * 0.6));
      const s = 0.6 + r() * (1.8 - t);
      g.fillRect(c + Math.cos(a) * d, c + Math.sin(a) * d, s, s);
    }
  });
}

function makeCity(W, H) {
  const r = rng(7);
  return sprite(W, H, (g) => {
    let x = -6;
    while (x < W) { // far skyline
      const bw = Math.max(8, W * (0.02 + r() * 0.035)), bh = H * (0.25 + r() * 0.45);
      g.fillStyle = "#1c1030";
      g.fillRect(x, H - bh, bw, bh);
      x += bw + 1;
    }
    x = -10;
    while (x < W + 10) { // near skyline with neon roofs and lit windows
      const bw = Math.max(10, W * (0.025 + r() * 0.045)), bh = H * (0.3 + Math.pow(r(), 1.5) * 0.7);
      g.fillStyle = "#0a0712";
      g.fillRect(x, H - bh, bw, bh);
      g.fillStyle = r() < 0.5 ? "rgba(255,59,167,.6)" : "rgba(69,229,255,.55)";
      g.fillRect(x, H - bh, bw, 1.5);
      if (r() < 0.25) {
        g.fillStyle = "#0a0712"; g.fillRect(x + bw / 2 - 1, H - bh - H * 0.08, 2, H * 0.08);
        g.fillStyle = "rgba(255,93,93,.9)"; g.fillRect(x + bw / 2 - 1.5, H - bh - H * 0.08 - 2, 3, 3);
      }
      const wc = ["rgba(255,179,64,", "rgba(69,229,255,", "rgba(198,240,0,"][(r() * 3) | 0];
      for (let wy = H - bh + 6; wy < H - 4; wy += 7) for (let wx = x + 3; wx < x + bw - 4; wx += 6) {
        if (r() < 0.28) { g.fillStyle = wc + (0.3 + r() * 0.6).toFixed(2) + ")"; g.fillRect(wx, wy, 2.5, 3.5); }
      }
      x += bw + 2 + r() * 6;
    }
  });
}

// ------------------------------------------------------------------ the rocket (drawn nose along +x, then rotated)
function drawRocket(g, x, y, ang, L, thrust, still) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  if (thrust > 0.02) { // flame: gold core fading to magenta, additive
    const fl = L * (0.22 + 0.8 * thrust) * (still ? 1 : 0.86 + 0.28 * Math.random());
    const fw = L * 0.11 * (0.75 + 0.35 * Math.min(1.4, thrust)), nx = -L * 0.5;
    g.globalCompositeOperation = "lighter";
    let gr = g.createRadialGradient(nx - L * 0.05, 0, 0, nx - L * 0.05, 0, L * 0.5 * (0.6 + thrust * 0.6));
    gr.addColorStop(0, "rgba(255,200,120,.45)"); gr.addColorStop(1, "rgba(255,120,60,0)");
    g.fillStyle = gr;
    g.beginPath(); g.arc(nx - L * 0.05, 0, L * 0.5 * (0.6 + thrust * 0.6), 0, TAU); g.fill();
    gr = g.createLinearGradient(nx, 0, nx - fl, 0);
    gr.addColorStop(0, "rgba(255,244,200,.95)"); gr.addColorStop(0.35, "rgba(255,179,64,.8)");
    gr.addColorStop(0.75, "rgba(255,59,167,.35)"); gr.addColorStop(1, "rgba(164,92,255,0)");
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(nx + L * 0.02, -fw);
    g.quadraticCurveTo(nx - fl * 0.55, -fw * 1.25, nx - fl, 0);
    g.quadraticCurveTo(nx - fl * 0.55, fw * 1.25, nx + L * 0.02, fw);
    g.closePath(); g.fill();
    gr = g.createLinearGradient(nx, 0, nx - fl * 0.55, 0);
    gr.addColorStop(0, "rgba(255,255,255,.95)"); gr.addColorStop(0.5, "rgba(230,255,140,.6)"); gr.addColorStop(1, "rgba(198,240,0,0)");
    g.fillStyle = gr;
    g.beginPath(); g.ellipse(nx - fl * 0.2, 0, fl * 0.28, fw * 0.5, 0, 0, TAU); g.fill();
    g.globalCompositeOperation = "source-over";
  }
  // fins
  let gr = g.createLinearGradient(0, -L * 0.3, 0, L * 0.3);
  gr.addColorStop(0, "#c79bff"); gr.addColorStop(0.5, "#a45cff"); gr.addColorStop(1, "#5d24b0");
  g.fillStyle = gr;
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(-L * 0.16, s * L * 0.12);
    g.quadraticCurveTo(-L * 0.36, s * L * 0.16, -L * 0.5, s * L * 0.31);
    g.lineTo(-L * 0.46, s * L * 0.1);
    g.closePath(); g.fill();
  }
  // nozzle
  g.fillStyle = "#3a4032";
  g.beginPath(); g.moveTo(-L * 0.43, -L * 0.075); g.lineTo(-L * 0.53, -L * 0.1); g.lineTo(-L * 0.53, L * 0.1); g.lineTo(-L * 0.43, L * 0.075); g.closePath(); g.fill();
  // body
  g.beginPath();
  g.moveTo(L * 0.5, 0);
  g.bezierCurveTo(L * 0.42, -L * 0.1, L * 0.25, -L * 0.15, L * 0.08, -L * 0.15);
  g.lineTo(-L * 0.44, -L * 0.13);
  g.quadraticCurveTo(-L * 0.48, 0, -L * 0.44, L * 0.13);
  g.lineTo(L * 0.08, L * 0.15);
  g.bezierCurveTo(L * 0.25, L * 0.15, L * 0.42, L * 0.1, L * 0.5, 0);
  g.closePath();
  gr = g.createLinearGradient(0, -L * 0.15, 0, L * 0.15);
  gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.45, "#e3e8dc"); gr.addColorStop(1, "#8d9682");
  g.fillStyle = gr;
  g.fill();
  g.save();
  g.clip();
  gr = g.createLinearGradient(0, -L * 0.15, 0, L * 0.15);
  gr.addColorStop(0, "#ff8fd0"); gr.addColorStop(0.45, "#ff3ba7"); gr.addColorStop(1, "#9a1663");
  g.fillStyle = gr;
  g.fillRect(L * 0.25, -L * 0.2, L * 0.3, L * 0.4); // nose cone
  g.fillStyle = "#c6f000";
  g.fillRect(-L * 0.25, -L * 0.2, L * 0.06, L * 0.4); // lime band
  g.fillStyle = "rgba(0,0,0,.12)";
  g.fillRect(-L * 0.45, L * 0.05, L * 0.95, L * 0.12); // underside shade
  g.restore();
  g.strokeStyle = "rgba(0,0,0,.35)";
  g.lineWidth = 1;
  g.stroke();
  // porthole
  g.fillStyle = "#22261b";
  g.beginPath(); g.arc(L * 0.06, 0, L * 0.07, 0, TAU); g.fill();
  gr = g.createRadialGradient(L * 0.045, -L * 0.02, 0, L * 0.06, 0, L * 0.055);
  gr.addColorStop(0, "#f2fdff"); gr.addColorStop(0.5, "#9fe0ff"); gr.addColorStop(1, "#2a7fb0");
  g.fillStyle = gr;
  g.beginPath(); g.arc(L * 0.06, 0, L * 0.053, 0, TAU); g.fill();
  // centre fin seen edge-on
  g.fillStyle = "#6a2fc0";
  g.fillRect(-L * 0.5, -L * 0.014, L * 0.3, L * 0.028);
  g.restore();
}

// =================================================================== ROCKET RIDE
const rocket = {
  key: "rocket", icon: "🚀", tag: "Up to 100×", blurb: "Rocket Ride. Set your lock-in, ride the curve.", rtp: "99% back · up to 100×",
  mount({ ctl, board, api }) {
    let target = 2;
    const tgtX100 = () => Math.round(target * 100);
    const validTarget = () => Number.isFinite(target) && tgtX100() >= MIN_T && tgtX100() <= MAX_T;

    const root = h(`<div class="g-rocket" data-mode="idle">
        <div class="g-rocket-scene"></div>
        <div class="g-rocket-hud" aria-hidden="true">
          <div class="g-rocket-k"></div>
          <div class="g-rocket-big"></div>
          <div class="g-rocket-sub"></div>
          <div class="g-rocket-cap"></div>
        </div>
        <div class="g-rocket-queue" aria-hidden="true"></div>
        <span class="g-rocket-sr" aria-live="polite"></span>
      </div>`);
    board.append(root);

    const game = {
      key: "rocket", auto: true, concurrent: false,
      // the multiplier the bet actually encodes (rounded to x100 like params()), so Max stake matches the real best case
      maxMult: () => (Number.isFinite(target) ? clamp(tgtX100(), MIN_T, MAX_T) / 100 : 2),
      params: () => {
        // same rounding as the encoding below and the HUD, so what is shown is exactly what is bet
        if (!validTarget()) throw new Error("lock-in must be 1.01× to 100×");
        return E(api, ["uint256"], [Math.round(target * 100)]);
      },
      anticipate: (n, turbo) => anticipate(n, turbo),
      reveal: (r, n, turbo) => reveal(r, n, turbo),
      abort: (n) => abort(n),
    };
    const shell = new Shell({
      ctl, board, api, game, label: "Launch 🚀",
      extra: `<div class="g-rocket-ctl">
          <div class="g-rocket-row"><label for="tgt">Lock-in point</label><b id="grChance"></b></div>
          <div class="g-rocket-in">
            <button type="button" class="g-rocket-step" data-d="-1" aria-label="Lower the lock-in point">−</button>
            <input id="tgt" type="number" min="1.01" max="100" step="0.01" value="2.00" inputmode="decimal" aria-label="Lock-in multiplier">
            <button type="button" class="g-rocket-step" data-d="1" aria-label="Raise the lock-in point">+</button>
          </div>
          <div class="seg g-rocket-pre" id="tq">${PRESETS.map((v) => `<button type="button" data-v="${v}"${v === 2 ? ' class="on"' : ""}>${v}×</button>`).join("")}</div>
          <div class="g-rocket-note">🚀 Every play launches its own rocket. Your lock-in point is set before launch: if the rocket reaches it, it's yours.</div>
        </div>`,
    });

    // ------------------------------------------------------------ state
    const S = {
      phase: "idle", pt: 0, clock: 0, turbo: false, revealing: false,
      cur: null, // cash-out (x100) of the bet being revealed right now (it has already left `pending`)
      pending: new Map(), // bet n -> { tgtX } for bets still waiting on their drand round
      countT: 0, countIdx: -1, countStep: 0.5, countRate: 1,
      rollT: 1, armT: 0, thrust: 0, thrustWant: 0, flare: 0, jolt: 0, lift: 0,
      camA: 0, lnY: Math.log(2.5), xmax: 2.6, tgtView: 2, curveA: 0,
      fl: null, marks: [], round: null, gridFlash: new Map(),
      parts: [], puffs: [], lines: [], debris: [], embers: [], rings: [], chutes: [], fire: null,
      emit: 0, puffEmit: 0, lineEmit: 0, nextRumble: 0, nextThrust: 0, nextNear: 0, nextVent: 1,
      nearPulse: 0, flash: 0, flashX: 0, flashY: 0, redSky: 0, beam: 0, beaconA: 0, gridPhase: 0,
      capUntil: 0, pose: null, P: null, resizedAt: 0, waiters: [],
      stars: Array.from({ length: 150 }, () => ({ x: Math.random(), y: Math.random(), z: Math.pow(Math.random(), 1.6), c: STAR_COL[(Math.random() * STAR_COL.length) | 0] })),
      clouds: Array.from({ length: 9 }, (_, i) => ({
        x: (i + Math.random() * 0.7) / 9, a: i < 2 ? 0.12 + Math.random() * 0.05 : 0.27 + Math.random() * 0.3,
        p: 0.75 + Math.random() * 0.6, v: i % 3, k: 0.6 + Math.random() * 0.6, al: i < 2 ? 0.4 : 0.55 + Math.random() * 0.3,
      })),
    };
    let SP = null, alive = true, raf = 0;

    // ------------------------------------------------------------ HUD
    const $r = (q) => root.querySelector(q);
    const scene = $r(".g-rocket-scene");
    const H = { k: $r(".g-rocket-k"), big: $r(".g-rocket-big"), sub: $r(".g-rocket-sub"), cap: $r(".g-rocket-cap"), q: $r(".g-rocket-queue"), sr: $r(".g-rocket-sr") };
    const txt = (el, t) => { if (el.textContent !== t) el.textContent = t; };
    const mode = (m) => { if (root.dataset.mode !== m) root.dataset.mode = m; };
    const say = (t) => { H.sr.textContent = t; };
    const css = {};
    const setVar = (k, v) => { if (css[k] !== v) { css[k] = v; root.style.setProperty(k, v); } };
    // the big readout shrinks for very long numbers (1,000,000×+) so it never clips on a phone
    const big = (t) => { txt(H.big, t); setVar("--g-rocket-fit", Math.min(1, 8 / Math.max(1, t.length)).toFixed(2)); };
    const color = (c, glow = 0.5) => { setVar("--g-rocket-c", rgba(c, 1)); setVar("--g-rocket-g", rgba(c, glow)); };
    function sub(t, cls = "") {
      txt(H.sub, t);
      const want = "g-rocket-sub" + (cls ? " g-rocket-" + cls : "");
      if (H.sub.className !== want) H.sub.className = want;
    }
    function cap(t, sec = 1.6) {
      txt(H.cap, t);
      H.cap.classList.add("g-rocket-on");
      S.capUntil = S.clock + sec;
    }
    const anim = (frames, ms, easing = "cubic-bezier(.2,2,.4,1)") => { if (!calm() && H.big.animate) H.big.animate(frames, { duration: ms, easing }); };
    const bump = () => anim([{ transform: "scale(1.16)" }, { transform: "scale(1)" }], 260);
    const firstPending = () => S.pending.values().next().value;
    // the cash-out that belongs to the rocket on the pad: the bet being revealed, else the oldest one waiting
    const shownTgt = () => (S.revealing && S.cur) || firstPending()?.tgtX || null;
    const chanceTxt = (x100) => `≈ ${(10000 / x100).toFixed(2)}% chance`;

    function hudIdle() {
      mode("idle");
      setVar("--g-rocket-s", "1");
      txt(H.k, "Lock-in point");
      big(validTarget() ? fmtX(tgtX100()) : "—");
      sub(validTarget() ? `${chanceTxt(tgtX100())} to reach it` : "Pick 1.01× to 100×");
    }
    function hudCount(i) {
      mode("count");
      txt(H.k, "T-minus");
      big(String(i));
      sub("Ignition sequence");
      anim([{ transform: "scale(1.9)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], 360, "cubic-bezier(.2,1.6,.4,1)");
    }
    function hudHold(tgtX) {
      mode("hold");
      color(C.text, 0.3);
      setVar("--g-rocket-s", "1");
      txt(H.k, "Hold · launching");
      big("1.00×");
      sub(tgtX ? `Locked in at ${fmtX(tgtX)}` : "");
    }
    function hudFlight() {
      mode("flight");
      txt(H.k, "Multiplier");
      sub(`Lock-in at ${fmtX(S.fl.tgtX)}`);
    }
    function hudCrash() {
      const fl = S.fl;
      mode("crash");
      setVar("--g-rocket-s", "1");
      S.capUntil = 0;
      H.cap.classList.remove("g-rocket-on");
      txt(H.k, "💥 Crashed at");
      big(fmtX(fl.crashX));
      if (fl.won) sub(`✔ Locked in at ${fmtX(fl.tgtX)}${fl.pay ? " · +" + fl.pay : ""}`, "ok");
      else sub(`Needed ${fmtX(fl.tgtX)}`, "bad");
      say(`Crashed at ${fmtX(fl.crashX)}. ${fl.won ? `You locked in at ${fmtX(fl.tgtX)}.` : `Your lock-in point was ${fmtX(fl.tgtX)}.`}`);
      anim([{ transform: "scale(1.35) rotate(-4deg)" }, { transform: "scale(1)" }], 420, "cubic-bezier(.2,1.8,.4,1)");
    }
    function hudScrub() {
      mode("scrub");
      txt(H.k, "Launch scrubbed");
      big("SCRUB");
      sub("");
    }
    function updQueue() {
      const busy = S.revealing || S.phase === "flight" || S.phase === "crashed";
      const n = S.pending.size - (busy ? 0 : 1);
      txt(H.q, n > 0 ? `next ${"🚀".repeat(Math.min(3, n))} ×${n}` : "");
    }

    // ------------------------------------------------------------ controls
    const $c = (q) => ctl.querySelector(q);
    const tIn = $c("#tgt"), chanceEl = $c("#grChance");
    const preBtns = [...ctl.querySelectorAll("#tq button")], stepBtns = [...ctl.querySelectorAll(".g-rocket-step")];
    function syncCtl() {
      const ok = validTarget(), x = tgtX100();
      tIn.classList.toggle("g-rocket-bad", !ok);
      chanceEl.textContent = ok ? chanceTxt(x) : "1.01× to 100×";
      for (const b of preBtns) b.classList.toggle("on", ok && Math.round(Number(b.dataset.v) * 100) === x);
      if (S.phase === "idle") hudIdle();
    }
    function setTarget(v, typed) {
      target = v;
      if (!typed && Number.isFinite(v)) tIn.value = v.toFixed(2);
      syncCtl();
    }
    const parseIn = () => parseFloat(String(tIn.value).replace(",", "."));
    tIn.addEventListener("input", () => setTarget(parseIn(), true));
    tIn.addEventListener("change", () => { const v = parseIn(); setTarget(Number.isFinite(v) ? clamp(Math.round(v * 100), MIN_T, MAX_T) / 100 : 2); });
    tIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); tIn.blur(); } });
    tIn.addEventListener("focus", () => { try { tIn.select(); } catch {} });
    for (const b of preBtns) b.addEventListener("click", (e) => { setTarget(Number(b.dataset.v)); play("select"); if (e.detail) b.blur(); });
    for (const b of stepBtns) b.addEventListener("click", (e) => {
      const up = b.dataset.d === "1", cur = Number.isFinite(target) ? target : 2;
      const next = up ? LADDER.find((v) => v > cur + 1e-9) ?? 100 : [...LADDER].reverse().find((v) => v < cur - 1e-9) ?? 1.01;
      setTarget(next);
      play("tap");
      if (e.detail) b.blur(); // keep Space = launch after a mouse click
    });

    // ------------------------------------------------------------ layout + chart coordinates
    const s = surface(scene, () => { S.resizedAt = S.clock; });
    s.cv.setAttribute("role", "img");
    s.cv.setAttribute("aria-label", "Rocket Ride flight chart");
    const hudEl = $r(".g-rocket-hud");
    let hudB = 0, hudAt = -1;
    function lay() {
      const w = s.w, hh = s.h, m = Math.min(w, hh);
      if (S.clock - hudAt > 0.5) { hudAt = S.clock; hudB = hudEl.offsetTop + H.sub.offsetTop + H.sub.offsetHeight; }
      const Y0 = hh - clamp(hh * 0.13, 36, 110);
      let Y1 = clamp(hh * 0.12, 46, 120);
      if (hh < 560) Y1 = Math.min(Math.max(Y1, hudB + 4), Y0 - hh * 0.4); // short boards: keep the chart clear of the readout
      // fp / fg: pill and gridline label sizes; the caps let them (and the rocket) keep growing on 1440p / 4K boards
      return { w, h: hh, m, X0: clamp(w * 0.11, 44, 150), X1: w - clamp(w * 0.05, 16, 70), Y0, Y1, L: clamp(m * 0.15, 40, 210), Ug: hh * 1.5, fp: clamp(m * 0.03, 11, 28), fg: clamp(m * 0.026, 10, 22) };
    }
    S.P = lay();
    const xOf = (P, t) => P.X0 + (t / S.xmax) * (P.X1 - P.X0);
    const yOf = (P, ln) => P.Y0 - (ln / S.lnY) * (P.Y0 - P.Y1);
    const groundY = (P) => P.Y0 + S.camA * P.Ug;
    const toView = (x, y) => { const b = scene.getBoundingClientRect(); return [b.left + x, b.top + y]; };

    function rebuild() {
      const P = S.P, m = P.m, cw = clamp(m * 0.62, 150, 620);
      SP = {
        w: P.w, h: P.h,
        clouds: [makeCloud(cw, 3), makeCloud(cw * 0.8, 5), makeCloud(cw * 1.15, 9)],
        moon: makeMoon(clamp(m * 0.1, 22, 120)),
        ringed: makeRinged(clamp(m * 0.075, 18, 90)),
        small: makeSmall(clamp(m * 0.032, 9, 40)),
        galaxy: makeGalaxy(clamp(m * 0.75, 220, 700)),
        city: makeCity(Math.max(200, P.w), clamp(P.h * 0.2, 50, 220)),
      };
    }
    const needSprites = () => {
      const P = S.P;
      if (P.w < 20 || P.h < 20) return false;
      if (!SP) return true;
      return S.clock - S.resizedAt > 0.25 && (Math.abs(Math.log(P.w / SP.w)) > 0.12 || Math.abs(Math.log(P.h / SP.h)) > 0.12);
    };

    // ------------------------------------------------------------ frame-synced waits (released on dispose)
    const waitFor = (pred) => (alive ? new Promise((res) => S.waiters.push({ pred, res })) : Promise.resolve());
    const waitMs = (ms) => { const until = S.clock + ms / 1000; return waitFor(() => S.clock >= until); };

    // ------------------------------------------------------------ bet flow
    function freshRocket() { S.rollT = 0; S.armT = 0; S.thrust = 0; }
    function toHold(tgtX) {
      S.phase = "hold";
      S.pt = 0;
      S.nextRumble = S.clock + 0.35;
      hudHold(tgtX ?? shownTgt());
    }
    function startCount(turbo) {
      if (S.phase === "crashed") freshRocket(); // the wreck clears, a fresh rocket rises onto the pad
      S.phase = "count";
      S.pt = 0;
      S.turbo = !!turbo;
      S.countT = 0;
      S.countIdx = -1;
      S.countStep = turbo ? 0.2 : 0.5;
      S.countRate = 1;
    }
    function anticipate(n, turbo) {
      S.pending.set(n, { tgtX: tgtX100() });
      // a launch is already under way: this ticket waits its turn (shown in the queue badge)
      if (S.revealing || S.phase === "count" || S.phase === "hold" || S.phase === "flight") return;
      startCount(turbo);
    }
    function abort(n) {
      S.pending.delete(n);
      if (!alive || S.revealing) return; // left the game: no stray sounds on whatever page is showing now
      if (S.pending.size) { // the rocket on the pad now belongs to the next bet: show its cash-out
        if (S.phase === "hold") hudHold(shownTgt());
        return;
      }
      if (S.phase === "count" || S.phase === "hold") {
        S.phase = "scrub";
        S.pt = 0;
        play("rocket.scrub");
        hudScrub();
      }
    }
    function parse(r, bet) {
      const d = Array.isArray(r?.details) ? ev(r, "RocketResult") : null;
      let crashX = d ? toNum(d.crashX100) : NaN;
      if (!Number.isFinite(crashX) && r?.rand) crashX = crashFromRand(r.rand);
      let tgtX = d ? toNum(d.targetX100) : NaN;
      if (!Number.isFinite(tgtX)) tgtX = bet?.tgtX ?? NaN;
      let payout = 0n;
      try { payout = BigInt(r?.payout ?? 0); } catch {}
      const won = d && typeof d.won === "boolean" ? d.won : payout > 0n;
      let pay = "";
      try { if (payout > 0n) pay = api.chips(r.payout); } catch {}
      return {
        crashX: Math.max(100, crashX), tgtX, won, pay,
        rand: typeof r?.rand === "string" ? r.rand.toLowerCase() : null,
        unknown: !Number.isFinite(crashX) || !Number.isFinite(tgtX),
      };
    }

    async function reveal(r, n, turbo) {
      const bet = S.pending.get(n);
      S.pending.delete(n);
      if (!alive) return; // the board is gone (bets can settle after you leave): no sounds or sparks elsewhere
      S.revealing = true;
      S.turbo = !!turbo;
      let res = null;
      try {
        res = parse(r, bet);
        S.cur = Number.isFinite(res.tgtX) ? res.tgtX : null;
        if (res.unknown) return await settleOnly(res, turbo);
        // the same round as the rocket on screen: same crash, so plant this bet's marker on that flight
        if (S.phase === "crashed" && S.fl && S.fl.crashed && res.rand && res.rand === S.round && res.crashX === S.fl.crashX) return await replay(res, turbo);
        if (S.phase === "count") { // the result beat the countdown: run it out quickly
          S.countRate = Math.max(1, (S.countStep * 3 - S.countT) / (turbo ? 0.12 : 0.3));
          await waitFor(() => S.phase !== "count");
        }
        if (S.phase !== "hold") {
          if (S.phase === "crashed") freshRocket();
          toHold(res.tgtX);
        }
        hudHold(res.tgtX);
        await waitFor(() => S.rollT >= 1 && S.camA < 0.03);
        if (!alive) return;
        // the drand round is in: the beacon fires, the clamps open
        S.beam = 1;
        play("rocket.beam");
        await waitMs(turbo ? 90 : 280);
        if (!alive) return;
        startFlight(res, turbo);
        await waitFor(() => !S.fl || S.fl.crashed);
        await waitMs(turbo ? 380 : 1050);
      } catch {
        // never reject: a thrown reveal would break the Shell's reveal chain and strand every later bet.
        // Show only what was settled (the payout), unless a flight already started (it lands on the real crash).
        if (alive && S.phase !== "flight" && S.phase !== "crashed") {
          let won = false, pay = "";
          try { won = BigInt(r?.payout ?? 0) > 0n; if (won) pay = api.chips(r.payout); } catch {}
          await settleOnly({ won: res ? res.won : won, pay: res ? res.pay : pay }, turbo).catch(() => {});
        }
      } finally {
        S.revealing = false;
        S.cur = null;
        S.pt = 0;
      }
    }
    async function replay(res, turbo) {
      const state = res.won ? "won" : "lost";
      const ex = S.marks.find((m) => m.x100 === res.tgtX && m.state === state);
      if (ex) { ex.cnt++; ex.born = S.clock; } else S.marks.push({ x100: res.tgtX, state, pay: res.pay, born: S.clock, cnt: 1 });
      S.pt = 0;
      txt(H.k, "Same rocket · same round");
      if (res.won) {
        sub(`✔ Locked in at ${fmtX(res.tgtX)}${res.pay ? " · +" + res.pay : ""}`, "ok");
        play("rocket.flag");
        const P = S.P, ln = Math.log(res.tgtX / 100), fx = xOf(P, tOfLn(ln)), fy = yOf(P, ln);
        ring(fx, fy, C.lime, P.L * 0.1, P.L * 1.4, 0.6, 3);
        const [vx, vy] = toView(fx, fy);
        burst(vx, vy, "spark", 16, 0.5);
      } else {
        sub(`Needed ${fmtX(res.tgtX)}`, "bad");
        play("rocket.miss");
      }
      bump();
      say(`Same round, crashed at ${fmtX(S.fl.crashX)}. ${res.won ? `Locked in at ${fmtX(res.tgtX)}.` : `Your lock-in point was ${fmtX(res.tgtX)}.`}`);
      await waitMs(turbo ? 320 : 820);
    }
    async function settleOnly(res, turbo) { // no crash point in the result: show only what was settled
      // park the pad (a running countdown or hold would overwrite this readout) and stand the engines down
      if (S.phase === "crashed") freshRocket(); // the wreck clears first
      S.phase = "scrub";
      S.pt = 0;
      mode("scrub");
      txt(H.k, "Settled");
      big(res.won ? "WIN" : "MISSED");
      sub(res.won && res.pay ? `+${res.pay}` : "", res.won ? "ok" : "");
      say(res.won ? `Settled: locked in${res.pay ? ", +" + res.pay : ""}.` : "Settled: missed.");
      await waitMs(turbo ? 250 : 700);
      if (!alive || S.phase !== "scrub") return;
      if (S.pending.size) toHold(firstPending()?.tgtX); // more bets waiting: back on the pad
      else { S.phase = "idle"; S.pt = 0; hudIdle(); }
    }

    function startFlight(res, turbo) {
      S.fl = { ...res, turbo: !!turbo, t: 0, age: 0, v: A1, warp: 1, x100: 100, cashed: false, crashed: false, mile: 0, vista: 0, tCrash: tOfLn(Math.log(res.crashX / 100)) };
      S.marks = [{ x100: res.tgtX, state: "pending", pay: res.pay, born: S.clock, cnt: 1 }];
      S.gridFlash.clear();
      S.phase = "flight";
      S.pt = 0;
      S.curveA = 1;
      S.nextThrust = S.clock + 0.3;
      S.nextNear = 0;
      S.jolt = 1;
      S.flare = 1.4;
      S.lift = 1;
      play("rocket.liftoff");
      if (!calm()) for (let i = 0; i < 34; i++) puff(S.P, 1.6);
      hudFlight();
      cap("Liftoff!", 1);
    }

    function stepFlight(dt, P, rm) {
      const fl = S.fl;
      fl.age += dt;
      // playback speeds up once you are safely out, and far past 100× (same curve, shorter wait)
      let want = 1;
      if (fl.cashed) want = fl.turbo ? 1.8 : 2.3;
      if (fl.t > T100) want = Math.max(want, 3 + (fl.t - T100) * 0.7);
      fl.warp += (want - fl.warp) * (1 - Math.exp(-dt * 2.5));
      const rate = (fl.turbo ? 3 : 1) * (rm ? 1.5 : 1) * fl.warp;
      fl.t = Math.min(fl.tCrash, fl.t + dt * rate);
      fl.v = (A1 + 2 * B1 * fl.t) * rate;
      const ln = lnAt(fl.t);
      fl.x100 = fl.t >= fl.tCrash ? fl.crashX : Math.min(fl.crashX, Math.floor(Math.exp(ln) * 100 + 1e-7));
      let hit = -1;
      while (fl.mile < MILES.length && fl.x100 >= Math.round(MILES[fl.mile] * 100)) { S.gridFlash.set(MILES[fl.mile], S.clock); hit = fl.mile++; }
      if (hit >= 0) { play("rocket.mile", Math.min(10, hit + 2)); bump(); }
      let vi = -1; // a fast frame can pass two layers at once: caption and chime only the one now in view
      while (fl.vista < VISTAS.length && ln >= VISTAS[fl.vista][0]) vi = fl.vista++;
      if (vi >= 0) {
        cap(VISTAS[vi][1], 1.8);
        if (vi) play("rocket.vista", vi - 1); else play("rocket.cloud");
      }
      const mk = S.marks[0];
      if (mk && mk.state === "pending") { // closing in on the cash-out line: it pulses faster
        const q = ln / Math.log(fl.tgtX / 100);
        if (q > 0.7 && q < 1 && S.clock >= S.nextNear) {
          const k = clamp((q - 0.7) / 0.3, 0, 1);
          S.nextNear = S.clock + lerp(0.34, 0.1, k) / (fl.turbo ? 1.7 : 1);
          play("rocket.near", k);
          S.nearPulse = 1;
        }
      }
      if (fl.won && !fl.cashed && (fl.x100 >= fl.tgtX || fl.t >= fl.tCrash)) cashOut(P);
      if (S.clock >= S.nextThrust) {
        S.nextThrust = S.clock + (fl.turbo ? 0.34 : 0.52);
        play("rocket.thrust", clamp(fl.v - 0.3, 0, 2.5));
        S.flare = Math.max(S.flare, 0.7);
      }
      S.thrustWant = 0.85 + clamp(fl.v * 0.3, 0, 0.75);
      S.armT = Math.min(1, S.armT + dt * 4);
      if (fl.t >= fl.tCrash && fl.age >= (fl.turbo ? 0.14 : 0.4)) explode(P);
    }

    function cashOut(P) {
      const fl = S.fl, mk = S.marks[0];
      fl.cashed = true;
      if (mk) { mk.state = "won"; mk.born = S.clock; }
      play("cashout");
      play("rocket.chute");
      const pz = pose(P);
      if (!calm()) S.chutes.push({ x: pz.x, y: pz.y, vx: -rnd(25, 55), vy: -rnd(50, 90), age: 0 });
      const ln = Math.log(fl.tgtX / 100), fx = xOf(P, tOfLn(ln)), fy = yOf(P, ln);
      ring(fx, fy, C.lime, P.L * 0.1, P.L * 1.6, 0.7, 3);
      const [vx, vy] = toView(fx, fy);
      burst(vx, vy, "spark", 22, 0.6);
      sub(`✔ Locked in at ${fmtX(fl.tgtX)}${fl.pay ? " · +" + fl.pay : ""}`, "ok");
      say(`Locked in at ${fmtX(fl.tgtX)}.`);
    }

    function explode(P) {
      const fl = S.fl, rm = calm(), pz = pose(P);
      fl.crashed = true;
      fl.x100 = fl.crashX;
      const mk = S.marks[0];
      if (mk && mk.state === "pending") mk.state = fl.won ? "won" : "lost";
      S.phase = "crashed";
      S.pt = 0;
      const cx = pz.x + Math.cos(pz.ang) * P.L * 0.2, cy = pz.y + Math.sin(pz.ang) * P.L * 0.2;
      const hx = Math.cos(pz.ang), hy = Math.sin(pz.ang);
      if (!rm) {
        S.debris.length = 0;
        for (let i = 0; i < 26; i++) {
          const a = Math.random() * TAU, sp = rnd(90, 420), life = rnd(1.1, 2.1);
          S.debris.push({ x: cx, y: cy, vx: Math.cos(a) * sp + hx * 140, vy: Math.sin(a) * sp + hy * 140 - 60, rot: Math.random() * TAU, vr: rnd(-9, 9), s: P.L * rnd(0.04, 0.11), col: DEBRIS[i % DEBRIS.length], life });
        }
        for (let i = 0; i < 46 && S.embers.length < 80; i++) {
          const a = Math.random() * TAU, sp = rnd(120, 620), life = rnd(0.35, 0.95);
          S.embers.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life, max: life, s: rnd(1.2, 3.2) });
        }
        for (let i = 0; i < 14 && S.parts.length < MAXP; i++) {
          const a = Math.random() * TAU, sp = rnd(20, 90), life = rnd(1, 1.8);
          S.parts.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20, life, max: life, r0: P.L * 0.15, r1: P.L * rnd(0.45, 0.8), smoke: 1 });
        }
        ring(cx, cy, C.text, P.L * 0.2, P.m * 0.55, 0.65, 5);
        ring(cx, cy, C.red, P.L * 0.1, P.m * 0.85, 1.0, 3);
      }
      S.fire = { x: cx, y: cy, t: 0, dur: 0.55, R: P.L * 1.3 };
      S.flash = rm ? 0.35 : 1;
      S.flashX = cx;
      S.flashY = cy;
      play("rocket.crash", fl.won ? 0 : 1);
      shake(root, fl.won ? 6 : 14, 520);
      buzz(fl.won ? 30 : fl.turbo ? 70 : [80, 40, 160]);
      const [vx, vy] = toView(cx, cy);
      burst(vx, vy, "spark", fl.won ? 16 : 30, 0.9);
      S.round = fl.rand;
      hudCrash();
    }

    // ------------------------------------------------------------ particle spawners
    function ring(x, y, col, r0, r1, dur, lw) { if (!calm() && S.rings.length < 14) S.rings.push({ x, y, col, r0, r1, dur, lw, t: 0 }); }
    function puff(P, pw = 1) { // pad smoke, kept relative to the ground so it falls away with it
      if (S.puffs.length >= MAXPUFF) return;
      const side = Math.random() < 0.5 ? -1 : 1, life = rnd(1.1, 2.3);
      S.puffs.push({ x: P.X0 + side * rnd(0, 0.25) * P.L, gy: -P.L * rnd(0.02, 0.1), vx: side * rnd(40, 170) * pw, vy: -rnd(4, 26) * pw, life, max: life, r0: P.L * rnd(0.06, 0.12), r1: P.L * rnd(0.3, 0.55) * (0.75 + pw * 0.25) });
    }
    function vent(P) { // a wisp of steam off the idle rocket
      if (S.puffs.length >= MAXPUFF) return;
      const life = rnd(0.8, 1.4), side = Math.random() < 0.5 ? -1 : 1;
      S.puffs.push({ x: P.X0 + side * P.L * 0.16, gy: -P.L * rnd(0.35, 0.7), vx: side * rnd(10, 30), vy: -rnd(8, 20), life, max: life, r0: P.L * 0.03, r1: P.L * 0.22, steam: 1 });
    }
    function spawnLine(P, v, warp) {
      if (warp > 0 && Math.random() < warp * 0.7) { // warp: streaks burst out of the centre
        const a = Math.random() * TAU, r0 = P.m * rnd(0.04, 0.25), sp = rnd(900, 1800) * (0.6 + warp);
        S.lines.push({ x: P.w * 0.55 + Math.cos(a) * r0, y: P.h * 0.45 + Math.sin(a) * r0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, len: rnd(30, 120) * (0.5 + warp), life: rnd(0.4, 0.8), a: rnd(0.15, 0.4), lw: rnd(1, 2.2), radial: 1 });
        return;
      }
      const ang = S.pose ? S.pose.ang : -0.8, sp = rnd(700, 1400) * (0.5 + v);
      S.lines.push({ x: rnd(-0.1, 1.25) * P.w, y: rnd(-0.25, 0.9) * P.h, vx: -Math.cos(ang) * sp, vy: -Math.sin(ang) * sp, len: rnd(25, 100) * (0.4 + v), life: rnd(0.35, 0.7), a: rnd(0.08, 0.26), lw: rnd(0.8, 1.8) });
    }

    /** Where the rocket is now: on the pad, lifting off, or riding the tip of the curve. */
    function pose(P) {
      const rm = calm();
      const rise = (1 - easeOut(S.rollT)) * P.L * 1.25;
      const sh = rm ? 0 : S.phase === "hold" || S.phase === "count" ? 0.5 + S.jolt * 1.6 : S.jolt * 1.2;
      if (S.phase !== "flight" || !S.fl) return { x: P.X0 + (Math.random() - 0.5) * sh, y: groundY(P) - P.L * 0.6 + rise, ang: -Math.PI / 2 };
      const fl = S.fl, lift = fl.turbo ? 0.14 : 0.4;
      const tx = xOf(P, fl.t), ty = yOf(P, lnAt(fl.t));
      const dx = (P.X1 - P.X0) / S.xmax, dy = -((A1 + 2 * B1 * fl.t) / S.lnY) * (P.Y0 - P.Y1);
      const a = clamp(Math.atan2(dy, dx), -1.42, -0.32);
      const cx = tx - Math.cos(a) * P.L * 0.42, cy = ty - Math.sin(a) * P.L * 0.42;
      const k = sstep(0, lift, fl.age), up = easeOut(Math.min(1, fl.age / lift));
      const j = rm ? 0 : S.jolt * 1.5;
      return {
        x: lerp(P.X0, cx, k) + (Math.random() - 0.5) * j,
        y: lerp(P.Y0 - P.L * 0.6 - up * P.L * 0.5, cy, k) + (Math.random() - 0.5) * j,
        ang: lerp(-Math.PI / 2, a, k),
      };
    }

    // ------------------------------------------------------------ simulation
    function update(dt) {
      const P = (S.P = lay()), rm = calm();
      S.pt += dt;
      if (S.phase === "count") {
        S.countT += dt * S.countRate;
        const i = Math.floor(S.countT / S.countStep);
        if (i !== S.countIdx && i < 3) {
          S.countIdx = i;
          play("rocket.count", i);
          hudCount(3 - i);
          S.jolt = Math.max(S.jolt, 0.25 + i * 0.2);
          S.flare = 0.6;
          if (!rm) for (let k = 0; k < 5 + i * 4; k++) puff(P, 0.6 + i * 0.3);
        }
        S.thrustWant = 0.1 + 0.17 * (S.countIdx + 1);
        if (S.countT >= S.countStep * 3) toHold();
      } else if (S.phase === "hold") {
        S.thrustWant = S.rollT < 1 ? 0 : 0.62;
        if (S.rollT >= 1 && S.clock >= S.nextRumble) {
          // a round that is taking unusually long: the rumble settles to a slow, quiet idle instead of droning on
          const late = clamp((S.pt - 10) / 20, 0, 1);
          S.nextRumble = S.clock + (S.turbo ? 0.62 : 0.92) * (1 + late * 1.5);
          if (late < 1) play("rocket.rumble", 0.6 * (1 - late * 0.7));
          S.jolt = Math.max(S.jolt, 0.7);
          S.flare = 0.8;
          ring(P.X0, groundY(P) - P.L * 0.1, C.gold, P.L * 0.3, P.L * 2.4, 0.9, 2);
          if (!rm) for (let k = 0; k < 6; k++) puff(P, 1);
        }
      } else if (S.phase === "flight") stepFlight(dt, P, rm);
      else if (S.phase === "crashed") {
        S.thrustWant = 0;
        if (!S.revealing) {
          if (S.pending.size && S.pt > (S.turbo ? 0.45 : 1.25)) { freshRocket(); toHold(); }
          else if (!S.pending.size && S.pt > 3.6) { freshRocket(); S.phase = "idle"; S.pt = 0; hudIdle(); }
        }
      } else if (S.phase === "scrub") {
        S.thrustWant = 0;
        if (S.pt > 1.5) { S.phase = "idle"; S.pt = 0; hudIdle(); }
      } else S.thrustWant = 0;
      if ((S.phase === "hold" || S.phase === "count") && !S.revealing && !S.pending.size) { S.phase = "idle"; S.pt = 0; hudIdle(); }

      // camera altitude and chart scales
      const fl = S.fl, flying = !!fl && (S.phase === "flight" || S.phase === "crashed");
      if (S.phase === "flight") S.camA = lnAt(fl.t);
      else if (S.phase !== "crashed") S.camA += -S.camA * (1 - Math.exp(-dt * (S.turbo ? 14 : 6)));
      if (S.camA < 1e-4 && S.phase !== "flight") S.camA = 0;
      const nx = shownTgt() || (validTarget() ? tgtX100() : 200);
      S.tgtView =Math.exp(lerp(Math.log(S.tgtView), Math.log(nx / 100), 1 - Math.exp(-dt * 8)));
      let wantY, wantX = 2.6;
      if (flying) {
        wantY = Math.max(Math.log(clamp((fl.tgtX / 100) * 1.18, 1.6, 3)), lnAt(fl.t) / 0.72);
        wantX = Math.max(2.6, fl.t / 0.8);
      } else wantY = Math.log(clamp(S.tgtView * 1.25, 1.6, 125));
      const ks = 1 - Math.exp(-dt * (S.phase === "flight" ? 4 : 6));
      if (S.phase !== "crashed") { S.lnY += (wantY - S.lnY) * ks; S.xmax += (wantX - S.xmax) * ks; }
      if (S.phase === "flight") { S.lnY = Math.max(S.lnY, lnAt(fl.t) / 0.9); S.xmax = Math.max(S.xmax, fl.t / 0.9); }
      S.curveA = flying ? 1 : Math.max(0, S.curveA - dt * 3);
      if (!flying && S.curveA <= 0) S.marks.length = 0;

      // engine + effect envelopes
      S.thrust += (S.thrustWant - S.thrust) * (1 - Math.exp(-dt * 7));
      S.flare = Math.max(0, S.flare - dt * 2.4);
      S.jolt = Math.max(0, S.jolt - dt * 2.2);
      S.lift = Math.max(0, S.lift - dt * 1.6);
      S.flash = Math.max(0, S.flash - dt * (rm ? 0.8 : 2));
      S.beam = Math.max(0, S.beam - dt * (S.turbo ? 6 : 2.6));
      S.nearPulse = Math.max(0, S.nearPulse - dt * 5);
      const red = S.phase === "crashed" ? 0.55 : 0;
      S.redSky += (red - S.redSky) * (1 - Math.exp(-dt * (red ? 6 : 2)));
      const bWant = S.phase === "count" || S.phase === "hold" ? 1 : 0;
      S.beaconA += (bWant - S.beaconA) * (1 - Math.exp(-dt * 5));
      if (S.rollT < 1 && S.camA < 0.1) { // the fresh rocket rises once the camera is back down and the pad is in view
        S.rollT = Math.min(1, S.rollT + dt / (S.turbo ? 0.17 : 0.45));
        if (S.rollT >= 1) play("rocket.dock");
      }
      if (!rm && S.phase !== "flight" && S.phase !== "crashed") S.gridPhase = (S.gridPhase + dt * 0.35) % 1;
      if (S.capUntil && S.clock > S.capUntil) { S.capUntil = 0; H.cap.classList.remove("g-rocket-on"); }
      if (S.fire) { S.fire.t += dt; if (S.fire.t > S.fire.dur) S.fire = null; }

      // particles
      const pz = (S.pose = pose(P));
      const air = S.phase === "flight";
      if (!rm && S.phase !== "crashed" && S.rollT >= 1 && S.thrust > 0.04) {
        const ca = Math.cos(pz.ang), sa = Math.sin(pz.ang), noz = [pz.x - ca * P.L * 0.52, pz.y - sa * P.L * 0.52];
        const drift = air ? fl.v * P.Ug * 0.32 : 0;
        S.emit += dt * (air ? 70 + 120 * Math.min(1.5, S.thrust) : 40 * S.thrust);
        while (S.emit >= 1) {
          S.emit -= 1;
          if (S.parts.length >= MAXP) continue;
          const sp = rnd(120, 240) * (0.5 + S.thrust), j = rnd(-0.22, 0.22), life = air ? rnd(0.35, 0.8) : rnd(0.12, 0.25);
          S.parts.push({ x: noz[0] + rnd(-2, 2), y: noz[1] + rnd(-2, 2), vx: -Math.cos(pz.ang + j) * sp - drift * 0.25, vy: -Math.sin(pz.ang + j) * sp + drift, life, max: life, r0: P.L * rnd(0.035, 0.06), r1: P.L * rnd(0.14, 0.26) });
        }
        if (!air) { // engines lit on the pad: smoke billows out of the flame trench
          S.puffEmit += dt * 15 * S.thrust;
          while (S.puffEmit >= 1) { S.puffEmit -= 1; puff(P, 0.5 + S.thrust); }
        }
      } else S.emit = 0;
      if (!rm && S.phase === "idle" && S.rollT >= 1 && S.clock > S.nextVent) { S.nextVent = S.clock + rnd(1.2, 2.6); vent(P); }
      if (!rm && air) {
        const warp = sstep(4.3, 5, S.camA);
        S.lineEmit += dt * (clamp((fl.v - 0.32) * 55, 0, 60) + warp * 50);
        while (S.lineEmit >= 1) { S.lineEmit -= 1; if (S.lines.length < MAXLINES) spawnLine(P, fl.v, warp); }
      } else S.lineEmit = 0;

      const dragP = Math.pow(0.12, dt), dragS = Math.pow(0.35, dt), dragD = Math.pow(0.6, dt);
      stepArr(S.parts, (p) => { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= dragP; p.vy *= dragP; return p.life > 0; });
      stepArr(S.puffs, (p) => { p.life -= dt; p.x += p.vx * dt; p.gy += p.vy * dt; p.vx *= dragS; return p.life > 0; });
      stepArr(S.lines, (l) => { l.life -= dt; l.x += l.vx * dt; l.y += l.vy * dt; return l.life > 0 && l.x > -300 && l.x < P.w + 300 && l.y > -300 && l.y < P.h + 300; });
      stepArr(S.debris, (d) => { d.life -= dt; d.vy += 420 * dt; d.vx *= dragD; d.vy *= dragD; d.x += d.vx * dt; d.y += d.vy * dt; d.rot += d.vr * dt; return d.life > 0 && d.y < P.h + 60; });
      stepArr(S.embers, (e) => { e.life -= dt; e.vx *= dragP; e.vy = e.vy * dragP + 160 * dt; e.x += e.vx * dt; e.y += e.vy * dt; return e.life > 0; });
      stepArr(S.rings, (r) => { r.t += dt; return r.t < r.dur; });
      stepArr(S.chutes, (c) => { c.age += dt; c.vy = Math.min(c.vy + 90 * dt, 42); c.x += c.vx * dt + Math.sin(c.age * 2.2) * 12 * dt; c.y += c.vy * dt; return c.age < 3.2 && c.y < P.h + 80; });
    }

    function hudTick() {
      updQueue();
      if (S.phase === "flight" && S.fl) {
        const ln = Math.log(S.fl.x100 / 100);
        big(fmtX(S.fl.x100));
        color(ramp(ln), 0.5);
        setVar("--g-rocket-s", (1 + Math.min(0.22, ln * 0.06)).toFixed(2));
      }
    }

    // ------------------------------------------------------------ drawing: world
    function drawSpace(g, P, A, rm) {
      const w = P.w, hh = P.h;
      const neb = sstep(2.3, 3.6, A);
      if (neb > 0.01) for (const [fx, fy, fr, c] of NEB) {
        const x = fx * w, y = fy * hh, R = fr * Math.max(w, hh), gr = g.createRadialGradient(x, y, 0, x, y, R);
        gr.addColorStop(0, rgba(c, 0.2 * neb));
        gr.addColorStop(1, rgba(c, 0));
        g.fillStyle = gr;
        g.fillRect(x - R, y - R, R * 2, R * 2);
      }
      const gal = sstep(2.9, 3.5, A);
      if (gal > 0.01 && SP) {
        const G = SP.galaxy.w;
        g.save();
        g.globalAlpha = gal * 0.85;
        g.translate(w * 0.6, hh * 0.38 + (A - 3.2) * hh * 0.04);
        g.rotate(-0.35);
        g.scale(1, 0.46);
        g.rotate(rm ? 0 : S.clock * 0.04);
        g.drawImage(SP.galaxy.c, -G / 2, -G / 2, G, G);
        g.restore();
      }
      const vis = lerp(0.3, 1, sstep(0.1, 1.2, A)), v = S.phase === "flight" && S.fl ? S.fl.v : 0;
      const streak = rm ? 0 : clamp((v - 0.25) * hh * 0.08, 0, hh * 0.2);
      for (let i = 0; i < S.stars.length; i++) {
        const st = S.stars[i];
        const x = ((((st.x - A * 0.03 * st.z) % 1) + 1) % 1) * w, y = ((((st.y + A * (0.06 + st.z * 0.3)) % 1) + 1) % 1) * hh;
        const sz = 0.6 + st.z * 1.5, sl = streak * st.z;
        g.globalAlpha = vis * (0.3 + st.z * 0.7) * (rm ? 1 : 0.75 + 0.25 * Math.sin(S.clock * (0.8 + st.z * 2.5) + i));
        g.fillStyle = st.c;
        g.fillRect(x, y - sl, sz, sz + sl);
      }
      g.globalAlpha = 1;
      if (!SP) return;
      const vis2 = (sp, x, y) => { if (y > -sp.h && y < hh + sp.h) blit(g, sp, x, y); };
      vis2(SP.moon, w * 0.76 - A * w * 0.015, hh * 0.3 + (A - 1.1) * P.Ug * 0.3);
      vis2(SP.ringed, w * 0.24, hh * 0.38 + (A - 2.3) * P.Ug * 0.27);
      vis2(SP.small, w * 0.86, hh * 0.2 + (A - 2.6) * P.Ug * 0.4);
    }

    function drawClouds(g, P, A) {
      if (!SP) return;
      for (const c of S.clouds) {
        const sp = SP.clouds[c.v], y = P.h * 0.45 + (A - c.a) * P.Ug * c.p;
        if (y < -sp.h || y > P.h + sp.h) continue;
        g.globalAlpha = c.al * (1 - S.redSky * 0.4);
        blit(g, sp, (c.x * 1.3 - 0.15) * P.w - A * P.Ug * 0.16 * c.p, y, c.k);
      }
      g.globalAlpha = 1;
    }

    function drawGround(g, P, bot) {
      const w = P.w, hh = P.h, L = P.L, Gy = groundY(P);
      if (Gy > hh + L * 1.5) return;
      // synthwave sun sinking behind the skyline
      const R = P.m * 0.22, sx = w * 0.7;
      if (Gy - R < hh) {
        let gr = g.createRadialGradient(sx, Gy, R * 0.6, sx, Gy, R * 1.9);
        gr.addColorStop(0, "rgba(255,59,167,.32)");
        gr.addColorStop(1, "rgba(255,59,167,0)");
        g.fillStyle = gr;
        g.fillRect(sx - R * 2, Gy - R * 2, R * 4, R * 2);
        g.save();
        g.beginPath(); g.rect(0, Gy - R - 2, w, R + 2); g.clip();
        gr = g.createLinearGradient(0, Gy - R, 0, Gy);
        gr.addColorStop(0, "#ffd27a"); gr.addColorStop(0.5, "#ffb340"); gr.addColorStop(1, "#ff3ba7");
        g.fillStyle = gr;
        g.beginPath(); g.arc(sx, Gy, R, Math.PI, TAU); g.fill();
        g.fillStyle = rgba(bot, 1);
        for (let i = 0; i < 6; i++) { const yy = Gy - R * (0.06 + i * 0.12), th = R * Math.max(0.01, 0.07 - i * 0.012); g.fillRect(sx - R, yy - th / 2, R * 2, th); }
        g.restore();
      }
      let gr = g.createLinearGradient(0, Gy - hh * 0.35, 0, Gy);
      gr.addColorStop(0, "rgba(255,59,167,0)");
      gr.addColorStop(1, rgba(C.mag, 0.22 * (1 - S.redSky * 0.5)));
      g.fillStyle = gr;
      g.fillRect(0, Gy - hh * 0.35, w, hh * 0.35);
      if (SP) g.drawImage(SP.city.c, 0, Gy - SP.city.h, w, SP.city.h);
      const depth = hh - Gy;
      if (depth > 0) {
        gr = g.createLinearGradient(0, Gy, 0, hh);
        gr.addColorStop(0, "#1a0b26"); gr.addColorStop(1, "#050604");
        g.fillStyle = gr;
        g.fillRect(0, Gy, w, depth + 4);
      }
      if (depth > 3) { // neon grid floor rolling toward you
        g.save();
        g.beginPath(); g.rect(0, Gy, w, depth + 4); g.clip();
        g.strokeStyle = "rgba(198,240,0,.2)";
        g.lineWidth = 1;
        g.beginPath();
        for (let i = 0; i < 8; i++) { const f = (i + S.gridPhase) / 8, y = Gy + depth * f * f; g.moveTo(0, y); g.lineTo(w, y); }
        for (let i = -10; i <= 10; i++) { g.moveTo(w * 0.5 + i * w * 0.03, Gy); g.lineTo(w * 0.5 + i * w * 0.16, Gy + depth * 1.6); }
        g.stroke();
        g.restore();
      }
      g.fillStyle = "rgba(198,240,0,.5)";
      g.fillRect(0, Gy - 0.5, w, 1.5);
      drawPad(g, P, Gy);
    }

    function drawPad(g, P, Gy) {
      const L = P.L, x = P.X0, pw = L * 1.1, ph = L * 0.09;
      // engine light washing the deck
      if (S.thrust > 0.05 && S.phase !== "flight") {
        const gr = g.createRadialGradient(x, Gy, 0, x, Gy, L * 1.4);
        gr.addColorStop(0, rgba(C.gold, 0.4 * Math.min(1, S.thrust + S.flare * 0.3)));
        gr.addColorStop(1, rgba(C.gold, 0));
        g.fillStyle = gr;
        g.fillRect(x - L * 1.4, Gy - L * 1.4, L * 2.8, L * 1.6);
      }
      // gantry tower with a swing arm and a blinking beacon
      const tx = x - L * 0.62, tw = L * 0.16, th = L * 1.25, top = Gy - ph - th;
      g.strokeStyle = "rgba(182,190,172,.55)";
      g.lineWidth = Math.max(1, L * 0.018);
      g.strokeRect(tx - tw / 2, top, tw, th);
      g.beginPath();
      for (let yy = top; yy < Gy - ph - 1; yy += tw) { g.moveTo(tx - tw / 2, yy); g.lineTo(tx + tw / 2, Math.min(Gy - ph, yy + tw)); g.moveTo(tx + tw / 2, yy); g.lineTo(tx - tw / 2, Math.min(Gy - ph, yy + tw)); }
      g.stroke();
      g.save();
      g.translate(tx + tw / 2, top + th * 0.22);
      g.rotate(-S.armT * 1.2);
      g.fillStyle = "rgba(182,190,172,.75)";
      g.fillRect(0, -L * 0.025, L * 0.38, L * 0.05);
      g.restore();
      const on = calm() || Math.sin(S.clock * 4.5) > 0;
      g.fillStyle = on ? "#ff5d5d" : "rgba(255,93,93,.25)";
      g.beginPath(); g.arc(tx, top - 3, Math.max(2, L * 0.03), 0, TAU); g.fill();
      // launch platform with hazard chevrons
      g.fillStyle = "#1b1f15";
      g.fillRect(x - pw / 2, Gy - ph, pw, ph + 2);
      g.save();
      g.beginPath(); g.rect(x - pw / 2, Gy - ph + 3, pw, ph - 4); g.clip();
      g.fillStyle = "rgba(255,179,64,.55)";
      for (let i = -2; i < 14; i++) {
        const cx = x - pw / 2 + i * ph * 1.1;
        g.beginPath(); g.moveTo(cx, Gy); g.lineTo(cx + ph * 0.55, Gy); g.lineTo(cx + ph * 1.1, Gy - ph); g.lineTo(cx + ph * 0.55, Gy - ph); g.closePath(); g.fill();
      }
      g.restore();
      g.fillStyle = "rgba(198,240,0,.85)";
      g.fillRect(x - pw / 2, Gy - ph, pw, 2);
      // hold-down clamps swing open at liftoff
      g.fillStyle = "#ffb340";
      for (const sd of [-1, 1]) {
        g.save();
        g.translate(x + sd * L * 0.2, Gy - ph);
        g.rotate(sd * S.armT * 0.9);
        g.fillRect(-L * 0.03, -L * 0.2, L * 0.06, L * 0.2);
        g.restore();
      }
    }

    function drawLines(g) {
      if (!S.lines.length) return;
      g.save();
      g.globalCompositeOperation = "lighter";
      g.lineCap = "round";
      for (const l of S.lines) {
        const sp = Math.hypot(l.vx, l.vy) || 1;
        g.strokeStyle = rgba(l.radial ? [200, 170, 255] : [210, 240, 255], l.a * Math.min(1, l.life * 4));
        g.lineWidth = l.lw;
        g.beginPath(); g.moveTo(l.x, l.y); g.lineTo(l.x - (l.vx / sp) * l.len, l.y - (l.vy / sp) * l.len); g.stroke();
      }
      g.restore();
    }

    // ------------------------------------------------------------ drawing: the chart overlay
    function pillAt(g, x, y, text, col, fs, align = "left", solid = false) {
      g.font = `${fs}px ${DISP}`;
      const tw = g.measureText(text).width, pw = tw + fs * 1.1, ph = fs * 1.6;
      const px = clamp(align === "center" ? x - pw / 2 : align === "right" ? x - pw : x, 4, S.P.w - pw - 4);
      const py = clamp(y - ph / 2, 2, S.P.h - ph - 2);
      rrect(g, px, py, pw, ph, ph / 2);
      g.fillStyle = solid ? rgba(col, 0.95) : "rgba(5,6,4,.72)";
      g.fill();
      if (!solid) { g.strokeStyle = rgba(col, 0.7); g.lineWidth = 1.2; g.stroke(); }
      g.fillStyle = solid ? "#0b0d07" : rgba(col, 1);
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, px + pw / 2, py + ph / 2 + fs * 0.08);
    }

    function drawGrid(g, P) {
      const fs = P.fg;
      g.font = `600 ${fs}px ${BODY}`;
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillStyle = "rgba(198,240,0,.1)";
      g.fillRect(P.X0, P.Y1, 1, P.Y0 - P.Y1);
      let lastY = Infinity;
      for (const v of GRID) {
        const ln = Math.log(v);
        if (ln > S.lnY * 1.001) break;
        const y = yOf(P, ln);
        if (lastY - y < fs * 2.2 || P.Y0 - y < fs * 1.4) continue;
        lastY = y;
        const t0 = S.gridFlash.get(v), f = t0 != null ? clamp(1 - (S.clock - t0) / 0.6, 0, 1) : 0;
        g.fillStyle = rgba(C.lime, 0.08 + f * 0.45);
        g.fillRect(P.X0, y, P.X1 - P.X0, f > 0 ? 2 : 1);
        g.fillStyle = f > 0 ? rgba(C.text, 0.65 + f * 0.35) : "rgba(182,190,172,.7)";
        g.fillText(gridLabel(v), P.X0 - 7, y);
      }
    }

    function drawCurve(g, P) {
      const fl = S.fl;
      if (!fl || S.curveA <= 0.01) return;
      const N = 64, tEnd = Math.max(1e-4, fl.t), path = new Path2D();
      let tipX = P.X0, tipY = P.Y0;
      for (let i = 0; i <= N; i++) {
        const t = (tEnd * i) / N;
        tipX = xOf(P, t);
        tipY = yOf(P, lnAt(t));
        if (i) path.lineTo(tipX, tipY); else path.moveTo(tipX, tipY);
      }
      const cEnd = fl.crashed ? C.red : ramp(lnAt(tEnd));
      g.save();
      g.globalAlpha = S.curveA;
      const area = new Path2D(path);
      area.lineTo(tipX, P.Y0);
      area.lineTo(P.X0, P.Y0);
      area.closePath();
      const fg = g.createLinearGradient(0, tipY, 0, P.Y0);
      fg.addColorStop(0, rgba(cEnd, 0.22));
      fg.addColorStop(1, rgba(cEnd, 0));
      g.fillStyle = fg;
      g.fill(area);
      const sg = g.createLinearGradient(P.X0, 0, Math.max(P.X0 + 1, tipX), 0);
      for (let i = 0; i <= 4; i++) sg.addColorStop(i / 4, rgba(i === 4 ? cEnd : ramp(lnAt((tEnd * i) / 4)), 1));
      g.lineJoin = "round";
      g.lineCap = "round";
      g.strokeStyle = sg;
      const lw = clamp(P.m * 0.009, 2.5, 6);
      g.globalAlpha = S.curveA * 0.2;
      g.lineWidth = lw * 4;
      g.stroke(path);
      g.globalAlpha = S.curveA;
      g.lineWidth = lw;
      g.stroke(path);
      if (fl.crashed) { // where it blew up
        g.fillStyle = "#ff5d5d";
        g.beginPath(); g.arc(tipX, tipY, lw * 1.4, 0, TAU); g.fill();
        if (!S.fire) pillAt(g, tipX, tipY - P.fp * 1.7, `💥 ${fmtX(fl.crashX)}`, C.red, P.fp, "center");
      }
      g.restore();
    }

    function drawFlag(g, P, x, y, mk) {
      const s = clamp(P.L * 0.38, 14, 40), k = calm() ? 1 : backOut(clamp((S.clock - mk.born) / 0.45, 0, 1)), wv = calm() ? 0 : S.clock * 7;
      g.save();
      g.globalAlpha = S.curveA;
      g.translate(x, y);
      g.scale(k, k);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, s * 0.9);
      gr.addColorStop(0, "rgba(198,240,0,.55)");
      gr.addColorStop(1, "rgba(198,240,0,0)");
      g.fillStyle = gr;
      g.beginPath(); g.arc(0, 0, s * 0.9, 0, TAU); g.fill();
      g.fillStyle = "#c6f000";
      g.beginPath(); g.arc(0, 0, s * 0.12, 0, TAU); g.fill();
      g.fillStyle = "#f2f6ec";
      g.fillRect(-1, -s * 1.5, 2, s * 1.5);
      g.fillStyle = "#c6f000";
      g.beginPath();
      g.moveTo(1, -s * 1.5);
      g.quadraticCurveTo(s * 0.45, -s * 1.5 + Math.sin(wv) * s * 0.08, s * 0.95, -s * 1.3 + Math.sin(wv + 1.2) * s * 0.07);
      g.quadraticCurveTo(s * 0.45, -s * 1.1 + Math.sin(wv + 2.1) * s * 0.08, 1, -s * 1.08);
      g.closePath();
      g.fill();
      g.restore();
      if (k > 0.6) {
        g.save();
        g.globalAlpha = S.curveA;
        const fs = P.fp, t = mk.cnt > 1 ? `${fmtX(mk.x100)} ×${mk.cnt}` : mk.pay ? `+${mk.pay}` : fmtX(mk.x100);
        pillAt(g, x, y - s * 1.5 - fs * 1.1, t, C.lime, fs, "center", true);
        g.restore();
      }
    }

    function drawTargets(g, P) {
      const flying = !!S.fl && (S.phase === "flight" || S.phase === "crashed");
      const fs = P.fp;
      // before launch the line belongs to the rocket on the pad: the bet being revealed, not the next one in the queue
      const nx = shownTgt() || (validTarget() ? tgtX100() : null);
      const list = flying ? S.marks : nx ? [{ x100: nx, state: "idle", view: S.tgtView }] : [];
      const used = [];
      const topY = Math.min(Math.max(P.Y1, hudB + 2), P.Y0 - fs * 3); // ▲ pills sit below the HUD readout
      g.save();
      if (flying) g.globalAlpha = S.curveA;
      for (const mk of list) {
        const ln = Math.log(mk.view ?? mk.x100 / 100), y = yOf(P, ln);
        const col = mk.state === "won" ? C.lime : mk.state === "lost" ? C.red : C.gold;
        let label = mk.state === "won" ? `✔ ${fmtX(mk.x100)}` : mk.state === "lost" ? `✕ needed ${fmtX(mk.x100)}` : `lock-in ${fmtX(mk.x100)}`;
        if (mk.cnt > 1 && mk.state === "lost") label += ` ×${mk.cnt}`;
        if (y < P.Y1 - 2) { // above the visible scale: point at it from the top
          const yy = topY + fs * 0.9 + used.length * fs * 1.8;
          used.push(yy);
          pillAt(g, P.X0 + 6, yy, `▲ ${label}`, col, fs);
          continue;
        }
        const pulse = mk.state === "pending" ? S.nearPulse : 0;
        g.strokeStyle = rgba(col, 0.55 + pulse * 0.45);
        g.lineWidth = 1.5 + pulse * 2.5;
        g.setLineDash(mk.state === "won" ? [] : [8, 7]);
        g.lineDashOffset = calm() ? 0 : -S.clock * 20;
        g.beginPath(); g.moveTo(P.X0, y); g.lineTo(P.X1, y); g.stroke();
        g.setLineDash([]);
        let ly = y - fs * 1.1;
        for (const u of used) if (Math.abs(u - ly) < fs * 1.7) ly = u - fs * 1.8;
        used.push(ly);
        pillAt(g, P.X0 + 6, ly, label, col, fs);
      }
      g.restore();
      if (flying) for (const mk of S.marks) {
        if (mk.state !== "won") continue;
        const ln = Math.log(mk.x100 / 100), tt = tOfLn(ln);
        if (tt <= S.fl.t + 1e-6) drawFlag(g, P, xOf(P, tt), yOf(P, ln), mk);
      }
    }

    // ------------------------------------------------------------ drawing: rocket, smoke, boom, beacon
    function drawExhaust(g) {
      for (const p of S.parts) {
        const f = 1 - p.life / p.max;
        if (!p.smoke && f < 0.3) continue;
        g.fillStyle = p.smoke ? rgba([70, 56, 80], (1 - f) * 0.5) : rgba([160, 140, 185], (1 - f) * 0.32);
        g.beginPath(); g.arc(p.x, p.y, lerp(p.r0, p.r1, f), 0, TAU); g.fill();
      }
      g.globalCompositeOperation = "lighter";
      for (const p of S.parts) {
        const f = 1 - p.life / p.max;
        if (p.smoke || f >= 0.35) continue;
        const k = f / 0.35;
        g.fillStyle = rgba(mix([255, 236, 170], [255, 90, 60], k), (1 - k) * 0.7);
        g.beginPath(); g.arc(p.x, p.y, lerp(p.r0, p.r1 * 0.6, k), 0, TAU); g.fill();
      }
      g.globalCompositeOperation = "source-over";
    }

    function drawShip(g, P) {
      if (S.phase === "crashed" || !S.pose) return;
      const pz = S.pose, L = P.L, Gy = groundY(P);
      if (S.lift > 0.01) { // liftoff blast on the pad
        const R = L * (1 + 2 * (1 - S.lift)), gr = g.createRadialGradient(P.X0, Gy, 0, P.X0, Gy, R);
        gr.addColorStop(0, rgba([255, 240, 210], 0.6 * S.lift));
        gr.addColorStop(1, rgba(C.gold, 0));
        g.globalCompositeOperation = "lighter";
        g.fillStyle = gr;
        g.beginPath(); g.arc(P.X0, Gy, R, 0, TAU); g.fill();
        g.globalCompositeOperation = "source-over";
      }
      if (S.phase === "flight" && S.fl) { // halo in the multiplier's colour
        const c = ramp(lnAt(S.fl.t)), gr = g.createRadialGradient(pz.x, pz.y, 0, pz.x, pz.y, L * 0.95);
        gr.addColorStop(0, rgba(c, 0.28));
        gr.addColorStop(1, rgba(c, 0));
        g.fillStyle = gr;
        g.beginPath(); g.arc(pz.x, pz.y, L * 0.95, 0, TAU); g.fill();
      }
      const clip = S.rollT < 1;
      if (clip) { g.save(); g.beginPath(); g.rect(-50, -50, P.w + 100, Gy - L * 0.09 + 50); g.clip(); }
      drawRocket(g, pz.x, pz.y, pz.ang, L, S.rollT < 1 ? 0 : S.thrust + S.flare * 0.35, calm());
      if (clip) g.restore();
    }

    function drawPuffs(g, P) {
      const Gy = groundY(P);
      for (const p of S.puffs) {
        const f = 1 - p.life / p.max, a = (p.steam ? 0.32 : 0.17) * (1 - f) * Math.min(1, f * 6);
        g.fillStyle = rgba([214, 204, 232], a);
        g.beginPath(); g.arc(p.x, Gy + p.gy, lerp(p.r0, p.r1, easeOut(f)), 0, TAU); g.fill();
      }
    }

    function drawChutes(g, P) {
      for (const c of S.chutes) {
        const s = P.L * 0.32, open = easeOut(clamp(c.age / 0.35, 0, 1));
        g.save();
        g.globalAlpha = clamp((3.2 - c.age) / 0.5, 0, 1);
        g.translate(c.x, c.y);
        g.rotate(Math.sin(c.age * 2.4) * 0.18);
        g.strokeStyle = "rgba(242,246,236,.7)";
        g.lineWidth = 1;
        g.beginPath();
        for (const fx of [-0.85, 0, 0.85]) { g.moveTo(0, 0); g.lineTo(fx * s * open, -s * 1.15); }
        g.stroke();
        g.beginPath();
        g.ellipse(0, -s * 1.15, Math.max(0.1, s * open), Math.max(0.1, s * 0.62 * open), 0, Math.PI, TAU);
        g.closePath();
        g.fillStyle = "#c6f000";
        g.fill();
        g.save();
        g.clip();
        g.fillStyle = "#ffb340";
        g.fillRect(-s * 0.25 * open, -s * 2, s * 0.5 * open, s * 1.2);
        g.restore();
        g.fillStyle = "#f2f6ec";
        g.beginPath(); g.arc(0, s * 0.12, s * 0.24, 0, TAU); g.fill();
        g.fillStyle = "#9fe0ff";
        g.beginPath(); g.arc(0, s * 0.1, s * 0.11, 0, TAU); g.fill();
        g.restore();
      }
    }

    function drawBoom(g) {
      const f = S.fire;
      if (f) {
        const k = f.t / f.dur, R = f.R * (0.3 + easeOut(k) * 0.9), gr = g.createRadialGradient(f.x, f.y, 0, f.x, f.y, R);
        gr.addColorStop(0, rgba([255, 250, 230], 0.95 * (1 - k)));
        gr.addColorStop(0.35, rgba(C.gold, 0.8 * (1 - k)));
        gr.addColorStop(0.7, rgba([255, 59, 90], 0.5 * (1 - k)));
        gr.addColorStop(1, "rgba(120,0,40,0)");
        g.globalCompositeOperation = "lighter";
        g.fillStyle = gr;
        g.beginPath(); g.arc(f.x, f.y, R, 0, TAU); g.fill();
        g.globalCompositeOperation = "source-over";
      }
      for (const r of S.rings) {
        const k = r.t / r.dur;
        g.strokeStyle = rgba(r.col, (1 - k) * 0.85);
        g.lineWidth = Math.max(0.5, r.lw * (1 - k));
        g.beginPath(); g.arc(r.x, r.y, lerp(r.r0, r.r1, easeOut(k)), 0, TAU); g.stroke();
      }
      for (const d of S.debris) {
        g.save();
        g.translate(d.x, d.y);
        g.rotate(d.rot);
        g.globalAlpha = Math.min(1, d.life / 0.4);
        g.fillStyle = d.col;
        g.beginPath(); g.moveTo(-d.s, -d.s * 0.5); g.lineTo(d.s, -d.s * 0.2); g.lineTo(d.s * 0.3, d.s * 0.6); g.closePath(); g.fill();
        g.restore();
      }
      if (S.embers.length) {
        g.globalCompositeOperation = "lighter";
        for (const e of S.embers) {
          const k = 1 - e.life / e.max;
          g.fillStyle = rgba(mix([255, 230, 150], [255, 70, 50], k), 1 - k);
          g.beginPath(); g.arc(e.x, e.y, e.s * (1 - k * 0.5), 0, TAU); g.fill();
        }
        g.globalCompositeOperation = "source-over";
      }
    }

    function drawBeacon(g, P, rm) {
      const a = S.beaconA;
      if (a < 0.02 && S.beam < 0.02) return;
      const L = P.L, bx = P.X1 - L * 0.35, by = P.Y1 + L * 0.35, fs = clamp(P.m * 0.026, 10, 18);
      if (!rm) for (let i = 0; i < 2; i++) {
        const f = (S.clock * 0.9 + i * 0.5) % 1;
        g.strokeStyle = rgba(C.dia, (1 - f) * 0.5 * a);
        g.lineWidth = 1.5;
        g.beginPath(); g.arc(bx, by, L * (0.1 + f * 0.5), 0, TAU); g.stroke();
      }
      g.save();
      g.globalAlpha = Math.max(a, S.beam);
      g.translate(bx, by);
      g.rotate(rm ? 0 : Math.sin(S.clock) * 0.15);
      g.fillStyle = "#2a7fb0";
      g.fillRect(-L * 0.26, -L * 0.035, L * 0.15, L * 0.07);
      g.fillRect(L * 0.11, -L * 0.035, L * 0.15, L * 0.07);
      g.fillStyle = "#9fe0ff";
      g.beginPath(); g.moveTo(0, -L * 0.08); g.lineTo(L * 0.07, 0); g.lineTo(0, L * 0.08); g.lineTo(-L * 0.07, 0); g.closePath(); g.fill();
      g.restore();
      g.fillStyle = rgba(C.dia, 0.8 * a);
      g.font = `700 ${fs}px ${BODY}`;
      g.textAlign = "center";
      g.textBaseline = "top";
      g.fillText("random", bx, by + L * 0.14);
      if (S.beam > 0.02 && S.pose) { // the randomness arrives: a beam into the rocket's nose
        const nx = S.pose.x + Math.cos(S.pose.ang) * L * 0.5, ny = S.pose.y + Math.sin(S.pose.ang) * L * 0.5, pts = [];
        for (let i = 0; i <= 7; i++) {
          const f = i / 7, j = rm || i === 0 || i === 7 ? 0 : L * 0.12;
          pts.push([lerp(bx, nx, f) + rnd(-j, j), lerp(by, ny, f) + rnd(-j, j)]);
        }
        g.save();
        g.globalCompositeOperation = "lighter";
        g.lineJoin = "round";
        for (const [lw, c, al] of [[8, C.lime, 0.3], [2.5, C.text, 0.9]]) {
          g.strokeStyle = rgba(c, al * S.beam);
          g.lineWidth = lw;
          g.beginPath();
          pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
          g.stroke();
        }
        g.restore();
      }
    }

    function render() {
      const P = S.P, g = s.g, A = S.camA, rm = calm();
      if (P.w < 8 || P.h < 8) return;
      g.save();
      try { // a drawing error must not leave a save() on the stack (it would pile up every frame)
        const jit = rm ? 0 : S.jolt * Math.min(5, P.m * 0.01) * (S.phase === "flight" ? 0.6 : 1);
        if (jit > 0.05) g.translate((Math.random() - 0.5) * jit, (Math.random() - 0.5) * jit);
        const [top, bot] = skyAt(A), t2 = mix(top, [24, 4, 8], S.redSky * 0.6), b2 = mix(bot, [70, 8, 14], S.redSky);
        const sky = g.createLinearGradient(0, 0, 0, P.h);
        sky.addColorStop(0, rgba(t2, 1));
        sky.addColorStop(1, rgba(b2, 1));
        g.fillStyle = sky;
        g.fillRect(-10, -10, P.w + 20, P.h + 20);
        drawSpace(g, P, A, rm);
        drawClouds(g, P, A);
        drawGround(g, P, b2);
        drawLines(g);
        drawGrid(g, P);
        drawCurve(g, P);
        drawTargets(g, P);
        drawExhaust(g);
        drawShip(g, P);
        drawPuffs(g, P);
        drawChutes(g, P);
        drawBoom(g);
        drawBeacon(g, P, rm);
      } finally {
        g.restore();
      }
      if (S.flash > 0.01) { // crash flash, centred on the blast
        const R = Math.max(P.w, P.h), gr = g.createRadialGradient(S.flashX, S.flashY, 0, S.flashX, S.flashY, R);
        gr.addColorStop(0, rgba([255, 220, 200], 0.5 * S.flash));
        gr.addColorStop(0.25, rgba(C.red, 0.35 * S.flash));
        gr.addColorStop(1, rgba([120, 0, 20], 0.3 * S.flash));
        g.fillStyle = gr;
        g.fillRect(0, 0, P.w, P.h);
      }
    }

    // ------------------------------------------------------------ frame loop + lifecycle
    let last = performance.now();
    const mo = new MutationObserver(() => root.classList.toggle("g-rocket-dim", !!board.querySelector(".banner")));
    mo.observe(board, { childList: true });
    function cleanup() {
      if (!alive) return;
      alive = false;
      cancelAnimationFrame(raf);
      s.dispose();
      mo.disconnect();
      for (const w of S.waiters.splice(0)) w.res();
      S.parts.length = S.puffs.length = S.lines.length = S.debris.length = S.embers.length = 0;
    }
    function frame(now) {
      if (!alive) return;
      if (!root.isConnected) return cleanup();
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); // keeps real-time pacing down to 10 fps
      last = now;
      S.clock += dt;
      // one bad frame must never stop the loop: every pending reveal (and so the Shell's whole bet queue) waits on it
      try {
        update(dt);
        if (needSprites()) rebuild();
        render();
        hudTick();
      } catch {}
      if (S.waiters.length) {
        const ready = S.waiters.filter((w) => { try { return w.pred(); } catch { return true; } });
        if (ready.length) { S.waiters = S.waiters.filter((w) => !ready.includes(w)); for (const w of ready) w.res(); }
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    const baseDispose = shell.dispose.bind(shell);
    shell.dispose = () => { baseDispose(); cleanup(); };

    syncCtl();
    hudIdle();
    return shell;
  },
};

export default rocket;
