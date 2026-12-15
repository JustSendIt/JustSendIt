/* ===== Public wall page: profile header, follow, posts + full interactions ===== */
// the name as typed in the address; replaced by the account's own spelling once it loads (/u/SEND and /u/send are one wall)
let uname = decodeURIComponent((location.pathname.split('/u/')[1] || '').split('/')[0] || new URLSearchParams(location.search).get('u') || '');

// attribute-safe HTML escape (also encodes quotes so it's safe inside src="…"/style="…")
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function timeAgo(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}

// ===== "Conviction Plays" — pinned tokens: live mcap, Xs since conviction, paste-to-convict, hover holdings =====
function pinUsd(n) { if (n == null || isNaN(n)) return '—'; const a = Math.abs(n); if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B'; if (a >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M'; if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k'; if (a >= 1) return '$' + n.toFixed(2); if (a > 0) return '$' + n.toPrecision(2); return '$0'; }
function pinNum(n) { if (n == null || isNaN(n)) return '—'; const a = Math.abs(n); if (a >= 1e9) return (n / 1e9).toFixed(2) + 'B'; if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M'; if (a >= 1e3) return (n / 1e3).toFixed(1) + 'k'; return String(Math.round(n)); }
function pinDur(ms) { if (!ms) return ''; const s = Math.max(0, (Date.now() - ms) / 1000), d = s / 86400; if (d >= 365) return (d / 365 >= 10 ? Math.round(d / 365) : (d / 365).toFixed(1)) + 'y'; if (d >= 30) return Math.round(d / 30) + 'mo'; if (d >= 1) return Math.round(d) + 'd'; if (s >= 3600) return Math.round(s / 3600) + 'h'; return Math.max(1, Math.round(s / 60)) + 'm'; }
function pinXsChip(xs) {
  if (xs == null) return '';
  if (xs >= 1) return '<span class="pin-chip-xs up" role="img" aria-label="Up ' + xs.toFixed(xs < 10 ? 1 : 0) + 'x since you convicted" title="Up since you convicted (price ×' + (xs + 1).toFixed(1) + ')">▲ ' + xs.toFixed(xs < 10 ? 1 : 0) + 'x</span>';
  if (xs >= 0) return '<span class="pin-chip-xs up" role="img" aria-label="Up ' + Math.round(xs * 100) + '% since you convicted" title="Up since you convicted">▲ +' + Math.round(xs * 100) + '%</span>';
  return '<span class="pin-chip-xs down" role="img" aria-label="Down ' + Math.round(Math.abs(xs) * 100) + '% since you convicted" title="Down since you convicted">▼ ' + Math.round(Math.abs(xs) * 100) + '%</span>';
}
function pinChip(p, mine, owner) {
  const logo = (p.brand && p.brand.imageUrl)
    ? '<img class="pin-chip-logo" src="' + esc(p.brand.imageUrl) + '" alt="" loading="lazy" decoding="async">'
    : '<span class="pin-chip-logo-none" aria-hidden="true">🪙</span>';
  const sym = p.symbol ? '$' + esc(p.symbol) : 'Token';
  const tipId = 'pintip-' + esc(p.token);
  const conv = (p.conviction && p.conviction.live)
    ? '<a class="conv-badge" href="/community?id=' + encodeURIComponent(p.conviction.communityId) + '" title="' + esc(p.conviction.title) + ' — member level in the ' + sym + ' community" aria-label="Conviction ' + esc(p.conviction.title) + ', level ' + p.conviction.level + ' in the ' + sym + ' community">💎 Lv ' + p.conviction.level + '</a>'
    : '';
  const stats = '<span class="pin-chip-stats">' + (p.curMc != null ? '<span class="pin-chip-mc" role="img" aria-label="Market cap ' + pinUsd(p.curMc) + '" title="Current market cap">💰 ' + pinUsd(p.curMc) + '</span>' : '') + pinXsChip(p.xs) + '</span>';
  const comm = window.tokenCommunitySlot ? tokenCommunitySlot(p.token, p.symbol || '') : ''; // 🏘️ Community / ＋ Start community (filled by tokentext.js)
  return '<span class="pin-chip" data-token="' + esc(p.token) + '" data-owner="' + esc(owner) + '" data-sym="' + esc(p.symbol || '') + '">' +
    '<button class="pin-chip-open" type="button" data-tip="Opens the on-chain details for this token" aria-describedby="' + tipId + '" data-pin-view="' + esc(p.token) + '" data-sym="' + esc(p.symbol || '') + '" data-name="' + esc(p.name || '') + '">' + logo + '<span class="pin-chip-sym">' + sym + '</span></button>' + conv + stats + comm +
    (mine ? '<button class="pin-chip-rm" type="button" data-tip="' + RM_TIP + '" data-pin-rm="' + esc(p.token) + '" data-sym="' + esc(p.symbol || '') + '" aria-label="Remove ' + sym + ' from your Conviction Plays. Press twice to confirm.">✕</button>' : '') +
    '<span class="pin-hover" role="tooltip" id="' + tipId + '" aria-live="polite"><span class="pin-hover-load">holdings load on hover…</span></span>' +
    '</span>';
}
/* The profile's ✕: the one way a Conviction Play is taken off (owner, 2026-10-17: it "stays forever unless the users says
   to delete" it). Two taps: the first asks, in words, and lapses after five seconds; a second tap within 600 ms of the first
   (a double-click, a key held down) is not an answer to the question it has not had time to read. Only the confirming tap
   sends confirm: 'REMOVE', which the server needs; any failure puts the button back to ✕, so no later single tap removes.
   Its date and the price it was convicted at go with it — adding the token again later starts a new record. */
const RM_TIP = 'Removes this from your Conviction Plays — a second tap confirms; adding it again later starts a new record';
function removeDisarm(rm) {
  clearTimeout(rm._disarm); delete rm.dataset.armed; rm.classList.remove('is-armed'); rm.textContent = '✕'; rm.disabled = false;
  const sy = rm.dataset.sym ? '$' + rm.dataset.sym : 'this token';
  rm.setAttribute('aria-label', 'Remove ' + sy + ' from your Conviction Plays. Press twice to confirm.'); rm.setAttribute('data-tip', RM_TIP);
}
async function removeTap(rm, e, box) {
  const sy = rm.dataset.sym ? '$' + rm.dataset.sym : 'this token';
  if (!rm.dataset.armed) {
    rm.dataset.armed = '1'; rm._armedAt = Date.now(); rm.classList.add('is-armed'); rm.textContent = 'Remove ' + sy + '?';
    rm.setAttribute('aria-label', 'Press again to remove ' + sy + ' from your Conviction Plays for good');
    rm.setAttribute('data-tip', 'Tap again within five seconds to remove it — its date and convicted price go with it');
    clearTimeout(rm._disarm); rm._disarm = setTimeout(() => removeDisarm(rm), 5000);
    return 'armed';
  }
  if ((e && e.detail > 1) || Date.now() - (rm._armedAt || 0) < 600) return 'too-soon';   // the second half of a double-click
  clearTimeout(rm._disarm); rm.disabled = true;
  try {
    const r = await fetch('/api/pins', { method: 'DELETE', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: rm.dataset.pinRm, confirm: 'REMOVE' }) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); removeDisarm(rm); if (window.SFX) SFX.play('error'); if (window.sendToast) sendToast('⚠️ ' + (j.error || 'Could not remove it')); return 'failed'; }
    if (window.SFX) SFX.play('remove');   // off the wall
    if (window.sendToast) sendToast('Removed ' + sy + ' from your Conviction Plays');
    document.dispatchEvent(new CustomEvent('pins:changed', { detail: { token: rm.dataset.pinRm, removed: true } }));
    if (box) renderPins({ username: box._uname, isMe: box._isMe });
    return 'removed';
  } catch { removeDisarm(rm); if (window.SFX) SFX.play('error'); return 'failed'; }
}
function renderPins(u) {
  const box = document.getElementById('pub-pins');
  if (!box) return;
  box._isMe = !!u.isMe; box._uname = u.username;
  fetch('/api/pins?user=' + encodeURIComponent(u.username), { credentials: 'same-origin' })
    .then(r => r.json()).then(j => {
      const pins = j.pins || [];
      if (!pins.length && !u.isMe) { box.hidden = true; box.innerHTML = ''; return; }
      box.hidden = false;
      const sub = u.isMe ? 'tokens you’re convicted in — hover to see your holdings' : 'tokens @' + esc(u.username) + ' is convicted in — hover a token';
      const head = '<div class="wall-pins-head">💎 Conviction Plays <span class="wall-pins-sub">' + sub + '</span></div>';
      const list = pins.length ? '<div class="wall-pins-list">' + pins.map(p => pinChip(p, u.isMe, u.username)).join('') + '</div>' : '';
      const empty = (!pins.length && u.isMe) ? '<p class="wall-pins-empty">Pin a token to show it here — paste its contract below, or open any token’s on-chain details anywhere and tap <b>📌 Pin to my wall</b>.</p>' : '';
      /* "Pin to wall", not "Convict": the verb is plain English for what happens, and it matches the
         📌 Pin to my wall button the token details already use. novalidate: with pattern= and no novalidate
         the browser's bare "match the format" bubble swallowed the submit, so the message below never ran. */
      const adder = u.isMe ? '<form class="pin-add" autocomplete="off" novalidate><label class="sr-only" for="pin-add-input">Token contract address to pin</label><input class="addr-input pin-add-input" id="pin-add-input" type="text" inputmode="text" spellcheck="false" placeholder="Paste a token contract to pin (0x…)" pattern="0x[0-9a-fA-F]{40}"><button class="btn btn-primary btn-sm pin-add-go" type="submit" data-tip="Shows this token on your public wall and tracks its price from today">📌 Pin to wall</button></form><p class="pin-add-msg" role="status" aria-live="polite"></p>' : '';
      box.innerHTML = head + list + empty + adder;
      livePins(box);
    }).catch(() => { box.hidden = true; });
}

/* The Xs on convicted tokens are the same live chain reading a Send Call shows, so they belong on the
   same clock — until now they were frozen at whatever they were when the page loaded. Only the market
   cap and the multiple move; the chip's identity, its 💎 level badge and its 🏘️ community tag do not,
   so those are left alone and just the two figures are rewritten. */
