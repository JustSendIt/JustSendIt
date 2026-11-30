// SendArcade game: blackjack. Mounted by app.js through the Shell (see ../shell.js).
//
// One hand, infinite shoe, European no-hole-card rules (contracts/games/BlackjackFacet.sol).
// The table only ever shows what the settled bet says: every rank comes from the
// BlackjackCards events in r.details, every outcome from BlackjackResult, every amount
// from r.payout. While a bet waits for its drand round the felt holds exactly the
// face-down cards that action will turn over (two for you and one for the dealer on a
// deal, one on a hit or double, none on a stand), so the wait feels like a real deal
// without hinting at any outcome. The dealer's face-down second card is a placeholder:
// nothing exists on-chain until you stand, and it only flips to the rank the settle drew.
import { Shell, sleep, h, E } from "./util.js";
import { play, register, note } from "../sfx.js";
import { burst, shake } from "../fx.js";

// ------------------------------------------------------------------ sounds
// A card turning face up: a paper snap plus a pluck that climbs with the hand's total.
register("blackjack.flip", (step = 4) => [
  { v: "tick", f: 2800, g: 0.04 },
  { v: "pop", at: 0.01, f0: 380, f1: 1250, g: 0.05, d: 0.07 },
  { v: "pluck", at: 0.035, n: note(step), g: 0.05, d: 0.22, wet: 0.3 },
]);
// Chips landing on (or leaving) the betting spot.
register("blackjack.chips", (k = 3) => [
  { v: "rattle", count: Math.max(2, Math.min(7, k)), gap: 0.03, f: 2400, g: 0.05 },
  { v: "thump", f0: 520, f1: 260, g: 0.05, d: 0.06, wet: 0.1 },
]);
// The heartbeat while the face-down cards wait for their drand round (each beat pulses them).
register("blackjack.wait", () => [
  { v: "thump", f0: 98, f1: 60, g: 0.08, d: 0.13, wet: 0.1 },
  { v: "thump", at: 0.17, f0: 86, f1: 54, g: 0.055, d: 0.13, wet: 0.1 },
]);
// Two knocks on the felt: you stand.
register("blackjack.stand", () => [
  { v: "thump", f0: 260, f1: 150, g: 0.08, d: 0.06, wet: 0.1 },
  { v: "thump", at: 0.11, f0: 250, f1: 140, g: 0.07, d: 0.06, wet: 0.1 },
]);
// The next card sliding out of the shoe before the dealer draws it.
register("blackjack.peek", () => [
  { v: "whoosh", f0: 360, f1: 1600, d: 0.4, g: 0.035 },
  { v: "tick", at: 0.3, f: 1700, g: 0.03 },
]);
// The result stamp slamming onto your hand.
register("blackjack.stamp", () => [
  { v: "thump", f0: 175, f1: 70, g: 0.13, d: 0.22 },
  { v: "tick", f: 1150, g: 0.045 },
]);
// Your cards going over 21.
register("blackjack.bust", () => [
  { v: "pop", f0: 640, f1: 130, g: 0.09, d: 0.34 },
  { v: "thump", at: 0.05, f0: 120, f1: 48, g: 0.12, d: 0.42 },
]);
// The previous hand swept off the felt.
register("blackjack.sweep", () => [
  { v: "whoosh", f0: 2300, f1: 520, d: 0.32, g: 0.04 },
  { v: "tick", at: 0.2, f: 900, g: 0.025 },
]);
// Your total hits 21 (the badge turns gold).
register("blackjack.21", () => [
  { v: "bell", n: 88, g: 0.06, d: 0.5, ratio: 2, index: 0.9 },
  { v: "bell", at: 0.07, n: 93, g: 0.065, d: 0.7, ratio: 2, index: 0.9 },
  { v: "bell", at: 0.14, n: 96, g: 0.055, d: 0.9, ratio: 2, index: 0.8, wet: 0.55 },
]);
// Unused face-down cards sliding back into the shoe (bet refused or refunded).
register("blackjack.retract", () => [{ v: "whoosh", f0: 900, f1: 2600, d: 0.22, g: 0.03 }]);

// ------------------------------------------------------------------ helpers
const RANK = ["", "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const NAME = ["", "Ace", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Jack", "Queen", "King"];
const SUITS = ["♠", "♥", "♦", "♣"]; // cosmetic only: the contract deals ranks
const SUIT_NAME = ["spades", "hearts", "diamonds", "clubs"];
const COURT = { 11: "♞", 12: "♛", 13: "♚" };
const VS = "︎"; // text presentation, so suits never render as emoji
const STORE = "sa:bj:hand:v1";

const reduced = () => {
  try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};
const big = (x) => {
  try { return BigInt(x ?? 0); } catch { return 0n; }
};
const val = (c) => (c > 10 ? 10 : c);
const score = (cards) => {
  let hard = 0, aces = 0;
  for (const c of cards) { hard += val(c); if (c === 1) aces++; }
  const soft = aces > 0 && hard + 10 <= 21;
  return { hard, best: soft ? hard + 10 : hard, soft };
};
const stepOf = (t) => Math.max(0, Math.min(10, Math.round((t - 2) / 2)));
const chipColor = (x) => (x < 1 ? "#9fe0ff" : x < 10 ? "#c6f000" : x < 100 ? "#ffb340" : x < 1000 ? "#ff3ba7" : "#a45cff");
const chipCount = (x) => Math.max(2, Math.min(8, Math.round(2 + Math.log10(Math.max(0, Number(x) || 0) + 1) * 2.2)));
/** Resolve when a Web Animation ends (or is cancelled), never later than ms + a little. */
const settle = (anim, ms) => Promise.race([anim && anim.finished ? anim.finished.catch(() => {}) : Promise.resolve(), sleep(Math.max(0, ms) + 80)]);

