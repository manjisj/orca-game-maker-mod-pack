import { decide, historyOf, binding } from './gm3-history.mjs';
// Runtime contracts (RT-01..RT-10, K1-K3, F1-F3): pure functions over card checkpoints and Orca receipts. No I/O.
import { canonical, eq } from './canonical-json.mjs';
import { gateSeq, extraTrack, USER_GATES, TRACKS, fixLimit } from './gates.mjs';
import { step2Ready } from './art-metrics.mjs';
import { approvedCorrection, extraCell, extraRole } from './tracks.mjs';
export { fixLimit }; // gm3-orca.mjs reads it here: that layer imports nothing but this file and canonical-json.mjs

// ---------------- strict UTC instants (K1, review r5 #7) ----------------
const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?Z$/;
/** Date.parse alone silently normalizes impossible dates (2026-02-30 -> 2026-03-02). Every component is checked against the
 *  UTC calendar first: hours 00-23, minutes 00-59, seconds 00-59, a real month and day (leap years included).
 *  The calendar is validated on the whole second with zero milliseconds (review r2 #9): the fraction is never converted to a number
 *  before validation, so ...23:59:59.99999999999999999Z cannot round up into the next day. The returned millisecond value keeps
 *  the first three fraction digits by string truncation (never rounded); instantKey keeps every digit. */
export function parseUtcStrict(s) {
  if (typeof s !== 'string') return null;
  const m = ISO.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null;
  const whole = Date.UTC(y, mo - 1, d, h, mi, se, 0), dt = new Date(whole);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  return whole + (m[7] ? Number((m[7].slice(1) + '00').slice(0, 3)) : 0);
}
export const validInstant = (s) => parseUtcStrict(s) !== null;
/** Full-precision instant (review r1 #9): whole UTC seconds as BigInt plus the exact fractional digits (trailing zeros dropped).
 *  Digits beyond milliseconds are kept, so two instants that share a millisecond prefix still order correctly. */
export function instantKey(s) {
  if (parseUtcStrict(s) === null) return null;
  const m = ISO.exec(s), [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number);
  return { s: BigInt(Date.UTC(y, mo - 1, d, h, mi, se) / 1000), f: (m[7] ? m[7].slice(1) : '').replace(/0+$/, '') };
}
export function cmpInstant(a, b) {
  if (a.s !== b.s) return a.s < b.s ? -1 : 1;
  const n = Math.max(a.f.length, b.f.length), x = a.f.padEnd(n, '0'), y = b.f.padEnd(n, '0');
  return x < y ? -1 : x > y ? 1 : 0;
}
/** true when b is at least sec seconds after a (both valid instants). */
export const atLeastApart = (a, b, sec) => cmpInstant({ s: a.s + BigInt(sec), f: a.f }, b) <= 0;

