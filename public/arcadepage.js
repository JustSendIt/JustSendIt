/* ===== The Arcade page (/arcade; owner, 2026-11-29): the games run in a frame of their own (/arcade/play, public/arcade/js/main.js).
 * Signing in is this page's: the frame's "Sign in" or free play's "Sign up" asks for it here, and the site's sign-in or sign-up
 * opens; once someone signs in or out the frame loads again, as them. Messages are taken only from that frame, on this origin.
 * CSP-safe: addEventListener only. */
(function () {
  'use strict';
  const frame = document.getElementById('arc-frame');
  if (!frame) return;
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'arcade:signin' && window.AUTH && typeof AUTH.open === 'function') AUTH.open();
    // free play's "Sign up": the site's sign-up, where it has one (the sign-in dialog opens on its own choice otherwise)
    if (e.data.type === 'arcade:signup' && window.AUTH) { if (typeof AUTH.openSignup === 'function') AUTH.openSignup(); else if (typeof AUTH.open === 'function') AUTH.open(); }
  });
  /* The game hub's tabs (owner, 2026-12-02: "have Sendy Universe games be a tab on the Send Arcade, make that the main game hub that
     shows all the games available to Send users"): All games (the hub, with no mark in the address), Send Arcade (#arcade, the frame)
     and Sendy Universe (#universe). A Send Arcade game on the hub opens in the Send Arcade tab, in the frame. Leaderboards
     (#leaderboards; owner, 2026-12-26) is every board on SendRH: compete.js reads them when 'arcade:tab' says the tab is up, and
     #cmp-<board> (a board's tile, and what /beta redirects to: #cmp-beta) opens that one board in the tab. */
  const tabs = [...document.querySelectorAll('#arc-tabs [role="tab"]')];
  const how = document.getElementById('arc-how');
  function show(name, focus) {
    const t = tabs.find((x) => x.dataset.tab === name) || tabs[0];
    for (const x of tabs) {
      const on = x === t, panel = document.getElementById(x.getAttribute('aria-controls'));
      x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
      if (panel) panel.hidden = !on;
    }
    if (how) how.hidden = t.dataset.tab === 'leaderboards';   // it is about the games
    if (focus) t.focus();
    document.dispatchEvent(new CustomEvent('arcade:tab', { detail: t.dataset.tab }));
    return t.dataset.tab;
  }
  const mark = (name) => history.replaceState(history.state, '', name === 'all' ? location.pathname + location.search : '#' + name);
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => { mark(t.dataset.tab); show(t.dataset.tab); });   // the address first: a board left open closes
    t.addEventListener('keydown', (e) => {
      const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
      if (j < 0) return;
      e.preventDefault(); mark(tabs[j].dataset.tab); show(tabs[j].dataset.tab, true);
    });
  });
  document.querySelectorAll('#arc-hub [data-game]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    mark('arcade'); show('arcade');
    const want = '#/play/' + a.dataset.game;
    try { frame.contentWindow.location.hash = want; } catch { frame.src = '/arcade/play' + want; }
    frame.scrollIntoView({ block: 'start' });
  }));
  const fromAddress = () => {
    const n = location.hash.slice(1);
    if (/^cmp-[a-z]+$/.test(n)) show('leaderboards');
    else if (!n || tabs.some((t) => t.dataset.tab === n)) show(n || 'all');
  };
  fromAddress();
  window.addEventListener('hashchange', fromAddress);

  let who;   // undefined until the first answer about who is signed in
  document.addEventListener('auth:change', (e) => {
    const u = e.detail && e.detail.username ? e.detail.username : null;
    if (who !== undefined && u !== who) { try { frame.contentWindow.location.reload(); } catch { frame.src = frame.src; } }
    who = u;
  });
})();
