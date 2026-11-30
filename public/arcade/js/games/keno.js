// SendArcade game: keno. Mounted by app.js through the Shell (see ../shell.js).
//
// A neon ball-draw machine. Pressing Draw spins the drum up at once and it
// keeps tumbling while the bet waits for its drand round. When the settled
// result arrives, the ten drawn balls pop out one by one and fly to their
// cells. Everything shown comes from the KenoDrawn event: the drawn set
// (drawnMask), the hit count and the multiplier. The ball ORDER is the
// contract's own shuffle, recomputed here from r.rand and used only when it
// reproduces drawnMask exactly (otherwise the balls come out in number order).
// Nothing is drawn, hit or hinted at before the result exists.
import { Shell, surface, sleep, ev, h, E, loop, ease, range } from "./util.js";
import { play, register, note } from "../sfx.js";
import { shake } from "../fx.js";

// =================================================================== tables
// Multiplier x100 by [picks][hits]; mirrors KenoFacet.kenoMultX100.
const KENO = { 1: [0, 396], 2: [0, 193, 425], 3: [0, 0, 606, 1333], 4: [0, 0, 289, 809, 2266], 5: [0, 0, 169, 475, 1330, 3726], 6: [0, 0, 0, 470, 1318, 3692, 10338], 7: [0, 0, 0, 276, 773, 2165, 6064, 16980], 8: [0, 0, 0, 0, 808, 2263, 6338, 17746, 49690], 9: [0, 0, 0, 0, 473, 1325, 3711, 10392, 29100, 81480], 10: [0, 0, 0, 0, 297, 832, 2330, 6525, 18270, 51157, 143242] };
const DRAWN = 10;
const MAX_PICKS = 10;
// Ball colours by row of eight (brand tokens: lime, gold, cyan, magenta, violet).
const ROW = ["#c6f000", "#ffb340", "#45e5ff", "#ff3ba7", "#a45cff"];
const DEEP = ["#566800", "#9a5400", "#0b6f80", "#8f0f4c", "#4a1c92"];
const HIT_COLS = ["#c6f000", "#f4ffb0", "#ffb340", "#ffffff", "#9fe0ff"];
const GOLD_COLS = ["#ffb340", "#ffe7a3", "#ffffff", "#c6f000"];
const MAX_PARTS = 320;
const MAX_LABELS = 24;
const BR = 0.105; // ball radius as a fraction of the drum radius
const TAU = Math.PI * 2;
const rowOf = (n) => Math.min(4, Math.floor((n - 1) / 8));
const lerp = (a, b, t) => a + (b - a) * t;
const hzOf = (m) => 440 * Math.pow(2, (m - 69) / 12);
const motionQ = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const calm = () => !!motionQ?.matches;
const fmtX = (x100) => (Number(x100) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "×";
const nextTier = (k, hits) => {
  const t = KENO[k];
  if (!t) return null;
  for (let i = hits + 1; i <= k; i++) if (t[i] > 0) return i;
  return null;
};
const rr = (g, x, y, w, hh, r) => (g.roundRect ? g.roundRect(x, y, w, hh, r) : g.rect(x, y, w, hh));

// Last picks are remembered on this device only (a convenience, never sent anywhere).
const STORE = "sa:keno:picks";
const loadPicks = () => {
  try {
    const a = JSON.parse(localStorage.getItem(STORE) || "[]");
    return Array.isArray(a) ? [...new Set(a.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 40))].slice(0, MAX_PICKS) : [];
  } catch {
    return [];
  }
};
const savePicks = (p) => {
  try {
    localStorage.setItem(STORE, JSON.stringify([...p]));
  } catch {}
};

/**
 * The drawn balls in the contract's draw order. KenoFacet.kenoDraw runs a
 * partial Fisher-Yates over 0..39 with r = keccak256(abi.encodePacked(r, i));
 * encodePacked(bytes32, uint256) is the same 64 bytes as abi.encode. The
 * order is only used when it reproduces the on-chain drawnMask exactly.
 */
function drawOrder(api, rand, mask) {
  const set = range(1, 40).filter((n) => (mask >> BigInt(n - 1)) & 1n);
  try {
    const k256 = api?.E?.keccak256, enc = api?.coder;
    if (k256 && enc && typeof rand === "string" && /^0x[0-9a-fA-F]{64}$/.test(rand)) {
      const deck = range(0, 39), order = [];
      let r = rand, m = 0n;
      for (let i = 0; i < DRAWN; i++) {
        r = k256(enc.encode(["bytes32", "uint256"], [r, i]));
        const j = i + Number(BigInt(r) % BigInt(40 - i));
        [deck[i], deck[j]] = [deck[j], deck[i]];
        order.push(deck[i] + 1);
        m |= 1n << BigInt(deck[i]);
      }
      if (m === mask) return { order, verified: true };
    }
  } catch {}
  return { order: set, verified: false };
}

