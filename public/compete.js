/* ===== compete.js — the Arcade's Leaderboards tab ==================================================
   Owner, 2026-12-26: "add the SendRH leaderboards back to the arcade page as a tab … show all the opportunities to
   leaderboards on SendRH to participate in and show the results of the 90-day Beta as the last option"; then, the same day:
   "simple and intuitive to understand … show them as little icons like you do with the other games that then take the user
   to the leaderboard in the leaderboard tab". So the tab is a menu of tiles (written in arcade.html, like the games'), each
   with who leads and where you stand; a tile opens its one board in the menu's place (#cmp-<board>, so Back, a bookmark and
   /beta all work), and "All leaderboards" (#leaderboards) brings the menu back. The hub's tiles open the same boards.
   GET /api/competitions feeds the public ones, /api/squads/weekly the squads (read with a session, never without) and
   /api/beta the beta; every number, window and date is the server's. They are read when the tab is first shown, then every
   45 s while it is on screen. Words here follow the Arcade's rule (tests/arcade.mjs): play and send, nothing else.
   CSP-safe: addEventListener only. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const root = $('cmp'), menu = $('cmp-menu'), board = $('cmp-board'), slot = $('cmp-slot'), note = $('cmp-note'), live = $('cmp-live');
  if (!root || !menu || !board || !slot) return;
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
  // one board: what it is and its clock, the standings, then where you stand and what to do (compete.css sets them side by side on a wide screen)
  function card(id, o) {
    const t = serverNow();
    return '<article class="card cmp-card cmp-card--' + id + '" id="cmp-' + id + '" tabindex="-1" aria-labelledby="cmp-' + id + '-h">' +
      '<header class="cmp-card-head">' +
        '<h2 class="cmp-card-h" id="cmp-' + id + '-h"><span class="cmp-card-ico" aria-hidden="true">' + o.emoji + '</span>' + esc(o.title) + '</h2>' +
        (o.live ? '<span class="cmp-live-pill' + (o.over ? ' is-over' : '') + '"><i aria-hidden="true"></i>' + esc(o.live) + '</span>' : '') +
      '</header>' +
      '<div class="cmp-about"><p class="cmp-lede">' + o.lede + '</p>' +
        (o.clock ? '<p class="cmp-clock">' + esc(o.clock.label) + ' <b class="cmp-count" data-ends="' + o.clock.endsAt + '">' + fmtLeft(o.clock.endsAt - t) + '</b>' +
          (o.clock.startsAt ? '<span class="cmp-prog" aria-hidden="true"><span style="width:' + Math.max(0, Math.min(100, Math.round((t - o.clock.startsAt) / (o.clock.endsAt - o.clock.startsAt) * 100))) + '%"></span></span>' : '') + '</p>' : '') +
      '</div>' +
      '<div class="cmp-body">' + o.body + '</div>' +
      '<div class="cmp-do">' + (o.me ? '<p class="cmp-me">' + o.me + '</p>' : '') + (o.after || '') +
        (o.cta ? '<div class="cmp-actions">' + o.cta + '</div>' : '') +
        '<details class="cmp-how"><summary id="cmp-' + id + '-how" data-tip="Shows how this board is counted">How it works</summary><p>' + o.how + '</p></details>' +
      '</div>' +
    '</article>';
  }
  const empty = (t) => '<p class="cmp-empty">' + t + '</p>';
  const go = (href, label, tip, ghost) => '<a class="btn btn-sm ' + (ghost ? 'btn-ghost' : 'btn-primary') + '" href="' + href + '" data-tip="' + esc(tip) + '">' + label + '</a>';
  const signIn = (label) => '<button class="btn btn-sm btn-primary" type="button" data-tip="Opens the sign-in panel so you can take part" data-cmp-signin>' + esc(label) + '</button>';
  // someone signed out gets one thing to do, signing in, beside a page worth reading without an account
  const act = (ctx, label, more) => (ctx.signedIn ? '' : signIn(label)) + more;

  /* ---------- the boards ---------- */
  function senderCard(d, ctx) {
    const bs = d.biggestSender, n = bs.prize.winners, ladder = bs.prize.ladder || [], rows = mark(bs.top, ctx.username), mine = bs.me;
    const pts = (u) => nf(u.points) + ' pts';
    let me = '';
    if (!ctx.signedIn) me = 'Posts, reactions and calls all count.';
    else if (mine && mine.rank) {
      const edge = rows[n - 1];
      me = 'You are <b>#' + mine.rank + '</b> with <b>' + nf(mine.points) + '</b> points' + (mine.rank <= n && ladder[mine.rank - 1] ? ', in line for <b>' + ladder[mine.rank - 1] + '×</b>.'
        : edge ? '. <b>' + nf(Math.max(1, edge.points - mine.points)) + '</b> more draws level with #' + edge.rank + '.' : '.');
    } else me = 'No points yet this week. Your next post, reaction or Send Call counts.';
    if (bs.myBoost && bs.myBoost.boost > 1) me += ' <span class="cmp-carry">🏆 Your boost from last time: <b>' + bs.myBoost.boost + '×</b> until ' + esc(day(bs.myBoost.until)) + '.</span>';
    const last = bs.last && bs.last.winners && bs.last.winners.length
      ? '<p class="cmp-last">Last time: ' + bs.last.winners.slice(0, 3).map((w) => (medal[w.rank - 1] || '#' + w.rank) + ' ' + nameLink(w) + ' <span class="cmp-boost">' + w.boost + '×</span>').join(' · ') + '</p>' : '';
    return card('bs', { emoji: '🏆', title: 'Biggest Sender', live: 'Weekly', clock: { label: 'Starts over in', endsAt: bs.week.endsAt, startsAt: bs.week.startsAt },
      lede: 'The most points this week. The top <b>' + n + '</b> get a Send Power boost for the next ' + bs.prize.lastsDays + ' days: <b>' + ladder[0] + '×</b> for #1, down to ' + ladder[ladder.length - 1] + '× for #' + ladder.length + '.',
      body: rows.length ? podium(rows, ctx.prev.bs, (u) => u.points, pts) + list(rows, ctx.prev.bs, pts) : empty('Nobody has scored yet this week. The first post takes the lead. 🚀'),
      me, after: last, cta: ctx.signedIn ? go('/wall', 'Post on the Send Wall', 'Opens the Send Wall feed, where you post') : signIn('Sign in to join'),
      how: '<b>From zero every Monday, 00:00 UTC.</b> It counts what you did this week, with every boost taken out and Arcade plays left out, so nobody starts ahead. Equal scores share a place; if the last place is tied, whoever joined first takes it.' });
  }
  function callsCard(d, ctx) {
    const sc = d.sendCalls, rows = mark(sc.top, ctx.username), mine = sc.me;
    const val = (u) => '<b>' + xf(u.totalX) + '</b> <small>' + plural(u.calls, 'call') + (u.bestGrade ? ' · best ' + esc(u.bestGrade.emoji) : '') + '</small>';
    const me = !ctx.signedIn ? 'Call a token in public and see how it does.'
      : mine && mine.rank ? 'You are <b>#' + mine.rank + '</b> at <b>' + xf(mine.totalX) + '</b> across ' + plural(mine.calls, 'call') + '.'
      : 'None of your calls are on the 7-day board.';
    return card('calls', { emoji: '📣', title: 'Send Calls', live: 'Last 7 days',
      lede: 'Total peak gain on the calls you made in the last 7 days, each counted up to ' + sc.cap + 'x.',
      body: rows.length ? podium(rows, ctx.prev.calls, (u) => Math.max(0, u.totalX), val) + list(rows, ctx.prev.calls, val) : empty('No call on the board in the last 7 days. 📣'),
      me, cta: ctx.signedIn ? go('/wall', 'Make a Send Call', 'Opens the Send Wall, where calls are posted') : signIn('Sign in to call'),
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
      me: !ctx.signedIn ? 'Join a token’s community and post there.' : joined.length ? 'You are in <b>' + joined.map((c) => '$' + esc(c.symbol)).join(', ') + '</b>. Every post there counts.' : 'Join a community and post there to move it up.',
      cta: act(ctx, 'Sign in to join', go('/communities', 'Browse communities', 'Opens the directory of token communities', !ctx.signedIn)),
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
      me: ctx.signedIn ? '' : 'Start a squad with friends, or join one.',
      cta: ctx.signedIn ? go('/communities?tab=squads', 'Open Send Squads', 'Opens the Send Squads tab on the Communities page') : signIn('Sign in to see it'),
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
    const me = !ctx.signedIn ? 'The badge follows your wallet.'
      : mine && (mine.requal || mine.paused > (mine.tier || 0) || (mine.revoked && !mine.og)) ? 'Your OG badge has changed. Your profile has the details.'
      : mine && mine.og && mine.tier ? 'You hold <b>OG ' + esc(mine.name) + '</b>: a <b>' + o.mult[mine.tier] + '×</b> boost.'
      : o.open ? 'No badge on this account. Link a wallet on your profile to be checked.' : 'No badge on this account, and every window has closed.';
    return card('og', { emoji: '🏅', title: 'OG Badges', live: cur && o.open ? o.name[cur[1]] + ' open' : 'Closed', over: !(cur && o.open),
      clock: cur && o.open ? { label: o.name[cur[1]] + ' closes in', endsAt: o.closes[cur[0]] } : null,
      lede: 'A badge and a Send Power boost for early $SEND holders, read from the chain.',
      body: '<ol class="cmp-og" aria-label="OG windows">' + rows + '</ol>', me,
      cta: (ctx.signedIn ? go('/profile', 'My profile', 'Opens your profile, where wallets are linked') : signIn('Sign in to link one')) + go('/about#og-rules', 'The OG rules', 'Opens the OG badge rules on the About page', true),
      how: '<b>Checked on-chain:</b> $100 of $SEND bought while a window is open and held 24 hours, $10 still held. An earlier $SEND buy counts as Silver. Selling out of $SEND ends the badge. Not a reason to buy.' });
  }
  function hallCard(d, ctx) {
    const al = d.allTime, rows = mark(al.top, ctx.username), mine = al.me;
    const val = (u) => '<b>' + nf(u.points) + '</b> <small>Lv ' + u.level + '</small>';
    return card('all', { emoji: '👑', title: 'Hall of Fame', live: 'All time',
      lede: 'Total <b>Send Power</b>, every boost counted.',
      body: rows.length ? podium(rows, ctx.prev.all, (u) => u.points, val) + list(rows, ctx.prev.all, val) : empty('Nobody has scored yet.'),
      me: !ctx.signedIn ? 'Everything you do here adds up.' : mine && mine.rank ? 'You are <b>#' + nf(mine.rank) + '</b> with <b>' + nf(mine.points) + '</b> Send Power, level ' + mine.level + '.' : 'No Send Power yet. Your first post starts the count.',
      cta: ctx.signedIn ? go('/profile', 'My Send Power', 'Opens your profile with your Send Power total') : signIn('Sign in to join') + go('/about', 'How Send Power works', 'Opens the About page: what earns Send Power and how levels work', true),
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
  const BOARDS = { bs: senderCard, calls: callsCard, comm: communitiesCard, squads: squadsCard, og: ogCard, all: hallCard, beta: betaCard };

  /* ---------- the tiles' last line: who leads, and your own place ---------- */
  const leads = (rows, name, none, me) => {
    if (!rows || !rows.length) return none;
    const tie = rows[1] && rows[1].rank === rows[0].rank, mine = me && me.rank;
    return mine === 1 && !tie ? 'You lead' : (tie ? 'A tie for the lead' : name(rows[0]) + ' leads') + yours(me);
  };
  const at = (u) => '@' + u.username, yours = (m) => (m && m.rank ? ' · you’re #' + nf(m.rank) : '');
  const nowLine = {
    bs: (d) => leads(d.biggestSender.top, at, 'No points yet', d.biggestSender.me),
    calls: (d) => leads(d.sendCalls.top, at, 'No call yet', d.sendCalls.me),
    comm: (d) => leads(d.communities.board, (c) => '$' + c.symbol, 'No points yet'),
    squads: (d, ctx) => !ctx.signedIn ? '🔒 Members only' : !d.squads ? '' : leads(d.squads.board, (s) => s.name, 'No points yet'),
    og: (d) => { const o = d.og, k = { 3: 'gold', 2: 'silver', 1: 'bronze' }[o.tierNow]; return o.mine && o.mine.og && o.mine.tier ? 'You hold ' + o.mine.name : k && o.open ? o.name[o.tierNow] + ' is open until ' + day(o.closes[k]) : 'Every window has closed'; },
    all: (d) => leads(d.allTime.top, at, 'No points yet', d.allTime.me),
    beta: (d) => { const b = d.beta; return !b || !b.top.length ? '' : b.settled ? (b.me && b.me.rank ? 'You finished #' + b.me.rank : at(b.top[0]) + ' finished first') : leads(b.top, at, ''); },
  };

  /* ---------- the last visit's ranks (movement marks) ---------- */
  const SNAP = 'sendit_cmp_ranks';
  const prev = (() => { try { const s = JSON.parse(localStorage.getItem(SNAP) || 'null') || {}; return { bs: s.bs || null, calls: s.calls || null, all: s.all || null }; } catch { return { bs: null, calls: null, all: null }; } })();
  function writeSnap(d) {
    const m = (rows) => { const o = {}; (rows || []).forEach((u) => { if (u && u.username) o[String(u.username).toLowerCase()] = u.rank; }); return o; };
    try { localStorage.setItem(SNAP, JSON.stringify({ at: Date.now(), bs: m(d.biggestSender.top), calls: m(d.sendCalls.top), all: m(d.allTime.top) })); } catch {}
  }

  /* ---------- state ---------- */
  let data = null, painted = null, pending = false, lastJSON = '', readAt = 0, refetchAt = 0, seq = 0, beta = null, open = null;
  const shown = () => !root.hidden && !document.hidden;
  const who = () => ((window.AUTH && AUTH.user) ? String(AUTH.user.username || '') : null);
  const inAddress = () => { const m = /^#cmp-([a-z]+)$/.exec(location.hash); return m && Object.hasOwn(BOARDS, m[1]) ? m[1] : null; };
  /* A repaint replaces the open board wholesale, so it never happens while the keyboard is on something in it that has no id of its own:
     the update waits (pending) and lands the moment the focus leaves. */
  const focusInside = () => { const a = document.activeElement; return a && a !== slot && slot.contains(a) ? a : null; };
  const busy = () => { const a = focusInside(); return !!(a && !a.id); };
  function draw() {
    const ctx = { signedIn: who() !== null, username: who(), prev };
    menu.hidden = !!open; board.hidden = !open;
    if (data) for (const id of Object.keys(BOARDS)) { const el = $('cmp-now-' + id), s = nowLine[id](data, ctx); if (el && el.textContent !== s) el.textContent = s; }
    if (!open) { slot.innerHTML = ''; return; }
    const keep = focusInside(), was = slot.querySelector('.cmp-card'), how = slot.querySelector('.cmp-how'), openHow = !!(was && was.id === 'cmp-' + open && how && how.open);
    slot.innerHTML = data ? BOARDS[open](data, ctx) : '<p class="cmp-loading">Loading the board…</p>';
    if (openHow) { const h = slot.querySelector('.cmp-how'); if (h) h.open = true; }
    if (keep) { const el = $(keep.id); if (el) el.focus({ preventScroll: true }); }
  }
  function render() {
    if (!data) return;
    if (busy()) { pending = true; return; }
    draw(); pending = false; root.setAttribute('aria-busy', 'false');
    if (painted && data !== painted) {
      const lead = (d) => (d.biggestSender.top[0] || {}).username;
      if (lead(painted) !== lead(data) && lead(data)) live.textContent = lead(data) + ' now leads Biggest Sender.';
    }
    if (data !== painted) writeSnap(data);
    painted = data;
  }
  const flush = () => { if (pending && !busy()) render(); };

  /* ---------- the menu or one board: the address says which ---------- */
  function sync(arrived) {
    if (root.hidden) { if (open) { open = null; draw(); } return; }
    const was = open, inside = root.contains(document.activeElement);
    open = inAddress();
    if (open !== was || arrived) {
      draw();
      const tabs = $('arc-tabs');   // the tabs, then the board: opening one never leaves it below the fold
      if (tabs && (open || arrived || tabs.getBoundingClientRect().top < 0)) tabs.scrollIntoView({ behavior: 'instant', block: 'start' });
      if (!arrived) { const el = open ? $('cmp-' + open) || $('cmp-back') : was && inside ? $('cmp-go-' + was) : null; if (el) el.focus({ preventScroll: true }); }
    }
    fresh();
  }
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
      lastJSON = txt; data = next; note.hidden = true; render();
    } catch {
      if (mine !== seq || data) return;   // a failed re-read keeps the last boards
      note.innerHTML = 'The boards could not be reached. <button class="btn btn-sm btn-ghost" type="button" data-tip="Asks the server for the boards again" data-cmp-retry>Try again</button>';
      note.hidden = false; root.setAttribute('aria-busy', 'false');
      const wait = slot.querySelector('.cmp-loading'); if (wait) wait.remove();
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

  /* ---------- interaction (the tiles and "All leaderboards" are plain links: arcadepage.js follows the address) ---------- */
  root.addEventListener('focusout', () => setTimeout(flush, 0));
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-cmp-signin]')) { if (window.AUTH && AUTH.open) AUTH.open(); return; }
    if (e.target.closest('[data-cmp-retry]')) { note.hidden = true; draw(); load(); }
  });

  /* ---------- when to read: the tab shown for the first time, every 45 s while it is, and when someone signs in or out ---------- */
  const fresh = () => { if (shown() && Date.now() - readAt >= 45000) load(); };
  document.addEventListener('arcade:tab', () => sync());
  document.addEventListener('visibilitychange', fresh);
  setInterval(tick, 1000); setInterval(fresh, 5000);
  let asWho;
  const boot = () => { const u = who(); if (asWho !== undefined && u === asWho) return; asWho = u; lastJSON = ''; readAt = 0; beta = null; fresh(); };
  document.addEventListener('auth:change', boot);
  if (!root.hidden) sync(true);   // someone arrived at a board, or at the tab
  if (window.AUTH && AUTH.ready && AUTH.ready.then) AUTH.ready.then(boot, boot); else boot();
})();
