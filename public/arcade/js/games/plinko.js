// SendArcade game: plinko. Mounted by app.js through the Shell (see ../shell.js).
//
// Honest by construction: a ball only leaves the dropper once the settled
// PlinkoDropped event has arrived, and then it replays that event exactly:
// bit i of `path` bounces it right at peg row i, it lands in
// bucket = popcount(path), and its popup shows the event's own multX100.
// While the drand round is pending the ball just hovers in the dropper.
import { Shell, surface, sleep, ev, h, E, loop, ease } from "./util.js";
import { play, register, note } from "../sfx.js";
import { burst } from "../fx.js";

// =================================================================== tables (mirror PlinkoFacet.sol)
const PLINKO = {
  8: [[212, 160, 121, 93, 72], [843, 383, 166, 63, 15], [2042, 562, 149, 33, 1]],
  12: [[345, 259, 194, 147, 111, 85, 66], [2574, 1206, 559, 254, 110, 42, 10], [11236, 3136, 873, 240, 63, 14, 0]],
  16: [[576, 429, 320, 240, 180, 136, 103, 79, 61], [8100, 3819, 1797, 842, 390, 177, 77, 29, 7], [64751, 18092, 5053, 1410, 392, 108, 28, 6, 0]],
};
const fullTable = (rows, risk) => { const half = PLINKO[rows][risk]; return [...half, ...half.slice(0, -1).reverse()]; };