// ---------------- K1 acceptance ----------------
// v3.7.2: listening_confirm (audio tracks) is a user gate like user_confirm; production_review is a stage reviewer gate.
const ROLE_OF = (g) => (g === 'final_qa' ? 'final_qa' : USER_GATES.includes(g) ? 'user' : 'stage_reviewer');
/** v3.7.2 record check: the card track is a base track, an enabled built-in extra track (art3d, audio) or a customTracks id of this config. */
export const trackKnown = (cfg, id) => TRACKS.includes(id) || !!extraTrack(cfg, id);
export const checkCardTrack = (ck, cfg) => (trackKnown(cfg, ck.track) ? [] : ['K0.unknown-track:' + ck.track]);
const handleKey = (r) => (r && r.start && r.start.handle ? workerKey(r.start.handle) : null);
/** cfg (optional) resolves the gate order of a custom track; the base tracks and the built-in extra tracks need none. */
export function checkAcceptance(ck, cfg = null) {
  if (historyOf(ck)?.paused.size) return ['K1.paused'];
  if (ck.state !== 'accepted') return ['K1.not-accepted'];
  const a = ck.acceptance;
  if (!a) return ['K1.no-acceptance'];
  let seq;
  try { seq = gateSeq(ck, cfg); } catch { return ['K1.unknown-track:' + ck.track]; }
  const e = [], V = ck.verdicts, K = instantKey, ok = validInstant;
  const idx = (g) => { for (let i = V.length - 1; i >= 0; i--) if (V[i].gate === g) return i; return -1; };
  for (const v of V) if (!seq.includes(v.gate)) e.push('K1.gate-not-in-cell:' + v.gate);
  let pi = -1, pt = null;
  for (const g of seq) {
    const i = idx(g);
    if (i < 0) { e.push('K1.missing:' + g); continue; }
    const v = V[i];
    if (v.verdict !== 'PASS') e.push('K1.not-pass:' + g);
    if (v.role !== ROLE_OF(g)) e.push('K1.role:' + g);
    if (!ok(v.at)) { e.push('K1.invalid-time:' + g); pi = i; continue; }
    if (i < pi || (pt && cmpInstant(K(v.at), pt) <= 0)) e.push('K1.order:' + g);
    pi = i; pt = K(v.at);
    if (ROLE_OF(g) !== 'user') {
      const r = ck.roles.find((x) => x.intentId === v.intentId);
      if (!r || r.role !== ROLE_OF(g) || !r.start || (historyOf(ck) ? !binding(r,v) : r.start.verified !== true) || !r.start.dispatchId) e.push('K1.unbound:' + g);
    }
  }
  const ls = seq.filter((g) => ROLE_OF(g) === 'stage_reviewer').slice(-1)[0], sv = V[idx(ls)];
  if (sv && sv.revision !== a.revision) e.push('K1.revision:' + ls);
  if (sv && sv.verdictSha256 !== a.stageVerdictSha256) e.push('K1.hash:stage');
  if (seq.includes('final_qa')) {
    const q = V[idx('final_qa')];
    if (q) {
      if (q.revision !== a.revision) e.push('K1.revision:final_qa');
      if (q.verdictSha256 !== a.finalQaVerdictSha256) e.push('K1.hash:final_qa');
      const r = ck.roles.find((x) => x.role === 'final_qa' && x.intentId === q.intentId);
      if (!r || !r.freshSession || V.some((v) => v.intentId === q.intentId && v.revision !== q.revision)) e.push('K1.qa-not-fresh');
      const hk = handleKey(r), dp = r && r.start && r.start.dispatchId;
      if (r && ck.roles.some((x) => x !== r && ((hk && handleKey(x) === hk) || (dp && x.start && x.start.dispatchId === dp)))) e.push('K1.qa-shared-session');
      const li = ck.startIntents.find((x) => x.intentId === q.intentId);
      if (!li) e.push('K1.qa-intent-missing');
      else if (li.role !== 'final_qa') e.push('K1.qa-intent-role');
      else if (!ok(li.at)) e.push('K1.invalid-time:qa-intent');
      else {
        if (sv && ok(sv.at) && cmpInstant(K(li.at), K(sv.at)) <= 0) e.push('K1.qa-launched-before-stage-pass');
        if (ok(q.at) && cmpInstant(K(li.at), K(q.at)) > 0) e.push('K1.qa-intent-after-verdict');
      }
    }
  } else if (a.finalQaVerdictSha256 !== null) e.push('K1.qa-unexpected');
  const ug = seq.find((g) => ROLE_OF(g) === 'user');
  if (ug) {
    const u = V[idx(ug)];
    if (u && (u.revision !== a.revision || u.verdictSha256 !== a.userConfirmVerdictSha256)) e.push('K1.user-confirm-mismatch');
    if (!a.userConfirmedAt) e.push('K1.user-confirmed-at');
  } else if (a.userConfirmVerdictSha256 !== null) e.push('K1.user-confirm-unexpected');
  return [...new Set(e)];
}

