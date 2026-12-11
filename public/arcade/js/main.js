// The Arcade on sendrh.com (owner, 2026-11-29: "Fork the SendArcade code and make it the Arcade tab … Make it so that
// people can only gamble with their Send Power for right now"). SendArcade's nine games, and Send Poker's live tables (2026-12-01), (./games/, its Shell and sounds) on a
// host of the site's own, in place of SendArcade's wallet app: the stake is Send Power, and every play is one request to
// /api/arcade/play, where the server takes the stake, draws the random value, plays the game (lib/arcade.js) and pays back in
// one transaction. The games count in an 18-decimal unit, as on SendArcade: 1 Send Power = 10^18 here, and a stake is always
// whole Send Power.
// This page is a frame of /arcade: signing in happens on that page (it opens its sign-in dialog and reloads this frame).
// Free play (owner, 2026-11-30): signed out, the plays use this browser's free stack of Send Power (server.js arcadeFreePlayIn);
// once the visitor has an account with verified $SEND holdings, "Make it real" adds it (up to a cap) to their Send Power, once.
import { GAMES } from "./games/index.js";
import * as sfx from "./sfx.js";

const $ = (id) => document.getElementById(id);
// in the Arcade page's frame (always, on the site) the page above already says what this is: the frame opens on the games
if (window.parent !== window) document.documentElement.classList.add("framed");
const ONE = 10n ** 18n;
const S = { cfg: null, balance: 0n, player: null, free: null, poolCap: 10n ** 60n, shell: null };

/* ---- amounts: Send Power ⇄ the games' unit ---- */
const sp = (wei) => BigInt(wei) / ONE;
function compact(wei) {
  const n = sp(wei), neg = n < 0n, a = neg ? -n : n;
  const f = (v, d, s) => { const x = Number(v) / d; return (x >= 100 ? Math.floor(x) : Math.floor(x * 10) / 10).toLocaleString("en-US") + s; };
  const t = a >= 10n ** 12n ? f(a, 1e12, "T") : a >= 10n ** 9n ? f(a, 1e9, "B") : a >= 10n ** 6n ? f(a, 1e6, "M") : a >= 10n ** 4n ? f(a, 1e3, "K") : a.toLocaleString("en-US");
  return (neg ? "-" : "") + t;
}
const full = (wei) => sp(wei).toLocaleString("en-US");
// "1500", "1,500", "12.5K", "3.2M" → whole Send Power in the games' unit (a fraction is dropped: Send Power is whole)
function chipsToWei(text) {
  const s = String(text ?? "").trim().replace(/[,_\s]/g, "");
  if (s === "") return 0n;
  const m = s.match(/^(\d+\.?\d*|\.\d+)([kmbt])?$/i);
  if (!m) throw new Error(`"${text}" is not an amount`);
  const [ip, fp = ""] = m[1].split(".");
  const zeros = { k: 3, m: 6, b: 9, t: 12 }[(m[2] || "").toLowerCase()] || 0;
  const whole = BigInt((ip || "0") + (fp + "0".repeat(zeros)).slice(0, zeros));
  return whole * ONE;
}

/* ---- the host the games talk to (the shape SendArcade's app.js gave them) ---- */
const api = {
  S, unit: "Send Power",
  chips: compact, chipsToWei,
  maxFor: () => S.balance,
  coder: { encode: (types, vals) => JSON.stringify({ t: types, v: vals.map(function norm(v) { return Array.isArray(v) ? v.map(norm) : typeof v === "boolean" ? v : String(typeof v === "number" ? Math.trunc(v) : v); }) }) },
  record(r) { feedAdd(r); },
  // Send Poker (a live table, not one play a request): the Send Power the server says you have now, and the site's sign-in
  setPoints(points) {
    setBalance(BigInt(points) * ONE);
    if (!S.player && S.free) { S.free.points = points; S.free.started = true; paintFree(); }
  },
  askSignIn: () => askSignIn(),
  async bet(gameKey, stakeText, params) {
    if (!S.player && !S.free) { askSignIn(); throw new Error("Sign in to play: the Arcade plays with your Send Power"); }
    let stake;
    try { stake = sp(chipsToWei(stakeText)); } catch (e) { throw new Error(e.message); }
    let res, j;
    try {
      res = await fetch("/api/arcade/play", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: gameKey, stake: stake.toString(), params: params || "" }) });
      j = await res.json();
    } catch { throw new Error("Could not reach the site: nothing was played. Try again."); }
    if (res.status === 401) { S.player = null; paintMe(); askSignIn(); }
    if (!res.ok || j.error) throw new Error(j && j.error ? j.error : "That play did not go through: nothing was taken.");
    setBalance(BigInt(j.balance) * ONE);
    if (j.free && S.free) { S.free.points = j.balance; S.free.started = true; paintFree(); }
    if (j.settled) toast(`Your open ${j.settled.game} round was settled first: ${j.settled.paid.toLocaleString("en-US")} Send Power back`, 4200);
    j.game = gameKey;
    return j;
  },
};

