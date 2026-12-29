/* ===== The holder ledger in a database file of its own (owner, 2026-12-29: "now start part 2 the holder ledger") =====
   lib/holderdb.js: data/holders.db on a connection of its own, moved out of app.db once like Market Data (lib/splitdb.js),
   with a backup of its own that is brought up to date a token at a time.

   Two files cannot be written in one transaction, and the ledger tells the members' side (Diamond Hands) of a coin's
   Transfers. So this suite is mostly about that seam: the server's own ledgerApply and indexHolders, lifted from its
   source and run on two real database files — a batch the ledger loses is read again and told once, a ledger that is
   ahead of what Diamond Hands was told has the missing Transfers read again for it alone.

   Then the library (the move, a new site, a blocked move, the backup), the script, and a real server: a new site, an old
   layout whose move is blocked, the move, the backup's first run, a clean stop, a later start. Nothing leaves the machine. */
import { readFileSync, writeFileSync, mkdirSync, statSync, mkdtempSync, rmSync, existsSync, copyFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const require = createRequire(import.meta.url);
const HDB = require(path.join(ROOT, 'lib', 'holderdb.js'));
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const LIB = readFileSync(path.join(ROOT, 'lib', 'holderdb.js'), 'utf8');
const SPLIT = readFileSync(path.join(ROOT, 'lib', 'splitdb.js'), 'utf8');
const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const DEPLOY = readFileSync(path.join(ROOT, 'DEPLOY.md'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const MIN = 60e3, DAY = 24 * 60 * MIN;
const NOW = Date.UTC(2026, 11, 29, 16, 0, 0);
const dir = mkdtempSync(path.join(os.tmpdir(), 'jsi-hdb-'));
const one = (file, sql, ...a) => { const d = new DatabaseSync(file); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
const all = (file, sql, ...a) => { const d = new DatabaseSync(file); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const run = (file, sql, ...a) => { const d = new DatabaseSync(file); try { d.exec('PRAGMA busy_timeout = 5000'); return d.prepare(sql).run(...a); } finally { d.close(); } };
const cnt = (file, t) => one(file, 'SELECT COUNT(*) n FROM "' + t + '"').n;
const sum = (file, t) => { const h = createHash('sha256'); for (const r of all(file, 'SELECT * FROM "' + t + '" ORDER BY ' + all(file, 'PRAGMA table_info("' + t + '")').map((c) => '"' + c.name + '"').join(', '))) h.update(JSON.stringify(Object.values(r))); return h.digest('hex'); };
const same = (a, b) => HDB.TABLES.every((t) => sum(a, t) === sum(b, t));
const hex = (n) => '0x' + n.toString(16);
const addr = (kind, i) => '0x' + (kind + i.toString(16)).padStart(40, '0');
const ZERO = '0x' + '0'.repeat(40), DEAD = '0x' + '0'.repeat(36) + 'dead';
// n tokens, each with a handful of holders and the mint from the zero address
function seed(db, n) {
  const ix = db.prepare("INSERT INTO holder_index (token_addr, last_block, first_block, holders, supply, decimals, logs, consistent, top_json, status, updated_at) VALUES (?,?,?,?,?,?,?,1,?,'ok',?)");
  const bl = db.prepare('INSERT INTO holder_balances (token_addr, wallet, balance, positive) VALUES (?,?,?,?)');
  for (let t = 0; t < n; t++) {
    const tok = addr('a', t), k = 5 + (t % 3);
    ix.run(tok, 1000 + t, 10, k, '1000000', 18, 20 + t, '[]', NOW - t * MIN);
    for (let w = 0; w < k; w++) bl.run(tok, addr('b', t * 100 + w), String(1000 * (w + 1)), 1);
    bl.run(tok, ZERO, '-1000000', 0);
  }
}

try {
  /* ═══ 1. the seam: the server's own batch, on two files ═══ */
  {
    const fn = (re, name) => { const m = SRC.match(re); if (!m) throw new Error('not found in server.js: ' + name); return m[0]; };
    const lifted = [
      fn(/const dhSeen = \(tok\) => [^\n]+\n/, 'dhSeen'), fn(/const dhHead = \(tok\) => [^\n]+\n/, 'dhHead'),
      fn(/function dhTell\(tok, logs, upTo\) \{[\s\S]*?\n\}\n/, 'dhTell'), fn(/function ledgerApply\(tok, logs, upTo, firstSeen, watch, from\) \{[\s\S]*?\n\}\n/, 'ledgerApply'),
      fn(/async function ledgerWalk\(tok, from, latest, each\) \{[\s\S]*?\n\}\n/, 'ledgerWalk'), fn(/async function indexHolders\(tokenAddr\) \{[\s\S]*?\n\}\n/, 'indexHolders'),
      fn(/function holderLedger\(tok\) \{[\s\S]*?\n\}\n/, 'holderLedger'), fn(/function ledgerBalances\(tok, wallets\) \{[\s\S]*?\n\}\n/, 'ledgerBalances'),
    ].join('\n');
    const COIN = addr('c', 1), OTHER = addr('c', 2), TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
    const W = (i) => addr('e', i), pad = (a) => '0x' + '0'.repeat(24) + a.slice(2);
    let li = 0;
    const log = (tok, block, from, to, v) => ({ address: tok, topics: [TOPIC, pad(from), pad(to)], data: hex(v), blockNumber: hex(block), logIndex: hex(li++), transactionHash: '0x' + createHash('sha256').update(String(li)).digest('hex') });
    // one world: app.db (the members' side) and the ledger's file; `one` true = the layout before the move (one file for both)
    const world = (name, oneFile) => {
      const D = path.join(dir, name); mkdirSync(D);
      const db = new DatabaseSync(path.join(D, 'app.db')); db.exec('PRAGMA journal_mode = WAL;');
      db.exec(fn(/CREATE TABLE IF NOT EXISTS dh_seen \([\s\S]*?\n\);/, 'dh_seen table') + ' CREATE TABLE hooked (tok TEXT, block INTEGER, li INTEGER, bal TEXT);');
      const real = oneFile ? db : new DatabaseSync(path.join(D, 'holders.db'));
      if (!oneFile) real.exec('PRAGMA journal_mode = WAL;');
      real.exec(HDB.SCHEMA);
      const x = { db, real, D, chain: [], head: 0, told: [], failLedgerCommit: 0, failAppCommit: 0, hookThrows: false, reads: [] };
      // the ledger's connection, with a commit that can be made to fail (a full disk, a lock): the transaction is rolled back and the call throws
      const ldb = oneFile ? db : { prepare: (q) => real.prepare(q), exec: (q) => { if (q === 'COMMIT' && x.failLedgerCommit > 0) { x.failLedgerCommit--; real.exec('ROLLBACK'); throw new Error('disk full (the ledger\'s file)'); } return real.exec(q); } };
      const adb = { prepare: (q) => db.prepare(q), exec: (q) => { if (q === 'COMMIT' && x.failAppCommit > 0) { x.failAppCommit--; db.exec('ROLLBACK'); throw new Error('disk full (app.db)'); } return db.exec(q); } };
      const ENV = { db: oneFile ? db : adb, ldb: oneFile ? db : ldb, now: () => NOW, DH_COINS: { [COIN]: 'SEND' }, TAPE: null, BOUGHT: null, console: { log() {}, warn() {}, error() {} },
        QUOTE_SET: new Set(), _ledgerInflight: new Map(), LEDGER_MAX_CONCURRENT: 1, LEDGER_MAX_LOGS: 100000, LEDGER_PAUSE_MS: 0, TOO_MANY_RE: /too many/i, TRANSFER_TOPIC: TOPIC, ZERO_ADDR: ZERO, DEAD_ADDR: DEAD,
        _rpcSlow: (f) => f(), isThrottle: () => false, totalSupply: async () => 1000000n, tokenDecimals: async () => 18,
        rpc: async (m, p) => {
          if (m === 'eth_blockNumber') return hex(x.head);
          if (m === 'eth_getLogs') { const q = p[0], lo = parseInt(q.fromBlock, 16), hi = parseInt(q.toBlock, 16); x.reads.push([lo, hi]); return x.chain.filter((l) => l.address === q.address && parseInt(l.blockNumber, 16) >= lo && parseInt(l.blockNumber, 16) <= hi); }
          throw new Error('unexpected ' + m);
        },
        // Diamond Hands' stand-in: it writes one row a Transfer into app.db, with the sender's balance as the ledger has it at that moment
        dhLedgerHook: (tok, logs) => {
          if (x.hookThrows) throw new Error('the hook refuses this batch');
          x.told.push(logs.map((l) => parseInt(l.blockNumber, 16)));
          const put = db.prepare('INSERT INTO hooked (tok, block, li, bal) VALUES (?,?,?,?)');
          for (const l of logs) { const f = '0x' + l.topics[1].slice(26); put.run(tok, parseInt(l.blockNumber, 16), parseInt(l.logIndex, 16), x.S.ledgerBalances(tok, [f]).get(f) || '0'); }
        } };
      x.S = new Function(...Object.keys(ENV), 'let _ledgerRunning = 0;\n' + lifted + '\nreturn { dhSeen, dhHead, dhTell, ledgerApply, ledgerWalk, indexHolders, holderLedger, ledgerBalances };')(...Object.values(ENV));
      x.bal = (tok, w) => { const r = real.prepare('SELECT balance FROM holder_balances WHERE token_addr = ? AND wallet = ?').get(tok, w); return r ? r.balance : null; };
      x.idx = (tok) => real.prepare('SELECT last_block, logs, status FROM holder_index WHERE token_addr = ?').get(tok) || null;
      x.seen = (tok) => { const r = db.prepare('SELECT block FROM dh_seen WHERE token_addr = ?').get(tok); return r ? r.block : null; };
      x.hooked = () => db.prepare('SELECT COUNT(*) n FROM hooked').get().n;
      x.close = () => { try { db.close(); } catch {} if (!oneFile) { try { real.close(); } catch {} } };
      return x;
    };
    // the coin's first transfers: a mint to W1 at block 10, then W1 pays W2 and W3
    const history = (x) => { x.chain.push(log(COIN, 10, ZERO, W(1), 1000), log(COIN, 20, W(1), W(2), 100), log(COIN, 30, W(1), W(3), 50)); x.head = 40; };

    for (const oneFile of [false, true]) {
      const tag = oneFile ? ' (one file, before the move)' : '';
      const x = world(oneFile ? 'w1' : 'w2', oneFile); history(x);
      // the first build: watch is false and there is no mark yet
      await x.S.indexHolders(COIN);
      check('a first build folds the balances, tells Diamond Hands nothing and leaves no mark' + tag, x.bal(COIN, W(1)) === '850' && x.bal(COIN, W(2)) === '100' && x.idx(COIN).last_block === 40 && x.idx(COIN).status === 'ok' && x.told.length === 0 && x.seen(COIN) === null, [x.bal(COIN, W(1)), x.idx(COIN), x.told, x.seen(COIN)]);
      // the built ledger moving forward
      x.chain.push(log(COIN, 45, W(2), W(4), 60), log(COIN, 50, W(1), W(4), 10)); x.head = 55;
      await x.S.indexHolders(COIN);
      check('a built ledger moving forward tells Diamond Hands of every new Transfer, and the mark is where the ledger is' + tag, JSON.stringify(x.told) === '[[45,50]]' && x.seen(COIN) === 55 && x.idx(COIN).last_block === 55 && x.bal(COIN, W(4)) === '70' && x.S.dhHead(COIN) === 55, [x.told, x.seen(COIN), x.idx(COIN)]);
      check('  ...the hook reads balances that already hold the batch (its own writes and the ledger\'s are seen together)' + tag, x.db.prepare('SELECT bal FROM hooked WHERE block = 45').get().bal === '40' && x.db.prepare('SELECT bal FROM hooked WHERE block = 50').get().bal === '840');
      // another coin is nobody's business
      x.chain.push(log(OTHER, 12, ZERO, W(1), 5)); await x.S.indexHolders(OTHER); await x.S.indexHolders(OTHER);
      check('  ...a token that is not a Diamond Hands coin has a ledger and no mark, and the hook never hears of it' + tag, x.bal(OTHER, W(1)) === '5' && x.seen(OTHER) === null && x.told.length === 1);
      // a batch with no Transfer in it still moves the mark
      x.head = 60; await x.S.indexHolders(COIN);
      check('  ...blocks with no Transfer move the ledger and the mark together' + tag, x.idx(COIN).last_block === 60 && x.seen(COIN) === 60 && x.hooked() === 2);
      // the hook refusing a batch costs it that batch, never the ledger
      x.chain.push(log(COIN, 62, W(3), W(5), 5)); x.head = 65; x.hookThrows = true;
      await x.S.indexHolders(COIN); x.hookThrows = false;
      check('  ...a batch the hook refuses still lands in the ledger, and the mark moves on (it is not handed the same batch for ever)' + tag, x.bal(COIN, W(5)) === '5' && x.idx(COIN).last_block === 65 && x.seen(COIN) === 65 && x.hooked() === 2);
      x.close();
    }

    // the ledger loses a batch that app.db kept: its commit fails after app.db's went through
    {
      const x = world('w3', false); history(x);
      await x.S.indexHolders(COIN);
      x.chain.push(log(COIN, 45, W(2), W(4), 60), log(COIN, 50, W(1), W(4), 10)); x.head = 55;
      x.failLedgerCommit = 1;
      let err = null; try { await x.S.indexHolders(COIN); } catch (e) { err = e; }
      check('a batch whose ledger write fails: app.db went first, so Diamond Hands has it and its mark is ahead of the ledger', !!err && /disk full \(the ledger/.test(err.message) && x.seen(COIN) === 55 && x.hooked() === 2 && x.idx(COIN).last_block === 40 && x.bal(COIN, W(4)) === null && x.S.dhHead(COIN) === 55, [err && err.message, x.seen(COIN), x.hooked(), x.idx(COIN)]);
      x.chain.push(log(COIN, 58, W(4), W(6), 7)); x.head = 60;
      await x.S.indexHolders(COIN);
      check('  ...the ledger reads those blocks again and folds them, and Diamond Hands is told only of what lies past its mark (nothing twice)', x.idx(COIN).last_block === 60 && x.bal(COIN, W(4)) === '63' && x.bal(COIN, W(1)) === '840' && JSON.stringify(x.told) === '[[45,50],[58]]' && x.hooked() === 3 && x.seen(COIN) === 60, [x.told, x.hooked(), x.idx(COIN), x.bal(COIN, W(4))]);
      // app.db's commit fails: nothing at all is written, the next pass does the whole batch
      x.chain.push(log(COIN, 63, W(6), W(1), 2)); x.head = 66; x.failAppCommit = 1;
      let err2 = null; try { await x.S.indexHolders(COIN); } catch (e) { err2 = e; }
      const mid = [x.idx(COIN).last_block, x.seen(COIN), x.hooked()];
      await x.S.indexHolders(COIN);
      check('a batch whose app.db write fails leaves both files as they were, and the next pass does all of it once', !!err2 && JSON.stringify(mid) === '[60,60,3]' && x.idx(COIN).last_block === 66 && x.seen(COIN) === 66 && x.hooked() === 4 && x.bal(COIN, W(6)) === '5', [err2 && err2.message, mid, x.idx(COIN), x.hooked()]);
      x.close();
    }

    // the ledger is AHEAD of what Diamond Hands was told (an older app.db brought back, a power cut that kept only the ledger's last writes)
    {
      const x = world('w4', false); history(x);
      await x.S.indexHolders(COIN);
      x.chain.push(log(COIN, 45, W(2), W(4), 60)); x.head = 50; await x.S.indexHolders(COIN);
      const saved = path.join(x.D, 'app-then.db'); x.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); copyFileSync(path.join(x.D, 'app.db'), saved);
      x.chain.push(log(COIN, 55, W(1), W(4), 10), log(COIN, 58, W(4), W(6), 7)); x.head = 60; await x.S.indexHolders(COIN);
      x.chain.push(log(COIN, 64, W(6), W(1), 2)); x.head = 70;
      const before = { told: x.told.length, w4: x.bal(COIN, W(4)) };
      // app.db goes back to what it was at block 50: its mark and its rows are behind the ledger (at 60) now
      x.db.exec("DELETE FROM hooked WHERE block > 50; UPDATE dh_seen SET block = 50");
      x.reads.length = 0;
      await x.S.indexHolders(COIN);
      const made = x.told.slice(before.told);
      check('a ledger ahead of Diamond Hands: the Transfers in between are read again and told to it alone, in one piece, before the ledger moves on', JSON.stringify(made) === '[[55,58],[64]]' && JSON.stringify(x.reads.slice(0, 2)) === '[[51,60],[61,70]]' && x.seen(COIN) === 70 && x.idx(COIN).last_block === 70, [made, x.reads, x.seen(COIN)]);
      check('  ...nothing is folded twice (the balances are as one pass made them), and the hook read them as of the end of what it was handed', x.bal(COIN, W(4)) === '63' && x.bal(COIN, W(1)) === '842' && x.db.prepare('SELECT bal FROM hooked WHERE block = 55').get().bal === '840' && x.db.prepare('SELECT COUNT(*) n FROM hooked').get().n === 4, [x.bal(COIN, W(4)), x.bal(COIN, W(1)), x.db.prepare('SELECT block, bal FROM hooked ORDER BY block').all()]);
      x.close();
    }

    // the ledger's file is gone and app.db is not (a restore without it): it is built again, and Diamond Hands hears only of what is past its mark
    {
      const x = world('w5', false); history(x);
      await x.S.indexHolders(COIN);
      x.chain.push(log(COIN, 45, W(2), W(4), 60)); x.head = 50; await x.S.indexHolders(COIN);
      x.real.exec('DELETE FROM holder_balances; DELETE FROM holder_index;');
      x.chain.push(log(COIN, 55, W(1), W(4), 10)); x.head = 60;
      await x.S.indexHolders(COIN);
      check('a ledger started over beside a mark that stayed: every balance is folded again, and Diamond Hands is told only of the Transfers past its mark', x.bal(COIN, W(1)) === '840' && x.bal(COIN, W(4)) === '70' && x.idx(COIN).last_block === 60 && JSON.stringify(x.told) === '[[45],[55]]' && x.seen(COIN) === 60, [x.told, x.idx(COIN), x.seen(COIN)]);
      x.close();
    }
    check('the server writes app.db first and the ledger last, and takes Diamond Hands\' place from its own mark', /if \(two\) db\.exec\('COMMIT'\);\n    ldb\.exec\('COMMIT'\);/.test(SRC) && /const at = \(\) => dhHead\(tokA\);/.test(SRC) && /head = dhHead\(tokA\);\n    dhFollowAdd\(uid, coin, bidx\(addr\), addr, head \? head \+ 1 : 0,/.test(SRC) && /if \(tell\) dhTell\(tok, tell, upTo\);/.test(SRC));
    { const stray = []; SRC.split('\n').forEach((l, i) => { if (/\bdb\.(prepare|exec)\([^\n]*\bholder_(index|balances)\b/.test(l) && !/\bldb\.(prepare|exec)\(/.test(l)) stray.push(i + 1); });
      check('  ...and no statement reaches a ledger table through the members\' connection', stray.length === 0 && (SRC.match(/\bldb\.prepare\(/g) || []).length >= 20 && !/CREATE TABLE IF NOT EXISTS holder_(index|balances)/.test(SRC), stray.join()); }
  }

  /* ═══ 2. the library: the move ═══ */
  const A = path.join(dir, 'a'); mkdirSync(A);
  const APP = path.join(A, 'app.db'), HOLD = path.join(A, HDB.FILE);
  const app = new DatabaseSync(APP); app.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  app.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, email TEXT); INSERT INTO users (username, email) VALUES ('alice', 'alice@example.test');");
  app.exec(HDB.SCHEMA); seed(app, 40);
  const before = { size: statSync(APP).size, sums: Object.fromEntries(HDB.TABLES.map((t) => [t, sum(APP, t)])), rows: HDB.TABLES.reduce((s, t) => s + cnt(APP, t), 0) };
  const r = HDB.openHolderDb({ dir: A, app, from: APP, now: NOW });
  check('the ledger\'s two tables are moved into holders.db, every row of them', !!r.moved && r.moved.ok && r.moved.rows === before.rows && r.moved.tables.length === 2 && HDB.TABLES.join() === 'holder_index,holder_balances', r.moved);
  check('  ...row for row the same on both sides, with the index the ledger reads by', HDB.TABLES.every((t) => sum(HOLD, t) === before.sums[t]) && !!one(HOLD, "SELECT 1 x FROM sqlite_master WHERE type = 'index' AND name = 'idx_holder_bal_tok'"));
  check('  ...no member table went across, and app.db was only read (its rows are as they were)', !one(HOLD, "SELECT 1 x FROM sqlite_master WHERE name = 'users'") && HDB.TABLES.every((t) => sum(APP, t) === before.sums[t]) && cnt(APP, 'users') === 1);
  check('  ...the file is the owner\'s alone, in WAL, with a note of the move and no part file left', (statSync(HOLD).mode & 0o077) === 0 && Object.values(one(HOLD, 'PRAGMA journal_mode'))[0] === 'wal' && Number(one(HOLD, 'SELECT v FROM ' + HDB.META + " WHERE k = 'moved_rows'").v) === before.rows && !existsSync(HOLD + '.part'));
  r.db.prepare("INSERT INTO holder_index (token_addr, status, updated_at) VALUES ('0xnew', 'new', ?)").run(NOW); r.db.close();
  const again = HDB.openHolderDb({ dir: A, app, from: APP, now: NOW + MIN });
  check('a second open moves nothing: the file that is there is the one that counts', again.moved === null && cnt(HOLD, 'holder_index') === 41 && cnt(APP, 'holder_index') === 40);
  again.db.close();
  // a new site
  const B = path.join(dir, 'b'); mkdirSync(B);
  const appB = new DatabaseSync(path.join(B, 'app.db')); appB.exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
  const rb = HDB.openHolderDb({ dir: B, app: appB, from: path.join(B, 'app.db'), now: NOW });
  check('a new site gets an empty holders.db with both tables, and nothing is made in app.db', rb.moved === null && cnt(path.join(B, HDB.FILE), 'holder_index') === 0 && cnt(path.join(B, HDB.FILE), 'holder_balances') === 0 && !one(path.join(B, 'app.db'), "SELECT 1 x FROM sqlite_master WHERE name LIKE 'holder_%'"));
  rb.db.close(); appB.close();
  // a move that cannot finish
  const C = path.join(dir, 'c'); mkdirSync(C);
  const APPC = path.join(C, 'app.db'); const appC = new DatabaseSync(APPC); appC.exec(HDB.SCHEMA); seed(appC, 6);
  mkdirSync(path.join(C, HDB.FILE + '.part'));
  let err = null; try { HDB.openHolderDb({ dir: C, app: appC, from: APPC, now: NOW }); } catch (e) { err = e; }
  check('a move that cannot finish throws with what happened, and leaves no holders.db behind', !!err && !!err.moved && err.moved.ok === false && !existsSync(path.join(C, HDB.FILE)) && cnt(APPC, 'holder_index') === 6, err && err.message);
  appC.close();
  check('the move is the one Market Data uses (lib/splitdb.js): read-only source, counted and compared both ways, checked, then renamed', /require\('\.\/splitdb\.js'\)\.splitDb\(\{ file: 'holders\.db', meta: '_holders_db', tables: \['holder_index', 'holder_balances'\] \}\)/.test(LIB) && /require\('\.\/splitdb\.js'\)\.splitDb\(/.test(readFileSync(path.join(ROOT, 'lib', 'marketdb.js'), 'utf8')) && /attach\(db, o\.from, 's'\)/.test(SPLIT) && /PRAGMA main\.quick_check/.test(SPLIT) && !/DROP TABLE|VACUUM/.test((SPLIT + LIB).replace(/\/\*[\s\S]*?\*\//g, '')));

  /* ═══ 3. the backup, a token at a time ═══ */
  const COPY = path.join(dir, 'copies', HDB.COPY_FILE); mkdirSync(path.dirname(COPY));
  const live = () => { const d = new DatabaseSync(HOLD); d.exec('PRAGMA busy_timeout = 5000'); return d; };
  const srcSum = () => HDB.TABLES.map((t) => sum(HOLD, t)).join();
  const s0 = srcSum();
  const c1 = HDB.syncHolderCopy({ from: HOLD, to: COPY });
  check('the first run copies every token\'s ledger, counted on both sides, and the file passes its check', c1.ok && c1.firstRun && c1.tokens === 41 && c1.added === cnt(HOLD, 'holder_balances') && c1.live === c1.copy && c1.check === 'ok' && same(HOLD, COPY), c1);
  const c2 = HDB.syncHolderCopy({ from: HOLD, to: COPY });
  check('a run with nothing new writes nothing', c2.ok && !c2.firstRun && c2.tokens === 0 && c2.added === 0 && c2.mended === 0, c2);
  const T3 = addr('a', 3), T5 = addr('a', 5), T7 = addr('a', 7);
  { const d = live(); d.prepare('UPDATE holder_balances SET balance = ? WHERE token_addr = ? AND wallet = ?').run('1', T3, addr('b', 300)); d.prepare('INSERT INTO holder_balances (token_addr, wallet, balance, positive) VALUES (?,?,?,1)').run(T3, addr('b', 399), '999'); d.prepare('UPDATE holder_index SET logs = logs + 2, last_block = last_block + 9, updated_at = ? WHERE token_addr = ?').run(NOW + MIN, T3);
    d.prepare('UPDATE holder_index SET last_block = last_block + 50, updated_at = ? WHERE token_addr = ?').run(NOW + MIN, T5); d.close(); }
  const c3 = HDB.syncHolderCopy({ from: HOLD, to: COPY });
  check('only the tokens whose ledger moved are written again: one that folded Transfers gets its balances, one that only moved on through blocks its row alone', c3.ok && c3.tokens === 2 && c3.added === all(HOLD, 'SELECT 1 FROM holder_balances WHERE token_addr = ?', T3).length && c3.mended === 0 && same(HOLD, COPY), c3);
  { const d = live(); d.prepare('DELETE FROM holder_balances WHERE token_addr = ?').run(T7); d.prepare('UPDATE holder_index SET last_block = 0, logs = 0 WHERE token_addr = ?').run(T7); d.close(); }
  const c4 = HDB.syncHolderCopy({ from: HOLD, to: COPY });
  check('a ledger started over is started over in the copy too (a partial one is never kept beside it)', c4.ok && c4.tokens === 1 && all(COPY, 'SELECT 1 FROM holder_balances WHERE token_addr = ?', T7).length === 0 && same(HOLD, COPY), c4);
  run(COPY, 'DELETE FROM holder_balances WHERE token_addr = ? AND wallet = ?', T5, addr('b', 500));
  const c5 = HDB.syncHolderCopy({ from: HOLD, to: COPY });
  check('a copy that came out different is mended at the next run, though its token\'s ledger did not move', c5.ok && c5.tokens === 0 && c5.mended === 1 && same(HOLD, COPY), c5);
  check('the ledger file is only read by it: not a row of it changed through all of these runs but the ones this suite wrote', (() => { const s = srcSum(); return s !== s0 && HDB.syncHolderCopy({ from: HOLD, to: COPY }).ok && srcSum() === s; })() && /attach\(db, o\.from, 's'\)/.test(LIB) && !/(DELETE FROM|UPDATE|INSERT (OR REPLACE )?INTO|DROP TABLE) s\./.test(LIB));
  const ALIEN = path.join(dir, 'copies', 'alien.sqlite'); run(ALIEN, 'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT)');
  const c6 = HDB.syncHolderCopy({ from: HOLD, to: ALIEN });
  check('a file that holds any other table is not this copy: nothing is written to it', !c6.ok && /not the ledger/.test(c6.why) && !one(ALIEN, "SELECT 1 x FROM sqlite_master WHERE name LIKE 'holder_%'"), c6.why);
  const c7 = HDB.syncHolderCopy({ from: path.join(dir, 'nowhere.db'), to: path.join(dir, 'copies', 'none.sqlite') });
  check('with no ledger file to read it says so and makes nothing', !c7.ok && /no ledger file/.test(c7.why) && !existsSync(path.join(dir, 'copies', 'none.sqlite')), c7.why);
  // the copy is a database the site can open as it is
  const Rr = path.join(dir, 'restore'); mkdirSync(Rr); copyFileSync(COPY, path.join(Rr, HDB.FILE));
  const appR = new DatabaseSync(path.join(Rr, 'app.db')); appR.exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
  const rr = HDB.openHolderDb({ dir: Rr, app: appR, from: path.join(Rr, 'app.db'), now: NOW });
  check('a restore is the copy put in place as data/holders.db: the site opens it as it is, every row there', rr.moved === null && same(HOLD, path.join(Rr, HDB.FILE)) && !!one(path.join(Rr, HDB.FILE), "SELECT 1 x FROM sqlite_master WHERE type = 'index' AND name = 'idx_holder_bal_tok'"));
  rr.db.close(); appR.close();

  /* ═══ 4. the script ═══ */
  const script = path.join(ROOT, 'scripts', 'market-db.mjs');
  const st = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, 'status', A], { encoding: 'utf8' });
  check('the script shows the ledger\'s rows in holders.db beside the old rows in app.db', new RegExp('holder_index\\s+' + cnt(HOLD, 'holder_index') + '\\s+40\\b').test(st.stdout) && /holders\.db: .*moved out of app\.db/.test(st.stdout), [st.status, st.stdout.slice(-300), (st.stderr || '').slice(0, 120)]);
  app.close();

  /* ═══ 5. the real server ═══ */
  {
    const T = path.join(dir, 'srv'), DATA = path.join(T, 'data'), KV = path.join(T, 'keyvol'), BK = path.join(T, 'backups');
    for (const x of [DATA, path.join(DATA, 'uploads'), KV, BK]) mkdirSync(x, { recursive: true, mode: 0o700 });
    const KEYFILE = path.join(KV, 'data_key'); writeFileSync(KEYFILE, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
    const PORT = await new Promise((res, rej) => { const sv = net.createServer(); sv.unref(); sv.on('error', rej); sv.listen(0, () => { const pt = sv.address().port; sv.close(() => res(pt)); }); });
    const BASE = 'http://localhost:' + PORT, SAPP = path.join(DATA, 'app.db'), SHOLD = path.join(DATA, HDB.FILE), SCOPY = path.join(BK, 'market-history', HDB.COPY_FILE);
    const ADMIN = 987655;
    const ENV = { ...process.env, PORT: String(PORT), JSI_DATA_DIR: DATA, DATA_DIR: DATA, BASE_URL: BASE, NODE_ENV: 'test', SEED_INVITE_CODE: '12345', TRUST_PROXY: '1', TRUST_PROXY_FROM: 'loopback', ADMIN_USER_IDS: String(ADMIN), RPC_URL: 'http://127.0.0.1:9/',
      DATA_KEY: '', DATA_KEY_FILE: KEYFILE, BACKUP_DIR: BK, KEY_ROTATE_EXTRA_DBS: '', MARKET_COLLECT: '0', MARKET_COPY: '0', HOLDER_COPY: '1', MARKET_COPY_DIR: path.join(BK, 'market-history'), MARKET_COPY_FIRST_MS: '1200' };
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const waitFor = async (f, ms) => { const until = Date.now() + ms; while (Date.now() < until) { try { const v = f(); if (v) return v; } catch {} await sleep(150); } return null; };
    const boot = async () => {
      const pr = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server.js')], { cwd: ROOT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
      pr.log = ''; pr.stdout.on('data', (d) => { pr.log += d; }); pr.stderr.on('data', (d) => { pr.log += d; });
      pr.done = new Promise((res) => pr.on('exit', res));
      for (let i = 0; i < 400 && pr.exitCode == null; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {} await sleep(100); }
      return pr;
    };
    const stop = async (pr) => { if (pr.exitCode == null) { pr.kill('SIGTERM'); await Promise.race([pr.done, sleep(15000)]); if (pr.exitCode == null) { pr.kill('SIGKILL'); await pr.done; } } };
    const sid = 'tok_hdb_' + randomBytes(8).toString('hex');
    const rowsOf = async () => { const res = await fetch(BASE + '/api/admin/collected', { headers: { Cookie: 'sid=' + sid + '; jsi_age=18' } }); const j = await res.json().catch(() => null); return res.status === 200 && j && Array.isArray(j.datasets) ? Object.fromEntries(j.datasets.map((d) => [d.id, d.rows])) : { status: res.status }; };
    const lines = (pr, tag) => (pr.log.match(new RegExp('\\[' + tag + '\\][^\\n]*', 'g')) || []).join(' | ');
    let p = await boot();
    try {
      check('a new site: the server makes holders.db beside app.db, app.db holds no ledger table, and Diamond Hands\' mark is a table of the members\' side', (await fetch(BASE + '/healthz')).ok && existsSync(SHOLD) && HDB.TABLES.every((t) => one(SHOLD, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = ?", t)) && !one(SAPP, "SELECT 1 x FROM sqlite_master WHERE name IN ('holder_index', 'holder_balances')") && !!one(SAPP, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'dh_seen'") && !/\[holder db\]/.test(p.log), p.log.slice(-300).replace(/\s+/g, ' '));
      await stop(p);
      // the layout from before the split: the ledger in app.db with rows in it, and no holders.db
      for (const x of ['', '-wal', '-shm']) rmSync(SHOLD + x, { force: true });
      { const d = new DatabaseSync(SAPP); d.exec('PRAGMA busy_timeout = 5000'); d.exec(HDB.SCHEMA); seed(d, 30);
        d.prepare('INSERT INTO users (id, username, created_at, avatar, holder_verified_at, holder_state) VALUES (?,?,?,?,?,?)').run(ADMIN, '__hdb_admin__', Date.now(), '🧪', Date.now(), 'ok');
        d.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, hashed) VALUES (?,?,?,?,1)').run(createHash('sha256').update(sid).digest('hex'), ADMIN, Date.now(), Date.now() + DAY); d.close(); }
      const old = { idx: cnt(SAPP, 'holder_index'), bal: cnt(SAPP, 'holder_balances'), sums: Object.fromEntries(HDB.TABLES.map((t) => [t, sum(SAPP, t)])) };
      mkdirSync(SHOLD + '.part');
      p = await boot();
      const blocked = await rowsOf();
      check('a start that cannot finish the move still comes up, says so, and serves the ledger from app.db as before', (await fetch(BASE + '/healthz')).ok && /\[holder db\] the holder ledger's tables could not be moved into holders\.db/.test(p.log) && /the next start tries again/.test(p.log) && !existsSync(SHOLD) && blocked.holder_index === old.idx && blocked.holder_balances === old.bal, JSON.stringify(blocked).slice(0, 160) + ' ' + lines(p, 'holder db'));
      await stop(p);
      rmSync(SHOLD + '.part', { recursive: true });
      p = await boot();
      const moved = (p.log.match(/\[holder db\] moved (\d+) rows of (\d+) tables into holders\.db[^\n]*/) || []);
      const after = await rowsOf();
      check('the next start moves the whole ledger into holders.db before it serves anything, and says how many rows', (await fetch(BASE + '/healthz')).ok && Number(moved[1]) === old.idx + old.bal && Number(moved[2]) === 2 && /every row compared/.test(moved[0] || '') && existsSync(SHOLD) && (statSync(SHOLD).mode & 0o077) === 0, moved[0] || p.log.slice(-300).replace(/\s+/g, ' '));
      check('  ...the site answers with the same ledger, now read from holders.db (the admin page\'s Collected data)', after.holder_index === old.idx && after.holder_balances === old.bal, JSON.stringify(after).slice(0, 160));
      run(SHOLD, "INSERT INTO holder_index (token_addr, last_block, holders, status, updated_at) VALUES (?, 5, 1, 'ok', ?)", addr('f', 1), Date.now());
      run(SHOLD, 'INSERT INTO holder_balances (token_addr, wallet, balance, positive) VALUES (?,?,?,1)', addr('f', 1), addr('b', 1), '42');
      const plus = await rowsOf();
      check('  ...a ledger written after the move is served from holders.db, and the old tables in app.db are left exactly as they were', plus.holder_index === old.idx + 1 && plus.holder_balances === old.bal + 1 && cnt(SAPP, 'holder_index') === old.idx && HDB.TABLES.every((t) => sum(SAPP, t) === old.sums[t]), [plus.holder_index, plus.holder_balances]);
      const copied = await waitFor(() => /\[holder copy\] first copy: \d+ tokens/.test(p.log) && existsSync(SCOPY), 60000);
      check('  ...its backup runs by itself beside the dailies (with the market history\'s switched off), holds every row, and is the owner\'s alone', !!copied && cnt(SCOPY, 'holder_index') === old.idx + 1 && cnt(SCOPY, 'holder_balances') === old.bal + 1 && (statSync(SCOPY).mode & 0o077) === 0 && !/\[market copy\]/.test(p.log), lines(p, 'holder copy'));
      await stop(p);
      check('  ...a stop is a clean one for both files (each closing checkpoint ran)', p.exitCode === 0 && !existsSync(SAPP + '-wal') && !existsSync(SHOLD + '-wal') && Object.values(one(SHOLD, 'PRAGMA quick_check'))[0] === 'ok', String(p.exitCode));
      p = await boot();
      const later = await rowsOf();
      check('  ...and a later start moves nothing again: holders.db is the one that counts', (await fetch(BASE + '/healthz')).ok && !/\[holder db\]/.test(p.log) && later.holder_index === old.idx + 1 && cnt(SAPP, 'holder_index') === old.idx, lines(p, 'holder db') + ' ' + JSON.stringify(later).slice(0, 120) + ' ' + p.log.slice(-200).replace(/\s+/g, ' '));
    } finally { await stop(p); }
  }

  /* ═══ 6. the server's own lines, and the words ═══ */
  check('the server opens both files the same way, and falls back to app.db only when a MOVE failed', /const mdb = ownFile\(MARKET_DB, MARKET_DB\.openMarketDb, 'market db', 'the market tables'\);/.test(SRC) && /const ldb = ownFile\(HOLDER_DB, HOLDER_DB\.openHolderDb, 'holder db', 'the holder ledger\\'s tables'\);/.test(SRC) && /if \(!e\.moved\) throw e;/.test(SRC));
  check('both files are folded back on the timer and closed at a stop, after the copy thread', /for \(const x of OWN_DBS\) \{ try \{ x\.exec\('PRAGMA wal_checkpoint\(PASSIVE\); PRAGMA optimize;'\); \} catch \{\} \}/.test(SRC) && /if \(copyThread\) copyThread\.terminate\(\); \} catch \{\}[^\n]*\n  for \(const x of OWN_DBS\) \{ try \{ x\.exec\('PRAGMA wal_checkpoint\(TRUNCATE\);'\); x\.close\(\);[^\n]*\n  try \{ db\.exec\('PRAGMA wal_checkpoint\(TRUNCATE\);'\); db\.close\(\);/.test(SRC));
  check('the backup takes its turn with the market history\'s, on whenever the ledger has its file, never under test unless asked; the key work walks past it', /const HOLDER_COPY_ON = ldb !== db && process\.env\.HOLDER_COPY !== '0' && \(process\.env\.NODE_ENV !== 'test' \|\| process\.env\.HOLDER_COPY === '1'\);/.test(SRC) && /if \(HOLDER_COPY_ON\) await holderCopyNow\(why\);/.test(SRC) && /if \(path\.resolve\(p\) === path\.resolve\(HOLDER_COPY_FILE\)\) continue;/.test(SRC) && /if \(COPIES_ON\) \{\n  setTimeout/.test(SRC));
  check('the admin page reads the ledger where it is, and is told the size of its file and how its backup went', /\{ id: 'holder_index', group: 'Holder ledger', db: ldb,/.test(SRC) && /\{ id: 'holder_balances', group: 'Holder ledger', db: ldb,/.test(SRC) && /storage: \{ dbBytes, marketDbBytes, holderDbBytes,/.test(SRC) && /holderCopy: HOLDER_COPY_ON \?/.test(SRC) && /Holder ledger \(its own file\)/.test(readFileSync(path.join(ROOT, 'public', 'admin.js'), 'utf8')) && /copyStat\('Holder ledger backup', st\.holderCopy\)/.test(readFileSync(path.join(ROOT, 'public', 'admin.js'), 'utf8')));
  check('the server never removes the old tables', !/DROP TABLE (IF EXISTS )?holder_(index|balances)\b/.test(SRC));
  check('the README and the deploy guide say where the ledger lives, how it is backed up and how it is put back', /data\/holders\.db/.test(README) && /holders\.sqlite/.test(README) && /data\/holders\.db/.test(DEPLOY) && /holders\.sqlite/.test(DEPLOY));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n').slice(1, 3).join(' | '));
  check('the suite ran to its end', false, e.message);
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
let pass = 0;
for (const [name, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