// =================================================================== sounds
// Each one is tied to something on screen (see the comments).
// a number lights up on the grid (pitch climbs with the pick count)
register("keno.pick", (k = 1) => [{ v: "pluck", n: note(Math.min(k, 10) + 1), g: 0.075, d: 0.2, wet: 0.25 }, { v: "tick", f: 3200, g: 0.025 }]);
// a number is un-picked
register("keno.unpick", (k = 0) => [{ v: "pluck", n: note(Math.min(k, 10) + 1) - 12, g: 0.05, d: 0.14, wet: 0.15 }]);
// the hit counter shakes: an 11th pick is refused
register("keno.nope", () => [{ v: "tick", f: 820, g: 0.06 }, { v: "tick", at: 0.07, f: 620, g: 0.05 }], 140);
// the grid shakes: numbers are locked during a draw
register("keno.locked", () => [{ v: "thump", f0: 210, f1: 150, g: 0.06, d: 0.12 }, { v: "tick", at: 0.04, f: 900, g: 0.03 }], 220);
// quick pick: cells flicker through random sets
register("keno.shuffle", () => [{ v: "rattle", count: 9, gap: 0.042, f: 1900, g: 0.035 }]);
// quick pick lands: the chosen cells pop in one after another
register("keno.qp", (k = 10) => range(0, Math.max(1, k) - 1).map((i) => ({ v: "pluck", n: note(i + 3), at: i * 0.035, g: 0.05, d: 0.16, wet: 0.2, pan: k > 1 ? i / (k - 1) - 0.5 : 0 })));
// the grid empties
register("keno.clear", () => [{ v: "whoosh", f0: 2600, f1: 420, d: 0.28, g: 0.035 }, { v: "pluck", n: 67, at: 0.06, g: 0.045, d: 0.16 }]);
// the drum spins up (on the Draw press)
register("keno.spinup", () => [{ v: "whoosh", f0: 180, f1: 1600, d: 0.5, g: 0.05 }, { v: "thump", f0: 120, f1: 70, g: 0.08, d: 0.2 }, { v: "rattle", at: 0.05, count: 8, gap: 0.035, f: 800, g: 0.04, slow: 0.03 }]);
// balls tumbling in the spinning drum
register("keno.tumble", (s = 1) => [{ v: "rattle", count: 4, gap: 0.075, f: 600 + 260 * s, g: Math.min(0.035, 0.016 + 0.011 * s) }], 260);
// last round's balls drop back into the drum
register("keno.refill", () => [{ v: "rattle", count: 10, gap: 0.028, f: 520, g: 0.04, slow: 0.05 }, { v: "thump", at: 0.06, f0: 170, f1: 90, g: 0.05, d: 0.14 }], 200);
// a ball pops out of the chute
register("keno.pop", (i = 0) => [{ v: "pop", f0: 210, f1: 680 + i * 45, g: 0.085, d: 0.09 }, { v: "whoosh", at: 0.03, f0: 700, f1: 2800, d: 0.22, g: 0.025 }]);
// a ball lands on a number you did not pick
register("keno.land", (i = 0) => [{ v: "thump", f0: 250, f1: 130, g: 0.06, d: 0.1 }, { v: "tick", f: 1500 + i * 70, g: 0.035 }]);
// a ball lands on one of your numbers (pitch climbs with each hit)
register("keno.hit", (n = 1) => {
  const s = Math.min(Math.max(1, n), 8);
  return [
    { v: "pop", f0: hzOf(note(s)) * 0.5, f1: hzOf(note(s)), g: 0.08, d: 0.09 },
    { v: "bell", n: note(s + 2), at: 0.02, g: 0.1, d: 0.8, ratio: 2, index: 1.1 },
    { v: "bell", n: note(s + 4), at: 0.07, g: 0.045, d: 0.55, ratio: 3, index: 0.6, pan: 0.45, wet: 0.5 },
    { v: "bell", n: note(s + 7), at: 0.12, g: 0.03, d: 0.5, ratio: 2, index: 0.5, pan: -0.45, wet: 0.55 },
  ];
});
// a paytable row lights up (a new paying tier is reached)
register("keno.tier", (lvl = 1) => {
  const b = Math.min(Math.max(1, lvl), 7) + 2;
  return [{ v: "whoosh", f0: 380, f1: 3800, d: 0.4, g: 0.03 }].concat([0, 2, 4].map((st, i) => ({ v: "bell", n: note(b + st), at: 0.1 + i * 0.045, g: 0.065, d: 1.1, ratio: 2, index: 0.9, pan: (i - 1) * 0.45, wet: 0.5 })));
});
// last-ball suspense: the drum spins harder and the next tier pulses
register("keno.tension", () => [{ v: "rattle", count: 16, gap: 0.034, f: 1000, g: 0.04, slow: 0.03 }, { v: "whoosh", f0: 260, f1: 2400, d: 0.75, g: 0.04 }]);

