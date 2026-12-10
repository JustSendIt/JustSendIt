/* ===== Market Data's News view on the page (lib/news.js serves /api/news) =====
   Owner, 2026-12-10: "Add the news code from the trading bot to the market data page as a secondary tab on the left with the
   other market data features" and "proofs and sources are shown to users at the end of articles."
   A list of stories, newest first. A story opens in place and always ends with its sources: who published it, what kind of
   source each is, each one's own time and a link to the original. A headline is the publisher's own; the only text shown here
   is a work of the US government. Everything from the server is written as text, never as markup, and a link is only ever https.
   NewsDesk.mount(box) draws it and keeps it fresh once a minute while it shows; .stop() ends its reads. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const https = (u) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null);
  const out = (u, text, cls) => (https(u) ? '<a' + (cls ? ' class="' + cls + '"' : '') + ' href="' + esc(u) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(text) + ' ↗</a>' : esc(text));
  const when = (t) => (Number.isFinite(t) ? new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'time not given');
  const whenDay = (t) => new Date(t * 1000).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const utcDay = (t) => new Date(t * 1000).toLocaleDateString([], { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
  // whose time a source's time is: its own, its day only, an index's, or none (then this site says so, and gives no time of its own as the publisher's)
  const stamp = (x) => (x.t_kind === 'none' || !Number.isFinite(x.t) ? 'No time given by the source' : x.t_kind === 'ahead' ? 'Dated ' + when(x.t) + ' by the source (a time still ahead)' : x.t_kind === 'day' ? 'Dated ' + utcDay(x.t) + ' by the source (day only)' : x.t_kind === 'index' ? 'Indexed ' + when(x.t) + ' (the index’s time, not the publisher’s)' : 'Published ' + when(x.t));
  const ago = (t) => { const s = Math.max(0, Date.now() / 1000 - t); return s < 90 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
  const LEVELS = { calm: 'Calm', watch: 'Watch', high: 'High' };
  const BACK_CLS = { 'official': 'is-primary', 'several sources': 'is-multi', 'two sources': 'is-multi', 'one source': 'is-one', 'aggregate only': 'is-index' };
  const PAGE = 30;

  function mount(host) {
    let data = null, timer = null, dead = false, back = 'all', topic = 'all', shown = PAGE, openId = null;
    const details = new Map();   // story id → its full answer, or 'wait', or 'gone'
    host.innerHTML = '<div class="nw"><p class="tm-loading"><span class="np-live-dot" aria-hidden="true"></span> Reading the news…</p></div>';
    const box = host.firstChild;

    const fits = (s) => (back === 'all' || (back === 'primary' ? s.confidence === 'official' : s.confidence === 'official' || s.independent >= 2)) && (topic === 'all' || (s.topics || []).includes(topic));
    const calName = (e) => ((data.schedules || []).find((x) => x.id === e.source) || {}).name || 'Schedule';
    const tierName = (n) => (data && data.tiers && data.tiers[n] ? data.tiers[n].label : 'Source');
    const topicsOf = (s) => { const l = (s.topics || []).slice(0, 2).map((id) => ((data.topics || []).find((t) => t.id === id) || {}).label).filter(Boolean); return l.length ? ' · ' + l.join(', ') : ''; };

    function levelHTML(l) {
      if (!l) return '';
      const next = l.next_event;
      return '<div class="nw-level is-' + esc(l.level) + '" role="group" aria-label="News level">' +
        '<p class="nw-level-h"><span class="nw-dot" aria-hidden="true"></span> News level: <b>' + esc(LEVELS[l.level] || l.level) + '</b></p>' +
        '<ul class="nw-reasons">' + (l.reasons || []).map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul>' +
        (next ? '<p class="nw-next">Next scheduled release: <b>' + esc(next.name) + '</b>, ' + esc(next.time_known ? when(next.t) : whenDay(next.t) + ' (time not confirmed)') + '</p>' : '') +
        '<p class="nw-small">' + esc(l.what || '') + '</p></div>';
    }
    function rowHTML(s) {
      const names = (s.sources || []).map((x) => x.name), on = s.id === openId;
      return '<li class="nw-item">' +
        '<button type="button" class="nw-row" id="nw-r-' + esc(s.id) + '" data-id="' + esc(s.id) + '" aria-expanded="' + on + '" aria-controls="nw-d-' + esc(s.id) + '" data-tip="Opens this story with its sources and proof">' +
        '<span class="nw-badge ' + (BACK_CLS[s.confidence] || 'is-one') + '">' + esc(s.backing) + '</span>' +
        '<span class="nw-title">' + esc(s.title) + '</span>' +
        '<span class="nw-meta">' + esc(names.slice(0, 3).join(', ') + (names.length > 3 ? ' and ' + (names.length - 3) + ' more' : '')) + ' · ' + esc(s.timed === false ? 'first seen ' + ago(s.seen) : ago(s.t)) + esc(topicsOf(s)) + (s.routine ? ' · routine notice' : '') + '</span>' +
        '</button><div class="nw-detail" id="nw-d-' + esc(s.id) + '"' + (on ? '' : ' hidden') + '>' + (on ? detailHTML(s.id) : '') + '</div></li>';
    }
    // the story itself, and at its end the sources and the proof
    function detailHTML(id) {
      const d = details.get(id);
      if (!d || d === 'wait') return '<p class="nw-small">Reading the story…</p>';
      if (d === 'gone') return '<p class="nw-small">This story is no longer kept, or could not be read just now.</p>';
      let h = '<article class="nw-art" aria-label="' + esc(d.title) + '">';
      if (Array.isArray(d.text) && d.text.length) {
        h += '<div class="nw-text">' + d.text.map((p) => '<p>' + esc(p) + '</p>').join('') + (d.text_cut ? '<p class="nw-small">The text goes on at the source.</p>' : '') + '</div>' +
          '<p class="nw-small">The text above is from ' + esc(d.text_source || 'the source') + '’s own release, a work of the US government (public domain), as this site read it. The original is the record. ' + out(d.text_link || d.link, 'Open the original') + '</p>';
      } else {
        const lead = (d.sources || []).find((x) => https(x.link)) || null;
        h += '<p class="nw-out">This site shows the headline only: the report is the publisher’s. ' + (lead ? out(lead.link, 'Read it at ' + lead.name, 'btn btn-sm btn-ghost nw-go') : 'No link was given.') + '</p>';
      }
      if (d.listed) {
        const li = d.listed;
        h += '<p class="nw-listed">Listed by ' + out(li.link, li.by) + ': ' + esc(li.amount_usd == null ? 'no amount given' : 'about $' + Math.round(li.amount_usd).toLocaleString('en-US') + ' lost') +
          (li.technique ? ' · ' + esc(li.technique) : '') + (li.chains ? ' · ' + esc(li.chains) : '') + '. These are the list’s own figures.' + (https(li.source_link) ? ' ' + out(li.source_link, 'The list’s own source') : '') + '</p>';
      }
      h += '<section class="nw-proof" aria-label="Sources and proof"><h3 class="nw-proof-h">Sources and proof</h3>' +
        '<p class="nw-back"><span class="nw-badge ' + (BACK_CLS[d.confidence] || 'is-one') + '">' + esc(d.backing) + '</span> ' + esc(d.backing_what || '') + '</p>' +
        '<ol class="nw-src">' + (d.sources || []).map((x) => '<li><b>' + esc(x.name) + '</b> <span class="nw-kind">' + esc(tierName(x.tier)) + '</span><span class="nw-src-t">' + esc(stamp(x)) + '</span>' +
          (https(x.link) ? out(x.link, 'Open the original', 'nw-src-l') : '<span class="nw-src-t">No link given</span>') + '</li>').join('') + '</ol>' +
        '<p class="nw-small">First seen here ' + esc(when(d.seen)) + '. This site’s sorting: ' + esc(d.impact) + (d.impact_why && d.impact_why.length ? ' (' + esc(d.impact_why.join(', ')) + ')' : '') + ', a rough sorting by word rules, not a fact.</p>' +
        '<p class="nw-small">A source shows who said it and when. This site does not check the claim itself.</p></section></article>';
      return h;
    }
    function calendarHTML(list) {
      const up = list.filter((e) => e.status === 'upcoming'), past = list.filter((e) => e.status !== 'upcoming').reverse();
      const row = (e) => '<li class="nw-ev' + (e.weight === 'top' ? ' is-top' : '') + '"><b>' + esc(e.name) + '</b><span>' + esc(e.time_known ? when(e.t) : whenDay(e.t) + ' (time not confirmed)') + '</span>' +
        '<span>' + (e.weight ? 'Weight: ' + esc(e.weight) + ' · ' : '') + (https(e.link) ? out(e.link, calName(e)) : esc(calName(e))) + '</span></li>';
      return '<details class="nw-fold" id="nw-cal"><summary>📅 Scheduled releases: ' + up.length + ' in the next 30 days</summary>' +
        (up.length ? '<ul class="nw-evs">' + up.map(row).join('') + '</ul>' : '<p class="nw-small">No schedule has been read yet.</p>') +
        (past.length ? '<p class="nw-small">Out in the last three days:</p><ul class="nw-evs">' + past.map(row).join('') + '</ul>' : '') +
        '<p class="nw-small">Times are in your own time zone, from each body’s own schedule. “Weight” is this site’s sorting, not a forecast.</p></details>';
    }
    function sourcesHTML(j) {
      const all = (j.sources || []).concat(j.schedules || []), ok = all.filter((s) => s.ok).length;
      const row = (s) => '<li class="nw-so' + (s.ok ? '' : ' is-off') + '"><b>' + esc(s.name) + '</b> <span class="nw-kind">' + esc(tierName(s.tier)) + '</span><span>' +
        esc(s.ok ? 'Read ' + ago(s.last_ok) : s.error ? 'Not read: ' + s.error : 'Not read yet') + '</span><span class="nw-so-w">' + esc(s.what || '') + '</span></li>';
      return '<details class="nw-fold" id="nw-sources"><summary>🔎 Sources: ' + ok + ' of ' + all.length + ' read</summary>' +
        '<ul class="nw-sos">' + all.map(row).join('') + '</ul>' +
        ((j.not_read || []).length ? '<p class="nw-small">Left out, and why:</p><ul class="nw-sos">' + j.not_read.map((d) => '<li class="nw-so is-off"><b>' + esc(d.name) + '</b><span class="nw-so-w">' + esc(d.why) + '</span></li>').join('') + '</ul>' : '') +
        '<p class="nw-small">Every source is free and public, asked slowly under this site’s own name, with its robots.txt obeyed. One that says no is shown as not read, and is not worked around.</p></details>';
    }

    function draw() {
      if (dead || !data) return;
      const keep = { cal: !!(box.querySelector('#nw-cal') || {}).open, src: !!(box.querySelector('#nw-sources') || {}).open, y: window.scrollY, focus: document.activeElement && box.contains(document.activeElement) ? document.activeElement.id : null };
      const list = (data.stories || []).filter(fits), cut = list.slice(0, shown);
      if (openId && !cut.some((s) => s.id === openId)) { const o = (data.stories || []).find((s) => s.id === openId); if (o) cut.unshift(o); }
      const seg = (k, label, tip) => '<button type="button" class="lm-range" data-back="' + k + '" aria-pressed="' + (back === k) + '" data-tip="' + tip + '">' + label + '</button>';
      box.innerHTML = (data.why ? '<p class="nw-why">' + esc(data.why) + '</p>' : '') + levelHTML(data.level) +
        '<div class="nw-filters"><div class="lm-ranges" role="group" aria-label="How a story is backed">' +
        seg('all', 'All', 'Shows every story, however it is backed') + seg('primary', 'Primary source', 'Shows only stories a primary source published itself') + seg('multi', 'Two or more', 'Shows stories with a primary source or two or more outlets') +
        '</div><label class="nw-topic"><span>Topic</span><select id="nw-topic" data-tip="Shows only the stories about one topic"><option value="all">All topics</option>' +
        (data.topics || []).map((t) => '<option value="' + esc(t.id) + '"' + (topic === t.id ? ' selected' : '') + '>' + esc(t.label) + '</option>').join('') + '</select></label></div>' +
        '<p class="nw-count" aria-live="polite">' + (list.length ? 'Showing ' + Math.min(shown, list.length) + ' of ' + list.length + (list.length === 1 ? ' story' : ' stories') : (data.stories || []).length ? 'No story fits these filters.' : 'No story has been read yet.') +
        (data.written ? ' · updated ' + esc(ago(data.written)) : '') + '</p>' +
        '<ol class="nw-list">' + cut.map(rowHTML).join('') + '</ol>' +
        (list.length > shown ? '<button type="button" class="btn btn-sm btn-ghost nw-more" id="nw-more" data-tip="Shows thirty more stories from the list">Show more</button>' : '') +
        calendarHTML(data.calendar || []) + sourcesHTML(data) +
        '<p class="nw-small nw-note">' + esc(data.note || '') + (data.keep_days ? ' Stories are kept for ' + esc(data.keep_days) + ' days.' : '') + '</p>';
      const c = box.querySelector('#nw-cal'), so = box.querySelector('#nw-sources');
      if (c && keep.cal) c.open = true;
      if (so && keep.src) so.open = true;
      if (keep.focus) { const f = document.getElementById(keep.focus); if (f) { try { f.focus({ preventScroll: true }); } catch {} } }
    }

    // the story's address: ?story= while one is open, so a copied link opens it
    function writeStory() {
      try { const u = new URL(location.href); if (openId) u.searchParams.set('story', openId); else u.searchParams.delete('story'); const n = u.pathname + u.search + u.hash; if (n !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', n); } catch {}
    }
    async function open(id, opts) {
      if (openId === id && !(opts && opts.keep)) { openId = null; writeStory(); return draw(); }
      openId = id; writeStory();
      if (!details.has(id) || details.get(id) === 'gone') {
        details.set(id, 'wait'); draw();
        let j = null; try { const r = await fetch('/api/news/story?id=' + encodeURIComponent(id), { credentials: 'same-origin' }); j = r.ok ? await r.json() : null; } catch {}
        if (dead) return;
        details.set(id, j && j.id === id ? j : 'gone');
        // a story opened from a link, and no longer in the list, is still shown: at the top, with its sources
        if (j && data && !(data.stories || []).some((s) => s.id === id)) data.stories = [j].concat(data.stories || []);
      }
      draw();
      if (opts && opts.scroll) { const r = document.getElementById('nw-r-' + id); if (r && r.scrollIntoView) { try { r.scrollIntoView({ block: 'start' }); } catch {} } }
      if (window.announce && details.get(id) !== 'gone') window.announce('Story open, with its sources.');
    }

    async function read() {
      let j = null; try { const r = await fetch('/api/news', { credentials: 'same-origin' }); j = r.ok ? await r.json() : null; } catch {}
      if (dead) return;
      if (!j) { if (!data) box.innerHTML = '<p class="nw-why">The news could not be read just now. It is tried again in a minute.</p>'; return; }
      // an open story that has left the list stays where the reader put it
      if (openId && data && !(j.stories || []).some((s) => s.id === openId)) { const o = (data.stories || []).find((s) => s.id === openId); if (o) j.stories = [o].concat(j.stories || []); }
      data = j; draw();
    }

    box.addEventListener('click', (e) => {
      const row = e.target.closest('.nw-row'); if (row) return void open(row.dataset.id);
      const b = e.target.closest('[data-back]'); if (b) { back = b.dataset.back; shown = PAGE; return draw(); }
      if (e.target.closest('#nw-more')) { shown += PAGE; draw(); }
    });
    box.addEventListener('change', (e) => { if (e.target && e.target.id === 'nw-topic') { topic = e.target.value; shown = PAGE; draw(); const s = document.getElementById('nw-topic'); if (s) s.focus(); } });

    const first = String(new URLSearchParams(location.search).get('story') || '');
    read().then(() => { if (!dead && /^[0-9a-f]{12}$/.test(first)) open(first, { keep: true, scroll: true }); });
    timer = setInterval(() => { if (!document.hidden) read(); }, 60e3);
    return { stop() { dead = true; clearInterval(timer); timer = null; }, open: (id) => open(id, { keep: true }) };
  }

  window.NewsDesk = { mount };
})();
