// Installer transaction and rollback (CONTRACTS.md TX-01..TX-11). Outcomes follow the single TX-11 table.
// Fault injection (opts.faultAt/opts.crash/opts.hooks) is in-process only and never reachable from the CLI.
// Every path the transaction touches is derived from (home, mode id, txId) or from a guarded plan/journal destination; journal-supplied
// directories and relative fields are validated and re-derived, never trusted. Locks are released on every non-crash exit (finally).
import fs from 'node:fs';
import { eq, hashCanonical, sha256Buf, byUtf8 } from './canonical-json.mjs';
import { check } from './schema-lite.mjs';
import { checkWrite, joinP, parentOf, isAbs, within, cmpKey, physical } from './paths.mjs';
import * as fsx from './fsx.mjs';
import { pathState, fsId, tryFsId, isEmptyDir, sameFile } from './fsx.mjs';
import { acquire, release, listLocks, isStale, lockPath, clearStale } from './lock.mjs';
import { journalPath, journalDir, writeJournal, ownJournal, listJournals, loadJournal, newTxId, nowIso, event, TERMINAL_STATES, TXID_RX, MODEID_RX, stagingDirOf, backupDirOf } from './journal.mjs';
import { verifyPlanEnvelope, rebuild, loadPayload, manifest } from './plan.mjs';
import { revertDecision, sharedLinkDecision, TERMINAL } from './rules.mjs';
import { budgetFindings, RENDERED_SKILLS } from './bytes.mjs';

const R = (status, exitCode, findings = [], data = {}) => ({ status, exitCode, findings, data });
const ERR = (code, message, path) => ({ code, class: 'ERROR', message: String(message).slice(0, 400), ...(path ? { path } : {}) });
const kindOf = (op) => (op.op === 'link' || op.op === 'unlink' ? 'link-entry' : 'file');
/** A relative field (stagingRel, backupRel) must be plain '/'-separated segments with no '.', '..', drive or backslash. */
export const safeRel = (rel) => typeof rel === 'string' && rel.length > 0 && !rel.includes('\\') && !/^[A-Za-z]:/.test(rel) && !rel.startsWith('/') && rel.split('/').every((s) => s && s !== '.' && s !== '..');

/** TX-01 step 0: every path of the plan or journal through the guard. Returns {home, dirs, checked} or {bad}.
 *  checked: seq -> {dest, staged?, quarantine?, backup?}, each the exact path the fs call consumes. */
function guardAll(home, modeId, txId, muts) {
  const bad = [], checked = new Map();
  if (typeof modeId !== 'string' || !MODEID_RX.test(modeId)) return { bad: [ERR('E00.usage', 'invalid mode id: ' + modeId)] };
  if (!TXID_RX.test(txId)) return { bad: [ERR('E00.usage', 'invalid txId: ' + txId)] };
  const g = (p, kind, under) => {
    const r = checkWrite(p, kind);
    if (r.codes.length) { for (const c of r.codes) bad.push(ERR(c.split(':')[0], c, p)); return null; }
    if (under && !within(r.path, under)) { bad.push(ERR('E07.candidate-scope', 'path escapes its derived directory: ' + r.path, p)); return null; }
    return r.path;
  };
  const H = g(home, 'dir');
  if (!H) return { bad };
  // review r2 #1: every transaction-owned path (metadata roots, staging, backup, journal and lock folders and every staged, quarantine
  // and backup file) must physically be exactly the path derived lexically beneath the current home: no link or junction anywhere in
  // it. A redirected root that still lands inside qa/tmp (an in-sandbox alias of a sibling world) is refused, never cleaned or written.
  const x = (p, kind, under) => { const r = g(p, kind, under); if (r && cmpKey(r) !== cmpKey(p)) { bad.push(ERR('E07.redirected', 'transaction path is redirected through a link: ' + p + ' -> ' + r, p)); return null; } return r; };
  const meta = metaRootsBad(H, modeId);
  if (meta.length) return { bad: meta };
  const dirs = { staging: x(stagingDirOf(H, modeId, txId), 'dir'), backup: x(backupDirOf(H, modeId, txId), 'dir'), journal: x(journalDir(H, modeId), 'dir'), locks: x(joinP(H, '.locks'), 'dir') };
  if (Object.values(dirs).some((d) => !d)) return { bad };
  for (const m of muts) {
    const c = { dest: g(m.dest, kindOf(m)) };
    if (m.op === 'publish') {
      if (!safeRel(m.stagingRel)) { bad.push(ERR('E07.dot-segment', 'unsafe stagingRel: ' + m.stagingRel)); continue; }
      c.staged = x(joinP(dirs.staging, m.stagingRel), 'file', dirs.staging);
      c.quarantine = x(joinP(joinP(dirs.staging, 'reverted'), m.stagingRel), 'file', dirs.staging);
    }
    if (m.op === 'backup-move') {
      if (!safeRel(m.backupRel)) { bad.push(ERR('E07.dot-segment', 'unsafe backupRel: ' + m.backupRel)); continue; }
      c.backup = x(joinP(dirs.backup, m.backupRel), 'file', dirs.backup);
    }
    checked.set(m.seq, c);
  }
  return bad.length ? { bad } : { home: H, dirs, checked };
}
/** Review r2 #1: the metadata roots (.locks, .journals/<mode>, .staging, .backups) of a checked home are either absent or real folders
 *  at exactly their derived path. Checked before any lock or journal is listed, taken or cleared. */