function livePins(box) {
  if (!window.LiveX || !box) return;
  LiveX.watch(box, '.pin-chip[data-token]');
  LiveX.source('pins', {
    collect() {
      const chips = LiveX.visible('.pin-chip[data-token]');
      const owner = chips.length ? chips[0].dataset.owner : null;
      return owner ? owner : null;   // one wall is shown at a time, so one owner covers every chip on it
    },
    async fetch(owner) {
      const r = await fetch('/api/pins?user=' + encodeURIComponent(owner), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('pins http ' + r.status);
      return r.json();
    },
    apply(j) {
      (j.pins || []).forEach(p => {
        document.querySelectorAll('.pin-chip[data-token="' + (window.CSS && CSS.escape ? CSS.escape(p.token) : p.token) + '"]').forEach(chip => {
          const stats = chip.querySelector('.pin-chip-stats');
          if (!stats) return;
          const wasX = (stats.querySelector('.pin-chip-xs') || {}).textContent;
          const wasMc = (stats.querySelector('.pin-chip-mc') || {}).textContent;
          stats.innerHTML = (p.curMc != null ? '<span class="pin-chip-mc" role="img" aria-label="Market cap ' + pinUsd(p.curMc) + '" title="Current market cap">💰 ' + pinUsd(p.curMc) + '</span>' : '') + pinXsChip(p.xs);
          const x = stats.querySelector('.pin-chip-xs'), mc = stats.querySelector('.pin-chip-mc');
          if (x && wasX != null && x.textContent !== wasX) LiveX.pulse(x);
          if (mc && wasMc != null && mc.textContent !== wasMc) LiveX.pulse(mc);
        });
      });
    },
  });
}
(function wirePins() {
  const box = document.getElementById('pub-pins');
  if (!box) return;
  // a pin toggled from anywhere on the page (e.g. inside the detail popup) → refresh "Conviction Plays" live
  document.addEventListener('pins:changed', () => { if (box._uname) renderPins({ username: box._uname, isMe: box._isMe }); });
  // lazily fetch the owner's on-chain holding (amount + how long held) into the chip's hover tooltip
  async function loadHold(chip) {
    if (chip._loaded) return; chip._loaded = true;
    const tip = chip.querySelector('.pin-hover'); if (!tip) return;
    try {
      const j = await fetch('/api/pins/holding?user=' + encodeURIComponent(chip.dataset.owner) + '&token=' + encodeURIComponent(chip.dataset.token), { credentials: 'same-origin' }).then(r => r.json());
      const symTxt = chip.dataset.sym ? '$' + esc(chip.dataset.sym) : 'this token';
      let html;
      if (!j.hasWallet) html = '<span class="pin-hover-note">No wallet linked — a conviction, not verified holdings. Tap to see the token.</span>';
      else if (j.held) {
        // someone else's wall comes back in bands (the server's choice, so a hover cannot name a wallet): "10K+"
        const plus = j.coarse ? '+' : '';
        const amt = pinNum(j.amountTok) + plus + ' ' + symTxt + (j.amountUsd ? ' <span class="pin-hover-usd">(~' + pinUsd(j.amountUsd) + plus + ')</span>' : '');
        const since = j.coarse ? (j.heldFor ? 'held ' + esc(j.heldFor) : 'currently holding')
          : j.heldSinceMs ? ('held ' + (j.approx ? '≥ ' : '') + pinDur(j.heldSinceMs)) : 'currently holding';
        html = '<b class="pin-hover-hold">🪙 Holds ' + amt + '</b><span class="pin-hover-since">⏳ ' + since + '</span>';
      } else html = '<span class="pin-hover-note">Wallet holds none right now.</span>';
      tip.innerHTML = html;
    } catch { tip.innerHTML = '<span class="pin-hover-note">Couldn’t load holdings.</span>'; }
    // the tooltip's own aria-live never fires — it sits on a display:none node — so read it through the shared region
    if (window.announce) announce(tip.textContent);
  }
  box.addEventListener('mouseover', (e) => { const chip = e.target.closest('.pin-chip'); if (chip) loadHold(chip); });
  box.addEventListener('focusin', (e) => { const chip = e.target.closest('.pin-chip'); if (chip) loadHold(chip); });
  // the tooltip is shown by :focus-within, so Escape dismisses it by dropping focus (WCAG 1.4.13)
  box.addEventListener('keydown', (e) => { if ((e.key === 'Escape' || e.key === 'Esc') && e.target.closest('.pin-chip')) e.target.blur(); });
  // paste-to-convict (own wall)
  box.addEventListener('submit', async (e) => {
    const form = e.target.closest('.pin-add'); if (!form) return;
    e.preventDefault();
    const msg = box.querySelector('.pin-add-msg'), inp = form.querySelector('.pin-add-input'), go = form.querySelector('.pin-add-go');
    if (!(window.AUTH && AUTH.user)) { if (window.AUTH) AUTH.open(); return; }
    const token = (inp.value || '').trim();
    if (window.SFX) SFX.play(/^0x[0-9a-fA-F]{40}$/.test(token) ? 'scan' : 'error');   // reading it on-chain — or the inline "paste a valid address"
    if (!/^0x[0-9a-fA-F]{40}$/.test(token)) { msg.textContent = '⚠️ Paste a valid 0x token contract address.'; return; }
    go.disabled = true; msg.textContent = '🔎 Reading the token on-chain…';
    try {
      const r = await fetch('/api/pins', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
      const j = await r.json().catch(() => ({}));
      if (window.SFX) SFX.play(r.ok ? 'success' : 'error');   // pinned to the wall, or the inline refusal below
      if (r.ok) { inp.value = ''; msg.textContent = ''; if (window.sendToast) sendToast('📌 ' + (j.symbol ? '$' + j.symbol : 'That token') + ' is pinned to your wall!'); if (window.sendConfetti) sendConfetti(innerWidth / 2, innerHeight / 3, { count: 40, emojiRatio: 0.5 }); document.dispatchEvent(new CustomEvent('pins:changed')); }
      else { go.disabled = false; msg.textContent = '⚠️ ' + (j.error || 'Could not pin that token.'); }
    } catch { go.disabled = false; msg.textContent = '⚠️ Could not pin that token — try again.'; if (window.SFX) SFX.play('error'); }
  });
  box.addEventListener('click', async (e) => {
    // remove ✕ (own wall) — the one way a Conviction Play is taken off (removeTap, below)
    const rm = e.target.closest('[data-pin-rm]');
    if (rm) { removeTap(rm, e, box); return; }
    // the 💎 conviction badge and the 🏘️ community tag are real links — let them navigate, don't hijack them
    if (e.target.closest('.conv-badge') || e.target.closest('.tok-comm')) return;
    // click ANYWHERE else on the chip (logo, symbol, market cap, ▲x, padding) pops up the token info
    const chip = e.target.closest('.pin-chip');
    if (chip && window.TokenModal) {
      // don't hijack a text drag-select over the chip's stats into a modal open (a real click collapses the selection first)
      const sel = window.getSelection && window.getSelection();
      if (sel && !sel.isCollapsed && chip.contains(sel.anchorNode)) return;
      const btn = chip.querySelector('[data-pin-view]');
      if (btn) btn.focus(); // opened from a dead region → focus the chip's button so the modal restores focus here (not <body>) on close
      if (window.SFX) SFX.play('open');
      TokenModal.open(chip.dataset.token, { symbol: chip.dataset.sym || (btn && btn.dataset.sym) || '', name: (btn && btn.dataset.name) || '' });
    }
  });
})();

/* A looping wall video answers to two things a plain `document.hidden ? pause : play` ignored: the
   reduced-motion setting (coming back to the tab restarted a video that setting had held) and the nav's
   ⏸ motion switch (html.motion-off, app.js) — which is the visible pause control WCAG 2.2.2 asks for, so
   the videos honour it instead of growing a second button each. */
function keepVideoHonest(v) {
  const rm = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const wanted = () => !document.hidden && !rm() && !document.documentElement.classList.contains('motion-off');
  let mo = null;
  const sync = () => {
    // a video taken off the wall (your wall style replaced or removed it) lets go of the page, and never plays again
    if (!v.isConnected) { document.removeEventListener('visibilitychange', sync); if (mo) mo.disconnect(); try { v.pause(); } catch {} return; }
    try { wanted() ? v.play() : v.pause(); } catch {}
  };
  document.addEventListener('visibilitychange', sync);
  try { mo = new MutationObserver(sync); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); } catch {}
  if (!wanted()) sync();   // motion already off when the video is built: never let the first frames roll
}

/* The wall's look, painted from its theme. Each part is painted only when it changed, so the Wall Style pop-up can repaint the
   wall after every pick without restarting a video banner or background that stayed the same; what was removed goes. */
const isVideoSrc = (s) => /\.(mp4|webm)(\?.*)?$/i.test(s || '');
function paintAccent(a) {
  const nameLine = document.getElementById('pub-name-line');
  if (a) {
    document.documentElement.style.setProperty('--accent', a);
    nameLine.style.color = a;
    nameLine.style.textShadow = '0 0 30px ' + a + '66';
  } else { document.documentElement.style.removeProperty('--accent'); nameLine.style.color = ''; nameLine.style.textShadow = ''; }
}
function paintBackground(bg, img) {
  const body = document.body;
  body.style.background = bg || '';
  body.classList.toggle('themed-page', !!(bg || img));
  let v = document.getElementById('wall-bg-video');
  if (img && isVideoSrc(img)) {
    body.style.backgroundImage = '';
    if (v && v.getAttribute('src') === img) return;   // the same video: it keeps playing where it is
    if (!v) {
      // A video background is a fixed layer BEHIND everything, never a CSS background-image (CSS
      // cannot play video). The scrim above it is what keeps wall text readable over arbitrary
      // footage — without it, contrast depends on whatever the user uploaded.
      v = document.createElement('video');
      v.id = 'wall-bg-video'; v.className = 'wall-bg-video';
      v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
      v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true'); v.preload = 'metadata';
      document.body.appendChild(v);
      const scrim = document.createElement('div');
      scrim.className = 'wall-bg-scrim'; scrim.setAttribute('aria-hidden', 'true');
      document.body.appendChild(scrim);
      // Motion sensitivity is a real accessibility need, not a preference: hold the first frame.
      try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { v.autoplay = false; v.removeAttribute('autoplay'); } } catch {}
      keepVideoHonest(v);
    }
    v.src = img;
    return;
  }
  if (v) { try { v.pause(); } catch {} v.remove(); document.querySelectorAll('.wall-bg-scrim').forEach((x) => x.remove()); }
  body.style.backgroundImage = img ? 'linear-gradient(rgba(6,8,12,0.82), rgba(6,8,12,0.9)), url(' + img + ')' : '';
}
function paintHeader(src) {
  const h = document.getElementById('header-img');
  if ((h.dataset.painted || '') === (src || '')) return;
  if (h.tagName === 'VIDEO') { try { h.pause(); } catch {} }
  if (src && isVideoSrc(src)) {
    // Swap the <img> for a muted looping <video> in place. Muted + playsinline is what lets it
    // autoplay at all on mobile; pausing when the tab is hidden keeps a background video from
    // burning battery behind another tab.
    const v = document.createElement('video');
    v.id = 'header-img'; v.className = 'wall-banner-img';
    v.src = src; v.muted = true; v.loop = true; v.autoplay = true;
    v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'metadata';
    v.setAttribute('aria-hidden', 'true'); v.dataset.painted = src;
    // Same reduced-motion hold as the background video above: an autoplaying header is motion too.
    try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { v.autoplay = false; v.removeAttribute('autoplay'); } } catch {}
    v.addEventListener('error', () => { v.hidden = true; v.dataset.broken = '1'; if (window.WallMedia) WallMedia.refresh(); }, { once: true });
    h.replaceWith(v);
    keepVideoHonest(v);
    return;
  }
  const img = document.createElement('img');
  img.id = 'header-img'; img.className = 'wall-banner-img'; img.alt = ''; img.dataset.painted = src || '';
  img.hidden = !src;
  if (src) {
    // a picture that cannot be loaded (taken down, say) leaves the branded banner showing, and nothing to open full screen
    img.addEventListener('error', () => { img.hidden = true; img.dataset.broken = '1'; if (window.WallMedia) WallMedia.refresh(); }, { once: true });
    img.src = src;
  }
  h.replaceWith(img);
}
// avatar: the wrap owns the circle; the picture shows only once it proves it loaded, the emoji otherwise
function paintAvatar(src) {
  const a = document.getElementById('pub-avatar-img'), emo = document.getElementById('pub-avatar');
  if ((a.dataset.painted || '') === (src || '')) return;
  if (a.tagName === 'VIDEO') { try { a.pause(); } catch {} }
  emo.hidden = false;
  if (src && isVideoSrc(src) && window.avatarNode) {
    // A video avatar: an <img> can't load it. The shared <video> (muted, looped, inline, no autoplay under reduced motion),
    // revealed only once it has a frame to show, exactly as the image path reveals on load.
    const v = window.avatarNode(src, 'wall-avatar-img');
    v.id = 'pub-avatar-img'; v.hidden = true; v.dataset.painted = src;
    v.addEventListener('loadeddata', () => { v.hidden = false; emo.hidden = true; }, { once: true });
    v.addEventListener('error', () => { v.hidden = true; emo.hidden = false; v.dataset.broken = '1'; }, { once: true });
    a.replaceWith(v);
    return;
  }
  const img = document.createElement('img');
  img.id = 'pub-avatar-img'; img.className = 'wall-avatar-img'; img.alt = ''; img.hidden = true; img.dataset.painted = src || '';
  if (src) {
    img.addEventListener('load', () => { img.hidden = false; emo.hidden = true; }, { once: true });
    img.addEventListener('error', () => { img.hidden = true; emo.hidden = false; img.dataset.broken = '1'; }, { once: true });
    img.src = src;
  }
  a.replaceWith(img);
  // a cached image can be complete before it is in the page, and then 'load' never fires
  if (src && img.complete && img.naturalWidth > 0) { img.hidden = false; emo.hidden = true; }
}
/* The wall's song. Browsers will not start sound until a gesture, so a blocked start waits for the visitor's next press on
   the page (armWallSong). The control stays on the page either way: anyone can pause it (WCAG 1.4.2). The site's own theme
   steps aside while the song plays, and the song steps aside for any other sound the visitor starts (a voice memo, a video
   with its sound on, the theme's own ▶). A hidden tab pauses it and picks up again on return.
   The nav's ⏸ (html.motion-off, app.js — the one switch for motion and sound) covers the song too: while it is on, the song
   never starts by itself — no start when the wall opens, no wait for a first press — and pressing it while the song plays
   pauses the song as the visitor's own pause would (so nothing picks it up again). Turning it back off starts nothing. The
   song's own ▶ still plays it whatever the switch says: that press is the visitor choosing this sound. */
