// Filesystem primitives (TX-04). Mutations take only the checked path returned by the scope guard; nothing here re-resolves raw input.
// Every call is reported to an optional spy (T-TX-16, T-RL-08).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sha256Buf } from './canonical-json.mjs';
import { PLATFORM, fwd } from './paths.mjs';

let spy = null;
export const setSpy = (fn) => { spy = fn; };
const note = (op, p, extra) => { if (spy) spy(op, p, extra); };
let faultHook = null;
/** Test-only fault injection between the two halves of a two-step primitive (review r2 #2). In-process only: no CLI flag reaches it. */
export const setFaultHook = (fn) => { faultHook = fn; };
const fault = (point, p) => { if (faultHook) faultHook(point, p); };
/** Two names for one regular file (same dev and inode, by lstat): the signature of an interrupted link-then-unlink move. */
export function sameFile(a, b) {
  try { const x = fs.lstatSync(a, { bigint: true }), y = fs.lstatSync(b, { bigint: true }); return x.isFile() && y.isFile() && x.dev === y.dev && x.ino === y.ino; } catch { return false; }
}

export const LINK_KIND = PLATFORM === 'win32' ? 'junction' : 'symlink';
const normTarget = (t) => fwd(String(t).replace(/^\\\\\?\\/, ''));

/** pathState (SCHEMAS.md 2). dirs: 'dir-present' (container) or 'tree' (observed tree digest). */
export function pathState(p, { dirs = 'dir-present' } = {}) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { state: 'absent' }; return { state: 'other', detail: 'lstat ' + e.code }; }
  if (st.isSymbolicLink()) { let t; try { t = fs.readlinkSync(p); } catch (e) { return { state: 'other', detail: 'readlink ' + e.code }; } return { state: 'link', linkKind: LINK_KIND, target: normTarget(t) }; }
  if (st.isFile()) { const b = fs.readFileSync(p); return { state: 'file', sha256: sha256Buf(b), bytes: b.length }; }
  if (st.isDirectory()) return dirs === 'tree' ? { state: 'dir', treeSha256: treeSha256(p) } : { state: 'dir-present' };
  return { state: 'other', detail: 'special file' };
}
/** sha256 over sorted "relpath\0sha256\n" of every regular file (links are not followed). */
export function treeFiles(dir, base = '', out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name), rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) treeFiles(p, rel, out);
    else if (e.isFile()) { const b = fs.readFileSync(p); out.push({ rel, sha: sha256Buf(b), bytes: b.length }); }
  }
  return out;
}
export const sortRel = (files) => files.sort((a, b) => Buffer.compare(Buffer.from(a.rel), Buffer.from(b.rel)));
export const treeSha256 = (dir) => sha256Buf(Buffer.from(sortRel(treeFiles(dir)).map((f) => f.rel + '\0' + f.sha + '\n').join(''), 'utf8'));

export function fsId(p, { link = false } = {}) {
  const st = link ? fs.lstatSync(p, { bigint: true }) : fs.statSync(p, { bigint: true });
  return { dev: String(st.dev), ino: String(st.ino) };
}
export const tryFsId = (p, o) => { try { return fsId(p, o); } catch { return null; } };
export const isEmptyDir = (p) => { try { return fs.readdirSync(p).length === 0; } catch { return false; } };

// ---- no-clobber primitives: they throw EEXIST / ENOTEMPTY and never overwrite ----
export function mkdirOne(p) { note('mkdir', p); fs.mkdirSync(p); }
export function mkdirs(p) { note('mkdirs', p); fs.mkdirSync(p, { recursive: true }); }
export function hardLink(src, dest) { note('link', dest, src); fs.linkSync(src, dest); }
export function makeDirLink(target, dest) { note('symlink', dest, target); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.symlinkSync(target, dest, PLATFORM === 'win32' ? 'junction' : 'dir'); }
export function removeLink(p) {
  note('unlink-link', p);
  const st = fs.lstatSync(p);
  if (!st.isSymbolicLink()) throw Object.assign(new Error('not a link: ' + p), { code: 'ENOTLINK' });
  try { fs.unlinkSync(p); } catch (e) { if (PLATFORM === 'win32' && (e.code === 'EPERM' || e.code === 'EISDIR')) fs.rmdirSync(p); else throw e; }
}
export function unlinkFile(p) { note('unlink', p); fs.unlinkSync(p); }
export function rmdirOne(p) { note('rmdir', p); fs.rmdirSync(p); }
/** rename to a path that must not exist yet (new unique backup or quarantine folder). */
/** Atomic no-clobber move of a regular file: link(2) refuses an existing destination (EEXIST), then the source name is removed.
 *  There is no check-then-rename window, so a competing destination is never replaced. */