function metaRootsBad(H, modeId) {
  const bad = [];
  for (const p of [joinP(H, '.locks'), joinP(H, '.journals'), journalDir(H, modeId), joinP(H, '.staging'), joinP(H, '.backups')]) {
    const r = checkWrite(p, 'dir');
    if (r.codes.length) { for (const c of r.codes) bad.push(ERR(c.split(':')[0], c, p)); continue; }
    if (cmpKey(r.path) !== cmpKey(p)) bad.push(ERR('E07.redirected', 'metadata root is redirected through a link: ' + p + ' -> ' + r.path, p));
    else { const s = pathState(p); if (s.state !== 'absent' && s.state !== 'dir-present') bad.push(ERR('E07.redirected', 'metadata root is not a folder (' + s.state + '): ' + p, p)); }
  }
  return bad;
}
/** Active transactions that block this one. Unreadable or invalid journals anywhere fail closed. */
function blockingJournals(home, modeId, keys) {
  const set = new Set(keys), all = listJournals(home);
  const errs = all.filter((x) => x.error), nt = all.filter((x) => x.j && !TERMINAL_STATES.has(x.j.state) && (x.j.modeId === modeId || x.j.lockKeys.some((k) => k.startsWith('path:') && set.has(k))));
  return { errs, nt };
}
function lockedResult(home, acq) {
  const holders = acq.holders.map((h) => {
    const l = h.lock, ok = l && typeof l.modeId === 'string' && MODEID_RX.test(l.modeId) && TXID_RX.test(String(l.txId));
    return { key: h.key, lockId: l && l.lockId, txId: l && l.txId, pid: l && l.pid, host: l && l.host, journal: !!(ok && fs.existsSync(journalPath(home, l.modeId, l.txId))) };
  });
  if (acq.decision === 'RECOVERY_REQUIRED') return R('RECOVERY_REQUIRED', 6, [ERR('E20.stale-lock', 'every holder is dead on this host; run rollback --break-stale-lock <lockId>')], { holders });
  return R('LOCKED', 4, [ERR('E20.locked', 'a lock key is held by a live, remote or unprovable holder')], { holders });
}
// fix round 1: the finding names the remedy (restore the valid original at that path or make it readable, then run again; the file stays where it is)
export const JOURNAL_REMEDY = 'restore its valid original at this path or make it readable, then run the command again; keep the file in place / 이 기록 파일을 원래 내용으로 되돌리거나 읽을 수 있게 고친 뒤 다시 실행하세요. 파일은 그 자리에 두세요.';
const unreadableResult = (errs) => R('RECOVERY_REQUIRED', 6, errs.map((x) => ERR('E22.journal-unreadable', 'journal unreadable or invalid (' + String(x.error).slice(0, 120) + '): ' + JOURNAL_REMEDY, x.path)), { journals: errs.map((x) => x.path) });