let wallSongWanted = false;
let wallSongHold = false;   // a pause we asked for (tab hidden, age question) is not the visitor pressing pause
let wallSongDisarm = null;  // ends the wait for a press, while there is one
const soundPaused = () => document.documentElement.classList.contains('motion-off');
function holdWallSong(audio) {
  wallSongHold = true;
  try { audio.pause(); } catch {}
  queueMicrotask(() => { wallSongHold = false; });
}
function paintSong(src) {
  const box = document.getElementById('wall-song');
  const audio = document.getElementById('wall-song-audio');
  if (!box || !audio) return;
  if (!src) {
    if (wallSongDisarm) wallSongDisarm();
    wallSongWanted = false;
    holdWallSong(audio);
    audio.removeAttribute('src');
    try { audio.load(); } catch {}
    box.hidden = true;
    const td = document.getElementById('wall-song-takedown'); if (td) td.hidden = true;
    return;
  }
  if (audio.getAttribute('src') === src && !box.hidden) return;
  if (wallSongDisarm) wallSongDisarm();
  audio.src = src;
  box.hidden = false;
  const start = () => {
    if (soundPaused()) return;   // the nav's ⏸ is on: the song waits for its own ▶
    document.dispatchEvent(new CustomEvent('jsi:wall-song'));
    audio.play().then(() => { wallSongWanted = true; }).catch((e) => { if (e && e.name === 'NotAllowedError') armWallSong(audio); });
  };
  if (window.AGE && AGE.needed) AGE.whenOk(start);
  else start();
}
/* The press that may start a blocked song: a click or tap anywhere on the wall, or Enter or Space — the gestures a browser
   lets sound start from. Not Tab, an arrow or a modifier (someone moving through the page has not pressed anything), and
   not typing in a box. A press on the song's own control, the theme player or the nav's ⏸ (motion and sound) is a choice
   about sound in its own right: it ends the wait instead of starting the song. So does the song starting or pausing by any
   other hand — its own ▶ and ⏸ never reach the page's listeners, and a visitor who paused it has answered. */
const WALL_SONG_SOUND = '#wall-song, #music-player, #motion-btn';
function armWallSong(audio) {
  if (wallSongDisarm) wallSongDisarm();
  const fire = (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (e.type === 'keydown' && (e.repeat || (e.key !== 'Enter' && e.key !== ' ') || (t && t.closest('input, textarea, select, [contenteditable="true"]')))) return;
    cleanup();
    if (t && t.closest(WALL_SONG_SOUND)) return;
    if (soundPaused()) return;   // the ⏸ went on while it waited (another tab, a page restored with Back): no start
    document.dispatchEvent(new CustomEvent('jsi:wall-song'));
    audio.play().then(() => { wallSongWanted = true; }).catch((err) => { if (err && err.name === 'NotAllowedError' && audio.getAttribute('src')) armWallSong(audio); });
  };
  const cleanup = () => {
    document.removeEventListener('click', fire, true);
    document.removeEventListener('keydown', fire, true);
    audio.removeEventListener('play', cleanup);
    audio.removeEventListener('pause', cleanup);
    if (wallSongDisarm === cleanup) wallSongDisarm = null;
  };
  document.addEventListener('click', fire, { capture: true, passive: true });
  document.addEventListener('keydown', fire, { capture: true, passive: true });
  audio.addEventListener('play', cleanup);
  audio.addEventListener('pause', cleanup);
  wallSongDisarm = cleanup;
}
/* The nav's ⏸ pressed (here, or in another tab of this browser: app.js sends the same event). On: the wait for a press ends and
   a playing song pauses — not a hold, so the song's pause listener below takes it as the visitor's own and nothing resumes it.
   Off: nothing starts. */
document.addEventListener('jsi:sfx', (e) => {
  if (!e.detail || e.detail.on !== false) return;
  if (wallSongDisarm) wallSongDisarm();
  wallSongWanted = false;   // said here as well: a pause while the tab is hidden is not taken as the visitor's
  const audio = document.getElementById('wall-song-audio');
  if (audio && !audio.paused) { try { audio.pause(); } catch {} }
});
document.addEventListener('jsi:age-open', () => {
  const audio = document.getElementById('wall-song-audio');
  if (audio && !audio.paused) { wallSongWanted = true; holdWallSong(audio); }
});
document.addEventListener('visibilitychange', () => {
  const audio = document.getElementById('wall-song-audio');
  if (!audio || !audio.getAttribute('src')) return;
  if (document.hidden) { if (!audio.paused) holdWallSong(audio); }
  else if (wallSongWanted) audio.play().catch(() => {});
});
/* One sound at a time. The song starting (however it was started) quiets the theme and anything else playing aloud; any other
   sound the visitor starts — a voice memo, a video with its sound on — pauses the song, as the visitor pressing ⏸ would. */
const otherSound = (m) => !!m && (m.tagName === 'AUDIO' || (m.tagName === 'VIDEO' && !m.muted));
document.addEventListener('play', (e) => {
  const song = document.getElementById('wall-song-audio');
  if (!song || !e.target) return;
  if (e.target === song) {
    wallSongWanted = true;
    document.dispatchEvent(new CustomEvent('jsi:wall-song'));
    document.querySelectorAll('audio, video').forEach((m) => { if (m !== song && !m.paused && otherSound(m)) m.pause(); });
  } else if (otherSound(e.target) && !song.paused) song.pause();
}, true);
document.addEventListener('volumechange', (e) => {   // a playing video unmuted is a sound the visitor chose
  const song = document.getElementById('wall-song-audio');
  if (song && !song.paused && e.target && e.target.tagName === 'VIDEO' && !e.target.muted && !e.target.paused) song.pause();
}, true);
document.addEventListener('pause', (e) => {
  if (e.target && e.target.id === 'wall-song-audio' && !wallSongHold && !document.hidden) wallSongWanted = false;
}, true);
function applyTheme(t) {
  if (!t) return;
  paintAccent(t.accent);
  paintBackground(t.wall_bg, t.bg_img);
  paintHeader(t.header_img);
  paintAvatar(t.avatar_img);
  paintSong(t.wall_audio);
}

