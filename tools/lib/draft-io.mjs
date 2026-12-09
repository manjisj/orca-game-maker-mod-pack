// v3.2 draft writer (V32_ENGINE_PLAN 4, W0-W8): path protection and in-place serialization for preset-apply, backup-rule and the Card 2 wizard.
// Imported only by engine-io.mjs. precheck runs W0-W4 before any computation (no directory is created for a run that later blocks); writeDraft
// runs W5-W8 after the engine returned DRAFT. Links are never followed or replaced; a per-target 'wx' lock with a bounded wait serializes
// participating writers and is never broken; the parent identity (dev/ino and realpath) and the lock ownership (dev/ino and nonce) are
// re-proved immediately before the rename, and cleanup never unlinks a path it cannot prove is its own (W7 temp, W8 lock).
// Residual limit (documented): a non-participating program writing the target between the final verify() and the rename is not excluded.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { sha256Buf, sha256 } from './canonical-json.mjs';
import { checkOutput, cmpKey, fwd, within } from './paths.mjs';
import { replaceInDir, closeOwned } from './fsx.mjs';

export const LOCK_WAIT_MS = 2000, LOCK_STEP_MS = 50;
let draftHook = null;
/** Test-only hook (in-process; no CLI flag reaches it): points 'before-mkdir', 'before-lock', 'after-lock', 'before-rename'. */
export const setDraftHook = (fn) => { draftHook = fn; };
const hook = (point, info) => { if (draftHook) draftHook(point, info); };
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Gate 3 r3 fix 1: on win32 a name another writer just unlinked stays delete-pending while any handle (that writer's last read, an indexer or an
// antivirus scan) is still open, and open/read/unlink of it fail with EPERM, EACCES or EBUSY for a few milliseconds. Those codes are retried
// within a short bound (TRANSIENT_TRIES x LOCK_STEP_MS / 5) for reads and unlinks, and inside the LOCK_WAIT_MS bound for the 'wx' lock create;
// any other code, or a transient code that persists past its bound, still fails closed.
const WIN = process.platform === 'win32', TRANSIENT_TRIES = 10;
const transient = (e) => WIN && !!e && (e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'EBUSY');
const retryT = (fn) => { for (let i = 1; ; i++) { try { return fn(); } catch (e) { if (!transient(e) || i >= TRANSIENT_TRIES) throw e; sleepSync(LOCK_STEP_MS / 5); } } };
const readT = (p, enc) => retryT(() => fs.readFileSync(p, enc));
/** Gate 3 r4 guard 3: check() (parent verified, dev/ino === the recorded identity, nonce where it applies) is re-proved immediately before every
 *  unlink attempt, including each retry after a transient sleep, so a path that was replaced during the sleep is never unlinked. Returns true when
 *  unlinked, false when check() refused; an ENOENT from check() or unlink propagates (the caller reads it as gone). */
const unlinkT = (p, check) => retryT(() => { if (!check()) return false; fs.unlinkSync(p); return true; });
// closeOwned (Gate 3 r3 fix 2, r4 guard 1, r5 guard A) lives in fsx.mjs so the lock and the W7 temp share one descriptor-release proof:
// only EBADF from fstat proves a failed close released the number; with no recorded identity (the initial fstat failed) nothing else does.
const B = (code, message, extra = {}) => ({ code, class: 'BLOCK', message: String(message).slice(0, 400), ...extra });
const real = (p) => fwd(fs.realpathSync.native(p));
const idOf = (p, link) => { const st = (link ? fs.lstatSync : fs.statSync)(p, { bigint: true }); return { dev: String(st.dev), ino: String(st.ino), st }; };
const tryLstat = (p) => { try { return fs.lstatSync(p, { bigint: true }); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const sameId = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino;
/** The lock of target T inside its real parent P: every alias of one target (case, 8.3 short name, junction parent) maps to one lock. */
export const lockPathOf = (P, leaf) => P + '/.gmmp-draft-' + sha256(cmpKey(P + '/' + leaf)).slice(0, 16) + '.lock';

/** W4: protected set = the --config-draft, --observations and --q1 files (realpath) and the payload directory (within); a bigint dev+ino match
 *  with a protected file also counts (hard links). Returns the hit names. */
export function protectedHit(T, idT, protect = {}, payloadDir = null) {
  const hits = [];
  for (const [name, p] of Object.entries(protect)) {
    if (!p) continue;
    let rp, id = null;
    try { rp = real(p); id = idOf(p, false); } catch { rp = fwd(p); }
    if (cmpKey(rp) === cmpKey(T) || (idT && id && sameId(idT, id))) hits.push(name);
  }
  if (payloadDir) { let rp; try { rp = real(payloadDir); } catch { rp = fwd(payloadDir); } if (within(T, rp)) hits.push('payload'); }
  return hits;
}
/** W2 on the literal OUT name (before any resolution): a link, junction or other reparse point is never followed; a non-file is refused. */
function linkCheck(out) {
  const st = tryLstat(out);
  if (!st) return null;
  if (st.isSymbolicLink()) return B('E19.output-link', 'output is a link or junction; links are never followed or replaced', { path: fwd(out) });
  if (!st.isFile()) return B('E19.output-not-file', 'output exists and is not a regular file', { path: fwd(out) });
  return null;
}
function nearestReal(dir) {
  const rest = [];
  let d = dir;
  for (;;) {
    try { return [real(d), ...rest].join('/'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const up = path.dirname(d);
    if (up === d) throw new Error('no existing ancestor of ' + dir);
    rest.unshift(path.basename(d)); d = up;
  }
}

/** W3 write phase for a missing parent (Gate 3 r2 fix 1). Nothing is created until the nearest existing ancestor and every non-root ancestor above
 *  it are proved link-free: lstat is a non-link directory and realpath.native resolves it to a child of its parent's canonical location (no junction
 *  or other reparse point redirects it). Each missing level is then created one at a time ('before-mkdir' hook): the chain and the dev/ino of the
 *  level above are re-proved immediately before the mkdir (a race that put a link in the chain refuses before anything is created beneath it), and
 *  after it the new level must be a non-link directory whose realpath is the expected canonical child. The created parent's realpath must equal the
 *  precheck view (T without the leaf); P and its dev/ino are bound to that verified directory before the lock. A level created before a refusal is
 *  never removed (it may sit behind a swapped ancestor) and is named in leftover as 'dir'. Returns {P, idP} | {finding, created}. */
const dropDup = (p) => p.replace(/([^/])\/{2,}/g, '$1/');
function chainBad(d) {
  for (let x = path.resolve(d); ;) {
    const up = path.dirname(x);
    if (up === x) return null; // the volume root itself is not checked
    const st = tryLstat(x);
    if (!st || st.isSymbolicLink() || !st.isDirectory() || cmpKey(path.posix.dirname(real(x))) !== cmpKey(real(up))) return x;
    x = up;
  }
}
function makeParent(s) {
  const created = [], want = dropDup(s.T.slice(0, s.T.length - s.leaf.length - 1));
  const refuse = (code, msg, p) => ({ finding: B(code, msg, { path: fwd(p) }), created });
  try {
    const missing = [];
    let A = path.resolve(s.dirRaw);
    while (!tryLstat(A)) {
      const up = path.dirname(A);
      if (up === A) return refuse('E19.write-failed', 'cannot create the output directory: no existing ancestor', s.dirRaw);
      missing.unshift(path.basename(A)); A = up;
    }
    const bad = chainBad(A);
    if (bad) return refuse('E19.output-link', 'an ancestor of the missing output directory is a link, junction or other reparse point; links are never followed (nothing created)', bad);
    let cur = A, curReal = real(A), curId = idOf(A, true);
    for (const name of missing) {
      const child = path.join(cur, name);
      hook('before-mkdir', { dir: fwd(child) });
      const b2 = chainBad(cur);
      if (b2 || !sameId(idOf(cur, true), curId)) return refuse('E19.parent-changed', 'an ancestor of the output directory was replaced while it was being created (nothing created beneath it)', b2 || cur);
      try { fs.mkdirSync(child); created.push(fwd(child)); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      const st = tryLstat(child);
      if (!st || st.isSymbolicLink() || !st.isDirectory()) return refuse('E19.output-link', 'a missing output directory level appeared as a link or non-directory; links are never followed', child);
      const r = real(child);
      if (cmpKey(path.posix.dirname(r)) !== cmpKey(curReal) || chainBad(cur) || !sameId(idOf(cur, true), curId)) return refuse('E19.parent-changed', 'the output directory did not resolve to its canonical location after it was created', child);
      cur = child; curReal = r; curId = { dev: String(st.dev), ino: String(st.ino) };
    }
    if (cmpKey(curReal) !== cmpKey(want)) return refuse('E19.parent-changed', 'the created output directory resolves to ' + curReal + ', not the checked location ' + want, s.dirRaw);
    const idP = idOf(curReal, false);
    if (!sameId(idP, curId)) return refuse('E19.parent-changed', 'the created output directory changed before it was bound', s.dirRaw);
    return { P: curReal, idP };
  } catch (e) { return refuse('E19.write-failed', 'cannot create the output directory: ' + e.message, s.dirRaw); }
}

/** W0-W4 (no write). opts = {protect: {configDraft, observations, q1}, payloadDir, allowInPlace, baseSha256, inputSha256}.
 *  Returns {ok: true, state} | {ok: false, finding} | {usage}. */
export function precheck(out, opts = {}) {
  const o = checkOutput(out); // W1 (every USAGE refusal precedes the W0 base comparison)
  if (o.error) return { usage: o.error };
  const lk = linkCheck(out); // W2
  if (lk) return { ok: false, finding: lk };
  const dirRaw = path.dirname(out), exists = !!tryLstat(out); // W3
  let P = null, idP = null, Pview;
  if (tryLstat(dirRaw)) { P = real(dirRaw); idP = idOf(P, false); Pview = P; } else Pview = nearestReal(dirRaw);
  const leaf = exists ? path.basename(real(out)) : path.basename(out), T = Pview + '/' + leaf;
  const idT = exists ? idOf(T, true) : null;
  const hits = protectedHit(T, idT, opts.protect, opts.payloadDir); // W4
  if (opts.allowInPlace) {
    if (!exists || hits.join() !== 'configDraft') return { usage: '--allow-in-place needs --out to be the --config-draft file' };
  } else if (hits.length) return { ok: false, finding: B('E19.protected-output', 'output would overwrite a protected input (' + hits.join(', ') + '); in place needs --allow-in-place --base-sha256', { path: T }) };
  // W0: in place, the bytes read by loadInputs must hash to --base-sha256 (still before any computation)
  if (opts.allowInPlace && opts.inputSha256 !== opts.baseSha256) return { ok: false, finding: B('E19.in-place-base', 'the --config-draft bytes do not hash to --base-sha256', { path: T }) };
  return { ok: true, state: { out: fwd(out), dirRaw, P, idP, leaf, T, idT: idT && { dev: idT.dev, ino: idT.ino } } };
}

/** W5-W8. bytes is the engine output; state is the precheck state. Returns {ok: true, path, sha256} | {ok: false, finding}. */
export function writeDraft(out, bytes, opts = {}, state = null) {
  let s = state;
  if (!s) { const pc = precheck(out, opts); if (pc.usage) return { ok: false, finding: B('E19.write-failed', pc.usage) }; if (!pc.ok) return pc; s = pc.state; }
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8'), inPlace = !!opts.allowInPlace;
  // W3 write phase for a new parent: prove the existing ancestors, create the missing levels one at a time, bind P to the verified directory
  if (!s.P) {
    const mp = makeParent(s);
    if (mp.finding) return { ok: false, finding: { ...mp.finding, ...(mp.created.length ? { leftover: mp.created.map((p) => ({ path: p, kind: 'dir' })) } : {}) } };
    s = { ...s, P: mp.P, idP: mp.idP, T: mp.P + '/' + s.leaf };
  }
  const { P, leaf, T } = s, idP = { dev: s.idP.dev, ino: s.idP.ino };
  const parentOK = () => { try { return sameId(idOf(P, false), idP) && cmpKey(real(s.dirRaw)) === cmpKey(P); } catch { return false; } };
  const lockPath = lockPathOf(P, leaf), nonce = crypto.randomBytes(8).toString('hex');
  let idL = null, leftover = [];
  // lock identity as recorded from fstat (and our nonce when withNonce); lstat ENOENT propagates
  const ownLock = (withNonce) => {
    const st = fs.lstatSync(lockPath, { bigint: true });
    return st.isFile() && String(st.dev) === idL.dev && String(st.ino) === idL.ino && (!withNonce || JSON.parse(readT(lockPath, 'utf8')).nonce === nonce);
  };
  const fail = (f) => ({ ok: false, finding: { ...f, ...(leftover.length ? { leftover } : {}) } });
  hook('before-lock', { P, T, lockPath });
  if (!parentOK()) return fail(B('E19.parent-changed', 'the output directory changed before the lock (no lock created)', { path: T })); // W5a
  // W5b: exclusive lock with a bounded wait; a persisting lock (live holder or stale) is never broken
  const t0 = Date.now();
  for (;;) {
    let fd;
    try { fd = fs.openSync(lockPath, 'wx'); }
    catch (e) {
      // EEXIST: a holder; a win32 transient code: the previous holder's lock is still delete-pending. Both wait inside the same bound.
      if (e.code !== 'EEXIST' && !transient(e)) return fail(B('E19.write-failed', 'lock create failed: ' + e.message, { path: lockPath }));
      if (Date.now() - t0 >= LOCK_WAIT_MS) {
        if (e.code !== 'EEXIST') return fail(B('E19.write-failed', 'lock create failed: ' + e.message + ' (persisted for ' + LOCK_WAIT_MS + ' ms)', { path: lockPath }));
        let who = '';
        try { const j = JSON.parse(readT(lockPath, 'utf8')); who = ' (pid ' + j.pid + ' on ' + j.host + ')'; } catch { who = ' (holder unreadable)'; }
        return fail(B('E19.output-locked', 'another writer holds ' + lockPath + who + '; check it and remove the lock only if that writer is gone', { path: lockPath }));
      }
      sleepSync(LOCK_STEP_MS);
      continue;
    }
    // Gate 3 r2 fix 2: a write/fsync/close error never strands our lock. The lock is unlinked only when the parent is verified and
    // lstat(lockPath) dev/ino === idL (fstat, recorded before the close), so a retry is not refused with E19.output-locked.
    // Gate 3 r3 fix 2: the descriptor is owned by this block until closeOwned() proves it released (finally), so a close error never leaves it live.
    // Gate 3 r5 guard A: when the initial fstat fails there is no idL, so the lock is never unlinked (it is named as leftover 'lock') and a
    // failed close is proved released only by fstat EBADF; otherwise the descriptor is named as leftover 'descriptor'.
    let wErr = null, fdLive = false;
    try { const st = fs.fstatSync(fd, { bigint: true }); idL = { dev: String(st.dev), ino: String(st.ino) }; fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, host: os.hostname(), nonce }) + '\n'); fs.fsyncSync(fd); }
    catch (e) { wErr = e; }
    finally { const c = closeOwned(fd, idL); wErr = wErr || c.err; fdLive = c.open; }
    if (wErr) {
      let gone = false;
      if (idL && parentOK()) {
        try { gone = unlinkT(lockPath, () => parentOK() && ownLock(false)); }
        catch (e) { if (e.code === 'ENOENT') gone = true; }
      }
      if (!gone) leftover.push({ path: lockPath, kind: 'lock' });
      if (fdLive) leftover.push({ path: lockPath, kind: 'descriptor' });
      return fail(B('E19.write-failed', 'lock write failed: ' + wErr.message + (gone ? ' (our lock was removed; a retry can proceed)' : ''), { path: lockPath }));
    }
    break;
  }
  const lockOK = () => {
    try { return ownLock(true); } catch { return false; }
  };
  // W6 target checks (also re-run inside verify() before the rename)
  const targetCheck = () => {
    const st = tryLstat(T);
    if (inPlace) {
      if (!st || st.isSymbolicLink() || !st.isFile() || String(st.dev) !== s.idT.dev || String(st.ino) !== s.idT.ino) return B('E19.in-place-base', 'the in-place target was replaced since it was read', { path: T });
      if (sha256Buf(readT(T)) !== opts.baseSha256) return B('E19.in-place-base', 'the in-place target no longer hashes to --base-sha256 (another writer changed it)', { path: T });
      return null;
    }
    if (st) {
      if (st.isSymbolicLink()) return B('E19.output-link', 'output became a link or junction', { path: T });
      if (!st.isFile()) return B('E19.output-not-file', 'output became a non-file', { path: T });
      const hits = protectedHit(T, { dev: String(st.dev), ino: String(st.ino) }, opts.protect, opts.payloadDir);
      if (hits.length) return B('E19.protected-output', 'output became a protected input (' + hits.join(', ') + ')', { path: T });
    }
    return null;
  };
  let result;
  try {
    hook('after-lock', { P, T, lockPath });
    if (!parentOK()) { result = fail(B('E19.parent-changed', 'the output directory changed after the lock was taken', { path: T })); return result; } // W6
    const tc = targetCheck();
    if (tc) { result = fail(tc); return result; }
    // W7: same-directory temp, verify (parent, lock ownership, target) immediately before the rename
    // Gate 3 r4 guard 2: a filesystem error thrown while verifying (e.g. EACCES on the target read after its bounded retries) never escapes
    // as E99.internal: it is E19.write-failed (BLOCK) before any rename, our temp is removed by replaceInDir and the lock released by W8.
    const verify = () => {
      try {
        if (!parentOK()) return B('E19.parent-changed', 'the output directory changed before the rename', { path: T });
        if (!lockOK()) return B('E19.lock-lost', 'the lock ' + lockPath + ' is no longer ours (replaced or removed); nothing renamed', { path: lockPath });
        return targetCheck();
      } catch (e) { return B('E19.write-failed', 'verification before the rename failed: ' + e.message + '; nothing renamed', { path: T }); }
    };
    // anything replaceInDir still throws is also E19.write-failed; cleanTmp() removes our temp only when the parent is verified and the temp is
    // still the file replaceInDir created (identity re-proved before every unlink attempt), otherwise it is named as leftover 'temp'
    let tmpRec = null, r;
    const cleanTmp = () => {
      if (!tmpRec) return [];
      if (!tmpRec.id) { // Gate 3 r5 guard B: created but its identity never recorded: never unlinked, reported unless lstat proves it gone
        try { fs.lstatSync(tmpRec.path); } catch (e) { if (e.code === 'ENOENT') return []; }
        return [{ path: tmpRec.path, kind: 'temp' }];
      }
      try {
        const own = () => { const st = fs.lstatSync(tmpRec.path, { bigint: true }); return parentOK() && st.isFile() && String(st.dev) === tmpRec.id.dev && String(st.ino) === tmpRec.id.ino; };
        if (unlinkT(tmpRec.path, own)) return [];
      } catch (e) { if (e.code === 'ENOENT') return []; }
      return [{ path: tmpRec.path, kind: 'temp' }];
    };
    try { r = replaceInDir(P, leaf, buf, verify, { cleanupOk: parentOK, hook: (pt) => hook(pt, { P, T, lockPath }), onTemp: (t) => { tmpRec = t; } }); }
    catch (e) { leftover = [...leftover, ...cleanTmp()]; result = fail(B('E19.write-failed', 'draft replace failed: ' + e.message, { path: T })); return result; }
    if (!r.ok) { leftover = [...leftover, ...r.leftover]; result = fail(r.finding); return result; }
    result = { ok: true, path: T, sha256: sha256Buf(buf) };
    return result;
  } finally {
    // W8: the only step that may remove the lock (nonce AND dev/ino ours, parent verified); nothing is deleted through a swapped parent
    let gone = false;
    if (parentOK()) {
      try {
        gone = unlinkT(lockPath, () => parentOK() && ownLock(true));
      } catch (e) { if (e.code === 'ENOENT') gone = true; }
      if (!gone) leftover.push({ path: lockPath, kind: 'foreign-lock' });
    } else leftover.push({ path: lockPath, kind: 'lock' });
    if (result && !result.ok && leftover.length) result.finding = { ...result.finding, leftover };
    if (result && result.ok && leftover.length) result.leftover = leftover;
  }
}