// =================================================================== KENO
const keno = {
  key: "keno", icon: "🔢", tag: "Pick 1–10", blurb: "10 of 40 drawn. Hit them all for 1,432×.", rtp: "~98% back",
  mount({ ctl, board, api }) {
    const picks = new Set(loadPicks());
    const pending = new Map(); // bet n -> picks at the moment it was placed
    let shell = null, qpBtn = null, clrBtn = null, kinfo = null;
    let revealing = false, tension = false, marks = false, lastDoneAt = 0, resetTimer = 0, qpTok = 0, lastTumble = 0;

    const cellsHtml = range(1, 40).map((n) => {
      const r = rowOf(n);
      return `<button type="button" class="g-keno-cell" data-n="${n}" aria-pressed="false" aria-label="${n}" style="--ball:${ROW[r]};--deep:${DEEP[r]}"><span class="g-keno-num">${n}</span></button>`;
    }).join("");
    const wrap = h(`<div class="g-keno">
      <div class="g-keno-in">
        <section class="g-keno-machine" aria-label="Draw machine">
          <div class="g-keno-drumslot"><div class="g-keno-drum"></div><span class="g-keno-queue" hidden></span></div>
          <div class="g-keno-score"><div class="g-keno-hits"><b class="g-keno-hitsn">0</b><span class="g-keno-hitsk"></span></div><div class="g-keno-now"></div></div>
          <div class="g-keno-tray" aria-hidden="true">${range(1, DRAWN).map(() => `<span class="g-keno-slot"><i></i></span>`).join("")}</div>
          <div class="g-keno-proof" hidden title="Ball order recomputed in your browser from this play's random value with the game's own shuffle.">✔ on-chain draw order</div>
          <p class="g-keno-status"></p>
          <p class="g-keno-sr" aria-live="polite"></p>
        </section>
        <div class="g-keno-gridbox"><div class="g-keno-grid" role="group" aria-label="Numbers 1 to 40">${cellsHtml}</div></div>
        <aside class="g-keno-pay" aria-label="Multipliers"></aside>
      </div>
      <div class="g-keno-fx" aria-hidden="true"></div>
    </div>`);
    board.append(wrap);
    // set by dispose(): going back to the lobby only hides the stage, so the board stays
    // connected; nothing may animate or sound once the game is disposed
    let disposed = false;
    const alive = () => !disposed && wrap.isConnected;
    const q = (s) => wrap.querySelector(s);
    const grid = q(".g-keno-grid"), cells = [...grid.children], gridbox = q(".g-keno-gridbox");
    const pay = q(".g-keno-pay"), score = q(".g-keno-score"), hitsN = q(".g-keno-hitsn"), hitsK = q(".g-keno-hitsk"), nowEl = q(".g-keno-now");
    const tray = q(".g-keno-tray"), slots = [...tray.children], proof = q(".g-keno-proof"), statusEl = q(".g-keno-status"), srEl = q(".g-keno-sr"), queueEl = q(".g-keno-queue");
    const drumHost = q(".g-keno-drum"), fxHost = q(".g-keno-fx");
    let drumDirty = true, fxDirty = false;
    const ds = surface(drumHost, () => (drumDirty = true));
    const fs = surface(fxHost);

    // ------------------------------------------------------------- small helpers
    const cellOf = (n) => cells[n - 1];
    const flash = (el, cls, ms = 600) => {
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
      clearTimeout(el["_" + cls]);
      el["_" + cls] = setTimeout(() => el.classList.remove(cls), ms);
    };
    const setS = (n, s) => {
      const c = cellOf(n);
      if ((c.dataset.s ?? "") !== s) c.dataset.s = s;
      c.setAttribute("aria-pressed", String(s === "pick" || s === "hit" || s === "miss"));
      c.setAttribute("aria-label", n + (s === "hit" ? ", drawn, hit" : s === "drawn" ? ", drawn" : s === "miss" ? ", not drawn" : ""));
    };
    const busy = () => pending.size > 0 || revealing;
    const status = (t, wait = false) => {
      statusEl.textContent = t;
      statusEl.classList.toggle("is-wait", wait);
    };
    const setScore = (hits, k) => {
      hitsN.textContent = String(hits);
      hitsK.textContent = k ? `/${k} hit${k > 1 ? "s" : ""}` : " hits";
    };
    // the settled payout in words, always from r.payout through api.chips (no unit maths here)
    const paidText = (r, none) => {
      try {
        const p = BigInt(r?.payout ?? 0);
        if (p <= 0n) return none;
        return typeof api.chips === "function" ? `${api.chips(p)} Send Power back` : "Send Power back";
      } catch {
        return "settled";
      }
    };
    const center = (n) => {
      const fr = fxHost.getBoundingClientRect(), c = cellOf(n).getBoundingClientRect();
      return { x: c.left - fr.left + c.width / 2, y: c.top - fr.top + c.height / 2, s: Math.min(c.width, c.height) };
    };

    // ------------------------------------------------------------- paytable
    let payRows = [];
    const renderPay = (k) => {
      if (pay.dataset.k === String(k)) return;
      pay.dataset.k = String(k);
      pay.classList.toggle("is-tops", !k);
      if (!k) {
        pay.innerHTML = `<div class="g-keno-pay-h">Top multipliers</div>
          <ol class="g-keno-pay-list">${range(1, MAX_PICKS).map((p) => `<li><span class="g-keno-pay-n">${p}</span><span class="g-keno-pay-l">pick${p > 1 ? "s" : ""}</span><b>${fmtX(KENO[p][p])}</b></li>`).join("")}</ol>
          <p class="g-keno-pay-foot">Hit every number you pick</p>
          <p class="g-keno-pay-sum">Pick 1–10 numbers · up to <b>${fmtX(KENO[10][10])}</b></p>`;
        payRows = [];
        return;
      }
      const rows = [];
      KENO[k].forEach((m, hh) => m > 0 && rows.push([hh, m]));
      const zeroTo = rows[0][0] - 1;
      pay.innerHTML = `<div class="g-keno-pay-h">Multipliers <span>${k} pick${k > 1 ? "s" : ""}</span></div>
        <ol class="g-keno-pay-list">${rows.map(([hh, m]) => `<li data-h="${hh}"><span class="g-keno-pay-n">${hh}</span><span class="g-keno-pay-l">hit${hh > 1 ? "s" : ""}</span><b>${fmtX(m)}</b></li>`).join("")}</ol>
        <p class="g-keno-pay-foot">${zeroTo > 0 ? `0–${zeroTo}` : "0"} hits send back 0</p>`;
      payRows = [...pay.querySelectorAll("li")];
    };
    const scrollPay = () => {
      const list = pay.querySelector(".g-keno-pay-list");
      if (!list || list.scrollWidth <= list.clientWidth + 1) return;
      const li = list.querySelector(".is-lit") || list.querySelector(".is-next");
      if (li) list.scrollTo({ left: li.offsetLeft - (list.clientWidth - li.offsetWidth) / 2, behavior: calm() ? "auto" : "smooth" });
    };
    // every row's bar fills toward its hit count; the row matching the hits lights up
    const setPay = (hits, next) => {
      for (const li of payRows) {
        const hh = Number(li.dataset.h);
        li.style.setProperty("--f", Math.min(1, hits / hh).toFixed(3));
        li.classList.toggle("is-lit", hh === hits);
        li.classList.toggle("is-next", hh === next);
      }
      scrollPay();
    };

    // ------------------------------------------------------------- the drum
    const balls = range(1, 40).map((n) => ({ n, x: (Math.random() * 2 - 1) * 0.6, y: Math.random() * 0.8 - 0.1, vx: 0, vy: 0, out: false, hx: 0, hy: 0 }));
    const dg = { cx: 0, cy: 0, R: 1 };
    const drum = {
      spin: 0, target: 0, angle: 0, flash: -1e9, kickAt: -1e9, wake: 0, drawnAt: -1e9,
      step(dt) {
        const s = this.spin, lim = 1 - BR, min = 2 * BR, damp = Math.exp(-(0.7 + 2.6 * Math.max(0, 1 - s)) * dt);
        for (const b of balls) {
          if (b.out) continue;
          b.vy += 3.2 * dt;
          if (s > 0.02) {
            // swirl with the drum, plus air jets from the bottom (lottery style)
            b.vx += -b.y * s * 2.4 * dt;
            b.vy += b.x * s * 2.4 * dt;
            if (b.y > 0.1 && Math.random() < s * 7 * dt) {
              const kk = Math.min(1.4, s);
              b.vy -= (1.6 + Math.random() * 2.2) * kk;
              b.vx += (Math.random() - 0.5) * 2.2 * kk;
            }
          }
          b.vx *= damp;
          b.vy *= damp;
          const sp = Math.hypot(b.vx, b.vy);
          if (sp > 7) { b.vx *= 7 / sp; b.vy *= 7 / sp; }
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          const d = Math.hypot(b.x, b.y);
          if (d > lim) {
            const nx = b.x / d, ny = b.y / d;
            b.x = nx * lim;
            b.y = ny * lim;
            const vn = b.vx * nx + b.vy * ny;
            if (vn > 0) { b.vx -= 1.45 * vn * nx; b.vy -= 1.45 * vn * ny; }
            if (s > 0.02) {
              const tx = -ny, ty = nx, vt = b.vx * tx + b.vy * ty, dv = (s * 2.4 - vt) * Math.min(1, 5 * dt);
              b.vx += dv * tx;
              b.vy += dv * ty;
            }
          }
        }
        for (let i = 0; i < 40; i++) {
          const a = balls[i];
          if (a.out) continue;
          for (let j = i + 1; j < 40; j++) {
            const b = balls[j];
            if (b.out) continue;
            let dx = b.x - a.x, dy = b.y - a.y;
            const dd = dx * dx + dy * dy;
            if (dd >= min * min || dd < 1e-10) continue;
            const dist = Math.sqrt(dd), ov = (min - dist) / 2;
            dx /= dist;
            dy /= dist;
            a.x -= dx * ov; a.y -= dy * ov;
            b.x += dx * ov; b.y += dy * ov;
            const rv = (b.vx - a.vx) * dx + (b.vy - a.vy) * dy;
            if (rv < 0) {
              const jm = -rv * 0.85;
              a.vx -= jm * dx; a.vy -= jm * dy;
              b.vx += jm * dx; b.vy += jm * dy;
            }
          }
        }
      },
      // a burst of air the instant Draw is pressed
      kick() {
        this.kickAt = this.wake = performance.now();
        drumDirty = true;
        if (calm()) return;
        for (const b of balls) if (!b.out) { b.vy -= 1.2 + Math.random() * 2.2; b.vx += (Math.random() - 0.5) * 2; }
      },
      // take ball n out of the drum; returns where it is, in overlay coordinates
      take(n) {
        const b = balls[n - 1];
        const dr = drumHost.getBoundingClientRect(), fr = fxHost.getBoundingClientRect();
        const ox = dr.left - fr.left, oy = dr.top - fr.top;
        const ux = b.out ? 0 : b.x, uy = b.out ? -0.8 : b.y;
        b.out = true;
        this.flash = this.wake = performance.now();
        drumDirty = true;
        return { x: ox + dg.cx + ux * dg.R, y: oy + dg.cy + uy * dg.R, r: Math.max(2.5, BR * dg.R), ex: ox + dg.cx, ey: oy + dg.cy - dg.R * 1.1, R: dg.R };
      },
      // put every drawn ball back (they drop in through the top)
      refill() {
        let any = false;
        for (const b of balls) {
          if (!b.out) continue;
          any = true;
          b.out = false;
          if (calm()) { b.x = b.hx; b.y = b.hy; b.vx = b.vy = 0; continue; }
          b.x = (Math.random() - 0.5) * 0.7;
          b.y = -0.8 + Math.random() * 0.3;
          b.vx = (Math.random() - 0.5) * 1.2;
          b.vy = 1 + Math.random();
        }
        if (any) { this.wake = performance.now(); drumDirty = true; }
        return any;
      },
    };
    for (let i = 0; i < 360; i++) drum.step(1 / 60);
    for (const b of balls) { b.hx = b.x; b.hy = b.y; b.vx = b.vy = 0; }

    const drawBall = (g, x, y, r, n, label = true) => {
      const i = rowOf(n);
      const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.08, x, y, r);
      gr.addColorStop(0, "#ffffff");
      gr.addColorStop(0.28, ROW[i]);
      gr.addColorStop(1, DEEP[i]);
      g.fillStyle = gr;
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      if (!label || r < 7) return;
      g.fillStyle = "rgba(255,255,255,.94)";
      g.beginPath(); g.arc(x, y, r * 0.58, 0, TAU); g.fill();
      g.font = `800 ${Math.round(r * 0.66)}px Rubik, system-ui, sans-serif`;
      g.fillStyle = "#111";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(String(n), x, y + r * 0.05);
    };

    const drawDrum = (dt, now) => {
      drum.spin += (drum.target - drum.spin) * Math.min(1, dt * (drum.target > drum.spin ? 5 : 1.6));
      if (drum.spin > 0.01 || drum.target > 0) drum.wake = now;
      const awake = now - drum.wake < 2400;
      if (!awake && !drumDirty) return; // asleep: nothing moves, nothing to redraw
      // reduced motion: the balls stand still, so a few redraws a second (for the glow) are plenty
      if (!drumDirty && calm() && now - drum.drawnAt < 125) return;
      drum.drawnAt = now;
      drumDirty = false;
      if (awake && !calm()) {
        const sub = dt > 0.022 ? 3 : 2;
        for (let i = 0; i < sub; i++) drum.step(dt / sub);
        drum.angle += dt * drum.spin * 4.2;
      }
      const g = ds.g, w = ds.w, H = ds.h;
      const R = Math.max(8, Math.min(w / 2.3, H / 2.55));
      const cx = w / 2, cy = H / 2 + R * 0.1;
      dg.cx = cx; dg.cy = cy; dg.R = R;
      g.clearRect(0, 0, w, H);
      const s = Math.min(1.6, drum.spin);
      const kick = Math.max(0, 1 - (now - drum.kickAt) / 600), pop = Math.max(0, 1 - (now - drum.flash) / 260);
      // halo
      const halo = g.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.3);
      halo.addColorStop(0, `rgba(164,92,255,${(0.16 + s * 0.2 + kick * 0.3).toFixed(3)})`);
      halo.addColorStop(1, "rgba(164,92,255,0)");
      g.fillStyle = halo;
      g.beginPath(); g.arc(cx, cy, R * 1.3, 0, TAU); g.fill();
      // stand
      g.fillStyle = "#14170f";
      g.strokeStyle = "rgba(198,240,0,.35)";
      g.lineWidth = 1;
      g.beginPath(); rr(g, cx - R * 0.55, cy + R * 0.84, R * 1.1, R * 0.2, R * 0.06); g.fill(); g.stroke();
      // glass sphere: dark interior with a cool fresnel edge
      const body = g.createRadialGradient(cx, cy - R * 0.12, R * 0.1, cx, cy, R);
      body.addColorStop(0, "rgba(26,30,20,.92)");
      body.addColorStop(0.74, "rgba(10,12,8,.95)");
      body.addColorStop(0.93, "rgba(69,229,255,.13)");
      body.addColorStop(1, "rgba(164,92,255,.42)");
      g.fillStyle = body;
      g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill();
      // air jets: the floor of the drum glows while it blows
      const air = Math.min(1, s * 0.7 + kick * 0.6);
      if (air > 0.02) {
        const jet = g.createRadialGradient(cx, cy + R * 0.95, 0, cx, cy + R * 0.95, R * 0.9);
        jet.addColorStop(0, `rgba(198,240,0,${(0.34 * air).toFixed(3)})`);
        jet.addColorStop(1, "rgba(198,240,0,0)");
        g.fillStyle = jet;
        g.beginPath(); g.arc(cx, cy, R * 0.98, 0, TAU); g.fill();
      }
      // balls
      const br = BR * R, lab = br >= 7;
      for (const b of balls) if (!b.out) drawBall(g, cx + b.x * R, cy + b.y * R, br, b.n, lab);
      // front of the glass: a soft specular bloom
      const spec = g.createRadialGradient(cx - R * 0.4, cy - R * 0.46, 0, cx - R * 0.4, cy - R * 0.46, R * 0.5);
      spec.addColorStop(0, "rgba(255,255,255,.2)");
      spec.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = spec;
      g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill();
      // cage: turning meridians and a dashed rim that runs with the spin
      g.lineWidth = Math.max(1, R * 0.016);
      g.strokeStyle = `rgba(69,229,255,${(0.1 + s * 0.12).toFixed(3)})`;
      for (let i = 0; i < 3; i++) {
        const rx = Math.abs(Math.cos(drum.angle * 0.6 + (i * Math.PI) / 3)) * R;
        g.beginPath(); g.ellipse(cx, cy, Math.max(0.5, rx), R, 0, 0, TAU); g.stroke();
      }
      g.lineWidth = Math.max(1.5, R * 0.045);
      g.strokeStyle = "rgba(198,240,0,.35)";
      g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.stroke();
      g.setLineDash([R * 0.16, R * 0.2]);
      g.lineDashOffset = -drum.angle * R;
      g.strokeStyle = `rgba(198,240,0,${Math.min(1, 0.45 + s * 0.4 + kick * 0.3).toFixed(3)})`;
      g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.stroke();
      g.setLineDash([]);
      // glint
      g.strokeStyle = "rgba(255,255,255,.22)";
      g.lineWidth = Math.max(1, R * 0.055);
      g.lineCap = "round";
      g.beginPath(); g.arc(cx, cy, R * 0.8, Math.PI * 1.1, Math.PI * 1.36); g.stroke();
      // chute (flashes as a ball leaves)
      const cw = Math.max(6, br * 2.8), ch = R * 0.22, chy = cy - R - ch + R * 0.05;
      g.fillStyle = pop ? `rgba(198,240,0,${(0.2 + pop * 0.65).toFixed(3)})` : "#0c0e09";
      g.strokeStyle = "rgba(198,240,0,.7)";
      g.lineWidth = Math.max(1, R * 0.02);
      g.beginPath(); rr(g, cx - cw / 2, chy, cw, ch, cw * 0.3); g.fill(); g.stroke();
    };

    // ------------------------------------------------------------- overlay fx: flying balls, sparks, rings
    const flights = [], parts = [], rings = [], labels = [];
    // a word that pops out of a cell and floats up ("HIT!", the multiplier you just reached)
    const labelAt = (x, y, txt, c, size, dur) => {
      if (calm() || labels.length >= MAX_LABELS) return;
      labels.push({ x, y, txt, c, size, dur, t0: performance.now() });
    };
    const sparkAt = (x, y, count, cols, power = 1) => {
      if (calm()) return;
      for (let i = 0; i < count && parts.length < MAX_PARTS; i++) {
        const a = Math.random() * TAU, v = (110 + Math.random() * 380) * power, life = 0.4 + Math.random() * 0.5;
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 90 * power, life, max: life, c: cols[i % cols.length], w: (1.4 + Math.random() * 2.2) * Math.min(1.6, power) });
      }
    };
    const ringAt = (x, y, r0, r1, c, a, dur, w) => {
      if (calm() || rings.length > 48) return;
      rings.push({ x, y, r0, r1, c, a, dur, w, t0: performance.now() });
    };
    const flightAt = (f, k) => {
      const KA = 0.16; // first: up the chute; then an arc into the cell
      if (k < KA) {
        const t = ease.inOut(k / KA);
        return { x: lerp(f.x0, f.ex, t), y: lerp(f.y0, f.ey, t), r: f.r0 * (1 + 0.2 * t) };
      }
      const t0 = (k - KA) / (1 - KA), t = t0 < 0.5 ? 2 * t0 * t0 : 1 - Math.pow(-2 * t0 + 2, 2) / 2, u = 1 - t;
      return {
        x: u * u * u * f.ex + 3 * u * u * t * f.p1x + 3 * u * t * t * f.p2x + t * t * t * f.tx,
        y: u * u * u * f.ey + 3 * u * u * t * f.p1y + 3 * u * t * t * f.p2y + t * t * t * f.ty,
        r: lerp(f.r0 * 1.2, f.r1, t) * (1 + 0.32 * Math.sin(t0 * Math.PI)),
      };
    };
    const drawFx = (dt, now) => {
      const g = fs.g;
      if (!flights.length && !parts.length && !rings.length && !labels.length) {
        if (fxDirty) { g.clearRect(0, 0, fs.w, fs.h); fxDirty = false; }
        return;
      }
      fxDirty = true;
      g.clearRect(0, 0, fs.w, fs.h);
      for (let i = rings.length - 1; i >= 0; i--) {
        const o = rings[i], k = (now - o.t0) / o.dur;
        if (k >= 1) { rings.splice(i, 1); continue; }
        if (k <= 0) continue;
        g.globalAlpha = (1 - k) * o.a;
        g.strokeStyle = o.c;
        g.lineWidth = Math.max(0.5, o.w * (1 - k));
        g.beginPath(); g.arc(o.x, o.y, lerp(o.r0, o.r1, ease.out(k)), 0, TAU); g.stroke();
      }
      g.globalCompositeOperation = "lighter";
      g.lineCap = "round";
      const dmp = Math.exp(-3.2 * dt);
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0) { parts.splice(i, 1); continue; }
        p.vx *= dmp;
        p.vy = p.vy * dmp + 520 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        g.globalAlpha = Math.min(1, (p.life / p.max) * 1.5);
        g.strokeStyle = p.c;
        g.lineWidth = p.w;
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); g.stroke();
      }
      for (let i = flights.length - 1; i >= 0; i--) {
        const f = flights[i], k = (now - f.t0) / f.dur;
        if (k >= 1) { flights.splice(i, 1); continue; }
        const p = flightAt(f, Math.max(0, k));
        f.trail.push(p);
        if (f.trail.length > 10) f.trail.shift();
        g.fillStyle = ROW[rowOf(f.num)];
        for (let j = 0; j < f.trail.length - 1; j++) {
          const t = f.trail[j], a = (j + 1) / f.trail.length;
          g.globalAlpha = a * 0.3;
          g.beginPath(); g.arc(t.x, t.y, t.r * (0.35 + a * 0.55), 0, TAU); g.fill();
        }
      }
      g.globalCompositeOperation = "source-over";
      for (const f of flights) {
        const p = f.trail[f.trail.length - 1];
        if (!p) continue;
        const glow = g.createRadialGradient(p.x, p.y, p.r * 0.6, p.x, p.y, p.r * 2.2);
        glow.addColorStop(0, ROW[rowOf(f.num)]);
        glow.addColorStop(1, "rgba(0,0,0,0)");
        g.globalAlpha = 0.45;
        g.fillStyle = glow;
        g.beginPath(); g.arc(p.x, p.y, p.r * 2.2, 0, TAU); g.fill();
        g.globalAlpha = 1;
        drawBall(g, p.x, p.y, p.r, f.num);
      }
      if (labels.length) {
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.lineJoin = "round";
        for (let i = labels.length - 1; i >= 0; i--) {
          const o = labels[i], k = (now - o.t0) / o.dur;
          if (k >= 1) { labels.splice(i, 1); continue; }
          if (k <= 0) continue;
          const sc = k < 0.2 ? Math.max(0.05, ease.back(k / 0.2)) : 1;
          const y = o.y - o.size * 0.5 - ease.out(k) * o.size * 1.5;
          g.globalAlpha = k < 0.72 ? 1 : 1 - (k - 0.72) / 0.28;
          g.font = `${Math.round(o.size * sc)}px 'Luckiest Guy', Impact, system-ui, sans-serif`;
          g.lineWidth = Math.max(2, o.size * 0.18 * sc);
          g.strokeStyle = "rgba(0,0,0,.85)";
          g.strokeText(o.txt, o.x, y);
          g.fillStyle = o.c;
          g.fillText(o.txt, o.x, y);
        }
      }
      g.globalAlpha = 1;
    };

    // stops when the board leaves the page OR the game is disposed (the lobby only hides the
    // stage, so wrap.isConnected alone would keep the drum tumbling there forever)
    loop({ get isConnected() { return alive(); } }, (dt, now) => {
      drawDrum(dt, now);
      drawFx(dt, now);
      // the clatter of tumbling balls, only while the drum visibly spins
      if (drum.spin > 0.35 && !calm() && now - lastTumble > 400) {
        lastTumble = now;
        play("keno.tumble", Math.min(1.6, drum.spin));
      }
    });

    // ------------------------------------------------------------- board state
    const sync = () => {
      const b = busy();
      wrap.classList.toggle("is-drawing", b);
      wrap.classList.toggle("is-tense", tension);
      grid.setAttribute("aria-disabled", String(b));
      const inPlay = pending.size + (revealing ? 1 : 0);
      queueEl.hidden = inPlay < 2;
      queueEl.textContent = `${inPlay} in play`;
      drum.target = !b ? 0 : tension ? 1.9 : 1;
      if (qpBtn) qpBtn.disabled = clrBtn.disabled = b;
    };
    const scanOrder = (P) => {
      let i = 0;
      for (const n of [...P].sort((a, b) => a - b)) cellOf(n).style.setProperty("--d", String(i++));
    };
    const fillSlot = (i, n, hit) => {
      const s = slots[i];
      if (!s) return;
      const r = rowOf(n);
      s.style.setProperty("--ball", ROW[r]);
      s.style.setProperty("--deep", DEEP[r]);
      s.firstChild.textContent = String(n);
      s.classList.add("is-on");
      s.classList.toggle("is-hit", hit);
    };
    // drop the last result from the grid (keeps the tray, dimmed, as "last draw")
    const clearMarks = () => {
      if (!marks) return;
      marks = false;
      for (let n = 1; n <= 40; n++) setS(n, picks.has(n) ? "pick" : "");
      tray.classList.add("is-stale");
      score.classList.remove("is-winning");
      wrap.classList.remove("is-won");
    };
    // a fresh board for the next draw: balls back in the drum, picks only
    // (`settled`: the result is already in, so it no longer says it waits for drand)
    const beginView = (P, settled = false) => {
      clearTimeout(resetTimer);
      if (!alive()) return false;
      const refilled = drum.refill();
      if (refilled) play("keno.refill");
      for (let n = 1; n <= 40; n++) setS(n, P.has(n) ? "pick" : "");
      marks = false;
      for (const s of slots) { s.className = "g-keno-slot"; s.firstChild.textContent = ""; }
      tray.classList.remove("is-stale");
      proof.hidden = true;
      score.classList.remove("is-winning");
      wrap.classList.remove("is-won");
      scanOrder(P);
      const k = P.size;
      renderPay(k);
      setPay(0, nextTier(k, 0));
      setScore(0, k);
      nowEl.textContent = k ? `Top ${fmtX(KENO[k][k])}` : "";
      if (settled) status("Drawing the balls");
      else status("Drawing…", true);
      return refilled;
    };
    // a settled bet without a drawable result: clear any older or half-drawn board and
    // show only the settled payout, so nothing on screen looks like this bet's draw
    const showBare = (r, none) => {
      clearMarks();
      for (const s of slots) { s.className = "g-keno-slot"; s.firstChild.textContent = ""; }
      proof.hidden = true;
      setPay(0, null);
      setScore(0, picks.size);
      nowEl.textContent = "";
      status(`Settled · ${paidText(r, none)}`);
    };
    // keep the last result on screen for a moment before clearing it for the next draw
    const holdMs = () => (shell?.turbo ? 450 : 1400);
    const softReset = () => {
      clearTimeout(resetTimer);
      // never after the board is gone (queued bets still settle after you leave the game)
      if (!alive() || revealing || !marks || !busy()) return;
      const left = holdMs() - (performance.now() - lastDoneAt);
      if (left > 0) { resetTimer = setTimeout(softReset, left); return; }
      beginView(new Set(picks));
    };
    const refresh = () => {
      const k = picks.size;
      if (kinfo) kinfo.innerHTML = k ? `<b>${k}</b>/10 picked · top multiplier <b>${fmtX(KENO[k][k])}</b>` : `Tap or drag across the grid to pick up to 10 numbers`;
      savePicks(picks);
      if (busy()) return;
      renderPay(k);
      setPay(0, null);
      setScore(0, k);
      nowEl.textContent = k ? `Top ${fmtX(KENO[k][k])}` : "";
      status(k ? "Ready · press Draw" : "Pick 1–10 numbers");
    };
    const nope = (msg) => {
      play("keno.nope");
      flash(score, "gk-nope", 420);
      status(msg);
    };
    const lockedNope = () => {
      play("keno.locked");
      flash(gridbox, "gk-nope", 420);
      status("Numbers are locked while the draw is in play");
    };

    // ------------------------------------------------------------- picking
    const applyPick = (n, want) => {
      if (want === picks.has(n)) return;
      if (want && picks.size >= MAX_PICKS) return nope("10 numbers max");
      qpTok++;
      if (marks) clearMarks();
      want ? picks.add(n) : picks.delete(n);
      setS(n, want ? "pick" : "");
      flash(cellOf(n), want ? "gk-pop" : "gk-unpop", 400);
      play(want ? "keno.pick" : "keno.unpick", picks.size);
      refresh();
    };
    // tap to toggle, drag to paint (the first cell decides pick or un-pick)
    let paint = null;
    const cellAt = (x, y) => {
      const el = document.elementFromPoint(x, y)?.closest?.(".g-keno-cell");
      return el && grid.contains(el) ? el : null;
    };
    grid.addEventListener("pointerdown", (e) => {
      const c = e.target.closest(".g-keno-cell");
      if (!c || e.button > 0) return;
      e.preventDefault();
      if (busy()) return lockedNope();
      const n = Number(c.dataset.n);
      paint = { want: !picks.has(n), seen: new Set([n]) };
      applyPick(n, paint.want);
      try { grid.setPointerCapture(e.pointerId); } catch {}
    });
    grid.addEventListener("pointermove", (e) => {
      if (!paint) return;
      if (!e.buttons) { paint = null; return; } // released somewhere we did not hear about
      const c = cellAt(e.clientX, e.clientY);
      if (!c) return;
      const n = Number(c.dataset.n);
      if (paint.seen.has(n)) return;
      paint.seen.add(n);
      if (!busy()) applyPick(n, paint.want);
    });
    const endPaint = () => (paint = null);
    grid.addEventListener("pointerup", endPaint);
    grid.addEventListener("pointercancel", endPaint);
    grid.addEventListener("lostpointercapture", endPaint);
    // keyboard / assistive activation (pointer presses are handled above; their clicks have detail >= 1)
    grid.addEventListener("click", (e) => {
      const c = e.target.closest(".g-keno-cell");
      if (!c || e.detail !== 0) return;
      if (busy()) return lockedNope();
      const n = Number(c.dataset.n);
      applyPick(n, !picks.has(n));
    });

    const sample = (k) => {
      const a = range(1, 40);
      for (let i = 0; i < k; i++) {
        const j = i + Math.floor(Math.random() * (40 - i));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return new Set(a.slice(0, k));
    };
    // Quick pick keeps your pick count (10 when nothing is picked)
    const quickPick = async () => {
      if (busy()) return lockedNope();
      const tok = ++qpTok, k = picks.size || MAX_PICKS;
      if (marks) clearMarks();
      if (!calm() && !shell?.turbo) {
        play("keno.shuffle");
        for (let f = 0; f < 7; f++) {
          const tmp = sample(k);
          for (const c of cells) c.classList.toggle("gk-flick", tmp.has(Number(c.dataset.n)));
          await sleep(52);
          if (tok !== qpTok || busy() || !wrap.isConnected) break;
        }
        for (const c of cells) c.classList.remove("gk-flick");
        if (tok !== qpTok || busy() || !wrap.isConnected) return;
      }
      const fin = [...sample(k)].sort((a, b) => a - b);
      picks.clear();
      for (let n = 1; n <= 40; n++) setS(n, "");
      fin.forEach((n, i) => {
        picks.add(n);
        setS(n, "pick");
        setTimeout(() => flash(cellOf(n), "gk-pop", 400), calm() ? 0 : i * 35);
      });
      play("keno.qp", k);
      refresh();
    };
    const clearAll = () => {
      if (busy()) return lockedNope();
      qpTok++;
      if (!picks.size && !marks) return;
      const had = [...picks];
      picks.clear();
      marks = false;
      for (let n = 1; n <= 40; n++) setS(n, "");
      tray.classList.add("is-stale");
      score.classList.remove("is-winning");
      wrap.classList.remove("is-won");
      had.forEach((n) => flash(cellOf(n), "gk-unpop", 300));
      play("keno.clear");
      refresh();
    };

    // ------------------------------------------------------------- the draw
    const timing = (turbo) => {
      const c = calm(), s = turbo ? 1 / 3 : 1;
      return { gap: (c ? 170 : 300) * s, fly: c ? 0 : 440 * s, tension: 750, refill: 380 * s, sparks: turbo ? 10 : 22, label: turbo ? 560 : 1000 };
    };
    const throwBall = (num, i, T) => {
      const src = drum.take(num);
      if (!T.fly) return Promise.resolve();
      play("keno.pop", i);
      const fr = fxHost.getBoundingClientRect(), cr = cellOf(num).getBoundingClientRect();
      const tx = cr.left - fr.left + cr.width / 2, ty = cr.top - fr.top + cr.height / 2;
      const lift = Math.max(28, src.R * 0.9), top = Math.max(cr.height * 0.6, Math.min(src.ey, ty) - lift);
      flights.push({ num, x0: src.x, y0: src.y, ex: src.ex, ey: src.ey, p1x: src.ex, p1y: top, p2x: lerp(src.ex, tx, 0.72), p2y: top, tx, ty, r0: src.r, r1: Math.min(cr.width, cr.height) * 0.37, t0: performance.now(), dur: T.fly, trail: [] });
      return sleep(T.fly);
    };
    const land = (num, i, P, k, st, T) => {
      if (!alive()) return;
      const hit = P.has(num), at = center(num);
      setS(num, hit ? "hit" : "drawn");
      marks = true;
      fillSlot(i, num, hit);
      if (!hit) {
        play("keno.land", i);
        ringAt(at.x, at.y, at.s * 0.3, at.s * 0.75, ROW[rowOf(num)], 0.5, 380, 2);
        return;
      }
      st.hits++;
      setScore(st.hits, k);
      flash(hitsN, "gk-bump", 450);
      play("keno.hit", st.hits);
      sparkAt(at.x, at.y, T.sparks, HIT_COLS, Math.min(2.2, Math.max(0.6, at.s / 70)));
      ringAt(at.x, at.y, at.s * 0.35, at.s * 1.15, "#c6f000", 0.95, 520, 4);
      const m = KENO[k]?.[st.hits] ?? 0;
      const ls = Math.max(14, Math.min(76, at.s * 0.42));
      if (!(m > 0)) labelAt(at.x, at.y, "HIT!", "#c6f000", ls, T.label);
      else {
        // a paying tier is reached: the multiplier itself pops out of the cell
        labelAt(at.x, at.y, fmtX(m), "#ffb340", ls * 1.2, T.label * 1.15);
        score.classList.add("is-winning");
        nowEl.textContent = `${fmtX(m)} back`;
        flash(nowEl, "gk-bump", 450);
        play("keno.tier", st.hits);
        ringAt(at.x, at.y, at.s * 0.5, at.s * 2.2, "#ffb340", 0.8, 700, 3);
        if (m >= 1000) shake(gridbox, 7, 320);
      }
      setPay(st.hits, nextTier(k, st.hits));
    };

    const game = {
      key: "keno", auto: true, concurrent: false,
      maxMult: () => (KENO[picks.size]?.at(-1) ?? 0) / 100,
      params: () => {
        if (!picks.size) {
          flash(gridbox, "gk-nope", 420);
          status("Pick 1–10 numbers first");
          throw new Error("pick 1 to 10 numbers");
        }
        return E(api, ["uint256"], [[...picks].reduce((m, n) => m | (1n << BigInt(n - 1)), 0n)]);
      },
      stakeOverride: () => null,
      // instant: the drum gets a burst of air and spins up, your numbers start scanning
      anticipate(n) {
        pending.set(n, [...picks]);
        qpTok++;
        for (const c of cells) c.classList.remove("gk-flick");
        drum.kick();
        if (!revealing) {
          if (pending.size === 1) play("keno.spinup");
          if (marks) softReset();
          else beginView(new Set(picks));
          status("Drawing…", true);
        }
        sync();
      },
      async reveal(r, n, turbo) {
        const snap = pending.get(n) ?? [...picks];
        pending.delete(n);
        revealing = true;
        clearTimeout(resetTimer);
        sync();
        try {
          const d = Array.isArray(r?.details) ? ev(r, "KenoDrawn") : null;
          if (!alive()) return;
          if (!d) {
            // no draw event for this bet: show only what the settlement says
            showBare(r, "no draw recorded for this play");
            return;
          }
          if (marks) {
            const left = (turbo ? 350 : 1000) - (performance.now() - lastDoneAt);
            if (left > 0) await sleep(left);
          }
          const P = new Set(snap.map(Number)), k = P.size, T = timing(turbo);
          const mask = BigInt(d.drawnMask);
          const { order, verified } = drawOrder(api, r.rand, mask);
          if (beginView(P, true) && T.fly) await sleep(T.refill);
          proof.hidden = !verified;
          const st = { hits: 0 }, lands = [];
          for (let i = 0; i < order.length; i++) {
            if (!alive()) return;
            const num = order[i];
            if (i === order.length - 1 && i > 0) {
              await Promise.all(lands);
              // suspense before the last ball: decided only from the hits already on the board
              const cur = KENO[k]?.[st.hits] ?? 0, nxt = KENO[k]?.[st.hits + 1] ?? 0;
              if (!turbo && !calm() && nxt > cur && nxt >= 400 && alive()) {
                tension = true;
                sync();
                const li = payRows.find((x) => Number(x.dataset.h) === st.hits + 1);
                li?.classList.add("is-tense");
                status("Last ball…");
                play("keno.tension");
                await sleep(T.tension);
                li?.classList.remove("is-tense");
                tension = false;
                sync();
              }
            }
            status(`Ball ${i + 1} of ${order.length}`);
            lands.push(throwBall(num, i, T).then(() => land(num, i, P, k, st, T)));
            await sleep(T.gap);
          }
          await Promise.all(lands);
          if (!alive()) return;
          // the on-chain event is the source of truth for hits and the multiplier
          const hitsC = Number(d.hits), multC = Number(d.multX100);
          if (st.hits !== hitsC) { st.hits = hitsC; setScore(hitsC, k); }
          for (const p of P) if (!((mask >> BigInt(p - 1)) & 1n)) setS(p, "miss");
          setPay(hitsC, null);
          score.classList.toggle("is-winning", multC > 0);
          wrap.classList.toggle("is-won", multC > 0); // the paying cells shimmer until the next draw
          // a win the pool or daily limit cut short pays less than the table: say so
          let capped = false;
          try { capped = multC > 0 && BigInt(r.payout) * 10000n < BigInt(r.stake) * BigInt(multC) * 95n; } catch {}
          nowEl.textContent = multC > 0 ? fmtX(multC) + (capped ? " · capped" : "") : "No hits";
          const msg = `${hitsC} of ${k} hit · ${paidText(r, "nothing back this round")}`;
          status(msg);
          srEl.textContent = `Drawn: ${order.join(", ")}. ${msg}.`;
          if (k > 1 && hitsC === k && T.fly) {
            [...P].forEach((p, j) => setTimeout(() => {
              if (!alive()) return;
              const c = center(p);
              ringAt(c.x, c.y, c.s * 0.4, c.s * 1.8, "#ffb340", 0.9, 650, 3);
              sparkAt(c.x, c.y, 8, GOLD_COLS, 1);
            }, j * 70));
          }
          lastDoneAt = performance.now();
        } catch (e) {
          // never let a display problem jam the Shell's reveal queue; still show the settled result
          console.error("keno: reveal failed", e);
          if (alive()) showBare(r, "nothing back this round");
          lastDoneAt = performance.now();
        } finally {
          revealing = false;
          tension = false;
          sync();
          if (pending.size && marks) softReset();
        }
      },
      abort(n) {
        pending.delete(n);
        sync();
        if (!busy()) {
          clearTimeout(resetTimer);
          if (!marks) setPay(0, null); // stop the "next tier" pulse of the cancelled draw
          status("Play not placed · numbers unlocked");
        }
      },
    };

    shell = new Shell({
      ctl, board, api, game, label: "Draw 🎱",
      extra: `<div class="g-keno-ctl">
          <div class="g-keno-ctl-row"><button class="btn ghost sm" id="qp" type="button" title="Random numbers (keeps your pick count)">🎲 Quick pick</button><button class="btn ghost sm" id="clr" type="button">Clear</button></div>
          <div class="g-keno-ctl-info" id="kinfo"></div>
        </div>`,
    });
    qpBtn = ctl.querySelector("#qp");
    clrBtn = ctl.querySelector("#clr");
    kinfo = ctl.querySelector("#kinfo");
    qpBtn.onclick = () => quickPick();
    clrBtn.onclick = () => clearAll();

    for (const p of picks) setS(p, "pick");
    refresh();
    sync();

    // While the first bet waits, mirror the Shell's drand countdown on the board
    // (the Shell only updates it for a lone bet, so stale text is never shown here).
    const shellSt = shell.st;
    const mirror = new MutationObserver(() => {
      if (!wrap.isConnected) return mirror.disconnect();
      if (revealing || marks || pending.size !== 1) return;
      const t = shellSt?.textContent || "";
      const m = t.match(/~\s*(\d+)\s*s/);
      const s = m ? `drawing · ~${m[1]}s` : /settling|is out/i.test(t) ? "settling" : /locking/i.test(t) ? "drawing" : "";
      if (s) status(`Drawing · ${s}`, true);
    });
    if (shellSt) mirror.observe(shellSt, { childList: true, characterData: true, subtree: true });

    const baseDispose = shell.dispose.bind(shell);
    shell.dispose = () => {
      disposed = true;
      baseDispose();
      mirror.disconnect();
      clearTimeout(resetTimer);
      ds.dispose();
      fs.dispose();
    };
    return shell;
  },
};

export default keno;