function paintSocials(u) {
  const soc = document.getElementById('pub-socials');
  if (!soc) return;
  // handles are server-validated to [A-Za-z0-9_.]; escaped all the same, since the Wall Style pop-up paints what was just typed
  let sh = '';
  if (u.twitter) sh += '<a class="wall-soc wall-soc-x" href="https://x.com/' + esc(u.twitter) + '" target="_blank" rel="noopener nofollow">🐦 @' + esc(u.twitter) + '</a>';
  if (u.instagram) sh += '<a class="wall-soc wall-soc-ig" href="https://instagram.com/' + esc(u.instagram) + '" target="_blank" rel="noopener nofollow">📸 @' + esc(u.instagram) + '</a>';
  soc.innerHTML = sh; soc.hidden = !sh;
}
// after a change in your Wall Style pop-up: the same painters, which touch only what changed (and clear what was removed)
function repaintWall(t) { applyTheme(t); }

// real U+2212 minus for negatives; positives stay neutral (no + / $ — voting is a signal, not money)
function fmtScore(n) { n = n | 0; return n < 0 ? '−' + Math.abs(n) : String(n); }

// SHARED post card — kept byte-identical with wall.js (only the data source differs)
function postEl(p) {
  const el = document.createElement('article');
  el.className = 'post';
  el.dataset.id = p.id;
  el.dataset.score = p.score;
  const uHref = '/u/' + encodeURIComponent(p.username);
  if (p.accent) el.style.borderColor = p.accent + '55';
  // a visitor's question with no account behind it (p.guest, /support only) has no profile to link to
  const ava = p.guest ? '<span class="post-avatar" aria-hidden="true">' + esc(p.avatar) + '</span>'
    : p.avatar_img
    ? '<a href="' + uHref + '" aria-hidden="true" tabindex="-1">' + window.avatarHTML(p.avatar_img, 'post-avatar', 'style="object-fit:cover;"') + '</a>'
    : '<a class="post-avatar" href="' + uHref + '" aria-hidden="true" tabindex="-1" style="text-decoration:none;">' + esc(p.avatar) + '</a>';
  const up = p.myVote === 1, down = p.myVote === -1, sTxt = fmtScore(p.score);
  // own posts show a read-only score (no self-voting); everyone else gets the interactive up/down arrows
  const voteHTML = p.mine
    ? '<div class="vote vote-own" role="group" aria-label="Your post · score ' + sTxt + '">' +
        '<svg class="vote-ico vote-static" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 5l6 8H4z"/></svg>' +
        '<span class="vote-score' + (p.score < 0 ? ' neg' : '') + '">' + sTxt + '</span>' +
        '<svg class="vote-ico vote-static" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15L4 7h12z"/></svg>' +
      '</div>'
    : '<div class="vote" role="group" aria-label="Score ' + sTxt + '. Upvote or downvote.">' +
        '<button class="vote-btn vote-up' + (up ? ' on' : '') + '" data-vote="up" data-sfx="tap" aria-pressed="' + up + '" aria-label="Upvote" data-tip="Votes this post up — press again to clear it">' +
          '<svg class="vote-ico" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 5l6 8H4z"/></svg></button>' +
        '<span class="vote-score' + (p.score < 0 ? ' neg' : '') + '" aria-hidden="true">' + sTxt + '</span>' +
        '<button class="vote-btn vote-down' + (down ? ' on' : '') + '" data-vote="down" data-sfx="tap" aria-pressed="' + down + '" aria-label="Downvote" data-tip="Votes this post down — press again to clear it">' +
          '<svg class="vote-ico" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 15L4 7h12z"/></svg></button>' +
        '<span class="sr-only" role="status" data-vote-status></span>' +
      '</div>';
  el.innerHTML =
    '<div class="post-head">' + ava +
      '<div><div class="who">' + (p.guest ? '<span class="handle">' + esc(p.username) + '</span><span class="post-guest" data-tip="Asked without an account: guests can ask one question an hour">guest</span>'
        : '<a class="handle" href="' + uHref + '" style="text-decoration:none;' + (p.accent ? 'color:' + esc(p.accent) : '') + '">@' + esc(p.username) + '</a>' + (window.ogBadge ? ogBadge(p.og) : '')) + '</div>' +
      '<div class="when">' + timeAgo(p.created_at) + (p.via ? ' · <span class="post-via" data-tip="Posted from ' + esc(p.via) + ' by @' + esc(p.username) + ', who let that app post to their Send Wall">📸 via ' + esc(p.via) + '</span>' : '') + '</div></div>' +
    '</div>' +
    (p.text ? '<div class="post-body">' + (window.richText ? richText(p.text, p.tokens) : esc(p.text)) + '</div>' : '') + // $TICKERs → token chips (tokentext.js)
    (p.image ? window.mediaTag(esc(p.image), esc(p.username)) : '') +
    (p.call && window.SendCall ? SendCall.widgetHTML(Object.assign(p.call, { mineOwn: p.mine })) : '') +
    '<div class="post-actions">' +
      voteHTML +
      '<span class="act-sep" aria-hidden="true"></span>' +
      '<button class="react-btn' + (p.myReactions.includes('fire') ? ' lit' : '') + '" data-react="fire" aria-label="React with fire" data-tip="Adds a fire reaction — press again to remove it">🔥 <span>' + p.reactions.fire + '</span></button>' +
      '<button class="react-btn' + (p.myReactions.includes('rocket') ? ' lit' : '') + '" data-react="rocket" aria-label="React with rocket" data-tip="Adds a rocket reaction — press again to remove it">🚀 <span>' + p.reactions.rocket + '</span></button>' +
      '<button class="react-btn" data-comments aria-expanded="false" aria-label="Show comments" data-tip="Opens or hides the comments under this post">💬 <span>' + p.comments + '</span></button>' +
      (p.mine && !p.call ? '<button class="react-btn post-del" data-del aria-label="Delete your post" data-tip="Deletes this post for good — tap again to confirm">🗑</button>' : '') + // Send Calls are final — no delete
      (!p.mine ? '<button class="react-btn post-report" data-report="post" data-report-id="' + p.id + '" aria-label="Report this post" data-tip="Reports this post to the moderators">⚑</button>' : '') +
    '</div>' +
    '<div class="comments" hidden></div>';
  return el;
}
function setVote(post, score, myVote) {
  const grp = post.querySelector('.vote');
  const up = grp.querySelector('.vote-up'), dn = grp.querySelector('.vote-down'), sc = grp.querySelector('.vote-score');
  sc.textContent = fmtScore(score); sc.classList.toggle('neg', score < 0);
  up.classList.toggle('on', myVote === 1); up.setAttribute('aria-pressed', String(myVote === 1));
  dn.classList.toggle('on', myVote === -1); dn.setAttribute('aria-pressed', String(myVote === -1));
  grp.setAttribute('aria-label', 'Score ' + fmtScore(score) + '. Upvote or downvote.');
  grp.querySelector('[data-vote-status]').textContent =
    (myVote === 1 ? 'Upvoted. ' : myVote === -1 ? 'Downvoted. ' : 'Vote cleared. ') + 'Score ' + fmtScore(score) + '.';
  post.dataset.score = score;
}

document.getElementById('feed').addEventListener('click', async (e) => {
  const post = e.target.closest('.post'); if (!post) return;
  const id = post.dataset.id;

  const vBtn = e.target.closest('[data-vote]');
  if (vBtn) {
    if (!AUTH.user) { AUTH.open(); return; }
    try {
      const j = await api('/api/posts/' + id + '/vote', { method: 'POST', body: { dir: vBtn.dataset.vote } });
      setVote(post, j.score, j.myVote);
      if (window.SFX) SFX.play(j.myVote === 1 ? 'vote' : j.myVote === -1 ? 'downvote' : 'off');   // the server counted it, up or down (or cleared it)
      vBtn.classList.remove('pop'); void vBtn.offsetWidth; vBtn.classList.add('pop');
      if (j.pointsEarned && window.showPoints) { const r = vBtn.getBoundingClientRect(); showPoints(j.pointsEarned, r.left, r.top); }
    } catch (err) { sendToast(err.message); }
    return;
  }

  const dBtn = e.target.closest('[data-del]');
  if (dBtn) {
    if (dBtn.dataset.armed) {
      try {
        await api('/api/posts/' + id, { method: 'DELETE' });
        // post.remove() detaches the focused button, which drops focus to <body> at the top of the page.
        // Pick the landing spot first: a control in the neighbouring post, else the feed itself.
        const next = post.nextElementSibling || post.previousElementSibling;
        post.remove();
        const landing = next && (next.querySelector('button, a[href]') || next);
        if (landing) { if (landing === next) next.tabIndex = -1; landing.focus(); }
        else { const f = document.getElementById('feed'); if (f) { f.tabIndex = -1; f.focus(); } }
        if (window.SFX) SFX.play('remove');
        sendToast('Unsent 🫥');
      } catch (err) { sendToast(err.message); }
    } else {
      if (window.SFX) SFX.play('warn');   // tap again to confirm
      const oldLbl = dBtn.getAttribute('aria-label');
      dBtn.dataset.armed = '1'; dBtn.textContent = 'Sure? 🗑';   // armed look: styles.css `.react-btn.post-del[data-armed]` — no inline colour
      dBtn.setAttribute('aria-label', 'Confirm delete — tap again within 4 seconds'); // the arm state must be perceivable without sight
      if (window.announce) announce('Tap delete again to confirm. Expires in 4 seconds.');
      setTimeout(() => { delete dBtn.dataset.armed; dBtn.textContent = '🗑'; if (oldLbl) dBtn.setAttribute('aria-label', oldLbl); else dBtn.removeAttribute('aria-label'); }, 4000);
    }
    return;
  }

  const rBtn = e.target.closest('[data-react]');
  if (rBtn) {
    if (!AUTH.user) { AUTH.open(); return; }
    try {
      const j = await api('/api/posts/' + id + '/react', { method: 'POST', body: { kind: rBtn.dataset.react } });
      rBtn.classList.toggle('lit', j.on);
      rBtn.querySelector('span').textContent = j.count;
      if (window.SFX) SFX.play(j.on ? 'like' : 'unlike');
      if (j.on) { const r = rBtn.getBoundingClientRect(); sendConfetti(r.left + r.width / 2, r.top, { count: 10, emojiRatio: 1 }); if (j.pointsEarned && window.showPoints) showPoints(j.pointsEarned, r.left, r.top); }
    } catch (err) { sendToast(err.message); }
    return;
  }
  const cBtn = e.target.closest('[data-comments]');
  if (cBtn) {
    const zone = post.querySelector('.comments');
    const open = !zone.hidden;
    zone.hidden = open;
    cBtn.setAttribute('aria-expanded', String(!open));
    if (!open) await renderComments(post, id);
  }
});