/** install --plan P --approve T */
export function install(plan, token, opts = {}) {
  if (!plan || typeof plan !== 'object' || !plan.preimage || typeof plan.preimage !== 'object') return R('USAGE', 64, [ERR('E00.usage', '--plan is not a plan.json')]);
  const pre = plan.preimage;
  if (typeof pre.orcaHome !== 'string' || !Array.isArray(pre.operations)) return R('USAGE', 64, [ERR('E00.usage', 'plan has no orcaHome or operations')]);
  const txId = newTxId();
  // step 0: usage and candidate scope over every path, before any lock
  const gd = guardAll(pre.orcaHome, pre.modeId, txId, pre.operations);
  if (gd.bad) return R('USAGE', 64, gd.bad);
  // step 1: envelope, pure
  const schemaErr = check('plan', plan);
  const env = verifyPlanEnvelope(plan, token);
  if (schemaErr.length || env.length) return R('BLOCK', 2, [...env.map((c) => ({ code: c, class: 'BLOCK', message: 'plan envelope check failed: ' + c })), ...(schemaErr.length ? [{ code: 'B5.schema', class: 'BLOCK', message: 'plan schema: ' + schemaErr.slice(0, 3).join('; ') }] : [])]);
  // step 2: lock
  const keys = [...pre.claims, ...pre.destinations];
  let acq;
  try { acq = acquire(gd.home, keys, { modeId: pre.modeId, txId, planHash: plan.planHash }, { pid: opts.lockPid || process.pid }); }
  catch (e) { return R('ERROR', 70, [ERR('E42.io-error', 'lock acquisition failed (no partial lock kept, acquired keys released): ' + e.message)], { txId, mutated: false }); }
  if (!acq.ok) return lockedResult(gd.home, acq);
  const ctx = { crashed: false };
  try { return installLocked(plan, gd, txId, keys, opts, ctx); }
  catch (e) { return R('ERROR', 70, [ERR('E42.io-error', 'unexpected I/O failure: ' + e.message)], { txId }); }
  finally { if (!ctx.crashed) release(acq.held); }
}
function installLocked(plan, gd, txId, keys, opts, ctx) {
  const pre = plan.preimage, { home, dirs, checked } = gd, hooks = opts.hooks || {};
  const crash = (extra = {}) => { ctx.crashed = true; return { crashed: true, txId, ...extra }; };
  const fault = (seq, substep) => { const f = opts.faultAt; if (!f || f.seq !== seq || f.substep !== substep) return false; if (opts.crash) return true; throw new Error('injected fault at ' + seq + ' ' + substep); };
  if (fault(0, 'after-lock')) return crash();
  // step 3: recovery under lock (fail closed on unreadable journals)
  const bj = blockingJournals(home, pre.modeId, keys);
  if (bj.errs.length) return unreadableResult(bj.errs);
  if (bj.nt.length) return R('RECOVERY_REQUIRED', 6, [ERR('E21.non-terminal-journal', 'a non-terminal journal exists; run rollback first')], { journals: bj.nt.map((x) => x.path) });
  // step 4: recheck under lock
  let rb;
  try {
    for (const i of pre.inputs) { const got = i.role === 'payload' ? loadPayload(i.path).treeSha : sha256Buf(fs.readFileSync(i.path)); if (got !== i.sha256) return R('STALE', 5, [ERR('E30.stale-input', 'input changed since planning: ' + i.role, i.path)]); }
    rb = rebuild(pre);
  } catch (e) { return R('STALE', 5, [ERR('E30.stale-input', 'input unreadable: ' + e.message)]); }
  if (rb.usage || rb.stale || rb.packError || !rb.preimage) return R('STALE', 5, [ERR('E30.stale-base', 'rebuild failed: ' + (rb.usage || rb.stale || (rb.packError && rb.packError.message) || 'no preimage'))]);
  if (hashCanonical(rb.preimage) !== plan.planHash) return R('STALE', 5, [ERR('E30.stale-base', 'the rebuilt preimage differs from the approved one')]);
  // step 5: journal locked, stage, staged-hash check (pre-mutation: any I/O error aborts cleanly, nothing mutated)
  const jp = journalPath(home, pre.modeId, txId);
  const j = { schemaVersion: 2, txId, planHash: plan.planHash, modeId: pre.modeId, orcaHome: home, state: 'locked', lockKeys: [...new Set(keys)].sort(byUtf8), backupDir: dirs.backup, stagingDir: dirs.staging,
    linkDeps: rb.linkDeps || [], mutations: [], history: [] };
  let journalWritten = false;
  const abortPre = (findings, exitCode, status, note) => {
    try { fsx.removeTreeNoFollow(dirs.staging); } catch { /* reported below if the journal cannot close */ }
    if (journalWritten) {
      try { j.state = 'aborted-stale'; event(j, note); writeJournal(jp, j); }
      catch (e) { return R('RECOVERY_REQUIRED', 6, [...findings, ERR('E43.journal-not-closed', 'the pre-mutation journal could not be closed: ' + e.message, jp)], { txId, journal: jp }); }
    }
    return R(status, exitCode, findings, { txId, journal: journalWritten ? jp : null, mutated: false });
  };
  const staged = (op) => checked.get(op.seq).staged;
  try {
    event(j, 'locked'); writeJournal(jp, j); journalWritten = true;
    for (const op of pre.operations.filter((o) => o.op === 'publish')) {
      let buf = rb.rendered.get(op.stagingRel.slice(op.stagingRel.indexOf('/') + 1));
      if (opts.stageTransform) buf = opts.stageTransform(op.stagingRel, buf);
      if (hooks.beforeStage) hooks.beforeStage(op);
      fsx.writeNew(staged(op), buf);
    }
    for (const op of pre.operations.filter((o) => o.op === 'publish')) {
      if (!eq(pathState(staged(op)), op.expected)) return abortPre([ERR('E31.staged-hash', 'staged bytes differ from the approved hash: ' + op.stagingRel, op.dest)], 5, 'STALE', 'staged hash mismatch: ' + op.stagingRel);
    }
    j.state = 'staged'; event(j, 'staged'); writeJournal(jp, j);
    j.state = 'mutating'; writeJournal(jp, j);
  } catch (e) {
    return abortPre([ERR('E42.io-error', 'I/O failure before any mutation: ' + e.message)], 70, 'ERROR', 'io error before mutation: ' + e.message);
  }
  // step 6: mutate
  let failure = null;
  for (const op of pre.operations) {
    const c = checked.get(op.seq), dest = c.dest;
    try {
      if (fault(op.seq, 'before-intent')) return crash({ journal: jp });
      const cur = pathState(dest);
      if (!eq(cur, op.prior)) { failure = 'precheck ' + op.seq + ' ' + op.op + ': found ' + cur.state; break; }
      const m = { ...op, status: 'intent', at: nowIso() };
      if (op.op === 'publish') m.stagedId = fsId(c.staged);
      j.mutations.push(m); writeJournal(jp, j);
      if (fault(op.seq, 'after-intent')) return crash({ journal: jp });
      if (hooks.beforeAction) hooks.beforeAction(op, dest, c);
      try {
        if (op.op === 'ensure-dir') fsx.mkdirOne(dest);
        else if (op.op === 'publish') fsx.hardLink(c.staged, dest);
        else if (op.op === 'link') fsx.makeDirLink(op.expected.target, dest);
        else if (op.op === 'unlink') {
          // review r3 #6: remove only the link the plan approved: its own (dev, inode) must still equal op.expectedId; an equal-target
          // link that replaced it (for example after the rebuild under lock) is preserved
          const id = tryFsId(dest, { link: true });
          if (!op.expectedId || !id || id.dev !== op.expectedId.dev || id.ino !== op.expectedId.ino) throw Object.assign(new Error('link identity differs from the approved expectedId'), { code: 'EREPLACED' });
          fsx.removeLink(dest);
        }
        else if (op.op === 'remove-empty-dir') fsx.rmdirOne(dest);
        else if (op.op === 'backup-move') fsx.moveNew(dest, c.backup);
      } catch (e) {
        if (e.code === 'EREPLACED') { m.status = 'not-applied'; m.at = nowIso(); m.observed = pathState(dest); m.note = 'replaced link: on-disk identity differs from expectedId; preserved, nothing removed'; writeJournal(jp, j); (ctx.replaced = ctx.replaced || []).push({ seq: op.seq, op: op.op, path: dest, observed: m.observed }); failure = 'replaced link at ' + op.seq; break; }
        if (e.code === 'EEXIST' || e.code === 'ENOTEMPTY') { m.status = 'not-applied'; m.at = nowIso(); m.observed = pathState(dest); m.note = (e.code + ': refused by the no-clobber primitive; nothing created').slice(0, 200); writeJournal(jp, j); failure = e.code + ' at ' + op.seq; break; }
        throw e;
      }
      if (fault(op.seq, 'after-action')) return crash({ journal: jp });
      m.status = 'done'; m.at = nowIso();
      if (op.op === 'ensure-dir') m.createdId = fsId(dest);
      if (op.op === 'link') m.createdId = fsId(dest, { link: true });
      if (op.op === 'backup-move') { m.observed = pathState(c.backup); if (!eq(m.observed, op.prior)) { writeJournal(jp, j); failure = 'backup fingerprint mismatch at ' + op.seq; break; } }
      writeJournal(jp, j);
      if (op.op === 'publish') fsx.unlinkFile(c.staged);
      if (fault(op.seq, 'after-done')) return crash({ journal: jp });
    } catch (e) { failure = 'mutation ' + op.seq + ' failed: ' + e.message; break; }
  }
  // step 7: verify
  if (!failure) {
    try { j.state = 'verifying'; writeJournal(jp, j); if (hooks.beforeVerify) hooks.beforeVerify(); failure = verify(pre, rb, checked, home); } catch (e) { failure = 'verify: ' + e.message; }
  }
  // step 8: commit (a failed commit write is a failure: roll back)
  if (!failure) {
    try { j.state = 'committed'; event(j, 'committed'); if (hooks.beforeCommit) hooks.beforeCommit(); writeJournal(jp, j); }
    catch (e) { failure = 'commit: ' + e.message; j.state = 'verifying'; }
  }
  if (failure) return autoRollback(j, jp, home, gd, opts, ctx, failure);
  const info = [];
  try { cleanupStaging(dirs.staging); } catch (e) { info.push({ code: 'I30', class: 'INFO', message: 'staging cleanup after commit failed: ' + e.message, path: dirs.staging }); }
  try { fs.rmdirSync(dirs.backup); } catch { /* holds backups, or absent */ }
  return R('APPLIED', 0, [...pre.findings, ...info], { txId, journal: jp, installId: pre.installId, operations: pre.operations.length });
}
function autoRollback(j, jp, home, gd, opts, ctx, failure) {
  let rr;
  try { rr = revertAll(j, jp, home, gd, opts, failure); }
  catch (e) { return R('RECOVERY_REQUIRED', 6, [ERR('E43.rollback-incomplete', 'automatic rollback could not finish: ' + e.message, jp), ERR('E41.failure', failure)], { txId: j.txId, journal: jp, failure }); }
  if (rr.crashed) { ctx.crashed = true; return { crashed: true }; }
  try { cleanupStaging(gd.dirs.staging); } catch { /* quarantine kept */ }
  const replaced = (ctx.replaced || []).map((x) => ERR('E40.replaced-link', 'a link approved for retirement was replaced by another link (different identity); it was preserved, not removed', x.path));
  if (rr.conflicts.length || replaced.length) return R('CONFLICT', 3, [ERR('E40.rollback-conflict', 'automatic rollback preserved conflicting paths'), ...replaced, ...rr.findings], { txId: j.txId, journal: jp, failure, conflicts: [...(ctx.replaced || []), ...rr.conflicts] });
  return R('ERROR', 70, [ERR('E41.rolled-back', failure), ...rr.findings], { txId: j.txId, journal: jp, failure, statuses: j.mutations.map((m) => m.seq + ':' + m.status) });
}

