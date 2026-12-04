/* ===== rocket.js — Send a Rocket (owner, 2026-12-04: "allow people send a rocket to another user that has a message attached and
   could have some crypto inside it as well ... from a users wall and from the button that that is always in the bottom right")
   A Rocket is a private message (sealed by sendcrypt.js) that can carry ETH or $SEND on Robinhood Chain. The crypto is a plain
   transfer the sender's own wallet signs: this page asks the site for the recipient's Rocket wallet (POST /api/rockets/prepare),
   builds the transfer, and the wallet shows it to be confirmed; the site never holds anything. The message then carries the
   transaction hash, and the amount both people see is the one the site later reads from the chain.
     ROCKET.open({ to })            the Rocket box as a dialog (a wall's 🚀 button, the Messages page)
     ROCKET.mount(el, { to, onDone }) the same form inside another box (the composer's 🚀 Rocket tab) */
(function () {
  'use strict';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RH = { hexId: '0x1237', add: { chainId: '0x1237', chainName: 'Robinhood Chain', rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, blockExplorerUrls: ['https://robinhoodchain.blockscout.com'] } };
  const PRESETS = { ETH: ['0.001', '0.005', '0.01', '0.05'], SEND: ['100', '1000', '10000', '100000'] };
  const MAX = 500;
  const sfx = (n) => { if (window.SFX) SFX.play(n); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function call(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts || {}, opts && opts.body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.body) } : {}));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'that did not go through (' + r.status + ')'), { status: r.status, data: j });
    return j;
  }
  const declined = (e) => !!e && (e.code === 4001 || /reject|denied|cancel/i.test(String(e.message || '')));
  const unknownChain = (e) => !!e && (e.code === 4902 || (e.data && e.data.originalError && e.data.originalError.code === 4902) || /unrecognized chain|4902/i.test(String(e.message || '')));
  async function onChain(prov, tries) { for (let i = 0; i < tries; i++) { try { if (String(await prov.request({ method: 'eth_chainId' })).toLowerCase() === RH.hexId) return true; } catch {} if (i + 1 < tries) await sleep(250); } return false; }
  async function ensureChain(prov) {   // → 'ok' | 'declined' | 'failed'
    if (await onChain(prov, 1)) return 'ok';
    try { await prov.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: RH.hexId }] }); }
    catch (e) {
      if (declined(e)) return 'declined';
      if (!unknownChain(e)) return 'failed';
      try { await prov.request({ method: 'wallet_addEthereumChain', params: [RH.add] }); } catch (e2) { return declined(e2) ? 'declined' : 'failed'; }
    }
    return (await onChain(prov, 8)) ? 'ok' : 'failed';
  }
  const word = (hex) => String(hex).toLowerCase().replace(/^0x/, '').padStart(64, '0');

  /* the form, drawn into `root` */
  function mount(root, opts) {
    opts = opts || {};
    let who = null;            // /api/msg/to/<name>
    let token = 'ETH', busy = false;
    root.classList.add('rk-form');
    root.innerHTML =
      '<div class="rk-to" aria-live="polite"></div>' +
      '<div class="rk-body" hidden>' +
        '<label class="f-label" for="rk-text-' + uid + '">Message <span class="rk-priv">🔐 private</span></label>' +
        '<textarea class="rk-text" id="rk-text-' + uid + '" maxlength="' + MAX + '" rows="3" placeholder="Say something nice… only they can read it"></textarea>' +
        '<p class="rk-textnote modal-note" hidden></p>' +
        '<div class="rk-crypto">' +
          '<label class="rk-add"><input type="checkbox" class="rk-add-on"> <span>💸 Put crypto inside</span></label>' +
          '<p class="rk-cnote modal-note" hidden></p>' +
          '<div class="rk-cbody" hidden>' +
            '<div class="rk-seg" role="radiogroup" aria-label="Which coin">' +
              '<button type="button" class="rk-tok is-on" role="radio" aria-checked="true" data-tok="ETH" data-tip="Sends ETH on Robinhood Chain">ETH</button>' +
              '<button type="button" class="rk-tok" role="radio" aria-checked="false" data-tok="SEND" data-tip="Sends $SEND on Robinhood Chain">$SEND</button>' +
            '</div>' +
            '<label class="sr-only" for="rk-amt-' + uid + '">Amount</label>' +
            '<div class="rk-amtrow"><input class="addr-input rk-amt" id="rk-amt-' + uid + '" inputmode="decimal" autocomplete="off" placeholder="0.00"><span class="rk-sym">ETH</span></div>' +
            '<div class="rk-presets"></div>' +
            '<p class="modal-note rk-how">It goes straight from your wallet to theirs on Robinhood Chain: your wallet shows the transfer and you confirm it there. Just Send It never holds it, and a sent transfer can’t be pulled back. The amount on the Rocket is read from the chain once it lands.</p>' +
            '<p class="modal-note rk-tax" hidden>$SEND takes its 1% transfer tax on the way, so they receive 99% of it.</p>' +
          '</div>' +
        '</div>' +
        '<button class="btn btn-primary rk-go" type="button" disabled data-tip="Seals your message and, with crypto inside, opens your wallet to confirm the transfer">Launch Rocket 🚀</button>' +
        '<p class="rk-status" role="status" aria-live="polite"></p>' +
      '</div>' +
      '<div class="rk-done" hidden></div>';
    uid++;
    const $ = (s) => root.querySelector(s);
    const toEl = $('.rk-to'), body = $('.rk-body'), text = $('.rk-text'), go = $('.rk-go'), status = $('.rk-status');
    const addOn = $('.rk-add-on'), cbody = $('.rk-cbody'), amt = $('.rk-amt'), cnote = $('.rk-cnote'), tnote = $('.rk-textnote');
    const say = (m, kind) => { status.textContent = m || ''; status.dataset.kind = kind || ''; };

    function presets() { $('.rk-presets').innerHTML = PRESETS[token].map((v) => '<button type="button" class="rk-pre" data-v="' + v + '" data-tip="Puts ' + v + ' ' + (token === 'ETH' ? 'ETH' : '$SEND') + ' in the amount">' + Number(v).toLocaleString('en-US') + '</button>').join(''); }
    function ready() {
      const words = !!(who && who.keys && who.keys.length) && text.value.trim().length > 0, crypto = addOn.checked && Number(amt.value) > 0;
      go.disabled = busy || !who || who.blocked || !(words || crypto);
      go.textContent = crypto ? 'Launch Rocket with ' + amt.value + ' ' + (token === 'ETH' ? 'ETH' : '$SEND') + ' 🚀' : 'Launch Rocket 🚀';
    }
    function pickerHTML() {
      return '<label class="f-label" for="rk-find-' + uid + '">Who’s it for?</label>' +
        '<input class="addr-input rk-find" id="rk-find-' + uid + '" type="search" autocomplete="off" spellcheck="false" placeholder="Search a @handle">' +
        '<ul class="rk-results" role="listbox" aria-label="Members"></ul>';
    }
    function showPicker() {
      who = null; body.hidden = true; toEl.innerHTML = pickerHTML();
      const find = toEl.querySelector('.rk-find'), list = toEl.querySelector('.rk-results');
      let t = null, seq = 0;
      find.addEventListener('input', () => {
        clearTimeout(t);
        const q = find.value.trim().replace(/^@/, '');
        if (!q) { list.innerHTML = ''; return; }
        t = setTimeout(async () => {
          const n = ++seq;
          let users = [];
          try { users = (await call('/api/search?q=' + encodeURIComponent(q))).users || []; } catch {}
          if (n !== seq) return;
          const me = window.AUTH && AUTH.user ? AUTH.user.username : '';
          users = users.filter((u) => u.username !== me).slice(0, 6);
          list.innerHTML = users.length ? users.map((u) => '<li><button type="button" class="rk-pick" role="option" data-u="' + esc(u.username) + '" data-tip="Sends the Rocket to @' + esc(u.username) + '"><span class="rk-ava" aria-hidden="true">' + esc(u.avatar || '🚀') + '</span> @' + esc(u.username) + '</button></li>').join('') : '<li class="rk-none">No member by that name.</li>';
        }, 220);
      });
      list.addEventListener('click', (e) => { const b = e.target.closest('.rk-pick'); if (b) choose(b.dataset.u); });
      setTimeout(() => find.focus(), 30);
    }
    async function choose(name) {
      toEl.innerHTML = '<p class="modal-note">Loading @' + esc(name) + '…</p>';
      try { who = await call('/api/msg/to/' + encodeURIComponent(name)); }
      catch (e) { toEl.innerHTML = '<p class="modal-note">' + esc(e.message) + '</p>'; if (!opts.to) setTimeout(showPicker, 1500); return; }
      if (who.isMe) { toEl.innerHTML = '<p class="modal-note">That’s you! Pick someone else.</p>'; setTimeout(showPicker, 1200); return; }
      const u = who.user;
      toEl.innerHTML = '<div class="rk-who"><span class="rk-ava" aria-hidden="true">' + esc(u.avatar) + '</span><span class="rk-name">@' + esc(u.username) + '</span>' +
        (who.fren === 'frens' ? '<span class="rk-chip">🤝 Fren</span>' : '') +
        (opts.to ? '' : '<button type="button" class="rk-change" data-tip="Picks someone else to send the Rocket to">Change</button>') + '</div>';
      const ch = toEl.querySelector('.rk-change'); if (ch) ch.addEventListener('click', showPicker);
      body.hidden = false;
      if (who.blocked) { say(who.iBlocked ? 'You blocked @' + u.username + '. Unblock them in Messages to send a Rocket.' : 'You can’t send @' + u.username + ' a Rocket.', 'error'); }
      const canSeal = !!(who.keys && who.keys.length);
      text.disabled = !canSeal;
      tnote.hidden = canSeal;
      tnote.textContent = canSeal ? '' : '@' + u.username + ' hasn’t been on Just Send It since private Messages arrived, so this Rocket can carry crypto but no words yet. We’ve let them know.';
      addOn.disabled = !who.crypto; cnote.hidden = !!who.crypto;
      cnote.textContent = who.crypto ? '' : '@' + u.username + ' hasn’t picked a wallet for crypto Rockets yet, so this one can carry words only.';
      if (!who.crypto) { addOn.checked = false; cbody.hidden = true; }
      ready();
      if (canSeal) text.focus();
    }

    root.addEventListener('click', (e) => {
      const tb = e.target.closest('.rk-tok');
      if (tb) {
        token = tb.dataset.tok;
        root.querySelectorAll('.rk-tok').forEach((b) => { const on = b === tb; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); });
        $('.rk-sym').textContent = token === 'ETH' ? 'ETH' : '$SEND'; $('.rk-tax').hidden = token !== 'SEND'; presets(); ready(); sfx('select'); return;
      }
      const pb = e.target.closest('.rk-pre');
      if (pb) { amt.value = pb.dataset.v; ready(); }
    });
    addOn.addEventListener('change', () => { cbody.hidden = !addOn.checked; ready(); if (addOn.checked) amt.focus(); });
    amt.addEventListener('input', () => { amt.value = amt.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'); ready(); });
    text.addEventListener('input', ready);
    presets();

    go.addEventListener('click', async () => {
      if (busy || !who) return;
      const words = text.value.trim(), withCrypto = addOn.checked && Number(amt.value) > 0;
      if (!words && !withCrypto) return;
      busy = true; ready();
      let sealed = null, prep = null, hash = null;
      try {
        if (words) {
          say('Sealing your message…');
          if (!window.SENDCRYPT || !(await SENDCRYPT.gate())) { say('Private messages are not ready in this browser.', 'error'); return; }
          sealed = await SENDCRYPT.seal(who.keys, who.myKeys, words);
        }
        if (withCrypto) {
          say('Getting @' + who.user.username + '’s Rocket wallet…');
          prep = await call('/api/rockets/prepare', { method: 'POST', body: { to: who.user.username, token, amount: amt.value.trim() } });
          if (!window.WALLET || !WALLET.connect) throw new Error('the wallet helper did not load: reload the page and try again');
          say('Connect your wallet…');
          let w; try { w = await WALLET.connect({ noSwitch: true }); } catch (e) { throw new Error(e && e.message === 'cancelled' ? 'cancelled' : 'connect a wallet to send crypto'); }
          const prov = w.provider, from = w.address;
          if (!prov || !from) throw new Error('connect a wallet to send crypto');
          const on = await ensureChain(prov);
          if (on === 'declined') throw new Error('cancelled');
          if (on !== 'ok') throw new Error('switch your wallet to Robinhood Chain to send crypto');
          const tx = prep.token === 'ETH' ? { from, to: prep.to, value: prep.wei, chainId: RH.hexId }
            : { from, to: prep.tokenAddress, value: '0x0', data: '0xa9059cbb' + word(prep.to) + word(prep.wei), chainId: RH.hexId };
          say('Confirm the transfer in your wallet…');
          try { hash = await prov.request({ method: 'eth_sendTransaction', params: [tx] }); }
          catch (e) { throw new Error(declined(e) ? 'cancelled' : ((e && e.message) || 'your wallet did not send it')); }
          if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash || ''))) throw new Error('your wallet did not return a transaction');
        }
        say('Launching…');
        const j = await call('/api/msg/send', { method: 'POST', body: Object.assign({ to: who.user.username, kind: 'rocket' }, sealed || {}, prep ? { rocket: prep.rocket, tx: hash } : {}) });
        sfx('launch');
        done(j, !!prep);
      } catch (e) {
        if (prep && !hash) call('/api/rockets/' + prep.rocket, { method: 'DELETE' }).catch(() => {});
        if (e && e.message === 'cancelled') say('Cancelled. Nothing was sent.', 'info');
        else { sfx('error'); say((e && e.message) || 'The Rocket did not launch. Try again.', 'error'); }
      } finally { busy = false; ready(); }
    });

    function done(j, crypto) {
      const name = who.user.username;
      body.hidden = true; toEl.hidden = true;
      const d = $('.rk-done'); d.hidden = false;
      d.innerHTML = '<div class="rk-launch" aria-hidden="true"><span class="rk-fly">🚀</span></div>' +
        '<p class="rk-done-t">Rocket launched to @' + esc(name) + '!</p>' +
        (crypto ? '<p class="modal-note">Your wallet sent the transfer. The amount shows on the Rocket once the chain confirms it.</p>' : '') +
        '<div class="rk-done-acts"><a class="btn btn-primary btn-sm" href="/messages?with=' + encodeURIComponent(name) + '" data-tip="Opens your conversation with @' + esc(name) + '">💬 Open the chat</a>' +
        '<button class="btn btn-ghost btn-sm rk-again" type="button" data-tip="Clears the box to send another Rocket">Send another 🚀</button></div>';
      d.querySelector('.rk-again').addEventListener('click', () => { d.hidden = true; toEl.hidden = false; text.value = ''; amt.value = ''; addOn.checked = false; cbody.hidden = true; say(''); if (opts.to) choose(opts.to); else showPicker(); });
      if (opts.onDone) opts.onDone(j);
    }

    if (opts.to) choose(opts.to); else showPicker();
    return { reset: () => { if (opts.to) choose(opts.to); else showPicker(); } };
  }
  let uid = 1;

  /* the dialog */
  function open(opts) {
    if (!(window.AUTH && AUTH.user)) { if (window.AUTH && AUTH.open) AUTH.open(); return; }
    const old = document.getElementById('rk-modal'); if (old) old.remove();
    const last = document.activeElement;
    const wrap = document.createElement('div');
    wrap.id = 'rk-modal'; wrap.className = 'rk-modal';
    wrap.innerHTML = '<div class="modal-backdrop" data-close></div><div class="modal-card rk-card" role="dialog" aria-modal="true" aria-labelledby="rk-title">' +
      '<button class="modal-x" type="button" data-close aria-label="Close" data-tip="Closes the Rocket box without sending anything">✕</button>' +
      '<h2 class="rk-title" id="rk-title"><span class="rk-badge" aria-hidden="true">🚀</span> Send a Rocket</h2>' +
      '<p class="rk-sub">A private message that can carry crypto, straight to their wallet.</p><div class="rk-slot"></div></div>';
    document.body.appendChild(wrap);
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); if (last && last.focus) last.focus(); };
    const onKey = (e) => { if (e.key === 'Escape' && !document.getElementById('sc-modal')) close(); };
    document.addEventListener('keydown', onKey);
    wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    mount(wrap.querySelector('.rk-slot'), opts || {});
  }

  // any element with data-rocket-to="<name>" opens the box for that member
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-rocket-to]'); if (b) { e.preventDefault(); open({ to: b.dataset.rocketTo }); } });
  window.ROCKET = { open, mount };
})();
