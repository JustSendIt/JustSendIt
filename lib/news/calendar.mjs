// The calendar of scheduled events: Fed meetings, inflation and jobs numbers, GDP and the like.
//
// Every date comes from an official schedule published for programs to read (the Fed's calendar file, the BLS calendar
// file, the BEA release list) or from the two official pages that carry next year's dates.
// Times are stored in UTC (whole seconds). The plain one-line explanations are written here by hand.
// Nothing in this file talks to the network.

import { easternOffsetMin } from './rss.mjs';
import { toLine, decodeEntities } from './html.mjs';

// A US Eastern wall-clock time as UTC seconds.
export function easternToUtc(y, mo, d, h = 12, mi = 0) {
  const off = easternOffsetMin(y, mo, d, h);
  return Math.floor(Date.UTC(y, mo, d, h, mi) / 1000) + off * 60;
}

export const IMPORTANCE_WORD = { 3: 'top', 2: 'medium', 1: 'low' };

// What each release is, how much it tends to matter (3 = top), and where the official numbers appear.
const BLS = {
  'employment situation': { key: 'jobs', name: 'US jobs report', importance: 3, link: 'https://www.bls.gov/news.release/empsit.nr0.htm',
    explain: 'How many jobs the US added last month, and the unemployment rate. One of the most watched numbers: a surprise can move stocks, the dollar and crypto within minutes.' },
  'consumer price index': { key: 'cpi', name: 'US inflation (CPI)', importance: 3, link: 'https://www.bls.gov/news.release/cpi.nr0.htm',
    explain: 'How fast prices for US consumers rose last month. The main inflation number: it shapes what the Fed is expected to do with interest rates.' },
  'producer price index': { key: 'ppi', name: 'US producer prices (PPI)', importance: 2, link: 'https://www.bls.gov/news.release/ppi.nr0.htm',
    explain: 'Prices charged by producers. An early hint of where consumer inflation may go next.' },
  'job openings and labor turnover survey': { key: 'jolts', name: 'US job openings (JOLTS)', importance: 2, link: 'https://www.bls.gov/news.release/jolts.nr0.htm',
    explain: 'How many jobs employers are trying to fill. The Fed watches it as a sign of how tight the job market is.' },
  'employment cost index': { key: 'eci', name: 'US employment costs (ECI)', importance: 2, link: 'https://www.bls.gov/news.release/eci.nr0.htm',
    explain: 'How fast pay and benefits are rising, once a quarter. Fast-rising pay can keep inflation up.' },
  'real earnings': { key: 'realer', name: 'US real earnings', importance: 1, link: 'https://www.bls.gov/news.release/realer.nr0.htm',
    explain: 'Pay after inflation. Comes out with CPI and rarely moves markets on its own.' },
  'u.s. import and export price indexes': { key: 'ximpim', name: 'US import and export prices', importance: 1, link: 'https://www.bls.gov/news.release/ximpim.nr0.htm',
    explain: 'Prices of goods crossing the US border. A minor inflation reading.' },
  'productivity and costs': { key: 'prod', name: 'US productivity and costs', importance: 1, link: 'https://www.bls.gov/news.release/prod2.nr0.htm',
    explain: 'Output per hour worked and what labour costs per unit made. A slow-moving background number.' },
};
BLS['job openings and labor turnover'] = BLS['job openings and labor turnover survey'];
BLS['u.s. export and import price indexes'] = BLS['u.s. import and export price indexes'];

const BEA = {
  'gross domestic product': { key: 'gdp', name: 'US GDP', importance: 2, link: 'https://www.bea.gov/data/gdp/gross-domestic-product',
    explain: 'How fast the US economy grew last quarter. A big miss either way can change the mood about a slowdown.' },
  'personal income and outlays': { key: 'pce', name: 'US PCE inflation (Personal Income and Outlays)', importance: 2, link: 'https://www.bea.gov/data/income-saving/personal-income',
    explain: 'Holds the PCE price index, the inflation measure the Fed says it watches most, along with income and spending.' },
  'u.s. international trade in goods and services': { key: 'trade', name: 'US trade balance', importance: 1, link: 'https://www.bea.gov/data/intl-trade-investment/international-trade-goods-and-services',
    explain: 'What the US bought from and sold to the rest of the world. Rarely moves markets on its own.' },
};