/** TX-06 verification: every approved owned file of the mode folder (not only the changed ones), every link, the entry stub through
 *  each link, router readability in every active home, and the installed config and PLAYBOOK budgets. Returns a failure or null. */
function verify(pre, rb, checked, home) {
  const last = new Map();
  for (const op of pre.operations) last.set(op.dest, op);
  for (const op of pre.operations) {
    if (last.get(op.dest) !== op) continue;
    const dest = checked.get(op.seq).dest, s = pathState(dest), want = ['publish', 'ensure-dir', 'link'].includes(op.op) ? op.expected : { state: 'absent' };
    if (!eq(s, want)) return 'verify ' + op.seq + ': ' + op.dest + ' is ' + s.state;
    if (op.op === 'link') { try { fs.statSync(dest); } catch (e) { return 'verify ' + op.seq + ': link target unreadable (' + e.code + ')'; } }
  }
  const modeDir = joinP(home, pre.modeId), mf = manifest(pre.modeId);
  if (rb && rb.rendered) for (const rel of mf.files) {
    const b = rb.rendered.get(rel), s = pathState(joinP(modeDir, rel));
    if (!b || !eq(s, { state: 'file', sha256: sha256Buf(b), bytes: b.length })) return 'verify: approved owned file ' + rel + ' does not hold the approved bytes';
  }
  // review r2 #6: entry stubs are read only through the desired, active entry links of this plan (homes whose links include entry);
  // a retired entry link (a removed home, or the old id after a rename) is verified against its expected absence, never read through
  const active = new Set();
  for (const h of (pre.decisions && pre.decisions.homes && pre.decisions.homes.allowlist) || []) {
    if (!h.links.includes('entry')) continue;
    try { active.add(cmpKey(joinP(physical(h.skillsDir), pre.modeId))); } catch (e) { return 'verify: active home ' + h.skillsDir + ' unresolvable (' + e.message + ')'; }
  }
  const unlinked = new Set(pre.operations.filter((o) => o.op === 'unlink').map((o) => cmpKey(o.dest)));
  for (const k of active) if (!pre.base.links.some((l) => cmpKey(l.path) === k)) return 'verify: active entry link ' + k + ' is not in the approved base';
  for (const l of pre.base.links) {
    const k = cmpKey(l.path);
    if (active.has(k)) {
      const stub = fs.readFileSync(joinP(l.path, 'SKILL.md'), 'utf8'), m = /PLAYBOOK: (.+PLAYBOOK\.md)/.exec(stub);
      if (!m || !fs.existsSync(m[1].trim())) return 'verify: entry stub through ' + l.path + ' does not resolve PLAYBOOK.md';
    } else if (unlinked.has(k) && pathState(l.path).state !== 'absent') return 'verify: retired link ' + l.path + ' still exists';
  }
  const homes = ((pre.decisions && pre.decisions.homes && pre.decisions.homes.allowlist) || []).map((h) => h.skillsDir);
  for (const h of homes) { try { fs.readFileSync(joinP(joinP(h, 'router'), 'SKILL.md')); } catch (e) { return 'verify: router/SKILL.md unreadable in active home ' + h + ' (' + e.code + ')'; } }
  const cfg = JSON.parse(fs.readFileSync(joinP(modeDir, 'config.json'), 'utf8'));
  if (check('config', cfg).length) return 'verify: installed config.json is not schema-valid';
  if (budgetFindings('playbook', fs.readFileSync(joinP(modeDir, 'PLAYBOOK.md')), 'PLAYBOOK.md', { installed: true }).some((f) => f.class === 'ERROR')) return 'verify: installed PLAYBOOK.md over budget';
  return null;
}
/** Remove the derived staging dir except quarantined reverted/ items. */
function cleanupStaging(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) if (n !== 'reverted') fsx.removeTreeNoFollow(joinP(dir, n));
  try { fs.rmdirSync(dir); } catch { /* holds reverted/ */ }
}

