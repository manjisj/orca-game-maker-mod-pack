// Durable journal (SCHEMAS.md 7): <orca-home>/.journals/<mode-id>/<txId>.json, written to an exclusive temp + fsync + rename.
// Reading is fail-closed: a journal that cannot be parsed, is schema-invalid, or whose identity (home, mode, txId, filename, derived
// staging and backup directories) disagrees with where it was found is reported as an error entry, never silently skipped.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { joinP, cmpKey } from './paths.mjs';
import { writeDurable } from './fsx.mjs';
import { check, validate, loadSchemas } from './schema-lite.mjs';

export const TERMINAL_STATES = new Set(['committed', 'aborted-stale', 'rolled-back']);
export const TXID_RX = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;
export const MODEID_RX = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/;
export const nowIso = () => new Date().toISOString();
export function newTxId(d = new Date()) {
  const s = d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return s + '-' + crypto.randomBytes(4).toString('hex');
}
export const journalDir = (home, modeId) => joinP(joinP(home, '.journals'), modeId);
export const journalPath = (home, modeId, txId) => joinP(journalDir(home, modeId), txId + '.json');
export const stagingDirOf = (home, modeId, txId) => joinP(joinP(joinP(home, '.staging'), modeId), txId);
export const backupDirOf = (home, modeId, txId) => joinP(joinP(joinP(home, '.backups'), modeId), txId);
// v3.7.8 R1: the verdict of check('journal', j) without checking an unchanged mutation again. The schema judges each mutation on its own, so one
// that equals a copy that already passed passes again. Everything outside the mutation list is checked every time. A schema that judges the list
// as a whole (any keyword not named here) switches the shortcut off, and every other doubt ends in the full check, which also words the errors.
const ROOT_KEYS = new Set(['$schema', '$id', 'title', 'description', '$comment', '$defs', 'type', 'additionalProperties', 'required', 'properties']);
const LIST_KEYS = new Set(['title', 'description', '$comment', 'type', 'items']);
const only = (s, keys) => Object.keys(s).every((k) => keys.has(k));
const passed = []; // private copies of mutations that passed, by position; each one passed by itself, whichever journal it came from
/** Same plain data: same types, own keys in the same order, and values. Stricter than equal JSON text, which hides an undefined value. */
function sameData(a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b);
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length || Array.isArray(a) !== Array.isArray(b)) return false;
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i] || !sameData(a[ka[i]], b[ka[i]])) return false;
  return true;
}
function quickPass(j) {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return false; // the spread below would turn an array or a function into a plain object
  const S = loadSchemas().journal, L = S.properties.mutations, list = j.mutations;
  if (!only(S, ROOT_KEYS) || !only(L, LIST_KEYS) || !Object.hasOwn(j, 'mutations') || !Array.isArray(list)) return false;
  if (!L.items || typeof L.items !== 'object' || Array.isArray(L.items)) return false; // items: false would vanish in the spread
  if (validate(S, { ...j, mutations: [] }).length) return false;
  const one = { ...L.items, $defs: S.$defs };
  for (let i = 0; i < list.length; i++) {
    if (i < passed.length && sameData(list[i], passed[i])) continue;
    if (validate(one, list[i]).length) return false;
    passed[i] = structuredClone(list[i]);
  }
  passed.length = list.length;
  return true;
}
function journalErrors(j) {
  try { if (quickPass(j)) return []; } catch { /* the full check decides */ }
  return check('journal', j);
}
/** Every write is schema-checked first: a journal that would not validate is a bug, never persisted silently. */
export function writeJournal(p, j) {
  const e = journalErrors(j);
  if (e.length) throw new Error('journal schema: ' + e.slice(0, 3).join('; '));
  const buf = Buffer.from(JSON.stringify(j, null, 2) + '\n');
  writeDurable(p, buf);
  disk.set(j, buf);
}
// v3.7.8 R2: the bytes this process last read from or wrote to the file of a journal object.
const disk = new WeakMap();
/** v3.7.8 R2: the own journal of a transaction whose lock is held, for rollback. check() proves that the file at p is still byte for byte what this
 *  process last read or wrote there. The handle of the last save stays open, so the bytes are read without opening (and scanning) the file again;
 *  lstat proves that p still names that file. File times are never trusted. Any difference throws EJOURNALCHANGED and keeps a copy of the last good
 *  record next to p. save() is writeJournal with the file calls of fsx.writeDurable in the same order, and check() right before the rename. */