// ---------------- fence (RT-04/RT-05, F1-F3) ----------------
/** v3.8.0: seconds between the two fingerprints, fence.gapSeconds of the runtime settings. It can only be made longer: anything else counts as 5. */
const gapOf = (n) => (Number.isInteger(n) && n > 5 ? n : 5);
export function checkFence(ck, { gapSeconds } = {}) {
  if (ck.state !== 'handoff') return [];
  const f = ck.fence, e = [];
  if (!f || !f.stability) return ['F0.no-fence'];
  const s = f.stability;
  if (!s.first || !s.second || !eq(s.first, s.second)) e.push('F2.unstable');
  const a = instantKey(s.firstAt), b = instantKey(s.secondAt);
  if (a === null || b === null || !atLeastApart(a, b, gapOf(gapSeconds))) e.push('F3.interval');
  if (!ck.handoff || !s.second || !eq(ck.handoff.frozenRevision, s.second)) e.push('F1.frozen-mismatch');
  // review r2 #8: distinct evidence kinds, receipts that back them, terminal eligibility and a fenced lease
  const d = f.dispatch, p = f.process, r = outgoingRole(ck);
  if (!d || d.status !== 'proven' || !DISPATCH_EVIDENCE.includes(d.evidence)) e.push('F4.dispatch-evidence');
  else if ((d.evidence === 'stop-settled' && !(r && r.stop && r.stop.result === 'settled')) || (d.evidence === 'release-released' && !(r && r.release && ['released', 'already_released'].includes(r.release.outcome)))) e.push('F4.dispatch-receipt');
  if (!p || p.status !== 'proven' || !PROCESS_EVIDENCE.includes(p.evidence)) e.push('F5.process-evidence');
  else if (p.evidence === 'terminal-gone' && !(r && processProof(r) === 'terminal-gone')) e.push('F5.terminal-ineligible');
  if (!ck.writer || ck.writer.lease !== 'fenced') e.push('F6.lease');
  // review r3 #8: for every proof combination the fence must name the fenced writer itself, and that intent must be recorded both as a
  // start intent of the same role and as a role entry of the same role (an unrecorded or foreign intent never admits a successor)
  const o = f.outgoing, w = ck.writer;
  if (!o || !w || o.role !== w.role || o.intentId !== w.intentId) e.push('F7.outgoing-writer');
  if (!o || !r || !(ck.startIntents || []).some((x) => x.intentId === o.intentId && x.role === o.role)) e.push('F7.outgoing-unrecorded');
  return e;
}
/** RT-04 evidence vocabularies: dispatch settlement and process absence are distinct; neither kind ever proves the other. */
export const DISPATCH_EVIDENCE = ['worker_done-accepted', 'stop-settled', 'worker-show-settled', 'release-released'];
export const PROCESS_EVIDENCE = ['terminal-gone', 'user-confirmed'];
const outgoingRole = (ck) => { const o = ck.fence && ck.fence.outgoing; return o ? (ck.roles || []).find((x) => x.intentId === o.intentId && x.role === o.role) || null : null; };
/** RT-04/RT-05 admission of a successor writer: the card is actually in state handoff, all three proofs proven with evidence of
 *  their own kind, a valid 5-line handoff, and every checkFence check (equal fingerprints, frozen revision, valid instants at least
 *  5 s apart, F4-F6 evidence, receipts, terminal eligibility and a fenced lease). Status labels alone never admit. opts: {gapSeconds}. */
export function successorAllowed(ck, opts = {}) {
  if (!ck || ck.state !== 'handoff') return false;
  const f = ck.fence;
  if (!f || !['dispatch', 'process', 'stability'].every((k) => f[k] && f[k].status === 'proven')) return false;
  const h = ck.handoff;
  if (!h || !Array.isArray(h.fiveLine) || h.fiveLine.length !== 5 || h.fiveLine.some((l) => typeof l !== 'string' || !l.trim()) || !['owner', 'coordinator'].includes(h.writtenBy) || !h.frozenRevision) return false;
  return checkFence(ck, opts).length === 0;
}
/** Terminal absence is process evidence only for a terminal worker that was not retained or left unknown. */
export function processProof(role) {
  const h = role.start && role.start.handle;
  const unsure = (role.release && ['retained', 'release_unknown', 'release_pending', 'auto_scheduled'].includes(role.release.outcome)) || (role.stop && ['fenced_only', 'stop_unknown'].includes(role.stop.result));
  if (!h || h.kind !== 'terminal' || unsure) return 'user-confirmation-required';
  return 'terminal-gone';
}

// ---------------- Orca receipts (RT-02, RT-03) ----------------
export function stopSettles(stop) { return stop.result === 'stop_unknown' || stop.result === 'fenced_only' ? ['RT04.proof-required'] : []; }
export function releaseSettles(rel) {
  return ({ released: [], already_released: [], auto_scheduled: ['RT03.await-release'], retained: ['RT04.not-settlement'], release_pending: ['RT03.recheck'],
    release_unknown: ['RT04.proof-required', 'RT03.fresh-request-id'] })[rel.outcome] || ['RT04.proof-required'];
}
export function startVerified(start, rung) {
  if (start.modelEvidence === 'unavailable') return ['RT02.unverified'];
  if (start.receiptModel !== rung.model || start.receiptEffort !== rung.effort) return ['RT02.mismatch-stop'];
  return [];
}

// ---------------- dispatch protocol (RT-01, RT-02, RT-08, K3) ----------------
/** RT-01/RT-08: refuse a dispatch unless a durable pending intent, an intent role and the posted resume line exist. v3.8.0: settings is what
 *  resolveRuntime answers. The decision then carries stop when they forbid this start; the caller must not send it (gm3-history.mjs decide). */