/** TX-04 revert table over the real filesystem (reverse order, terminal mutations skipped, 'reverting' written first).
 *  Paths come only from the guarded map (gd.checked), never from journal directory fields.
 *  v3.7.8 R2: the own journal is proven unchanged on disk before every action and every save (own.check, own.save); a difference throws out of
 *  here, past the per-step catch, and the caller reports RECOVERY_REQUIRED. All other journals are read from disk before each link removal. */
function revertAll(j, jp, home, gd, opts, failure) {
  const own = ownJournal(jp, j);
  try { return revertSteps(j, jp, home, gd, opts, failure, own); } finally { own.close(); }
}
function revertSteps(j, jp, home, gd, opts, failure, own) {
  if (failure) { j.state = 'failed'; event(j, failure); own.save(); }
  j.state = 'rolling-back'; event(j, 'rolling back'); own.save();
  const conflicts = [], findings = [];
  for (let i = j.mutations.length - 1; i >= 0; i--) {
    const m = j.mutations[i];
    if (TERMINAL.has(m.status)) continue;
    if (m.status !== 'not-applied') { m.status = 'reverting'; m.at = nowIso(); own.save(); if (opts.crashAfterReverting === m.seq) return { crashed: true, conflicts, findings }; }
    if (opts.hooks && opts.hooks.duringRevert) opts.hooks.duringRevert(m);
    const c = gd.checked.get(m.seq), dest = c.dest, cur = pathState(dest), backupP = c.backup || null;
    const rctx = { destId: tryFsId(dest, { link: m.op === 'link' }), empty: isEmptyDir(dest), backup: backupP ? pathState(backupP) : undefined };
    let [d] = revertDecision(m, cur, rctx);
    const set = (s, extra = {}) => { m.status = s; m.at = nowIso(); Object.assign(m, extra); };
    const all = d === 'remove-link' ? listJournals(home, null, jp) : [];
    own.check();
    try {
      if (d === 'remove-link') {
        const others = all.filter((x) => x.j).map((x) => x.j);
        if (all.some((x) => x.error) || sharedLinkDecision(m.lockKey, j.modeId, others)[0] !== 'remove-link') { set('kept-unowned', { note: 'I21 shared link kept: another committed mode depends on it (or a journal is unreadable)' }); findings.push({ code: 'I21.shared-link-kept', class: 'INFO', message: 'link kept for another committed mode', path: dest }); }
        else { fsx.removeLink(dest); set('reverted'); }
      } else if (d === 'quarantine') { try { fsx.moveNew(dest, c.quarantine); set('reverted'); } catch (e) { if (e.code === 'EEXIST') set('conflict', { observed: cur, note: 'quarantine path already holds a file; destination preserved' }); else throw e; } }
      else if (d === 'rmdir') { try { fsx.rmdirOne(dest); set('reverted'); } catch (e) { if (e.code === 'ENOTEMPTY') set('kept-unowned'); else throw e; } }
      else if (d === 'move-back') { try { fsx.moveNew(backupP, dest, { parents: false }); set('reverted'); } catch (e) { if (e.code === 'EEXIST') set('conflict', { observed: pathState(dest) }); else throw e; } }
      else if (d === 'skipped-already-prior' && m.op === 'backup-move' && backupP && sameFile(dest, backupP)) { fsx.unlinkFile(backupP); set(d, { note: 'interrupted backup move completed by identity: the extra backup name of the prior file was removed' }); }
      else if (d === 'recreate-link') { try { fsx.makeDirLink(m.prior.target, dest); set('reverted'); } catch (e) { if (e.code === 'EEXIST') set('conflict', { observed: pathState(dest) }); else throw e; } }
      else if (d === 'mkdir') { fsx.mkdirOne(dest); set('reverted'); }
      else if (d === 'kept-unowned') { set('kept-unowned'); findings.push({ code: 'I20', class: 'INFO', message: 'container kept: not empty or not provably created by this transaction', path: dest }); }
      else if (d === 'conflict') set('conflict', { observed: cur });
      else if (d) set(d);
    } catch (e) { set('conflict', { observed: pathState(dest), note: ('revert failed: ' + e.message).slice(0, 200) }); }
    if (m.status === 'conflict') conflicts.push({ seq: m.seq, op: m.op, path: dest, observed: m.observed });
    own.save();
  }
  j.state = conflicts.length ? 'rollback-conflict' : 'rolled-back';
  event(j, j.state);
  own.save();
  return { conflicts, findings };
}
function selectTarget(entries, tx) {
  if (tx) return { target: entries.find((x) => x.j.txId === tx) || null };
  const nt = entries.filter((x) => !TERMINAL_STATES.has(x.j.state));
  if (nt.length > 1) return { usage: 'several non-terminal journals; name one with --tx' };
  return { target: nt[0] || null };
}
const decisionsOf = (j, gd) => [...j.mutations].reverse().map((m) => {
  const c = gd.checked.get(m.seq);
  return { seq: m.seq, op: m.op, decision: revertDecision(m, pathState(c.dest), { destId: tryFsId(c.dest, { link: m.op === 'link' }), empty: isEmptyDir(c.dest), backup: c.backup ? pathState(c.backup) : undefined })[0] };
});

