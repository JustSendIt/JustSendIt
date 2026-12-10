/* Send Chess (owner, 2026-12-09: "Add in a game into the arcade that allows users to play chess against each other for send power").
   The rules of chess, written for this site and played by the server: which moves are legal, what a move does, check, checkmate,
   stalemate and the draws (the same position three times, fifty moves with no capture or pawn move, too little left to checkmate).
   Pure: no clock, no players and no Send Power here (lib/chess/match.mjs is a game; server.js keeps the Send Power).

   A position is { b, turn, castle, ep, half, full }: b is 64 squares in the order a FEN lists them (0 = a8 … 63 = h1), each '' or a
   piece letter (upper case white, lower case black); turn 'w' | 'b'; castle the rights still held, of 'KQkq'; ep the square a pawn
   may be taken on in passing, or -1; half the moves since a capture or pawn move; full the move number.
   A move is { from, to } with promo ('q' 'r' 'b' 'n'), cap (the piece taken), ep, two (a pawn's double step) or castle ('K' 'Q' 'k' 'q'). */

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FILES = 'abcdefgh';
export const sqName = (i) => FILES[i & 7] + (8 - (i >> 3));
export const sqOf = (s) => (/^[a-h][1-8]$/.test(String(s)) ? (8 - Number(s[1])) * 8 + FILES.indexOf(s[0]) : -1);
const white = (p) => p !== '' && p < 'a';   // an upper-case letter sorts before 'a'
const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]], LINE = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export function parseFen(fen) {
  const [rows, turn = 'w', castle = '-', ep = '-', half = '0', full = '1'] = String(fen).trim().split(/\s+/);
  const b = [];
  for (const row of rows.split('/')) for (const ch of row) { if (ch >= '1' && ch <= '8') for (let i = 0; i < Number(ch); i++) b.push(''); else b.push(ch); }
  if (b.length !== 64 || !/^[wb]$/.test(turn)) throw new Error('not a position');
  return { b, turn, castle: castle === '-' ? '' : castle, ep: sqOf(ep), half: Number(half) || 0, full: Number(full) || 1 };
}
export function toFen(pos) {
  let rows = '';
  for (let r = 0; r < 8; r++) {
    let gap = 0;
    for (let f = 0; f < 8; f++) { const p = pos.b[r * 8 + f]; if (p === '') gap++; else { rows += (gap || '') + p; gap = 0; } }
    rows += (gap || '') + (r < 7 ? '/' : '');
  }
  return [rows, pos.turn, pos.castle || '-', pos.ep >= 0 ? sqName(pos.ep) : '-', pos.half, pos.full].join(' ');
}
export const start = () => parseFen(START);

/* is this square attacked by a piece of colour `by`? */
export function attacked(b, sq, by) {
  const r = sq >> 3, f = sq & 7, w = by === 'w';
  const pr = w ? r + 1 : r - 1, P = w ? 'P' : 'p';   // a white pawn attacks up the board, so it stands one row below its target
  if (pr >= 0 && pr < 8) { if (f > 0 && b[pr * 8 + f - 1] === P) return true; if (f < 7 && b[pr * 8 + f + 1] === P) return true; }
  const N = w ? 'N' : 'n', K = w ? 'K' : 'k', B = w ? 'B' : 'b', R = w ? 'R' : 'r', Q = w ? 'Q' : 'q';
  for (const [dr, df] of KNIGHT) { const rr = r + dr, ff = f + df; if (rr >= 0 && rr < 8 && ff >= 0 && ff < 8 && b[rr * 8 + ff] === N) return true; }
  for (const [dr, df] of KING) { const rr = r + dr, ff = f + df; if (rr >= 0 && rr < 8 && ff >= 0 && ff < 8 && b[rr * 8 + ff] === K) return true; }
  for (const [dirs, S] of [[DIAG, B], [LINE, R]]) for (const [dr, df] of dirs) {
    let rr = r + dr, ff = f + df;
    while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) { const p = b[rr * 8 + ff]; if (p !== '') { if (p === S || p === Q) return true; break; } rr += dr; ff += df; }
  }
  return false;
}
const kingOf = (b, colour) => b.indexOf(colour === 'w' ? 'K' : 'k');
export const inCheck = (pos, colour = pos.turn) => { const k = kingOf(pos.b, colour); return k >= 0 && attacked(pos.b, k, colour === 'w' ? 'b' : 'w'); };

