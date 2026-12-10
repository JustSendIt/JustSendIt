// Send Chess (owner, 2026-12-09): chess against another player, each with the same Send Power on the game, played by the server
// (lib/chess/, /api/chess/*). Members play members for Send Power; signed out, visitors play each other with the free stack.
// This screen lists the games, follows one (a long poll on its version) and sends your moves. It holds no rules of its own:
// the server says which moves are legal, whose move it is and how a game ended.
import { play } from "../sfx.js";

const ONE = 10n ** 18n;
const FILES = "abcdefgh";
const NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const n = (x) => Number(x || 0).toLocaleString("en-US");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const START = "rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR";

/* the pieces: this site's own drawings, one set of shapes filled light or dark */
const BASE = '<path d="M24 90h52v-7c0-3-3-6-7-6H31c-4 0-7 3-7 6z"/>';
const SHAPES = {
  p: '<circle cx="50" cy="31" r="13"/><rect x="36" y="43" width="28" height="7" rx="3.5"/><path d="M41 50h18c0 11 5 18 11 27H30c6-9 11-16 11-27z"/>',
  r: '<path d="M28 18h10v8h7v-8h10v8h7v-8h10v20H28z"/><path d="M34 38h32l3 39H31z"/>',
  n: '<path d="M34 77c0-9 3-16 10-24l-9 5c-4 3-9 3-12-1-2-3-1-6 1-9l14-23 3-13 9 9c14 3 24 14 24 33v23z"/><circle class="cs-ink" cx="41" cy="35" r="2.6"/>',
  b: '<circle cx="50" cy="13" r="5"/><path d="M50 18c11 9 17 19 17 29 0 9-7 14-17 14s-17-5-17-14c0-10 6-20 17-29z"/><path class="cs-cut" d="M55 31l-9 12"/><path d="M40 61h20l8 16H32z"/>',
  q: '<path d="M20 34l11 28h38l11-28-11 13-4-21-7 19-8-22-8 22-7-19-4 21z"/><circle cx="20" cy="31" r="4.5"/><circle cx="35" cy="23" r="4.5"/><circle cx="50" cy="20" r="4.5"/><circle cx="65" cy="23" r="4.5"/><circle cx="80" cy="31" r="4.5"/><path d="M33 62h34l3 15H30z"/>',
  k: '<path d="M46 6h8v8h8v8h-8v10h-8V22h-8v-8h8z"/><path d="M28 44c0-8 10-12 22-12s22 4 22 12c0 6-3 12-6 18H34c-3-6-6-12-6-18z"/><path d="M34 62h32l4 15H30z"/>',
};
const pieceHTML = (ch) => `<svg class="cs-pc ${ch < "a" ? "w" : "b"}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${SHAPES[ch.toLowerCase()]}${BASE}</svg>`;
const pieceName = (ch) => (ch < "a" ? "white " : "black ") + NAMES[ch.toLowerCase()];
const clockText = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };

