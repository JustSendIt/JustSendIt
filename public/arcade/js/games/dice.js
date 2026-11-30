// SendArcade game: dice. Mounted by app.js through the Shell (see ../shell.js).
//
// The contract rolls 0..9999 and pays when roll < chance ("under") or
// roll >= 10000 - chance ("over"). Everything the reveal shows comes from the
// settled result: the DiceRolled event's roll and won flag (if the event were
// ever missing: the contract's own formulas, uint256(rand) % 10000 and
// payout > 0), judged against the odds that bet was actually placed with.
// While a bet waits for its drand round the dice tumble and the number reels
// spin; nothing that looks like a result is shown until the result exists.
import { Shell, surface, sleep, ev, h, E, loop, ease } from "./util.js";
import { play, register } from "../sfx.js";

// ------------------------------------------------------------------ sounds
// Each one is tied to something on screen (see where it is played).
register("dice.toss", () => [ // a die pops up off the bar and starts tumbling
  { v: "whoosh", f0: 320, f1: 2600, d: 0.26, g: 0.04 },
  { v: "rattle", at: 0.03, count: 5, gap: 0.045, f: 1000, g: 0.045, slow: 0.1 },
]);
register("dice.beat", () => [ // the win zone pulses while dice wait for drand
  { v: "thump", f0: 92, f1: 52, g: 0.055, d: 0.13, wet: 0.1 },
  { v: "thump", at: 0.17, f0: 80, f1: 48, g: 0.035, d: 0.12, wet: 0.1 },
]);
register("dice.flight", (sec) => [ // the die shoots up, then drops onto its roll
  { v: "whoosh", f0: 520, f1: 3400, d: Math.max(0.06, sec * 0.35), g: 0.03 },
  { v: "whoosh", at: sec * 0.35, f0: 3000, f1: 380, d: Math.max(0.08, sec * 0.65), g: 0.045 },
]);
register("dice.lock", (i) => [ // a digit reel locks on the settled roll
  { v: "tick", f: 1300 + i * 380, g: 0.05 },
  { v: "pop", f0: 480 + i * 140, f1: 1000 + i * 260, g: 0.03, d: 0.06, wet: 0.1 },
]);
register("dice.land", (won) => (won // the die slams into the bar
  ? [{ v: "thump", f0: 250, f1: 110, g: 0.13, d: 0.2 }, { v: "tick", f: 3400, g: 0.05 }, { v: "bell", n: 96, at: 0.01, g: 0.03, d: 0.3, ratio: 2, index: 0.6 }]
  : [{ v: "thump", f0: 190, f1: 70, g: 0.13, d: 0.24 }, { v: "rattle", at: 0.02, count: 3, gap: 0.03, f: 500, g: 0.025 }]));
register("dice.bounce", () => [{ v: "thump", f0: 320, f1: 170, g: 0.045, d: 0.08, wet: 0.1 }, { v: "tick", f: 2200, g: 0.02 }]);
register("dice.pop", () => [{ v: "pop", f0: 700, f1: 1500, g: 0.035, d: 0.07 }]); // die turns into the result pin
register("dice.slide", (v) => [{ v: "tick", f: 600 + v * 18, g: 0.03, wet: 0 }], 35); // threshold moves
register("dice.swap", () => [ // win zone slides to the other end
  { v: "whoosh", f0: 700, f1: 2600, d: 0.22, g: 0.035 },
  { v: "pluck", n: 79, at: 0.05, g: 0.05, d: 0.2 },
  { v: "pluck", n: 84, at: 0.11, g: 0.045, d: 0.22 },
]);

// ------------------------------------------------------------------ helpers
const RM = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const calm = () => !!(RM && RM.matches);
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const C = { lime: [198, 240, 0], red: [255, 93, 93], gold: [255, 179, 64], dia: [159, 224, 255], mag: [255, 59, 167], vio: [164, 92, 255], cyan: [69, 229, 255], text: [242, 246, 236], ash: [150, 144, 134] };
const SLOT = [C.lime, C.cyan, C.mag]; // one neon per bet in flight
const DISP = `"Luckiest Guy", Impact, system-ui, sans-serif`;
const BODY = `Rubik, system-ui, -apple-system, "Segoe UI", sans-serif`;
// SettleFacet takes rake = stake * rakeBps / 10000 (rakeBps 100 in config/games.json),
// then DiceFacet pays netStake * 10000 / chance on a win.
const RAKE_BPS = 100n;
const MIN_C = 100, MAX_C = 9800, STEP = 10, NET = 1 - Number(RAKE_BPS) / 10000;
const PRESETS = [[6600, "1.5×"], [4950, "2×"], [3300, "3×"], [1980, "5×"], [990, "10×"], [100, "99×"]];
const bp2 = (v) => `${Math.floor(v / 100)}.${String(v % 100).padStart(2, "0")}`; // 4950 -> "49.50", roll 7 -> "0.07"
const targetTxt = (c, o) => (o ? `≥ ${bp2(10000 - c)}` : `< ${bp2(c)}`);
const multOf = (c) => (10000 / c) * NET;
const fmtMult = (m) => (m >= 10 ? m.toFixed(2) : m.toFixed(4));
const digitsOf = (r) => [Math.floor(r / 1000), Math.floor(r / 100) % 10, Math.floor(r / 10) % 10, r % 10];

function pill(g, x0, x1, y, hh, rl, rr) {
  const w = Math.max(0, x1 - x0);
  rl = Math.max(0, Math.min(rl, w / 2, hh / 2));
  rr = Math.max(0, Math.min(rr, w / 2, hh / 2));
  g.beginPath();
  g.moveTo(x0 + rl, y);
  g.arcTo(x1, y, x1, y + hh, rr);
  g.arcTo(x1, y + hh, x0, y + hh, rr);
  g.arcTo(x0, y + hh, x0, y, rl);
  g.arcTo(x0, y, x1, y, rl);
  g.closePath();
}

// ---- a real 3D die: quaternion orientation, orthographic faces drawn as affine-mapped squares
const qnorm = (q) => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; for (let i = 0; i < 4; i++) q[i] /= l; return q; };
const qmul = (a, b) => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
const qaxis = (x, y, z, ang) => { const s = Math.sin(ang / 2); return [Math.cos(ang / 2), x * s, y * s, z * s]; };
const qrand = () => {
  const u = Math.random(), a = Math.sqrt(1 - u), b = Math.sqrt(u), t1 = Math.random() * TAU, t2 = Math.random() * TAU;
  return [a * Math.sin(t1), a * Math.cos(t1), b * Math.sin(t2), b * Math.cos(t2)];
};
const REST = qmul(qaxis(1, 0, 0, -0.45), qaxis(0, 1, 0, 0.62)); // a calm pose showing three faces
const omega = (mag) => {
  const t = Math.random() * TAU, p = Math.acos(2 * Math.random() - 1);
  return [Math.sin(p) * Math.cos(t) * mag, Math.sin(p) * Math.sin(t) * mag, Math.cos(p) * mag];
};
function spinQ(q, w, dt) {
  const [a, b, c, d] = q, k = 0.5 * dt, [x, y, z] = w;
  q[0] = a - k * (x * b + y * c + z * d);
  q[1] = b + k * (a * x + y * d - z * c);
  q[2] = c + k * (a * y + z * b - x * d);
  q[3] = d + k * (a * z + x * c - y * b);
  qnorm(q);
}
const FACES = [[0, 1, 1], [0, -1, 6], [1, 1, 2], [1, -1, 5], [2, 1, 3], [2, -1, 4]];
const P = 0.5;
const PIPS = [null, [[0, 0]], [[-P, -P], [P, P]], [[-P, -P], [0, 0], [P, P]], [[-P, -P], [P, -P], [-P, P], [P, P]],
  [[-P, -P], [P, -P], [0, 0], [-P, P], [P, P]], [[-P, -P], [P, -P], [-P, 0], [P, 0], [-P, P], [P, P]]];
