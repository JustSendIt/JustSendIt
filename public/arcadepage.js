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
  let who;   // undefined until the first answer about who is signed in
  document.addEventListener('auth:change', (e) => {
    const u = e.detail && e.detail.username ? e.detail.username : null;
    if (who !== undefined && u !== who) { try { frame.contentWindow.location.reload(); } catch { frame.src = frame.src; } }
    who = u;
  });
})();