// =================================================================== helpers
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => clamp(v, 0, 1);
const RM = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const calm = () => !!(RM && RM.matches);
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const darkOf = (hex) => `rgb(${rgbOf(hex).map((v) => Math.round(v * 0.42)).join(",")})`;
// one colour per ball (brand: lime, gold, diamond, magenta, cyan, violet)
const BALL_COLORS = ["#c6f000", "#ffb340", "#9fe0ff", "#ff3ba7", "#45e5ff", "#a45cff"].map((c) => ({ c, rgb: rgbOf(c).join(","), dark: darkOf(c) }));
// bucket tiers by multiplier x100; lvl 0 (below 1x) .. 5 (100x and up)
const TIERS = [
  { min: 10000, c: "#9fe0ff", ink: "#04202c" },
  { min: 2500, c: "#a45cff", ink: "#16052b" },
  { min: 500, c: "#ff3ba7", ink: "#2a0014" },
  { min: 200, c: "#ffb340", ink: "#2b1700" },
  { min: 100, c: "#c6f000", ink: "#161c00" },
  { min: 0, c: "#3a4032", ink: "#d3dac9" },
].map((t, i, a) => ({ ...t, rgb: rgbOf(t.c).join(","), lvl: a.length - 1 - i, tip: t.min ? t.c : "#b6beac" }));
const tierOf = (m) => TIERS.find((t) => m >= t.min) || TIERS[TIERS.length - 1];
// multipliers are integers x100: format with integer maths and round DOWN, never overstating
const decimals = (s) => (s.includes(".") ? s.replace(/\.?0+$/, "") : s);
const fmtFull = (m) => decimals(`${Math.floor(m / 100)}.${String(m % 100).padStart(2, "0")}`);
const fmtShort = (m) => (m >= 10000 ? String(Math.floor(m / 100)) : m >= 1000 ? decimals(`${Math.floor(m / 100)}.${Math.floor(m / 10) % 10}`) : fmtFull(m));
const binom = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; };
const PROBS = Object.fromEntries([8, 12, 16].map((R) => [R, Array.from({ length: R + 1 }, (_, k) => binom(R, k) / 2 ** R)]));
const oneIn = (p) => { const n = 1 / p; return n < 10 ? decimals(n.toFixed(1)) : Math.round(n).toLocaleString("en-US"); };
const pctOf = (p) => { const x = p * 100; return decimals(x >= 1 ? x.toFixed(1) : x >= 0.01 ? x.toFixed(2) : x.toFixed(4)); };
const rrect = (g, x, y, w, hh, r) => {
  r = Math.max(0, Math.min(r, w / 2, hh / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + hh, r);
  g.arcTo(x + w, y + hh, x, y + hh, r);
  g.arcTo(x, y + hh, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
};

// =================================================================== sounds (each one is tied to something on screen)
// a peg strike: pitch climbs as the ball falls, panned to where it hit; a ball
// riding the outer edge (shown by its growing glow) adds a faint bell overtone
register("plinko.peg", (row = 0, rows = 16, pan = 0, heat = 0) => {
  const step = Math.round((row / Math.max(1, rows - 1)) * 9);
  const out = [{ v: "pluck", n: note(step) - 12, g: 0.036, d: 0.11, pan, wet: 0.18 }, { v: "tick", f: 2400 + row * 80, g: 0.012, pan }];
  if (heat > 0.6) out.push({ v: "bell", n: note(step), g: 0.012 + 0.02 * heat, d: 0.22, ratio: 2, index: 0.6, pan, wet: 0.4 });
  return out;
});
// the dropper lets go of a ball
register("plinko.drop", (pan = 0) => [{ v: "pop", f0: 1150, f1: 460, g: 0.06, d: 0.08, pan }, { v: "whoosh", f0: 2600, f1: 700, d: 0.2, g: 0.018, pan }]);
// a ball lands in its bucket: the better the bucket, the brighter the hit
register("plinko.land", (lvl = 0, pan = 0) => {
  const out = [{ v: "thump", f0: 190 + lvl * 16, f1: 88, g: 0.08 + lvl * 0.01, d: 0.16, pan }, { v: "tick", f: 1500 + lvl * 260, g: 0.03, pan }];
  if (lvl >= 1) out.push({ v: "pluck", n: 79, at: 0.01, g: 0.05, d: 0.2, pan });
  if (lvl >= 2) out.push({ v: "bell", n: 84, at: 0.03, g: 0.055, d: 0.5, ratio: 2, index: 1, pan });
  if (lvl >= 3) out.push({ v: "bell", n: 88, at: 0.08, g: 0.055, d: 0.6, ratio: 2, index: 1, pan: -pan });
  if (lvl >= 4) out.push({ v: "whoosh", f0: 400, f1: 5200, d: 0.55, g: 0.035 }, { v: "bell", n: 91, at: 0.13, g: 0.06, d: 0.9 });
  if (lvl >= 5) out.push({ v: "bell", n: 96, at: 0.19, g: 0.06, d: 1.2 }, { v: "rattle", at: 0.22, count: 7, gap: 0.035, f: 2600, g: 0.03 });
  return out;
});
// pegs pop into place after a row change
register("plinko.build", (rows = 16) => [{ v: "rattle", count: Math.round(rows / 2.5), gap: 0.024, f: 1300, g: 0.028 }]);

const MAX_PARTS = 260, MAX_RIPPLES = 90, SLOTS = [0, -1, 1, -2, 2, -3, 3];

// =================================================================== PLINKO
const plinko = {
  key: "plinko", icon: "🔻", tag: "Up to 647×", blurb: "Drop balls. Stream them in auto mode.", rtp: "up to 97.7% back",
  mount({ ctl, board, api }) {
    const root = h(`<div class="surface g-plinko" role="img" aria-label="Plinko board"><div class="g-plinko-tip" hidden></div></div>`);
    board.append(root);
    const tip = root.querySelector(".g-plinko-tip");
    let L = null, dirty = true, animUntil = 0;
    const s = surface(root, () => { L = null; dirty = true; });
    const bump = (ms) => { animUntil = Math.max(animUntil, performance.now() + ms); };

    let rows = 16, risk = 1;
    const balls = []; // every ball on screen: waiting, dropping, sinking or fizzling
    const pegLit = new Map(); // row*64+peg -> { t, c, rgb } of the last strike
    const ripples = [], parts = [], pops = [], beams = [];
    let hits = []; // per bucket: { t, lvl } of its latest landing
    const tally = Object.fromEntries([8, 12, 16].map((R) => [R, new Array(R + 1).fill(0)])); // your landings this visit
    let buildT = calm() ? -1e9 : performance.now(), flipT = -1e9, prevTable = null;
    let hover = -1, tipKey = "", tipTimer = 0, lastRelease = -1e9, locked = false, opts = null;
    // set by dispose(): going back to the lobby only hides the stage, so the board stays connected
    let disposed = false;
    const live = () => !disposed && root.isConnected;
    bump(1800);

    // ---------------------------------------------------------------- geometry
    // Row r has r+3 pegs; the ball only ever touches the middle r+1 of them:
    // peg (r, c) sits at cx + (c - r/2)*gap and bucket i at cx + (i - R/2)*gap.
    const layout = () => {
      if (L && L.w === s.w && L.h === s.h && L.R === rows) return L;
      const w = s.w, H = s.h, R = rows, topRes = 44, foot = 8, side = 10, avail = H - topRes - foot - 6;
      const gapW = Math.min(96, (w - side * 2) / (R + 1.5));
      // vertical size in peg gaps: drop zone 1.75 + rows (R-1)*ar + 0.8 to the buckets (+ buckets and tally when they scale)
      const vu = (ar) => 1.75 + (R - 1) * ar + 0.8;
      // rows sit 0.9 gap apart; when height is the limit, squash them (to 0.72 at most) to use the width
      const fit = (fixed, k) => {
        let ar = 0.9, gap = Math.min(gapW, (avail - fixed) / (vu(ar) + k));
        if (gap < gapW) { ar = clamp(((avail - fixed) / gapW - k - 2.55) / Math.max(1, R - 1), 0.72, 0.9); gap = Math.min(gapW, (avail - fixed) / (vu(ar) + k)); }
        return { ar, gap };
      };
      let { ar, gap } = fit(0, 1.55), vertical = false, bh = 0, hh = 0;
      if (gap < 30) { // narrow buckets: fixed-height boxes with upright labels
        vertical = true; bh = 38; hh = 10;
        ({ ar, gap } = fit(bh + hh, 0));
      }
      gap = Math.max(6, gap);
      if (!vertical) { bh = gap * 1.05; hh = Math.min(26, gap * 0.45); }
      const total = gap * vu(ar) + bh + 6 + hh, rowH = gap * ar;
      const top = topRes + Math.max(0, (H - topRes - foot - total) / 2) + gap * 1.75;
      L = {
        w, h: H, R, gap, rowH, top, cx: w / 2, vertical, bh, hh,
        pegR: Math.max(1.8, gap * 0.1), ballR: clamp(gap * 0.23, 3.2, 24),
        bTop: top + (R - 1) * rowH + gap * 0.8, bw: gap - Math.max(2, gap * 0.1), dropY: top - gap * 1.1,
      };
      return L;
    };
    const pegX = (G, r, j) => G.cx + (j - (r + 2) / 2) * G.gap;
    const rowY = (G, r) => G.top + r * G.rowH;
    const bucketX = (G, i) => G.cx + (i - G.R / 2) * G.gap;
    const panAt = (G, x) => clamp((x - G.cx) / (G.w / 2), -1, 1) * 0.7;
    const hoverPos = (G, b, t) => {
      const a = t - b.born, m = calm() ? 0 : 1;
      return {
        x: G.cx + SLOTS[b.slot % SLOTS.length] * G.gap + Math.sin(a / 520 + b.n * 1.7) * G.gap * 0.07 * m,
        y: G.dropY + Math.sin(a / 230 + b.n) * G.gap * 0.06 * m,
      };
    };
    // where the ball touches peg row i (a touch toward the side it bounces to), or the bucket lip
    const contact = (G, b, i) => {
      if (i >= b.R) return { x: bucketX(G, b.cols[b.R]), y: G.bTop - G.ballR * 0.25 };
      return { x: G.cx + (b.cols[i] - i / 2) * G.gap + (b.bits[i] ? 1 : -1) * G.pegR * 0.6, y: rowY(G, i) - (G.pegR + G.ballR) * 0.96 };
    };
    // one ballistic hop (constant gravity) from p0 to p1 that first rises `lift` px
    const arc = (p0, p1, u, lift) => {
      const dx = p1.x - p0.x, dyr = p1.y - p0.y, dy = Math.max(0, dyr), b = Math.max(0.5, lift);
      const a = dy + 2 * b + 2 * Math.sqrt(b * (dy + b)), v = a - dy;
      return { x: p0.x + dx * u, y: p0.y - v * u + a * u * u + (dyr - dy) * u, vx: dx, vy: 2 * a * u - v };
    };
    // segment 0 leaves the dropper for the top peg; segment k (1..R) hops from contact k-1 to contact k
    const flight = (G, b, now) => {
      const e = now - b.t0;
      let k = 0;
      while (k < b.R && e >= b.cum[k + 1]) k++;
      const u = clamp01((e - b.cum[k]) / b.durs[k]);
      const p0 = k === 0 ? hoverPos(G, b, b.t0) : contact(G, b, k - 1);
      const lift = k === 0 ? G.gap * 0.1 : k === b.R ? G.rowH * 0.12 : G.rowH * (calm() ? 0.07 : 0.2);
      return { ...arc(p0, contact(G, b, k), u, lift), k, since: e - b.cum[k] };
    };
    const bounce = (G, i, now) => {
      const ht = hits[i];
      if (!ht || calm()) return 0;
      const a = (now - ht.t) / 1000;
      return a > 1.4 ? 0 : G.gap * (0.16 + ht.lvl * 0.04) * Math.exp(-a * 7) * Math.sin(a * 32);
    };

    // ---------------------------------------------------------------- effects
    const ring = (o) => { if (ripples.length < MAX_RIPPLES) ripples.push(o); };
    const spray = (G, x, y, rgb, count, power, spread, life) => {
      const sc = G.gap / 40;
      for (let i = 0; i < count && parts.length < MAX_PARTS; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * spread, v = (60 + Math.random() * 120) * sc * power, l = life * (0.6 + Math.random() * 0.6);
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gr: 560 * sc, life: l, max: l, r: Math.max(0.8, G.gap * (0.035 + Math.random() * 0.04)), rgb });
      }
    };
    const syncLock = () => {
      const busy = balls.length > 0;
      if (!opts || busy === locked) return;
      locked = busy;
      opts.classList.toggle("is-locked", busy);
      opts.querySelectorAll("button").forEach((x) => { x.disabled = busy; x.title = busy ? "Unlocks when every ball has landed" : ""; });
    };
    const newBall = (n, turbo) => {
      const now = performance.now();
      const used = new Set(balls.filter((x) => x.state === "wait" || (x.state === "drop" && now < x.t0)).map((x) => x.slot));
      let slot = 0;
      while (used.has(slot)) slot++;
      const P = BALL_COLORS[(((n - 1) % BALL_COLORS.length) + BALL_COLORS.length) % BALL_COLORS.length] || BALL_COLORS[0];
      // R and risk are the board settings this bet was placed with (they are locked until it lands)
      return { n, state: "wait", born: now, slot, c: P.c, rgb: P.rgb, dark: P.dark, R: rows, risk, turbo: !!turbo, trail: [], heat: 0, spin: Math.random() * 6 };
    };
    const fizz = (b) => {
      b.state = "fizz";
      b.t1 = performance.now();
      bump(900);
      if (!calm() && s.w > 40) { const G = layout(), p = hoverPos(G, b, b.t1); spray(G, p.x, p.y, "148,156,138", 8, 0.8, TAU, 0.5); }
    };
    // one moment on a ball's timeline: -1 release, 0..R-1 peg strikes, R landing.
    // `late` = the tab was hidden when it was due: keep the record, skip the show.
    const beat = (G, b, idx, now, late) => {
      if (idx < 0) {
        if (late) return;
        const p = hoverPos(G, b, b.t0);
        play("plinko.drop", panAt(G, p.x));
        if (!calm()) ring({ x: p.x, y: p.y, t: now, dur: 380, r0: G.ballR, r1: G.ballR * 3.4, rgb: b.rgb, a: 0.9 });
        return;
      }
      if (idx < b.R) {
        if (late) return;
        const j = b.cols[idx] + 1, x = pegX(G, idx, j), y = rowY(G, idx);
        pegLit.set(idx * 64 + j, { t: now, c: b.c, rgb: b.rgb });
        play("plinko.peg", idx, b.R, panAt(G, x), Math.abs(b.cols[idx] - idx / 2) / Math.max(1, b.R / 2));
        if (!calm()) {
          ring({ x, y, t: now, dur: 360, r0: G.pegR, r1: G.pegR + G.gap * 0.55, rgb: b.rgb, a: 0.7 });
          spray(G, x, y - G.pegR, b.rgb, b.turbo ? 1 : 3, 1, 2.6, 0.4);
        }
        return;
      }
      const i = b.bucket, T = tierOf(b.mult), x = bucketX(G, i);
      if (tally[b.R] && i <= b.R) tally[b.R][i]++;
      tipKey = "";
      root.setAttribute("aria-label", `Plinko board: last ball landed on ${fmtFull(b.mult)}×`);
      if (late) return;
      hits[i] = { t: now, lvl: T.lvl };
      play("plinko.land", T.lvl, panAt(G, x));
      pops.push({ i, t: now, txt: fmtFull(b.mult) + "×", T, dur: (b.turbo ? 650 : 1100) + T.lvl * 80 });
      if (pops.length > 14) pops.shift();
      bump(2400);
      if (calm()) return;
      const glow = T.lvl ? T.rgb : "182,190,172";
      ring({ x, y: G.bTop + G.bh * 0.3, t: now, dur: 560, r0: G.bw * 0.45, r1: G.gap * (1 + T.lvl * 0.4), rgb: glow, a: 0.45 + T.lvl * 0.08 });
      spray(G, x, G.bTop, glow, [4, 8, 14, 20, 28, 40][T.lvl], 1.6 + T.lvl * 0.25, 1.1 + T.lvl * 0.12, 0.8);
      if (T.lvl >= 3) spray(G, x, G.bTop, "255,255,255", 6 + T.lvl * 3, 2 + T.lvl * 0.2, 1.4, 0.7);
      if (T.lvl >= 4) {
        if (beams.length < 6) beams.push({ i, t: now, rgb: T.rgb, dur: 1500 });
        const rc = root.getBoundingClientRect();
        burst(rc.left + x, rc.top + G.bTop, "spark", T.lvl >= 5 ? 36 : 22, 0.9);
      }
    };
    // no frames are running (hidden tab or a collapsed board): keep the record and take the ball off
    // the board now, so balls can't pile up through a long auto run and rows/risk unlock
    const retire = (b) => {
      const G = layout(), now = performance.now();
      while (b.next <= b.R) beat(G, b, b.next++, now, true);
      const k = balls.indexOf(b);
      if (k >= 0) balls.splice(k, 1);
      syncLock();
      dirty = true;
    };

    // ---------------------------------------------------------------- drawing
    const labelMemo = new Map();
    const labels = (g, G, table) => {
      const key = `${G.gap.toFixed(2)}|${G.vertical}|${table.join(",")}`;
      let v = labelMemo.get(key);
      if (v) return v;
      const fam = "Rubik, system-ui, sans-serif";
      let fs = G.vertical ? clamp(G.bw * 0.78, 9, 13) : clamp(G.gap * 0.26, 10, 24);
      const room = G.vertical ? G.bh - 6 : G.bw - 5;
      const widest = (txt) => { g.font = `800 ${fs}px ${fam}`; return Math.max(...txt.map((t) => g.measureText(t).width)); };
      let txt = table.map((m) => fmtShort(m) + (G.vertical ? "" : "×"));
      let wmax = widest(txt);
      if (!G.vertical && wmax > room) { txt = table.map(fmtShort); wmax = widest(txt); }
      if (wmax > room) fs = Math.max(9, (fs * room) / wmax);
      v = { txt, font: `800 ${fs.toFixed(1)}px ${fam}` };
      if (labelMemo.size > 8) labelMemo.clear();
      labelMemo.set(key, v);
      return v;
    };

    const drawBackdrop = (g, G, now, waiting, quiet) => {
      const apexY = G.top - G.gap * 0.7, baseY = G.bTop - G.gap * 0.15, half = ((G.R + 1) / 2) * G.gap + G.gap * 0.45;
      const cone = g.createLinearGradient(0, apexY, 0, baseY);
      cone.addColorStop(0, "rgba(198,240,0,0.045)");
      cone.addColorStop(1, "rgba(164,92,255,0.075)");
      g.fillStyle = cone;
      g.beginPath();
      g.moveTo(G.cx - G.gap * 1.2, apexY); g.lineTo(G.cx + G.gap * 1.2, apexY); g.lineTo(G.cx + half, baseY); g.lineTo(G.cx - half, baseY);
      g.closePath(); g.fill();
      const pulse = waiting ? (quiet ? 0.6 : 0.5 + 0.5 * Math.sin(now / 170)) : 0, rad = G.gap * 2.6;
      const dg = g.createRadialGradient(G.cx, G.dropY, 0, G.cx, G.dropY, rad);
      dg.addColorStop(0, `rgba(198,240,0,${(0.06 + 0.1 * pulse).toFixed(3)})`);
      dg.addColorStop(1, "rgba(198,240,0,0)");
      g.fillStyle = dg;
      g.fillRect(G.cx - rad, G.dropY - rad, rad * 2, rad * 2);
    };

    const drawBeams = (g, G, now) => {
      if (!beams.length) return;
      g.globalCompositeOperation = "lighter";
      for (let i = beams.length - 1; i >= 0; i--) {
        const bm = beams[i], a = (now - bm.t) / bm.dur;
        if (a >= 1 || bm.i > G.R) { beams.splice(i, 1); continue; }
        const x = bucketX(G, bm.i), yTop = Math.max(0, G.dropY - G.gap), yBot = G.bTop + G.bh * 0.4, k = 1 - a;
        const hw = G.bw * (0.3 + 0.45 * k) * (a < 0.08 ? a / 0.08 : 1);
        const gr = g.createLinearGradient(0, yBot, 0, yTop);
        gr.addColorStop(0, `rgba(${bm.rgb},${(0.5 * k).toFixed(3)})`);
        gr.addColorStop(0.6, `rgba(${bm.rgb},${(0.16 * k).toFixed(3)})`);
        gr.addColorStop(1, `rgba(${bm.rgb},0)`);
        g.fillStyle = gr;
        g.fillRect(x - hw, yTop, hw * 2, yBot - yTop);
        const core = g.createLinearGradient(0, yBot, 0, yTop);
        core.addColorStop(0, `rgba(255,255,255,${(0.4 * k).toFixed(3)})`);
        core.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = core;
        g.fillRect(x - hw * 0.18, yTop, hw * 0.36, yBot - yTop);
      }
      g.globalCompositeOperation = "source-over";
    };

    const drawPegs = (g, G, now, wave) => {
      const building = now - buildT < 2200;
      for (let r = 0; r < G.R; r++) {
        let sc = 1;
        if (building) { const k = clamp01((now - buildT - r * 18) / 240); if (k <= 0) continue; sc = ease.back(k); }
        const y = rowY(G, r), pr = G.pegR * sc;
        // while a ball waits for its drand round, a soft light sweeps down the board
        const wv = wave ? Math.pow(Math.max(0, Math.sin(now / 240 - r * 0.5)), 8) : 0;
        g.fillStyle = wv > 0.02 ? `rgb(${(91 + 64 * wv) | 0},${(100 + 84 * wv) | 0},${(80 - 48 * wv) | 0})` : "#5b6450";
        g.beginPath();
        for (let j = 0; j <= r + 2; j++) {
          if (pegLit.has(r * 64 + j)) continue;
          const x = pegX(G, r, j);
          g.moveTo(x + pr, y); g.arc(x, y, pr, 0, TAU);
        }
        g.fill();
        if (pr > 2.4) {
          g.fillStyle = "rgba(255,255,255,0.2)";
          g.beginPath();
          for (let j = 0; j <= r + 2; j++) {
            const x = pegX(G, r, j) - pr * 0.3, yy = y - pr * 0.35;
            g.moveTo(x + pr * 0.4, yy); g.arc(x, yy, pr * 0.4, 0, TAU);
          }
          g.fill();
        }
      }
      // pegs a ball just struck flare in that ball's colour
      for (const [key, lt] of pegLit) {
        const a = (now - lt.t) / 520, r = key >> 6, j = key & 63;
        if (a >= 1 || r >= G.R) { pegLit.delete(key); continue; }
        const x = pegX(G, r, j), y = rowY(G, r), k = 1 - a;
        g.globalCompositeOperation = "lighter";
        g.fillStyle = `rgba(${lt.rgb},${(0.22 * k).toFixed(3)})`;
        g.beginPath(); g.arc(x, y, G.pegR * (2.2 + 2.2 * k), 0, TAU); g.fill();
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = 0.55 + 0.45 * k;
        g.fillStyle = lt.c;
        g.beginPath(); g.arc(x, y, G.pegR * (1 + 0.6 * ease.out(k)), 0, TAU); g.fill();
        g.globalAlpha = 1;
        g.fillStyle = `rgba(255,255,255,${(0.8 * k).toFixed(3)})`;
        g.beginPath(); g.arc(x, y, G.pegR * 0.5, 0, TAU); g.fill();
      }
    };

    const drawRipples = (g, G, now) => {
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i], a = (now - rp.t) / rp.dur;
        if (a >= 1) { ripples.splice(i, 1); continue; }
        if (a < 0) continue;
        g.strokeStyle = `rgba(${rp.rgb},${((1 - a) * rp.a).toFixed(3)})`;
        g.lineWidth = Math.max(1, G.gap * 0.05) * (1 - a * 0.6);
        g.beginPath(); g.arc(rp.x, rp.y, rp.r0 + (rp.r1 - rp.r0) * ease.out(a), 0, TAU); g.stroke();
      }
    };

    const drawBuckets = (g, G, table, now, quiet) => {
      const flipping = now - flipT < 1500 && prevTable;
      const lab = labels(g, G, table), labPrev = flipping ? labels(g, G, prevTable) : null;
      const building = now - buildT < 2600, rr = Math.min(7, G.bw * 0.28);
      for (let i = 0; i <= G.R; i++) {
        let alpha = 1, yOff = 0, fy = 1, tb = table, lb = lab;
        if (building) {
          const k = clamp01((now - buildT - G.R * 18 - Math.abs(i - G.R / 2) * 16) / 280);
          if (k <= 0) continue;
          alpha = k; yOff = -(1 - ease.out(k)) * G.gap * 0.9;
        }
        if (labPrev) { // risk change: each bucket flips over, from the middle outward
          const k = clamp01((now - flipT - Math.abs(i - G.R / 2) * 22) / 300);
          fy = Math.max(0.02, Math.abs(1 - 2 * k));
          if (k < 0.5) { tb = prevTable; lb = labPrev; }
        }
        const ht = hits[i], flash = ht ? Math.max(0, 1 - (now - ht.t) / (650 + ht.lvl * 160)) : 0;
        yOff += bounce(G, i, now);
        const m = tb[i], T = tierOf(m), x = bucketX(G, i), x0 = -G.bw / 2, y0 = -G.bh / 2;
        g.save();
        g.globalAlpha = alpha;
        g.translate(x, G.bTop + yOff + G.bh / 2);
        g.scale(1, fy);
        if (flash > 0) {
          const pad = G.gap * 0.22 * (quiet ? 0.5 : 1 + flash * 0.4);
          g.globalCompositeOperation = "lighter";
          g.fillStyle = `rgba(${T.lvl ? T.rgb : "182,190,172"},${(0.4 * flash).toFixed(3)})`;
          rrect(g, x0 - pad, y0 - pad, G.bw + pad * 2, G.bh + pad * 2, rr + pad); g.fill();
          g.globalCompositeOperation = "source-over";
        }
        g.save();
        rrect(g, x0, y0, G.bw, G.bh, rr); g.clip();
        g.fillStyle = T.c; g.fillRect(x0, y0, G.bw, G.bh);
        g.fillStyle = "rgba(255,255,255,0.22)"; g.fillRect(x0, y0, G.bw, G.bh * 0.22);
        g.fillStyle = "rgba(0,0,0,0.22)"; g.fillRect(x0, y0 + G.bh * 0.76, G.bw, G.bh * 0.24);
        if (T.lvl === 5 && !quiet) { // diamond buckets glint
          const sx = x0 + (((now / 1700 + i * 0.13) % 1.6) - 0.3) * G.bw * 1.6;
          g.fillStyle = "rgba(255,255,255,0.45)";
          g.beginPath(); g.moveTo(sx, y0); g.lineTo(sx + G.bw * 0.25, y0); g.lineTo(sx - G.bw * 0.15, y0 + G.bh); g.lineTo(sx - G.bw * 0.4, y0 + G.bh); g.closePath(); g.fill();
        }
        if (flash > 0) { g.fillStyle = `rgba(255,255,255,${(0.55 * flash * flash).toFixed(3)})`; g.fillRect(x0, y0, G.bw, G.bh); }
        g.restore();
        if (i === hover) { g.strokeStyle = "rgba(242,246,236,0.9)"; g.lineWidth = 1.5; rrect(g, x0 - 1, y0 - 1, G.bw + 2, G.bh + 2, rr + 1); g.stroke(); }
        g.fillStyle = T.ink; g.font = lb.font; g.textAlign = "center"; g.textBaseline = "middle";
        if (G.vertical) g.rotate(-Math.PI / 2);
        g.fillText(lb.txt[i], 0, G.vertical ? 0 : 1);
        g.restore();
      }
    };

    // under the buckets: the expected bell curve (ghost) and where YOUR balls actually landed this visit
    const drawTally = (g, G, table) => {
      if (G.hh < 6) return;
      const tl = tally[G.R], P = PROBS[G.R], n = tl.reduce((a, c) => a + c, 0), base = G.bTop + G.bh + 6 + G.hh, bw = clamp(G.bw * 0.32, 2, 12);
      let mx = 0;
      for (let i = 0; i <= G.R; i++) mx = Math.max(mx, P[i] * Math.max(1, n), tl[i]);
      for (let i = 0; i <= G.R; i++) {
        const x = bucketX(G, i), eh = ((P[i] * Math.max(1, n)) / mx) * G.hh, ah = (tl[i] / mx) * G.hh;
        g.fillStyle = "rgba(242,246,236,0.09)";
        g.fillRect(x - bw / 2, base - eh, bw, eh);
        if (ah > 0) {
          const T = tierOf(table[i]);
          g.fillStyle = T.lvl ? `rgba(${T.rgb},0.75)` : "rgba(182,190,172,0.55)";
          g.fillRect(x - bw / 2 + 1, base - ah, Math.max(1, bw - 2), Math.max(1, ah));
        }
      }
    };

    // a waiting ball floats in a magnetic cradle with a comet orbiting it
    const drawCradle = (g, G, b, x, y, now, age, quiet) => {
      const r = G.ballR;
      if (quiet) {
        g.strokeStyle = `rgba(${b.rgb},0.45)`; g.lineWidth = 1.5; g.setLineDash([3, 4]);
        g.beginPath(); g.arc(x, y, r * 1.9, 0, TAU); g.stroke(); g.setLineDash([]);
        return;
      }
      const pz = 0.5 + 0.5 * Math.sin(now / 160 + b.n);
      g.strokeStyle = `rgba(${b.rgb},${(0.22 + 0.3 * pz).toFixed(3)})`;
      g.lineWidth = Math.max(1, r * 0.18);
      g.beginPath(); g.ellipse(x, G.dropY + r * 1.6, r * (1.25 + 0.25 * pz), r * 0.36, 0, 0, TAU); g.stroke();
      const spd = (b.turbo ? 5 : 3.4) * (1 + Math.min(0.7, age / 9000)), base = (now / 1000) * spd + b.n;
      for (let k = 0; k < 9; k++) {
        const a = base - k * 0.32, f = 1 - k / 9;
        g.fillStyle = `rgba(${b.rgb},${(0.85 * f).toFixed(3)})`;
        g.beginPath(); g.arc(x + Math.cos(a) * r * 1.95, y + Math.sin(a) * r * 1.8, Math.max(0.7, r * 0.16 * f + 0.3), 0, TAU); g.fill();
      }
    };

    // a tapered streak through the last few frames' positions, hotter when the ball rides the edge
    const drawTrail = (g, b, r) => {
      const t = b.trail, n = t.length;
      if (n < 2) return;
      g.lineCap = "round";
      for (let i = 1; i < n; i++) {
        const k = i / n;
        g.strokeStyle = `rgba(${b.rgb},${(k * k * (0.3 + b.heat * 0.35)).toFixed(3)})`;
        g.lineWidth = r * (0.35 + 1.25 * k);
        g.beginPath(); g.moveTo(t[i - 1].x, t[i - 1].y); g.lineTo(t[i].x, t[i].y); g.stroke();
      }
      g.lineCap = "butt";
    };

    const drawBall = (g, b, x, y, r, sx, sy, ang, alpha, glow) => {
      if (alpha <= 0.01 || r <= 0.3) return;
      g.save();
      g.globalAlpha = alpha;
      g.translate(x, y);
      g.globalCompositeOperation = "lighter";
      const hr = r * glow, hg = g.createRadialGradient(0, 0, r * 0.4, 0, 0, hr);
      hg.addColorStop(0, `rgba(${b.rgb},0.5)`);
      hg.addColorStop(1, `rgba(${b.rgb},0)`);
      g.fillStyle = hg;
      g.beginPath(); g.arc(0, 0, hr, 0, TAU); g.fill();
      g.globalCompositeOperation = "source-over";
      g.rotate(ang);
      g.scale(sx, sy);
      // keep the specular highlight top-left on screen whatever the stretch direction
      const c = Math.cos(-ang), sn = Math.sin(-ang), ox = -0.35 * r, oy = -0.4 * r;
      const bg = g.createRadialGradient((ox * c - oy * sn) / sx, (ox * sn + oy * c) / sy, r * 0.06, 0, 0, r);
      bg.addColorStop(0, "#ffffff");
      bg.addColorStop(0.32, b.c);
      bg.addColorStop(1, b.dark);
      g.fillStyle = bg;
      g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
      g.strokeStyle = "rgba(255,255,255,0.35)";
      g.lineWidth = Math.max(0.8, r * 0.13);
      g.beginPath(); g.arc(0, 0, r * 0.62, b.spin, b.spin + 1.3); g.stroke();
      g.restore();
    };

    const drawBalls = (g, G, dt, now, quiet) => {
      let removed = false;
      for (const b of balls) {
        const r = G.ballR;
        let x, y, sx = 1, sy = 1, ang = 0, alpha = 1, scale = 1, glow = 2.3;
        if (b.state === "wait" || (b.state === "drop" && now < b.t0)) {
          ({ x, y } = hoverPos(G, b, now));
          const age = now - b.born;
          if (quiet) alpha = 0.8 + 0.2 * Math.sin(age / 700);
          else scale = ease.back(clamp01(age / 280));
          drawCradle(g, G, b, x, y, now, age, quiet);
          b.trail.length = 0;
        } else if (b.state === "fizz") {
          const a = (now - b.t1) / 320;
          if (a >= 1) { b.dead = removed = true; continue; }
          ({ x, y } = hoverPos(G, b, b.t1));
          scale = 1 - a; alpha = 1 - a;
        } else {
          const e = now - b.t0, end = b.cum[b.R + 1];
          if (e >= end) { // landed: sink into the bucket and fade
            const a = (e - end) / (b.turbo ? 220 : 420);
            if (a >= 1) { b.dead = removed = true; continue; }
            const lp = contact(G, b, b.R);
            x = lp.x; y = lp.y + ease.out(a) * G.bh * 0.45 + bounce(G, b.bucket, now);
            alpha = 1 - a; scale = 1 - a * 0.35;
            if (b.trail.length) b.trail.shift();
            if (!quiet) drawTrail(g, b, r);
          } else {
            const st = flight(G, b, now);
            x = st.x; y = st.y;
            if (!quiet) {
              if (st.k > 0 && st.since < 80) { const q = (1 - st.since / 80) * 0.26; sx = 1 + q; sy = 1 - q; } // squash on the peg
              else { const q = Math.min(0.2, (Math.hypot(st.vx, st.vy) / b.durs[st.k]) * 0.3); ang = Math.atan2(st.vy, st.vx); sx = 1 + q; sy = 1 - q * 0.6; } // stretch in flight
            }
            b.spin += (st.k > 0 && b.bits[st.k - 1] ? 1 : -1) * dt * 11;
            // heat = how far out toward the edge buckets the ball really is right now
            const hk = st.k > 0 ? Math.abs(b.cols[st.k] - st.k / 2) / Math.max(1, b.R / 2) : 0;
            b.heat += (hk - b.heat) * Math.min(1, dt * 6);
            glow = 2.3 + b.heat * 1.8;
            if (!quiet) {
              b.trail.push({ x, y });
              if (b.trail.length > (b.turbo ? 9 : 14)) b.trail.shift();
              drawTrail(g, b, r);
            }
          }
        }
        drawBall(g, b, x, y, r * scale, sx, sy, ang, alpha, glow);
      }
      if (removed) {
        for (let i = balls.length - 1; i >= 0; i--) if (balls[i].dead) balls.splice(i, 1);
        syncLock();
      }
    };

    const drawParts = (g, dt) => {
      if (!parts.length) return;
      g.globalCompositeOperation = "lighter";
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0) { parts.splice(i, 1); continue; }
        p.vy += p.gr * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        const k = p.life / p.max;
        g.fillStyle = `rgba(${p.rgb},${k.toFixed(3)})`;
        g.beginPath(); g.arc(p.x, p.y, p.r * (0.4 + 0.6 * k), 0, TAU); g.fill();
      }
      g.globalCompositeOperation = "source-over";
    };

    // the multiplier that ball really landed on, rising out of its bucket
    const drawPops = (g, G, now, quiet) => {
      for (let i = pops.length - 1; i >= 0; i--) {
        const p = pops[i], a = (now - p.t) / p.dur;
        if (a >= 1 || p.i > G.R) { pops.splice(i, 1); continue; }
        const big = p.T.lvl >= 3, fs = clamp(G.gap * 0.56, 15, 48) * (big ? 1.3 : 1);
        const rise = quiet ? 0 : ease.out(Math.min(1, a * 1.4)) * G.gap * (big ? 2.1 : 1.5);
        const sc = quiet ? 1 : a < 0.16 ? Math.max(0.05, ease.back(a / 0.16)) : 1;
        g.font = `${fs.toFixed(1)}px "Luckiest Guy", Impact, sans-serif`;
        const tw = g.measureText(p.txt).width;
        g.save();
        g.globalAlpha = a > 0.62 ? 1 - (a - 0.62) / 0.38 : 1;
        g.translate(clamp(bucketX(G, p.i), tw / 2 + 6, G.w - tw / 2 - 6), G.bTop - G.gap * 0.4 - rise);
        g.scale(sc, sc);
        g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
        g.lineWidth = Math.max(3, fs * 0.2); g.strokeStyle = "rgba(5,6,4,0.88)";
        g.strokeText(p.txt, 0, 0);
        g.fillStyle = p.T.lvl ? p.T.c : "#b6beac";
        g.fillText(p.txt, 0, 0);
        g.restore();
      }
    };

    const drawWaitNote = (g, G, now, quiet) => {
      let hi = 0, lo = 0;
      for (const b of balls) if (b.state === "wait") { const o = SLOTS[b.slot % SLOTS.length]; hi = Math.max(hi, o); lo = Math.min(lo, o); }
      const fs = clamp(G.gap * 0.3, 10, 16), txt = "dropping…";
      g.font = `600 ${fs.toFixed(1)}px Rubik, system-ui, sans-serif`;
      g.textBaseline = "middle";
      const tw = g.measureText(txt).width, pad = G.gap * 0.75 + G.ballR * 1.4;
      let x = G.cx + hi * G.gap + pad;
      g.textAlign = "left";
      if (x + tw > G.w - 6) { x = G.cx + lo * G.gap - pad; g.textAlign = "right"; if (x - tw < 6) return; }
      g.fillStyle = `rgba(182,190,172,${quiet ? 0.75 : (0.55 + 0.3 * Math.sin(now / 300)).toFixed(3)})`;
      g.fillText(txt, x, G.dropY);
    };

    // ---------------------------------------------------------------- the game
    const game = {
      key: "plinko", auto: true, concurrent: true,
      maxMult: () => fullTable(rows, risk)[0] / 100,
      params: () => E(api, ["uint256", "uint256"], [rows, risk]),
      // instantly: a ball pops into the dropper and hovers there until its result is settled
      anticipate(n, turbo) {
        const b = newBall(n, turbo);
        balls.push(b);
        syncLock();
        dirty = true;
        if (!calm() && s.w > 40) {
          const G = layout(), p = hoverPos(G, b, b.born);
          ring({ x: p.x, y: p.y, t: b.born, dur: 420, r0: G.ballR * 0.6, r1: G.ballR * 3.2, rgb: b.rgb, a: 0.9 });
          spray(G, p.x, p.y, b.rgb, 8, 0.9, TAU, 0.45);
        }
      },
      async reveal(r, n, turbo) {
        let b = balls.find((x) => x.n === n && x.state === "wait");
        if (!b) { b = newBall(n, turbo); balls.push(b); syncLock(); }
        try {
          const d = ev(r, "PlinkoDropped");
          if (!d) throw new Error("no PlinkoDropped event");
          const path = BigInt(d.path), bucket = Number(d.bucket), mult = Number(d.multX100);
          const R = b.R, bits = [], cols = [0];
          if (!Number.isInteger(bucket) || !Number.isInteger(mult) || mult < 0) throw new Error("malformed PlinkoDropped event");
          for (let i = 0; i < R; i++) { const bit = Number((path >> BigInt(i)) & 1n); bits.push(bit); cols.push(cols[i] + bit); }
          // never draw a path or a bucket the chain did not produce: if the event does not fit
          // this board, the ball fizzes and the Shell still reports the real payout
          if (path < 0n || path >> BigInt(R) !== 0n || cols[R] !== bucket) throw new Error(`path ${d.path} / bucket ${bucket} does not fit a ${R}-row board`);
          if (fullTable(R, b.risk)[bucket] !== mult) console.warn("plinko: bucket label differs from the event's multiplier; showing the event's", d);
          const speed = (turbo ? 1 / 3 : 1) * (calm() ? 0.65 : 1);
          const hop = (R === 8 ? 175 : R === 12 ? 150 : 128) * speed;
          const durs = [hop * 1.5];
          for (let i = 0; i < R; i++) durs.push(hop * (1 - (0.3 * i) / Math.max(1, R - 1)) * (i === R - 1 ? 1.25 : 1));
          const cum = [0];
          for (const x of durs) cum.push(cum[cum.length - 1] + x);
          // balls settled together leave the dropper a beat apart so they never overlap
          const t0 = Math.max(performance.now(), lastRelease + (turbo ? 70 : 140));
          lastRelease = t0;
          Object.assign(b, { state: "drop", t0, R, bits, cols, durs, cum, bucket: cols[R], mult, turbo: !!turbo, next: -1, trail: [], heat: 0 });
          bump(t0 - performance.now() + cum[R + 1] + 2400);
          if (!live()) return;
          await sleep(t0 + cum[R + 1] - performance.now());
          await sleep(turbo ? 60 : 200);
          if (b.next <= b.R && balls.includes(b) && (document.hidden || s.w < 40 || s.h < 40)) retire(b);
        } catch (e) {
          console.warn("plinko: could not show this drop", e);
          fizz(b);
        }
      },
      abort(n) {
        const b = balls.find((x) => x.n === n && x.state === "wait");
        if (b) fizz(b);
      },
    };
    const shell = new Shell({
      ctl, board, api, game, label: "Drop 🔻",
      extra: `<div class="g-plinko-opts">
          <div class="g-plinko-row"><span class="g-plinko-lbl">Rows</span><div class="seg" id="rows"><button type="button" data-v="8">8</button><button type="button" data-v="12">12</button><button type="button" data-v="16" class="on">16</button></div></div>
          <div class="g-plinko-row"><span class="g-plinko-lbl">Risk</span><div class="seg" id="risk"><button type="button" data-v="0">Low</button><button type="button" data-v="1" class="on">Medium</button><button type="button" data-v="2">High</button></div></div>
          <div class="g-plinko-info" aria-live="polite"></div>
        </div>`,
    });
    opts = ctl.querySelector(".g-plinko-opts");
    const infoEl = ctl.querySelector(".g-plinko-info");
    const info = () => {
      const t = fullTable(rows, risk), mid = rows / 2, P = PROBS[rows];
      infoEl.innerHTML =
        `<span>Edges</span><span><b style="color:${tierOf(t[0]).tip}">${fmtFull(t[0])}×</b> · 1 in ${oneIn(P[0] * 2)}</span>` +
        `<span>Middle</span><span><b style="color:${tierOf(t[mid]).tip}">${fmtFull(t[mid])}×</b> · 1 in ${oneIn(P[mid])}</span>`;
    };

    // ---------------------------------------------------------------- bucket odds on hover / tap
    const hideTip = () => {
      tip.hidden = true;
      tipKey = "";
      if (hover !== -1) { hover = -1; dirty = true; }
    };
    const showTip = (px, py) => {
      if (s.w < 40) return;
      const G = layout(), i = Math.round((px - G.cx) / G.gap + G.R / 2);
      const inY = py > G.bTop - G.gap * 0.5 && py < G.bTop + G.bh + 10 + G.hh;
      if (!inY || i < 0 || i > G.R) return hideTip();
      if (i !== hover) { hover = i; dirty = true; }
      const m = fullTable(rows, risk)[i], p = PROBS[G.R][i], mine = tally[G.R][i], key = `${G.R}|${risk}|${i}|${mine}`;
      if (key !== tipKey) {
        tipKey = key;
        tip.innerHTML = `<b style="color:${tierOf(m).tip}">${fmtFull(m)}×</b><span>1 in ${oneIn(p)} · ${pctOf(p)}%</span>` + (mine ? `<span>your balls here: ${mine}</span>` : "");
      }
      tip.hidden = false;
      // keep the whole tooltip inside the board, whatever its measured width (narrow phones)
      const half = Math.min(G.w / 2, tip.offsetWidth / 2 + 4);
      tip.style.left = `${clamp(bucketX(G, i), half, G.w - half)}px`;
      tip.style.top = `${G.bTop - 8}px`;
    };
    const local = (e) => { const rc = root.getBoundingClientRect(); return [e.clientX - rc.left, e.clientY - rc.top]; };
    root.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") showTip(...local(e)); });
    // touch and pen fire pointerleave right after pointerup: only a mouse leaving hides the tip,
    // a tapped tip stays up on its timer
    root.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hideTip(); });
    root.addEventListener("pointerdown", (e) => {
      showTip(...local(e));
      clearTimeout(tipTimer);
      if (e.pointerType !== "mouse") tipTimer = setTimeout(hideTip, 2400);
    });

    // ---------------------------------------------------------------- rows / risk (locked while balls are on the board)
    const pick = (id, apply) => {
      const btns = [...ctl.querySelectorAll(`#${id} button`)];
      btns.forEach((btn) => (btn.onclick = () => {
        if (balls.length || btn.classList.contains("on")) return;
        btns.forEach((x) => x.classList.toggle("on", x === btn));
        apply(Number(btn.dataset.v));
        info();
        hideTip();
        dirty = true;
        root.setAttribute("aria-label", `Plinko board: ${rows} rows, ${["low", "medium", "high"][risk]} risk`);
      }));
    };
    pick("rows", (v) => {
      rows = v; L = null; hits = [];
      prevTable = null; flipT = -1e9; // a risk flip in progress belonged to the old row count
      pegLit.clear(); beams.length = 0; pops.length = 0;
      buildT = calm() ? -1e9 : performance.now();
      bump(1800);
      play("plinko.build", v);
    });
    pick("risk", (v) => {
      prevTable = fullTable(rows, risk);
      risk = v; hits = [];
      flipT = calm() ? -1e9 : performance.now();
      bump(1600);
      play("select");
    });
    info();
    root.setAttribute("aria-label", `Plinko board: ${rows} rows, medium risk`);

    // ---------------------------------------------------------------- frame loop (stops when the board leaves the page)
    let frameErr = false;
    const frame = (dt, now) => {
      if (s.w < 40 || s.h < 40) return;
      const idle = !balls.length && !dirty && now > animUntil && !parts.length && !ripples.length && !pops.length && !beams.length && !pegLit.size;
      if (idle) return; // nothing moving: keep the last frame, spend no battery
      dirty = false;
      const G = layout(), g = s.g, table = fullTable(rows, risk), quiet = calm();
      // advance each dropping ball's timeline: sound, light and motion share one clock
      // (the step is consumed before it runs, so a failing step can never replay every frame)
      for (const b of balls) {
        if (b.state !== "drop") continue;
        const e = now - b.t0;
        while (b.next <= b.R) {
          const at = b.next < 0 ? 0 : b.cum[b.next + 1];
          if (e < at) break;
          beat(G, b, b.next++, now, e - at > 250);
        }
      }
      const waiting = balls.some((b) => b.state === "wait" || (b.state === "drop" && now < b.t0));
      g.clearRect(0, 0, G.w, G.h);
      drawBackdrop(g, G, now, waiting, quiet);
      drawBeams(g, G, now);
      drawPegs(g, G, now, waiting && !quiet);
      drawRipples(g, G, now);
      drawBuckets(g, G, table, now, quiet);
      drawTally(g, G, table);
      drawBalls(g, G, dt, now, quiet);
      drawParts(g, dt);
      drawPops(g, G, now, quiet);
      if (balls.some((b) => b.state === "wait")) drawWaitNote(g, G, now, quiet);
    };
    // loop() stops for good if a frame throws, which would freeze the board and keep rows/risk
    // locked: contain the error, reset the context and keep animating.
    // It also stops on dispose: the lobby only hides the stage, so root.isConnected alone would
    // keep it running (and the pegs of a ball still in flight sounding) behind the lobby.
    loop({ get isConnected() { return live(); } }, (dt, now) => {
      try {
        frame(dt, now);
      } catch (e) {
        if (!frameErr) { frameErr = true; console.warn("plinko: frame failed", e); }
        const g = s.g, d = s.cv.width / Math.max(1, s.w);
        if (typeof g.reset === "function") g.reset();
        g.setTransform(d, 0, 0, d, 0, 0);
        g.globalAlpha = 1;
        g.globalCompositeOperation = "source-over";
        dirty = true;
      }
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { labelMemo.clear(); dirty = true; });

    // release the resize observer and timers with the Shell (app.js calls shell.dispose())
    const baseDispose = shell.dispose.bind(shell);
    shell.dispose = () => {
      disposed = true;
      baseDispose();
      s.dispose();
      clearTimeout(tipTimer);
    };
    return shell;
  },
};

export default plinko;