const LIGHT = (() => { const v = [-0.45, -0.7, 0.56], l = Math.hypot(...v); return v.map((x) => x / l); })();

function drawDie(g, x, y, size, q, col, alpha, sx, sy, glow) {
  const [w, a, b, c] = q;
  const m = [
    1 - 2 * (b * b + c * c), 2 * (a * b - w * c), 2 * (a * c + w * b),
    2 * (a * b + w * c), 1 - 2 * (a * a + c * c), 2 * (b * c - w * a),
    2 * (a * c - w * b), 2 * (b * c + w * a), 1 - 2 * (a * a + b * b),
  ];
  const hs = size / 2;
  g.save();
  g.translate(x, y);
  g.globalAlpha = alpha;
  if (glow > 0) {
    const R = size * 1.3, gr = g.createRadialGradient(0, 0, size * 0.2, 0, 0, R);
    gr.addColorStop(0, rgba(col, 0.3 * glow));
    gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, R, 0, TAU);
    g.fill();
  }
  g.scale(sx, sy);
  for (const [ax, sg, val] of FACES) {
    const nx = m[ax] * sg, ny = m[3 + ax] * sg, nz = m[6 + ax] * sg;
    if (nz <= 0.02) continue; // faces turned away from the viewer
    const j = (ax + 1) % 3, k = (ax + 2) % 3;
    const sh = 0.28 + 0.72 * Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
    g.save();
    g.transform(m[j] * hs, m[3 + j] * hs, m[k] * hs, m[3 + k] * hs, nx * hs, ny * hs);
    g.fillStyle = `rgb(${(col[0] * sh) | 0},${(col[1] * sh) | 0},${(col[2] * sh) | 0})`; // neon rim
    pill(g, -1, 1, -1, 2, 0.12, 0.12);
    g.fill();
    const t = 0.1 + 0.2 * sh; // smoked-glass face
    g.fillStyle = `rgb(${(12 + (col[0] - 12) * t) | 0},${(14 + (col[1] - 14) * t) | 0},${(9 + (col[2] - 9) * t) | 0})`;
    pill(g, -0.82, 0.82, -0.82, 1.64, 0.3, 0.3);
    g.fill();
    g.fillStyle = `rgba(242,246,236,${0.5 + 0.5 * sh})`;
    g.beginPath();
    for (const [px, py] of PIPS[val]) {
      g.moveTo(px + 0.19, py);
      g.arc(px, py, 0.19, 0, TAU);
    }
    g.fill();
    g.restore();
  }
  g.restore();
}

