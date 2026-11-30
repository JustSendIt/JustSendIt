// Helpers shared by every game module.
import { Shell, surface, sleep, ev, h } from "../shell.js";
export { Shell, surface, sleep, ev, h };
import { play } from "../sfx.js";

export const E = (api, types, vals) => api.coder.encode(types, vals);
export const loop = (host, draw) => {
  let last = performance.now();
  const f = (now) => {
    if (!host.isConnected) return;
    draw(Math.min(0.05, (now - last) / 1000), now);
    last = now;
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
};
export const ease = { out: (t) => 1 - Math.pow(1 - t, 3), back: (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2), inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2) };
export const tween = (ms, fn, e = ease.out) =>
  new Promise((done) => {
    const t0 = performance.now();
    const f = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      fn(e(k), k);
      k < 1 ? requestAnimationFrame(f) : done();
    };
    requestAnimationFrame(f);
  });
export const seg = (root, id, onPick) =>
  root.querySelectorAll(`#${id} button`).forEach((b) => (b.onclick = () => {
    root.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle("on", x === b));
    play("select");
    onPick(b.dataset.v);
  }));


export const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
