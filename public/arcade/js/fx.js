// Visual juice: a full-screen particle layer (confetti, coins, sparks),
// screen shake, tiered win banners and number count-ups.
import { play } from "./sfx.js";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
let cv, g, parts = [], raf = 0;

function layer() {
  if (cv) return;
  cv = document.createElement("canvas");
  cv.className = "fx-layer";
  document.body.append(cv);
  g = cv.getContext("2d");
  const size = () => {
    const d = Math.min(2, devicePixelRatio || 1);
    cv.width = innerWidth * d;
    cv.height = innerHeight * d;
    g.setTransform(d, 0, 0, d, 0, 0);
  };
  size();
  addEventListener("resize", size);
}

function tick() {
  g.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter((p) => p.life > 0);
  for (const p of parts) {
    p.vy += p.grav;
    p.vx *= p.drag;
    p.vy *= p.drag;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    p.life -= 1;
    const a = Math.min(1, p.life / 30);
    g.save();
    g.globalAlpha = a;
    g.translate(p.x, p.y);
    g.rotate(p.rot);
    if (p.kind === "coin") {
      g.scale(Math.abs(Math.cos(p.rot * 2)) * 0.8 + 0.2, 1);
      g.fillStyle = "#ffb340";
      g.beginPath();
      g.arc(0, 0, p.s, 0, 7);
      g.fill();
      g.fillStyle = "#ffe7a3";
      g.beginPath();
      g.arc(-p.s * 0.25, -p.s * 0.25, p.s * 0.45, 0, 7);
      g.fill();
    } else if (p.kind === "spark") {
      g.fillStyle = p.c;
      g.shadowColor = p.c;
      g.shadowBlur = 12;
      g.fillRect(-p.s, -p.s / 4, p.s * 2, p.s / 2);
    } else {
      g.fillStyle = p.c;
      g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
    }
    g.restore();
  }
  raf = parts.length ? requestAnimationFrame(tick) : 0;
}

const COLORS = ["#c6f000", "#ffb340", "#9fe0ff", "#ff3ba7", "#a45cff", "#45e5ff", "#f2f6ec"];

/** Particle burst at viewport (x, y). kind: confetti | coin | spark */
export function burst(x, y, kind = "confetti", count = 60, power = 1) {
  if (reduce) return;
  layer();
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = (2 + Math.random() * 8) * power;
    parts.push({
      kind, x, y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - (kind === "spark" ? 0 : 6 * power),
      grav: kind === "spark" ? 0.05 : 0.25,
      drag: kind === "spark" ? 0.94 : 0.985,
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      s: kind === "coin" ? 7 + Math.random() * 5 : 6 + Math.random() * 6,
      c: COLORS[(Math.random() * COLORS.length) | 0],
      life: 70 + Math.random() * 60,
    });
  }
  if (!raf) raf = requestAnimationFrame(tick);
}

/** Coins raining from the top. */
export function rain(count = 80) {
  if (reduce) return;
  layer();
  for (let i = 0; i < count; i++) {
    parts.push({
      kind: "coin", x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * 0.6,
      vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 4, grav: 0.18, drag: 0.995,
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, s: 8 + Math.random() * 6, life: 160 + Math.random() * 60,
    });
  }
  if (!raf) raf = requestAnimationFrame(tick);
}

export function shake(el, strength = 8, ms = 450) {
  if (reduce || !el) return;
  el.animate(
    Array.from({ length: 10 }, (_, i) => {
      const k = 1 - i / 10;
      return { transform: `translate(${(Math.random() - 0.5) * strength * k}px, ${(Math.random() - 0.5) * strength * k}px)` };
    }).concat([{ transform: "translate(0,0)" }]),
    { duration: ms, easing: "ease-out" },
  );
}

export function countUp(el, to, fmt, ms = 900) {
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms);
    el.textContent = fmt(to * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const TIERS = [
  { min: 100, name: "EPIC SEND", cls: "epic", sound: "megawin" },
  { min: 25, name: "MEGA SEND", cls: "mega", sound: "megawin" },
  { min: 5, name: "BIG SEND", cls: "big", sound: "bigwin" },
  { min: 1.0001, name: "WIN", cls: "win", sound: "win" },
];

/**
 * Celebrate a settled result over `host` (an element): picks the tier from
 * payout / stake, plays its sound, bursts particles and shows the banner.
 * Returns the tier name, or null for no win.
 */
export function celebrate(host, stakeWei, payoutWei, chipsFmt, { quiet = false } = {}) {
  const stake = Number(stakeWei), pay = Number(payoutWei);
  if (pay === 0) {
    if (!quiet) play("lose");
    return null;
  }
  const mult = stake ? pay / stake : 1;
  if (mult <= 1) {
    if (!quiet) play("push");
    return null;
  }
  const t = TIERS.find((x) => mult >= x.min);
  play(t.sound);
  const r = host.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  if (t.cls === "win") burst(cx, cy, "spark", 30, 0.7);
  else {
    burst(cx, cy, "confetti", t.cls === "big" ? 90 : 160, t.cls === "big" ? 1 : 1.4);
    burst(cx, cy, "coin", t.cls === "big" ? 25 : 50, 1.2);
    if (t.cls !== "big") rain(t.cls === "epic" ? 160 : 90);
    shake(host, t.cls === "big" ? 8 : 16);
  }
  if (t.cls === "win" && quiet) return t.name;
  const b = document.createElement("div");
  b.className = `banner ${t.cls}`;
  b.innerHTML = `<div class="b-title">${t.name}</div><div class="b-amt">+0</div><div class="b-mult">${mult.toFixed(2)}×</div>`;
  host.append(b);
  countUp(b.querySelector(".b-amt"), pay, (v) => "+" + chipsFmt(BigInt(Math.round(v))), t.cls === "win" ? 500 : 1200);
  setTimeout(() => b.classList.add("out"), t.cls === "win" ? 1100 : 2400);
  setTimeout(() => b.remove(), t.cls === "win" ? 1500 : 2900);
  return t.name;
}
