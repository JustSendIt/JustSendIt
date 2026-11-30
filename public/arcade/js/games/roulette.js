// SendArcade game: roulette. Mounted by app.js through the Shell (see ../shell.js).
//
// A lit, tilted single-zero wheel on canvas beside a felt betting table.
// - Spin: the ball is flicked onto the track at once and orbits while the bet
//   waits for its drand round (the rim lights chase the ball).
// - reveal(): the ball slows, drops down the cone, may strike a deflector,
//   skitters over the frets and settles in the pocket of the number the
//   contract emitted (RouletteSpun.number). The path is planned from the ball's
//   current motion and the result only: it never looks at where your chips
//   are, so there are no staged near-misses.
// - The table takes up to 10 chips: straight, split, street, trio, corner,
//   first four, six line, dozens, columns and the even-money bets. The stake
//   box is split across them by chip count into share bps summing to 10000.
import { Shell, surface, sleep, ev, h, E, loop, ease, range } from "./util.js";
import { play, register } from "../sfx.js";
import { burst } from "../fx.js";

// =================================================================== constants
const TAU = Math.PI * 2;
const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const SEG = TAU / 37;
const POCKET = new Map(ORDER.map((n, i) => [n, i]));
const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const colorOf = (n) => (n === 0 ? "green" : REDS.has(n) ? "red" : "black");
const POPS = new Set([1, 2, 3, 4, 6, 12, 18]); // numbers a chip may cover (RouletteFacet._decode)
const MAX_SPOTS = 10; // RouletteFacet.MAX_CHIPS
const LS_KEY = "sa:roulette:layout";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const mod = (a, m) => ((a % m) + m) % m;
const angDist = (a, b) => Math.abs(mod(a - b + Math.PI, TAU) - Math.PI);
const eOut = (t) => 1 - (1 - t) ** 3;
const eIn = (t) => t * t;
const eInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

// wheel radii as fractions of the bowl radius R
const RIM_IN = 0.955, TRACK = 0.905, TRACK_IN = 0.86, DIAM_R = 0.83, ROTOR = 0.79;
const NUM_IN = 0.69, FRET_TOP = 0.72, POCKET_R = 0.628, POCKET_IN = 0.565;
const DIAM0 = Math.PI / 8; // the 8 deflectors on the stator sit at DIAM0 + k * TAU / 8
const BULBS = 24;

// =================================================================== the table
// Number grid, horizontal orientation: column c = 0..11, row r = 0..2 (r = 0 is the 3-6-9… row).
// Inside bets are addressed in that grid's coordinates (X 0..12, Y 0..3).
const numAt = (c, r) => 3 * c + 3 - r;
const cOf = (n) => Math.ceil(n / 3) - 1;
const rOf = (n) => 2 - ((n - 1) % 3);
const street = (c) => [3 * c + 1, 3 * c + 2, 3 * c + 3];
const maskOf = (nums) => nums.reduce((m, n) => m | (1n << BigInt(n)), 0n);
const keyOf = (nums) => maskOf(nums).toString(16);
const sortN = (a) => [...new Set(a)].sort((x, y) => x - y);

/** The inside bet under grid point (X, Y): cell centre = straight, edge = split / street, corner = corner / six line / trio / first four. */
function insideAt(X, Y, ex = 0.24, ey = 0.24) {
  const c = clamp(Math.floor(X), 0, 11), r = clamp(Math.floor(Y), 0, 2);
  const fx = X - c, fy = Y - r;
  let bx = fx < ex ? c : fx > 1 - ex ? c + 1 : null;
  const by = fy < ey ? r : fy > 1 - ey ? r + 1 : null;
  if (bx === 12) bx = null; // the right edge borders the column bets: no bet sits there
  if (bx === null && by === null) return { nums: [numAt(c, r)], X: c + 0.5, Y: r + 0.5 };
  if (by === null) {
    if (bx === 0) return { nums: sortN([0, numAt(0, r)]), X: 0, Y: r + 0.5 };
    return { nums: sortN([numAt(bx - 1, r), numAt(bx, r)]), X: bx, Y: r + 0.5 };
  }
  const outer = by === 0 || by === 3;
  if (bx === null) {
    if (outer) return { nums: street(c), X: c + 0.5, Y: by };
    return { nums: sortN([numAt(c, by - 1), numAt(c, by)]), X: c + 0.5, Y: by };
  }
  if (bx === 0) {
    if (outer) return { nums: [0, 1, 2, 3], X: 0, Y: by };
    return { nums: sortN([0, numAt(0, by - 1), numAt(0, by)]), X: 0, Y: by };
  }
  if (outer) return { nums: sortN([...street(bx - 1), ...street(bx)]), X: bx, Y: by };
  return { nums: sortN([numAt(bx - 1, by - 1), numAt(bx, by - 1), numAt(bx - 1, by), numAt(bx, by)]), X: bx, Y: by };
}

/** Grid point where an inside bet on `nums` is placed (inverse of insideAt). */
function ptFor(nums) {
  const s = sortN(nums);
  if (s[0] === 0) {
    if (s.length === 2) return { X: 0, Y: rOf(s[1]) + 0.5 };
    if (s.length === 3) return { X: 0, Y: Math.max(rOf(s[1]), rOf(s[2])) };
    if (s.length === 4) return { X: 0, Y: 3 };
    return null;
  }
  if (s.length === 3) return { X: cOf(s[0]) + 0.5, Y: 3 };
  if (s.length === 6) return { X: cOf(s[0]) + 1, Y: 3 };
  if (s.length > 4) return null;
  return { X: s.reduce((a, n) => a + cOf(n) + 0.5, 0) / s.length, Y: s.reduce((a, n) => a + rOf(n) + 0.5, 0) / s.length };
}

const R36 = range(1, 36);
// grid areas (row-start / col-start / row-end / col-end) for the horizontal (ha) and vertical (va) tables
const OUTSIDE = [
  { key: "c3", name: "Column 3", lbl: "2:1", nums: R36.filter((n) => n % 3 === 0), ha: "1/14/2/15", va: "14/5/15/6" },
  { key: "c2", name: "Column 2", lbl: "2:1", nums: R36.filter((n) => n % 3 === 2), ha: "2/14/3/15", va: "14/4/15/5" },
  { key: "c1", name: "Column 1", lbl: "2:1", nums: R36.filter((n) => n % 3 === 1), ha: "3/14/4/15", va: "14/3/15/4" },
  { key: "d1", name: "1st dozen", lbl: "1st 12", nums: range(1, 12), ha: "4/2/5/6", va: "2/2/6/3", side: 1 },
  { key: "d2", name: "2nd dozen", lbl: "2nd 12", nums: range(13, 24), ha: "4/6/5/10", va: "6/2/10/3", side: 1 },
  { key: "d3", name: "3rd dozen", lbl: "3rd 12", nums: range(25, 36), ha: "4/10/5/14", va: "10/2/14/3", side: 1 },
  { key: "lo", name: "Low 1–18", lbl: "1–18", nums: range(1, 18), ha: "5/2/6/4", va: "2/1/4/2", side: 1 },
  { key: "ev", name: "Even", lbl: "Even", nums: R36.filter((n) => n % 2 === 0), ha: "5/4/6/6", va: "4/1/6/2", side: 1 },
  { key: "rd", name: "Red", gem: "red", nums: R36.filter((n) => REDS.has(n)), ha: "5/6/6/8", va: "6/1/8/2", side: 1 },
  { key: "bk", name: "Black", gem: "black", nums: R36.filter((n) => !REDS.has(n)), ha: "5/8/6/10", va: "8/1/10/2", side: 1 },
  { key: "od", name: "Odd", lbl: "Odd", nums: R36.filter((n) => n % 2 === 1), ha: "5/10/6/12", va: "10/1/12/2", side: 1 },
  { key: "hi", name: "High 19–36", lbl: "19–36", nums: range(19, 36), ha: "5/12/6/14", va: "12/1/14/2", side: 1 },
];
const OUT_BY_KEY = new Map(OUTSIDE.map((d) => [d.key, d]));
const OUT_BY_MASK = new Map(OUTSIDE.map((d) => [keyOf(d.nums), d]));

function betName(nums) {
  const o = OUT_BY_MASK.get(keyOf(nums));
  if (o) return o.name;
  const k = nums.length;
  if (k === 1) return `Straight ${nums[0]}`;
  if (k === 2) return `Split ${nums.join("/")}`;
  if (k === 3) return `${nums[0] === 0 ? "Trio" : "Street"} ${nums.join("-")}`;
  if (k === 4) return nums[0] === 0 ? "First four 0-3" : `Corner ${nums.join("/")}`;
  if (k === 6) return `Six line ${nums[0]}-${nums[5]}`;
  return `${k} numbers`;
}
const fmtX = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(2)) + "×";

// classic "racetrack" bets, each built from ordinary table chips
const PRESETS = {
  voisins: { name: "Voisins du zéro: the 17 numbers around zero (9 markers on 7 plays).", bets: [[0, 2, 3], [0, 2, 3], [4, 7], [12, 15], [18, 21], [19, 22], [32, 35], [25, 26, 28, 29], [25, 26, 28, 29]] },
  tiers: { name: "Tiers du cylindre: the 12 numbers opposite zero (6 splits).", bets: [[5, 8], [10, 11], [13, 16], [23, 24], [27, 30], [33, 36]] },
  orph: { name: "Orphelins: the 8 numbers left over (1 straight + 4 splits).", bets: [[1], [6, 9], [14, 17], [17, 20], [31, 34]] },
  zero: { name: "Jeu zéro: the 7 numbers nearest zero (4 plays).", bets: [[0, 3], [12, 15], [32, 35], [26]] },
};

