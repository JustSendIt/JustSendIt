// SendArcade game: coinflip. Mounted by app.js through the Shell (see ../shell.js).
//
// A thick, lit 3D coin drawn on a canvas. The instant you bet it is flicked
// off a launch pad and hovers there spinning (faster and brighter, with soft
// rising pulses) while the drand round is pending. When the settled result
// arrives it drops, smacks the pad, hops, wobbles and rests on the face the
// contract computed: BigInt(r.rand) & 1n (0 heads, 1 tails). Win or loss is
// read only from r.payout. Streak ladder, outcome trail, on-board H / T picker.
// Turbo cuts the reveal to about a third; reduced motion keeps the coin on the
// pad and drops particles, rings, trails and shake.
import { Shell, surface, sleep, h, E, loop, ease, seg, range } from "./util.js";
import { play, register, note } from "../sfx.js";

// ------------------------------------------------------------------ sounds
// thumb flick (metal ring) + the coin rising
register("coinflip.toss", () => [
  { v: "bell", f: 3150, ratio: 2.76, index: 1.3, g: 0.035, d: 0.28, wet: 0.4 },
  { v: "whoosh", at: 0.02, f0: 600, f1: 3600, d: 0.42, g: 0.045 },
]);
// an energy pulse leaves the pad while the coin hovers (rises in pitch as the wait goes on)
register("coinflip.pulse", (step = 0) => [
  { v: "bell", n: note(step), g: 0.022, d: 0.5, ratio: 2, index: 0.6, wet: 0.55 },
  { v: "whoosh", f0: 240, f1: 820, d: 0.38, g: 0.014 },
], 200);
// the coin is released and falls
register("coinflip.drop", (dur = 0.6) => [{ v: "whoosh", f0: 3000, f1: 480, d: Math.max(0.2, dur), g: 0.04 }]);
// impact on the pad; with `full`, the two hops and the settling wobble rattle, timed to the animation
register("coinflip.land", (d1 = 0.24, d2 = 0.14, full = true) => {
  const out = [
    { v: "thump", f0: 230, f1: 85, g: 0.13, d: 0.2 },
    { v: "bell", f: 2860, ratio: 2.76, index: 2, g: 0.05, d: 0.42, wet: 0.45 },
    { v: "bell", at: 0.008, f: 4280, ratio: 1.41, index: 1.1, g: 0.03, d: 0.55, pan: 0.2 },
  ];
  if (full) out.push(
    { v: "bell", at: d1, f: 3240, ratio: 2.76, index: 1.5, g: 0.03, d: 0.24 },
    { v: "bell", at: d1 + d2, f: 3620, ratio: 2.76, index: 1.4, g: 0.018, d: 0.2 },
    { v: "rattle", at: d1 + d2 + 0.04, count: 8, gap: 0.055, slow: -0.085, f: 2400, g: 0.022 },
  );
  return out;
});
// a cancelled bet: the coin just floats back down
register("coinflip.thud", () => [{ v: "thump", f0: 170, f1: 90, g: 0.06, d: 0.14 }]);
// a streak rung lights (delay = the spark's flight from the coin to the rung)
register("coinflip.rung", (step = 1, delay = 0, milestone = false) => [
  { v: "pluck", at: delay, n: note(step + 3), g: 0.06, d: 0.24 },
  { v: "bell", at: delay + 0.05, n: note(step + 8), g: 0.03, d: 0.5, ratio: 2, index: 0.8 },
].concat(milestone ? [84, 88, 91, 96].map((n, i) => ({ v: "pluck", at: delay + 0.1 + i * 0.05, n, g: 0.06, d: 0.25 })) : []));
// the streak ladder drains
register("coinflip.break", () => [{ v: "pop", f0: 620, f1: 170, g: 0.05, d: 0.26 }, { v: "rattle", at: 0.04, count: 4, gap: 0.04, f: 900, g: 0.02 }]);