export function assertDispatchable(ck, intentId, { durable, request, cfg, inventory, settings = null } = {}) {
  if (!ck.resumer || !ck.resumer.postedAt) throw new Error('RT08.no-resumer: post the Korean resume line before the first dispatch');
  if (!durable) throw new Error('RT01.not-durable: write the checkpoint (temp, fsync, rename) before worker-start');
  const si = ck.startIntents.find((x) => x.intentId === intentId);
  if (!si || (si.outcome !== 'pending' && request?.operation!=='resume' && !inventory?.recovering)) throw new Error('RT01.no-intent: no pending start intent ' + intentId);
  if (!ck.started) throw new Error('RT01.not-started: started must be true before worker-start');
  if (!request || request.intentId !== intentId || !cfg || !inventory) throw Error('GM3.context');
  return decide(ck,request,cfg,inventory,settings);
}
export const taskTitle = (cardId, intentId) => 'gmmp ' + cardId + ' ' + intentId;
/** RT-02: decide from a start outcome. Never switches model or account. */
export function onStart(outcome, { receipt = {}, show = null, rung, residual = false }) {
  if (outcome === 'ready' || outcome === 'not-observed') {
    const ev = outcome === 'ready' ? { model: receipt.model, effort: receipt.effort, src: 'receipt' } : show && show.model ? { model: show.model, effort: show.effort, src: 'worker-show' } : null;
    if (!ev) return { status: 'unverified', verified: false, modelEvidence: 'unavailable', card: 'paused-user', actions: ['ask-user-confirm-model'] };
    if (ev.model !== rung.model || ev.effort !== rung.effort) return { status: 'unverified', verified: false, modelEvidence: ev.src, card: 'paused-user', actions: ['worker-stop'] };
    return { status: 'running', verified: true, modelEvidence: ev.src, actions: [] };
  }
  if (outcome === 'failed') return { status: 'failed', intent: residual ? 'unknown' : 'proven-not-launched', actions: residual ? ['reconcile'] : ['retry-with --retry-of'] };
  return { status: 'start_unknown', actions: ['worker-start --retry-request', 'task-list search: title marker'], forbid: ['new-start', 'backup', 'paid-call'] };
}
/** K3: started turns false again only when every start intent is proven-not-launched. */
export const recomputeStarted = (ck) => ck.startIntents.length > 0 && !ck.startIntents.every((x) => x.outcome === 'proven-not-launched');
/** RT-07 reconciliation of one outstanding item. */
export function reconcile(item, currentRevision) {
  if (item.state === 'live') return 'wait';
  if (item.state === 'unknown') return 'no-redispatch-no-paid-recall';
  if (item.state === 'settled') return item.inputRevision === currentRevision ? 'apply' : 'stale';
  return 'planned';
}
// Time and surface never authorize a replacement. Partial scope: do not send on this route.
export function nextReviewer({ tip, view } = {}) {
  if (!tip || normRole(tip.role).role !== 'stageReviewer' || !tip.start?.dispatchId ||
      (tip.start.verified !== true && !(historyOf(view)?.rows.get(tip.intentId)===tip && tip.decision==='continued-reference')) || !['released','settled'].includes(tip.status)) return 'wait';
  return 'follow-dispatch';
}
export const mayReleaseImplicitly = (role) => !role.keepOpen;
// ---------------- RT-06 v3.1: per-role 1:1 backups (V31_PLAN 3.5, D7, D16) ----------------
// normRole is applied on BOTH sides (carry-over #5): roles[].role (+ roles[].route), startIntents[].role (free string), writer.role and the caller
// argument. Legacy v3.0 spellings (backup-owner, backup_owner) are owner/backup; an unknown token fails closed.
const ROLE_TOKENS = { owner: ['owner'], 'backup-owner': ['owner', 'backup'], backup_owner: ['owner', 'backup'], stageReviewer: ['stageReviewer'], stage_reviewer: ['stageReviewer'],
  finalQa: ['finalQa'], final_qa: ['finalQa'], artCorrection: ['artCorrection'], art_correction: ['artCorrection'] };
export function normRole(token, route) { const a = Object.hasOwn(ROLE_TOKENS,token) && ROLE_TOKENS[token]; if (!a) return { role: 'unknown', route: null }; return { role: a[0], route: a[1] || (route || 'primary') }; }
const settledIntent = (x) => !!x && x.outcome === 'proven-not-launched';
/** A role may get a backup only with no unsettled start intent and no receipt (any route, any status) after normalisation. Fail-closed on a
 *  checkpoint without startIntents/roles arrays (started !== false counts as started) and on any unknown role token. */
