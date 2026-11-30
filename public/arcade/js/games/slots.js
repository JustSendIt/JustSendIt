// SendArcade game: slots ("Just Spin It"). Mounted by app.js through the Shell (see ../shell.js).
//
// A neon slot cabinet drawn on one canvas: three true drums (every symbol is
// squashed by the cosine of its angle on the reel and shaded to match), a
// marquee of chasing bulbs, LED CREDIT / BET / WIN meters, a coin hopper and a
// pull lever with spring physics (drag it down past the catch, or tap it;
// Space and the Spin button work too).
//
// Honest by construction: the reels spin while the drand round is pending and
// then stop exactly on the stops in the SlotsSpun event, reel i showing
// STRIP[(stop + OFFS[i]) % 20] on the payline. Wins, the WIN meter and the
// coins come only from r.payout / r.stake. The one suspense hold is a real
// state: when reels 1 and 2 already show 🚀🚀 (or 🍒🍒) a pay is locked in, and
// the last reel takes longer, every time, win or lose. Symbols light up only
// once they are part of a pay. Turbo runs the reveal about 3x faster; reduced
// motion drops spin blur, bounces, chases, shakes and particles.
import { Shell, surface, sleep, ev, h, loop } from "./util.js";
import { play, register, note } from "../sfx.js";

// ------------------------------------------------------------------ the machine (mirrors SlotsFacet.sol)
const SYM = ["🍒", "🍋", "🔔", "🍊", "🚀", "🍇", "💎"];
const CHERRY = 0, ROCKET = 4;
const STRIP = [0, 1, 2, 3, 4, 5, 0, 6, 1, 3, 2, 5, 0, 1, 4, 3, 5, 2, 0, 6];
const OFFS = [0, 7, 13];
const PTS3 = [25, 30, 100, 40, 1000, 60, 250]; // three of a kind, by symbol
const mod = (a, n) => ((a % n) + n) % n;
const symOf = (reel, k) => STRIP[mod(k + OFFS[reel], 20)];
const multOf = (pts) => Math.floor((pts * 100) / 3);

/** The contract's first-match middle-line paytable, plus which reels make the pay. */
function judge(stops) {
  const s = stops.map((x, i) => symOf(i, x));
  const [a, b, c] = s;
  if (a === b && b === c) return { s, pts: PTS3[a], reels: [0, 1, 2], key: "t" + a, three: true };
  const rk = [0, 1, 2].filter((i) => s[i] === ROCKET);
  if (rk.length === 2) return { s, pts: 10, reels: rk, key: "r2" };
  if (a === CHERRY && b === CHERRY) return { s, pts: 5, reels: [0, 1], key: "c2" };
  if (a === CHERRY) return { s, pts: 2, reels: [0], key: "c1" };
  return { s, pts: 0, reels: [], key: "" };
}

/** slotsStops(rand): three 64-bit slices of the random value, each mod 20 (only used if the event is missing). */
function stopsFromRand(rand) {
  const r = BigInt(rand), M = (1n << 64n) - 1n;
  return [0, 1, 2].map((i) => Number(((r >> BigInt(64 * i)) & M) % 20n));
}

function decode(r) {
  let e = null;
  try { e = ev(r, "SlotsSpun") ?? null; } catch {}
  let stops = Array.isArray(e?.stops) ? e.stops.map(Number) : null;
  if (!stops || stops.length !== 3 || stops.some((x) => !Number.isInteger(x) || x < 0 || x > 19)) {
    try { stops = stopsFromRand(r.rand); } catch { stops = null; }
  }
  const stake = BigInt(r.stake ?? 0), pay = BigInt(r.payout ?? 0);
  const j = stops ? judge(stops) : { s: null, pts: 0, reels: [], key: "" };
  const mx = e && e.multX100 != null ? Number(e.multX100) : multOf(j.pts);
  return { stops, j, ok: !!stops && mx === multOf(j.pts), stake, pay, x: stake > 0n ? Number((pay * 10000n) / stake) / 10000 : 0 };
}

// ------------------------------------------------------------------ sounds (each one is tied to something on screen)
// the reels whirring while they spin
register("slots.whirr", () => [{ v: "rattle", count: 4, gap: 0.06, f: 520, g: 0.016 }, { v: "whoosh", f0: 240, f1: 520, d: 0.3, g: 0.01 }], 300);
// one reel clunks onto its stop and chatters as it bounces (lower on the left, higher on the right)
register("slots.stop", (i = 0) => [
  { v: "thump", f0: 230 - i * 25, f1: 85, g: 0.13, d: 0.16, pan: (i - 1) * 0.45 },
  { v: "tick", f: 2100 + i * 350, g: 0.05, pan: (i - 1) * 0.45 },
  { v: "rattle", at: 0.05, count: 3, gap: 0.04, f: 1500, g: 0.02 },
]);
// a symbol lights up because it is part of a pay
register("slots.lock", (step = 0, pan = 0) => [
  { v: "bell", n: note(step + 5), g: 0.07, d: 0.55, ratio: 2, index: 0.9, pan },
  { v: "pluck", at: 0.05, n: note(step + 10), g: 0.045, d: 0.3, pan },
]);
// heartbeat while the last reel decides between a locked-in pay and a bigger one
register("slots.beat", (k = 0) => [
  { v: "thump", f0: 105, f1: 52, g: 0.13, d: 0.2 },
  { v: "thump", at: 0.17, f0: 92, f1: 48, g: 0.085, d: 0.2 },
  { v: "bell", at: 0.02, n: note(k + 5), g: 0.035, d: 0.4, ratio: 2, index: 0.6, wet: 0.5 },
]);
// the hopper motor kicks coins into the tray, and each coin rings as it lands there
register("slots.hopper", () => [{ v: "thump", f0: 150, f1: 80, g: 0.08, d: 0.18 }, { v: "rattle", at: 0.04, count: 7, gap: 0.035, f: 1900, g: 0.026 }]);
register("slots.coin", () => [{ v: "bell", f: 2500 + Math.random() * 1200, ratio: 2.76, index: 1.3, g: 0.028, d: 0.2, pan: Math.random() - 0.5, wet: 0.3 }], 38);
// the WIN meter rolling up
register("slots.count", () => [{ v: "tick", f: 3300, g: 0.022, wet: 0 }], 55);
// the lever: ratchet notches while you drag it down, the spring snapping it back up
register("slots.ratchet", (k = 0) => [{ v: "tick", f: 1200 + k * 260, g: 0.045 }, { v: "tick", at: 0.018, f: 760, g: 0.025 }]);
register("slots.spring", () => [{ v: "pop", f0: 240, f1: 560, g: 0.05, d: 0.16 }, { v: "pop", at: 0.11, f0: 460, f1: 330, g: 0.028, d: 0.14 }]);
// a bet that never went through: the reels wind down onto the last real result
register("slots.void", () => [{ v: "whoosh", f0: 1400, f1: 260, d: 0.4, g: 0.03 }, { v: "thump", at: 0.32, f0: 160, f1: 90, g: 0.06, d: 0.16 }]);