async function renderComments(post, id) {
  const zone = post.querySelector('.comments');
  zone.innerHTML = '<p class="modal-note">loading…</p>';
  try {
    const j = await api('/api/posts/' + id + '/comments');
    zone.innerHTML = '';
    for (const c of j.comments) {
      const d = document.createElement('div');
      d.className = 'comment';
      const cAva = c.avatar_img ? window.avatarHTML(c.avatar_img, 'c-ava', 'style="width:22px; height:22px; border-radius:50%; object-fit:cover;"') : '<span class="c-ava" aria-hidden="true">' + esc(c.avatar) + '</span>';
      d.innerHTML = cAva + '<div><a class="c-who" href="/u/' + encodeURIComponent(c.username) + '" style="text-decoration:none;">@' + esc(c.username) + '</a>' + (window.ogBadge ? ogBadge(c.og) : '') + ' <span class="c-text">' + (window.richText ? richText(c.text, c.tokens) : esc(c.text)) + '</span></div>';
      zone.appendChild(d);
    }
    if (!j.comments.length) zone.innerHTML = '<p class="modal-note">no comments yet — start it off 👇</p>';
    if (AUTH.user) {
      const form = document.createElement('form');
      form.className = 'comment-form';
      form.innerHTML = '<input class="addr-input" maxlength="300" placeholder="add a comment…" aria-label="Write a comment"><button class="btn btn-primary btn-sm" type="submit" data-tip="Adds your comment under this post">Reply</button>';
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const input = form.querySelector('input');
        if (!input.value.trim()) return;
        try {
          const cj = await api('/api/posts/' + id + '/comments', { method: 'POST', body: { text: input.value } });
          input.value = '';
          if (window.SFX) SFX.play('send');   // the comment went out
          await renderComments(post, id);
          const n = post.querySelector('[data-comments] span');
          n.textContent = Number(n.textContent) + 1;
          if (cj.pointsEarned && window.showPoints) showPoints(cj.pointsEarned);
        } catch (err) { sendToast(err.message); }
      });
      zone.appendChild(form);
    }
  } catch { zone.innerHTML = '<p class="modal-note">could not load comments</p>'; }
}

/* Frens (owner, 2026-12-04: "Make all follows Frens and have people send a Fren request to people"): one button that asks,
   accepts, takes a request back or unfrens (the last two ask for a second tap), then Message and Rocket beside it */
let frenNow = 'none';
const FREN_UI = {
  none: ['＋ Add Fren', 'Sends them a Fren request; once they accept, you’re Frens and their posts show in your Frens feed'],
  requested: ['⏳ Requested', 'Your Fren request is waiting for them; press to take it back'],
  incoming: ['✓ Accept Fren', 'They asked to be Frens: press to accept'],
  frens: ['🤝 Frens', 'You’re Frens; press to unfren'],
};
function setFollowUI(state, frens) {
  frenNow = FREN_UI[state] ? state : 'none';
  const btn = document.getElementById('follow-btn');
  btn.classList.toggle('on', frenNow === 'frens');
  btn.classList.toggle('is-frens', frenNow === 'frens');
  btn.classList.toggle('is-requested', frenNow === 'requested');
  btn.textContent = FREN_UI[frenNow][0]; btn.dataset.tip = FREN_UI[frenNow][1]; delete btn.dataset.armed;
  btn.setAttribute('aria-pressed', String(frenNow === 'frens' || frenNow === 'requested'));
  if (frens != null) document.getElementById('st-frens').textContent = frens;
}
// the press itself only taps: the Fren sound comes once the server has answered
document.getElementById('follow-btn').dataset.sfx = 'tap';
document.getElementById('follow-btn').addEventListener('click', async () => {
  if (!AUTH.user) { AUTH.open(); return; }
  const btn = document.getElementById('follow-btn');
  const action = { none: 'request', incoming: 'accept', requested: 'cancel', frens: 'remove' }[frenNow];
  if ((action === 'cancel' || action === 'remove') && !btn.dataset.armed) {
    btn.dataset.armed = '1'; btn.textContent = action === 'remove' ? 'Tap again to unfren' : 'Tap again to take it back';
    setTimeout(() => { if (btn.dataset.armed) setFollowUI(frenNow); }, 4000);
    return;
  }
  try {
    const j = await api('/api/users/' + encodeURIComponent(uname) + '/fren', { method: 'POST', body: { action } });
    setFollowUI(j.fren, j.frens);
    const r = btn.getBoundingClientRect();
    if (j.fren === 'frens') {
      if (window.SFX) SFX.play('follow');
      sendConfetti(r.left + r.width / 2, r.top, { count: 26, emojiRatio: 0.5 });
      sendToast('You and @' + uname + ' are Frens now 🤝');
    } else if (j.fren === 'requested') { if (window.SFX) SFX.play('follow'); sendToast('Fren request sent to @' + uname + ' 🤝'); }
    else { if (window.SFX) SFX.play('unfollow'); sendToast(action === 'remove' ? 'You’re no longer Frens' : 'Fren request taken back'); }
    if (j.pointsEarned && window.showPoints) showPoints(j.pointsEarned, r.left, r.top);
  } catch (err) { sendToast(err.message); setFollowUI(frenNow); }
});
document.getElementById('msg-btn').addEventListener('click', (e) => { if (!AUTH.user) { e.preventDefault(); AUTH.open(); } });
/* ═══ deep links: /u/<name>#p<id> ════════════════════════════════════════════════════════
   wall.js has had this since Send Calls could be linked; the public wall never did, so a link to a
   specific post opened the top of that person's wall and left the reader to find it. The same three
   pieces, kept deliberately identical in behaviour: scroll to it, flash it, and if it is not in the
   loaded page, fetch that one post and put it at the top rather than paging blindly until it appears.
   A post that no longer exists, or that the reader may not see, says so instead of failing silently —
   a notification row outlives the post it points at. */
