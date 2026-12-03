/* ===== supportguest.js — the help desk for visitors with no account (owner, 2026-12-02: "Provide a simple link to provide feedback on
   the support page, allow non users to make a post on the support page once per hour. If they post the same thing over and over again
   put them on read only mode.") =====
   Signed out, the box in #composer-signedout asks one question an hour (POST /api/support/guest; the server counts the hour for the
   browser and its address, and puts a browser that asks the same thing again and again on read-only). A question that goes up joins
   the feed the way a member's does (wall.js listens for post:created). "Send feedback" (#feedback-link) starts a post with
   "Feedback: " in whichever box this visitor can use. */
(function () {
  const $ = (id) => document.getElementById(id);
  const box = $('guest-ask'), text = $('guest-text'), btn = $('guest-btn'), status = $('guest-status'), ro = $('guest-ro'), count = $('guest-count');
  if (!box || !text || !btn) return;
  let nextAt = null, timer = null, member = false;
  const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' });
  const say = (msg, bad) => { status.textContent = msg || ''; status.style.color = bad ? 'var(--red, #ff5d5d)' : ''; };

  function paintWait() {
    clearTimeout(timer);
    const left = nextAt ? nextAt - Date.now() : 0;
    btn.disabled = left > 0;
    if (left > 0) {
      say('One question an hour without an account: you can ask again at ' + when(nextAt) + ', or sign in to ask now.');
      timer = setTimeout(paintWait, Math.min(left + 500, 60000));
    } else if (nextAt) { nextAt = null; say(''); }
  }
  function paintReadOnly(until) {
    box.hidden = true; ro.hidden = false;
    ro.textContent = '🔒 This browser can only read the help desk until ' + when(until) + ': it asked the same question again and again. Members can still answer what it asked, and you can sign in or email SendRH@Atomicmail.io.';
  }
  async function refresh() {
    let j = null;
    try { j = await (await fetch('/api/support/guest', { credentials: 'same-origin' })).json(); } catch { return; }
    member = !!(j && j.member);
    if (member || !j) return;
    if (j.readOnlyUntil) return paintReadOnly(j.readOnlyUntil);
    box.hidden = false; ro.hidden = true;
    nextAt = j.nextAt || null; paintWait();
  }
  text.addEventListener('input', () => { if (count) count.textContent = String(500 - text.value.length); });
  btn.addEventListener('click', async () => {
    const q = text.value.trim();
    if (!q) { say('Write your question first 🙂', true); text.focus(); return; }
    btn.disabled = true; say('Posting…');
    let res, j = {};
    try { res = await fetch('/api/support/guest', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: q }) }); j = await res.json(); }
    catch { say('Could not reach the site. Try again.', true); btn.disabled = false; return; }
    if (res.ok && j.post) {
      text.value = ''; if (count) count.textContent = '500';
      document.dispatchEvent(new CustomEvent('post:created', { detail: j.post }));
      if (window.SFX) SFX.play('send');
      if (window.sendToast) sendToast('Question posted — members can answer it here 🙌');
      nextAt = j.nextAt || null; paintWait();
      say('Posted as ' + j.post.username + '. Members can answer it here. You can ask again at ' + when(nextAt) + '.');
      return;
    }
    if (j.readOnly && j.until) { paintReadOnly(j.until); return; }
    if (res.status === 429 && j.until) { nextAt = j.until; paintWait(); return; }
    say((j && j.error) || 'That did not go through. Try again.', true);
    btn.disabled = false;
  });

  // "Send feedback": a post that starts with "Feedback: ", in the box this visitor can use
  const fb = $('feedback-link');
  if (fb) fb.addEventListener('click', (e) => {
    e.preventDefault();
    const signedIn = $('composer-signedin') && !$('composer-signedin').hidden;
    const area = signedIn ? $('post-text') : !box.hidden ? text : null;
    const card = $('composer-card');
    if (card) card.scrollIntoView({ block: 'center' });
    if (!area) return;
    if (!/^feedback:/i.test(area.value)) area.value = 'Feedback: ' + area.value;
    area.dispatchEvent(new Event('input'));
    area.focus(); area.setSelectionRange(area.value.length, area.value.length);
  });

  document.addEventListener('auth:change', refresh);
  refresh();
})();