// ------------------------------------------------------------------ look
const RM = matchMedia("(prefers-reduced-motion: reduce)");
const FINE = matchMedia("(hover: hover) and (pointer: fine)");
const TAU = Math.PI * 2;
const TH = 0.66; // angle between two neighbouring symbols on a drum (rad)
const PHIMAX = 1.22; // half of the drum arc the window shows (rad)
const SWING = 1.9; // lever swing at full pull (rad)
const MAXP = 180, MAXC = 130;
const LIME = "#c6f000", GOLD = "#ffb340", DIA = "#9fe0ff", MAG = "#ff3ba7", CYAN = "#45e5ff", DIM = "#b6beac", MUTE = "#949c8a", RED = "#ff5d5d";
const RGB = { lime: "198,240,0", gold: "255,179,64", deep: "224,123,0", dia: "159,224,255", mag: "255,59,167", vio: "164,92,255", cyan: "69,229,255", white: "255,248,230" };
const SRGB = [RGB.mag, RGB.lime, RGB.gold, RGB.deep, RGB.cyan, RGB.vio, RGB.dia]; // glow colour per symbol
const RAINBOW = [RGB.lime, RGB.gold, RGB.mag, RGB.vio, RGB.cyan, RGB.dia];
const DISP = `'Luckiest Guy', Impact, system-ui, sans-serif`;
const EMOJI = `"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
const BODY = `Rubik, system-ui, -apple-system, "Segoe UI", ${EMOJI}`;
const CHROME = [[0, "#fff4c8"], [0.22, "#ffb340"], [0.5, "#7a4300"], [0.75, "#ffd27a"], [1, "#e07b00"]];
const STEEL = [[0, "#3a4032"], [0.35, "#f2f6ec"], [0.62, "#b6beac"], [1, "#22261b"]];
const SEG7 = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg", "-": "g", " ": "", "": "" };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const PAYTABLE = `<div class="paytable g-slots-pay">
  <span data-k="t4">🚀🚀🚀 <b>333×</b></span><span data-k="t6">💎💎💎 <b>83×</b></span><span data-k="t2">🔔🔔🔔 <b>33×</b></span>
  <span data-k="t5">🍇🍇🍇 <b>20×</b></span><span data-k="t3">🍊🍊🍊 <b>13×</b></span><span data-k="t1">🍋🍋🍋 <b>10×</b></span>
  <span data-k="t0">🍒🍒🍒 <b>8.3×</b></span><span data-k="r2">any 🚀🚀 <b>3.3×</b></span><span data-k="c2">🍒🍒 <b>1.66×</b></span>
  <span data-k="c1">🍒 <b>0.66×</b></span><span class="sl-note">Middle line counts. 🍒 and 🍒🍒 count from the left reel.</span></div>`;

// ------------------------------------------------------------------ canvas helpers
function mk(w, hh) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w) || 1);
  c.height = Math.max(1, Math.ceil(hh) || 1);
  return c;
}
function lin(g, x0, y0, x1, y1, stops) {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  return gr;
}
function rrect(g, x, y, w, hh, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, hh, Math.max(0, Math.min(r, w / 2, hh / 2)));
  else g.rect(x, y, w, hh);
}
function centred(g, txt) {
  const m = g.measureText(txt);
  const dx = m.actualBoundingBoxLeft != null ? (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2 : 0;
  const dy = m.actualBoundingBoxAscent != null ? (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 : 0;
  return [dx, dy];
}
function star4(g, x, y, r, rot = 0) {
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = rot + (i * Math.PI) / 4, rr = i % 2 ? r * 0.26 : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.fill();
}
function glowSprite(rgb) {
  const c = mk(64, 64), g = c.getContext("2d");
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, `rgba(${rgb},1)`);
  gr.addColorStop(0.25, `rgba(${rgb},.5)`);
  gr.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return c;
}
/** Each symbol pre-rendered once per size: crisp, and smeared along the reel for motion blur. */
function symbolSprites(px) {
  return SYM.map((ch) => {
    const sharp = mk(px, px), g = sharp.getContext("2d");
    g.font = `${Math.round(px * 0.74)}px ${EMOJI}`;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    const [dx, dy] = centred(g, ch);
    g.shadowColor = "rgba(0,0,0,.6)";
    g.shadowBlur = px * 0.07;
    g.shadowOffsetY = px * 0.04;
    g.fillText(ch, px / 2 + dx, px / 2 + dy);
    const bh = Math.round(px * 1.5), blur = mk(px, bh), b = blur.getContext("2d");
    b.font = g.font;
    b.textAlign = "center";
    b.textBaseline = "alphabetic";
    for (let i = 0; i < 7; i++) {
      b.globalAlpha = 0.22;
      b.fillText(ch, px / 2 + dx, bh / 2 + dy + (i / 6 - 0.5) * px * 0.5);
    }
    return { sharp, blur };
  });
}
/** Seven-segment bars (hexagonal, slightly italic) for the given segments of one digit cell. */
function segPath(g, x, y, w, hh, segs, skew) {
  const t = w * 0.2, gp = t * 0.22, xi = x + t / 2, yi = y + t / 2, wi = w - t, hi = hh - t, ym = yi + hi / 2, base = y + hh;
  const S = { a: [xi, yi, xi + wi, yi], b: [xi + wi, yi, xi + wi, ym], c: [xi + wi, ym, xi + wi, yi + hi], d: [xi, yi + hi, xi + wi, yi + hi], e: [xi, ym, xi, yi + hi], f: [xi, yi, xi, ym], g: [xi, ym, xi + wi, ym] };
  for (const k of segs) {
    let [x0, y0, x1, y1] = S[k];
    const len = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / len, uy = (y1 - y0) / len;
    x0 += ux * gp; y0 += uy * gp; x1 -= ux * gp; y1 -= uy * gp;
    const nx = (-uy * t) / 2, ny = (ux * t) / 2, e = t / 2;
    const pts = [[x0, y0], [x0 + ux * e + nx, y0 + uy * e + ny], [x1 - ux * e + nx, y1 - uy * e + ny], [x1, y1], [x1 - ux * e - nx, y1 - uy * e - ny], [x0 + ux * e - nx, y0 + uy * e - ny]];
    pts.forEach(([px, py], i) => (i ? g.lineTo : g.moveTo).call(g, px + (base - py) * skew, py));
    g.closePath();
  }
}
/** An LED readout: right-aligned digits, unused cells show as unlit 8s. Re-rendered only when the text changes. */
function ledImage(cv, W, H, d, text, rgb) {
  if (!cv || cv.width !== Math.max(1, Math.ceil(W * d)) || cv.height !== Math.max(1, Math.ceil(H * d))) cv = mk(W * d, H * d);
  const g = cv.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cv.width, cv.height);
  g.setTransform(d, 0, 0, d, 0, 0);
  const cells = [];
  for (const ch of String(text ?? "")) {
    const last = cells[cells.length - 1];
    if ((ch === "." || ch === ",") && last && !last.dp) { last.dp = ch; continue; }
    cells.push({ ch: /\s/.test(ch) ? " " : ch });
  }
  let ch = H * 0.86, cw = ch * 0.55, step = cw * 1.32;
  const n = Math.max(Math.max(1, Math.floor((W - cw * 0.3) / step)), cells.length);
  if (n * step > W) { step = W / n; cw = step / 1.32; ch = Math.min(ch, cw / 0.55); }
  const y = (H - ch) / 2, skew = 0.09, t = cw * 0.2;
  const all = Array.from({ length: n - cells.length }, () => ({ ch: "" })).concat(cells);
  const xs = all.map((_, i) => W - (n - i) * step + (step - cw) * 0.25);
  const dot = (x, c) => {
    const dx = x + cw + (step - cw) * 0.22, dy = y + ch - t;
    g.rect(dx, dy, t, t);
    if (c === ",") g.rect(dx - t * 0.3, dy + t, t * 0.6, t * 0.8);
  };
  g.beginPath();
  all.forEach((c, i) => { segPath(g, xs[i], y, cw, ch, "abcdefg", skew); dot(xs[i], "."); });
  g.fillStyle = `rgba(${rgb},.08)`;
  g.fill();
  const odd = [];
  g.beginPath();
  all.forEach((c, i) => {
    const segs = SEG7[c.ch];
    if (segs == null) odd.push(i);
    else segPath(g, xs[i], y, cw, ch, segs, skew);
    if (c.dp) dot(xs[i], c.dp);
  });
  g.save();
  g.shadowColor = `rgba(${rgb},.85)`;
  g.shadowBlur = ch * 0.28;
  g.fillStyle = `rgb(${rgb})`;
  g.fill();
  g.restore();
  g.fillStyle = "rgba(255,255,255,.2)";
  g.fill();
  if (odd.length) {
    g.font = `700 ${ch * 0.8}px ${BODY}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = `rgb(${rgb})`;
    for (const i of odd) g.fillText(all[i].ch, xs[i] + cw / 2, y + ch / 2);
  }
  return cv;
}

