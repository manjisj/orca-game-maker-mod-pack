// Locks (TX-02): <orca-home>/.locks/<sha256(lockKey)>.lock created exclusively, in ascending UTF-8 byte order, released in reverse.
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { sha256, byUtf8 } from './canonical-json.mjs';
import { joinP, cmpKey } from './paths.mjs';
import { writeNew, unlinkFile } from './fsx.mjs';
import { lockDecision } from './rules.mjs';
import { withGuard } from './guard.mjs';

export const HOST = os.hostname();
export const locksDir = (home) => joinP(home, '.locks');
export const lockPath = (home, key) => joinP(locksDir(home), sha256(key) + '.lock');
/** Review r3 #1: one stable guard per lock key. Claim, release and stale clearance of a key all run under it, so a lock file is only ever
 *  created, compared and removed in place at its public key, and never by two of them at once. */
export const guardPath = (lockFile) => lockFile.replace(/\.lock$/, '.guard');
export function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
export function readLock(p) { try { const j = JSON.parse(fs.readFileSync(p, 'utf8')); return j && typeof j.pid === 'number' && j.host ? j : null; } catch { return null; } }
/** Stale only when the holder is on this host and its pid is not alive; unreadable or remote is never stale. */
export const isStale = (l) => !!l && l.host === HOST && !pidAlive(l.pid);
export function listLocks(home) {
  let names = [];
  try { names = fs.readdirSync(locksDir(home)).filter((n) => n.endsWith('.lock')); } catch { return []; }
  return names.sort().map((n) => { const p = joinP(locksDir(home), n); return { path: p, lock: readLock(p) }; });
}
export function acquire(home, keys, info, { pid = process.pid } = {}) {
  const sorted = [...new Set(keys)].sort(byUtf8), held = [];
  for (const key of sorted) {
    const p = lockPath(home, key), lockId = 'lk-' + crypto.randomBytes(8).toString('hex');
    try {
      withGuard(guardPath(p), () => writeNew(p, JSON.stringify({ lockId, key, modeId: info.modeId, txId: info.txId, pid, host: HOST, planHash: info.planHash, startedAt: new Date().toISOString() }) + '\n'), guardOpts);
      held.push({ key, path: p, lockId });
    } catch (e) {
      if (e.code === 'EGUARDBUSY') { release(held); return { ok: false, decision: 'LOCKED', holders: [{ key, path: e.path, lock: readLock(p) }] }; }
      if (e.code !== 'EEXIST') { release(held); throw e; }
      release(held);
      const holders = sorted.map((k) => ({ key: k, path: lockPath(home, k) })).filter((h) => fs.existsSync(h.path)).map((h) => ({ ...h, lock: readLock(h.path) }));
      const dec = lockDecision(holders.map((h) => (h.lock ? { host: h.lock.host, pid: h.lock.pid } : { host: '?unreadable', pid: -1 })), { host: HOST, alive: holders.filter((h) => h.lock && pidAlive(h.lock.pid)).map((h) => h.lock.pid) });
      return { ok: false, decision: dec[0], holders };
    }
  }
  return { ok: true, held };
}
/** Release only the lock files this acquisition created (compared in place under the key's guard): a lock whose lockId differs (cleared
 *  and re-taken by another holder) is kept. A guard that cannot be taken leaves the lock in place (it is then reported as stale later). */
export function release(held) {
  for (const h of [...held].reverse()) {
    try { withGuard(guardPath(h.path), () => { const l = readLock(h.path); if (l && l.lockId === h.lockId) unlinkFile(h.path); }, guardOpts); } catch { /* left in place: never removed unverified */ }
  }
}
/** Review r3 #1: explicit stale clearance reads and verifies the CURRENT lock file in place, under the key's guard, and removes it only
 *  when it is still exactly the validated lock (lockId, key, modeId, txId, its own key-derived file name) and its holder is proven dead.
 *  The lock never leaves its public key before that proof, so a live holder's lock is never moved and no acquisition can claim a
 *  vacated key meanwhile (claims of the same key wait on the same guard). */
export function clearStale(home, p, expect) {
  try {
    return withGuard(guardPath(p), () => {
      let now;
      try { fs.lstatSync(p); now = readLock(p); } catch { return { ok: false, reason: 'gone' }; }
      if (!(now && now.lockId === expect.lockId && now.key === expect.key && now.modeId === expect.modeId && now.txId === expect.txId && cmpKey(lockPath(home, now.key)) === cmpKey(p))) return { ok: false, reason: 'changed' };
      if (!isStale(now)) return { ok: false, reason: 'live' };
      unlinkFile(p);
      return { ok: true, lock: now };
    }, guardOpts);
  } catch (e) { if (e.code === 'EGUARDBUSY' || e.code === 'EGUARDSTALE') return { ok: false, reason: 'guard-busy', detail: e.message }; throw e; }
}
const guardOpts = { timeoutMs: 3000 };
/** Test-only: shorten the guard wait (in-process). */
export const setGuardTimeout = (ms) => { guardOpts.timeoutMs = ms; };