function flashPost(el) {
  if (!el) return;
  el.classList.remove('post-flash'); void el.offsetWidth; el.classList.add('post-flash');
  el.scrollIntoView({ behavior: (window.prefersReduced && prefersReduced()) ? 'auto' : 'smooth', block: 'center' });
}
async function focusPost(id) {
  const feed = document.getElementById('feed');
  if (!id || !feed) return;
  let el = feed.querySelector('.post[data-id="' + id + '"]');
  if (!el) {
    try {
      const j = await api('/api/posts/' + id);
      if (j && j.post) {
        el = postEl(j.post);
        feed.prepend(el);
        if (window.SendCall) { SendCall.wire(feed); SendCall.live(feed); SendCall.observe(feed); }
      }
    } catch {
      // 404 covers both "deleted" and "you may not see this" — the server does not distinguish, and neither should we
      sendToast('That post is gone — it was deleted, or it is not one you can see.');
      return;
    }
  }
  if (el) setTimeout(() => flashPost(el), 60);
}
function focusFromHash() { const m = /^#p(\d+)$/.exec(location.hash || ''); if (m) focusPost(Number(m[1])); }
window.addEventListener('hashchange', focusFromHash);

/* ═══ alerts: "tell me when they post" ═══════════════════════════════════════════════════════════════
   Deliberately not folded into Frens. Being Frens is a mutual signal that puts someone in your feed; an
   alert is a private preference that rings your bell, and the two want different answers often enough
   that one button cannot serve both. The target is never told, exactly as with a mute. */
function alertedNames() {
  const a = (window.AUTH && AUTH.user && Array.isArray(AUTH.user.alerts)) ? AUTH.user.alerts : [];
  return new Set(a.map(n => String(n).toLowerCase()));
}
function setAlertUI(on) {
  const btn = document.getElementById('alert-btn'); if (!btn) return;
  /* A muted author is never fanned out to, so an alert on one would be a switch that turns on and never
     rings. The server refuses it; the button says why up front rather than letting someone press a
     control that cannot work. */
  const muted = !!(window.MUTES && MUTES.has && MUTES.has(uname));
  btn.classList.toggle('on', !!on && !muted);
  btn.disabled = muted;
  btn.textContent = muted ? '🔕 Muted' : (on ? '🔔 Alerts on' : '🔔 Alerts');
  btn.setAttribute('aria-pressed', String(!!on && !muted));
  // the label carries the state for a screen reader; the title carries the consequence for everyone else
  btn.title = muted
    ? 'You have muted @' + uname + '. Unmute them to be able to set alerts — alerts from a muted account would never arrive.'
    : on
      ? 'You get a notification when @' + uname + ' posts or makes a Send Call. They are not told. Press to turn it off.'
      : 'Get a notification when @' + uname + ' posts or makes a Send Call. Private — they are never told.';
}
// muting from the Moderation menu drops the subscription server-side; keep the button honest without a reload
document.addEventListener('mutes:change', () => {
  const btn = document.getElementById('alert-btn');
  if (btn && !btn.hidden) setAlertUI(alertedNames().has(String(uname).toLowerCase()));
});
const alertBtn = document.getElementById('alert-btn');
if (alertBtn) alertBtn.dataset.sfx = 'tap';   // as Follow: the on / off sounds once the server has answered, not from the stale aria-pressed
if (alertBtn) alertBtn.addEventListener('click', async () => {
  if (!AUTH.user) { AUTH.open(); return; }
  const on = alertBtn.getAttribute('aria-pressed') === 'true';
  alertBtn.disabled = true;
  try {
    const j = await api('/api/alerts/' + encodeURIComponent(uname), { method: on ? 'DELETE' : 'POST' });
    if (AUTH.user) AUTH.user.alerts = Array.isArray(j.alerts) ? j.alerts : [];
    setAlertUI(j.alerted);
    if (window.SFX) SFX.play(j.alerted ? 'on' : 'off');
    sendToast(j.alerted
      ? '🔔 Alerts on for @' + uname + ' — they are not told'
      : '🔕 Alerts off for @' + uname);
    if (window.announce) announce(j.alerted ? 'Alerts on for ' + uname : 'Alerts off for ' + uname);
  } catch (err) { sendToast(err.message); }
  finally { alertBtn.disabled = false; }
});

/* ⚑ Report: the wall itself — its pictures, bio or song — to the moderators, by its @name (the page has no account number).
   Someone else's wall only; signed out, it opens sign-in as every report control does. */
const reportWallBtn = document.getElementById('report-wall-btn');
if (reportWallBtn) reportWallBtn.addEventListener('click', async () => {
  if (!(window.AUTH && AUTH.user)) { if (window.AUTH && AUTH.open) AUTH.open(); return; }
  const reason = window.prompt('Why are you reporting @' + uname + '’s wall — its pictures, bio or song? (optional — a sentence helps the moderators)');
  if (reason === null) return;
  reportWallBtn.disabled = true;
  try {
    const j = await api('/api/report', { method: 'POST', body: { kind: 'user', username: uname, reason: String(reason).slice(0, 500) } });
    sendToast(j.already ? 'You already reported this wall — thanks, it is in the queue' : '⚑ Reported. A moderator will look at it.');
    reportWallBtn.setAttribute('aria-pressed', 'true');
    reportWallBtn.textContent = '⚑ Reported';
  } catch (err) { sendToast('⚠️ ' + err.message); }
  finally { reportWallBtn.disabled = false; }
});
/* 🧹 Take down song: a moderator, on the wall itself, sends the takedown the admin queue has always had for an upload
   (POST /api/admin/takedown kind 'upload'): the song and its file go, its owner is told, the reports on the wall close. */
const songTakedown = document.getElementById('wall-song-takedown');
if (songTakedown) songTakedown.addEventListener('click', async () => {
  const song = document.getElementById('wall-song-audio');
  const src = (song && song.getAttribute('src')) || '';
  const name = src.startsWith('/uploads/') ? src.slice('/uploads/'.length) : '';
  if (!name) return;
  const note = window.prompt('Take down @' + uname + '’s wall song? A note for its owner (optional, shown in their notification):');
  if (note === null) return;
  songTakedown.disabled = true;
  try {
    await api('/api/admin/takedown', { method: 'POST', body: { kind: 'upload', name, note } });
    paintSong(null);
    sendToast('🧹 Song taken down — its owner is told');
    if (window.SFX) SFX.play('remove');
  } catch (err) { sendToast('⚠️ ' + err.message); }
  finally { songTakedown.disabled = false; }
});

document.getElementById('share-btn').addEventListener('click', async () => {
  const url = location.origin + '/u/' + encodeURIComponent(uname);
  try {
    await navigator.clipboard.writeText(url);
    sendToast('Wall link copied 🔗 — go spread it');
    sendConfetti(innerWidth / 2, innerHeight / 3, { count: 18, emojiRatio: 0.5 });
  } catch { sendToast(url); }
});

async function loadPage() {
  if (!uname) { document.getElementById('notfound').style.display = ''; document.getElementById('who-hero').hidden = true; return; }
  try {
    const j = await api('/api/users/' + encodeURIComponent(uname));
    const u = j.user;
    if (u.username && u.username !== uname) {
      uname = u.username;
      try { if (location.pathname.startsWith('/u/')) history.replaceState(history.state, '', '/u/' + encodeURIComponent(u.username) + location.search + location.hash); } catch {}
    }
    /* The <head> is the server's: /u/<name> arrives with its final <title>, description, canonical, og:* and
       JSON-LD already written for this sender. Nothing here rewrites them, so the page Google renders keeps
       the same head the server sent. */
    document.getElementById('pub-avatar').textContent = u.avatar;
    document.getElementById('pub-username').textContent = u.username;
    const nl = document.getElementById('pub-name-line'); // permanent OG badge in the header, next to the @name
    if (nl) { const old = nl.querySelector('.og-badge'); if (old) old.remove(); if (u.og && window.ogBadge) nl.insertAdjacentHTML('beforeend', ' ' + ogBadge(u.og)); }
    document.getElementById('pub-bio').textContent = u.bio || 'here to send it 🚀';
    paintSocials(u);
    if (window.WallCheckin) WallCheckin.paint(!!u.isMe); // daily check-in card (own wall only)
    renderPins(u); // "Conviction Plays" pinned tokens
    document.getElementById('st-posts').textContent = u.posts;
    document.getElementById('st-frens').textContent = u.frens;
    document.getElementById('st-fires').textContent = u.reactionsReceived;
    document.getElementById('pub-joined').textContent = new Date(u.joined).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    if (u.level != null) {
      const lvl = document.getElementById('pub-level');
      lvl.textContent = '⭐ Lvl ' + u.level + ' · ' + (u.title || '') + (u.rank ? ' · #' + u.rank : '');
      lvl.hidden = false;
    }
    if (u.diamond) {
      const dia = document.getElementById('pub-diamond');
      dia.textContent = u.diamond.emoji + ' ' + u.diamond.name + ' · Diamond Lv ' + u.diamond.level;
      dia.hidden = false;
    }
    applyTheme(u.theme);
    const isMod = !!(window.AUTH && AUTH.user && AUTH.user.admin);
    if (reportWallBtn) reportWallBtn.hidden = !!u.isMe;
    if (songTakedown) songTakedown.hidden = !(isMod && !u.isMe && u.theme && u.theme.wall_audio);
    if (window.WallMedia) WallMedia.set(u);   // the picture and the banner open full screen; on your own wall, with your Wall Style
    if (u.isMe) {
      document.getElementById('edit-btn').hidden = false;
      // post like X, right from your own wall
      document.getElementById('pc-avatar').textContent = u.avatar;
      const pch = document.getElementById('pc-handle'); pch.textContent = u.username;
      if (u.og && window.ogBadge) pch.insertAdjacentHTML('afterend', ogBadge(u.og));
      document.getElementById('profile-composer').hidden = false;
    } else {
      document.getElementById('follow-btn').hidden = false; setFollowUI(u.fren, u.frens);
      const mb = document.getElementById('msg-btn'), rb = document.getElementById('rocket-btn');
      mb.hidden = false; mb.href = '/messages?with=' + encodeURIComponent(u.username);
      rb.hidden = false; rb.dataset.rocketTo = u.username;
      // signed-out visitors see the button too — pressing it opens sign-in rather than hiding the feature
      const ab = document.getElementById('alert-btn');
      if (ab) { ab.hidden = false; setAlertUI(alertedNames().has(String(uname).toLowerCase())); }
    }
    const f = await api('/api/posts?user=' + encodeURIComponent(uname));
    const feed = document.getElementById('feed');
    feed.innerHTML = '';
    for (const p of f.posts) feed.appendChild(postEl(p));
    if (window.SendCall) { SendCall.wire(feed); SendCall.live(feed); SendCall.observe(feed); }
    focusFromHash();   // a notification links to /u/<name>#p<id> — land on the post, not the top of the wall
    document.getElementById('empty').style.display = f.posts.length ? 'none' : '';
    setupCallTabs(u); // Send Calls tab + leaderboard
  } catch {
    if (window.WallCheckin) WallCheckin.paint(false);
    document.getElementById('who-hero').hidden = true;
    document.getElementById('notfound').style.display = '';
  }
}
/* own-wall composer — post like X, right from your profile */
(function setupComposer() {
  const ta = document.getElementById('pc-text');
  if (!ta) return;
  const pcCount = document.getElementById('pc-count');
  /* The visible counter stays aria-hidden for good: flipping aria-hidden never announced anything. The limit
     is described up front by #pc-hint (u.html), and the shared polite region says "20 left" and "limit
     reached" once per crossing — not on every keystroke, which would talk over the typing. */
  let pcBand = 'ok';
  const setPcCount = (n) => {
    pcCount.textContent = n;
    const band = n <= 0 ? 'full' : n <= 20 ? 'low' : 'ok';
    if (band !== pcBand && band !== 'ok' && window.announce) announce(band === 'full' ? '0 characters left, limit reached.' : n + ' characters left.');
    pcBand = band;
  };
  ta.addEventListener('input', () => setPcCount(500 - ta.value.length));
  let pcImg = null;
  const pcImgEl = document.getElementById('pc-img'), pcStatus = document.getElementById('pc-status');
  const clearPcMedia = () => { pcImg = null; pcImgEl._attachGen = (pcImgEl._attachGen || 0) + 1; pcImgEl.value = ''; window.setMediaPreview(document.getElementById('pc-preview'), null); };
  /* The same recorder as the site-wide composer and the Send Wall's. */
  if (window.VoiceMemo) VoiceMemo.wire({
    btn: document.getElementById('pc-voice'),
    previewEl: document.getElementById('pc-preview'),
    live: pcStatus || null,
    onClear: clearPcMedia,
    onStatus: (m) => { if (pcStatus) pcStatus.textContent = m; },
    onAttached: (url) => { pcImg = url; },
  });
  pcImgEl.addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const btn = document.getElementById('pc-publish'); btn.disabled = true;
    const r = await window.guardedAttach(e.target, f, document.getElementById('pc-preview'), clearPcMedia, m => { if (pcStatus) pcStatus.textContent = m; });
    btn.disabled = false;
    if (r && r.skip) return;
    if (!r) { clearPcMedia(); return; }
    pcImg = r.url;
    if (window.SFX) SFX.play('success');   // uploaded and attached, ready to send
  });
  document.getElementById('pc-publish').addEventListener('click', async () => {
    const text = ta.value.trim();
    if (pcImgEl._busy) { sendToast('Hang on — still uploading your media ⏳'); return; }
    if (!text && !pcImg) { sendToast('Say something or drop a meme first 🤌'); return; }
    const btn = document.getElementById('pc-publish'); btn.disabled = true;
    try {
      const j = await api('/api/posts', { method: 'POST', body: { text, image: pcImg } });
      ta.value = ''; setPcCount(500); if (pcStatus) pcStatus.textContent = '';
      pcImg = null; window.setMediaPreview(document.getElementById('pc-preview'), null);
      document.getElementById('pc-img').value = '';
      document.getElementById('feed').prepend(postEl(j.post));
      document.getElementById('empty').style.display = 'none';
      const st = document.getElementById('st-posts'); if (st) st.textContent = Number(st.textContent) + 1;
      if (window.SFX) SFX.play('send');   // the post went out
      sendConfetti(innerWidth / 2, 240, { count: 46, emojiRatio: 0.4 });
      sendToast('SENT! 🚀');
      if (j.pointsEarned && window.showPoints) showPoints(j.pointsEarned);
    } catch (err) { sendToast(err.message); }
    btn.disabled = false;
  });
})();

// a post made from the global compose FAB lands live on your own wall too
document.addEventListener('post:created', (e) => {
  const feed = document.getElementById('feed');
  if (e.detail && feed && uname && e.detail.username && e.detail.username.toLowerCase() === uname.toLowerCase()) {
    feed.prepend(postEl(e.detail));
    document.getElementById('empty').style.display = 'none';
    const st = document.getElementById('st-posts'); if (st) st.textContent = Number(st.textContent) + 1;
  }
});

/* The wall loads once per account: sign in or out, or switch, and it loads again. The same account refreshed (the nav's own
   picture after a new emoji in your Wall Style) must not run the whole wall load a second time. */
let wallLoadedFor = null;
window.onAuthReady = function (user) {
  const who = user ? String(user.username || '') : '';
  if (who === wallLoadedFor) return;
  wallLoadedFor = who;
  loadPage();
};