// =================================================================== SLOTS (Just Spin It)
const slots = {
  key: "slots", icon: "🎰", tag: "Rocket line 333×", blurb: "Just Spin It, from SendRH.com. Pull the lever.", rtp: "97.9% back · 🚀🚀🚀 333×",
  mount({ ctl, board, api }) {
    const root = h(`<div class="g-slots"><div class="surface sl-stage"></div><div class="sl-sr" role="status" aria-live="polite"></div></div>`);
    board.append(root);
    const stage = root.querySelector(".sl-stage"), srEl = root.querySelector(".sl-sr");
    const L = { ok: false, dirty: true };
    let ready = false; // set once the Shell exists and the frame loop runs
    const s = surface(stage, () => {
      L.dirty = true;
      // resizing the canvas has just cleared it: redraw now so the frame never flashes blank
      if (!ready || !stage.isConnected) return;
      try {
        layout();
        if (L.ok && under) render(performance.now(), 0);
      } catch {}
    });
    s.cv.setAttribute("aria-hidden", "true");
    // the marquee uses the display font: redraw the cabinet once it has loaded
    document.fonts?.load?.(`64px 'Luckiest Guy'`)?.then(() => (L.dirty = true), () => {});

    // ---------------------------------------------------------- state
    const t00 = performance.now();
    // a resting position that pays nothing (🍋 🔔 🍇): it is not a result
    const reels = [1, 3, 3].map((p) => ({ pos: p, v: 0, vmax: 18, mode: "idle", t0: 0, base: p, go: false, wind: 130, plan: null, later: null, hot: 0, hotA: 0, tense: 0, flash: 0, dim: 0, dimA: 0 }));
    const st = {
      revealing: false, cur: null, lastStop: -1e9, spinAt: 0, turbo: false, lastStops: [1, 3, 3], everSpun: false,
      res: null, tmsg: null, flash: null, beatAt: -1e9, jolt: 0, jv: 0, glow: 0.35, whirrAt: 0, winHold: 0,
      knob: null, hoverLever: false, hopper: null, clinks: 0, maxClinks: 20, betRaw: null, betTxt: "",
    };
    const pend = new Map(); // bet n -> { stake } (anticipated, not yet revealed)
    const lev = { th: 0, v: 0, held: false, pid: null, target: 0, fired: false, forceUntil: 0, notch: 0, downAt: 0, sx: 0, sy: 0, moved: 0, grab: 0, touch: false };
    const CR = { to: null, from: 0, t0: 0, dur: 0 }, WN = { to: null, from: 0, t0: 0, dur: 0, tick: false };
    const P = [], COINS = [];
    let sprites = null, glows = null, under = null, over = null, payEls = [];
    // set by dispose(): going back to the lobby only hides the stage, so the board stays connected
    let disposed = false;
    // no sound after dispose: a spin still settling must not play behind the lobby
    const quiet = () => disposed || !!(shell.turbo && shell.auto);
    const holdMs = (turbo) => (turbo ? 260 : 800);
    // the machine waits this long before spinning again by itself: the last result stays readable,
    // and a win stays up until the WIN meter has counted all the way to the real payout
    const holdOver = (now, turbo) => now - st.lastStop > holdMs(turbo) && now >= st.winHold;
    const spinning = () => reels.some((R) => R.mode !== "idle");
    const toWei = (c) => { try { return BigInt(api.chipsToWei(c)); } catch { return 0n; } };

    // ---------------------------------------------------------- meters (amounts always via api.chips)
    const twv = (m, now) => {
      const k = m.dur > 0 ? clamp((now - m.t0) / m.dur, 0, 1) : 1;
      return [k, m.from + (Number(m.to ?? 0) - m.from) * (1 - Math.pow(1 - k, 3))];
    };
    function retarget(m, to, dur) {
      const now = performance.now();
      m.from = m.to == null ? Number(to ?? 0) : twv(m, now)[1];
      m.to = to;
      m.t0 = now;
      m.dur = dur;
    }
    function meterText(m, now) {
      if (m.to == null) return "";
      const [k, v] = twv(m, now);
      try { return api.chips(k >= 1 ? m.to : BigInt(Math.max(0, Math.round(v)))); } catch { return ""; }
    }
    function betText() {
      const v = shell.stake.value;
      if (v !== st.betRaw) {
        st.betRaw = v;
        try { st.betTxt = api.chips(api.chipsToWei(v)); } catch { st.betTxt = ""; }
      }
      return st.betTxt;
    }

    // ---------------------------------------------------------- layout (all sizes from one unit u = cabinet width)
    function layout() {
      L.dirty = false;
      const w = s.w, H = s.h;
      L.ok = w > 60 && H > 60;
      if (!L.ok) return;
      const d = Math.min(2, devicePixelRatio || 1);
      const top = H > 320 ? 42 : 34, side = 8, bot = 8, LEV = 0.13;
      const aw = w - side * 2, ah = H - top - bot;
      // message strip and LED panel keep a legible minimum height on small screens
      const total = (uu) => uu * 0.907 + Math.max(uu * 0.058, 20) + Math.max(uu * 0.1, 32);
      let u = Math.min(aw / (1 + LEV), 1500);
      if (total(u) > ah) {
        u = ah / 1.065;
        if (u < 345) u = (ah - 20) / 1.007;
        if (u < 320) u = (ah - 52) / 0.907;
      }
      u = Math.max(90, u);
      const cabH = total(u), msgH = Math.max(u * 0.058, 20), ledH = Math.max(u * 0.1, 32);
      const x0 = Math.round((w - u * (1 + LEV)) / 2), y0 = Math.round(top + Math.max(0, (ah - cabH) / 2));
      const pad = u * 0.035;
      const cab = { x: x0, y: y0, w: u, h: cabH, r: u * 0.055 };
      const mq = { x: x0 + pad, y: y0 + pad, w: u - pad * 2, h: u * 0.14, r: u * 0.032 };
      const win = { x: x0 + u * 0.085, y: mq.y + mq.h + u * 0.035, w: u * 0.83, h: u * 0.5 };
      const gap = u * 0.022, rw = (win.w - gap * 2) / 3;
      const rl = [0, 1, 2].map((i) => {
        const x = win.x + i * (rw + gap);
        return { x, y: win.y, w: rw, h: win.h, cx: x + rw / 2, cy: win.y + win.h / 2 };
      });
      const Rd = win.h / 2 / Math.sin(PHIMAX);
      const SZ = Math.min(2 * Rd * Math.sin(TH / 2), rw * 0.86);
      const msg = { x: win.x, y: win.y + win.h + u * 0.03, w: win.w, h: msgH };
      const led = { x: x0 + pad * 1.6, y: msg.y + msgH + u * 0.016, w: u - pad * 3.2, h: ledH };
      const tray = { x: x0 + u * 0.13, y: led.y + ledH + u * 0.024, w: u * 0.74, h: u * 0.092 };
      const lv = { px: x0 + u * 1.032, py: win.y + win.h * 0.64, L: u * 0.31, kr: Math.max(11, u * 0.046) };
      // bulbs: a ring round the marquee (clockwise) and a column either side of the reels
      const bulbs = [], br = Math.max(1.8, u * 0.0085), bi = u * 0.018, sp = u * 0.042;
      {
        const x1 = mq.x + bi, y1 = mq.y + bi, x2 = mq.x + mq.w - bi, y2 = mq.y + mq.h - bi;
        const nx = Math.max(4, Math.round((x2 - x1) / sp)), ny = Math.max(1, Math.round((y2 - y1) / sp));
        let k = 0;
        for (let i = 0; i < nx; i++) bulbs.push({ x: x1 + ((x2 - x1) * i) / nx, y: y1, grp: 0, i: k++ });
        for (let i = 0; i < ny; i++) bulbs.push({ x: x2, y: y1 + ((y2 - y1) * i) / ny, grp: 0, i: k++ });
        for (let i = 0; i < nx; i++) bulbs.push({ x: x2 - ((x2 - x1) * i) / nx, y: y2, grp: 0, i: k++ });
        for (let i = 0; i < ny; i++) bulbs.push({ x: x1, y: y2 - ((y2 - y1) * i) / ny, grp: 0, i: k++ });
      }
      for (const right of [0, 1]) for (let i = 0; i < 7; i++) bulbs.push({ x: right ? x0 + u * 0.955 : x0 + u * 0.045, y: win.y + win.h * (0.06 + (0.88 * i) / 6), grp: 1, i });
      // LED meters: CREDIT / PLAY / WIN (PLAY is in the controls on narrow screens)
      const defs = u >= 420 ? [["CREDIT", RGB.gold, 0.4], ["PLAY", RGB.dia, 0.2], ["WIN", RGB.lime, 0.4]] : [["CREDIT", RGB.gold, 0.5], ["WIN", RGB.lime, 0.5]];
      const lg = Math.max(4, u * 0.016), avail = led.w - lg * (defs.length + 1);
      let lx = led.x + lg;
      const mctx = s.g;
      const leds = defs.map(([label, rgb, f]) => {
        const bw = avail * f, by = led.y + lg * 0.6, bh = led.h - lg * 1.2, p = Math.max(3, Math.min(bw, bh) * 0.12);
        const lf = clamp(bh * 0.2, 9, 24);
        mctx.font = `700 ${lf}px ${BODY}`;
        const lw = mctx.measureText(label).width;
        const b = { label, rgb, x: lx, y: by, w: bw, h: bh, lf, key: null, cv: null };
        if (bh < 46) Object.assign(b, { lx: lx + p, ly: by + bh / 2, dx: lx + p * 2 + lw, dy: by + bh * 0.18, dw: Math.max(10, bw - p * 3 - lw), dh: bh * 0.64 });
        else {
          const dy = by + p + lf + bh * 0.06;
          Object.assign(b, { lx: lx + p, ly: by + p + lf / 2, dx: lx + p, dy, dw: Math.max(10, bw - p * 2), dh: Math.max(8, by + bh - p - dy) });
        }
        lx += bw + lg;
        return b;
      });
      Object.assign(L, { ok: true, d, u, cab, mq, win, rl, Rd, SZ, msg, led, leds, tray, lv, bulbs, br });
      const px = Math.min(400, Math.max(24, Math.round(SZ * d)));
      if (!sprites || Math.abs(sprites.px - px) > px * 0.06) sprites = { px, img: symbolSprites(px) };
      if (!glows) glows = Object.fromEntries(Object.values(RGB).map((v) => [v, glowSprite(v)]));
      under = buildUnder(d);
      over = buildOver(d);
    }

    /** Everything static behind the reels, drawn once per size. */
    function buildUnder(d) {
      const { u, cab, mq, win, rl, msg, led, leds, tray, lv, bulbs, br } = L;
      const m = u * 0.08, bx = cab.x - m, by = cab.y - m, bw = cab.w + m * 2 + u * 0.06, bh = cab.h + m * 2;
      const cv = mk(bw * d, bh * d), g = cv.getContext("2d");
      g.setTransform(d, 0, 0, d, -bx * d, -by * d);
      // body with a soft violet halo
      g.save();
      g.shadowColor = "rgba(164,92,255,.5)";
      g.shadowBlur = u * 0.07;
      rrect(g, cab.x, cab.y, cab.w, cab.h, cab.r);
      g.fillStyle = lin(g, 0, cab.y, 0, cab.y + cab.h, [[0, "#2c1652"], [0.45, "#170b2e"], [1, "#0a0614"]]);
      g.fill();
      g.restore();
      g.save();
      rrect(g, cab.x, cab.y, cab.w, cab.h, cab.r);
      g.clip();
      g.fillStyle = lin(g, cab.x, 0, cab.x + cab.w, 0, [[0, "rgba(255,255,255,.08)"], [0.1, "rgba(255,255,255,0)"], [0.9, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,.3)"]]);
      g.fillRect(cab.x, cab.y, cab.w, cab.h);
      // a synthwave floor grid on the lower body
      const gy = msg.y - u * 0.012, gh = cab.y + cab.h - gy, mid = cab.x + cab.w / 2;
      g.strokeStyle = "rgba(255,59,167,.1)";
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 1; i < 7; i++) { const yy = gy + gh * Math.pow(i / 7, 1.6); g.moveTo(cab.x, yy); g.lineTo(cab.x + cab.w, yy); }
      for (let i = -7; i <= 7; i++) { g.moveTo(mid + i * cab.w * 0.03, gy); g.lineTo(mid + i * cab.w * 0.1, cab.y + cab.h); }
      g.stroke();
      g.restore();
      // chrome trim and a neon pinstripe
      const tw = u * 0.012;
      rrect(g, cab.x + tw / 2, cab.y + tw / 2, cab.w - tw, cab.h - tw, cab.r - tw / 2);
      g.lineWidth = tw;
      g.strokeStyle = lin(g, cab.x, cab.y, cab.x + cab.w * 0.5, cab.y + cab.h, CHROME);
      g.stroke();
      rrect(g, cab.x + u * 0.02, cab.y + u * 0.02, cab.w - u * 0.04, cab.h - u * 0.04, cab.r - u * 0.02);
      g.lineWidth = Math.max(1, u * 0.0025);
      g.strokeStyle = "rgba(255,59,167,.4)";
      g.stroke();
      // lever mount on the right flank
      rrect(g, cab.x + cab.w - u * 0.008, lv.py - u * 0.07, u * 0.052, u * 0.14, u * 0.02);
      g.fillStyle = lin(g, cab.x + cab.w, 0, cab.x + cab.w + u * 0.05, 0, STEEL);
      g.fill();
      // marquee: a striped synthwave sun behind the title
      rrect(g, mq.x, mq.y, mq.w, mq.h, mq.r);
      g.fillStyle = lin(g, 0, mq.y, 0, mq.y + mq.h, [[0, "#1d0b3a"], [1, "#0a0418"]]);
      g.fill();
      const sx = mq.x + mq.w / 2, sR = mq.h * 0.92, sY = mq.y + mq.h * 1.02;
      g.save();
      rrect(g, mq.x, mq.y, mq.w, mq.h, mq.r);
      g.clip();
      g.fillStyle = lin(g, 0, sY - sR, 0, sY, [[0, "rgba(255,179,64,.5)"], [1, "rgba(255,59,167,.3)"]]);
      g.beginPath();
      g.arc(sx, sY, sR, Math.PI, 0);
      g.fill();
      g.fillStyle = "#0e0520";
      for (let i = 0; i < 5; i++) g.fillRect(sx - sR, sY - sR * (0.12 + i * 0.16), sR * 2, Math.max(1, sR * 0.015 * (5 - i)));
      g.restore();
      rrect(g, mq.x, mq.y, mq.w, mq.h, mq.r);
      g.lineWidth = Math.max(1, u * 0.004);
      g.strokeStyle = "rgba(164,92,255,.85)";
      g.stroke();
      const title = "JUST SPIN IT";
      let fs = mq.h * 0.5;
      g.font = `${fs}px ${DISP}`;
      const maxW = mq.w - u * 0.17, tW0 = g.measureText(title).width;
      if (tW0 > maxW) { fs *= maxW / tW0; g.font = `${fs}px ${DISP}`; }
      const tW = Math.min(tW0, maxW), ty = mq.y + mq.h * 0.54;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.lineJoin = "round";
      g.lineWidth = fs * 0.16;
      g.strokeStyle = "#1a0630";
      g.strokeText(title, sx, ty);
      g.save();
      g.shadowColor = "rgba(255,179,64,.8)";
      g.shadowBlur = fs * 0.4;
      g.fillStyle = lin(g, 0, ty - fs * 0.45, 0, ty + fs * 0.4, [[0, "#fff4c8"], [0.5, "#ffb340"], [1, "#e07b00"]]);
      g.fillText(title, sx, ty);
      g.restore();
      g.fillStyle = LIME;
      star4(g, sx - tW / 2 - u * 0.035, ty - fs * 0.18, fs * 0.17);
      star4(g, sx + tW / 2 + u * 0.035, ty + fs * 0.1, fs * 0.13);
      // bulb sockets (unlit glass)
      for (const b of bulbs) {
        g.fillStyle = "#08030f";
        g.beginPath(); g.arc(b.x, b.y, br * 1.55, 0, TAU); g.fill();
        g.fillStyle = "#3d2606";
        g.beginPath(); g.arc(b.x, b.y, br, 0, TAU); g.fill();
      }
      // reel window: chrome bezel and the drum faces
      const bz = u * 0.022;
      rrect(g, win.x - bz, win.y - bz, win.w + bz * 2, win.h + bz * 2, u * 0.03);
      g.fillStyle = "#05030a";
      g.fill();
      g.lineWidth = Math.max(2, u * 0.01);
      g.strokeStyle = lin(g, win.x, win.y - bz, win.x + win.w * 0.4, win.y + win.h + bz, CHROME);
      g.stroke();
      for (const r of rl) {
        g.fillStyle = lin(g, 0, r.y, 0, r.y + r.h, [[0, "#0d0820"], [0.5, "#2a2054"], [1, "#0d0820"]]);
        g.fillRect(r.x, r.y, r.w, r.h);
      }
      // message strip
      rrect(g, msg.x, msg.y, msg.w, msg.h, msg.h * 0.3);
      g.fillStyle = "#040208";
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = "rgba(164,92,255,.4)";
      g.stroke();
      // LED panel
      rrect(g, led.x, led.y, led.w, led.h, u * 0.02);
      g.fillStyle = lin(g, 0, led.y, 0, led.y + led.h, [[0, "#1a0d30"], [1, "#0b0616"]]);
      g.fill();
      g.lineWidth = Math.max(1, u * 0.004);
      g.strokeStyle = lin(g, led.x, 0, led.x + led.w, 0, CHROME);
      g.stroke();
      g.textAlign = "left";
      g.textBaseline = "middle";
      for (const b of leds) {
        rrect(g, b.x, b.y, b.w, b.h, Math.min(8, b.h * 0.2));
        g.fillStyle = "#050104";
        g.fill();
        g.lineWidth = 1;
        g.strokeStyle = `rgba(${b.rgb},.3)`;
        g.stroke();
        g.font = `700 ${b.lf}px ${BODY}`;
        g.fillStyle = MUTE;
        g.fillText(b.label, b.lx, b.ly);
      }
      // coin tray and the hopper chute above it
      rrect(g, tray.x, tray.y, tray.w, tray.h, tray.h * 0.45);
      g.fillStyle = lin(g, 0, tray.y, 0, tray.y + tray.h, [[0, "#030106"], [0.55, "#140a26"], [1, "#2a1748"]]);
      g.fill();
      g.save();
      g.clip();
      // depth: a lit floor under the chute and a soft reflection along the front lip
      g.fillStyle = lin(g, 0, tray.y + tray.h * 0.7, 0, tray.y + tray.h, [[0, "rgba(255,244,200,0)"], [1, "rgba(255,244,200,.1)"]]);
      g.fillRect(tray.x, tray.y + tray.h * 0.7, tray.w, tray.h * 0.3);
      g.translate(tray.x + tray.w / 2, tray.y + tray.h * 0.85);
      g.scale(1, 0.3);
      const tg = g.createRadialGradient(0, 0, 0, 0, 0, tray.w * 0.45);
      tg.addColorStop(0, "rgba(255,179,64,.16)");
      tg.addColorStop(1, "rgba(255,179,64,0)");
      g.fillStyle = tg;
      g.fillRect(-tray.w / 2, -tray.w * 0.5, tray.w, tray.w);
      g.restore();
      rrect(g, tray.x, tray.y, tray.w, tray.h, tray.h * 0.45);
      g.lineWidth = Math.max(1.5, u * 0.008);
      g.strokeStyle = lin(g, tray.x, 0, tray.x + tray.w, 0, CHROME);
      g.stroke();
      const chw = tray.w * 0.22;
      rrect(g, tray.x + tray.w / 2 - chw / 2, tray.y - u * 0.008, chw, Math.max(4, u * 0.02), u * 0.01);
      g.fillStyle = "#000";
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = "rgba(255,179,64,.5)";
      g.stroke();
      return { cv, x: bx, y: by, w: bw, h: bh };
    }

    /** Everything static in front of the reels: drum shading (light falls with the cosine), glass, posts. */
    function buildOver(d) {
      const { u, win, rl } = L;
      const bz = u * 0.03, bx = win.x - bz, by = win.y - bz, bw = win.w + bz * 2, bh = win.h + bz * 2;
      const cv = mk(bw * d, bh * d), g = cv.getContext("2d");
      g.setTransform(d, 0, 0, d, -bx * d, -by * d);
      for (const r of rl) {
        const gr = g.createLinearGradient(0, r.y, 0, r.y + r.h);
        for (let i = 0; i <= 12; i++) {
          const phi = Math.asin(((i / 12) * 2 - 1) * Math.sin(PHIMAX));
          gr.addColorStop(i / 12, `rgba(3,1,8,${clamp((1 - Math.cos(phi)) * 1.3, 0, 0.92).toFixed(3)})`);
        }
        g.fillStyle = gr;
        g.fillRect(r.x, r.y, r.w, r.h);
        g.fillStyle = lin(g, 0, r.cy - r.h * 0.32, 0, r.cy, [[0, "rgba(255,255,255,0)"], [0.65, "rgba(255,255,255,.07)"], [1, "rgba(255,255,255,0)"]]);
        g.fillRect(r.x, r.cy - r.h * 0.32, r.w, r.h * 0.32);
        g.fillStyle = lin(g, r.x, 0, r.x + r.w, 0, [[0, "rgba(0,0,0,.5)"], [0.1, "rgba(0,0,0,0)"], [0.9, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,.5)"]]);
        g.fillRect(r.x, r.y, r.w, r.h);
      }
      for (let i = 0; i < 2; i++) {
        const x = rl[i].x + rl[i].w, gw = rl[i + 1].x - x;
        g.fillStyle = lin(g, x, 0, x + gw, 0, [[0, "#2a1600"], [0.35, "#ffd27a"], [0.6, "#e07b00"], [1, "#2a1600"]]);
        g.fillRect(x, win.y, gw, win.h);
      }
      g.save();
      g.beginPath();
      g.rect(win.x, win.y, win.w, win.h);
      g.clip();
      g.fillStyle = lin(g, win.x, win.y, win.x + win.w * 0.7, win.y + win.h, [[0, "rgba(255,255,255,.08)"], [0.45, "rgba(255,255,255,.025)"], [1, "rgba(255,255,255,0)"]]);
      g.fillRect(win.x, win.y, win.w, win.h);
      g.restore();
      g.lineWidth = Math.max(1, u * 0.004);
      g.strokeStyle = "rgba(0,0,0,.6)";
      g.strokeRect(win.x, win.y, win.w, win.h);
      return { cv, x: bx, y: by, w: bw, h: bh };
    }

    // ---------------------------------------------------------- reels
    function spinUp(turbo) {
      const now = performance.now();
      st.spinAt = now;
      clearResult();
      if (WN.to != null || st.everSpun) retarget(WN, 0n, 0);
      WN.tick = false;
      reels.forEach((R, i) => Object.assign(R, {
        mode: "spin", t0: now + (RM.matches ? 0 : i * (turbo ? 35 : 90)), base: R.pos, go: false,
        wind: turbo ? 60 : 130, vmax: turbo ? 24 : 18, plan: null, later: null, hot: 0, tense: 0, dim: 0,
      }));
      if (!quiet()) play("reelSpin");
    }
    function clearResult() {
      st.res = null;
      st.tmsg = null;
      reels.forEach((R) => { R.hot = 0; R.dim = 0; });
      payEls.forEach((el) => el.classList.remove("sl-hit", "sl-ret"));
    }
    /**
     * Bring reel R to rest with `stop` on the payline: decelerate from its
     * current speed over about Td seconds (ease-out of power k), overshoot by
     * `ob` of a symbol and spring back. While the reel is a blur, its strip is
     * re-indexed by a whole number of symbols so the landing spot is the real
     * stop; that changes nothing you can read, and the stop itself is exact.
     */
    function planStop(R, stop, Td, k, ob, turbo, silent = false, notBefore = 0) {
      const now = performance.now();
      let p;
      if (RM.matches) p = { t0: now, p0: stop, pf: stop, D: 0, T: 0, k: 1, ob: 0, B: 0 };
      else {
        const v0 = Math.max(R.v, 8);
        let c = Math.ceil(R.pos + Math.max(1.2, (v0 * Td) / k - ob));
        // keep the reels landing left to right: travel whole symbols further until this reel
        // cannot land before `notBefore` (when the reel to its left lands, plus a beat)
        for (let g = 0; g < 60 && now + ((c - R.pos + ob) * k * 1000) / v0 < notBefore; g++) c++;
        const shift = mod(stop - c, 20);
        const p0 = R.pos + shift, pf = c + shift, D = pf + ob - p0;
        p = { t0: now, p0, pf, D, T: (D * k) / v0, k, ob, B: ob ? (turbo ? 0.16 : 0.32) : 0 };
      }
      p.landed = false;
      p.silent = silent;
      R.pos = p.p0;
      R.mode = "stop";
      R.plan = p;
      return p;
    }
    /** Silently bring every moving reel to rest on `stops` (a bet that never went through, or an error). */
    function windDown(stops) {
      reels.forEach((R, i) => {
        if (R.mode === "idle" || (R.mode === "stop" && R.plan && mod(R.plan.pf, 20) === stops[i])) return; // already there or on its way
        const b = Math.round(R.base);
        if (R.mode === "spin" && !R.go && Math.abs(R.base - b) < 0.01 && mod(b, 20) === stops[i]) {
          // it never really left (still in its wind-up or start delay): settle back without a strip jump
          Object.assign(R, { mode: "idle", pos: stops[i], v: 0, plan: null });
        } else if (R.mode === "spin" && !RM.matches && R.v < 14) R.later = stops[i]; // speed up to a blur first, so the re-indexing stays unseen
        else planStop(R, stops[i], 0.4, 2.4, 0, false, true);
      });
    }
    function updReel(R, i, dt, now) {
      if (R.mode === "spin") {
        const t = now - R.t0;
        if (t < 0 || RM.matches) { R.v = 0; return; }
        if (t < R.wind) { R.pos = R.base - 0.2 * Math.sin((Math.PI * t) / R.wind); R.v = 0; return; } // wind-up
        if (!R.go) { R.go = true; R.pos = R.base; R.v = 3; }
        R.v += (R.vmax - R.v) * Math.min(1, dt * 5);
        R.pos += R.v * dt;
        if (R.pos > 1e6) R.pos = mod(R.pos, 20);
        if (R.later != null && R.v >= 14) {
          const stop = R.later;
          R.later = null;
          planStop(R, stop, 0.4, 2.4, 0, false, true);
        }
      } else if (R.mode === "stop") {
        const p = R.plan, t = (now - p.t0) / 1000;
        if (t < p.T) {
          const q = 1 - t / p.T;
          R.pos = p.p0 + p.D * (1 - Math.pow(q, p.k));
          R.v = (p.D * p.k * Math.pow(q, p.k - 1)) / p.T;
          return;
        }
        if (!p.landed) {
          p.landed = true;
          landed(i, R, p, t - p.T > 0.25);
        }
        const tb = t - p.T;
        if (tb < p.B) {
          R.pos = p.pf + p.ob * Math.exp(-tb / 0.08) * Math.cos(tb * 26);
          R.v = 0;
        } else {
          R.pos = mod(p.pf, 20);
          R.v = 0;
          R.mode = "idle";
          R.plan = null;
        }
      }
    }
    /** A reel has hit its stop: clunk, jolt, and light what is now a sure pay. */
    function landed(i, R, p, stale) {
      if (p.silent) return;
      if (!stale) {
        if (!quiet()) play("slots.stop", i);
        if (!RM.matches) { st.jv += L.u * 0.12; R.flash = 1; }
      }
      const d = st.cur;
      if (!d) return;
      const sy = d.j.s;
      // a cherry on the left reel always pays something (at least 0.66×): a soft light, no fanfare
      if (i === 0 && sy[0] === CHERRY) R.hot = Math.max(R.hot, 0.5);
      // 🍒🍒 or 🚀🚀 on the first two reels is already a win (1.66× / 3.3× at least)
      if (i === 1 && sy[0] === sy[1] && (sy[0] === CHERRY || sy[0] === ROCKET)) {
        reels[0].hot = reels[1].hot = 1;
        if (!stale && !quiet()) play("slots.lock", sy[0] === ROCKET ? 4 : 2, -0.2);
        sparkBurst(0);
        sparkBurst(1);
      }
    }
    /** The last reel holds while it decides between a locked-in pay and a bigger one. */
    async function tension(big, turbo) {
      const R = reels[2];
      R.tense = big ? 2 : 1;
      if (!RM.matches) R.vmax *= big ? 1.3 : 1.12;
      st.tmsg = { text: big ? "🚀🚀 LOCKED IN!" : "🍒🍒 LOCKED IN!", col: big ? CYAN : MAG, blink: true };
      const beats = big ? (turbo ? 1 : 3) : 1, gap = turbo ? 320 : big ? 470 : 430;
      for (let b = 0; b < beats; b++) {
        st.beatAt = performance.now();
        if (!quiet()) play("slots.beat", b);
        await sleep(gap);
      }
    }
    function showResult(d, turbo) {
      const now = performance.now(), { j, pay, stake } = d;
      const won = pay > stake, ret = pay > 0n && !won, lit = d.ok ? j.reels : [];
      // only the reels that make the pay stay lit (a lone 🍒 lit on landing does not, when 🚀🚀 on reels 2-3 is what pays)
      reels.forEach((R, i) => { if (!lit.includes(i)) R.hot = 0; });
      // the stops are unknown (no SlotsSpun event and no rand): the reels rest dimmed on the last
      // real result instead of passing it off as this one; the message still reports the real payout
      if (!d.stops) reels.forEach((R) => (R.dim = 1));
      const xs = d.x >= 100 ? d.x.toFixed(0) : d.x.toFixed(2);
      const combo = d.ok && j.key ? (j.three ? SYM[j.s[0]].repeat(3) : j.key === "r2" ? "🚀🚀" : j.key === "c2" ? "🍒🍒" : "🍒") : "";
      const jackpot = d.ok && j.key === "t4";
      const msg = won
        ? { text: `${combo ? combo + "  " : ""}${jackpot ? "ROCKET LINE" : "NICE SPIN"} · ${xs}×`, col: jackpot ? GOLD : LIME }
        : ret ? { text: `${combo ? combo + "  " : ""}RETURNS ${xs}×`, col: GOLD } : { text: "NO LINE", col: MUTE };
      st.tmsg = null;
      st.res = { kind: won ? "win" : ret ? "ret" : "none", msg, three: !!(d.ok && j.three), reels: lit, sym: j.s || [], until: now + (turbo ? 1500 : 3400) };
      const res = st.res;
      let step = 0;
      for (const i of lit) {
        const R = reels[i];
        if (won && R.hot < 1) {
          // each newly paying symbol lights with its own chime and sparks, left to right
          const k = step++;
          const light = () => {
            if (!root.isConnected || st.res !== res) return;
            R.hot = 1;
            if (!quiet()) play("slots.lock", 4 + k * 2, (i - 1) * 0.45);
            sparkBurst(i);
          };
          if (k) setTimeout(light, k * 75);
          else light();
        } else R.hot = won ? 1 : 0.5;
      }
      if (won && lit.length) reels.forEach((R, i) => (R.dim = lit.includes(i) ? 0 : 1));
      // WIN rolls up to the payout and CREDIT takes it in. With more spins queued (auto) a small win
      // counts up quickly enough to land inside the usual pause; three of a kind gets its full roll-up.
      let dur = won ? clamp(500 + 380 * Math.log2(d.x + 1), 600, 2600) / (turbo ? 3 : 1) : 0;
      if (won && pend.size && !st.res.three) dur = Math.min(dur, turbo ? 250 : 760);
      retarget(WN, pay, dur);
      WN.tick = won;
      // the machine never spins again by itself before WIN has landed on the exact payout
      st.winHold = won ? now + dur + (turbo ? 100 : 320) : 0;
      if (CR.to != null && pay > 0n) retarget(CR, CR.to + pay, Math.max(dur, 300));
      // the hopper pays out into the tray (a burst for three of a kind, a trickle for smaller wins)
      if (won) {
        const n0 = st.res.three ? Math.round(clamp(12 * Math.sqrt(d.x), 14, 110)) : d.x >= 3 ? 10 : 5;
        const n = quiet() ? Math.ceil(n0 / 3) : n0;
        st.clinks = 0;
        st.maxClinks = quiet() ? 3 : 22;
        if (RM.matches) for (let k = 0; k < Math.min(n, 40); k++) spawnCoin(true);
        else {
          st.hopper = { left: n, rate: n / ((turbo ? 0.45 : 1.3) * (st.res.three ? 1 : 0.6)), acc: 1 };
          if (!quiet()) play("slots.hopper");
        }
      }
      payEls.forEach((el) => {
        const on = d.ok && el.dataset.k === j.key;
        el.classList.toggle("sl-hit", on && won);
        el.classList.toggle("sl-ret", on && ret);
      });
      let amt = "";
      try { amt = api.chips(pay); } catch {}
      const syms = (j.s || []).map((x) => SYM[x]).join(" ");
      srEl.textContent = `${syms ? syms + ": " : ""}${won ? `nice spin, ${xs}× back (${amt})` : ret ? `${xs}× back (${amt})` : "no line"}.`;
    }

    // ---------------------------------------------------------- coins and sparkles
    function spawnCoin(rest) {
      const T = L.tray, u = L.u;
      if (!T) return; // not laid out yet (e.g. revealed while the tab was in the background)
      if (COINS.length >= MAXC) {
        const i = COINS.findIndex((c) => c.rest);
        COINS.splice(i < 0 ? 0 : i, 1);
      }
      const r = Math.max(3, u * 0.017) * (0.85 + Math.random() * 0.3);
      if (rest) COINS.push({ x: T.x + T.w * (0.12 + Math.random() * 0.76), y: T.y + T.h * (0.8 - Math.random() * 0.22), vx: 0, vy: 0, r, rot: 0, vr: 0, rest: true, hit: true, age: Math.random() * 0.5 });
      else COINS.push({ x: T.x + T.w / 2 + (Math.random() - 0.5) * T.w * 0.12, y: T.y + u * 0.004, vx: (Math.random() - 0.5) * u * 1.5, vy: -u * (0.25 + Math.random() * 0.55), r, rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 24, rest: false, hit: false, age: 0 });
    }
    function updCoins(dt) {
      if (st.hopper) {
        const hp = st.hopper;
        hp.acc += hp.rate * dt;
        while (hp.acc >= 1 && hp.left > 0) { hp.acc -= 1; hp.left--; spawnCoin(false); }
        if (hp.left <= 0) st.hopper = null;
      }
      if (!COINS.length) return;
      const T = L.tray, u = L.u, floor = T.y + T.h * 0.8, left = T.x + T.w * 0.06, right = T.x + T.w * 0.94;
      const NB = 16, hgt = new Array(NB).fill(0), bin = (x) => clamp(Math.floor(((x - left) / (right - left)) * NB), 0, NB - 1);
      for (const c of COINS) if (c.rest) hgt[bin(c.x)] = Math.min(T.h * 0.5, hgt[bin(c.x)] + c.r * 0.38);
      const grav = u * 3.4, keep = st.turbo ? 2.6 : 5;
      for (let i = COINS.length - 1; i >= 0; i--) {
        const c = COINS[i];
        if (c.rest) {
          c.age += dt;
          if (c.age > keep + 0.6) COINS.splice(i, 1);
          continue;
        }
        c.vy += grav * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.rot += c.vr * dt;
        if (c.x < left + c.r) { c.x = left + c.r; c.vx = Math.abs(c.vx) * 0.5; }
        if (c.x > right - c.r) { c.x = right - c.r; c.vx = -Math.abs(c.vx) * 0.5; }
        const fl = floor - hgt[bin(c.x)];
        if (c.y > fl && c.vy > 0) {
          c.y = fl;
          if (!c.hit) {
            c.hit = true;
            if (st.clinks < st.maxClinks && !quiet()) { st.clinks++; play("slots.coin"); }
          }
          c.vy *= -0.3;
          c.vx *= 0.55;
          if (c.vy > -u * 0.18) { c.rest = true; c.age = 0; hgt[bin(c.x)] += c.r * 0.38; }
        }
      }
    }
    function drawCoins(g) {
      if (!COINS.length) return;
      const keep = st.turbo ? 2.6 : 5;
      for (const c of COINS) {
        const a = c.rest ? clamp((keep + 0.6 - c.age) / 0.6, 0, 1) : 1;
        if (a <= 0) continue;
        const rx = c.rest ? c.r : c.r * Math.max(0.18, Math.abs(Math.cos(c.rot))), ry = c.rest ? c.r * 0.42 : c.r;
        g.globalAlpha = a;
        g.fillStyle = "#7a4300";
        g.beginPath(); g.ellipse(c.x, c.y + ry * 0.22, rx, ry, 0, 0, TAU); g.fill();
        g.fillStyle = GOLD;
        g.beginPath(); g.ellipse(c.x, c.y, rx, ry, 0, 0, TAU); g.fill();
        g.fillStyle = "#fff1b8";
        g.beginPath(); g.ellipse(c.x - rx * 0.28, c.y - ry * 0.3, rx * 0.34, ry * 0.3, 0, 0, TAU); g.fill();
      }
      g.globalAlpha = 1;
    }
    const spawnP = (p) => { if (!RM.matches && P.length < MAXP) P.push(p); };
    function sparkBurst(i, n = 14) {
      if (!L.ok || !L.rl) return;
      const r = L.rl[i], id = symOf(i, Math.round(reels[i].pos)), u = L.u;
      for (let k = 0; k < n; k++) {
        const a = Math.random() * TAU, v = u * (0.25 + Math.random() * 0.7);
        spawnP({ x: r.cx, y: r.cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gr: u * 0.3, life: 0, max: 0.5 + Math.random() * 0.5, size: u * (0.008 + Math.random() * 0.012), rgb: Math.random() < 0.4 ? RGB.white : SRGB[id], rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 6 });
      }
    }
    function drawParticles(g, dt) {
      if (!P.length) return;
      g.save();
      g.globalCompositeOperation = "lighter";
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i];
        p.life += dt;
        if (p.life >= p.max) { P.splice(i, 1); continue; }
        p.vy += p.gr * dt;
        p.vx *= 0.97;
        p.vy *= 0.97;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        const k = p.life / p.max, a = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8;
        g.fillStyle = `rgba(${p.rgb},${a.toFixed(3)})`;
        star4(g, p.x, p.y, p.size * (0.6 + 0.4 * Math.sin(k * Math.PI)), p.rot);
      }
      g.restore();
    }

    // ---------------------------------------------------------- lever
    function pull() {
      if (shell.inflight >= 3) {
        st.flash = { text: "3 SPINS ALREADY IN FLIGHT", col: GOLD, until: performance.now() + 1600 };
        play("tap");
        return;
      }
      shell.fire();
    }
    function updLever(dt, now) {
      if (lev.held) {
        lev.th += (lev.target - lev.th) * Math.min(1, dt * 26);
        lev.v = 0;
        const notch = Math.floor(clamp(lev.th, 0, 0.999) * 4);
        if (notch > lev.notch && !lev.fired) play("slots.ratchet", notch);
        lev.notch = notch;
      } else if (now < lev.forceUntil && !RM.matches) {
        lev.th += (1.03 - lev.th) * Math.min(1, dt * 30);
        lev.v = 0;
      } else {
        const K = 150, Cd = RM.matches ? 2 * Math.sqrt(K) : 8.5;
        lev.v += (-K * lev.th - Cd * lev.v) * dt;
        lev.th += lev.v * dt;
        if (lev.th < -0.14) { lev.th = -0.14; lev.v *= -0.3; }
      }
    }
    function hitLever(x, y) {
      const k = st.knob;
      if (!k || !L.ok) return false;
      if (Math.hypot(x - k.x, y - k.y) < Math.max(26, k.r * 1.7)) return true;
      const { px, py } = L.lv, dx = k.x - px, dy = k.y - py, l2 = dx * dx + dy * dy || 1;
      const t = clamp(((x - px) * dx + (y - py) * dy) / l2, 0, 1);
      return Math.hypot(x - (px + dx * t), y - (py + dy * t)) < Math.max(14, L.u * 0.03);
    }
    const ptr = (e) => {
      const r = stage.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    stage.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      const [x, y] = ptr(e);
      if (!hitLever(x, y)) return;
      e.preventDefault();
      try { stage.setPointerCapture(e.pointerId); } catch {}
      Object.assign(lev, { held: true, pid: e.pointerId, fired: false, downAt: performance.now(), sx: x, sy: y, moved: 0, grab: st.knob.y - y, target: lev.th, notch: Math.floor(clamp(lev.th, 0, 0.999) * 4), touch: e.pointerType === "touch" });
      root.classList.add("sl-held");
    });
    stage.addEventListener("pointermove", (e) => {
      const [x, y] = ptr(e);
      if (lev.held && e.pointerId === lev.pid) {
        lev.moved = Math.max(lev.moved, Math.hypot(x - lev.sx, y - lev.sy));
        const { py, L: len } = L.lv;
        lev.target = clamp(Math.acos(clamp((py - (y + lev.grab)) / len, -1, 1)) / SWING, 0, 1.04);
        // the catch: once the hand reaches the bottom this pull is a spin (even a fast flick)
        if (!lev.fired && lev.target >= 0.9) { lev.fired = true; pull(); }
      } else if (FINE.matches) {
        st.hoverLever = hitLever(x, y);
        root.classList.toggle("sl-grab", st.hoverLever);
      }
    });
    const release = (e, cancelled) => {
      if (!lev.held || e.pointerId !== lev.pid) return;
      lev.held = false;
      lev.pid = null;
      root.classList.remove("sl-held");
      if (!cancelled && !lev.fired && lev.moved < 8 && performance.now() - lev.downAt < 400) pull(); // a tap pulls it for you
      else if (lev.th > 0.3) play("slots.spring");
    };
    stage.addEventListener("pointerup", (e) => release(e, false));
    stage.addEventListener("pointercancel", (e) => release(e, true));
    // capture can also be lost without a pointerup (e.g. the window loses focus mid-drag): let go of the lever
    stage.addEventListener("lostpointercapture", (e) => release(e, true));
    stage.addEventListener("pointerleave", () => {
      st.hoverLever = false;
      root.classList.remove("sl-grab");
    });

    // ---------------------------------------------------------- drawing
    function drawBackdrop(g) {
      const c = L.cab, u = L.u, a = st.glow;
      const rgb = st.res?.kind === "win" ? RGB.lime : reels[2].tense ? RGB.mag : RGB.vio;
      const cx = c.x + c.w / 2, cy = c.y + c.h * 0.42;
      const gr = g.createRadialGradient(cx, cy, u * 0.2, cx, cy, u * 1.05);
      gr.addColorStop(0, `rgba(${rgb},${(0.2 * a).toFixed(3)})`);
      gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, s.w, s.h);
      g.save();
      g.translate(cx, c.y + c.h + u * 0.01);
      g.scale(1, 0.14);
      const fg = g.createRadialGradient(0, 0, 0, 0, 0, u * 0.62);
      fg.addColorStop(0, `rgba(${rgb},${(0.35 * a).toFixed(3)})`);
      fg.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = fg;
      g.beginPath();
      g.arc(0, 0, u * 0.62, 0, TAU);
      g.fill();
      g.restore();
    }
    function drawNeon(g, now) {
      const c = L.cab, u = L.u, red = RM.matches;
      const win = st.res?.kind === "win", tense = reels[2].tense;
      const rgb = win ? RGB.lime : tense ? RGB.mag : RGB.vio;
      const beat = tense && !red ? 0.6 + 0.4 * Math.exp(-(now - st.beatAt) / 220) : 1;
      const a = st.glow * beat;
      g.save();
      g.globalCompositeOperation = "lighter";
      rrect(g, c.x - 1, c.y - 1, c.w + 2, c.h + 2, c.r + 1);
      g.lineWidth = u * 0.02;
      g.strokeStyle = `rgba(${rgb},${(0.12 * a).toFixed(3)})`;
      g.stroke();
      g.lineWidth = Math.max(1.5, u * 0.005);
      g.strokeStyle = `rgba(${rgb},${(0.55 * a).toFixed(3)})`;
      g.stroke();
      g.restore();
    }
    function drawReels(g, now) {
      const { rl, Rd, SZ } = L, img = sprites.img, red = RM.matches;
      const span = Math.ceil((PHIMAX + TH) / TH);
      for (let i = 0; i < 3; i++) {
        const R = reels[i], r = rl[i];
        g.save();
        g.beginPath();
        g.rect(r.x, r.y, r.w, r.h);
        g.clip();
        const blurA = red ? 0 : clamp((R.v - 5) / 9, 0, 1);
        const k0 = Math.floor(R.pos) - span, k1 = Math.ceil(R.pos) + span;
        const ck = Math.round(R.pos), settled = Math.abs(R.pos - ck) < 0.3;
        // seams between symbols, crowding together toward the edges of the drum
        if (blurA < 0.95) {
          g.strokeStyle = `rgba(164,92,255,${(0.32 * (1 - blurA)).toFixed(3)})`;
          g.lineWidth = 1;
          g.beginPath();
          for (let k = k0; k <= k1; k++) {
            const a = (R.pos - k) * TH + TH / 2;
            if (Math.abs(a) >= PHIMAX) continue;
            const y = r.cy + Rd * Math.sin(a);
            g.moveTo(r.x + 2, y);
            g.lineTo(r.x + r.w - 2, y);
          }
          g.stroke();
        }
        for (let k = k0; k <= k1; k++) {
          const phi = (R.pos - k) * TH;
          if (Math.abs(phi) > PHIMAX + TH / 2) continue;
          const a0 = Math.max(-1.5707, phi - TH / 2), a1 = Math.min(1.5707, phi + TH / 2);
          const y0 = r.cy + Rd * Math.sin(a0), y1 = r.cy + Rd * Math.sin(a1), hh = y1 - y0;
          if (hh < 0.5) continue;
          const id = symOf(i, k), sp = img[id], cy = (y0 + y1) / 2;
          const ww = SZ * (0.88 + 0.12 * Math.cos(phi));
          const hot = k === ck && settled ? R.hotA : 0;
          let sc = 1;
          if (hot > 0.01) {
            const pulse = red ? 0.5 : 0.5 + 0.5 * Math.sin(now / 120 + i);
            sc = 1 + hot * (0.04 + 0.08 * pulse);
            g.globalCompositeOperation = "lighter";
            g.globalAlpha = hot * (0.35 + 0.35 * pulse);
            const gs = SZ * 1.7;
            g.drawImage(glows[SRGB[id]], r.cx - gs / 2, cy - gs / 2, gs, gs);
            g.globalCompositeOperation = "source-over";
          }
          if (blurA < 1) {
            g.globalAlpha = 1 - blurA;
            g.drawImage(sp.sharp, r.cx - (ww * sc) / 2, cy - (hh * sc) / 2, ww * sc, hh * sc);
          }
          if (blurA > 0) {
            g.globalAlpha = blurA;
            const bh = hh * 1.5;
            g.drawImage(sp.blur, r.cx - ww / 2, cy - bh / 2, ww, bh);
          }
          g.globalAlpha = 1;
        }
        // focus on a win by dimming the other reels; with reduced motion a waiting reel just dims
        const dimA = Math.max(R.dimA * 0.45, red && R.mode === "spin" ? 0.5 : 0);
        if (dimA > 0.01) {
          g.fillStyle = `rgba(4,2,10,${dimA.toFixed(3)})`;
          g.fillRect(r.x, r.y, r.w, r.h);
        }
        g.restore();
      }
    }
    function drawReelFx(g, now) {
      const { rl, SZ, u } = L, red = RM.matches;
      g.save();
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < 3; i++) {
        const R = reels[i], r = rl[i];
        if (R.flash > 0.01) {
          g.fillStyle = `rgba(255,248,230,${(0.16 * R.flash).toFixed(3)})`;
          g.fillRect(r.x, r.cy - SZ / 2, r.w, SZ);
        }
        if (R.hotA > 0.02) {
          const id = symOf(i, Math.round(R.pos)), pulse = red ? 0.75 : 0.55 + 0.45 * Math.sin(now / 120 + i);
          rrect(g, r.x + 3, r.cy - SZ * 0.53, r.w - 6, SZ * 1.06, u * 0.02);
          g.lineWidth = Math.max(2, u * 0.007);
          g.strokeStyle = `rgba(${SRGB[id]},${(R.hotA * pulse).toFixed(3)})`;
          g.stroke();
          g.lineWidth = Math.max(5, u * 0.02);
          g.strokeStyle = `rgba(${SRGB[id]},${(0.18 * R.hotA * pulse).toFixed(3)})`;
          g.stroke();
        }
        if (R.tense) {
          const beat = Math.exp(-(now - st.beatAt) / 220);
          const rgb = red || R.tense === 1 ? RGB.mag : Math.floor(now / 160) % 2 ? RGB.cyan : RGB.mag;
          const a = red ? 0.55 : 0.3 + 0.5 * beat;
          rrect(g, r.x + 1, r.y + 1, r.w - 2, r.h - 2, u * 0.012);
          g.lineWidth = Math.max(2, u * 0.008);
          g.strokeStyle = `rgba(${rgb},${a.toFixed(3)})`;
          g.stroke();
          g.fillStyle = lin(g, r.x, 0, r.x + r.w, 0, [[0, `rgba(${rgb},${(0.28 * a).toFixed(3)})`], [0.22, `rgba(${rgb},0)`], [0.78, `rgba(${rgb},0)`], [1, `rgba(${rgb},${(0.28 * a).toFixed(3)})`]]);
          g.fillRect(r.x, r.y, r.w, r.h);
        }
      }
      g.restore();
    }
    function drawPayline(g, now) {
      const { win, rl, u } = L, y = rl[0].cy, red = RM.matches, res = st.res;
      let rgb = RGB.mag, a = 0.5, line = 0;
      if (res?.kind === "win") { rgb = RGB.lime; a = red ? 0.9 : 0.7 + 0.3 * Math.sin(now / 110); line = 1; }
      else if (res?.kind === "ret") { rgb = RGB.gold; a = 0.65; line = 0.6; }
      else if (reels[2].tense) { rgb = RGB.gold; a = red ? 0.7 : 0.45 + 0.55 * Math.exp(-(now - st.beatAt) / 260); line = 0.5; }
      g.save();
      g.globalCompositeOperation = "lighter";
      if (line) {
        g.beginPath();
        g.moveTo(win.x - u * 0.01, y);
        g.lineTo(win.x + win.w + u * 0.01, y);
        g.lineWidth = Math.max(6, u * 0.022);
        g.strokeStyle = `rgba(${rgb},${(0.16 * a * line).toFixed(3)})`;
        g.stroke();
        g.lineWidth = Math.max(1.5, u * 0.005);
        g.strokeStyle = `rgba(${rgb},${(0.85 * a * line).toFixed(3)})`;
        g.stroke();
      }
      const as = Math.max(5, u * 0.02);
      g.fillStyle = `rgba(${rgb},${Math.min(1, a + 0.2).toFixed(3)})`;
      for (const [x, dir] of [[win.x - u * 0.004, 1], [win.x + win.w + u * 0.004, -1]]) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x - dir * as * 1.2, y - as * 0.75);
        g.lineTo(x - dir * as * 1.2, y + as * 0.75);
        g.closePath();
        g.fill();
      }
      g.restore();
    }
    function drawBulbs(g, now) {
      const { bulbs, br } = L, red = RM.matches, t = now / 1000, res = st.res;
      const win = res?.kind === "win" && now < res.until, tense = reels[2].tense, spin = spinning();
      const beat = Math.exp(-(now - st.beatAt) / 200), gs = br * 7;
      for (const b of bulbs) {
        let on, rgb;
        if (red) { on = 0.8; rgb = win ? RGB.lime : RGB.gold; }
        else if (win && res.three) { on = (b.i + Math.floor(t * 14)) % 3 ? 1 : 0.15; rgb = RAINBOW[(b.i + Math.floor(t * 6)) % RAINBOW.length]; }
        else if (win) { on = (b.i + Math.floor(t * 6)) % 2 ? 1 : 0.2; rgb = b.i % 2 ? RGB.lime : RGB.gold; }
        else if (tense) { on = 0.2 + 0.8 * beat; rgb = b.i % 2 ? RGB.mag : RGB.cyan; }
        else if (spin) { on = mod(b.i - t * 22, 5) < 2 ? 1 : 0.12; rgb = b.grp ? RGB.lime : RGB.gold; } // chase runs fast while spinning
        else { on = mod(b.i - t * 4, 8) < 3 ? 0.85 : 0.18; rgb = RGB.gold; }
        b.on = on;
        b.rgb = rgb;
      }
      g.save();
      g.globalCompositeOperation = "lighter";
      for (const b of bulbs) {
        if (b.on < 0.05) continue;
        g.globalAlpha = b.on * 0.8;
        g.drawImage(glows[b.rgb], b.x - gs / 2, b.y - gs / 2, gs, gs);
      }
      g.restore();
      g.fillStyle = "#fff8e6";
      for (const b of bulbs) {
        if (b.on < 0.3) continue;
        g.globalAlpha = b.on;
        g.beginPath();
        g.arc(b.x, b.y, br * 0.8, 0, TAU);
        g.fill();
      }
      g.globalAlpha = 1;
    }
    function statusText() {
      const t = shell.st?.textContent || "";
      let m;
      if ((m = t.match(/drand round (\d+) \(~(\d+)s\)/))) return `SPINNING · ~${m[2]}s`;
      if (/drand round \d+ is out/.test(t)) return "SETTLING…";
      if (/Locking/i.test(t)) return "SPINNING…";
      return "";
    }
    function currentMsg(now) {
      if (st.flash && now < st.flash.until) return st.flash;
      if (st.tmsg) return st.tmsg;
      if (st.res) return st.res.msg;
      if (st.revealing) return null;
      if (pend.size || spinning()) return { text: statusText() || "GOOD LUCK!", col: DIA };
      if (!st.everSpun) return { text: FINE.matches ? "PULL THE LEVER · OR PRESS SPACE" : "PULL THE LEVER TO SPIN", col: DIM };
      return null;
    }
    function drawMsg(g, now) {
      const m = L.msg, u = L.u, cur = currentMsg(now);
      // one pip per bet in flight
      const pr = Math.max(2.5, m.h * 0.13), pg = pr * 3, n = Math.min(3, shell.inflight || 0);
      const px0 = m.x + m.w - pr * 2 - pg * 2 - Math.max(6, u * 0.012);
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        g.arc(px0 + pr + i * pg, m.y + m.h / 2, pr, 0, TAU);
        g.fillStyle = i < n ? LIME : "rgba(198,240,0,.14)";
        g.fill();
      }
      if (!cur?.text) return;
      const avail = px0 - m.x - Math.max(8, u * 0.02) * 2;
      let fs = clamp(m.h * 0.54, 10.5, 40);
      g.font = `800 ${fs}px ${BODY}`;
      const tw = g.measureText(cur.text).width;
      if (tw > avail) { fs = Math.max(9, (fs * avail) / tw); g.font = `800 ${fs}px ${BODY}`; }
      g.save();
      g.beginPath();
      g.rect(m.x, m.y, px0 - m.x - 4, m.h);
      g.clip();
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.globalAlpha = cur.blink && !RM.matches ? 0.65 + 0.35 * Math.sin(now / 90) : 1;
      g.fillStyle = cur.col;
      g.fillText(cur.text, m.x + (px0 - m.x) / 2, m.y + m.h / 2 + 1);
      g.restore();
    }
    function drawLeds(g, now) {
      for (const b of L.leds) {
        const txt = b.label === "CREDIT" ? meterText(CR, now) : b.label === "WIN" ? meterText(WN, now) : betText();
        if (b.key !== txt || !b.cv) { b.cv = ledImage(b.cv, b.dw, b.dh, L.d, txt, b.rgb); b.key = txt; }
        let a = 1;
        if (b.label === "WIN" && st.res?.kind === "win" && !RM.matches) {
          const k = now - WN.t0 - WN.dur; // blink a few times once the roll-up lands
          if (k > 0 && k < 1200) a = Math.floor(k / 150) % 2 ? 0.45 : 1;
        }
        g.globalAlpha = a;
        g.drawImage(b.cv, b.dx, b.dy, b.dw, b.dh);
        g.globalAlpha = 1;
      }
    }
    function drawLever(g, now) {
      const { lv, u } = L;
      const hint = !st.everSpun && !lev.held && !RM.matches && now - t00 > 1500;
      const th = lev.th + (hint ? 0.07 * Math.pow(Math.max(0, Math.sin((now - t00) / 600)), 16) : 0);
      const a = th * SWING, sa = Math.sin(a), ca = Math.cos(a);
      const sc = 1 + 0.34 * Math.max(0, sa); // the knob swings toward you as it comes down
      const kx = lv.px + lv.L * 0.07 * sa, ky = lv.py - lv.L * ca, kr = lv.kr * sc;
      st.knob = { x: kx, y: ky + st.jolt, r: kr };
      const dx = kx - lv.px, dy = ky - lv.py, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
      const w0 = Math.max(2.5, u * 0.013), w1 = Math.max(2, u * 0.009 * sc);
      g.beginPath();
      g.moveTo(lv.px + nx * w0, lv.py + ny * w0);
      g.lineTo(kx + nx * w1, ky + ny * w1);
      g.lineTo(kx - nx * w1, ky - ny * w1);
      g.lineTo(lv.px - nx * w0, lv.py - ny * w0);
      g.closePath();
      g.fillStyle = lin(g, lv.px + nx * w0, lv.py + ny * w0, lv.px - nx * w0, lv.py - ny * w0, STEEL);
      g.fill();
      const hr = Math.max(5, u * 0.03);
      const hg = g.createRadialGradient(lv.px - hr * 0.3, lv.py - hr * 0.35, hr * 0.1, lv.px, lv.py, hr);
      hg.addColorStop(0, "#f2f6ec");
      hg.addColorStop(0.55, "#949c8a");
      hg.addColorStop(1, "#22261b");
      g.fillStyle = hg;
      g.beginPath();
      g.arc(lv.px, lv.py, hr, 0, TAU);
      g.fill();
      const glow = hint ? 0.35 + 0.25 * Math.sin(now / 300) : st.hoverLever || lev.held ? 0.5 : 0;
      if (glow > 0) {
        const gs = kr * 5;
        g.save();
        g.globalCompositeOperation = "lighter";
        g.globalAlpha = glow;
        g.drawImage(glows[RGB.mag], kx - gs / 2, ky - gs / 2, gs, gs);
        g.restore();
      }
      const kg = g.createRadialGradient(kx - kr * 0.35, ky - kr * 0.4, kr * 0.08, kx, ky, kr);
      kg.addColorStop(0, "#ffd3ee");
      kg.addColorStop(0.35, MAG);
      kg.addColorStop(1, "#5c0631");
      g.fillStyle = kg;
      g.beginPath();
      g.arc(kx, ky, kr, 0, TAU);
      g.fill();
      g.fillStyle = "rgba(255,255,255,.7)";
      g.beginPath();
      g.ellipse(kx - kr * 0.33, ky - kr * 0.42, kr * 0.3, kr * 0.17, -0.5, 0, TAU);
      g.fill();
    }

    // ---------------------------------------------------------- frame
    function update(dt, now) {
      updLever(dt, now);
      const f = RM.matches ? 1 : Math.min(1, dt * 8);
      for (let i = 0; i < 3; i++) {
        const R = reels[i];
        updReel(R, i, dt, now);
        R.hotA += (R.hot - R.hotA) * f;
        R.dimA += (R.dim - R.dimA) * f;
        R.flash = Math.max(0, R.flash - dt * 3.5);
      }
      // queued bets whose results are not in yet: spin again once the last result has been seen
      if (!st.revealing && pend.size && !spinning() && holdOver(now, st.turbo)) spinUp(st.turbo);
      if (!RM.matches && !quiet() && now - st.whirrAt > 330 && reels.some((R) => R.mode === "spin" && R.v > 8)) {
        st.whirrAt = now;
        play("slots.whirr");
      }
      st.jv += (-520 * st.jolt - 20 * st.jv) * dt;
      st.jolt += st.jv * dt;
      const gt = st.res?.kind === "win" && now < st.res.until ? 1 : reels[2].tense ? 0.85 : spinning() ? 0.6 : 0.35;
      st.glow += (gt - st.glow) * Math.min(1, dt * 4);
      // CREDIT follows the real balance whenever nothing is in play (after a pause long enough for
      // app.js's refreshBalance() to bring in the payout, so it never dips and comes back)
      if (!st.revealing && !pend.size && now - st.lastStop > 2500 && api.S?.balance != null) {
        let b = null;
        try { b = BigInt(api.S.balance); } catch {}
        if (b != null && b !== CR.to) retarget(CR, b, CR.to == null ? 0 : 600);
      }
      if (WN.tick && now - WN.t0 < WN.dur && !quiet()) play("slots.count");
      updCoins(dt);
      const res = st.res;
      if (res?.kind === "win" && now < res.until && !RM.matches) {
        for (const i of res.reels) {
          if (Math.random() >= dt * 16) continue;
          const r = L.rl[i], a = Math.random() * TAU, rad = L.SZ * (0.4 + Math.random() * 0.25);
          spawnP({ x: r.cx + Math.cos(a) * rad, y: r.cy + Math.sin(a) * rad * 0.9, vx: 0, vy: -L.u * 0.05, gr: 0, life: 0, max: 0.45 + Math.random() * 0.4, size: L.u * (0.01 + Math.random() * 0.012), rgb: Math.random() < 0.5 ? RGB.white : SRGB[res.sym[i]], rot: Math.random() * TAU, vr: 2 });
        }
      }
    }
    function render(now, dt) {
      const g = s.g;
      g.clearRect(0, 0, s.w, s.h);
      drawBackdrop(g);
      g.save();
      if (Math.abs(st.jolt) > 0.05) g.translate(0, st.jolt);
      g.drawImage(under.cv, under.x, under.y, under.w, under.h);
      drawNeon(g, now);
      drawReels(g, now);
      g.drawImage(over.cv, over.x, over.y, over.w, over.h);
      drawReelFx(g, now);
      drawPayline(g, now);
      drawBulbs(g, now);
      drawMsg(g, now);
      drawLeds(g, now);
      drawCoins(g);
      drawLever(g, now);
      g.restore();
      drawParticles(g, dt);
    }

    // ---------------------------------------------------------- Shell contract
    const game = {
      key: "slots", auto: true, concurrent: false,
      maxMult: () => 333.33,
      params: () => "0x",
      anticipate(n, turbo) {
        const now = performance.now();
        const stake = toWei(shell.stake.value);
        pend.set(n, { stake });
        if (CR.to == null && api.S?.balance != null) {
          try { CR.to = BigInt(api.S.balance); CR.from = Number(CR.to); CR.dur = 0; } catch {}
        }
        if (CR.to != null) retarget(CR, CR.to > stake ? CR.to - stake : 0n, 260);
        st.everSpun = true;
        st.turbo = !!turbo;
        st.flash = null;
        if (!quiet()) play("lever");
        if (!lev.held) lev.forceUntil = now + (turbo ? 90 : 150); // the lever pulls itself for Space / Spin / auto
        else if (lev.touch) try { navigator.vibrate?.(12); } catch {}
        // auto-play lets the last result be read before the reels go again
        if (!st.revealing && reels.some((R) => R.mode !== "spin") && (!shell.auto || holdOver(now, turbo))) spinUp(turbo);
      },
      async reveal(r, n, turbo) {
        let d = null;
        st.revealing = true;
        st.turbo = !!turbo;
        try {
          d = decode(r);
          const p = pend.get(n);
          pend.delete(n);
          if (p && CR.to != null && p.stake !== d.stake) { const v = CR.to + p.stake - d.stake; retarget(CR, v > 0n ? v : 0n, 0); }
          if (reels.some((R) => R.mode !== "spin")) {
            if (!spinning()) {
              const hold = Math.max(st.lastStop + holdMs(turbo), st.winHold) - performance.now();
              if (hold > 0) await sleep(hold);
            }
            spinUp(turbo);
          }
          const since = performance.now() - st.spinAt, minSpin = turbo ? 260 : 650;
          if (since < minSpin) await sleep(minSpin - since);
          // unknown stops (no event, no rand) never happen with a healthy dealer; if they do, the reels
          // settle silently on the last real result and showResult dims them rather than claim it
          const known = !!d.stops, stops = d.stops ?? st.lastStops;
          st.cur = known && d.ok ? d : null;
          const Td = turbo ? 0.17 : 0.5, K = 2.4, ob = turbo ? 0.09 : 0.17, gapMs = turbo ? 90 : 300, order = turbo ? 60 : 150;
          const lands = (p) => p.t0 + p.T * 1000 + order; // the next reel lands after this one
          const sy = d.j.s || [];
          const big = !!st.cur && sy[0] === ROCKET && sy[1] === ROCKET;
          const mild = !!st.cur && !turbo && sy[0] === CHERRY && sy[1] === CHERRY;
          const p0 = planStop(reels[0], stops[0], Td, K, ob, turbo, !known);
          await sleep(gapMs);
          const p1 = planStop(reels[1], stops[1], Td, K, ob, turbo, !known, lands(p0));
          let p2;
          if (big || mild) {
            // a pay is already locked in on reels 1-2: this hold happens every time, win or lose
            await sleep(Math.max(0, p1.t0 + p1.T * 1000 - performance.now()) + 60);
            await tension(big, turbo);
            p2 = planStop(reels[2], stops[2], big ? (turbo ? 0.5 : 1.55) : 0.9, big ? 3 : 2.8, ob, turbo, false, lands(p1));
          } else {
            await sleep(gapMs);
            p2 = planStop(reels[2], stops[2], Td, K, ob, turbo, !known, lands(p1));
          }
          await sleep(Math.max(0, p2.t0 + (p2.T + p2.B * 0.4) * 1000 - performance.now()));
          showResult(d, turbo);
          await sleep(turbo ? 90 : 280);
        } catch (e) {
          // never break the Shell's reveal chain; the settled result still reaches the feed.
          // Nothing is claimed on the reels: they wind down dimmed instead of spinning forever.
          console.warn("slots reveal", e);
          try {
            windDown(d?.stops ?? st.lastStops);
            reels.forEach((R) => { R.hot = 0; R.dim = 1; });
          } catch {}
        } finally {
          st.revealing = false;
          st.cur = null;
          st.tmsg = null;
          reels[2].tense = 0;
          st.lastStop = performance.now();
          if (d?.stops) st.lastStops = d.stops.slice();
        }
      },
      abort(n) {
        const p = pend.get(n);
        pend.delete(n);
        if (p && CR.to != null) retarget(CR, CR.to + p.stake, 260);
        if (pend.size || st.revealing || !reels.some((R) => R.mode === "spin")) return;
        // nothing was bet: wind the reels down onto the last real result, marked as void
        windDown(st.lastStops);
        st.flash = { text: "PLAY NOT PLACED", col: RED, until: performance.now() + 2600 };
        st.lastStop = performance.now();
        if (!disposed) play("slots.void");
      },
    };
    const shell = new Shell({ ctl, board, api, game, label: "Spin 🎰", extra: PAYTABLE });
    payEls = [...ctl.querySelectorAll(".g-slots-pay [data-k]")];

    const baseDispose = shell.dispose.bind(shell);
    shell.dispose = () => {
      disposed = true;
      s.dispose();
      P.length = 0;
      COINS.length = 0;
      baseDispose();
    };

    // stops once the board leaves the page OR the game is disposed (the lobby only hides the
    // stage, so stage.isConnected alone would keep this loop running there forever)
    ready = true;
    loop({ get isConnected() { return !disposed && stage.isConnected; } }, (dt, now) => {
      if (L.dirty) layout();
      if (!L.ok || !under) return;
      update(dt, now);
      render(now, dt);
    });
    return shell;
  },
};

export default slots;
