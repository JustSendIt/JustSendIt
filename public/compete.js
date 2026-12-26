/* ===== compete.js — the Arcade's Leaderboards tab ==================================================
   Owner, 2026-12-26: "add the SendRH leaderboards back to the arcade page as a tab … show all the opportunities to
   leaderboards on SendRH to participate in and show the results of the 90-day Beta as the last option". (The hub stood on
   the Arcade until 2026-11-29; Rocket Run, which has left the site, is not on it any more, and the squads are new.)
   Every board on the site in one place: this week's Biggest Sender, the Send Calls of the last 7 days, the community race,
   the squad race (members only: read with a session, never without), the OG windows, the all-time Hall of Fame and, last,
   the beta's final board. GET /api/competitions feeds the public ones, /api/squads/weekly the squads and /api/beta the
   beta; every number, window and date is the server's. The boards are read when the tab is first shown, then every 45 s
   while it is on screen. Words here follow the Arcade's rule (tests/arcade.mjs): play and send, nothing else.
   buildHTML(data, ctx) is a pure function of the data. CSP-safe: addEventListener only. */
(function () {
  'use strict';
  const root = document.getElementById('cmp'), grid = document.getElementById('cmp-grid'), jump = document.getElementById('cmp-jump'), live = document.getElementById('cmp-live');
  if (!root || !grid || !jump) return;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const plural = (n, one) => nf(n) + ' ' + one + (Number(n) === 1 ? '' : 's');
  // the shape the Send Wall prints a call's gain in: +2.00x means the token tripled from the entry
  const xf = (x) => (x == null || !isFinite(x)) ? '—' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2) + 'x';
  function fmtLeft(ms) {
    if (!(ms > 0)) return 'any moment now';
    const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4), s = Math.floor((ms % 6e4) / 1e3);
    return d > 0 ? d + 'd ' + h + 'h ' + m + 'm' : h > 0 ? h + 'h ' + m + 'm ' + s + 's' : m + 'm ' + s + 's';
  }
  const day = (ms, year) => { try { return new Date(ms).toLocaleDateString('en-US', year ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' }); } catch { return ''; } };
  const medal = ['🥇', '🥈', '🥉'];
  const reduced = () => !!(window.prefersReduced && window.prefersReduced()) || document.documentElement.classList.contains('motion-off');

  /* ---------- clock: the server's now, carried forward on this device ---------- */
  let offset = 0;
  const serverNow = () => Date.now() + offset;

  /* ---------- pieces ---------- */
  function ava(u, cls) {
    return u.avatar_img && window.avatarHTML ? window.avatarHTML(u.avatar_img, cls, 'loading="lazy"')
      : '<span class="' + cls + ' cmp-ava--emoji" aria-hidden="true">' + esc(u.avatar || '🚀') + '</span>';
  }
  const ogb = (u) => (window.ogBadge && u.og ? window.ogBadge(u.og) : '');
  // every name on a board opens that person's Send Wall (tests/boardlinks.mjs)
  const nameLink = (u) => '<a class="cmp-name" href="/u/' + encodeURIComponent(u.username) + '"' + (u.accent ? ' style="color:' + esc(u.accent) + '"' : '') + '>@' + esc(u.username) + '</a>';
  const mark = (rows, username) => { const me = username ? username.toLowerCase() : null; return (rows || []).map((u) => ({ ...u, me: !!(me && String(u.username).toLowerCase() === me) })); };
  // ▲2 / ▼1 / NEW against the board this browser saw the last time the tab was opened
  function move(prev, u) {
    if (!prev) return '';
    const was = prev[String(u.username || '').toLowerCase()];
    if (was == null) return '<span class="cmp-move cmp-move--new" title="Not on this board when you last looked">NEW</span>';
    const d = was - u.rank; if (!d) return '';
    const word = d > 0 ? 'up' : 'down', n = Math.abs(d);
    return '<span class="cmp-move cmp-move--' + word + '" role="img" aria-label="' + word + ' ' + n + ' since your last visit" title="' + (d > 0 ? 'Up ' : 'Down ') + n + ' since your last visit">' + (d > 0 ? '▲' : '▼') + n + '</span>';
  }
  // top three as a podium: DOM order 1-2-3 for a screen reader, CSS puts #1 in the middle and tallest
  function podium(rows, prev, valueOf, label) {
    const top = rows.slice(0, 3); if (!top.length) return '';
    const max = Math.max(1, ...top.map(valueOf));
    return '<ol class="cmp-podium" aria-label="Top three">' + top.map((u) =>
      '<li class="cmp-step cmp-step--' + Math.min(3, u.rank) + (u.me ? ' is-me' : '') + '" style="--h:' + Math.round(44 + 66 * Math.max(0, valueOf(u)) / max) + 'px">' +
        '<div class="cmp-step-who">' + ava(u, 'cmp-ava') + '<span class="cmp-step-name">' + nameLink(u) + ogb(u) + move(prev, u) + '</span></div>' +
        '<div class="cmp-bar"><span class="cmp-bar-rank" aria-hidden="true">' + (medal[u.rank - 1] || '#' + u.rank) + '</span><span class="sr-only">Place ' + u.rank + '</span></div>' +
        '<span class="cmp-step-val">' + label(u) + '</span></li>').join('') + '</ol>';
  }
  function list(rows, prev, label) {
    const rest = rows.slice(3); if (!rest.length) return '';   // by position, like the podium: a shared rank in the top three must not drop a row
    return '<ol class="cmp-list" aria-label="Places ' + rest[0].rank + ' to ' + rest[rest.length - 1].rank + '">' + rest.map((u) =>
      '<li' + (u.me ? ' class="is-me"' : '') + '><span class="cmp-rank">#' + u.rank + '</span>' + ava(u, 'cmp-ava cmp-ava--sm') + nameLink(u) + ogb(u) + move(prev, u) + '<span class="cmp-val">' + label(u) + '</span></li>').join('') + '</ol>';
  }
  function card(id, o) {
    const t = serverNow();
    return '<article class="card cmp-card cmp-card--' + id + '" id="cmp-' + id + '" tabindex="-1" aria-labelledby="cmp-' + id + '-h">' +
      '<header class="cmp-card-head">' +
        '<h3 class="cmp-card-h" id="cmp-' + id + '-h"><span class="cmp-card-ico" aria-hidden="true">' + o.emoji + '</span>' + esc(o.title) + '</h3>' +
        '<span class="cmp-head-tools">' + (o.live ? '<span class="cmp-live-pill' + (o.over ? ' is-over' : '') + '"><i aria-hidden="true"></i>' + esc(o.live) + '</span>' : '') +
          '<button class="cmp-info" id="cmp-' + id + '-info" type="button" data-tip="Opens a note on how this board works" aria-expanded="false" aria-controls="cmp-' + id + '-tip" aria-describedby="cmp-' + id + '-tip" aria-label="How ' + esc(o.title) + ' works">ⓘ</button></span>' +
        '<div class="cmp-tip" role="tooltip" id="cmp-' + id + '-tip">' + o.how + '</div>' +
      '</header>' +
      (o.clock ? '<p class="cmp-clock">' + esc(o.clock.label) + ' <b class="cmp-count" data-ends="' + o.clock.endsAt + '">' + fmtLeft(o.clock.endsAt - t) + '</b>' +
        (o.clock.startsAt ? '<span class="cmp-prog" aria-hidden="true"><span style="width:' + Math.max(0, Math.min(100, Math.round((t - o.clock.startsAt) / (o.clock.endsAt - o.clock.startsAt) * 100))) + '%"></span></span>' : '') + '</p>' : '') +
      '<p class="cmp-lede">' + o.lede + '</p>' +
      '<div class="cmp-body">' + o.body + '</div>' +
      (o.me ? '<p class="cmp-me">' + o.me + '</p>' : '') + (o.after || '') +
      (o.cta ? '<div class="cmp-actions">' + o.cta + '</div>' : '') +
    '</article>';
  }
  const empty = (t) => '<p class="cmp-empty">' + t + '</p>';
  const go = (href, label, tip, ghost) => '<a class="btn btn-sm ' + (ghost ? 'btn-ghost' : 'btn-primary') + '" href="' + href + '" data-tip="' + esc(tip) + '">' + label + '</a>';
  const signIn = (label) => ' <button class="btn btn-sm btn-ghost" type="button" data-tip="Opens the sign-in panel so you can take part" data-cmp-signin>' + esc(label) + '</button>';

  /* ---------- the boards, in the order they are shown: the beta's results last ---------- */
  function senderCard(d, ctx) {
    const bs = d.biggestSender, n = bs.prize.winners, ladder = bs.prize.ladder || [], rows = mark(bs.top, ctx.username), mine = bs.me;
    const pts = (u) => nf(u.points) + ' pts';
    let me = '';
    if (!ctx.signedIn) me = 'Posts, reactions and calls all count.' + signIn('Sign in to join');
    else if (mine && mine.rank) {
      const edge = rows[n - 1];
      me = 'You are <b>#' + mine.rank + '</b> with <b>' + nf(mine.points) + '</b> points' + (mine.rank <= n && ladder[mine.rank - 1] ? ', in line for <b>' + ladder[mine.rank - 1] + '×</b>.'
        : edge ? '. <b>' + nf(Math.max(1, edge.points - mine.points)) + '</b> more draws level with #' + edge.rank + '.' : '.');
    } else me = 'No points yet this week. Your next post, reaction or Send Call counts.';
    if (bs.myBoost && bs.myBoost.boost > 1) me += ' <span class="cmp-carry">🏆 Your boost from last time: <b>' + bs.myBoost.boost + '×</b> until ' + esc(day(bs.myBoost.until)) + '.</span>';
    const last = bs.last && bs.last.winners && bs.last.winners.length
      ? '<p class="cmp-last">Last time: ' + bs.last.winners.slice(0, 3).map((w) => (medal[w.rank - 1] || '#' + w.rank) + ' ' + nameLink(w) + ' <span class="cmp-boost">' + w.boost + '×</span>').join(' · ') + '</p>' : '';
    return card('bs', { emoji: '🏆', title: 'Biggest Sender', live: 'Weekly', clock: { label: 'Starts over in', endsAt: bs.week.endsAt, startsAt: bs.week.startsAt },
      lede: 'The top <b>' + n + '</b> get a Send Power boost for the next ' + bs.prize.lastsDays + ' days: <b>' + ladder[0] + '×</b> for #1, down to ' + ladder[ladder.length - 1] + '× for #' + ladder.length + '.',
      body: rows.length ? podium(rows, ctx.prev.bs, (u) => u.points, pts) + list(rows, ctx.prev.bs, pts) : empty('Nobody has scored yet this week. The first post takes the lead. 🚀'),
      me, after: last, cta: go('/wall', 'Post on the Send Wall', 'Opens the Send Wall feed, where you post'),
      how: '<b>From zero every Monday, 00:00 UTC.</b> It counts what you did this week, with every boost taken out and Arcade plays left out, so nobody starts ahead. Equal scores share a place; if the last place is tied, whoever joined first takes it.' });
  }
  function callsCard(d, ctx) {
    const sc = d.sendCalls, rows = mark(sc.top, ctx.username), mine = sc.me;
    const val = (u) => '<b>' + xf(u.totalX) + '</b> <small>' + plural(u.calls, 'call') + (u.bestGrade ? ' · best ' + esc(u.bestGrade.emoji) : '') + '</small>';
    const me = !ctx.signedIn ? 'Call a token in public and see how it does.' + signIn('Sign in to call')
      : mine && mine.rank ? 'You are <b>#' + mine.rank + '</b> at <b>' + xf(mine.totalX) + '</b> across ' + plural(mine.calls, 'call') + '.'
      : 'None of your calls are on the 7-day board.';
    return card('calls', { emoji: '📣', title: 'Send Calls', live: 'Last 7 days',
      lede: 'Total peak gain on the calls you made in the last 7 days, each counted up to ' + sc.cap + 'x.',
      body: rows.length ? podium(rows, ctx.prev.calls, (u) => Math.max(0, u.totalX), val) + list(rows, ctx.prev.calls, val) : empty('No call on the board in the last 7 days. 📣'),
      me, cta: go('/wall', 'Make a Send Call', 'Opens the Send Wall, where calls are posted'),
      how: '<b>A Send Call is a public call on a token</b>, tracked from its entry price to its peak. Tokens need at least $' + nf(sc.minLiq) + ' of liquidity. A call leaves this board after 7 days and stays on your Send Wall for good. A call is an opinion, not advice.' });
  }
  function communitiesCard(d, ctx) {
    const cm = d.communities, board = cm.board || [], max = Math.max(1, ...board.map((c) => c.xpWeek));
    const joined = board.filter((c) => c.joined);
    const body = board.length ? '<ol class="cmp-comms" aria-label="Top communities this week">' + board.map((c) =>
      '<li' + (c.joined ? ' class="is-me"' : '') + '><span class="cmp-rank">' + (medal[c.rank - 1] || '#' + c.rank) + '</span>' +
        (c.image ? '<img class="cmp-cava" src="' + esc(c.image) + '" alt="" loading="lazy">' : '<span class="cmp-cava cmp-cava--txt" aria-hidden="true">' + (c.demo ? '📈' : esc(String(c.symbol || '?').slice(0, 3))) + '</span>') +
        '<span class="cmp-comm-main"><a class="cmp-name" href="/community?id=' + encodeURIComponent(c.id) + '">$' + esc(c.symbol) + '</a>' +
          (c.demo ? '<span class="cmp-sandbox">🧪 Sandbox · stock, not a token · no 10×</span>' : '') +
          '<small>' + esc(c.name) + ' · ' + plural(c.memberCount, 'member') + ' · Lv ' + c.level + (c.joined ? ' · <b>joined ✓</b>' : '') + '</small>' +
        '<span class="cmp-xpbar" aria-hidden="true"><span style="width:' + Math.max(4, Math.round(c.xpWeek / max * 100)) + '%"></span></span></span>' +
        '<span class="cmp-val">' + nf(c.xpWeek) + ' XP</span></li>').join('') + '</ol>' +
      (board.some((c) => c.demo) ? '<p class="cmp-fine">A sandbox follows a listed stock, not a token. This site is not affiliated with, endorsed by or sponsored by Robinhood Markets, Inc.</p>' : '')
      : empty('No community has scored yet this week. 🏘️');
    return card('comm', { emoji: '🏘️', title: 'Community Race', live: 'Weekly', clock: { label: 'Starts over in', endsAt: cm.week.endsAt, startsAt: cm.week.startsAt },
      lede: 'The communities whose members earned the most <b>community XP</b> this week.', body,
      me: !ctx.signedIn ? 'Join a token’s community and post there.' + signIn('Sign in to join') : joined.length ? 'You are in <b>' + joined.map((c) => '$' + esc(c.symbol)).join(', ') + '</b>. Every post there counts.' : 'Join a community and post there to move it up.',
      cta: go('/communities', 'Browse communities', 'Opens the directory of token communities'),
      how: '<b>Posts, reactions and comments on a community’s wall earn it XP</b>, capped per member each day. The week starts over on Monday, 00:00 UTC. All-time XP and the level it builds stay.' });
  }
  function squadsCard(d, ctx) {
    const sq = d.squads, board = (sq && sq.board || []).slice(0, 5), max = Math.max(1, ...board.map((s) => s.xpWeek));
    const body = !ctx.signedIn ? empty('🔒 Squads are private, so their race is shown to members only.') : !sq ? empty('The squad race could not be read just now.')
      : board.length ? '<ol class="cmp-comms" aria-label="Top squads this week">' + board.map((s) =>
        '<li><span class="cmp-rank">' + (medal[s.rank - 1] || '#' + s.rank) + '</span>' +
          (s.avatar ? '<img class="cmp-cava" src="' + esc(s.avatar) + '" alt="" loading="lazy">' : '<span class="cmp-cava cmp-cava--txt" aria-hidden="true">🛡️</span>') +
          '<span class="cmp-comm-main"><a class="cmp-name" href="/squad?id=' + encodeURIComponent(s.id) + '">' + esc(s.name) + '</a><small>' + plural(s.memberCount, 'member') + ' · Lv ' + s.level + '</small>' +
          '<span class="cmp-xpbar" aria-hidden="true"><span style="width:' + Math.max(4, Math.round(s.xpWeek / max * 100)) + '%"></span></span></span>' +
          '<span class="cmp-val">' + nf(s.xpWeek) + ' XP</span></li>').join('') + '</ol>' : empty('No squad has scored yet this week. 🛡️');
    const wk = (sq && sq.week) || d.communities.week;   // both races run on the site's one week (weekWindow)
    return card('squads', { emoji: '🛡️', title: 'Squad Race', live: 'Weekly', clock: { label: 'Starts over in', endsAt: wk.endsAt, startsAt: wk.startsAt },
      lede: 'The Send Squads that earned the most <b>squad XP</b> this week.', body,
      me: ctx.signedIn ? '' : 'Start a squad with friends, or join one.' + signIn('Sign in to see it'),
      cta: go('/communities?tab=squads', 'Open Send Squads', 'Opens the Send Squads tab on the Communities page'),
      how: '<b>A squad is a private group with its own wall and calls.</b> What its members do inside it earns squad XP, and so do pinned tokens they still hold. The week starts over on Monday, 00:00 UTC; the level stays.' });
  }
  function ogCard(d, ctx) {
    const o = d.og, t = serverNow(), tiers = [['gold', 3], ['silver', 2], ['bronze', 1]], cur = tiers.find((x) => o.tierNow === x[1]), mine = o.mine;
    const row = (state, icon, name, mult, text) => '<li class="cmp-og-row is-' + state + '"><span class="cmp-og-medal" aria-hidden="true">' + icon + '</span><b>OG ' + esc(name) + '</b><span class="cmp-og-mult">' + mult + '×</span><span class="cmp-og-state">' + text + '</span></li>';
    const rows = (o.diamond ? row('closed', '💎', 'Diamond', o.diamond.mult, 'closed ' + esc(day(o.diamond.until))) : '') + tiers.map(([k, n], i) => {
      const closes = o.closes[k], state = closes <= t ? 'closed' : o.tierNow === n ? 'open' : 'later';
      return row(state, medal[3 - n], o.name[n], o.mult[n], state === 'closed' ? 'closed ' + esc(day(closes)) : state === 'open' ? '<b>open</b> until ' + esc(day(closes, true)) : 'opens ' + esc(day(o.closes[tiers[i - 1][0]], true)));
    }).join('');
    // a badge being re-checked, paused or removed: the profile says exactly what happened and what to do (gamify.js)
    const me = !ctx.signedIn ? 'The badge follows your wallet.' + signIn('Sign in to link one')
      : mine && (mine.requal || mine.paused > (mine.tier || 0) || (mine.revoked && !mine.og)) ? 'Your OG badge has changed. Your profile has the details.'
      : mine && mine.og && mine.tier ? 'You hold <b>OG ' + esc(mine.name) + '</b>: a <b>' + o.mult[mine.tier] + '×</b> boost.'
      : o.open ? 'No badge on this account. Link a wallet on your profile to be checked.' : 'No badge on this account, and every window has closed.';
    return card('og', { emoji: '🏅', title: 'OG Badges', live: cur && o.open ? o.name[cur[1]] + ' open' : 'Closed', over: !(cur && o.open),
      clock: cur && o.open ? { label: o.name[cur[1]] + ' closes in', endsAt: o.closes[cur[0]] } : null,
      lede: 'A badge and a Send Power boost for early $SEND holders, read from the chain.',
      body: '<ol class="cmp-og" aria-label="OG windows">' + rows + '</ol>', me,
      cta: go('/about#og-rules', 'The OG rules', 'Opens the OG badge rules on the About page') + (ctx.signedIn ? go('/profile', 'My profile', 'Opens your profile, where wallets are linked', true) : ''),
      how: '<b>Checked on-chain:</b> $100 of $SEND bought while a window is open and held 24 hours, $10 still held. An earlier $SEND buy counts as Silver. Selling out of $SEND ends the badge. Not a reason to buy.' });
  }
  function hallCard(d, ctx) {
    const al = d.allTime, rows = mark(al.top, ctx.username), mine = al.me;
    const val = (u) => '<b>' + nf(u.points) + '</b> <small>Lv ' + u.level + '</small>';
    return card('all', { emoji: '👑', title: 'Hall of Fame', live: 'All time',
      lede: 'Total <b>Send Power</b>, every boost counted.',
      body: rows.length ? podium(rows, ctx.prev.all, (u) => u.points, val) + list(rows, ctx.prev.all, val) : empty('Nobody has scored yet.'),
      me: !ctx.signedIn ? 'Everything you do here adds up.' + signIn('Sign in to join') : mine && mine.rank ? 'You are <b>#' + nf(mine.rank) + '</b> with <b>' + nf(mine.points) + '</b> Send Power, level ' + mine.level + '.' : 'No Send Power yet. Your first post starts the count.',
      cta: ctx.signedIn ? go('/profile', 'My Send Power', 'Opens your profile with your Send Power total', true) : go('/about', 'How Send Power works', 'Opens the About page: what earns Send Power and how levels work', true),
      how: '<b>The long game.</b> Posts, reactions, calls and check-ins add Send Power, your boosts add to each one, and Arcade plays move it up or down. Everyone began again from zero when the beta ended.' });
  }
  function betaCard(d, ctx) {
    const b = d.beta;
    if (!b) return card('beta', { emoji: '🏁', title: 'The 90-Day Beta', live: 'Final', over: true, lede: 'How the beta finished.', body: empty('The beta’s board could not be read just now.'), how: 'The final board of the site’s 90-day beta.' });
    const rows = mark(b.top, ctx.username), pts = (u) => nf(u.points) + ' SP', mine = b.me;
    const me = !ctx.signedIn || !mine ? '' : mine.rank ? '🏅 You finished <b>#' + mine.rank + '</b>. Your badge adds a <b>' + b.badgeMult + '×</b> boost.' : b.settled && mine.points > 0 ? 'You finished with <b>' + nf(mine.points) + '</b> Send Power.' : '';
    return card('beta', { emoji: '🏁', title: 'The 90-Day Beta', live: b.settled ? 'Final' : b.over ? 'Finishing' : 'Live', over: b.settled,
      clock: b.over ? null : { label: 'Ends in', endsAt: b.endsAt },
      lede: b.settled ? 'Ended ' + esc(day(b.endsAt, true)) + '. Every balance went back to zero, and the top ' + b.topN + ' kept a permanent badge with a <b>' + b.badgeMult + '×</b> Send Power boost.'
        : 'When the beta ends, every balance goes back to zero and the top ' + b.topN + ' keep a permanent badge with a <b>' + b.badgeMult + '×</b> Send Power boost.',
      body: rows.length ? podium(rows, null, (u) => u.points, pts) + list(rows, null, pts) : empty('Nobody finished on the board.'), me,
      how: '<b>The beta is where the numbers got tuned</b>, so its balances did not carry over. Final scores stay on the record here. A badge has no monetary value and can’t be sold or transferred.' });
  }
  const BOARDS = [['bs', '🏆', 'Biggest Sender', senderCard], ['calls', '📣', 'Send Calls', callsCard], ['comm', '🏘️', 'Community Race', communitiesCard], ['squads', '🛡️', 'Squad Race', squadsCard],
    ['og', '🏅', 'OG Badges', ogCard], ['all', '👑', 'Hall of Fame', hallCard], ['beta', '🏁', '90-Day Beta', betaCard]];
  function buildHTML(d, ctx) {
    return { cards: BOARDS.map((b) => b[3](d, ctx)).join(''),
      links: BOARDS.map(([id, e, l]) => '<a class="cmp-chip" id="cmp-go-' + id + '" href="#cmp-' + id + '" data-tip="Jumps to the ' + esc(l) + ' board"><span aria-hidden="true">' + e + '</span>' + esc(l) + '</a>').join('') };
  }

  /* ---------- the last visit's ranks (movement marks) ---------- */
  const SNAP = 'sendit_cmp_ranks';
  const prev = (() => { try { const s = JSON.parse(localStorage.getItem(SNAP) || 'null') || {}; return { bs: s.bs || null, calls: s.calls || null, all: s.all || null }; } catch { return { bs: null, calls: null, all: null }; } })();
  function writeSnap(d) {
    const m = (rows) => { const o = {}; (rows || []).forEach((u) => { if (u && u.username) o[String(u.username).toLowerCase()] = u.rank; }); return o; };
    try { localStorage.setItem(SNAP, JSON.stringify({ at: Date.now(), bs: m(d.biggestSender.top), calls: m(d.sendCalls.top), all: m(d.allTime.top) })); } catch {}
  }

  /* ---------- state ---------- */
  let data = null, painted = null, pending = false, lastJSON = '', readAt = 0, refetchAt = 0, seq = 0, beta = null, landed = false;
  const shown = () => !root.hidden && !document.hidden;
  const who = () => ((window.AUTH && AUTH.user) ? String(AUTH.user.username || '') : null);
  /* A repaint replaces the boards wholesale, so it never happens under someone's hands: not while an ⓘ note is open and not while the
     keyboard is on a control with no id of its own. The update waits (pending) and lands the moment they leave. */
  const focusInside = () => { const a = document.activeElement; return a && a !== root && root.contains(a) ? a : null; };
  const busy = () => { const a = focusInside(); return !!root.querySelector('.cmp-card-head.is-open') || !!(a && !a.id); };
  function render() {
    if (!data) return;
    if (painted && busy()) { pending = true; return; }
    const keep = focusInside(), keepId = keep ? keep.id : null;
    const parked = [...root.querySelectorAll('.cmp-card-head.is-dismissed')].map((h) => h.closest('.cmp-card').id);   // a note closed with Esc stays closed across the repaint
    const { cards, links } = buildHTML(data, { signedIn: who() !== null, username: who(), prev });
    grid.innerHTML = cards; jump.innerHTML = links;
    root.setAttribute('aria-busy', 'false');
    parked.forEach((id) => { const h = document.querySelector('#' + id + ' .cmp-card-head'); if (h) h.classList.add('is-dismissed'); });
    if (keepId) { const el = document.getElementById(keepId); if (el) el.focus({ preventScroll: true }); }
    pending = false;
    if (painted) {
      const lead = (d) => (d.biggestSender.top[0] || {}).username;
      if (lead(painted) !== lead(data) && lead(data)) live.textContent = lead(data) + ' now leads Biggest Sender.';
    }
    painted = data; writeSnap(data);
    // a link straight to one board (/beta is /arcade#cmp-beta): the boards arrive after the browser looked for it
    if (!landed) { landed = true; const el = /^#cmp-[a-z]+$/.test(location.hash) && document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView({ behavior: 'instant', block: 'start' }); }
  }
  const flush = () => { if (pending && !busy()) render(); };
  async function read(path) {
    const r = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  async function load() {
    const mine = ++seq, asked = who(); readAt = Date.now();
    try {
      const [j, sq, b] = await Promise.all([read('/api/competitions'), asked === null ? null : read('/api/squads/weekly').catch(() => null), beta || read('/api/beta').catch(() => null)]);
      if (mine !== seq) return;   // someone signed in or out meanwhile: that read answers
      if (b && b.settled) beta = b;   // a final board does not change: read once per person
      offset = (Number(j.serverNow) || Date.now()) - Date.now();
      const next = { ...j, squads: sq, beta: b };
      const txt = asked + JSON.stringify(next, (k, v) => (k === 'serverNow' || k === 'msLeft' ? undefined : v));
      if (txt === lastJSON) return;   // nothing moved: leave the page (and the focus) alone
      lastJSON = txt; data = next; render();
    } catch {
      if (mine !== seq || data) return;   // a failed re-read keeps the last boards
      grid.innerHTML = '<p class="cmp-empty cmp-err" role="alert">The boards could not be reached. <button class="btn btn-sm btn-ghost" type="button" data-tip="Asks the server for the boards again" data-cmp-retry>Try again</button></p>';
      root.setAttribute('aria-busy', 'false');
    }
  }
  function tick() {
    if (!shown() || !data) return;
    const t = serverNow(); let due = false;
    root.querySelectorAll('.cmp-count[data-ends]').forEach((el) => {
      const ends = Number(el.dataset.ends), s = fmtLeft(ends - t);
      if (el.textContent !== s) el.textContent = s;
      if (ends <= t) due = true;
    });
    if (due && t > refetchAt) { refetchAt = t + 15000; load(); }   // a clock ran out: the board has started over
  }

  /* ---------- interaction ---------- */
  function closeTips() {
    root.querySelectorAll('.cmp-card-head.is-open').forEach((h) => { h.classList.remove('is-open'); const b = h.querySelector('.cmp-info'); if (b) b.setAttribute('aria-expanded', 'false'); });
    setTimeout(flush, 0);
  }
  // Esc closes a note however it was shown (WCAG 1.4.13): one shown by hover or focus is CSS's, so it is parked until the pointer or focus leaves
  const unpark = (e) => { const h = e.target.closest('.cmp-card-head'); if (h && !h.contains(e.relatedTarget)) h.classList.remove('is-dismissed'); };
  root.addEventListener('mouseout', unpark);
  root.addEventListener('focusout', (e) => { unpark(e); setTimeout(flush, 0); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && shown()) { closeTips(); root.querySelectorAll('.cmp-card-head').forEach((h) => h.classList.add('is-dismissed')); } });
  root.addEventListener('click', (e) => {
    const info = e.target.closest('.cmp-info');
    if (info) {
      const h = info.closest('.cmp-card-head'), open = !h.classList.contains('is-open');
      closeTips(); h.classList.remove('is-dismissed');
      if (open) { h.classList.add('is-open'); info.setAttribute('aria-expanded', 'true'); } else info.blur();
      return;
    }
    const to = e.target.closest('.cmp-chip');
    if (to) {   // a jump inside the tab: scroll and move the focus, the address left at the tab's
      const el = document.getElementById(to.getAttribute('href').slice(1)); if (!el) return;
      e.preventDefault(); el.scrollIntoView({ behavior: reduced() ? 'instant' : 'smooth', block: 'start' });
      el.focus({ preventScroll: true });   // each card takes the focus (tabindex -1), so a repaint can hand it back
      return;
    }
    if (!e.target.closest('.cmp-tip')) closeTips();
    if (e.target.closest('[data-cmp-signin]')) { if (window.AUTH && AUTH.open) AUTH.open(); return; }
    if (e.target.closest('[data-cmp-retry]')) { grid.innerHTML = '<p class="cmp-loading">Loading the boards…</p>'; load(); }
  });

  /* ---------- when to read: the tab shown for the first time, every 45 s while it is, and when someone signs in or out ---------- */
  const fresh = () => { if (shown() && Date.now() - readAt >= 45000) load(); };
  document.addEventListener('arcade:tab', fresh);
  document.addEventListener('visibilitychange', fresh);
  setInterval(tick, 1000); setInterval(fresh, 5000);
  let asWho;
  const boot = () => { const u = who(); if (asWho !== undefined && u === asWho) return; asWho = u; lastJSON = ''; readAt = 0; beta = null; fresh(); };
  document.addEventListener('auth:change', boot);
  if (window.AUTH && AUTH.ready && AUTH.ready.then) AUTH.ready.then(boot, boot); else boot();
})();