/* ===== Send Calls tab + leaderboard on the public wall ===== */
const _lbWindows = [['24h', '24h'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['all', 'All time']];
const _xf = (x, d) => (x == null || !isFinite(x)) ? '—' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d == null ? 2 : d) + 'x';
function setupCallTabs(u) {
  const tabs = [...document.querySelectorAll('.wall-tab')];
  if (!tabs.length) return;
  const panels = { posts: document.getElementById('panel-posts'), calls: document.getElementById('panel-calls'), lb: document.getElementById('panel-lb') };
  function activate(name) {
    tabs.forEach(t => { const on = t.dataset.tab === name; t.classList.toggle('active', on); t.setAttribute('aria-selected', String(on)); });
    Object.keys(panels).forEach(k => { if (panels[k]) panels[k].hidden = k !== name; });
    if (name === 'calls') loadCalls(u);            // re-fetch each time so a just-made call shows without a full reload
    if (name === 'lb') loadLeaderboard('all');
  }
  tabs.forEach(t => t.addEventListener('click', () => activate(t.dataset.tab)));
  // ←/→/Home/End on the role=tablist are handled by the shared delegated handler in app.js (a local handler here double-fired)
  const lbHelp = document.getElementById('lb-help');
  if (lbHelp) lbHelp.addEventListener('click', () => { const ex = document.getElementById('lb-explain'); const open = ex.hidden; ex.hidden = !open; lbHelp.setAttribute('aria-expanded', String(open)); });
}
async function loadCalls(u) {
  const statsEl = document.getElementById('sc-stats'), listEl = document.getElementById('sc-list');
  statsEl.innerHTML = '<div class="sc-stat-load">Loading Send Calls…</div>';
  try {
    const j = await api('/api/calls?user=' + encodeURIComponent(uname));
    const s = j.stats;
    statsEl.innerHTML = s.count
      ? '<div class="sc-stat"><b>' + s.count + '</b><i>Calls made</i></div>' +
        '<div class="sc-stat"><b class="' + (s.bestX > 0 ? 'sc-up' : '') + '">' + _xf(s.bestX) + '</b><i>Best ' + (s.bestGrade ? s.bestGrade.emoji : '') + '</i></div>' +
        '<div class="sc-stat"><b>' + _xf(s.totalX, 1) + '</b><i>Total Xs</i></div>' +
        '<div class="sc-stat"><b>' + s.hits + '</b><i>2x+ hits</i></div>'
      : '';
    if (!s.count) { listEl.innerHTML = '<div class="empty-wall"><div style="font-size:max(var(--text-floor), 2.5rem);" aria-hidden="true">📣</div><p>' + (u.isMe ? 'No Send Calls yet — head to the <a href="/newpairs">Scanner</a> and call a token! 🚀' : '@' + esc(u.username) + ' hasn’t made any Send Calls yet.') + '</p></div>'; return; }
    listEl.innerHTML = s.calls.map(c => SendCall.widgetHTML(Object.assign(c, { mineOwn: u.isMe }))).join('');
    if (window.SendCall) { SendCall.wire(listEl); SendCall.live(listEl); SendCall.observe(listEl); }
  } catch { statsEl.innerHTML = ''; listEl.innerHTML = '<div class="empty-wall"><p>Couldn’t load Send Calls.</p></div>'; }
}
async function loadLeaderboard(win) {
  win = win || 'all';
  const winEl = document.getElementById('lb-windows'), listEl = document.getElementById('lb-list');
  winEl.innerHTML = _lbWindows.map(w => '<button class="lb-win' + (w[0] === win ? ' active' : '') + '" type="button" data-sfx="select" data-tip="Ranks Send Callers over this time window" data-win="' + w[0] + '" aria-pressed="' + (w[0] === win) + '">' + w[1] + '</button>').join('');
  winEl.querySelectorAll('.lb-win').forEach(b => b.addEventListener('click', () => loadLeaderboard(b.dataset.win)));
  listEl.innerHTML = '<li class="lb-load">Loading…</li>';
  try {
    const j = await api('/api/calls/leaderboard?window=' + win);
    if (!j.top.length) { listEl.innerHTML = '<li class="lb-empty">No Send Calls in this window yet — be the first! 🚀</li>'; return; }
    listEl.innerHTML = j.top.map(t => {
      const ava = t.avatar_img ? window.avatarHTML(t.avatar_img, 'lb-ava') : '<span class="lb-ava lb-ava-emo" aria-hidden="true">' + esc(t.avatar) + '</span>';
      return '<li class="lb-row' + (t.rank <= 3 ? ' lb-top' : '') + '"><span class="lb-rank">' + t.rank + '</span>' + ava +
        '<a class="lb-name" href="/u/' + encodeURIComponent(t.username) + '" style="' + (t.accent ? 'color:' + esc(t.accent) : '') + '">@' + esc(t.username) + '</a>' + (window.ogBadge ? ogBadge(t.og) : '') +
        '<span class="lb-grade" title="Best call">' + (t.bestGrade ? t.bestGrade.emoji : '') + '</span>' +
        '<span class="lb-x"><b>' + _xf(t.totalX, 1) + '</b><i>' + t.calls + ' call' + (t.calls === 1 ? '' : 's') + ' · best ' + _xf(t.bestX, 1) + '</i></span></li>';
    }).join('');
  } catch { listEl.innerHTML = '<li class="lb-empty">Couldn’t load the leaderboard.</li>'; }
}

/* ===== Daily check-in — own wall only =====
 * Showing up is something you DO: the daily Send Power bonus used to land silently on page load,
 * now it's an explicit tap. Server (POST /api/checkin) allows one check-in every 24 hours, counted from the
 * last one, and a tap inside that window is harmless — { already, awarded, checkedInToday, nextAt }. Rendered
 * into #checkin by WallCheckin.paint(isMe),
 * which loadPage() calls with the server's own u.isMe. Styles live in /checkin.css. */
(function wallCheckin() {
  const host = document.getElementById('checkin');
  if (!host) return;

  const signedIn = () => !!(window.AUTH && AUTH.user);
  const say = (t) => { if (window.announce) window.announce(t); };
  const toast = (m) => { if (window.sendToast) sendToast(m); };
  const nf = (n) => Number(n || 0).toLocaleString('en-US');

  let timer = null, io = null, onScreen = true, shown = false;

  /* ---------- when the next check-in opens: 24 hours after the last, from the server's own stamp ---------- */
  function nextResetMs() {
    const t = window.AUTH && AUTH.user && Number(AUTH.user.nextCheckinAt);
    return t > 0 ? t : Date.now();   // unknown (an older server, a stale copy): offer it now, the server decides
  }
  function clockText(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    const p = (n) => (n < 10 ? '0' : '') + n;
    return h + 'h ' + p(m) + 'm ' + p(ss) + 's';
  }

  /* ---------- the two states ---------- */
  function renderReady() {
    stopTick();
    host.innerHTML =
      '<div class="card ci-card">' +
        '<div class="ci-head"><span class="ci-emoji" aria-hidden="true">📅</span>' +
        '<h2 class="ci-title">Daily check-in</h2></div>' +
        '<button class="btn btn-primary ci-btn" type="button" id="ci-go" data-tip="Claims the check-in Send Power bonus — once every 24 hours">✅ Check in</button>' +
        '<p class="ci-note">Claims the check-in <b>Send Power</b> bonus — multiplied by your boosts. Free, once every 24 hours.</p>' +
        '<p class="ci-msg" id="ci-msg" role="status"></p>' +
      '</div>';
    host.hidden = false;
    shown = true;
  }
  function renderDone() {
    host.innerHTML =
      '<div class="card ci-card ci-card-done">' +
        '<div class="ci-done" id="ci-done" tabindex="-1">' +
          '<div class="ci-head"><span class="ci-emoji" aria-hidden="true">✅</span>' +
          '<h2 class="ci-title">Checked in</h2></div>' +
          '<p class="ci-note">The check-in <b>Send Power</b> bonus is in the bag. The next one opens 24 hours after this one. 🚀</p>' +
          '<p class="ci-next">Next check-in in <span class="ci-clock" id="ci-clock">…</span> <span class="ci-utc">(24 hours after your last check-in)</span></p>' +
        '</div>' +
      '</div>';
    host.hidden = false;
    shown = true;
    tick();   // paint the clock before the first interval fires
    watch();  // …then run it only while visible + on screen
  }

  /* ---------- the countdown ticker: only while the tab is visible AND the card is on screen ---------- */
  function tick() {
    const clock = host.querySelector('#ci-clock');
    if (!clock) { stopTick(); return; }
    const ms = nextResetMs() - Date.now();
    if (ms <= 0) { // the 24 hours passed while the page sat open — offer the check-in again
      stopTick();
      if (window.AUTH && AUTH.user) { AUTH.user.checkedInToday = false; AUTH.user.nextCheckinAt = null; }
      renderReady();
      say('A new check-in is available.');
      return;
    }
    clock.textContent = clockText(ms);
  }
  // tick() itself repaints on a UTC rollover, which removes #ci-clock — so re-check before arming the interval,
  // or a stray timer keeps firing against a card that no longer has a countdown in it.
  function startTick() {
    if (timer) return;
    tick();
    if (host.querySelector('#ci-clock')) timer = setInterval(tick, 1000);
  }
  function stopTick() { if (timer) { clearInterval(timer); timer = null; } }
  function sync() {
    if (!document.hidden && onScreen && host.querySelector('#ci-clock')) startTick();
    else stopTick();
  }
  function watch() {
    if (!io) {
      if ('IntersectionObserver' in window) {
        io = new IntersectionObserver((ents) => { onScreen = ents.some(e => e.isIntersecting); sync(); });
        io.observe(host);
      } else onScreen = true; // no IO → visibility alone gates the interval
    }
    sync();
  }
  document.addEventListener('visibilitychange', sync);

  /* ---------- checking in ---------- */
  async function go(btn) {
    if (!signedIn()) { if (window.AUTH && AUTH.open) AUTH.open(); return; }
    const label = btn.innerHTML;
    const r = btn.getBoundingClientRect();              // grab the spot BEFORE the button is replaced
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    // must be read BEFORE the disable below: disabling the focused button throws focus to <body>, and then
    // "was the user's focus in this card?" can only ever answer no.
    const keepFocus = host.contains(document.activeElement);
    const msg0 = host.querySelector('#ci-msg');
    if (msg0) msg0.textContent = '';
    btn.disabled = true;
    btn.innerHTML = '⏳ Checking in…';
    let j;
    try {
      j = await window.api('/api/checkin', { method: 'POST' });
    } catch (err) {
      const why = (err && err.message) || 'Could not check in — try again in a moment.';
      // The card can be repainted while the request is in flight (a wall reload, or the UTC rollover), which
      // detaches the nodes we captured. Re-query: a 403 explaining a read-only account must never vanish.
      const live = host.querySelector('#ci-go'), msg = host.querySelector('#ci-msg');
      if (live) { live.disabled = false; live.innerHTML = label; }
      if (msg && window.SFX) SFX.play('error');   // the inline message; the toast below buzzes by itself
      if (msg) msg.textContent = '⚠️ ' + why;
      else toast('⚠️ ' + why);
      return;
    }
    const awarded = Math.max(0, Math.round(Number(j && j.awarded) || 0));
    if (window.AUTH && AUTH.user) { AUTH.user.checkedInToday = true; if (j && j.nextAt > 0) AUTH.user.nextCheckinAt = Number(j.nextAt); }
    renderDone();
    if (keepFocus) { const d = host.querySelector('#ci-done'); if (d) d.focus(); } // never drop focus to <body>
    if (awarded > 0) {
      if (window.SFX) SFX.play('coin');   // the daily check-in paid out
      // showPoints() adds to AUTH.user.points AND fires 'points:changed' for the nav badge
      if (window.showPoints) showPoints(awarded, cx, cy);
      else {
        if (window.AUTH && AUTH.user) AUTH.user.points = (AUTH.user.points || 0) + awarded;
        document.dispatchEvent(new CustomEvent('points:changed'));
      }
      if (window.sendConfetti) sendConfetti(cx, cy, { count: 52, emojiRatio: 0.5 });
      // #toast-zone is itself role="status" aria-live="polite", so a toast IS the announcement — adding say()
      // here would read the same news to a screen reader twice.
      toast('✅ Checked in! You earned ' + nf(awarded) + ' Send Power 🪙');
    } else if (j && j.already) {
      toast('✅ Already checked in — the next one opens in ' + clockText(Math.max(0, (Number(j.nextAt) || Date.now()) - Date.now())));
    } else {
      // a real first check-in that paid 0: the rolling 24-hour earning ceiling was already spent. The
      // server still stamped it, so "already checked in" would be untrue and the reason would go unsaid.
      if (window.SFX) SFX.play('success');   // checked in, nothing to pay
      toast('✅ Checked in — you had already hit your 24-hour Send Power ceiling, so this one paid nothing. It still counts as checked in.');
    }
  }
  host.addEventListener('click', (e) => { const b = e.target.closest('#ci-go'); if (b && !b.disabled) go(b); });

  /* ---------- entry point (called by loadPage with the server's u.isMe) ---------- */
  function paint(isMe) {
    if (!isMe || !signedIn()) { // someone else's wall, signed out, or a 404 → render nothing at all
      stopTick();
      if (shown || host.innerHTML) { host.innerHTML = ''; shown = false; }
      host.hidden = true;
      return;
    }
    if (AUTH.user.checkedInToday) renderDone(); else renderReady();
  }
  document.addEventListener('auth:change', () => { if (!signedIn()) paint(false); }); // clear it the instant you sign out
  window.WallCheckin = { paint };
})();

