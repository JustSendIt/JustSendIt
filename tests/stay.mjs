/* ===== The two safety checks stay running (2026-12-13) =====
   On the night of 2026-12-12 launchd, on a Mac short of memory, held back every start on a timer: the site watchdog and the
   edge check stopped, and nothing would have restarted a server that hung. scripts/stay.sh now stays up and runs each of them
   itself. Here it is RUN with stand-in commands, and both installers are RUN with a stand-in launchctl and a throwaway home
   folder: this Mac's own launchd is never asked anything. */
import { readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, chmodSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra)]);
const TMP = mkdtempSync(path.join(tmpdir(), 'jsi-stay-')), S = (f) => path.join(ROOT, 'scripts', f);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(50); } return false; };
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
let loop = null;

try {
  /* ---------- 1. it runs the command again and again ---------- */
  const job = path.join(TMP, 'job.sh'), out = path.join(TMP, 'out');
  writeFileSync(job, 'echo one >> "' + out + '"\nexit 3\n');
  loop = spawn('/bin/bash', [S('stay.sh'), '1', '/bin/bash', job], { stdio: 'ignore' });
  let ended = null; loop.on('exit', (code, sig) => { ended = sig || code; });
  check('a run that fails is followed by the next one', await until(() => lines(out).length >= 3, 30000) && ended === null, lines(out));
  writeFileSync(job, 'echo two >> "' + out + '"\n');
  check('  ...and each run is the script as it is on disk by then: an update needs no reinstall', await until(() => lines(out).includes('two'), 30000) && ended === null);
  loop.kill('SIGTERM');
  check('told to stop, it stops at once', await until(() => ended !== null, 5000) && ended === 'SIGTERM', String(ended));
  const n = lines(out).length; await wait(2500);
  check('  ...and runs nothing more', lines(out).length === n);

  writeFileSync(out, ''); writeFileSync(job, 'echo $SECONDS >> "' + out + '"\nsleep 2\n');
  loop = spawn('/bin/bash', [S('stay.sh'), '1', '/bin/bash', job], { stdio: 'ignore' });
  check('a run slower than the beat is let finish, then the next one starts', await until(() => lines(out).length >= 2, 30000));
  loop.kill('SIGTERM'); loop = null;

  const bad = [[], ['x', 'true'], ['0', 'true'], ['60']].map((a) => { try { execFileSync('/bin/bash', [S('stay.sh'), ...a], { stdio: 'ignore', timeout: 5000 }); return 0; } catch (e) { return e.status; } });
  check('without a number of seconds and a command it says how it is used and ends, rather than spin', bad.every((c) => c === 64), bad);

  /* ---------- 2. what the installers give launchd ---------- */
  const lc = path.join(TMP, 'launchctl'), asked = path.join(TMP, 'asked'), home = path.join(TMP, 'home');
  mkdirSync(path.join(home, 'Library', 'LaunchAgents'), { recursive: true }); mkdirSync(path.join(home, 'Library', 'Logs'), { recursive: true });
  // the job that was running takes two looks to end; a start before that is refused, as launchd refuses it
  writeFileSync(lc, '#!/bin/bash\necho "$1" >> "' + asked + '"\nc=$(grep -c print "' + asked + '")\ncase "$1" in print) [ "$c" -le 2 ];; bootstrap) [ "$c" -ge 3 ];; esac\n'); chmodSync(lc, 0o755);
  const plist = (label) => { const x = readFileSync(path.join(home, 'Library', 'LaunchAgents', label + '.plist'), 'utf8'); return { x, args: [...x.slice(x.indexOf('<key>ProgramArguments'), x.indexOf('</array>')).matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]) }; };
  const env = { ...process.env, HOME: home, LAUNCHCTL: lc };
  for (const [name, label, run, beat, cmd] of [
    ['the watchdog', 'com.justsendit.watchdog', ['/bin/bash', S('watchdog.sh'), 'install'], '60', ['/bin/bash', S('watchdog.sh')]],
    ['the edge check', 'com.justsendit.edgecheck', [process.execPath, S('edgecheck.mjs'), 'install'], '300', [process.execPath, S('edgecheck.mjs'), 'scheduled']]]) {
    rmSync(asked, { force: true });
    let err = null; try { execFileSync(run[0], run.slice(1), { env, stdio: 'pipe', timeout: 60000 }); } catch (e) { err = String(e.stderr || e.message); }
    const p = err ? { x: '', args: [] } : plist(label);
    check(name + ' is installed as one job that stays up and runs it every ' + beat + ' seconds', !err && JSON.stringify(p.args) === JSON.stringify(['/bin/bash', S('stay.sh'), beat, ...cmd]) && p.args.filter((a) => a.startsWith(ROOT)).every((f) => existsSync(f)), err || p.args);
    check('  ...which launchd starts with the Mac, and again if it ever ends', /<key>KeepAlive<\/key>\s*<true\/>/.test(p.x) && /<key>RunAtLoad<\/key>\s*<true\/>/.test(p.x));
    check('  ...and an install over a running one waits for that one to end first, then starts the new one itself rather than leave it to launchd', lines(asked).join() === 'bootout,print,print,print,bootstrap,kickstart', lines(asked).join());
  }
  rmSync(asked, { force: true }); writeFileSync(asked, 'print\nprint\nprint\n');
  execFileSync('/bin/bash', [S('watchdog.sh'), 'uninstall'], { env, stdio: 'pipe' }); execFileSync(process.execPath, [S('edgecheck.mjs'), 'uninstall'], { env, stdio: 'pipe' });
  check('both can be taken away again', !existsSync(path.join(home, 'Library', 'LaunchAgents', 'com.justsendit.watchdog.plist')) && !existsSync(path.join(home, 'Library', 'LaunchAgents', 'com.justsendit.edgecheck.plist')));
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n')[1]);
  check('the suite ran to the end', false, e.message);
} finally {
  if (loop) loop.kill('SIGTERM');
  rmSync(TMP, { recursive: true, force: true });
}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra && !ok ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
process.exitCode = pass === results.length ? 0 : 1;
