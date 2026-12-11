'use strict';
/* Games an app's members play each other with their Send Power (owner, 2026-12-11: "update all the sports games so you can play
   right now with send power against each other also in every game"). The app's own server runs the match (sendy.gg's sports); this
   keeps the Send Power, by Send Chess's rules: everyone in a match puts in the same amount, it leaves their Send Power as they
   lock in, and the players who take the match get all of it, less the Arcade's 1%, shared evenly. A tie, a match called off and
   one nobody reported within KEEP_MS send each player their own back.

   What an app can and cannot do: it names a match, the members in it and who took it. It can never send a member more than its
   players put in, reach a member who did not allow it (lib/oidc.js, the send.play scope), or keep anything: what is put in lives
   in app_plays until it goes back. Every step is all or nothing, and safe to ask twice (a lost answer is asked again).
   Each amount is a whole number from MIN to MAX. Points move as the Arcade's do: users.points and one points_events row of kind
   'arcade', so it never counts toward a season, a quest or a Sender figure; one arcade_plays row a player, game 'sendygg'. */
const MIN = 10, MAX = 1000, MAX_PLAYERS = 22, RAKE_BPS = 100, KEEP_MS = 6 * 36e5;
const MATCH_RE = /^[A-Za-z0-9_-]{6,48}$/, GAME_RE = /^[a-z][a-z0-9]{1,23}$/;

class PlayError extends Error { constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; } }