// ------------------------------------------------------------------ constants
const TAU = Math.PI * 2;
const TILT = 0.38; // rest pose: the near rim shows, like a thick coin lying on the pad
const [LX, LY, LZ] = (() => { const v = [-0.35, -0.75, 0.55], m = Math.hypot(...v); return v.map((x) => x / m); })();
const RM = matchMedia("(prefers-reduced-motion: reduce)");
const FINE = matchMedia("(hover: hover) and (pointer: fine)");
const WIN = "#c6f000", LOSE = "#ff5d5d", TEXT = "#f2f6ec", DIM = "#b6beac", MUTE = "#949c8a";
const DISP = `'Luckiest Guy', Impact, system-ui, sans-serif`;
const BODY = `Rubik, system-ui, -apple-system, 'Segoe UI', sans-serif`;
const EMOJI = `"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
const SIDES = [
  { name: "HEADS", label: "Heads", word: "heads", glyph: "S", key: "H", col: "#ffb340", rgb: "255,179,64" },
  { name: "TAILS", label: "Tails", word: "tails", glyph: "🚀", key: "T", col: "#a45cff", rgb: "164,92,255" },
];
const STARS = [[-0.56, -0.3, 0.035], [0.5, -0.52, 0.03], [0.62, 0.32, 0.026], [-0.36, 0.6, 0.03], [0.08, -0.74, 0.022], [-0.72, 0.12, 0.02], [0.3, 0.7, 0.022]];
const BEST_KEY = "sa:coinflip:best";
const MAXP = 220;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// cubic Hermite: angle at s in [0,1] from (th0, slope m0) to (thT, slope m1)
const herm = (p, s) => {
  const s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * p.th0 + (s3 - 2 * s2 + s) * p.m0 + (-2 * s3 + 3 * s2) * p.thT + (s3 - s2) * p.m1;
};

function star4(g, x, y, r, rot = 0) {
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = rot + (i * Math.PI) / 4, rr = i % 2 ? r * 0.24 : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.fill();
}

/** Pre-render one coin face (0 heads, 1 tails) to an offscreen canvas `px` wide. */
function faceArt(side, px) {
  const c = document.createElement("canvas");
  c.width = c.height = px;
  const g = c.getContext("2d"), r = px / 2;
  g.translate(r, r);
  const disc = (rad, fill, x = 0, y = 0) => { g.fillStyle = fill; g.beginPath(); g.arc(x, y, rad, 0, TAU); g.fill(); };
  const lin = (x0, y0, x1, y1, stops) => { const gr = g.createLinearGradient(x0, y0, x1, y1); for (const [o, col] of stops) gr.addColorStop(o, col); return gr; };
  const rad = (fx, fy, r0, r1, stops) => { const gr = g.createRadialGradient(fx, fy, r0, 0, 0, r1); for (const [o, col] of stops) gr.addColorStop(o, col); return gr; };
  const centred = (txt) => {
    const m = g.measureText(txt);
    const dx = m.actualBoundingBoxLeft != null ? (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2 : 0;
    const dy = m.actualBoundingBoxAscent != null ? (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 : 0;
    return [dx, dy];
  };
  // raised lip, lit from the top left, and its inner bevel falling away
  disc(r, lin(-r, -r, r, r, [[0, "#fff6d2"], [0.3, "#ffc65e"], [0.7, "#e0860f"], [1, "#7a4300"]]));
  disc(r * 0.89, lin(-r, -r, r, r, [[0, "#7a4300"], [0.55, "#d98b1a"], [1, "#ffe7a3"]]));
  // the field and a ring of beads
  const fr = r * 0.85;
  disc(fr, rad(-fr * 0.35, -fr * 0.42, fr * 0.04, fr * 1.05, [[0, "#fff1bd"], [0.45, "#ffc152"], [1, "#cf7a0c"]]));
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * TAU, bx = Math.cos(a) * fr * 0.9, by = Math.sin(a) * fr * 0.9, br = fr * 0.034;
    disc(br, "#94560a", bx, by);
    disc(br * 0.5, "#ffe9b0", bx - br * 0.3, by - br * 0.3);
  }
  // enamel inlay in a gold bezel: ink for heads, violet for tails
  const er = fr * 0.76;
  disc(er + r * 0.035, lin(-er, -er, er, er, [[0, "#7a4300"], [1, "#fff1bd"]]));
  disc(er, side
    ? rad(-er * 0.3, -er * 0.4, er * 0.05, er, [[0, "#9a5cff"], [0.55, "#4a1a9e"], [1, "#1c0848"]])
    : rad(-er * 0.3, -er * 0.4, er * 0.05, er, [[0, "#2c3322"], [0.6, "#0c0e09"], [1, "#050604"]]));
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  if (side) {
    for (const [sx, sy, sr] of STARS) disc(er * sr, "rgba(159,224,255,.85)", er * sx, er * sy);
    g.font = `${Math.round(er * 1.02)}px ${EMOJI}`;
    const [dx, dy] = centred("🚀");
    g.shadowColor = "rgba(0,0,0,.55)";
    g.shadowBlur = er * 0.12;
    g.shadowOffsetY = er * 0.05;
    g.fillText("🚀", dx, dy);
  } else {
    g.font = `${Math.round(er * 1.45)}px ${DISP}`;
    const [dx, dy] = centred("S");
    g.lineJoin = "round";
    g.shadowColor = "rgba(255,179,64,.65)";
    g.shadowBlur = er * 0.28;
    g.fillStyle = lin(0, -er * 0.6, 0, er * 0.6, [[0, "#fff4c8"], [0.5, "#ffb340"], [1, "#e07b00"]]);
    g.fillText("S", dx, dy);
    g.shadowBlur = 0;
    g.shadowColor = "rgba(0,0,0,0)";
    g.lineWidth = Math.max(1, er * 0.045);
    g.strokeStyle = "rgba(70,36,0,.9)";
    g.strokeText("S", dx, dy);
    g.fillStyle = "#c6f000";
    star4(g, er * 0.55, -er * 0.44, er * 0.09);
    star4(g, -er * 0.52, er * 0.47, er * 0.065);
  }
  g.shadowBlur = 0;
  g.shadowOffsetY = 0;
  g.shadowColor = "rgba(0,0,0,0)";
  // glassy gloss on the enamel
  g.save();
  g.beginPath(); g.arc(0, 0, er, 0, TAU); g.clip();
  g.fillStyle = lin(0, -er, 0, er * 0.1, [[0, "rgba(255,255,255,.22)"], [1, "rgba(255,255,255,0)"]]);
  g.beginPath(); g.ellipse(-er * 0.15, -er * 0.5, er * 0.95, er * 0.55, -0.35, 0, TAU); g.fill();
  g.restore();
  g.lineWidth = Math.max(1, r * 0.02);
  g.strokeStyle = "rgba(90,48,0,.8)";
  g.beginPath(); g.arc(0, 0, r - g.lineWidth / 2, 0, TAU); g.stroke();
  return c;
}

/**
 * Draw the coin as a real solid: a reeded, lit rim (cylinder strips facing
 * the viewer) plus the visible face mapped by the same rotation. th = flip
 * about the horizontal axis, psi = tilt about the vertical, roll = in-plane.
 */
function drawCoin(g, img, x, y, R, th, psi, roll, light = 1) {
  if (R < 0.5) return;
  const ct = Math.cos(th), st = Math.sin(th), cp = Math.cos(psi), sp = Math.sin(psi), cr = Math.cos(roll), sr = Math.sin(roll);
  const a01 = sp * st, a02 = sp * ct;
  const m00 = cr * cp, m01 = cr * a01 - sr * ct, m02 = cr * a02 + sr * st;
  const m10 = sr * cp, m11 = sr * a01 + cr * ct, m12 = sr * a02 - cr * st;
  const m20 = -sp, m21 = cp * st, m22 = cp * ct;
  const half = R * 0.085, ox = m02 * half, oy = m12 * half;
  const front = m22 >= 0, sg = front ? 1 : -1;
  // rim
  const N = 56;
  g.lineWidth = 1;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * TAU, a1 = ((i + 1) / N) * TAU, am = (a0 + a1) / 2;
    const cm = Math.cos(am), sm = Math.sin(am), nz = cm * m20 + sm * m21;
    if (nz <= 0) continue;
    const nx = cm * m00 + sm * m01, ny = cm * m10 + sm * m11;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const x0 = x + R * (c0 * m00 + s0 * m01), y0 = y + R * (c0 * m10 + s0 * m11);
    const x1 = x + R * (c1 * m00 + s1 * m01), y1 = y + R * (c1 * m10 + s1 * m11);
    const d = Math.max(0, nx * LX + ny * LY + nz * LZ), sp10 = d ** 10;
    const k = (0.4 + 0.8 * d + 0.55 * sp10) * (i & 1 ? 0.78 : 1) * light;
    g.fillStyle = g.strokeStyle = `rgb(${Math.min(255, 226 * k) | 0},${Math.min(255, 150 * k) | 0},${Math.min(255, 40 * k + 60 * sp10) | 0})`;
    g.beginPath();
    g.moveTo(x0 + ox, y0 + oy); g.lineTo(x1 + ox, y1 + oy); g.lineTo(x1 - ox, y1 - oy); g.lineTo(x0 - ox, y0 - oy);
    g.closePath();
    g.fill();
    g.stroke();
  }
  // visible face, with light falling off away from the lamp and a sheen that sweeps as it turns
  const nx = sg * m02, ny = sg * m12, nz = sg * m22, ndl = nx * LX + ny * LY + nz * LZ;
  g.save();
  g.transform(m00, m10, sg * m01, sg * m11, x + sg * ox, y + sg * oy);
  g.beginPath(); g.arc(0, 0, R, 0, TAU); g.clip();
  g.drawImage(front ? img[0] : img[1], -R, -R, R * 2, R * 2);
  const dark = clamp(0.5 - 0.62 * ndl, 0, 0.6) + (1 - light) * 0.4;
  if (dark > 0.01) { g.fillStyle = `rgba(20,8,0,${dark})`; g.fillRect(-R, -R, R * 2, R * 2); }
  const spec = Math.max(0, ndl) ** 2 * 0.3 * light, p = 0.3 + 0.9 * (ny + 0.37) + 0.7 * nx;
  if (spec > 0.01 && p > -0.25 && p < 1.25) {
    const gr = g.createLinearGradient(-R, -R, R, R);
    gr.addColorStop(clamp(p - 0.2, 0, 1), "rgba(255,255,255,0)");
    gr.addColorStop(clamp(p, 0, 1), `rgba(255,250,225,${spec})`);
    gr.addColorStop(clamp(p + 0.2, 0, 1), "rgba(255,255,255,0)");
    g.fillStyle = gr;
    g.fillRect(-R, -R, R * 2, R * 2);
  }
  g.restore();
}

// =================================================================== COINFLIP
const coinflip = {
  key: "coinflip", icon: "💰", tag: "50/50", blurb: "Heads or tails. Call it for 1.98×.", rtp: "99% back",
  mount({ ctl, board, api }) {
    let side = 0;
    // set by dispose(): app.js only hides the stage when going back to the lobby, so the
    // board can stay connected; the frame loop and every sound must stop here too
    let cleaned = false;
    const sfx = (name, ...args) => { if (!cleaned) play(name, ...args); };
    const root = h(`<div class="g-coinflip">
      <div class="surface cf-stage"></div>
      <div class="cf-trail" aria-hidden="true"></div>
      <div class="cf-ladder" aria-hidden="true">
        <div class="cf-lh"><span class="cf-lt">STREAK</span><b class="cf-ln">0</b></div>
        <ol class="cf-rungs">${range(1, 10).map((i) => `<li class="cf-rung${i % 5 ? "" : " cf-ms"}">${i}</li>`).join("")}</ol>
        <div class="cf-best">BEST<b>0</b></div>
      </div>
      <div class="cf-bottom">
        <div class="cf-pick" role="radiogroup" aria-label="Your call">${SIDES.map((sd, i) =>
          `<button type="button" class="cf-pk ${i ? "cf-t" : "cf-h"}" data-v="${i}" role="radio" aria-checked="false"><span class="cf-ic">${sd.glyph}</span><span class="cf-tx">${sd.label}</span><kbd>${sd.key}</kbd></button>`).join("")}</div>
      </div>
      <div class="cf-sr" role="status" aria-live="polite"></div>
    </div>`);
    board.append(root);
    const q = (sel) => root.querySelector(sel);
    const stage = q(".cf-stage"), trailEl = q(".cf-trail"), ladderEl = q(".cf-ladder"), bottomEl = q(".cf-bottom"), srEl = q(".cf-sr");
    const lnEl = q(".cf-ln"), bestEl = q(".cf-best b");
    const rungEls = [...root.querySelectorAll(".cf-rung")], pickEls = [...root.querySelectorAll(".cf-pk")];

    // ---------------------------------------------------------- layout
    const L = { ok: false, w: 1, H: 1, cx: 0, R: 40, fs1: 18, fs2: 12, padRx: 60, padRy: 14, yPad: 0, yRest: 0, yHor: 0, apex: 0, labelY: 0 };
    let faces = null, trailW = "";
    const s = surface(stage, () => layout());
    s.cv.setAttribute("aria-hidden", "true");
    function layout() {
      const w = s.w, H = s.h, narrow = w < 600;
      root.classList.toggle("cf-narrow", narrow);
      const rr = root.getBoundingClientRect();
      let pickTop = bottomEl.getBoundingClientRect().top - rr.top;
      if (!(pickTop > 40)) pickTop = H - 64;
      const lad = narrow ? 0 : ladderEl.offsetWidth + 24;
      // the hovering coin's top sits at about aTop: keep it below the shell's result strip
      // (top ~32px) so the HUD never covers the coin during the wait, unless the board is very short
      const aTop = clamp(pickTop - 170, 8, 40);
      const aBot = Math.max(aTop + 90, Math.min(H, pickTop) - 8), ah = aBot - aTop;
      const R = clamp(Math.min((w - 2 * lad) * 0.2, ah * 0.19), 24, 300);
      const fs1 = clamp(R * 0.42, 16, 64), fs2 = clamp(R * 0.19, 12, 20);
      const padRx = R * 1.65, padRy = padRx * 0.24;
      const yPad = aBot - (fs1 + fs2 + 18) - padRy;
      const yRest = yPad - R * 1.02;
      Object.assign(L, {
        ok: true, w, H, cx: w / 2, R, fs1, fs2, padRx, padRy, yPad, yRest,
        yHor: yRest + R * 0.35, apex: clamp(yRest - aTop - R * 1.3, 0, ah * 0.55), labelY: yPad + padRy + fs1 + 4,
      });
      // the outcome trail (top left, level with the hovering coin) stops short of the coin
      const tw = `${Math.max(40, Math.floor(w / 2 - R * 1.3 - 18))}px`;
      if (tw !== trailW) root.style.setProperty("--cf-trail-w", (trailW = tw));
    }
    function ensureFaces() {
      const d = Math.min(2, devicePixelRatio || 1);
      const px = Math.min(1024, Math.max(64, Math.ceil((L.R * 2.5 * d) / 32) * 32));
      if (!faces || faces.px !== px) faces = { px, img: [faceArt(0, px), faceArt(1, px)] };
      return faces.img;
    }
    // redraw the faces once the display font has loaded
    document.fonts?.load?.(`64px 'Luckiest Guy'`)?.then(() => { faces = null; }, () => {});

    // ---------------------------------------------------------- state
    const pending = new Map(); // bet n -> { side, t } (anticipated, not yet revealed)
    const C = {
      mode: "rest", y: 0, vy: 0, th: TILT, om: 0, psi: 0, roll: 0, face: 0, restTh: TILT, plan: null, st: null,
      hoverT0: 0, energy: 0, pulseAt: 0, pulseStep: 0, lastImpact: -1e9, holdUntil: 0, revealing: false, call: 0,
      aura: 0, shake: 0, padFlash: 0, trail: [],
    };
    let label = { kind: "idle", t0: 0 };
    let streak = 0, best = 0, ladTok = 0, gridPhase = 0, frames = 0;
    try { best = Math.max(0, Math.floor(Number(localStorage.getItem(BEST_KEY)) || 0)); } catch {}
    bestEl.textContent = best;
    const P = [], RINGS = [];
    const quiet = () => !!(shell.turbo && shell.auto);
    const inFlight = () => C.mode === "hover" || C.mode === "land";
    const frontCall = () => (C.revealing ? C.call : pending.size ? pending.values().next().value.side : side);

    // ---------------------------------------------------------- effects
    const spawn = (p) => { if (!RM.matches && P.length < MAXP) P.push(p); };
    const ring = (rgb, dur, r0, r1, w, a, delay = 0) => {
      if (!RM.matches && RINGS.length < 12) RINGS.push({ rgb, dur: dur * 1000, r0, r1, w, a, t0: performance.now() + delay });
    };
    function dust(x, y, n) {
      for (let i = 0; i < n; i++) {
        const dir = Math.random() < 0.5 ? -1 : 1;
        spawn({ k: 2, x: x + dir * L.R * 0.5 * Math.random(), y: y - L.padRy * 0.2, vx: dir * L.R * (1.2 + Math.random() * 2.2), vy: -L.R * (0.3 + Math.random() * 0.8),
          gr: L.R * 2, drag: 0.9, life: 0, max: 0.45 + Math.random() * 0.35, size: L.R * (0.05 + Math.random() * 0.05), col: "255,226,170" });
      }
    }
    function sparks(x, y, n, cols) {
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.6, sp = L.R * (3 + Math.random() * 6);
        spawn({ k: 1, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, gr: L.R * 9, drag: 0.95, life: 0, max: 0.4 + Math.random() * 0.5,
          size: Math.max(1.2, L.R * 0.025), col: cols[i % cols.length] });
      }
    }
    function twinkle(n, spread, delay) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU, d = L.R * spread * Math.random();
        spawn({ k: 3, x: L.cx + Math.cos(a) * d, y: L.yRest + Math.sin(a) * d * 0.88, vx: 0, vy: -L.R * 0.35, gr: 0, drag: 1,
          life: -Math.random() * delay, max: 0.45 + Math.random() * 0.45, size: L.R * (0.06 + Math.random() * 0.09),
          col: i % 3 ? "255,244,200" : "198,240,0", rot: Math.random() * 3 });
      }
    }
    function flyTo(x0, y0, x1, y1, ms) {
      spawn({ k: 4, x: x0, y: y0, cx: (x0 + x1) / 2, cy: Math.min(y0, y1) - L.R * 1.2, x1, y1, vx: 0, vy: 0, gr: 0, drag: 1,
        life: 0, max: ms / 1000, size: Math.max(2.5, L.R * 0.07), col: "198,240,0" });
    }
    // ---------------------------------------------------------- motion
    /** Flick the coin up off the pad; it hovers, spinning, until a reveal lands it. */
    function launch(now) {
      Object.assign(C, { mode: "hover", hoverT0: now, pulseAt: now + 750, pulseStep: 0, plan: null, aura: Math.min(C.aura, 0.3) });
      label = { kind: "flight", t0: now };
      if (!quiet()) sfx("coinflip.toss");
      if (RM.matches) return;
      C.vy = 5.4;
      C.om = Math.max(C.om, 26);
      C.shake = Math.max(C.shake, L.R * 0.03);
      dust(L.cx, L.yPad, 6);
      ring(SIDES[frontCall()].rgb, 0.55, 0.8, 1.8, 3, 0.7);
    }

    /**
     * Plan a landing from wherever the coin is now so that it meets the pad
     * exactly T seconds later lying on `face`. Height follows a ballistic arc
     * (y0, apex -> 0); the flip angle eases from its current spin to the
     * nearest rest angle of the right parity: TILT + k*PI, k even heads, odd tails.
     */
    function plan(face, turbo, soft) {
      const red = RM.matches, air = C.y > 0.35;
      const T = soft ? (red ? 0.3 : 0.6) : red ? (turbo ? 0.12 : 0.36) : air ? (turbo ? 0.3 : 0.92) : turbo ? 0.33 : 0.95;
      const y0 = red ? 0 : Math.max(0, C.y);
      const apex = red || soft ? y0 : air ? y0 + (turbo ? 0.04 : 0.12) : turbo ? 0.55 : 0.9;
      const u = Math.max(0, apex - y0), sq = Math.sqrt(2 * u) + Math.sqrt(2 * u + 2 * y0);
      const gr = (sq * sq) / (T * T), v = Math.sqrt(2 * gr * u);
      const om0 = Math.max(0, C.om);
      const halves = soft || red ? 1 : air ? (turbo ? 2 : 3) : turbo ? 3 : 6;
      const base = C.th + Math.max(om0 * T * 0.55, halves * Math.PI);
      let k = Math.ceil((base - TILT) / Math.PI);
      if (((k % 2) + 2) % 2 !== face) k++;
      const thT = TILT + k * Math.PI, D = thT - C.th;
      C.plan = { t0: performance.now(), T, y0, v, gr, th0: C.th, thT, m0: clamp(om0 * T, D * 0.9, D * 2.4), m1: soft ? 0 : D * 0.3, roll0: C.roll, psi0: C.psi };
      C.mode = "land";
      return T;
    }

    /** The coin meets the pad showing the settled face. */
    function impact(face, won, call, turbo) {
      const now = performance.now(), red = RM.matches, R = L.R;
      const st = {
        t0: now, th: TILT + face * Math.PI, d1: turbo ? 0.1 : 0.24, d2: turbo ? 0.06 : 0.14,
        a1: red ? 0 : turbo ? 0.045 : 0.085, a2: red ? 0 : turbo ? 0.012 : 0.026,
        wob: red ? 0 : turbo ? 0.15 : 0.26, decay: turbo ? 10 : 5, dur: red ? 0 : turbo ? 0.38 : 0.95,
      };
      Object.assign(C, { mode: "settle", st, face, restTh: st.th, th: st.th, y: 0, vy: 0, om: 0, plan: null, lastImpact: now, holdUntil: now + (turbo ? 280 : 800) });
      sfx("coinflip.land", st.d1, st.d2, !turbo && !red && !quiet());
      // the physical hit is the same whichever way it went
      C.shake = R * (turbo ? 0.05 : 0.09);
      C.padFlash = 1;
      dust(L.cx, L.yPad, turbo ? 6 : 12);
      ring("255,240,200", 0.5, 0.6, 1.5, 3, 0.55);
      if (won) {
        C.aura = 1;
        ring("198,240,0", 0.75, 0.8, 2.6, 4, 0.9);
        ring("198,240,0", 0.9, 0.7, 3.2, 2, 0.5, 120);
        twinkle(turbo ? 8 : 16, 1.3, 0.3);
        sparks(L.cx, L.yPad - L.padRy * 0.3, turbo ? 10 : 24, ["198,240,0", "255,179,64", "242,246,236"]);
      } else {
        ring("255,93,93", 0.6, 0.7, 1.6, 2, 0.45);
      }
      label = { kind: "result", t0: now, face, won, call };
      srEl.textContent = `${SIDES[face].label}. ${won ? "Called it." : "Not this time."}`;
      addTrail(face, won);
      bumpStreak(won, turbo);
    }

    // ---------------------------------------------------------- HUD
    function addTrail(face, won) {
      const d = h(`<i class="cf-dot ${face ? "cf-tt" : "cf-hh"}${won ? " cf-w" : ""}">${SIDES[face].glyph}</i>`);
      trailEl.prepend(d);
      while (trailEl.children.length > 16) trailEl.lastChild.remove();
    }
    function paintRungs(pulseTop) {
      const top = Math.min(streak, 10);
      rungEls.forEach((r, i) => {
        if (i < top) r.classList.remove("cf-drain");
        r.classList.toggle("cf-on", i < top);
      });
      if (pulseTop && top) {
        const r = rungEls[top - 1];
        r.classList.remove("cf-top");
        r.style.animationDelay = "0ms";
        void r.offsetWidth;
        r.classList.add("cf-top");
      }
      lnEl.textContent = streak >= 3 ? `🔥${streak}` : String(streak);
      ladderEl.classList.toggle("cf-hot", streak >= 5);
    }
    function bumpStreak(won, turbo) {
      const prev = streak, tok = ++ladTok;
      streak = won ? streak + 1 : 0;
      if (streak > best) {
        best = streak;
        bestEl.textContent = best;
        try { localStorage.setItem(BEST_KEY, String(best)); } catch {}
      }
      if (won) {
        // a spark carries the win from the coin up to its rung, then the rung lights
        const fly = RM.matches ? 0 : turbo ? 170 : 380;
        if (fly) {
          const rr = root.getBoundingClientRect(), er = rungEls[Math.min(streak, 10) - 1].getBoundingClientRect();
          flyTo(L.cx, L.yRest, er.left - rr.left + er.width / 2, er.top - rr.top + er.height / 2, fly);
        }
        if (streak >= 2 && !quiet()) sfx("coinflip.rung", Math.min(streak, 10), fly / 1000, streak % 5 === 0);
        const apply = () => { if (tok === ladTok) paintRungs(true); };
        if (fly) setTimeout(apply, fly);
        else apply();
      } else {
        const lit = Math.min(prev, 10);
        rungEls.forEach((r, i) => {
          r.classList.remove("cf-on", "cf-top", "cf-drain");
          if (i < lit) {
            r.style.animationDelay = `${(lit - 1 - i) * 35}ms`;
            void r.offsetWidth;
            r.classList.add("cf-drain");
          }
        });
        paintRungs(false);
        if (prev >= 3 && !quiet()) sfx("coinflip.break");
      }
    }
    function setSide(v, silent) {
      side = v;
      pickEls.forEach((b) => {
        const on = Number(b.dataset.v) === v;
        b.classList.toggle("cf-on", on);
        b.setAttribute("aria-checked", String(on));
      });
      if (silent) return;
      C.padFlash = 1;
      if (!inFlight()) ring(SIDES[v].rgb, 0.45, 0.85, 1.35, 2, 0.6);
    }
    // ---------------------------------------------------------- per frame
    function update(dt, now) {
      const t = now / 1000, red = RM.matches;
      if (C.mode === "hover") {
        C.energy = Math.min(1, (now - C.hoverT0) / 5000);
        if (red) {
          Object.assign(C, { y: 0, vy: 0, om: 3.2, psi: 0, roll: 0 });
        } else {
          // spring toward a gentle bob at the top of the beam; spin builds with the wait
          C.vy += ((1 + 0.035 * Math.sin(t * 2.4) - C.y) * 70 - C.vy * 10) * dt;
          C.y += C.vy * dt;
          C.om += (15 + 12 * C.energy - C.om) * Math.min(1, dt * 2.5);
          C.roll = 0.16 * Math.sin(t * 2.3);
          C.psi = 0.1 * Math.sin(t * 1.7 + 1);
          if (now >= C.pulseAt) {
            ring(SIDES[frontCall()].rgb, 0.9, 0.9, 2.2, 2, 0.5);
            if (!quiet()) sfx("coinflip.pulse", Math.min(9, C.pulseStep));
            C.pulseStep++;
            C.pulseAt = now + 900 - 400 * C.energy;
          }
        }
        C.th += C.om * dt;
      } else if (C.mode === "land") {
        const p = C.plan, el = Math.min(p.T, Math.max(0, (now - p.t0) / 1000)), k = el / p.T;
        C.y = Math.max(0, p.y0 + p.v * el - 0.5 * p.gr * el * el);
        const th = herm(p, k);
        if (dt > 0) C.om = (th - C.th) / dt;
        C.th = th;
        const e = 1 - (1 - k) * (1 - k);
        C.roll = p.roll0 * (1 - e);
        C.psi = p.psi0 * (1 - e);
        C.energy = Math.max(0, C.energy - dt * 2);
      } else {
        C.energy = Math.max(0, C.energy - dt * 2);
        if (C.mode === "settle") {
          // two hops, then (when the land sound's rattle plays) a wobble about the settled
          // face that speeds up as it dies away; |wobble| <= 0.26 rad, so the face never changes
          const q2 = C.st, el = (now - q2.t0) / 1000, hop = q2.a1 > 0 ? q2.d1 + q2.d2 : 0;
          C.y = el < q2.d1 ? q2.a1 * Math.sin((Math.PI * el) / q2.d1) : el < q2.d1 + q2.d2 ? q2.a2 * Math.sin((Math.PI * (el - q2.d1)) / q2.d2) : 0;
          const e2 = Math.max(0, el - hop);
          const a = q2.wob * Math.min(1, e2 / 0.05) * Math.exp(-e2 * q2.decay), ph = e2 * 15 + e2 * e2 * 30;
          C.th = q2.th + a * Math.sin(ph);
          C.psi = a * 0.8 * Math.cos(ph);
          C.roll = 0;
          if (el >= q2.dur) C.mode = "rest";
        } else {
          C.y = 0;
          C.roll = 0;
          C.th = C.restTh + (red ? 0 : 0.025 * Math.sin(t * 0.8));
          C.psi = red ? 0 : 0.03 * Math.sin(t * 0.6);
        }
        // more bets queued: after the result has had its moment, toss again
        if (pending.size && !C.revealing && now >= C.holdUntil) launch(now);
      }
      if (C.aura > 0.3 && !inFlight() && Math.random() < dt * 8) twinkle(1, 0.9, 0);
      C.aura = Math.max(0, C.aura - dt * 0.6);
      C.shake *= Math.exp(-dt * 14);
      C.padFlash = Math.max(0, C.padFlash - dt * 2.2);
      if (!red) gridPhase += dt * (0.12 + 1.5 * C.energy);
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i];
        p.life += dt;
        if (p.life >= p.max) { P[i] = P[P.length - 1]; P.pop(); continue; }
        if (p.k === 4 || p.life < 0) continue;
        const dr = Math.pow(p.drag, dt * 60);
        p.vx *= dr;
        p.vy = p.vy * dr + p.gr * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      for (let i = RINGS.length - 1; i >= 0; i--) if (now - RINGS[i].t0 > RINGS[i].dur) RINGS.splice(i, 1);
    }
    function backdrop(g, acc) {
      const { w, H, cx, yHor } = L;
      const gy = L.yRest - L.apex * 0.4, rad = Math.max(w, H) * 0.6;
      let gr = g.createRadialGradient(cx, gy, 0, cx, gy, rad);
      gr.addColorStop(0, `rgba(${acc.rgb},${0.08 + 0.12 * C.energy})`);
      gr.addColorStop(1, `rgba(${acc.rgb},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, w, H);
      if (yHor >= H - 4) return;
      // synthwave floor rushing toward you faster as the wait builds
      const D = H - yHor, ph = gridPhase % 1, boost = 0.65 + 0.7 * C.energy;
      g.lineWidth = 1;
      for (let i = 0; i < 16; i++) {
        const z = 0.45 + (i + 1 - ph) * 0.55, yy = yHor + D / z;
        if (yy > H) continue;
        g.strokeStyle = `rgba(198,240,0,${Math.min(0.3, (0.17 / z) * boost)})`;
        g.beginPath(); g.moveTo(0, yy); g.lineTo(w, yy); g.stroke();
      }
      gr = g.createLinearGradient(0, yHor, 0, H);
      gr.addColorStop(0, "rgba(198,240,0,0)");
      gr.addColorStop(1, `rgba(198,240,0,${0.14 * boost})`);
      g.strokeStyle = gr;
      g.beginPath();
      const span = Math.max(w, H) * 0.16;
      for (let j = -12; j <= 12; j++) { g.moveTo(cx + j * span * 0.06, yHor); g.lineTo(cx + j * span, H); }
      g.stroke();
      gr = g.createLinearGradient(0, 0, w, 0);
      gr.addColorStop(0, "rgba(198,240,0,0)");
      gr.addColorStop(0.5, `rgba(198,240,0,${0.22 * boost})`);
      gr.addColorStop(1, "rgba(198,240,0,0)");
      g.fillStyle = gr;
      g.fillRect(0, yHor - 0.75, w, 1.5);
    }
    function pad(g, t, acc) {
      const { cx, yPad, padRx: rx, padRy: ry } = L, f = C.padFlash, e = C.energy;
      g.save();
      g.translate(cx, yPad);
      g.scale(1, ry / rx);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx * 1.3);
      gr.addColorStop(0, `rgba(${acc.rgb},${0.2 + 0.25 * e + 0.3 * f})`);
      gr.addColorStop(0.55, `rgba(${acc.rgb},${0.05 + 0.08 * e})`);
      gr.addColorStop(1, `rgba(${acc.rgb},0)`);
      g.fillStyle = gr;
      g.beginPath(); g.arc(0, 0, rx * 1.3, 0, TAU); g.fill();
      g.restore();
      g.lineWidth = 2;
      g.strokeStyle = `rgba(${acc.rgb},${0.55 + 0.45 * f})`;
      g.beginPath(); g.ellipse(cx, yPad, rx, ry, 0, 0, TAU); g.stroke();
      g.setLineDash([rx * 0.1, rx * 0.07]);
      g.lineDashOffset = RM.matches ? 0 : -t * (18 + 150 * e);
      g.lineWidth = 1.5;
      g.strokeStyle = `rgba(${acc.rgb},${0.25 + 0.35 * e + 0.3 * f})`;
      g.beginPath(); g.ellipse(cx, yPad, rx * 0.7, ry * 0.7, 0, 0, TAU); g.stroke();
      g.setLineDash([]);
    }
    function rings(g, now) {
      const k0 = L.padRy / L.padRx;
      for (const r of RINGS) {
        const k = (now - r.t0) / r.dur;
        if (k < 0 || k > 1) continue;
        const rx = L.padRx * (r.r0 + (r.r1 - r.r0) * (1 - Math.pow(1 - k, 3)));
        g.strokeStyle = `rgba(${r.rgb},${r.a * (1 - k)})`;
        g.lineWidth = r.w * (1 - k * 0.5);
        g.beginPath(); g.ellipse(L.cx, L.yPad, rx, rx * k0, 0, 0, TAU); g.stroke();
      }
    }
    function shadow(g, x) {
      const hn = Math.min(1, C.y / 1.1), r = L.R * (1.05 - 0.5 * hn);
      g.save();
      g.translate(x, L.yPad - L.padRy * 0.1);
      g.scale(1, 0.27);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, r);
      gr.addColorStop(0, `rgba(0,0,0,${0.7 - 0.45 * hn})`);
      gr.addColorStop(0.7, `rgba(0,0,0,${0.35 - 0.25 * hn})`);
      gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr;
      g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
      g.restore();
    }
    function beam(g, x, y, cr, acc) {
      const a = C.mode === "hover" ? 0.08 + 0.2 * C.energy : 0.28 * C.energy;
      if (a < 0.01 || L.yPad - y < cr) return;
      const gr = g.createLinearGradient(0, y, 0, L.yPad);
      gr.addColorStop(0, `rgba(${acc.rgb},0)`);
      gr.addColorStop(0.5, `rgba(${acc.rgb},${a})`);
      gr.addColorStop(1, `rgba(${acc.rgb},${Math.min(0.6, a * 1.8)})`);
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = gr;
      const wt = cr * 0.5, wb = L.padRx * 0.7;
      g.beginPath(); g.moveTo(x - wt, y); g.lineTo(x + wt, y); g.lineTo(x + wb, L.yPad); g.lineTo(x - wb, L.yPad); g.closePath(); g.fill();
      g.restore();
    }
    function orbit(g, x, y, cr, front, t, acc) {
      if (C.mode !== "hover" || RM.matches) return;
      const n = 5 + Math.round(C.energy * 9);
      g.save();
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < n; i++) {
        const a = t * (2.2 + C.energy * 2.5) + (i / n) * TAU, sn = Math.sin(a);
        if (sn > 0 !== front) continue;
        const px = x + Math.cos(a) * cr * 1.5, py = y + sn * cr * 0.42 - cr * 0.05 + Math.sin(a * 3 + i) * cr * 0.05;
        const sz = cr * (0.025 + 0.01 * (sn + 1)) + 1;
        g.globalAlpha = 0.35;
        g.fillStyle = `rgb(${acc.rgb})`;
        g.beginPath(); g.arc(px, py, sz * 2.2, 0, TAU); g.fill();
        g.globalAlpha = 1;
        g.fillStyle = "#fff";
        g.beginPath(); g.arc(px, py, sz * 0.7, 0, TAU); g.fill();
      }
      g.restore();
    }
    // bets waiting behind the one on the beam: little coins spinning beside it
    function minis(g, img, now, t) {
      const list = [...pending.values()];
      const queued = C.mode === "hover" && !C.revealing ? list.slice(1) : list;
      queued.slice(0, 4).forEach((b, i) => {
        const sc = RM.matches ? 1 : ease.back(Math.min(1, (now - b.t) / 300));
        const dir = i % 2 ? -1 : 1, lane = i >> 1;
        const mx = L.cx + dir * (L.R * 1.95 + lane * L.R * 0.8);
        const my = L.yRest - L.apex * 0.3 - L.R * 0.25 + (RM.matches ? 0 : Math.sin(t * 3 + i) * L.R * 0.06);
        g.fillStyle = `rgba(${SIDES[b.side].rgb},0.35)`;
        g.beginPath(); g.ellipse(mx, my + L.R * 0.42, L.R * 0.3 * sc, L.R * 0.08 * sc, 0, 0, TAU); g.fill();
        drawCoin(g, img, mx, my, L.R * 0.3 * sc, RM.matches ? TILT : t * 16 + i * 1.7, 0.25 * dir, 0.25 * dir, 0.9);
      });
    }
    function ghost(g, x, y, cr) {
      const tr = C.trail;
      tr.push({ x, y, r: cr });
      if (tr.length > 7) tr.shift();
      if (RM.matches) return;
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = "#ffb340";
      for (let i = 0; i < tr.length - 1; i++) {
        const p = tr[i], sp = Math.abs(p.y - y) / cr;
        if (sp < 0.3) continue;
        g.globalAlpha = Math.min(0.12, 0.03 * sp) * ((i + 1) / tr.length);
        g.beginPath(); g.arc(p.x, p.y, p.r * 0.92, 0, TAU); g.fill();
      }
      g.restore();
    }
    function glow(g, x, y, cr) {
      let gr = g.createRadialGradient(x, y, cr * 0.6, x, y, cr * 2.2);
      gr.addColorStop(0, `rgba(255,179,64,${0.14 + 0.24 * C.energy})`);
      gr.addColorStop(1, "rgba(255,179,64,0)");
      g.fillStyle = gr;
      g.beginPath(); g.arc(x, y, cr * 2.2, 0, TAU); g.fill();
      if (C.aura > 0.01) {
        const r1 = cr * (2 + 0.8 * (1 - C.aura));
        gr = g.createRadialGradient(x, y, cr * 0.7, x, y, r1);
        gr.addColorStop(0, `rgba(198,240,0,${0.5 * C.aura})`);
        gr.addColorStop(1, "rgba(198,240,0,0)");
        g.fillStyle = gr;
        g.beginPath(); g.arc(x, y, r1, 0, TAU); g.fill();
      }
    }
    function particles(g) {
      if (!P.length) return;
      g.save();
      g.globalCompositeOperation = "lighter";
      g.lineCap = "round";
      for (const p of P) {
        if (p.life < 0) continue;
        const k = p.life / p.max, a = 1 - k;
        if (p.k === 1) {
          g.strokeStyle = `rgba(${p.col},${a})`;
          g.lineWidth = p.size;
          g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035); g.stroke();
        } else if (p.k === 2) {
          g.fillStyle = `rgba(${p.col},${0.3 * a})`;
          g.beginPath(); g.arc(p.x, p.y, p.size * (1 + k * 1.5), 0, TAU); g.fill();
        } else if (p.k === 3) {
          g.fillStyle = `rgba(${p.col},0.95)`;
          star4(g, p.x, p.y, p.size * Math.sin(Math.PI * k), p.rot + k);
        } else {
          const e = ease.inOut(k);
          for (let j = 5; j >= 0; j--) {
            const u = Math.max(0, e - j * 0.035), iu = 1 - u;
            g.fillStyle = `rgba(${p.col},${(1 - j / 6) * 0.9})`;
            g.beginPath();
            g.arc(iu * iu * p.x + 2 * iu * u * p.cx + u * u * p.x1, iu * iu * p.y + 2 * iu * u * p.cy + u * u * p.y1, p.size * (1 - j * 0.12), 0, TAU);
            g.fill();
          }
        }
      }
      g.restore();
    }
    function caption(g, now, t) {
      const { cx, w, labelY: y1, fs1, fs2 } = L, red = RM.matches;
      let l1 = "", c1 = TEXT, l2 = "", c2 = DIM, pop = 1, glowc = "", alpha = 1;
      if (label.kind === "idle") {
        l1 = "HEADS OR TAILS?";
        l2 = FINE.matches ? "Press H or T to call it · Space to flip" : "Make your call below, then flip";
      } else if (label.kind === "flight") {
        const call = frontCall();
        l1 = `YOUR CALL: ${SIDES[call].name}`;
        c1 = glowc = SIDES[call].col;
        alpha = red ? 1 : 0.78 + 0.22 * Math.sin(t * 5);
        if (!C.revealing) l2 = pending.size > 1 ? `${pending.size} flips in the air` : shell.st.textContent || "Flipping…";
      } else if (label.kind === "result") {
        l1 = `${SIDES[label.face].name}!`;
        c1 = glowc = SIDES[label.face].col;
        l2 = label.won ? "✓ You called it" : `✗ You called ${SIDES[label.call].word}`;
        c2 = label.won ? WIN : LOSE;
        const age = (now - label.t0) / 1000;
        if (!red && age < 0.4) pop = ease.back(age / 0.4);
      } else {
        l1 = "NO FLIP";
        c1 = MUTE;
        l2 = "Play not placed";
      }
      g.save();
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      g.globalAlpha = alpha;
      g.translate(cx, y1 - fs1 * 0.35);
      g.scale(pop, pop);
      g.font = `${Math.round(fs1)}px ${DISP}`;
      if (glowc) { g.shadowColor = glowc; g.shadowBlur = fs1 * 0.45; }
      g.fillStyle = c1;
      g.fillText(l1, 0, fs1 * 0.35, w - 24);
      g.restore();
      if (l2) {
        g.save();
        g.textAlign = "center";
        g.font = `600 ${Math.round(fs2)}px ${BODY}`;
        g.fillStyle = c2;
        g.fillText(l2, cx, y1 + fs2 + 6, w - 24);
        g.restore();
      }
    }
    function draw(now) {
      const g = s.g, { w, H, cx, R } = L, t = now / 1000;
      const img = ensureFaces();
      g.clearRect(0, 0, w, H);
      g.imageSmoothingQuality = "high";
      g.save();
      if (C.shake > 0.4 && !RM.matches) g.translate((Math.random() - 0.5) * C.shake, (Math.random() - 0.5) * C.shake);
      const acc = SIDES[inFlight() ? frontCall() : side];
      backdrop(g, acc);
      pad(g, t, acc);
      rings(g, now);
      const cr = R * (1 + 0.2 * C.y), x = cx, y = L.yRest - C.y * L.apex;
      shadow(g, x);
      beam(g, x, y, cr, acc);
      orbit(g, x, y, cr, false, t, acc);
      minis(g, img, now, t);
      ghost(g, x, y, cr);
      glow(g, x, y, cr);
      drawCoin(g, img, x, y, cr, C.th, C.psi, C.roll, 1);
      orbit(g, x, y, cr, true, t, acc);
      particles(g);
      g.restore();
      caption(g, now, t);
    }
    // ---------------------------------------------------------- Shell contract
    const game = {
      key: "coinflip", auto: true, concurrent: false,
      maxMult: () => 2,
      params: () => E(api, ["uint256"], [side]),
      // fire() calls params() then anticipate() in the same tick, so `side` is this bet's call
      anticipate(n) {
        const now = performance.now();
        pending.set(n, { side, t: now });
        if (C.mode !== "hover" && !C.revealing) launch(now);
        else if (C.mode === "hover" && !RM.matches) { C.om += 5; C.vy += 1.2; }
      },
      async reveal(r, n, turbo) {
        // the face is the contract's own rule; win/loss comes only from the payout
        const face = Number(BigInt(r.rand) & 1n);
        const won = BigInt(r.payout) > 0n;
        const call = won ? face : 1 - face; // payout > 0 exactly when the call matched the face
        pending.delete(n);
        C.revealing = true;
        C.call = call;
        try {
          // let the previous result be read before the coin goes up again
          const wait = C.lastImpact + (turbo ? 220 : 650) - performance.now();
          if (wait > 0) await sleep(wait);
          const fromAir = C.mode === "hover";
          if (!fromAir) label = { kind: "flight", t0: performance.now() };
          const T = plan(face, turbo, false);
          // reduced motion keeps the coin on the pad, so there is no fall or rise to voice
          if (!quiet() && !RM.matches) {
            if (fromAir) sfx("coinflip.drop", T);
            else sfx("coinflip.toss");
          }
          await sleep(T * 1000);
          impact(face, won, call, turbo);
          await sleep(turbo ? 70 : 220);
        } finally {
          C.revealing = false;
        }
      },
      abort(n) {
        pending.delete(n);
        if (pending.size || C.revealing || C.mode !== "hover") return;
        // nothing was bet: float back down onto the face it showed before, marked as no flip
        const T = plan(C.face, false, true), p = C.plan;
        setTimeout(() => {
          if (C.plan !== p || C.mode !== "land") return;
          const now = performance.now(), th = TILT + C.face * Math.PI;
          Object.assign(C, {
            mode: "settle", plan: null, y: 0, om: 0, restTh: th, th, lastImpact: now, holdUntil: now,
            st: { t0: now, th, d1: 0.1, d2: 0.05, a1: 0, a2: 0, wob: RM.matches ? 0 : 0.12, decay: 7, dur: RM.matches ? 0 : 0.5 },
          });
          sfx("coinflip.thud");
          label = { kind: "void", t0: now };
          srEl.textContent = "Play not placed.";
        }, T * 1000);
      },
    };
    const shell = new Shell({
      ctl, board, api, game, label: "Flip 💰",
      extra: `<div class="seg" id="side"><button data-v="0" class="on">Heads (S)</button><button data-v="1">Tails (🚀)</button></div><div class="mult">Call it right: 1.98× back</div>`,
    });
    seg(ctl, "side", (v) => setSide(Number(v)));
    setSide(0, true);
    // after a mouse/touch pick, drop focus so Space flips instead of re-pressing the button
    ctl.querySelector("#side")?.addEventListener("click", (e) => { if (e.detail) e.target.closest("button")?.blur(); });
    const pick = (v) => ctl.querySelector(`#side button[data-v="${v}"]`)?.click();
    pickEls.forEach((b) => (b.onclick = (e) => {
      pick(Number(b.dataset.v));
      if (e.detail) b.blur();
    }));

    // H / T to call it (ignored while typing or with a dialog open)
    const onKey = (e) => {
      if (!root.isConnected) return cleanup();
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const a = document.activeElement;
      if (a && (/INPUT|SELECT|TEXTAREA/.test(a.tagName) || a.isContentEditable)) return;
      if (document.querySelector("dialog[open]")) return;
      const v = e.code === "KeyH" ? 0 : e.code === "KeyT" ? 1 : -1;
      if (v < 0) return;
      e.preventDefault();
      pick(v);
    };
    addEventListener("keydown", onKey);
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      removeEventListener("keydown", onKey);
      s.dispose();
      P.length = 0;
      RINGS.length = 0;
    }
    const baseDispose = shell.dispose.bind(shell);
    shell.dispose = () => {
      cleanup();
      baseDispose();
    };

    // stops once the board leaves the page or the game is disposed (going back to the
    // lobby only hides the stage, so isConnected alone would keep this running forever)
    loop({ get isConnected() { return !cleaned && stage.isConnected; } }, (dt, now) => {
      if (!L.ok) return;
      if (++frames % 45 === 0) layout();
      update(dt, now);
      draw(now);
    });
    return shell;
  },
};

export default coinflip;
