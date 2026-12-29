// Exclusive guard files (review r3 #1 and pack publication): a short-lived, exclusively created file that serializes a critical section
// between processes sharing one folder. It is created with O_EXCL ('wx'), holds {guardId, pid, host, at}, and is removed by its owner.
// A guard left by a dead process on this host is broken only under a second exclusive '<guard>.break' file: the breaker re-reads the
// guard, and only a guard that is still the same dead holder's (same guardId) is removed. Nobody but its owner removes a live guard,
// and nothing is ever renamed. A '.break' file left by a dead breaker fails closed with both paths named (manual removal).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const HOST = os.hostname();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const read = (p) => { try { const j = JSON.parse(fs.readFileSync(p, 'utf8')); return j && typeof j.guardId === 'string' && typeof j.pid === 'number' && typeof j.host === 'string' ? j : null; } catch { return null; } };
const deadHolder = (g) => !!g && g.host === HOST && !alive(g.pid);
const nap = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
let hook = null;
/** Test-only: called with (point, guardPath) at 'acquired' (in-process; never reachable from the CLI). */
export const setGuardHook = (fn) => { hook = fn; };

function create(p) {
  const g = { guardId: 'gd-' + crypto.randomBytes(8).toString('hex'), pid: process.pid, host: HOST, at: new Date().toISOString() };
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const fd = fs.openSync(p, 'wx');
  try { fs.writeFileSync(fd, JSON.stringify(g) + '\n'); } catch (e) { fs.closeSync(fd); try { fs.unlinkSync(p); } catch { /* */ } throw e; }
  fs.closeSync(fd);
  return g;
}
/** Remove a dead holder's guard under the exclusive '.break' file. Returns true when the guard path is free to retry. */
function breakDead(p, seen) {
  const b = p + '.break';
  let bg;
  try { bg = create(b); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const other = read(b);
    if (deadHolder(other)) throw Object.assign(new Error('a dead process left both ' + p + ' and ' + b + '; confirm no installer runs, then remove them'), { code: 'EGUARDSTALE', paths: [p, b] });
    return false;
  }
  try { const now = read(p); if (now && now.guardId === seen.guardId && deadHolder(now)) fs.unlinkSync(p); }
  finally { const mine = read(b); if (mine && mine.guardId === bg.guardId) fs.unlinkSync(b); }
  return true;
}
/** Run fn while holding the exclusive guard file p. Waits up to timeoutMs for a live holder; throws code EGUARDBUSY on timeout. */
export function withGuard(p, fn, { timeoutMs = 3000 } = {}) {
  const t0 = Date.now();
  let g = null;
  for (;;) {
    try { g = create(p); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const cur = read(p);
      if (deadHolder(cur) && breakDead(p, cur)) continue;
      if (Date.now() - t0 >= timeoutMs) throw Object.assign(new Error('guard ' + p + ' is held by ' + (cur ? 'pid ' + cur.pid + ' on ' + cur.host : 'an unreadable holder')), { code: 'EGUARDBUSY', holder: cur, path: p });
      nap(10);
    }
  }
  try { if (hook) hook('acquired', p); return fn(); }
  finally { const mine = read(p); if (mine && mine.guardId === g.guardId) fs.unlinkSync(p); }
}