function createAppPlays({ db, now, log = () => {} }) {
  db.exec(`CREATE TABLE IF NOT EXISTS app_plays (
    client_id TEXT NOT NULL,
    match TEXT NOT NULL,
    game TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'in',   -- 'in' (put in) | 'back' (sent back before the match) | 'done' (the match is over)
    back INTEGER,                       -- what the match sent this player
    created_at INTEGER NOT NULL,
    ended_at INTEGER,
    PRIMARY KEY (client_id, match, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_app_plays_in ON app_plays(state, created_at);`);
  const q = {
    rows: db.prepare('SELECT * FROM app_plays WHERE client_id = ? AND match = ?'),
    points: db.prepare('SELECT points FROM users WHERE id = ? AND deleted_at IS NULL'),
    put: db.prepare("INSERT OR REPLACE INTO app_plays (client_id, match, game, user_id, amount, state, back, created_at, ended_at) VALUES (?, ?, ?, ?, ?, 'in', NULL, ?, NULL)"),
    end: db.prepare('UPDATE app_plays SET state = ?, back = ?, ended_at = ? WHERE client_id = ? AND match = ? AND user_id = ?'),
    move: db.prepare('UPDATE users SET points = points + ? WHERE id = ?'),
    event: db.prepare("INSERT INTO points_events (user_id, kind, amount, base, mult, ref, created_at, comp_amount) VALUES (?, 'arcade', ?, ?, 1, NULL, ?, 0)"),
    play: db.prepare("INSERT INTO arcade_plays (user_id, game, stake, payout, rand, params, events, created_at) VALUES (?, 'sendygg', ?, ?, '', ?, NULL, ?)"),
    old: db.prepare("SELECT DISTINCT client_id, match FROM app_plays WHERE state = 'in' AND created_at < ?"),
  };
  const balance = (uid) => { const r = q.points.get(uid); return r ? r.points || 0 : null; };
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const out = fn(); db.exec('COMMIT'); return out; }
    catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  }
  // Send Power in or out of a member's own; an account deleted since has nothing to send back to
  function move(uid, amount, t) {
    if (!amount || balance(uid) == null) return;
    q.move.run(amount, uid); q.event.run(uid, amount, amount, t);
  }
  function names(match, game) {
    if (!MATCH_RE.test(String(match || ''))) throw new PlayError('invalid_request', 'match is 6 to 48 letters, digits, - or _');
    if (game !== undefined && !GAME_RE.test(String(game || ''))) throw new PlayError('invalid_request', 'game is one short lower-case word');
  }
  /** A member puts `amount` in for a match. Asked again for the same match it is the same answer, never twice the amount. */
  function hold(client, { match, game, amount }, uid) {
    names(match, game);
    if (!Number.isInteger(amount) || amount < MIN || amount > MAX) throw new PlayError('invalid_request', 'a whole amount of Send Power from ' + MIN + ' to ' + MAX);
    return tx(() => {
      const rows = q.rows.all(client, match), mine = rows.find((r) => r.user_id === uid), t = now();
      if (rows.some((r) => r.state === 'done')) throw new PlayError('match_over', 'that match is over', 409);
      const others = rows.filter((r) => r.state === 'in' && r.user_id !== uid);
      if (others.some((r) => r.amount !== amount || r.game !== game)) throw new PlayError('invalid_request', 'everyone in a match puts in the same amount');
      if (mine && mine.state === 'in') {
        if (mine.amount !== amount) throw new PlayError('invalid_request', 'already in this match for ' + mine.amount);
        return { balance: balance(uid) };
      }
      if (others.length >= MAX_PLAYERS) throw new PlayError('full', 'that match is full', 409);
      const have = balance(uid);
      if (have == null || amount > have) throw new PlayError('not_enough', have > 0 ? 'That is more Send Power than you have (' + have.toLocaleString('en-US') + ')' : 'You have no Send Power to play with yet: earn some on SendRH.com first', 409);
      q.put.run(client, match, game, uid, amount, t);
      move(uid, -amount, t);
      return { balance: balance(uid) };
    });
  }
  /** One player out before the match: their own back. */
  function back(client, { match }, uid) {
    names(match);
    return tx(() => {
      const r = q.rows.all(client, match).find((x) => x.user_id === uid && x.state === 'in');
      if (r) { const t = now(); move(uid, r.amount, t); q.end.run('back', r.amount, t, client, match, uid); }
      return { balance: balance(uid) };
    });
  }
  /* The match's end. `winners` (user ids): they share what everyone put in, less 1%; null, nobody, or everyone: each player's
     own back, whole. `players` (user ids, when the app says who played): anyone else who is in gets their own back first (the
     app's word that they left never reached here). Returns { already, players: [{ uid, amount, back, balance }] }. */
  function end(client, { match }, winners, { play = true, players = null } = {}) {
    names(match);
    return tx(() => {
      const rows = q.rows.all(client, match), all = rows.filter((r) => r.state === 'in'), t = now();
      const inn = players ? all.filter((r) => players.includes(r.user_id)) : all;
      const done = rows.filter((r) => r.state === 'done');
      const say = (list) => list.map((r) => ({ uid: r.user_id, amount: r.amount, back: r.back, balance: balance(r.user_id) }));
      if (!inn.length) return { already: true, players: say(done) };
      const won = winners ? inn.filter((r) => winners.includes(r.user_id)) : [];
      if (winners && winners.some((w) => !inn.some((r) => r.user_id === w))) throw new PlayError('invalid_request', 'a winner is not in that match');
      for (const r of all) if (!inn.includes(r)) { move(r.user_id, r.amount, t); q.end.run('back', r.amount, t, client, match, r.user_id); }
      const decided = won.length > 0 && won.length < inn.length;
      const pot = inn.reduce((n, r) => n + r.amount, 0), share = decided ? Math.floor((pot - Math.floor(pot * RAKE_BPS / 10000)) / won.length) : 0;
      for (const r of inn) {
        r.back = decided ? (won.includes(r) ? share : 0) : r.amount;
        move(r.user_id, r.back, t);
        q.end.run('done', r.back, t, client, match, r.user_id);
        if (play && balance(r.user_id) != null) q.play.run(r.user_id, r.amount, r.back, r.game, t);
      }
      return { already: false, players: say(inn) };
    });
  }
  const settle = (client, o, winners, players = null) => end(client, o, winners, { players });
  const off = (client, o) => end(client, o, null, { play: false });
  // a match whose app never said how it ended (a crash there): everyone's own goes back
  function sweep() {
    for (const { client_id, match } of q.old.all(now() - KEEP_MS)) {
      try { off(client_id, { match }); log('[app plays] ' + match + ' was never finished: every player’s own Send Power went back'); }
      catch (e) { log('[app plays] sending ' + match + ' back: ' + e.message); }
    }
  }
  return { hold, back, settle, off, sweep, balance };
}
module.exports = { createAppPlays, PlayError, MIN, MAX, KEEP_MS, RAKE_BPS };