/* ---- the page ---- */
function toast(msg, ms = 2600) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}
function setBalance(wei) {
  S.balance = wei < 0n ? 0n : wei;
  $("balAmt").textContent = full(S.balance);
  $("balAmt").title = full(S.balance) + " Send Power";
  try { window.parent.postMessage({ type: "arcade:points", points: Number(sp(S.balance)) }, location.origin); } catch {}
}
function askSignIn() { try { window.parent.postMessage({ type: "arcade:signin" }, location.origin); } catch {} }
function askSignUp() { try { window.parent.postMessage({ type: "arcade:signup" }, location.origin); } catch {} }
function paintMe() {
  const free = !S.player && !!S.free;
  $("bal").hidden = !S.player && !free;
  $("bal").classList.toggle("is-free", free);
  $("balLabel").textContent = free ? "Free Send Power" : "Your Send Power";
  $("signinBtn").hidden = !!S.player;
  $("feedNote").textContent = S.player ? "" : "Free play: your plays show here while this page is open.";
  paintFree();
}
/* The strip under the header: signed out, what the free stack is and how it becomes real; signed in with this browser's stack still
   free, the button that makes it real (or what is missing first) */
function paintFree() {
  const el = $("freeStrip"), f = S.free;
  const n = (x) => Number(x || 0).toLocaleString("en-US");
  if (!f || (S.player && !f.claimable && !f.madeReal)) { el.hidden = true; el.textContent = ""; return; }
  el.hidden = false;
  if (!S.player) {
    el.innerHTML = '<span class="fs-ico" aria-hidden="true">🎁</span><span class="fs-t"></span><button class="btn go sm" type="button" id="fsGo">Sign up</button>';
    el.querySelector(".fs-t").innerHTML = "You’re playing with <b>" + n(f.points) + " free Send Power</b>" + (f.madeReal ? ". This browser’s free stack was already made real once: it’s just for fun now." : ". Sign up and verify your $SEND holdings, and up to <b>" + n(f.cap) + "</b> of it becomes real Send Power.");
    el.querySelector("#fsGo").onclick = askSignUp;
    return;
  }
  if (f.madeReal) { el.hidden = true; return; }
  el.innerHTML = '<span class="fs-ico" aria-hidden="true">🎁</span><span class="fs-t"></span><button class="btn go sm" type="button" id="fsGo">Make it real</button>';
  el.querySelector(".fs-t").innerHTML = "<b>" + n(f.points) + " free Send Power</b> from playing signed out on this browser. " + (f.verified ? "Make up to <b>" + n(f.cap) + "</b> of it real Send Power, once." : "Verify your $SEND holdings on your profile, then make up to <b>" + n(f.cap) + "</b> of it real.");
  el.querySelector("#fsGo").onclick = makeReal;
}
async function makeReal() {
  const b = $("fsGo"); if (b) b.disabled = true;
  let res, j;
  try { res = await fetch("/api/arcade/free/claim", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}" }); j = await res.json(); }
  catch { toast("Could not reach the site. Try again."); if (b) b.disabled = false; return; }
  if (res.ok && j.ok) {
    S.free = Object.assign({}, S.free, { claimable: false, madeReal: true, points: 0 });
    setBalance(BigInt(j.points || 0) * ONE);
    toast(Number(j.amount).toLocaleString("en-US") + " free Send Power is now real Send Power 🎉", 4200);
    sfx.play("open"); paintFree();
    return;
  }
  if (j && j.needVerify) {
    $("freeStrip").querySelector(".fs-t").innerHTML = "Verify your $SEND holdings first: link the wallet that holds them on <a href=\"/profile\" target=\"_top\">your profile</a>. Your free Send Power waits on this browser.";
  } else toast((j && j.error) || "That did not go through. Try again.", 4200);
  if (b) b.disabled = false;
}
const nameOf = (key) => (S.cfg.games.find((g) => g.key === key) || {}).name || (key === "sendygg" ? "Sendy.GG sports" : key);
function feedRow(game, stake, payout) {
  const li = document.createElement("li"), won = BigInt(payout) > BigInt(stake);
  li.className = won ? "won" : "lost";
  li.innerHTML = '<div class="r1"><span></span><span></span></div>';
  li.querySelector(".r1 span").textContent = nameOf(game);
  li.querySelector(".r1 span:last-child").textContent = `${compact(stake)} → ${compact(payout)} SP`;
  return li;
}
function feedAdd(r) {
  if (!r || !r.game || (BigInt(r.stake) === 0n && BigInt(r.payout) === 0n)) return;   // a step of a round that pays nothing yet
  const list = $("feedList");
  list.prepend(feedRow(r.game, r.stake, r.payout));
  while (list.children.length > 50) list.lastChild.remove();
}
async function loadHistory() {
  if (!S.player) return;
  try {
    const j = await (await fetch("/api/arcade/history", { credentials: "same-origin" })).json();
    const list = $("feedList"); list.textContent = "";
    for (const p of (j.plays || [])) if (p.stake || p.payout) list.append(feedRow(p.game, BigInt(p.stake) * ONE, BigInt(p.payout) * ONE));
  } catch {}
}

function renderLobby() {
  const lobby = $("lobby"); lobby.textContent = "";
  for (const g of GAMES) {
    const meta = S.cfg.games.find((x) => x.key === g.key); if (!meta) continue;
    const a = document.createElement("a");
    a.className = "card"; a.href = `#/play/${meta.key}`;
    // every game is in beta testing (owner, 2026-12-02): each card says so beside its tag
    a.innerHTML = '<span class="tags"><span class="tag"></span><span class="tag beta">Beta</span></span><span class="icon" aria-hidden="true"></span><h3></h3><p></p><p class="rtp-line"></p>';
    a.querySelector(".tag").textContent = g.tag; a.querySelector(".icon").textContent = g.icon;
    a.querySelector("h3").textContent = meta.name; a.querySelector("p").textContent = g.blurb; a.querySelector(".rtp-line").textContent = g.rtp;
    lobby.append(a);
  }
}
function route() {
  const m = location.hash.match(/^#\/play\/([\w-]+)/);
  S.shell?.dispose?.(); S.shell = null;
  document.body.classList.toggle("playing", !!m);
  document.body.classList.remove("feed-open");
  const stage = $("stage");
  const g = m && GAMES.find((x) => x.key === m[1]), meta = g && S.cfg.games.find((x) => x.key === g.key);
  if (!g || !meta) {
    if (m) location.hash = "#/";
    $("hero").hidden = false; $("lobby").hidden = false; stage.hidden = true; stage.textContent = "";
    return;
  }
  $("hero").hidden = true; $("lobby").hidden = true; stage.hidden = false;
  stage.innerHTML = `<div class="stage-head">
      <a class="btn ghost sm" href="#/">← All games</a><h2></h2><span class="beta-pill" title="This game is in beta testing: it may change, and something may not work as it should">Beta</span><span class="rtp"></span>
      <span class="grow"></span>
      <button class="btn ghost sm" id="feedBtn" type="button" title="Your plays" aria-label="Your plays">📜</button>
      <button class="btn ghost sm" id="fsBtn" type="button" title="Full screen" aria-label="Full screen">⛶</button>
    </div>
    <div class="stage-body"><div class="controls" id="ctl"></div><div class="board" id="board"></div></div>`;
  stage.querySelector("h2").textContent = `${g.icon} ${meta.name}`;
  stage.querySelector(".rtp").textContent = g.rtp;
  $("fsBtn").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {}));
  $("feedBtn").onclick = () => document.body.classList.toggle("feed-open");
  S.shell = g.mount({ ctl: $("ctl"), board: $("board"), meta, api });
  sfx.play("open");
  if (S.cfg.open && S.cfg.open[g.key]) toast(`You have a ${meta.name} round open: starting a new one settles it as it stands first`, 4200);
}

function paintMute() { const m = sfx.isMuted(); $("muteBtn").textContent = m ? "🔇" : "🔊"; $("muteBtn").setAttribute("aria-pressed", String(m)); }
$("muteBtn").onclick = () => { sfx.setMuted(!sfx.isMuted()); paintMute(); };
$("signinBtn").onclick = () => (S.free ? askSignUp() : askSignIn());

async function boot() {
  try { S.cfg = await (await fetch("/api/arcade/config", { credentials: "same-origin" })).json(); }
  catch { $("lobby").innerHTML = '<p class="muted">The Arcade could not load just now. Reload the page to try again.</p>'; return; }
  S.player = S.cfg.me ? S.cfg.me.username : null;
  S.free = S.cfg.free || null;
  setBalance(BigInt(S.cfg.me ? S.cfg.me.points : S.free ? S.free.points : 0) * ONE);
  paintMe(); paintMute(); renderLobby(); loadHistory();
  addEventListener("hashchange", route);
  route();
}
boot();