/** fix round 2 (user decision 2026-12-11): one check before an explicit rollback takes its first action (stale-lock clearance included); --dry-run
 *  runs the same check, so the preview and the rollback agree. Only skills/worker-routing and skills/mode-settings (bytes.mjs RENDERED_SKILLS) inside
 *  the mode folders of this transaction are checked: the journal modeId and the mode ids its own staging and backup entries name (stagingRel,
 *  backupRel, which carry a rename's old mode id), and only when a mutation that still needs work acts on that folder or below it. Link and unlink
 *  entries act in AI skills folders and are never checked here. A link or junction at the mode folder, skills, skills/<n> or SKILL.md is reported and
 *  nothing is changed. A folder turned into a link while a transaction runs is a documented known limit (CONTRACTS v3.7.2), not checked. */
export function linkedModeSkills(home, j) {
  const ids = new Set([j.modeId]);
  for (const m of j.mutations) for (const rel of [m.stagingRel, m.backupRel]) if (typeof rel === 'string' && MODEID_RX.test(rel.split('/')[0])) ids.add(rel.split('/')[0]);
  const out = [];
  for (const id of [...ids].sort(byUtf8)) for (const n of RENDERED_SKILLS) {
    const dir = joinP(joinP(joinP(home, id), 'skills'), n), k = cmpKey(dir);
    const pending = j.mutations.some((m) => !TERMINAL.has(m.status) && m.status !== 'not-applied' && m.op !== 'link' && m.op !== 'unlink' && (cmpKey(m.dest) === k || cmpKey(m.dest).startsWith(k + '/')));
    if (!pending) continue;
    for (const p of [dir, joinP(dir, 'SKILL.md')]) {
      let r = null;
      try { r = physical(p); } catch { /* unresolvable: reported */ }
      if (r === null || cmpKey(r) !== cmpKey(p)) { out.push(ERR('E40.linked-mode-skill', 'mode skill path is reached through a link (' + String(r).slice(0, 120) + '); nothing was rolled back: take the link out of the mode folder (the shared folder stays as it is), then run rollback again', p)); break; }
    }
  }
  return out;
}
/** rollback --orca-home --mode-id [--tx] [--dry-run] [--break-stale-lock id ...] (TX-02, TX-07, TX-11).
 *  --dry-run is strictly observational: no lock is cleared or taken, no journal is written, no staging is removed. */