/* ===== The profile picture and the banner, full screen — and on your own wall, your Wall Style =====
   Owner, 2026-10-15: "Allow a user to pull up a full screen size view of a profile picture and banner by clicking on it, if it's
   someone's own profile, allow them to edit it directly from the full view, take the user to a pop up menu that is the wall
   style settings that a user can edit all of his send wall profile setting at once."
   - Anyone: a press on the picture (a photo, a video, or the emoji) or on the banner (when there is one) opens it full screen
     in FullView (app.js), at its own shape, never cropped.
   - Your own wall: the full view has "🎨 Edit wall style", which turns the same pop-up into your Wall Style (wallstyle.js):
     picture, emoji, banner, colours, background, bio and links, all in one place. Each change is saved as it is made and
     painted on the wall behind at once (beside the sheet on a wide screen). With no banner yet, a press on the empty banner
     goes straight to that part of the editor.
   Only the wall's owner ever sees the editor: u.isMe comes from the server, and the server checks every save anyway. */
window.WallMedia = (function () {
  let wall = null, theme = {};   // the wall as loaded, kept current by the editor
  const avBtn = document.getElementById('avatar-view'), bnBtn = document.getElementById('banner-view');
  const isVideo = (src) => /\.(mp4|webm)(\?.*)?$/i.test(src || '');
  const reduced = () => (window.prefersReduced && prefersReduced()) || document.documentElement.classList.contains('motion-off');
  // a banner that could not be loaded (taken down, say) counts as none: nothing to open full screen
  const hasHeader = () => { const h = document.getElementById('header-img'); return !!theme.header_img && !(h && h.dataset.broken); };
  function paintButtons() {
    if (!wall) return;
    const who = '@' + wall.username;
    avBtn.hidden = false;
    avBtn.setAttribute('aria-label', 'View ' + who + '’s profile picture full screen');
    avBtn.setAttribute('data-tip', wall.isMe ? 'Shows your profile picture full screen, with your wall style a press away' : 'Shows this profile picture full screen');
    if (hasHeader()) {
      bnBtn.hidden = false; bnBtn.classList.remove('wall-view--add');
      bnBtn.setAttribute('aria-label', 'View ' + who + '’s banner full screen');
      bnBtn.setAttribute('data-tip', 'Shows this banner full screen');
    } else if (wall.isMe) {
      bnBtn.hidden = false; bnBtn.classList.add('wall-view--add');
      bnBtn.setAttribute('aria-label', 'Add a banner — opens your wall style');
      bnBtn.setAttribute('data-tip', 'Opens your wall style at the banner, to add one');
    } else bnBtn.hidden = true;   // nobody's banner to look at
  }
  function media(src, alt) {
    if (isVideo(src)) {
      // muted and inline like everywhere else on the wall; still under reduced motion or the ⏸, with controls to play it
      const v = document.createElement('video');
      v.className = 'mv-media'; v.src = src; v.muted = true; v.loop = true; v.playsInline = true; v.setAttribute('playsinline', '');
      v.controls = true; v.preload = 'metadata'; v.setAttribute('aria-label', alt);
      if (!reduced()) { v.autoplay = true; v.play().catch(() => {}); }
      return v;
    }
    const img = document.createElement('img');
    img.className = 'mv-media'; img.src = src; img.alt = alt; img.decoding = 'async';
    return img;
  }
  function view(which) {
    if (!wall || FullView.isOpen()) return;
    if (which === 'header' && !hasHeader()) { if (wall.isMe) editor('header'); return; }
    const who = '@' + wall.username, opener = which === 'avatar' ? avBtn : bnBtn;
    const label = which === 'avatar' ? who + '’s profile picture' : who + '’s banner';
    FullView.open({ title: wall.isMe ? (which === 'avatar' ? 'Your profile picture' : 'Your banner') : label, turnHint: which === 'header', opener,
      closeLabel: 'Close the ' + (which === 'avatar' ? 'profile picture' : 'banner'), fill: (stage) => {
        const fig = document.createElement('figure');
        fig.className = 'mv mv--' + which;
        const src = which === 'avatar' ? theme.avatar_img : theme.header_img;
        const emoji = () => { const e = document.createElement('span'); e.className = 'mv-emoji'; e.setAttribute('role', 'img'); e.setAttribute('aria-label', label + ': ' + (wall.avatar || '🚀')); e.textContent = wall.avatar || '🚀'; return e; };
        if (src) {
          const m = media(src, label);
          // a picture that cannot be loaded: the emoji stands in, as on the wall (a banner says so plainly)
          m.addEventListener('error', () => {
            if (which === 'avatar') m.replaceWith(emoji());
            else { const p = document.createElement('p'); p.className = 'mv-cap'; p.textContent = 'This banner could not be loaded.'; m.replaceWith(p); }
          }, { once: true });
          fig.appendChild(m);
        } else fig.appendChild(emoji());
        if (wall.isMe) {
          const bar = document.createElement('div');
          bar.className = 'mv-actions';
          bar.innerHTML = '<button class="btn btn-primary" type="button" data-tip="Opens your wall style: picture, emoji, banner, colours, background, bio and links in one place">🎨 Edit wall style</button>';
          bar.querySelector('button').addEventListener('click', () => editor(which));
          fig.appendChild(bar);
          if (!src && which === 'avatar') { const cap = document.createElement('p'); cap.className = 'mv-cap'; cap.textContent = 'No photo yet — your emoji stands in. Add a photo or video in your wall style.'; fig.insertBefore(cap, bar); }
        }
        stage.appendChild(fig);
        return () => { const v = fig.querySelector('video'); if (v) v.pause(); };
      } });
  }
  function editor(focus) {
    if (!wall || !wall.isMe || !window.WallStyle) return;
    const o = { title: '🎨 Your wall style', size: 'panel', closeLabel: 'Close your wall style', fill: (stage) => {
      // the editor's own cleanup runs when the pop-up closes (it saves a bio or links still typed)
      return WallStyle.editor(stage, {
        user: { username: wall.username, avatar: wall.avatar, bio: wall.bio, twitter: wall.twitter, instagram: wall.instagram },
        theme, focus,
        onTheme: (patch) => { Object.assign(theme, patch); repaintWall(theme); paintButtons(); },
        onUser: (patch) => {
          Object.assign(wall, patch);
          if (patch.avatar !== undefined) {
            document.getElementById('pub-avatar').textContent = patch.avatar;
            const pc = document.getElementById('pc-avatar'); if (pc) pc.textContent = patch.avatar;   // the composer on your own wall
            if (window.AUTH && AUTH.refresh) AUTH.refresh().then(() => { if (AUTH.redraw) AUTH.redraw(); }).catch(() => {});   // the nav pill
          }
          if (patch.bio !== undefined) document.getElementById('pub-bio').textContent = patch.bio || 'here to send it 🚀';
          if (patch.twitter !== undefined || patch.instagram !== undefined) paintSocials(wall);
        },
      });
    } };
    // from the full view: the same pop-up turns into the editor; from the empty banner: it opens as the editor
    if (FullView.isOpen()) FullView.swap(o); else FullView.open(Object.assign({ opener: focus === 'header' ? bnBtn : avBtn }, o));
  }
  avBtn.addEventListener('click', () => view('avatar'));
  bnBtn.addEventListener('click', () => view('header'));
  return { set(u) { wall = Object.assign({}, u); theme = Object.assign({}, u.theme || {}); paintButtons(); }, refresh: paintButtons, view, editor };
})();