/*  Review r2 #2: a death between link(2) and unlink(2) leaves two names for the same file. A retry that meets EEXIST compares file
 *  identity: when the existing destination is the same file as the source (same dev and inode), the earlier move is completed by
 *  removing the source name; a destination with any other identity is a genuinely foreign entry and is preserved (EEXIST rethrown).
 *  parents: false for a restore into an existing owned folder (never creates directories outside the transaction's own roots). */
export function moveNew(src, dest, { parents = true } = {}) {
  note('rename', dest, src);
  const st = fs.lstatSync(src);
  if (!st.isFile()) throw Object.assign(new Error('moveNew moves regular files only: ' + src), { code: 'ENOTFILE' });
  if (parents) fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.linkSync(src, dest); }
  catch (e) { if (e.code !== 'EEXIST' || !sameFile(src, dest)) throw e; note('move-reconciled', dest, src); }
  fault('moveNew:after-link', dest);
  fs.unlinkSync(src);
}
/** Exclusive create then write. Review r2 #2: the exclusive open makes this call the owner of p; an ordinary I/O failure while
 *  writing removes the partially written file (only if it is still the file this call created), so a half-written lock or staged file
 *  never survives a failed write. */
export function writeNew(p, data) {
  note('write', p);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const fd = fs.openSync(p, 'wx'), own = fs.fstatSync(fd, { bigint: true });
  try { fault('writeNew:after-open', p); fs.writeFileSync(fd, data); }
  catch (e) {
    try { fs.closeSync(fd); } catch { /* already closed */ }
    try { const now = fs.lstatSync(p, { bigint: true }); if (now.dev === own.dev && now.ino === own.ino) fs.unlinkSync(p); } catch { /* already gone */ }
    throw e;
  }
  fs.closeSync(fd);
}
/** Durable replace: write tmp, fsync, rename over, fsync the directory where supported (journal commit point). */
export function writeDurable(p, data) {
  note('write-durable', p);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  // exclusive, unpredictable temp name: never truncates or follows a pre-existing file or link
  const tmp = p + '.' + crypto.randomBytes(8).toString('hex') + '.tmp', fd = fs.openSync(tmp, 'wx');
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try { fs.renameSync(tmp, p); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* */ } throw e; }
  try { const d = fs.openSync(path.dirname(p), 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* directory fsync unsupported (win32) */ }
}
/** v3.2 (V32_ENGINE_PLAN 4, W7): same-directory replace for the draft writer. The temp '.<leaf>.<16hex>.tmp' is created exclusively in dir and
 *  its identity recorded from fstat; verify() runs immediately before the rename and aborts it by returning a finding (nothing is renamed over,
 *  written or unlinked at the destination). cleanupOk() decides whether the failed temp may be removed: only when it still holds (parent
 *  verified) and the temp is still the file this call created; otherwise the temp is left and reported. hook(point) is the in-process test hook.
 *  Gate 3 r4: onTemp({path, id}) reports the temp and its identity once created (so a caller can clean it if this call ever throws), and an
 *  error thrown by verify() aborts the rename as E19.write-failed with the temp removed, never as an uncaught error.
 *  Gate 3 r5 guard B: onTemp({path, id: null}) is reported as soon as the exclusive create succeeds (before fstat), so a temp whose initial
 *  fstat fails is never lost: without an identity it is never unlinked and is named as leftover 'temp' (unless lstat proves it gone), and the
 *  temp descriptor is closed through closeOwned(); one it cannot prove released is named as leftover 'descriptor'.
 *  Returns {ok: true} or {ok: false, finding, leftover: [{path, kind}]}. */
const RENAME_TRIES = 40, RENAME_STEP_MS = 10, CLOSE_TRIES = 10;
/** Gate 3 r3 fix 2 (moved here from draft-io in r5 so replaceInDir shares it): close a descriptor this call opened, so that none stays live
 *  after an error. A failed close is retried only while fstat proves the number still refers to our file (dev/ino === id): EBADF on fstat
 *  means the failed close released it, and a number that now refers to another file is never closed. Returns {err, open}: err is the first
 *  close error (null if none), open is true only when the descriptor may still be ours. Gate 3 r4 guard 1: only EBADF from fstat proves the
 *  number released; any other fstat error (EIO, ...) proves nothing, so the descriptor is treated as still live (open: true, reported as
 *  'descriptor') and is never closed again. Gate 3 r5 guard A: with no recorded identity (id null: the initial fstat failed) a successful
 *  probe proves nothing either, so only EBADF reports it released; anything else is open: true and the number is never closed again. */