const FED_EXPLAIN = {
  decision: 'The Fed announces whether it is raising, cutting or holding its interest rate. Often the biggest scheduled market event of the month; prices can swing hard in the minutes after.',
  presser: 'The Fed Chair takes questions after the rate decision. What is said about the months ahead can move markets as much as the decision itself.',
  minutes: 'The written record of the last Fed meeting, three weeks later. Read for hints about what the Fed may do next.',
  beige: 'The Fed\'s round-up of business conditions around the US. Background colour; seldom moves markets.',
  chair: 'A public appearance by the Fed Chair. Any remark about interest rates or the economy can move markets.',
};
const FED_LINK = 'https://www.federalreserve.gov/newsevents/calendar.htm';

const ev = (id, t, known, name, kind, importance, explain, source, link, note = '') => ({ id, t, time_known: known, name, kind, importance, importance_word: IMPORTANCE_WORD[importance], explain, source, link, note });
const pad = (n) => String(n).padStart(2, '0');
const dayId = (y, mo, d) => `${y}-${pad(mo + 1)}-${pad(d)}`;

// "2:00 p.m." -> [14, 0]; null when there is no time.
function clockOf(s) {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|noon)?/i.exec(String(s ?? ''));
  if (!m || (!m[3] && !m[2])) return null;
  let h = +m[1];
  const mi = +(m[2] ?? 0), half = (m[3] ?? '').toLowerCase().replace(/\./g, '');
  if (half === 'pm' && h < 12) h += 12; else if (half === 'am' && h === 12) h = 0;
  return h <= 23 && mi <= 59 ? [h, mi] : null;
}