/** Split 10000 bps across the chips in proportion to their chip count (largest remainders get the leftover bps). */
function sharesOf(list) {
  const total = list.reduce((a, s) => a + s.units, 0);
  const sh = list.map((s) => Math.floor((s.units * 10000) / total));
  let rem = 10000 - sh.reduce((a, b) => a + b, 0);
  const order = list.map((s, i) => [(s.units * 10000) / total - sh[i], i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; rem > 0; k = (k + 1) % order.length, rem--) sh[order[k][1]]++;
  return sh;
}
/** Gross payout in bps of the stake for every pocket, exactly as RouletteFacet.rouletteValidate sums it. */
function payMap(list, shares) {
  const bps = new Array(37).fill(0);
  list.forEach((s, i) => {
    const w = Math.floor((shares[i] * 36) / s.pop);
    for (const n of s.nums) bps[n] += w;
  });
  return bps;
}
function fmtAmt(v) {
  if (!(v > 0)) return "0";
  if (v < 10) return String(+v.toFixed(2));
  if (v < 100) return String(+v.toFixed(1));
  if (v < 1000) return String(Math.round(v));
  if (v < 1e6) return +(v / 1000).toFixed(v < 1e4 ? 1 : 0) + "k";
  return +(v / 1e6).toFixed(1) + "M";
}

// =================================================================== sounds (each one tied to something on screen)
register("roulette.launch", () => [
  { v: "pop", f0: 380, f1: 1500, g: 0.08, d: 0.09 }, // the flick
  { v: "whoosh", f0: 420, f1: 2600, d: 0.42, g: 0.045, at: 0.02 }, // ball onto the track
  { v: "rattle", at: 0.1, count: 4, gap: 0.05, f: 1700, g: 0.03 },
], 90);
register("roulette.lap", (k = 1, pan = 0) => [{ v: "whoosh", f0: 220, f1: 520 + 520 * k, d: 0.34, g: 0.01 + 0.022 * k, q: 1.8, pan, wet: 0.1 }]);
register("roulette.diamond", (pan = 0) => [
  { v: "tick", f: 3600, g: 0.08, pan },
  { v: "pop", f0: 2300, f1: 900, g: 0.05, d: 0.05, pan },
  { v: "tick", at: 0.06, f: 2800, g: 0.035, pan },
]);
register("roulette.fret", (k = 0.5, pan = 0) => [{ v: "tick", f: 1500 + 1500 * k, g: 0.016 + 0.042 * k, pan }]);
register("roulette.hop", (k = 1, pan = 0) => [
  { v: "pop", f0: 1800, f1: 620, g: 0.03 + 0.07 * k, d: 0.05, pan },
  { v: "tick", f: 2300 + 900 * k, g: 0.02 + 0.045 * k, pan },
]);
register("roulette.settle", (col = "black", pan = 0) => [
  { v: "thump", f0: 250, f1: 125, g: 0.1, d: 0.16, pan },
  { v: "tick", at: 0.015, f: 2100, g: 0.05, pan },
  { v: "tick", at: 0.1, f: 1600, g: 0.028, pan },
  { v: "bell", at: 0.04, n: col === "green" ? 91 : col === "red" ? 84 : 79, g: 0.055, d: 0.7, ratio: 2, index: 0.8 },
]);
register("roulette.dolly", () => [{ v: "pop", f0: 760, f1: 260, g: 0.06, d: 0.1 }, { v: "thump", at: 0.05, f0: 210, f1: 120, g: 0.06, d: 0.12 }]);
register("roulette.chip", (stack = 1) => {
  const s = Math.min(stack, 8);
  return [{ v: "tick", f: 2900 + s * 150, g: 0.055 }, { v: "tick", at: 0.028, f: 2300 + s * 110, g: 0.04 }].concat(stack > 1 ? [{ v: "tick", at: 0.05, f: 2600 + s * 90, g: 0.028 }] : []);
});
register("roulette.unchip", () => [{ v: "tick", f: 2500, g: 0.045 }, { v: "pop", at: 0.015, f0: 950, f1: 380, g: 0.045, d: 0.07 }]);
register("roulette.sweep", (n = 3) => [{ v: "whoosh", f0: 2400, f1: 650, d: 0.26, g: 0.035 }, { v: "rattle", at: 0.04, count: Math.min(8, 2 + n), gap: 0.028, f: 2300, g: 0.035 }]);

// =================================================================== canvas helpers
function glowSprite(rgb) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d");
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.18, `rgba(${rgb},1)`);
  gr.addColorStop(0.45, `rgba(${rgb},.32)`);
  gr.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = gr;
  x.fillRect(0, 0, 64, 64);
  return c;
}
const disc = (c, r) => { c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); };
const wedge = (c, r0, r1, a0, a1) => { c.beginPath(); c.arc(0, 0, r1, a0, a1); c.arc(0, 0, r0, a1, a0, true); c.closePath(); };
const PAL = {
  red: { ring: ["#9e1024", "#e3283f"], pocket: ["#4a0610", "#7d0c1d"] },
  black: { ring: ["#0b0c0e", "#2c3036"], pocket: ["#030304", "#121417"] },
  green: { ring: ["#04703a", "#13c463"], pocket: ["#023a1d", "#056531"] },
};
const BADGE = { red: ["#ff6b7d", "#c8162f", "#6e0a19"], black: ["#565c66", "#1a1c20", "#060708"], green: ["#5cf0a0", "#0aa04f", "#03481f"] };