export function closeOwned(fd, id) {
  let err = null;
  for (let i = 0; i < CLOSE_TRIES; i++) {
    try { fs.closeSync(fd); return { err, open: false }; }
    catch (e) {
      err = err || e;
      if (e.code === 'EBADF' && id) return { err, open: false }; // r6: with no identity an EBADF close still goes through the fstat probe
      let st;
      try { st = fs.fstatSync(fd, { bigint: true }); } catch (e2) { return { err, open: !(e2 && e2.code === 'EBADF') }; }
      if (!id) return { err, open: true };
      if (String(st.dev) !== id.dev || String(st.ino) !== id.ino) return { err, open: false };
    }
  }
  return { err, open: true };
}
export function replaceInDir(dir, leaf, data, verify0, { cleanupOk = () => true, hook = () => {}, onTemp = () => {} } = {}) {
  note('replace-in-dir', dir + '/' + leaf);
  const tmp = dir + '/.' + leaf + '.' + crypto.randomBytes(8).toString('hex') + '.tmp', dest = dir + '/' + leaf;
  let idTmp = null, created = false, fdLive = false;
  const verify = () => {
    try { return verify0(); }
    catch (e) { return { code: 'E19.write-failed', class: 'BLOCK', message: 'verification before the rename failed: ' + String(e.message).slice(0, 300) + '; nothing renamed', path: dest }; }
  };
  const dropTmp = () => {
    if (!created) return [];
    if (!idTmp) { // no recorded identity: never unlinked; reported unless lstat proves it gone
      try { fs.lstatSync(tmp); } catch (e) { if (e.code === 'ENOENT') return []; }
      return [{ path: tmp, kind: 'temp' }];
    }
    if (!cleanupOk()) return [{ path: tmp, kind: 'temp' }]; // parent not proven: never touch anything through this path
    try {
      const st = fs.lstatSync(tmp, { bigint: true });
      if (cleanupOk() && st.isFile() && String(st.dev) === idTmp.dev && String(st.ino) === idTmp.ino) { fs.unlinkSync(tmp); return []; }
    } catch (e) { if (e.code === 'ENOENT') return []; }
    return [{ path: tmp, kind: 'temp' }];
  };
  try {
    const fd = fs.openSync(tmp, 'wx');
    created = true;
    let wErr = null;
    try {
      onTemp({ path: tmp, id: null });
      const st = fs.fstatSync(fd, { bigint: true }); idTmp = { dev: String(st.dev), ino: String(st.ino) }; onTemp({ path: tmp, id: idTmp });
      fs.writeFileSync(fd, data); fault('replaceInDir:after-write', tmp); fs.fsyncSync(fd);
    } catch (e) { wErr = e; }
    finally { const c = closeOwned(fd, idTmp); wErr = wErr || c.err; fdLive = c.open; }
    if (wErr) throw wErr;
  } catch (e) {
    const leftover = dropTmp();
    if (fdLive) leftover.push({ path: tmp, kind: 'descriptor' });
    return { ok: false, finding: { code: 'E19.write-failed', class: 'BLOCK', message: 'draft temp write failed: ' + String(e.message).slice(0, 300), path: dest }, leftover };
  }
  hook('before-rename');
  const bad = verify();
  if (bad) return { ok: false, finding: bad, leftover: dropTmp() };
  // Gate 3 r3: on win32 a rename over a destination that another process holds open (a concurrent writer's input read, an indexer or an
  // antivirus scan of the new temp) fails with EPERM, EACCES or EBUSY for a few milliseconds. Those codes are retried up to RENAME_TRIES times,
  // RENAME_STEP_MS apart, and verify() is re-run immediately before every retry, so a retry never renames over a changed target or without
  // the lock; any other code, or a transient code that persists past the bound, is E19.write-failed as before.
  for (let i = 1; ; i++) {
    try { fault('replaceInDir:before-rename', tmp); fs.renameSync(tmp, dest); break; }
    catch (e) {
      const transient = PLATFORM === 'win32' && (e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'EBUSY');
      if (!transient || i >= RENAME_TRIES) return { ok: false, finding: { code: 'E19.write-failed', class: 'BLOCK', message: 'draft rename failed: ' + String(e.message).slice(0, 300) + (transient ? ' (persisted for ' + i + ' attempts)' : ''), path: dest }, leftover: dropTmp() };
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_STEP_MS);
      const again = verify();
      if (again) return { ok: false, finding: again, leftover: dropTmp() };
    }
  }
  try { const d = fs.openSync(dir, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* directory fsync unsupported (win32) */ }
  return { ok: true };
}
/** Remove a tree without ever following a link or junction: links are unlinked first, then files and directories. */
export function removeTreeNoFollow(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return; }
  if (st.isSymbolicLink()) { removeLink(p); return; }
  if (!st.isDirectory()) { unlinkFile(p); return; }
  for (const n of fs.readdirSync(p)) removeTreeNoFollow(path.join(p, n));
  rmdirOne(p);
}