async function call(path, body) {
  let res, j = {};
  try {
    res = await fetch(path, body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
    j = await res.json();
  } catch { return { ok: false, error: "Could not reach the site. Try again." }; }
  return res.ok ? Object.assign({ ok: true }, j) : { ok: false, status: res.status, error: j.error || "That did not go through." };
}

const chess = {
  key: "chess", icon: "♟️", tag: "Player against player", rtp: "Player against player · 1% of a decided game stays with the Arcade",
  blurb: "Chess against another player, each with the same Send Power on the game. Checkmate takes it.",
  mount({ ctl, board, api }) {
    const S = { alive: true, lobby: null, cur: null, view: null, v: 0, ctrl: null, at: 0, sel: null, promo: null, busy: false, told: null, armed: 0, plies: -1, focus: null, gone: null };
    ctl.innerHTML = `
      <div class="cs-panel" id="csLobby">
        <h3 class="cs-h">Open a game</h3>
        <label>Send Power each<select id="csAmt"></select></label>
        <label>Clock for each player<select id="csTime"></select></label>
        <button class="btn go" type="button" id="csOpen" title="Open a game for another player to join">Open a game</button>
        <p class="muted small" id="csWho"></p>
        <h3 class="cs-h">Games to join</h3>
        <ol class="cs-games" id="csOpenList"></ol>
        <h3 class="cs-h">Playing now</h3>
        <ol class="cs-games" id="csLiveList"></ol>
      </div>
      <div class="cs-panel" id="csGame" hidden>
        <p class="cs-turn" id="csTurn" aria-live="polite"></p>
        <button class="btn go" type="button" id="csJoin" title="Join this game for the same Send Power" hidden>Join this game</button>
        <div class="cs-offer" id="csOffer" hidden><span id="csOfferT"></span>
          <div class="cs-row"><button class="btn go" type="button" id="csYes" title="Agree to a draw: each player's Send Power goes back">Agree to a draw</button>
          <button class="btn ghost" type="button" id="csNo" title="Decline the draw and play on">Play on</button></div></div>
        <ol class="cs-moves" id="csMoves" aria-label="The moves so far"></ol>
        <div class="cs-row" id="csActs">
          <button class="btn ghost" type="button" id="csDraw" title="Offer your opponent a draw">Offer a draw</button>
          <button class="btn ghost" type="button" id="csResign" title="Resign this game: it goes to your opponent">Resign</button>
        </div>
        <button class="btn ghost" type="button" id="csCancel" title="Call this game off and take your Send Power back" hidden>Call it off</button>
        <button class="btn ghost sm" type="button" id="csBack" title="Back to the list of games">← Games</button>
      </div>
      <p class="cs-msg" id="csMsg" role="status" aria-live="polite"></p>
      <p class="muted small cs-note">Both players put in the same Send Power. Checkmate, a resignation or a clock that runs out sends both amounts, less the Arcade’s 1%, to the player who takes the game. A draw sends each player their own back. Leaving this screen does not stop your clock.</p>`;
    board.innerHTML = `<div class="cs-wrap" id="csWrap">
        <div class="cs-plate" id="csTop"></div>
        <div class="cs-gridbox"><div class="cs-grid" id="csGrid" role="group" aria-label="The chess board"></div>
          <div class="cs-promo" id="csPromo" hidden><span>Promote to</span><div class="cs-promo-row" id="csPromoRow"></div></div></div>
        <div class="cs-plate" id="csBot"></div>
        <p class="cs-result" id="csResult" aria-live="polite"></p>
      </div>`;
    const $ = (id) => ctl.querySelector("#" + id) || board.querySelector("#" + id);
    const msg = (t, bad) => { const m = $("csMsg"); m.textContent = t || ""; m.classList.toggle("bad", !!bad); };
    const mineNow = () => !!(S.view && (S.view.you === "w" || S.view.you === "b" || S.view.you === "host"));

    /* ---- the board fills what room there is: as wide as the stage, and no taller than it on a wide screen ---- */
    function fit() {
      const box = board.getBoundingClientRect(), wrap = $("csWrap");
      if (!box.width) return;
      const plates = $("csTop").offsetHeight + $("csBot").offsetHeight + $("csResult").offsetHeight + 40;
      const tall = matchMedia("(max-width: 980px)").matches ? Infinity : box.height - plates;
      wrap.style.setProperty("--cs", Math.max(168, Math.floor(Math.min(box.width - 20, tall, 640))) + "px");
    }
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    if (ro) ro.observe(board);
    addEventListener("resize", fit);

    /* ---- the list of games ---- */
    function paintLobby() {
      const L = S.lobby; if (!L) return;
      const amt = $("csAmt"), time = $("csTime"), bal = Number(api.maxFor() / ONE);
      if (!amt.options.length) {
        for (const a of L.amounts) { const o = document.createElement("option"); o.value = String(a); o.textContent = n(a) + " Send Power"; amt.append(o); }
        for (const t of L.times) { const o = document.createElement("option"); o.value = t.id; o.textContent = t.name; time.append(o); }
        amt.value = String(L.amounts.filter((a) => a <= Math.max(bal, L.amounts[0])).find((a) => a >= 100) || L.amounts[0]);
        time.value = (L.times[1] || L.times[0]).id;
      }
      $("csWho").textContent = L.kind === "free"
        ? "Free game: you play another visitor with free Send Power from this browser’s free stack. Members play each other for Send Power."
        : "Your amount leaves your Send Power when you open or join a game, and the result sends it back.";
      const fill = (ol, list, none, label) => {
        ol.textContent = "";
        if (!list.length) { const li = document.createElement("li"); li.className = "cs-none"; li.textContent = none; ol.append(li); return; }
        for (const g of list) {
          const li = document.createElement("li");
          li.innerHTML = '<button type="button" class="cs-g"><b></b><span></span></button>';
          const b = li.querySelector("button");
          b.title = label; b.querySelector("b").textContent = g.status === "open" ? g.host : `${g.white} · ${g.black}`;
          b.querySelector("span").textContent = `${n(g.amount)} Send Power each · ${g.timeName}`;
          b.onclick = () => { play("select"); follow(g.id); };
          ol.append(li);
        }
      };
      fill($("csOpenList"), L.open, "No game is waiting for a player. Open one.", "Look at this game, then join it");
      fill($("csLiveList"), L.playing, "No game is being played right now.", "Watch this game");
    }
    async function loadLobby() {
      const j = await call("/api/chess/lobby");
      if (!S.alive || !j.ok) return;
      S.lobby = j;
      if (j.balance != null && !mineNow()) api.setPoints(j.balance);
      if (!S.cur && j.at) follow(j.at);
      paintLobby();
    }
    async function openGame() {
      $("csOpen").disabled = true; msg("");
      const j = await call("/api/chess/open", { amount: Number($("csAmt").value), time: $("csTime").value });
      $("csOpen").disabled = false;
      if (!j.ok) { play("error"); return msg(j.error, true); }
      play("coin"); S.cur = j.id; S.v = 0; apply(j);
    }
    async function joinGame() {
      $("csJoin").disabled = true; msg("");
      const j = await call("/api/chess/join", { id: S.cur });
      $("csJoin").disabled = false;
      if (!j.ok) { play("error"); if (j.status === 401) api.askSignIn(); if (j.status === 404) back(); return msg(j.error, true); }
      play("coin"); apply(j);
    }

    /* ---- one game, followed by a long poll ---- */
    function follow(id) { S.cur = id; S.v = 0; S.view = null; S.sel = null; S.promo = null; S.plies = -1; if (S.ctrl) S.ctrl.abort(); msg(""); paint(); }
    function back() { S.cur = null; S.view = null; S.v = 0; S.sel = null; S.promo = null; S.plies = -1; if (S.ctrl) S.ctrl.abort(); paint(); loadLobby(); }
    async function pollLoop() {
      while (S.alive) {
        if (!S.cur || S.gone === S.cur) { await sleep(300); continue; }
        const id = S.cur, ctrl = (S.ctrl = new AbortController());
        try {
          const r = await fetch(`/api/chess/game?id=${encodeURIComponent(id)}&v=${S.v}`, { credentials: "same-origin", signal: ctrl.signal });
          if (!S.alive) return;
          if (id !== S.cur) continue;
          if (r.status === 404) { if (S.view && S.view.result) S.gone = id; else { back(); msg("That game is over and gone."); } continue; }
          if (!r.ok) { await sleep(r.status === 429 ? 5000 : 2000); continue; }
          apply(await r.json());
        } catch { if (!S.alive) return; if (id === S.cur) await sleep(1500); }
      }
    }
    function apply(v) {
      if (!v || v.id !== S.cur) return;
      const was = S.view;
      S.view = v; S.v = v.v; S.at = performance.now();
      if (v.balance != null) api.setPoints(v.balance);
      const mine = v.you === "w" || v.you === "b";
      if (was && v.sans.length !== S.plies && S.plies >= 0) play(/x/.test(v.sans[v.sans.length - 1] || "") ? "select" : "tap");
      S.plies = v.sans.length;
      if (v.moves && !(was && was.moves)) { S.sel = null; S.promo = null; if (was) play("open"); }
      if (!v.moves) { S.sel = null; S.promo = null; }
      if (v.result && S.told !== v.id) {   // the game ended: said once, and a player's amounts go on their list of plays
        S.told = v.id;
        if (mine) { api.record({ game: "chess", stake: BigInt(v.amount) * ONE, payout: BigInt(v.result.back || 0) * ONE }); play(v.result.back > v.amount ? "coin" : "lock"); }
      }
      paint();
    }

    /* ---- painting ---- */
    function resultText(v) {
      const r = v.result, name = (c) => (c === "w" ? v.white : v.black).name, foe = (c) => (c === "w" ? "b" : "w");
      if (r.kind === "off") return "Called off before anyone joined.";
      if (r.kind === "mate") return `Checkmate: ${name(r.winner)} takes the game.`;
      if (r.kind === "resign") return `${name(foe(r.winner))} resigned: ${name(r.winner)} takes the game.`;
      if (r.kind === "time") return r.winner ? `${name(foe(r.winner))} ran out of time: ${name(r.winner)} takes the game.` : `${name(v.turn)} ran out of time, but the other side had too little left to checkmate: a draw.`;
      return { stalemate: "Stalemate: a draw.", material: "Too little left on the board to checkmate: a draw.", threefold: "The same position three times: a draw.", fifty: "Fifty moves with no capture or pawn move: a draw.", agreed: "A draw by agreement." }[r.kind] || "The game is over.";
    }
    // what the result did with your Send Power
    function backText(v) {
      const r = v.result;
      if (r.kind === "off" || !r.winner) return `Your ${n(r.back)} Send Power came back.`;
      if (!r.back) return `Your ${n(v.amount)} Send Power went to ${(r.winner === "w" ? v.white : v.black).name}.`;
      return `${n(r.back)} Send Power came to you` + (r.kept ? `: ${n(r.kept)} stays with the Arcade.` : ".");
    }
    // the pieces a side has taken, worked out from what is missing on the board
    function taken(boardStr, white) {
      const want = { p: 8, n: 2, b: 2, r: 2, q: 1 }, out = [];
      for (const t of "qrbnp") {
        const ch = white ? t : t.toUpperCase();   // white takes black pieces
        let have = 0; for (const c of boardStr) if (c === (white ? t : t.toUpperCase())) have++;
        for (let i = have; i < want[t]; i++) out.push(ch);
      }
      return out;
    }
    function plate(el, v, c) {
      const pl = v ? (c === "w" ? v.white : v.black) : null, turn = v && v.status === "playing" && v.turn === c;
      el.className = "cs-plate" + (turn ? " turn" : "") + (pl && pl.you ? " you" : "");
      el.dataset.c = c;
      if (!v) { el.innerHTML = `<span class="cs-dot ${c}" aria-hidden="true"></span><b>${c === "w" ? "White" : "Black"}</b>`; return; }
      if (!pl) {   // a game still waiting: the player who opened it below, an empty place above, and no colours drawn yet
        const here = el.id === "csBot";
        el.innerHTML = `<b>${here ? esc(v.host) + (v.you === "host" ? " (you)" : "") : "Waiting for a player"}</b><span class="cs-clock">${clockText(v.time.base)}</span>`;
        return;
      }
      el.innerHTML = `<span class="cs-dot ${c}" aria-hidden="true"></span><b>${esc(pl.name)}${pl.you ? " (you)" : ""}</b><span class="cs-took" aria-label="${c === "w" ? "White" : "Black"} has taken ${taken(v.board, c === "w").length} pieces">${taken(v.board, c === "w").map(pieceHTML).join("")}</span><span class="cs-clock" data-clock="${c}">${clockText(v.clock[c])}</span>`;
    }
    function paintBoard() {
      const v = S.view, b = v ? v.board : START, flip = !!(v && v.you === "b"), grid = $("csGrid");
      const targets = new Set(v && v.moves && S.sel ? v.moves.filter((m) => m.slice(0, 2) === S.sel).map((m) => m.slice(2, 4)) : []);
      const movable = new Set(v && v.moves ? v.moves.map((m) => m.slice(0, 2)) : []);
      const live = !!(v && v.moves);
      if (grid.contains(document.activeElement)) S.focus = document.activeElement.dataset.sq;
      const hadFocus = grid.contains(document.activeElement);
      if (live && !S.focus) S.focus = [...movable][0] || null;
      let html = "";
      for (let dr = 0; dr < 8; dr++) for (let dc = 0; dc < 8; dc++) {
        const r = flip ? 7 - dr : dr, f = flip ? 7 - dc : dc, i = r * 8 + f, sq = FILES[f] + (8 - r), ch = b[i] === "." ? "" : b[i];
        const cls = ["cs-sq", (r + f) % 2 ? "d" : "l"];
        if (S.sel === sq) cls.push("sel");
        if (targets.has(sq)) cls.push(ch ? "cap" : "hint");
        if (v && v.last && (v.last.from === sq || v.last.to === sq)) cls.push("last");
        if (v && v.check === sq) cls.push("chk");
        if (movable.has(sq)) cls.push("mine");
        const label = sq + (ch ? ": " + pieceName(ch) : ": empty") + (targets.has(sq) ? ", a move you can make" : "");
        html += `<button type="button" class="${cls.join(" ")}" data-sq="${sq}" aria-label="${label}" tabindex="${live && S.focus === sq ? 0 : -1}">${dc === 0 ? `<i class="cs-rk" aria-hidden="true">${8 - r}</i>` : ""}${dr === 7 ? `<i class="cs-fl" aria-hidden="true">${FILES[f]}</i>` : ""}${ch ? pieceHTML(ch) : ""}</button>`;
      }
      grid.innerHTML = html;
      grid.classList.toggle("live", live);
      if (hadFocus && S.focus) { const again = grid.querySelector(`[data-sq="${S.focus}"]`); if (again) again.focus(); }
      const promo = $("csPromo");
      promo.hidden = !S.promo;
      if (S.promo) {
        const white = v.you === "w";
        $("csPromoRow").innerHTML = ["q", "r", "b", "n"].map((p) => `<button type="button" class="cs-pp" data-p="${p}" title="Promote to a ${NAMES[p]}" aria-label="Promote to a ${NAMES[p]}">${pieceHTML(white ? p.toUpperCase() : p)}<span>${NAMES[p][0].toUpperCase() + NAMES[p].slice(1)}</span></button>`).join("");
      }
    }
    function paint() {
      const v = S.view;
      $("csLobby").hidden = !!S.cur; $("csGame").hidden = !S.cur;
      const flip = !!(v && v.you === "b");
      plate($("csTop"), v, flip ? "w" : "b"); plate($("csBot"), v, flip ? "b" : "w");
      paintBoard();
      const res = $("csResult");
      res.textContent = v && v.result ? resultText(v) : "";
      if (!v) { $("csTurn").textContent = S.cur ? "Opening the game…" : ""; $("csJoin").hidden = true; $("csOffer").hidden = true; $("csActs").hidden = true; $("csCancel").hidden = true; $("csMoves").textContent = ""; fit(); return; }
      const mine = v.you === "w" || v.you === "b", turn = $("csTurn");
      turn.classList.toggle("go", !!v.moves);
      if (v.status === "open") turn.textContent = v.you === "host" ? `Waiting for a player to join: ${n(v.amount)} Send Power each, ${v.time.name}.` : `${v.host} is waiting for a player: ${n(v.amount)} Send Power each, ${v.time.name}.`;
      else if (v.status === "playing") turn.textContent = (v.moves ? "Your move" : mine ? "Their move" : (v.turn === "w" ? "White" : "Black") + " to move") + (v.check ? " · check" : "") + ` · ${n(v.amount)} Send Power each`;
      else turn.textContent = v.result.back == null ? "This game is over." : backText(v);
      const canJoin = v.status === "open" && v.you !== "host" && S.lobby && v.kind === S.lobby.kind;
      $("csJoin").hidden = !canJoin; if (canJoin) $("csJoin").textContent = `Join for ${n(v.amount)} Send Power`;
      if (v.status === "open" && v.you !== "host" && S.lobby && v.kind !== S.lobby.kind) msg(S.lobby.kind === "free" ? "This is a Send Power game, for members. Sign in to join it." : "This is a free game, for visitors who are not signed in.");
      const theirs = mine && v.offer && v.offer !== v.you;
      $("csOffer").hidden = !theirs; if (theirs) $("csOfferT").textContent = `${(v.offer === "w" ? v.white : v.black).name} offers a draw.`;
      $("csActs").hidden = !(mine && v.status === "playing");
      const drawBtn = $("csDraw");
      drawBtn.disabled = !v.canOffer; drawBtn.textContent = v.offer && v.offer === v.you ? "Draw offered" : "Offer a draw";
      drawBtn.title = v.canOffer ? "Offer your opponent a draw" : "A draw is offered once a move";
      if (performance.now() > S.armed) $("csResign").textContent = "Resign";
      $("csCancel").hidden = !(v.status === "open" && v.you === "host");
      $("csBack").hidden = (mine && v.status === "playing") || v.you === "host";   // your own game is left by playing it out, or calling it off
      const ol = $("csMoves"); ol.textContent = "";
      for (let i = 0; i < v.sans.length; i += 2) { const li = document.createElement("li"); li.innerHTML = "<b></b><span></span><span></span>"; li.children[0].textContent = i / 2 + 1 + "."; li.children[1].textContent = v.sans[i]; li.children[2].textContent = v.sans[i + 1] || ""; ol.append(li); }
      ol.scrollTop = ol.scrollHeight;
      fit();
    }
    const tick = setInterval(() => {
      const v = S.view; if (!v) return;
      if (v.status === "playing") {
        const el = board.querySelector(`[data-clock="${v.turn}"]`); if (!el) return;
        const left = Math.max(0, v.clock[v.turn] - (performance.now() - S.at));
        el.textContent = clockText(left); el.classList.toggle("low", left < 20000);
      } else if (v.status === "open" && v.you === "host" && v.openLeft != null) {
        const left = Math.max(0, v.openLeft - (performance.now() - S.at));
        $("csTurn").textContent = `Waiting for a player to join: ${n(v.amount)} Send Power each, ${v.time.name}. Called off in ${clockText(left)} if nobody does.`;
      }
    }, 250);

    /* ---- your moves ---- */
    async function send(path, body, sound) {
      if (S.busy) return; S.busy = true;
      const j = await call(path, Object.assign({ id: S.cur }, body));
      S.busy = false;
      if (!j.ok) { play("error"); msg(j.error, true); if (j.status === 404) back(); return; }
      if (sound) play(sound);
      msg(""); apply(j);
    }
    $("csGrid").onclick = (e) => {
      const b = e.target.closest(".cs-sq"), v = S.view; if (!b || !v || !v.moves || S.busy) return;
      const sq = b.dataset.sq;
      if (S.sel && S.sel !== sq) {
        const opts = v.moves.filter((m) => m.slice(0, 2) === S.sel && m.slice(2, 4) === sq);
        if (opts.length === 1) { const m = opts[0]; S.sel = null; paintBoard(); return send("/api/chess/move", { move: m }); }
        if (opts.length > 1) { S.promo = S.sel + sq; paintBoard(); const first = board.querySelector(".cs-pp"); if (first) first.focus(); return; }   // a pawn on the last row: which piece?
      }
      S.promo = null;
      S.sel = S.sel !== sq && v.moves.some((m) => m.slice(0, 2) === sq) ? sq : null;
      if (S.sel) play("tap");
      paintBoard();
    };
    $("csGrid").onkeydown = (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[e.key], at = e.target.closest(".cs-sq");
      if (!step || !at) return;
      const all = [...$("csGrid").children], i = all.indexOf(at), j = i + step;
      if (j < 0 || j > 63 || (Math.abs(step) === 1 && (j >> 3) !== (i >> 3))) return;
      e.preventDefault(); S.focus = all[j].dataset.sq;
      all[i].tabIndex = -1; all[j].tabIndex = 0; all[j].focus();
    };
    $("csPromoRow").onclick = (e) => {
      const b = e.target.closest(".cs-pp"); if (!b || !S.promo) return;
      const m = S.promo + b.dataset.p; S.promo = null; S.sel = null; paintBoard();
      send("/api/chess/move", { move: m });
    };
    $("csOpen").onclick = openGame;
    $("csJoin").onclick = joinGame;
    $("csBack").onclick = () => { play("tap"); back(); };
    $("csCancel").onclick = async () => { await send("/api/chess/cancel", {}, "lock"); if (S.view && S.view.result) msg("Called off: your Send Power went back."); };
    $("csDraw").onclick = () => send("/api/chess/draw", { action: "offer" }, "select");
    $("csYes").onclick = () => send("/api/chess/draw", { action: "accept" }, "lock");
    $("csNo").onclick = () => send("/api/chess/draw", { action: "decline" }, "tap");
    $("csResign").onclick = () => {   // two taps, so one slip does not give the game away
      if (performance.now() < S.armed) { S.armed = 0; return send("/api/chess/resign", {}, "lock"); }
      S.armed = performance.now() + 4000; $("csResign").textContent = "Tap again to resign";
      setTimeout(() => { if (S.alive && performance.now() >= S.armed) $("csResign").textContent = "Resign"; }, 4100);
    };

    const lobbyTimer = setInterval(() => { if (!S.cur) loadLobby(); }, 5000);
    // leaving with a game still waiting for a player calls it off (the Send Power goes back); a game being played goes on, on its clock
    const callOff = () => { const v = S.view; if (v && v.status === "open" && v.you === "host") try { fetch("/api/chess/cancel", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: v.id }) }); } catch {} };
    addEventListener("pagehide", callOff);
    paint();
    loadLobby().then(pollLoop);
    return {
      dispose() {
        callOff();
        S.alive = false; if (S.ctrl) S.ctrl.abort();
        clearInterval(tick); clearInterval(lobbyTimer); removeEventListener("pagehide", callOff); removeEventListener("resize", fit);
        if (ro) ro.disconnect();
      },
    };
  },
};

export default chess;