// =================================================================== game
const roulette = {
  key: "roulette", icon: "🎡", tag: "Single zero", blurb: "European wheel. Spread up to 10 markers; a single number sends back 36×.", rtp: "96.3% back",
  mount({ ctl, board, api }) {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const timers = new Set();
    const later = (fn, ms) => {
      const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
      timers.add(id);
      return id;
    };

    // ------------------------------------------------------------ DOM
    const numsHTML = R36.map((n) => {
      const c = cOf(n), r = rOf(n);
      return `<button type="button" class="rl-n ${colorOf(n)}" data-n="${n}" style="--hc:${c + 1};--hr:${r + 1};--vc:${3 - r};--vr:${c + 1}" aria-label="${n} ${colorOf(n)}, a single number sends back 36×"><span>${n}</span></button>`;
    }).join("");
    const outHTML = OUTSIDE.map((d) => `<button type="button" class="rl-out${d.side ? " side" : ""}" data-k="${d.key}" style="--ha:${d.ha};--va:${d.va}" aria-label="${d.name}, sends back ${fmtX(36 / d.nums.length)}">${d.gem ? `<i class="rl-gem ${d.gem}"></i>` : `<span>${d.lbl}</span>`}</button>`).join("");
    const root = h(`<div class="g-roulette rl-board">
      <div class="rl-root">
        <div class="rl-wbox">
          <div class="surface rl-wheel"></div>
          <div class="rl-recent" aria-label="Last numbers"></div>
          <div class="rl-queue" aria-hidden="true"></div>
        </div>
        <div class="rl-tbox">
          <div class="rl-table" role="group" aria-label="Roulette table">
            <button type="button" class="rl-zero" data-n="0" style="--ha:1/1/4/2;--va:1/3/2/6" aria-label="0 green, a single number sends back 36×"><span>0</span></button>
            <div class="rl-nums" style="--ha:1/2/4/14;--va:2/3/14/6">${numsHTML}<div class="rl-layer"></div></div>
            ${outHTML}
            <div class="rl-sheen" aria-hidden="true"></div>
          </div>
          <div class="rl-tip" hidden></div>
        </div>
      </div>
    </div>`);
    board.append(root);
    // set by dispose(): going back to the lobby only hides the stage, so the board stays
    // connected; the frame loop, in-flight reveals and every sound must stop here too
    let cleaned = false;
    const live = () => !cleaned && root.isConnected;
    const snd = (name, ...args) => { if (live()) play(name, ...args); };
    const $ = (sel) => root.querySelector(sel);
    const wheelHost = $(".rl-wheel"), table = $(".rl-table"), numsEl = $(".rl-nums"), layer = $(".rl-layer");
    const zeroEl = $(".rl-zero"), tbox = $(".rl-tbox"), tip = $(".rl-tip"), recentEl = $(".rl-recent"), queueEl = $(".rl-queue");
    const numEls = [zeroEl, ...R36.map((n) => numsEl.querySelector(`[data-n="${n}"]`))];
    const outEls = new Map(OUTSIDE.map((d) => [d.key, table.querySelector(`[data-k="${d.key}"]`)]));
    const dolly = h(`<div class="rl-dolly" aria-hidden="true"></div>`);

    // ------------------------------------------------------------ chips
    const spots = new Map(); // mask hex -> { key, nums, mask, pop, units, X, Y, out, zero, el }
    let undo = []; // keys in the order chips went down
    let lastSnap = null; // chip layout captured by params() for the bet being placed
    const snaps = new Map(); // bet n -> the layout it was placed with
    const pending = new Set(); // bets whose ball has not landed yet
    let tiny = false; // chips too small for amounts
    let shell = null;

    function specFromNums(raw) {
      const nums = sortN(raw);
      if (!nums.length || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 36) || !POPS.has(nums.length)) return null;
      if (nums.length === 1 && nums[0] === 0) return { nums, zero: true };
      const o = OUT_BY_MASK.get(keyOf(nums));
      if (o) return { nums, out: o.key };
      const p = ptFor(nums);
      if (!p) return null;
      const hit = insideAt(p.X, p.Y, 0.3, 0.3);
      return keyOf(hit.nums) === keyOf(nums) ? hit : null;
    }

    function addSpot(spec, units = 1, { quiet = false, delay = 0 } = {}) {
      const nums = sortN(spec.nums);
      if (!POPS.has(nums.length)) return false;
      const key = keyOf(nums);
      let sp = spots.get(key);
      if (!sp) {
        if (spots.size >= MAX_SPOTS) {
          if (!quiet) tooMany();
          return false;
        }
        const zero = nums.length === 1 && nums[0] === 0;
        sp = { key, nums, mask: maskOf(nums), pop: nums.length, units: 0, X: spec.X, Y: spec.Y, out: spec.out || null, zero, el: null };
        spots.set(key, sp);
      }
      sp.units = Math.min(99, sp.units + units);
      for (let i = 0; i < units; i++) undo.push(key);
      if (undo.length > 300) undo = undo.slice(-300);
      changed(key, delay);
      if (!quiet) snd("roulette.chip", sp.units);
      return true;
    }
    function dropSpot(sp) {
      spots.delete(sp.key);
      const el = sp.el;
      sp.el = null;
      if (!el) return;
      if (mq.matches || !el.animate) return el.remove();
      el.animate([{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(.2) translateY(-40%)" }], { duration: 170, easing: "ease-in" }).onfinish = () => el.remove();
    }
    function takeOne(spec) {
      const key = keyOf(sortN(spec.nums));
      const sp = spots.get(key);
      if (!sp) return;
      sp.units--;
      const i = undo.lastIndexOf(key);
      if (i >= 0) undo.splice(i, 1);
      if (sp.units <= 0) dropSpot(sp);
      changed();
      snd("roulette.unchip");
    }
    function undoOne() {
      while (undo.length) {
        const sp = spots.get(undo.pop());
        if (!sp) continue;
        sp.units--;
        if (sp.units <= 0) dropSpot(sp);
        changed();
        return snd("roulette.unchip");
      }
      const last = [...spots.values()].pop();
      if (last) {
        dropSpot(last);
        changed();
        snd("roulette.unchip");
      }
    }
    function clearAll(quiet) {
      const n = spots.size;
      for (const sp of [...spots.values()]) dropSpot(sp);
      undo = [];
      changed();
      if (!quiet && n) snd("roulette.sweep", n);
    }
    function tooMany() {
      snd("error");
      if (shell) shell.st.textContent = `Up to ${MAX_SPOTS} different plays per spin. Tap a marker already on the table to stack it.`;
      const slip = ctl.querySelector(".rl-slip");
      if (slip?.animate && !mq.matches) slip.animate([{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(0)" }], { duration: 260 });
    }
    function applyPreset(p) {
      let bets, msg;
      if (p === "lucky") {
        const pool = range(0, 36);
        bets = Array.from({ length: 5 }, () => [pool.splice(Math.floor(Math.random() * pool.length), 1)[0]]);
        msg = `Lucky 5: single numbers ${bets.map((b) => b[0]).join(", ")}.`;
      } else if (PRESETS[p]) {
        ({ bets, name: msg } = PRESETS[p]);
      } else return;
      clearAll(true);
      bets.forEach((nums, i) => {
        const spec = specFromNums(nums);
        if (spec && addSpot(spec, 1, { quiet: true, delay: i * 55 })) later(() => snd("roulette.chip", 1 + (i % 3)), i * 55);
      });
      if (shell) shell.st.textContent = msg;
    }

    function chipHost(sp) {
      return sp.out ? outEls.get(sp.out) : sp.zero ? zeroEl : layer;
    }
    function renderChips(popKey, delay = 0) {
      const list = [...spots.values()];
      const shares = list.length ? sharesOf(list) : [];
      const stake = Math.max(0, Number(shell?.stake.value) || 0);
      list.forEach((sp, i) => {
        let fresh = false;
        if (!sp.el) {
          sp.el = h(`<div class="rl-chip"><b></b></div>`);
          if (!sp.out && !sp.zero) {
            sp.el.style.setProperty("--X", sp.X);
            sp.el.style.setProperty("--Y", sp.Y);
          }
          chipHost(sp).append(sp.el);
          fresh = true;
        }
        const u = sp.units;
        // swap only the colour tier, so a re-render (stake edit, resize) keeps the won / lost glow
        const tier = `t${u >= 10 ? 5 : u >= 5 ? 4 : u >= 3 ? 3 : u >= 2 ? 2 : 1}`;
        if (!sp.el.classList.contains(tier)) {
          sp.el.classList.remove("t1", "t2", "t3", "t4", "t5");
          sp.el.classList.add(tier);
        }
        sp.el.dataset.s = String(Math.min(u, 4));
        const amt = fmtAmt((stake * shares[i]) / 10000);
        const txt = tiny ? (u > 1 ? String(u) : "") : amt;
        const b = sp.el.firstChild;
        if (b.textContent !== txt) b.textContent = txt;
        sp.el.dataset.len = String(Math.min(5, txt.length));
        sp.el.title = `${betName(sp.nums)} · sends back ${fmtX(36 / sp.pop)} · ${u} marker${u > 1 ? "s" : ""} = ${amt} of your play`;
        if ((fresh || sp.key === popKey) && !mq.matches && sp.el.animate) {
          sp.el.animate([{ transform: "translateY(-55%) scale(1.7)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 300, delay, easing: "cubic-bezier(.2,1.6,.4,1)", fill: "backwards" });
        }
      });
    }
    const mapBars = () => ctl.querySelectorAll("#rlMap i");
    function renderSlip() {
      const list = [...spots.values()];
      const shares = list.length ? sharesOf(list) : [];
      const bps = payMap(list, shares);
      const best = Math.max(0, ...bps);
      const hits = bps.filter((b) => b > 0).length, profit = bps.filter((b) => b > 10000).length;
      const q = (s) => ctl.querySelector(s);
      if (!q("#rlN")) return;
      q("#rlN").textContent = String(list.length);
      q("#rlBest").textContent = list.length ? (best / 10000).toFixed(2) + "×" : "–";
      q("#rlCov").textContent = list.length
        ? `Hits on ${hits}/37 numbers (${((hits / 37) * 100).toFixed(1)}%)${profit !== hits ? ` · profit on ${profit}` : ""}`
        : "Tap the table to place markers";
      mapBars().forEach((el, n) => {
        el.style.setProperty("--v", best ? (bps[n] / best).toFixed(3) : "0");
        el.className = (bps[n] > 10000 ? "p" : bps[n] > 0 ? "h" : "") + (n === S.lastNum ? " last" : "");
        el.title = `${n}: ${bps[n] ? "sends back " + (bps[n] / 10000).toFixed(2) + "×" : "nothing back"}`;
      });
    }
    function changed(popKey, delay) {
      renderChips(popKey, delay);
      renderSlip();
      const cov = new Set();
      for (const sp of spots.values()) for (const n of sp.nums) cov.add(n);
      numEls.forEach((el, n) => el.classList.toggle("cov", cov.has(n)));
      try { localStorage.setItem(LS_KEY, JSON.stringify([...spots.values()].map((s) => [s.nums, s.units]))); } catch {}
    }
    function restore() {
      let data = null;
      try { data = JSON.parse(localStorage.getItem(LS_KEY) || "null"); } catch {}
      let ok = 0;
      if (Array.isArray(data)) {
        for (const it of data.slice(0, MAX_SPOTS)) {
          if (!Array.isArray(it) || !Array.isArray(it[0])) continue;
          const spec = specFromNums(it[0].map(Number));
          if (spec && addSpot(spec, clamp(Math.floor(Number(it[1]) || 1), 1, 99), { quiet: true })) ok++;
        }
      }
      if (!ok) addSpot({ nums: OUT_BY_KEY.get("rd").nums, out: "rd" }, 1, { quiet: true });
    }

    // ------------------------------------------------------------ table input
    function logicalAt(x, y) {
      const rc = numsEl.getBoundingClientRect();
      const vert = rc.height > rc.width;
      let X, Y, cx, cy;
      if (vert) {
        X = ((y - rc.top) / rc.height) * 12;
        Y = 3 - ((x - rc.left) / rc.width) * 3;
        cx = rc.height / 12;
        cy = rc.width / 3;
      } else {
        X = ((x - rc.left) / rc.width) * 12;
        Y = ((y - rc.top) / rc.height) * 3;
        cx = rc.width / 12;
        cy = rc.height / 3;
      }
      return { X: clamp(X, 0, 12), Y: clamp(Y, 0, 3), ex: clamp(7 / cx, 0.17, 0.3), ey: clamp(7 / cy, 0.17, 0.3) };
    }
    function specAt(target, x, y, keyboard) {
      if (!target?.closest) return null;
      if (target.closest(".rl-zero")) return { nums: [0], zero: true };
      const o = target.closest(".rl-out");
      if (o) {
        const d = OUT_BY_KEY.get(o.dataset.k);
        return d ? { nums: d.nums, out: d.key } : null;
      }
      if (!target.closest(".rl-nums")) return null;
      if (keyboard) {
        const b = target.closest(".rl-n");
        if (!b) return null;
        const n = Number(b.dataset.n);
        return { nums: [n], X: cOf(n) + 0.5, Y: rOf(n) + 0.5 };
      }
      const L = logicalAt(x, y);
      return insideAt(L.X, L.Y, L.ex, L.ey);
    }
    let hov = [];
    function setHover(nums) {
      for (const n of hov) numEls[n].classList.remove("hov");
      hov = nums || [];
      for (const n of hov) numEls[n].classList.add("hov");
    }
    /** The bet name + payout bubble, kept inside the table box. */
    function showTip(nums, x, y) {
      const rb = tbox.getBoundingClientRect();
      tip.hidden = false;
      tip.innerHTML = `${betName(nums)} <b>${fmtX(36 / nums.length)}</b>`;
      const half = tip.offsetWidth / 2 + 4;
      tip.style.left = clamp(x - rb.left, half, Math.max(half, rb.width - half)) + "px";
      tip.style.top = y - rb.top + "px";
    }
    // on touch there is no hover: name the bet you just placed for a moment
    let tipT = 0;
    function flashTip(nums, x, y) {
      showTip(nums, x, y);
      setHover(nums);
      clearTimeout(tipT);
      timers.delete(tipT);
      tipT = later(() => {
        tip.hidden = true;
        setHover(null);
      }, 950);
    }
    let lp = null, noClickUntil = 0, lastRemove = 0, lastPtr = "mouse";
    const cancelLP = () => {
      if (!lp) return;
      clearTimeout(lp.id);
      timers.delete(lp.id);
      lp = null;
    };
    table.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus off the cells so Space still spins
    table.addEventListener("click", (e) => {
      if (performance.now() < noClickUntil) return;
      const kb = e.detail === 0;
      const sp = specAt(e.target, e.clientX, e.clientY, kb);
      if (sp && addSpot(sp) && !kb && lastPtr !== "mouse") flashTip(sortN(sp.nums), e.clientX, e.clientY);
    });
    table.addEventListener("contextmenu", (e) => {
      const sp = specAt(e.target, e.clientX, e.clientY, false);
      if (!sp) return;
      e.preventDefault();
      if (lp) {
        // a touch long-press the browser reported before our own timer fired: take one chip, once
        cancelLP();
        lastRemove = performance.now();
        noClickUntil = lastRemove + 700;
        return void takeOne(sp);
      }
      if (performance.now() - lastRemove < 700) return; // the long-press timer already took one
      takeOne(sp);
    });
    table.addEventListener("pointerdown", (e) => {
      lastPtr = e.pointerType || "mouse";
      if (e.pointerType === "mouse") return;
      cancelLP();
      const t = e.target, x = e.clientX, y = e.clientY;
      lp = {
        x, y,
        id: later(() => {
          lp = null;
          const sp = specAt(t, x, y, false);
          if (sp) takeOne(sp);
          lastRemove = performance.now();
          noClickUntil = lastRemove + 700;
        }, 480),
      };
    });
    table.addEventListener("pointerup", cancelLP);
    table.addEventListener("pointercancel", cancelLP);
    table.addEventListener("pointermove", (e) => {
      if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) cancelLP();
      if (e.pointerType !== "mouse") return;
      const sp = specAt(e.target, e.clientX, e.clientY, false);
      setHover(sp?.nums);
      if (!sp) return void (tip.hidden = true);
      showTip(sortN(sp.nums), e.clientX, e.clientY);
    });
    table.addEventListener("pointerleave", () => {
      setHover(null);
      tip.hidden = true;
      cancelLP();
    });

    // ------------------------------------------------------------ wheel state
    const S = {
      wa: Math.random() * TAU, wv: 0.3, // rotor angle / speed (clockwise)
      mode: "idle", // idle | orbit | drop | rest | fade
      ba: Math.PI / 2, bv: 0, vAbs: 0, rho: TRACK, z: 0, alpha: 1,
      launchAt: 0, launchMs: 400, launchRho: TRACK, fromIdle: false, relaunchAt: null,
      restPhi: 0, restIdx: -1, landAt: 0, lastNum: null, plan: null,
      winKind: 0, winAt: -1e9, flash: 0, turbo: false,
      lapQ: 0, lastFret: 0, stakeSeen: null,
      sparks: [], waves: [],
    };
    const holdMs = (turbo) => (turbo ? 380 : 1150);
    const GLOW = { lime: glowSprite("198,240,0"), gold: glowSprite("255,179,64"), white: glowSprite("230,240,255") };
    let G = null; // geometry
    const SP = {}; // cached sprites

    const s = surface(wheelHost, (st) => {
      const w = st.w, hh = st.h;
      if (w < 30 || hh < 30) return void (G = null);
      const pad = Math.max(6, Math.min(w, hh) * 0.03);
      const aw = w - 2 * pad, ah = hh - 2 * pad;
      const tilt = clamp(ah / aw, 0.56, 0.84);
      const wallK = 0.13 * Math.sqrt(1 - tilt * tilt), hopK = 0.08;
      const R = Math.max(14, Math.min(aw / 2, ah / (2 * tilt + wallK + hopK)));
      const cy = (hh - R * (2 * tilt + wallK + hopK)) / 2 + R * (hopK + tilt);
      G = { R, cx: w / 2, cy, tilt, wallPx: R * wallK, zk: Math.max(0.45, Math.sqrt(1 - tilt * tilt)), d: Math.min(2, devicePixelRatio || 1) };
      G.bulbs = Array.from({ length: BULBS }, (_, j) => {
        const a = ((j + 0.5) * TAU) / BULBS;
        return { a, x: G.cx + Math.cos(a) * 0.978 * R, y: cy + Math.sin(a) * 0.978 * R * tilt };
      });
      build();
      checkTiny();
    });
    // the table can change size on its own (layout flips between side-by-side, stacked and upright)
    const tableRO = new ResizeObserver(() => checkTiny());
    tableRO.observe(numsEl);
    function checkTiny() {
      const rc = numsEl.getBoundingClientRect();
      if (!rc.width) return;
      const cell = rc.height > rc.width ? Math.min(rc.width / 3, rc.height / 12) : Math.min(rc.width / 12, rc.height / 3);
      // amounts only when the chip (.74 of a cell) is big enough for 4 characters at >= 8px
      const t = cell * 0.74 < 28;
      if (t !== tiny) {
        tiny = t;
        root.classList.toggle("tiny", t);
        renderChips();
      }
    }

    function sprite(wc, hc, draw) {
      const k = Math.min(G.d, 2200 / Math.max(wc, hc, 1));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.ceil(wc * k));
      cv.height = Math.max(1, Math.ceil(hc * k));
      const c = cv.getContext("2d");
      c.scale(k, k);
      draw(c);
      return { cv, w: wc, h: hc };
    }
    function build() {
      if (!G) return;
      const { R, cx, cy, tilt, wallPx } = G;
      const bx = cx - R * 1.16, by = cy - R * tilt - R * 0.08;
      SP.bg = Object.assign(sprite(R * 2.32, R * tilt * 2 + wallPx + R * 0.3, (c) => { c.translate(-bx, -by); drawBowl(c); }), { x: bx, y: by });
      const ox = cx - R * ROTOR, oy = cy - R * ROTOR * tilt;
      SP.over = Object.assign(sprite(2 * R * ROTOR, 2 * R * ROTOR * tilt, (c) => { c.translate(-ox, -oy); drawSheen(c); }), { x: ox, y: oy });
      SP.rotor = sprite(2 * R * ROTOR, 2 * R * ROTOR, (c) => { c.translate(R * ROTOR, R * ROTOR); drawRotor(c); });
    }
    // the stator: floor shadow, wall, gold rim, ball track, deflectors, bulb sockets
    function drawBowl(c) {
      const { R, cx, cy, tilt, wallPx } = G;
      const T = (fn) => { c.save(); c.translate(cx, cy); c.scale(1, tilt); fn(); c.restore(); };
      c.save();
      c.translate(cx, cy + wallPx + R * 0.04);
      c.scale(1, tilt);
      let gr = c.createRadialGradient(0, 0, R * 0.55, 0, 0, R * 1.14);
      gr.addColorStop(0, "rgba(0,0,0,.75)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = gr;
      disc(c, R * 1.14);
      gr = c.createRadialGradient(0, 0, R * 0.9, 0, 0, R * 1.15);
      gr.addColorStop(0, "rgba(198,240,0,0)");
      gr.addColorStop(0.4, "rgba(198,240,0,.14)");
      gr.addColorStop(1, "rgba(198,240,0,0)");
      c.fillStyle = gr;
      disc(c, R * 1.15);
      c.restore();
      if (wallPx > 0.5) {
        const wg = c.createLinearGradient(cx - R, 0, cx + R, 0);
        wg.addColorStop(0, "#090a07");
        wg.addColorStop(0.3, "#2e3326");
        wg.addColorStop(0.55, "#171a12");
        wg.addColorStop(1, "#050604");
        c.fillStyle = wg;
        c.beginPath();
        c.moveTo(cx + R, cy);
        c.lineTo(cx + R, cy + wallPx);
        c.ellipse(cx, cy + wallPx, R, R * tilt, 0, 0, Math.PI);
        c.lineTo(cx - R, cy);
        c.ellipse(cx, cy, R, R * tilt, 0, Math.PI, 0, true);
        c.closePath();
        c.fill();
        c.save();
        c.beginPath();
        c.ellipse(cx, cy + wallPx * 0.55, R * 0.998, R * tilt, 0, 0.03, Math.PI - 0.03);
        c.strokeStyle = "rgba(198,240,0,.9)";
        c.lineWidth = Math.max(1.2, R * 0.006);
        c.shadowColor = "#c6f000";
        c.shadowBlur = R * 0.05;
        c.stroke();
        c.restore();
      }
      T(() => {
        let gr = c.createLinearGradient(-R, -R, R, R);
        gr.addColorStop(0, "#ffe6a8");
        gr.addColorStop(0.3, "#d29634");
        gr.addColorStop(0.62, "#6a420e");
        gr.addColorStop(1, "#e2a64a");
        c.fillStyle = gr;
        disc(c, R);
        gr = c.createRadialGradient(0, 0, TRACK_IN * R, 0, 0, RIM_IN * R);
        gr.addColorStop(0, "#0d0f0b");
        gr.addColorStop(0.55, "#2c3226");
        gr.addColorStop(1, "#0a0b08");
        c.fillStyle = gr;
        disc(c, RIM_IN * R);
        c.strokeStyle = "rgba(255,255,255,.08)";
        c.lineWidth = R * 0.035;
        c.beginPath();
        c.arc(0, 0, TRACK * R, Math.PI * 1.02, Math.PI * 1.62);
        c.stroke();
        c.strokeStyle = "rgba(198,240,0,.55)";
        c.lineWidth = Math.max(1, R * 0.004);
        c.beginPath();
        c.arc(0, 0, RIM_IN * R, 0, TAU);
        c.stroke();
        gr = c.createRadialGradient(0, 0, ROTOR * R, 0, 0, TRACK_IN * R);
        gr.addColorStop(0, "#040503");
        gr.addColorStop(1, "#1f241a");
        c.fillStyle = gr;
        disc(c, TRACK_IN * R);
        for (let k = 0; k < 8; k++) {
          c.save();
          c.rotate(DIAM0 + (k * TAU) / 8);
          const dg = c.createLinearGradient(0, -0.016 * R, 0, 0.016 * R);
          dg.addColorStop(0, "#fff3c8");
          dg.addColorStop(0.5, "#d99a36");
          dg.addColorStop(1, "#5e3a0b");
          c.fillStyle = dg;
          c.beginPath();
          c.moveTo(0.8 * R, 0);
          c.lineTo(DIAM_R * R, -0.017 * R);
          c.lineTo(0.858 * R, 0);
          c.lineTo(DIAM_R * R, 0.017 * R);
          c.closePath();
          c.fill();
          c.restore();
        }
        c.fillStyle = "#030302";
        disc(c, ROTOR * R * 1.006);
        c.fillStyle = "rgba(25,16,4,.9)";
        for (let j = 0; j < BULBS; j++) {
          const a = ((j + 0.5) * TAU) / BULBS;
          c.beginPath();
          c.arc(Math.cos(a) * 0.978 * R, Math.sin(a) * 0.978 * R, Math.max(1, 0.011 * R), 0, TAU);
          c.fill();
        }
      });
    }
    // the rotor, unrotated and untilted: number ring, pockets, frets, cone, turret
    function drawRotor(c) {
      const { R } = G;
      const grads = {};
      for (const col of ["red", "black", "green"]) {
        const ring = c.createRadialGradient(0, 0, NUM_IN * R, 0, 0, ROTOR * R);
        ring.addColorStop(0, PAL[col].ring[0]);
        ring.addColorStop(1, PAL[col].ring[1]);
        const pk = c.createRadialGradient(0, 0, POCKET_IN * R, 0, 0, NUM_IN * R);
        pk.addColorStop(0, PAL[col].pocket[1]);
        pk.addColorStop(0.65, PAL[col].pocket[1]);
        pk.addColorStop(1, PAL[col].pocket[0]);
        grads[col] = { ring, pk };
      }
      for (let i = 0; i < 37; i++) {
        const a0 = i * SEG - 0.002, a1 = (i + 1) * SEG + 0.002, gc = grads[colorOf(ORDER[i])];
        c.fillStyle = gc.ring;
        wedge(c, NUM_IN * R, ROTOR * R, a0, a1);
        c.fill();
        c.fillStyle = gc.pk;
        wedge(c, POCKET_IN * R, NUM_IN * R, a0, a1);
        c.fill();
      }
      c.fillStyle = "#fff";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = `${Math.max(6, R * 0.062)}px 'Luckiest Guy', Rubik, sans-serif`;
      for (let i = 0; i < 37; i++) {
        c.save();
        c.rotate(i * SEG + SEG / 2);
        c.translate(((NUM_IN + ROTOR) / 2) * R, 0);
        c.rotate(Math.PI / 2);
        c.fillText(String(ORDER[i]), 0, R * 0.004);
        c.restore();
      }
      c.lineCap = "round";
      for (let i = 0; i < 37; i++) {
        const a = i * SEG, ca = Math.cos(a), sa = Math.sin(a);
        c.strokeStyle = "rgba(255,210,122,.7)";
        c.lineWidth = Math.max(0.6, R * 0.0035);
        c.beginPath();
        c.moveTo(ca * NUM_IN * R, sa * NUM_IN * R);
        c.lineTo(ca * ROTOR * R, sa * ROTOR * R);
        c.stroke();
        c.strokeStyle = "#c98f2e";
        c.lineWidth = Math.max(1.2, R * 0.012);
        c.beginPath();
        c.moveTo(ca * POCKET_IN * R, sa * POCKET_IN * R);
        c.lineTo(ca * (NUM_IN + 0.008) * R, sa * (NUM_IN + 0.008) * R);
        c.stroke();
        c.strokeStyle = "rgba(255,240,200,.85)";
        c.lineWidth = Math.max(0.5, R * 0.004);
        c.stroke();
      }
      const ring = (r, col, lw) => { c.strokeStyle = col; c.lineWidth = lw; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke(); };
      ring(ROTOR * R - R * 0.004, "#e0a845", Math.max(1, R * 0.008));
      ring(NUM_IN * R, "#d79b3a", Math.max(1, R * 0.006));
      // cone
      let gr = c.createRadialGradient(0, 0, 0.2 * R, 0, 0, POCKET_IN * R);
      gr.addColorStop(0, "#0a0b08");
      gr.addColorStop(0.6, "#1b1f16");
      gr.addColorStop(1, "#2f3527");
      c.fillStyle = gr;
      disc(c, POCKET_IN * R - R * 0.004);
      ring(POCKET_IN * R, "#e0a845", Math.max(1.2, R * 0.012));
      ring(0.42 * R, "rgba(255,179,64,.35)", Math.max(0.6, R * 0.004));
      c.strokeStyle = "rgba(198,240,0,.3)";
      c.lineWidth = Math.max(0.8, R * 0.006);
      for (let k = 0; k < 8; k++) {
        const a = (k * TAU) / 8 + TAU / 16;
        c.beginPath();
        c.moveTo(Math.cos(a) * 0.34 * R, Math.sin(a) * 0.34 * R);
        c.lineTo(Math.cos(a) * 0.52 * R, Math.sin(a) * 0.52 * R);
        c.stroke();
      }
      // turret
      for (let k = 0; k < 4; k++) {
        c.save();
        c.rotate((k * Math.PI) / 2 + Math.PI / 4);
        const ag = c.createLinearGradient(0, -0.02 * R, 0, 0.02 * R);
        ag.addColorStop(0, "#7a4f10");
        ag.addColorStop(0.45, "#ffe2a0");
        ag.addColorStop(1, "#7a4f10");
        c.fillStyle = ag;
        c.beginPath();
        c.roundRect ? c.roundRect(0.05 * R, -0.018 * R, 0.25 * R, 0.036 * R, 0.018 * R) : c.rect(0.05 * R, -0.018 * R, 0.25 * R, 0.036 * R);
        c.fill();
        const bg = c.createRadialGradient(0.3 * R - 0.01 * R, -0.01 * R, 0, 0.3 * R, 0, 0.034 * R);
        bg.addColorStop(0, "#fff6d8");
        bg.addColorStop(0.5, "#e0a845");
        bg.addColorStop(1, "#6a420e");
        c.fillStyle = bg;
        c.beginPath();
        c.arc(0.31 * R, 0, 0.032 * R, 0, TAU);
        c.fill();
        c.restore();
      }
      gr = c.createRadialGradient(0, 0, 0, 0, 0, 0.1 * R);
      gr.addColorStop(0, "#ffe9b0");
      gr.addColorStop(0.6, "#c58a2a");
      gr.addColorStop(1, "#5e3a0b");
      c.fillStyle = gr;
      disc(c, 0.1 * R);
      c.save();
      c.shadowColor = "#c6f000";
      c.shadowBlur = R * 0.04;
      c.fillStyle = "#c6f000";
      disc(c, 0.034 * R);
      c.restore();
    }
    // fixed lighting over the rotor (it does not turn with it)
    function drawSheen(c) {
      const { R, cx, cy, tilt } = G;
      c.save();
      c.translate(cx, cy);
      c.scale(1, tilt);
      let gr = c.createRadialGradient(0, 0, ROTOR * R * 0.88, 0, 0, ROTOR * R);
      gr.addColorStop(0, "rgba(0,0,0,0)");
      gr.addColorStop(1, "rgba(0,0,0,.55)");
      c.fillStyle = gr;
      disc(c, ROTOR * R);
      c.beginPath();
      c.arc(0, 0, ROTOR * R, 0, TAU);
      c.clip();
      gr = c.createRadialGradient(-0.38 * R, -0.5 * R, 0, -0.38 * R, -0.5 * R, 0.95 * R);
      gr.addColorStop(0, "rgba(255,255,255,.17)");
      gr.addColorStop(0.5, "rgba(255,255,255,.04)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = gr;
      c.fillRect(-R, -R, 2 * R, 2 * R);
      gr = c.createRadialGradient(-0.03 * R, -0.035 * R, 0, -0.03 * R, -0.035 * R, 0.08 * R);
      gr.addColorStop(0, "rgba(255,255,255,.6)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = gr;
      disc(c, 0.1 * R);
      c.restore();
    }
    document.fonts?.load?.("16px 'Luckiest Guy'").then(() => live() && build()).catch(() => {});

    // ------------------------------------------------------------ ball motion
    const pan = () => clamp(Math.cos(S.ba) * S.rho * 0.8, -0.8, 0.8);
    function ballScreen() {
      const { R, cx, cy, tilt, zk } = G;
      const x = cx + Math.cos(S.ba) * S.rho * R, y = cy + Math.sin(S.ba) * S.rho * R * tilt;
      return { x, y, yz: y - S.z * R * zk, br: Math.max(2.5, 0.028 * R) * (1 + S.z * 2.2) };
    }
    function spawnSparks(n, cols) {
      if (!G || mq.matches) return;
      const b = ballScreen(), k = G.R / 300;
      for (let i = 0; i < n && S.sparks.length < 60; i++) {
        const a = Math.random() * TAU, v = (60 + Math.random() * 240) * k;
        S.sparks.push({ x: b.x, y: b.yz, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120 * k, life: 0.4 + Math.random() * 0.4, c: cols[i % cols.length] });
      }
    }
    function launch(now) {
      S.relaunchAt = null;
      const from = S.mode;
      if (from === "rest") {
        S.launchRho = POCKET_R;
        S.ba = S.wa + S.restPhi;
        S.bv = S.wv;
      } else if (from === "orbit" || from === "fade") {
        S.launchRho = S.rho;
      } else {
        S.launchRho = TRACK;
        S.ba = Math.PI / 2 + 0.35;
        S.bv = mq.matches ? -3 : -6;
      }
      S.fromIdle = from === "idle";
      S.mode = "orbit";
      S.alpha = 1;
      S.launchAt = now;
      S.launchMs = mq.matches ? 200 : S.turbo ? 260 : 440;
      S.lapQ = Math.floor((S.ba - Math.PI / 2) / TAU);
      numEls.forEach((el) => el.classList.remove("hit"));
      outEls.forEach((el) => el.classList.remove("hit"));
      dolly.classList.add("old");
      root.classList.add("is-spinning");
      snd("roulette.launch");
      updateQueue();
    }

    /** Plan the ball's path from where it is now into the pocket of `num`. */
    function planDrop(num, turbo, now) {
      const rm = mq.matches;
      const idx = POCKET.get(num);
      const baseT = rm ? (turbo ? 0.6 : 1.4) : turbo ? 1.2 : 3.6;
      const w0 = S.wv, wEnd = rm ? 0.1 : 0.32;
      const th0 = S.wa, phi0 = S.ba - S.wa;
      const om = Math.max(2.5, S.wv - S.bv); // ball speed relative to the rotor
      const D0 = mod(phi0 - (idx * SEG + SEG / 2), TAU);
      const sT = 1.75;
      let k = Math.max(0, Math.round((om * baseT) / sT / TAU - D0 / TAU));
      let dist = D0, T = baseT, sh = sT;
      for (let i = 0; i < 10; i++) {
        dist = D0 + TAU * k;
        if (dist < 0.3) { k++; continue; }
        T = clamp((sT * dist) / om, baseT * 0.8, baseT * 1.25);
        sh = (om * T) / dist;
        if (sh > 2.85) { k++; continue; }
        break;
      }
      sh = clamp(sh, 0.3, 2.85);
      // relative angle: cubic Hermite from the current speed to rest, exactly `dist` further on
      const g = (u) => sh * u + (3 - 2 * sh) * u * u + (sh - 2) * u * u * u;
      const P = {
        num, idx, t0: now, T, turbo, rm, dist, sh, fq: null, ev: 0,
        th: (u) => th0 + T * (wEnd * u + ((w0 - wEnd) * (1 - (1 - u) ** 3)) / 3),
        wv: (u) => wEnd + (w0 - wEnd) * (1 - u) ** 2,
        phi: (u) => phi0 - dist * g(u),
        dphi: (u) => (-dist * (1 - u) * (sh + (6 - 3 * sh) * u)) / T,
      };
      const uA = rm ? 0.3 : turbo ? 0.3 : 0.36;
      // drop off the track so the ball meets a deflector as it crosses the deflector ring
      let uD = uA + (turbo ? 0.1 : 0.08), deflect = false;
      if (!rm) {
        const lo = uA + 0.03, hi = uA + (turbo ? 0.16 : 0.13);
        const q = (u) => Math.floor((P.th(u) + P.phi(u) - DIAM0) / (TAU / 8));
        const q0 = q(lo);
        for (let i = 1; i <= 160; i++) {
          const u = lo + ((hi - lo) * i) / 160;
          if (q(u) !== q0) { uD = u; deflect = true; break; }
        }
      }
      const uB = Math.min(0.72, uD + (rm ? 0.2 : turbo ? 0.16 : 0.12));
      const Hmax = rm ? 0 : turbo ? 0.06 : 0.085;
      const heights = rm ? [] : turbo ? [1, 0.42, 0.14] : [1, 0.62, 0.36, 0.17, 0.07];
      P.hops = [];
      if (deflect) P.hops.push({ u0: uD, u1: uD + (turbo ? 0.07 : 0.05), h: 0.5 });
      const span = (1 - uB) * (turbo ? 0.72 : 0.8), sq = heights.map(Math.sqrt), sum = sq.reduce((a, b) => a + b, 0) || 1;
      let u0 = uB;
      heights.forEach((hh, i) => {
        const du = (span * sq[i]) / sum;
        P.hops.push({ u0, u1: u0 + du, h: hh });
        u0 += du;
      });
      P.z = (u) => {
        for (const hp of P.hops) {
          if (u >= hp.u0 && u <= hp.u1) {
            const p = (u - hp.u0) / (hp.u1 - hp.u0);
            return hp.h * Hmax * 4 * p * (1 - p);
          }
        }
        return 0;
      };
      const r1 = TRACK - 0.012;
      P.rho = (u) => {
        if (u < uA) return lerp(TRACK, r1, u / uA);
        if (u < uD) return lerp(r1, DIAM_R, eIn((u - uA) / (uD - uA)));
        if (u < uB) return lerp(DIAM_R, FRET_TOP, eInOut((u - uD) / (uB - uD)));
        return lerp(FRET_TOP, POCKET_R, eOut((u - uB) / (1 - uB))) + 0.4 * P.z(u);
      };
      // a last little rock inside the final pocket (only when the ball is already well inside it)
      const rockOn = !rm && !turbo && dist * (1 - g(0.96)) < 0.25 * SEG;
      P.rock = (u) => {
        if (!rockOn || u <= 0.96) return 0;
        const p = (u - 0.96) / 0.04;
        return 0.15 * SEG * Math.sin(p * Math.PI * 3) * (1 - p) ** 2;
      };
      P.uB = uB;
      P.events = [];
      if (deflect) P.events.push({ u: uD, t: "diamond" });
      P.events.push({ u: uB, t: "hop", k: rm ? 0.6 : 1 });
      P.hops.filter((hp) => hp.u0 >= uB).forEach((hp, i, arr) => P.events.push({ u: hp.u1, t: "hop", k: arr[i + 1]?.h ?? 0.22 }));
      P.events.sort((a, b) => a.u - b.u);
      return P;
    }
    function dropTo(num, turbo, kind) {
      return new Promise((resolve) => {
        if (!live()) return resolve();
        const now = performance.now();
        S.plan = planDrop(num, turbo, now);
        S.plan.resolve = resolve;
        S.plan.kind = kind; // the settled result's win / partial / loss, for the landing flash
        S.mode = "drop";
        // if frames stop (hidden tab) the result still settles
        S.plan.timer = later(() => finishDrop(performance.now()), S.plan.T * 1000 + 1500);
        updateQueue();
      });
    }
    function finishDrop(now) {
      const P = S.plan;
      if (!P || S.mode !== "drop") return;
      clearTimeout(P.timer);
      timers.delete(P.timer);
      S.wa = P.th(1);
      S.wv = P.wv(1);
      S.restPhi = mod(P.phi(1), TAU);
      S.restIdx = P.idx;
      S.ba = S.wa + S.restPhi;
      S.rho = POCKET_R;
      S.z = 0;
      S.bv = S.wv;
      S.mode = "rest";
      S.landAt = now;
      S.lastNum = P.num;
      S.plan = null;
      S.flash = 1;
      // set here (not only in land()) so the very first landed frame already flashes the right colour
      S.winKind = P.kind ?? 0;
      S.winAt = now;
      if (G) {
        const b = ballScreen();
        S.waves.push({ x: b.x, y: b.y, t0: now, dur: 650, max: 0.3 * G.R, c: P.num === 0 ? "61,224,138" : "198,240,0" });
        spawnSparks(P.turbo ? 12 : 22, ["#c6f000", "#ffb340", "#f2f6ec"]);
      }
      snd("roulette.settle", colorOf(P.num), pan());
      P.resolve();
    }
    async function ensureOrbit(turbo) {
      const minMs = turbo ? 150 : 480, t0 = performance.now();
      for (;;) {
        if (!live()) return;
        const now = performance.now();
        if (S.mode === "orbit" && now - S.launchAt >= Math.max(minMs, S.launchMs)) return;
        if (S.mode !== "orbit" && S.mode !== "drop") {
          if (S.relaunchAt == null) S.relaunchAt = now;
          if (now >= S.relaunchAt || now - t0 > 4000) launch(now);
        }
        await sleep(25);
      }
    }
    function updateQueue() {
      const n = pending.size + (S.mode === "drop" ? 1 : 0);
      const show = n >= 2 ? n : 0;
      if (queueEl.childElementCount !== show) queueEl.innerHTML = "<i></i>".repeat(show);
    }
    function resultOf(r) {
      let d = null;
      try { d = ev(r, "RouletteSpun"); } catch {}
      let n = d ? Number(d.number) : NaN;
      if (!Number.isInteger(n) || n < 0 || n > 36) {
        try { n = Number(BigInt(r.rand) % 37n); } catch { n = NaN; } // RouletteFacet.rouletteNumber
      }
      return Number.isInteger(n) && n >= 0 && n <= 36 ? n : null;
    }

    // ------------------------------------------------------------ settled result on the table
    const weiOf = (v) => { try { return BigInt(v ?? 0); } catch { return 0n; } };
    /** 1 = profit, 0 = some stake back, -1 = nothing back: straight from the settled amounts. */
    const kindOf = (r) => {
      const stake = weiOf(r.stake), pay = weiOf(r.payout);
      return pay > stake ? 1 : pay > 0n ? 0 : -1;
    };
    function winPop(s, text, turbo) {
      const el = h(`<div class="rl-pop"></div>`);
      el.textContent = text;
      let host = layer;
      if (s.out) host = outEls.get(s.out);
      else if (s.zero) host = zeroEl;
      else {
        el.style.setProperty("--X", s.X);
        el.style.setProperty("--Y", s.Y);
      }
      host.append(el);
      later(() => el.remove(), turbo ? 950 : 1750);
      if (!(turbo && shell.auto) && live()) {
        const rc = el.getBoundingClientRect();
        burst(rc.left + rc.width / 2, rc.top + rc.height / 2, "spark", 8, 0.5);
      }
    }
    function land(num, r, snap, turbo) {
      const pay = weiOf(r.payout);
      root.classList.toggle("turbo", !!turbo);
      numEls.forEach((el) => el.classList.remove("hit"));
      outEls.forEach((el) => el.classList.remove("hit"));
      numEls[num].classList.add("hit");
      for (const d of OUTSIDE) if (d.nums.includes(num)) outEls.get(d.key).classList.add("hit");
      // the dolly marks the winning number
      dolly.remove();
      dolly.classList.remove("old");
      if (num === 0) zeroEl.append(dolly);
      else {
        dolly.style.setProperty("--X", cOf(num) + 0.8);
        dolly.style.setProperty("--Y", rOf(num) + 0.22);
        layer.append(dolly);
      }
      if (!(turbo && shell.auto)) snd("roulette.dolly");
      recentEl.prepend(h(`<span class="${colorOf(num)}">${num}</span>`));
      while (recentEl.children.length > 12) recentEl.lastChild.remove();
      renderSlip();
      if (!snap) return;
      // split the settled payout across the chips that covered the number, in contract proportions
      const w = snap.map((s) => (s.nums.includes(num) ? Math.floor((s.share * 36) / s.pop) : 0));
      const W = w.reduce((a, b) => a + b, 0);
      if ((W > 0) !== (pay > 0n)) return; // the layout on screen does not explain this result: show only the number
      if (W > 0) {
        const amts = w.map((x) => (pay * BigInt(x)) / BigInt(W));
        amts[w.indexOf(Math.max(...w))] += pay - amts.reduce((a, b) => a + b, 0n);
        let shown = 0;
        snap.forEach((s, i) => {
          if (amts[i] > 0n && shown++ < 6) winPop(s, "+" + api.chips(amts[i]), turbo);
        });
      }
      for (const s of snap) {
        const el = spots.get(s.key)?.el;
        if (!el) continue;
        const cls = w[snap.indexOf(s)] > 0 ? "won" : "lost";
        el.classList.add(cls);
        later(() => el.classList.remove(cls), turbo ? 700 : 1500);
      }
    }

    // ------------------------------------------------------------ the game object (Shell contract)
    const game = {
      key: "roulette", auto: true, concurrent: false,
      maxMult() {
        const list = [...spots.values()];
        if (!list.length) return 36;
        return Math.max(...payMap(list, sharesOf(list))) / 10000 || 36;
      },
      params() {
        const list = [...spots.values()];
        if (!list.length) throw new Error("Place at least one marker on the table first.");
        const shares = sharesOf(list);
        if (list.length > MAX_SPOTS || shares.reduce((a, b) => a + b, 0) !== 10000 || list.some((sp, i) => !POPS.has(sp.pop) || shares[i] < 1)) {
          throw new Error("That marker layout is not valid. Clear the table and try again.");
        }
        lastSnap = list.map((sp, i) => ({ key: sp.key, nums: sp.nums, pop: sp.pop, share: shares[i], X: sp.X, Y: sp.Y, out: sp.out, zero: sp.zero }));
        return E(api, ["uint64[]", "uint16[]"], [list.map((sp) => sp.mask), shares]);
      },
      stakeOverride: () => null, // roulette always bets the stake box
      anticipate(n, turbo) {
        S.turbo = !!turbo;
        pending.add(n);
        if (lastSnap) snaps.set(n, lastSnap);
        lastSnap = null;
        const now = performance.now();
        if (S.mode === "orbit" || S.mode === "drop") updateQueue(); // already rolling: this bet queues behind it
        else if (S.mode === "rest" && shell?.auto && now < S.landAt + holdMs(turbo)) {
          S.relaunchAt = S.landAt + holdMs(turbo); // let the last result breathe during auto-play
          updateQueue();
        } else launch(now);
      },
      // never throws: the Shell chains reveals, so one rejection would stall every later bet
      async reveal(r, n, turbo) {
        S.turbo = !!turbo;
        const num = resultOf(r);
        const snap = snaps.get(n);
        snaps.delete(n);
        if (!live()) return void pending.delete(n); // you left the table: nothing to animate
        if (num == null) return game.abort(n); // no readable number: fade the ball, show nothing made up
        try {
          pending.add(n);
          await ensureOrbit(turbo);
          pending.delete(n);
          if (!live()) return;
          await dropTo(num, turbo, kindOf(r));
          if (!live()) return;
          land(num, r, snap, turbo);
          S.relaunchAt = pending.size ? performance.now() + holdMs(turbo) : null;
          if (!pending.size) root.classList.remove("is-spinning");
          updateQueue();
        } catch (e) {
          console.warn("roulette: reveal", e);
          game.abort(n);
        }
      },
      abort(n) {
        pending.delete(n);
        snaps.delete(n);
        if (!pending.size) {
          S.relaunchAt = null;
          if (S.mode === "orbit") S.mode = "fade";
          if (S.mode !== "drop") root.classList.remove("is-spinning");
        }
        updateQueue();
      },
    };

    shell = new Shell({
      ctl, board, api, game, label: "Spin 🎡",
      extra: `<div class="g-roulette rl-ctl">
        <div class="rl-slip">
          <div class="rl-slip-top"><span><b id="rlN">0</b>/${MAX_SPOTS} plays</span><span>Best case <b id="rlBest">–</b></span></div>
          <div class="rl-map" id="rlMap" aria-hidden="true">${range(0, 36).map(() => "<i></i>").join("")}</div>
          <div class="rl-slip-bot" id="rlCov"></div>
        </div>
        <div class="rl-tools"><button type="button" class="btn ghost sm" id="rlUndo">↶ Undo</button><button type="button" class="btn ghost sm" id="rlClear">✕ Clear</button></div>
        <div class="rl-pre" id="rlPre"><button type="button" data-p="voisins">Voisins</button><button type="button" data-p="tiers">Tiers</button><button type="button" data-p="orph">Orphelins</button><button type="button" data-p="zero">Jeu 0</button><button type="button" data-p="lucky">🎲 Lucky 5</button></div>
        <details class="rl-help"><summary>How to play</summary><p>Tap a number for straight up (36×). Tap the line between two numbers for a split (18×), a corner for four (9×), the outer edge of a column of three for a street (12×) or between two of them for a six line (6×). Dozens and columns send back 3×, red/black/odd/even/low/high 2×. Tap again to stack; right-click or long-press takes a marker off. Your Send Power is shared across your plays by marker count.</p></details>
      </div>`,
    });
    // a clicked button keeps focus and would take the next Space (undo again, re-roll Lucky 5)
    // instead of the Shell's spin: drop focus after pointer clicks (keyboard users keep it)
    const tapped = (fn) => (e) => {
      fn();
      if (e.detail) e.currentTarget.blur();
    };
    ctl.querySelector("#rlUndo").onclick = tapped(undoOne);
    ctl.querySelector("#rlClear").onclick = tapped(() => clearAll(false));
    ctl.querySelectorAll("#rlPre button").forEach((b) => (b.onclick = tapped(() => applyPreset(b.dataset.p))));
    restore();

    // ------------------------------------------------------------ frame loop
    function step(dt, now) {
      const rm = mq.matches, prev = S.ba;
      let u = 0;
      if (S.mode === "drop") {
        const P = S.plan;
        u = clamp((now - P.t0) / (P.T * 1000), 0, 1);
        S.wa = P.th(u);
        S.wv = P.wv(u);
        const phi = P.phi(u) + P.rock(u);
        S.ba = S.wa + phi;
        S.rho = P.rho(u);
        S.z = P.z(u);
        while (P.ev < P.events.length && P.events[P.ev].u <= u) {
          const e = P.events[P.ev++];
          // after a stall (tab back in view) skip the knocks that already happened off screen
          if (u - e.u > 0.06) continue;
          if (e.t === "diamond") {
            snd("roulette.diamond", pan());
            spawnSparks(5, ["#ffe2a0", "#ffb340"]);
          } else snd("roulette.hop", e.k, pan());
        }
        // clicks as the ball skips over the frets: they slow down with the ball, and stay
        // quiet while it is visibly in the air between hops
        if (u > P.uB) {
          const fq = Math.floor(phi / SEG);
          if (P.fq != null && fq !== P.fq && S.z < 0.02 && now - S.lastFret > (S.turbo ? 28 : 36)) {
            S.lastFret = now;
            snd("roulette.fret", clamp(Math.abs(P.dphi(u)) / 7, 0.12, 1), pan());
          }
          P.fq = fq;
        }
      } else {
        const spinning = S.mode === "orbit";
        const wT = spinning ? (rm ? 0.45 : 1.15) : rm ? 0.1 : 0.3;
        S.wv += (wT - S.wv) * Math.min(1, dt * 0.8);
        S.wa += S.wv * dt;
        if (S.mode === "orbit" || S.mode === "fade") {
          const p = clamp((now - S.launchAt) / S.launchMs, 0, 1);
          S.bv += ((rm ? -4 : -8.6) - S.bv) * Math.min(1, dt * (p < 1 ? 7 : 2));
          S.ba += S.bv * dt;
          S.rho = lerp(S.launchRho, TRACK, eOut(p)) + (rm ? 0 : 0.004 * Math.sin(now / 95));
          S.z = p < 1 && !rm ? Math.sin(Math.PI * p) * (S.launchRho < TRACK - 0.05 ? 0.07 : 0.035) : 0;
          if (S.mode === "fade") {
            S.alpha = Math.max(0, S.alpha - dt * 2.2);
            if (!S.alpha) S.mode = "idle";
          } else S.alpha = S.fromIdle ? Math.min(1, 0.15 + p * 1.5) : 1;
        } else if (S.mode === "rest") {
          S.ba = S.wa + S.restPhi;
          S.rho = POCKET_R;
          S.z = 0;
        }
        if ((S.mode === "rest" || S.mode === "idle" || S.mode === "fade") && S.relaunchAt != null && now >= S.relaunchAt && pending.size) launch(now);
      }
      S.vAbs = dt > 0 ? (S.ba - prev) / dt : 0;
      // the ball rolling past the front of the wheel
      const lq = Math.floor((S.ba - Math.PI / 2) / TAU);
      if (lq !== S.lapQ) {
        S.lapQ = lq;
        if (S.alpha > 0.5 && (S.mode === "orbit" || (S.mode === "drop" && u < S.plan.uB))) snd("roulette.lap",clamp(Math.abs(S.vAbs) / 8.6, 0.15, 1), pan());
      }
      if (S.mode === "drop" && u >= 1) finishDrop(now);
      S.flash = Math.max(0, S.flash - dt * 1.4);
      for (const p of S.sparks) {
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 520 * (G ? G.R / 300 : 1) * dt;
      }
      S.sparks = S.sparks.filter((p) => p.life > 0);
      S.waves = S.waves.filter((w) => now - w.t0 < w.dur);
      // chip amounts follow the stake box (the quick buttons set it without an input event)
      const sv = shell.stake.value;
      if (sv !== S.stakeSeen) {
        S.stakeSeen = sv;
        renderChips();
      }
    }

    function draw(now) {
      const g = s.g;
      g.clearRect(0, 0, s.w, s.h);
      if (!G || !SP.bg) return;
      const { R, cx, cy, tilt } = G, rm = mq.matches;
      g.drawImage(SP.bg.cv, SP.bg.x, SP.bg.y, SP.bg.w, SP.bg.h);
      // rim lights: they chase the ball while it rolls, flash lime on a win, breathe gold at rest
      const spinning = S.mode === "orbit" || S.mode === "drop";
      const winning = S.winKind > 0 && now - S.winAt < 2600 && S.mode === "rest";
      const gs = Math.max(8, R * 0.075);
      g.save();
      g.globalCompositeOperation = "lighter";
      const fall = S.mode === "drop" ? clamp((S.rho - FRET_TOP) / (TRACK - FRET_TOP), 0, 1) : 1;
      for (let j = 0; j < G.bulbs.length; j++) {
        const b = G.bulbs[j];
        let I, spr = GLOW.gold;
        if (spinning) {
          I = 0.12 + (rm ? 0.3 : Math.max(0, 1 - angDist(b.a, S.ba) / 0.9) * 0.9 * fall);
          spr = GLOW.lime;
        } else if (winning) {
          I = rm || (j + Math.floor(now / 70)) % 4 === 0 ? 1 : 0.22;
          spr = GLOW.lime;
        } else I = 0.16 + (rm ? 0 : 0.1 * Math.sin(now / 650 + j * 0.7));
        g.globalAlpha = clamp(I, 0, 1);
        g.drawImage(spr, b.x - gs / 2, b.y - gs / 2, gs, gs);
      }
      g.restore();
      // rotor
      g.save();
      g.translate(cx, cy);
      g.scale(1, tilt);
      g.rotate(S.wa);
      const Rr = ROTOR * R;
      g.drawImage(SP.rotor.cv, -Rr, -Rr, 2 * Rr, 2 * Rr);
      if (S.mode === "rest" && S.restIdx >= 0) {
        const a0 = S.restIdx * SEG, a1 = a0 + SEG, age = now - S.landAt;
        const pulse = age < 2600 && !rm ? 0.55 + 0.35 * Math.sin(age / 90) : 0.4;
        g.globalCompositeOperation = "lighter";
        g.fillStyle = `rgba(198,240,0,${(pulse * 0.6).toFixed(3)})`;
        wedge(g, POCKET_IN * R, ROTOR * R, a0, a1);
        g.fill();
        g.globalCompositeOperation = "source-over";
      }
      g.restore();
      g.drawImage(SP.over.cv, SP.over.x, SP.over.y, SP.over.w, SP.over.h);
      if (S.flash > 0) {
        g.save();
        g.translate(cx, cy);
        g.scale(1, tilt);
        g.globalCompositeOperation = "lighter";
        g.strokeStyle = S.winKind > 0 ? `rgba(198,240,0,${(S.flash * 0.9).toFixed(3)})` : `rgba(242,246,236,${(S.flash * 0.45).toFixed(3)})`;
        g.lineWidth = R * 0.025;
        g.beginPath();
        g.arc(0, 0, ROTOR * R, 0, TAU);
        g.stroke();
        g.restore();
      }
      // ball
      if (S.mode !== "idle" && S.alpha > 0) {
        const b = ballScreen();
        if (!rm && Math.abs(S.vAbs) > 2.2 && S.z < 0.02) {
          const len = clamp(Math.abs(S.vAbs) * 0.04, 0, 0.5), dir = S.vAbs < 0 ? 1 : -1;
          g.save();
          g.translate(cx, cy);
          g.scale(1, tilt);
          g.lineCap = "round";
          for (let i = 0; i < 5; i++) {
            const a0 = S.ba + (dir * len * i) / 5, a1 = S.ba + (dir * len * (i + 1)) / 5;
            g.strokeStyle = `rgba(225,240,255,${(0.3 * (1 - i / 5) * S.alpha).toFixed(3)})`;
            g.lineWidth = b.br * 1.5 * (1 - i / 6);
            g.beginPath();
            g.arc(0, 0, S.rho * R, Math.min(a0, a1), Math.max(a0, a1));
            g.stroke();
          }
          g.restore();
        }
        g.save();
        g.globalAlpha = S.alpha;
        g.fillStyle = `rgba(0,0,0,${clamp(0.5 - S.z * 3, 0.15, 0.5).toFixed(3)})`;
        const sr = b.br * (1.05 + S.z * 2);
        g.beginPath();
        g.ellipse(b.x + b.br * 0.3, b.y + b.br * 0.5, sr, sr * tilt, 0, 0, TAU);
        g.fill();
        if (spinning) {
          g.globalCompositeOperation = "lighter";
          g.globalAlpha = S.alpha * 0.35;
          g.drawImage(GLOW.white, b.x - b.br * 3, b.yz - b.br * 3, b.br * 6, b.br * 6);
          g.globalCompositeOperation = "source-over";
          g.globalAlpha = S.alpha;
        }
        const gr = g.createRadialGradient(b.x - b.br * 0.35, b.yz - b.br * 0.4, b.br * 0.08, b.x, b.yz, b.br);
        gr.addColorStop(0, "#ffffff");
        gr.addColorStop(0.5, "#e6ecef");
        gr.addColorStop(1, "#7f888f");
        g.fillStyle = gr;
        g.beginPath();
        g.arc(b.x, b.yz, b.br, 0, TAU);
        g.fill();
        g.restore();
      }
      // landing shockwave and sparks
      if (S.waves.length || S.sparks.length) {
        g.save();
        g.globalCompositeOperation = "lighter";
        for (const w of S.waves) {
          const p = (now - w.t0) / w.dur, r = w.max * eOut(p);
          g.strokeStyle = `rgba(${w.c},${(1 - p).toFixed(3)})`;
          g.lineWidth = R * 0.02 * (1 - p) + 1;
          g.beginPath();
          g.ellipse(w.x, w.y, r, r * tilt, 0, 0, TAU);
          g.stroke();
        }
        for (const p of S.sparks) {
          g.globalAlpha = clamp(p.life * 2.2, 0, 1);
          g.fillStyle = p.c;
          g.beginPath();
          g.arc(p.x, p.y, Math.max(1, R * 0.008), 0, TAU);
          g.fill();
        }
        g.restore();
      }
      // centre: spinner while the ball rolls, the result once it lands
      if (spinning) {
        g.save();
        g.translate(cx, cy);
        g.scale(1, tilt);
        g.strokeStyle = "rgba(198,240,0,.85)";
        g.lineWidth = Math.max(2, R * 0.014);
        g.lineCap = "round";
        const a = rm ? 0 : now / 260, rr = 0.135 * R;
        g.beginPath();
        g.arc(0, 0, rr, a, a + 1.6);
        g.stroke();
        g.beginPath();
        g.arc(0, 0, rr, a + Math.PI, a + Math.PI + 1.6);
        g.stroke();
        g.restore();
      } else if (S.mode === "rest" && S.lastNum != null) {
        const num = S.lastNum, col = BADGE[colorOf(num)];
        const p = clamp((now - S.landAt) / 420, 0, 1), sc = rm ? 1 : ease.back(p);
        const bR = 0.15 * R;
        g.save();
        g.translate(cx, cy - bR * 0.3);
        g.scale(sc, sc);
        g.fillStyle = "rgba(0,0,0,.45)";
        g.beginPath();
        g.ellipse(0, bR * 1.05, bR * 0.95, bR * 0.28, 0, 0, TAU);
        g.fill();
        const gr = g.createRadialGradient(-bR * 0.3, -bR * 0.35, bR * 0.1, 0, 0, bR);
        gr.addColorStop(0, col[0]);
        gr.addColorStop(0.55, col[1]);
        gr.addColorStop(1, col[2]);
        g.fillStyle = gr;
        g.beginPath();
        g.arc(0, 0, bR, 0, TAU);
        g.fill();
        g.lineWidth = Math.max(1.5, bR * 0.12);
        g.strokeStyle = S.winKind > 0 ? "#c6f000" : "#e0a845";
        g.stroke();
        g.fillStyle = "#fff";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.font = `${Math.round(bR * 1.1)}px 'Luckiest Guy', Rubik, sans-serif`;
        g.shadowColor = "rgba(0,0,0,.6)";
        g.shadowOffsetY = Math.max(1, bR * 0.06);
        g.fillText(String(num), 0, bR * 0.08);
        g.restore();
      }
    }

    // stops when the board leaves the page OR the game is disposed (the lobby only hides the
    // stage, so wheelHost.isConnected alone would keep this loop running there forever)
    loop({ get isConnected() { return live() && wheelHost.isConnected; } }, (dt, now) => {
      step(dt, now);
      draw(now);
    });

    // tidy up with the Shell (app.js calls shell.dispose() when you leave the game)
    const baseDispose = shell.dispose.bind(shell);
    shell.dispose = () => {
      if (cleaned) return;
      cleaned = true;
      baseDispose();
      timers.forEach(clearTimeout);
      timers.clear();
      s.dispose();
      tableRO.disconnect();
      // a ball still dropping would never land now (no frames, no timer): settle its promise so
      // the Shell's reveal chain finishes and the result is still recorded
      const P = S.plan;
      S.plan = null;
      S.mode = "idle";
      pending.clear();
      snaps.clear();
      S.sparks.length = 0;
      S.waves.length = 0;
      P?.resolve?.();
    };
    return shell;
  },
};

export default roulette;