export function hasActiveOrUnknownIntent(ck, R) {
  if (!Array.isArray(ck.startIntents) || !Array.isArray(ck.roles)) return ck.started !== false;
  const hit = (n) => n === R || n === 'unknown';
  if (ck.startIntents.some((x) => hit(normRole(x.role).role) && !settledIntent(x))) return true;
  if (ck.roles.some((r) => hit(normRole(r.role, r.route).role) && !(r.status === 'failed' && settledIntent(ck.startIntents.find((x) => x.intentId === r.intentId))))) return true;
  return R === 'owner' && !!ck.writer && normRole(ck.writer.role).role === 'owner' && ck.writer.lease !== 'none';
}
const isBase = (cfg, t) => Object.prototype.hasOwnProperty.call(cfg.tracks, t);
const effRoleOf = (cfg, t, r) => { if (!isBase(cfg, t)) return extraRole(cfg, t, r); const o = cfg.tracks[t][r]; return r === 'finalQa' && o === null ? { ...cfg.tracks[t].stageReviewer, mirror: true } : o; };
/** cellFor(cfg, track, role, tier, route): primary from tracks, backup from derived.backupCells, finalQa null = the stage reviewer cell in a fresh session.
 *  v3.7.2: an extra track (art3d, audio or a customTracks id) resolves through tracks.mjs: owner S/M/L cells of a tiered custom track, one cell for a
 *  single-model track, the reviewer cell (final QA = that cell in a fresh session) and the owner backup; null when the track, the role or that route has no cell. */
export function cellFor(cfg, track, role, tier, route) {
  const R = normRole(role).role;
  if (R === 'artCorrection') {
    const c = route === 'backup' ? approvedCorrection(cfg) : cfg.artCorrection;
    return (track === 'art' || (track == null && route === 'primary')) && ['primary','backup'].includes(route) && c ? { provider:c.provider, model:c.model, effort:c.effort, freshSession:false } : null;
  }
  if (!isBase(cfg, track)) return extraCell(cfg, track, R, tier, route);
  const o = cfg.tracks[track][R], eff = R === 'finalQa' && o === null ? 'stageReviewer' : R, fresh = eff !== R;
  // v3.2 3.6: explicit fields, so an installed derived-cell origin never reaches dispatch output
  if (route === 'backup') { const b = cfg.derived.backupCells[track][eff], c = b.cells[tier]; return { provider: b.provider, model: c.model, effort: c.effort, freshSession: fresh }; }
  const p = cfg.tracks[track][eff], c = p.cells[tier];
  return { provider: p.provider, model: c.model, effort: c.effort, freshSession: fresh };
}
/** onQuota rules 1-4. The v3.0 call form onQuota(ck, role) (no cfg) keeps the v3.0 result shapes exactly (T-RT-11), with the role normalised first.
 *  v3.8.0: the same answer for a provider that is switched off; a backup in providersOff cannot start either. */
export function onQuota(ck, role, cfg, { track, tier, quotaState = {}, ownerModel, caps, providersOff = [] } = {}) {
  const R = normRole(role).role, judge = R === 'stageReviewer' || R === 'finalQa';
  const wait = (reason) => (judge ? { action: 'waiting-quota', release: false, keepJudgeRecord: true, ...(reason ? { reason } : {}) } : { action: 'wait', ...(reason ? { reason } : {}) });
  if (!cfg) { if (judge) return wait(); return R === 'owner' && ck.started === false ? { action: 'backup-may-own', judges: 'unchanged' } : wait(); }
  if (R === 'unknown') return wait('RT06.unknown-role');
  const unknownTok = [...(ck.startIntents || []).map((x) => x.role), ...(ck.roles || []).map((x) => x.role)].some((t) => normRole(t).role === 'unknown');
  if (hasActiveOrUnknownIntent(ck, R)) return wait(unknownTok ? 'RT06.unknown-role' : (ck.roles || []).some((r) => normRole(r.role, r.route).role === R) ? 'RT06.role-started' : 'RT06.intent-unsettled');
  const o = R === 'artCorrection' ? (track === 'art' && approvedCorrection(cfg) ? cfg.artCorrection : null) : effRoleOf(cfg, track, R);
  if (!o || !o.backup) return wait('RT06.no-backup');
  if (providersOff.includes(o.backup)) return wait('RT06.backup-off');
  if (quotaState[o.backup] === 'exhausted') return wait('RT06.backup-exhausted');
  const cell = cellFor(cfg, track, R, tier, 'backup');
  if (!cell || cell.provider !== o.backup) return wait('RT06.no-backup');
  if (R === 'artCorrection') {
    const ready = step2Ready(cfg, {route:'backup',ownerModel,caps:caps || {}});
    if (!ready.value) return { ...wait(ready.reason), choices:ready.choices };
  }
  return { action:'backup-may-start', route:'backup', provider:o.backup, cell };
}
/** RT-04 stability: two equal fingerprints at least 5 s apart, or gapSeconds when that is more (v3.8.0). */
export function stable(a, aAt, b, bAt, { gapSeconds } = {}) {
  const x = instantKey(aAt), y = instantKey(bAt);
  if (!a || !b || x === null || y === null) return false;
  return canonical(a) === canonical(b) && atLeastApart(x, y, gapOf(gapSeconds));
}