/* every move the pieces could make, before asking whether it leaves the mover's own king attacked */
function pseudo(pos) {
  const { b } = pos, w = pos.turn === 'w', out = [];
  const mine = (p) => p !== '' && white(p) === w, theirs = (p) => p !== '' && white(p) !== w;
  for (let i = 0; i < 64; i++) {
    const p = b[i]; if (!mine(p)) continue;
    const r = i >> 3, f = i & 7, t = p.toLowerCase();
    if (t === 'p') {
      const dir = w ? -1 : 1, r1 = r + dir; if (r1 < 0 || r1 > 7) continue;
      const add = (to, cap) => { if (r1 === (w ? 0 : 7)) for (const promo of 'qrbn') out.push({ from: i, to, promo, cap }); else out.push({ from: i, to, cap }); };
      if (b[r1 * 8 + f] === '') { add(r1 * 8 + f); if (r === (w ? 6 : 1) && b[(r + 2 * dir) * 8 + f] === '') out.push({ from: i, to: (r + 2 * dir) * 8 + f, two: true }); }
      for (const df of [-1, 1]) {
        const ff = f + df; if (ff < 0 || ff > 7) continue;
        const to = r1 * 8 + ff;
        if (theirs(b[to])) add(to, b[to]); else if (to === pos.ep && b[to] === '') out.push({ from: i, to, ep: true, cap: w ? 'p' : 'P' });
      }
      continue;
    }
    if (t === 'n' || t === 'k') {
      for (const [dr, df] of t === 'n' ? KNIGHT : KING) {
        const rr = r + dr, ff = f + df; if (rr < 0 || rr > 7 || ff < 0 || ff > 7) continue;
        const to = rr * 8 + ff; if (!mine(b[to])) out.push({ from: i, to, cap: b[to] || undefined });
      }
    } else {
      for (const [dr, df] of t === 'b' ? DIAG : t === 'r' ? LINE : KING) {
        let rr = r + dr, ff = f + df;
        while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
          const to = rr * 8 + ff, q = b[to];
          if (q === '') out.push({ from: i, to }); else { if (theirs(q)) out.push({ from: i, to, cap: q }); break; }
          rr += dr; ff += df;
        }
      }
    }
    if (t === 'k') {   // castling: the right still held, the squares between empty, the rook at home, and the king not in, through or into check
      const home = w ? 60 : 4, foe = w ? 'b' : 'w', rook = w ? 'R' : 'r';
      if (i !== home) continue;
      const K = w ? 'K' : 'k', Q = w ? 'Q' : 'q';
      if (pos.castle.includes(K) && b[home + 1] === '' && b[home + 2] === '' && b[home + 3] === rook
        && !attacked(b, home, foe) && !attacked(b, home + 1, foe) && !attacked(b, home + 2, foe)) out.push({ from: home, to: home + 2, castle: K });
      if (pos.castle.includes(Q) && b[home - 1] === '' && b[home - 2] === '' && b[home - 3] === '' && b[home - 4] === rook
        && !attacked(b, home, foe) && !attacked(b, home - 1, foe) && !attacked(b, home - 2, foe)) out.push({ from: home, to: home - 2, castle: Q });
    }
  }
  return out;
}

/* the position after a move (the move is taken as legal: ask legal() first) */
export function make(pos, m) {
  const b = pos.b.slice(), p = b[m.from], w = pos.turn === 'w';
  b[m.from] = '';
  if (m.ep) b[m.to + (w ? 8 : -8)] = '';
  b[m.to] = m.promo ? (w ? m.promo.toUpperCase() : m.promo.toLowerCase()) : p;
  if (m.castle) { const [rf, rt] = { K: [63, 61], Q: [56, 59], k: [7, 5], q: [0, 3] }[m.castle]; b[rt] = b[rf]; b[rf] = ''; }
  let castle = pos.castle;
  const drop = (chars) => { for (const c of chars) castle = castle.replace(c, ''); };
  if (castle) {
    if (p === 'K') drop('KQ'); else if (p === 'k') drop('kq');
    for (const sq of [m.from, m.to]) { if (sq === 63) drop('K'); else if (sq === 56) drop('Q'); else if (sq === 7) drop('k'); else if (sq === 0) drop('q'); }
  }
  const pawn = p === 'P' || p === 'p';
  return { b, turn: w ? 'b' : 'w', castle, ep: m.two ? (m.from + m.to) >> 1 : -1, half: pawn || m.cap ? 0 : pos.half + 1, full: pos.full + (w ? 0 : 1) };
}

