// SendArcade game: mines. Mounted by app.js through the Shell (see ../shell.js).
//
// Honesty note: no mine layout exists. Every click is its own bet, decided by
// its own drand round (MinesFacet). So the board only ever shows tiles that
// were actually revealed on-chain; unrevealed tiles stay face down forever,
// even after a bust. Multipliers use the contract's exact integer maths, and
// everything shown after a reveal (gem or mine, multiplier, payout) comes from
// the settled MinesStep event and r.payout.
//
// Feel: tap a tile and it lifts at once; a heartbeat (rings, orbiting comets,
// a beat that quickens) runs while its drand round is pending. Then it flips:
// a gem (the chime climbs one step with every gem, the multiplier counts up,
// the ladder climbs) or a mine (blast, shockwave, shake, the face-down tiles
// rattle but never flip). Cash out (the glowing button, Space or C) streams
// every gem into the payout. R picks a random face-down tile.
import { Shell, surface, sleep, ev, h, E, loop, tween, range } from "./util.js";
import { play, register, note } from "../sfx.js";
import { shake, celebrate } from "../fx.js";

// ------------------------------------------------------------------ maths (mirrors MinesFacet)
const ONE = 10n ** 18n, CAP = 1000n * ONE, TILES = 25;
/** Multiplier (1e18 = 1x) after k safe reveals with m mines: rounded down each step, capped at 1000x. */
const multAt = (m, k) => {
  let x = ONE;
  for (let i = 0; i < k; i++) {
    x = (x * BigInt(TILES - i)) / BigInt(TILES - m - i);
    if (x >= CAP) return CAP;
  }
  return x;
};
/** 1e18 fixed point -> "1.13×", always rounded DOWN so a preview never overstates. */
const fmtX = (e18) => {
  const c = BigInt(e18) / 10n ** 16n;
  return c >= 100000n ? `${c / 100n}×` : `${c / 100n}.${String(c % 100n).padStart(2, "0")}×`;
};
const big = (v) => {
  try { return BigInt(v ?? 0); } catch { return 0n; }
};
const MILESTONES = [2, 5, 10, 25, 100, 500, 1000];
const PRESETS = [1, 3, 5, 10, 24];
const STORE = "sa:mines:m"; // the last mines count, remembered on this device only
const loadM = () => {
  try {
    const v = Number(localStorage.getItem(STORE));
    return Number.isInteger(v) && v >= 1 && v < TILES ? v : 3;
  } catch {
    return 3;
  }
};
const RMQ = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const calm = () => !!RMQ?.matches;

// ------------------------------------------------------------------ sounds (each one has an on-screen twin)
// the picked tile lifts off the board (the Shell's own "bet" pop plays with it)
register("mines.lift", () => [{ v: "whoosh", f0: 600, f1: 2600, d: 0.2, g: 0.03 }, { v: "tick", at: 0.06, f: 2600, g: 0.03 }]);
// heartbeat while the drand round is pending: one per pulse ring, a little higher each beat
register("mines.beat", (k = 0) => [{ v: "pop", f0: 150, f1: 85, g: 0.07, d: 0.11, wet: 0.1 }, { v: "tick", at: 0.02, f: 900 + Math.min(k, 14) * 70, g: 0.03 }]);
// the tile flips to a gem: a chime one pentatonic step higher for every gem this round
register("mines.gem", (step = 1) => {
  const s = Math.max(1, Math.min(step, 12)), n = note(s + 1), soft = s > 7 ? 0.75 : 1;
  const out = [
    { v: "whoosh", f0: 1200, f1: 4200, d: 0.14, g: 0.02 },
    { v: "bell", n, at: 0.03, g: 0.1 * soft, d: 0.75, ratio: 2, index: 1.2 },
    { v: "pluck", n: n - 12, at: 0.03, g: 0.05, d: 0.25 },
    { v: "bell", n: Math.min(n + 7, 103), at: 0.1, g: 0.035 * soft, d: 0.5, ratio: 2, index: 0.6, pan: 0.4, wet: 0.5 },
  ];
  // past twelve gems the run tops out, so a shimmer grows on top instead
  if (step > 12) out.push({ v: "bell", n: 96 + (step % 2) * 4, at: 0.16, g: 0.03, d: 0.6, ratio: 3, index: 0.5, pan: -0.4, wet: 0.6 });
  return out;
});
// the tile trembles for a beat before the mine shows
register("mines.crack", () => [{ v: "rattle", count: 4, gap: 0.035, f: 380, g: 0.045 }]);
// the mine: the blast, the shockwave sweep, then debris falling
register("mines.boom", () => [
  { v: "thump", f0: 150, f1: 32, g: 0.16, d: 1.0 },
  { v: "pop", at: 0.01, f0: 900, f1: 120, g: 0.08, d: 0.35 },
  { v: "whoosh", f0: 4200, f1: 160, d: 0.9, g: 0.07 },
  { v: "rattle", at: 0.14, count: 8, gap: 0.05, f: 500, g: 0.05, slow: 0.12 },
]);
// cash-out: one rising pluck per gem streaming into the payout
register("mines.collect", (count = 1) => range(0, Math.max(1, Math.min(count, 8)) - 1).map((i) => ({ v: "pluck", n: note(i + 3), at: i * 0.05, g: 0.06, d: 0.2, pan: i % 2 ? 0.3 : -0.3 })));
// the multiplier passes 2x, 5x, 10x... and the HUD flares
register("mines.milestone", (i = 0) => {
  const b = Math.min(i, 4) + 3;
  return [{ v: "whoosh", f0: 400, f1: 4200, d: 0.35, g: 0.03 }].concat([0, 2, 4].map((st, j) => ({ v: "bell", n: note(b + st), at: 0.06 + j * 0.05, g: 0.06, d: 0.9, ratio: 2, index: 0.8, pan: (j - 1) * 0.45, wet: 0.5 })));
});
// a refused press: the board wiggles
register("mines.nudge", () => [{ v: "tick", f: 760, g: 0.05 }, { v: "tick", at: 0.07, f: 560, g: 0.045 }], 160);
// the mines count changes: the readout pops (lower and heavier with more mines)
register("mines.count", (m = 3) => {
  const out = [{ v: "tick", f: 2600 - m * 70, g: 0.045 }];
  if (m >= 10) out.push({ v: "thump", f0: 200 - m * 3, f1: 90, g: 0.03 + m * 0.002, d: 0.14 });
  return out;
}, 40);
// all tiles flip face down for a new round
register("mines.reset", () => [{ v: "whoosh", f0: 2600, f1: 700, d: 0.24, g: 0.03 }, { v: "rattle", count: 5, gap: 0.03, f: 1800, g: 0.025 }]);