export function ownJournal(p, j) {
  let fd = null, got = Buffer.alloc(0);
  try { fd = fs.openSync(p, 'r'); } catch { /* check() tries again and reports it */ }
  const close = () => { const f = fd; fd = null; if (f !== null) try { fs.closeSync(f); } catch { /* already closed */ } };
  const check = () => {
    const want = disk.get(j);
    let why = null;
    try {
      if (fd === null) fd = fs.openSync(p, 'r');
      const at = fs.lstatSync(p, { bigint: true }), is = fs.fstatSync(fd, { bigint: true });
      if (at.dev !== is.dev || at.ino !== is.ino) why = 'replaced';
      else {
        if (got.length <= want.length) got = Buffer.allocUnsafe(want.length + 65536);
        let n = 0, k;
        do { k = fs.readSync(fd, got, n, got.length - n, n); n += k; } while (k && n <= want.length);
        if (n !== want.length || got.compare(want, 0, n, 0, n)) why = 'changed';
      }
    } catch (e) { why = 'not readable, ' + (e.code || e.message); }
    if (!why) return;
    let copy = p + '.last-good.tmp';
    try { writeDurable(copy, want); } catch { copy = null; }
    throw Object.assign(new Error('another program touched the journal of this transaction (' + why + '); nothing more was undone. '
      + (copy ? 'Put the copy *.json.last-good.tmp back under the journal name, then run rollback again / 옆에 있는 *.json.last-good.tmp 사본을 원래 기록 파일 이름으로 되돌린 뒤 rollback을 다시 실행하세요.' : 'No copy could be kept / 사본을 남기지 못했습니다.')), { code: 'EJOURNALCHANGED', path: p, copy });
  };
  const save = () => {
    const e = journalErrors(j);
    if (e.length) throw new Error('journal schema: ' + e.slice(0, 3).join('; '));
    const buf = Buffer.from(JSON.stringify(j, null, 2) + '\n'), dir = path.dirname(p);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = p + '.' + crypto.randomBytes(8).toString('hex') + '.tmp', next = fs.openSync(tmp, 'wx+');
    try { fs.writeFileSync(next, buf); fs.fsyncSync(next); } catch (x) { fs.closeSync(next); throw x; }
    // win32 refuses to rename over a file that is open, so the old handle is closed between the check and the rename
    try { check(); close(); fs.renameSync(tmp, p); } catch (x) { fs.closeSync(next); try { fs.unlinkSync(tmp); } catch { /* */ } throw x; }
    fd = next; disk.set(j, buf);
    try { const d = fs.openSync(dir, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* directory fsync unsupported (win32) */ }
  };
  return { check, save, close };
}
export const readJournal = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
// v3.7.8 R1: the exact bytes that last passed the schema check at each path. Only the schema check is skipped, and only when every byte is the same;
// the file is read and parsed each time (callers change what they get), and its identity is checked each time. Past the limit nothing more is kept.
const seen = new Map(), SEEN_MAX = 32 * 1024 * 1024;
let seenBytes = 0;
function remember(p, buf) {
  const had = seen.has(p) ? seen.get(p).length : 0;
  if (seenBytes - had + buf.length > SEEN_MAX) return;
  seenBytes += buf.length - had;
  seen.set(p, buf);
}
/** Read one journal and check it against the location it was found at. Returns {j} or {error}. */
export function loadJournal(home, modeId, name) {
  const p = joinP(journalDir(home, modeId), name);
  let buf, j;
  try { buf = fs.readFileSync(p); j = JSON.parse(buf.toString('utf8')); } catch (e) { return { path: p, error: 'unreadable journal: ' + (e.code || e.message) }; }
  if (!seen.has(p) || !buf.equals(seen.get(p))) {
    const se = journalErrors(j);
    if (se.length) return { path: p, error: 'schema-invalid journal: ' + se.slice(0, 2).join('; ') };
    remember(p, buf);
  }
  const txId = name.replace(/\.json$/, '');
  const bad = [];
  if (!TXID_RX.test(txId) || j.txId !== txId) bad.push('txId/filename');
  if (j.modeId !== modeId) bad.push('modeId/folder');
  if (cmpKey(j.orcaHome) !== cmpKey(home)) bad.push('orcaHome');
  if (cmpKey(j.stagingDir) !== cmpKey(stagingDirOf(home, modeId, txId))) bad.push('stagingDir');
  if (cmpKey(j.backupDir) !== cmpKey(backupDirOf(home, modeId, txId))) bad.push('backupDir');
  if (bad.length) return { path: p, error: 'journal identity mismatch: ' + bad.join(', ') };
  disk.set(j, buf);
  return { path: p, j };
}
/** All journals (optionally of one mode), read from disk now. Entries carry either j or error; callers must treat error entries as active.
 *  own: the one path left out, for a caller that proves that file itself with ownJournal. */
export function listJournals(home, modeId = null, own = null) {
  const root = joinP(home, '.journals'), out = [];
  let modes = [];
  if (modeId) modes = [modeId];
  else {
    try { modes = fs.readdirSync(root); } catch (e) { if (e.code === 'ENOENT') return out; return [{ path: root, error: 'journal root unreadable: ' + e.code }]; }
  }
  for (const m of modes) {
    let names = [];
    try { names = fs.readdirSync(joinP(root, m)).filter((n) => !n.endsWith('.tmp')).sort(); }
    catch (e) { if (e.code !== 'ENOENT') out.push({ path: joinP(root, m), error: 'journal folder unreadable: ' + e.code }); continue; }
    if (!MODEID_RX.test(m)) { out.push({ path: joinP(root, m), error: 'unexpected journal folder' }); continue; }
    for (const n of names) {
      if (!n.endsWith('.json')) { out.push({ path: joinP(joinP(root, m), n), error: 'unexpected file in journal folder' }); continue; }
      if (own !== null && joinP(joinP(root, m), n) === own) continue;
      out.push({ modeId: m, ...loadJournal(home, m, n) });
    }
  }
  return out;
}
export const event = (j, ev) => { j.history.push({ at: nowIso(), event: ev.slice(0, 200), pid: process.pid }); };
