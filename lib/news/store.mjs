// The store of news: one SQLite file of its own (data/news.db), written and read by the collector (collector.mjs).
// It holds only what public feeds published: no account, no visitor, nothing personal. Times are whole seconds (UTC).
// Nothing here talks to the network.

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export const KEEP_DAYS = 90;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS feeds   (id TEXT PRIMARY KEY, etag TEXT, last_modified TEXT, last_try INTEGER, last_ok INTEGER, next_due INTEGER, fails INTEGER NOT NULL DEFAULT 0, error TEXT, items INTEGER, added INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS items   (id TEXT PRIMARY KEY, story TEXT NOT NULL, source TEXT NOT NULL, url TEXT, canon TEXT, title TEXT NOT NULL, t INTEGER NOT NULL, seen INTEGER NOT NULL, descr TEXT, full TEXT, extra TEXT) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS items_story ON items(story);
CREATE INDEX IF NOT EXISTS items_canon ON items(canon);
CREATE TABLE IF NOT EXISTS stories (id TEXT PRIMARY KEY, t INTEGER NOT NULL, seen INTEGER NOT NULL, updated INTEGER NOT NULL, tokens TEXT, body TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS stories_t ON stories(t);
CREATE INDEX IF NOT EXISTS stories_seen ON stories(seen);
CREATE TABLE IF NOT EXISTS hourly  (hour INTEGER NOT NULL, topic TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, n_late INTEGER NOT NULL DEFAULT 0, tone_sum REAL NOT NULL DEFAULT 0, hi INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (hour, topic)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS events  (source TEXT NOT NULL, id TEXT NOT NULL, t INTEGER NOT NULL, body TEXT NOT NULL, updated INTEGER, PRIMARY KEY (source, id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS points  (series TEXT NOT NULL, t INTEGER NOT NULL, v REAL, norm REAL, got INTEGER NOT NULL, PRIMARY KEY (series, t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS kv      (k TEXT PRIMARY KEY, t INTEGER, v TEXT) WITHOUT ROWID;
`;

const parse = (s, otherwise = null) => { try { return JSON.parse(s); } catch { return otherwise; } };

export function openStore(file, { readOnly = false } = {}) {
  if (typeof file !== 'string' || !file) throw new Error('the news store needs its file');
  if (!readOnly && file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file, { readOnly });
  if (!readOnly) {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    db.exec(SCHEMA);
  } else db.exec('PRAGMA busy_timeout = 5000;');
  const q = (sql) => db.prepare(sql);
  const store = { db, file };
  const itemRow = (r) => (r ? { ...r, extra: parse(r.extra, {}) ?? {} } : null);

  // ---- reading
  store.item = (id) => itemRow(q('SELECT * FROM items WHERE id = ?').get(id));
  store.itemsOf = (story) => q('SELECT * FROM items WHERE story = ? ORDER BY t').all(story).map(itemRow);
  store.storyOfCanon = (canon) => q('SELECT story FROM items WHERE canon = ? LIMIT 1').get(canon)?.story ?? null;
  store.story = (id) => parse(q('SELECT body FROM stories WHERE id = ?').get(id)?.body);
  store.storyIds = () => q('SELECT id FROM stories ORDER BY seen, id').all().map((r) => r.id);
  store.updatedOf = (id) => q('SELECT updated FROM stories WHERE id = ?').get(id)?.updated ?? null;
  // Stories whose time falls in a window, with their headline words, for matching new items against.
  store.recentStories = (from, to = 4e10) => q('SELECT id, t, tokens FROM stories WHERE t >= ? AND t <= ?').all(from, to).map((r) => ({ id: r.id, t: r.t, tokens: r.tokens ? r.tokens.split(' ') : [] }));
  store.latest = (limit = 200) => q('SELECT body FROM stories ORDER BY t DESC, id LIMIT ?').all(limit).map((r) => parse(r.body)).filter(Boolean);
  store.storiesSeenSince = (seen) => q('SELECT body FROM stories WHERE seen >= ? ORDER BY seen DESC').all(seen).map((r) => parse(r.body)).filter(Boolean);
  store.storiesUpdatedSince = (t) => q('SELECT body FROM stories WHERE updated >= ? ORDER BY updated DESC').all(t).map((r) => parse(r.body)).filter(Boolean);
  store.counts = (now) => ({
    stories: q('SELECT COUNT(*) n FROM stories').get().n, items: q('SELECT COUNT(*) n FROM items').get().n,
    stories_24h: q('SELECT COUNT(*) n FROM stories WHERE t >= ?').get(now - 86400).n,
    oldest: q('SELECT MIN(t) m FROM stories').get().m ?? null, newest: q('SELECT MAX(t) m FROM stories').get().m ?? null,
    events: q('SELECT COUNT(*) n FROM events').get().n, hourly_rows: q('SELECT COUNT(*) n FROM hourly').get().n, point_rows: q('SELECT COUNT(*) n FROM points').get().n,
  });
  store.feeds = () => q('SELECT * FROM feeds ORDER BY id').all().map((r) => ({ ...r }));
  store.feed = (id) => { const r = q('SELECT * FROM feeds WHERE id = ?').get(id); return r ? { ...r } : null; };
  store.events = (from = 0, to = 4e10) => q('SELECT body FROM events WHERE t >= ? AND t <= ? ORDER BY t').all(from, to).map((r) => parse(r.body)).filter(Boolean);
  store.hourly = (from = 0, to = 4e10) => q('SELECT * FROM hourly WHERE hour >= ? AND hour <= ? ORDER BY hour, topic').all(from, to).map((r) => ({ ...r }));
  // Readings over time (GDELT's hourly counts and tone, stablecoin prices): t is the reading's own time, got is when it was first read here.
  store.points = (series, from = 0, to = 4e10) => q('SELECT t, v, norm, got FROM points WHERE series = ? AND t >= ? AND t <= ? ORDER BY t').all(series, from, to).map((r) => ({ ...r }));
  store.pointsSpan = () => q('SELECT series, COUNT(*) n, MIN(t) a, MAX(t) b FROM points GROUP BY series').all().map((r) => ({ series: r.series, n: r.n, first: r.a, last: r.b }));
  store.kvGet = (k) => { const r = q('SELECT t, v FROM kv WHERE k = ?').get(k); return r ? { t: r.t, v: parse(r.v) } : null; };
  store.bytes = () => { try { return statSync(file).size; } catch { return 0; } };
  store.close = () => db.close();
  if (readOnly) return store;

  // ---- writing
  const tx = (fn) => (...args) => { db.exec('BEGIN'); try { const r = fn(...args); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const putItem = q('INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING');
  const putStory = q('INSERT INTO stories VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET t=?2, seen=?3, updated=?4, tokens=?5, body=?6');
  store.tx = tx;
  store.addItem = (it) => Number(putItem.run(it.id, it.story, it.source, it.url ?? null, it.canon ?? null, it.title, it.t, it.seen, it.descr ?? '', it.full ?? null, JSON.stringify(it.extra ?? {})).changes);
  store.putStory = (s, tokens, updated) => putStory.run(s.id, s.t, s.seen, updated, tokens.join(' '), JSON.stringify(s));
  store.setFull = (id, full) => q('UPDATE items SET full = ? WHERE id = ?').run(full, id);
  const putFeed = q(`INSERT INTO feeds (id, etag, last_modified, last_try, last_ok, next_due, fails, error, items, added) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
    ON CONFLICT(id) DO UPDATE SET etag=?2, last_modified=?3, last_try=?4, last_ok=COALESCE(?5,last_ok), next_due=?6, fails=?7, error=?8, items=COALESCE(?9,items), added=COALESCE(?10,added)`);
  store.noteFeed = (id, f) => putFeed.run(id, f.etag ?? null, f.last_modified ?? null, f.last_try, f.last_ok ?? null, f.next_due, f.fails ?? 0, f.error ? String(f.error).slice(0, 300) : null, f.items ?? null, f.added ?? null);
  const bump = q(`INSERT INTO hourly (hour, topic, n, n_late, tone_sum, hi) VALUES (?1,?2,?3,?4,?5,?6)
    ON CONFLICT(hour, topic) DO UPDATE SET n = n + ?3, n_late = n_late + ?4, tone_sum = tone_sum + ?5, hi = hi + ?6`);
  store.bumpHourly = (hour, topic, { n = 0, n_late = 0, tone = 0, hi = 0 }) => bump.run(hour, topic, n, n_late, tone, hi);
  const putEvent = q('INSERT INTO events VALUES (?1,?2,?3,?4,?5) ON CONFLICT(source, id) DO UPDATE SET t=?3, body=?4, updated=?5');
  // The coming events of one schedule replace what that schedule said before (a date that moved must not stay in two places).
  // Events already past are history and are kept.
  store.replaceEvents = tx((source, events, now) => {
    q('DELETE FROM events WHERE source = ? AND t >= ?').run(source, now);
    for (const e of events) putEvent.run(source, e.id, e.t, JSON.stringify(e), now);
    return events.length;
  });
  const putPoint = q('INSERT INTO points VALUES (?1,?2,?3,?4,?5) ON CONFLICT(series, t) DO UPDATE SET v=?3, norm=?4');
  // A reading already held keeps the time it was first got: that is when it became known here.
  store.addPoints = tx((series, rows, got) => { for (const r of rows) putPoint.run(series, r.t, r.v, r.norm ?? null, got); return rows.length; });
  const putKv = q('INSERT INTO kv VALUES (?1,?2,?3) ON CONFLICT(k) DO UPDATE SET t=?2, v=?3');
  store.kvSet = (k, v, t) => putKv.run(k, t, JSON.stringify(v));
  // Old news goes after 90 days. The hourly counts and the readings over time are small and are kept for backtests.
  store.prune = tx((now, days = KEEP_DAYS) => {
    const cut = now - days * 86400;
    const gone = Number(q('DELETE FROM stories WHERE t < ? AND seen < ?').run(cut, cut).changes);
    q('DELETE FROM items WHERE story NOT IN (SELECT id FROM stories)').run();
    q('DELETE FROM events WHERE t < ?').run(now - 400 * 86400);
    q("DELETE FROM kv WHERE (k LIKE 'reader:%' OR k LIKE 'robots:%' OR k LIKE 'page:%') AND t < ?").run(now - 7 * 86400);
    return gone;
  });
  return store;
}