// =================================================================== BLACKJACK
const blackjack = {
  key: "blackjack", icon: "🃏", tag: "3:2", blurb: "Beat the dealer. No hidden card exists.", rtp: "97.8% back (perfect play)",
  mount({ ctl, board, api, meta }) {
    let action = 0, pend = null, holeEl = null, suitSeed = 0, beat = 0, gen = 0, cleaned = false, pillMode = "", hushed = false, lastDir = "player";
    const fresh = () => ({ active: false, orphan: false, done: false, pc: [], dc: [], dealChips: "", dealWei: 0n, dblWei: 0n, doubled: false, noDouble: false, player: null });
    let hand = fresh();
    const histFor = new WeakMap();

    const root = h(`<div class="g-blackjack">
      <div class="bj-table">
        <div class="bj-rail" aria-hidden="true"></div>
        <div class="bj-shoe" aria-hidden="true"><div class="bj-shoe-body"><i class="bj-shoe-edge"></i></div><b class="bj-shoe-top"></b><span class="bj-shoe-lbl">Shoe ∞</span></div>
        <section class="bj-zone bj-dz" aria-label="Dealer">
          <div class="bj-tag"><span class="bj-who">Dealer</span><b class="bj-tot" data-t="d"></b><small class="bj-dnote" hidden>2nd card is drawn when you stand</small></div>
          <div class="bj-hand" data-h="d"></div>
        </section>
        <div class="bj-mid">
          <svg class="bj-print" viewBox="0 0 600 104" aria-hidden="true"><defs><path id="gbjArc" d="M 34 14 Q 300 124 566 14"></path></defs><text><textPath href="#gbjArc" startOffset="50%" text-anchor="middle">BLACKJACK SENDS BACK 3 TO 2</textPath></text></svg>
          <div class="bj-rules">Dealer stands on all 17s · infinite shoe · no hidden card</div>
          <div class="bj-pill" role="status" aria-live="polite"><i></i><span></span></div>
        </div>
        <section class="bj-zone bj-pz" aria-label="Your hand">
          <div class="bj-row">
            <div class="bj-spot" aria-hidden="true"><span class="bj-spot-lbl">PLAY</span></div>
            <div class="bj-hand" data-h="p"></div>
            <div class="bj-stamp" role="status" aria-live="polite"></div>
          </div>
          <div class="bj-tag"><span class="bj-who">You</span><b class="bj-tot" data-t="p"></b></div>
        </section>
        <div class="bj-acts">
          <button class="bj-btn bj-deal" data-a="0" aria-keyshortcuts="Space">Deal <kbd>Space</kbd></button>
          <button class="bj-btn bj-hit" data-a="1" aria-keyshortcuts="H" hidden>Hit <kbd>H</kbd></button>
          <button class="bj-btn bj-stand" data-a="2" aria-keyshortcuts="S" hidden>Stand <kbd>S</kbd></button>
          <button class="bj-btn bj-dbl" data-a="3" aria-keyshortcuts="D" hidden>Double <kbd>D</kbd></button>
        </div>
        <div class="bj-fly" aria-hidden="true"></div>
        <i class="bj-probe" aria-hidden="true"></i>
      </div>
    </div>`);
    board.append(root);
    const $ = (s) => root.querySelector(s);
    const table = $(".bj-table"), dz = $(".bj-dz"), row = $(".bj-row");
    const pHand = $('[data-h="p"]'), dHand = $('[data-h="d"]');
    const ptot = $('[data-t="p"]'), dtot = $('[data-t="d"]'), dnote = $(".bj-dnote"), pwho = $(".bj-pz .bj-who");
    const spot = $(".bj-spot"), shoe = $(".bj-shoe"), shoeTop = $(".bj-shoe-top");
    const stamp = $(".bj-stamp"), pill = $(".bj-pill"), pillTxt = $(".bj-pill span"), mid = $(".bj-mid");
    const flyLayer = $(".bj-fly"), probe = $(".bj-probe");
    const btn = [0, 1, 2, 3].map((a) => $(`.bj-btn[data-a="${a}"]`));
    // Sounds only while this table is on screen (a bet can settle after you leave).
    const snd = (name, ...args) => { if (root.isConnected && !cleaned) play(name, ...args); };

    // ---------------------------------------------------------------- amounts
    // Always through the app's own chip unit (api.chips / api.chipsToWei), never a hard-coded rate.
    const toWei = (x) => { try { return big(api.chipsToWei(String(x ?? "0"))); } catch { return 0n; } };
    const fmtWei = (w) => { try { return api.chips(big(w)); } catch { return ""; } };
    const unitWei = () => toWei("1");
    const chipNum = (w) => { const u = unitWei(); return u > 0n ? Number((big(w) * 100n) / u) / 100 : 0; };
    /** wei -> a chips string that api.chipsToWei() parses back to at most `wei` (floored, never rounded up). */
    const chipStr = (wei) => {
      const u = unitWei();
      if (u <= 0n || wei <= 0n) return "0";
      const whole = wei / u, frac = (((wei % u) * 10n ** 18n) / u).toString().padStart(18, "0");
      for (const d of [18, 15, 12, 9, 6, 4, 2, 0]) {
        const f = frac.slice(0, d).replace(/0+$/, ""), s = f ? `${whole}.${f}` : String(whole);
        try { const back = big(api.chipsToWei(s)); if (back > 0n && back <= wei) return s; } catch {}
      }
      return "0";
    };
    const gameMeta = meta || api.S?.cfg?.games?.find?.((g) => g.key === "blackjack") || {};
    const minBet = big(gameMeta.minBet), maxBet = big(gameMeta.maxBet);
    // A double may stake up to the deal's NET stake (its gross minus the 1% rake), so it is
    // 99% of the deal's gross stake, floored in wei: never more than the contract allows.
    const dblWei = () => ((hand.dealWei > 0n ? hand.dealWei : toWei(hand.dealChips || shell.stake.value)) * 99n) / 100n;
    // the max is the player's own (a VIP tier lifts it), read live
    const dblOk = () => { const w = dblWei(); const mx = api.maxFor ? big(api.maxFor(gameMeta)) : maxBet; return w > 0n && (!minBet || w >= minBet) && (!mx || w <= mx); };
    const dblBlocked = () => hand.orphan || hand.doubled || hand.noDouble || hand.pc.length !== 2;
    const canDouble = () => hand.active && !dblBlocked() && dblOk();

    // ---------------------------------------------------------------- cards
    const mkCard = ({ hole = false, side = false } = {}) => {
      const el = h(`<div class="bj-card${hole ? " bj-hole" : ""}${side ? " bj-side" : ""}" role="img" aria-label="${hole ? "dealer's second card, not drawn yet" : "face-down card"}"><div class="bj-card-in down"><div class="bj-face bj-front"></div><div class="bj-face bj-back"><span>${hole ? "?" : "◆"}</span></div></div></div>`);
      const rot = side ? 90 + (Math.random() - 0.5) * 4 : (Math.random() - 0.5) * 7;
      el.style.setProperty("--rot", rot.toFixed(2) + "deg");
      el._rot = rot;
      return el;
    };
    const setFace = (el, rank, i, who) => {
      rank = Math.max(1, Math.min(13, rank | 0));
      const si = (rank * 3 + i * 5 + (who === "d" ? 2 : 0) + suitSeed) % 4;
      const s = SUITS[si] + VS, r = RANK[rank];
      el.classList.toggle("bj-red", si === 1 || si === 2);
      const mid = rank === 1 ? `<span class="bj-pip">${s}</span>`
        : rank > 10 ? `<span class="bj-court bj-k${rank}"><b>${r}</b><i>${COURT[rank]}${VS}</i></span>`
        : `<span class="bj-big">${r}<i>${s}</i></span>`;
      el.querySelector(".bj-front").innerHTML = `<span class="bj-idx">${r}<i>${s}</i></span>${mid}<span class="bj-idx bj-idx2">${r}<i>${s}</i></span>`;
      el.setAttribute("aria-label", `${NAME[rank]} of ${SUIT_NAME[si]}`);
      el.dataset.rank = String(rank);
    };
    const faceUp = (rank, i, who) => {
      const el = mkCard();
      setFace(el, rank, i, who);
      el.querySelector(".bj-card-in").classList.remove("down");
      return el;
    };
    /** Overlap a hand's cards just enough that it always fits its row. */
    const fit = (hd) => {
      if (!hd.isConnected) return;
      const cw = probe.offsetWidth || 50, ch = probe.offsetHeight || 70;
      const cards = [...hd.children], n = cards.length;
      if (n < 2) return hd.style.setProperty("--ov", "-0.3");
      const sideExtra = cards.some((c) => c.classList.contains("bj-side")) ? (ch - cw) / cw : 0;
      // the hand sits centred between two equal gutters, or beside the spot on short boards
      const beside = getComputedStyle(row).display === "flex";
      let avail = row.clientWidth - (beside ? spot.offsetWidth + 8 : 2 * (spot.offsetWidth + 16));
      if (hd === dHand) {
        // keep clear of the shoe only where it shares the dealer's row (it moves on short boards)
        const s = shoe.getBoundingClientRect(), d = dz.getBoundingClientRect();
        avail = dz.clientWidth - (s.bottom > d.top && s.top < d.bottom && s.left < d.right ? 2 * (shoe.offsetWidth + 12) : 8);
      }
      const ov = (Math.max(cw * 1.5, avail) / cw - 1 - sideExtra) / (n - 1) - 1;
      hd.style.setProperty("--ov", Math.max(-0.82, Math.min(-0.3, ov)).toFixed(3));
    };
    /** Fly a card from the shoe to its place along an arc (it lands on its own slight tilt). */
    const flyIn = (el, dur) => {
      if (reduced() || !root.isConnected) return settle(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 }), 160);
      const from = shoeTop.getBoundingClientRect(), to = el.getBoundingClientRect();
      const dx = from.left + from.width / 2 - (to.left + to.width / 2);
      const dy = from.top + from.height / 2 - (to.top + to.height / 2);
      const rest = el._rot || 0, lift = Math.min(150, Math.hypot(dx, dy) * 0.3);
      const frames = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12, u = 1 - t;
        const x = u * u * dx + 2 * u * t * dx * 0.5;
        const y = u * u * dy + 2 * u * t * (dy * 0.5 - lift);
        const s = 0.6 + 0.4 * t + Math.sin(t * Math.PI) * 0.12;
        frames.push({ offset: t, opacity: Math.min(1, t * 6), transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${(rest - 26 * u * u).toFixed(2)}deg) scale(${s.toFixed(3)})` });
      }
      return settle(el.animate(frames, { duration: dur, easing: "cubic-bezier(.22,.7,.25,1)" }), dur);
    };
    /** Append a card to a hand (sliding the others over) and deal it from the shoe. */
    const dealTo = (hd, el, sp, before = null) => {
      const kids = [...hd.children];
      const was = kids.map((k) => k.offsetLeft);
      hd.insertBefore(el, before && before.parentNode === hd ? before : null);
      fit(hd);
      if (!reduced()) kids.forEach((k, i) => {
        const dx = was[i] - k.offsetLeft;
        if (Math.abs(dx) > 0.5) k.animate([{ translate: `${dx}px 0px` }, { translate: "0px 0px" }], { duration: Math.round(320 * sp) + 1, easing: "cubic-bezier(.2,.8,.2,1)" });
      });
      return flyIn(el, Math.round(460 * sp) + 1);
    };
    /** Turn a face-down card over (its face must already be set). Resolves mid-flip. */
    const flipUp = async (el, sp) => {
      const inner = el.querySelector(".bj-card-in");
      const dur = Math.max(90, Math.round((reduced() ? 160 : 440) * sp));
      inner.style.setProperty("--flip", dur + "ms");
      el.classList.remove("bj-pending", "bj-think", "bj-hole");
      inner.classList.remove("down");
      if (!reduced() && root.isConnected) el.animate([{ scale: "1" }, { scale: "1.13", offset: 0.4 }, { scale: "1" }], { duration: dur, easing: "ease-out" });
      await sleep(dur * 0.5);
    };
    /** Slide an unused face-down card back into the shoe. */
    const retract = (el, sp) => {
      if (!el || !el.isConnected) return;
      el.classList.remove("bj-pending", "bj-think");
      const hd = el.parentElement;
      const done = () => { el.remove(); if (hd === pHand || hd === dHand) fit(hd); };
      if (reduced() || !root.isConnected) return done();
      const a = el.getBoundingClientRect(), b = shoeTop.getBoundingClientRect();
      const an = el.animate([
        { transform: `rotate(${el._rot || 0}deg)`, opacity: 1 },
        { transform: `translate(${(b.left + b.width / 2 - a.left - a.width / 2).toFixed(1)}px, ${(b.top + b.height / 2 - a.top - a.height / 2).toFixed(1)}px) rotate(-30deg) scale(.55)`, opacity: 0 },
      ], { duration: Math.round(380 * sp) + 1, easing: "cubic-bezier(.5,0,.75,0)", fill: "forwards" });
      settle(an, 380 * sp).then(done);
    };
    /** Toss every card on the felt into the discard corner. */
    const sweep = (sp) => {
      const cards = [...pHand.children, ...dHand.children];
      if (!cards.length) return;
      const tr = table.getBoundingClientRect();
      const geo = cards.map((c) => ({ r: c.getBoundingClientRect(), w: c.offsetWidth, hh: c.offsetHeight, dim: !!c.parentElement?.matches(".bj-lost, .bj-bust") }));
      if (reduced() || !root.isConnected) return cards.forEach((c) => c.remove());
      snd("blackjack.sweep");
      cards.forEach((c, i) => {
        const { r, w, hh, dim } = geo[i];
        const cx = r.left + r.width / 2 - tr.left, cy = r.top + r.height / 2 - tr.top;
        c.classList.add("bj-gone");
        c.classList.toggle("bj-dim", dim);
        c.style.left = (cx - w / 2).toFixed(1) + "px";
        c.style.top = (cy - hh / 2).toFixed(1) + "px";
        flyLayer.append(c);
        const x = tr.width * 0.04 - cx, y = 18 - cy, delay = Math.round(i * 30 * sp);
        const an = c.animate([
          { transform: `rotate(${c._rot || 0}deg)`, opacity: 1 },
          { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${-70 - i * 9}deg) scale(.45)`, opacity: 0 },
        ], { duration: Math.round(420 * sp) + 1, delay, easing: "cubic-bezier(.55,0,.8,.3)", fill: "both" });
        settle(an, 420 * sp + delay).then(() => c.remove());
      });
    };

    // ---------------------------------------------------------------- chips
    const dropStack = (s) => {
      s.remove();
      spot.classList.toggle("bj-has", !!spot.querySelector(".bj-stack"));
    };
    /** A stack of chips sliding onto the betting spot, from you or from the dealer. */
    const addStack = (kind, wei, sp, from, count) => {
      const amount = chipNum(wei);
      const n = count ?? chipCount(amount);
      const color = kind === "pay" ? "#45e5ff" : chipColor(amount);
      const label = kind === "pay" ? "" : fmtWei(wei);
      const el = h(`<div class="bj-stack bj-st-${kind}" style="--c:${color};--n:${n}">${Array.from({ length: n }, (_, i) => `<i class="bj-chip" style="--i:${i}"></i>`).join("")}${label ? `<b class="bj-amt"></b>` : ""}</div>`);
      if (label) el.querySelector(".bj-amt").textContent = (kind === "dbl" ? "+" : "") + label;
      spot.append(el);
      spot.classList.add("bj-has");
      if (!reduced() && root.isConnected) {
        const r = el.getBoundingClientRect(), tr = table.getBoundingClientRect();
        const dy = from === "dealer" ? tr.top + tr.height * 0.25 - r.top : tr.bottom + 20 - r.top;
        el.animate([{ transform: `translate(${from === "dealer" ? 30 : -24}px, ${dy.toFixed(1)}px) scale(.8)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: Math.round(440 * sp) + 1, easing: "cubic-bezier(.2,.9,.3,1.15)" });
        el.querySelectorAll(".bj-chip").forEach((c, i) => c.animate([{ translate: `0px ${-(i + 1) * 5}px` }, { translate: "0px 0px" }], { duration: Math.round((300 + i * 40) * sp) + 1, delay: Math.round(220 * sp), easing: "cubic-bezier(.3,1.6,.5,1)", fill: "backwards" }));
      }
      return el;
    };
    /** Chips leave the spot: back to you (win/push/refund) or to the dealer (loss). */
    const collect = (stacks, dir, sp) => {
      const list = stacks.filter((s) => s && s.isConnected);
      if (!list.length) return;
      const tr = table.getBoundingClientRect();
      list.forEach((s, i) => {
        if (reduced() || !root.isConnected) return dropStack(s);
        const r = s.getBoundingClientRect();
        const dy = dir === "dealer" ? tr.top + tr.height * 0.2 - r.top : tr.bottom + 10 - r.top;
        const delay = Math.round(i * 70 * sp);
        const an = s.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${dir === "dealer" ? 40 : -16}px, ${dy.toFixed(1)}px) scale(.7)`, opacity: 0 }], { duration: Math.round(520 * sp) + 1, delay, easing: "cubic-bezier(.55,0,.75,.35)", fill: "forwards" });
        settle(an, 520 * sp + delay).then(() => dropStack(s));
      });
    };

    // ---------------------------------------------------------------- badges, captions, stamp
    const setTot = (el, text, cls) => {
      const changed = el.textContent !== text;
      el.textContent = text;
      el.className = "bj-tot" + (cls ? " " + cls : "");
      if (changed && text && !reduced() && root.isConnected) el.animate([{ transform: "scale(1.45)" }, { transform: "scale(1)" }], { duration: 300, easing: "cubic-bezier(.2,1.8,.4,1)" });
    };
    const totText = (cards, final) => {
      if (!cards.length) return ["", ""];
      const s = score(cards);
      if (s.best > 21) return [String(s.best), "bust"];
      if (s.best === 21) return [cards.length === 2 ? "BJ" : "21", "gold"];
      return [s.soft && !final ? `${s.hard}/${s.best}` : String(s.best), ""];
    };
    // "7/17" only while the choice is still yours (or for the dealer's lone upcard ace);
    // once you stand or double your hand reads as the single total the contract scores.
    const paintTotals = (final = false) => {
      const [pt, pc] = hand.orphan ? [hand.pc.length ? "?" : "", ""] : totText(hand.pc, final || hand.done);
      setTot(ptot, pt, pc);
      const [dt, dc] = totText(hand.dc, final || hand.dc.length > 1);
      setTot(dtot, dt, dc);
    };
    const pillSet = (text, mode) => {
      pillMode = mode;
      pill.className = `bj-pill bj-on bj-pm-${mode}`;
      pillTxt.textContent = text;
      mid.classList.add("bj-talk");
    };
    const pillOff = () => {
      pillMode = "";
      pill.className = "bj-pill";
      mid.classList.remove("bj-talk");
    };
    /** Narrate what the table is doing (only things that are actually happening). */
    const say = (text) => {
      pillSet(text, "call");
      if (!reduced() && root.isConnected) pill.animate([{ opacity: 0, transform: "translate(-50%, -30%) scale(.92)" }, { opacity: 1, transform: "translate(-50%, -50%) scale(1)" }], { duration: 220, easing: "ease-out" });
    };
    // A short form of the Shell's own bet status (the full line stays in the controls).
    const waitText = () => {
      const t = shell.st.textContent || "";
      let m = t.match(/drand round (\d+) \(~(\d+)s\)/);
      if (m) return `Dealing · ~${m[2]}s`;
      if ((m = t.match(/drand round (\d+) is out/))) return "Settling…";
      if (/^(Bet|Play) signed/.test(t)) return "Dealing…";
      return "Placing your play…";
    };
    const pillWait = () => pillSet(waitText(), "wait");
    const stopBeat = () => {
      clearInterval(beat);
      beat = 0;
    };
    const startBeat = () => {
      stopBeat();
      beat = setInterval(() => {
        if (!root.isConnected) return cleanup();
        const els = [...root.querySelectorAll(".bj-pending, .bj-think")];
        if (!els.length) return;
        snd("blackjack.wait");
        // a glow, not a movement, so it stays under reduced motion: the heartbeat always has a visual
        for (const e of els) e.querySelector(".bj-back")?.animate([
          { boxShadow: "0 6px 14px rgba(0,0,0,.5)" },
          { boxShadow: "0 0 0 3px rgba(198,240,0,.9), 0 0 30px 6px rgba(198,240,0,.55)", offset: 0.22 },
          { boxShadow: "0 6px 14px rgba(0,0,0,.5)" },
        ], { duration: 720, easing: "ease-out" });
      }, 1150);
    };
    const showStamp = (kind, title, sub, sp) => {
      stamp.className = `bj-stamp bj-on bj-s-${kind}`;
      stamp.textContent = "";
      const b = document.createElement("b");
      b.textContent = title;
      stamp.append(b);
      if (sub) {
        const s = document.createElement("span");
        s.textContent = sub;
        stamp.append(s);
      }
      snd("blackjack.stamp");
      if (!reduced() && sp) stamp.animate([
        { transform: "translate(-50%, -50%) rotate(-16deg) scale(2.6)", opacity: 0 },
        { transform: "translate(-50%, -50%) rotate(-6deg) scale(.9)", opacity: 1, offset: 0.65 },
        { transform: "translate(-50%, -50%) rotate(-8deg) scale(1)", opacity: 1 },
      ], { duration: Math.max(140, Math.round(420 * sp)), easing: "cubic-bezier(.3,0,.45,1)" });
    };
    const clearOutcome = () => {
      stamp.className = "bj-stamp";
      stamp.textContent = "";
      pHand.className = "bj-hand";
      dHand.className = "bj-hand";
      pwho.textContent = "You";
      pillOff();
    };

    // ---------------------------------------------------------------- state
    const save = () => {
      try {
        if (!hand.active) return localStorage.removeItem(STORE);
        localStorage.setItem(STORE, JSON.stringify({ v: 1, pc: hand.pc, dc: hand.dc, orphan: hand.orphan, nd: hand.noDouble, dealChips: hand.dealChips, dealWei: String(hand.dealWei), dblWei: String(hand.dblWei), player: hand.player, seed: suitSeed }));
      } catch {}
    };
    const load = () => {
      try {
        const s = JSON.parse(localStorage.getItem(STORE));
        return s && s.v === 1 && Array.isArray(s.pc) && Array.isArray(s.dc) && (s.orphan || s.pc.length >= 2) ? s : null;
      } catch { return null; }
    };
    /** The contract's own blackjackCard(rand, i), recomputed from the settled random value. */
    const cardAt = (rand, i) => {
      try {
        const X = api.E;
        return Number(BigInt(X.keccak256(X.solidityPacked(["bytes32", "uint256"], [rand, i]))) % 13n) + 1;
      } catch { return 0; }
    };
    // The Shell scores every bet on its own stake, so for the bets that settle nothing (a
    // deal or hit that leaves the hand open, a bet handed back) or whose hand stake this
    // page never saw, it is asked to stay quiet through its own `quiet` path (this table
    // voices those itself); addHist (called right after) puts things back.
    const hush = () => {
      if (shell.auto) return;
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
    // r.stake -> the hand's whole stake for the Shell's celebrate() only (see reveal);
    // unstake() puts the real on-chain stake back (addHist, or the next task at the latest).
    const realStake = new WeakMap();
    const unstake = (r) => {
      if (!r || !realStake.has(r)) return;
      r.stake = realStake.get(r);
      realStake.delete(r);
    };
    const restake = (r, wei) => {
      if (!r || realStake.has(r)) return;
      realStake.set(r, r.stake);
      r.stake = typeof r.stake === "bigint" ? wei : String(wei);
      setTimeout(() => unstake(r), 0);
    };
    const resetTable = (msg) => {
      gen++;
      sweep(1);
      collect([...spot.querySelectorAll(".bj-stack")], "player", 0.6);
      clearOutcome();
      hand = fresh();
      holeEl = null;
      paintTotals();
      save();
      sync();
      if (msg) say(msg);
    };
    const sync = () => {
      if (cleaned) return;
      const busy = shell.inflight > 0, live = hand.active;
      root.classList.toggle("bj-live", live);
      root.classList.toggle("bj-busy", busy);
      btn[0].hidden = live;
      btn[1].hidden = btn[2].hidden = btn[3].hidden = !live;
      btn[0].disabled = busy;
      btn[1].disabled = btn[2].disabled = busy;
      btn[3].disabled = busy || !canDouble();
      btn[3].title = live && !dblBlocked() && !dblOk() ? "This play is below the minimum to double" : "";
      if (!busy) btn.forEach((b) => b.classList.remove("bj-chosen"));
      shell.playBtn.disabled = live || busy;
      dnote.hidden = !(live && holeEl && holeEl.isConnected);
    };

    // ---------------------------------------------------------------- the game
    const game = {
      key: "blackjack", auto: false, concurrent: false,
      maxMult: () => 2.5,
      // A double stakes the deal's net (see dblWei), never the live input; hit and stand stake nothing.
      stakeOverride: () => (action === 0 ? null : action === 3 ? chipStr(dblWei()) : "0"),
      params: () => E(api, ["uint256"], [action]),

      anticipate(n, turbo) {
        const a = action, sp = turbo ? 0.4 : 1;
        const P = { n, action: a, ph: [], els: [], chips: [], up: null, dead: false, ready: null };
        pend = P;
        stopBeat();
        pillOff();
        P.ready = (async () => {
          if (a === 0) {
            gen++;
            sweep(sp);
            collect([...spot.querySelectorAll(".bj-stack")], lastDir, 0.5); // a quick re-deal: last hand's chips
            lastDir = "player";
            clearOutcome();
            hand = fresh();
            hand.dealChips = String(shell.stake.value || "");
            hand.player = api.S?.player || null;
            holeEl = null;
            suitSeed = Math.floor(Math.random() * 4);
            paintTotals();
            P.chips.push(addStack("bet", toWei(hand.dealChips), sp, "player"));
            snd("blackjack.chips", 4);
            await sleep(Math.round(220 * sp));
            // you, dealer, you, then the dealer's placeholder (no card behind it yet)
            for (const w of ["p", "d", "p", "h"]) {
              if (P.dead) return;
              const el = mkCard({ hole: w === "h" });
              if (w !== "h") el.classList.add("bj-pending");
              if (w === "p") P.ph.push(el);
              else if (w === "d") P.up = el;
              else holeEl = el;
              P.els.push(el);
              dealTo(w === "p" ? pHand : dHand, el, sp);
              snd("deal");
              await sleep(Math.round(170 * sp));
            }
          } else if (a === 1 || a === 3) {
            if (a === 3) {
              P.chips.push(addStack("dbl", dblWei(), sp, "player"));
              snd("blackjack.chips", 5);
              await sleep(Math.round(240 * sp));
              if (P.dead) return;
            }
            const el = mkCard({ side: a === 3 });
            el.classList.add("bj-pending");
            P.ph.push(el);
            P.els.push(el);
            dealTo(pHand, el, sp);
            snd("deal");
          } else {
            pwho.textContent = "You · stand";
            pHand.classList.add("bj-stood");
            holeEl?.classList.add("bj-think");
            hand.done = true;
            paintTotals();
            snd("blackjack.stand");
          }
          await sleep(Math.round(380 * sp));
          if (!P.dead && pend === P && !cleaned) {
            pillWait();
            startBeat();
          }
        })();
        sync();
      },

      async reveal(r, n, turbo) {
        const P = pend && pend.n === n ? pend : null;
        if (P) await P.ready.catch(() => {});
        stopBeat();
        if (pend === P) pend = null;
        const on = root.isConnected && !cleaned;
        const sp = on ? (turbo ? 0.34 : 1) * (reduced() ? 0.6 : 1) : 0;
        const T = (ms) => sleep(Math.round(ms * sp));
        const a = P ? P.action : action;
        const det = Array.isArray(r?.details) ? r.details : [];
        const cardsEv = det.filter((d) => d && d.event === "BlackjackCards");
        const res = det.find((d) => d && d.event === "BlackjackResult");
        const staked = big(r?.stake), paid = big(r?.payout);
        pillOff();

        // ---- nothing dealt: the contract handed the stake back or the hand had already ended
        if (!cardsEv.length && !res) {
          const left = P ? P.els : [];
          if (left.length) snd("blackjack.retract");
          left.forEach((el) => retract(el, sp || 1));
          if (a === 0) {
            if (P) collect(P.chips, "player", sp || 1);
            // The contract hands a deal back only when a hand is already open on-chain (opened
            // in another tab, or while this page was away): let you finish that hand.
            hand = paid > 0n ? { ...fresh(), active: true, orphan: true, player: api.S?.player || null } : fresh();
            holeEl = null;
            paintTotals();
          } else if (P && a === 3) {
            collect(P.chips, "player", sp || 1);
            hand.noDouble = true; // the contract handed the double back: it can't be doubled now
          }
          if (a === 2) {
            pHand.classList.remove("bj-stood");
            pwho.textContent = "You";
            holeEl?.classList.remove("bj-think");
            hand.done = false;
            paintTotals();
          }
          if (a !== 0 && !(a === 3 && paid > 0n)) {
            // hit/stand (or a double paying nothing back) on a hand that is no longer open
            resetTable(`No cards dealt: that hand had already ended${paid > 0n ? ` · ${api.chips(paid)} returned` : ""}`);
          } else if (hand.orphan && hand.active) {
            say(`A hand is still open · ${api.chips(paid)} returned · Hit or Stand`);
          } else {
            say(paid > 0n ? `No cards dealt · ${api.chips(paid)} returned` : "No cards dealt");
          }
          save();
          hush();
          sync();
          return;
        }

        if (a === 0) hand.dealWei = staked;
        if (a === 3) { hand.dblWei = staked; hand.doubled = true; }
        if (a === 2 || a === 3) hand.done = true;

        const showP = async (c) => {
          let el = P ? P.ph.shift() : null;
          if (!el || !el.isConnected) {
            el = mkCard({ side: a === 3 });
            dealTo(pHand, el, sp || 1);
            snd("deal");
            await T(330);
          }
          setFace(el, c, hand.pc.length, "p");
          hand.pc.push(c);
          const s = score(hand.pc);
          snd("blackjack.flip", stepOf(s.best));
          await flipUp(el, sp);
          paintTotals();
          if (s.best === 21 && !hand.orphan) snd("blackjack.21");
          await T(200);
        };
        const showUp = async (c) => {
          let el = P ? P.up : null;
          if (P) P.up = null;
          if (!el || !el.isConnected) {
            el = mkCard();
            dealTo(dHand, el, sp || 1, holeEl);
            snd("deal");
            await T(330);
          }
          setFace(el, c, 0, "d");
          hand.dc = [c];
          snd("blackjack.flip", stepOf(val(c)));
          await flipUp(el, sp);
          paintTotals();
          await T(200);
        };
        // The dealer's whole hand from a settle: [upcard, second card, ...draws].
        let dealerPlayed = false;
        const dealerPlays = async (dcs) => {
          dealerPlayed = true;
          say("Dealer's turn");
          let start = 0;
          if (hand.dc.length) {
            start = 1;
            if (hand.dc[0] !== dcs[0]) {
              // keep the felt equal to the chain, whatever happened before
              const first = dHand.querySelector(".bj-card:not(.bj-hole)");
              if (first) setFace(first, dcs[0], 0, "d");
              hand.dc[0] = dcs[0];
              paintTotals();
            }
          }
          for (let i = start; i < dcs.length; i++) {
            const c = dcs[i];
            if (i === 0) {
              await showUp(c);
              continue;
            }
            if (i === 1 && holeEl && holeEl.isConnected) {
              holeEl.classList.add("bj-think");
              await T(520);
              setFace(holeEl, c, 1, "d");
              hand.dc.push(c);
              snd("blackjack.flip", stepOf(score(hand.dc).best));
              await flipUp(holeEl, sp);
              holeEl = null;
            } else {
              say(i === 1 ? "Dealer draws a second card" : `Dealer draws on ${score(hand.dc).best}`);
              shoe.classList.add("bj-peek");
              snd("blackjack.peek");
              await T(i >= 2 ? 400 : 300);
              shoe.classList.remove("bj-peek");
              const el = mkCard();
              dealTo(dHand, el, sp || 1);
              snd("deal");
              await T(310);
              setFace(el, c, i, "d");
              hand.dc.push(c);
              snd("blackjack.flip", stepOf(score(hand.dc).best));
              await flipUp(el, sp);
            }
            sync();
            paintTotals();
            await T(200);
          }
          const s = score(hand.dc);
          say(hand.dc.length === 2 && s.best === 21 ? "Dealer has blackjack" : s.best > 21 ? `Dealer busts with ${s.best}` : `Dealer stands on ${s.best}`);
          await T(200);
        };

        for (const d of cardsEv) {
          const pcs = (Array.isArray(d.playerCards) ? d.playerCards : []).map(Number);
          const dcs = (Array.isArray(d.dealerCards) ? d.dealerCards : []).map(Number);
          if (pcs.length === 2 && dcs.length === 1) {
            await showP(pcs[0]);
            await showUp(dcs[0]);
            await showP(pcs[1]);
          } else {
            for (const c of pcs) await showP(c);
            if (dcs.length === 1 && !hand.dc.length) await showUp(dcs[0]);
            else if (dcs.length) await dealerPlays(dcs);
          }
        }
        // a face-down card the result did not use goes back to the shoe
        if (P) [...P.ph, ...(P.up ? [P.up] : [])].forEach((el) => retract(el, sp || 1));

        // ---- the hand is still open: your move
        if (!res) {
          hand.active = true;
          paintTotals();
          say(canDouble() ? "Your move · Hit, Stand or Double" : "Your move · Hit or Stand");
          save();
          hush();
          sync();
          return;
        }

        // ---- settled
        hand.active = false;
        const Pt = Number(res.playerTotal), Dt = Number(res.dealerTotal), gamePay = big(res.payout);
        let dealerBJ = hand.dc.length === 2 && score(hand.dc).best === 21;
        if (a === 0 && Pt === 21) {
          // Player blackjack: the contract checks the dealer's second card right now
          // (blackjackCard(rand, 3)); show it only if it agrees with the settled result.
          say("Dealer checks for blackjack…");
          holeEl?.classList.add("bj-think");
          await T(650);
          dealerBJ = Dt === 21;
          const up = hand.dc[0], hc = r?.rand ? cardAt(r.rand, 3) : 0;
          if (hc && up && holeEl && holeEl.isConnected && (score([up, hc]).best === 21) === dealerBJ) {
            setFace(holeEl, hc, 1, "d");
            hand.dc.push(hc);
            snd("blackjack.flip", stepOf(score(hand.dc).best));
            await flipUp(holeEl, sp);
            holeEl = null;
          } else {
            holeEl?.classList.remove("bj-think");
          }
          say(dealerBJ ? "Dealer has blackjack too" : "Dealer has no blackjack");
          await T(220);
        }
        // The dealer drew nothing this hand (you went over 21): its placeholder never had a
        // card behind it, so it slides back into the shoe instead of ever showing a rank.
        if (holeEl && holeEl.isConnected) {
          const el = holeEl;
          holeEl = null;
          snd("blackjack.retract");
          retract(el, sp || 1);
          if (Pt > 21) say("Bust · the dealer draws nothing");
        }

        let kind;
        if (gamePay === 0n) kind = Pt > 21 ? "bust" : dealerBJ ? "dealerbj" : "lose";
        else if (Pt === Dt) kind = "push";
        else if (a === 0 && Pt === 21) kind = "bj";
        else kind = Dt > 21 ? "dbust" : "win";
        const win = kind === "bj" || kind === "win" || kind === "dbust";

        paintTotals(true);
        // the badges always end on the settled totals, even if this page missed a card
        const totCls = (t) => (t > 21 ? "bust" : t === 21 ? "gold" : "");
        if (hand.orphan || !hand.pc.length || score(hand.pc).best !== Pt) setTot(ptot, String(Pt), totCls(Pt));
        if (dealerPlayed && score(hand.dc).best !== Dt) setTot(dtot, String(Dt), totCls(Dt));
        if (dealerBJ && hand.dc.length < 2) setTot(dtot, "BJ", "gold");

        // The Shell celebrates every settled bet on r.stake. A deal that settles at once (a
        // natural) carries the hand's whole stake, so that is already right. A settling
        // hit/stand carries none, and a double only the extra stake (a win would read as ~4x
        // and a push as a win, with the win jingle and sparks), so for those r.stake is set to
        // the hand's whole stake (deal + double) just for the Shell's celebrate() and handed
        // back in addHist, before api.record() sees it: one celebration, the true multiple.
        const known = hand.dealWei > 0n; // false only for a hand recovered without its deal
        const handStake = hand.dealWei + hand.dblWei;
        const shellSpeaks = staked > 0n && a === 0;
        const rescore = !shellSpeaks && known;
        const bannerShows = (shellSpeaks && paid > staked) || (rescore && paid > handStake);
        const amt = api.chips(paid);
        const capped = paid < gamePay;
        const vs = `${Pt} vs ${Dt}`;
        const title = { bj: "BLACKJACK!", win: "NICE SEND", dbust: "DEALER BUSTS", push: "PUSH", lose: "DEALER TAKES IT", dealerbj: "DEALER BLACKJACK", bust: "BUST" }[kind];
        let sub = {
          bj: "3 to 2 back", win: vs, dbust: `Dealer ${Dt}`,
          push: Pt === 21 && Dt === 21 && a === 0 ? "Blackjack vs blackjack" : vs,
          lose: vs, dealerbj: `${Pt} vs blackjack`, bust: `${Pt} is over 21`,
        }[kind];
        if (capped) sub += ` · ${amt} back`;
        else if (win && !bannerShows) sub += ` · +${amt}`;
        else if (kind === "push") sub += ` · ${amt} back`;

        pHand.classList.remove("bj-stood");
        pwho.textContent = hand.doubled ? "You · doubled" : "You";
        pHand.classList.add(kind === "bj" ? "bj-gold" : win ? "bj-won" : kind === "push" ? "bj-push" : kind === "bust" ? "bj-bust" : "bj-lost");
        dHand.classList.add(win ? "bj-lost" : kind === "push" ? "bj-push" : "bj-won");
        showStamp(kind, title, sub, sp);
        if (on && kind === "bust") {
          shake(pHand, 9, 380);
          snd("blackjack.bust");
        }
        if (on && kind === "dbust") shake(dHand, 10, 420);
        if (on && win) {
          if (kind === "bj") {
            const s = spot.getBoundingClientRect();
            burst(s.left + s.width / 2, s.top + s.height / 2, "coin", 12, 0.7);
          }
          if (paid > 0n) {
            const have = spot.querySelectorAll(".bj-chip").length;
            addStack("pay", 0, sp || 1, "dealer", Math.max(2, Math.min(9, Math.round(have * (kind === "bj" ? 1.5 : 1)))));
            snd("blackjack.chips", 6);
          }
        }
        await T(130);
        if (on && !shellSpeaks && !rescore) {
          // stake unknown (a hand recovered from the chain): voice it here, amount is on the stamp
          snd(win ? "win" : kind === "push" ? "push" : "lose");
          if (win) {
            const b = pHand.getBoundingClientRect();
            burst(b.left + b.width / 2, b.top + b.height / 2, "spark", 26, 0.8);
          }
        }
        // chips leave the felt a moment later: to you on a win or push, to the dealer otherwise
        const g0 = gen, dir = win || kind === "push" ? "player" : "dealer";
        lastDir = dir;
        setTimeout(() => {
          if (gen !== g0 || cleaned || !root.isConnected) return;
          const stacks = [...spot.querySelectorAll(".bj-stack")];
          if (!stacks.length) return;
          collect(stacks, dir, 1);
          snd("blackjack.chips", 3);
        }, Math.round(1700 * Math.max(sp, 0.4)));

        if (known) histFor.set(r, { stake: String(handStake), payout: String(paid) });
        save();
        sync();
        await T(220);
        // last, so nothing awaits between this and the Shell's celebrate()
        if (rescore) {
          restake(r, handStake);
          if (!on) hush(); // left the table: no banner
        } else if (!shellSpeaks) hush();
      },

      abort(n) {
        const P = pend && pend.n === n ? pend : null;
        stopBeat();
        pillOff();
        const a = P ? P.action : action;
        // the dealer's pre-check says "invalid play for this game", an on-chain skip "invalid for this game"
        const why = String(shell.st.textContent || "");
        const refused = /invalid ((bet|play) )?for this game/i.test(why);
        // the pre-check's "best case exceeds the pool cap", an on-chain skip's "over the pool cap"
        const overCap = /pool cap/i.test(why);
        if (P) {
          P.dead = true;
          pend = null;
          if (P.els.length) snd("blackjack.retract");
          P.els.forEach((el) => retract(el, 1));
          collect(P.chips, "player", 0.7);
          if (P.action === 0) {
            holeEl = null;
            hand = fresh();
            paintTotals();
          }
          if (P.action === 2) {
            pHand.classList.remove("bj-stood");
            pwho.textContent = "You";
            holeEl?.classList.remove("bj-think");
            hand.done = false;
            paintTotals();
          }
        }
        if (refused && a === 0 && Number(shell.stake.value) > 0) {
          // The contract only refuses a deal with a stake when a hand is already open
          // (a reload mid-hand, or another tab): let you finish it.
          hand = { ...fresh(), active: true, orphan: true, player: api.S?.player || null };
          say("A hand is still open · Hit or Stand to finish it");
        } else if ((refused || overCap) && a === 3 && hand.active) {
          // A refused double does not prove the hand is over (the stake may simply not fit,
          // or its best case may not fit the pool cap): keep it open without the double; a
          // refused hit or stand would then clear it.
          hand.noDouble = true;
          say("Double not accepted · Hit or Stand");
        } else if (refused && a !== 0) {
          resetTable("That hand already ended · deal a new one");
        } else if (P) {
          say("Play not placed");
        }
        save();
        sync();
      },
    };

    const shell = new Shell({ ctl, board, api, game, label: "Deal 🃏" });
    const fireOrig = shell.fire.bind(shell);
    const addHist0 = shell.addHist.bind(shell);
    const dispose0 = shell.dispose.bind(shell);
    // Space and the Play button deal; H / S / D act on the open hand.
    shell.fire = () => {
      if (hand.active || shell.inflight) return;
      action = 0;
      const p = fireOrig();
      p?.finally(sync);
      return p;
    };
    // One history chip per finished hand: its whole stake (deal + double) against its payout.
    shell.addHist = (r) => {
      unhush();
      unstake(r); // before api.record(r), which the Shell calls next
      const x = histFor.get(r);
      if (x) addHist0(x);
    };
    const act = (a) => {
      if (!hand.active || shell.inflight) return;
      if (hand.player && api.S?.player && hand.player.toLowerCase() !== String(api.S.player).toLowerCase()) {
        resetTable("That hand belonged to another account");
        return;
      }
      if (a === 3 && !canDouble()) return;
      action = a;
      btn[a].classList.add("bj-chosen");
      fireOrig()?.finally(sync);
      sync();
    };
    btn.forEach((b, a) => (b.onclick = (e) => {
      if (e.detail) b.blur(); // a mouse click shouldn't leave Space bound to this button
      if (a === 0) shell.fire();
      else act(a);
    }));
    const keys = (e) => {
      if (!root.isConnected) return cleanup();
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "")) return;
      const k = { KeyH: 1, KeyS: 2, KeyD: 3 }[e.code];
      if (!k || !hand.active || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      act(k);
    };
    addEventListener("keydown", keys);
    const mo = new MutationObserver(() => {
      if (pillMode === "wait") pillTxt.textContent = waitText();
    });
    mo.observe(shell.st, { childList: true, characterData: true, subtree: true });
    const ro = new ResizeObserver(() => {
      // mirrors the CSS short-board layout (@container gbj max-height 268px), where the
      // narration sits in the top band: the Shell's history strip then keeps to its left
      root.classList.toggle("bj-short", root.clientHeight > 0 && root.clientHeight <= 268);
      fit(pHand);
      fit(dHand);
    });
    ro.observe(table);
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      stopBeat();
      removeEventListener("keydown", keys);
      mo.disconnect();
      ro.disconnect();
    }
    shell.dispose = () => {
      cleanup();
      dispose0();
    };

    // Resume a hand that was still open when this page was last left.
    const saved = load();
    if (saved) {
      const ok = (c) => c >= 1 && c <= 13;
      hand = {
        ...fresh(), active: true, orphan: !!saved.orphan, noDouble: !!saved.nd,
        pc: saved.pc.map(Number).filter(ok), dc: saved.dc.map(Number).filter(ok),
        dealChips: String(saved.dealChips ?? ""), dealWei: big(saved.dealWei), dblWei: big(saved.dblWei), player: saved.player || null,
      };
      suitSeed = (Number(saved.seed) || 0) % 4;
      hand.pc.forEach((c, i) => pHand.append(faceUp(c, i, "p")));
      hand.dc.forEach((c, i) => dHand.append(faceUp(c, i, "d")));
      if (hand.dc.length === 1) {
        holeEl = mkCard({ hole: true });
        dHand.append(holeEl);
      }
      const w = hand.dealWei > 0n ? hand.dealWei : toWei(hand.dealChips);
      if (w > 0n) addStack("bet", w, 1, "player");
      fit(pHand);
      fit(dHand);
      paintTotals();
      say(hand.orphan ? "Your hand is still open · Hit or Stand" : "Your hand is still open · your move");
    }
    sync();
    return shell;
  },
};

export default blackjack;