// =================================================================== DICE
const dice = {
  key: "dice", icon: "🎲", tag: "1%–98%", blurb: "Pick your odds. Roll under or over.", rtp: "RTP 99%",
  mount({ ctl, board, api }) {
    let chance = 4950, over = false;
    // set by dispose(): going back to the lobby only hides the stage, so the board stays connected
    let disposed = false;

    const root = h(`<div class="g-dice">
        <div class="g-dice-scene"></div>
        <div class="g-dice-streak" hidden></div>
        <div class="g-dice-hud">
          <label class="g-dice-tile g-dice-t-mult"><span class="g-dice-k">Multiplier</span><span class="g-dice-v"><input class="g-dice-in" data-k="mult" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="Payout multiplier"><i>×</i></span></label>
          <button type="button" class="g-dice-tile g-dice-t-dir" aria-label="Swap roll under and roll over"><span class="g-dice-k"><span class="g-dice-dirk">Roll under</span><i class="g-dice-swap" aria-hidden="true">⇄</i></span><span class="g-dice-v g-dice-tgt"></span></button>
          <label class="g-dice-tile g-dice-t-ch"><span class="g-dice-k">Win chance</span><span class="g-dice-v"><input class="g-dice-in" data-k="chance" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="Win chance in percent"><i>%</i></span></label>
          <div class="g-dice-tile g-dice-t-pr"><span class="g-dice-k">Profit on win</span><span class="g-dice-v g-dice-profit">–</span></div>
        </div>
        <span class="g-dice-sr" aria-live="polite"></span>
      </div>`);
    board.append(root);

    const game = {
      key: "dice", auto: true, concurrent: false,
      maxMult: () => 10000 / chance,
      params: () => E(api, ["uint256", "bool"], [chance, over]),
      stakeOverride: () => null, // dice always bets the Shell's stake box
      anticipate: (n, turbo) => anticipate(n, turbo),
      reveal: (r, n, turbo) => reveal(r, n, turbo),
      abort: (n) => abort(n),
    };
    const shell = new Shell({
      ctl, board, api, game, label: "Roll 🎲",
      extra: `<div class="g-dice-ctl">
          <label class="g-dice-chl"><span class="g-dice-row"><span>Win chance</span><b id="chv"></b></span>
            <input id="chance" type="range" min="${MIN_C}" max="${MAX_C}" value="4950" step="${STEP}"></label>
          <div class="seg g-dice-pre" id="gdPre">${PRESETS.map(([c, t]) => `<button type="button" data-c="${c}">${t}</button>`).join("")}</div>
          <div class="seg" id="dir"><button type="button" data-v="0" class="on">Roll under</button><button type="button" data-v="1">Roll over</button></div>
          <div class="g-dice-pays"><span class="mult" id="pays"></span><span id="gdWinIf"></span></div>
        </div>`,
    });

    // ------------------------------------------------------------ state
    const S = {
      dice: [], parts: [], rings: [], waves: [], hist: [],
      zone: { lo: 0, hi: 0.495, mix: 0 }, zt: null,
      snap: null, snapUntil: 0, holdUntil: 0, finalMin: 0,
      final: null, lock: null, marker: null, flash: null,
      sv: [0, 0, 0, 0], mode: "idle", modeT: 0, fk: "", slotW: 0, dotW: 0,
      streak: 0, heat: 0, emb: 0, shake: 0,
      air: 0, waitT: 0, nextBeat: 0, beatT: -1e9,
      drag: false, hover: null, hov: 0, hint: true, lastChange: 0, pk: "",
    };

    // ------------------------------------------------------------ controls <-> state
    const $c = (q) => ctl.querySelector(q), $r = (q) => root.querySelector(q);
    const slider = $c("#chance"), chv = $c("#chv"), pays = $c("#pays"), winIf = $c("#gdWinIf"), stakeIn = $c("#stake");
    const preBtns = [...ctl.querySelectorAll("#gdPre button")], dirBtns = [...ctl.querySelectorAll("#dir button")];
    const inMult = $r('[data-k="mult"]'), inCh = $r('[data-k="chance"]'), dirTile = $r(".g-dice-t-dir");
    const dirK = $r(".g-dice-dirk"), tgtEl = $r(".g-dice-tgt"), profitEl = $r(".g-dice-profit"), profitTile = $r(".g-dice-t-pr");
    const badge = $r(".g-dice-streak"), sr = $r(".g-dice-sr");
    // sounds only while this board is on screen (a reveal can still finish after you leave the game)
    const sfx = (name, ...a) => { if (!disposed && root.isConnected) play(name, ...a); };

    // profit on a win for the stake in the box: the contract's own integer maths, formatted by the app
    function profitText() {
      let wei;
      try { wei = api.chipsToWei(stakeIn.value); } catch { return "–"; }
      if (typeof wei !== "bigint" || wei <= 0n) return "–";
      const net = wei - (wei * RAKE_BPS) / 10000n;
      const p = (net * 10000n) / BigInt(chance) - wei;
      return (p < 0n ? "−" : "+") + api.chips(p < 0n ? -p : p);
    }

    const fit = (inp) => (inp.style.width = Math.max(2, String(inp.value).length - 0.4) + "ch"); // unit hugs the value
    function sync(force) {
      const m = multOf(chance);
      if (slider.value !== String(chance)) slider.value = String(chance);
      slider.style.setProperty("--p", (((chance - MIN_C) / (MAX_C - MIN_C)) * 100).toFixed(2) + "%");
      chv.textContent = (chance / 100).toFixed(2) + "%";
      pays.textContent = `Pays ${fmtMult(m)}×`;
      winIf.textContent = `win if roll ${targetTxt(chance, over)}`;
      if (force || document.activeElement !== inMult) inMult.value = fmtMult(m);
      if (force || document.activeElement !== inCh) inCh.value = (chance / 100).toFixed(2);
      fit(inMult);
      fit(inCh);
      dirK.textContent = over ? "Roll over" : "Roll under";
      tgtEl.textContent = targetTxt(chance, over);
      for (const b of preBtns) b.classList.toggle("on", Number(b.dataset.c) === chance);
      for (const b of dirBtns) b.classList.toggle("on", (b.dataset.v === "1") === over);
      S.lastChange = performance.now();
    }
    function setChance(c) {
      const v = clamp(Math.round(c / STEP) * STEP, MIN_C, MAX_C);
      if (!Number.isFinite(v) || v === chance) return false;
      chance = v;
      sync();
      return true;
    }
    function setOver(o) {
      if (o === over) return sfx("select");
      over = o;
      sync();
      sfx("dice.swap");
    }
    slider.addEventListener("input", () => { if (setChance(Number(slider.value))) sfx("dice.slide", chance / 100); });
    slider.addEventListener("pointerup", () => slider.blur()); // keep Space = roll after a mouse drag
    for (const b of preBtns) b.addEventListener("click", (e) => { setChance(Number(b.dataset.c)); sfx("select"); if (e.detail) b.blur(); });
    for (const b of dirBtns) b.addEventListener("click", (e) => { setOver(b.dataset.v === "1"); if (e.detail) b.blur(); });
    dirTile.addEventListener("click", (e) => { setOver(!over); if (e.detail) dirTile.blur(); });
    for (const inp of [inMult, inCh]) {
      inp.addEventListener("focus", () => inp.select());
      inp.addEventListener("input", () => fit(inp));
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } });
      inp.addEventListener("change", () => {
        const v = parseFloat(String(inp.value).replace(",", "."));
        if (Number.isFinite(v) && v > 0 && setChance(inp.dataset.k === "mult" ? (10000 * NET) / v : v * 100)) sfx("dice.slide", chance / 100);
        sync(true);
      });
    }
    sync(true);

    // ------------------------------------------------------------ scene + layout
    const scene = $r(".g-dice-scene");
    let L = null, force = true;
    const s = surface(scene, () => { L = null; force = true; });
    const cv = s.cv, g = s.g;
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", "Result bar. Drag along it to set your win chance.");
    document.fonts?.ready.then(() => { force = true; }).catch(() => {}); // re-measure once the display font is in

    function layout() {
      const w = s.w, H = s.h, top = H < 240 ? 38 : 44; // the Shell's history strip sits above
      const A = Math.max(60, H - top - 4);
      const bx = clamp(w * 0.06, 20, 120), bw = Math.max(60, w - bx * 2);
      const barH = clamp(A * 0.065, 10, 40), lf = clamp(barH * 0.55, 11, 18), gapB = clamp(barH * 0.35, 4, 10);
      // the bar block (bar, ticks, threshold tag) never drops below the scene, even on a short landscape phone
      const barY = Math.min(top + A * 0.75, H - (barH / 2 + gapB + lf * 1.9 + 3));
      const barTop = barY - barH / 2, barBot = barY + barH / 2;
      let ds = clamp(Math.min(A * 0.11, w * 0.08), 18, 110), fs = clamp(Math.min(w * 0.17, A * 0.3), 22, 300);
      let numY = 0, capY = 0, cfs = 11, cap = true, tight = false;
      const room = () => { // free height between the number (and caption) and the bar, for the dice
        numY = top + Math.max(fs * 0.52, tight ? 0 : A * 0.25);
        cfs = clamp(fs * 0.14, 11, 22);
        capY = numY + fs * 0.6;
        return barTop - (cap ? capY + cfs * 0.7 : numY + fs * 0.52);
      };
      while (room() < ds * 1.25 && fs > 24) fs = Math.max(24, fs * 0.9); // shrink the number,
      if (room() < ds * 1.25) tight = true; //                                 hug it to the top,
      if (room() < ds * 1.25) cap = false; //                                  drop the caption,
      const free = room();
      if (free < ds * 1.25) ds = Math.max(12, free / 1.25); //                 then shrink the dice
      const midTop = barTop - free, hy = barBot + gapB;
      return { w, H, top, bx, bw, barH, barY, barTop, barBot, fs, numY, capY, cfs, cap, ds, hy, lf, labY: hy + lf * 1.15, hoverY: (midTop + barTop) / 2 + ds * 0.05, rest: barTop - ds * 0.72, pinMax: Math.max(11, (free - 9) / 1.35) };
    }
    const lay = () => L || (L = layout());
    const xOf = (roll) => lay().bx + ((roll + 0.5) / 10000) * lay().bw; // centre of the roll's own slice

    // ------------------------------------------------------------ dragging the threshold on the bar
    const pt = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const onBar = (x, y) => { const l = lay(); return x >= l.bx - 18 && x <= l.bx + l.bw + 18 && y >= l.barY - Math.max(l.barH * 1.3, 24) && y <= l.labY + l.lf; };
    function dragTo(x) {
      const l = lay(), f = clamp((x - l.bx) / l.bw, 0, 1);
      if (setChance(over ? (1 - f) * 10000 : f * 10000)) sfx("dice.slide", chance / 100);
    }
    cv.addEventListener("pointerdown", (e) => {
      const [x, y] = pt(e);
      if (e.button > 0 || !onBar(x, y)) return;
      S.drag = true;
      S.hint = false;
      try { cv.setPointerCapture(e.pointerId); } catch {}
      dragTo(x);
      e.preventDefault();
    });
    cv.addEventListener("pointermove", (e) => {
      const [x, y] = pt(e);
      if (S.drag) dragTo(x);
      S.hover = onBar(x, y) ? x : null;
      cv.style.cursor = S.drag || S.hover != null ? "ew-resize" : "";
    });
    const endDrag = () => { S.drag = false; };
    cv.addEventListener("pointerup", endDrag);
    cv.addEventListener("pointercancel", endDrag);
    cv.addEventListener("lostpointercapture", endDrag);
    cv.addEventListener("pointerleave", () => { if (!S.drag) { S.hover = null; cv.style.cursor = ""; } });

    // ------------------------------------------------------------ the bet lifecycle
    function makeDie(n, snap) {
      const l = lay(), still = calm();
      return {
        n, snap, col: SLOT[n % SLOT.length], state: "air", t0: performance.now(),
        x: l.w / 2 + (Math.random() - 0.5) * l.ds, y: still ? l.hoverY : l.barTop - l.ds * 0.4,
        vx: (Math.random() - 0.5) * l.ds * 6, vy: still ? 0 : -l.ds * 16,
        q: still ? REST.slice() : qrand(), w: still ? [0, 0, 0] : omega(8 + Math.random() * 4),
        a: 1, sc: 1, sx: 1, sy: 1,
      };
    }

    function anticipate(n, turbo) {
      // the bet's own odds travel with its die, so its reveal is judged on them
      S.dice.push(makeDie(n, { chance, over }));
      S.hint = false;
      if (!shell.auto) S.holdUntil = Math.min(S.holdUntil, performance.now());
      if (!(turbo && shell.auto)) sfx("dice.toss");
    }

    function abort(n) {
      const d = S.dice.find((x) => x.n === n && x.state === "air");
      if (d) { d.state = "poof"; d.t0 = performance.now(); d.vy = calm() ? 0 : -lay().ds * 4; }
    }

    async function reveal(r, n, turbo) {
      const k = turbo ? 1 / 3 : 1, still = calm(), quiet = turbo && !!shell.auto;
      const e = Array.isArray(r.details) ? ev(r, "DiceRolled") : null;
      let roll = null;
      if (e && e.roll != null) roll = Number(e.roll);
      else if (r.rand) { try { roll = Number(BigInt(r.rand) % 10000n); } catch { roll = null; } }
      if (!(Number.isInteger(roll) && roll >= 0 && roll < 10000)) roll = null;
      const won = e && e.won != null ? e.won === true || String(e.won) === "true" : BigInt(r.payout ?? 0) > 0n;

      let d = S.dice.find((x) => x.n === n && x.state === "air");
      if (!d) S.dice.push((d = makeDie(n, { chance, over })));
      const snap = d.snap, now = performance.now();
      S.snap = snap;
      S.snapUntil = Infinity;
      S.holdUntil = Infinity;
      if (roll == null) { // nothing to place on the bar: show the settled win / loss only
        d.state = "poof";
        d.t0 = now;
        if (still) d.vy = 0;
        S.final = { roll: null, won, snap, t: now };
        S.flash = { won, t: now };
        S.finalMin = now + 500 * k;
        S.lock = null;
        S.streak = won ? S.streak + 1 : 0;
        streakBadge(still);
        sr.textContent = won ? "Win." : "No win.";
      } else {
        const F = (still ? 240 : 640) * k;
        Object.assign(d, { state: "fly", t0: now, F, k, fx: d.x, fy: d.y, roll, won, quiet });
        if (!still) d.w = omega(15 + Math.random() * 6);
        const at = still ? [1, 1, 1, 1] : [0.3, 0.55, 0.8, 1];
        S.lock = { dg: digitsOf(roll), ends: at.map((f) => now + f * F), L: still ? 0 : 0.26 * F, from: [0, 0, 0, 0], to: [0, 0, 0, 0], go: [0, 0, 0, 0], done: [0, 0, 0, 0], at: [0, 0, 0, 0], quiet: quiet || still };
        if (!still && !quiet) sfx("dice.flight", F / 1000);
        await sleep(F);
        land(d, roll, won, snap, k, quiet);
      }
      await sleep((still ? 120 : 230) * k);
      // keep the result up for a beat (unless a fresh manual roll already cut it short)
      if (S.holdUntil === Infinity) S.holdUntil = performance.now() + (shell.auto ? (turbo ? 280 : 650) : 900);
      S.snapUntil = S.holdUntil + 300;
    }

    function land(d, roll, won, snap, k, quiet) {
      const now = performance.now(), still = calm();
      Object.assign(d, { state: still ? "gone" : "bounce", t0: now, k, x: xOf(roll), bounced: false, popped: false });
      // landed dice leave by themselves, but only while frames run: keep a backgrounded auto run bounded
      let extra = S.dice.length - 8;
      if (extra > 0) S.dice = S.dice.filter((x) => x.state === "air" || x === d || --extra < 0);
      S.lock = null;
      S.final = { roll, won, snap, t: now };
      S.finalMin = now + 500 * k; // the settled number always shows, even if a new roll starts right away
      S.flash = { won, t: now };
      S.marker = { roll, won, snap, t: now, tb: now + (still ? 0 : 560 * k) };
      S.hist.unshift({ roll, won });
      if (S.hist.length > 40) S.hist.length = 40;
      S.streak = won ? S.streak + 1 : 0;
      sfx("dice.land", won);
      if (!still) {
        S.shake = Math.min(12, (won ? 6 : 3.5) * (1 + S.heat * 0.6));
        impactFx(xOf(roll), won);
        if (won) profitTile.animate([{ boxShadow: "0 0 0 2px rgba(198,240,0,.9), 0 0 28px rgba(198,240,0,.55)" }, { boxShadow: "0 0 0 0 rgba(198,240,0,0)" }], { duration: 700, easing: "ease-out" });
      }
      streakBadge(still);
      if (won && !quiet && (S.streak === 3 || S.streak === 5 || (S.streak >= 10 && S.streak % 5 === 0))) sfx("streak");
      sr.textContent = `Rolled ${bp2(roll)}: ${won ? "win" : "no win"} (needed ${targetTxt(snap.chance, snap.over)}).`;
    }

    function streakBadge(still) {
      const n = S.streak;
      badge.hidden = n < 2;
      if (n < 2) return;
      badge.innerHTML = `🔥 <b>${n}</b> in a row`;
      badge.classList.toggle("g-dice-hot", n >= 3);
      if (!still) badge.animate([{ transform: "scale(1.4)" }, { transform: "scale(1)" }], { duration: 340, easing: "cubic-bezier(.2,2.2,.4,1)" });
    }

    // ------------------------------------------------------------ particles (capped)
    const capParts = () => { if (S.parts.length > 180) S.parts.splice(0, S.parts.length - 180); };
    function impactFx(x, won) {
      const l = lay(), pw = l.ds / 50, now = performance.now();
      S.rings.push({ x, y: l.barY, t: now, dur: 460, r: l.ds * (won ? 2.4 : 1.5), c: won ? C.lime : C.red });
      S.waves.push({ x, t: now, dur: won ? 650 : 420, c: won ? C.lime : C.red });
      if (S.rings.length > 6) S.rings.shift();
      if (S.waves.length > 6) S.waves.shift();
      const n = won ? 26 + Math.round(12 * S.heat) : 10;
      for (let i = 0; i < n; i++) {
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * (won ? 2.4 : 2.9);
        const v = (won ? 260 + Math.random() * 440 : 110 + Math.random() * 190) * pw;
        const life = (won ? 0.45 : 0.5) + Math.random() * 0.45;
        S.parts.push({
          kind: won ? "spark" : "dust", x, y: l.barTop, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v,
          grav: (won ? 900 : 380) * pw, drag: 0.985, life, max: life,
          c: won ? [C.lime, C.gold, C.text, C.dia][i % 4] : i % 2 ? C.red : C.ash,
          w: (won ? 1.5 + Math.random() * 1.8 : 2 + Math.random() * 3) * Math.max(1, pw),
        });
      }
      capParts();
    }
    function popFx(d) {
      const l = lay(), pw = l.ds / 50;
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * TAU, v = (120 + Math.random() * 120) * pw, life = 0.35 + Math.random() * 0.2;
        S.parts.push({ kind: "spark", x: d.x, y: d.y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, grav: 0, drag: 0.94, life, max: life, c: d.won ? C.lime : C.red, w: 1.4 * Math.max(1, pw) });
      }
      capParts();
    }

    // ------------------------------------------------------------ simulation
    const SPD = [6.5, 10, 14, 19]; // reel speeds, digits per second
    function step(dt, now) {
      const l = lay(), still = calm();
      // the zone shows the odds of the bet being revealed, otherwise the current setting
      const t = S.snap && now < S.snapUntil && !S.drag ? S.snap : { chance, over };
      S.zt = { lo: t.over ? 1 - t.chance / 10000 : 0, hi: t.over ? 1 : t.chance / 10000, mix: t.over ? 1 : 0, c: t.chance, o: t.over };
      const kz = S.drag || still ? 1 : 1 - Math.exp(-dt * 16);
      for (const f of ["lo", "hi", "mix"]) S.zone[f] += (S.zt[f] - S.zone[f]) * kz;
      S.hov += ((S.drag ? 1 : S.hover != null ? 0.6 : 0) - S.hov) * (1 - Math.exp(-dt * 14));
      S.heat += ((S.streak >= 3 ? Math.min(1, (S.streak - 2) / 6) : 0) - S.heat) * (1 - Math.exp(-dt * 3));
      S.shake *= Math.exp(-dt * 11);

      // live profit readout (the stake box is the Shell's), in wei like the contract, shown with api.chips
      const pk = stakeIn.value + "|" + chance;
      if (pk !== S.pk) {
        S.pk = pk;
        profitEl.textContent = profitText();
      }

      // dice
      const air = S.dice.filter((d) => d.state === "air");
      S.air = air.length;
      air.forEach((d, i) => {
        const m = air.length, gap = Math.min(l.ds * 2.4, (l.bw * 0.8) / m);
        const tx = l.w / 2 + (i - (m - 1) / 2) * gap;
        const ty = l.hoverY + (still ? 0 : Math.sin((now / 1000) * 2.4 + d.n * 1.9) * l.ds * 0.14);
        if (still) {
          d.x = tx; d.y = ty; d.a = Math.min(1, (now - d.t0) / 220);
        } else {
          d.vx += ((tx - d.x) * 90 - d.vx * 13) * dt;
          d.vy += ((ty - d.y) * 90 - d.vy * 13) * dt;
          d.x += d.vx * dt; d.y += d.vy * dt;
          d.sc = Math.min(1, 0.35 + (now - d.t0) / 260);
          spinQ(d.q, d.w, dt);
        }
      });
      for (const d of S.dice) {
        if (d.state === "fly") {
          const t = now - d.t0, fa = 0.35 * d.F, top = -l.ds * 1.6;
          if (still) { d.a = Math.max(0, 1 - t / d.F); continue; }
          if (t < fa) { const u = t / fa; d.x = d.fx; d.y = d.fy + (top - d.fy) * u * u; d.u = 0; d.up = true; }
          else { const u = Math.min(1, (t - fa) / (d.F - fa)); d.x = xOf(d.roll); d.y = top + (l.rest - top) * u * u; d.u = u; d.up = false; }
          spinQ(d.q, d.w, dt);
        } else if (d.state === "bounce") {
          const t = (now - d.t0) / d.k, B1 = 230, B2 = 360, POP = 560, END = 660;
          // frames stopped while the tab was hidden: skip the rest silently instead of a burst of late pops
          if (t > END + 250) { d.state = "gone"; continue; }
          let hop = 0, sq;
          if (t < B1) { const u = t / B1; hop = 4 * u * (1 - u) * 0.7 * l.ds; sq = Math.exp(-t / 55) * 0.3; }
          else if (t < B2) {
            const u = (t - B1) / (B2 - B1); hop = 4 * u * (1 - u) * 0.22 * l.ds; sq = Math.exp(-(t - B1) / 55) * 0.15;
            if (!d.bounced) { d.bounced = true; if (!d.quiet) sfx("dice.bounce"); }
          } else sq = Math.exp(-(t - B2) / 55) * 0.06;
          d.x = xOf(d.roll);
          d.y = l.rest - hop;
          d.sx = 1 + sq; d.sy = 1 - sq;
          d.w = d.w.map((v) => v * Math.exp(-dt * 4));
          spinQ(d.q, d.w, dt);
          if (t >= POP) {
            const u = Math.min(1, (t - POP) / (END - POP));
            d.sc = 1 - ease.out(u); d.a = 1 - u;
            if (!d.popped) { d.popped = true; popFx(d); if (!d.quiet) sfx("dice.pop"); }
          }
          if (t >= END) d.state = "gone";
        } else if (d.state === "poof") {
          const t = (now - d.t0) / 600;
          if (!still) { d.vy += 900 * dt; d.y += d.vy * dt; }
          d.a = Math.max(0, 1 - t); d.col = C.ash;
          if (t >= 1) d.state = "gone";
        }
      }
      S.dice = S.dice.filter((d) => d.state !== "gone");

      // heartbeat while dice wait for their drand round
      if (S.air && !S.waitT) { S.waitT = now; S.nextBeat = now + 700; }
      if (!S.air) S.waitT = 0;
      if (S.air && !S.lock && now >= S.nextBeat) {
        S.beatT = now;
        if (!shell.auto) sfx("dice.beat");
        S.nextBeat = now + Math.max(560, 960 - (now - S.waitT) * 0.08);
      }

      // number reels
      const mode = S.lock ? "lock" : S.air && now >= S.holdUntil && now >= S.finalMin ? "spin" : S.final ? "final" : "idle";
      if (mode !== S.mode) {
        const rolling = (x) => x === "spin" || x === "lock";
        if (rolling(mode) && !rolling(S.mode)) {
          const dg = S.final && S.final.roll != null ? digitsOf(S.final.roll) : [0, 0, 0, 0];
          for (let i = 0; i < 4; i++) S.sv[i] = dg[i];
          S.modeT = now;
        }
        S.mode = mode;
      }
      if (mode === "spin" || mode === "lock") {
        const ramp = Math.min(1, (now - S.modeT) / 260), lk = S.lock;
        for (let i = 0; i < 4; i++) {
          if (lk) {
            const end = lk.ends[i], st = end - lk.L;
            if (now >= end) {
              if (!lk.done[i]) {
                lk.done[i] = 1; lk.at[i] = now;
                S.sv[i] = lk.go[i] ? lk.to[i] : lk.dg[i];
                if (i < 3 && !lk.quiet) sfx("dice.lock", i);
              }
              continue;
            }
            if (now >= st) {
              if (!lk.go[i]) {
                lk.go[i] = 1;
                let T = Math.ceil(S.sv[i] + 3 + i);
                while (T % 10 !== lk.dg[i]) T++;
                lk.from[i] = S.sv[i]; lk.to[i] = T;
              }
              // decelerate onto the settled digit with no overshoot: never flash a digit that was not rolled
              S.sv[i] = lk.from[i] + (lk.to[i] - lk.from[i]) * ease.out(clamp((now - st) / lk.L, 0, 1));
              continue;
            }
          }
          if (!still) S.sv[i] += SPD[i] * ramp * dt;
        }
      }

      // particles
      const fr = dt * 60;
      for (const p of S.parts) {
        p.life -= dt;
        p.vy += p.grav * dt;
        const dr = Math.pow(p.drag, fr);
        p.vx *= dr; p.vy *= dr;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      S.parts = S.parts.filter((p) => p.life > 0);
      S.rings = S.rings.filter((r) => now - r.t < r.dur);
      S.waves = S.waves.filter((w) => now - w.t < w.dur);
      // hot-streak embers rise off the win zone
      if (S.heat > 0.05 && !still) {
        S.emb += dt * 28 * S.heat;
        while (S.emb >= 1) {
          S.emb--;
          const life = 0.9 + Math.random() * 0.8, pw = l.ds / 50;
          S.parts.push({
            kind: "ember", x: l.bx + (S.zone.lo + Math.random() * (S.zone.hi - S.zone.lo)) * l.bw, y: l.barTop,
            vx: (Math.random() - 0.5) * 24 * pw, vy: -(40 + Math.random() * 80) * pw, grav: -12 * pw, drag: 0.995,
            life, max: life, c: [C.gold, C.mag, C.lime][(Math.random() * 3) | 0], w: (1.2 + Math.random() * 1.8) * Math.max(1, pw),
          });
        }
        capParts();
      }
    }

    // ------------------------------------------------------------ rendering
    function glyph(ch, x, y, fill, ab, alpha) {
      if (ab) {
        g.globalCompositeOperation = "lighter";
        g.globalAlpha = alpha * 0.55;
        g.fillStyle = "#ff3ba7";
        g.fillText(ch, x - ab, y);
        g.fillStyle = "#45e5ff";
        g.fillText(ch, x + ab, y);
        g.globalCompositeOperation = "source-over";
      }
      g.globalAlpha = alpha;
      g.fillStyle = fill;
      g.fillText(ch, x, y);
      g.globalAlpha = 1;
    }

    function drawBg(now) {
      const l = L, f = S.flash ? Math.max(0, 1 - (now - S.flash.t) / 900) : 0;
      const beat = Math.exp(-(now - S.beatT) / 220) * (calm() ? 0.4 : 1);
      let col = C.vio, a = 0.08 + beat * 0.05;
      if (S.mode === "final" && S.final) { col = S.final.won ? C.lime : C.red; a = 0.06 + 0.16 * f; }
      const gr = g.createRadialGradient(l.w / 2, l.numY, 0, l.w / 2, l.numY, Math.max(l.w, l.H) * 0.65);
      gr.addColorStop(0, rgba(col, a));
      gr.addColorStop(1, rgba(col, 0));
      g.fillStyle = gr;
      g.fillRect(0, 0, l.w, l.H);
      if (S.heat > 0.02) {
        const hg = g.createRadialGradient(l.w / 2, l.barY, 0, l.w / 2, l.barY, l.bw * 0.6);
        hg.addColorStop(0, rgba(C.gold, 0.12 * S.heat));
        hg.addColorStop(1, rgba(C.mag, 0));
        g.fillStyle = hg;
        g.fillRect(0, 0, l.w, l.H);
      }
    }

    function drawNumber(now) {
      const { fs, numY, w } = L, still = calm();
      g.font = `${fs}px ${DISP}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      const fk = fs + "|" + (document.fonts ? document.fonts.status : "");
      if (fk !== S.fk) {
        S.fk = fk;
        let mw = 0;
        for (let i = 0; i < 10; i++) mw = Math.max(mw, g.measureText(String(i)).width);
        S.slotW = mw * 1.04;
        S.dotW = g.measureText(".").width * 1.2;
      }
      const sw = S.slotW, x0 = w / 2 - (sw * 4 + S.dotW) / 2;
      const X = [x0 + sw * 0.5, x0 + sw * 1.5, x0 + sw * 2.5 + S.dotW, x0 + sw * 3.5 + S.dotW], dotX = x0 + sw * 2 + S.dotW / 2;
      const TXT = "#f2f6ec";
      if (S.mode === "spin" || S.mode === "lock") {
        const ab = still ? 0 : fs * 0.022 * (0.7 + 0.3 * Math.sin(now / 37)), LH = fs * 0.98, lk = S.lock;
        for (let i = 0; i < 4; i++) {
          if (lk && lk.done[i]) { // locked on the settled digit
            const p = still ? 0 : Math.exp(-(now - lk.at[i]) / 110), sc = 1 + 0.22 * p;
            g.save();
            g.translate(X[i], numY);
            g.scale(sc, sc);
            glyph(String(lk.dg[i]), 0, 0, TXT, ab * p, 1);
            g.restore();
            continue;
          }
          if (still) { glyph("?", X[i], numY, TXT, 0, 0.45 + 0.2 * Math.sin(now / 300)); continue; }
          const v = S.sv[i], b = Math.floor(v), f = v - b, d0 = ((b % 10) + 10) % 10;
          g.save();
          g.beginPath();
          g.rect(X[i] - sw / 2, numY - fs * 0.52, sw, fs * 1.04); // odometer window
          g.clip();
          glyph(String(d0), X[i], numY + f * LH, TXT, ab, 1 - f * 0.85);
          glyph(String((d0 + 1) % 10), X[i], numY + (f - 1) * LH, TXT, ab, 0.15 + f * 0.85);
          g.restore();
        }
        glyph(".", dotX, numY, TXT, 0, 0.9);
      } else if (S.mode === "final" && S.final) {
        const fz = S.final, col = fz.won ? "#c6f000" : "#ff5d5d", t = now - fz.t;
        const pk = still ? 0 : Math.exp(-t / 170) * Math.cos(t / 38), sc = 1 + 0.16 * pk;
        const fl = still ? 0 : Math.max(0, 1 - t / 700);
        g.save();
        g.translate(w / 2, numY);
        g.scale(sc, sc);
        g.translate(-w / 2, -numY);
        g.shadowColor = col;
        g.shadowBlur = fs * (0.1 + 0.25 * fl) + (fz.won ? S.heat * fs * 0.12 : 0);
        if (fz.roll == null) {
          for (let i = 0; i < 4; i++) glyph("-", X[i], numY, col, 0, 1);
        } else {
          const dg = digitsOf(fz.roll);
          for (let i = 0; i < 4; i++) glyph(String(dg[i]), X[i], numY, col, 0, i === 0 && dg[0] === 0 ? 0.35 : 1);
          if (t < 140 && !still) {
            g.shadowBlur = 0;
            for (let i = 0; i < 4; i++) glyph(String(dg[i]), X[i], numY, "#ffffff", 0, (1 - t / 140) * 0.7);
          }
        }
        g.shadowBlur = fs * 0.06;
        glyph(".", dotX, numY, col, 0, 1);
        g.restore();
      } else {
        for (let i = 0; i < 4; i++) glyph("?", X[i], numY, "#949c8a", 0, 0.22);
        glyph(".", dotX, numY, "#949c8a", 0, 0.22);
      }
      // caption (left out when the scene is too short to fit it under the number)
      if (!L.cap) return;
      g.font = `700 ${L.cfs}px ${BODY}`;
      let txt = "Set your odds, then roll", col = "#949c8a";
      if (S.mode === "spin") { txt = S.air > 1 ? `Rolling · ${S.air} dice in the air` : `Rolling${".".repeat(1 + (Math.floor(now / 320) % 3))}`; col = "#b6beac"; }
      else if (S.mode === "lock") { txt = "Revealing…"; col = "#f2f6ec"; }
      else if (S.mode === "final" && S.final) {
        const fz = S.final, tt = targetTxt(fz.snap.chance, fz.snap.over);
        txt = fz.roll == null ? (fz.won ? "✓ WIN" : "✗ NO WIN") : fz.won ? `✓ ${bp2(fz.roll)} ${tt}` : `✗ needed ${tt}`;
        col = fz.won ? "#c6f000" : "#ff8a8a";
      }
      g.fillStyle = col;
      g.fillText(txt, w / 2, L.capY);
    }

    function drawBar(now) {
      const { bx, bw, barH, barTop, barBot, barY, hy, lf, labY, w, H } = L, still = calm();
      const r = barH / 2, lo = S.zone.lo, hi = S.zone.hi, xl = bx + lo * bw, xh = bx + hi * bw;
      const fl = S.flash ? Math.max(0, 1 - (now - S.flash.t) / 800) : 0, fw = S.flash && S.flash.won ? fl : 0, fx = S.flash && !S.flash.won ? fl : 0;
      const beat = S.air ? Math.exp(-(now - S.beatT) / 240) * (still ? 0.4 : 1) : 0;
      const breathe = still ? 0.5 : 0.5 + 0.5 * Math.sin(now / 700);
      // lose track
      let gr = g.createLinearGradient(0, barTop, 0, barBot);
      gr.addColorStop(0, "#5a1622");
      gr.addColorStop(1, "#24080d");
      g.fillStyle = gr;
      pill(g, bx, bx + bw, barTop, barH, r, r);
      g.fill();
      if (fx > 0) { g.fillStyle = rgba(C.red, 0.45 * fx); g.fill(); }
      // win zone, glowing
      const rl = clamp(r - (xl - bx), 0, r), rr = clamp(r - (bx + bw - xh), 0, r);
      if (xh - xl > 0.5) {
        g.save();
        g.shadowColor = rgba(C.lime, clamp(0.45 + 0.15 * breathe + 0.35 * beat + 0.4 * fw, 0, 1));
        g.shadowBlur = barH * (0.5 + 0.25 * breathe + 0.8 * beat + 1.6 * fw + 0.5 * S.heat);
        gr = g.createLinearGradient(0, barTop, 0, barBot);
        gr.addColorStop(0, "#e2ff4d");
        gr.addColorStop(0.55, "#c6f000");
        gr.addColorStop(1, "#7e9a00");
        g.fillStyle = gr;
        pill(g, xl, xh, barTop, barH, rl, rr);
        g.fill();
        g.restore();
        g.save();
        pill(g, xl, xh, barTop, barH, rl, rr);
        g.clip();
        // stripes flowing toward the threshold
        const sp = barH * 1.1, dir = S.zone.mix > 0.5 ? -1 : 1;
        const off = still ? 0 : ((((dir * now) / 1000) * barH * 1.4) % sp + sp) % sp;
        g.fillStyle = "rgba(255,255,255,0.16)";
        g.beginPath();
        for (let x = xl - barH * 2 + off; x < xh + barH; x += sp) {
          g.moveTo(x, barBot);
          g.lineTo(x + barH * 0.45, barBot);
          g.lineTo(x + barH * 1.05, barTop);
          g.lineTo(x + barH * 0.6, barTop);
          g.closePath();
        }
        g.fill();
        g.fillStyle = "rgba(255,255,255,0.35)";
        g.fillRect(xl, barTop + 1, xh - xl, Math.max(1, barH * 0.12));
        if (fw > 0 || beat > 0.02) { g.fillStyle = `rgba(255,255,255,${0.55 * fw + 0.18 * beat})`; g.fillRect(xl, barTop, xh - xl, barH); }
        g.restore();
      }
      // shockwaves along the bar
      if (S.waves.length) {
        g.save();
        pill(g, bx, bx + bw, barTop, barH, r, r);
        g.clip();
        g.globalCompositeOperation = "lighter";
        for (const wv of S.waves) {
          const t = clamp((now - wv.t) / wv.dur, 0, 1), d = ease.out(t) * bw * 0.55, a = (1 - t) * 0.85;
          for (const sg of [-1, 1]) {
            const x = wv.x + sg * d, lg = g.createLinearGradient(x - barH * 1.2, 0, x + barH * 1.2, 0);
            lg.addColorStop(0, rgba(wv.c, 0));
            lg.addColorStop(0.5, rgba([255, 255, 255], a));
            lg.addColorStop(1, rgba(wv.c, 0));
            g.fillStyle = lg;
            g.fillRect(x - barH * 1.2, barTop, barH * 2.4, barH);
          }
        }
        g.restore();
      }
      // frame (burns gold / magenta on a hot streak)
      g.save();
      pill(g, bx, bx + bw, barTop, barH, r, r);
      if (S.heat > 0.02) {
        const ph = (now / 1400) % 1, lg = g.createLinearGradient(bx, 0, bx + bw, 0);
        lg.addColorStop(0, rgba(C.gold, S.heat));
        lg.addColorStop(ph, rgba(C.mag, S.heat));
        lg.addColorStop(1, rgba(C.gold, S.heat));
        g.strokeStyle = lg;
        g.lineWidth = 1.5 + 2.5 * S.heat;
        g.shadowColor = rgba(C.gold, 0.8 * S.heat);
        g.shadowBlur = 10 + 16 * S.heat;
      } else {
        g.strokeStyle = "rgba(255,255,255,0.14)";
        g.lineWidth = 1.5;
      }
      g.stroke();
      g.restore();

      // roll history under the bar (newest brightest)
      const dr = clamp(barH * 0.13, 2, 5);
      for (let i = S.hist.length - 1; i >= 0; i--) {
        const hh = S.hist[i], x = xOf(hh.roll), a = Math.max(0.12, 1 - i / 22);
        g.fillStyle = rgba(hh.won ? C.lime : C.red, a);
        g.beginPath();
        g.arc(x, hy, i === 0 ? dr * 1.5 : dr, 0, TAU);
        g.fill();
      }

      // threshold handle + its tag
      const cx = xh * (1 - S.zone.mix) + xl * S.zone.mix;
      const tag = targetTxt(S.zt.c, S.zt.o);
      g.font = `700 ${lf}px ${BODY}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      const tw = g.measureText(tag).width + lf * 1.1, th = lf * 1.5;
      const tx = clamp(cx, tw / 2 + 2, w - tw / 2 - 2);
      // scale labels (kept clear of the tag)
      g.fillStyle = "#949c8a";
      g.font = `600 ${lf * 0.9}px ${BODY}`;
      for (const v of [0, 25, 50, 75, 100]) {
        const x = bx + (v / 100) * bw;
        if (Math.abs(x - tx) < tw / 2 + lf * 1.2) continue;
        g.fillText(String(v), x, labY);
      }
      g.fillStyle = "rgba(242,246,236,0.18)";
      for (let v = 10; v < 100; v += 10) g.fillRect(bx + (v / 100) * bw - 0.5, barBot + 1, 1, Math.max(3, barH * 0.18));
      if (S.hover != null && !S.drag) {
        g.fillStyle = "rgba(242,246,236,0.45)";
        g.fillRect(clamp(S.hover, bx, bx + bw) - 1, barTop - 4, 2, barH + 8);
      }
      const hw = clamp(barH * 0.55, 8, 20) * (1 + 0.15 * S.hov), hh2 = (barH * 1.9 + 4) * (1 + 0.08 * S.hov);
      g.save();
      g.shadowColor = rgba(C.lime, 0.85);
      g.shadowBlur = 8 + 16 * S.hov;
      g.fillStyle = "#f2f6ec";
      pill(g, cx - hw / 2, cx + hw / 2, barY - hh2 / 2, hh2, hw / 2, hw / 2);
      g.fill();
      g.restore();
      g.fillStyle = "#3a4032";
      for (const o of [-0.22, 0, 0.22]) g.fillRect(cx - hw * 0.28, barY + o * hh2 * 0.5 - 0.75, hw * 0.56, 1.5);
      g.font = `700 ${lf}px ${BODY}`;
      g.fillStyle = "rgba(5,6,4,0.92)";
      pill(g, tx - tw / 2, tx + tw / 2, labY - th / 2, th, th / 2, th / 2);
      g.fill();
      g.strokeStyle = rgba(C.lime, 0.55 + 0.45 * S.hov);
      g.lineWidth = 1.25;
      g.stroke();
      g.fillStyle = "#c6f000";
      g.fillText(tag, tx, labY + 0.5);
      // first-visit hint
      if (S.hint && !S.dice.length) {
        const y = labY + lf * 1.9;
        if (y < H - 4) {
          g.font = `600 ${lf * 0.92}px ${BODY}`;
          g.fillStyle = `rgba(182,190,172,${0.45 + (still ? 0 : 0.25 * Math.sin(now / 420))})`;
          g.fillText("◀  drag the bar to set your odds  ▶", w / 2, y);
        }
      }
    }

    function drawMarker(now) {
      const m = S.marker;
      if (!m) return;
      const { barTop, barH, w } = L, x = xOf(m.roll), col = m.won ? C.lime : C.red, still = calm();
      // a past result judged on other odds than the zone now shows: keep it, but faded
      const stale = S.zt.c !== m.snap.chance || S.zt.o !== m.snap.over;
      g.save();
      g.globalAlpha = stale ? 0.35 : 1;
      drawPin(m, x, col, still, barTop, barH, w, now);
      g.restore();
    }
    function drawPin(m, x, col, still, barTop, barH, w, now) {
      g.fillStyle = "#ffffff";
      g.fillRect(x - 1, barTop - 3, 2, barH + 6);
      if (now < m.tb) return;
      const u = still ? 1 : clamp((now - m.tb) / 260, 0, 1), sc = still ? 1 : Math.max(0.01, ease.back(u));
      const fsz = Math.min(clamp(barH * 0.95, 14, 34), L.pinMax);
      g.font = `${fsz}px ${DISP}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      const txt = bp2(m.roll), bw = g.measureText(txt).width + fsz * 0.9, bh = fsz * 1.35;
      const bxC = clamp(x, bw / 2 + 2, w - bw / 2 - 2), by = barTop - 9 - bh;
      g.save();
      g.translate(x, barTop - 3);
      g.scale(sc, sc);
      g.translate(-x, -(barTop - 3));
      g.shadowColor = rgba(col, 0.8);
      g.shadowBlur = 14;
      g.fillStyle = rgba(col, 1);
      g.beginPath();
      g.moveTo(x - 6, by + bh - 1);
      g.lineTo(x + 6, by + bh - 1);
      g.lineTo(x, barTop - 3);
      g.closePath();
      g.fill();
      pill(g, bxC - bw / 2, bxC + bw / 2, by, bh, bh / 2, bh / 2);
      g.fill();
      g.shadowBlur = 0;
      g.fillStyle = m.won ? "#14170f" : "#ffffff";
      g.fillText(txt, bxC, by + bh / 2 + 1);
      g.restore();
    }

    function drawDice(now) {
      const { ds, barTop, rest } = L;
      for (const d of S.dice) { // shadows / landing spot on the bar
        if (d.state === "fly" && !d.up && d.u != null) {
          const x = xOf(d.roll);
          g.fillStyle = rgba(d.col, 0.15 + 0.45 * d.u);
          g.beginPath();
          g.ellipse(x, barTop + 1, ds * (0.25 + 0.5 * d.u), ds * 0.1, 0, 0, TAU);
          g.fill();
        } else if (d.state === "air" || d.state === "bounce") {
          const ht = Math.max(0, rest - d.y), k = 1 - Math.min(0.6, ht / (ds * 5));
          g.fillStyle = `rgba(0,0,0,${0.35 * k * d.a})`;
          g.beginPath();
          g.ellipse(d.x, barTop + 1, ds * 0.55 * k, ds * 0.11 * k, 0, 0, TAU);
          g.fill();
        }
      }
      for (const d of S.dice) {
        if (d.state === "fly" && !calm()) { // motion trail
          const len = ds * (d.up ? 2.2 : 1.2 + 2 * (d.u || 0)), y2 = d.up ? d.y + len : d.y - len;
          const lg = g.createLinearGradient(0, d.y, 0, y2);
          lg.addColorStop(0, rgba(d.col, 0.55));
          lg.addColorStop(1, rgba(d.col, 0));
          g.strokeStyle = lg;
          g.lineWidth = ds * 0.5;
          g.lineCap = "round";
          g.beginPath();
          g.moveTo(d.x, d.y);
          g.lineTo(d.x, y2);
          g.stroke();
        }
        const glow = d.state === "poof" ? 0 : 1 + (d.state === "bounce" ? 0.6 : 0);
        drawDie(g, d.x, d.y, ds * d.sc, d.q, d.col, d.a, d.sx, d.sy, glow);
      }
    }

    function drawParticles(now) {
      if (S.parts.length) {
        g.save();
        for (const p of S.parts) {
          if (p.kind !== "dust") continue;
          const a = clamp(p.life / p.max, 0, 1);
          g.fillStyle = rgba(p.c, 0.5 * a);
          g.beginPath();
          g.arc(p.x, p.y, p.w * (1.6 - a * 0.6), 0, TAU);
          g.fill();
        }
        g.globalCompositeOperation = "lighter";
        g.lineCap = "round";
        for (const p of S.parts) {
          const a = clamp(p.life / p.max, 0, 1);
          if (p.kind === "spark") {
            g.strokeStyle = rgba(p.c, a);
            g.lineWidth = p.w;
            g.beginPath();
            g.moveTo(p.x, p.y);
            g.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
            g.stroke();
          } else if (p.kind === "ember") {
            g.fillStyle = rgba(p.c, 0.85 * Math.min(1, a * 2));
            g.beginPath();
            g.arc(p.x, p.y, p.w, 0, TAU);
            g.fill();
          }
        }
        g.restore();
      }
      for (const rg of S.rings) {
        const t = clamp((now - rg.t) / rg.dur, 0, 1); // a negative radius would throw
        g.strokeStyle = rgba(rg.c, (1 - t) * 0.8);
        g.lineWidth = 2 + 3 * (1 - t);
        g.beginPath();
        g.ellipse(rg.x, rg.y, rg.r * ease.out(t), rg.r * ease.out(t) * 0.42, 0, 0, TAU);
        g.stroke();
      }
    }

    function draw(now) {
      g.clearRect(0, 0, L.w, L.H);
      g.save();
      if (S.shake > 0.25) g.translate((Math.random() - 0.5) * S.shake, (Math.random() - 0.5) * S.shake);
      drawBg(now);
      drawNumber(now);
      drawBar(now);
      drawMarker(now);
      drawDice(now);
      drawParticles(now);
      g.restore();
    }

    let skip = false, settle = 2, oops = false;
    // stops when the board leaves the page OR the game is disposed (the lobby only hides the
    // stage, so scene.isConnected alone would keep this loop running there forever)
    loop({ get isConnected() { return !disposed && scene.isConnected; } }, (dt) => {
      // Not the rAF frame timestamp: that can be earlier than the performance.now() a reveal stamped from
      // a timer just before this frame, which made every "now - t" negative (and threw on a ring's radius).
      const now = performance.now();
      try {
        frame(dt, now);
      } catch (err) { // util.loop() does not catch: one bad frame must never freeze the result on screen
        if (!oops) { oops = true; console.error("dice: frame failed", err); }
        try {
          if (g.reset) g.reset();
          const k = Math.min(2, devicePixelRatio || 1);
          g.setTransform(k, 0, 0, k, 0, 0);
          g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; g.shadowBlur = 0;
        } catch {}
        force = true;
      }
    });
    function frame(dt, now) {
      if (!L) L = layout();
      step(dt, now);
      const busy = force || S.dice.length || S.parts.length || S.rings.length || S.waves.length || S.lock || S.drag || S.hover != null || S.heat > 0.01 ||
        now - S.lastChange < 600 || now - (S.final ? S.final.t : -1e9) < 1800 || (S.marker && now - S.marker.tb < 400) || now - S.beatT < 700 ||
        now < S.finalMin || Math.abs(S.zone.lo - S.zt.lo) + Math.abs(S.zone.hi - S.zt.hi) + Math.abs(S.zone.mix - S.zt.mix) > 1e-4;
      if (busy) settle = 2;
      else if (settle > 0) settle--; // a couple of frames after things stop, so the last state is on screen
      else if (calm() || (skip = !skip)) return; // idle: ~30 fps for the drifting stripes, none when they hold still
      force = false;
      draw(now);
    }

    // the board's resize observer goes with the board
    const baseDispose = shell.dispose.bind(shell);
    shell.dispose = () => { disposed = true; baseDispose(); s.dispose(); };
    return shell;
  },
};

export default dice;
