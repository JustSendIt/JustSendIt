// The game shell every game plugs into: controls (stake, quick buttons,
// turbo, auto-play), the play pipeline (bets stream while earlier ones
// settle), ordered reveals, celebrations, history strip and keyboard.
import { play } from "./sfx.js";
import { celebrate } from "./fx.js";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const ev = (r, name) => r.details.find((d) => d.event === name);
export const h = (html) => {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};

/** A canvas that always fills `host`, crisp on high-DPI screens. */
export function surface(host, onresize) {
  const cv = document.createElement("canvas");
  host.append(cv);
  const g = cv.getContext("2d");
  const st = { cv, g, w: 1, h: 1 };
  const ro = new ResizeObserver(() => {
    const r = host.getBoundingClientRect();
    const d = Math.min(2, devicePixelRatio || 1);
    cv.width = Math.max(1, r.width * d);
    cv.height = Math.max(1, r.height * d);
    cv.style.width = r.width + "px";
    cv.style.height = r.height + "px";
    g.setTransform(d, 0, 0, d, 0, 0);
    st.w = r.width;
    st.h = r.height;
    onresize?.(st);
  });
  ro.observe(host);
  st.dispose = () => ro.disconnect();
  return st;
}

export class Shell {
  /**
   * game: { key, auto: bool, concurrent: bool, params(): hex, anticipate(n), reveal(r, n, turbo): Promise, label }
   */
  constructor({ ctl, board, api, game, extra = "", label = "Play" }) {
    this.api = api;
    this.game = game;
    this.board = board;
    this.inflight = 0;
    this.chain = Promise.resolve();
    this.auto = null;
    this.turbo = false;
    // Table limits for this game (wei of the chip token), from /api/config. A VIP table hands its own
    // meta in (api.meta); the max is the player's own (lifted by a VIP tier), read live via api.maxFor.
    const meta = api.meta ?? api.S?.cfg?.games?.find((g) => g.key === game.key);
    this.meta = meta;
    this.minWei = BigInt(meta?.minBet ?? "0");
    this.baseMax = BigInt(meta?.maxBet ?? "0");
    const unitName = api.unit ?? "chips";
    // Default stake: 10x the table minimum (still a small bet), else 10 units.
    const defWei = this.minWei > 0n ? this.minWei * 10n : api.chipsToWei("10");
    ctl.innerHTML = `
      ${extra}
      <div class="stake-row">
        <label class="grow">Stake (${unitName}) <span class="muted small" id="stakeEth"></span><input id="stake" type="text" value="${this.plain(defWei)}" inputmode="decimal" autocomplete="off" spellcheck="false"></label>
      </div>
      <div class="seg" id="quick"><button data-m="half">½</button><button data-m="double">2×</button><button data-m="min">Min</button><button data-m="max">Max</button></div>
      <button class="btn go big play" id="play">${label}</button>
      <div class="toggles">
        <label class="tog"><input type="checkbox" id="turbo"> Turbo</label>
        ${game.auto ? `<button class="btn ghost sm" id="autoBtn">Auto</button>` : ""}
      </div>
      ${game.auto ? `<div class="auto" id="autoBox" hidden>
        <label>Plays <input id="autoN" type="number" min="1" max="500" value="25"></label>
        <label>Stop if profit ≥ (${unitName}, 0 = off) <input id="autoWin" type="text" inputmode="decimal" value="0"></label>
        <label>Stop if loss ≥ (${unitName}, 0 = off) <input id="autoLoss" type="text" inputmode="decimal" value="0"></label>
        <button class="btn gold" id="autoGo">Start auto</button>
      </div>` : ""}
      <p class="status" id="st"></p>`;
    this.$ = (s) => ctl.querySelector(s);
    this.stake = this.$("#stake");
    this.st = this.$("#st");
    this.playBtn = this.$("#play");
    // Show the parsed stake back in compact form ("= 12.5K") and flag limits.
    const upd = () => {
      const w = this.stakeWei();
      const el = this.$("#stakeEth");
      if (w === null) return (el.textContent = "(not a number)");
      const lo = this.minWei > 0n && w < this.minWei, hi = this.maxWei > 0n && w > this.maxWei;
      el.textContent = lo ? `(min ${api.chips(this.minWei)})` : hi ? `(max ${api.chips(this.maxWei)})` : `= ${api.chips(w)}`;
      el.classList.toggle("bad", lo || hi);
    };
    this.stake.oninput = upd;
    upd();
    ctl.querySelectorAll("#quick button").forEach((b) => (b.onclick = () => {
      const m = b.dataset.m;
      const cur = this.stakeWei() ?? this.minWei;
      let next = m === "max" ? this.maxStakeWei() : m === "min" ? this.minWei : m === "half" ? cur / 2n : cur * 2n;
      if (this.minWei > 0n && next < this.minWei) next = this.minWei;
      if (this.maxWei > 0n && next > this.maxWei) next = this.maxWei;
      this.stake.value = this.plain(next);
      upd();
      play("chip");
    }));
    this.$("#turbo").onchange = (e) => {
      this.turbo = e.target.checked;
      play("select");
    };
    this.playBtn.onclick = () => this.fire();
    if (game.auto) {
      this.$("#autoBtn").onclick = () => {
        if (this.auto) return this.stopAuto("stopped");
        this.$("#autoBox").hidden = !this.$("#autoBox").hidden;
        play("select");
      };
      this.$("#autoGo").onclick = () => this.startAuto();
    }
    // history strip
    this.hist = h(`<div class="hist" aria-label="Recent results"></div>`);
    board.append(this.hist);
    this.keys = (e) => {
      if (e.code === "Space" && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement?.tagName)) {
        e.preventDefault();
        this.fire();
      }
    };
    addEventListener("keydown", this.keys);
  }

  /** The player's max play here right now (0 = no table max). */
  get maxWei() {
    return this.api.maxFor && this.meta ? this.api.maxFor(this.meta) : this.baseMax;
  }

  dispose() {
    this.disposed = true;
    removeEventListener("keydown", this.keys);
    this.stopAuto();
  }

  /** The stake box parsed to wei (accepts "1500", "12.5K", "3.2M"), or null. */
  stakeWei() {
    try {
      return this.api.chipsToWei(this.stake.value);
    } catch {
      return null;
    }
  }

  /** wei -> plain decimal text the stake box accepts (no grouping, no suffix). */
  plain(wei) {
    const one = this.api.chipsToWei("1");
    const w = BigInt(wei);
    const whole = w / one, frac = w % one;
    if (frac === 0n) return whole.toString();
    const f = (frac * 10000n / one).toString().padStart(4, "0").replace(/0+$/, "");
    return f ? `${whole}.${f}` : whole.toString();
  }

  /** Largest stake whose best case fits the pool cap, the table max and your balance. */
  maxStakeWei() {
    const cap = BigInt(this.api.S.poolCap ?? 0n);
    const bal = BigInt(this.api.S.balance ?? 0n);
    const bestX100 = BigInt(Math.max(100, Math.ceil(((this.game.maxMult?.() ?? 2) || 2) * 100)));
    let m = (cap * 100n) / bestX100;
    if (bal < m) m = bal;
    if (this.maxWei > 0n && this.maxWei < m) m = this.maxWei;
    return m;
  }

  /** Place one bet now (non-blocking): starts the anticipation instantly. */
  fire(paramsOverride) {
    if (this.inflight >= 3) return;
    let params;
    try {
      params = paramsOverride ?? this.game.params();
    } catch (e) {
      this.st.textContent = e.message;
      play("error");
      return;
    }
    const n = ++this.seq;
    this.inflight++;
    play("bet");
    this.game.anticipate?.(n, this.turbo);
    const stakeChips = this.game.stakeOverride?.() ?? this.stake.value;
    const p = this.api.bet(this.game.key, stakeChips, params, (t) => {
      if (this.inflight === 1) this.st.textContent = t;
    });
    // reveals run one after another, in the order the bets were placed
    const reveal = async () => {
      let r;
      try {
        r = await p;
      } catch (e) {
        this.st.textContent = e.message;
        play("error");
        this.game.abort?.(n);
        this.stopAuto("error");
        return null;
      }
      this.st.textContent = "";
      await this.game.reveal(r, n, this.turbo);
      // Progress counts even if you left the game; sights and sounds don't play behind the lobby.
      this.api.record(r, this.board);
      if (this.disposed || !this.board.isConnected) return r;
      celebrate(this.board, r.stake, r.payout, this.api.chips, { quiet: this.turbo && !!this.auto });
      this.addHist(r);
      return r;
    };
    const done = this.game.concurrent ? reveal() : (this.chain = this.chain.then(reveal));
    done.finally(() => this.inflight--);
    return done;
  }
  seq = 0;

  addHist(r) {
    const s = BigInt(r.stake), p = BigInt(r.payout);
    const m = s ? Number(p * 100n / s) / 100 : 0;
    const chip = h(`<span class="hchip ${p > s ? "w" : p > 0n ? "p" : "l"}">${m.toFixed(2)}×</span>`);
    this.hist.prepend(chip);
    while (this.hist.children.length > 14) this.hist.lastChild.remove();
  }

  async startAuto() {
    const n = Math.max(0, Math.min(500, Math.floor(Number(this.$("#autoN").value || 0))));
    let winStop, lossStop;
    try {
      winStop = this.api.chipsToWei(this.$("#autoWin").value || "0");
      lossStop = this.api.chipsToWei(this.$("#autoLoss").value || "0");
    } catch {
      this.st.textContent = "Auto stop amounts must be numbers (e.g. 5000 or 12.5K).";
      play("error");
      return;
    }
    this.auto = { left: n, net: 0n };
    this.$("#autoBtn").textContent = "Stop auto";
    this.$("#autoBox").hidden = true;
    play("open");
    while (this.auto && this.auto.left > 0) {
      if (this.api.limits?.lossLimitHit()) return this.stopAuto("session loss limit reached");
      if (this.inflight >= 3) {
        await sleep(80);
        continue;
      }
      this.auto.left--;
      const d = this.fire();
      if (!d) break;
      d.then((r) => {
        if (!r || !this.auto) return;
        this.auto.net += BigInt(r.payout) - BigInt(r.stake);
        const net = this.auto.net;
        if (winStop > 0n && net >= winStop) this.stopAuto(`profit target hit (+${this.api.chips(net)})`);
        else if (lossStop > 0n && -net >= lossStop) this.stopAuto(`loss limit hit (-${this.api.chips(-net)})`);
      });
      await sleep(this.turbo ? 120 : 350);
    }
    if (this.auto) this.stopAuto("done");
  }

  stopAuto(why) {
    if (!this.auto) return;
    this.auto = null;
    const b = this.$("#autoBtn");
    if (b) b.textContent = "Auto";
    if (why) this.st.textContent = `Auto ${why}.`;
  }
}
