// Send Poker, a test version (owner, 2026-12-01): No-Limit Hold'em at live tables against other members, on SendArcade's poker
// rules, played by the server (lib/poker/table.mjs, /api/poker/*). Members sit at the Send Power tables; signed out, the free tables
// play with the free stack. This screen lists the tables, follows one (a long poll on its version), and sends your moves.
// Leaving the screen stands you up: a hand you are in folds when your turn comes, and your stack goes back when it ends.
import { play } from "../sfx.js";

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const SUITS = [["♣", "clubs", 0], ["♦", "diamonds", 1], ["♥", "hearts", 1], ["♠", "spades", 0]];
const STREETS = ["Before the flop", "The flop", "The turn", "The river"];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const n = (x) => Number(x || 0).toLocaleString("en-US");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cardHTML(k, small) {
  if (k == null) return `<span class="pk-card back${small ? " sm" : ""}" aria-label="a face-down card"></span>`;
  const r = RANKS[k % 13], [glyph, word, red] = SUITS[Math.floor(k / 13)];
  return `<span class="pk-card${red ? " red" : ""}${small ? " sm" : ""}" aria-label="${r} of ${word}"><b>${r}</b><i>${glyph}</i></span>`;
}
async function call(path, body) {
  let res, j = {};
  try {
    res = await fetch(path, body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
    j = await res.json();
  } catch { return { ok: false, error: "Could not reach the site. Try again." }; }
  return res.ok ? Object.assign({ ok: true }, j) : { ok: false, status: res.status, error: j.error || "That did not go through." };
}

const poker = {
  key: "poker", icon: "♠️", tag: "Live tables", rtp: "Live tables · 1% of a hand that sees a flop stays with the Arcade",
  blurb: "Hold'em against other members at live tables, with your Send Power. A test version.",
  mount({ ctl, board, api }) {
    const S = { alive: true, tables: [], cur: null, view: null, v: 0, ctrl: null, at: 0, signedIn: !!api.S.player, seen: 0, lastNo: 0, myTurn: false };
    ctl.innerHTML = `
      <div class="pk-panel" id="pkLobby">
        <h3 class="pk-h">Tables</h3>
        <ol class="pk-tables" id="pkTables"></ol>
        <label>Sit down with (Send Power)<input type="number" id="pkBuy" min="100" max="1000" step="10" inputmode="numeric"></label>
        <button class="btn go" type="button" id="pkSit" title="Take a seat at this table">Take a seat</button>
        <p class="muted small" id="pkWho"></p>
      </div>
      <div class="pk-panel" id="pkSeat" hidden>
        <div class="pk-turn" id="pkTurn" hidden><span id="pkTurnT">Your turn</span><span class="pk-bar"><i id="pkBar"></i></span></div>
        <div class="pk-moves" id="pkMoves">
          <button class="btn ghost" type="button" data-a="fold" title="Fold this hand">Fold</button>
          <button class="btn go" type="button" data-a="call" id="pkCall" title="Check or call">Check</button>
          <label class="pk-raise">Raise to<input type="number" id="pkTo" inputmode="numeric"><input type="range" id="pkRange" aria-label="Raise to"></label>
          <div class="pk-row"><button class="btn gold" type="button" data-a="raise" id="pkRaise" title="Raise to this amount">Raise</button>
          <button class="btn gold" type="button" data-a="allin" title="Put your whole stack in">All-in</button></div>
        </div>
        <p class="muted small" id="pkWait"></p>
        <button class="btn ghost sm" type="button" id="pkLeave" title="Stand up and take your stack back">Stand up</button>
      </div>
      <p class="pk-msg" id="pkMsg" role="status" aria-live="polite"></p>
      <p class="muted small pk-note">A test version: the server deals from a freshly shuffled deck each hand. A turn lasts 25 seconds, then you check if it is free or fold; two turns run out in a row and you stand up after the hand.</p>`;
    board.innerHTML = `<div class="pk-felt" id="pkFelt">
        <div class="pk-mid"><div class="pk-tname" id="pkName"></div><div class="pk-boardcards" id="pkBoard"></div>
          <div class="pk-middle" id="pkMiddle"></div><div class="pk-status" id="pkStatus" aria-live="polite"></div></div>
        <div class="pk-seats" id="pkSeats"></div>
      </div>
      <div class="pk-last" id="pkLast" aria-live="polite"></div>`;
    const $ = (id) => ctl.querySelector("#" + id) || board.querySelector("#" + id);
    const msg = (t, bad) => { const m = $("pkMsg"); m.textContent = t || ""; m.classList.toggle("bad", !!bad); };

    /* ---- the tables ---- */
    const mine = (t) => (S.signedIn ? t.kind === "real" : t.kind === "free");
    function paintTables() {
      const ol = $("pkTables"); ol.textContent = "";
      for (const t of S.tables) {
        const li = document.createElement("li");
        li.innerHTML = `<button type="button" class="pk-t${t.id === S.cur ? " on" : ""}" title="Look at this table"><b></b><span></span></button>`;
        li.querySelector("b").textContent = t.name + (t.kind === "free" ? " · free" : "");
        li.querySelector("span").textContent = `${t.sb}/${t.bb} · ${t.taken} of ${t.nSeats} seated${t.playing ? " · playing" : ""}`;
        li.querySelector("button").onclick = () => { if (t.id !== S.cur) { play("select"); follow(t.id); } };
        ol.append(li);
      }
      paintSitBox();
    }
    function paintSitBox() {
      const t = S.tables.find((x) => x.id === S.cur), sit = $("pkSit"), who = $("pkWho"), buy = $("pkBuy");
      if (!t) return;
      buy.min = t.minBuy; buy.max = t.maxBuy;
      if (!buy.value) buy.value = String(Math.min(t.maxBuy, Math.max(t.minBuy, Math.floor(Number(api.maxFor() / 10n ** 18n) / 10) * 10 || t.minBuy)));
      sit.hidden = false; buy.parentElement.hidden = false;
      if (mine(t)) {
        who.textContent = t.kind === "free" ? "Free table: you sit down with free Send Power from this browser’s free stack." : "Send Power table: your stack leaves your Send Power while you sit, and comes back when you stand up.";
        sit.textContent = "Take a seat"; sit.onclick = sitDown;
      } else if (t.kind === "real") {
        who.textContent = "Send Power tables are for members. Sign up or sign in to sit here; signed out, the free tables are open to you.";
        sit.textContent = "Sign in to sit here"; sit.onclick = () => api.askSignIn(); buy.parentElement.hidden = true;
      } else {
        who.textContent = "Free tables are for visitors who are not signed in. You can watch; your seat is at a Send Power table.";
        sit.hidden = true; buy.parentElement.hidden = true;
      }
    }
    async function loadTables() {
      const j = await call("/api/poker/lobby");
      if (!S.alive || !j.ok) return;
      S.tables = j.tables; S.signedIn = j.signedIn;
      if (!S.cur) follow(j.at || (S.tables.find(mine) || S.tables[0]).id);
      paintTables();
    }
    async function sitDown() {
      const t = S.tables.find((x) => x.id === S.cur), amt = String($("pkBuy").value || "").trim();
      if (!/^\d+$/.test(amt)) return msg("Sit down with a whole amount of Send Power.", true);
      $("pkSit").disabled = true; msg("");
      const j = await call("/api/poker/sit", { id: t.id, buyIn: amt });
      $("pkSit").disabled = false;
      if (!j.ok) { play("error"); if (j.status === 401 && t.kind === "real") api.askSignIn(); return msg(j.error, true); }
      play("coin"); S.buyIn = Number(amt);
      if (j.balance != null) api.setPoints(j.balance);
      apply(j);
    }

    /* ---- one table, followed by a long poll ---- */
    function follow(id) { S.cur = id; S.v = 0; S.view = null; if (S.ctrl) S.ctrl.abort(); paintTables(); }
    async function pollLoop() {
      while (S.alive) {
        if (!S.cur) { await sleep(300); continue; }
        const id = S.cur, ctrl = (S.ctrl = new AbortController());
        try {
          const r = await fetch(`/api/poker/table?id=${encodeURIComponent(id)}&v=${S.v}`, { credentials: "same-origin", signal: ctrl.signal });
          if (!S.alive) return;
          if (id !== S.cur) continue;
          if (!r.ok) { await sleep(r.status === 429 ? 5000 : 2000); continue; }
          apply(await r.json());
        } catch { if (!S.alive) return; if (id === S.cur) await sleep(1500); }
      }
    }
    function apply(v) {
      if (!v || v.id !== S.cur) return;
      const was = S.view, wasMine = !!(was && was.you), myTurnBefore = S.myTurn;
      S.view = v; S.v = v.v; S.at = performance.now();
      const t = S.tables.find((x) => x.id === v.id);
      if (t) { t.taken = v.seats.filter(Boolean).length; t.playing = !!v.hand; }
      if (v.stood && v.stood.at !== S.seen) {   // you stood up (or were stood up): your stack went back
        S.seen = v.stood.at;
        api.record({ game: "poker", stake: BigInt(v.stood.buyIn) * 10n ** 18n, payout: BigInt(v.stood.stack) * 10n ** 18n });
        msg(v.stood.missed ? `Two turns ran out, so you stood up: ${n(v.stood.stack)} Send Power went back.` : `You stood up: ${n(v.stood.stack)} Send Power went back.`);
        if (v.balance != null) api.setPoints(v.balance); else refreshBalance();
      }
      if (wasMine && !v.you && !v.stood) refreshBalance();
      S.myTurn = !!(v.you && v.you.moves);
      if (S.myTurn && !myTurnBefore) play("open");
      if (v.last && v.last.no !== S.lastNo) { if (S.lastNo) play(v.last.nets.some((x) => x.net > 0 && v.you && x.seat === v.you.seat) ? "coin" : "lock"); S.lastNo = v.last.no; }
      paint();
    }
    async function refreshBalance() { const j = await call("/api/poker/lobby"); if (S.alive && j.ok && j.balance != null) api.setPoints(j.balance); }

    /* ---- painting ---- */
    function paint() {
      const v = S.view; if (!v) return;
      const me = v.you ? v.you.seat : -1, H = v.hand;
      $("pkLobby").hidden = me >= 0; $("pkSeat").hidden = me < 0;
      $("pkName").textContent = `${v.name} · ${v.sb}/${v.bb}`;
      $("pkBoard").innerHTML = H ? [0, 1, 2, 3, 4].map((i) => (H.board[i] != null ? cardHTML(H.board[i]) : '<span class="pk-card slot" aria-hidden="true"></span>')).join("") : "";
      $("pkMiddle").textContent = H ? `In the middle: ${n(H.middle)} Send Power` : "";
      $("pkStatus").textContent = H ? STREETS[H.street] : v.waiting ? "Waiting for a second player to sit down" : v.nextIn != null ? "Next hand in a moment" : "";
      const seats = $("pkSeats"); seats.textContent = "";
      const base = me >= 0 ? me : 0;
      for (let s = 0; s < v.nSeats; s++) {
        const x = v.seats[s], pos = (s - base + v.nSeats) % v.nSeats, el = document.createElement("div");
        el.className = `pk-seat p${pos}`;
        if (!x) { el.classList.add("empty"); el.innerHTML = '<span class="pk-open">Open seat</span>'; seats.append(el); continue; }
        const turn = H && H.toAct === s, state = x.folded ? "Folded" : x.allIn ? "All-in" : x.leaving ? "Standing up" : !x.inHand && H ? "Next hand" : turn ? (x.you ? "Your turn" : "Thinking…") : "";
        el.classList.toggle("you", x.you); el.classList.toggle("turn", !!turn); el.classList.toggle("out", !!x.folded || (!x.inHand && !!H));
        const cards = x.inHand ? (x.cards ? x.cards.map((c) => cardHTML(c, true)).join("") : x.folded ? "" : cardHTML(null, true) + cardHTML(null, true)) : "";
        el.innerHTML = `<div class="pk-cards">${cards}</div><div class="pk-plate"><b></b><span class="pk-stack">${n(x.stack)}</span><span class="pk-state">${esc(state)}</span></div>
          ${v.button === s ? '<span class="pk-btn" title="The button">D</span>' : ""}${H && H.sb === s ? '<span class="pk-blind">SB</span>' : ""}${H && H.bb === s ? '<span class="pk-blind">BB</span>' : ""}
          ${x.bet ? `<span class="pk-in" title="Put in this round">${n(x.bet)}</span>` : ""}`;
        el.querySelector(".pk-plate b").textContent = x.you ? `${x.name} (you)` : x.name;
        seats.append(el);
      }
      paintLast(v);
      paintMoves(v);
    }
    function paintLast(v) {
      const L = v.last, el = $("pkLast");
      if (!L) { el.textContent = ""; return; }
      const lines = L.middles.map((m) => `${m.to.map(esc).join(" and ")} take${m.to.length > 1 ? "" : "s"} ${n(m.amount)}`);
      const shown = L.shown.map((x) => `<span class="pk-shown"><b>${esc(x.name)}</b> ${x.cards.map((c) => cardHTML(c, true)).join("")} ${esc(x.hand)}</span>`).join("");
      el.innerHTML = `<div class="pk-lh">Hand ${L.no}: ${lines.join(" · ")}${L.kept ? ` · ${n(L.kept)} stays with the Arcade` : ""}</div>${shown ? `<div class="pk-showrow">${shown}</div>` : ""}`;
    }
    function paintMoves(v) {
      const m = v.you && v.you.moves, wait = $("pkWait");
      $("pkTurn").hidden = !m; $("pkMoves").hidden = !m;
      const me = v.you && v.seats[v.you.seat];
      wait.textContent = !v.you ? "" : me && me.leaving ? "You stand up when this hand ends." : m ? "" : v.hand && me && me.inHand ? (me.folded ? "You folded: the next hand is coming." : "Waiting for the others.") : v.waiting ? "Waiting for a second player to sit down." : "You are in from the next hand.";
      if (!m) return;
      $("pkCall").textContent = m.check ? "Check" : `Call ${n(m.call)}`;
      $("pkCall").dataset.a = m.check ? "check" : "call";
      const to = $("pkTo"), range = $("pkRange");
      $("pkRaise").disabled = !m.raise; to.disabled = !m.raise; range.disabled = !m.raise;
      if (m.raise) {
        to.min = range.min = m.minTo; to.max = range.max = m.maxTo; range.step = v.bb;
        if (!(Number(to.value) >= m.minTo && Number(to.value) <= m.maxTo)) to.value = range.value = m.minTo;
      }
    }
    const tick = setInterval(() => {
      const v = S.view; if (!v || !v.hand || !v.you || !v.you.moves) return;
      const left = Math.max(0, v.hand.turnLeft - (performance.now() - S.at));
      $("pkTurnT").textContent = `Your turn · ${Math.ceil(left / 1000)} s`;
      $("pkBar").style.width = `${(left / 25000) * 100}%`;
    }, 250);
    $("pkRange").oninput = () => { $("pkTo").value = $("pkRange").value; };
    $("pkTo").oninput = () => { $("pkRange").value = $("pkTo").value; };
    ctl.querySelectorAll("#pkMoves [data-a]").forEach((b) => (b.onclick = async () => {
      const a = b.dataset.a, body = { id: S.cur, action: a };
      if (a === "raise") body.to = String($("pkTo").value || "");
      ctl.querySelectorAll("#pkMoves button").forEach((x) => (x.disabled = true));
      const j = await call("/api/poker/act", body);
      ctl.querySelectorAll("#pkMoves button").forEach((x) => (x.disabled = false));
      if (!j.ok) { play("error"); return msg(j.error, true); }
      play(a === "fold" ? "tap" : "select"); msg(""); apply(j);
    }));
    $("pkLeave").onclick = async () => {
      $("pkLeave").disabled = true;
      const j = await call("/api/poker/leave", { id: S.cur });
      $("pkLeave").disabled = false;
      if (!j.ok) return msg(j.error, true);
      if (j.you) msg("You stand up when this hand ends; your stack goes back then.");
      apply(j);
    };

    const lobbyTimer = setInterval(() => { if (!S.view || !S.view.you) loadTables(); }, 10000);
    const standUp = () => { if (S.view && S.view.you) try { fetch("/api/poker/leave", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: S.cur }) }); } catch {} };
    addEventListener("pagehide", standUp);
    loadTables().then(pollLoop);
    return {
      dispose() {
        standUp();
        S.alive = false; if (S.ctrl) S.ctrl.abort();
        clearInterval(tick); clearInterval(lobbyTimer); removeEventListener("pagehide", standUp);
      },
    };
  },
};

export default poker;