// ---- the Fed's calendar file: { events: [{ title, type, time, month: "2026-12", days: "9", description }] }
export function parseFedCalendar(data) {
  const out = [];
  for (const e of Array.isArray(data?.events) ? data.events.slice(0, 20000) : []) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(e?.month ?? ''));
    if (!m) continue;
    const title = toLine(String(e.title ?? ''), 160), low = title.toLowerCase(), type = String(e.type ?? '');
    let kind = null;
    if (type === 'FOMC' && /^fomc meeting$/.test(low)) kind = 'decision';
    else if (type === 'FOMC' && /press conference/.test(low)) kind = 'presser';
    else if (type === 'FOMC' && /minutes/.test(low)) kind = 'minutes';
    else if (type === 'Beige') kind = 'beige';
    else if ((type === 'Speeches' || type === 'Testimony') && /-\s*chair(man|woman)?\b/i.test(title) && !/vice chair/i.test(title)) kind = 'chair';
    if (!kind) continue;
    const y = +m[1], mo = +m[2] - 1, clock = clockOf(e.time);
    for (const ds of String(e.days ?? '').split(',').slice(0, 8)) {
      const d = Number(ds.trim());
      if (!Number.isInteger(d) || d < 1 || d > 31) continue;
      const t = easternToUtc(y, mo, d, clock ? clock[0] : 12, clock ? clock[1] : 0), day = dayId(y, mo, d);
      const about = toLine(decodeEntities(String(e.description ?? '')), 160);
      if (kind === 'decision') out.push(ev(`fomc-decision-${day}`, t, !!clock, 'Fed interest-rate decision (FOMC)', 'fomc-decision', 3, FED_EXPLAIN.decision, 'cal-fed', 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm', about));
      else if (kind === 'presser') out.push(ev(`fomc-presser-${day}`, t, !!clock, 'Fed Chair press conference', 'fomc-presser', 3, FED_EXPLAIN.presser, 'cal-fed', 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'));
      else if (kind === 'minutes') out.push(ev(`fomc-minutes-${day}`, t, !!clock, 'Fed meeting minutes', 'fomc-minutes', 2, FED_EXPLAIN.minutes, 'cal-fed', 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm', about));
      else if (kind === 'beige') out.push(ev(`fed-beige-${day}`, t, !!clock, 'Fed Beige Book', 'fed-beige', 1, FED_EXPLAIN.beige, 'cal-fed', FED_LINK));
      else out.push(ev(`fed-chair-${day}-${clock ? pad(clock[0]) + pad(clock[1]) : 'x'}`, t, !!clock, /^testimony/i.test(title) ? 'Fed Chair testifies' : 'Fed Chair speaks', 'fed-chair', 2, FED_EXPLAIN.chair, 'cal-fed', FED_LINK, about));
    }
  }
  return out;
}

const MONTH_NUM = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

// ---- the Fed's page of FOMC meeting dates (this year and next). It gives days, not times: the statement has come
// out at 2:00 p.m. Eastern for years, so that time is used and the event is marked "time not confirmed".
export function parseFomcPage(html) {
  const out = [];
  const s = String(html ?? '').slice(0, 1_500_000);
  const parts = s.split(/(\d{4}) FOMC Meetings/);
  for (let i = 1; i + 1 < parts.length && i < 40; i += 2) {
    const y = +parts[i];
    if (y < 2020 || y > 2100) continue;
    const rows = parts[i + 1].split('fomc-meeting__month').slice(1, 20);
    for (const row of rows) {
      const piece = row.slice(0, 1200);
      const month = /<strong>\s*([A-Za-z]+)(?:\s*\/\s*([A-Za-z]+))?\s*<\/strong>/.exec(piece);
      const date = /fomc-meeting__date[^>]{0,120}>\s*([^<]{1,60})</.exec(piece);
      if (!month || !date) continue;
      const text = date[1].trim();
      if (/unscheduled|notation|cancel/i.test(text)) continue;
      const days = /^(\d{1,2})(?:\s*-\s*(\d{1,2}))?/.exec(text);
      if (!days) continue;
      const last = +(days[2] ?? days[1]);
      const mo = MONTH_NUM[(month[2] ?? month[1]).toLowerCase()];
      if (mo === undefined || last < 1 || last > 31) continue;
      const sep = /\*/.test(text);
      out.push(ev(`fomc-decision-${dayId(y, mo, last)}`, easternToUtc(y, mo, last, 14, 0), false, 'Fed interest-rate decision (FOMC)', 'fomc-decision', 3, FED_EXPLAIN.decision, 'cal-fomc',
        'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm', `${days[2] ? 'Two-day meeting' : 'Meeting'}${sep ? ', with new economic projections' : ''}. Usual time shown (2:00 p.m. Eastern); not yet confirmed by the Fed.`));
    }
  }
  return out;
}

function blsEvent(summary, y, mo, d, h, mi, source, about = '') {
  const info = BLS[summary.toLowerCase().replace(/\s+/g, ' ').trim()];
  if (!info) return null;
  return ev(`bls-${info.key}-${dayId(y, mo, d)}`, easternToUtc(y, mo, d, h, mi), true, info.name, `bls-${info.key}`, info.importance, info.explain, source, info.link, about);
}

// ---- the BLS calendar file (iCalendar). Times in it are US Eastern.
export function parseBlsIcs(ics) {
  const out = [];
  const text = String(ics ?? '').slice(0, 2_000_000).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '');
  for (const block of text.split('BEGIN:VEVENT').slice(1, 3000)) {
    const body = block.split('END:VEVENT')[0];
    const sum = /^SUMMARY[^:\n]{0,80}:(.{1,200})$/m.exec(body), st = /^DTSTART([^:\n]{0,80}):(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/m.exec(body);
    if (!sum || !st) continue;
    const name = sum[1].replace(/\\([,;])/g, '$1').trim();
    const [y, mo, d, h, mi] = [+st[2], +st[3] - 1, +st[4], +(st[5] ?? 12), +(st[6] ?? 0)];
    if (st[8]) {                                  // a UTC time: turn it back into the Eastern wall clock the table is keyed by
      const utc = new Date(Date.UTC(y, mo, d, h, mi) - easternOffsetMin(y, mo, d, h) * 60000);
      const e = blsEvent(name, utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), utc.getUTCHours(), utc.getUTCMinutes(), 'cal-bls');
      if (e) out.push(e);
      continue;
    }
    const e = blsEvent(name, y, mo, d, h, mi, 'cal-bls');
    if (e) out.push(e);
  }
  return out;
}

// ---- the BLS page for a year's schedule: rows of date, time and release name.
export function parseBlsPage(html) {
  const out = [];
  for (const row of String(html ?? '').slice(0, 1_500_000).split('<tr').slice(1, 3000)) {
    const piece = row.slice(0, 1500);
    const date = /date-cell[^>]{0,60}>\s*(?:<p>)?\s*[A-Za-z]+,\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/.exec(piece);
    const time = /time-cell[^>]{0,60}>\s*(?:<p>)?\s*(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(piece);
    const desc = /desc-cell[^>]{0,60}>\s*(?:<p>)?\s*<strong>\s*([^<]{1,160})<\/strong>\s*([^<]{0,80})/.exec(piece);
    if (!date || !time || !desc) continue;
    const mo = MONTH_NUM[date[1].toLowerCase()];
    if (mo === undefined) continue;
    let h = +time[1];
    if (/pm/i.test(time[3]) && h < 12) h += 12; else if (/am/i.test(time[3]) && h === 12) h = 0;
    const e = blsEvent(toLine(desc[1], 160), +date[3], mo, +date[2], h, +time[2], 'cal-bls-next', toLine(desc[2], 80));
    if (e) out.push(e);
  }
  return out;
}

// ---- the BEA release list: { "Gross Domestic Product": { release_dates: ["2026-12-23T13:30:00+00:00", ...] }, ... }
export function parseBea(data) {
  const out = [];
  if (!data || typeof data !== 'object') return out;
  for (const [name, v] of Object.entries(data).slice(0, 500)) {
    const info = BEA[String(name).toLowerCase().trim()];
    if (!info || !Array.isArray(v?.release_dates)) continue;
    for (const iso of v.release_dates.slice(0, 400)) {
      const ms = typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(iso) ? Date.parse(iso) : NaN;
      if (!Number.isFinite(ms)) continue;
      const t = Math.floor(ms / 1000), day = new Date(ms).toISOString().slice(0, 10);
      out.push(ev(`bea-${info.key}-${day}`, t, true, info.name, `bea-${info.key}`, info.importance, info.explain, 'cal-bea', info.link));
    }
  }
  return out;
}

// One list from all schedules: the same event from two schedules is kept once (the one with a confirmed time wins).
export function mergeEvents(lists) {
  const by = new Map();
  for (const e of lists.flat()) {
    if (!e || !Number.isFinite(e.t)) continue;
    const have = by.get(e.id);
    if (!have || (e.time_known && !have.time_known)) by.set(e.id, e);
  }
  return [...by.values()].sort((a, b) => a.t - b.t || b.importance - a.importance);
}

// What the dashboard shows: the next `ahead` days and the last `back` days, oldest first, each marked upcoming or happened.
export function calendarView(events, now, { aheadDays = 30, backDays = 3 } = {}) {
  return events.filter((e) => e.t >= now - backDays * 86400 && e.t <= now + aheadDays * 86400)
    .sort((a, b) => a.t - b.t || b.importance - a.importance)
    .map((e) => ({ ...e, status: e.t <= now ? 'happened' : 'upcoming' }));
}