// ---------------- router disclosure (RO-02, RO-05, RO-06, RO-07) ----------------
const ENGINE_PREFIX = /^(unity|godot|unreal|bevy|phaser|pixijs|threejs|roblox|defold|love|pygame|ebitengine)-/;
/** Check a card's loadedSkills against the routing contract. installed: pinned names plus the system and personal skills that are on (the
 *  generated PLAYBOOK section 9 line); engines: installed engine sets; project: names the project skills tool hands out here (v3.7.8). A name
 *  written project:<name> is checked against that list only (RO10); without the option every such name is refused. splitAt (v3.8.0): skillSplitAt of the
 *  runtime settings, 4 to 12 owner skills, otherwise 8. The 4 a reviewer may add are fixed. */
export function checkLoadedSkills(ls, { installed, engines = ['unity'], conceptOnly = false, reviewer = null, project = [], splitAt = 8 } = {}) {
  const e = [], most = Number.isInteger(splitAt) && splitAt >= 4 && splitAt <= 12 ? splitAt : 8;
  if (ls.owner.length > most) e.push('RO02.owner-over-' + most);
  if ((ls.reviewerAdded || []).length > 4) e.push('RO07.reviewer-over-4');
  for (const n of [...ls.owner, ...(ls.reviewerAdded || [])]) {
    const own = /^project:([^]*)$/.exec(n);
    if (own) {
      if (!project.includes(own[1])) e.push('RO10.project-scope:' + n);
      else if (ls.owner.includes(own[1]) || (ls.reviewerAdded || []).includes(own[1])) e.push('RO10.same-name:' + own[1]);
      continue;
    }
    const m = ENGINE_PREFIX.exec(n);
    if (m && !engines.includes(m[1])) e.push('RO05.non-installed-engine:' + n);
    else if (!installed.includes(n)) e.push('RO05.not-installed:' + n);
  }
  if (conceptOnly && ls.owner.some((n) => ENGINE_PREFIX.test(n))) e.push('RO06.concept-only-engine-skill');
  if (reviewer && ls.owner.some((n) => !reviewer.includes(n))) e.push('RO07.reviewer-dropped-owner-skill');
  return e;
}

// ---------------- effective makers (SCHEMAS.md 3.4) ----------------
// v3.1: makers are the normalised owner (any route) and artCorrection; legacy spellings reach them only through normRole.
const MAKER_ROLES = new Set(['owner', 'artCorrection']), MAKER_OPS = new Set(['delegate-tool', 'art-correction', 'art-regen']);
export function effectiveMakers(ck) {
  const s = new Set();
  for (const r of ck.roles) if (MAKER_ROLES.has(normRole(r.role, r.route).role)) s.add(r.developer);
  for (const o of ck.outstandingOps) if (MAKER_OPS.has(o.kind)) s.add(o.contributor.kind === 'manual' ? 'unknown' : o.contributor.developer);
  return s;
}
export function effectiveOverlap(ck, judgeDev) { const m = effectiveMakers(ck); return m.has(judgeDev) || m.has('unknown') || judgeDev === 'unknown' ? ['W2.effective-overlap'] : []; }

function requireDispatch(ok, reason) {
  if (!ok) throw Error('GM3.' + reason);
}
const named = value => typeof value === 'string' && value.trim().length > 0;
export function workerKey(handle) {
  requireDispatch(['chat','structured','terminal'].includes(handle?.kind) && named(handle.id),'handle');
  return (handle.kind==='structured'?'chat':handle.kind)+':'+handle.id;
}
