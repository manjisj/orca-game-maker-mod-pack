// Durable journal (SCHEMAS.md 7): <orca-home>/.journals/<mode-id>/<txId>.json, written to an exclusive temp + fsync + rename.
// Reading is fail-closed: a journal that cannot be parsed, is schema-invalid, or whose identity (home, mode, txId, filename, derived
// staging and backup directories) disagrees with where it was found is reported as an error entry, never silently skipped.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { joinP, cmpKey } from './paths.mjs';
import { writeDurable } from './fsx.mjs';
import { check } from './schema-lite.mjs';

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
/** Every write is schema-checked first: a journal that would not validate is a bug, never persisted silently. */
export function writeJournal(p, j) {
  const e = check('journal', j);
  if (e.length) throw new Error('journal schema: ' + e.slice(0, 3).join('; '));
  writeDurable(p, JSON.stringify(j, null, 2) + '\n');
}
export const readJournal = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
/** Read one journal and check it against the location it was found at. Returns {j} or {error}. */
export function loadJournal(home, modeId, name) {
  const p = joinP(journalDir(home, modeId), name);
  let j;
  try { j = readJournal(p); } catch (e) { return { path: p, error: 'unreadable journal: ' + (e.code || e.message) }; }
  const se = check('journal', j);
  if (se.length) return { path: p, error: 'schema-invalid journal: ' + se.slice(0, 2).join('; ') };
  const txId = name.replace(/\.json$/, '');
  const bad = [];
  if (!TXID_RX.test(txId) || j.txId !== txId) bad.push('txId/filename');
  if (j.modeId !== modeId) bad.push('modeId/folder');
  if (cmpKey(j.orcaHome) !== cmpKey(home)) bad.push('orcaHome');
  if (cmpKey(j.stagingDir) !== cmpKey(stagingDirOf(home, modeId, txId))) bad.push('stagingDir');
  if (cmpKey(j.backupDir) !== cmpKey(backupDirOf(home, modeId, txId))) bad.push('backupDir');
  if (bad.length) return { path: p, error: 'journal identity mismatch: ' + bad.join(', ') };
  return { path: p, j };
}
/** All journals (optionally of one mode). Entries carry either j or error; callers must treat error entries as active. */
export function listJournals(home, modeId = null) {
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
      out.push({ modeId: m, ...loadJournal(home, m, n) });
    }
  }
  return out;
}
export const event = (j, ev) => { j.history.push({ at: nowIso(), event: ev.slice(0, 200), pid: process.pid }); };