export function rollback({ orcaHome, modeId, tx = null, dryRun = false, breakStale = [] }, opts = {}) {
  if (!orcaHome || !modeId || !isAbs(orcaHome)) return R('USAGE', 64, [ERR('E00.usage', 'rollback needs an absolute --orca-home and --mode-id')]);
  if (!MODEID_RX.test(modeId)) return R('USAGE', 64, [ERR('E00.usage', 'invalid --mode-id')]);
  if (tx !== null && !TXID_RX.test(tx)) return R('USAGE', 64, [ERR('E00.usage', 'invalid --tx')]);
  const hg = checkWrite(orcaHome, 'dir');
  if (hg.codes.length) return R('USAGE', 64, hg.codes.map((c) => ERR(c.split(':')[0], c, orcaHome)));
  const home = hg.path, meta = metaRootsBad(home, modeId);
  if (meta.length) return R('USAGE', 64, meta);
  const locks = listLocks(home), named = [];
  for (const id of breakStale) {
    const hit = locks.find((x) => x.lock && x.lock.lockId === id);
    if (!hit) return R('USAGE', 64, [ERR('E00.usage', 'no lock with id ' + id)]);
    if (!isStale(hit.lock)) return R('LOCKED', 4, [ERR('E20.locked', 'lock ' + id + ' is held by a live, remote or unprovable holder; not cleared')], { holder: hit.lock });
    // review r2 #1: identity, mode and transaction are validated before anything is removed
    const L = hit.lock;
    if (typeof L.key !== 'string' || cmpKey(lockPath(home, L.key)) !== cmpKey(hit.path)) return R('USAGE', 64, [ERR('E00.usage', 'lock ' + id + ' is not stored under its own key; not cleared', hit.path)]);
    if (L.modeId !== modeId || !TXID_RX.test(String(L.txId))) return R('USAGE', 64, [ERR('E00.usage', 'lock ' + id + ' belongs to mode ' + L.modeId + ' tx ' + L.txId + ', not to ' + modeId + '; run rollback for its own mode; not cleared', hit.path)]);
    named.push(hit);
  }
  const entries = listJournals(home, modeId), errs = entries.filter((x) => x.error);
  if (errs.length) return unreadableResult(errs);
  const ok = entries.filter((x) => x.j), sel = selectTarget(ok, tx);
  if (sel.usage) return R('USAGE', 64, [ERR('E00.usage', sel.usage)]);
  const target = sel.target;
  // review r3 #1: every named lock must belong to the transaction this rollback acts on (the selected journal, else the explicit --tx);
  // a mismatch, such as a mistyped same-mode --tx, is refused here, before any lock clearance or other mutation
  for (const h of named) {
    const want = target ? target.j.txId : tx;
    if (want && h.lock.txId !== want) return R('USAGE', 64, [ERR('E00.usage', 'lock ' + h.lock.lockId + ' belongs to transaction ' + h.lock.txId + ', not to ' + (target ? 'the selected journal ' : '--tx ') + want + '; nothing was cleared', h.path)], { lockTx: h.lock.txId, selectedTx: want });
  }
  // fix round 2: the preflight above, before any lock clearance or other action; the preview returns the same outcome
  if (target && !['rolled-back', 'aborted-stale'].includes(target.j.state)) {
    const lk = linkedModeSkills(home, target.j);
    if (lk.length) return R('CONFLICT', 3, lk, { txId: target.j.txId, ...(dryRun ? { dryRun: true } : {}), linked: lk.map((f) => f.path), mutated: false });
  }
  if (dryRun) {
    const data = { dryRun: true, staleLocks: named.map((h) => ({ lockId: h.lock.lockId, txId: h.lock.txId, key: h.lock.key })) };
    if (!target) return R('PASS', 0, [], { ...data, result: named.length ? 'would-recover-no-journal' : 'no-target' });
    const gd = guardAll(home, modeId, target.j.txId, target.j.mutations);
    if (gd.bad) return R('USAGE', 64, gd.bad);
    return R('PASS', 0, [], { ...data, txId: target.j.txId, state: target.j.state, plan: target.j.state === 'rolled-back' ? [] : decisionsOf(target.j, gd) });
  }
  // review r2 #1: every recovery path (the target journal's mutations and the staging/backup roots of every named lock's transaction)
  // is validated BEFORE any lock is removed; a redirected or out-of-scope path refuses the whole recovery with nothing cleared
  const recover = [];
  if (target && !['rolled-back', 'aborted-stale'].includes(target.j.state)) { const g0 = guardAll(home, modeId, target.j.txId, target.j.mutations); if (g0.bad) return R('USAGE', 64, g0.bad); }
  for (const h of named) { const g1 = guardAll(home, modeId, h.lock.txId, []); if (g1.bad) return R('USAGE', 64, g1.bad); recover.push({ txId: h.lock.txId, staging: g1.dirs.staging }); }
  if (opts.hooks && opts.hooks.beforeClear) opts.hooks.beforeClear(named);
  // explicit clearance: each lock file is re-read at removal time and compared with the validated identity (lock.mjs clearStale)
  const cleared = [];
  for (const h of named) {
    const c = clearStale(home, h.path, h.lock);
    if (!c.ok) return R('LOCKED', 4, [ERR('E20.locked', 'lock ' + h.lock.lockId + ' was not cleared (' + c.reason + (c.detail ? ': ' + c.detail : '') + '): it changed, vanished, is held by a live holder or its key guard is busy; the current lock file stays in place', h.path)], { cleared: cleared.map((x) => x.lockId), reason: c.reason });
    cleared.push(c.lock);
  }
  if (!target) {
    const orphan = cleared.filter((c) => c.modeId === modeId && TXID_RX.test(String(c.txId)) && (!tx || c.txId === tx));
    if (orphan.length) {
      for (const c of orphan) { const r0 = recover.find((x) => x.txId === c.txId); if (r0) cleanupStaging(r0.staging); }
      return R('ROLLED_BACK', 0, [], { result: 'recovered-no-journal', cleared: orphan.map((c) => ({ lockId: c.lockId, txId: c.txId, key: c.key })) });
    }
    return R('USAGE', 64, [ERR('E00.usage', tx ? 'no journal ' + tx + ' for ' + modeId : 'no non-terminal journal for ' + modeId + '; name a committed one with --tx')]);
  }
  const j0 = target.j;
  if (j0.state === 'rolled-back') return R('ROLLED_BACK', 0, [], { txId: j0.txId, replay: true, statuses: j0.mutations.map((m) => m.seq + ':' + m.status) });
  if (j0.state === 'aborted-stale') return R('ROLLED_BACK', 0, [], { txId: j0.txId, note: 'aborted-stale: nothing was mutated' });
  const gd = guardAll(home, modeId, j0.txId, j0.mutations);
  if (gd.bad) return R('USAGE', 64, gd.bad);
  let acq;
  try { acq = acquire(home, j0.lockKeys, { modeId, txId: j0.txId, planHash: j0.planHash }); }
  catch (e) { return R('RECOVERY_REQUIRED', 6, [ERR('E42.io-error', 'lock acquisition failed (no partial lock kept): ' + e.message)], { txId: j0.txId, cleared: cleared.map((c) => c.lockId) }); }
  if (!acq.ok) return lockedResult(home, acq);
  const ctx = { crashed: false };
  try {
    // re-read under lock: the journal must still be valid, identical in identity, and still need work
    const again = loadJournal(home, modeId, j0.txId + '.json');
    if (again.error) return unreadableResult([again]);
    const j = again.j;
    if (j.state === 'rolled-back') return R('ROLLED_BACK', 0, [], { txId: j.txId, replay: true, statuses: j.mutations.map((m) => m.seq + ':' + m.status) });
    const gd2 = guardAll(home, modeId, j.txId, j.mutations);
    if (gd2.bad) return R('USAGE', 64, gd2.bad);
    for (const c of cleared.filter((x) => x.txId === j.txId)) event(j, 'stale lock cleared: ' + c.lockId + ' pid ' + c.pid);
    const rr = revertAll(j, target.path, home, gd2, opts);
    if (rr.crashed) { ctx.crashed = true; return { crashed: true }; }
    cleanupStaging(gd2.dirs.staging);
    const data = { txId: j.txId, state: j.state, statuses: j.mutations.map((m) => m.seq + ':' + m.status), cleared: cleared.map((c) => c.lockId) };
    if (rr.conflicts.length) return R('CONFLICT', 3, [ERR('E40.rollback-conflict', 'conflicting paths preserved'), ...rr.findings], { ...data, conflicts: rr.conflicts });
    return R('ROLLED_BACK', 0, rr.findings, data);
  } catch (e) {
    return R('RECOVERY_REQUIRED', 6, [ERR('E43.rollback-incomplete', (e.code === 'EJOURNALCHANGED' ? 'rollback stopped: ' : 'rollback stopped on an I/O failure: ') + e.message, target.path)], { txId: j0.txId });
  } finally { if (!ctx.crashed) release(acq.held); }
}