const SPARK = ["159,224,255", "198,240,0", "242,246,236", "69,229,255"];
const HOT = ["255,179,64", "159,224,255", "255,236,200", "198,240,0"];
const EMBER = ["255,93,93", "255,179,64", "255,59,167", "255,236,200"];
const ORBIT = ["198,240,0", "69,229,255", "255,179,64"];

// =================================================================== MINES
const mines = {
  key: "mines", icon: "💣", tag: "Cash out anytime", blurb: "Find gems, dodge mines, cash out before it blows.", rtp: "RTP up to 99%",
  mount({ ctl, board, api }) {
    // ---- state (everything shown after a reveal comes from the MinesStep event)
    let m = loadM();         // mines for the next / current round
    let active = false;      // a round is open on-chain, as far as this page knows
    let orphan = false;      // a round from an earlier visit is open on-chain (its tiles are unknown here)
    let revealed = 0;        // safe tiles found this round (on-chain count)
    let multE18 = ONE;       // current multiplier (on-chain)
    let roundStake = null;   // stake (wei) of this round's opening bet, when known
    let roundPlayer = null;  // the wallet that opened it
    let queued = null;       // what the next Shell.fire() places: { action, tile }
    let pend = null;         // the bet in flight: { n, action, tile, t0, last, beats }
    let revealing = false;   // a result is animating and the round state is not final yet
    let last = null;         // the finished round still on the board: { kind: "bust" | "cash", gems, mult, pay, lost }
    let counting = false;    // the HUD multiplier is mid count-up
    let note1 = "";          // one-off message for the HUD
    let shell = null, hushed = false, cleaned = false;
    const open = new Map();  // tile -> "gem" | "bomb" (only tiles revealed on-chain, in reveal order)
    const taken = new Set(); // tiles the contract refused in a recovered round (opened in an earlier visit; contents unknown here)
    const timers = new Set();
    // app.js only hides the stage when you go back to the lobby, so the board can stay
    // connected after dispose(): nothing may animate or sound once we are cleaned up
    const alive = () => !cleaned && wrap.isConnected;
    const later = (ms, fn) => {
      if (cleaned) return;
      const id = setTimeout(() => {
        timers.delete(id);
        if (!cleaned) fn();
      }, ms);
      timers.add(id);
    };

    const tilesHtml = range(0, TILES - 1).map((i) => `<button class="g-mines-tile" type="button" data-t="${i}" style="--x:${i % 5};--y:${(i / 5) | 0};--i:${i}" aria-label="Tile ${i + 1}"><span class="g-mines-inner"><span class="g-mines-face g-mines-front"></span><span class="g-mines-face g-mines-back"></span></span></button>`).join("");
    const wrap = h(`<div class="g-mines">
      <div class="g-mines-rounds" aria-label="Recent rounds"></div>
      <div class="g-mines-hud">
        <div class="g-mines-now"><small>Multiplier</small><b>1.00×</b><span class="g-mines-sub"></span><i class="g-mines-flare" aria-hidden="true"></i></div>
        <div class="g-mines-next"><small>Next <span aria-hidden="true">💎</span></small><b>1.13×</b><span class="g-mines-gain"></span></div>
        <div class="g-mines-odds" title="Chance the next tile is a gem: face-down gems ÷ face-down tiles"><span class="g-mines-ring"><b>88%</b></span><small>safe</small></div>
        <button class="g-mines-cashbtn" type="button" disabled><span>Cash out</span><small></small></button>
      </div>
      <div class="g-mines-main">
        <div class="g-mines-stage">
          <div class="g-mines-field" role="group" aria-label="Mines board, 5 by 5">${tilesHtml}</div>
          <div class="g-mines-plaque" hidden></div>
        </div>
        <div class="g-mines-ladder" aria-label="Multiplier ladder"></div>
      </div>
      <div class="g-mines-flash" aria-hidden="true"></div>
      <div class="g-mines-fx" aria-hidden="true"></div>
      <p class="g-mines-sr" aria-live="polite"></p>
    </div>`);
    board.append(wrap); // before the Shell, so its history strip (.hist) follows it and the CSS can swap it for ours
    const q = (s) => wrap.querySelector(s);
    const cells = [...wrap.querySelectorAll(".g-mines-tile")];
    const backs = cells.map((c) => c.querySelector(".g-mines-back"));
    const field = q(".g-mines-field"), stage = q(".g-mines-stage"), plaque = q(".g-mines-plaque");
    const ladderEl = q(".g-mines-ladder"), roundsEl = q(".g-mines-rounds"), flashEl = q(".g-mines-flash"), srEl = q(".g-mines-sr");
    const nowEl = q(".g-mines-now"), nowB = q(".g-mines-now b"), subEl = q(".g-mines-sub"), flareEl = q(".g-mines-flare");
    const nextB = q(".g-mines-next b"), gainEl = q(".g-mines-gain");
    const ring = q(".g-mines-ring"), safeB = q(".g-mines-ring b"), cashBtn = q(".g-mines-cashbtn");
    const restart = (el, cls) => {
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
    };
    const say = (t) => (srEl.textContent = t);
    const flipMs = (k) => (calm() ? 0 : Math.round(480 * k));

    // ---------------------------------------------------------------- canvas FX (capped, idle when empty)
    const fxHost = q(".g-mines-fx");
    const fx = surface(fxHost);
    const P = [], R = [], MAXP = 260, MAXR = 12;
    const spawn = (p) => { if (P.length < MAXP) P.push(p); };
    const ringAt = (o) => { if (R.length < MAXR) R.push(o); };
    const centerEl = (el) => {
      const a = el.getBoundingClientRect(), b = fxHost.getBoundingClientRect();
      return { x: a.left - b.left + a.width / 2, y: a.top - b.top + a.height / 2, s: Math.min(a.width, a.height) };
    };
    const centerOf = (t) => centerEl(cells[t]);
    const star = (g, x, y, s) => {
      g.beginPath();
      g.moveTo(x, y - s);
      g.quadraticCurveTo(x, y, x + s, y);
      g.quadraticCurveTo(x, y, x, y + s);
      g.quadraticCurveTo(x, y, x - s, y);
      g.quadraticCurveTo(x, y, x, y - s);
      g.fill();
    };

    // heartbeat while a bet's drand round is pending: gets quicker the longer it takes
    const heartbeat = (now) => {
      const gap = Math.max(360, 760 - (now - pend.t0) * 0.06);
      if (now - pend.last < gap) return;
      pend.last = now;
      pend.beats++;
      play("mines.beat", pend.beats);
      const el = pend.tile != null ? cells[pend.tile] : cashBtn;
      el.classList.add("is-beat");
      later(160, () => el.classList.remove("is-beat"));
      wrap.style.setProperty("--wait", Math.min(1, pend.beats / 10).toFixed(2));
      if (!calm()) {
        const o = centerEl(el);
        if (o.s > 0) ringAt({ x: o.x, y: o.y, r: o.s * 0.42, vr: o.s * 1.5, life: 0.55, max: 0.55, col: "255,179,64", w: 2.5 });
      }
    };

    let painted = false;
    loop(fxHost, (dt, now) => {
      if (cleaned) return;
      if (pend) heartbeat(now);
      const orbit = !!pend && pend.tile != null && !calm();
      const busy = P.length || R.length || orbit;
      if (!busy && !painted) return;
      const g = fx.g;
      g.clearRect(0, 0, fx.w, fx.h);
      painted = !!busy;
      if (!busy) return;
      g.globalCompositeOperation = "lighter";
      // three comets orbiting the pending tile, spinning up while we wait
      if (orbit) {
        // the angle is integrated frame by frame: multiplying the page's clock by a rising
        // rate would spin the comets ~12 turns a second (and faster the longer the page is open)
        const o = centerOf(pend.tile), age = Math.max(0, (now - pend.t0) / 1000);
        pend.spin = (pend.spin || 0) + dt * (2.4 + Math.min(age, 6) * 0.6);
        const rad = o.s * 0.68, spin = pend.spin;
        for (let j = 0; j < 3; j++) {
          for (let k = 0; k < 8; k++) {
            const a = spin + j * 2.094 - k * 0.1;
            g.fillStyle = `rgba(${ORBIT[j]},${(1 - k / 8) * 0.95})`;
            g.beginPath();
            g.arc(o.x + Math.cos(a) * rad, o.y + Math.sin(a) * rad, Math.max(0.7, 3.4 - k * 0.38), 0, 7);
            g.fill();
          }
        }
      }
      for (let i = R.length - 1; i >= 0; i--) {
        const r = R[i];
        if ((r.life -= dt) <= 0) { R.splice(i, 1); continue; }
        r.r += r.vr * dt;
        const a = r.life / r.max;
        g.strokeStyle = `rgba(${r.col},${a})`;
        g.lineWidth = r.w * (0.4 + a);
        g.beginPath();
        g.arc(r.x, r.y, r.r, 0, 7);
        g.stroke();
      }
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i];
        if (p.delay > 0) { p.delay -= dt; continue; }
        if ((p.life -= dt) <= 0) { P.splice(i, 1); continue; }
        const a = Math.min(1, p.life / p.fade);
        if (p.k === "home") {
          // a gem's light streaming into the payout along a curve
          const t = 1 - p.life / p.max, e = t * t * (3 - 2 * t), u = 1 - e;
          p.x = u * u * p.sx + 2 * u * e * p.cx + e * e * p.tx;
          p.y = u * u * p.sy + 2 * u * e * p.cy + e * e * p.ty;
        } else {
          const drag = Math.pow(p.dr, dt * 60);
          p.vx *= drag;
          p.vy = p.vy * drag + p.gy * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        }
        if (p.k === "smoke") {
          g.globalCompositeOperation = "source-over";
          p.s += 26 * dt;
          g.fillStyle = `rgba(40,36,48,${a * 0.4})`;
          g.beginPath(); g.arc(p.x, p.y, p.s, 0, 7); g.fill();
          g.globalCompositeOperation = "lighter";
        } else if (p.k === "ember") {
          g.fillStyle = `rgba(${p.col},${a})`;
          g.beginPath(); g.arc(p.x, p.y, p.s * (0.5 + a * 0.5), 0, 7); g.fill();
        } else {
          g.fillStyle = `rgba(${p.col},${a})`;
          star(g, p.x, p.y, p.s * (0.65 + 0.35 * Math.sin(p.life * 28 + p.ph)));
        }
      }
      g.globalCompositeOperation = "source-over";
    });

    const sparkle = (t, n, power = 1, hot = false) => {
      if (calm()) return;
      const o = centerOf(t), cols = hot ? HOT : SPARK;
      ringAt({ x: o.x, y: o.y, r: o.s * 0.3, vr: o.s * 2.4, life: 0.45, max: 0.45, col: hot ? "255,179,64" : "159,224,255", w: 3 });
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.283, v = (70 + Math.random() * 220) * power * Math.max(0.6, o.s / 90);
        spawn({ k: "spark", x: o.x, y: o.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, gy: 220, dr: 0.92, s: 2.5 + Math.random() * 5 * power, life: 0.45 + Math.random() * 0.5, fade: 0.3, ph: Math.random() * 6, col: cols[i % cols.length] });
      }
    };
    const explode = (t) => {
      if (calm()) return;
      const o = centerOf(t), far = Math.max(fx.w, fx.h);
      ringAt({ x: o.x, y: o.y, r: o.s * 0.4, vr: far * 1.6, life: 0.5, max: 0.5, col: "255,236,200", w: 6 });
      ringAt({ x: o.x, y: o.y, r: o.s * 0.3, vr: o.s * 3.2, life: 0.8, max: 0.8, col: "255,59,167", w: 4 });
      for (let i = 0; i < 54; i++) {
        const a = Math.random() * 6.283, v = 140 + Math.random() * 520;
        spawn({ k: "ember", x: o.x, y: o.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, gy: 620, dr: 0.95, s: 1.6 + Math.random() * 3.2, life: 0.6 + Math.random() * 0.8, fade: 0.4, col: EMBER[i % EMBER.length] });
      }
      for (let i = 0; i < 10; i++) {
        const a = Math.random() * 6.283, v = 20 + Math.random() * 70;
        spawn({ k: "smoke", x: o.x, y: o.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gy: -30, dr: 0.96, s: o.s * (0.15 + Math.random() * 0.2), life: 1 + Math.random() * 0.7, fade: 1 });
      }
    };
    // every gem's light flies into the cash-out button (or the multiplier when that button is hidden)
    const collect = (tiles, k) => {
      if (calm()) return;
      let c = centerEl(cashBtn);
      if (!(c.s > 0)) c = centerEl(nowEl);
      tiles.slice(0, 24).forEach((t, i) => {
        const o = centerOf(t);
        for (let j = 0; j < 3; j++) {
          const life = (0.5 + Math.random() * 0.15) * Math.max(0.5, k);
          spawn({ k: "home", sx: o.x, sy: o.y, x: o.x, y: o.y, tx: c.x, ty: c.y, cx: (o.x + c.x) / 2 + (Math.random() - 0.5) * o.s * 3, cy: Math.min(o.y, c.y) - o.s * (0.5 + Math.random()), delay: (i * 0.04 + j * 0.05) * k, life, max: life, fade: 0.15, s: 3 + Math.random() * 3, ph: Math.random() * 6, col: j === 1 ? "255,179,64" : SPARK[j] });
        }
      });
    };
    // the blast rattles the face-down tiles outward from the mine (they never flip)
    const ripple = (t, k) => {
      if (calm()) return;
      const tx = t % 5, ty = (t / 5) | 0, hit = [];
      cells.forEach((c, i) => {
        c.classList.remove("is-shudder");
        if (open.has(i)) return;
        c.style.setProperty("--d", `${Math.round(Math.hypot((i % 5) - tx, ((i / 5) | 0) - ty) * 45 * k)}ms`);
        hit.push(c);
      });
      void field.offsetWidth;
      hit.forEach((c) => c.classList.add("is-shudder"));
      later(1000, () => cells.forEach((c) => c.classList.remove("is-shudder")));
    };
    const floatText = (t, text, cls = "") => {
      const a = cells[t].getBoundingClientRect(), b = stage.getBoundingClientRect();
      const f = h(`<span class="g-mines-float ${cls}">${text}</span>`);
      f.style.left = `${a.left - b.left + a.width / 2}px`;
      f.style.top = `${a.top - b.top + a.height * 0.3}px`;
      stage.append(f);
      f.addEventListener("animationend", () => f.remove());
      later(1600, () => f.remove());
    };
    const flash = (cls, t) => {
      if (t != null) {
        const o = centerOf(t);
        flashEl.style.setProperty("--fx-x", `${o.x}px`);
        flashEl.style.setProperty("--fx-y", `${o.y}px`);
      }
      flashEl.className = "g-mines-flash " + cls;
      restart(flashEl, "is-on");
    };

    // ---------------------------------------------------------------- HUD, ladder, history
    const rakeBps = () => {
      const v = Number(api.S?.cfg?.rakeBps ?? api.S?.cfg?.params?.rakeBps);
      return Number.isFinite(v) && v >= 0 && v <= 2000 ? BigInt(Math.round(v)) : 100n; // testnet rake is 1%
    };
    /** Cash-out preview: the contract's own maths on the net stake. The result shows r.payout itself. */
    const payPreview = () => {
      if (roundStake == null) return null;
      const net = roundStake - (roundStake * rakeBps()) / 10000n;
      return (net * multE18) / ONE;
    };
    let ladderKey = "";
    const ladder = () => {
      const total = TILES - m;
      const mode = active ? "live" : last ? last.kind : "idle";
      const k = active ? revealed : last ? last.gems : 0;
      const key = `${m}:${k}:${mode}`;
      if (key === ladderKey) return;
      ladderKey = key;
      let html = "";
      for (let i = 1; i <= total; i++) {
        let st = "";
        if (mode === "live") st = i < k ? "is-past" : i === k ? "is-now" : i === k + 1 ? "is-next" : "";
        else if (mode === "bust") st = i <= k ? "is-past" : i === k + 1 ? "is-dead" : "";
        else if (mode === "cash") st = i < k ? "is-past" : i === k ? "is-cashed" : "";
        else st = i === 1 ? "is-next" : "";
        const x = multAt(m, i);
        html += `<span class="g-mines-step ${st}${x >= CAP ? " is-cap" : ""}"><i>${i}💎</i><b>${fmtX(x)}</b></span>`;
      }
      ladderEl.innerHTML = html;
      // scroll the ladder itself (never the page) so the live rung sits in the middle
      const cur = ladderEl.querySelector(".is-now, .is-cashed, .is-dead") || ladderEl.querySelector(".is-next");
      if (!cur) return;
      const a = cur.getBoundingClientRect(), b = ladderEl.getBoundingClientRect();
      if (!b.width || !b.height) return;
      ladderEl.scrollBy({ top: a.top + a.height / 2 - (b.top + b.height / 2), left: a.left + a.width / 2 - (b.left + b.width / 2), behavior: calm() ? "auto" : "smooth" });
    };
    const pushRound = (o) => {
      const el = h(`<span class="g-mines-chip ${o.bust ? "is-bust" : "is-win"}" title="${o.bust ? `Mine after ${o.gems} gem${o.gems === 1 ? "" : "s"}` : `Cashed out at ${fmtX(o.mult)}`}">${o.bust ? `💥${o.gems ? " " + o.gems + "💎" : ""}` : fmtX(o.mult)}</span>`);
      roundsEl.prepend(el);
      while (roundsEl.children.length > 16) roundsEl.lastChild.remove();
    };
    const busyNow = () => !!pend || revealing;
    // the HUD mirrors the Shell's own drand status line while a bet is pending
    const waitText = () => {
      const s = String(shell?.st?.textContent || "");
      const d = s.match(/drand round (\d+)(?: \(~(\d+)s\))?/);
      if (d) return /is out/.test(s) ? "settling…" : `drawing${d[2] ? ` · ~${d[2]}s` : ""}`;
      if (/locking/i.test(s)) return "drawing…";
      return pend?.tile != null ? "revealing…" : "cashing out…";
    };
    const sync = () => {
      if (cleaned) return;
      const k = active ? revealed : 0;
      const left = TILES - m - k;
      const p = left > 0 ? left / (TILES - k) : 0;
      const cur = active ? multE18 : ONE;
      const nxt = left > 0 && cur < CAP ? multAt(m, k + 1) : null;
      nowEl.classList.toggle("is-bust", !active && last?.kind === "bust");
      nowEl.classList.toggle("is-cash", !active && last?.kind === "cash");
      if (!counting) nowB.textContent = active ? fmtX(multE18) : last ? fmtX(last.kind === "bust" ? 0n : last.mult) : fmtX(ONE);
      nextB.textContent = nxt == null ? "MAX" : fmtX(nxt);
      gainEl.textContent = nxt == null || nxt <= cur ? "" : `+${Number(((nxt - cur) * 100n) / cur)}%`;
      safeB.textContent = `${Math.round(p * 100)}%`;
      ring.style.setProperty("--g-mines-p", p.toFixed(3));
      ring.dataset.risk = p >= 0.66 ? "lo" : p >= 0.4 ? "mid" : "hi";
      const pay = active ? payPreview() : null;
      subEl.textContent = pend
        ? waitText()
        : note1 || (active ? (pay != null ? `profit ≈ ${pay >= roundStake ? "+" + api.chips(pay - roundStake) : "−" + api.chips(roundStake - pay)}` : `${revealed} gem${revealed === 1 ? "" : "s"}`)
          : last?.kind === "bust" ? (last.lost != null ? `lost ${api.chips(last.lost)} chips` : "round lost")
          : last?.kind === "cash" ? `paid ${api.chips(last.pay)} chips`
          : orphan ? "a round is open" : "pick any tile");
      const canCash = (active || orphan) && !busyNow();
      const cashText = pend && pend.tile == null ? "Cashing out…" : orphan && !active ? "Cash out open round" : "Cash out";
      const cashAmt = canCash && active && pay != null ? `≈ ${api.chips(pay)} chips` : "";
      cashBtn.disabled = !canCash;
      cashBtn.classList.toggle("is-live", canCash);
      cashBtn.firstElementChild.textContent = cashText;
      cashBtn.lastElementChild.textContent = cashAmt;
      const heat = active ? revealed / (TILES - m) : last?.kind === "cash" ? last.gems / (TILES - m) : 0;
      wrap.style.setProperty("--heat", Math.min(1, heat).toFixed(3));
      wrap.classList.toggle("is-busy", busyNow());
      field.classList.toggle("is-busy", !!pend);
      field.classList.toggle("is-ready", !busyNow());
      field.classList.toggle("is-live", active || orphan);
      cells.forEach((c, i) => c.classList.toggle("is-taken", (active || orphan) && taken.has(i) && !open.has(i)));
      if (shell) {
        const pb = shell.playBtn;
        pb.disabled = !canCash;
        pb.classList.toggle("g-mines-live", canCash);
        pb.textContent = pend ? (pend.tile != null ? "Revealing…" : "Cashing out…") : cashAmt ? `${cashText} · ≈ ${api.chips(pay)}` : canCash ? cashText : "Pick a tile ▦";
        // also locked while a result animates: a new mines count mid-cash-out would redraw the ladder for the wrong round
        const lock = active || orphan || busyNow();
        shell.stake.disabled = lock;
        ctl.querySelectorAll("#quick button, #gmq button").forEach((b) => (b.disabled = lock));
        const mc = ctl.querySelector("#mc");
        if (mc) mc.disabled = lock;
        const gmr = ctl.querySelector("#gmr");
        if (gmr) gmr.disabled = busyNow();
        const mm = ctl.querySelector("#mm");
        if (mm) mm.innerHTML = `${TILES - m} gem${TILES - m === 1 ? "" : "s"} · first tile <b>${Math.round(((TILES - m) / TILES) * 100)}%</b> safe · up to <b>${fmtX(multAt(m, TILES - m))}</b>`;
      }
      ladder();
    };
    const countMult = (from, to, ms) => {
      restart(nowEl, "is-bump");
      if (ms < 40 || calm()) return void (nowB.textContent = fmtX(to));
      counting = true;
      const d = to - from;
      tween(ms, (e) => (nowB.textContent = fmtX(from + (d * BigInt(Math.round(e * 1000))) / 1000n))).then(() => {
        counting = false;
        if (!cleaned) sync();
      });
    };
    const milestoneOf = (prev, cur) => {
      let hit = -1;
      MILESTONES.forEach((x, i) => {
        const v = BigInt(x) * ONE;
        if (prev < v && cur >= v) hit = i;
      });
      return hit;
    };
    const flare = (i) => {
      flareEl.textContent = `${MILESTONES[i]}×!`;
      restart(nowEl, "is-flare");
      later(1400, () => nowEl.classList.remove("is-flare"));
      play("mines.milestone", i);
    };
    const nudge = (msg) => {
      play("mines.nudge");
      restart(field, "is-nudge");
      later(450, () => field.classList.remove("is-nudge"));
      if (!msg) return;
      note1 = msg;
      sync();
      later(1800, () => {
        if (note1 !== msg) return;
        note1 = "";
        sync();
      });
    };

    // ---------------------------------------------------------------- plaque (round result over the board)
    const showPlaque = (cls, html, k) => {
      plaque.className = `g-mines-plaque ${cls}`;
      plaque.innerHTML = html;
      plaque.hidden = false;
      if (!cls.includes("is-settled")) later(1900 * k, () => plaque.classList.add("is-settled"));
    };
    const hidePlaque = () => {
      plaque.hidden = true;
      plaque.innerHTML = "";
      plaque.className = "g-mines-plaque";
    };

    // ---------------------------------------------------------------- tiles
    const flip = (t, kind) => {
      const c = cells[t];
      open.set(t, kind);
      backs[t].textContent = kind === "gem" ? "💎" : "💣";
      c.classList.add("is-open", kind === "gem" ? "is-gem" : "is-bomb");
      c.setAttribute("aria-disabled", "true");
      c.setAttribute("aria-label", `Tile ${t + 1}: ${kind === "gem" ? "gem" : "mine"}`);
    };
    const clearPending = () => {
      cells.forEach((c) => c.classList.remove("is-pending", "is-beat"));
      cashBtn.classList.remove("is-beat");
      wrap.classList.remove("is-cashing");
    };
    const resetBoard = (sound = true) => {
      const had = open.size > 0 || !!last;
      open.clear();
      taken.clear();
      revealed = 0;
      multE18 = ONE;
      roundStake = null;
      roundPlayer = null;
      note1 = "";
      last = null;
      cells.forEach((c, i) => {
        c.className = "g-mines-tile";
        c.removeAttribute("aria-disabled");
        c.style.removeProperty("--o");
        c.setAttribute("aria-label", `Tile ${i + 1}`);
      });
      // keep the old face until the tile has turned face down again
      later(450, () => backs.forEach((b, i) => { if (!open.has(i)) b.textContent = ""; }));
      field.classList.remove("is-bust", "is-won");
      nowEl.classList.remove("is-crash", "is-bump", "is-flare");
      hidePlaque();
      if (had && sound) play("mines.reset");
    };
    /** With an open round of unknown size (from an earlier visit), the event's multiplier tells us the mines count. */
    const inferMines = (k, mult) => {
      if (k < 1 || mult <= 0n) return;
      for (let mm = 1; mm < TILES; mm++) {
        if (TILES - mm >= k && multAt(mm, k) === mult) {
          if (mm !== m) setMines(mm, { silent: true, keep: true });
          return;
        }
      }
    };

    // ---------------------------------------------------------------- player actions
    let fire0 = () => {};
    /** Gems revealed on-chain this round that this page never saw (a round recovered from an earlier visit). */
    const unseen = () => active && revealed > [...open.values()].filter((v) => v === "gem").length;
    const pick = (t) => {
      if (cleaned || !shell || !(t >= 0 && t < TILES)) return;
      if (busyNow()) return nudge(pend ? "one tile at a time" : "");
      if (active && roundPlayer && api.S?.player && roundPlayer.toLowerCase() !== String(api.S.player).toLowerCase()) {
        active = false;
        resetBoard(false);
      }
      const action = active || orphan ? 1 : 0;
      // an open tile only blocks the pick while its round is still going; after a bust or a
      // cash-out any tile (the old gems included) starts the next round
      if (action === 1 && open.has(t)) return;
      if (action === 1 && taken.has(t)) return nudge("that tile was opened earlier: try another");
      if (action === 0 && (open.size || last)) resetBoard();
      queued = { action, tile: t };
      try {
        fire0();
      } finally {
        queued = null;
      }
      sync();
    };
    const cashOut = (fromKey = false) => {
      if (cleaned || !shell || busyNow()) return;
      if (!(active || orphan)) {
        if (!fromKey) nudge("pick a tile to start");
        return;
      }
      queued = { action: 2, tile: 0 };
      try {
        fire0();
      } finally {
        queued = null;
      }
      sync();
    };
    const randomTile = () => {
      if (busyNow()) return nudge("");
      const live = active || orphan;
      const free = range(0, TILES - 1).filter((i) => !live || (!open.has(i) && !taken.has(i)));
      if (free.length) pick(free[Math.floor(Math.random() * free.length)]);
    };

    // ---------------------------------------------------------------- reveal sequences
    const gemFx = async (t, k, step, prev, mult) => {
      const c = cells[t];
      c.style.setProperty("--o", String(open.size));
      flip(t, "gem");
      c.classList.add("is-fresh");
      later(1000 * k, () => c.classList.remove("is-fresh"));
      const F = flipMs(k);
      if (F) await sleep(F * 0.38);
      if (!alive()) return false;
      play("mines.gem", step);
      const hot = mult >= 3n * ONE || step >= 6;
      sparkle(t, Math.min(10 + step * 2, 30), hot ? 1.2 : 1, hot);
      floatText(t, fmtX(mult), hot ? "is-hot" : "");
      flash("is-gem", t);
      countMult(prev, mult, 420 * k);
      sync();
      say(`Gem. ${step} found. Multiplier ${fmtX(mult)}.`);
      const ms = milestoneOf(prev, mult);
      if (ms >= 0) later(140 * k, () => flare(ms));
      return true;
    };
    const bustFx = async (t, k, gems) => {
      const c = cells[t];
      if (!calm()) {
        // the result is already settled: a short tremble, then it shows
        c.classList.add("is-crack");
        play("mines.crack");
        await sleep(190 * k);
        c.classList.remove("is-crack");
        if (!alive()) return;
      }
      flip(t, "bomb");
      backs[t].textContent = "💥";
      c.classList.add("is-boom");
      const F = flipMs(k);
      if (F) await sleep(F * 0.3);
      if (!alive()) return;
      play("mines.boom");
      explode(t);
      flash("is-boom", t);
      if (!calm()) shake(wrap, 16, Math.max(240, 560 * k));
      ripple(t, k);
      field.classList.add("is-bust");
      restart(nowEl, "is-crash");
      sync();
      const lost = last?.lost != null ? `lost ${api.chips(last.lost)} chips` : "round lost";
      showPlaque("is-bust", `<b>BOOM</b><span class="g-mines-pv">💥</span><small>${gems ? `${gems} gem${gems === 1 ? "" : "s"} found · ` : ""}${lost}</small>`, k);
      say(`Mine. ${lost}.`);
      later(900 * k, () => {
        c.classList.remove("is-boom");
        if (open.get(t) === "bomb") backs[t].textContent = "💣";
      });
      await sleep(620 * k);
    };
    const cashFx = async (k, pay, mult, cleared, capped, center) => {
      const gems = [...open].filter(([, v]) => v === "gem").map(([t]) => t);
      field.classList.add("is-won");
      play("mines.collect", gems.length);
      collect(gems, k);
      if (!calm()) await sleep(Math.min(900, 420 + gems.length * 35) * k);
      if (!alive()) return;
      restart(cashBtn, "is-paid");
      flash("is-cash");
      sync();
      const paid = `paid ${api.chips(pay)} chips${capped ? " (capped)" : ""}`;
      showPlaque(center ? "is-win" : "is-win is-settled", `<b>${cleared ? "BOARD CLEARED" : "CASHED OUT"}</b><span class="g-mines-pv">${fmtX(mult)}</span><small>${paid}</small>`, k);
      say(`${cleared ? "Board cleared" : "Cashed out"} at ${fmtX(mult)}, ${paid}.`);
      await sleep(160 * k);
    };

    // The Shell scores every bet on its own stake, and reveal / cash-out bets carry a
    // zero stake: it would play "lose" after every gem and "push" on a cash-out. For
    // those bets it is kept quiet through its own `quiet` path, the round's result is
    // voiced here instead (one banner, on the round's real stake), and addHist (called
    // right after the Shell's celebrate) puts things back. Same approach as blackjack.
    const hush = () => {
      if (!shell || shell.auto) return;
      hushed = true;
      shell.auto = { left: 0, net: 0 };
      shell.turbo = true;
      setTimeout(unhush, 0);
    };
    const unhush = () => {
      if (!hushed) return;
      hushed = false;
      shell.auto = null;
      shell.turbo = !!ctl.querySelector("#turbo")?.checked;
    };

    // ---------------------------------------------------------------- the game (Shell contract)
    const game = {
      key: "mines", auto: false, concurrent: false,
      maxMult: () => Number(multAt(m, TILES - m)) / 1e18,
      // params = abi.encode(uint256 action, uint256 mines, uint256 tile); 0 start, 1 reveal, 2 cash out
      params: () => {
        if (!queued) throw new Error(active || orphan ? "Pick a tile or cash out" : "Pick a tile to start a round");
        return E(api, ["uint256", "uint256", "uint256"], [queued.action, m, queued.tile ?? 0]);
      },
      // only the opening bet carries a stake; reveals and cash-outs must send zero
      stakeOverride: () => (pend && pend.action !== 0 ? "0" : null),
      // instant: the tile lifts with a ring and the heartbeat starts (or the gems glow for a cash-out)
      anticipate(n, turbo) {
        void turbo; // the lift is instant either way; reveal() takes the Turbo speed-up
        const b = queued || { action: active || orphan ? 2 : 0, tile: null };
        const now = performance.now();
        pend = { n, action: b.action, tile: b.action === 2 ? null : b.tile, t0: now, last: now - 420, beats: 0 };
        note1 = "";
        wrap.style.setProperty("--wait", "0");
        if (b.action === 0) {
          try { roundStake = BigInt(api.chipsToWei(shell.stake.value)); } catch { roundStake = null; } // confirmed by r.stake
          roundPlayer = api.S?.player || null;
        }
        if (pend.tile != null) {
          cells[pend.tile].classList.add("is-pending");
          play("mines.lift");
          if (!calm()) {
            const o = centerOf(pend.tile);
            ringAt({ x: o.x, y: o.y, r: o.s * 0.3, vr: o.s * 2, life: 0.4, max: 0.4, col: "198,240,0", w: 3 });
          }
        } else {
          wrap.classList.add("is-cashing");
        }
        sync();
      },
      async reveal(r, n, turbo) {
        const Pn = pend && pend.n === n ? pend : null;
        const action = Pn ? Pn.action : -1;
        const k = turbo ? 1 / 3 : 1;
        wrap.style.setProperty("--k", k.toFixed(3));
        if (Pn) pend = null;
        revealing = true;
        clearPending();
        let speak = false; // true when the Shell's own celebrate() is right for this bet
        try {
          if (!alive()) return; // left the game: no animation, no sound (the Shell is hushed below)
          const stake = big(r?.stake), pay = big(r?.payout);
          if (action === 0 && stake > 0n) {
            roundStake = stake;
            roundPlayer = api.S?.player || roundPlayer;
          }
          const d = Array.isArray(r?.details) ? ev(r, "MinesStep") : null;
          if (!d) {
            // nothing moved on-chain for this action (see MinesFacet.minesPlay)
            if (action === 0 && pay > 0n) {
              // the contract hands back the NET stake (after rake): say exactly what came back
              active = false;
              orphan = true;
              roundStake = null;
              note1 = `a round was already open: ${api.chips(pay)} chips returned`;
            } else if (action === 1 && (orphan || unseen())) {
              // a recovered round: the tile was opened on an earlier visit (or the round ended elsewhere)
              if (Pn?.tile != null) taken.add(Pn.tile);
              note1 = "that tile was opened earlier: try another or cash out";
            } else {
              active = false;
              orphan = false;
              note1 = "no open round";
            }
            if (stake > 0n) speak = true;
            return;
          }
          const mine = d.mine === true || d.mine === "true";
          const tb = big(d.tile), evTile = tb >= 0n && tb < BigInt(TILES) ? Number(tb) : null;
          const t = evTile ?? (action === 0 || action === 1 ? Pn?.tile ?? null : null);
          const rev = Number(big(d.revealed)), mult = big(d.multE18), dPay = big(d.payout);

          if (mine) {
            active = false;
            orphan = false;
            last = { kind: "bust", gems: rev, mult: 0n, lost: roundStake };
            if (t != null) await bustFx(t, k, rev);
            else sync();
            pushRound({ bust: true, gems: rev });
            speak = alive(); // a real loss: the Shell's "lose" follows the blast (unless we left mid-blast)
            return;
          }
          if ((orphan || !active) && action !== 0) inferMines(rev, mult);
          const prev = rev > 0 ? multAt(m, rev - 1) : ONE;

          if (dPay === 0n) {
            // a gem: the round goes on
            active = true;
            orphan = false;
            revealed = rev;
            multE18 = mult;
            last = null;
            if (t != null && !open.has(t)) {
              const shown = await gemFx(t, k, rev, prev, mult);
              // the round state is final now: let the next pick go while the flip finishes
              revealing = false;
              sync();
              if (shown && flipMs(k)) await sleep(flipMs(k) * 0.62);
            }
            return;
          }

          // paid: an explicit cash-out, or the last gem cleared the board (automatic cash-out)
          const cleared = t != null && action !== 2;
          if (cleared && !open.has(t)) {
            active = true;
            revealed = rev;
            multE18 = mult;
            await gemFx(t, k, rev, prev, mult);
            if (flipMs(k)) await sleep(flipMs(k) * 0.62);
            if (!alive()) return;
          }
          active = false;
          orphan = false;
          revealed = rev;
          multE18 = mult;
          last = { kind: "cash", gems: rev, mult, pay };
          const selfVoice = stake === 0n;
          await cashFx(k, pay, mult, cleared, pay < dPay, selfVoice && roundStake == null);
          pushRound({ bust: false, mult });
          if (!alive()) return;
          if (!selfVoice) speak = true; // staked and paid (cleared on the opening tile): the Shell's banner is right
          else if (roundStake) celebrate(board, roundStake, pay, api.chips);
          else play("cashout"); // a round from an earlier visit: its stake is unknown here, the plaque shows the payout
        } finally {
          revealing = false;
          if (!cleaned) sync();
          if (!speak) hush(); // last, so nothing awaits between this and the Shell's celebrate()
        }
      },
      abort(n) {
        const Pn = pend && pend.n === n ? pend : null;
        const a = Pn ? Pn.action : -1;
        // the dealer's pre-check says "invalid play for this game", an on-chain skip "invalid for this game"
        const refused = /invalid ((bet|play) )?for this game/i.test(String(shell?.st?.textContent || ""));
        if (Pn) pend = null;
        clearPending();
        if (refused && a === 0 && Number(shell.stake.value) > 0) {
          // the contract only refuses a staked start when a round is already open (a reload mid-round, or another tab)
          active = false;
          orphan = true;
          roundStake = null;
          note1 = "a round is open: cash out or keep picking";
        } else if (refused && a === 1 && (orphan || unseen())) {
          // a recovered round: the contract refuses a tile it already revealed on an earlier visit.
          // (Before, a refusal after the first adopted gem wrongly closed a round that was still open.)
          if (Pn?.tile != null) taken.add(Pn.tile);
          note1 = "that tile was opened earlier: try another or cash out";
        } else if (refused && (a === 1 || a === 2)) {
          active = false;
          orphan = false;
          note1 = "that round already ended";
        } else if (Pn) {
          if (a === 0) roundStake = null;
          note1 = "play not placed";
        }
        sync();
      },
    };

    shell = new Shell({
      ctl, board, api, game, label: "Pick a tile ▦",
      extra: `<div class="g-mines-ctl">
          <label class="g-mines-ctl-head" for="mc"><span>Mines</span><b id="mv">${m}</b></label>
          <input id="mc" type="range" min="1" max="${TILES - 1}" step="1" value="${m}" aria-label="Number of mines">
          <div class="seg" id="gmq">${PRESETS.map((v) => `<button type="button" data-v="${v}">${v}</button>`).join("")}</div>
          <p class="g-mines-ctl-info" id="mm"></p>
          <div class="g-mines-ctl-row"><button class="btn ghost sm" id="gmr" type="button" title="Pick a random face-down tile (R)">🎲 Random tile</button><span class="g-mines-ctl-keys"><kbd>R</kbd> random · <kbd>C</kbd> cash out</span></div>
          <p class="g-mines-ctl-note">No hidden layout: every tile is its own play, decided by its own random draw.</p>
        </div>`,
    });
    fire0 = shell.fire.bind(shell);
    // Space and the Play button cash out; tiles start and continue the round.
    shell.fire = () => cashOut(false);
    // One chip per finished round lives in our own strip (the Shell's per-step strip is hidden by the CSS).
    shell.addHist = () => unhush();

    const ctlBox = ctl.querySelector(".g-mines-ctl");
    const mc = ctl.querySelector("#mc"), mv = ctl.querySelector("#mv"), gmr = ctl.querySelector("#gmr");
    const gmq = [...ctl.querySelectorAll("#gmq button")];
    function setMines(v, { silent = false, keep = false } = {}) {
      const nv = Math.max(1, Math.min(TILES - 1, Math.round(Number(v)) || m));
      const changed = nv !== m;
      m = nv;
      try { localStorage.setItem(STORE, String(m)); } catch {}
      mc.value = String(m);
      mv.textContent = String(m);
      gmq.forEach((b) => b.classList.toggle("on", Number(b.dataset.v) === m));
      const danger = ((m - 1) / (TILES - 2)).toFixed(3);
      wrap.style.setProperty("--danger", danger);
      ctlBox.style.setProperty("--danger", danger);
      // a new mines count clears the last round off the board (its ladder no longer applies)
      if (changed && !keep && !active && !orphan && !busyNow() && (open.size || last)) resetBoard();
      if (changed && !silent) {
        play("mines.count", m);
        restart(mv, "is-bump");
      }
      sync();
    }
    mc.addEventListener("input", () => {
      if (active || orphan || busyNow()) return void (mc.value = String(m));
      setMines(mc.value);
    });
    gmq.forEach((b) => (b.onclick = () => {
      if (active || orphan || busyNow()) return;
      setMines(b.dataset.v);
    }));
    gmr.onclick = (e) => {
      if (e.detail) gmr.blur(); // a mouse click shouldn't leave Space bound to this button
      randomTile();
    };
    cashBtn.onclick = (e) => {
      if (e.detail) cashBtn.blur();
      cashOut(false);
    };
    field.addEventListener("click", (e) => {
      const c = e.target.closest(".g-mines-tile");
      if (!c || !field.contains(c)) return;
      if (e.detail) c.blur(); // so Space goes back to cashing out
      pick(Number(c.dataset.t));
    });

    // keep the HUD's drand countdown in step with the Shell's status line
    const mo = new MutationObserver(() => {
      if (pend && !cleaned) subEl.textContent = waitText();
    });
    mo.observe(shell.st, { childList: true, characterData: true, subtree: true });

    const keys = (e) => {
      if (!wrap.isConnected) return cleanup();
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable) return;
      // never place a bet from behind a modal (Chip Shop, limits, the reality check), or from a hidden board
      if (document.querySelector("dialog[open]") || !wrap.offsetParent) return;
      if (e.code === "KeyR") {
        e.preventDefault();
        randomTile();
      } else if (e.code === "KeyC") {
        e.preventDefault();
        cashOut(true);
      }
    };
    addEventListener("keydown", keys);

    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      timers.forEach(clearTimeout);
      timers.clear();
      removeEventListener("keydown", keys);
      mo.disconnect();
      fx.dispose();
      // Going back to the lobby only hides the stage, so the board stays connected and loop()
      // (which stops on host.isConnected) would run forever, with the heartbeat sound still
      // beating for a pending bet. Dropping the canvas host ends the loop on its next frame.
      pend = null;
      P.length = 0;
      R.length = 0;
      fxHost.remove();
    }
    const dispose0 = shell.dispose.bind(shell);
    shell.dispose = () => {
      unhush();
      dispose0();
      cleanup();
    };

    setMines(m, { silent: true });
    return shell;
  },
};

export default mines;