/* the legal moves: the ones that do not leave the mover's own king attacked */
export function legal(pos) {
  const me = pos.turn, foe = me === 'w' ? 'b' : 'w', out = [];
  for (const m of pseudo(pos)) { const n = make(pos, m), k = kingOf(n.b, me); if (k < 0 || !attacked(n.b, k, foe)) out.push(m); }
  return out;
}
export const uci = (m) => sqName(m.from) + sqName(m.to) + (m.promo || '');
// the legal move a player named ("e2e4", "e7e8q"), or null
export function find(pos, text, moves = legal(pos)) {
  const s = String(text || '').toLowerCase();
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(s)) return null;
  return moves.find((m) => uci(m) === s) || null;
}

/* a move as a score sheet writes it: Nf3, exd5, O-O, e8=Q+, Qxf7# */
export function san(pos, m, moves = legal(pos)) {
  let base;
  if (m.castle) base = m.castle.toLowerCase() === 'k' ? 'O-O' : 'O-O-O';
  else {
    const p = pos.b[m.from], t = p.toUpperCase();
    if (t === 'P') base = (m.cap ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
    else {
      const twins = moves.filter((x) => x.to === m.to && x.from !== m.from && pos.b[x.from] === p);
      let from = '';
      if (twins.length) from = !twins.some((x) => (x.from & 7) === (m.from & 7)) ? FILES[m.from & 7] : !twins.some((x) => (x.from >> 3) === (m.from >> 3)) ? String(8 - (m.from >> 3)) : sqName(m.from);
      base = t + from + (m.cap ? 'x' : '') + sqName(m.to);
    }
  }
  const next = make(pos, m);
  return base + (inCheck(next) ? (legal(next).length ? '+' : '#') : '');
}

/* what makes two positions "the same" for the three-times rule: the pieces, whose move it is, the castling rights still held, and
   a pawn that can be taken in passing (only when a pawn stands where it could take it) */
export function key(pos) {
  let ep = '-';
  if (pos.ep >= 0) {
    const w = pos.turn === 'w', r = (pos.ep >> 3) + (w ? 1 : -1), f = pos.ep & 7, P = w ? 'P' : 'p';
    if ((f > 0 && pos.b[r * 8 + f - 1] === P) || (f < 7 && pos.b[r * 8 + f + 1] === P)) ep = sqName(pos.ep);
  }
  return pos.b.map((p) => p || '.').join('') + pos.turn + (pos.castle || '-') + ep;
}

/* too little left on the board for either side to checkmate: king against king, a king and one minor piece against a king, or
   kings with only bishops that all stand on one colour of square */
export function bare(pos) {
  let knights = 0; const bishops = [];
  for (let i = 0; i < 64; i++) {
    const t = pos.b[i].toLowerCase();
    if (t === 'p' || t === 'r' || t === 'q') return false;
    if (t === 'n') knights++; else if (t === 'b') bishops.push(((i >> 3) + (i & 7)) & 1);
  }
  if (knights + bishops.length <= 1) return true;
  return knights === 0 && bishops.every((c) => c === bishops[0]);
}
/* can this colour still checkmate at all with what it has? (asked when the other side's clock runs out): not with a king alone,
   nor with a king and one minor piece */
export function canMate(pos, colour) {
  let minors = 0;
  for (let i = 0; i < 64; i++) {
    const p = pos.b[i]; if (p === '' || white(p) !== (colour === 'w')) continue;
    const t = p.toLowerCase();
    if (t === 'p' || t === 'r' || t === 'q') return true;
    if (t === 'n' || t === 'b') minors++;
  }
  return minors >= 2;
}

/* how the game stands with this position on the board: null while it goes on, else how it ended.
   `seen` is how many times this position has now stood (the three-times rule). */
export function outcome(pos, seen = 1, moves = legal(pos)) {
  if (!moves.length) return inCheck(pos) ? { kind: 'mate', winner: pos.turn === 'w' ? 'b' : 'w' } : { kind: 'stalemate', winner: null };
  if (bare(pos)) return { kind: 'material', winner: null };
  if (seen >= 3) return { kind: 'threefold', winner: null };
  if (pos.half >= 100) return { kind: 'fifty', winner: null };
  return null;
}

/* how many positions are reachable in `depth` moves: the standard count that proves a move generator (tests/chess.mjs) */
export function perft(pos, depth) {
  const moves = legal(pos);
  if (depth <= 1) return depth === 1 ? moves.length : 1;
  let n = 0; for (const m of moves) n += perft(make(pos, m), depth - 1);
  return n;
}
