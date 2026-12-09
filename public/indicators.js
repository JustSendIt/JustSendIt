/* ===== Chart indicators (owner, 2026-12-09: "add in all the popular open source indicators that users can add to their
   charts through an easy filter search and toggle feature otherwise organize all the indicators in alphabetical order") =====
   The standard, published formulas, each worked from the chart's own candles in the visitor's browser. Nothing is sent
   anywhere and nothing here is a signal: an indicator is arithmetic on past prices, and it can say nothing certain about the
   next one. Not advice.

   Indicators.LIST is every indicator, A to Z: { id, name, what, on: 'price' | 'pane', needs }. `needs` says what the candles
   must carry beyond their closes: 'hl' highs and lows, 'v' volume, 'hlv' both. A chart that does not carry it cannot show
   that indicator, and says so.
   Indicators.run(id, C) works one out. C = { t, o, h, l, c, v }: one array a field, oldest first, times in milliseconds.
   The answer's arrays are as long as the candles, null where the indicator has not yet enough candles behind it. Every value
   uses only the candles up to its own, so a finished candle's value never changes afterwards. An answer holds any of:
     lines  [{ v, col, name, dash, shift }]   shift = candles to draw it ahead (+) or behind (−) of where it was worked out
     bands  [{ hi, lo, col, shift }]          a filled band between two lines
     hist   { v }                             bars from zero, green above and red below
     dots   { v, up }                         one dot a candle (up[i] true = under the price)
     levels [numbers]   lo, hi                a pane's reference lines and its fixed scale, where it has one
   Indicators.find(text) is the A to Z list narrowed to the names and words that hold every word typed.
   Indicators.attach(...) puts the switch, the search list and the drawing on a chart (see "on a chart" below). Open to
   everyone, signed in or not: these are published formulas, and nothing here reads the members-only pattern engine. */
