/* ===== New Pairs Radar v2 — the most advanced honest tracker of fresh tokens on Robinhood Chain =====
 * Safety-first: the biggest thing on every row is a RISK health ring, not a gain number.
 * Server owns all risk computation (/api/pairs/new); the client only maps it to pixels, filters/sorts/
 * searches instantly in-memory, remembers your preferences, and refreshes without ever yanking the user.
 * Tons of filters + full on-chain detail + one-tap copy on every address. The radar's rows carry no buy CTA — the
 * list protects, it doesn't funnel. The token DETAIL carries one swap button (swapkit.js; owner, 2026-10-23: "a simple
 * button on every token on-chain details"), under the caveat: it builds a buy for the reader's own wallet to review and
 * sign — a tool beside the read, never a tip; none on a tokenized real-world asset on Robinhood Chain, which has no health score
 * either (owner, 2026-11-03: rwaCountedOf). Honest. CSP-safe: addEventListener only, no inline JS. */
(function () {
  const listEl = document.getElementById('np-list');
  // NOTE: we do NOT early-return when np-list is absent — the render helpers below are also exported as window.NPCard
  // so the Send Wall / profiles can render the exact same full token detail. Only the page WIRING (bottom) is gated on np-list.
  // A branding image that fails to load (CSP block, 404, CDN hiccup) must degrade cleanly. `error` doesn't bubble,
  // so listen in the capture phase and hide just that image — the card keeps its gauge/name and stays intact.
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.classList && t.classList.contains('np-logo-img')) {
      const holder = t.closest('.np-logo, .np-brand-banner, .np-slide-banner');
      if (holder) holder.remove(); else t.remove();
    }
  }, true);
  const statusEl = document.getElementById('np-status');
  const srEl = document.getElementById('np-sr');
  const newbar = document.getElementById('np-newbar');
  // 🎬 Hot Feed refs
  const feedEl = document.getElementById('np-feed');
  const feedTrack = document.getElementById('np-feed-track');
  const feedSr = document.getElementById('np-feed-sr');
  const freshBtn = document.getElementById('np-feed-fresh');
  const feedLive = document.getElementById('np-feed-live');
  let feedObserver = null;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = () => window.prefersReduced && window.prefersReduced();

  // ===== Pin to my wall (global): token addresses the signed-in user has pinned, + one document-level handler that
  // works wherever a token's on-chain detail renders (DEX list, Hot Feed, lookup, Send Call widget, TokenModal popup). =====
  const pinnedTokens = new Set();
  const isPinned = (addr) => pinnedTokens.has(String(addr || '').toLowerCase());
  async function loadPinnedIds() {
    try { const j = await (await fetch('/api/pins/ids', { credentials: 'same-origin' })).json(); pinnedTokens.clear(); (j.ids || []).forEach(a => pinnedTokens.add(String(a).toLowerCase())); } catch {}
  }
  /* A pin button's look and words follow the state: not pinned, it adds; pinned, it says so and how removal works (the
     profile's Remove) — it is not a toggle, so it carries no pressed state. Compact buttons (the runner row, the DEX row)
     are icon-only by design and live in tight action rails; they keep the pin and change only their words. */
  const PIN_TIP_ADD = 'Adds this token to your Conviction Plays — it stays until you remove it from your own profile';
  const PIN_TIP_ON = 'Already one of your Conviction Plays — to take it off, use Remove on your own profile';
  function paintPins(token) {
    const sel = '.np-pin[data-pin="' + (window.CSS && CSS.escape ? CSS.escape(token) : token) + '"]';
    document.querySelectorAll(sel).forEach(b => {
      const on = isPinned(token), sy = b.dataset.sym ? '$' + b.dataset.sym : 'this token';
      b.classList.toggle('is-pinned', on); b.removeAttribute('aria-pressed'); b.setAttribute('data-tip', on ? PIN_TIP_ON : PIN_TIP_ADD);
      if (b.dataset.pinIco) {
        b.title = on ? 'Convicted — one of your Conviction Plays (remove it from your profile)' : 'Convict — pin to your wall';
        b.setAttribute('aria-label', on ? sy + ' is one of your Conviction Plays' : 'Convict ' + sy + ' — pin to your wall');
      } else b.textContent = on ? '💎 A Conviction Play' : '💎 Pin as Conviction Play';
      b.disabled = false;
    });
  }
  loadPinnedIds();
  document.addEventListener('auth:change', loadPinnedIds); // re-sync on login/logout
  // a play removed with the profile's Remove (this page or another): every button for it here goes back to adding it
  document.addEventListener('pins:changed', async (e) => { const t = e.detail && e.detail.token; await loadPinnedIds(); if (t) paintPins(String(t).toLowerCase()); });
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-pin]');
    if (!btn) return;
    e.preventDefault(); e.stopPropagation();
    if (!(window.AUTH && AUTH.user)) { if (window.AUTH) AUTH.open(); return; }
    const token = String(btn.dataset.pin || '').toLowerCase();
    btn.disabled = true;
    if (window.SFX) SFX.play('tap');   // the press itself
    try {
      /* Only ever adds (owner, 2026-10-17: a Conviction Play "stays forever unless the users says to delete" it). This
         button used to take a pin off with one tap, anywhere a token showed — and with it the date and price it was
         convicted at; pinning again started over. Removing is now the profile's Remove, confirmed. What it believes is
         checked with the server first, so a play removed in another tab is not reported as still there. */
      if (isPinned(token)) await loadPinnedIds();
      if (isPinned(token)) {
        if (window.sendToast) sendToast('💎 ' + (btn.dataset.sym ? '$' + btn.dataset.sym : 'This token') + ' is one of your Conviction Plays — it stays until you remove it from your profile.');
        paintPins(token);
        return;
      }
      const body = { token, pair: btn.dataset.pair, symbol: btn.dataset.sym, name: btn.dataset.name };
      if (btn.dataset.logo) body.brand = { imageUrl: btn.dataset.logo };
      const r = await fetch('/api/pins', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { if (window.SFX) SFX.play('error'); if (window.sendToast) sendToast(j.error || 'Could not pin'); btn.disabled = false; return; }
      pinnedTokens.add(token);
      if (window.SFX) SFX.play('success');   // a Conviction Play, on the wall
      if (window.sendToast) sendToast('📌 Pinned $' + (btn.dataset.sym || '') + ' to your wall!');
      paintPins(token);
      document.dispatchEvent(new CustomEvent('pins:changed', { detail: { token } })); // let the public wall's "Conviction Plays" re-render live
    } catch { if (window.SFX) SFX.play('error'); if (window.sendToast) sendToast('Could not update pin'); btn.disabled = false; }
  });

  /* ---------- formatting ---------- */
  function npFmtUsd(n) {
    if (n == null || !isFinite(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(n).toLocaleString('en-US');
  }
  const npNum = (n) => Number(n || 0).toLocaleString('en-US');
  function npCompact(n) {
    n = Number(n); if (!isFinite(n)) return '—';
    if (n >= 1e12) return (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
  }
  function npFmtAge(min) {
    if (min == null) return '—';
    if (min < 60) return min + 'm';
    if (min < 1440) return Math.floor(min / 60) + 'h ' + (min % 60) + 'm';
    return Math.floor(min / 1440) + 'd ' + Math.floor((min % 1440) / 60) + 'h';
  }
  const SUB = '₀₁₂₃₄₅₆₇₈₉';
  function npPrice(n) {
    if (n == null || !isFinite(n)) return '—';
    if (n >= 1) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 4 });
    const m = /^0\.(0*)(\d+)/.exec(n.toFixed(20));
    if (!m) return '$' + n;
    const zeros = m[1].length, digits = m[2].slice(0, 4);
    if (zeros >= 4) return '$0.0' + String(zeros).split('').map(d => SUB[+d]).join('') + digits;
    return '$' + n.toFixed(Math.min(8, zeros + 4));
  }
  function pctPlain(n) { return n == null ? '—' : (Math.round(n * 10) / 10) + '%'; }
  function chgChipHTML(v) {
    if (v == null) return '<span class="np-chg-none">—</span>';
    const up = v >= 0, a = Math.abs(v);
    return '<span class="price-chip ' + (up ? 'up' : 'down') + ' np-chg">' + (up ? '▲' : '▼') + ' ' + (Math.round(a * 10) / 10) + '%<span class="sr-only"> in the last hour</span></span>';
  }
  function shortAddr(a) { return a ? a.slice(0, 6) + '…' + a.slice(-4) : ''; }
  // an address on ONE line, shortened only as much as its box needs: …, then always its last 4 (.addr-fit in styles.css)
  const addrFit = (a) => '<code class="addr-fit" title="' + esc(a) + '"><span class="sr-only">' + esc(a) + '</span><span class="addr-head" aria-hidden="true">' + esc(String(a).slice(0, -4)) + '</span><span class="addr-tail" aria-hidden="true">' + esc(String(a).slice(-4)) + '</span></code>';
  // A pair whose name or symbol never resolved renders as "Unknown Token $???" — an unidentifiable row nobody can
  // act on. The server already withholds these from /api/pairs/new; this is the client's own guard so one can't
  // reach the radar through any other path (a pasted-address lookup included).
  const identified = (p) => !!(p && p.token && p.token.symbol && p.token.symbol !== '???' &&
                               p.token.name && p.token.name !== 'Unknown Token');
  function supplyOf(p) { const raw = p.token.totalSupply; if (raw == null) return null; const n = Number(raw) / Math.pow(10, p.token.decimals || 18); return isFinite(n) ? n : null; }

  /* ---------- triage + flags (server is source of truth; we only present) ---------- */
  const TRI = {
    ok:      { cls: 'np-t-ok',      ico: '🟢', word: 'Looks OK' },
    caution: { cls: 'np-t-caution', ico: '🟡', word: 'Caution' },
    high:    { cls: 'np-t-high',    ico: '🔴', word: 'High risk' },
    avoid:   { cls: 'np-t-avoid',   ico: '☠️', word: 'Avoid' },
    // not a tier: a real-world asset counted on evidence carries no score, so none is derived (rwaCountedOf, below)
    rwa:     { cls: 'np-t-rwa',     ico: '🏛️', word: 'Real-world asset — no health score' },
  };
  function triageOf(p) {
    const r = p.risk || {};
    if (rwaCountedOf(p)) return 'rwa';
    if (TRI[r.triage]) return r.triage;
    if (r.health != null) return r.health >= 70 ? 'ok' : r.health >= 40 ? 'caution' : r.health >= 15 ? 'high' : 'avoid';
    return 'caution';
  }
  // verdict presentation — a perfect 100 reads "Looks Good, Send It 🚀"; everything else uses TRI
  // A token whose liquidity/holder/index data could not be read is NOT a clean bill of health — it is an
  // unknown. Without this it would trip no flags, score 100, and carry the greenest verdict on the site,
  // which would make "we could not check" look identical to "we checked and it is fine".
  const thinData = (p) => !!(p.risk && p.risk.thinData);
  /* What the server could not read for this token, named the way a person would — ONE list, so the verdict's
     caveat (verdictOf), the Safety card's ❓ line and the audit's last row (auditParts) can never disagree about
     what is missing. Plain text — it rides in a title attribute and the spoken line as well as in HTML. */
  function unreadGaps(p) {
    const dk = (p.risk && p.risk.dataKnown) || {}, gaps = [];
    if (!dk.liquidity) gaps.push('the liquidity');
    if (!dk.holders) gaps.push('the holder count');
    if (!dk.concentration) gaps.push('how concentrated it is');
    if (!dk.verified && chainOf(p).slug !== 'solana') gaps.push('whether the contract is verified');   // a Solana program's source is not something this site reads
    if (!dk.snipers) gaps.push(foreignChain(p) ? 'who bought first (block-0 reads are Robinhood Chain only)' : 'who bought first');
    return gaps;
  }
  /* The block-0 test, in one place. "Looks Good, Send It" is only ever given to a token whose FIRST block
     is clean: nobody sniped it, or every block-0 cluster still holds what it took, or those clusters are
     immaterial (under 1% of the float, taken and held). `sniperOk` is null until the scan finishes — not
     checked is not the same as checked and fine, so it withholds the badge rather than granting it. */
  const sniperOk = (p) => !!(p.risk && p.risk.sniperOk === true);
  /* ═══ THE FLOOR THE READER CANNOT LOWER ═══════════════════════════════════════════════════════════
     "Looks Good, Send It" is awarded against the READER'S OWN BAR — that is the whole point of the
     settings, and it is why the tag can now appear at all. But a bar somebody sets for themselves is not
     permission to call a honeypot clean. These are absolute: no setting waives them, no strategy relaxes
     them, and a token carrying any of them can never wear the tag whatever the filters say.

     They are the ones where being wrong is not a matter of taste:
       honeypotSuspect — people are buying and nobody can sell
       dumping         — it is falling off a cliff as you read this
       sniperDump      — the wallets that got in first have already sold into you
       triage avoid    — the risk model's own bottom tier
     and two more that are not flags the server scores:
       thinData        — too little of it was READ to judge (server: not indexed, or no liquidity, or no holder
                         count; on Robinhood Chain also no read of the contract at all) — on EVERY chain (owner, 2026-10-24: "apply the missing data rule on robinhood
                         chain also"; it was off the home chain only from 2026-10-23)
       a held power    — another chain's contract read found something red the score does not count
                         (vendorFacts, below) — Ethereum and Solana only, where GoPlus reads those powers
     They are on the floor for the same reason the others are: no setting can turn a reading that was not
     made into one that passed, or a blacklist into a clean contract. Flags only trip on data we could read,
     so a token whose liquidity or holders were unreadable has fewer ways to lose points — it can score 100
     on nothing. Neither may wear the rocket (or the ✅ tier, or ride the Hot Feed: earnsSendIt and
     meetsYourBar read this same floor). The server's own mirror of the verdict (scanVerdict, server.js) and
     its Hot Feed (qualNow) have always put thin data before the rocket; verdictOf now agrees on every chain
     and names what was not read (unreadGaps) or what was found (vendorFacts) in the chip's caveat. The cost,
     accepted: while the explorer cannot be read, a home-chain 100 shows 🌫️ Not enough data yet instead of
     the rocket (three 100s once did exactly that, which is why the rule was lifted in the first place) —
     an unknown is said as an unknown.
     Everything else — unverified, few holders, thin liquidity, one big wallet, quiet volume, a serial
     deployer, a heavy block-0 — is a judgement the reader is entitled to make for themselves, as long as
     the card keeps saying plainly that it was made. */
  const VERDICT_FLOOR = ['honeypotSuspect', 'dumping', 'sniperDump'];
  function floorBreached(p) {
    if (!p.risk) return true;
    if (thinData(p)) return true;                                   // too little read to judge — every chain (owner, 2026-10-24)
    if (vendorFacts(p).length) return true;                         // a red power the score does not count, still usable — every chain (owner, 2026-10-24)
    if (triageOf(p) === 'avoid') return true;
    return VERDICT_FLOOR.some(k => !!p.risk[k]);
  }
  /* ═══ WHAT THE CONTRACT READ FOUND THAT THE SCORE DOES NOT COUNT (another chain only) ══════════════════
     chainFactsHTML prints each of these as a red row on the Contract card, but none of them has a weight in
     the server's risk model, so a token carrying a blacklist and a pause switch used to score 100, read
     "nothing tripped a flag" under 🚀, and leave the Contract & trust section at "No signal either way yet"
     (PEPE, 2026-10-23: Blacklist yes, Pausable yes, under Looks Good). The score is the server's and is not
     changed here; what changes is that every surface that would have said "nothing found" names these instead —
     the verdict (held back to caution, verdictOf), the flag strip, "Why we say", the audit and the Contract &
     trust section of the breakdown, where each is listed as found and marked as not in the score.
     The keys are lib/multichain.js's own (evmFacts / solFacts / authoritiesRevoked), and only a true counts:
     a null is a reading not made, which the Contract card already says. `say` is a clause for the plain text
     of a title attribute and a spoken line; `src` names who made the reading — GoPlus Security on an EVM chain,
     and on Solana the chain's own node when its mint read answered (chainFacts.program is set only from it). */
  /* Solana's "renounced": chainFacts.authoritiesRevoked (lib/multichain.js) — true when the mint and freeze authorities are
     both gone, false while either is held, null unread; a profile stored before that field derives it from mintable /
     freezable the same way. One helper, so the verdict (vendorFacts) and the ownership lines (ownership) cannot drift. */
  const solRevoked = (f) => f.authoritiesRevoked !== undefined ? f.authoritiesRevoked
    : (f.mintable === false && f.freezable === false) ? true : (f.mintable === true || f.freezable === true) ? false : null;
  /* The red powers, in the order the verdict names them — the SAME list, key for key and word for word, as RED_EVM in
     lib/contractfacts.js (the server's scanVerdict and Hot Feed use it; tests/contractfacts.mjs runs both on the same profiles).
     Owner, 2026-10-24: the rule applies on Robinhood Chain too (its facts are GoPlus's reading of chain 4663, built into the
     profile by the server), and "if a contract is renounced … that negates any functions that may have been written in the
     contract": a power an OWNER calls (OWNER_GATED) is neutralised once ownership sits at a dead address — unless GoPlus reads
     a way to take ownership back or a hidden owner, which makes the renounce not real. The rest stay red whatever the owner. */
  const VENDOR_EVM = [
    ['honeypot', 'Honeypot', 'a buy goes through and a sell does not'],
    ['cannotSellAll', 'Cannot sell all at once', 'a holder cannot sell a whole balance in one go'],
    ['cannotBuy', 'Cannot buy', 'buying is blocked'],
    ['mintable', 'Mintable', 'more tokens can be minted'],
    ['blacklist', 'Blacklist', 'wallets can be blocked from trading'],
    ['pausable', 'Pausable transfers', 'transfers can be switched off'],
    ['ownerChangeBalance', 'Owner can change balances', 'any wallet’s balance can be changed by the owner'],
    ['slippageModifiable', 'Changeable tax', 'the trading tax can be raised, up to trapping sellers'],
    ['personalSlippage', 'Per-wallet tax', 'a tax can be set for one wallet, up to blocking it from selling'],
    ['antiWhaleModifiable', 'Changeable trade caps', 'the caps on buys, sells or wallets can be tightened onto sellers'],
    ['hiddenOwner', 'Hidden owner', 'an owner the public owner() call does not show'],
    ['takeBack', 'Ownership can be taken back', 'ownership can be reclaimed after it is given up'],
    ['selfdestruct', 'Self-destruct', 'the contract can destroy itself'],
  ];
  const OWNER_GATED = new Set(['mintable', 'blacklist', 'pausable', 'ownerChangeBalance', 'slippageModifiable', 'personalSlippage', 'antiWhaleModifiable']);
  /* Unlocked LP is a caution flag too (owner, 2026-10-24) — lib/contractfacts.js LP_UNLOCKED / lpUnlocked, word for word: under half of
     the pool's LP burned or in a locker, both shares read for this pool; null (not read) otherwise, never a flag. The card's LP warning
     reads this same test, so the flag and the warning can never disagree. */
  const LP_UNLOCKED = ['lpUnlocked', 'LP not burned or locked', 'less than half of the pool’s LP is burned or in a locker, so whoever holds the rest can pull it'];
  const lpUnlocked = (f) => { if (!f || f.lpEmptied || f.lpOtherPool) return null; const b = f.lpBurnedPct, l = f.lpLockerPct; return b == null || l == null ? null : b + l < 50; };
  /* A high trading tax is a caution flag on every token, $SEND and $GWC included (owner, 2026-12-13) — lib/contractfacts.js HIGH_TAX /
     highTax / taxSay, word for word: 5% or more of a buy, a sell or a transfer; null (not read) is never a flag. */
  const HIGH_TAX = ['highTax', 'High trading tax', 'the token takes 5% or more of a trade for itself'], TAX_FLAG_PCT = 5;
  const highTax = (f) => { if (!f) return null; const main = f.transferFeePct !== undefined ? [f.transferFeePct] : [f.buyTax, f.sellTax]; if (main.concat(f.transferTax).some((x) => x != null && x >= TAX_FLAG_PCT - 1e-9)) return true; return main.some((x) => x == null) ? null : false; };
  const taxPct = (x) => String(Math.round(x * 100) / 100) + '%';
  const taxSay = (f) => { const parts = f.transferFeePct != null ? [taxPct(f.transferFeePct) + ' of every transfer'] : [[f.buyTax, 'a buy'], [f.sellTax, 'a sell'], [f.transferTax, 'a transfer']].filter(([x]) => x > 0).map(([x, w]) => taxPct(x) + ' of ' + w); return 'the token takes ' + (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0]) + ' for itself'; };
  const FACT_ICO = { lpUnlocked: '🔓', highTax: '💸' }, factIco = (k) => FACT_ICO[k] || '⚠️';   // the emoji a contract fact's chip and line carry
  // nobody holds a key to these: the zero address, 0x…dEaD and 0xdead…42069 (lib/contractfacts.js DEAD_ADDRS)
  const DEAD_ADDRS = new Set(['0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000dead', '0xdead000000000000000042069420694206942069']);
  const isDead = (a) => DEAD_ADDRS.has(String(a || '').toLowerCase());
  // is ownership REALLY given up: renounced to a dead address, with no take-back path and no hidden owner (contractfacts renouncedReal)
  // a proxy's code can be swapped by whoever administers it, owner() or not; a dead owner counts however the profile stored it (ownerBurn, or an older profile's owner)
  const renouncedReal = (p) => { const t = p.token || {}, f = p.chainFacts || {}; if (f.takeBack === true || f.hiddenOwner === true || f.proxy === true) return false; if (t.ownerBurn ? isDead(t.ownerBurn) : (t.owner && isDead(t.owner))) return true; return t.renounced === true ? true : t.renounced === false ? false : null; };
  // the owner's powers a real renounce has neutralised — said on the card as "renounced: the owner can no longer use it", never on the floor
  function vendorNeutral(p) {
    const f = p && p.chainFacts;
    if (!f || chainOf(p).slug === 'solana' || renouncedReal(p) !== true) return [];
    return VENDOR_EVM.filter(([k]) => OWNER_GATED.has(k) && f[k] === true).map(([k, word, say]) => ({ k, word, say }));
  }
  function vendorFacts(p) {
    const f = p && p.chainFacts;
    if (!f) return [];
    // who read each one: the contract facts are the vendor's (or Solana's node); the LP's burned share is the chain's own read where it was
    const src = vendorSrc(p), lpSrc = f.lpBurnSource === 'chain' ? 'The chain’s own LP read' : 'GoPlus Security';
    // a renounced owner does not clear a tax: it means no owner can lower it
    const tax = highTax(f) === true ? [{ k: HIGH_TAX[0], word: HIGH_TAX[1], say: taxSay(f) + (chainOf(p).slug !== 'solana' && renouncedReal(p) === true ? ', and ownership is renounced, so no owner can lower it' : ''), src }] : [];
    const lp = tax.concat(lpUnlocked(f) === true ? [{ k: LP_UNLOCKED[0], word: LP_UNLOCKED[1], say: LP_UNLOCKED[2], src: lpSrc }] : []);
    if (chainOf(p).slug === 'solana') {
      const rev = solRevoked(f), out = [];
      if (rev === false) {
        if (f.mintable === true) out.push({ k: 'mintable', word: 'Mint authority held', say: 'more tokens can be minted', src });
        if (f.freezable === true) out.push({ k: 'freezable', word: 'Freeze authority held', say: 'holders’ accounts can be frozen', src });
        if (!out.length) out.push({ k: 'authority', word: 'An authority held', say: 'someone can still mint more or freeze accounts', src });
      }
      return out.concat(lp);
    }
    const ren = renouncedReal(p) === true, hp = !!(p.risk && p.risk.honeypotSuspect);
    return VENDOR_EVM.filter(([k]) => f[k] === true && !(k === 'honeypot' && hp) && !(ren && OWNER_GATED.has(k))).map(([k, word, say]) => ({ k, word, say, src })).concat(lp);
  }
  const vendorSrc = (p) => chainOf(p).slug === 'solana' && p.chainFacts && p.chainFacts.program ? 'Solana’s own node' : 'GoPlus Security';
  // "GoPlus Security reports: blacklist, pausable transfers" — the words the verdict, the audit and "Why we say" share
  // the first letter lower-cased only where it is a capital before small letters ("Blacklist" → "blacklist"; "LP not burned" stays)
  const lc1 = (w) => /^[A-Z][a-z]/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w;
  // each reader names what it read: "GoPlus Security reports: blacklist; the chain’s own LP read reports: LP not burned or locked"
  const srcLc = (s) => s.replace(/^The /, 'the ');   // a source mid-sentence: "the chain’s own LP read"; "GoPlus Security" stays as it is
  const vendorLine = (p, V) => { const by = new Map(); V.forEach((x) => { const s = x.src || vendorSrc(p); by.set(s, (by.get(s) || []).concat(lc1(x.word))); }); return [...by].map(([s, ws], i) => (i ? srcLc(s) : s) + ' reports: ' + ws.join(', ')).join('; '); };
  /* Does this token clear the bar the reader actually set? Health, the flags they chose to hide, the
     signals they insisted were genuinely checked — the same predicate the board filters on, so the tag
     and the list can never disagree about what qualifies. */
  const VIEW_ONLY = ['0x61339f11384dde4b2dc3a33e75b4dc23cc620f22'];
  const viewOnlyOf = (p) => !!(p && p.token) && (p.chain || 'robinhood') === 'robinhood' && VIEW_ONLY.includes(String(p.token.address || '').toLowerCase());
  const dexOf = (p) => (viewOnlyOf(p) ? null : (p.links && p.links.dex) || null);   // the pair's Dexscreener page, where there is one to hand out
  /* The SITE's own bar, as a named predicate rather than an expression buried in a branch. Everything
     in it is a thing we actually checked and that actually passed: the data was readable, the risk
     model's top tier, a full score, and a clean first block. */
  function clearsSiteBar(p) {
    return !rwaCountedOf(p) && !thinData(p) && triageOf(p) === 'ok' && Math.round((p.risk && p.risk.health) || 0) >= 100 && sniperOk(p);
  }
  /* Is the reader's own bar in play on THIS page? It is not enough that filters exist in localStorage.
     newpairs.js is also loaded on the Send Wall, community, support and profile pages to render token
     cards through window.NPCard, and those pages have no settings panel, no filter count and no reset —
     a reader there cannot see what their filters are, let alone that they are being applied. Attributing
     a verdict to settings somebody cannot reach is worse than not offering the verdict at all, so off
     the scanner page only the site's own bar is ever claimed. */
  const readerBarLive = () => !!listEl && activeFilterCount() > 0;
  /* TWO TIERS, ONE SCALE.
       100  → "Looks Good, Send It" — nothing we could check tripped at all
       ≥75  → "Looks Good"          — one light flag, and nothing that cannot be waived
     75 is reachable, not decorative: the lightest single deduction is 12 (sellPressure, deadVolume) and
     the next few are 14-20, so one flag lands at 80-88. It is empty on some boards simply because most
     fresh tokens trip more than one. The floor is absolute in BOTH tiers — a honeypot, a token dumping
     now, block-0 buyers who already sold, or the risk model's own avoid tier can never read "Looks Good"
     at any score. */
  const LOOKS_GOOD_MIN = 75;
  const healthOfP = (p) => (rwaCountedOf(p) ? null : Math.round((p.risk && p.risk.health) || 0));   // a real-world asset: null, never 0
  /* The one predicate for the top tag, so the tag and the Hot Feed can never disagree about it. Both
     routes to it now require a perfect 100: the site's own bar, or the reader's filters. */
  const earnsSendIt = (p) => !rwaCountedOf(p) && healthOfP(p) >= 100 && !floorBreached(p);   // a real-world asset never does (no score)
  function meetsYourBar(p) {
    const f = state.filters;
    if (rwaCountedOf(p) || floorBreached(p)) return false;
    if (!passFilters(p, f)) return false;
    // a reader who has set NO bar at all gets the site's own, so the tag never becomes a participation medal
    if (activeFilterCount(f) === 0) return clearsSiteBar(p);
    return true;
  }
  /* ═══ ONE VERDICT, TWO BARS ════════════════════════════════════════════════════════════════════
     Both bars award the same indicator — 🚀 "Looks Good, Send It", in green — because the settings exist
     precisely so a reader can define what good means for them, and a different, lesser tag for clearing
     their own bar read as the site withholding its blessing.

     The chip is therefore IDENTICAL for the two: same icon, same words, same colour. That is deliberate
     and was asked for. It means the visible chip no longer says whose judgement it was, and the two
     things that still do are worth protecting because they are now the only ones:
       · the spoken line — srLine/sr-only append "matching the filters you set — your settings, not ours",
         which is the only answer a screen reader ever gets
       · the detail panel — its heading reads "Why your settings say", never "Why we say", and off the
         scanner page (Send Wall, communities, support, profiles via window.NPCard) it is the ONLY
         verdict text that renders at all

     The SITE's bar is tested FIRST and independently of whether the reader has set anything. It used to
     be reached only when activeFilterCount() === 0, which is not the same question: a token that clears
     everything the site itself checks was being attributed to the reader's filters merely because they
     had set some. Now it earns the rocket either way, and more tokens carry it, not fewer. */
  /* The chip is deliberately identical for both bars now — same rocket, same words, same green. What is
     left carrying WHOSE judgement it was is this spoken line and the detail panel's "Why your settings
     say" heading. Both are kept for that reason: they are the only things that still answer the question,
     and the spoken one is the only answer a screen reader ever gets. */
  const spokenVerdict = (T) => T.word + (T.said ? ', ' + T.said : '');
  /* The verdict's own caveat (`why`, below) used to be authored and never rendered — the collapsed row showed
     only the icon and the word, and the "not the same as safe" sentence lived in a property nobody read. It
     now rides on the chip as its title (hover / long-press) and in the spoken line beside the verdict. */
  const verdictTitle = (T) => T.why ? ' title="' + esc(T.why) + '"' : '';
  const spokenWhy = (T) => T.why ? ' ' + T.why : '';
  function verdictOf(p) {
    /* A real-world asset counted on evidence (owner, 2026-11-03: "Don't show health scores for real stocks"): no score, so no tag
       derived from one — not the rocket, not ✅, not a tier. The chip says what it is instead, and why rides on it. */
    const ns = rwaCountedOf(p);
    if (ns) return { cls: TRI.rwa.cls, ico: TRI.rwa.ico, word: TRI.rwa.word, why: ns.why || RWA_NOSCORE_WHY, noScore: true };
    const tri = triageOf(p), health = Math.round((p.risk && p.risk.health) || 0);
    /* A FULL 100 EARNS THE ROCKET. One rule, and the score is the whole of it: every token our checks
       score 100 out of 100 carries 🚀 Looks Good, Send It.

       It used to need more than the score — readable data, the risk model's top tier and a finished
       block-0 scan — and on a board where the explorer is unreachable that meant every 100 fell through
       to the milder tag instead. Measured: three tokens scored 100 and not one of them wore the rocket.

       The floor is still absolute and is the only thing that can take it away: a honeypot, a token
       dumping as it is read, block-0 buyers who already sold, or the risk model's own avoid tier can
       never carry it whatever they score — and neither can a profile too thin to judge (every chain, since
       2026-10-24) or, off the home chain, one whose contract read found a power the score does not count
       (floorBreached).

       Worth being plain about what 100 means here, because the card is: flags only trip on data we could
       actually READ, so a token whose liquidity, holders and verification were unreadable has fewer ways
       to lose points than one we could check in full — which is why a thin profile, on any chain, is held
       back below with what was missing named (and, on Ethereum and Solana, a red-fact one with what was
       found). The panel says the rest in the same breath — the audit line, the "what we could not check" row
       and the 🌫️ markers all still render underneath. */
    if (health >= 100 && !floorBreached(p)) {
      return { cls: 'np-t-ok np-t-perfect', ico: '🚀', word: 'Looks Good, Send It',
        why: 'Our checks score this a full 100 out of 100 — nothing we could read tripped a flag. That is not a promise, and it is not the same as safe: most new tokens still go to zero.' };
    }
    /* A perfect score whose first block is still unresolved is held back from the top tag rather than
       handed it — an unfinished check is an open question, not a pass. Tested before the 75 tier so that
       "Checking block 0…" is not swallowed by the milder word. */
    const V = vendorFacts(p);
    if (tri === 'ok' && health >= 100 && !sniperOk(p) && !foreignChain(p) && !V.length) {   // block 0 is never read on another chain: no "checking" to wait for; a red power is named first (below)
      const st = p.risk && p.risk.snipers ? p.risk.snipers.status : null;
      return st === 'done' || st === 'partial'
        ? { cls: 'np-t-caution np-t-snipe', ico: '🎯', word: 'Block-0 snipers sold' }
        : { cls: 'np-t-caution np-t-thin', ico: '🌫️', word: 'Checking block 0…' };
    }
    /* The middle tier. One light flag and nothing unwaivable — good, but not the top tag, and the words
       stop short of "Send It" on purpose: this one is an observation, never an invitation. */
    if (health >= LOOKS_GOOD_MIN && !floorBreached(p)) {
      return { cls: 'np-t-ok np-t-good', ico: '✅', word: 'Looks Good',
        why: 'Scores ' + health + ' out of 100 — something we check did trip, so read the flags below. Not a promise; most new tokens still go to zero.' };
    }
    /* Another chain's contract read found a power the score does not count (vendorFacts) — the floor kept it out of
       both tiers above. Said as the caution tier it is, naming each power and who read it, so the chip can never
       say "nothing tripped" over a blacklist. A worse triage (high, avoid) keeps its own, worse word. Tested before
       the thin-data line: a fact that was found outranks one that is missing. */
    if (V.length && (tri === 'ok' || tri === 'caution')) {
      return { cls: TRI.caution.cls + ' np-t-vendor', ico: TRI.caution.ico, word: TRI.caution.word,
        why: vendorLine(p, V) + ' — read the Contract card. The ' + health + '/100 does not count these, so it is not the whole story. Not a promise either way; most new tokens still go to zero.' };
    }
    /* Too little of it was read to judge. That is on the floor on every chain (floorBreached), so a thin 100 reaches
       this line instead of the rocket, and a thin 75–99 instead of ✅. The chip keeps the caution tier the server's triage gives thin data and the server mirror's word
       (scanVerdict: "Not enough data yet"), and its caveat names what was not read in the audit's ❓ words, so "we
       could not check" can never look like "we checked and it is fine". */
    if (thinData(p)) {
      const gaps = unreadGaps(p);
      return { cls: 'np-t-caution np-t-thin', ico: '🌫️', word: 'Not enough data yet',
        why: (gaps.length ? 'We could not read ' + gaps.join(', ') : 'Too little of it is readable to judge') + ' — missing information, not a pass, so the ' + health + '/100 is not a verdict yet. Most new tokens still go to zero.' };
    }
    return TRI[tri];
  }
  const FLAG = {
    honeypotSuspect: { ico: '🍯', word: () => "Can't sell?", sev: 'bad', say: p => p.risk && p.risk.honeypotSource === 'goplus'
      ? `GoPlus Security's automated check says this token cannot be sold once bought — a vendor's reading, not an audit, and reason enough to stay away.`
      : `People are buying (${npNum(p.txns.h24.buys)}) but almost nobody's selling (${npNum(p.txns.h24.sells)}) — you may not be able to sell either.` },
    dumping: { ico: '📉', word: () => 'Dumping', sev: 'bad', say: p => `Down ${pctPlain(Math.abs(p.priceChange.h1))} in the last hour — falling off a cliff right now.` },
    serialDeployer: { ico: '🔁', word: () => 'Serial deployer', sev: 'bad', say: p => { const l = p.risk.deployerLaunches, d = p.risk.deployerDied; return l ? `Made by a wallet that launched ${l} recent tokens${d ? `; ${d} already look dead` : ''}.` : 'Made by a wallet that has launched many tokens that later died.'; } },
    // the server scores the deepest pool (market.liquidityUsd); where the card shows a total across pools (liqOf), this says which figure it is
    lowLiquidity: { ico: '💧', word: () => 'Thin liquidity', sev: 'bad', say: p => `Only ${npFmtUsd(p.market.liquidityUsd)} pooled${liqOf(p).total ? ' in its deepest pool' : ''} — easy to rug, hard to exit.` },
    lowHolders: { ico: '👥', word: p => `${p.holders.count} holders`, sev: 'bad', say: p => `Just ${p.holders.count} wallets hold this — a few people control the price.` },
    concentrated: { ico: '🐋', word: () => 'Whale-heavy', sev: 'warn', say: p => `One wallet holds ${pctPlain(p.holders.topHolderPct)}${p.holders.top10Pct != null ? ` (top 10 hold ${pctPlain(p.holders.top10Pct)})` : ''} — they can dump on you.` },
    unverified: { ico: '📄', word: () => 'Unverified', sev: 'warn', say: p => `Contract source isn't published${perGP(p)} — nobody can audit what it does.` },
    sellPressure: { ico: '🔻', word: () => 'Heavy selling', sev: 'warn', say: p => `Sells outnumber buys (${npNum(p.txns.h24.sells)} vs ${npNum(p.txns.h24.buys)}).` },
    deadVolume: { ico: '💤', word: () => 'No volume', sev: 'note', say: p => `Almost no trading in 24h (${npFmtUsd(p.volume.h24)}).` },
    /* The two block-0 flags the SERVER scores (RISK.sniperDump 28, RISK.sniperHeavy 14) but this panel
       used to leave out entirely — so a token whose health had been cut by up to 42 points for them was
       shown a breakdown in which every section read "nothing tripped", and the two numbers disagreed with
       no explanation visible anywhere on the page. */
    // what the server knows (sniperVerdict): how many block-0 wallets are net sellers — not that "most" sold, and not that they sold everything
    sniperDump: { ico: '🎯', word: () => 'Snipers sold', sev: 'bad', say: p => { const sn = p.risk && p.risk.snipers; return sn && sn.wallets && sn.netSellers != null ? `${npNum(sn.netSellers)} of the ${npNum(sn.wallets)} wallet${sn.wallets === 1 ? '' : 's'} that bought in the very first block ${sn.netSellers === 1 ? 'has' : 'have'} sold since.` : 'Wallets that bought in the very first block have sold since.'; } },
    sniperHeavy: { ico: '🎯', word: () => 'Sniped launch', sev: 'warn', say: p => { const sn = p.risk && p.risk.snipers; return sn && sn.snipedPct != null ? `Block-0 wallets took ${pctPlain(sn.snipedPct)} of the circulating float in the first block${sn.holdsPct != null ? ` and still hold ${pctPlain(sn.holdsPct)}` : ''} — they got in before anyone else could.` : 'Wallets buying in the very first block took a large share of the circulating float.'; } },   // the server's shares are of the float (sniperVerdict), which is what block0.js calls it too
  };
  const FLAG_ORDER = ['honeypotSuspect', 'dumping', 'serialDeployer', 'lowLiquidity', 'sniperDump', 'lowHolders', 'concentrated', 'unverified', 'sniperHeavy', 'sellPressure', 'deadVolume'];
  const activeFlags = (p) => FLAG_ORDER.filter(k => p.risk && p.risk[k]);
  /* ═══ OWNERSHIP, AS EACH CHAIN MEANS IT — ONE ANSWER FOR EVERY SURFACE ═══════════════════════════════
     The flag strip's good sign, the score breakdown's positive, the audit sentence and the Contract card's
     owner line all used to read p.token.renounced on their own, and for a Solana token one card said
     "renounced" while the next said "authorities revoked" — or, with the server leaving renounced null on
     Solana (lib/multichain.js, 2026-10-23), nothing at all. This is the single read they all share.
       Solana — there is no owner(): "renounced" means the mint AND freeze authorities are revoked
                (chainFacts.authoritiesRevoked; derived from chainFacts.mintable/freezable when an older profile
                carries only those). `held` names which is still held.
       EVM    — owner() from the chain or from GoPlus. On Ethereum a zero owner is NOT the end of it: GoPlus
                also reads whether ownership can be taken back and whether a hidden owner exists, and either
                makes "renounced" false whatever the owner address says (`caveats` names them; the server's
                own derivation agrees). Robinhood Chain carries no chainFacts, so there the answer is the
                server's owner() read, unchanged. `owner` is the held address, never the zero address.
     renounced is true, false or null — null is "not read", never a pass; `vendor` says the read was GoPlus's, and
     `answered` whether GoPlus answered at all (chainFacts is null only when it did not — lib/multichain.js evmFacts).
     An owner GoPlus did not NAME (owner_address blank) is also null upstream, so "GoPlus did not answer" is said only
     when that is what happened. */
  function ownership(p) {
    const t = p.token || {}, f = p.chainFacts || {}, c = chainOf(p);
    if (c.slug === 'solana') {
      const rev = solRevoked(f);
      const held = [f.mintable === true ? 'mint' : '', f.freezable === true ? 'freeze' : ''].filter(Boolean);
      return { kind: 'authorities', renounced: rev === true ? true : rev === false ? false : null, held, caveats: [], owner: null, vendor: true };
    }
    const caveats = [];
    if (f.takeBack === true) caveats.push('ownership can be taken back');
    if (f.hiddenOwner === true) caveats.push('there is a hidden owner the owner() call does not show');
    if (f.proxy === true) caveats.push('the contract is a proxy, so whoever administers it can swap its code');
    // owner: a LIVE owner (never a dead address); burn: the dead address ownership was renounced to (token.ownerBurn — or an older
    // profile that kept a dead owner in token.owner)
    const raw = t.owner ? String(t.owner).toLowerCase() : null;
    const owner = raw && !isDead(raw) ? raw : null;
    const burn = t.ownerBurn ? String(t.ownerBurn).toLowerCase() : raw && isDead(raw) ? raw : null;
    const renounced = caveats.length ? false : t.renounced === true || burn ? true : t.renounced === false ? false : null;   // a dead owner is renounced, whatever an older profile stored
    // zero: an owner was read and it is a dead address (upstream keeps t.owner null for it, with renounced true or false)
    const zero = !owner && (!!burn || t.renounced === true || t.renounced === false);
    return { kind: 'owner', renounced, owner, burn, zero, caveats, held: [], isContract: owner ? (t.ownerIsContract === true ? true : t.ownerIsContract === false ? false : null) : null,
      vendor: foreignChain(p) || t.ownerSource === 'goplus', answered: !foreignChain(p) || !!p.chainFacts };
  }
  /* " (per GoPlus)" on a fact GoPlus read on another EVM chain — the verified source (is_open_source), the owner and
     renounced lines (owner_address) and the deployer (creator_address) — so a vendor's answer never reads as the chain's
     own words. '' on the home chain, whose wording stays exactly as it was, and on Solana, whose authorities come from
     the chain's own mint read first. */
  const perGP = (p) => foreignChain(p) && chainOf(p).evm ? ' (per GoPlus)' : '';
  // the held-authority sentence — the audit and the Contract card say it in the same words
  const heldSay = (o) => {
    const m = o.held.includes('mint'), f = o.held.includes('freeze');
    return m && f ? 'The <b>mint and freeze authorities are still held</b> — more tokens can be minted and holders’ accounts frozen.'
      : m ? 'The <b>mint authority is still held</b> — more tokens can be minted.'
      : f ? 'The <b>freeze authority is still held</b> — holders’ accounts can be frozen.'
      : 'An authority is <b>still held</b> — someone can still mint more, or freeze accounts.';
  };
  /* Renouncing is listed as a GOOD sign — except on a token whose fee is paid to a wallet that was set before the
     renounce, where the renounce is the very thing that made that wallet permanent (RISK.taxLocked). There it is left
     out of the positives rather than qualified: a green tick reading "Ownership renounced" beside a red line reading
     "the fee goes to a wallet, locked on for good" tells the reader two opposite things about one act. The Contract
     card still states the renounce as the fact it is; only the reassurance is withdrawn. */
  const renouncedSign = (p) => { const o = ownership(p); if (o.renounced !== true || (p.risk && p.risk.taxLocked)) return ''; return o.kind === 'authorities' ? 'Authorities revoked' : 'Ownership renounced' + ownSrc(p); };
  function goodSigns(p) {
    const g = [];
    if (p.token.isVerified === true) g.push('✓ Verified code' + perGP(p));
    if (p.market.liquidityUsd != null && p.market.liquidityUsd >= 25000) g.push('✓ Deep liquidity');
    if (p.holders.topHolderPct != null && p.holders.topHolderPct < 15) g.push('✓ Spread out');
    if (p.holders.count != null && p.holders.count >= 200) g.push('✓ Many holders');
    if (renouncedSign(p)) g.push('✓ ' + renouncedSign(p));   // "Authorities revoked" on Solana — the same read the Contract card shows (ownership)
    return g.slice(0, 3);
  }
  const flagWord = (k, p) => typeof FLAG[k].word === 'function' ? FLAG[k].word(p) : FLAG[k].word;

  /* ---------- score breakdown: show HOW the health score was assessed, section by section ---------- */
  // penalty weights mirror the server risk model (applyRisk); health = 100 − sum of tripped penalties.
  // Every weight here must match the server's RISK table exactly, sniper flags included — this breakdown
  // claims to explain the same health score the server computed, and a flag missing from it is a chunk of
  // that score with no stated reason.
  const WEIGHTS = { honeypotSuspect: 45, dumping: 32, earlyBuyers: 30, serialDeployer: 26, lowLiquidity: 26, sniperDump: 28, concentrated: 20, taxLocked: 20, unverified: 15, lowHolders: 15, sniperHeavy: 14, sweepCluster: 24, sellPressure: 12, deadVolume: 12 };
  const SECTIONS = [
    { key: 'liquidity', label: 'Liquidity & volume', ico: '💧', flags: ['lowLiquidity', 'deadVolume'] },
    { key: 'holders', label: 'Holders & spread', ico: '👥', flags: ['lowHolders', 'concentrated'] },
    { key: 'trading', label: 'Trading activity', ico: '🔁', flags: ['honeypotSuspect', 'dumping', 'sellPressure'] },
    { key: 'launch', label: 'Launch fairness', ico: '🎯', flags: ['sniperDump', 'sniperHeavy', 'sweepCluster', 'earlyBuyers'] },
    { key: 'contract', label: 'Contract & trust', ico: '📄', flags: ['unverified', 'serialDeployer', 'taxLocked'] },
  ];
  const gradeOf = (s) => s >= 85 ? 'A' : s >= 70 ? 'B' : s >= 50 ? 'C' : s >= 30 ? 'D' : 'F';
  function sectionPositives(key, p) {
    const g = [], m = p.market, h = p.holders;
    if (key === 'liquidity') { if (m.liquidityUsd != null && m.liquidityUsd >= 25000) g.push('Deep liquidity ($25k+)'); if (p.volume.h24 >= 1000) g.push('Real 24h volume'); }
    else if (key === 'holders') { if (h.topHolderPct != null && h.topHolderPct < 15) g.push('Top wallet under 15%'); if (h.count != null && h.count >= 200) g.push('200+ holders'); }
    else if (key === 'trading') { const b = p.txns.h24.buys, s = p.txns.h24.sells; if (b > 0 && b >= s) g.push('Buys keeping up with sells'); if (p.priceChange.h1 != null && p.priceChange.h1 > 0) g.push('Up in the last hour'); }
    else if (key === 'launch') { const sn = p.risk && p.risk.snipers; if (sn && sn.wallets === 0) g.push('Nobody sniped block 0'); else if (sn && sn.snipedPct != null && sn.snipedPct < 5) g.push('Block-0 buyers took under 5%'); }
    else if (key === 'contract') { if (p.token.isVerified === true) g.push('Verified source' + perGP(p)); if (renouncedSign(p)) g.push(renouncedSign(p)); const N = vendorNeutral(p); if (N.length) g.push('Renounced, so the owner can no longer use its ' + andList(N.map(x => x.word.toLowerCase()))); }
    return g;
  }
  function scoreBreakdown(p) {
    const r = p.risk || {};
    return SECTIONS.map(sec => {
      let score = 100;
      const fails = [];
      sec.flags.forEach(k => { if (r[k]) { score -= (WEIGHTS[k] || 0); fails.push({ k, impact: WEIGHTS[k] || 0, say: FLAG[k].say(p), word: flagWord(k, p) }); } });
      score = Math.max(0, score);
      fails.sort((a, b) => b.impact - a.impact); // biggest hit first → it's the "key metric" shown collapsed
      /* found: what another chain's contract read turned up that the server's score has no weight for (vendorFacts) —
         listed in Contract & trust as found, marked "not in the score", and never subtracted here: this section explains
         the server's number, and a deduction the server did not make would be a figure that was never computed. */
      const found = sec.key === 'contract' ? vendorFacts(p).map(x => ({ say: (x.src || vendorSrc(p)) + ' reports: ' + x.word + ' — ' + x.say + '.' })) : [];
      return { key: sec.key, label: sec.label, ico: sec.ico, score, grade: gradeOf(score), fails, found, wins: sectionPositives(sec.key, p) };
    });
  }
  const NOT_SCORED = ' <i class="np-bd-unscored">(found, not in the score)</i>';
  function breakdownHTML(p, noContract) {   // noContract: the dashboard reads the contract on its own card, so the slot here would fetch it twice
    // a real-world asset counted on evidence has no score to break down (its views leave this out; said, should one ask)
    if (rwaCountedOf(p)) return '<div class="np-breakdown"><p class="np-bd-formula">' + esc(rwaCountedOf(p).why || RWA_NOSCORE_WHY) + '</p></div>';
    const health = Math.round((p.risk && p.risk.health) || 0);
    const secs = scoreBreakdown(p);
    const totalPenalty = 100 - health;
    const rows = secs.map(s => {
      // the KEY metric shown collapsed = the biggest hit, else a found contract power, else the top positive, else neutral
      const key = s.fails.length
        ? '<span class="np-bd-x" aria-hidden="true">✕</span> ' + esc(s.fails[0].say) + ' <b class="np-bd-impact">−' + s.fails[0].impact + '</b>'
        : s.found.length ? '<span class="np-bd-x" aria-hidden="true">✕</span> ' + esc(s.found[0].say) + NOT_SCORED
        : (s.wins.length ? '<span class="np-bd-check" aria-hidden="true">✓</span> ' + esc(s.wins[0]) : '<span class="np-bd-neutraltxt">No signal either way yet</span>');
      const items = s.fails.map(f => '<li class="np-bd-fail"><span class="np-bd-x" aria-hidden="true">✕</span> ' + esc(f.say) + ' <b class="np-bd-impact">−' + f.impact + '</b></li>').join('') +
        s.found.map(f => '<li class="np-bd-fail"><span class="np-bd-x" aria-hidden="true">✕</span> ' + esc(f.say) + NOT_SCORED + '</li>').join('') +
        s.wins.map(w => '<li class="np-bd-win"><span class="np-bd-check" aria-hidden="true">✓</span> ' + esc(w) + '</li>').join('') +
        (!s.fails.length && !s.found.length && !s.wins.length ? '<li class="np-bd-neutral">No signal either way yet.</li>' : '');
      // the Contract section's dropdown lazy-loads the deep honeypot / contract-code read
      const contractSlot = s.key === 'contract' && !noContract
        ? '<div class="np-contract" data-token="' + esc(p.token.address) + '" data-pair="' + esc(p.pair.address) + '"><p class="np-contract-load"><span class="np-live-dot" aria-hidden="true"></span> Reading the contract code…</p></div>'
        : '';
      return '<details class="np-bd-sec np-bd-g' + s.grade + '">' +
        '<summary class="np-bd-head">' +
          '<span class="np-bd-toprow"><span class="np-bd-ico" aria-hidden="true">' + s.ico + '</span><span class="np-bd-label">' + s.label + '</span>' +
            '<span class="np-bd-grade" title="Section grade"><span class="sr-only">Section grade </span>' + s.grade + '</span><span class="np-bd-score"' + ratingInk(s.score) + '>' + s.score + '<i>/100</i></span>' +
            '<span class="np-bd-chev" aria-hidden="true">▾</span></span>' +
          '<span class="np-bd-bar"><span style="width:' + s.score + '%;background:' + ringColor(s.score) + '"></span></span>' +
          '<span class="np-bd-key">' + key + '</span>' +
        '</summary>' +
        '<ul class="np-bd-items">' + items + '</ul>' + contractSlot +
      '</details>';
    }).join('');
    return '<div class="np-breakdown">' +
      '<p class="np-bd-formula">Overall health <b' + ratingInk(health) + '>' + health + '/100</b> = 100 − ' + totalPenalty + ' in penalties. Each section below shows exactly what helped or hurt.</p>' +
      rows +
      '<p class="np-bd-note">Scores are automatic heuristics from public on-chain data — a starting point for your own research, never a guarantee or a “buy”.</p>' +
    '</div>';
  }

  /* ---------- make a Send Call: post a live call widget to your wall ---------- */
  async function makeSendCall(btn) {
    if (!(window.AUTH && AUTH.user)) { if (window.AUTH) AUTH.open(); return; }
    const token = btn.dataset.callToken, sym = btn.dataset.callSym || '';
    if (!token) return;
    const viewedDetail = viewedDetails.has(String(token).toLowerCase()); // did they open the full on-chain detail first?
    btn.disabled = true; const old = btn.textContent; btn.textContent = '📣 Calling…';
    try {
      const r = await fetch('/api/calls', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, viewedDetail }) });
      const j = await r.json();
      if (!r.ok) {
        // if the rejection carries a fresh read-only restriction (already muted), pop the banner immediately
        if (j.restriction && window.AUTH) { AUTH.user.restriction = j.restriction; AUTH.user.probation = null; if (AUTH.renderRestrictBanner) AUTH.renderRestrictBanner(); if (AUTH.renderProbationBanner) AUTH.renderProbationBanner(); }
        if (window.SFX) SFX.play('error');   // the server's own words may not read as a failure to the toast's ear
        if (window.sendToast) sendToast(j.error || 'Could not make that call');
        btn.disabled = false; btn.textContent = old; return;
      }
      btn.textContent = '✓ Called — on your wall';
      if (window.SFX) SFX.play('launch');   // the call is up: a rocket goes
      if (window.showPoints && j.pointsEarned > 0) showPoints(j.pointsEarned);
      if (window.sendToast) sendToast('📣 Send Call posted on $' + sym + '! Your Xs track live on the Send Wall.');
      // this call may have completed a sub-hour spam burst → the server muted us; show the read-only banner now
      if (j.restriction && window.AUTH) {
        AUTH.user.restriction = j.restriction; AUTH.user.probation = null; // muted now → drop any probation banner
        if (AUTH.renderRestrictBanner) AUTH.renderRestrictBanner();
        if (AUTH.renderProbationBanner) AUTH.renderProbationBanner();
        if (window.sendToast) setTimeout(function () { sendToast('🔇 That was a full day of Send Calls in under an hour — you’re now in read-only mode. See the banner up top.'); }, 500);
      } else if (j.post && j.post.id) {
        setTimeout(function () { location.href = '/wall#p' + j.post.id; }, 900); // take the caller to their Send Call on the wall
      }
    } catch { if (window.sendToast) sendToast('Could not make that call'); btn.disabled = false; btn.textContent = old; }
  }

  /* ---------- state ---------- */
  /* ═══ THE SETTINGS MODEL ═══════════════════════════════════════════════════════════════════════════
     One typed table describes every scanner setting, and everything else reads it: the defaults, the
     filter test, the strategy comparison, the "how many are active" badge, the control sync, the reset,
     and the migration of an old saved shape. Adding a setting used to mean editing six places and hoping;
     it is now one row here.

     `kind` decides how a value is compared and what "off" means:
       min   — keep rows at or above it; off at 0
       max   — keep rows at or below it; off at its ceiling
       bool  — keep rows where the thing is true; off at false
       enum  — one of a fixed set; off at 'any'
       set   — an object of booleans (quote legs, hidden flags)

     `read` is the ONLY place a field is tied to the pair object, and `onNull` says what happens when the
     site could not read that signal at all. That distinction is the whole point: with the explorer
     unreachable, holder counts and verification are null for every token, and a filter that silently
     treats "not checked" as "fine" would be the scanner lying about what it knows. */
  const MCAP_MAX = 100000000;    // the top of the market-cap band slider ($100M); above it the band is "any"
  const AGE_MAX = 1440;          // 24h, the width of the radar window
  const mcapOf = (p) => (p.market && p.market.marketCap != null) ? p.market.marketCap
    : (p.market && p.market.fdv != null ? p.market.fdv : null);
  /* ═══ WHERE THE Xs WERE ════════════════════════════════════════════════════════════════════════════
     Three stamped moments against today, so "early market cap vs later market cap" is a thing you can
     read rather than a thing you have to remember. The server stores them; this only prints them.

     EVERY ONE OF THESE IS A MEASUREMENT, NOT A CLAIM. "First seen" is simply the earliest cap this site
     happens to have recorded — it is NOT the launch cap, and a token the radar met late shows a high one
     through no fault of its own. "First tagged" is the cap the first time it cleared the site's own
     default bar, which is a fact about our checks that day and not a suggestion that buying then would
     have worked. "Peak" is where it got to, which says nothing whatever about where it is going. Nobody
     bought at any of these numbers — not a user, not the site — so none of them is an entry, and the
     copy never calls one that. */
  function capTrail(p) {
    const c = p.caps; if (!c) return '';
    const row = (lbl, v, at, x) => {
      if (!(v > 0)) return '';
      const when = at ? ' <i>' + esc(npFmtAge(Math.max(0, Math.round((Date.now() - at) / 60000)))) + ' ago</i>' : '';
      const xs = (x != null && isFinite(x)) ? '<span class="np-capx ' + (x >= 0 ? 'up' : 'down') + '">' + (x >= 0 ? '+' : '') + x.toFixed(2) + 'x</span>' : '';
      return '<div class="hstat"><div class="lbl">' + lbl + when + '</div><div class="val">' + npFmtUsd(v) + ' ' + xs + '</div></div>';
    };
    const rows = row('First seen', c.firstMc, c.firstSeenAt, c.xFromFirst)
      + (rwaCountedOf(p) ? '' : row('First tagged', c.qualMc, c.qualAt, c.xFromQual))   // a stamp from the score: none for a real-world asset, which has no score (even one recorded before the rule)
      + row('Peak', c.peakMc, c.peakAt, null);
    if (!rows) return '';
    const off = (c.offPeakPct != null && c.offPeakPct > 0)
      ? ' Currently <b>' + pctPlain(c.offPeakPct) + '</b> below its own high.' : '';
    return '<div class="np-captrail">' +
      '<div class="lbl">Market cap then → now</div>' +
      '<div class="np-kv">' + rows +
        '<div class="hstat"><div class="lbl">Now</div><div class="val">' + npFmtUsd(c.nowMc) + '</div></div>' +
      '</div>' +
      '<p class="np-cap-note">Measured from the first time this scanner recorded a cap — <b>not</b> the launch cap, and not an entry: nobody bought at these numbers.' + off +
      ' Xs are in the site\'s convention where +100% = 1x. Where the feed gives no market cap the figure is FDV.</p>' +
    '</div>';
  }
  const volLiqOf = (p) => {
    const l = p.market && p.market.liquidityUsd, v = p.volume && p.volume.h24;
    return (l > 0 && v != null) ? v / l : null;
  };
  const FIELDS = {
    // ---- the pool itself ----
    quote:      { kind: 'set',  def: { weth: true, usdg: true, other: true }, group: 'pool' },
    minLiq:     { kind: 'min',  def: 0,        max: 250000, group: 'pool', read: p => p.market.liquidityUsd, onNull: 'fail' },
    maxAge:     { kind: 'max',  def: AGE_MAX,  max: AGE_MAX, group: 'pool', read: p => p.pair.ageMinutes, onNull: 'fail' },
    minAge:     { kind: 'min',  def: 0,        max: 720,    group: 'pool', read: p => p.pair.ageMinutes, onNull: 'fail' },
    // ---- size ----
    mcapMin:    { kind: 'min',  def: 0,        max: MCAP_MAX, group: 'size', read: mcapOf, onNull: 'fail' },
    mcapMax:    { kind: 'max',  def: MCAP_MAX, max: MCAP_MAX, group: 'size', read: mcapOf, onNull: 'fail' },
    // ---- trading ----
    minVol:     { kind: 'min',  def: 0,        max: 500000, group: 'trade', read: p => p.volume.h24, onNull: 'fail' },
    minVolH1:   { kind: 'min',  def: 0,        max: 100000, group: 'trade', read: p => p.volume.h1, onNull: 'fail' },
    minBuysH1:  { kind: 'min',  def: 0,        max: 200,    group: 'trade', read: p => p.txns.h1.buys, onNull: 'fail' },
    volLiqMin:  { kind: 'min',  def: 0,        max: 20,     step: 0.1, group: 'trade', read: volLiqOf, onNull: 'fail' },
    price1h:    { kind: 'enum', def: 'any', opts: ['any', 'up', 'down', 'm20', 'm50'], group: 'trade' },
    flow:       { kind: 'enum', def: 'any', opts: ['any', 'buys', 'sells', 'bal'], group: 'trade' },
    flowWin:    { kind: 'enum', def: 'h24', opts: ['h24', 'h1'], group: 'trade' },
    // ---- who holds it ----
    minHolders: { kind: 'min',  def: 0,   max: 2000, group: 'holders', read: p => p.holders.count, onNull: 'fail' },
    maxTopPct:  { kind: 'max',  def: 100, max: 100,  group: 'holders', read: p => p.holders.topHolderPct, onNull: 'pass' },
    maxTop10Pct:{ kind: 'max',  def: 100, max: 100,  group: 'holders', read: p => p.holders.top10Pct, onNull: 'pass' },
    // ---- the launch ----
    maxSnipedPct:{ kind: 'max', def: 100, max: 100,  group: 'launch', read: p => (p.risk && p.risk.snipers) ? p.risk.snipers.snipedPct : null, onNull: 'pass' },
    requireSniperOk: { kind: 'bool', def: false, group: 'launch', read: p => (p.risk && p.risk.sniperOk) === true },
    // ---- the contract ----
    verified:   { kind: 'bool', def: false, group: 'contract', read: p => p.token.isVerified === true },
    indexed:    { kind: 'bool', def: false, group: 'contract', read: p => !!p.indexed },
    minHealth:  { kind: 'min',  def: 0, max: 100, group: 'contract', read: p => (rwaCountedOf(p) ? null : (p.risk && p.risk.health) || 0), onNull: 'fail' },   // a real-world asset has no score: it never meets a minimum
    // ---- what must actually have been checked ----
    /* The honest counterweight to every "onNull: pass" above. A reader who genuinely requires a signal
       says so here, and then a token the site could not read is excluded rather than quietly accepted. */
    requireData: { kind: 'set', def: { indexed: false, liquidity: false, holders: false, concentration: false, verified: false, snipers: false }, group: 'checked' },
    // ---- flags to hide ----
    hide:       { kind: 'set',  group: 'flags',
      def: { honeypotSuspect: false, dumping: false, serialDeployer: false, lowLiquidity: false, concentrated: false,
             unverified: false, lowHolders: false, sellPressure: false, deadVolume: false, sniperDump: false, sniperHeavy: false } },
  };
  const FIELD_KEYS = Object.keys(FIELDS);
  function defaultFilters() {
    const f = {};
    for (const k of FIELD_KEYS) {
      const d = FIELDS[k].def;
      f[k] = (d && typeof d === 'object') ? JSON.parse(JSON.stringify(d)) : d;
    }
    return f;
  }
  // is this field doing anything at all? used by the count badge and by "what did the strategy change"
  function fieldActive(k, f) {
    const F = FIELDS[k], v = f[k];
    if (F.kind === 'set') { for (const s in F.def) if (v[s] !== F.def[s]) return true; return false; }
    return v !== F.def;
  }
  function activeFilterCount(fl) {
    const f = fl || state.filters; let n = 0;
    for (const k of FIELD_KEYS) {
      const F = FIELDS[k];
      if (F.kind !== 'set') { if (fieldActive(k, f)) n++; continue; }
      for (const sk in F.def) if (f[k][sk] !== F.def[sk]) n++;
    }
    return n;
  }
  const state = {
    all: [], byAddr: new Map(), view: [],
    open: new Set(),
    safety: 'safer',                 // never persisted — protection is always the arrival default
    sort: 'new',
    q: '',
    density: 'comfortable',
    filters: defaultFilters(),
    sections: { why: true, chart: true, score: true, market: true, activity: false, holders: false, contract: false },
    saved: [],
    mode: 'runners',                 // 'runners' (📈 Best Runners, default) | 'feed' (🎬 Hot Feed) | 'list' (📋 DEX List)
    runWin: '24h', runnersLoading: false, // Best Runners time window
    activeAddr: null, feedAddrs: [], freshCount: 0,
    lastFetch: 0, staged: [], started: false,
    lookup: null,                    // { addr, status:'loading'|'done'|'notfound'|'error', p, fromLive } — DEX-list address search
  };
  // restore prefs (v2 schema; migrate the old {sort,filters:{usdg,weth,...}} shape)
  try {
    const s = JSON.parse(localStorage.getItem('np:view') || '{}');
    // honor a persisted mode only once the user has seen the new Best-Runners default (so it shows for everyone at least once)
    if ((s.mode === 'feed' || s.mode === 'list' || s.mode === 'runners') && s.rSeen) state.mode = s.mode;
    if (['24h', 'week', 'month', 'year', 'all'].includes(s.runWin)) state.runWin = s.runWin;
    if (s.sort) state.sort = s.sort;
    if (s.density === 'compact' || s.density === 'comfortable') state.density = s.density;
    if (s.sections) Object.assign(state.sections, s.sections);
    if (Array.isArray(s.saved)) state.saved = s.saved.slice(0, 6);
    if (s.filters) {
      if (s.v === 2) {
        const f = state.filters, in_ = s.filters;
        if (in_.quote) Object.assign(f.quote, in_.quote);
        ['verified', 'indexed', 'minLiq', 'minVol', 'maxAge', 'minHealth', 'minHolders', 'maxTopPct', 'price1h', 'flow'].forEach(k => { if (in_[k] != null) f[k] = in_[k]; });
        if (in_.hide) Object.assign(f.hide, in_.hide);
      } else {                       // migrate v1
        const f = state.filters, o = s.filters;
        if (o.verified) f.verified = true;
        if (o.usdg && !o.weth) { f.quote = { weth: false, usdg: true, other: false }; }
        else if (o.weth && !o.usdg) { f.quote = { weth: true, usdg: false, other: false }; }
        if (o.minLiq) f.minLiq = o.minLiq;
        if (o.maxAge != null) f.maxAge = o.maxAge;
      }
    }
  } catch {}
  function persist() {
    try { localStorage.setItem('np:view', JSON.stringify({ v: 2, rSeen: true, mode: state.mode, runWin: state.runWin, sort: state.sort, density: state.density, filters: state.filters, sections: state.sections, saved: state.saved })); } catch {}
  }

  /* ---------- ring animation ---------- */
  const rafs = new Set();
  function stopRafs() { rafs.forEach(id => cancelAnimationFrame(id)); rafs.clear(); }
  function setArc(arc, health) {
    const off = 100 - Math.max(0, Math.min(100, health));
    if (reduced()) { arc.style.strokeDashoffset = off; return; }
    arc.style.strokeDashoffset = 100;
    const id = requestAnimationFrame(() => { const id2 = requestAnimationFrame(() => { arc.style.strokeDashoffset = off; }); rafs.add(id2); });
    rafs.add(id);
  }
  function animateRings(root) { root.querySelectorAll('.np-gauge-arc[data-fill]').forEach(a => setArc(a, Number(a.getAttribute('data-fill')) || 0)); }

  /* ═══ THE RING IS A SCALE, NOT FOUR BUCKETS ════════════════════════════════════════════════════
     0 is full red, 100 is full green, and every number in between gets its own colour, so the ring reads
     as a position on a scale rather than as one of a handful of tiers. The verdict chip beside it still
     carries the tier; this carries the number.

     Both ENDS are the site's own colours rather than invented ones: 0 lands exactly on --red (#ff5d5d =
     hsl 0 100% 68%) and 100 exactly on --green-bright, so a full ring matches the brand and an empty one
     matches every other danger colour on the page. Hue and lightness are interpolated between those two.

     The green end MOVED with the rebrand: --green-bright went #b4ff2b (hsl 81 100% 58%) to #c6f000
     (hsl 70.5 100% 47.1%), so the coefficients moved with it. Anchoring a scale to a brand colour means
     the scale has to follow when the brand does — otherwise a "full ring matches the brand" comment
     quietly becomes false while every test still passes, because the tests pin the FUNCTION, not the
     agreement between the function and the token.

     Lightness also dips through the middle. At full saturation the yellows around 55° render far brighter
     than either end — measured against this ground, an un-dipped 75 hit 17.6:1 while a 0 managed only
     5.7:1, so the mid-range was the loudest part of a scale whose whole point is that the middle is
     unremarkable, and a low score read as the quietest thing on the row. The dip pulls that back.

     Same variable the tier classes set, so an inline value simply overrides it, and `style-src` allows
     inline styles here (server.js CSP).

     aria-hidden on the gauge, so this is decoration for a sighted reader only — the number and the verdict
     are both spoken by the sr-only line regardless. */
  function ringColor(health) {
    const v = Math.max(0, Math.min(100, Math.round(Number(health) || 0)));
    const dip = Math.sin((v / 100) * Math.PI);            // 0 at the ends, 1 in the middle
    return 'hsl(' + (v * 0.705).toFixed(1) + ' 100% ' + (68 - 20.9 * (v / 100) - 8 * dip).toFixed(1) + '%)';
  }
  /* A rating shown as TEXT gets the same scale as the ring. These reach further than the gauge does:
     the score breakdown and the audit sentence render inside window.NPCard.detailHTML, which the token
     modal and the Send Call widget ship to the Send Wall, communities, support and profiles — surfaces
     that have no gauge at all. A reader who learns the colour on the radar should be able to read it
     anywhere a token appears, and 88 should not be one colour here and plain text there. */
  const ratingInk = (v) => ' style="color:' + ringColor(v) + '"';

  /* ---------- collapsed row ---------- */
  function gaugeHTML(p, tri, health) {
    // a real-world asset counted on evidence: no ring and no number — a 🏛️ in the ring's place (the chip beside it says why)
    if (rwaCountedOf(p)) return '<span class="np-gauge np-gauge--none ' + TRI.rwa.cls + '" aria-hidden="true"><span class="np-gauge-rwa">🏛️</span></span>';
    return '<span class="np-gauge ' + TRI[tri].cls + '" style="--tri:' + ringColor(health) + '" aria-hidden="true">' +
      '<svg viewBox="0 0 44 44" class="np-gauge-svg">' +
        '<circle class="np-gauge-track" cx="22" cy="22" r="19"></circle>' +
        '<circle class="np-gauge-arc" cx="22" cy="22" r="19" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" data-fill="' + health + '" transform="rotate(-90 22 22)"></circle>' +
      '</svg><span class="np-gauge-num">' + health + '</span></span>';
  }
  function flagstripHTML(p) {
    // the server's flags first, then — on another chain — the contract powers its read found that the score does not
    // count (vendorFacts): a strip that read "✔ No automatic red flags" over a blacklist was the PEPE case
    const flags = activeFlags(p), V = vendorFacts(p);
    const chips = flags.map(k => '<span class="np-flag np-flag--' + FLAG[k].sev + '">' + FLAG[k].ico + ' ' + esc(flagWord(k, p)) + '</span>')
      .concat(V.map(x => '<span class="np-flag np-flag--warn">' + factIco(x.k) + ' ' + esc(x.word) + '<span class="sr-only"> — ' + esc(x.src || vendorSrc(p)) + ' reports it' + (rwaCountedOf(p) ? '' : '; not in the score') + '</span></span>'));
    let inner = '';
    if (!chips.length) {
      inner = '<span class="np-flag np-flag--ok">✔ No automatic red flags — still DYOR</span>';
      goodSigns(p).forEach(g => { inner += '<span class="np-flag np-flag--ok">' + esc(g) + '</span>'; });
    } else {
      inner = chips.slice(0, 3).join('');
      if (chips.length > 3) inner += '<span class="np-flag-more">+' + (chips.length - 3) + '</span>';
    }
    return '<div class="np-flagstrip">' + inner + '</div>';
  }
  /* ---------- token branding (Dexscreener enhanced info + a per-token accent color) ---------- */
  // The Dexscreener CDN sends no CORS header, so we can't read the logo's pixels — instead we derive a STABLE
  // unique hue from the token address (its on-chain identity), so every card gets a color unique to that token.
  function tokHue(addr) { let h = 5381; const s = String(addr || ''); for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h % 360; }
  /* ---------- the chains a token can be read on (owner, 2026-10-23: Ethereum and Solana scan too) ----------
     The server sends a profile's `chain` and the scan's `chainMeta`; this table is what the page knows on its own, so a
     stored snapshot that carries only the slug still gets its name, its colour and its explorer. A token read on another
     chain wears that chain's brand colour on its frames — Ethereum blue, Solana purple — in place of the per-token hue, so
     a reader always knows which chain they are looking at. */
  const CHAIN_META = {
    robinhood: { slug: 'robinhood', name: 'Robinhood Chain', emoji: '🏹', color: null, evm: true, native: 'ETH', explorer: 'https://robinhoodchain.blockscout.com', paths: { token: '/token/', address: '/address/', tx: '/tx/' }, ds: 'robinhood', gt: 'robinhood' },
    ethereum: { slug: 'ethereum', name: 'Ethereum', emoji: 'Ξ', color: '#627eea', evm: true, native: 'ETH', explorer: 'https://etherscan.io', paths: { token: '/token/', address: '/address/', tx: '/tx/' }, ds: 'ethereum', gt: 'eth' },
    solana: { slug: 'solana', name: 'Solana', emoji: '◎', color: '#9945ff', evm: false, native: 'SOL', explorer: 'https://solscan.io', paths: { token: '/token/', address: '/account/', tx: '/tx/' }, ds: 'solana', gt: 'solana' },
  };
  // the other chains Market Data reads tokens on: what a token's chart there needs (lib/multichain.js CHART_ONLY), and nothing else
  const CHART_META = Object.fromEntries([['base', 'Base', 'base'], ['bsc', 'BSC', 'bsc'], ['arbitrum', 'Arbitrum', 'arbitrum'], ['polygon', 'Polygon', 'polygon_pos'], ['avalanche', 'Avalanche', 'avax'], ['optimism', 'OP Mainnet', 'optimism']].map(([slug, name, gt]) => [slug, { slug, name, ds: slug, gt }]));
  const chainOf = (p) => (p && p.chain && CHAIN_META[p.chain]) ? CHAIN_META[p.chain] : CHAIN_META.robinhood;
  const foreignChain = (p) => chainOf(p).slug !== 'robinhood';
  function tokVars(p) {
    const c = chainOf(p);
    if (c.color) return '--tok:' + c.color + ';--tok-soft:color-mix(in srgb, ' + c.color + ' 14%, transparent);--chain:' + c.color;
    const h = tokHue(p.token.address); return '--tok:hsl(' + h + ' 72% 60%);--tok-soft:hsl(' + h + ' 72% 60% / .14)';
  }
  const chainChipHTML = (p) => foreignChain(p) ? ' <span class="tkd-chain" title="Read on ' + esc(chainOf(p).name) + '">' + esc(chainOf(p).emoji + ' ' + chainOf(p).name) + '</span>' : '';
  const SOCIAL_ICON = { twitter: '𝕏', x: '𝕏', telegram: '✈️', discord: '💬', website: '🌐', github: '💻', medium: '✍️', reddit: '👽', instagram: '📸', tiktok: '🎵', youtube: '▶️', facebook: 'f', link: '🔗' };
  const SOCIAL_LABEL = { twitter: 'X', x: 'X', telegram: 'Telegram', discord: 'Discord', website: 'Website', github: 'GitHub', medium: 'Medium', reddit: 'Reddit', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', facebook: 'Facebook', link: 'Link' };
  function isBranded(p) { return !!(p.brand && p.brand.enhanced && p.brand.imageUrl); }
  function logoHTML(p, size) {
    if (!p.brand || !p.brand.imageUrl) return '';
    const s = size || 38;
    return '<span class="np-logo"><img class="np-logo-img" src="' + esc(p.brand.imageUrl) + '" alt="" loading="lazy" decoding="async" width="' + s + '" height="' + s + '"></span>';
  }
  // Positive-only badges for the summary row (branded/boosted tokens visually pop; the rest stay clean).
  function badgesHTML(p) {
    const b = p.brand || {}; let out = '';
    // honest wording: presence of Dexscreener info doesn't prove payment or verification — only that the team added it.
    if (b.enhanced) out += '<span class="np-badge np-badge--dex" title="This token has added info on Dexscreener (logo, socials, links). A signal of effort — not a verification or safety check.">ⓘ Dexscreener info</span>';
    if (b.boosted > 0) out += '<span class="np-badge np-badge--boost" title="Paid Dexscreener boosts are active on this token">⚡ Boosted ×' + b.boosted + '</span>'; // boosts are a genuinely paid signal
    if (b.dextools && b.dextools.updated) out += '<span class="np-badge np-badge--dext" title="Listed on Dextools with a logo or socials">Dextools info</span>';
    return out ? '<span class="np-badges">' + out + '</span>' : '';
  }
  function socialsHTML(p) {
    const b = p.brand; if (!b) return '';
    const links = [];
    (b.websites || []).forEach(w => links.push({ t: 'website', url: w.url, label: w.label || 'Website' }));
    (b.socials || []).forEach(s => links.push({ t: s.type, url: s.url, label: SOCIAL_LABEL[s.type] || 'Link' }));
    if (b.dextools && b.dextools.url) links.push({ t: 'link', url: b.dextools.url, label: 'Dextools' });
    if (!links.length) return '';
    return '<div class="np-socials">' + links.map(l => '<a class="np-social-btn" data-tip="Opens the link listed for this token in a new tab" href="' + esc(l.url) + '" target="_blank" rel="noopener nofollow"><span class="np-social-ico" aria-hidden="true">' + (SOCIAL_ICON[l.t] || '🔗') + '</span>' + esc(l.label) + '</a>').join('') + '</div>';
  }
  // Explicit paid/updated status for BOTH platforms — shown in the expanded detail so "whether or not paid" is clear.
  function brandStatusHTML(p) {
    const b = p.brand || {};
    const dex = b.enhanced
      ? '<span class="np-status-yes">✓ Info added' + (b.boosted > 0 ? ' · ⚡ Paid boost ×' + b.boosted : '') + '</span>'
      : '<span class="np-status-no">— no info added</span>';
    let dext;
    /* DEXTools is asked about the home chain only (server.js dextoolsInfo, behind an API key); on another chain the read is
       simply not made. So that line says so — not that the chain "must be listed there", which was Robinhood Chain's story
       printed over every Ethereum and Solana profile. Dexscreener's info IS read on every chain (pairFromDex → brandFromDex). */
    if (b.dextools == null && foreignChain(p)) dext = '<span class="np-status-unk">— not read on ' + esc(chainOf(p).name) + '<span class="sr-only"> — this site does not ask Dextools about tokens on ' + esc(chainOf(p).name) + ', so this is a reading not made, not a listing status</span></span>';
    else if (b.dextools == null) dext = '<span class="np-status-unk" title="Needs a Dextools API key to check (and Robinhood Chain must be listed there)">— not connected<span class="sr-only"> — needs a Dextools API key to check, and Robinhood Chain must be listed there</span></span>';
    else if (b.dextools.updated) dext = '<span class="np-status-yes">✓ Logo or socials added</span>';
    else if (b.dextools.listed) dext = '<span class="np-status-no">listed, no branding</span>';
    else dext = '<span class="np-status-no">— not listed</span>';
    return '<div class="np-brandstat"><div><b>Dexscreener</b> ' + dex + '</div><div><b>Dextools</b> ' + dext + '</div></div>' +
      '<p class="np-brand-note">ℹ️ Branding is self-added by the team on the listing site — a signal of effort, <b>not</b> a safety check or endorsement. Always DYOR.</p>';
  }
  function brandHeadHTML(p) {
    const b = p.brand; if (!b) return '';
    if (!(b.enhanced || b.boosted > 0 || b.dextools)) return ''; // render the brand block whenever a badge/status would show
    const banner = b.header ? '<div class="np-brand-banner"><img class="np-logo-img" src="' + esc(b.header) + '" alt="' + esc(p.token.symbol) + ' banner" loading="lazy" decoding="async"></div>' : '';
    const idrow = (b.imageUrl || banner)
      ? '<div class="np-brand-row">' + logoHTML(p, 52) + '<div class="np-brand-id"><span class="np-brand-name">' + esc(p.token.name) + ' <span class="np-sym">$' + esc(p.token.symbol) + '</span></span>' + badgesHTML(p) + '</div></div>'
      : '';
    return '<section class="np-brand">' + banner + idrow + brandStatusHTML(p) + socialsHTML(p) + '</section>';
  }

  function summaryHTML(p) {
    const tri = triageOf(p), health = healthOfP(p);   // null for a real-world asset counted on evidence: no ring, no number
    const T = verdictOf(p);
    const liq = npFmtUsd(p.market.liquidityUsd);
    const mc = npFmtUsd(p.market.marketCap);
    /* <summary> maps to a button, and a button's name-from-content would swallow every nested control's
       label (copy, community, call, pin, watch) plus their warnings. aria-labelledby pins the name to the
       one-line sr summary below instead; the pair address makes the id unique per row. */
    const srId = 'np-sum-sr-' + esc(p.pair.address);
    const dash = !!window.TokenModal;   // the row opens the dashboard popup rather than unfolding here
    return '<summary class="np-sum' + (dash ? ' np-sum--dash' : '') + '" aria-labelledby="' + srId + '"' + (dash ? ' aria-haspopup="dialog"' : '') + '><div class="np-head">' +
      gaugeHTML(p, tri, health) +
      logoHTML(p) +
      '<span class="np-id">' +
        '<span class="np-name">' + esc(p.token.name) + ' <span class="np-sym">$' + esc(p.token.symbol) + '</span>' + tickerCopy(p.token.address) + '</span>' +
        '<span class="np-meta"><span class="np-age">🕐 ' + npFmtAge(p.pair.ageMinutes) + '</span><span class="np-quote">/ ' + esc(p.pair.quoteSymbol) + '</span>' + commSlot(p.token.address, p.token.symbol) + '</span>' +
        badgesHTML(p) +
      '</span>' +
      '<span class="np-verdict ' + T.cls + '"' + verdictTitle(T) + '><span class="np-verdict-ico" aria-hidden="true">' + T.ico + '</span><span class="np-verdict-word">' + T.word + '</span></span>' +
      // a carried price must never draw identically to a live one — the label says which it is
      // the numbers and the buttons travel as two groups: on a phone they share one line rather than scattering (np-nums/np-acts are display: contents in the wide row)
      '<span class="np-nums">' +
        '<span class="np-stat np-mc"><b class="np-stat-val">' + mc + '</b><i class="np-stat-lbl">' + (p.priceStale ? '⏳ last read' : 'MC') + '</i></span>' +
        '<span class="np-stat np-liq"><b class="np-stat-val np-liq-val">' + liq + '</b><i class="np-stat-lbl np-liq-lbl">liq</i></span>' +
      '</span>' +
      '<span class="np-chg-slot">' + chgChipHTML(p.priceChange.h1) + '</span>' +
      '<span class="np-acts">' +
        (window.SwapKit && SwapKit.quickHTML ? SwapKit.quickHTML(p, { cls: 'np-row-swap' }) : '') +   // a swap in the reader's own wallet, straight from the row (swapkit.js)
        callBtnHTML(p) +
        rowPinHTML(p) +
        (window.Watchlist ? Watchlist.btnHTML(p, 'np-row-watch') : '') +
      '</span>' +
      '<span class="np-chev" aria-hidden="true">▾</span>' +
      '<span class="sr-only" id="' + srId + '">' + esc(p.token.name) + ', ' + esc(p.token.symbol) + ', ' + npFmtAge(p.pair.ageMinutes) + ' old. Verdict ' + spokenVerdict(T) + healthSaid(health) + esc(spokenWhy(T)) + ' Market cap ' + mc + ', liquidity ' + liq + (p.priceChange.h1 != null ? ', ' + (p.priceChange.h1 >= 0 ? 'up ' : 'down ') + pctPlain(Math.abs(p.priceChange.h1)) + ' in the last hour' : '') + (dash ? '. Opens the full dashboard.' : '. Expand for full detail.') + '</span>' +
    '</div>' + flagstripHTML(p) + '</summary>';
  }

  /* ---------- expanded detail panel ---------- */
  function copyBtn(addr, label) { return '<button class="copy-btn" type="button" data-tip="Copies this address to your clipboard" data-copy="' + esc(addr) + '" aria-label="Copy ' + esc(label || 'address') + '">📋</button>'; }
  // "Pin to my wall" button HTML — appears on every token's on-chain detail (DEX list, Hot Feed, lookup, Send Call widget, popup). State/handler are set up at the top of the IIFE.
  // a view-only coin (viewOnlyOf) gets no pin and no call button: a pin already on a wall keeps its button, to take it off
  function pinBtnHTML(p) {
    const on = isPinned(p.token.address);
    if (!on && viewOnlyOf(p)) return '';
    return '<button class="np-pin btn btn-sm' + (on ? ' is-pinned' : '') + '" type="button" data-tip="' + (on ? PIN_TIP_ON : PIN_TIP_ADD) + '" data-pin="' + esc(p.token.address) + '" data-pair="' + esc(p.pair.address) + '" data-sym="' + esc(p.token.symbol) + '" data-name="' + esc(p.token.name) + '"' + (p.brand && p.brand.imageUrl ? ' data-logo="' + esc(p.brand.imageUrl) + '"' : '') + '>' + (on ? '💎 A Conviction Play' : '💎 Pin as Conviction Play') + '</button>';
  }
  /* 📣 Send Call straight from the DEX list row.
     A call is PERMANENT and can never be deleted, so a single stray tap on a dense list row must not be able to
     post one: the first press arms the button ("Sure?"), a second press within 5 s sends it, and anything else
     (Escape, five seconds, arming a different row) puts it back. The full-detail button keeps its single-press
     behaviour — you already had to open the token to reach it.
     Tokens under the server's $500 liquidity floor get no button at all rather than a button that always errors. */
  const CALL_MIN_LIQ = 500;
  function callBtnHTML(p) {
    const liq = p.market && p.market.liquidityUsd;
    if (!(liq != null && liq >= CALL_MIN_LIQ) || viewOnlyOf(p)) return '';
    return '<button class="np-row-call" type="button" data-tip="Posts a permanent call on this token — a second tap confirms" data-call-ico="📣" data-call-token="' + esc(p.token.address) + '" data-call-sym="' + esc(p.token.symbol) + '"' +
      ' title="Make a Send Call on $' + esc(p.token.symbol) + '" aria-label="Make a Send Call on ' + esc(p.token.symbol) + '. Press once to confirm — a Send Call is permanent.">📣</button>';
  }
  /* Convict straight from a DEX-list row. The full "📌 Pin to my wall" button already lives inside the
     expanded detail; this is the same action without having to open the row first, the way the Best Runners
     rows already offer it. The shared [data-pin] handler picks it up — nothing new to wire. */
  function rowPinHTML(p) {
    const on = isPinned(p.token.address);
    if (!on && viewOnlyOf(p)) return '';
    const sy = p.token.symbol ? '$' + p.token.symbol : 'this token';
    return '<button class="np-row-pin np-pin' + (on ? ' is-pinned' : '') + '" type="button" data-tip="' + (on ? PIN_TIP_ON : PIN_TIP_ADD) + '" data-pin-ico="1"' +
      ' data-pin="' + esc(p.token.address) + '" data-pair="' + esc(p.pair.address) + '" data-sym="' + esc(p.token.symbol) + '" data-name="' + esc(p.token.name) + '"' +
      (p.brand && p.brand.imageUrl ? ' data-logo="' + esc(p.brand.imageUrl) + '"' : '') +
      ' title="' + (on ? 'Convicted — one of your Conviction Plays (remove it from your profile)' : 'Convict — pin to your wall') + '"' +
      ' aria-label="' + (on ? esc(sy) + ' is one of your Conviction Plays' : 'Convict ' + esc(sy) + ' — pin to your wall') + '">📌</button>';
  }
  let callArmed = null, callArmTimer = 0;
  function disarmCall() {
    clearTimeout(callArmTimer);
    if (callArmed) {
      callArmed.classList.remove('is-armed');
      callArmed.textContent = callArmed.dataset.callIco || '📣';   // the runner row's button is 🚀, the list's is 📣
      callArmed.setAttribute('aria-label', 'Make a Send Call on ' + (callArmed.dataset.callSym || '') + '. Press once to confirm — a Send Call is permanent.');
      callArmed = null;
    }
  }
  function armCall(btn) {
    if (!(window.AUTH && AUTH.user)) { if (window.AUTH) AUTH.open(); return; }
    if (callArmed === btn) { disarmCall(); makeSendCall(btn); return; }   // second press → send it
    disarmCall();
    callArmed = btn;
    btn.classList.add('is-armed');
    btn.textContent = (btn.dataset.callIco || '📣') + ' Sure?';
    btn.setAttribute('aria-label', 'Confirm the Send Call on ' + (btn.dataset.callSym || '') + '. It is permanent and can never be deleted.');
    if (window.announce) announce('Press again to post a permanent Send Call on ' + (btn.dataset.callSym || '') + '.');
    if (window.SFX) SFX.play('warn');   // armed: tap again to confirm
    callArmTimer = setTimeout(disarmCall, 5000);
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && callArmed) disarmCall(); });
  // a small copy button that sits next to a ticker (stops the click from also toggling the row it lives in)
  function tickerCopy(addr) { return '<button class="np-tickcopy" type="button" data-tip="Copies the contract address to your clipboard" data-copy="' + esc(addr) + '" data-nostop="1" title="Copy contract address" aria-label="Copy contract address">📋</button>'; }
  // 🏘️ Community / ＋ Start community tag placeholder — tokentext.js fills it (batched lookup, 60 s cache); empty when that module isn't loaded
  function commSlot(addr, sym) { return window.tokenCommunitySlot ? tokenCommunitySlot(addr, sym || '') : ''; }
  function commDecorate(root) { if (window.decorateTokenCommunities) decorateTokenCommunities(root); }
  const viewedDetails = new Set(); // token addresses whose FULL on-chain detail the user has opened this session (drives the "did they DYOR?" flag)
  function markViewed(addr) { if (addr) viewedDetails.add(String(addr).toLowerCase()); }
  /* Reading more about a token opens its dashboard in the token popup, drawn from the pair this view already
     holds (no second read). false when the popup is not on this page — the caller then falls back to the
     classic detail inline. Opening it counts as having seen the full detail, the same as expanding a row did. */
  function openDash(p) {
    if (!p || !p.token || !(window.TokenModal && TokenModal.open)) return false;
    markViewed(p.token.address);
    TokenModal.open(p.token.address, { symbol: p.token.symbol, name: p.token.name, pair: p });
    return true;
  }
  // deep honeypot / contract-code read (lazy-loaded into the Contract score section when it expands)
  function contractHTML(j, dash) {   // dash: the dashboard's Contract card — the owner powers go one click down, their count stays in view
    j = j || {};
    const liq = j.liquidity;
    let liqLine = '';
    if (liq && liq.known && liq.emptied) liqLine = '<p class="np-hp-bad">⚠️ <b>The pool’s LP has all been withdrawn</b> — only Uniswap’s permanent minimum is left (read on-chain).</p>';
    else if (liq && liq.known && liq.burnedOnly) liqLine = liq.locked
      ? '<p class="np-hp-ok">🔥 <b>Most of the LP is burned</b> — about <b>' + Math.round(liq.lockedPct) + '%</b> sits at a dead address nobody holds a key to (read on-chain).</p>'
      : '<p class="np-hp-bad">⚠️ <b>Most of the LP is not burned</b> — about <b>' + Math.round(liq.lockedPct) + '%</b> sits at a dead address (read on-chain); whether the rest is in a locker was not read.</p>';
    else if (liq && liq.known) {
      liqLine = liq.locked
        ? '<p class="np-hp-ok">🔒 <b>Liquidity looks locked / burned</b> — about <b>' + Math.round(liq.lockedPct) + '%</b> of the LP sits in a burn address or locker, so it can’t easily be pulled.</p>'
        : '<p class="np-hp-bad">⚠️ <b>Liquidity does NOT look locked</b> — only about <b>' + Math.round(liq.lockedPct) + '%</b> of the LP is burned/locked, so it could be pulled (rug risk).</p>';
    } else if (liq) liqLine = '<p class="np-hp-note">🤷 Couldn’t tell whether the liquidity is locked' + (liq.reason ? ' — ' + esc(liq.reason) : '') + '.</p>';   // the server's reason, when it gave one
    const sevCls = { critical: 'crit', high: 'high', medium: 'med' };
    const plist = j.powers || [];
    const pul = '<ul class="np-hp-powers">' + plist.map(x => x.neutralised
      ? '<li class="np-hp-neutral"><b>' + esc(x.can) + '</b> — renounced: the owner can no longer use it</li>'
      : '<li class="np-hp-' + (sevCls[x.sev] || 'med') + '"><b>' + esc(x.can) + '</b> — ' + esc(x.why) + '</li>').join('') + '</ul>';
    const liveN = plist.filter(x => !x.neutralised).length;
    const powers = plist.length
      ? (dash ? '<details class="tkd-more tkd-more--in"><summary class="tkd-more-s"><span class="tkd-more-lbl">' + (liveN ? '⚠️ The owner’s code appears able to do ' + (liveN === 1 ? 'one thing' : liveN + ' things') : '🛡️ Owner functions found — renounced, so the owner can no longer use them') + ' — see what</span><span class="tkd-more-caret" aria-hidden="true"></span></summary><div class="tkd-more-b">' + pul + '</div></details>'
              : '<p class="np-hp-sub">' + (liveN ? 'The owner’s code appears able to:' : 'Owner functions found — renounced, so the owner can no longer use them:') + '</p>' + pul)
      : (j.verified ? '<p class="np-hp-ok">✔ No mint, blacklist, pause, trading-toggle or tax-changing powers were found in the source.</p>' : '');
    return '<div class="np-hp">' +
      '<p class="np-hp-h">🍯 Honeypot &amp; contract read</p>' +
      '<p class="np-hp-summary">' + esc(j.summary || '') + '</p>' + powers + liqLine +
      '<p class="np-hp-disclaim">A heuristic scan of the on-chain contract — <b>not an audit</b>, and not a live buy/sell simulation. Always DYOR.</p>' +
    '</div>';
  }
  async function loadContract(el) {
    if (!el || el.dataset.loaded || el.dataset.loading) return;
    el.dataset.loading = '1';
    try {
      const r = await fetch('/api/pairs/contract?token=' + encodeURIComponent(el.dataset.token) + '&pair=' + encodeURIComponent(el.dataset.pair || ''), { credentials: 'same-origin' });
      const j = await r.json();
      if (r.ok) { el.innerHTML = contractHTML(j, !!el.dataset.dash); el.dataset.loaded = '1'; } else el.innerHTML = '<p class="np-contract-load">Couldn’t read the contract right now.</p>';
    } catch { el.innerHTML = '<p class="np-contract-load">Couldn’t read the contract right now.</p>'; }
    finally { delete el.dataset.loading; }
  }
  /* ---------- 📈 live chart (ours, drawn from the pair's own Swap logs — or, the viewer's choice, Dexscreener's or CoinGecko's) ----------
     Rendered inside every on-chain detail body — the DEX list, the Hot Feed's full detail, a pasted-address
     lookup, the site-wide token popup and the Send Call widget all route through bodyHTML(), so one
     definition here gives every one of them the time axis, the hover readout and the event markers.
     The switch above it (owner, 2026-10-13: "toggle between the onchain chart and a dexscreener chart ... also a
     coingecko chart") swaps in the third party's own embedded chart of the same pool — loaded only when picked
     (chart.js, CHART_EMBEDS), so the browser talks to that company only then. Its buttons start hidden: chart.js shows
     each one only once our server has confirmed that site lists this pool (/api/chart/sources), and the switch
     itself only when at least one does. The host only exists once a detail body has been inserted
     (bodies are built on expand), and chart.js gates polling on an IntersectionObserver, so a body
     scrolled out of view asks the server for nothing. data-poll widens the tick: a list can hold a dozen
     of these, and a dozen charts at one second each is a self-inflicted rate limit. */
  function chartHTML(p) {
    /* Our chart is drawn from the pool's own swaps, so a coin the price feed does not index still has one when its market
       was read from that pool (poolRead — $GWC, for one: Dexscreener does not list it, GeckoTerminal does). */
    if (!(p.indexed || poolRead(p)) || !p.pair || !p.pair.address) {
      // "not indexed" is a fact about the price feed, not about the token: a pool can be trading and still be unlisted
      return '<p class="np-why-clean">📈 No chart — the price feed does not index this pair, so there is no price history to draw. That says nothing about whether it trades.</p>';
    }
    // Our own chart, drawn from this pair's Swap events, is the default: same underlying data every aggregator uses,
    // minus the tracking surface and the extra hop. Dexscreener's and CoinGecko's are a tap away, never loaded unasked.
    const dex = dexOf(p);   // a stored snapshot can carry no link (the server drops any that is not plain http/https)
    // the whole switch is what opens full screen (ChartFull, app.js): ours, or the outside chart picked, with the buttons to swap
    // a chain only Market Data reads (CHART_META) has a chart and no Scanner page; a v4 pool is a 32-byte id, drawn from GeckoTerminal on every chain
    const ch = CHART_META[p.chain] || chainOf(p), far = ch.slug !== 'robinhood' || /^0x[0-9a-f]{64}$/i.test(p.pair.address);
    return '<div class="chart-switch" data-pair="' + esc(p.pair.address) + '" data-sym="' + esc(p.token.symbol || '') + '" data-chain="' + esc(ch.slug) + '" data-ds="' + esc(ch.ds || '') + '" data-gt="' + esc(ch.gt || '') + '" data-cf-unit data-cf-title="' + esc(p.token.symbol ? '$' + p.token.symbol + ' price chart' : 'Price chart') + '">' +
      // the source row shows only where another site lists the pool (chart.js applySources sets .has-src); its ⤢ then stands in
      // for the one in our chart's head, so a Dexscreener or CoinGecko view can go full screen too
      '<div class="chart-src-row">' +
      '<div class="chart-src" role="group" aria-label="Chart source" hidden>' +
        (far
          ? '<button class="chart-src-btn is-on" type="button" aria-pressed="true" data-chartsrc="onchain" data-tip="Candles and trades for this pool from GeckoTerminal, drawn by this site — nothing loads in your browser from another company">📊 Candles</button>'
          : '<button class="chart-src-btn is-on" type="button" aria-pressed="true" data-chartsrc="onchain" data-tip="Our own chart, drawn from this pool&#39;s swaps on the chain — nothing loads from another company">⛓️ On-chain</button>') +
        '<button class="chart-src-btn" type="button" aria-pressed="false" data-chartsrc="dexscreener" hidden data-tip="Dexscreener&#39;s chart of this pool — your browser loads it from dexscreener.com once you pick it">Dexscreener</button>' +
        '<button class="chart-src-btn" type="button" aria-pressed="false" data-chartsrc="geckoterminal" hidden data-tip="CoinGecko&#39;s chart of this pool (GeckoTerminal) — your browser loads it from geckoterminal.com once you pick it">CoinGecko</button>' +
      '</div>' +
      '<button class="cf-open" type="button" data-cf-open aria-haspopup="dialog" aria-label="Show the ' + esc(p.token.symbol ? '$' + p.token.symbol + ' price chart' : 'price chart') + ' full screen" data-tip="Opens this chart full screen — Close or Esc brings it back"><i class="cf-ico" aria-hidden="true"></i></button>' +
      '</div>' +
      '<div class="onchain-chart" data-pair="' + esc(p.pair.address) + '" data-token="' + esc(p.token.address) + '" data-chain="' + esc(ch.slug) + '" data-tf="1h" data-poll="' + (far ? '60000' : '2000') + '"></div>' +
      '<div class="chart-embed" hidden></div>' +
      '<p class="np-chart-note">' + (far ? 'Candles and trades from GeckoTerminal for this pool, drawn here; asked for again every minute (GeckoTerminal’s data, cached up to 90 s).' : 'Built live from on-chain swaps.') +
      (dex ? ' <a class="np-dex-xcheck" href="' + esc(dex) + '" target="_blank" rel="noopener nofollow">Cross-check on Dexscreener ↗</a>' : '') + '</p>' +
      '<p class="chart-src-note" hidden></p>' +
    '</div>';
  }
  function mountCharts(root) { if (window.mountOnChainCharts) mountOnChainCharts(root || document); }
  function group(id, title, openDefault, inner) {
    return '<details class="np-detail-group" data-group="' + id + '"' + (openDefault ? ' open' : '') + '>' +
      '<summary class="np-detail-h">' + title + '</summary><div class="np-detail-body">' + inner + '</div></details>';
  }
  /* ===== The audit summary — the whole token in plain English, at the top of every detail =============
     Everything below this in the panel is accurate and none of it is readable at a glance: a reader has to
     already know that "top holder 38%" is alarming and "liquidity $900" is fatal, and has to assemble the
     picture themselves from six separate sections. This says it in sentences instead, and it says the
     uncomfortable parts first.

     Every clause is conditional on the data actually being there. A figure we could not read produces NO
     sentence about it — it goes in the "couldn't check" line instead, because a confident summary that
     quietly omits what it does not know is worse than no summary. Nothing here is new information; it is the
     same numbers the sections below show, said the way a person would say them. */
  /* The audit's pieces, so the same sentences can be laid out two ways: stacked as "The short version"
     at the top of the classic detail body, or split across the dashboard (the bottom line and the gaps on
     its Safety card, the full rows one click away). One source of wording, so the two can never disagree. */
  // how deep the pool is against the claimed value, said the way a person would say it (the audit and the Market card share it)
  const depthSay = (ratio) => ratio < 2 ? 'A pool that thin cannot pay everyone out; getting back to cash may not be possible at the price shown.'
    : ratio < 8 ? 'Thin enough that a large sell moves the price a long way.'
    : 'Deep enough to trade in and out of at something near the price shown.';
  /* THE TOKEN'S LIQUIDITY, NOT ONE POOL'S. market.liquidityUsd is the DEEPEST pool's figure — the pool the chart draws
     and the pair the profile is keyed by — but a token can trade in up to 30 pools (p.pools; lib/multichain.js sums them
     into market.liquidityTotalUsd with market.poolCount), and a depth ratio against the TOKEN-WIDE market cap has to use
     what every pool holds, or depthSay says "a pool that thin cannot pay everyone out" of one pool when nine others
     could. With more than one pool known the total is the token's liquidity and the deepest pool is named beside it
     (liqAcross); with one pool, or no total read, it is the deepest pool's figure as before. Never a number that was not
     read: null stays null. The server's lowLiquidity flag still reads the pool it scored (the deepest), so its words
     ("Only $X pooled") keep that figure. Used by the audit's Money row, the dashboard's headline strip and Market card. */
  function liqOf(p) {
    const m = p.market || {};
    const total = (m.liquidityTotalUsd != null && isFinite(m.liquidityTotalUsd) && m.poolCount > 1) ? m.liquidityTotalUsd : null;
    const deepest = (m.liquidityUsd != null && isFinite(m.liquidityUsd)) ? m.liquidityUsd : null;
    return { usd: total != null ? total : deepest, total: total != null, pools: total != null ? m.poolCount : 0, deepest, capped: p.poolsCapped === true };
  }
  // "across N pools · deepest $X" (a sub-label) or, as prose, "across N pools (the deepest holds $X)" — only when the figure is a total
  // with the list capped (p.poolsCapped: Dexscreener stops at 30) the total is the LISTED pools', and says so; a deepest figure
  // that was not read is left out rather than printed as a dash
  const liqAcross = (L, prose) => {
    if (!L.total) return '';
    const n = 'across ' + (L.capped ? 'the ' + npNum(L.pools) + ' listed pools' : npNum(L.pools) + ' pools');
    if (L.deepest == null) return n;
    return prose ? n + ' (the deepest holds ' + npFmtUsd(L.deepest) + ')' : n + ' · deepest ' + npFmtUsd(L.deepest);
  };
  function auditParts(p) {
    const r = p.risk || {}, m = p.market || {}, h = p.holders || {}, t = p.token || {};
    const flags = activeFlags(p), health = healthOf(p), V = vendorFacts(p), ns = rwaCountedOf(p);
    const sym = t.symbol ? '$' + esc(t.symbol) : 'This token';

    // ---- the bottom line, in one sentence ----
    const age = p.pair && p.pair.ageMinutes != null ? npFmtAge(p.pair.ageMinutes) + ' old' : 'of unknown age';
    let line = sym + ' is ' + esc(age) + (p.pair && p.pair.quoteSymbol ? ', trading against ' + esc(p.pair.quoteSymbol) : '') + '. ';
    // another chain's contract powers the score does not count (vendorFacts) are named here too — "nothing tripped" over a blacklist was the PEPE case
    const vSay = V.length ? ' ' + esc(vendorLine(p, V)) + (ns ? ' — read the Contract card.' : ', which the score does not count — read the Contract card.') : '';
    if (ns) {
      // a real-world asset counted on evidence: no score in the sentence, and what the automatic flags found is still said
      line += 'There is no health score for it: it is a tokenized real-world asset, and the score is built for memecoin risks — its issuer keeps powers to pause it, freeze wallets or mint more by design. ' + (flags.length ? (flags.length === 1 ? 'One automatic check tripped' : flags.length + ' automatic checks tripped') + ', listed below.' : 'None of the automatic checks tripped.') + vSay;
    } else if (r.thinData) {
      line += 'We cannot say much about it yet — too little of it is readable to judge, which is an unknown, not a pass.' + vSay;
    } else if (flags.length) {
      line += 'Our checks score it <b' + ratingInk(health) + '>' + health + '/100</b> and ' + (flags.length === 1 ? 'one thing tripped' : flags.length + ' things tripped') + ', listed below.' + vSay;
    } else if (V.length) {
      line += 'Our checks score it <b' + ratingInk(health) + '>' + health + '/100</b> and nothing in the score tripped — but' + vSay;
    } else {
      line += 'Our checks score it <b' + ratingInk(health) + '>' + health + '/100</b> and nothing tripped — which is not the same as safe.';
    }

    const rows = [];
    // ---- the money ----
    const L = liqOf(p);   // token-wide where more than one pool is known, else the deepest pool's figure
    if (m.marketCap != null || L.usd != null) {
      let s = '';
      if (m.marketCap != null) s += 'Valued at <b>' + npFmtUsd(m.marketCap) + '</b>';
      if (L.usd != null) {
        s += (s ? ' on ' : 'There is ') + '<b>' + npFmtUsd(L.usd) + '</b> of liquidity' + (L.total ? ' ' + esc(liqAcross(L, true)) : '');
        // the number people cannot read on their own: what the pools are worth RELATIVE to the claim
        if (m.marketCap != null && m.marketCap > 0) {
          const ratio = L.usd / m.marketCap * 100;
          s += ' — about <b>' + pctPlain(ratio) + '</b> of the market cap. ' + depthSay(ratio);
        } else s += '.';
      } else s += ', but the pool behind it could not be read.';
      if (p.volume && p.volume.h24 != null) s += ' <b>' + npFmtUsd(p.volume.h24) + '</b> changed hands in the last 24 hours.';
      rows.push(['💰', 'Money', s]);
    }
    // ---- who owns it ----
    if (h.count != null || h.topHolderPct != null) {
      let s = '';
      // on Solana GoPlus does not say whether its count is of wallets or token accounts, so the count is said as its figure (holderSrcHTML)
      if (h.count != null) s += '<b>' + npNum(h.count) + '</b> ' + (chainOf(p).slug === 'solana' ? 'holder' + (h.count === 1 ? '' : 's') + ' as GoPlus Security counts them' : 'wallet' + (h.count === 1 ? '' : 's') + ' hold it') + (h.count < 25 ? ' — few enough that a handful of people set the price' : '') + '. ';
      if (h.topHolderPct != null) {
        s += 'The largest holds <b>' + pctPlain(h.topHolderPct) + '</b>';
        if (h.top10Pct != null) s += ' and the top ten hold <b>' + pctPlain(h.top10Pct) + '</b>';
        s += h.topHolderPct >= 30 ? ' — one wallet alone can move the price against you.'
           : h.topHolderPct >= 15 ? ' — concentrated enough that one seller matters.'
           : ' — no single wallet dominates.';
      }
      rows.push(['👥', 'Who owns it', s]);
    }
    // ---- the contract ----
    {
      const bits = [], o = ownership(p);   // the one ownership read every surface shares — this row and the Contract card cannot disagree
      const gp = perGP(p), og = ownSrc(p);   // " (per GoPlus)" where GoPlus read it: the source on another EVM chain; the owner there, or at home when it named the owner
      if (t.isVerified === true) bits.push('The source code is published' + gp + ', so it can be read and checked.');
      else if (t.isVerified === false) bits.push('The source code is <b>not published</b>' + gp + ', so nobody outside can see what it actually does.');
      if (o.kind === 'authorities') {   // Solana: the mint and freeze authorities are what "renounced" means there
        if (o.renounced === true) bits.push('Mint and freeze authorities revoked — nobody can mint more or freeze holders.');
        else if (o.renounced === false) bits.push(heldSay(o));
        else bits.push('Whether the mint and freeze authorities are revoked could not be read.');
      } else if (o.caveats.length) {   // Ethereum: GoPlus reads past the owner address, and a take-back path or a hidden owner is not "renounced"
        bits.push('Ownership is <b>not truly renounced</b>' + (o.zero ? ', though the owner reads as ' + (o.burn ? deadWord(o.burn) + ' ' + esc(shortAddr(o.burn)) : 'the zero address') : '') + ': GoPlus Security reads that ' + esc(o.caveats.join(' and ')) + '.');
      } else if (o.renounced === true) bits.push('Ownership is renounced' + og + ' — the owner can no longer change the rules.');
      else if (o.renounced === false) bits.push('Ownership is <b>not renounced</b>' + og + ': whoever holds it can still change how the token behaves.');
      // on another chain a missing owner is a reading — not made, or made with no owner named — never a claim about the code;
      // on the home chain the Contract card carries the server's own owner() answer, so this row stays quiet as it always did
      else if (o.vendor) bits.push(o.answered ? 'GoPlus Security named no owner for the contract, so whether ownership is renounced was not read.' : 'Who owns the contract could not be read (GoPlus Security did not answer).');
      if (bits.length) rows.push(['📄', 'The contract', bits.join(' ')]);
    }
    // ---- what another chain's contract read found that the score does not count (vendorFacts) ----
    if (V.length) {
      rows.push(['⚠️', 'What the contract read found',
        V.map(x => '<b>' + esc(x.word) + '</b> — ' + esc(x.say) + '.').join('<br>') + '<br>Read by ' + esc(andList([...new Set(V.map(x => srcLc(x.src || vendorSrc(p))))])) + ' — an automated reading, not an audit' + (ns ? '.' : ', and not counted in the score.')]);
    }
    // ---- what tripped, named plainly ----
    if (flags.length) {
      rows.push(['🚩', flags.length === 1 ? 'What tripped' : 'What tripped (' + flags.length + ')',
        flags.map(k => '<b>' + esc(FLAG[k].word(p)) + '</b> — ' + esc(FLAG[k].say(p))).join('<br>')]);
    }
    // ---- and, always, what we could not check (unreadGaps — the same list the verdict's caveat names) ----
    const gaps = unreadGaps(p);
    rows.push(['❓', 'What we could not check',
      gaps.length ? 'We could not read ' + esc(gaps.join(', ')) + '. That is missing information, <b>not a pass</b> — every check above is only as good as the data behind it.'
                  : 'Nothing — every check above had the data it needed.']);
    return { line, rows, gaps };
  }
  const auditRowsHTML = (rows) => '<dl class="np-audit-rows">' +
    rows.map(([ico, k, v]) => '<div class="np-audit-row"><dt><span aria-hidden="true">' + ico + '</span> ' + esc(k) + '</dt><dd>' + v + '</dd></div>').join('') + '</dl>';
  const AUDIT_FINE = '<p class="np-audit-fine">Read from public on-chain data and automated heuristics — not an audit, not a guarantee, and never advice to buy. Most new tokens go to zero.</p>';
  function auditHTML(p) {
    const A = auditParts(p);
    return '<section class="np-audit">' +
      '<h3 class="np-audit-h">📋 The short version</h3>' +
      '<p class="np-audit-lead">' + A.line + '</p>' +
      auditRowsHTML(A.rows) + AUDIT_FINE +
    '</section>';
  }

  // "Why we say …": the flags in sentences, or the clean line (the classic body and the dashboard's Safety card)
  function whyHTML(p, hTag) {
    const T = verdictOf(p), flags = activeFlags(p), hx = hTag || 'h3', V = vendorFacts(p);
    if (flags.length || V.length) {
      /* Off the scanner page this heading is the ONLY verdict text there is — window.NPCard.detailHTML
         ships this panel into the Send Wall, communities, support, profiles and the token modal, where
         there is no chip, no icon and no byline. So the attribution has to live in the sentence itself.
         It also cannot be left alone: this branch renders only when flags.length is truthy, and a
         reader-bar pass can carry flags, so the old wording would print "Why we say Looks Good, Send It"
         directly above a list of warnings the site itself raised. */
      // a real-world asset has no verdict to explain: the heading says what the list is
      let why = '<section class="np-why"><' + hx + ' class="np-why-h">' + (T.noScore ? 'What the automatic checks found' : (T.yours ? 'Why your settings say ' : 'Why we say ') + '<span class="np-verdict-word ' + T.cls + '">' + T.word + '</span>') + '</' + hx + '><ul class="np-why-list">';
      flags.forEach(k => { why += '<li class="np-why-' + (FLAG[k].sev === 'bad' ? 'bad' : 'warn') + '"><span aria-hidden="true">' + FLAG[k].ico + '</span> ' + esc(FLAG[k].say(p)) + '</li>'; });
      // another chain's contract powers (vendorFacts): found by the read, not in the score — said so, so the list and the number agree
      V.forEach(x => { why += '<li class="np-why-warn"><span aria-hidden="true">' + factIco(x.k) + '</span> ' + esc((x.src || vendorSrc(p)) + ' reports: ' + x.word + ' — ' + x.say + '. ' + (T.noScore ? 'The Contract card has the read.' : 'Not counted in the score; the Contract card has the read.')) + '</li>'; });
      return why + '</ul></section>';
    }
    if (T.noScore) return '<section class="np-why"><p class="np-why-clean">✔ None of the automatic checks tripped. They are built for memecoin risks and are not a rating of a real-world asset — the real-world-asset card has its issuer facts. Do your own research.</p></section>';
    return '<section class="np-why"><p class="np-why-clean">✔ No automatic red flags tripped. That doesn\'t mean it\'s safe — most new tokens still go to zero. Do your own research.</p></section>';
  }

  /* ---------- the detail's building blocks (the classic body and the dashboard both use these) ---------- */
  const moveChip = (lbl, v) => v == null ? '' : '<span class="price-chip ' + (v >= 0 ? 'up' : 'down') + '">' + lbl + ' ' + (v >= 0 ? '▲' : '▼') + pctPlain(Math.abs(v)) + '</span>';
  function reservesHTML(p) {
    const m = p.market || {};
    return m.reserves ? '<p class="np-reserves">💧 Pooled: <b>' + npCompact(m.reserves.tokenAmount) + '</b> ' + esc(p.token.symbol) + ' + <b>' + npCompact(m.reserves.quoteAmount) + '</b> ' + esc(m.reserves.quoteSymbol) + '</p>' : '';
  }
  function volBarsHTML(p) {
    const v = p.volume || {};
    const vmax = Math.max(v.m5 || 0, v.h1 || 0, v.h6 || 0, v.h24 || 0, 1);
    const vbar = (x, lbl) => '<span class="np-vbar" style="height:' + Math.max(4, Math.round((x || 0) / vmax * 100)) + '%"><i>' + lbl + '</i></span>';
    return '<div class="np-vol" role="img" aria-label="Volume: 5m ' + npFmtUsd(v.m5) + ', 1h ' + npFmtUsd(v.h1) + ', 6h ' + npFmtUsd(v.h6) + ', 24h ' + npFmtUsd(v.h24) + '">' +
      vbar(v.m5, '5m') + vbar(v.h1, '1h') + vbar(v.h6, '6h') + vbar(v.h24, '24h') + '</div>';
  }
  // the bars with their label and a ⤢: drawn once, so the full-screen view shows a copy (data-cf-unit="clone")
  function volWrapHTML(p, lbl) {
    return '<div class="np-vol-wrap" data-cf-unit="clone" data-cf-title="' + esc((p.token.symbol ? '$' + p.token.symbol + ' — ' : '') + 'volume by window') + '">' +
      '<div class="lbl np-vol-lbl"><span>' + lbl + '</span><button class="cf-open" type="button" data-cf-open aria-haspopup="dialog" aria-label="Show the ' + esc((p.token.symbol ? '$' + p.token.symbol + ' ' : '') + 'volume chart') + ' full screen" data-tip="Opens this chart full screen — Close or Esc brings it back"><i class="cf-ico" aria-hidden="true"></i></button></div>' +
      volBarsHTML(p) + '</div>';
  }
  function marketKvHTML(p) {
    const m = p.market || {}, r = p.risk || {}, supply = supplyOf(p), L = liqOf(p);
    return '<div class="np-kv">' +
      '<div class="hstat"><div class="lbl">Price</div><div class="val">' + npPrice(m.priceUsd) + '</div></div>' +
      // the token's liquidity (liqOf): a total across its pools when more than one is known, with the deepest pool named under it
      '<div class="hstat"><div class="lbl">Liquidity' + (L.total ? ' · ' + npNum(L.pools) + ' pools' : '') + '</div><div class="val' + (r.lowLiquidity ? ' red' : '') + '">' + npFmtUsd(L.usd) + '</div></div>' +
      (L.total ? '<div class="hstat"><div class="lbl">Deepest pool</div><div class="val">' + npFmtUsd(L.deepest) + '</div></div>' : '') +
      '<div class="hstat np-soft"><div class="lbl">Market cap ⚠︎</div><div class="val">' + npFmtUsd(m.marketCap) + '</div></div>' +
      '<div class="hstat np-soft"><div class="lbl">FDV ⚠︎</div><div class="val">' + npFmtUsd(m.fdv) + '</div></div>' +
      '<div class="hstat"><div class="lbl">Total supply</div><div class="val">' + (supply != null ? npCompact(supply) : '—') + '</div></div>' +
      // a stored watchlist snapshot is client-supplied: coerced, never printed raw
      '<div class="hstat"><div class="lbl">Decimals</div><div class="val">' + (p.token.decimals != null && Number.isFinite(+p.token.decimals) ? String(+p.token.decimals) : '—') + '</div></div>' +
    '</div>';
  }
  // the 24h buy/sell flow bar, or '' when nothing traded
  function flowHTML(p) {
    const r = p.risk || {}, t24 = (p.txns && p.txns.h24) || {};
    const b = t24.buys || 0, s = t24.sells || 0;
    if (!(b + s > 0)) return '';
    return '<div class="np-flow"><div class="np-flow-bar" role="img" aria-label="' + npNum(b) + ' buys, ' + npNum(s) + ' sells, 24h">' +
      '<span class="np-flow-buy" style="flex:' + Math.max(b, 0.001) + '"></span><span class="np-flow-sell" style="flex:' + Math.max(s, 0.001) + '"></span></div>' +
      '<p class="np-flow-legend"><span class="np-buy">' + npNum(b) + ' buys</span> · <span class="np-sell">' + npNum(s) + ' sells</span>' +
      // the note reads the COUNTS, so it rides only on the count-based flag: on another chain the flag is GoPlus's verdict
      // (risk.honeypotSource 'goplus'), said in the vendor's words by FLAG.honeypotSuspect, and the bar may show plenty of sells
      (r.honeypotSuspect && r.honeypotSource !== 'goplus' ? ' <span class="np-flow-note">— here, buys with almost no sells is a <b>red flag</b>, not a green one.</span>' : '') + '</p></div>';
  }
  // a coin the price feed does not index but whose market was read from its own pool (market.source 'reserves') has real 24h counts
  const poolRead = (p) => !!(p.market && p.market.source === 'reserves');
  const noTradesHTML = (p) => '<p class="np-why-clean">' + (p.indexed || poolRead(p) ? 'No trades recorded in the last 24 hours.' : 'No trade counts — the price feed does not index this pair, so buys and sells are not counted here.') + '</p>';
  function txTableHTML(p) {
    const tx = p.txns || {}, z = { buys: 0, sells: 0 };
    const txrow = (lbl, o) => '<tr><td>' + lbl + '</td><td class="np-tx-buy">' + npNum(o.buys) + '</td><td class="np-tx-sell">' + npNum(o.sells) + '</td></tr>';
    return '<div class="np-txwrap"><table class="np-txtable"><thead><tr><th>Window</th><th>Buys</th><th>Sells</th></tr></thead><tbody>' +
      txrow('1h', tx.h1 || z) + txrow('6h', tx.h6 || z) + txrow('24h', tx.h24 || z) + '</tbody></table></div>';
  }
  /* where a holder count came from: the home chain's own transfer ledger (wallets with a balance, as of a block), an indexer
     while that ledger is still being built — or, on another chain, GoPlus Security's read (lib/multichain.js: holders.source
     'goplus', holders.kind 'wallets' | 'token accounts'). This site builds no ledger on Ethereum or Solana, so the indexer
     line's "being built" was false there; `p` says which chain the count is from. */
  const holderSrcName = (h) => h.source === 'goplus' ? 'GoPlus Security' : String(h.source || '');
  function holderSrcHTML(h, p) {
    if (h.count == null || !h.source) return '';
    if (h.source === 'chain') return ' <small class="np-src np-src-chain" title="Counted from every Transfer event the token has emitted, read from the chain itself">on-chain' + (h.block ? ' · block ' + esc(String(h.block)) : '') + '</small>';
    if (p && foreignChain(p)) {
      /* The COUNT and the LIST are two different claims. On an EVM chain GoPlus counts holding addresses — wallets. On
         Solana it does not say whether its holder_count counts owners or token accounts, so the count is said as GoPlus's
         own figure and nothing more; the top-holder list is keyed by owner (lib/multichain.js, holders.kind 'wallets'),
         or by token account on a profile stored before that change. */
      const evm = chainOf(p).evm, list = h.kind === 'token accounts' ? 'token account (one wallet can hold more than one)' : 'wallet';
      const what = evm ? 'holders counted by wallets' : 'holders as GoPlus counts them (it does not say whether that is wallets or token accounts); the top holders are listed by ' + list;
      return ' <small class="np-src" title="From ' + esc(holderSrcName(h)) + '’s read — ' + what + '; this site reads no transfer ledger on ' + esc(chainOf(p).name) + '">' + esc(h.source === 'goplus' ? 'GoPlus' : h.source) + (evm ? ' · wallets' : '') + '</small>';
    }
    return ' <small class="np-src" title="From an indexer (' + esc(h.source) + '); the chain’s own ledger is being built">' + esc(h.source) + '</small>';
  }
  function holderCountHTML(h, p) { return '<p class="np-supply"><b>' + esc(h.count != null ? (npNum(h.count) + ' holders') : 'not indexed yet') + '</b>' + holderSrcHTML(h, p) + '</p>'; }
  function concHTML(h) {
    if (h.topHolderPct == null) return '';
    return '<div class="np-conc"><div class="np-conc-bar"><span class="np-conc-top" style="width:' + Math.min(100, h.topHolderPct).toFixed(1) + '%"></span>' +
      (h.top10Pct != null ? '<span class="np-conc-10" style="width:' + Math.min(100, Math.max(0, h.top10Pct - h.topHolderPct)).toFixed(1) + '%"></span>' : '') + '</div>' +
      '<p class="np-conc-txt">👥 Top wallet owns <b>' + pctPlain(h.topHolderPct) + '</b>' + (h.top10Pct != null ? ', top 10 own <b>' + pctPlain(h.top10Pct) + '</b>' : '') + '.</p></div>';
  }
  // holders #from+1 … #to, each with its share and a copy button
  function topHoldersHTML(h, from, to) {
    const list = (h.top || []).slice(from, to);
    if (!list.length) return '';
    return '<div class="np-holders" role="list" aria-label="' + (from ? 'Holders #' + (from + 1) + ' to #' + (from + list.length) : 'Top holders') + '">' + list.map((x, i) => {
      const n = from + i + 1;
      return '<div class="np-holder" role="listitem"><span class="np-hrank">#' + n + '</span><code>' + esc(shortAddr(x.address)) + '</code>' + copyBtn(x.address, 'address of holder #' + n + ' ' + shortAddr(x.address)) +
        '<span class="np-hpct">' + (x.pct != null ? pctPlain(x.pct) : '—') + '</span></div>';
    }).join('') + '</div>';
  }
  function ownerLineHTML(p) {
    const o = ownership(p);   // the one ownership read (above) — the same answer the audit's contract row gives
    if (o.kind === 'authorities') {   // Solana's version of ownership: the mint and freeze authorities
      if (o.renounced === true) return '<p class="np-owner renounced">🛡️ <b>Mint and freeze authorities revoked</b> — nobody can mint more or freeze holders’ accounts.</p>';
      if (o.renounced === false) return '<p class="np-owner owned">🔑 ' + heldSay(o) + '</p>';
      return '<p class="np-owner">🔑 The mint and freeze authorities could not be read — not a pass, missing information.</p>';
    }
    // Ethereum: GoPlus reads past the owner address — a zero owner with a take-back path or a hidden owner is not renounced
    if (o.caveats.length) return '<p class="np-owner owned">🔑 <b>Not truly renounced</b> — ' + (o.owner ? 'owner ' + addrLinkHTML(p, o.owner, 'the owner address') + esc(kindWord(o.isContract)) + ', and ' : o.zero ? 'the owner reads as ' + (o.burn ? deadWord(o.burn) + ' <code>' + esc(shortAddr(o.burn)) + '</code>' : 'the zero address') + ', but ' : '') + 'GoPlus Security reads that ' + esc(o.caveats.join(' and ')) + '.</p>';
    // the home chain's two lines stay byte-for-byte as they were; on another EVM chain they say whose read they are (perGP)
    /* Renounced: the owner is a dead address nobody holds a key to — named, so the reader sees where ownership went — and the
       owner's powers the contract read found are said to be unusable now (vendorNeutral; owner, 2026-10-24). A live owner is
       shown as a link to the explorer, with whether it is a contract or a wallet. */
    if (o.renounced === true) { const N = vendorNeutral(p); return '<p class="np-owner renounced">🛡️ <b>Ownership renounced</b> — ' + (o.burn ? 'the owner is ' + deadWord(o.burn) + ' <code>' + esc(shortAddr(o.burn)) + '</code> nobody holds a key to, so ' : '') + 'the deployer can no longer change the contract' + ownSrc(p) + '.' + (N.length ? ' Its ' + esc(andList(N.map(x => x.word.toLowerCase()))) + ' function' + (N.length > 1 ? 's' : '') + ' can no longer be used by the owner.' : '') + '</p>'; }
    if (o.owner) return '<p class="np-owner owned">🔑 Owner ' + addrLinkHTML(p, o.owner, 'the owner address') + esc(kindWord(o.isContract)) + ' <b>— can still change the contract' + ownSrc(p) + '.</b></p>';
    // no owner and not renounced: on another chain that is a reading — not made, or made with no owner named — never a claim
    // about the contract's code (the home chain's "no standard owner() function" is its own node's answer, kept below)
    if (o.vendor) return o.answered
      ? '<p class="np-owner">🔑 Owner not read — GoPlus Security answered but named no owner (no owner() function, or one it could not find). Not a pass, missing information.</p>'
      : '<p class="np-owner">🔑 Owner could not be read (GoPlus did not answer) — not a pass, missing information.</p>';
    return '<p class="np-owner">🔑 Owner unknown (no standard owner() function).</p>';   // the home chain: the server's own owner() call found none
  }
  /* An address the reader may want to look at — the owner, an LP holder, an authority — as a link to the chain's explorer (new tab)
     with a copy button (owner, 2026-10-24: "if another address is the owner of the contract or liquidity make sure the users can
     see that contract address"), and what kind of address it is when the node or GoPlus said (a contract / a wallet). */
  function addrLinkHTML(p, addr, label) {
    const c = chainOf(p), a = String(addr || ''); if (!a) return '';
    return '<a class="np-addr-link" href="' + esc(c.explorer + c.paths.address + a) + '" target="_blank" rel="noopener nofollow" data-tip="' + esc('Opens ' + (label || 'this address') + ' on ' + c.name + '’s explorer in a new tab') + '"><code>' + esc(shortAddr(a)) + '</code> ↗</a> ' + copyBtn(a, label || 'address');
  }
  const kindWord = (isContract) => isContract === true ? ' (a contract)' : isContract === false ? ' (a wallet)' : '';
  // "blacklist", "blacklist and pausable transfers", "mintable, blacklist and pausable transfers"
  const andList = (xs) => xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
  const deadWord = (a) => /^0x0{40}$/i.test(String(a || '')) ? 'the zero address' : 'a burn address';
  // whose read the owner is: the chain's own owner() on Robinhood Chain; GoPlus's where it was the one that named it
  const ownSrc = (p) => perGP(p) || (p.token && p.token.ownerSource === 'goplus' ? ' (per GoPlus)' : '');
  // the verified-source line: the home chain's words exactly as they were; " (per GoPlus)" where GoPlus read it (is_open_source)
  const verifiedLineHTML = (p) => '<p class="np-supply">' + (p.token.isVerified === true ? '📄 <b>Verified</b> contract source' + perGP(p) : p.token.isVerified === false ? '📄 <b class="red">Unverified</b> — source not published' + perGP(p) : '📄 Verification unknown') + '</p>';
  function addrRowsHTML(p) {
    const r = p.risk || {};
    return '<div class="np-addr-row"><span class="np-addr-lbl">Token</span>' + addrFit(p.token.address) + copyBtn(p.token.address, 'token contract address') + '</div>' +
      '<div class="np-addr-row"><span class="np-addr-lbl">Pair (LP)</span>' + addrFit(p.pair.address) + copyBtn(p.pair.address, 'pair address') + '</div>' +
      // the deployer on another EVM chain is GoPlus's creator_address, and says so — on Robinhood Chain too, when GoPlus named it (deployerSource)
      (p.token.deployer ? '<div class="np-addr-row"><span class="np-addr-lbl">Deployer' + (perGP(p) || (p.token.deployerSource === 'goplus' ? ' (per GoPlus)' : '')) + '</span><code>' + esc(shortAddr(p.token.deployer)) + '</code>' + copyBtn(p.token.deployer, 'deployer address') + (r.serialDeployer ? ' <span class="np-flag np-flag--bad">' + npNum(r.deployerLaunches) + ' launched' + (r.deployerDied ? ' · ' + npNum(r.deployerDied) + ' dead' : '') + '</span>' : '') + '</div>' : '');
  }
  const HONEST = '<p class="np-honest">Auto-flags are heuristics from public data — not a guarantee and not an audit. Most new tokens go to zero. We don\'t tell you to buy. Entertainment only.</p>';

  function bodyHTML(p, sections, opts) {
    const S = sections || state.sections; opts = opts || {}; // S = which sections start open; opts.hideCall hides the "Make a Send Call" CTA (e.g. inside a Send Call widget)
    const h = p.holders;

    // A. Market
    const marketInner = marketKvHTML(p) + reservesHTML(p) + capTrail(p) +
      volWrapHTML(p, 'Volume') +
      '<div class="np-moves">' + moveChip('1h', p.priceChange.h1) + moveChip('6h', p.priceChange.h6) + moveChip('24h', p.priceChange.h24) + '</div>';

    // B. Activity — flow bar + full txn table
    const activityInner = (flowHTML(p) || noTradesHTML(p)) + (p.indexed ? txTableHTML(p) : '');

    // C. Holders — count + concentration + top-10
    const holdersInner = holderCountHTML(h, p) + concHTML(h) + topHoldersHTML(h, 0, 10) +
      (h.count == null ? '<p class="np-why-clean">Holder data lags for brand-new tokens — check back in a bit.</p>' : '');

    // D. Contract — the copy hub
    const contractInner = addrRowsHTML(p) + ownerLineHTML(p) + verifiedLineHTML(p) +
      /* Send Call and Pin used to sit here as well. They are state-changing — one of them permanently —
         and this group is collapsed by default, so they were both buried AND duplicated by the action bar
         at the foot of the panel. Two "Make a Send Call" buttons on one card, each arming separately, is
         a hazard on an action that can never be undone. The links stay: they belong with the contract. */
      '<div class="np-actions">' +
        '<a class="btn btn-sm btn-ghost" data-tip="Opens this token on the chain explorer in a new tab" href="' + esc(p.links.explorer) + '" target="_blank" rel="noopener nofollow">🔍 Explorer ↗</a>' +
        (p.indexed && dexOf(p) ? '<a class="btn btn-sm btn-ghost" data-tip="Opens this pair on Dexscreener in a new tab" href="' + esc(dexOf(p)) + '" target="_blank" rel="noopener nofollow">📈 Chart ↗</a>' : '') +   // only a pair Dexscreener lists: a link to "not found" is no chart
      '</div>';

    return '<div class="np-body">' + brandHeadHTML(p) + auditHTML(p) + whyHTML(p) +
      group('chart', '📈 Chart', S.chart !== false, chartHTML(p)) +
      (rwaCountedOf(p) ? '' : group('score', '🎯 Score breakdown', S.score, breakdownHTML(p))) +   // a real-world asset: no score to break down
      group('market', '📊 Market', S.market, marketInner) +
      group('activity', '🔁 Activity', S.activity, activityInner) +
      group('holders', '👥 Holders', S.holders, holdersInner) +
      // the first buyers this pool ever had — filled in by block0.js wherever this body is inserted
      group('block0', '🎯 Block 0 — the first buyers', S.block0 !== false, '<div class="np-b0" data-token="' + esc(p.token.address) + '"></div>') +
      // wallets that bought and moved tokens in the same block — filled in by bundlers.js, like block 0 above
      group('bundles', '📦 Bundlers — bought and moved in one block', S.bundles !== false, '<div class="np-bd" data-token="' + esc(p.token.address) + '"></div>') +
      group('contract', '📄 Contract &amp; copy', S.contract, contractInner) +
      (tgTokenLink(p.token.address) ? '<p class="np-tg-row">' + tgTokenLink(p.token.address) + '</p>' : '') +
      HONEST +
      /* THE FOOT OF THE RESEARCH. Somebody who has just read the score breakdown, the market, the holders
         and block 0 has finished doing their research, and the three things they might now want to DO are
         right here rather than hidden inside a collapsed group: call it, keep it, or watch it. It sits
         after the honesty line deliberately — the same order the Hot Feed card uses — so the caveat is
         read before the buttons, not after them. Nothing here recommends anything; they are the three
         actions the reader already had, gathered where the reading ends. */
      '<div class="np-body-actions">' +
        // the same Send Call pair every view of a token ends in — 📣 to the Wall, 🛡️ to your Send Squad when you are in one — opening the composer (compose.js)
        (opts.hideCall || viewOnlyOf(p) || !(window.COMPOSE && COMPOSE.callRowHTML) ? '' : COMPOSE.callRowHTML(p.token.address, { cls: 'np-call-row', viewed: true })) +   // this card IS the full detail
        pinBtnHTML(p) +
        (window.Watchlist ? Watchlist.btnHTML(p, 'btn btn-sm btn-ghost np-watch-wide', true) : '') +
      '</div></div>';
  }

  /* ═══ THE TOKEN DASHBOARD ═════════════════════════════════════════════════════════════════════════
     The default view of a token everywhere the site lets someone read more about one: the Scanner's
     result (/dex?scan=…, the page a link can share), the token popup that every $TICKER chip,
     runner row, community and squad button opens, a radar row, a Hot Feed slide, a call's "full
     on-chain detail" and a saved watchlist row.

     Laid out the way people already read a token on a DEX screener — who it is and what it trades at
     across the top, the headline figures in one strip, the chart in the middle — but every figure on it
     is the same read the classic detail body shows, and nothing is added that we do not read. Each card
     shows what matters at a glance and keeps the rest one click away in its "More" pop-down.

     Carried over unchanged:
       · a figure we could not read says "not read yet" — never a 0, a dash beside real numbers, or a pass
       · the caveat sits before the buttons, so it is read before anything is done
       · the Send Call pair is marked viewed: this IS the full detail, so a call made from it is not
         flagged "without DYOR" (compose.js clears that flag for this token only)
     The columns come from a container query on the dashboard itself, so the same markup reads as a page,
     inside the popup and at phone width without knowing where it was put. The heavy reading (chart,
     activity, the score breakdown) is the wide middle column; the safety read and the contract are on its
     left; the market, holders, block 0, community and links on its right. On a phone it is one column in
     source order, which is also the order focus and a screen reader take. */
  let dashSeq = 0;
  const dashLast = new Map();   // token address → the profile its dashboard was drawn from (bounded below)
  const UNREAD = '<span class="tkd-unread">not read yet</span>';
  const dashUsd = (n) => (n == null || !isFinite(n)) ? UNREAD : npFmtUsd(n);
  // one figure in the strip; a flagged figure names its flag in words (🚩 a red flag, ⚠︎ a warning) — never colour alone
  function dashStat(k, lbl, val, sub, p, flagKey) {
    const f = flagKey && FLAG[flagKey], sev = f ? (f.sev === 'bad' ? 'bad' : 'warn') : '';
    return '<div class="tkd-stat' + (sev ? ' is-' + sev : '') + '" data-k="' + k + '"><dt>' + lbl + '</dt>' +
      '<dd><b class="tkd-stat-v">' + val + '</b>' + (sub ? '<span class="tkd-stat-sub">' + sub + '</span>' : '') +
      (f ? '<span class="tkd-stat-flag">' + (sev === 'bad' ? '🚩 ' : '⚠︎ ') + '<span class="sr-only">' + (sev === 'bad' ? 'Red flag: ' : 'Warning: ') + '</span>' + esc(flagWord(flagKey, p)) + '</span>' : '') + '</dd></div>';
  }
  // one card: a heading, what matters at a glance, and — when there is more — a pop-down with the rest
  function dashCard(u, id, hn, title, body, more, moreLbl, aside) {
    const hid = u + '-' + id;
    return '<section class="tkd-card tkd-card--' + id + '" aria-labelledby="' + hid + '">' +
      '<h' + hn + ' class="tkd-card-h" id="' + hid + '"><span class="tkd-card-t">' + title + '</span>' + (aside ? '<span class="tkd-card-aside">' + aside + '</span>' : '') + '</h' + hn + '>' +
      '<div class="tkd-card-b">' + body + '</div>' +
      (more ? '<details class="tkd-more"><summary class="tkd-more-s"><span class="tkd-more-lbl">' + moreLbl + '</span><span class="tkd-more-caret" aria-hidden="true"></span></summary><div class="tkd-more-b">' + more + '</div></details>' : '') +
    '</section>';
  }
  // the first-block read in a sentence and three figures; block0.js draws the whole ledger in the card's pop-down
  function block0SummaryHTML(p) {
    const r = p.risk || {}, sn = r.snipers || {};
    if (sn.wallets == null) return '<p class="tkd-note">🌫️ The first-block read isn’t finished for this token — who bought in block 0 is still an open question, not a pass.</p>';
    if (sn.wallets === 0) return '<p class="tkd-line">✔ Nobody bought in the very first block' + (sn.block0 ? ' (block ' + esc(String(sn.block0)) + ')' : '') + '.</p>';
    // the server's own three answers (sniperVerdict): passed, sold, or not every wallet could be followed yet
    const say = r.sniperDump ? FLAG.sniperDump.say(p) : r.sniperHeavy ? FLAG.sniperHeavy.say(p)
      : r.sniperOk === true ? 'Nothing in the first block tripped our check — which is not the same as safe.'
      : r.sniperOk === false ? 'Some of these wallets have sold since — the pop-down shows each one.'
      : 'Not every one of these wallets could be followed yet, so this is still an open question, not a pass.';
    return '<dl class="tkd-mini">' +
      '<div><dt>Wallets in block 0</dt><dd>' + npNum(sn.wallets) + '</dd></div>' +
      '<div><dt>Took</dt><dd>' + (sn.snipedPct != null ? pctPlain(sn.snipedPct) + ' of the circulating float' : UNREAD) + '</dd></div>' +
      '<div><dt>Still hold</dt><dd>' + (sn.holdsPct != null ? pctPlain(sn.holdsPct) + ' of the float' : UNREAD) + '</dd></div>' +
    '</dl><p class="tkd-line' + (r.sniperDump ? ' tkd-bad' : r.sniperHeavy ? ' tkd-warn' : '') + '">' + (r.sniperDump || r.sniperHeavy ? '🎯 ' : '') + esc(say) + '</p>';
  }
  /* The bundler read in a sentence and a few figures. `b` is the server's summary (applyBundleFlags puts it on every token
     as risk.bundles, and /api/token/bundlers sends the same shape), so the card says the same thing wherever a token's
     details open — and bundlers.js redraws it in place the moment a read that was still running comes back, so a token
     with none says "No bundlers" without anyone reloading. bundlers.js draws every bundler and wallet in the pop-down. */
  /* The three dev-playbook findings, said in figures rather than left as a penalty with a label (lib/devpatterns.js).
     Each is appended to whatever else the bundler card says, because a token can trip any of them with no bundler at
     all: a sweep is spread over weeks, and the gate and the fee address are read from the contract's own events. */
  function devPatternHTML(b) {
    let h = '';
    const t = b.sweepTop;
    if (b.sweeps > 0 && t) {
      h += '<p class="tkd-line tkd-warn">🧹 <b>' + npNum(b.sweepFeeders) + ' wallets were funneled into one seller.</b> They made ' + npNum(t.buys) +
        ' buy' + (t.buys === 1 ? '' : 's') + ', each passing on about ' + (t.medianForwardedPct == null ? 'all' : Math.round(t.medianForwardedPct) + '%') +
        ' of what it bought to ' + shortAddr(t.collector) + ' and never selling for itself, and the group ' +
        (t.netPctOfCost == null || Math.abs(t.netPctOfCost) < 0.5 ? 'came out level on what it spent'
          : t.netPctOfCost < 0 ? 'finished ' + Math.abs(Math.round(t.netPctOfCost * 10) / 10) + '% down on what it spent'
          : 'came out level on what it spent (' + (Math.round(t.netPctOfCost * 10) / 10) + '% up, after all that buying)') +
        '. Trading seeks profit; buying the look of demand does not.</p>';
    }
    if (b.gateExempted > 0) {
      h += '<p class="tkd-line tkd-warn">🔓 <b>' + npNum(b.gateExempted) + ' wallet' + (b.gateExempted === 1 ? ' was' : 's were') +
        ' let through the trading gate before it opened.</b> The contract exempted ' + (b.gateExempted === 1 ? 'it' : 'them') +
        (b.gateWallets && b.gateWallets.length ? ' (' + b.gateWallets.map(shortAddr).join(', ') + ')' : '') +
        ', ' + (b.gateExempted === 1 ? 'it' : 'they') + ' bought' + (b.gateFirstEarlyBuy != null ? ' from block ' + npNum(b.gateFirstEarlyBuy) : '') +
        ', and trading opened for everybody else at block ' + npNum(b.gateBlock) + '.</p>';
    }
    if (b.taxLocked === true) {
      h += '<p class="tkd-line tkd-warn">💸 <b>The fee is paid to a wallet, and locked there.</b> It was pointed at ' + shortAddr(b.taxRecipient) +
        (b.taxSetAt != null ? ' at block ' + npNum(b.taxSetAt) : '') + ', and ownership was renounced' +
        (b.taxRenouncedAt != null ? ' at block ' + npNum(b.taxRenouncedAt) : '') +
        ' — so nobody can ever change it again, the person who set it included. A renounce normally reads as reassurance; with a fee pointed at a wallet it is the opposite.</p>';
    }
    return h;
  }
  function bundleSummaryHTML(b) {
    b = b || {};
    const sh = (n) => n == null ? UNREAD : (n === 0 ? '0%' : n < 0.1 ? 'under 0.1%' : pctPlain(n)) + ' of supply';   // a dust share is never rounded to zero
    if (b.status === 'unknown') return '<p class="tkd-note">No pool the site knows trades this token, so there are no buys to read for bundlers.</p>';
    if (b.bundlers == null) {
      const why = b.status === 'failed' ? 'The bundler read could not finish for this token yet'
        : b.status === 'busy' ? 'Many tokens are being read for bundlers right now — this one is asked for again in a moment'
        : b.status === 'unscanned' ? 'Not read for bundlers yet — it is asked for as this opens'
        : 'Reading every buy and transfer of this token for bundlers now';
      return '<p class="tkd-note">🌫️ ' + why + ' — whether anyone bought and moved tokens in the same block is still an open question, not a pass.</p>';
    }
    if (b.bundlers === 0 && b.fromBlock === null) return '<dl class="tkd-mini"><div><dt>Bundlers</dt><dd>None found</dd></div></dl><p class="tkd-line">✔ <b>No bundlers.</b> This pool has never traded, so nobody has bought yet.</p>' + devPatternHTML(b);
    if (b.bundlers === 0) {
      return '<dl class="tkd-mini">' +
        '<div><dt>Bundlers</dt><dd>None found</dd></div>' +
        // what the answer was read from, as one figure so the two sit side by side on a phone
        (b.buyTxs != null ? '<div><dt>Read</dt><dd>' + npNum(b.buyTxs) + ' buy' + (b.buyTxs === 1 ? '' : 's') + (b.transfers != null ? ' · ' + npNum(b.transfers) + ' transfer' + (b.transfers === 1 ? '' : 's') : '') + '</dd></div>' : '') +
      '</dl><p class="tkd-line">✔ <b>No bundlers.</b> No wallet bought and moved tokens in the same block' + (b.capped ? ' in the part of its history that could be read' : ' since this pool first traded') + ' — which is not the same as safe.</p>' + devPatternHTML(b);
    }
    return '<dl class="tkd-mini">' +
      '<div><dt>Bundlers</dt><dd>' + npNum(b.bundlers) + ' (' + npNum(b.wallets) + ' wallet' + (b.wallets === 1 ? '' : 's') + ')</dd></div>' +
      '<div><dt>Took</dt><dd>' + sh(b.tookPct) + '</dd></div>' +
      '<div><dt>Still hold</dt><dd>' + sh(b.holdsPct) + '</dd></div>' +
      '<div><dt>Sold</dt><dd>' + sh(b.soldPct) + '</dd></div>' +
    '</dl><p class="tkd-line tkd-warn">📦 ' + (b.bundlers === 1 ? 'A wallet' : 'Wallets') + ' here bought and moved tokens in the same block — the pop-down shows every one, with what each holds and has sold.</p>' + devPatternHTML(b);
  }
  // the card heading's answer at a glance: how many, "None", or not read yet
  function bundleAsideHTML(b) {
    b = b || {};
    if (b.bundlers == null) return b.status === 'unknown' ? 'no pool' : 'not read yet';
    return b.bundlers === 0 ? '<b>None</b>' : '<b>' + npNum(b.bundlers) + '</b> found';
  }
  /* The contract facts a profile from another chain carries (lib/multichain.js: GoPlus Security's security read, and the
     chain's own node). Each is a yes, a no, or "not read" — never a pass by silence. */
  function chainFactsHTML(p) {
    const f = p.chainFacts, c = chainOf(p);
    if (!f) return '<p class="np-contract-load">The contract could not be read on ' + esc(c.name) + ' just now — not a pass, missing information.</p>';
    const yn = (v, yes, no) => v === true ? '<b class="tkd-bad">' + yes + '</b>' : v === false ? '<span>' + no + '</span>' : '<span class="tkd-unread">not read</span>';
    const pct = (v) => v == null ? '<span class="tkd-unread">not read</span>' : v === 0 ? '0%' : pctPlain(v);
    // an OWNER's power, once ownership is truly renounced: still in the code, but nobody can call it (vendorNeutral)
    const ren = renouncedReal(p) === true;
    const pw = (k, yes, no) => f[k] === true && ren && OWNER_GATED.has(k) ? '<span class="tkd-neutral">yes — but ownership is renounced, so the owner can no longer use it</span>' : yn(f[k], yes, no);
    const unread = '<span class="tkd-unread">not read</span>';
    const rows = [];
    if (c.slug === 'solana') {
      // a held authority is somebody's: its address is shown, with a link, so a reader can see who can still mint or freeze
      rows.push(['Mint authority', f.mintable === true ? '<b class="tkd-bad">held — more tokens can be minted</b>' + (f.mintAuthority ? ' by ' + addrLinkHTML(p, f.mintAuthority, 'the mint authority') : '') : yn(f.mintable, '', 'revoked')]);
      rows.push(['Freeze authority', f.freezable === true ? '<b class="tkd-bad">held — accounts can be frozen</b>' + (f.freezeAuthority ? ' by ' + addrLinkHTML(p, f.freezeAuthority, 'the freeze authority') : '') : yn(f.freezable, '', 'revoked')]);
      rows.push(['Transfer fee', pct(f.transferFeePct)]);
      rows.push(['Non-transferable', yn(f.nonTransferable, 'yes — cannot be moved', 'no')]);
      if (f.closable != null) rows.push(['Closable', yn(f.closable, 'yes — the program could be closed', 'no')]);
      if (f.balanceMutable != null) rows.push(['Balances changeable by the developer', yn(f.balanceMutable, 'yes', 'no')]);
      if (f.metadataMutable != null) rows.push(['Metadata', f.metadataMutable ? 'can still change' : 'frozen']);
      if (f.transferHook != null) rows.push(['Transfer hook program', yn(f.transferHook, 'present — can block trades', 'none')]);
      if (f.defaultFrozen != null) rows.push(['New accounts', f.defaultFrozen ? '<b class="tkd-bad">frozen by default</b>' : 'open by default']);
      if (f.lpBurnedPct != null) rows.push(['LP burned (main pool)', pct(f.lpBurnedPct)]);
      if (f.program) rows.push(['Token program', '<code>' + esc(shortAddr(f.program)) + '</code>']);
    } else {
      /* A "0" from GoPlus's honeypot check is that check finding nothing, not a promise the token can be sold — so the no
         is worded as what was (not) found. Its two siblings were read into chainFacts and never shown: a token can let you
         buy and still refuse to sell your whole balance at once, or refuse buys outright. Each yes names GoPlus. */
      rows.push(['Honeypot check', yn(f.honeypot, 'GoPlus’s check says it cannot be sold once bought', 'no honeypot found by GoPlus’s check')]);
      rows.push(['Cannot sell all at once', yn(f.cannotSellAll, 'yes — per GoPlus, a whole balance cannot be sold in one go', 'no')]);
      rows.push(['Cannot buy', yn(f.cannotBuy, 'yes — per GoPlus, buying is blocked', 'no')]);
      rows.push(['Buy tax', pct(f.buyTax)]); rows.push(['Sell tax', pct(f.sellTax)]);
      if (f.transferTax) rows.push(['Transfer tax', pct(f.transferTax)]);
      /* Who the tax pays, and whether it can change — for every taxed token (owner, 2026-12-13). The wallet is the contract's own
         answer (server.js taxWalletsRead), read on this chain; a contract that names none is said as that, never guessed. */
      if (f.buyTax > 0 || f.sellTax > 0 || f.transferTax > 0) {
        if (Array.isArray(f.taxTo)) rows.push(['Where the tax goes', f.taxTo.length
          ? f.taxTo.map((w) => addrLinkHTML(p, w.address, 'the wallet this contract names for its tax') + esc(w.contract == null ? '' : kindWord(w.contract))).join(', ') + ' <small class="np-src">the contract’s own ' + esc(f.taxTo.map((w) => w.name + '()').join(', ')) + ', read on-chain</small>'
          : 'the contract names no tax wallet this site can read <small class="np-src">read on-chain</small>']);
        if (renouncedReal(p) === true) rows.push(['Can the tax change', f.slippageModifiable === true ? 'GoPlus reads a way to change it, but ownership is renounced, so no owner can use it' : 'no owner can change it — ownership is renounced, so it stays as it is']);
      }
      rows.push(['Mintable', pw('mintable', 'yes — supply can grow', 'no')]);
      rows.push(['Blacklist', pw('blacklist', 'yes — wallets can be blocked', 'none')]);
      rows.push(['Pausable transfers', pw('pausable', 'yes', 'no')]);
      if (f.ownerChangeBalance != null) rows.push(['Owner can change balances', pw('ownerChangeBalance', 'yes — any wallet’s balance', 'no')]);
      if (f.slippageModifiable != null) rows.push(['Tax changeable by the owner', pw('slippageModifiable', 'yes — up to trapping sellers', 'no')]);
      if (f.personalSlippage != null) rows.push(['Tax for one wallet', pw('personalSlippage', 'yes — a wallet can be taxed out of selling', 'no')]);
      if (f.antiWhaleModifiable != null) rows.push(['Trade caps changeable', pw('antiWhaleModifiable', 'yes — they can be tightened onto sellers', 'no')]);
      rows.push(['Trading cooldown', yn(f.cooldown, 'yes', 'no')]);
      rows.push(['Proxy contract', yn(f.proxy, 'yes — the code can be swapped', 'no')]);
      if (f.takeBack != null) rows.push(['Ownership can be taken back', yn(f.takeBack, 'yes', 'no')]);
      if (f.hiddenOwner != null) rows.push(['Hidden owner', yn(f.hiddenOwner, 'yes', 'no')]);
      if (f.selfdestruct != null) rows.push(['Self-destruct', yn(f.selfdestruct, 'present', 'none')]);
      /* Not "LP locked": it is the sum of the shares GoPlus's top-10 LP holders carry with is_locked set — a vendor's
         marking of ten wallets, not a read of every locker. Always listed, so a missing answer says "not read": when GoPlus
         gave no LP holders (no count and nothing locked, or a count of none) the 0 it sums to is not a reading. */
      /* The LP (owner, 2026-10-24: "check is liquidity is locked by checking if the liquidity is owned by a dead address"):
         BURNED — at a dead address nobody holds a key to, gone for good (the chain's own read of the pool on Robinhood Chain:
         lpBurnRead; GoPlus's top-ten LP holders elsewhere); in a LOCKER — GoPlus marks it locked; and WHO ELSE holds it, each
         address a link (owner, 2026-10-24: "if another address is the owner of … liquidity make sure the users can see that
         contract address"). A share GoPlus did not list is "not read", never 0. */
      const lpListed = Array.isArray(f.lpTop) && f.lpTop.length > 0;
      /* ONE pool (review, 2026-10-24): the server keeps GoPlus's LP rows only when GoPlus read this profile's pool (lpOtherPool
         says it did not), and a pool whose LP was all withdrawn is said as emptied (lpEmptied), never as burned. On Ethereum the
         rows are GoPlus's pool, named when GoPlus named it (lpPool). */
      if (f.lpEmptied) rows.push(['LP', '<b class="tkd-bad">all withdrawn — the pool’s LP tokens are gone (only Uniswap’s permanent minimum is left)</b> <small class="np-src">read on-chain</small>']);
      else rows.push(['LP burned — held by a dead address', f.lpBurnedPct != null ? pct(f.lpBurnedPct) + ' <small class="np-src">' + (f.lpBurnSource === 'chain' ? 'read on-chain' : 'GoPlus') + '</small>' : unread]);
      if (f.lpOtherPool) rows.push(['LP in a locker · who holds it', '<span class="tkd-unread">not read for this pool — GoPlus read ' + (f.lpOtherPool !== 'unnamed' ? 'another pool, ' + addrLinkHTML(p, f.lpOtherPool, 'the pool GoPlus read') : 'a pool it did not name') + '</span>']);
      else {
        rows.push(['LP in a locker (GoPlus marks it locked)', lpListed && f.lpLockerPct != null ? pct(f.lpLockerPct) : unread]);
        // every LP holder GoPlus lists that is not dead or locked (its top ten), a blank share kept and said "not read"
        const others = lpListed ? f.lpTop.filter((h) => !h.dead && !h.locked && (h.pct == null || h.pct > 0)) : [];
        // the token's own contract or the pool itself is named as that; else the node's answer (a contract / a wallet), GoPlus's only where the node did not say
        const tokA = String((p.token && p.token.address) || '').toLowerCase(), poolA = String((p.pair && p.pair.address) || '').toLowerCase();
        const whoIs = (h) => h.address === tokA ? ' (this token’s own contract)' : h.address === poolA ? ' (the pool itself)' : h.contract == null ? '' : h.kindSource === 'chain' ? kindWord(h.contract) : (h.contract ? ' (a contract, per GoPlus)' : ' (a wallet, per GoPlus)');
        rows.push(['Who else holds the LP', others.length
          ? '<ul class="tkd-lp-holders">' + others.map((h) => '<li>' + addrLinkHTML(p, h.address, 'this LP holder') + ' <b>' + esc(h.pct == null ? 'share not read' : h.pct < 0.1 ? '<0.1%' : pctPlain(h.pct)) + '</b>' + esc(whoIs(h)) + (h.tag ? ' · ' + esc(h.tag) : '') + '</li>').join('') + '</ul>' +
            (f.lpHolders > f.lpTop.length ? '<small class="np-src">GoPlus lists its top ' + f.lpTop.length + ' of ' + npNum(f.lpHolders) + ' LP holders</small>' : '') +
            (lpUnlocked(f) === true ? '<span class="tkd-bad">🔓 Most of the LP is neither burned nor in a locker — whoever holds it can pull it (a contract, only if its code has a way to). A caution flag.</span>' : '')
          : lpListed ? 'nobody else among the LP holders GoPlus lists' : unread]);
        if (f.lpPool && foreignChain(p)) rows.push(['LP figures are for', 'the pool GoPlus reads, ' + addrLinkHTML(p, f.lpPool, 'the pool GoPlus reads')]);
      }
    }
    // a row whose answer is a list of addresses (who holds the LP) spans the card, label above — a narrow label beside a list breaks a word a line
    return '<dl class="tkd-facts">' + rows.map(([k, v]) => '<div' + (/<ul class="tkd-lp-holders"/.test(v) ? ' class="tkd-facts-list"' : '') + '><dt>' + k + '</dt><dd>' + v + '</dd></div>').join('') + '</dl>' +
      '<p class="np-hp-disclaim">Read by GoPlus Security’s automated scanner' + (f.program || c.slug === 'solana' ? ' and the chain’s own node' : (() => {
        const byNode = [p.token && p.token.ownerSource === 'chain' ? 'the owner' : '', f.lpBurnSource === 'chain' ? 'the burned LP' : '', Array.isArray(f.lpTop) && f.lpTop.some((h) => h.kindSource === 'chain') ? 'whether each LP holder is a contract' : ''].filter(Boolean);
        return byNode.length ? ' (' + andList(byNode) + ': the chain’s own node)' : '';
      })()) + ' — <b>not an audit</b>, and not a live buy/sell simulation. Always DYOR.</p>';
  }
  // the pools Dexscreener lists for the token, deepest first — each a button that points the chart card at that pool. Its list
  // stops at 30 pairs (p.poolsCapped), so it is never called "every pool": the label says whose list it is
  function poolsHTML(p, from, to) {   // from..to: a slice of the list (the card shows the deepest few, the rest in its pop-down)
    const cur = p.pair && p.pair.address;
    const list = p.pools.slice(from || 0, to == null ? undefined : to);
    return '<ul class="tkd-pools" aria-label="' + (from ? 'Pools #' + (from + 1) + ' to #' + (from + list.length) : 'Pools Dexscreener lists for this token') + '">' + list.map((o) => {
      const on = o.address === cur;
      const lbl = esc([o.dex || 'pool'].concat(o.labels || []).join(' ')) + ' · ' + esc(o.quote && o.quote.symbol || '?');
      return '<li class="tkd-pool' + (on ? ' is-on' : '') + '">' +
        '<span class="tkd-pool-id"><b>' + lbl + '</b><code title="' + esc(o.address) + '">' + esc(shortAddr(o.address)) + '</code></span>' +
        '<span class="tkd-pool-f">' + (o.liquidityUsd != null ? npFmtUsd(o.liquidityUsd) + ' liquidity' : 'liquidity not read') + (o.volume24 != null ? ' · ' + npFmtUsd(o.volume24) + ' 24h' : '') + '</span>' +
        '<button class="btn btn-sm btn-ghost tkd-pool-chart" type="button" data-pool-chart="' + esc(o.address) + '" data-pool-quote="' + esc(o.quote && o.quote.symbol || '') + '" data-pool-url="' + esc(o.url || '') + '"' + (on ? ' aria-pressed="true"' : ' aria-pressed="false"') + ' data-tip="Points the chart card at this pool’s candles and trades">' + (on ? '📈 Charted' : '📈 Chart') + '</button>' +
      '</li>';
    }).join('') + '</ul>';
  }
  /* ═══ THE REAL-WORLD-ASSET CARD (owner's RWA spec, 2026-10-28) ════════════════════════════════════════════════════════
     "make sure on the on-chain details page you pull as much data as possible and present it to the users in best way possible
     based on RWAs and the relevant data that should be highlighted for our Users to best do their their own research or DYOR".
     A Robinhood Chain profile carries p.rwa: the facts Market Data keeps for a token it counts as a real-world asset (server.js
     withRwa → MKT.rwaFacts, the /api/market/rwa/token body), or null — a lookup of stored facts, never a read on the scan path.
     The card says them in the spec's order: is this the real one, what you hold, the price check, corporate actions, size, the
     issuer's controls, the tokens merely paired with it, then the not-affiliated and not-advice lines, which are never behind a
     click. Each part keeps what matters in sight and the rest in a pop-down of its own, so the order holds open or closed.
     Every figure names its source and its age; one nobody read says "not available" and why, never a 0. The issuer's powers are
     said as powers a regulated issuer keeps (the server's own words), never as a verdict. No Robinhood artwork is used. */
  const RWA_SRC = { robinhood: 'Robinhood’s Stock Token API', rpc: 'the chain’s node', chainlink: 'Chainlink', defillama: 'DefiLlama', geckoterminal: 'GeckoTerminal', site: 'this site', l2beat: 'L2BEAT' };
  // the server sends both lines in its notes; they are said here too, so the card carries them whatever an answer holds
  const RWA_NOT_AFFILIATED = 'Not affiliated with, endorsed by, or sponsored by Robinhood Markets, Inc.';
  const RWA_NOT_ADVICE = 'Not advice, never a tip to buy. Do your own research.';
  const RWA_KIND = { stock: 'a stock', etf: 'an ETF', bond: 'a bond or T-bill fund', commodity: 'a commodity fund', credit: 'a credit or fund share' };
  const RWA_READS = { registry: 'Robinhood’s registry', prices: 'Robinhood’s quotes', actions: 'Robinhood’s corporate actions', deviations: 'Robinhood’s price deviations', chain: 'the chain', tvl: 'DefiLlama’s DeFi deposits', stables: 'DefiLlama’s stablecoins', chainlink: 'Chainlink’s feed directory', roles: 'the registry’s roles', gt: 'GeckoTerminal', connected: 'the pools paired with RWAs' };
  const RWA_SEEN = { pools: 'the most-traded pools', scan: 'a Scanner read', radar: 'the new-pairs radar', coingecko: 'CoinGecko’s list' };
  // a link that came with the data (a docs page, the terms() the contract names) is followed over https only, else shown as text
  const httpsOnly = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u) : null);
  const rwaOut = (href, text, tip) => '<a class="np-addr-link" href="' + esc(href) + '" target="_blank" rel="noopener nofollow" data-tip="' + esc(tip) + '">' + text + ' ↗</a>';
  function rwaAgo(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 45) return 'just now';
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    const d = Math.round(s / 86400); return d + (d === 1 ? ' day ago' : ' days ago');
  }
  const rwaTime = (ms) => (ms && isFinite(ms) ? '<time datetime="' + new Date(ms).toISOString() + '">' + rwaAgo(ms) + '</time>' : 'time not recorded');
  const rwaUtc = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  // whose figure it is and how old: "GeckoTerminal · 2 h ago" (bare: a figure nobody read names its source, and its age only if it has one)
  const rwaSrc = (f, bare) => (f && f.src ? '<span class="tkd-rwa-src">' + esc(RWA_SRC[f.src] || f.src) + (bare && !(f.at && isFinite(f.at)) ? '' : ' · ' + rwaTime(f.at)) + '</span>' : '');
  const rwaHas = (f) => !!f && f.v != null && (typeof f.v !== 'number' || isFinite(f.v));
  // a figure: its value (fmt returns markup) and what it is (plus extra, markup, when it was read) — or "not available" and why —
  // then whose it is and how old
  function rwaFig(f, fmt, extra) {
    f = f || {};
    return (rwaHas(f) ? '<b class="tkd-rwa-v">' + fmt(f.v) + '</b>' + (f.label ? '<span class="tkd-rwa-lbl">' + esc(f.label) + '</span>' : '') + (extra || '')
      : '<span class="tkd-unread">not available</span><span class="tkd-rwa-why">' + esc(f.why || 'the source gave no figure for it') + '</span>') + rwaSrc(f, !rwaHas(f));
  }
  // a yes/no read: a yes in words, a no, or "not read" and why — a call that reverted is "no such function", never a no
  function rwaFact(f, yes, no) {
    f = f || {};
    return (f.v === true ? '<b class="tkd-bad">' + yes + '</b>' : f.v === false ? '<span>' + no + '</span>' : '<span class="tkd-unread">not read</span><span class="tkd-rwa-why">' + esc(f.why || 'not read') + '</span>') + rwaSrc(f, f.v == null);
  }
  const rwaKv = (rows) => '<dl class="tkd-rwa-kv">' + rows.filter(Boolean).map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>').join('') + '</dl>';
  const rwaMore = (lbl, body) => (body ? '<details class="tkd-more tkd-more--in"><summary class="tkd-more-s"><span class="tkd-more-lbl">' + lbl + '</span><span class="tkd-more-caret" aria-hidden="true"></span></summary><div class="tkd-more-b">' + body + '</div></details>' : '');
  const rwaList = (cls, label, items) => '<ul class="tkd-rwa-list' + (cls ? ' ' + cls : '') + '" aria-label="' + esc(label) + '">' + items.join('') + '</ul>';
  const rwaPct = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(Math.abs(n) < 10 ? 2 : 1) + '%';
  const rwaMult = (n) => String(Number(Number(n).toPrecision(7)));
  const rwaSecs = (s) => (s % 3600 === 0 ? s / 3600 + ' h' : Math.round(s / 60) + ' min');
  const rwaKindOf = (k) => (k === 'contract' ? ' (a contract)' : k === 'wallet' ? ' (a wallet)' : '');
  // the server's flags on an RWA row, each in words (an unknown key is still shown, never dropped)
  function rwaChipsHTML(R) {
    const pr = R.premium || {}, dv = R.deviation || {};
    const W = {
      premium: ['warn', '⚠️ ' + (rwaHas(pr) ? rwaPct(pr.v) + ' ' : '') + 'vs its reference'],   // the reference is one token's price: the share's × the token's multiplier
      halted: ['bad', '⏸ Trading halted (Robinhood)'],
      paused: ['bad', '⏸ Paused on the chain'],
      'oracle-paused': ['warn', '⏸ Price oracle paused'],
      deviation: ['warn', '⚠️ Robinhood flags its price' + (dv.pct != null ? ': ' + Math.abs(dv.pct).toFixed(1) + '% ' + (dv.direction === 'premium' ? 'above' : 'below') + ' the NYSE close' : '')],
      'pairs-rwa': ['note', 'ℹ️ A pool pairs it with another RWA'],
      'global-mcap': ['note', 'ℹ️ Market cap is every chain’s'],
      'stale-reference': ['warn', '⚠️ Reference price is stale'],
      'not-confirmed': ['warn', '⚠️ Not confirmed on the chain yet'],
      'fingerprint-mismatch': ['bad', '🚩 Its code does not match the issuer’s'],
    };
    const fl = Array.isArray(R.flags) ? R.flags : [];
    return fl.length ? '<p class="tkd-rwa-chips">' + fl.map((k) => { const w = W[k] || ['note', String(k)]; return '<span class="np-flag np-flag--' + w[0] + '">' + esc(w[1]) + '</span>'; }).join('') + '</p>' : '';
  }
  // the RWA facts a profile carries, as the card needs them: a token counted as an RWA here (not a lookalike's 404)
  const rwaOf = (p) => (p && p.rwa && typeof p.rwa === 'object' && p.rwa.notRwa !== true && !foreignChain(p) ? p.rwa : null);
  const rwaIsRhj = (p) => { const R = rwaOf(p); return !!R && !!R.issuer && R.issuer.key === 'rhj'; };
  /* ═══ NO HEALTH SCORE, NO SWAP: A REAL-WORLD ASSET COUNTED ON EVIDENCE (owner, 2026-11-03) ═══════════════════════════════
     "Don't show health scores for real stocks", and "Swap in my wallet" hidden "only if they are RWA on the robinhood chain". A Robinhood
     Chain token Market Data counts as an RWA on evidence — Robinhood's registry and its code on the chain, or an issuer on this site's
     list confirmed by its own beacon; every kind — carries no score: the server sends risk.noScore with health and triage null
     (server.js rwaScoreGate), and a profile carrying the RWA card's facts (p.rwa, confirmed or registry-listed) is held to the same rule
     here. A lookalike (the 404 that names its twin), a token not confirmed on the chain yet and every other chain keep their score and
     their button — that is exactly where the score matters. The words are lib/rwa.js's (tests/rwanoscore.mjs holds them equal). */
  const RWA_NOSCORE_WHY = 'No health score for a tokenized real-world asset: the Scanner\'s score is built for memecoin risks, and an issuer keeps powers to pause the token, freeze wallets or mint more by design, so a number would mislead either way. The real-world-asset card has the issuer facts.';
  const RWA_NOSWAP_SAY = 'No swap button: this is a tokenized real-world asset on Robinhood Chain, and the Scanner does not offer swaps for those.';
  function rwaCountedOf(p) {
    if (!p || foreignChain(p)) return null;
    const n = p.risk && p.risk.noScore;
    if (n && typeof n === 'object' && n.rwa === true) return n;
    const R = p.rwa;
    return R && typeof R === 'object' && R.notRwa !== true && R.issuer && (R.confidence === 'confirmed' || R.confidence === 'issuer-listed')
      ? { rwa: true, symbol: R.symbol || null, issuer: R.issuer, kind: (R.underlying && R.underlying.kind) || null, confidence: R.confidence, why: RWA_NOSCORE_WHY } : null;
  }
  // the spoken score: ", health 88 of 100." — and for a real-world asset nothing (its verdict word already says there is no score)
  const healthSaid = (health) => (health == null ? '.' : ', health ' + health + ' of 100.');
  // a lookalike's 404 (the server's { notRwa, why: "Same ticker as $…" }), or null
  const rwaLookOf = (p) => (p && p.rwa && typeof p.rwa === 'object' && p.rwa.notRwa === true && !p.rwa.stablecoin && /^Same ticker as \$/.test(String(p.rwa.why || '')) && !foreignChain(p) ? p.rwa : null);
  /* Next to the verdict: one plain line that the token is a real-world asset — counted on evidence it has no health score (owner,
     2026-11-03), its issuer keeping powers over every holder's tokens by design; listed but not confirmed yet, it keeps its score and
     the line says the score does not count those powers — or that it only shares an RWA's ticker. */
  // a twin this site has confirmed (or Robinhood's registry lists) is "the real one"; one not confirmed yet is never asserted to be its issuer's
  const rwaTwinSure = (tw) => !!tw && (tw.confidence === 'confirmed' || tw.registry === true);
  function rwaVerdictHTML(p) {
    const R = rwaOf(p), L = rwaLookOf(p);
    if (L) {
      const tw = L.twin && typeof L.twin === 'object' && /^0x[0-9a-f]{40}$/i.test(String(L.twin.address || '')) ? L.twin : null, sure = rwaTwinSure(tw);
      const whose = sure && tw.issuer && tw.issuer.key === 'rhj' ? 'Robinhood’s ' : '';
      return '<p class="tkd-verdict-rwa tkd-warn">⚠️ <b>Same ticker as ' + whose + '$' + esc((tw && tw.symbol) || String(L.why).replace(/^Same ticker as \$([^,\s]+).*$/, '$1')) + (sure ? ' — not it.' : ' — not the token this site found for it.') + '</b> Not a real-world asset here; the card below says ' + (sure ? 'where the real one is' : 'where that token is, and that it is not confirmed yet') + '.</p>';
    }
    if (!R) return '';
    const powers = R.controls && Array.isArray(R.controls.powers) ? R.controls.powers.filter((x) => x && Array.isArray(x.holders) && x.holders.length) : [];
    // how sure, in the words: a token not confirmed on the chain is "listed as" one, never "a real-world-asset token issued by …"
    const lead = R.confidence === 'confirmed' ? '🏛️ <b>A real-world-asset token</b> — issued by ' + esc((R.issuer && R.issuer.name) || 'its issuer') + '. '
      : R.confidence === 'issuer-listed' ? '🏛️ <b>A real-world-asset token in Robinhood’s registry</b>, not checked on the chain yet. '
      : '⚠️ <b>Listed as a real-world-asset token of ' + esc((R.issuer && R.issuer.name) || 'its issuer') + ', not confirmed on the chain yet</b> — not counted. ';
    const sure = R.confidence === 'confirmed' || R.confidence === 'issuer-listed', its = sure ? 'Its issuer keeps' : 'If it is one, its issuer keeps';
    if (sure) return '<p class="tkd-verdict-rwa tkd-noscore">' + lead + '<b>No health score:</b> the Scanner’s score is built for memecoin risks, and ' +
      (rwaIsRhj(p) ? 'its issuer keeps powers over every holder’s tokens by design (replacing their code, minting, burning from any wallet, pausing them and blocking wallets' + (powers.length ? ': ' + powers.length + ' powers read from its registry' : '') + '), so a number would mislead either way — the real-world-asset card lists who holds each.'
        : 'its issuer keeps powers of its own over holders’ tokens by design, which this site does not read, so a number would mislead either way — the real-world-asset card says what was read.') + '</p>';
    return '<p class="tkd-verdict-rwa' + (sure ? '' : ' tkd-warn') + '">' + lead +
      (rwaIsRhj(p) ? its + ' powers over every holder’s tokens (replacing their code, minting, burning from any wallet, pausing them and blocking wallets' + (powers.length ? ': ' + powers.length + ' powers read from its registry' : '') + ') that the health score does not count — the real-world-asset card lists them.'
        : its + ' powers of its own over holders’ tokens, which this site does not read and the health score does not count — the real-world-asset card says what was read.') + '</p>';
  }
  /* where the Swap button would be, on a real-world asset counted on evidence: why there is none (owner, 2026-11-03) — and beside the
     button of a Robinhood token listed but not confirmed yet, who Robinhood says its Stock Tokens are not for, in Robinhood's words */
  /* A coin this site shows but sells nowhere (lib/viewonly.js, swapkit.js VIEW_ONLY; owner, 2026-12-13): a plain line where the Swap
     button would be, and no link to a page with a trade box. Its price, our chart, its safety facts and the explorer link stay. */
  const viewOnlyHTML = (p) => (viewOnlyOf(p) ? '<p class="tkd-note tkd-viewonly">👀 <b>View only.</b> SendRH has no swap and no buy link for $GWC. <a href="/about#sunset">We’re sunsetting it to focus on $SEND</a>.</p>' : '');
  const rwaNoSwapHTML = (p) => (rwaCountedOf(p) ? '<p class="tkd-note tkd-rwa-noswap">🏛️ ' + esc(RWA_NOSWAP_SAY) + '</p>' : '');
  function rwaSwapNoteHTML(p) {
    if (!rwaIsRhj(p) || rwaCountedOf(p)) return '';
    const said = ((p.rwa.issuerProfile || {}).sentences || []).find((s) => s && /Not offered to US persons/.test(String(s.text || '')));
    return said ? '<p class="tkd-note tkd-rwa-swapnote">🏛️ ' + esc(said.text) + (httpsOnly(said.href) ? ' ' + rwaOut(said.href, 'Robinhood’s list', 'Opens Robinhood’s list of the places its Stock Tokens are not offered, in a new tab') : '') + '</p>' : '';
  }
  function rwaCardHTML(p, u, hc) {
    const R = p.rwa;
    if (!R || typeof R !== 'object' || foreignChain(p)) return '';
    const hs = Math.min(6, hc + 1);
    const sec = (id, title, body) => '<div class="tkd-rwa-sec tkd-rwa-sec--' + id + '"><h' + hs + ' class="tkd-rwa-h" id="' + u + '-rwa-' + id + '">' + title + '</h' + hs + '>' + body + '</div>';
    // a part after the first: what matters in a line or two, then the whole part one press down (the card is a page of sight, not a wall)
    const fold = (id, title, line, lbl, body) => sec(id, title, line + rwaMore(lbl, body));
    const notes = Array.isArray(R.notes) ? R.notes.map(String) : [];
    const srcs = Array.isArray(R.sources) ? R.sources.filter((s) => s && s.name) : [];
    const foot = '<div class="tkd-rwa-sec tkd-rwa-foot"><p class="tkd-rwa-fine">' + esc(notes.find((n) => /^Not affiliated/.test(n)) || RWA_NOT_AFFILIATED) + '</p>' +
      '<p class="tkd-rwa-fine"><b>' + esc(notes.find((n) => /^Not advice/.test(n)) || RWA_NOT_ADVICE) + '</b></p>' +
      rwaMore('Where these figures come from', srcs.length ? rwaList('', 'Sources', srcs.map((s) => '<li>' + (httpsOnly(s.href) ? rwaOut(s.href, esc(s.name), 'Opens this source’s own page in a new tab') : esc(s.name)) + '</li>')) : '') + '</div>';

    /* A token that only SHARES an RWA's ticker (the server's 404 for it: { notRwa, why, twin }) is said as a lookalike, never as an RWA,
       with the real one in full — its address, its explorer link and a link to it in the Scanner — never only a shortened address
       in words (a vanity address can match a few characters). The server puts that answer on a profile only for a lookalike
       (server.js withRwa, lib MKT.rwaLookalike), and the card checks it again: a stablecoin or any other token gets no card at all. */
    if (R.notRwa === true) {
      const why = String(R.why || '');
      if (R.stablecoin || !/^Same ticker as \$/.test(why)) return '';
      const tw = R.twin && typeof R.twin === 'object' && /^0x[0-9a-f]{40}$/i.test(String(R.twin.address || '')) ? R.twin : null;
      return dashCard(u, 'rwa', hc, '🏛️ Real-world asset?',
        '<p class="tkd-line tkd-warn">⚠️ <b>Not an RWA here — a lookalike.</b> ' + esc(why) + '.</p>' +
        (tw ? '<p class="tkd-line">' + (rwaTwinSure(tw) ? 'The real ' + (tw.symbol ? '$' + esc(tw.symbol) : 'token') + (tw.issuer && tw.issuer.name ? ' (' + esc(tw.issuer.name) + ')' : '') : 'The ' + (tw.symbol ? '$' + esc(tw.symbol) : 'token') + ' this site found, not confirmed on the chain yet') + ': ' + addrLinkHTML(p, String(tw.address).toLowerCase(), rwaTwinSure(tw) ? 'the real token' : 'that token') +
          ' <code class="tkd-rwa-full">' + esc(String(tw.address).toLowerCase()) + '</code> <a class="np-addr-link" href="/newpairs?scan=' + encodeURIComponent(String(tw.address).toLowerCase()) + '" data-tip="Opens that token in the Scanner">Open it in the Scanner</a></p>' : '') +
        (/Robinhood Assets \(Jersey\)/.test(why) ? '<p class="tkd-note">Robinhood lists its Stock Tokens on ' + rwaOut('https://docs.robinhood.com/chain/contracts/', 'its contracts page', 'Opens Robinhood’s list of its Stock Token contracts in a new tab') + ' — a token with the same ticker at another address is not one.</p>' : '') +
        foot, '', '', 'not an RWA');
    }

    const iss = R.issuer || {}, isRhj = iss.key === 'rhj', ev = Array.isArray(R.evidence) ? R.evidence.filter(Boolean) : [], tiers = new Set(ev.map((e) => e.tier));
    const und = R.underlying || {}, sym = String(R.symbol || (p.token && p.token.symbol) || ''), reads = R.reads || {}, defs = R.definitions || {};
    const ip = R.issuerProfile || {}, said = Array.isArray(ip.sentences) ? ip.sentences.filter((s) => s && s.text) : [];
    const listSay = said.find((s) => /\/chain\/contracts\/?$/.test(String(s.href || '')));   // "Robinhood lists its Stock Tokens at …" answers "is this the real one"
    const conf = R.confidence;
    const chip = conf === 'confirmed' ? (tiers.has('A1') && tiers.has('A2') ? '✓ Registry + on-chain' : tiers.has('A2') ? '✓ On-chain' : '✓ Issuer list + on-chain') : conf === 'issuer-listed' ? 'Registry only' : 'Not confirmed';
    const failed = Object.keys(RWA_READS).filter((k) => reads[k] && reads[k].ok === false);
    // a figure in a summary line: its value with whose it is and how old, or "not available"
    const brief = (label, f, fmt) => label + ' ' + (rwaHas(f) ? '<b>' + fmt(f.v) + '</b> ' + rwaSrc(f) : '<span class="tkd-unread">not available</span>');

    // 1. Is this the real one? — its confidence, every piece of evidence, the issuer's own list, and the tokens that only look like it
    const lead = conf === 'confirmed' ? '<p class="tkd-line">✓ <b>Confirmed</b> — issued by ' + esc(iss.name || 'its issuer') + '.</p>'
      : conf === 'issuer-listed' ? '<p class="tkd-line tkd-warn">◐ <b>Listed by the issuer, not yet checked on the chain</b>' + (R.why ? ' — ' + esc(R.why) : '') + '.</p>'
      : '<p class="tkd-line tkd-warn">⚠️ <b>Not confirmed yet</b>' + (R.why ? ' — ' + esc(R.why) : '') + '.</p>';
    // an issuer-list item the chain has not agreed with yet (proof: false) is listed, not proof
    const evRow = (e) => { const tierA = /^A/.test(String(e.tier || '')), proof = tierA && e.proof !== false; return '<li><span class="np-flag np-flag--' + (proof ? 'ok' : 'note') + '">' + esc(e.tier || '?') + ' · ' + (proof ? 'proof' : tierA ? 'listed, not proof yet' : 'supporting only') + '</span> ' + esc(e.text || '') + ' ' + rwaSrc(e) + '</li>'; };
    const look = Array.isArray(R.lookalikes) ? R.lookalikes.filter((x) => x && x.address) : [];
    const sameWhat = (x) => ([sym, und.symbol].filter(Boolean).some((s) => s.toLowerCase() === String(x.symbol || '').toLowerCase()) ? 'Same ticker' : 'Same name');
    const lookRow = (x) => '<li>⚠️ <b>' + sameWhat(x) + ', not issued by ' + esc(iss.name || 'its issuer') + ':</b> ' + (x.symbol ? '$' + esc(x.symbol) + ' ' : '') + (x.name ? '“' + esc(x.name) + '” ' : '') + addrLinkHTML(p, x.address, 'this lookalike') + (RWA_SEEN[x.src] ? ' <span class="tkd-rwa-src">seen in ' + RWA_SEEN[x.src] + '</span>' : '') + '</li>';
    const s1 = sec('real', '🔎 Is this the real one?', lead +
      rwaKv([conf === 'confirmed' ? null : ['Issuer', esc(iss.name || 'not named')], ['Status', esc((R.status && R.status.text) || 'not read')]]) +
      (ev.length ? rwaList('', 'The evidence', ev.map(evRow)) : '<p class="tkd-note">No evidence came with this read — not a pass, missing information.</p>') +
      (listSay ? '<p class="tkd-note">' + esc(listSay.text) + (httpsOnly(listSay.href) ? ' ' + rwaOut(listSay.href, 'Robinhood’s list', 'Opens Robinhood’s list of its Stock Token contracts in a new tab') : '') + '</p>' : '') +
      (look.length ? rwaList('tkd-rwa-look', 'Lookalikes', look.slice(0, 3).map(lookRow)) + rwaMore('More lookalikes (' + Math.max(0, look.length - 3) + ')', look.length > 3 ? rwaList('tkd-rwa-look', 'More lookalikes', look.slice(3).map(lookRow)) : '') : ''));

    /* 2. What you hold — the issuer's own words, each sentence with the page it comes from; terms() as the contract names them. What
       the token is, and who it is not offered to and how it is redeemed (Robinhood: not to US persons; redemption after the issuer's
       KYC) stay in sight; the rest is one press down */
    const rest = said.filter((s) => s !== listSay);
    const material = (s) => /debt securities|KYC|Not offered to US persons/.test(String(s.text || ''));
    const shown = isRhj ? rest.filter(material) : rest.slice(0, 1), more = rest.filter((s) => !shown.includes(s));
    const sayRow = (s) => '<li>' + esc(s.text) + (httpsOnly(s.href) ? ' ' + rwaOut(s.href, 'source', 'Opens the page this sentence comes from in a new tab') : ' <span class="tkd-rwa-src">this site’s own research</span>') + '</li>';
    const terms = rwaHas(ip.terms) ? ip.terms : null;
    const s2 = fold('hold', '💼 What you hold',
      '<p class="tkd-line">Underlying: <b>' + esc(und.name || und.symbol || 'not named') + '</b>' + (und.symbol && und.name ? ' ($' + esc(und.symbol) + ')' : '') + (RWA_KIND[und.kind] ? ' — ' + RWA_KIND[und.kind] : '') + '</p>' +
        (shown.length ? rwaList('tkd-rwa-said', 'What the issuer says', shown.map(sayRow)) : '<p class="tkd-note">The issuer’s terms are not read by this site.</p>'),
      // the pop-down named by what it holds — never "(0)" over a CoinGecko link or the terms
      more.length ? 'The rest of what you hold (' + more.length + '), each with its page' : [terms ? 'The terms its contract names' : '', httpsOnly(ip.coingecko) ? 'its page on CoinGecko' : ''].filter(Boolean).join(' and ').replace(/^./, (c) => c.toUpperCase()) || 'More of what you hold',
      (more.length ? rwaList('tkd-rwa-said', 'More of what the issuer says', more.map(sayRow)) : '') +
      (terms ? '<p class="tkd-line">📜 The terms its contract names (<code>terms()</code>): ' + (httpsOnly(terms.v) ? rwaOut(terms.v, esc(String(terms.v).replace(/^https:\/\//i, '')), 'Opens the terms page the token’s contract names, in a new tab') : '<code>' + esc(terms.v) + '</code>') + ' ' + rwaSrc(terms) + '</p>' : '') +
      (httpsOnly(ip.coingecko) ? '<p class="tkd-line">' + rwaOut(ip.coingecko, 'Its page on CoinGecko', 'Opens this token’s CoinGecko page in a new tab') + '</p>' : ''));

    // 3. Price check — the DEX price against its reference, the price of one token (the share's × the multiplier: Chainlink read on the chain, Robinhood's token quote); a live halt, pause or flag stays in sight
    const ref = R.reference || {}, cl = R.chainlink || null, pr = R.premium || {}, dv = R.deviation || null, pa = R.paused || {};
    const clF = ref.chainlink || { v: null, src: 'chainlink', why: R.chainlinkWhy || 'not read' }, hb = clF.heartbeat || (cl && cl.heartbeat);
    const clHTML = rwaFig(clF, npPrice, hb ? (clF.stale ? '<span class="tkd-rwa-lbl tkd-bad">⚠️ Stale — older than its ' + rwaSecs(hb) + ' heartbeat</span>' : '<span class="tkd-rwa-lbl">updated within its ' + rwaSecs(hb) + ' heartbeat</span>') : '');
    const devHTML = dv ? '<p class="tkd-line tkd-warn">⚠️ <b>Robinhood flags its price:</b> on the chain it is ' + (dv.pct != null ? Math.abs(dv.pct).toFixed(1) + '% ' : '') + (dv.direction === 'premium' ? 'above' : 'below') + ' the NYSE close' + (dv.days != null ? ', ' + npNum(dv.days) + ' days in a row' : '') + (dv.since ? ' (since ' + esc(dv.since) + (dv.asOf ? ', as of ' + esc(dv.asOf) : '') + ')' : '') + '. ' + rwaSrc(dv) + '</p>' : '';
    const devNone = isRhj ? (reads.deviations && reads.deviations.ok ? '<span>not flagged</span>' + rwaSrc({ src: 'robinhood', at: reads.deviations.at }) : '<span class="tkd-unread">not read</span><span class="tkd-rwa-why">' + esc((reads.deviations && reads.deviations.why) || 'Robinhood’s price deviations have not been read yet') + '</span>')
      : '<span class="tkd-unread">not read</span><span class="tkd-rwa-why">Robinhood flags its own Stock Tokens only</span>';
    const live = [[R.halted, '⏸ <b>Trading is halted</b> — Robinhood reports a halt for it.'], [pa.global, '⏸ <b>Every Stock Token is paused</b> — paused() on Robinhood’s registry.'], [pa.token, '⏸ <b>This token is paused</b> — tokenPaused().'], [pa.oracle, '⏸ <b>Its price oracle is paused</b> — oraclePaused(): Robinhood says to treat its price as temporarily unavailable.']]
      .filter(([f]) => f && f.v === true).map(([f, t]) => '<p class="tkd-line tkd-bad">' + t + ' ' + rwaSrc(f) + '</p>').join('');
    const hoursNote = isRhj ? notes.find((n) => /^Stock markets close/.test(n)) : null;   // about a reference price, which only Robinhood's own tokens have here
    const pctW = (v) => rwaPct(v) + ' <span class="tkd-rwa-dir">(' + (v < 0 ? 'a discount' : v > 0 ? 'a premium' : 'level') + ')</span>';
    const s3 = fold('price', '⚖️ Price check',
      '<p class="tkd-line">' + brief('DEX price', R.priceUsd, npPrice) + ' · ' + brief('premium or discount', pr, pctW) + (rwaHas(pr) ? ' <span class="tkd-rwa-dir">' + (pr.ref === 'robinhood' ? 'against Robinhood’s quote' : 'against Chainlink’s feed') + '</span>' : '') + '</p>' + devHTML + live,
      'The whole price check — Chainlink, Robinhood’s quote, halts and pauses',
      rwaKv([['DEX price', rwaFig(R.priceUsd, npPrice)], ['Chainlink', clHTML], ['Robinhood’s quote', rwaFig(ref.robinhood || { v: null, why: 'not read' }, npPrice)],
        ['Premium / discount', rwaFig(pr, pctW)]]) +
      (hoursNote ? '<p class="tkd-note">🕐 ' + esc(hoursNote) + '</p>' : '') +
      // Robinhood's halt and pause reads are its own Stock Tokens'; another issuer's token gets one row saying so, not four
      rwaKv([
        isRhj ? ['Trading halt', rwaFact(R.halted, 'yes — halted', 'no')] : ['Halts and pauses', rwaFact(pa.token, 'yes — paused now', 'no')],
        isRhj ? ['Paused — every Stock Token', rwaFact(pa.global, 'yes — paused now', 'no')] : null,
        isRhj ? ['Paused — this token', rwaFact(pa.token, 'yes — paused now', 'no')] : null,
        isRhj ? ['Price oracle paused', rwaFact(pa.oracle, 'yes — paused now', 'no')] : null,
        dv ? null : ['Robinhood’s deviation flag', devNone],
        ['Chainlink feed', cl ? esc(cl.name || cl.description || 'feed') + (cl.description && cl.name ? ' <code>' + esc(cl.description) + '</code>' : '') + (cl.proxy ? '<br>' + addrLinkHTML(p, cl.proxy, 'the Chainlink feed') : '') + (cl.heartbeat ? '<span class="tkd-rwa-lbl">heartbeat ' + rwaSecs(cl.heartbeat) + (cl.updatedAt ? ' · last answer ' + esc(rwaUtc(cl.updatedAt)) : '') + '</span>' : '') + rwaSrc({ src: 'rpc', at: cl.at })
          : '<span class="tkd-unread">' + (/lists no feed/.test(R.chainlinkWhy || '') ? 'none listed' : 'not used') + '</span><span class="tkd-rwa-why">' + esc(R.chainlinkWhy || 'not read') + '</span>'],
      ]) + (isRhj ? '<p class="tkd-note">Robinhood publishes a deviation flag when a token’s on-chain price stays 5% or more off the NYSE close for 7 trading days: ' + rwaOut('https://docs.robinhood.com/rhj/price-deviations/', 'its page', 'Opens Robinhood’s page about price deviations in a new tab') + '.</p>' : ''));

    // 4. Corporate actions — the multiplier (one token = multiplier × one share's economics) and what Robinhood lists for it
    const mu = R.multiplier || {}, acts = Array.isArray(R.corporateActions) ? R.corporateActions.filter(Boolean) : [];
    const actRow = (a) => '<li><b>' + esc(String(a.typeWords || a.type || 'corporate action').replace(/^./, (c) => c.toUpperCase())) + '</b> · ' + esc(a.status || 'status not given') + (a.date ? ' · ' + esc(a.date) : '') +
      Object.entries(a.details || {}).filter(([k, v]) => k !== 'underlyingSymbol' && v != null && typeof v !== 'object').map(([k, v]) => ' · ' + esc(k) + ' ' + esc(v)).join('') + '</li>';
    const actsNone = !isRhj ? '<p class="tkd-note">Robinhood’s corporate-action list covers its own Stock Tokens only; this issuer’s actions are not read by this site.</p>'
      : reads.actions && reads.actions.ok ? '<p class="tkd-line">Robinhood lists no corporate action for it right now. ' + rwaSrc({ src: 'robinhood', at: reads.actions.at }) + '</p>'
      : '<p class="tkd-note">Robinhood’s corporate actions could not be read' + (reads.actions && reads.actions.why ? ' — ' + esc(reads.actions.why) : ' yet') + ' — not a "none".</p>';
    const inProgress = acts.filter((a) => /progress/.test(String(a.status || '')));
    const s4 = fold('actions', '🗓️ Corporate actions',
      '<p class="tkd-line">' + (rwaHas(mu) ? 'One token = <b>' + rwaMult(mu.v) + '</b> × one share’s economics ' + rwaSrc(mu) : isRhj ? brief('Multiplier', mu, rwaMult) : 'No multiplier: only Robinhood’s Stock Tokens carry one.') +
        (mu.pending && mu.pending.v != null ? ' · <b class="tkd-warn">changing to ' + rwaMult(mu.pending.v) + '</b>' + (mu.pending.effectiveAt ? ' from ' + esc(rwaUtc(mu.pending.effectiveAt)) : '') : '') +
        (isRhj ? ' · ' + (acts.length ? acts.length + ' corporate action' + (acts.length === 1 ? '' : 's') + ' listed' + (inProgress.length ? ', ' + inProgress.length + ' in progress' : '') : reads.actions && reads.actions.ok ? 'none listed now' : 'Robinhood’s list not read') : '') + '</p>',
      acts.length ? 'Every corporate action (' + acts.length + ') and the multiplier' : 'The multiplier and Robinhood’s list',
      rwaKv([['Multiplier', rwaFig(mu, rwaMult, rwaHas(mu) ? '<span class="tkd-rwa-lbl">one token = ' + rwaMult(mu.v) + ' × one share’s economics</span>' : '')],
        mu.onchain != null && isFinite(mu.onchain) && !(rwaHas(mu) && Math.abs(mu.onchain - mu.v) < 1e-9) ? ['On the chain (uiMultiplier())', '<b class="tkd-rwa-v">' + rwaMult(mu.onchain) + '</b>' + rwaSrc({ src: 'rpc', at: (pa.token && pa.token.at) || null })] : null,   // the chain's own figure, where it differs from Robinhood's (read with tokenPaused())
        mu.pending && mu.pending.v != null ? ['Pending', '<b class="tkd-rwa-v">' + rwaMult(mu.pending.v) + '</b><span class="tkd-rwa-lbl">newUIMultiplier()' + (mu.pending.effectiveAt ? ', from ' + esc(rwaUtc(mu.pending.effectiveAt)) + ' (effectiveAt())' : '') + '</span>' + rwaSrc(mu.pending)] : null]) +
      (acts.length ? rwaList('', 'Corporate actions', acts.map(actRow)) + '<p class="tkd-line">' + rwaSrc({ src: 'robinhood', at: reads.actions && reads.actions.at }) + '</p>' : actsNone) +
      (isRhj ? '<p class="tkd-note">Dividends are paid by raising the multiplier, so after a dividend the token’s price sits above the share’s.</p>' : ''));

    // 5. Size — value on chain, market cap, liquidity, TVL in DeFi (with the apps holding it), primary mint and burn, 24h volume
    const tvl = R.tvl || {}, apps = Array.isArray(tvl.protocols) ? tvl.protocols.filter((x) => x && x.name) : [];
    const appRow = (x) => '<li>' + (x.slug ? rwaOut('https://defillama.com/protocol/' + encodeURIComponent(x.slug), esc(x.name), 'Opens ' + x.name + ' on DefiLlama in a new tab') : esc(x.name)) + (x.category ? ' (' + esc(x.category) + ')' : '') + (x.usd != null && isFinite(x.usd) ? ' <b>' + npFmtUsd(x.usd) + '</b>' : '') +
      (x.kept ? '<span class="tkd-rwa-lbl tkd-warn">' + esc(x.keptWhy || 'kept from an earlier read') + '</span>' : x.at ? ' ' + rwaSrc({ src: 'defillama', at: x.at }) : '') + '</li>';
    const s5 = fold('size', '📏 Size',
      // a TVL figure that may be low (an app not read) or rests on a kept read says so in sight, never as a plain figure
      '<p class="tkd-line">' + brief('Value on chain', R.value, npFmtUsd) + ' · ' + brief('liquidity', R.liquidity, npFmtUsd) + ' · ' + brief('TVL in DeFi', tvl, npFmtUsd) + (rwaHas(tvl) && tvl.caveat ? ' <span class="tkd-warn">⚠️ ' + esc(tvl.caveat) + '</span>' : '') + '</p>',
      'Every size figure and what each one means',
      rwaKv([
        ['Value on chain', rwaFig(R.value, npFmtUsd)],
        ['Supply on the chain', rwaFig(R.supply, (v) => npCompact(v) + (sym ? ' ' + esc(sym) : ''))],
        ['Market cap', rwaFig(R.mcap, npFmtUsd)],
        ['Liquidity', rwaFig(R.liquidity, npFmtUsd, R.liquidity && R.liquidity.pairsRwa ? '<span class="tkd-rwa-lbl">one of its pools pairs it with another RWA: that pool is in both tokens’ figures, and a total takes its volume once</span>' : '')],
        ['TVL in DeFi', rwaFig(tvl, npFmtUsd) + (apps.length ? rwaList('', 'The DeFi apps holding it', apps.map(appRow)) : '')],
        ['Primary mint &amp; burn', rwaFig(R.mintBurnUsd, npFmtUsd)],
        ['Volume 24h', rwaFig(R.volume24h, npFmtUsd)],
      ]) + ['value', 'mcap', 'liquidity', 'tvl', 'volume'].filter((k) => defs[k]).map((k) => '<p class="tkd-line">' + esc(defs[k]) + '</p>').join(''));

    /* 6. Issuer controls — said as powers a regulated issuer keeps, never as a verdict; every holder an explorer link with its kind. Until
       the registry's log walk is whole, every holder list says how far it has read: a holder granted a role later is not shown yet */
    const C = R.controls || {}, powers = Array.isArray(C.powers) ? C.powers.filter(Boolean) : [], blk = R.blocked || null, roles = Array.isArray(R.roles) ? R.roles : [];
    const rr = R.rolesRead && typeof R.rolesRead === 'object' ? R.rolesRead : null, partial = !!rr && rr.complete === false;
    const partialW = partial ? '<span class="tkd-rwa-lbl tkd-warn">from the registry’s logs read up to block ' + (rr.cursor != null ? npNum(rr.cursor) : '…') + (rr.head != null ? ' of ' + npNum(rr.head) : '') + ' — a holder granted later is not shown yet</span>' : '';
    const sinceOf = (role, a) => { const x = roles.find((y) => y && y.role === role && y.holder === a); return x && x.since && x.since.block != null ? ' <span class="tkd-rwa-src">since block ' + npNum(x.since.block) + '</span>' : ''; };
    const holdersOf = (pw) => { const hs = Array.isArray(pw.holders) ? pw.holders.filter((h) => h && h.address) : [];
      return hs.length ? rwaList('tkd-lp-holders', 'Who holds ' + (pw.role || 'it'), hs.map((h) => '<li>' + addrLinkHTML(p, h.address, 'this role holder') + esc(rwaKindOf(h.kind)) + sinceOf(pw.role, h.address) + '</li>')) + partialW
        : blk && blk.complete ? '<span class="tkd-neutral">nobody holds it now (the registry’s logs, read whole)</span>' : UNREAD + partialW; };
    const up = powers.find((x) => x.role === 'BEACON_UPGRADER_ROLE'), impl = C.implementation || {};
    const unnamed = roles.filter((x) => x && x.role === 'an unnamed role' && x.holder);
    const held = powers.filter((x) => Array.isArray(x.holders) && x.holders.length);
    const s6 = fold('controls', '🔐 Issuer controls — powers a regulated issuer keeps',
      '<p class="tkd-line">' + esc(C.note || 'Powers a regulated issuer keeps, shown as such, not as a verdict.') + '</p>' +
        (powers.length ? '<p class="tkd-line"><b>' + held.length + ' of ' + powers.length + '</b> powers held' + (isRhj && blk ? ' · <b>' + (blk.complete ? '' : 'at least ') + npNum(blk.count) + '</b> wallets blocked from moving these tokens' : '') + (partial ? ' · the registry’s logs are not read whole yet' : '') + '</p>' : '<p class="tkd-note">' + esc(C.powersWhy || 'The roles of this issuer’s contract are not read by this site.') + '</p>'),
      powers.length ? 'Every power and who holds it (' + powers.length + ')' : 'Its code and contract addresses',
      rwaKv([
        ['Code', esc(C.kind || 'proxy') + (impl.address ? ' — runs ' + addrLinkHTML(p, impl.address, 'the code it runs') + rwaSrc(impl) : ' — <span class="tkd-unread">its code is not read yet</span><span class="tkd-rwa-why">' + esc(impl.why || 'not read on the chain yet') + '</span>')],
        up ? ['Who can replace the code of every Stock Token at once', holdersOf(up)] : null,
        isRhj ? ['Wallets blocked from moving these tokens', blk ? '<b class="tkd-rwa-v">' + (blk.complete ? '' : 'at least ') + npNum(blk.count) + '</b>' + (blk.complete ? '' : '<span class="tkd-rwa-lbl">the registry’s logs are not read whole yet</span>') + rwaSrc({ src: 'rpc', at: blk.at }) : UNREAD] : null,
        ['Verified source', httpsOnly(C.verifiedSource) ? rwaOut(C.verifiedSource, 'Sourcify', 'Opens the verified source of the code it runs on Sourcify in a new tab') : '<span class="tkd-unread">not checked</span><span class="tkd-rwa-why">' + esc(C.verifiedWhy || 'no verified source is linked') + '</span>'],
        C.registry ? ['Robinhood’s registry', addrLinkHTML(p, C.registry, 'Robinhood’s registry')] : null,
        C.beacon && C.beacon !== C.registry ? ['Beacon', addrLinkHTML(p, C.beacon, 'the beacon')] : null,
      ].concat(powers.map((pw) => [esc(pw.power || pw.role || 'a power') + ' <code>' + esc(pw.role || '') + '</code>', holdersOf(pw)]),
        unnamed.length ? [['An unnamed role', rwaList('tkd-lp-holders', 'Holders of unnamed roles', unnamed.map((x) => '<li>' + addrLinkHTML(p, x.holder, 'this role holder') + esc(rwaKindOf(x.kind)) + (x.roleId ? ' <span class="tkd-rwa-src">role id <code>' + esc(shortAddr(x.roleId)) + '</code></span>' : '') + '</li>'))]] : [],
        isRhj && R.rolesAt ? [['Roles read', '<span>from the registry’s logs' + (partial ? ', read up to block ' + npNum(rr.cursor) + (rr.head != null ? ' of ' + npNum(rr.head) : '') + ' so far' : '') + '</span>' + rwaSrc({ src: 'rpc', at: R.rolesAt })]] : [])) +
      (R.deployer && Array.isArray(R.deployer.holders) && R.deployer.holders.length ? '<p class="tkd-line">🏭 ' + esc(R.deployer.note || '') + ' The token-deployer role (<code>' + esc(R.deployer.role || 'TOKEN_DEPLOYER_ROLE') + '</code>) is held by ' + R.deployer.holders.map((h) => addrLinkHTML(p, h.address, 'the token deployer') + esc(rwaKindOf(h.kind))).join(', ') + '.</p>' : ''));

    // 7. Connected tokens — tokens merely paired with it in a DEX pool: each one "Not an RWA", never counted; a read that failed says so
    const cn = Array.isArray(R.connected) ? R.connected.filter((c) => c && c.address) : [];
    const cnRow = (c) => '<li><a class="np-addr-link" href="/newpairs?scan=' + encodeURIComponent(c.address) + '" data-tip="Opens this token on the Scanner page">$' + esc(c.symbol || shortAddr(c.address)) + '</a> <span class="np-flag np-flag--note">' + esc(c.label || 'Not an RWA') + '</span>' +
      '<span class="tkd-rwa-lbl">' + (c.dex ? esc(c.dex) + ' ' : '') + 'pool <code>' + esc(shortAddr(c.pool || '')) + '</code> · reserve ' + (rwaHas(c.reserveUsd) ? '<b>' + npFmtUsd(c.reserveUsd.v) + '</b>' : 'not available') + (rwaHas(c.volume24h) ? ' · 24h ' + npFmtUsd(c.volume24h.v) : '') + '</span>' + rwaSrc(c.reserveUsd) + '</li>';
    const cnWhy = R.connectedWhy ? '<p class="tkd-note">⏳ ' + esc(R.connectedWhy) + ' — not a "none".</p>' : '';
    const s7 = cn.length ? fold('connected', '🔗 Connected tokens',
      '<p class="tkd-line"><b>' + cn.length + '</b> token' + (cn.length === 1 ? '' : 's') + ' paired with it in a pool — not one of them is an RWA.</p>' + cnWhy,
      'Every token paired with it (' + cn.length + ')',
      (defs.connected ? '<p class="tkd-note">' + esc(defs.connected) + '</p>' : '') + rwaList('tkd-rwa-cn', 'Tokens paired with it', cn.map(cnRow)))
      /* none: its own read failing says so (connectedWhy); else the server's words for where its pools were read (connectedBasis) — the
         round's failures are about the RWAs it asked, never a token whose own pools were not asked */
      : sec('connected', '🔗 Connected tokens', cnWhy || (R.connectedBasis && R.connectedBasis.note ? '<p class="tkd-line">' + esc(R.connectedBasis.note) + '. ' + rwaSrc(R.connectedBasis) + '</p>'
        : reads.connected && reads.connected.ok === false ? '<p class="tkd-note">The pools paired with it could not be read' + (reads.connected.why ? ' — ' + esc(reads.connected.why) : '') + ' — not a "none".</p>'
        : '<p class="tkd-line">No pool among those read pairs it with another token. ' + rwaSrc({ src: 'geckoterminal', at: reads.connected && reads.connected.at }) + '</p>'));

    return dashCard(u, 'rwa', hc, '🏛️ Real-world asset',
      rwaChipsHTML(R) +
      // a read that failed says so, with the server's reason (it names the read, when it failed and that the last good one is shown)
      (failed.length ? '<p class="tkd-gaps">⏳ ' + failed.map((k) => esc(reads[k].why || RWA_READS[k] + ' could not be read just now — the last good read is shown')).join('; ') + '.</p>' : '') +
      s1 + s2 + s3 + s4 + s5 + s6 + s7 + foot, '', '',
      '<span class="np-flag np-flag--' + (conf === 'confirmed' ? 'ok' : 'warn') + '">' + esc(chip) + '</span>');
  }
  function dashboardHTML(p, opts) {
    opts = opts || {};
    const u = 'tkd' + (++dashSeq), hl = opts.level === 3 ? 3 : 2, hc = hl + 1;
    const t = p.token || {}, m = p.market || {}, h = p.holders || {}, r = p.risk || {}, v = p.volume || {}, pc = p.priceChange || {}, pr = p.pair || {}, lk = p.links || {};
    const tri = triageOf(p), health = healthOfP(p), T = verdictOf(p), ns = rwaCountedOf(p);   // ns: a real-world asset counted on evidence — no score anywhere here
    const mono = (Array.from(String(t.symbol || t.name || '?'))[0] || '?').toUpperCase();
    /* the no-score line when the profile came without the RWA card's facts (a radar row, a saved one): what the server said, and where
       the card is — its Scanner page */
    const nsLine = ns && !rwaOf(p) ? '<p class="tkd-verdict-rwa tkd-noscore">🏛️ <b>No health score for a tokenized real-world asset:</b> the Scanner’s score is built for memecoin risks, and an issuer keeps powers to pause the token, freeze wallets or mint more by design, so a number would mislead either way. <a class="np-addr-link" href="/newpairs?scan=' + encodeURIComponent(String(t.address || '')) + '" data-tip="Opens this token on the Scanner page, with its real-world-asset card">Its real-world-asset card</a> has the issuer facts.</p>' : '';

    // ---- who it is, what it trades at, and what our checks make of it ----
    const logo = '<span class="tkd-logo" aria-hidden="true"><span class="tkd-mono">' + esc(mono) + '</span>' +
      // a Robinhood Stock Token draws its letter: its listed picture is Robinhood's own mark (no Robinhood artwork is used)
      (p.brand && p.brand.imageUrl && !rwaIsRhj(p) ? '<img class="np-logo-img" src="' + esc(p.brand.imageUrl) + '" alt="" loading="lazy" decoding="async" width="64" height="64">' : '') + '</span>';
    const head =
      '<div class="tkd-head">' +
        '<div class="tkd-id">' + logo +
          '<div class="tkd-idt">' +
            '<p class="tkd-kicker">' + (opts.kicker || '🪙 Token') + (foreignChain(p) ? ' ·' + chainChipHTML(p) : ' · ' + esc(chainOf(p).emoji + ' ' + chainOf(p).name)) + '</p>' +
            '<h' + hl + ' class="tkd-h" id="' + u + '-h" tabindex="-1">' + esc(t.name || 'Token') + (t.symbol ? ' <span class="tkd-sym">$' + esc(t.symbol) + '</span>' : '') + '</h' + hl + '>' +
            '<p class="tkd-sub"><span class="tkd-addr"><code title="' + esc(t.address) + '">' + esc(shortAddr(t.address)) + '</code>' + copyBtn(t.address, 'token contract address') + '</span>' +
              '<span>🕐 ' + (pr.ageMinutes != null ? esc(npFmtAge(pr.ageMinutes)) + ' old' : 'age not read yet') + '</span>' +
              (pr.quoteSymbol ? '<span>/ ' + esc(pr.quoteSymbol) + '</span>' : '') + '</p>' +
            badgesHTML(p) +
          '</div>' +
        '</div>' +
        '<div class="tkd-price">' +
          '<span class="tkd-price-l">' + (p.priceStale ? '⏳ Price at the last read' : 'Price') + '</span>' +
          '<b class="tkd-price-v">' + (m.priceUsd != null && isFinite(m.priceUsd) ? npPrice(m.priceUsd) : UNREAD) + '</b>' +
          '<span class="tkd-moves">' + moveChip('1h', pc.h1) + moveChip('6h', pc.h6) + moveChip('24h', pc.h24) + '</span>' +
        '</div>' +
        '<div class="tkd-verdict">' + (ns ? '' : gaugeHTML(p, tri, health)) +   // a real-world asset: no ring (its chip and line say why)
          '<div class="tkd-verdict-t">' +
            '<span class="np-verdict ' + T.cls + '"><span class="np-verdict-ico" aria-hidden="true">' + T.ico + '</span><span class="np-verdict-word">' + T.word + '</span></span>' +
            (ns ? '' : '<span class="tkd-health">Health <b' + ratingInk(health) + '>' + health + '</b>/100</span>') +   // no number for a real-world asset
          '</div>' +
          (T.why && !ns ? '<p class="tkd-verdict-why">' + esc(T.why) + '</p>' : '') +   // (a real-world asset's why is the line below)
          rwaVerdictHTML(p) + nsLine +   // a real-world asset (no score: its issuer's powers) or a lookalike of one, said beside the verdict
        '</div>' +
      '</div>';

    // ---- the headline figures, in one strip ----
    const tx24 = (p.txns && p.txns.h24) || null;
    const L = liqOf(p);   // the token's liquidity: a total across its pools when more than one is known, else the deepest pool's
    const liqPct = (L.usd != null && m.marketCap > 0) ? L.usd / m.marketCap * 100 : null;
    const supply = supplyOf(p);
    const notIdx = 'the price feed doesn’t index this pair';
    // volume and trades: the index's windows when it lists the pair; for a coin priced from its own pool, the pool's 24h
    // read (market.source 'reserves' — the 5m/1h/6h splits only an index knows are not shown, never as $0); otherwise unread
    const pool = !p.indexed && poolRead(p);
    const volKnown = (p.indexed || pool) && v.h24 != null, txKnown = (p.indexed || pool) && !!tx24;
    const stats = '<dl class="tkd-stats">' +
      dashStat('mc', 'Market cap', dashUsd(m.marketCap)) +
      dashStat('fdv', 'FDV', dashUsd(m.fdv)) +
      // a total says so and names the deepest pool (the ratio then lives on the Market card); one pool keeps its share of the market cap
      dashStat('liq', 'Liquidity', dashUsd(L.usd), L.total ? esc(liqAcross(L)) : (liqPct != null ? pctPlain(liqPct) + ' of market cap' : ''), p, r.lowLiquidity ? 'lowLiquidity' : '') +
      dashStat('vol', 'Volume 24h', volKnown ? dashUsd(v.h24) : UNREAD, volKnown ? (pool ? 'read from its pool' : (v.h1 != null ? '1h ' + npFmtUsd(v.h1) : '')) : notIdx, p, r.deadVolume ? 'deadVolume' : '') +
      dashStat('holders', 'Holders', h.count != null ? npNum(h.count) : UNREAD, h.count != null ? (h.source === 'chain' ? '⛓️ on-chain' : esc(holderSrcName(h))) : '', p, r.lowHolders ? 'lowHolders' : '') +
      dashStat('top10', 'Top 10 hold', h.top10Pct != null ? pctPlain(h.top10Pct) : UNREAD, h.topHolderPct != null ? 'largest ' + pctPlain(h.topHolderPct) : '', p, r.concentrated ? 'concentrated' : '') +
      dashStat('tx', 'Trades 24h', txKnown ? '<span class="np-buy">' + npNum(tx24.buys) + '</span> / <span class="np-sell">' + npNum(tx24.sells) + '</span>' : UNREAD,
        txKnown ? 'buys / sells' + (pool ? ' · read from its pool' : '') : notIdx, p, r.honeypotSuspect ? 'honeypotSuspect' : r.sellPressure ? 'sellPressure' : '') +
      dashStat('supply', 'Total supply', supply != null ? npCompact(supply) : UNREAD, supply != null && t.symbol ? esc(t.symbol) : '') +
    '</dl>';

    // ---- what the reader can do: the caveat first, then the buttons ----
    const acts =
      '<div class="tkd-actbar">' +
        '<p class="tkd-caveat">⚠️ Read from public chain data by automated checks — not an audit, not advice, never a tip to buy. Most new tokens go to zero.</p>' +
        '<div class="tkd-acts" role="group" aria-label="' + esc('What you can do with ' + (t.symbol ? '$' + t.symbol : 'this token')) + '">' +
          // 📣 to the Wall, and 🛡️ to your Send Squad when you are a verified member of one (compose.js adds that button as the row appears).
          // Send Calls, the watchlist and wall pins are the home chain's (their records are keyed by a Robinhood Chain address)
          (opts.hideCall || foreignChain(p) || viewOnlyOf(p) || !(window.COMPOSE && COMPOSE.callRowHTML) ? '' : COMPOSE.callRowHTML(t.address, { cls: 'tkd-call', viewed: true })) +   // this IS the full detail
          (window.Watchlist && !foreignChain(p) ? Watchlist.btnHTML(p, 'btn btn-sm btn-ghost np-watch-wide', true) : '') +
          (foreignChain(p) ? '' : pinBtnHTML(p)) +
          (lk.explorer ? '<a class="btn btn-sm btn-ghost" data-tip="Opens this token on the chain explorer in a new tab" href="' + esc(lk.explorer) + '" target="_blank" rel="noopener nofollow">🔍 Explorer ↗</a>' : '') +
          (lk.dex && p.indexed ? '<a class="btn btn-sm btn-ghost" data-tip="Opens this pair on Dexscreener in a new tab to cross-check the figures" href="' + esc(lk.dex) + '" target="_blank" rel="noopener nofollow">📈 Dexscreener ↗</a>' : '') +
          // 🚀 Swap in my wallet (owner, 2026-10-23): on every chain — quotes a buy and builds it for the reader's own wallet (swapkit.js inserts its panel under this bar)
          // …none on a real-world asset counted on evidence on Robinhood Chain (owner, 2026-11-03): SwapKit gives no button for it, the server builds none
          (window.SwapKit && !opts.hideSwap && !ns ? SwapKit.buttonHTML(p) : '') +
        '</div>' +
        (window.SwapKit && !opts.hideSwap ? (viewOnlyOf(p) ? viewOnlyHTML(p) : ns ? rwaNoSwapHTML(p) : rwaSwapNoteHTML(p)) : '') +   // in its place, why there is none; a Robinhood token not confirmed yet: who Robinhood says it is not offered to
        (foreignChain(p) ? '<p class="tkd-note tkd-chain-note">Send Calls, the watchlist and wall pins work with Robinhood Chain tokens; on ' + esc(chainOf(p).name) + ' the Scanner reads the profile.</p>' : '') +
      '</div>';

    // ---- the cards ----
    const A = auditParts(p);
    // the real-world-asset card (rwaCardHTML): only on a Robinhood Chain profile that carries p.rwa; opts.hideRwa leaves it out
    const cRwa = opts.hideRwa ? '' : rwaCardHTML(p, u, hc);
    const cSafety = dashCard(u, 'safety', hc, '🛡️ Safety read',
      '<p class="np-audit-lead">' + A.line + '</p>' + whyHTML(p, 'h' + Math.min(6, hc + 1)) +
      (A.gaps.length ? '<p class="tkd-gaps">❓ We could not read ' + esc(A.gaps.join(', ')) + ' — missing information, <b>not a pass</b>.</p>' : ''),
      auditRowsHTML(A.rows) + AUDIT_FINE, '📋 The short version, in full');
    const cContract = dashCard(u, 'contract', hc, '📄 Contract',
      (chainOf(p).slug === 'solana' ? '' : verifiedLineHTML(p)) + ownerLineHTML(p) +
      (r.serialDeployer ? '<p class="np-owner owned">🔁 <b>Serial deployer</b> — ' + esc(FLAG.serialDeployer.say(p)) + '</p>' : '') +
      // a confirmed Stock Token deployed by the registry's token-deployer role: the flag is not raised, and the reason is said (server.js applyRisk)
      (r.serialDeployerWaived ? '<p class="np-owner">🔁 <b>Not flagged as a serial deployer</b> — ' + esc(r.serialDeployerWaived) + '.' + (cRwa ? ' The real-world asset card says more.' : '') + '</p>' : '') +
      // the honeypot / owner-powers / LP-lock read, fetched as soon as the dashboard mounts (mountDashboard) — on the home chain;
      // on another chain the same facts came with the profile (GoPlus and the chain's node; lib/multichain.js) and are listed here
      (foreignChain(p) || p.chainFacts   // the home chain too since 2026-10-24: GoPlus's chain-4663 reading came with the profile
        ? chainFactsHTML(p)
        : '<div class="np-contract" data-dash="1" data-token="' + esc(t.address) + '" data-pair="' + esc(pr.address || '') + '"><p class="np-contract-load"><span class="np-live-dot" aria-hidden="true"></span> Reading the contract code…</p></div>'),
      addrRowsHTML(p) + (foreignChain(p) || !tgTokenLink(t.address) ? '' : '<p class="np-tg-row">' + tgTokenLink(t.address) + '</p>'), '📋 Token, pool and deployer addresses');
    const cScore = ns ? '' : dashCard(u, 'score', hc, '🎯 Score breakdown', breakdownHTML(p, true), '', '', '<b' + ratingInk(health) + '>' + health + '</b>/100');   // a real-world asset: no score to break down
    // opts.chartAt: the page already has this token's chart, in the element of that id; the pools' 📈 Chart buttons work that one
    const cChart = opts.chartAt ? '' : dashCard(u, 'chart', hc, '📈 Price chart', chartHTML(p));
    const flow = flowHTML(p);
    const cActivity = dashCard(u, 'activity', hc, '🔁 Trading activity',
      (flow || noTradesHTML(p)) + (p.indexed ? volWrapHTML(p, 'Volume by window') : ''),
      p.indexed ? txTableHTML(p) : '', 'Buys and sells by window');
    // block 0 and bundlers follow a token's whole on-chain history, which this site reads only on its home chain; on another
    // chain one card says so, instead of two cards waiting on reads that will never come
    const cBlock0 = foreignChain(p)
      ? dashCard(u, 'chainreads', hc, '⛓️ Chain reads', '<p class="tkd-note">Block-0 and bundler reads follow every transfer a token has ever made, which this site reads only on Robinhood Chain. On ' + esc(chainOf(p).name) + ' the holders, the contract flags and the pools come from GoPlus Security, Dexscreener and GeckoTerminal — automated readings, not an audit.</p>')
      : dashCard(u, 'block0', hc, '🎯 Block 0 — the first buyers', block0SummaryHTML(p),
      '<div class="np-b0" data-token="' + esc(t.address) + '"></div>', 'Every first buyer, wallet by wallet');
    const cBundles = foreignChain(p) ? '' : dashCard(u, 'bundles', hc, '📦 Bundlers', '<div class="np-bd-sum" data-token="' + esc(t.address) + '">' + bundleSummaryHTML(r.bundles) + '</div>',
      '<div class="np-bd" data-token="' + esc(t.address) + '"></div>', 'Every bundler, wallet by wallet', '<span class="np-bd-aside" data-token="' + esc(t.address) + '">' + bundleAsideHTML(r.bundles) + '</span>');
    // the pools Dexscreener lists (owner: "enable all pools"), deepest first; any of them can be charted in the chart card.
    // Dexscreener's token-pairs read stops at 30 (lib/multichain.js poolsCapped): then the count is "N+" (30+ when all 30
    // listed price this token — the list keeps only those) and one line says there may be more, never "every pool"
    const POOLS_SHOWN = 6;
    const poolsN = Array.isArray(p.pools) ? p.pools.length : 0, poolsMore = p.poolsCapped === true;
    const cPools = foreignChain(p) && poolsN
      ? dashCard(u, 'pools', hc, '🏊 Pools', poolsHTML(p, 0, POOLS_SHOWN) + (poolsMore ? '<p class="tkd-note">Dexscreener lists at most 30 pools; there may be more.</p>' : ''),
          poolsN > POOLS_SHOWN ? poolsHTML(p, POOLS_SHOWN) : '', 'Pools #' + (POOLS_SHOWN + 1) + ' to #' + poolsN,
          '<b>' + poolsN + (poolsMore ? '+' : '') + '</b>' + (poolsMore ? '<span class="sr-only"> or more — Dexscreener lists at most 30</span>' : ''))
      : '';
    const caps = p.caps;
    // the depth ratio is token-wide (liqOf): with several pools the total is named, with the deepest pool, so the sentence is about what every pool holds
    const mBody = (liqPct != null ? '<p class="tkd-line">💧 Liquidity is <b>' + pctPlain(liqPct) + '</b> of the market cap' + (L.total ? ' — <b>' + npFmtUsd(L.usd) + '</b> ' + esc(liqAcross(L, true)) : '') + '. ' + depthSay(liqPct) + '</p>' : '') +
      reservesHTML(p) +
      (caps && caps.peakMc > 0 && caps.offPeakPct != null && caps.offPeakPct > 0 ? '<p class="tkd-line">🏔️ The highest market cap this scanner has recorded for it is <b>' + npFmtUsd(caps.peakMc) + '</b>; it is <b>' + pctPlain(caps.offPeakPct) + '</b> below that now.</p>' : '');
    // with nothing else to say, say which figure is missing — the pool, or only the market cap to measure it against
    const mNote = L.usd == null ? '<p class="tkd-note">The pool could not be read just now, so there is no depth figure to show.</p>'
      : '<p class="tkd-note">💧 Liquidity is <b>' + npFmtUsd(L.usd) + '</b>' + (L.total ? ' ' + esc(liqAcross(L, true)) : '') + '. The market cap was not read, so there is no depth ratio to show.</p>';
    const cMarket = dashCard(u, 'market', hc, '📊 Market', mBody || mNote,
      marketKvHTML(p) + capTrail(p), '📊 Every market figure, then → now');
    const topN = (h.top || []).length;
    const cHolders = dashCard(u, 'holders', hc, '👥 Holders',
      holderCountHTML(h, p) + concHTML(h) + topHoldersHTML(h, 0, 3) +
        (h.kind === 'token accounts' ? '<p class="tkd-note">On Solana the top holders are listed by token account, as GoPlus Security reports them — one wallet can hold more than one.</p>' : '') +
        (h.count == null ? '<p class="tkd-note">Holder data lags for brand-new tokens — check back in a bit.</p>' : ''),
      topN > 3 ? topHoldersHTML(h, 3, topN) : '', 'Holders #4 to #' + topN);
    const comm = window.tokenCommunitySlot && !foreignChain(p) ? '<div class="tkd-slot">' + tokenCommunitySlot(t.address, t.symbol || '', 'panel', hc) + '</div>' : '';   // its heading at the cards' level; communities are the home chain's
    const cLinks = dashCard(u, 'links', hc, '🔗 Links &amp; listings',
      (socialsHTML(p) || '<p class="tkd-note">No website or socials are listed for this token.</p>') + brandStatusHTML(p));

    dashLast.set(t.address, p);   // for the pools card's chart switch (mountDashboard reads it back by the token)
    return '<div class="tkd" data-token="' + esc(t.address) + '" data-pair="' + esc(pr.address || '') + '" data-chain="' + esc(chainOf(p).slug) + '"' + (opts.chartAt ? ' data-chart-at="' + esc(opts.chartAt) + '"' : '') + ' style="' + tokVars(p) + '">' +
      '<div class="tkd-in">' +
        head + (opts.meta ? '<div class="tkd-meta">' + opts.meta + '</div>' : '') + flagstripHTML(p) + stats + acts +
        // source order is the phone's reading order: the chart and the trading, then the safety read, the contract, the market,
        // holders, block 0, community and links, then an RWA's card (after the safety read and the contract, never in front of them),
        // and last the score breakdown. Wider, styles.css places the same wrappers as columns (the side pair beside the chart, or
        // split either side of it) without reordering them; the RWA card sits in the wide column, under the chart and the trading and
        // above the score breakdown, so it never stands as a tall wall in a narrow one.
        '<div class="tkd-grid' + (cRwa ? ' tkd-grid--rwa' : '') + '">' +
          '<div class="tkd-col tkd-col--c">' + cChart + cActivity + '</div>' +
          '<div class="tkd-side">' +
            '<div class="tkd-col tkd-col--l">' + cSafety + cContract + '</div>' +
            '<div class="tkd-col tkd-col--r">' + cMarket + cHolders + cPools + cBlock0 + cBundles + comm + cLinks + '</div>' +
          '</div>' +
          (cRwa ? '<div class="tkd-col tkd-col--rwa">' + cRwa + '</div>' : '') +
          (cScore ? '<div class="tkd-col tkd-col--c2">' + cScore + '</div>' : '') +
        '</div>' +
        HONEST +
      '</div>' +
    '</div>';
  }
  // everything a freshly inserted dashboard needs to come alive: the ring, the chart, the community slot,
  // the contract read (straight away — it is not behind a pop-down here) and the ☆ state
  const samePool = (a, b) => (/^0x/i.test(String(a)) ? String(a).toLowerCase() === String(b || '').toLowerCase() : a === b);   // a Solana address is case-sensitive
  function mountDashboard(root) {
    if (!root) return;
    animateRings(root);
    mountCharts(root);
    // the pools card: a pool's button re-points the chart card at that pool (its candles, its trades, its Dexscreener link)
    root.querySelectorAll('.tkd').forEach((dash) => {
      if (dash._poolsWired) return; dash._poolsWired = true;
      dash._pair = dashLast.get(dash.dataset.token) || null;
      if (dashLast.size > 50) dashLast.delete(dashLast.keys().next().value);
      const mark = (addr) => dash.querySelectorAll('[data-pool-chart]').forEach((x) => { const on = samePool(x.dataset.poolChart, addr); x.setAttribute('aria-pressed', String(on)); x.textContent = on ? '📈 Charted' : '📈 Chart'; x.closest('.tkd-pool').classList.toggle('is-on', on); });
      const at = dash.dataset.chartAt && document.getElementById(dash.dataset.chartAt), drawn = at && at.querySelector('.onchain-chart');
      if (drawn) mark(drawn.dataset.pair);   // the page's own chart may have opened on another pool than this read's
      dash.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pool-chart]'); if (!b || !dash.contains(b)) return;
        const away = dash.dataset.chartAt ? document.getElementById(dash.dataset.chartAt) : null, card = away || dash.querySelector('.tkd-card--chart .tkd-card-b'); if (!card) return;
        const p2 = dash._pair; if (!p2) return;
        const q = Object.assign({}, p2, { pair: Object.assign({}, p2.pair, { address: b.dataset.poolChart, quoteSymbol: b.dataset.poolQuote || p2.pair.quoteSymbol }), links: Object.assign({}, p2.links, { dex: b.dataset.poolUrl || null }) });
        // the chart being replaced is torn down first — its poll timer, observer and listeners (chart.js OnChainChart.destroy) —
        // or every pool switch left another chart ticking behind the one on screen; innerHTML alone only detaches the host
        if (window.OnChainChart && OnChainChart.destroy) card.querySelectorAll('.onchain-chart').forEach((h) => OnChainChart.destroy(h));
        card.innerHTML = chartHTML(q);
        mountCharts(card);
        if (away) away.scrollIntoView({ block: 'nearest' });
        mark(b.dataset.poolChart);
        if (window.announce) announce('Chart switched to the ' + (b.dataset.poolQuote || '') + ' pool.');
      });
    });
    if (window.SwapKit) SwapKit.mount(root);   // the swap button and its panel
    commDecorate(root);
    root.querySelectorAll('.tkd .np-contract[data-dash]').forEach(el => loadContract(el));
    if (window.Watchlist && Watchlist.syncButtons) Watchlist.syncButtons(root);
    root.querySelectorAll('.tkd[data-token]').forEach(d => markViewed(d.dataset.token));
  }
  function rowHTML(p) {
    const tri = triageOf(p);
    const isOpen = state.open.has(p.pair.address);
    return '<li class="np-row' + (isBranded(p) ? ' np-branded' : '') + '" data-addr="' + esc(p.pair.address) + '" data-level="' + tri + '" style="' + tokVars(p) + '">' +
      '<details class="np-card"' + (isOpen ? ' open' : '') + '>' + summaryHTML(p) + (isOpen ? bodyHTML(p) : '') + '</details></li>';
  }

  /* ---------- filter / sort / view ---------- */
  function isRisky(p) { const t = triageOf(p); return t === 'high' || t === 'avoid' || (p.risk && (p.risk.honeypotSuspect || p.risk.serialDeployer)); }
  const SAFER_MIN = 75; // Safer tab shows only pairs scoring at least this (the Hot Feed is stricter still: a full 100)
  function saferOk(p) { return !isRisky(p) && healthOf(p) >= SAFER_MIN; } // passes the Safer tab: not risky AND scores ≥ 75 (healthOf defined below)
  // High-risk tokens auto-hidden from the main list (BOTH the default "Safer" AND "All" views) — only the
  // explicit "Risky ☠️" tab reveals them. Covers honeypots, serial deployers, high-risk/avoid triage (isRisky)
  // and thin-liquidity tokens (which on their own may not trip isRisky but are exactly what people want hidden).
  function hideFromMain(p) { return isRisky(p) || !!(p.risk && p.risk.lowLiquidity); }
  /* One test per field, driven by FIELDS, so a setting cannot exist in the panel and quietly do nothing —
     which is exactly what happened to the five settings that had a control and no branch here. */
  function passFilters(p, filters) {
    // guard the shape, not just the truthiness: passing this straight to Array.filter hands it the index
    const f = (filters && typeof filters === 'object') ? filters : state.filters;
    const q = f.quote;
    const qs = p.pair.quoteSymbol, other = qs !== 'WETH' && qs !== 'USDG';
    if (!(q.weth && q.usdg && q.other)) {                 // some quote filter active
      if (qs === 'WETH' && !q.weth) return false;
      if (qs === 'USDG' && !q.usdg) return false;
      if (other && !q.other) return false;
    }
    for (const k of FIELD_KEYS) {
      const F = FIELDS[k];
      if (F.kind === 'set' || !fieldActive(k, f)) continue;   // sets and off fields are handled separately / skipped
      const v = f[k];
      if (F.kind === 'bool') { if (v && !F.read(p)) return false; continue; }
      if (F.kind === 'enum') continue;                        // enums have their own tests below
      let x; try { x = F.read(p); } catch { x = null; }
      /* An unreadable signal is NOT a pass and NOT a fail by default — each field says which it is, and
         the ones that pass on null are the ones where excluding every unread token would empty the board
         while the explorer is down. `requireData` below is how a reader turns any of them back into a
         hard requirement. */
      if (x == null || !isFinite(x)) { if (F.onNull === 'pass') continue; return false; }
      if (F.kind === 'min' && !(x >= v)) return false;
      if (F.kind === 'max' && !(x <= v)) return false;
    }
    if (f.price1h !== 'any') {
      const c = p.priceChange.h1; if (c == null) return false;
      if (f.price1h === 'up' && !(c > 0)) return false;
      if (f.price1h === 'down' && !(c < 0)) return false;
      if (f.price1h === 'm20' && Math.abs(c) < 20) return false;
      if (f.price1h === 'm50' && Math.abs(c) < 50) return false;
    }
    if (f.flow !== 'any') {
      // the window is the reader's choice now: an hour for momentum, a day for the settled picture
      const t = (f.flowWin === 'h1' ? p.txns.h1 : p.txns.h24) || { buys: 0, sells: 0 };
      const bb = t.buys, ss = t.sells;
      if (f.flow === 'buys' && !(bb > ss)) return false;
      if (f.flow === 'sells' && !(ss > bb)) return false;
      if (f.flow === 'bal' && !(Math.abs(bb - ss) <= Math.max(1, (bb + ss) * 0.15))) return false;
    }
    // "I require this to have actually been checked" — an unread signal is excluded, never assumed fine
    const dk = (p.risk && p.risk.dataKnown) || {};
    for (const k in f.requireData) { if (f.requireData[k] && !dk[k]) return false; }
    for (const k in f.hide) { if (f.hide[k] && p.risk && p.risk[k]) return false; }
    if (state.q) {
      const query = state.q.toLowerCase();
      const hay = (p.token.name + ' ' + p.token.symbol + ' ' + p.token.address + ' ' + p.pair.address).toLowerCase();
      if (hay.indexOf(query) < 0) return false;
    }
    return true;
  }
  function applyView() {
    let v = state.all.filter(p => passFilters(p));   // arrow, NOT a bare reference: filter passes the index as arg 2
    if (state.safety === 'safer') v = v.filter(saferOk);
    else if (state.safety === 'risky') v = v.filter(hideFromMain); // the explicit opt-in: shows exactly what "All" auto-hides
    else v = v.filter(p => !hideFromMain(p)); // "All" now auto-hides high-risk (honeypots, thin liquidity, high-risk) — Risky ☠️ to reveal
    const S = state.sort;
    const liq = p => p.market.liquidityUsd == null ? -1 : p.market.liquidityUsd;
    if (S === 'new') v.sort((a, b) => (b.pair.createdAt || 0) - (a.pair.createdAt || 0));
    else if (S === 'old') v.sort((a, b) => (a.pair.createdAt || 0) - (b.pair.createdAt || 0));
    else if (S === 'health') { const hk = (p) => (rwaCountedOf(p) ? -1 : (p.risk.health || 0)); v.sort((a, b) => hk(b) - hk(a)); }   // a real-world asset has no score: after every scored row
    else if (S === 'liq') v.sort((a, b) => liq(b) - liq(a));
    else if (S === 'vol') v.sort((a, b) => (b.volume.h24 || 0) - (a.volume.h24 || 0));
    else if (S === 'move') v.sort((a, b) => Math.abs(b.priceChange.h1 || 0) - Math.abs(a.priceChange.h1 || 0));
    else if (S === 'holders') v.sort((a, b) => ((b.holders.count == null ? -1 : b.holders.count) - (a.holders.count == null ? -1 : a.holders.count)));
    else if (S === 'active') v.sort((a, b) => ((b.txns.h24.buys + b.txns.h24.sells) - (a.txns.h24.buys + a.txns.h24.sells)));
    state.view = v;
  }

  /* ---------- render ---------- */
  function applyDensity() { listEl.classList.toggle('is-compact', state.density === 'compact'); }
  function render() {
    stopRafs();
    applyDensity();
    if (state.lookup && state.mode === 'list') { renderLookup(); return; } // address search → single detail card
    if (!state.all.length) { renderState(); return; }
    if (!state.view.length) { renderEmpty(); updateStatus(); return; }
    listEl.innerHTML = state.view.map(rowHTML).join('');
    animateRings(listEl);
    commDecorate(listEl);
    updateStatus();
  }
  function renderState() {
    if (npData.building || (!state.started)) {
      listEl.innerHTML = Array.from({ length: 6 }, () => '<li class="np-row np-skel"><div class="np-skel-ring skeleton"></div><div class="np-skel-lines"><span class="skeleton"></span><span class="skeleton"></span></div></li>').join('');
      listEl.setAttribute('aria-busy', 'true');
      statusEl.innerHTML = '<span class="np-live-dot" aria-hidden="true"></span> Scanning the chain for new pairs…';
      return;
    }
    listEl.removeAttribute('aria-busy');
    if (npData.error) { listEl.innerHTML = '<li class="np-msg np-error">⚠️ Couldn\'t reach the radar. <button class="btn btn-sm btn-ghost" id="np-retry" type="button" data-tip="Fetches the pair list from the scanner again">Try again</button></li>'; return; }
    listEl.innerHTML = '<li class="np-msg">🌙 Quiet on the chain — no new pairs right now. Fewer fresh tokens means fewer traps. Check back later.</li>';
  }
  function renderEmpty() {
    listEl.removeAttribute('aria-busy');
    if (state.q) { listEl.innerHTML = '<li class="np-msg">No pair matches ' + (/^0x[0-9a-f]{12,40}$/i.test(state.q) ? addrFit(state.q) : '“' + esc(state.q) + '”') + '. <button class="btn btn-sm btn-ghost" id="np-clearq" type="button" data-tip="Empties the search box and shows the full list">Clear search</button></li>'; return; }
    const hid = state.all.filter((p) => passFilters(p) && !saferOk(p));
    if (state.safety === 'safer' && hid.length) { listEl.innerHTML = saferEmptyHTML(hid); return; }
    listEl.innerHTML = '<li class="np-msg">Nothing matches these filters. <button class="btn btn-sm btn-ghost" id="np-reset2" type="button" data-tip="Clears the search and returns every filter to its default">Reset filters</button></li>';
  }
  /* The Safer tab's empty message, from what it hid (the pairs that pass the filters and not the Safer bar): why, and a button to
     the tab that shows each. The Risky tab shows what All auto-hides (hideFromMain); All shows the rest. A real-world asset counted
     on evidence tripped nothing: it has no health score to clear the bar with (rwaCountedOf), and it is listed on All. */
  function saferEmptyHTML(hidden) {
    const H = Array.isArray(hidden) ? hidden : [];
    const nNs = H.filter((p) => rwaCountedOf(p)).length, nRisky = H.filter(hideFromMain).length, nAll = H.length - nRisky;
    const NS = 'a tokenized real-world asset, which has no health score to clear the Safer bar';
    const why = nNs && nNs === H.length ? 'every new pair matching your filters is ' + NS
      : nNs ? 'every new pair matching your filters tripped our checks or is ' + NS
      : 'every new pair matching your filters tripped our checks';
    return '<li class="np-msg np-allclear">🛡️ All clear in Safer view — ' + why + ', so none are shown by default.<div style="margin-top:0.7rem; display:flex; gap:0.5rem; justify-content:center; flex-wrap:wrap;">' +
      (nAll ? '<button class="btn btn-sm btn-ghost" id="np-showall" type="button" data-tip="Switches to the All tab, which shows the hidden pairs that are not high-risk">Show all</button>' : '') +
      (nRisky ? '<button class="btn btn-sm btn-ghost" id="np-showrisky" type="button" data-tip="Switches to the Risky tab, which shows the hidden high-risk pairs">Show risky ☠️</button>' : '') +
      '<button class="btn btn-sm btn-ghost" id="np-reset2" type="button" data-tip="Clears the search and returns every filter to its default">Reset filters</button></div></li>';
  }
  function updateStatus() {
    if (state.lookup && state.mode === 'list') return; // renderLookup owns the status line during an address lookup
    const shown = state.view.length;
    const passed = state.all.filter(p => passFilters(p));
    const hidden = state.safety === 'safer' ? passed.filter(p => !saferOk(p)).length
      : state.safety === 'all' ? passed.filter(hideFromMain).length
      : passed.filter(p => !hideFromMain(p)).length;
    const ago = state.lastFetch ? Math.max(0, Math.round((Date.now() - state.lastFetch) / 1000)) : null;
    let txt = '<span class="np-live-dot' + (npData.stale ? ' stale' : '') + '" aria-hidden="true"></span> ' + shown + ' of ' + state.all.length + ' pair' + (state.all.length === 1 ? '' : 's');
    const hiddenNs = state.safety === 'safer' ? passed.filter(p => !saferOk(p) && rwaCountedOf(p)).length : 0;   // real-world assets: no score to clear the bar with
    if (state.safety === 'safer' && hidden > 0) txt += ' · <button class="np-hidden-link" type="button" id="np-showhidden" data-tip="Switches to the All tab so these pairs appear">' + hidden + ' hidden (' + (hiddenNs === hidden ? (hidden === 1 ? 'a real-world asset' : 'real-world assets') + ' — no health score' : hiddenNs ? 'risky, under ' + SAFER_MIN + '%, or a real-world asset with no health score' : 'risky or under ' + SAFER_MIN + '%') + ')</button>';
    else if (state.safety === 'all' && hidden > 0) txt += ' · <button class="np-hidden-link" type="button" id="np-showhigh" data-tip="Switches to the Risky tab so these pairs appear">🛡️ ' + hidden + ' high-risk hidden ☠️</button>';
    if (ago != null) txt += ' · <span class="np-ago">updated ' + (ago < 60 ? ago + 's' : Math.round(ago / 60) + 'm') + ' ago</span>';
    if (npData.degraded) txt = '<span class="np-live-dot stale" aria-hidden="true"></span> ⚠️ Price feed unreachable (' + esc(npData.degraded) + ') — showing the last reading we actually took · ' + txt.replace(/^<span[^>]*><\/span> /, '');
    else if (npData.stale) txt = '<span class="np-live-dot stale" aria-hidden="true"></span> ⚠️ Feed may be stale · ' + txt.replace(/^<span[^>]*><\/span> /, '');
    statusEl.innerHTML = txt;
  }

  /* ---------- address lookup: paste any token contract → full on-chain detail (same card as a live pair) ---------- */
  const LOOKUP_RE = /^0x[0-9a-f]{40}$/;
  let lookupSeq = 0; // monotonic id so only the MOST RECENT fetch may write state.lookup (drops out-of-order results)
  const radarPanel = document.getElementById('sc-new');   // the radar's tab panel on the Scanner page (null elsewhere)
  let radarStarted = false, radarSuspended = false;
  const radarShown = () => !radarSuspended && !document.hidden && !(radarPanel && radarPanel.hidden);
  // resolve a card object for an addr from either the live set OR the current lookup (ingest() rebuilds byAddr each
  // poll, so a fetched lookup lives only in state.lookup — the toggle/watch handlers must fall back to it)
  const pairFor = (addr) => {
    const hit = state.byAddr.get(addr); if (hit) return hit;
    const lk = state.lookup;
    return (lk && lk.p && lk.p.pair.address.toLowerCase() === String(addr).toLowerCase()) ? lk.p : null;
  };
  // tear a lookup down cleanly: never leave its address stuck in state.open (that would auto-expand the live row
  // later and make the poll think the list is "busy"), and invalidate any in-flight fetch.
  function clearLookup() {
    if (state.lookup && state.lookup.p) state.open.delete(state.lookup.p.pair.address);
    state.lookup = null; lookupSeq++;
  }
  function onSearch() {
    const addr = state.q.toLowerCase();
    if (LOOKUP_RE.test(addr)) {                       // a full contract address = "show me this token"
      if (state.mode === 'feed') setMode('list');     // surface it in the DEX list even from the Hot Feed
      newbar.hidden = true; state.staged = [];        // a lookup replaces the list — drop any staged "🆕 new pairs" bar
      clearNamed();                                   // an address is not a name: no "Tokens named …" block, and none arriving late
      resolveLookup(addr);
      render();
      return;
    }
    clearLookup();
    applyView(); render();
    announce(state.view.length + ' pairs shown');
    namedTokens(state.q);
  }
  /* ----- every token by that name on the chain, traded or not (owner, 2026-10-14: "search a token by it's name ... pull up
     all tokens with that name even if there is no volume, show the market cap, the volume, and the holder count") -----
     The list below holds the radar's new, live pairs only; this block above it asks /api/search/tokens (GeckoTerminal,
     Dexscreener and the site's own records) for every token whose name or symbol holds the words, and shows each one's
     market cap, 24-hour volume and holders. Holders still being read are filled in, in place, by one more ask. */
  let namedSeq = 0, namedTimer = null;
  function clearNamed() { namedSeq++; clearTimeout(namedTimer); const b = document.getElementById('np-named'); if (b) b.remove(); }
  function namedTokens(q) {
    clearTimeout(namedTimer);
    if (!window.TokenNames || !TokenNames.isNameQuery(q)) { clearNamed(); return; }   // too short, or an address (0x…, or 40 hex): the lookup's, above — BEEF or CAFE is a name
    q = TokenNames.normQ(q);
    const seq = ++namedSeq;
    namedTimer = setTimeout(async () => {
      let b = document.getElementById('np-named');
      if (!b && listEl && listEl.parentNode) { b = document.createElement('section'); b.id = 'np-named'; b.className = 'np-named'; b.setAttribute('aria-label', 'Tokens by name'); listEl.parentNode.insertBefore(b, listEl); }
      if (!b) return;
      b.innerHTML = '<h3 class="np-named-h">Tokens named “' + esc(q) + '” on Robinhood Chain</h3><p class="np-named-none">Searching…</p>';
      const j = await TokenNames.ask(q);
      if (seq !== namedSeq) return;
      b.innerHTML = TokenNames.blockHTML(j, q);
      const f = TokenNames.facts(j, q), n = f.items.length;
      announce(n ? (f.count.startsWith('first') ? 'The first ' + n : String(n)) + (n === 1 ? ' token named ' : ' tokens named ') + q + ' on the chain, above the list.' + (f.partialLine ? ' ' + f.partialLine : '') : f.empty);
      if (j.retryAfter) setTimeout(() => { if (seq === namedSeq) namedTokens(q); }, j.retryAfter * 1000);   // too many searches: once more, after the wait
      else if (j.pending) TokenNames.follow(q, () => seq === namedSeq, (k) => TokenNames.refill(b, k));   // holders, in place
    }, 400);
  }
  function resolveLookup(addr) {
    if (state.lookup && state.lookup.p && state.lookup.addr !== addr) state.open.delete(state.lookup.p.pair.address); // drop the previous lookup's open flag
    const live = state.all.find(p => p.token.address.toLowerCase() === addr || p.pair.address.toLowerCase() === addr);
    if (live) { lookupSeq++; state.lookup = { addr, status: 'done', p: live, fromLive: true }; announce('Loaded on-chain detail for ' + live.token.name + ' $' + live.token.symbol); return; } // already enriched → no fetch
    if (state.lookup && state.lookup.addr === addr && (state.lookup.status === 'loading' || state.lookup.status === 'done')) return; // in flight / shown
    const seq = ++lookupSeq;
    state.lookup = { addr, status: 'loading', p: null };
    announce('Looking up token ' + shortAddr(addr));
    if (window.SFX) SFX.play('scan');   // a whole address in the box: the chain read starts
    fetchLookup(addr, seq);
  }
  async function fetchLookup(addr, seq) {
    let lk;
    try {
      const r = await fetch('/api/pairs/lookup?token=' + encodeURIComponent(addr), { credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (seq !== lookupSeq || state.q.toLowerCase() !== addr) return; // superseded by a newer lookup, or query moved on
      if (r.ok && j.pair && !identified(j.pair)) lk = { addr, status: 'unnamed' };
      else if (r.ok && j.pair) lk = { addr, status: 'done', p: j.pair };
      else if (j && j.notFound) lk = { addr, status: 'notfound', msg: j.message || null };
      else lk = { addr, status: 'error', msg: (j && j.error) || null };
    } catch { if (seq !== lookupSeq || state.q.toLowerCase() !== addr) return; lk = { addr, status: 'error' }; }
    state.lookup = lk;
    if (lk.status === 'done') announce('Loaded on-chain detail for ' + lk.p.token.name + ' $' + lk.p.token.symbol);
    else if (lk.status === 'unnamed') announce('That token’s name and symbol do not resolve on-chain, so it is not shown here.');
    else if (lk.status === 'notfound') announce(lk.msg || ('No trading pair found for ' + shortAddr(addr)));
    else announce('Lookup failed — try again.');
    if (window.SFX) { if (lk.status === 'done') SFX.play('success'); else if (lk.status === 'unnamed') SFX.play('warn'); else SFX.play('error'); }   // the answer to the lookup the visitor started
    if (state.mode === 'list') render();
  }
  function renderLookup() {
    listEl.removeAttribute('aria-busy');
    const lk = state.lookup; if (!lk) { render(); return; }
    if (lk.status === 'loading') {
      listEl.innerHTML = '<li class="np-msg np-lookup-loading"><span class="np-live-dot" aria-hidden="true"></span> 🔎 Reading the chain for <code>' + esc(shortAddr(lk.addr)) + '</code>…</li>';
      statusEl.innerHTML = '<span class="np-live-dot" aria-hidden="true"></span> Looking up token on-chain…';
      return;
    }
    if (lk.status === 'unnamed') {
      listEl.innerHTML = '<li class="np-msg">🕵️ That address has a pool, but its <b>name and symbol don’t resolve on-chain</b> — there is nothing here we can honestly identify for you. <code>' + esc(shortAddr(lk.addr)) + '</code> <button class="btn btn-sm btn-ghost" id="np-clearq" type="button" data-tip="Empties the search box and shows the full list">Clear search</button></li>';
      statusEl.innerHTML = '';
      return;
    }
    if (lk.status === 'notfound') {
      listEl.innerHTML = '<li class="np-msg">🤷 ' + esc(lk.msg || 'No indexed trading pair or WETH/USDG pool found for this address.') + ' <code>' + esc(shortAddr(lk.addr)) + '</code> · double-check the address. <button class="btn btn-sm btn-ghost" id="np-clearq" type="button" data-tip="Empties the search box and shows the full list">Clear search</button></li>';
      statusEl.innerHTML = '';
      return;
    }
    if (lk.status === 'error') {
      listEl.innerHTML = '<li class="np-msg np-error">⚠️ Couldn’t look that up right now. <button class="btn btn-sm btn-ghost" id="np-lookup-retry" type="button" data-tip="Tries the on-chain lookup for this address again">Try again</button> · <button class="btn btn-sm btn-ghost" id="np-clearq" type="button" data-tip="Empties the search box and shows the full list">Clear</button></li>';
      statusEl.innerHTML = '';
      return;
    }
    // done — the token's row, and a button straight to its dashboard (the row opens it too, like every row here)
    const p = lk.p;
    const dash = window.TokenModal ? ' <button class="btn btn-sm btn-primary" id="np-lookup-open" type="button" data-tip="Opens this token’s full dashboard: the chart, the safety read, holders, contract and the Send Call buttons">📊 Open its dashboard</button>' : '';
    listEl.innerHTML = '<li class="np-lookup-note">🔎 On-chain lookup for a pasted address' + (lk.fromLive ? ' · also live in the radar' : '') + dash + ' <button class="np-lookup-clear" id="np-clearq" type="button" data-tip="Empties the search box and shows the full list">✕ Clear</button></li>' +
      '<li class="np-row' + (isBranded(p) ? ' np-branded' : '') + '" data-addr="' + esc(p.pair.address) + '" data-level="' + triageOf(p) + '" style="' + tokVars(p) + '"><details class="np-card"' + (window.TokenModal ? '' : ' open') + '>' + summaryHTML(p) + (window.TokenModal ? '' : bodyHTML(p)) + '</details></li>';
    if (!window.TokenModal) markViewed(p.token.address); // without the popup the lookup opens the full detail inline
    animateRings(listEl);
    commDecorate(listEl);
    statusEl.innerHTML = '<span class="np-live-dot" aria-hidden="true"></span> On-chain detail for this token · always DYOR';
  }

  /* ---------- in-place patch (poll) ---------- */
  function patchRow(li, p) {
    const tri = triageOf(p), T = verdictOf(p), health = healthOfP(p);
    li.dataset.level = tri;
    // a ring that became a real-world asset's 🏛️ (or the other way) is drawn again; a 🏛️ has no number or arc to patch
    const g0 = li.querySelector('.np-gauge'); if (g0 && g0.classList.contains('np-gauge--none') !== (health == null)) { g0.outerHTML = gaugeHTML(p, tri, health); animateRings(li); }
    const gauge = health == null ? null : li.querySelector('.np-gauge'); if (gauge) { gauge.className = 'np-gauge ' + T.cls; gauge.style.setProperty('--tri', ringColor(health)); }
    const gnum = health == null ? null : li.querySelector('.np-gauge-num'); if (gnum) gnum.textContent = health;
    const arc = health == null ? null : li.querySelector('.np-gauge-arc'); if (arc) { const prevFill = Number(arc.getAttribute('data-fill')); arc.setAttribute('data-fill', health); if (prevFill !== health) setArc(arc, health); else arc.style.strokeDashoffset = 100 - Math.max(0, Math.min(100, health)); } // only replay the fill when it actually changed (no idle-poll flicker)
    const vw = li.querySelector('.np-verdict'); if (vw) { vw.className = 'np-verdict ' + T.cls; if (T.why) vw.title = T.why; else vw.removeAttribute('title'); vw.innerHTML = '<span class="np-verdict-ico" aria-hidden="true">' + T.ico + '</span><span class="np-verdict-word">' + T.word + '</span>'; }
    const lv = li.querySelector('.np-liq-val'); if (lv) lv.textContent = npFmtUsd(p.market.liquidityUsd);
    const cs = li.querySelector('.np-chg-slot'); if (cs) cs.innerHTML = chgChipHTML(p.priceChange.h1);
    const strip = li.querySelector('.np-flagstrip'); if (strip) strip.outerHTML = flagstripHTML(p);
    const sr = li.querySelector('.np-sum .np-head > .sr-only');
    if (sr) sr.textContent = p.token.name + ', ' + p.token.symbol + ', ' + npFmtAge(p.pair.ageMinutes) + ' old. Verdict ' + spokenVerdict(T) + healthSaid(health) + spokenWhy(T) + ' Liquidity ' + npFmtUsd(p.market.liquidityUsd) + (p.priceChange.h1 != null ? ', ' + (p.priceChange.h1 >= 0 ? 'up ' : 'down ') + pctPlain(Math.abs(p.priceChange.h1)) + ' in the last hour' : '') + (window.TokenModal ? '. Opens the full dashboard.' : '. Expand for full detail.');
    const det = li.querySelector('details.np-card');
    if (det && det.open) {
      const body = li.querySelector('.np-body');
      const busy = body && ((body.contains(document.activeElement)) || (window.getSelection && getSelection().anchorNode && body.contains(getSelection().anchorNode)));
      /* The 15s poll rewrites an open card's body, which destroys the chart and its transaction tape
         inside it — they mount once and were never remounted, so an expanded card lost them silently a
         few seconds after it was opened. Rebuild, then mount again. */
      // the chart being replaced is torn down first (chart.js OnChainChart.destroy), as at the dashboard's pool switch — a rebuild every 15 s otherwise left one more ticking host behind each time
      if (body && !busy) { if (window.OnChainChart && OnChainChart.destroy) body.querySelectorAll('.onchain-chart').forEach((h) => OnChainChart.destroy(h)); body.outerHTML = bodyHTML(p); if (window.mountOnChainCharts) mountOnChainCharts(li); }
    }
  }
  function patchExisting() {
    listEl.querySelectorAll('li.np-row[data-addr]').forEach(li => { const p = state.byAddr.get(li.dataset.addr); if (p) patchRow(li, p); });
  }

  /* ---------- data ---------- */
  let npData = { building: true, error: null, stale: false, degraded: null };
  function ingest(all) {
    const pairs = all.filter(identified);      // an unidentifiable token never enters the radar's state at all
    const map = new Map(); pairs.forEach(p => map.set(p.pair.address, p));
    const prevAddrs = new Set(state.byAddr.keys());
    const newAddrs = pairs.filter(p => !prevAddrs.has(p.pair.address)).map(p => p.pair.address);
    state.all = pairs.slice(); state.byAddr = map;
    return newAddrs;
  }
  async function fetchPairs(manual) {
    try {
      const res = await fetch('/api/pairs/new' + (CHAIN && CHAIN !== 'robinhood' ? '?chain=' + encodeURIComponent(CHAIN) : ''), { credentials: 'same-origin' });
      const j = await res.json();
      npData.building = !!j.building; npData.error = j.error || null;
      if (Array.isArray(j.chains) && j.chains.length) {
        CHAINS = j.chains;
        if (!CHAINS.some(c => c.slug === CHAIN)) {   // a saved chain that is no longer offered
          CHAIN = j.chain || 'robinhood';
          try { localStorage.setItem('np:chain', CHAIN); } catch {}
        }
        renderChains();
      }
      if (chainNote) {
        if (j.note) { chainNote.textContent = j.note; chainNote.hidden = false; }
        else { chainNote.textContent = ''; chainNote.hidden = true; }
      }
      /* A degraded sweep republishes with a FRESH updatedAt — the scan really did just run — so the age test
         alone would call an outage "live". The server says so directly; take it. Without this the carried
         prices from the previous read would draw exactly like current ones. */
      npData.degraded = j.degraded || null;
      npData.stale = !!j.degraded || (j.updatedAt ? (Date.now() - j.updatedAt > 4 * 60 * 1000) : false);
      state.lastFetch = Date.now();
      if (!j.pairs || !j.pairs.length) { if (!state.all.length) { state.started = true; if (state.mode === 'feed') renderFeedState(); else render(); } else if (state.mode === 'feed') { updateFeedLive(); } else updateStatus(); return; }
      const firstLoad = !state.started;
      const newAddrs = ingest(j.pairs);
      state.started = true;
      if (state.mode === 'feed') {
        applyView();                                   // keep list state warm for a later switch
        if (firstLoad || !state.feedAddrs.length) buildFeed();
        else { patchFeed(); appendFreshSlides(newAddrs); }
        updateFeedLive();
        if (manual && window.sendToast) sendToast('Feed updated 📡');
        return;
      }
      if (state.lookup) { // an address lookup owns the list — keep state.all warm, don't rebuild under it
        applyView();
        if (state.lookup.fromLive) { const fresh = state.byAddr.get(state.lookup.p.pair.address); if (fresh) { state.lookup.p = fresh; const li = listEl.querySelector('li.np-row[data-addr]'); if (li) patchRow(li, fresh); } } // keep a live card fresh
        return;
      }
      if (firstLoad) { applyView(); render(); updateChips(); updateFcount(); return; }
      patchExisting();
      const freshNew = newAddrs.filter(a => { const p = state.byAddr.get(a); return p && passFilters(p) && (state.safety === 'safer' ? saferOk(p) : state.safety === 'risky' ? hideFromMain(p) : !hideFromMain(p)); });
      // don't tear down the list while the user is reading/focused/selecting inside it (or has a row open)
      const tm = document.getElementById('token-modal');
      const listBusy = state.open.size > 0 || !!(tm && !tm.hidden) || listEl.contains(document.activeElement) || (window.getSelection && getSelection().anchorNode && listEl.contains(getSelection().anchorNode));
      const prevOrder = state.view.map(p => p.pair.address).join(',');
      applyView();
      const orderChanged = state.view.map(p => p.pair.address).join(',') !== prevOrder;
      if (orderChanged && (window.scrollY > 4 || listBusy)) {
        // defer the disruptive reorder/insert: keep the in-place patched rows, offer a tap-to-refresh
        state.staged = newAddrs; newbar.hidden = false;
        newbar.textContent = freshNew.length ? ('🆕 ' + freshNew.length + ' new pair' + (freshNew.length === 1 ? '' : 's') + ' — tap to show') : '↕ List reordered — tap to refresh';
        announce(freshNew.length ? (freshNew.length + ' new pairs available') : 'List order changed — tap to refresh');
      } else if (orderChanged) {
        state.staged = []; newbar.hidden = true;
        render();
        if (newAddrs.length) flashNew(newAddrs);
      } else {
        state.staged = [];   // visible view unchanged — patchExisting already refreshed values in place; no rebuild
      }
      if (manual && window.sendToast) sendToast('Radar updated 📡');
      updateStatus();
    } catch (e) {
      if (manual && window.SFX) SFX.play('error');
      npData.error = 'fetch failed';
      if (!state.all.length) { state.started = true; render(); } else updateStatus();
    }
  }
  function showStaged() {
    newbar.hidden = true;
    const fresh = state.staged.slice();   // capture the real new addresses BEFORE clearing
    state.staged = [];
    applyView(); render();
    if (fresh.length) {
      flashNew(fresh);
      const first = fresh.map(a => listEl.querySelector('li[data-addr="' + cssEsc(a) + '"]')).find(Boolean);
      if (first) first.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' });
      else window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
    }
  }
  function flashNew(addrs) {
    if (reduced()) return;
    addrs.forEach(a => { const li = listEl.querySelector('li[data-addr="' + cssEsc(a) + '"]'); if (li) { li.classList.add('np-row--new'); setTimeout(() => li.classList.remove('np-row--new'), 2200); } });
  }
  const cssEsc = (s) => (window.CSS && CSS.escape) ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&');
  function announce(msg) { if (srEl) { srEl.textContent = ''; setTimeout(() => { srEl.textContent = msg; }, 30); } }

  /* ═══ STRATEGIES ═══════════════════════════════════════════════════════════════════════════════════
     Five complete settings configurations, not toggles. Clicking one REPLACES every field — no merging,
     because a leftover setting from a previous strategy silently narrowing the board is how somebody ends
     up believing the chain is empty.

     A strategy is a SEARCH SHAPE, never a grade and never a recommendation. None of them says a token is
     good; each says "these are the ones matching this shape". Every threshold reads a field the pair
     object actually carries — none of them filters on data the site cannot read — and each declares what
     it cannot protect you from, because that sentence is the honest half of a filter.

     They are deliberately different in intent rather than five degrees of the same caution: the first is
     the most exposed and says so, the last is the most conservative. */
  const STRATEGIES = [
    {
      id: 'first30', emoji: '🌱', name: 'First 30 Minutes',
      blurb: 'Brand-new pools with a pulse — the earliest window, and the most exposed one.',
      cannot: 'Almost nothing is knowable this early: no holder history, usually no verified contract, and the block-0 scan rarely finished. This is the riskiest shape on the board and most of what it surfaces will go to zero.',
      set: { maxAge: 30, minLiq: 1500, minBuysH1: 5, hide: { honeypotSuspect: true, dumping: true, sniperDump: true } },
    },
    {
      id: 'liqfirst', emoji: '💧', name: 'Liquidity First',
      blurb: 'Pools deep enough that one sell does not end the chart.',
      cannot: 'Deep liquidity can still be removed. It says nothing about who holds the supply, and nothing about whether the team keeps the keys.',
      set: { minLiq: 25000, minVol: 2000, volLiqMin: 0.15, hide: { honeypotSuspect: true, dumping: true, lowLiquidity: true, sniperDump: true } },
    },
    {
      id: 'crowd', emoji: '👥', name: 'Crowd Forming',
      blurb: 'Supply spread across real holders rather than sitting in one wallet.',
      cannot: 'Holder counts and concentration come from an automated scan of the chain, not from an audit. While that scan is unreachable they read as “not checked”, and this strategy requires them — so it will show nothing rather than guess.',
      set: { minHolders: 75, maxTopPct: 20, maxTop10Pct: 55, minLiq: 5000,
             requireData: { holders: true, concentration: true },
             hide: { honeypotSuspect: true, concentrated: true, lowHolders: true, sniperDump: true } },
    },
    {
      id: 'momentum', emoji: '🚀', name: 'Moving Right Now',
      blurb: 'Buying pressure and volume in the last hour, not yesterday.',
      cannot: 'Momentum is the easiest signal to manufacture — wash trading produces exactly this shape. It is a description of the last hour, never a forecast of the next one.',
      set: { minVolH1: 1000, minBuysH1: 15, flow: 'buys', flowWin: 'h1', price1h: 'up', minLiq: 3000,
             hide: { honeypotSuspect: true, dumping: true, sniperDump: true } },
    },
    {
      /* The one shape the other five never look for, and the one the "early cap vs later cap" question is
         actually about: a token still small enough that the cap on the card has somewhere to go, with a
         pool real enough that the number means something. Thresholds are measured against the live board,
         not picked — the median cap there is about $2.7k and the upper quartile about $156k, so a $250k
         ceiling keeps most of the genuinely small ones and drops the handful in the millions. */
      id: 'smallcap', emoji: '💎', name: 'Small Cap, Real Pool',
      blurb: 'Still small, but trading in a pool deep enough for the number to mean something.',
      cannot: 'A small cap is a small cap, not an opportunity — most of these are small because nobody wants them, and they can stay that way or go to zero. It also cannot tell a low cap from a token whose supply figure is simply wrong.',
      set: { mcapMax: 250000, minLiq: 3000, minVol: 500,
             hide: { honeypotSuspect: true, dumping: true, lowLiquidity: true, sniperDump: true } },
    },
    {
      /* A retrace, described as a shape rather than as an entry. Deliberately NOT called "buy the dip":
         the site does not tell anyone to buy, and in this data the first minutes of a rug look exactly
         like a pullback. The floor already excludes anything down 50%+ in the hour, so what is left is
         cooling rather than collapsing — but "left" is doing a lot of work in that sentence and the
         cannot line says so. */
      id: 'cooled', emoji: '📉', name: 'Cooled Off',
      blurb: 'Down over the last hour with the pool and the volume still there.',
      cannot: 'Nothing here distinguishes a pullback from the first minutes of an exit. A falling price is a falling price; that it has not fallen far enough to trip the dumping flag is not reassurance, and this shape will surface tokens on their way to zero.',
      set: { price1h: 'down', minLiq: 5000, minVol: 1000,
             hide: { honeypotSuspect: true, dumping: true, lowLiquidity: true, sniperDump: true, sellPressure: true } },
    },
    {
      id: 'strict', emoji: '🛡️', name: 'Strictest Checks',
      blurb: 'Only tokens where every check actually ran and every one came back clean.',
      cannot: 'It cannot check what an upstream will not answer. Nothing here is a promise that a token is safe — it is the narrowest thing the site can honestly say, and most new tokens still go to zero.',
      set: { minHealth: 100, verified: true, indexed: true, minLiq: 10000, minHolders: 50, maxTopPct: 25,
             requireSniperOk: true,
             requireData: { indexed: true, liquidity: true, holders: true, concentration: true, verified: true, snipers: true },
             hide: { honeypotSuspect: true, dumping: true, serialDeployer: true, lowLiquidity: true, concentrated: true,
                     unverified: true, lowHolders: true, sellPressure: true, deadVolume: true, sniperDump: true, sniperHeavy: true } },
    },
  ];
  const STRAT_BY_ID = {};
  STRATEGIES.forEach(s => { STRAT_BY_ID[s.id] = s; });

  // the complete filter set a strategy means — defaults everywhere it does not speak
  function strategyFilters(id) {
    const st = STRAT_BY_ID[id]; if (!st) return defaultFilters();
    const f = defaultFilters();
    for (const k in st.set) {
      const v = st.set[k];
      if (v && typeof v === 'object' && FIELDS[k] && FIELDS[k].kind === 'set') Object.assign(f[k], v);
      else f[k] = v;
    }
    return f;
  }
  // exactly this strategy, untouched? (used for the pressed state and for "strategy, edited")
  function strategyExact(id, f) {
    const want = strategyFilters(id), have = f || state.filters;
    for (const k of FIELD_KEYS) {
      if (FIELDS[k].kind === 'set') { for (const sk in FIELDS[k].def) if (want[k][sk] !== have[k][sk]) return false; }
      else if (want[k] !== have[k]) return false;
    }
    return true;
  }
  function currentStrategy() {
    for (const st of STRATEGIES) if (strategyExact(st.id)) return st.id;
    return null;
  }

  /* ---------- the original one-tap chips, kept: they are shortcuts, not strategies ---------- */
  const PRESETS = {
    safest:   { minHealth: 70, verified: true, minLiq: 10000, hide: { honeypotSuspect: true, concentrated: true } },
    verified: { verified: true },
    liq:      { minLiq: 10000 },
    community:{ minHolders: 100, maxTopPct: 20 },
    fresh:    { maxAge: 15 },
    trading:  { minVol: 1000, hide: { deadVolume: true } },
    nowhale:  { hide: { concentrated: true } },
    nohoney:  { hide: { honeypotSuspect: true } },
  };
  const DEF = defaultFilters();
  function presetActive(name) {
    const pr = PRESETS[name], f = state.filters;
    for (const k in pr) {
      if (k === 'hide') { for (const hk in pr.hide) if (!f.hide[hk]) return false; }
      else if (k === 'maxTopPct' || k === 'maxAge') { if (!(f[k] <= pr[k])) return false; }  // max-type
      else if (k === 'verified' || k === 'indexed') { if (f[k] !== pr[k]) return false; }
      else { if (!(f[k] >= pr[k])) return false; }   // min-type
    }
    return true;
  }
  function applyPreset(name) {
    const pr = PRESETS[name], f = state.filters, on = presetActive(name);
    for (const k in pr) {
      if (k === 'hide') { for (const hk in pr.hide) f.hide[hk] = !on; }
      else f[k] = on ? DEF[k] : pr[k];               // toggle off → default; on → preset value
    }
    syncControls(); persist(); applyView(); render(); updateChips(); updateFcount();
    announce(state.view.length + ' pairs shown');
  }
  function updateChips() {
    document.querySelectorAll('#np-presets .np-chip').forEach(c => c.setAttribute('aria-pressed', presetActive(c.dataset.preset) ? 'true' : 'false'));
  }

  /* ---------- active-filter count ---------- */
  /* the hand-written version of this drifted out of sync with the settings the moment one was added;
     it now counts whatever FIELDS says exists. Set-type fields count their individual members, because a
     reader who hid three flags has made three decisions, not one. */
  function updateFcount() {
    const el = document.getElementById('np-fcount'); if (!el) return;
    const n = activeFilterCount();
    el.textContent = n; el.hidden = n === 0;
  }

  /* ---------- sync all panel controls from state (after preset/reset/saved-view) ---------- */
  function syncControls() {
    const f = state.filters, $ = id => document.getElementById(id);
    const set = (id, v) => { const e = $(id); if (e) e.checked = v; };
    set('f-weth', f.quote.weth); set('f-usdg', f.quote.usdg); set('f-other', f.quote.other);
    set('f-verified', f.verified); set('f-indexed', f.indexed);
    const rng = (id, out, v, fmt) => { const e = $(id), o = $(out); if (e) e.value = v; if (o) o.textContent = fmt(v); };
    rng('f-maxage', 'f-maxage-out', f.maxAge, v => v >= 1440 ? 'All-time' : npFmtAge(v));
    rng('f-minliq', 'f-minliq-out', f.minLiq, v => v > 0 ? npFmtUsd(v) : '$0');
    rng('f-minvol', 'f-minvol-out', f.minVol, v => v > 0 ? npFmtUsd(v) : '$0');
    rng('f-minhealth', 'f-minhealth-out', f.minHealth, v => String(v));
    rng('f-minholders', 'f-minholders-out', f.minHolders, v => String(v));
    rng('f-maxtop', 'f-maxtop-out', f.maxTopPct, v => v >= 100 ? 'any' : v + '%');
    // the settings the model gained; each one has a real branch in passFilters, so none of these is decorative
    rng('f-minage', 'f-minage-out', f.minAge, v => v > 0 ? npFmtAge(v) + '+' : 'any');
    rng('f-mcapmin', 'f-mcapmin-out', f.mcapMin, v => v > 0 ? npFmtUsd(v) : '$0');
    rng('f-mcapmax', 'f-mcapmax-out', f.mcapMax, v => v >= MCAP_MAX ? 'any' : npFmtUsd(v));
    rng('f-maxtop10', 'f-maxtop10-out', f.maxTop10Pct, v => v >= 100 ? 'any' : v + '%');
    rng('f-maxsniped', 'f-maxsniped-out', f.maxSnipedPct, v => v >= 100 ? 'any' : v + '%');
    rng('f-minvolh1', 'f-minvolh1-out', f.minVolH1, v => v > 0 ? npFmtUsd(v) : '$0');
    rng('f-minbuysh1', 'f-minbuysh1-out', f.minBuysH1, v => v > 0 ? String(v) : 'any');
    rng('f-volliq', 'f-volliq-out', f.volLiqMin, v => v > 0 ? '≥ ' + v.toFixed(1) + '×' : 'any');
    set('f-sniperok', f.requireSniperOk);
    if ($('f-price1h')) $('f-price1h').value = f.price1h;
    if ($('f-flow')) $('f-flow').value = f.flow;
    if ($('f-flowwin')) $('f-flowwin').value = f.flowWin;
    document.querySelectorAll('#np-filters input[data-hide]').forEach(cb => { cb.checked = !!f.hide[cb.dataset.hide]; });
    document.querySelectorAll('#np-filters input[data-req]').forEach(cb => { cb.checked = !!f.requireData[cb.dataset.req]; });
    syncStrategyButtons();
  }

  /* ═══ APPLYING A STRATEGY, VISIBLY ═══════════════════════════════════════════════════════════════════
     The request was explicit: pressing a strategy must SHOW the settings moving, so the reader can see
     what it did and carry on adjusting from there. So the state is written first and syncControls() runs
     immediately — the filters are correct before a single pixel moves — and the animation is pure
     decoration layered on top. A tween is never the source of a value, never dispatches an input event,
     and an interrupted one leaves a complete, correct filter set behind.

     Under reduced motion nothing tweens; the controls that changed keep a static mark instead, because
     the information ("these are the ones it touched") is the point and the movement is only how it is
     usually delivered. */
  const CHANGED_MS = 2600;
  function markChanged(before, after) {
    const panel = document.getElementById('np-filters'); if (!panel) return;
    panel.querySelectorAll('.np-f-moved').forEach(e => e.classList.remove('np-f-moved'));
    const moved = [];
    for (const k of FIELD_KEYS) {
      const F = FIELDS[k];
      const same = F.kind === 'set'
        ? Object.keys(F.def).every(sk => before[k][sk] === after[k][sk])
        : before[k] === after[k];
      if (!same) moved.push(k);
    }
    // map a changed field back to the control(s) that show it
    const byField = {
      minAge: ['f-minage'], maxAge: ['f-maxage'], minLiq: ['f-minliq'], minVol: ['f-minvol'],
      minHealth: ['f-minhealth'], minHolders: ['f-minholders'], maxTopPct: ['f-maxtop'],
      maxTop10Pct: ['f-maxtop10'], mcapMin: ['f-mcapmin'], mcapMax: ['f-mcapmax'],
      minVolH1: ['f-minvolh1'], minBuysH1: ['f-minbuysh1'], volLiqMin: ['f-volliq'],
      maxSnipedPct: ['f-maxsniped'], requireSniperOk: ['f-sniperok'], verified: ['f-verified'],
      indexed: ['f-indexed'], price1h: ['f-price1h'], flow: ['f-flow'], flowWin: ['f-flowwin'],
    };
    let n = 0;
    for (const k of moved) {
      const ids = byField[k];
      if (ids) { for (const id of ids) { const e = document.getElementById(id); if (e && e.closest('label')) { e.closest('label').classList.add('np-f-moved'); n++; } } continue; }
      if (k === 'hide') { panel.querySelectorAll('input[data-hide]').forEach(cb => { if (before.hide[cb.dataset.hide] !== after.hide[cb.dataset.hide]) { cb.closest('label').classList.add('np-f-moved'); n++; } }); }
      if (k === 'requireData') { panel.querySelectorAll('input[data-req]').forEach(cb => { if (before.requireData[cb.dataset.req] !== after.requireData[cb.dataset.req]) { cb.closest('label').classList.add('np-f-moved'); n++; } }); }
      if (k === 'quote') { ['f-weth', 'f-usdg', 'f-other'].forEach(id => { const e = document.getElementById(id); if (e) { e.closest('label').classList.add('np-f-moved'); n++; } }); }
    }
    if (!reduced()) setTimeout(() => panel.querySelectorAll('.np-f-moved').forEach(e => e.classList.remove('np-f-moved')), CHANGED_MS);
    return n;
  }
  function applyStrategy(id) {
    const st = STRAT_BY_ID[id]; if (!st) return;
    const before = JSON.parse(JSON.stringify(state.filters));
    const already = strategyExact(id);
    // pressing the active strategy again clears it, so the button is a real two-state control
    state.filters = already ? defaultFilters() : strategyFilters(id);
    syncControls();                       // values are correct BEFORE anything animates
    const moved = markChanged(before, state.filters);
    const panel = document.getElementById('np-filters');
    // one opener, so the backdrop and the focus move with it instead of only the panel
    if (panel && panel.hidden && !already && window.npSetFiltersOpen) window.npSetFiltersOpen(true, false);
    updateFcount(); persist(); applyView(); render();
    const note = document.getElementById('np-strat-note');
    if (note) {
      note.hidden = already;
      if (!already) note.innerHTML = '<b>' + esc(st.emoji + ' ' + st.name) + '</b> — ' + esc(st.blurb) +
        ' <span class="np-strat-cannot">What it can’t tell you: ' + esc(st.cannot) + '</span>';
    }
    announce(already
      ? 'Strategy cleared. Showing everything again.'
      : st.name + ' applied. ' + moved + ' setting' + (moved === 1 ? '' : 's') + ' changed. ' + document.querySelectorAll('#np-list li').length + ' tokens match.');
  }
  function syncStrategyButtons() {
    const cur = currentStrategy();
    document.querySelectorAll('#np-strategies .np-strat').forEach(b => {
      const on = b.dataset.strat === cur;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    /* "strategy, edited": the reader started from one and has since changed something. Saying so is the
       difference between a panel that looks broken and one that is telling you where you are. */
    const note = document.getElementById('np-strat-note');
    if (note && !note.hidden && !cur) {
      const edited = note.querySelector('.np-strat-edited');
      if (!edited) note.insertAdjacentHTML('beforeend', '<span class="np-strat-edited">· edited from here</span>');
    }
  }

  /* ---------- saved views ---------- */
  function renderSaved() {
    const wrap = document.getElementById('np-saved'); if (!wrap) return;
    wrap.innerHTML = state.saved.map((v, i) => '<div class="np-savedview"><button class="np-sv-apply" type="button" data-tip="Applies the filters and sort order saved under this name" data-sv="' + i + '">📁 ' + esc(v.name) + '</button><button class="np-sv-del" type="button" data-tip="Deletes this saved view for good — no undo" data-svdel="' + i + '" aria-label="Delete view ' + esc(v.name) + '">✕</button></div>').join('');
  }
  /* Save lives in BOTH the sticky header and the footer, so the name box has to open wherever it was
     pressed — a header press that dropped the input eight fieldsets below is the same reach problem the
     header button exists to solve. `host` is the element to open in; only ever one form at a time. */
  function saveCurrentView(host) {
    // inline name input (prompt() is avoided project-wide — blocked in some embedded browsers)
    const where = (host && host.nodeType === 1) ? host : document.querySelector('.np-filters-foot');
    if (!where) return;
    document.querySelectorAll('#np-filters .np-saveform').forEach(f => { if (f.parentElement !== where) f.remove(); });
    let form = where.querySelector('.np-saveform');
    if (form) { const i = form.querySelector('input'); if (i) i.focus(); return; }
    form = document.createElement('div'); form.className = 'np-saveform';
    form.innerHTML = '<input type="text" class="np-saveinput addr-input" maxlength="24" placeholder="Name this view…" aria-label="Name this view">' +
      '<button class="btn btn-sm btn-primary" type="button" data-tip="Stores the current filters and sort under the name typed" data-savego>Save</button>' +
      '<button class="btn btn-sm btn-ghost" type="button" data-tip="Closes the name box without saving a view" data-savecancel aria-label="Cancel">✕</button>';
    where.appendChild(form);
    const inp = form.querySelector('input'); inp.focus();
    const done = (ok) => {
      if (ok) {
        const name = (inp.value || '').trim();
        if (name) {
          state.saved.unshift({ name: name.slice(0, 24), sort: state.sort, filters: JSON.parse(JSON.stringify(state.filters)) });
          state.saved = state.saved.slice(0, 6); persist(); renderSaved();
          if (window.SFX) SFX.play('success');
          if (window.sendToast) sendToast('View saved 📁');
        }
      }
      form.remove();
    };
    form.querySelector('[data-savego]').addEventListener('click', () => done(true));
    form.querySelector('[data-savecancel]').addEventListener('click', () => done(false));
    /* stopPropagation matters: the panel closes on a document-level Escape, so without it one press to
       back out of the name box would also shut the whole settings panel. Innermost thing wins. */
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); done(true); }
      else if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); e.stopPropagation(); done(false); }
    });
  }
  function applySaved(i) {
    const v = state.saved[i]; if (!v) return;
    if (v.sort) state.sort = v.sort;
    state.filters = Object.assign(defaultFilters(), JSON.parse(JSON.stringify(v.filters)));
    const sortSel = document.getElementById('np-sort'); if (sortSel) sortSel.value = state.sort;
    syncControls(); persist(); applyView(); render(); updateChips(); updateFcount(); announce(state.view.length + ' pairs shown');
  }
  function deleteSaved(i) { state.saved.splice(i, 1); persist(); renderSaved(); }

  /* ---------- wiring ---------- */
  let qTimer = null;
  function commit() { persist(); applyView(); render(); updateChips(); updateFcount(); announce(state.view.length + ' pairs shown'); }
  function wire() {
    const $ = id => document.getElementById(id);
    // safety segmented — scoped to .np-safety: the Best Runners time-window buttons share the .np-seg class, and an
    // unscoped selector let a click on "1W" wipe the Safer/All/Risky state (arrow keys are handled globally in app.js)
    document.querySelectorAll('.np-safety .np-seg').forEach(seg => seg.addEventListener('click', () => {
      document.querySelectorAll('.np-safety .np-seg').forEach(s => { s.classList.remove('is-on'); s.setAttribute('aria-checked', 'false'); });
      seg.classList.add('is-on'); seg.setAttribute('aria-checked', 'true');
      state.safety = seg.dataset.safety || 'safer'; applyView(); render(); announce(state.view.length + ' pairs shown');
    }));
    // sort
    const sortSel = $('np-sort'); sortSel.value = state.sort;
    sortSel.addEventListener('change', () => { state.sort = sortSel.value; persist(); applyView(); render(); });
    // density
    document.querySelectorAll('.np-den').forEach(d => d.addEventListener('click', () => {
      document.querySelectorAll('.np-den').forEach(x => { x.classList.remove('is-on'); x.setAttribute('aria-pressed', 'false'); });
      d.classList.add('is-on'); d.setAttribute('aria-pressed', 'true');
      state.density = d.dataset.density; applyDensity(); persist();
    }));
    if (state.density === 'compact') { const c = document.querySelector('.np-den[data-density="compact"]'); if (c) c.click(); }
    // search (with an always-available ✕ clear button that shows the moment there's text)
    const q = $('np-q'), qClear = $('np-q-clear');
    const syncClearBtn = () => { if (qClear) qClear.hidden = !q.value; };
    q.addEventListener('input', () => { syncClearBtn(); clearTimeout(qTimer); qTimer = setTimeout(() => { state.q = q.value.trim(); onSearch(); }, 120); });
    if (qClear) qClear.addEventListener('click', () => { clearTimeout(qTimer); q.value = ''; state.q = ''; clearNamed(); syncClearBtn(); clearLookup(); applyView(); render(); announce(state.view.length + ' pairs shown'); q.focus(); });
    q.addEventListener('keydown', e => { if (e.key === 'Escape' && q.value) { e.preventDefault(); qClear && qClear.click(); } }); // Esc also clears
    syncClearBtn();
    // filters panel toggle
    /* ═══ THE SETTINGS POP-DOWN ═════════════════════════════════════════════════════════════════════
       Four ways out, because a panel this tall is easy to get stuck behind: the ✕, Escape, a tap outside,
       and the Filters button again. Escape and the ✕ both hand focus back to the trigger rather than
       dropping it on <body>, which is where a keyboard user ends up whenever a dialog closes carelessly. */
    const more = $('np-more'), filters = $('np-filters'), backdrop = $('np-sheet-backdrop');
    function setFiltersOpen(open, refocus) {
      filters.hidden = !open;
      if (backdrop) backdrop.hidden = !open;
      more.setAttribute('aria-expanded', String(open));
      if (open) {
        // land inside the panel, on its own heading, so a screen reader is told what just opened
        const h = $('np-fhead-title');
        if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
      } else if (refocus) { try { more.focus(); } catch {} }
      if (!open && refocus && window.SFX) SFX.play('close');   // the ✕, a tap outside, Esc or the Filters button again
    }
    window.npSetFiltersOpen = setFiltersOpen;   // applyStrategy opens it after writing the settings
    more.addEventListener('click', () => setFiltersOpen(filters.hidden, true));
    const fclose = $('np-fclose');
    if (fclose) fclose.addEventListener('click', () => setFiltersOpen(false, true));
    if (backdrop) backdrop.addEventListener('click', () => setFiltersOpen(false, true));
    document.addEventListener('keydown', (e) => {
      if (filters.hidden || (e.key !== 'Escape' && e.key !== 'Esc')) return;
      if (e.defaultPrevented || (e.target && e.target.id === 'np-q')) return;   // #np-q owns its own Esc (it clears itself); never yank focus off it
      setFiltersOpen(false, true);
    });
    // quote + code checkboxes (independent multi-select)
    const chk = (id, apply) => { const e = $(id); if (!e) return; e.addEventListener('change', () => { apply(e.checked); commit(); }); };
    chk('f-weth', v => state.filters.quote.weth = v);
    chk('f-usdg', v => state.filters.quote.usdg = v);
    chk('f-other', v => state.filters.quote.other = v);
    chk('f-verified', v => state.filters.verified = v);
    chk('f-indexed', v => state.filters.indexed = v);
    // ranges
    const range = (id, out, key, fmt) => {
      const e = $(id), o = $(out); if (!e) return;
      e.addEventListener('input', () => { state.filters[key] = Number(e.value); if (o) o.textContent = fmt(Number(e.value)); commit(); });
    };
    range('f-maxage', 'f-maxage-out', 'maxAge', v => v >= 1440 ? 'All-time' : npFmtAge(v));
    range('f-minliq', 'f-minliq-out', 'minLiq', v => v > 0 ? npFmtUsd(v) : '$0');
    range('f-minvol', 'f-minvol-out', 'minVol', v => v > 0 ? npFmtUsd(v) : '$0');
    range('f-minhealth', 'f-minhealth-out', 'minHealth', v => String(v));
    range('f-minholders', 'f-minholders-out', 'minHolders', v => String(v));
    range('f-maxtop', 'f-maxtop-out', 'maxTopPct', v => v >= 100 ? 'any' : v + '%');
    range('f-minage', 'f-minage-out', 'minAge', v => v > 0 ? npFmtAge(v) + '+' : 'any');
    range('f-mcapmin', 'f-mcapmin-out', 'mcapMin', v => v > 0 ? npFmtUsd(v) : '$0');
    range('f-mcapmax', 'f-mcapmax-out', 'mcapMax', v => v >= MCAP_MAX ? 'any' : npFmtUsd(v));
    range('f-maxtop10', 'f-maxtop10-out', 'maxTop10Pct', v => v >= 100 ? 'any' : v + '%');
    range('f-maxsniped', 'f-maxsniped-out', 'maxSnipedPct', v => v >= 100 ? 'any' : v + '%');
    range('f-minvolh1', 'f-minvolh1-out', 'minVolH1', v => v > 0 ? npFmtUsd(v) : '$0');
    range('f-minbuysh1', 'f-minbuysh1-out', 'minBuysH1', v => v > 0 ? String(v) : 'any');
    range('f-volliq', 'f-volliq-out', 'volLiqMin', v => v > 0 ? '≥ ' + v.toFixed(1) + '×' : 'any');
    chk('f-sniperok', v => state.filters.requireSniperOk = v);
    // selects
    if ($('f-price1h')) $('f-price1h').addEventListener('change', () => { state.filters.price1h = $('f-price1h').value; commit(); });
    if ($('f-flow')) $('f-flow').addEventListener('change', () => { state.filters.flow = $('f-flow').value; commit(); });
    if ($('f-flowwin')) $('f-flowwin').addEventListener('change', () => { state.filters.flowWin = $('f-flowwin').value; commit(); });
    // hide-risk toggles
    document.querySelectorAll('#np-filters input[data-hide]').forEach(cb => cb.addEventListener('change', () => { state.filters.hide[cb.dataset.hide] = cb.checked; commit(); }));
    // "must actually have been checked" toggles
    document.querySelectorAll('#np-filters input[data-req]').forEach(cb => cb.addEventListener('change', () => { state.filters.requireData[cb.dataset.req] = cb.checked; commit(); }));
    // strategies — a complete search shape each, applied visibly
    document.querySelectorAll('#np-strategies .np-strat').forEach(b => b.addEventListener('click', () => applyStrategy(b.dataset.strat)));
    // preset chips
    document.querySelectorAll('#np-presets .np-chip').forEach(c => c.addEventListener('click', () => applyPreset(c.dataset.preset)));
    // saved views
    if ($('np-savenow')) $('np-savenow').addEventListener('click', () => saveCurrentView(document.querySelector('.np-filters-foot')));
    if ($('np-savenow-top')) $('np-savenow-top').addEventListener('click', () => saveCurrentView(document.querySelector('.np-fhead')));
    const savedWrap = $('np-saved');
    if (savedWrap) savedWrap.addEventListener('click', e => {
      const del = e.target.closest('[data-svdel]'); if (del) { e.stopPropagation(); deleteSaved(Number(del.dataset.svdel)); if (window.SFX) SFX.play('remove'); return; }
      const sv = e.target.closest('[data-sv]'); if (sv) applySaved(Number(sv.dataset.sv));
      if (sv && window.SFX) SFX.play('select');   // one of your saved views, picked
    });
    // reset
    if ($('np-reset')) $('np-reset').addEventListener('click', () => resetFilters());
    if ($('np-reset-top')) $('np-reset-top').addEventListener('click', () => resetFilters());
    // refresh
    $('np-refresh').addEventListener('click', () => { if (window.SFX) SFX.play('scan'); const btn = $('np-refresh'); if (!reduced()) btn.classList.add('spin'); fetchPairs(true).then(() => setTimeout(() => btn.classList.remove('spin'), 500)); });
    // staged new-pairs bar
    newbar.addEventListener('click', showStaged);
    // track open <details> (row cards AND inner detail groups) for persistence
    listEl.addEventListener('toggle', e => {
      const det = e.target; if (!det || det.tagName !== 'DETAILS') return;
      if (det.classList.contains('np-card')) {
        const li = det.closest('li[data-addr]'); if (!li) return;
        const addr = li.dataset.addr;
        if (det.open) { state.open.add(addr); const p = pairFor(addr); if (p) markViewed(p.token.address); if (p && !li.querySelector('.np-body')) { det.insertAdjacentHTML('beforeend', bodyHTML(p)); if (window.mountOnChainCharts) mountOnChainCharts(); animateRings(li); } }
        else state.open.delete(addr);
      } else if (det.classList.contains('np-detail-group') && det.dataset.group) {
        state.sections[det.dataset.group] = det.open; persist();
      }
    }, true);
    // delegated buttons inside the list (empty/error states)
    listEl.addEventListener('click', e => {
      const rc = e.target.closest('.np-row-call');
      if (rc) { e.preventDefault(); e.stopPropagation(); armCall(rc); return; }   // arm, then send on the second press
      if (callArmed) disarmCall();                                                // any other click in the list stands it down
      const w = e.target.closest('.np-watch');
      if (w) { e.preventDefault(); e.stopPropagation(); const p = pairFor(w.dataset.wpair); if (p && window.Watchlist) Watchlist.toggle(p); return; }
      const cl = e.target.closest('.np-call');
      if (cl) { e.preventDefault(); e.stopPropagation(); makeSendCall(cl); return; }
      // a row opens its token's dashboard in the popup; the row's own controls (copy, pin, the community tag) keep their jobs
      const sum = e.target.closest('summary.np-sum');
      if (sum && !e.target.closest('button, a, input')) {
        const li = sum.closest('li[data-addr]');
        if (li && openDash(pairFor(li.dataset.addr))) { e.preventDefault(); return; }
      }
      const t = e.target.closest('button'); if (!t) return;
      if (t.id === 'np-lookup-open') { if (state.lookup && state.lookup.p) openDash(state.lookup.p); return; }
      if (t.id === 'np-retry') { if (window.SFX) SFX.play('scan'); fetchPairs(true); }
      else if (t.id === 'np-clearq') { $('np-q').value = ''; state.q = ''; clearNamed(); const cb = $('np-q-clear'); if (cb) cb.hidden = true; clearLookup(); applyView(); render(); announce(state.view.length + ' pairs shown'); }
      else if (t.id === 'np-lookup-retry') { const addr = state.q.toLowerCase(); if (LOOKUP_RE.test(addr)) { if (window.SFX) SFX.play('scan'); const seq = ++lookupSeq; state.lookup = { addr, status: 'loading', p: null }; render(); fetchLookup(addr, seq); } }
      else if (t.id === 'np-showrisky') selectSafety('risky');
      else if (t.id === 'np-showall') selectSafety('all');
      else if (t.id === 'np-reset2') resetFilters();
    });
    statusEl.addEventListener('click', e => { const t = e.target.closest('button'); if (!t) return; if (t.id === 'np-showhidden') selectSafety('all'); else if (t.id === 'np-showhigh') selectSafety('risky'); });
    // freshness ticker + live poll (visible tab only)
    // the radar is one tab of the Scanner page: nothing polls while that tab is hidden or the radar is suspended
    setInterval(() => { if (!state.lastFetch || !radarShown()) return; if (state.mode === 'feed') updateFeedLive(); else updateStatus(); }, 1000); // live "updated Ns ago"
    setInterval(() => { if (radarShown()) fetchPairs(false); }, 15000);                   // continuous live refresh (the server rebuilds this feed every 30s — polling faster only re-downloads identical bytes)
    document.addEventListener('visibilitychange', () => { if (radarShown() && Date.now() - state.lastFetch > 60000) fetchPairs(false); });
    // 🎬 Hot Feed wiring
    document.querySelectorAll('.np-vs-btn').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
    document.querySelectorAll('.np-runwin [data-win]').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('.np-runwin [data-win]').forEach(x => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-checked', String(on)); x.tabIndex = on ? 0 : -1; });
      state.runWin = b.dataset.win; persist(); loadRunners();
    }));
    // arrow-key navigation + single tab stop for the composite widgets (radiogroup / tablist promise this model)
    // ←/→/↑/↓/Home/End on the time-window radiogroup + view tablist are handled by the shared delegated handler in app.js (local handlers double-fired)
    liveRunners();   // Best Runners now rides the shared LiveX clock (12s, in place) instead of a 60s re-render
    feedEl.addEventListener('click', e => {
      const w = e.target.closest('.np-watch');
      if (w) { e.preventDefault(); e.stopPropagation(); const p = state.byAddr.get(w.dataset.wpair); if (p && window.Watchlist) Watchlist.toggle(p); return; }
      const cl = e.target.closest('.np-call');
      if (cl) { e.preventDefault(); e.stopPropagation(); makeSendCall(cl); return; }
      const react = e.target.closest('.np-feed-react');
      if (react) {
        const c = react.querySelector('.np-rail-count');
        const n = Math.min(9, rocketCount(react.dataset.addr) + 1);   // capped: this is a fidget, not a score
        c.textContent = 'you \u00d7' + n;                              // never a bare integer — see rocketCount
        try { localStorage.setItem('np:rocket:' + react.dataset.addr, String(n)); } catch {}
        if (!reduced()) { react.classList.remove('pop'); void react.offsetWidth; react.classList.add('pop'); }
        if (window.SFX) SFX.play('zip');   // 🚀 hyped: a small rocket (a fidget, so a short sound, not the launch)
        if (window.sendToast) sendToast('Hyped \ud83d\ude80 — a private tap only you see. Still DYOR, not advice.'); return;
      }
      // ℹ️ and "Full dashboard" open the token's dashboard in the popup (the inline detail only where there is no popup)
      const exp = e.target.closest('.np-slide-expand, .np-slide-more');
      if (exp) {
        const slide = exp.closest('.np-slide');
        if (openDash(slide && state.byAddr.get(slide.dataset.addr))) { e.preventDefault(); return; }
        if (exp.classList.contains('np-slide-expand')) { const d = slide.querySelector('.np-slide-details'); if (d) d.open = !d.open; }
      }
    });
    feedEl.addEventListener('toggle', e => {   // lazy full detail on first open
      const d = e.target; if (!(d.classList && d.classList.contains('np-slide-details')) || !d.open) return;
      if (d.querySelector('.np-body')) return;
      const slide = d.closest('.np-slide'); const p = slide && state.byAddr.get(slide.dataset.addr);
      if (p) { markViewed(p.token.address); d.insertAdjacentHTML('beforeend', bodyHTML(p)); if (window.mountOnChainCharts) mountOnChainCharts(); animateRings(d); }
    }, true);
    freshBtn.addEventListener('click', () => { const first = feedTrack.querySelector('.np-slide--new'); if (first) scrollFeedTo(first, true); });
    document.getElementById('np-feed-up').addEventListener('click', () => flip(-1));
    document.getElementById('np-feed-down').addEventListener('click', () => flip(1));
    document.addEventListener('keydown', feedKeydown);
    // initial control sync
    syncControls(); renderSaved(); updateChips(); updateFcount();
  }
  function selectSafety(val) { const seg = document.querySelector('.np-seg[data-safety="' + val + '"]'); if (seg) seg.click(); }
  function resetFilters() {
    state.filters = defaultFilters(); state.q = ''; clearNamed();
    const q = document.getElementById('np-q'); if (q) q.value = '';
    syncControls(); persist(); updateChips(); updateFcount();
    selectSafety('safer');   // triggers applyView + render
    /* Said out loud because Reset is reachable from the sticky header now, where the controls it cleared
       are scrolled off-screen — without this the button looks like it did nothing. */
    if (window.sendToast) sendToast('Filters reset ↺');
    announce('Filters reset. ' + state.view.length + ' pairs shown');
  }

  /* ============================ 🎬 HOT FEED (TikTok-style) ============================ */
  const healthOf = (p) => (rwaCountedOf(p) ? null : Math.round((p.risk && p.risk.health) || 0));   // a real-world asset counted on evidence: null, never 0
  // The ONE feed filter: a perfect score AND the 'ok' triage — i.e. exactly the pairs that carry the
  // 🚀 "Looks Good, Send It" verdict. Same test as verdictOf(), kept in one place so the two can never drift.
  /* The Hot Feed used to run its own private test and ignore every setting the reader had chosen: you
     could set twenty filters, watch the DEX List narrow, switch to the feed and be shown a completely
     different set of tokens with no indication why. It is the SAME predicate as the tag now — if it earns
     "Looks Good, Send It" for you, it is in your feed, and if it does not, it is not. */
  /* The feed is the tagged tokens, narrowed by the reader's own settings when they have any. The tag is
     the site's score and nothing else now, so the two are no longer the same predicate — but the feed
     can never show something the tag would not, which is the half of that invariant that mattered. */
  const feedQualifies = (p) => earnsSendIt(p) && (!readerBarLive() || meetsYourBar(p));

  /* ---------- chains ----------
     Robinhood Chain is the home chain and the only one with a block explorer behind it, so it is
     the only one where holder counts, contract verification and deployer history exist. Other
     chains are market-data only; the risk model records the missing signals as unreadable, which
     is why a foreign-chain token can score 100 on what we CAN see and still never wear the top
     verdict. The note under the chain bar says this in the open. */
  let CHAIN = (function () { try { return localStorage.getItem('np:chain') || 'robinhood'; } catch { return 'robinhood'; } })();
  let CHAINS = [{ slug: 'robinhood', name: 'Robinhood Chain', emoji: '🏹', deep: true }];
  const chainBar = document.getElementById('np-chainbar');
  const chainNote = document.getElementById('np-chain-note');

  function renderChains() {
    if (!chainBar) return;
    // one chain on offer → no chooser at all, and no note about chains that are not there
    if (CHAINS.length < 2) { chainBar.hidden = true; chainBar.innerHTML = ''; if (chainNote) { chainNote.hidden = true; chainNote.textContent = ''; } return; }
    chainBar.hidden = false;
    chainBar.innerHTML = CHAINS.map(c =>
      // the "lite" caveat rides in the button's own data-tip (focus / press-and-hold reach it) and in sr-only copy —
      // a title= on the <i> alone only ever reached a mouse
      '<button class="np-chain-btn' + (c.slug === CHAIN ? ' is-on' : '') + '" type="button" role="tab" data-tip="Switches the scanner to this chain and reloads the list' + (c.deep ? '' : ' — market data only on this chain') + '"' +
      ' aria-selected="' + (c.slug === CHAIN ? 'true' : 'false') + '" tabindex="' + (c.slug === CHAIN ? '0' : '-1') + '"' +
      ' data-chain="' + esc(c.slug) + '"><span aria-hidden="true">' + esc(c.emoji || '') + '</span> ' + esc(c.name) +
      (c.deep ? '' : '<i class="np-chain-lite">lite<span class="sr-only"> — market data only on this chain</span></i>') + '</button>'
    ).join('');
  }
  if (chainBar) chainBar.addEventListener('click', (e) => {
    const b = e.target.closest('.np-chain-btn');
    if (!b || b.dataset.chain === CHAIN) return;
    CHAIN = b.dataset.chain;
    try { localStorage.setItem('np:chain', CHAIN); } catch {}
    state.all = []; state.byAddr = new Map(); state.started = false; state.feedAddrs = [];
    renderChains();
    if (window.announce) announce('Switched to ' + (CHAINS.find(c => c.slug === CHAIN) || {}).name + '. Loading.');
    fetchPairs(true);
  });
  const feedMove = (lbl, v) => v == null ? '' : '<span class="price-chip ' + (v >= 0 ? 'up' : 'down') + '">' + lbl + ' ' + (v >= 0 ? '▲' : '▼') + pctPlain(Math.abs(v)) + '</span>';
  /* The 🚀 tally is stored in THIS browser's localStorage and goes nowhere near the server — nobody else can
     ever see it. Rendered as a bare green integer beside the server-backed watchlist star it read as a social
     count, which is a number the site was inventing about other people's interest. It now renders as "you ×N"
     and shows nothing at all at zero, so it can never be mistaken for a crowd. */
  function rocketCount(addr) { try { return Number(localStorage.getItem('np:rocket:' + addr)) || 0; } catch { return 0; } }
  function rocketLabel(addr) { const n = rocketCount(addr); return n ? 'you \u00d7' + n : ''; }
  function srLine(p) {
    const T = verdictOf(p), health = healthOf(p);
    return esc(p.token.name) + ' ' + esc(p.token.symbol) + '. Verdict ' + spokenVerdict(T) + healthSaid(health) + esc(spokenWhy(T)) + ' Liquidity ' + npFmtUsd(p.market.liquidityUsd) + (p.priceChange.h1 != null ? ', ' + (p.priceChange.h1 >= 0 ? 'up ' : 'down ') + pctPlain(Math.abs(p.priceChange.h1)) + ' in the last hour' : '') + '.';
  }
  function seatRing(el) { el.querySelectorAll('.np-gauge-arc[data-fill]').forEach(a => { a.style.strokeDashoffset = 100 - Math.max(0, Math.min(100, Number(a.getAttribute('data-fill')) || 0)); }); }

  function introSlideHTML() {
    return '<article class="np-slide np-slide--intro" aria-roledescription="slide" aria-label="Intro"><div class="np-slide-inner">' +
      '<div class="np-slide-name">🎬 Hot Feed</div>' +
      (activeFilterCount() === 0
        ? '<p>Only the fresh tokens our automatic checks score a full <b>100/100</b> — the 🚀 <b>Looks Good, Send It</b> verdict — one at a time.</p>'
        : '<p>The fresh tokens that clear <b>your</b> settings — the 🚀 <b>Looks Good, Send It</b> verdict, judged against your filters rather than ours — one at a time. Change the settings and this feed changes with them.</p>') +
      '<p class="np-slide-honest">⚠️ Fresh tokens are dangerous by default — most go to zero. These are heuristics from public on-chain data, not an audit and not advice. We never tell you to buy. Entertainment only. <b>Do your own research.</b></p>' +
      '<p class="np-slide-sub">Swipe up ▲ to start</p>' +
      '</div></article>';
  }
  /* ONE table drives the first render AND every repaint. The bug this replaces was positional:
     patchFeedSlide walked querySelectorAll('.np-slide-stats b')[0..3] while slideHTML laid out FIVE cells
     in a different order, so every poll wrote liquidity under "Market cap", volume under "Liquidity",
     holders under "Volume 24h" and a percentage under "Holders", and never touched "Top wallet" at all.
     `stats.length >= 4` passed at 5, so it was silent for as long as it has existed.

     Two quieter wrongs went with it. The red class for lowLiquidity was applied to the MARKET CAP cell,
     where `.np-slide-stats b.red` beats `.np-slide-mc b` on source order — so the headline number turned
     red for a condition it was not reporting. And index 1, the real Liquidity cell, never had its class
     touched at all, so it kept whatever colour it was BUILT with for the life of the card.

     Keyed cells cannot drift: a cell added here renders and repaints from the same row, and a cell with
     no row is never written. */
  function statCells(p) {
    const m = p.market, h = p.holders, r = p.risk || {};
    return [
      { k: 'mc',      lbl: 'Market cap', val: npFmtUsd(m.marketCap),    cls: '' },
      { k: 'liq',     lbl: 'Liquidity',  val: npFmtUsd(m.liquidityUsd), cls: r.lowLiquidity ? 'red' : '' },
      { k: 'vol',     lbl: 'Volume 24h', val: npFmtUsd(p.volume.h24),   cls: '' },
      /* "not read yet" rather than an em dash. Both of these are null on every pair on the board while the
         explorer is unreachable, and a dash sitting beside real dollar figures reads as zero rather than as
         unread — which is the same "we could not check looks like we checked" failure the verdict avoids. */
      { k: 'holders', lbl: 'Holders',    val: h.count != null ? npNum(h.count) : 'not read yet',
        cls: r.lowHolders ? 'red' : (h.count == null ? 'dim' : '') },
      { k: 'top',     lbl: 'Top wallet', val: h.topHolderPct != null ? pctPlain(h.topHolderPct) : 'not read yet',
        cls: r.concentrated ? 'red' : (h.topHolderPct == null ? 'dim' : '') },
    ];
  }
  const statsHTML = (p) => '<div class="np-slide-stats">' + statCells(p).map(c =>
    '<div data-k="' + c.k + '"' + (c.k === 'mc' ? ' class="np-slide-mc"' : '') +
    '><i>' + c.lbl + '</i><b class="' + c.cls + '">' + c.val + '</b></div>').join('') + '</div>';
  function patchStats(el, p) {
    statCells(p).forEach(c => {
      const b = el.querySelector('.np-slide-stats [data-k="' + c.k + '"] b');
      if (!b) return;
      if (b.textContent !== c.val) b.textContent = c.val;   // no needless DOM writes on an idle poll
      if (b.className !== c.cls) b.className = c.cls;
    });
  }
  function slideHTML(p, isNew) {
    const tri = triageOf(p), T = verdictOf(p), health = healthOf(p), h = p.holders, m = p.market, r = p.risk || {};
    const banner = p.brand && p.brand.header ? '<div class="np-slide-banner"><img class="np-logo-img" src="' + esc(p.brand.header) + '" alt="" loading="lazy" decoding="async"></div>' : '';
    return '<article class="np-slide' + (isNew ? ' np-slide--new' : '') + (isBranded(p) ? ' np-branded' : '') + '" data-addr="' + esc(p.pair.address) + '" data-level="' + tri + '" role="group" aria-roledescription="slide" aria-label="' + esc(p.token.name) + ' ' + esc(p.token.symbol) + '" style="' + tokVars(p) + '">' +
      banner +
      '<div class="np-slide-inner">' +
        '<span class="np-slide-newtag"' + (isNew ? '' : ' hidden') + '>🆕 just landed</span>' +
        '<header class="np-slide-top">' + logoHTML(p, 46) + '<div class="np-slide-idcol"><h2 class="np-slide-name">' + esc(p.token.name) + ' <span class="np-slide-sym">$' + esc(p.token.symbol) + '</span>' + tickerCopy(p.token.address) + '</h2>' +
          '<p class="np-slide-sub">🕐 <span class="np-slide-age">' + npFmtAge(p.pair.ageMinutes) + '</span> old · / ' + esc(p.pair.quoteSymbol) + ' · <span class="np-slide-indexed">' + (p.indexed ? 'indexed' : 'not indexed yet') + '</span>' + commSlot(p.token.address, p.token.symbol) + '</p>' + badgesHTML(p) + '</div></header>' +
        '<div class="np-slide-hero">' + gaugeHTML(p, tri, health) + '<div class="np-slide-verdict-wrap">' +
          '<span class="np-verdict np-slide-verdict ' + T.cls + '"' + verdictTitle(T) + '><span class="np-verdict-ico" aria-hidden="true">' + T.ico + '</span><span class="np-verdict-word">' + T.word + '</span></span>' +
          (health == null ? '<span class="np-slide-health">No health score</span>' : '<span class="np-slide-health"' + ratingInk(health) + '>Health ' + health + '/100</span>') + '</div></div>' +
        '<div class="np-slide-price"><span class="np-slide-priceval">' + npPrice(m.priceUsd) + '</span>' + chgChipHTML(p.priceChange.h1) + feedMove('6h', p.priceChange.h6) + feedMove('24h', p.priceChange.h24) + '</div>' +
        statsHTML(p) +
        socialsHTML(p) +
        flagstripHTML(p) +
        '<p class="np-slide-honest">Auto-flags are heuristics from public data — not a guarantee, not an audit, not advice. Most new tokens go to zero. We don\'t tell you to buy. Entertainment only.</p>' +
        '<div class="np-slide-cta"><button class="btn btn-primary np-call np-slide-call" type="button" data-tip="Posts a call on your wall that can never be deleted" data-call-token="' + esc(p.token.address) + '" data-call-sym="' + esc(p.token.symbol) + '">📣 Make a Send Call</button></div>' +
        (window.TokenModal
          ? '<div class="np-slide-dashrow"><button class="np-slide-more np-slide-more--dash" type="button" aria-haspopup="dialog" data-tip="Opens the full dashboard for this token">📊 Full dashboard</button></div>'
          : '<details class="np-slide-details"><summary class="np-slide-more"><span class="np-slide-more-lbl">Full on-chain detail</span></summary></details>') +
        '<span class="sr-only np-slide-sr">' + srLine(p) + ' Press Enter for the full dashboard.</span>' +
      '</div>' +
      '<div class="np-slide-rail" aria-label="Actions">' +
        (window.Watchlist ? Watchlist.btnHTML(p, 'np-rail-btn') : '') +
        '<button class="np-rail-btn np-feed-react" type="button" data-tip="Adds a private hype tap saved only in this browser" data-addr="' + esc(p.pair.address) + '">🚀<span class="sr-only">Hype this token — a private tap only you can see, not advice. </span><span class="np-rail-count">' + rocketLabel(p.pair.address) + '</span></button>' +
        (dexOf(p) ? '<a class="np-rail-btn" data-tip="Opens this pair on Dexscreener in a new tab" href="' + esc(dexOf(p)) + '" target="_blank" rel="noopener nofollow" aria-label="Open chart">📈</a>' : '') +
        '<a class="np-rail-btn" data-tip="Opens this token on the chain explorer in a new tab" href="' + esc(p.links.explorer) + '" target="_blank" rel="noopener nofollow" aria-label="Open explorer">🔍</a>' +
        '<button class="copy-btn np-rail-btn" type="button" data-tip="Copies the contract address to your clipboard" data-copy="' + esc(p.token.address) + '" aria-label="Copy contract address">📋</button>' +
        '<button class="np-rail-btn np-slide-expand" type="button" data-tip="Opens the full dashboard for this token" aria-label="Open the full dashboard">ℹ️</button>' +
      '</div>' +
    '</article>';
  }
  function renderFeedState() {
    if (npData.building || !state.started) { feedTrack.innerHTML = '<div class="np-feed-msg"><span class="np-live-dot"></span> Scanning the chain for hot pairs…</div>'; return; }
    if (npData.error) { feedTrack.innerHTML = '<div class="np-feed-msg">⚠️ Radar unreachable — retrying automatically…</div>'; return; }
    renderFeedEmpty();
  }
  function renderFeedEmpty() {
    state.feedAddrs = [];
    /* An empty feed means two very different things now, and telling somebody to "check back soon" when
       the real answer is "your own filter excluded everything" would send them away to wait for nothing. */
    feedTrack.innerHTML = activeFilterCount() === 0
      ? '<div class="np-feed-msg">🛡️ Nothing is scoring a full 100/100 right now.<br>The 🚀 Looks Good, Send It bar is deliberately hard to clear — check back soon, or switch to 📋 DEX List to see everything.</div>'
      : '<div class="np-feed-msg">🎯 Nothing on the board clears your settings right now.<br>Loosen one, pick a different strategy, or switch to 📋 DEX List to see everything — the feed follows whatever you set.</div>';
  }
  /* The feed's ceiling. Every slide is a full card (animated gauge, flag strip, stats) with its own
     IntersectionObserver entry, so the count has to be bounded on BOTH paths — the first build and the
     15 s appends — or a tab left open on a busy launch day grows without limit. */
  const FEED_MAX = 80;
  function buildFeed() {
    if (!feedTrack) return;
    if (!state.started || npData.building) { renderFeedState(); return; }
    let q = state.all.filter(feedQualifies).sort((a, b) => (b.pair.createdAt || 0) - (a.pair.createdAt || 0));
    if (!q.length) { renderFeedEmpty(); return; }
    if (q.length > FEED_MAX) q = q.slice(0, FEED_MAX);
    state.feedAddrs = q.map(p => p.pair.address);
    feedTrack.innerHTML = introSlideHTML() + q.map(p => slideHTML(p, false)).join('');
    feedTrack.querySelectorAll('.np-slide').forEach(seatRing);
    commDecorate(feedTrack);
    observeSlides();
    state.freshCount = 0; updateFreshPill(); updateFeedLive();
  }
  function patchFeed() {
    const slides = [...feedTrack.querySelectorAll('.np-slide[data-addr]')];
    const activeIdx = slides.findIndex(s => s.classList.contains('is-active'));
    slides.forEach((el, i) => {
      const p = state.byAddr.get(el.dataset.addr);
      // a card that dropped off the 100/100 bar — or left the sweep entirely, so there is no pair to patch it
      // from — and sits BELOW the one you're viewing is pruned (jump-free); the active card is never yanked —
      // it degrades in place honestly until you flip past it.
      if ((!p || !feedQualifies(p)) && i > activeIdx && !el.classList.contains('is-active')) { dropSlide(el); return; }
      if (p) patchFeedSlide(el, p);
    });
  }
  function dropSlide(el) {
    if (feedObserver) feedObserver.unobserve(el);
    const j = state.feedAddrs.indexOf(el.dataset.addr); if (j >= 0) state.feedAddrs.splice(j, 1);
    el.remove();
  }
  /* Hold the appended feed to FEED_MAX by evicting the slides that have been on screen longest (DOM order,
     never the active one). A slide removed ABOVE the active card would shift it, so the track is re-pinned
     to the active card's top afterwards — with smooth scrolling off for that one write, or the pin animates. */
  function trimFeed() {
    const slides = [...feedTrack.querySelectorAll('.np-slide[data-addr]')];
    let count = slides.length;
    if (count <= FEED_MAX) return;
    const active = feedTrack.querySelector('.np-slide.is-active');
    let shifted = false;
    for (const el of slides) {
      if (count <= FEED_MAX) break;
      if (el === active) continue;
      if (active && (el.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING)) shifted = true;   // it sat above the active card
      dropSlide(el); count--;
    }
    if (shifted && active) { feedTrack.style.scrollBehavior = 'auto'; feedTrack.scrollTop = active.offsetTop; feedTrack.style.scrollBehavior = ''; }
  }
  function patchFeedSlide(el, p) {
    const tri = triageOf(p), T = verdictOf(p), health = healthOf(p), h = p.holders, m = p.market, r = p.risk || {};
    el.dataset.level = tri;
    /* Age and index status are repainted BY NAME, never by rewriting .np-slide-sub — an innerHTML rewrite
       there would wipe the 🏘️ community slot that tokentext.js has already resolved asynchronously.
       On a feed whose entire premise is freshness, age was the one number nailed to build time: a card
       read "11m old" for as long as the tab stayed open while the live dot beside it ticked. The server
       recomputes it every sweep, and the sr-only line below was already being repainted with the fresh
       value — so a screen reader and a sighted reader were told different things about the same card. */
    const ageEl = el.querySelector('.np-slide-age');
    if (ageEl && p.pair.ageMinutes != null) { const a = npFmtAge(p.pair.ageMinutes); if (ageEl.textContent !== a) ageEl.textContent = a; }
    const idxEl = el.querySelector('.np-slide-indexed');
    if (idxEl) { const t = p.indexed ? 'indexed' : 'not indexed yet'; if (idxEl.textContent !== t) idxEl.textContent = t; }
    // a slide whose token became a real-world asset counted on evidence (it leaves the feed when flipped past): its ring becomes the 🏛️, no number
    const g0 = el.querySelector('.np-gauge'); if (g0 && g0.classList.contains('np-gauge--none') !== (health == null)) { g0.outerHTML = gaugeHTML(p, tri, health); seatRing(el); }
    const gnum = health == null ? null : el.querySelector('.np-gauge-num'); if (gnum) gnum.textContent = health;
    const arc = health == null ? null : el.querySelector('.np-gauge-arc'); if (arc) { const prev = Number(arc.getAttribute('data-fill')); arc.setAttribute('data-fill', health); if (prev !== health) { if (el.classList.contains('is-active') && !reduced()) setArc(arc, health); else seatRing(el); } }
    const gauge = health == null ? null : el.querySelector('.np-gauge'); if (gauge) { gauge.className = 'np-gauge ' + (TRI[tri] ? TRI[tri].cls : 'np-t-caution'); gauge.style.setProperty('--tri', ringColor(health)); }
    const vd = el.querySelector('.np-slide-verdict'); if (vd) { vd.className = 'np-verdict np-slide-verdict ' + T.cls; if (T.why) vd.title = T.why; else vd.removeAttribute('title'); vd.innerHTML = '<span class="np-verdict-ico" aria-hidden="true">' + T.ico + '</span><span class="np-verdict-word">' + T.word + '</span>'; }
    /* The slide's spoken line is repainted here too. It was the one thing patchFeedSlide left alone, and
       with both bars sharing a word a stale line does not merely go out of date — it asserts the wrong
       bar, on the surface that is spoken most often. */
    const srSlide = el.querySelector('.np-slide-sr'); if (srSlide) srSlide.textContent = srLine(p) + ' Press Enter for the full dashboard.';
    const hp = el.querySelector('.np-slide-health'); if (hp) { if (health == null) { hp.textContent = 'No health score'; hp.style.color = ''; } else { hp.textContent = 'Health ' + health + '/100'; hp.style.color = ringColor(health); } }
    const priceRow = el.querySelector('.np-slide-price'); if (priceRow) priceRow.innerHTML = '<span class="np-slide-priceval">' + npPrice(m.priceUsd) + '</span>' + chgChipHTML(p.priceChange.h1) + feedMove('6h', p.priceChange.h6) + feedMove('24h', p.priceChange.h24);
    patchStats(el, p);
    const strip = el.querySelector('.np-flagstrip'); if (strip) strip.outerHTML = flagstripHTML(p);
  }
  function appendFreshSlides(newAddrs) {
    const add = newAddrs.filter(a => { const p = state.byAddr.get(a); return p && feedQualifies(p) && state.feedAddrs.indexOf(a) < 0; });
    if (!add.length) return;
    add.forEach(a => { const p = state.byAddr.get(a); feedTrack.insertAdjacentHTML('beforeend', slideHTML(p, true)); const el = feedTrack.lastElementChild; seatRing(el); if (feedObserver) feedObserver.observe(el); state.feedAddrs.push(a); });
    trimFeed();
    state.freshCount += add.length; updateFreshPill();
    announceFeed(add.length + ' fresh pair' + (add.length > 1 ? 's' : '') + ' added below');
  }
  function observeSlides() {
    if (feedObserver) feedObserver.disconnect();
    if (!('IntersectionObserver' in window)) return;
    /* root is the TRACK, which is the element that scrolls now. .np-feed is a non-scrolling shell whose
       content box happens to match, so this worked by coincidence — the coincidence should not be the
       contract, and any future padding on the shell would quietly break the active-slide tracking. */
    feedObserver = new IntersectionObserver(ents => { ents.forEach(e => { if (e.isIntersecting && e.intersectionRatio >= 0.6) setActiveSlide(e.target); }); }, { root: feedTrack || feedEl, threshold: [0.6] });
    feedTrack.querySelectorAll('.np-slide').forEach(s => feedObserver.observe(s));
  }
  function setActiveSlide(el) {
    const cur = feedTrack.querySelector('.np-slide.is-active'); if (cur === el) return;
    if (cur) cur.classList.remove('is-active');
    el.classList.add('is-active');
    state.activeAddr = el.dataset.addr || null;
    if (!reduced()) el.querySelectorAll('.np-gauge-arc[data-fill]').forEach(a => setArc(a, Number(a.getAttribute('data-fill')) || 0));
    const tag = el.querySelector('.np-slide-newtag'); if (tag && !tag.hidden) { tag.hidden = true; if (state.freshCount > 0) { state.freshCount--; updateFreshPill(); } }
    const hint = document.getElementById('np-feed-hint'); if (hint) hint.remove();
    const p = el.dataset.addr && state.byAddr.get(el.dataset.addr);
    if (p) announceFeed(slideIndex(el) + ' of ' + tokenCount() + '. ' + srLine(p));
    updateFeedLive();
  }
  function announceFeed(msg) { if (feedSr) { feedSr.textContent = ''; setTimeout(() => { feedSr.textContent = msg; }, 30); } }
  const tokenCount = () => feedTrack.querySelectorAll('.np-slide[data-addr]').length;
  function slideIndex(el) { if (!el || !el.dataset.addr) return 0; return [...feedTrack.querySelectorAll('.np-slide[data-addr]')].indexOf(el) + 1; }
  const allSlides = () => [...feedTrack.querySelectorAll('.np-slide')];
  function activeIndex() { return allSlides().findIndex(s => s.classList.contains('is-active')); }
  /* scrollIntoView scrolls EVERY scrollable ancestor, the document included — which is how ▼ could move the
     page rather than the feed and land the target card hundreds of pixels off. The track is the only
     container that owns this geometry, so the offset is computed against it and set directly. */
  function scrollFeedTo(el, smooth) {
    if (!el || !feedTrack) return;
    const top = el.offsetTop - (el.offsetParent === feedTrack ? 0 : feedTrack.offsetTop);
    try { feedTrack.scrollTo({ top: top, behavior: smooth && !reduced() ? 'smooth' : 'auto' }); }
    catch (e) { feedTrack.scrollTop = top; }
  }
  function scrollToSlide(i) { const s = allSlides(); const t = Math.max(0, Math.min(s.length - 1, i)); if (s[t]) scrollFeedTo(s[t], true); }
  function flip(dir) { const cur = activeIndex(); scrollToSlide((cur < 0 ? 0 : cur) + dir); }
  function feedKeydown(e) {
    if (state.mode !== 'feed') return;
    const tm = document.getElementById('token-modal'); if (tm && !tm.hidden) return;   // the dashboard popup is open over the feed: its keys are its own
    if (window.ChartFull && ChartFull.isOpen()) return;   // a chart is open full screen over the feed (app.js): its keys are its own
    /* Only take the keyboard when nothing interactive owns it. The old guard skipped form fields and
       nothing else, so a keyboard user who tabbed onto a button, link or summary inside the feed and
       pressed Enter got the card's details toggled instead of the control they were on — every control in
       the feed was reachable but none was operable. Modifier chords are left alone for the same reason:
       Cmd/Ctrl+ArrowDown is the reader's, not ours. */
    const t = document.activeElement;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // a focused button, link or summary owns Enter, Space and Escape — the paging keys stay ours
    if (t && (/^(BUTTON|A|SUMMARY)$/.test(t.tagName) || t.getAttribute('role') === 'button') && /^(Enter| |Escape|Esc)$/.test(e.key)) return;
    switch (e.key) {
      case 'ArrowDown': case 'j': case 'J': case 'PageDown': e.preventDefault(); flip(1); break;
      case 'ArrowUp': case 'k': case 'K': case 'PageUp': e.preventDefault(); flip(-1); break;
      case 'Home': e.preventDefault(); scrollToSlide(0); break;
      case 'End': e.preventDefault(); scrollToSlide(1e6); break;
      case 'Enter': {
        const a = feedTrack.querySelector('.np-slide.is-active');
        if (a && openDash(state.byAddr.get(a.dataset.addr))) { e.preventDefault(); break; }
        const d = a && a.querySelector('.np-slide-details'); if (d) { e.preventDefault(); d.open = !d.open; } break;
      }
      case 'Escape': { const d = feedTrack.querySelector('.np-slide.is-active .np-slide-details[open]'); if (d) { e.preventDefault(); d.open = false; } break; }
    }
  }
  function updateFeedLive() {
    if (!feedLive) return;
    const ago = state.lastFetch ? Math.max(0, Math.round((Date.now() - state.lastFetch) / 1000)) : null;
    const active = feedTrack.querySelector('.np-slide.is-active') || feedTrack.querySelector('.np-slide[data-addr]');
    const n = tokenCount(); const idx = Math.max(1, slideIndex(active));
    feedLive.innerHTML = '<span class="np-live-dot' + (npData.stale ? ' stale' : '') + '"></span> live' + (ago != null ? ' · ' + ago + 's' : '') + (n ? ' · ' + idx + '/' + n : '');
  }
  function updateFreshPill() {
    if (!freshBtn) return;
    if (state.freshCount > 0) { freshBtn.hidden = false; freshBtn.textContent = '🆕 ' + state.freshCount + ' fresh — flip down'; }
    else freshBtn.hidden = true;
  }
  // ===== Best Runners (📈) — top gainers over a trailing window =====
  const runList = document.getElementById('np-runners-list');
  const runStatus = document.getElementById('np-runners-status');
  // click anywhere on a runner (except the 📌 pin or the ↗ external chart) → the shared on-chain detail popup (same as
  // the DEX list / convicted-in chips). The token symbol is a real <button> so it's keyboard-accessible; this delegation
  // is the mouse-anywhere convenience. TokenModal is Esc/✕/backdrop-closable.
  if (runList) runList.addEventListener('click', (e) => {
    const rc = e.target.closest('.np-runner-call');
    if (rc) { e.preventDefault(); e.stopPropagation(); armCall(rc); return; }   // arm, then send on the second press
    if (callArmed) disarmCall();                                               // any other click on the board stands it down
    if (e.target.closest('[data-pin]') || e.target.closest('.np-runner-chart') || e.target.closest('.tok-comm')) return; // the 🏘️ community tag is a real link
    const row = e.target.closest('.np-runner'); if (!row || !row.dataset.token) return;
    // a drag to copy a name or mcap ends with a mouse-up on the row — that is not a request for the popup
    const sel = window.getSelection && getSelection();
    if (sel && String(sel).length && sel.anchorNode && row.contains(sel.anchorNode)) return;
    if (!window.TokenModal) return;
    const sb = row.querySelector('.np-runner-sym'); if (sb) { try { sb.focus(); } catch (_) {} } // focus the trigger button before opening so the modal restores focus HERE on close (mouse + Safari, where a click doesn't focus a <button>)
    TokenModal.open(row.dataset.token, { symbol: row.dataset.sym, name: row.dataset.name });
  });
  const RUN_WIN_LABEL = { '24h': 'past 24 hours', week: 'past week', month: 'past month', year: 'past year', all: 'all time' };
  // compact multiple for the visible chip (no cap): 5→"5", 42→"42", 1200→"1.2K", 15000→"15K", 1.5e6→"1.5M"
  function fmtX(x) {
    // thresholds sit just below the rounding point so a carry promotes the tier (999999→"1M", not "1000K")
    if (x >= 9.995e5) { const m = x / 1e6; return (m >= 100 ? Math.round(m) : +m.toFixed(1)) + 'M'; }
    if (x >= 999.5) { const k = x / 1e3; return (k >= 100 ? Math.round(k) : +k.toFixed(1)) + 'K'; }
    return String(x < 10 ? +x.toFixed(1) : Math.round(x));
  }
  function fmtFullX(x) { return x >= 10 ? Math.round(x).toLocaleString('en-US') : (+x.toFixed(1)).toString(); } // exact, thousands-grouped (for the hover tooltip)
  // Send Call convention — each +100% = 1x, so a token at 4.4× its entry price reads "+3.40x". Identical maths and
  // wording to a call card (sendcall.js), because it answers the same question; only the entry differs — a call's
  // entry is the moment a person called it, this one is the moment OUR scanner first put a price on it.
  function callX(x) { const a = Math.abs(x), s = x >= 0 ? '+' : '−'; return s + (a < 10 ? a.toFixed(2) : a < 100 ? a.toFixed(1) : fmtX(a)) + 'x'; }
  // the tooltip figure must never be blunter than the chip it explains: 3 significant figures under 10x, so a
  // barely-moved token reads +0.0055x rather than rounding away to +0x
  function callXFull(x) { const a = Math.abs(x), s = x >= 0 ? '+' : '−'; return s + (a < 10 ? String(+a.toPrecision(3)) : fmtFullX(a)) + 'x'; }
  function runnerGain(gain) {
    if (gain >= 1) return '▲ ' + fmtX(gain) + 'x';
    if (gain >= 0) return '▲ +' + Math.round(gain * 100) + '%';
    return '▼ ' + Math.round(Math.abs(gain) * 100) + '%';
  }
  /* Every figure on a runner row, in one place — the row builder uses it once and the live tick reuses it
     to repaint just this span, so a number that moves on-chain never costs the reader their scroll
     position, their focus or an open detail. Nothing interactive lives in here, which is what makes
     repainting it wholesale safe. */
  function runnerMetricsHTML(r) {
    // title= only ever reaches a mouse; the sr-only copy carries the same explanation to everyone else
    const note = !r.exact ? '<span class="np-runner-note" title="Tracked for ' + r.depthDays + ' days — shorter than this window, so it’s measured since we first saw it, not the full window.">since ' + r.depthDays + 'd<span class="sr-only"> — tracked for ' + r.depthDays + ' days, shorter than this window, so measured since we first saw it</span></span>' : '';
    const health = r.noScore && r.noScore.rwa   // a real-world asset counted on evidence: no score, said so (server.js bestRunners)
      ? '<span class="np-runner-health np-runner-noscore" role="img" aria-label="A real-world asset: no health score" title="' + esc(r.noScore.why || RWA_NOSCORE_WHY) + '">🏛️ no score</span>'
      : r.health != null ? '<span class="np-runner-health"' + ratingInk(r.health) + ' role="img" aria-label="Health score ' + r.health + ' of 100" title="Automated health score (heuristic, not an audit)">🩺 ' + r.health + '</span>' : '';
    // hover/SR detail: the EXACT (uncapped) current multiple + the all-time high — the visible chip stays abbreviated
    const curFull = r.gain >= 1 ? fmtFullX(r.gain) + '×' : (r.gain >= 0 ? '+' + Math.round(r.gain * 100) + '%' : '−' + Math.round(Math.abs(r.gain) * 100) + '%');
    // How many Xs it has done since the scanner caught it — the same live number a Send Call card shows, with our
    // own first recorded price standing in for the caller's entry. The peak since then rides in the tooltip (it
    // shares the same baseline as the number, so it can never read lower). Left out entirely when we never got a
    // price we trusted for it, rather than printing a multiple off a baseline we don't have.
    // It is also left out when it would only restate the gain already on the row: in the all-time view, and in any
    // window we have less history than, the window baseline IS our first sighting. Printing the one number twice at
    // two roundings ("▲ 12x" beside "+11.87x") reads as two different figures.
    const sameAsGain = r.sinceX != null && Math.abs(r.sinceX - r.gain) <= Math.abs(r.gain) * 1e-9;
    const gainDetail = esc((r.gain >= 0 ? 'Up ' : 'Down ') + curFull + ' — ' + RUN_WIN_LABEL[state.runWin] +
      (sameAsGain ? ', measured from the price our scanner first recorded for it' : ''));
    const caughtAge = r.caughtAt ? npFmtAge(Math.max(0, Math.round((Date.now() - r.caughtAt) / 60000))) : null;
    const sinceTip = (r.sinceX == null || sameAsGain) ? '' : esc((r.sinceX > 0 ? 'Up ' : r.sinceX < 0 ? 'Down ' : 'Flat at ') + callXFull(r.sinceX) +
      ' since our scanner first priced it' + (caughtAge ? ', ' + caughtAge + ' ago' : '') +
      ((r.ath != null && r.ath > r.sinceX) ? ' · peak since then ' + callXFull(r.ath) : '') +
      ' — where +100% = 1x, the same as a Send Call. That is our first sighting, not a call and not a recommendation.');
    const since = (r.sinceX == null || sameAsGain) ? '' : '<span class="np-runner-since ' + (r.sinceX > 0 ? 'up' : r.sinceX < 0 ? 'down' : 'flat') + '" role="img" aria-label="' + sinceTip + '" title="' + sinceTip + '">🔎 <b>' + callX(r.sinceX) + '</b> <i>since scanned</i></span>';
    return '<span class="np-runner-mc" role="img" aria-label="Market cap ' + npFmtUsd(r.mcap) + '" title="Current market cap">💰 ' + npFmtUsd(r.mcap) + '</span>' +

      '<span class="np-runner-gain ' + (r.gain >= 0 ? 'up' : 'down') + '" role="img" aria-label="' + gainDetail + '" title="' + gainDetail + '">' + runnerGain(r.gain) + '</span>' +
      since + health + note;
  }
  function runnerRow(r, i) {
    const logo = (r.brand && r.brand.imageUrl) ? '<img class="np-runner-logo-img" src="' + esc(r.brand.imageUrl) + '" alt="" loading="lazy" decoding="async">' : '<span class="np-runner-logo-none" aria-hidden="true">🪙</span>';
    const sym = r.symbol ? '$' + esc(r.symbol) : 'Token';
    const pinOn = isPinned(r.token), shown = viewOnlyOf({ token: { address: r.token } });
    const pin = shown && !pinOn ? '' : '<button class="np-pin np-runner-pin' + (pinOn ? ' is-pinned' : '') + '" type="button" data-tip="' + (pinOn ? PIN_TIP_ON : PIN_TIP_ADD) + '" data-pin-ico="1" data-pin="' + esc(r.token) + '"' + (r.pair ? ' data-pair="' + esc(r.pair) + '"' : '') + ' data-sym="' + esc(r.symbol || '') + '" data-name="' + esc(r.name || '') + '"' + (r.brand && r.brand.imageUrl ? ' data-logo="' + esc(r.brand.imageUrl) + '"' : '') +
      (pinOn ? ' aria-label="' + sym + ' is one of your Conviction Plays" title="Convicted — one of your Conviction Plays (remove it from your profile)">📌</button>' : ' aria-label="Convict ' + sym + ' — pin to your wall" title="Convict — pin to your wall">📌</button>');
    const chart = shown ? '' : '<a class="np-runner-chart" href="https://dexscreener.com/robinhood/' + esc(r.pair || r.token) + '" target="_blank" rel="noopener nofollow" aria-label="Open ' + sym + ' chart in a new tab" title="Open chart ↗">📈</a>';
    /* Send Call straight off a runner. Same permanence, so the same two-press confirm the DEX list uses — a
       call can never be edited or deleted, and one tap on a scrolling list is not consent. Hidden below the
       same liquidity floor the server enforces, so the button is never offered for a call that would be
       refused. Note this path skips the on-chain detail, so the call is honestly recorded as un-researched. */
    const call = (r.liq != null && r.liq >= CALL_MIN_LIQ && !shown)
      ? '<button class="np-runner-call np-row-call" type="button" data-tip="Posts a permanent call on this token — a second tap confirms" data-call-ico="🚀" data-call-token="' + esc(r.token) + '" data-call-sym="' + esc(r.symbol || '') + '"' +
        ' title="Make a Send Call on ' + sym + '" aria-label="Make a Send Call on ' + sym + '. Press once to confirm — a Send Call is permanent.">🚀</button>'
      : '';
    const comm = commSlot(r.token, r.symbol); // 🏘️ Community / ＋ Start community (filled by tokentext.js)
    return '<li class="np-runner" data-token="' + esc(r.token) + '" data-sym="' + esc(r.symbol || '') + '" data-name="' + esc(r.name || '') + '">' +
      '<span class="np-runner-rank">' + (i + 1) + '</span>' +
      '<span class="np-runner-logo">' + logo + '</span>' +
      '<span class="np-runner-id"><button class="np-runner-sym" type="button" data-tip="Opens a popup with the full on-chain detail" data-runner-view aria-label="View ' + sym + ' on-chain details">' + sym + '</button></span>' +
      // the 🏘️ community tag lives on the full-width name row (grid-column 1/-1), NOT in .np-runner-metrics: at ≥560px
      // metrics share grid cell 3 with the symbol, so a pill there would overlap a long ticker. Emit the row even with no name.
      ((r.name || comm) ? '<span class="np-runner-name"' + (r.name ? ' title="' + esc(r.name) + '"' : '') + '>' + esc(r.name || '') + comm + '</span>' : '') +
      '<span class="np-runner-metrics">' + runnerMetricsHTML(r) + '</span>' +
      '<span class="np-runner-actions">' + call + pin + chart + '</span>' +
    '</li>';
  }
  function renderRunners(data) {
    if (!runList || !runStatus) return;
    const rs = (data && data.runners) || [];
    if (!rs.length) {
      runList.innerHTML = '';
      const sinceMin = data && data.trackingSinceMs ? Math.round((Date.now() - data.trackingSinceMs) / 60000) : null;
      runStatus.innerHTML = state.runWin === '24h'
        ? '📈 No runners in the last 24h yet — new pairs need to move first. Check back soon.'
        : 'ℹ️ No qualifying runners for the ' + RUN_WIN_LABEL[state.runWin] + ' yet' + (sinceMin != null ? ' — price history has only been building for ' + npFmtAge(sinceMin) + ', so longer windows fill in over time.' : '.');
      return;
    }
    const approx = rs.some(r => !r.exact);
    runStatus.textContent = 'Top ' + rs.length + ' runners · ' + RUN_WIN_LABEL[state.runWin] + (approx ? ' · “since Nd” = tracked shorter than the window' : '');
    runList.innerHTML = rs.map(runnerRow).join('');
    commDecorate(runList);
  }
  async function loadRunners() {
    if (!runList || state.runnersLoading) return;
    state.runnersLoading = true;
    if (!runList.children.length && runStatus) runStatus.textContent = 'Loading best runners…';
    try { const j = await fetch('/api/runners?window=' + encodeURIComponent(state.runWin), { credentials: 'same-origin' }).then(r => r.json()); if (state.mode === 'runners') renderRunners(j); }
    catch { if (runStatus) runStatus.textContent = 'Couldn’t load runners — try again.'; }
    finally { state.runnersLoading = false; }
  }

  /* Best Runners on the shared LiveX clock. Two different things can change between reads and they are
     NOT handled the same way:
       · the figures move — repaint each row's metrics span in place. No reflow, nothing detaches, and
         the reader keeps their place in the list.
       · the ranking itself changes, or a token enters or drops out of the board — that needs a real
         re-render, because a row labelled "1" sitting above a bigger number is simply wrong. Held back
         while the token detail popup is open: re-rendering underneath it would detach the trigger the
         popup restores focus to when it closes.
     In practice the top rows sit orders of magnitude apart (343x, 178x, 112x) so a re-rank is rare, and
     the common tick is the quiet in-place one. */
  function paintRunnerMetrics(li, r) {
    const box = li.querySelector('.np-runner-metrics');
    if (!box) return;
    const was = { g: txtOf(box, '.np-runner-gain'), s: txtOf(box, '.np-runner-since b'), m: txtOf(box, '.np-runner-mc') };
    box.innerHTML = runnerMetricsHTML(r);
    if (!window.LiveX) return;
    ['.np-runner-gain', '.np-runner-since b', '.np-runner-mc'].forEach((sel, i) => {
      const el = box.querySelector(sel), prev = [was.g, was.s, was.m][i];
      if (el && prev != null && el.textContent !== prev) LiveX.pulse(el);   // pulse only what the chain actually moved
    });
  }
  function txtOf(root, sel) { const e = root.querySelector(sel); return e ? e.textContent : null; }
  function liveRunners() {
    if (!window.LiveX || !runList) return;
    LiveX.source('runners', {
      collect() { return (state.mode === 'runners' && runList.children.length) ? state.runWin : null; },
      async fetch(win) {
        const r = await fetch('/api/runners?window=' + encodeURIComponent(win), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error('runners http ' + r.status);
        return r.json();
      },
      apply(j, win) {
        if (state.mode !== 'runners' || state.runWin !== win) return;   // the reader changed window mid-flight
        const rs = (j && j.runners) || [];
        const rows = [...runList.querySelectorAll('.np-runner')];
        const order = rows.map(li => String(li.dataset.token || '').toLowerCase());
        const fresh = rs.map(r => String(r.token).toLowerCase());
        const reorder = order.length !== fresh.length || order.some((t, i) => t !== fresh[i]);
        const tm = document.getElementById('token-modal');
        if (reorder && (!tm || tm.hasAttribute('hidden'))) { renderRunners(j); return; }
        const by = new Map(rs.map(r => [String(r.token).toLowerCase(), r]));
        rows.forEach(li => { const r = by.get(String(li.dataset.token || '').toLowerCase()); if (r) paintRunnerMetrics(li, r); });
      },
    });
  }

  /* The Telegram scanner offer. Fetched rather than hardcoded so the page can be honest when the bot is not
     configured on this server: a dead t.me link that 404s would be worse than saying so. Shown on the Best
     Runners and DEX List views; the Hot Feed is a full-screen player and nothing else belongs in it. */
  /* HIDDEN. Flip TG_UI to true to bring every Telegram surface back — the section on this page and the
     per-token "Scan in Telegram" link. Nothing else needs changing: the bot itself is separately gated on
     TELEGRAM_BOT_TOKEN, so with this false and no token set, there is no Telegram anywhere on the site.
     (Same pattern as the radar's own background refresher, which is parked the same way in server.js.) */
  const TG_UI = false;
  let tgInfo = null;
  async function loadTelegram() {
    if (!TG_UI) return;
    const box = document.getElementById('np-tg');
    if (!box || tgInfo) return;
    try { tgInfo = await fetch('/api/telegram/info', { credentials: 'same-origin' }).then(r => r.json()); }
    catch { return; }
    const sub = document.getElementById('np-tg-sub'), actions = document.getElementById('np-tg-actions');
    if (tgInfo.enabled) {
      sub.textContent = 'Add @' + tgInfo.username + ' to any group and anyone there can scan a contract address the moment it lands — without leaving the chat.';
      actions.innerHTML =
        '<a class="btn btn-primary" data-tip="Opens Telegram in a new tab to add the bot" href="' + esc(tgInfo.addToGroup) + '" target="_blank" rel="noopener">➕ Add to a group</a>' +
        '<a class="btn btn-ghost" data-tip="Opens a chat with the scanner bot in a new tab" href="' + esc(tgInfo.bot) + '" target="_blank" rel="noopener">💬 Try it in a DM</a>' +
        '<code class="np-tg-cmd">/scan 0x…</code>';
    } else {
      // no bot token on this server — say that, rather than offering a link that goes nowhere
      sub.textContent = 'The scanner can run as a Telegram bot you add to your own group, so anyone can check a contract address without leaving the chat. It isn’t switched on for this site yet.';
      actions.innerHTML = '<p class="np-tg-off">Not configured on this server — no bot to add yet.</p>';
    }
    box.hidden = false;
  }
  // a per-token deep link: opens the bot with THIS token already scanned
  function tgTokenLink(addr) {
    if (!TG_UI || !tgInfo || !tgInfo.enabled || !addr) return '';
    return '<a class="np-tg-token" href="' + esc(tgInfo.scanPrefix + addr) + '" target="_blank" rel="noopener" title="Scan this token in Telegram">📡 Scan in Telegram</a>';
  }

  function setMode(mode) {
    const m = (mode === 'list' || mode === 'feed' || mode === 'runners') ? mode : 'runners';
    const changed = state.mode !== m;   // the boot call re-applies the persisted mode; only a real switch is spoken
    state.mode = m; persist();
    document.body.classList.toggle('np-mode-feed', m === 'feed');
    document.body.classList.toggle('np-mode-list', m === 'list');
    document.body.classList.toggle('np-mode-runners', m === 'runners');
    const tgBox = document.getElementById('np-tg');
    if (tgBox) { if (!TG_UI || m === 'feed') tgBox.hidden = true; else loadTelegram(); }
    [['np-vs-feed', 'feed'], ['np-vs-list', 'list'], ['np-vs-runners', 'runners']].forEach(([id, mm]) => { const b = document.getElementById(id); if (b) { b.setAttribute('aria-selected', String(m === mm)); b.tabIndex = m === mm ? 0 : -1; } }); // roving tabindex: one tab stop for the tablist
    const runEl = document.getElementById('np-runners');
    const listPanel = document.getElementById('np-list-panel'); if (listPanel) listPanel.hidden = m !== 'list'; // the list's tabpanel: the CSS hides the <ul>, the panel itself must go too
    const teardownFeed = () => { feedEl.hidden = true; if (feedObserver) { feedObserver.disconnect(); feedObserver = null; } feedTrack.innerHTML = ''; state.feedAddrs = []; state.activeAddr = null; };
    if (m === 'feed') { clearLookup(); if (runEl) runEl.hidden = true; feedEl.hidden = false; buildFeed(); } // a lookup is a DEX-list view — leaving to the feed drops it
    else if (m === 'runners') { clearLookup(); teardownFeed(); if (runEl) runEl.hidden = false; loadRunners(); }
    else { teardownFeed(); if (runEl) runEl.hidden = true; applyView(); render(); }
    /* The switch replaces most of the page (hero, controls, chips and status all go with the body class) and
       is the one control here that never said so — the chain switcher announces, this now does too. */
    if (changed) { const txt = document.querySelector('#np-vs-' + m + ' .np-vs-txt'); const label = txt ? txt.textContent.replace(/\u00a0/g, ' ').trim() : m; announce('Switched to ' + label + ' view.'); } // the words only — the icon span is aria-hidden for a reason
  }

  // Expose the full token-detail renderer so the Send Wall / profiles can pop down the exact same New Pairs detail.
  window.NPCard = {
    CHAIN_META, chainOf,   // the chains a token can be read on (scanner.js names them in its chooser and its status lines)
    // the Send Call buttons show wherever this detail renders (the Scanner, the token popup, a call's detail); pass { hideCall: true } to leave them out
    detailHTML: (p, opts) => bodyHTML(p, (opts && opts.sections) || { why: true, chart: true, score: true, market: true, activity: false, holders: false, contract: false }, Object.assign({}, opts)),
    // the dashboard — the default view wherever someone reads more about a token; insert it, then call mountDashboard(root)
    dashboardHTML,
    chartHTML,   // a token's chart alone, with its source switch (Market Data's token view): insert it, then mountOnChainCharts(root)
    mountDashboard,
    animateRings,
    bundleSummaryHTML,   // bundlers.js redraws the bundler card with these when a read comes back
    bundleAsideHTML,
    // the red-fact rule as the page applies it — tests/contractfacts.mjs runs it beside lib/contractfacts.js's redFacts on the same profiles
    redFactsOf: (p) => ({ found: vendorFacts(p).map((x) => x.k), neutralised: vendorNeutral(p).map((x) => x.k) }), VENDOR_EVM, OWNER_GATED: [...OWNER_GATED], DEAD_ADDRS: [...DEAD_ADDRS], LP_UNLOCKED, HIGH_TAX, TAX_FLAG_PCT, highTax, taxSay,
    verdictWordOf: (p) => { const v = verdictOf(p); return { word: v.word, vendor: /np-t-vendor/.test(v.cls || '') }; },   // the verdict the page gives — the same test runs it beside scanVerdict
    // a real-world asset counted on evidence (no score, no swap) — and the DEX row, the Hot Feed's test and a runner's figures, for tests/rwanoscore.mjs
    viewOnlyOf, dexOf, viewOnlyHTML, rwaCountedOf, RWA_NOSCORE_WHY, RWA_NOSWAP_SAY, rowHTML, feedQualifies, saferOk, saferEmptyHTML, runnerMetricsHTML, passFilters: (p, f) => passFilters(p, Object.assign(defaultFilters(), f || {})),
  };

  /* Lazy-load the honeypot/contract read the first time its section is expanded. Attached on EVERY page,
     not only the radar's: the same detail renders in the token popup on the wall, in a profile and in the
     scanner, and when this lived inside wire() none of those ever loaded the contract section. */
  document.addEventListener('toggle', e => {
    const d = e.target; if (!d || d.tagName !== 'DETAILS' || !d.open) return;
    const c = d.querySelector('.np-contract'); if (c && !c.dataset.loaded && c.closest('details') === d) loadContract(c);
  }, true);
  window.NPCard.loadContract = loadContract;

  if (!listEl) return;   // everything below is New-Pairs-page wiring (listeners, live polls) — skip it elsewhere
  /* The radar no longer starts itself. It is the members-only tab of the Scanner page, and scanner.js starts
     it the first time that tab is open for a signed-in reader — so a visitor who only ever scans one address
     never pulls the feed, and nobody signed out is shown a wall of 401s. suspend()/resume() park the body
     mode classes while the other tab is showing (feed mode hides the hero and the tab strip on purpose). */
  function start() {
    if (radarStarted) { if (radarSuspended) resume(); else if (state.lastFetch && Date.now() - state.lastFetch > 60000) fetchPairs(false); return; }
    radarStarted = true;
    radarSuspended = false;   // a park before the first start (the page opened on another view) must not hold the first start's polling back
    render();          // list skeleton (hidden in feed mode; harmless)
    wire();
    document.querySelectorAll('.np-runwin [data-win]').forEach(x => { const on = x.dataset.win === state.runWin; x.classList.toggle('is-on', on); x.setAttribute('aria-checked', String(on)); x.tabIndex = on ? 0 : -1; }); // sync window selector to persisted choice
    setMode(state.mode);   // apply persisted mode (📈 Best Runners is the default)
    fetchPairs(false);
  }
  function suspend() {
    radarSuspended = true;
    document.body.classList.remove('np-mode-feed', 'np-mode-list', 'np-mode-runners');
  }
  function resume() {
    if (!radarStarted) return;
    radarSuspended = false;
    setMode(state.mode);
    if (state.lastFetch && Date.now() - state.lastFetch > 60000) fetchPairs(false);
  }
  window.NPRadar = { start, suspend, resume, started: () => radarStarted };
})();
