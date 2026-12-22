/* ===== sitestats.js — the site's numbers, over time =====
 * Owner, 2026-10-29: "When users click on this section pull up a popup that shows a graph over time".
 * Owner, 2026-12-22: "only show how many users are currently on the site and how many total Users and views there have been.
 * Show the rest of the data when users click on it and it pop's up with more data", with "a graph like Sendy.GG".
 *
 * nav.js fetches this file on the first press of the "● 3 Sending it · 19 users · 18K views" pill (or of 📊 Site numbers in the
 * pop-down menu, where the bar has no room for the pill) and calls SiteStats.open({ opener }). It opens in FullView (app.js)
 * as a centred sheet: a labelled modal dialog that takes focus, keeps Tab inside, and closes on ✕, Esc, the dimmed edge and
 * Back, with focus back on what opened it. It is filled from GET /api/site-stats (siteStats in server.js):
 *
 *   the pill's three numbers, large;
 *   one chart of five lines by day, each in its own colour and on its own scale so every line's rise shows (sendy.gg's
 *     chart, js/meta/online.js): point at a day, tap it, or move with the arrow keys, and the rows above it read that day;
 *   the other numbers the same records give; and, when the operator has connected Cloudflare, its count of the past week
 *     by country, device, browser and page.
 *
 * Honest by construction: every figure is the server's. A day with no record is a gap in its line and "no record" in its row,
 * never a 0; today's point says it is today so far; the Users and Verified lines say what they are — today's accounts, each
 * on the day it joined or last passed the wallet check — and never that they are the count on past days.
 * CSP-safe: no inline script, no on…= attribute, no style attribute; every style lives in styles.css (.ss-…). */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var known = function (n) { return typeof n === 'number' && isFinite(n) && n >= 0; };
  var whole = function (n) { return known(n) ? n.toLocaleString('en-US') : '—'; };
  // 'YYYY-MM-DD' (a UTC day, which is what the server counts in) → 'Oct 28', or 'Oct 13, 2026' with the year
  function day(d, year) {
    try { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', year ? { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
    catch (e) { return d; }
  }
  var word = function (n, one, many) { return n === 1 ? one : many; };

  /* The chart's lines, in the order of the rows above it. none: what a day's row says when that day has no number. */
  var SERIES = [
    { key: 'views', label: 'Views, all time', col: 'All views', said: 'views in all', none: 'not counted yet' },
    { key: 'day', label: 'Views in the day', col: 'Views', said: 'views in the day', none: 'no record' },
    { key: 'people', label: 'People in the day', col: 'People', said: 'people in the day', none: 'no record' },
    { key: 'users', label: 'Users', col: 'Users', said: 'users', none: '—' },
    { key: 'verified', label: 'Verified members', col: 'Verified', said: 'verified members', none: '—' }
  ];
  var W = 300, H = 110, PAD = 5;   // the SVG's own units; it is stretched to the card's width

  /* Every line on its own scale: the top of each is its own highest day, so a line of 19 users and a line of 18,000 views
     both use the whole height. A day with no number breaks the line; a stretch of one day is a dot. */
  function drawLines(hist) {
    var n = hist.length;
    var x = function (i) { return n < 2 ? W / 2 : PAD + i * (W - 2 * PAD) / (n - 1); };
    var out = '';
    SERIES.forEach(function (sr) {
      var max = 1;
      hist.forEach(function (r) { if (known(r[sr.key]) && r[sr.key] > max) max = r[sr.key]; });
      var seg = [], segs = [];
      hist.forEach(function (r, i) {
        var v = r[sr.key];
        if (known(v)) seg.push([x(i), H - PAD - (H - 2 * PAD) * v / max]);
        else if (seg.length) { segs.push(seg); seg = []; }
      });
      if (seg.length) segs.push(seg);
      segs.forEach(function (s) {
        var pts = s.length < 2 ? [s[0], [s[0][0] + 0.01, s[0][1]]] : s;
        out += '<polyline class="ss-l ss-l--' + sr.key + (s.length < 2 ? ' ss-pt' : '') + '" points="' + pts.map(function (p) { return p[0].toFixed(2) + ',' + p[1].toFixed(2); }).join(' ') + '" vector-effect="non-scaling-stroke"/>';
      });
    });
    return { svg: out, x: x };
  }
  var cell = function (sr, r) { return known(r[sr.key]) ? whole(r[sr.key]) : sr.none; };
  var when = function (r, today) { return day(r.d, true) + (r.d === today ? ' (today so far)' : ''); };
  // a day, read out: "Dec 21, 2026: 17,950 views in all, 138 views in the day, 72 people in the day, 19 users, 8 verified members"
  function spoken(r, today) {
    return when(r, today) + ': ' + SERIES.map(function (sr) { return known(r[sr.key]) ? whole(r[sr.key]) + ' ' + sr.said : sr.said + ' ' + sr.none; }).join(', ');
  }

  function trend(j) {
    var hist = j.history || [], today = j.today, last = hist[hist.length - 1];
    var d = drawLines(hist);
    var rows = SERIES.map(function (sr) {
      return '<li class="ss-row ss-row--' + sr.key + '"><i class="ss-key" aria-hidden="true"></i><span class="ss-row-l">' + esc(sr.label) + '</span><b class="ss-row-n" data-k="' + sr.key + '">' + esc(cell(sr, last)) + '</b></li>';
    }).join('');
    var tbl = hist.slice().reverse().map(function (r) {
      return '<tr><th scope="row">' + esc(when(r, today)) + '</th>' + SERIES.map(function (sr) { return '<td>' + esc(cell(sr, r)) + '</td>'; }).join('') + '</tr>';
    }).join('');
    return '<section class="ss-card ss-trend" aria-labelledby="ss-h-trend">' +
      '<h3 class="ss-name" id="ss-h-trend">Day by day</h3>' +
      '<ul class="ss-rows">' + rows + '</ul>' +
      '<div class="ss-chart" role="slider" tabindex="0" aria-label="The day the rows above show" aria-orientation="horizontal" aria-valuemin="0" aria-valuemax="' + (hist.length - 1) + '" aria-valuenow="' + (hist.length - 1) + '" aria-valuetext="' + esc(spoken(last, today)) + '" data-tip="Each number by day, each line on its own scale: point at a day, tap it, or press the arrow keys">' +
        '<svg class="ss-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
          '<line class="ss-base" x1="0" y1="' + (H - PAD) + '" x2="' + W + '" y2="' + (H - PAD) + '" vector-effect="non-scaling-stroke"/>' + d.svg +
          '<line class="ss-mark is-off" x1="0" y1="0" x2="0" y2="' + H + '" vector-effect="non-scaling-stroke"/>' +
        '</svg>' +
        '<div class="ss-x" aria-hidden="true">' + (hist.length > 1 ? '<span class="ss-nb">' + esc(day(hist[0].d)) + '</span>' : '') + '<span class="ss-nb">' + esc(day(last.d)) + '</span></div>' +
      '</div>' +
      '<p class="ss-day" aria-live="polite"><b class="ss-day-d">Today so far</b> <span class="ss-day-hint">· each line on its own scale · pick a day</span></p>' +
      '<details class="ss-table"><summary data-tip="Shows every day in the chart as a table, newest first">Show the numbers</summary>' +
        '<div class="ss-tbl" role="region" tabindex="0" aria-label="Every day in the chart"><table><caption class="sr-only">The site’s numbers by day, newest first</caption>' +
        '<thead><tr><th scope="col">Day (UTC)</th>' + SERIES.map(function (sr) { return '<th scope="col">' + esc(sr.col) + '</th>'; }).join('') + '</tr></thead><tbody>' + tbl + '</tbody></table></div></details>' +
      notes(j) +
    '</section>';
  }

  // what each line counts, and from when: short sentences, from the answer's own dates
  function notes(j) {
    var v = j.views || {}, now = j.now || {}, hist = j.history || [], max = j.maxDays || 90, out = [];
    var win = known(now.activeWindowSec) && now.activeWindowSec > 90 ? 'the last ' + Math.round(now.activeWindowSec / 60) + ' minutes' : 'the last minute or so';
    out.push('On the site now counts people with a page open in ' + win + '. Users are all accounts, verified or not.');
    if (v.since) out.push('Views are pages opened by people since ' + esc(day(v.since, true)) + ', bots left out' + (v.source === 'site' ? '.' : ': Cloudflare’s count, the network that serves the site' + (v.source === 'both' ? ', and the site’s own for a day Cloudflare has none.' : '.')));
    else out.push('Views are pages opened by people, bots left out: counted from the first page somebody opens.');
    if (v.peopleSince) out.push('People are counted from ' + esc(day(v.peopleSince, true)) + ', once per network and browser a day (a phone that changes network counts twice).');
    out.push('The Users and Verified lines place today’s accounts on the day each joined or last passed the wallet check: they are not a record of past counts.');
    if (j.undated > 0) out.push(whole(j.undated) + ' verified ' + word(j.undated, 'member has', 'members have') + ' no recorded day and ' + word(j.undated, 'is', 'are') + ' not in the line.');
    if (hist.length >= max) out.push('The last ' + max + ' days shown.');
    return '<details class="ss-about"><summary data-tip="Says what each number counts, from when, and who counted it">What these count</summary><ul class="ss-notes">' + out.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul></details>';
  }

  function stat(label, n, sub, noneSub) {
    return '<div class="ss-stat"><dt>' + esc(label) + '</dt><dd><b>' + (n == null ? '—' : esc(n)) + '</b>' + ((n == null ? noneSub : sub) ? ' <span>' + esc(n == null ? noneSub : sub) + '</span>' : '') + '</dd></div>';
  }
  function more(j) {
    var m = j.more || {}, now = j.now || {}, cf = j.cloudflare;
    var n = function (v) { return known(v) ? whole(v) : null; };
    var onDay = function (o) { return o ? 'on ' + day(o.d, true) : ''; };
    var views = '<div class="ss-group"><h4>Views</h4><dl class="ss-grid">' +
      (cf && known(cf.views24h) ? stat('Past 24 hours', n(cf.views24h), 'views') : '') +
      stat('Today', n(m.viewsToday), 'so far', 'no record yet') + stat('Past 7 days', n(m.views7d), 'views', 'not counted yet') + stat('Past 30 days', n(m.views30d), 'views', 'not counted yet') +
      stat('Busiest day', m.bestDay ? n(m.bestDay.n) : null, onDay(m.bestDay), 'not counted yet') + '</dl></div>';
    var people = '<div class="ss-group"><h4>People</h4><dl class="ss-grid">' +
      stat('Today', n(m.peopleToday), 'so far', 'no record yet') +
      stat('A day', n(m.peopleAvg7), m.peopleAvgDays === 7 ? 'average of the last 7 days' : 'average of the last ' + m.peopleAvgDays + ' counted ' + word(m.peopleAvgDays, 'day', 'days'), 'not counted yet') +
      stat('Most in a day', m.busiestDay ? n(m.busiestDay.n) : null, onDay(m.busiestDay), 'not counted yet') +
      stat('Pages each', known(m.pagesEach) ? m.pagesEach.toFixed(1) : null, 'a person, past 7 days', 'not counted yet') +
      stat('Signed in today', n(m.membersToday), word(m.membersToday, 'member', 'members') + ' among them', 'no record yet') + '</dl></div>';
    var users = '<div class="ss-group"><h4>Users</h4><dl class="ss-grid">' +
      stat('Verified', n(now.verified), 'wallet passed the holder check', 'not known just now') +
      stat('New, past 7 days', n(m.users7d), word(m.users7d, 'user', 'users')) + stat('New, past 30 days', n(m.users30d), word(m.users30d, 'user', 'users')) +
      stat('Wall posts', n(m.posts), 'in all') + stat('Comments', n(m.comments), 'in all') +
      stat('Bots left out', n(m.botsLeftOut), 'automated page requests, never counted', 'not counted yet') + '</dl></div>';
    return '<section class="ss-card ss-more" aria-labelledby="ss-h-more"><h3 class="ss-name" id="ss-h-more">More numbers</h3>' + views + people + users + '</section>';
  }

  // Cloudflare's names → the reader's
  var DEVICES = { desktop: 'Computer', mobile: 'Phone', tablet: 'Tablet' };
  var BROWSERS = { MobileSafari: 'Safari on iPhone', ChromeMobile: 'Chrome on a phone', ChromeMobileWebview: 'In-app browser (Android)', MobileSafariUIWebView: 'In-app browser (iPhone)', ChromeDerivative: 'Chrome-based', SamsungInternet: 'Samsung Internet', FirefoxMobile: 'Firefox on a phone', EdgeMobile: 'Edge on a phone', OperaMobile: 'Opera on a phone' };
  var regions = null;
  function country(k) {
    if (k === 'other') return 'Elsewhere';
    try { regions = regions || new Intl.DisplayNames(['en'], { type: 'region' }); return regions.of(k) || k; } catch (e) { return k; }
  }
  /* One list of the week's views split one way: the name, a bar, the share. The bar is an SVG rect (no style attribute);
     the count itself is read out, and shown on pointing. */
  function shares(title, rows, total, name) {
    if (!rows || !rows.length || !(total > 0)) return '';
    return '<div class="ss-share"><h4>' + esc(title) + '</h4><ul>' + rows.map(function (r) {
      var pct = r.n / total * 100, shown = pct > 0 && pct < 1 ? '<1%' : Math.round(pct) + '%';
      return '<li><span class="ss-share-k">' + esc(name(r.k)) + '</span>' +
        '<svg class="ss-share-bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="ss-share-bg" width="100" height="6"/><rect class="ss-share-fg" width="' + Math.max(1, Math.round(pct)) + '" height="6"/></svg>' +
        '<b class="ss-share-n">' + esc(shown) + '</b><span class="sr-only"> (' + whole(r.n) + ' ' + word(r.n, 'view', 'views') + ')</span></li>';
    }).join('') + '</ul></div>';
  }
  function cloudflare(j) {
    var cf = j.cloudflare, w = cf && cf.week;
    if (!w || !(w.views > 0)) return '';
    var other = function (f) { return function (k) { return k === 'other' ? 'Other' : f(k); }; };
    return '<section class="ss-card ss-cf" aria-labelledby="ss-h-cf"><h3 class="ss-name" id="ss-h-cf">The past week</h3>' +
      '<p class="ss-what"><b>' + whole(w.views) + '</b> ' + word(w.views, 'view', 'views') + (known(w.visits) ? ' in <b>' + whole(w.visits) + '</b> ' + word(w.visits, 'visit', 'visits') : '') + ', ' + esc(day(w.from)) + ' to ' + esc(day(w.to, true)) + ', split four ways.</p>' +
      '<div class="ss-shares">' +
        shares('Where from', w.countries, w.views, country) +
        shares('On what', w.devices, w.views, other(function (k) { return DEVICES[k] || k.charAt(0).toUpperCase() + k.slice(1); })) +
        shares('With what', w.browsers, w.views, other(function (k) { return BROWSERS[k] || k; })) +
        shares('Which pages', w.pages, w.views, other(function (k) { return k === '/' ? 'Home' : k; })) +
      '</div>' +
      '<p class="ss-meta">Cloudflare’s count, totals only. A country with fewer than 5 views is under Elsewhere.</p></section>';
  }

  function render(box, j) {
    var now = j.now || {}, v = j.views || {};
    box.removeAttribute('aria-busy');
    box.innerHTML =
      '<div class="ss-top3">' +
        '<p class="ss-big ss-big--live"><span class="ss-dot" aria-hidden="true"></span><b class="ss-num ss-live-num">' + (known(now.active) ? whole(now.active) : '—') + '</b> <span class="ss-unit">' + (known(now.active) ? 'on the site now' : 'on the site: not known just now') + '</span></p>' +
        '<p class="ss-big ss-big--users"><b class="ss-num ss-users-num">' + (known(now.users) ? whole(now.users) : '—') + '</b> <span class="ss-unit">' + (known(now.users) ? word(now.users, 'user', 'users') : 'users: not known just now') + '</span></p>' +
        '<p class="ss-big ss-big--views"><b class="ss-num ss-views-num">' + (known(now.views) ? whole(now.views) : '—') + '</b> <span class="ss-unit">' + (known(now.views) ? word(now.views, 'view', 'views') + (now.viewsSince ? ' since ' + esc(day(now.viewsSince, true)) : '') : 'views: not counted yet') + '</span></p>' +
      '</div>' +
      (j.history && j.history.length ? trend(j) : '') + more(j) + cloudflare(j) +
      '<div class="ss-foot"><a class="ss-wall" href="/wall">See who’s posting on the Wall →</a>' +
        '<p class="ss-note">' + (v.source && v.source !== 'site'
          ? 'Views are Cloudflare’s count; people and accounts are counted by this site from its own records. Totals only, nobody’s row.'
          : 'Counted by this site from its own records — no tracker, no third party.') +
        ' Days are UTC days; the numbers are read every few minutes, and “on the site now” is live.</p></div>';
    wire(box, j);
  }

  /* The chart is a slider over its days: a pointer over it, a tap, or ← → Home End picks one, and the rows above, the mark
     and the line under the chart read that day. A mouse that leaves it goes back to today. */
  function wire(box, j) {
    var hist = j.history || [], today = j.today, chart = box.querySelector('.ss-chart');
    if (!chart || !hist.length) return;
    var mark = chart.querySelector('.ss-mark'), svg = chart.querySelector('.ss-svg');
    var dEl = box.querySelector('.ss-day-d'), hint = box.querySelector('.ss-day-hint');
    var n = hist.length, at = null;
    var x = function (i) { return n < 2 ? W / 2 : PAD + i * (W - 2 * PAD) / (n - 1); };
    function show(i) {
      at = i;
      var r = hist[i == null ? n - 1 : i];
      SERIES.forEach(function (sr) { var el = box.querySelector('.ss-row-n[data-k="' + sr.key + '"]'); if (el) el.textContent = cell(sr, r); });
      if (i == null) { mark.classList.add('is-off'); dEl.textContent = 'Today so far'; hint.hidden = false; }
      else { mark.classList.remove('is-off'); mark.setAttribute('x1', x(i).toFixed(2)); mark.setAttribute('x2', x(i).toFixed(2)); dEl.textContent = when(r, today); hint.hidden = true; }
      chart.setAttribute('aria-valuenow', String(i == null ? n - 1 : i));
      chart.setAttribute('aria-valuetext', spoken(r, today));
    }
    function pick(e) {
      var b = svg.getBoundingClientRect();
      if (!(b.width > 0)) return;
      var i = n < 2 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((e.clientX - b.left) / b.width * W - PAD) / (W - 2 * PAD) * (n - 1))));
      if (i !== at) show(i);
    }
    chart.addEventListener('pointermove', pick);
    chart.addEventListener('pointerdown', pick);
    chart.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse' && at != null) show(null); });
    chart.addEventListener('keydown', function (e) {
      var cur = at == null ? n - 1 : at, to = null;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') to = Math.max(0, cur - 1);
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') to = Math.min(n - 1, cur + 1);
      else if (e.key === 'PageDown') to = Math.max(0, cur - 7);
      else if (e.key === 'PageUp') to = Math.min(n - 1, cur + 7);
      else if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = n - 1;
      if (to == null) return;
      e.preventDefault();
      show(to);
    });
  }

  /* again: the reader pressed Try again. The button goes with the old message, so focus moves first to the dialog itself (as
     FullView does on opening) — never to the page under it — and onto the new Try again if that fails too. */
  function load(box, alive, again) {
    var dlg = again && box.closest && box.closest('[role="dialog"]');
    if (dlg && box.contains(document.activeElement)) { try { dlg.focus({ preventScroll: true }); } catch (e) {} }
    box.setAttribute('aria-busy', 'true');
    box.innerHTML = '<p class="ss-wait" role="status">Reading the numbers…</p>';
    fetch('/api/site-stats', { credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 429) throw new Error('Too many asks from your connection just now — try again in a minute.');
        if (!r.ok) throw new Error('The numbers could not be read just now (' + r.status + ').');
        return r.json();
      })
      .then(function (j) { if (alive()) render(box, j); })
      .catch(function (e) {
        if (!alive()) return;
        box.removeAttribute('aria-busy');
        box.innerHTML = '<p class="ss-err" role="alert">⚠️ ' + esc(e && e.message && /^(Too many|The numbers)/.test(e.message) ? e.message : 'The numbers could not be read just now.') + '</p>' +
          '<p><button class="btn btn-ghost btn-sm ss-retry" type="button" data-tip="Asks the server for the numbers again">Try again</button></p>';
        var b = box.querySelector('.ss-retry');
        if (b) {
          b.addEventListener('click', function () { load(box, alive, true); });
          if (again && dlg && document.activeElement === dlg) { try { b.focus({ preventScroll: true }); } catch (e) {} }
        }
      });
  }

  function open(o) {
    o = o || {};
    if (!window.FullView) { location.href = '/wall'; return false; }   // no pop-up on this page: where the pill used to go
    return FullView.open({ title: 'Just Send It, in numbers', size: 'sheet', closeLabel: 'Close the numbers', opener: o.opener, fill: function (stage) {
      var box = document.createElement('div');
      box.className = 'ss';
      stage.appendChild(box);
      var shown = true;
      load(box, function () { return shown && box.isConnected; });
      // while it is open, the three numbers now follow the bar's own poll (nav.js), so the pill and the pop-up never disagree for long
      var onPresence = function (e) {
        var j = e.detail || {};
        [['.ss-live-num', j.active], ['.ss-users-num', j.users], ['.ss-views-num', j.views]].forEach(function (p) {
          var el = box.querySelector(p[0]);
          if (el && known(p[1])) el.textContent = whole(p[1]);
        });
      };
      document.addEventListener('jsi:presence', onPresence);
      return function () { shown = false; document.removeEventListener('jsi:presence', onPresence); };
    } });
  }
  window.SiteStats = { open: open };
})();