(function () {
  const COL = { a: '#38e8ff', b: '#ffb340', c: '#c9a6ff', d: '#f2f6ec', up: '#c6f000', down: '#ff5d5d', e: '#ff8fd0', f: '#7df0c0' };
  const blank = (n) => new Array(n).fill(null);
  const ok = (x) => x != null && Number.isFinite(x);

  /* ----- building blocks: each skips the candles before its input begins, and starts again after a gap ----- */
  function sma(a, n) { const out = blank(a.length); let s = 0, k = 0; for (let i = 0; i < a.length; i++) { if (!ok(a[i])) { s = 0; k = 0; continue; } s += a[i]; k++; if (k > n) s -= a[i - n]; if (k >= n) out[i] = s / n; } return out; }
  // an EMA begins as the plain average of its first n values
  function ema(a, n) { const out = blank(a.length), k = 2 / (n + 1); let e = null, s = 0, c = 0; for (let i = 0; i < a.length; i++) { if (!ok(a[i])) { e = null; s = 0; c = 0; continue; } if (e == null) { s += a[i]; if (++c === n) out[i] = e = s / n; } else out[i] = e = a[i] * k + e * (1 - k); } return out; }
  // Wilder's smoothing: the plain average of the first n values, then (previous × (n − 1) + this) ÷ n
  function rma(a, n) { const out = blank(a.length); let e = null, s = 0, c = 0; for (let i = 0; i < a.length; i++) { if (!ok(a[i])) { e = null; s = 0; c = 0; continue; } if (e == null) { s += a[i]; if (++c === n) out[i] = e = s / n; } else out[i] = e = (e * (n - 1) + a[i]) / n; } return out; }
  function wma(a, n) { const out = blank(a.length), den = (n * (n + 1)) / 2; for (let i = n - 1; i < a.length; i++) { let s = 0, good = true; for (let j = 0; j < n; j++) { const x = a[i - j]; if (!ok(x)) { good = false; break; } s += x * (n - j); } if (good) out[i] = s / den; } return out; }
  function win(a, n, fn) { const out = blank(a.length); for (let i = n - 1; i < a.length; i++) { let r = null; for (let j = i - n + 1; j <= i; j++) { if (!ok(a[j])) { r = null; break; } r = r == null ? a[j] : fn(r, a[j]); } out[i] = r; } return out; }
  const highest = (a, n) => win(a, n, Math.max), lowest = (a, n) => win(a, n, Math.min), sum = (a, n) => win(a, n, (x, y) => x + y);
  // the spread of the last n values around their own average (population standard deviation)
  function stdev(a, n) { const m = sma(a, n), out = blank(a.length); for (let i = 0; i < a.length; i++) { if (m[i] == null) continue; let s = 0; for (let j = i - n + 1; j <= i; j++) s += (a[j] - m[i]) * (a[j] - m[i]); out[i] = Math.sqrt(s / n); } return out; }
  const map2 = (a, b, fn) => a.map((x, i) => (ok(x) && ok(b[i]) ? fn(x, b[i], i) : null));
  const map1 = (a, fn) => a.map((x, i) => (ok(x) ? fn(x, i) : null));
  const diff = (a, n) => a.map((x, i) => (i >= n && ok(x) && ok(a[i - n]) ? x - a[i - n] : null));
  // the true range: the day's range, widened to reach the close before it
  function trueRange(C) { return C.c.map((_, i) => (i ? Math.max(C.h[i] - C.l[i], Math.abs(C.h[i] - C.c[i - 1]), Math.abs(C.l[i] - C.c[i - 1])) : C.h[i] - C.l[i])); }
  const atr = (C, n) => rma(trueRange(C), n);
  const typical = (C) => C.c.map((c, i) => (C.h[i] + C.l[i] + c) / 3);
  function rsi(a, n) {
    const up = a.map((x, i) => (i && ok(x) && ok(a[i - 1]) ? Math.max(0, x - a[i - 1]) : null)), dn = a.map((x, i) => (i && ok(x) && ok(a[i - 1]) ? Math.max(0, a[i - 1] - x) : null));
    return map2(rma(up, n), rma(dn, n), (g, l) => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l)));
  }
  // where a value sits between the lowest and the highest of the last n, 0 to 100 (50 when they are the same)
  function stoch(v, hi, lo, n) { const hh = highest(hi, n), ll = lowest(lo, n); return v.map((x, i) => (ok(x) && hh[i] != null && ll[i] != null ? (hh[i] === ll[i] ? 50 : (100 * (x - ll[i])) / (hh[i] - ll[i])) : null)); }
  // money flow volume: all of a candle's volume when it closes on its high, none of it at the middle, all of it against at its low
  const flow = (C) => C.c.map((c, i) => (C.h[i] === C.l[i] ? 0 : (((c - C.l[i]) - (C.h[i] - c)) / (C.h[i] - C.l[i])) * (C.v[i] || 0)));
  function cum(a) { const out = blank(a.length); let s = 0; for (let i = 0; i < a.length; i++) { if (!ok(a[i])) continue; s += a[i]; out[i] = s; } return out; }

  /* ----- the ones with a rule of their own ----- */
  function adx(C, n) {
    const pdm = [null], mdm = [null];
    for (let i = 1; i < C.c.length; i++) { const u = C.h[i] - C.h[i - 1], d = C.l[i - 1] - C.l[i]; pdm.push(u > d && u > 0 ? u : 0); mdm.push(d > u && d > 0 ? d : 0); }
    const tr = trueRange(C); tr[0] = null;
    const a = rma(tr, n), pdi = map2(rma(pdm, n), a, (x, y) => (y ? (100 * x) / y : 0)), mdi = map2(rma(mdm, n), a, (x, y) => (y ? (100 * x) / y : 0));
    return { adx: rma(map2(pdi, mdi, (p, m) => (p + m ? (100 * Math.abs(p - m)) / (p + m) : 0)), n), pdi, mdi };
  }
  function aroon(C, n) {
    const up = blank(C.c.length), dn = blank(C.c.length);
    for (let i = n; i < C.c.length; i++) { let hi = i - n, lo = i - n; for (let j = i - n; j <= i; j++) { if (C.h[j] >= C.h[hi]) hi = j; if (C.l[j] <= C.l[lo]) lo = j; } up[i] = (100 * (n - (i - hi))) / n; dn[i] = (100 * (n - (i - lo))) / n; }
    return { up, dn };
  }
  function cci(C, n) { const tp = typical(C), m = sma(tp, n); return tp.map((x, i) => { if (m[i] == null) return null; let d = 0; for (let j = i - n + 1; j <= i; j++) d += Math.abs(tp[j] - m[i]); return d ? (x - m[i]) / (0.015 * (d / n)) : 0; }); }
  function cmo(a, n) { const up = a.map((x, i) => (i ? Math.max(0, x - a[i - 1]) : null)), dn = a.map((x, i) => (i ? Math.max(0, a[i - 1] - x) : null)); return map2(sum(up, n), sum(dn, n), (u, d) => (u + d ? (100 * (u - d)) / (u + d) : 0)); }
  function mfi(C, n) {
    const tp = typical(C), pos = [null], neg = [null];
    for (let i = 1; i < tp.length; i++) { const f = tp[i] * (C.v[i] || 0); pos.push(tp[i] > tp[i - 1] ? f : 0); neg.push(tp[i] < tp[i - 1] ? f : 0); }
    return map2(sum(pos, n), sum(neg, n), (p, q) => (q === 0 ? (p === 0 ? 50 : 100) : 100 - 100 / (1 + p / q)));
  }
  function obv(C) { const out = [0]; for (let i = 1; i < C.c.length; i++) out.push(out[i - 1] + (C.c[i] > C.c[i - 1] ? C.v[i] || 0 : C.c[i] < C.c[i - 1] ? -(C.v[i] || 0) : 0)); return out; }
  /* Parabolic SAR (Wilder): a stop that trails the price and speeds up each time the price makes a new extreme, and flips
     to the other side when the price touches it. Step 0.02, to a most of 0.2. */
  function psar(C, step, max) {
    const n = C.c.length, v = blank(n), up = blank(n); if (n < 2) return { v, up };
    let long = C.c[1] >= C.c[0], ep = long ? Math.max(C.h[0], C.h[1]) : Math.min(C.l[0], C.l[1]), sar = long ? Math.min(C.l[0], C.l[1]) : Math.max(C.h[0], C.h[1]), af = step;
    v[1] = sar; up[1] = long;
    for (let i = 2; i < n; i++) {
      sar += af * (ep - sar);
      // the stop never sits inside the two candles before it
      sar = long ? Math.min(sar, C.l[i - 1], C.l[i - 2]) : Math.max(sar, C.h[i - 1], C.h[i - 2]);
      if (long ? C.l[i] < sar : C.h[i] > sar) { long = !long; sar = ep; ep = long ? C.h[i] : C.l[i]; af = step; }
      else if (long ? C.h[i] > ep : C.l[i] < ep) { ep = long ? C.h[i] : C.l[i]; af = Math.min(max, af + step); }
      v[i] = sar; up[i] = long;
    }
    return { v, up };
  }
  /* Supertrend: a band of `mult` average true ranges around the middle of each candle. The line follows under a rising
     price and over a falling one, never loosens while its side holds, and changes side when a candle closes across it. */
  function supertrend(C, n, mult) {
    const a = atr(C, n), len = C.c.length, v = blank(len), up = blank(len); let ub = null, lb = null, dir = 1;
    for (let i = 0; i < len; i++) {
      if (a[i] == null) continue;
      const mid = (C.h[i] + C.l[i]) / 2, u = mid + mult * a[i], l = mid - mult * a[i];
      if (ub == null) { ub = u; lb = l; dir = C.c[i] >= mid ? 1 : -1; }
      else {
        const pu = ub, pl = lb;
        ub = u < pu || C.c[i - 1] > pu ? u : pu; lb = l > pl || C.c[i - 1] < pl ? l : pl;
        if (dir === 1 && C.c[i] < lb) dir = -1; else if (dir === -1 && C.c[i] > ub) dir = 1;
      }
      v[i] = dir === 1 ? lb : ub; up[i] = dir === 1;
    }
    return { v, up };
  }
  function ultimate(C) {
    const bp = [null], tr = [null];
    for (let i = 1; i < C.c.length; i++) { const lo = Math.min(C.l[i], C.c[i - 1]); bp.push(C.c[i] - lo); tr.push(Math.max(C.h[i], C.c[i - 1]) - lo); }
    const av = (n) => map2(sum(bp, n), sum(tr, n), (b, t) => (t ? b / t : 0)), a = av(7), b = av(14), c = av(28);
    return c.map((x, i) => (x == null ? null : (100 * (4 * a[i] + 2 * b[i] + x)) / 7));
  }
  // the volume-weighted average price since the UTC day began: it starts again at each midnight UTC
  function vwap(C) { const out = blank(C.c.length); let pv = 0, vv = 0, day = null; for (let i = 0; i < C.c.length; i++) { const d = Math.floor(C.t[i] / 86400e3); if (d !== day) { day = d; pv = 0; vv = 0; } const v = C.v[i] || 0; pv += ((C.h[i] + C.l[i] + C.c[i]) / 3) * v; vv += v; out[i] = vv > 0 ? pv / vv : null; } return out; }
  const line = (v, col, name, more) => Object.assign({ v, col, name }, more || {});
  const ma = (fn, n, col) => (C) => ({ lines: [line(fn(C.c, n), col)] });
  const dema = (a, n) => { const e = ema(a, n); return map2(e, ema(e, n), (x, y) => 2 * x - y); };
  const tema = (a, n) => { const e1 = ema(a, n), e2 = ema(e1, n), e3 = ema(e2, n); return e1.map((x, i) => (ok(x) && ok(e2[i]) && ok(e3[i]) ? 3 * x - 3 * e2[i] + e3[i] : null)); };
  const hma = (a, n) => wma(map2(wma(a, Math.floor(n / 2)), wma(a, n), (x, y) => 2 * x - y), Math.round(Math.sqrt(n)));
  const mid2 = (C, n) => map2(highest(C.h, n), lowest(C.l, n), (x, y) => (x + y) / 2);
  function boll(C) { const m = sma(C.c, 20), s = stdev(C.c, 20); return { m, hi: map2(m, s, (x, y) => x + 2 * y), lo: map2(m, s, (x, y) => x - 2 * y) }; }

  /* ----- the list. Each entry: [id, name, what, where it is drawn, what it needs, how it is worked out] ----- */
  const DEFS = [
    ['adl', 'Accumulation/Distribution', 'A running total of volume, counted for a candle that closes near its high and against one that closes near its low', 'pane', 'hlv', (C) => ({ lines: [line(cum(flow(C)), COL.a)] })],
    ['adx', 'ADX (14)', 'Average Directional Index: how strong the trend is, 0 to 100, with +DI and −DI for its direction', 'pane', 'hl', (C) => { const r = adx(C, 14); return { lines: [line(r.adx, COL.d, 'ADX'), line(r.pdi, COL.up, '+DI'), line(r.mdi, COL.down, '−DI')], levels: [20, 40], lo: 0, hi: 100 }; }],
    ['aroon', 'Aroon (25)', 'How recently the last 25 candles made their high (up) and their low (down), 0 to 100', 'pane', 'hl', (C) => { const r = aroon(C, 25); return { lines: [line(r.up, COL.up, 'up'), line(r.dn, COL.down, 'down')], levels: [30, 70], lo: 0, hi: 100 }; }],
    ['atr', 'ATR (14)', 'Average True Range: the size of a typical candle lately, in price', 'pane', 'hl', (C) => ({ lines: [line(atr(C, 14), COL.b)] })],
    ['ao', 'Awesome Oscillator (5, 34)', 'The 5-candle average of each candle’s middle less its 34-candle average', 'pane', 'hl', (C) => { const m = C.c.map((_, i) => (C.h[i] + C.l[i]) / 2); return { hist: { v: map2(sma(m, 5), sma(m, 34), (x, y) => x - y) }, levels: [0] }; }],
    ['bb', 'Bollinger Bands (20, 2)', 'A 20-candle average with a band two standard deviations either side', 'price', '', (C) => { const b = boll(C); return { bands: [{ hi: b.hi, lo: b.lo, col: COL.a }], lines: [line(b.m, COL.a, 'middle', { dash: true }), line(b.hi, COL.a, 'upper'), line(b.lo, COL.a, 'lower')] }; }],
    ['bbw', 'Bollinger Band Width (20, 2)', 'How wide the Bollinger Bands are, as a percent of their middle', 'pane', '', (C) => { const b = boll(C); return { lines: [line(b.m.map((m, i) => (ok(m) && m ? ((b.hi[i] - b.lo[i]) / m) * 100 : null)), COL.a)] }; }],
    ['bbp', 'Bollinger %B (20, 2)', 'Where the close sits in the Bollinger Bands: 0 at the lower band, 1 at the upper', 'pane', '', (C) => { const b = boll(C); return { lines: [line(b.m.map((m, i) => (ok(m) ? (b.hi[i] === b.lo[i] ? 0.5 : (C.c[i] - b.lo[i]) / (b.hi[i] - b.lo[i])) : null)), COL.a)], levels: [0, 0.5, 1] }; }],
    ['cci', 'CCI (20)', 'Commodity Channel Index: how far the price is from its 20-candle average, in typical deviations', 'pane', 'hl', (C) => ({ lines: [line(cci(C, 20), COL.c)], levels: [-100, 0, 100] })],
    ['cmf', 'Chaikin Money Flow (20)', 'Twenty candles of volume, counted for closes near the high and against closes near the low, −1 to 1', 'pane', 'hlv', (C) => ({ lines: [line(map2(sum(flow(C), 20), sum(C.v.map((x) => x || 0), 20), (f, v) => (v ? f / v : 0)), COL.f)], levels: [0], lo: -1, hi: 1 })],
    ['cmo', 'Chande Momentum Oscillator (9)', 'Nine candles of gains less losses, over gains plus losses, −100 to 100', 'pane', '', (C) => ({ lines: [line(cmo(C.c, 9), COL.e)], levels: [-50, 0, 50], lo: -100, hi: 100 })],
    ['chop', 'Choppiness Index (14)', 'High when the price is going sideways, low when it is trending, 0 to 100', 'pane', 'hl', (C) => { const tr = sum(trueRange(C), 14), hh = highest(C.h, 14), ll = lowest(C.l, 14); return { lines: [line(tr.map((x, i) => (ok(x) && hh[i] > ll[i] ? (100 * Math.log10(x / (hh[i] - ll[i]))) / Math.log10(14) : null)), COL.b)], levels: [38.2, 61.8], lo: 0, hi: 100 }; }],
    ['dema', 'DEMA (21)', 'Double Exponential Moving Average: an EMA with some of its lag taken out', 'price', '', (C) => ({ lines: [line(dema(C.c, 21), COL.e)] })],
    ['donchian', 'Donchian Channels (20)', 'The highest high and the lowest low of the last 20 candles, and the middle between them', 'price', 'hl', (C) => { const hi = highest(C.h, 20), lo = lowest(C.l, 20); return { bands: [{ hi, lo, col: COL.f }], lines: [line(hi, COL.f, 'upper'), line(lo, COL.f, 'lower'), line(map2(hi, lo, (x, y) => (x + y) / 2), COL.f, 'middle', { dash: true })] }; }],
    ['ema9', 'EMA (9)', 'Exponential Moving Average of the last 9 closes: recent closes count for more', 'price', '', ma(ema, 9, COL.up)],
    ['ema21', 'EMA (21)', 'Exponential Moving Average of the last 21 closes', 'price', '', ma(ema, 21, COL.b)],
    ['ema50', 'EMA (50)', 'Exponential Moving Average of the last 50 closes', 'price', '', ma(ema, 50, COL.a)],
    ['ema200', 'EMA (200)', 'Exponential Moving Average of the last 200 closes: the long trend', 'price', '', ma(ema, 200, COL.c)],
    ['force', 'Elder Force Index (13)', 'Each candle’s change in price times its volume, smoothed over 13 candles', 'pane', 'v', (C) => ({ lines: [line(ema(C.c.map((c, i) => (i ? (c - C.c[i - 1]) * (C.v[i] || 0) : null)), 13), COL.c)], levels: [0] })],
    ['env', 'Envelope (20, 2.5%)', 'A 20-candle average with a line 2.5% above it and one 2.5% below', 'price', '', (C) => { const m = sma(C.c, 20), hi = map1(m, (x) => x * 1.025), lo = map1(m, (x) => x * 0.975); return { bands: [{ hi, lo, col: COL.c }], lines: [line(hi, COL.c, 'upper'), line(lo, COL.c, 'lower'), line(m, COL.c, 'middle', { dash: true })] }; }],
    ['hma', 'Hull Moving Average (21)', 'A weighted average built to follow the price closely with little lag', 'price', '', (C) => ({ lines: [line(hma(C.c, 21), COL.f)] })],
    ['ichimoku', 'Ichimoku Cloud (9, 26, 52)', 'Five lines from highs and lows: conversion, base, the cloud drawn 26 candles ahead, and the close drawn 26 back', 'price', 'hl', (C) => { const tk = mid2(C, 9), kj = mid2(C, 26), a = map2(tk, kj, (x, y) => (x + y) / 2), b = mid2(C, 52); return { bands: [{ hi: a, lo: b, col: COL.f, shift: 26 }], lines: [line(tk, COL.a, 'conversion'), line(kj, COL.down, 'base'), line(a, COL.up, 'span A', { shift: 26 }), line(b, COL.b, 'span B', { shift: 26 }), line(C.c.slice(), COL.c, 'lagging', { shift: -26, dash: true })] }; }],
    ['keltner', 'Keltner Channels (20, 10, 2)', 'A 20-candle EMA with a band two average true ranges (of 10 candles) either side', 'price', 'hl', (C) => { const m = ema(C.c, 20), a = atr(C, 10), hi = map2(m, a, (x, y) => x + 2 * y), lo = map2(m, a, (x, y) => x - 2 * y); return { bands: [{ hi, lo, col: COL.b }], lines: [line(hi, COL.b, 'upper'), line(lo, COL.b, 'lower'), line(m, COL.b, 'middle', { dash: true })] }; }],
    ['macd', 'MACD (12, 26, 9)', 'The 12-candle EMA less the 26-candle EMA, its 9-candle signal line, and the gap between the two', 'pane', '', (C) => { const m = map2(ema(C.c, 12), ema(C.c, 26), (x, y) => x - y), s = ema(m, 9); return { hist: { v: map2(m, s, (x, y) => x - y) }, lines: [line(m, COL.a, 'MACD'), line(s, COL.b, 'signal')], levels: [0] }; }],
    ['mfi', 'Money Flow Index (14)', 'An RSI that counts volume: 14 candles of money flowing in against money flowing out, 0 to 100', 'pane', 'hlv', (C) => ({ lines: [line(mfi(C, 14), COL.f)], levels: [20, 80], lo: 0, hi: 100 })],
    ['mom', 'Momentum (10)', 'The close less the close 10 candles before it', 'pane', '', (C) => ({ lines: [line(diff(C.c, 10), COL.a)], levels: [0] })],
    ['obv', 'On-Balance Volume', 'A running total of volume: added on a candle that closes up, taken away on one that closes down', 'pane', 'v', (C) => ({ lines: [line(obv(C), COL.a)] })],
    ['psar', 'Parabolic SAR (0.02, 0.2)', 'Dots that trail the price and flip to the other side when the price touches them', 'price', 'hl', (C) => ({ dots: psar(C, 0.02, 0.2) })],
    ['roc', 'Rate of Change (9)', 'The percent change in the close over the last 9 candles', 'pane', '', (C) => ({ lines: [line(C.c.map((c, i) => (i >= 9 && C.c[i - 9] ? (c / C.c[i - 9] - 1) * 100 : null)), COL.b)], levels: [0] })],
    ['rsi', 'RSI (14)', 'Relative Strength Index: 14 candles of average gains against average losses, 0 to 100', 'pane', '', (C) => ({ lines: [line(rsi(C.c, 14), COL.c)], levels: [30, 50, 70], lo: 0, hi: 100 })],
    ['sma20', 'SMA (20)', 'Simple Moving Average: the plain average of the last 20 closes', 'price', '', ma(sma, 20, COL.d)],
    ['sma50', 'SMA (50)', 'Simple Moving Average of the last 50 closes', 'price', '', ma(sma, 50, COL.e)],
    ['sma200', 'SMA (200)', 'Simple Moving Average of the last 200 closes: the long trend', 'price', '', ma(sma, 200, COL.b)],
    ['stoch', 'Stochastic (14, 3, 3)', 'Where the close sits in the last 14 candles’ range, 0 to 100, smoothed (%K) and smoothed again (%D)', 'pane', 'hl', (C) => { const k = sma(stoch(C.c, C.h, C.l, 14), 3); return { lines: [line(k, COL.a, '%K'), line(sma(k, 3), COL.b, '%D')], levels: [20, 80], lo: 0, hi: 100 }; }],
    ['stochrsi', 'Stochastic RSI (14, 14, 3, 3)', 'Where the RSI sits in its own last 14 values, 0 to 100, smoothed (%K) and smoothed again (%D)', 'pane', '', (C) => { const r = rsi(C.c, 14), k = sma(stoch(r, r, r, 14), 3); return { lines: [line(k, COL.a, '%K'), line(sma(k, 3), COL.b, '%D')], levels: [20, 80], lo: 0, hi: 100 }; }],
    ['supertrend', 'Supertrend (10, 3)', 'A line three average true ranges from the price: under it while it rises, over it while it falls', 'price', 'hl', (C) => ({ dots: Object.assign(supertrend(C, 10, 3), { joined: true }) })],
    ['tema', 'TEMA (21)', 'Triple Exponential Moving Average: an EMA with more of its lag taken out', 'price', '', (C) => ({ lines: [line(tema(C.c, 21), COL.a)] })],
    ['trix', 'TRIX (15)', 'The percent change, candle to candle, of a 15-candle EMA smoothed three times', 'pane', '', (C) => { const e = ema(ema(ema(C.c, 15), 15), 15); return { lines: [line(e.map((x, i) => (i && ok(x) && ok(e[i - 1]) && e[i - 1] ? (x / e[i - 1] - 1) * 100 : null)), COL.e)], levels: [0] }; }],
    ['uo', 'Ultimate Oscillator (7, 14, 28)', 'How near each candle closes to the top of its true range, over 7, 14 and 28 candles weighted 4, 2 and 1, 0 to 100', 'pane', 'hl', (C) => ({ lines: [line(ultimate(C), COL.b)], levels: [30, 50, 70], lo: 0, hi: 100 })],
    ['vwap', 'VWAP', 'Volume-Weighted Average Price since the UTC day began: it starts again at each midnight UTC', 'price', 'hlv', (C) => ({ lines: [line(vwap(C), COL.d)] })],
    ['vwma', 'VWMA (20)', 'Volume-Weighted Moving Average: the last 20 closes, each weighted by its candle’s volume', 'price', 'v', (C) => ({ lines: [line(map2(sum(C.c.map((c, i) => c * (C.v[i] || 0)), 20), sum(C.v.map((x) => x || 0), 20), (p, v) => (v ? p / v : null)), COL.f)] })],
    ['willr', 'Williams %R (14)', 'Where the close sits under the last 14 candles’ high, −100 to 0', 'pane', 'hl', (C) => ({ lines: [line(map1(stoch(C.c, C.h, C.l, 14), (x) => x - 100), COL.e)], levels: [-80, -20], lo: -100, hi: 0 })],
    ['wma', 'WMA (20)', 'Weighted Moving Average of the last 20 closes: the newest counts 20 times, the oldest once', 'price', '', ma(wma, 20, COL.b)]
  ];
  // A to Z by name, with a number in a name read as a number (EMA (9) before EMA (21))
  const LIST = DEFS.map(([id, name, what, on, needs]) => ({ id, name, what, on, needs })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));
  const CALC = Object.fromEntries(DEFS.map((d) => [d[0], d[5]]));
  const NEEDS = { hl: 'highs and lows', v: 'volume', hlv: 'highs, lows and volume' };

  function run(id, C) { return CALC[id] && C && C.c && C.c.length ? CALC[id](C) : null; }
  // the list narrowed to what was typed: every word typed must begin a word of the name or of what it says, in any order
  const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const HAY = Object.fromEntries(LIST.map((d) => [d.id, words(d.name + ' ' + d.what + ' ' + d.id)]));
  function find(text) {
    const typed = words(text);
    return typed.length ? LIST.filter((d) => typed.every((w) => HAY[d.id].some((h) => h.startsWith(w)))) : LIST;
  }
  // whether candles carrying this (hl: highs and lows, vol: volume) can show an indicator
  function can(id, has) { const d = LIST.find((x) => x.id === id); return !!d && (!/hl/.test(d.needs) || !!(has && has.hl)) && (!/v/.test(d.needs) || !!(has && has.vol)); }
  // rows of [tMs, open, high, low, close, volume] turned into one array a field
  function columns(rows) { const C = { t: [], o: [], h: [], l: [], c: [], v: [] }; for (const r of rows) { C.t.push(r[0]); C.o.push(r[1]); C.h.push(r[2]); C.l.push(r[3]); C.c.push(r[4]); C.v.push(r[5] == null ? null : r[5]); } return C; }


  /* ===== on a chart =====
     Indicators.attach({ bar, btnClass, after, stage, candles, scale, redraw }) adds the 📊 Indicators switch to a chart's
     row of tools. It opens a list of every indicator, A to Z, under a box that narrows it as you type; tapping one puts it
     on the chart or takes it off. What is on is remembered on this device (localStorage jsi:chart-ind) and follows you to
     every chart. Price indicators are drawn over the candles, the rest each in a small chart of its own under the main
     one, on the same time scale. The names of what is on sit in a row under the chart, never over the candles.
     candles() gives the chart's rows of [tMs, open, high, low, close, volume]; scale() is what one unit of the chart's
     price is worth in the unit its scale shows (a pool priced in ETH, shown in dollars); the chart calls draw(ctx, geo)
     in its own drawing, with the geo it gives the pattern layer. */
  const KEY = 'jsi:chart-ind', MAX_ON = 8;
  const UNIT = new Set(['atr', 'ao', 'macd', 'mom']);   // drawn in a chart of their own, but counted in the price's unit
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BY = Object.fromEntries(LIST.map((d) => [d.id, d]));
  // what was kept is read as data: only ids of indicators that exist, each once, no more than can be on at once
  function clean(a) { const out = []; for (const id of Array.isArray(a) ? a : []) if (typeof id === 'string' && BY[id] && !out.includes(id) && out.length < MAX_ON) out.push(id); return out; }
  function loadOn() { try { return clean(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return []; } }
  let ON = null; const SEEN = new Set();   // one choice for every chart on the page
  // a value as short as it can honestly be said
  function num(v) {
    if (!ok(v)) return '—'; const a = Math.abs(v);
    if (Number.isInteger(v) && a < 1e5) return v.toLocaleString('en-US');
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B'; if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M'; if (a >= 1e5) return (v / 1e3).toFixed(1) + 'K';
    if (a >= 100) return v.toLocaleString('en-US', { maximumFractionDigits: 2 }); if (a >= 1) return v.toFixed(2); if (a === 0) return '0';
    return v.toPrecision(3);
  }
  const lastOf = (a) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; };

  function attach(opt) {
    if (!ON) ON = loadOn();
    let open = false, q = '', sig = null, shape = '', readAt = 0, C = null, cache = {}, has = { hl: false, vol: false }, tf = 60e3, dead = false, full = false, built = null, saidAt = 0;
    const cls = esc(opt.btnClass || '') + ' cta-btn';
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = (opt.btnClass || '') + ' cta-btn'; btn.setAttribute('data-ind-open', ''); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('data-tip', 'Opens the indicator list: type to search it, tap one to add it to the chart'); btn.textContent = '📊 Indicators';
    opt.bar.insertBefore(btn, opt.bar.querySelector('.cta-edit'));   // with the other switches, before the line editor's own row
    const panel = document.createElement('div'); panel.className = 'ind-panel'; panel.hidden = true;
    panel.innerHTML = '<label class="ind-find"><span>Find an indicator</span><input type="search" class="ind-q" placeholder="RSI, MACD, Bollinger…" autocomplete="off" spellcheck="false" enterkeyhint="search"></label>' +
      '<p class="ind-count" role="status"></p><div class="ind-list" role="group" aria-label="Indicators, A to Z"></div>' +
      '<p class="ind-note">Standard formulas, worked on this chart’s own candles in your browser. Arithmetic on past prices, not a forecast. Not advice.</p>';
    (opt.after || opt.bar).insertAdjacentElement('afterend', panel);
    const under = document.createElement('div'); under.className = 'ind-under'; under.hidden = true;
    under.innerHTML = '<div class="ind-legend" role="group" aria-label="Indicators on this chart"></div><div class="ind-panes"></div>';
    opt.stage.insertAdjacentElement('afterend', under);
    const input = panel.querySelector('.ind-q'), list = panel.querySelector('.ind-list'), count = panel.querySelector('.ind-count'), legend = under.querySelector('.ind-legend'), panes = under.querySelector('.ind-panes');

    /* The chart's candles, turned into columns only when they have changed. A candle still being made changes with every
       trade: its indicators are worked again four times a second at most, and at once when a candle is added or the chart
       is changed for another. */
    function read() {
      const rows = opt.candles() || [], n = rows.length, z = n ? rows[n - 1] : null, sh = n + '|' + (n ? rows[0][0] + '|' + z[0] : ''), s = sh + (n ? '|' + z[1] + '|' + z[2] + '|' + z[3] + '|' + z[4] + '|' + z[5] : '');
      if (s === sig) return;
      const t = Date.now(); if (sh === shape && t - readAt < 250) return;
      sig = s; shape = sh; readAt = t; C = columns(rows); cache = {};
      has = { hl: rows.some((r) => r[2] !== r[3]), vol: rows.some((r) => r[5] > 0) };
      // a candle's width: the smallest gap between the newest candles (a quiet pool skips the candles nobody traded in)
      tf = 0; for (let i = Math.max(1, n - 60); i < n; i++) { const d = rows[i][0] - rows[i - 1][0]; if (d > 0 && (!tf || d < tf)) tf = d; } if (!tf) tf = 60e3;
    }
    const out = (id) => (id in cache ? cache[id] : (cache[id] = run(id, C)));
    const shown = () => ON.filter((id) => can(id, has));
    const worth = (id) => (BY[id].on === 'price' || UNIT.has(id) ? (opt.scale && opt.scale()) || 1 : 1);
    function save() { try { localStorage.setItem(KEY, JSON.stringify(ON)); } catch {} for (const f of SEEN) f(); }
    function toggle(id) {
      const i = ON.indexOf(id);
      if (i >= 0) ON.splice(i, 1); else if (ON.length >= MAX_ON) { full = true; listing(); return; } else if (BY[id]) ON.push(id);
      full = false; save();
    }
    function listing() {
      read();
      const found = find(q), typed = q.trim();
      count.textContent = full ? MAX_ON + ' are on, the most at once. Take one off first.' : typed ? (found.length ? found.length + ' of ' + LIST.length + ' match “' + typed + '”' : 'Nothing matches “' + typed + '”. Try a shorter word.') : ON.length + ' on · ' + LIST.length + ' indicators, A to Z';
      list.innerHTML = (ON.length && !typed ? '<button type="button" class="' + cls + ' ind-clear" data-ind-clear data-tip="Takes every indicator off the chart at once">Take all ' + ON.length + ' off</button>' : '') +
        found.map((d) => { const able = can(d.id, has), on = ON.includes(d.id), why = 'Needs ' + NEEDS[d.needs] + ', which this chart does not carry'; return '<button type="button" class="ind-item" data-ind="' + d.id + '" aria-pressed="' + on + '"' + (able ? '' : ' disabled title="' + why + '"') + ' data-tip="' + (able ? (on ? 'Takes ' : 'Puts ') + esc(d.name) + (on ? ' off the chart' : ' on the chart') : why) + '"><b>' + esc(d.name) + '</b><span>' + esc(d.what) + (able ? '' : '. ' + why + '.') + '</span></button>'; }).join('');
    }
    const off = (d) => '<button type="button" class="ind-x" data-ind-off="' + d.id + '" aria-label="Take ' + esc(d.name) + ' off the chart" data-tip="Takes ' + esc(d.name) + ' off the chart">✕</button>';
    function vals(id) {
      const o = out(id), k = worth(id);
      return o && o.lines ? o.lines.map((l) => '<i style="color:' + l.col + '">' + (l.name ? esc(l.name) + ' ' : '') + num(lastOf(l.v) == null ? null : lastOf(l.v) * k) + '</i>').join(' ') : o && o.dots ? '<i>' + num(lastOf(o.dots.v) == null ? null : lastOf(o.dots.v) * k) + '</i>' : o && o.hist ? '<i>' + num(lastOf(o.hist.v)) + '</i>' : '';
    }
    /* What is on, by name, under the chart: its newest values, and a button that takes it off. The row and the small
       charts are built only when what is on changes; after that only the numbers are written, so a button is never
       swapped out from under a finger. */
    function naming() {
      read();
      const ids = shown(), want = ids.filter((id) => BY[id].on === 'pane'), chips = ON.filter((id) => BY[id].on === 'price' || !can(id, has)), b = ON.join() + '#' + ids.join();
      if (b !== built) {
        built = b; under.hidden = !ON.length;
        legend.innerHTML = chips.map((id) => { const d = BY[id]; return '<span class="ind-chip" data-chip="' + id + '"><span class="ind-t"><b>' + esc(d.name) + '</b> ' + (can(id, has) ? '<span class="ind-val"></span>' : '<i>needs ' + NEEDS[d.needs] + '</i>') + '</span>' + off(d) + '</span>'; }).join('');
        for (const el of Array.from(panes.children)) if (!want.includes(el.dataset.pane)) el.remove();
        for (const id of want) if (!panes.querySelector('[data-pane="' + id + '"]')) { const el = document.createElement('div'); el.className = 'ind-pane'; el.dataset.pane = id; el.innerHTML = '<div class="ind-pane-h"><span class="ind-t"><b>' + esc(BY[id].name) + '</b> <span class="ind-val"></span></span>' + off(BY[id]) + '</div><canvas aria-hidden="true"></canvas>'; panes.appendChild(el); }
        saidAt = 0;
      }
      const t = Date.now(); if (t - saidAt < 250) return; saidAt = t;
      for (const el of under.querySelectorAll('[data-chip], [data-pane]')) { const v = el.querySelector('.ind-val'); if (!v) continue; const h = vals(el.dataset.chip || el.dataset.pane); if (v._h !== h) { v._h = h; v.innerHTML = h; } }
    }
    const xOf = (g, i, shift) => g.x(C.t[i] + (shift || 0) * tf);
    // the stretch of candles on screen, with a little either side so a line runs off the edge and not short of it
    function seen(g, shift) { let a = -1, b = -1; for (let i = 0; i < C.t.length; i++) { const x = xOf(g, i, shift); if (x >= g.left - 40 && x <= g.right + 40) { if (a < 0) a = i; b = i; } } return a < 0 ? null : [a, b]; }
    function path(ctx, g, v, y, shift) { const r = seen(g, shift); if (!r) return false; let pen = false; ctx.beginPath(); for (let i = r[0]; i <= r[1]; i++) { if (v[i] == null) { pen = false; continue; } const x = xOf(g, i, shift), yy = y(v[i]); if (pen) ctx.lineTo(x, yy); else { ctx.moveTo(x, yy); pen = true; } } return true; }
    function drawPrice(ctx, g, o) {
      for (const b of o.bands || []) {
        const r = seen(g, b.shift); if (!r) continue; let from = null; ctx.fillStyle = b.col; ctx.globalAlpha = 0.09;
        const fill = (to) => { ctx.beginPath(); for (let i = from; i <= to; i++) { const x = xOf(g, i, b.shift); if (i === from) ctx.moveTo(x, g.y(b.hi[i])); else ctx.lineTo(x, g.y(b.hi[i])); } for (let i = to; i >= from; i--) ctx.lineTo(xOf(g, i, b.shift), g.y(b.lo[i])); ctx.closePath(); ctx.fill(); };
        for (let i = r[0]; i <= r[1]; i++) { const here = b.hi[i] != null && b.lo[i] != null; if (here && from == null) from = i; if ((!here || i === r[1]) && from != null) { fill(here ? i : i - 1); from = null; } }
        ctx.globalAlpha = 1;
      }
      for (const l of o.lines || []) { ctx.strokeStyle = l.col; ctx.lineWidth = 1.5; ctx.setLineDash(l.dash ? [5, 4] : []); if (path(ctx, g, l.v, g.y, l.shift)) ctx.stroke(); }
      ctx.setLineDash([]);
      if (o.dots) {
        const r = seen(g); if (!r) return;
        for (let i = r[0]; i <= r[1]; i++) {
          if (o.dots.v[i] == null) continue; const x = xOf(g, i), y = g.y(o.dots.v[i]), col = o.dots.up[i] ? COL.up : COL.down;
          if (o.dots.joined) { if (i > r[0] && o.dots.v[i - 1] != null && o.dots.up[i - 1] === o.dots.up[i]) { ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(xOf(g, i - 1), g.y(o.dots.v[i - 1])); ctx.lineTo(x, y); ctx.stroke(); } }
          else { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill(); }
        }
      }
    }
    function drawPane(el, g, o, k, ox) {
      const cv = el.querySelector('canvas'), w = Math.max(60, Math.floor(cv.clientWidth)), h = Math.max(40, Math.floor(cv.clientHeight)), dpr = Math.min(2, window.devicePixelRatio || 1), ctx = cv.getContext('2d');
      if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      ctx.translate(ox - cv.getBoundingClientRect().left, 0);   // a small chart's times sit exactly under the main chart's, whatever border is between them
      const r = seen(g), fs = g.fs || 12, all = (o.lines || []).map((l) => l.v).concat(o.hist ? [o.hist.v] : []);
      let lo = o.lo, hi = o.hi;
      if (lo == null) {
        lo = Infinity; hi = -Infinity;
        if (r) for (const v of all) for (let i = r[0]; i <= r[1]; i++) { if (v[i] == null) continue; if (v[i] < lo) lo = v[i]; if (v[i] > hi) hi = v[i]; }
        if (!(lo < Infinity)) return;
        if ((o.levels || []).includes(0)) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
        const pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.1 || 1; lo -= pad; hi += pad;
      }
      const top = 4, bot = h - 4, y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top);
      ctx.font = '600 ' + fs + 'px Rubik, system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      // the scale: its reference lines where it has them, a high and a low mark where it has none
      const marks = (o.levels && o.levels.length ? o.levels : []).filter((m) => m >= lo && m <= hi), say = marks.length >= 2 ? marks : marks.concat([hi - (hi - lo) * 0.12, lo + (hi - lo) * 0.12]);
      let lastY = -99;
      for (const m of say.slice().sort((a, b) => b - a)) {
        const yy = y(m);
        if (marks.includes(m)) { ctx.strokeStyle = 'rgba(242,246,236,0.16)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(g.left, Math.round(yy) + 0.5); ctx.lineTo(g.right, Math.round(yy) + 0.5); ctx.stroke(); ctx.setLineDash([]); }
        const ty = Math.max(fs * 0.6, Math.min(h - fs * 0.6, yy)); if (ty - lastY < fs * 1.05) continue; lastY = ty;
        ctx.fillStyle = '#b6beac'; ctx.fillText(num(m * k), g.right + 6, ty);
      }
      if (!r) return;
      ctx.save(); ctx.beginPath(); ctx.rect(g.left, 0, g.right - g.left, h); ctx.clip();
      if (o.hist) { const bw = Math.max(1, Math.min(12, ((g.right - g.left) / Math.max(1, r[1] - r[0] + 1)) * 0.7)), y0 = y(Math.max(lo, Math.min(hi, 0))); for (let i = r[0]; i <= r[1]; i++) { const v = o.hist.v[i]; if (v == null) continue; const yy = y(v); ctx.fillStyle = v >= 0 ? 'rgba(198,240,0,0.55)' : 'rgba(255,93,93,0.55)'; ctx.fillRect(xOf(g, i) - bw / 2, Math.min(yy, y0), bw, Math.max(1, Math.abs(yy - y0))); } }
      for (const l of o.lines || []) { ctx.strokeStyle = l.col; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; if (path(ctx, g, l.v, y)) ctx.stroke(); }
      ctx.restore();
    }
    function draw(ctx, g) {
      if (dead) return;
      if (!ON.length) { if (built !== '#') naming(); return; }
      naming();
      if (!C || !C.c.length) return;
      ctx.save(); ctx.beginPath(); ctx.rect(g.left, g.top, g.right - g.left, g.bottom - g.top); ctx.clip(); ctx.lineJoin = 'round';
      for (const id of shown()) if (BY[id].on === 'price') { const o = out(id); if (o) drawPrice(ctx, g, o); }
      ctx.restore();
      const ox = panes.children.length ? ctx.canvas.getBoundingClientRect().left : 0;
      for (const el of panes.children) { const o = out(el.dataset.pane); if (o) drawPane(el, g, o, worth(el.dataset.pane), ox); }
    }
    const refresh = () => { if (dead) return; if (open) listing(); naming(); opt.redraw(); };
    SEEN.add(refresh);
    btn.addEventListener('click', () => { open = !open; panel.hidden = !open; btn.setAttribute('aria-expanded', String(open)); btn.setAttribute('aria-pressed', String(open)); btn.classList.toggle('is-on', open); if (open) { full = false; listing(); } });
    input.addEventListener('input', () => { q = input.value; full = false; listing(); });
    list.addEventListener('click', (e) => {
      if (e.target.closest('[data-ind-clear]')) { ON.length = 0; full = false; save(); input.focus(); return; }
      const b = e.target.closest('[data-ind]'); if (!b || b.disabled) return;
      const id = b.dataset.ind; toggle(id);
      const again = list.querySelector('[data-ind="' + id + '"]'); if (again) again.focus();   // the list was written again: the same button keeps the focus
    });
    under.addEventListener('click', (e) => { const b = e.target.closest('[data-ind-off]'); if (!b) return; const i = ON.indexOf(b.dataset.indOff); if (i >= 0) { ON.splice(i, 1); full = false; save(); } });
    naming();
    function stop() { dead = true; SEEN.delete(refresh); btn.remove(); panel.remove(); under.remove(); }
    return { draw, stop, on: () => ON.slice() };
  }

  window.Indicators = { LIST, NEEDS, COL, MAX_ON, KEY, run, find, can, columns, clean, num, attach, math: { sma, ema, rma, wma, stdev, highest, lowest, rsi, atr, trueRange } };
})();
