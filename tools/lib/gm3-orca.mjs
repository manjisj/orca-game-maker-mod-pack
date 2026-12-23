// Pure Orca 1.4.315 compatibility, normalization, and safety helpers (DESIGN.md R5). No I/O.
import { canonical, sha256 } from './canonical-json.mjs';
import { workerKey, normRole } from './runtime.mjs';

export const FILTERS = ['active', 'reclaimable', 'retained', 'release_pending', 'release_unknown'];
export const PERSISTENT_HOLDS = new Set(['ambiguous-effects', 'fresh-delivery', 'not-dispatch']);

const VALID_DIAG = new Set([
  'format-mixed', 'task-page', 'task-full', 'show-shape', 'receipt-shape',
  'run-missing', 'run-mismatch', 'run-scope', 'task-title', 'task-link',
  'page-limit', 'cursor', 'counts', 'drift', 'worker-row', 'truncated',
  'recovery-ambiguous', 'recovery-state', 'duplicate-marker', 'card-task-present',
  'ambiguous-effects', 'fresh-delivery', 'not-dispatch', 'not-active',
  'evidence-pending', 'journal-guard', 'transport', 'unknown',
  // Hotfix 2 Card A: task history attribution diagnostics. WAIT.history-source is a reason, not a detail.
  'history-link', 'history-ambiguous', 'history-live', 'same-card', 'same-spec', 'current-link',
]);

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const has = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const nonNegInt = (n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const nonEmptyStr = (x) => typeof x === 'string' && x.trim().length > 0;
const id = (x) => typeof x === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}$/.test(x);
const hex64 = (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const allEq = (vals) => {
  const present = vals.filter((v) => v !== undefined && v !== null);
  return present.length <= 1 || present.every((v) => v === present[0]);
};

export function diag(code) {
  if (typeof code !== 'string') return null;
  if (VALID_DIAG.has(code)) return code;
  if (/^(?:GM3|WAIT)\.[a-z][a-z0-9-]{0,47}$/.test(code)) return code;
  return null;
}

export function fail(reason, detail) {
  const err = new Error(reason);
  const d = diag(detail);
  if (d) err.detail = d;
  return err;
}

export function codeOf(error) {
  const d = diag(error?.detail);
  if (d) return d;
  const m = error?.message;
  if (typeof m === 'string') {
    if (m === 'GM3.transport' || m === 'WAIT.transport' || m === 'transport') return 'transport';
    const dm = diag(m);
    if (dm) return dm;
  }
  return 'unknown';
}

function noFlag(obj, key) {
  return !has(obj, key) || obj[key] === undefined || obj[key] === false;
}
function noErr(obj) {
  return !has(obj, 'error') || obj.error === undefined || obj.error === null || obj.error === false;
}

export function envelopeOk(envelope) {
  if (!isObj(envelope) || envelope.ok !== true || !noErr(envelope)) return false;
  if (!noFlag(envelope, 'partial') || !noFlag(envelope, 'truncated')) return false;
  const meta = envelope._meta;
  if (meta !== undefined && meta !== null) {
    if (!isObj(meta) || !noFlag(meta, 'partial') || !noFlag(meta, 'truncated')) return false;
  }
  const r = envelope.result;
  if (!isObj(r) || !noErr(r)) return false;
  if (!noFlag(r, 'partial') || !noFlag(r, 'truncated')) return false;
  return true;
}

export function bindRun(kind, format, r, expectedRun) {
  if (!isObj(r)) throw fail('WAIT.incomplete', 'run-missing');
  if (kind === 'message') return null;
  if (kind === 'worker-list') {
    if (format === 'NEW') {
      if (!isObj(r.scope)) throw fail('WAIT.incomplete', 'format-mixed');
      if (r.scope.source !== 'flag') throw fail('WAIT.incomplete', 'run-scope');
      if (!nonEmptyStr(r.scope.run)) throw fail('WAIT.incomplete', 'run-missing');
      if (r.scope.run !== expectedRun) throw fail('WAIT.incomplete', 'run-mismatch');
      if (has(r, 'runId') && r.runId !== undefined && r.runId !== expectedRun) throw fail('WAIT.incomplete', 'run-mismatch');
      if (has(r, 'run_id') && r.run_id !== undefined && r.run_id !== expectedRun) throw fail('WAIT.incomplete', 'run-mismatch');
      return expectedRun;
    }
    if (!has(r, 'runId') || !nonEmptyStr(r.runId)) throw fail('WAIT.incomplete', 'run-missing');
    if (r.runId !== expectedRun) throw fail('WAIT.incomplete', 'run-mismatch');
    if (has(r, 'run_id') && r.run_id !== undefined && r.run_id !== expectedRun) throw fail('WAIT.incomplete', 'run-mismatch');
    return expectedRun;
  }
  if (kind === 'task-list') {
    if (!has(r, 'runId') || !nonEmptyStr(r.runId)) throw fail('WAIT.incomplete', 'run-missing');
    if (r.runId !== expectedRun) throw fail('WAIT.incomplete', 'run-mismatch');
    if (has(r, 'run_id') && r.run_id !== undefined && r.run_id !== expectedRun) throw fail('WAIT.incomplete', 'run-mismatch');
    if (has(r, 'scope') && r.scope !== undefined) {
      if (!isObj(r.scope) || r.scope.source !== 'flag') throw fail('WAIT.incomplete', 'run-scope');
      if (r.scope.run !== expectedRun) throw fail('WAIT.incomplete', 'run-mismatch');
    }
    return expectedRun;
  }
  if (kind === 'worker-show') {
    if (format === 'NEW') {
      const dr = r.dispatch?.runId, pr = r.projection?.runId;
      if (!nonEmptyStr(dr) || !nonEmptyStr(pr)) throw fail('WAIT.incomplete', 'run-missing');
      const vals = [dr, pr];
      for (const opt of [r.worker?.runId, r.runId, r.run_id]) {
        if (opt !== undefined && opt !== null) vals.push(opt);
      }
      if (!vals.every((v) => v === expectedRun)) throw fail('WAIT.incomplete', 'run-mismatch');
      return expectedRun;
    }
    const cands = [r.runId, r.dispatch?.runId].filter((v) => v !== undefined && v !== null);
    if (!cands.length) throw fail('WAIT.incomplete', 'run-missing');
    if (!cands.every((v) => v === expectedRun)) throw fail('WAIT.incomplete', 'run-mismatch');
    return expectedRun;
  }
  if (kind === 'receipt') {
    if (format === 'NEW') {
      const a = has(r, 'runId') && r.runId != null ? r.runId : null;
      const b = isObj(r.run) && has(r.run, 'id') && r.run.id != null ? r.run.id : null;
      const c = has(r, 'run_id') && r.run_id != null ? r.run_id : null;
      const canonicalCands = [a, b].filter((v) => v !== null);
      if (!canonicalCands.length) throw fail('WAIT.incomplete', 'run-missing');
      const cands = c !== null ? [...canonicalCands, c] : canonicalCands;
      if (!cands.every((v) => v === expectedRun)) throw fail('WAIT.incomplete', 'run-mismatch');
      return expectedRun;
    }
    return r.runId ?? r.dispatch?.runId ?? null;
  }
  throw fail('WAIT.incomplete', 'format-mixed');
}

export function classifyList(r, expectedRun) {
  if (!isObj(r)) throw fail('WAIT.incomplete', 'format-mixed');
  const hs = has(r, 'scope'), hp = has(r, 'page'), hc = has(r, 'counts');
  if (hs && hp && hc) {
    if (!isObj(r.scope) || !isObj(r.page) || !isObj(r.counts)) throw fail('WAIT.incomplete', 'format-mixed');
    bindRun('worker-list', 'NEW', r, expectedRun);
    if (has(r, 'nextCursor') && r.nextCursor !== r.page.nextCursor) throw fail('WAIT.incomplete', 'format-mixed');
    if (has(r, 'hasMore') && r.hasMore !== r.page.hasMore) throw fail('WAIT.incomplete', 'format-mixed');
    if (has(r, 'totalCount') && r.totalCount !== r.page.total) throw fail('WAIT.incomplete', 'format-mixed');
    if (has(r, 'total') && r.total !== r.page.total) throw fail('WAIT.incomplete', 'format-mixed');
    if (has(r, 'limit') && r.limit !== r.page.limit) throw fail('WAIT.incomplete', 'format-mixed');
    return 'NEW';
  }
  if (!hs && !hp && !hc) {
    bindRun('worker-list', 'LEGACY', r, expectedRun);
    return 'LEGACY';
  }
  throw fail('WAIT.incomplete', 'format-mixed');
}

export function classifyShow(r) {
  if (!isObj(r) || !isObj(r.dispatch)) throw fail('WAIT.incomplete', 'show-shape');
  const d = r.dispatch;
  const newClue = has(d, 'id') || has(r, 'projection') || has(r, 'terminalResource') ||
    has(r, 'observation') || has(r.worker, 'agentTerminalHandle') || has(r.worker?.startOptions, 'mode');
  if (newClue) {
    if (!nonEmptyStr(d.id)) throw fail('WAIT.incomplete', 'show-shape');
    if (has(d, 'dispatchId') && d.dispatchId !== d.id) throw fail('WAIT.incomplete', 'show-shape');
    if (!isObj(r.projection) || !isObj(r.terminalResource) || !isObj(r.observation)) {
      throw fail('WAIT.incomplete', 'show-shape');
    }
    if (!isObj(r.worker) || !nonEmptyStr(r.worker.agentTerminalHandle) ||
        !isObj(r.worker.startOptions) || !isObj(r.worker.startOptions.mode)) {
      throw fail('WAIT.incomplete', 'show-shape');
    }
    return 'NEW';
  }
  if (nonEmptyStr(d.dispatchId) && !has(d, 'id') && !has(r, 'projection') &&
      !has(r, 'terminalResource') && !has(r, 'observation')) {
    if (r.worker !== undefined && !isObj(r.worker)) throw fail('WAIT.incomplete', 'show-shape');
    return 'LEGACY';
  }
  throw fail('WAIT.incomplete', 'show-shape');
}

const LEGACY_TOP_FORBIDDEN_IN_NEW = ['handle', 'assigneeHandle', 'agentTerminalHandle', 'provider', 'receiptModel', 'receiptEffort', 'requestId'];
const NEW_CLUES_FORBIDDEN_IN_LEGACY = ['message', 'launch', 'effects', 'mutation', 'run', 'delivery'];

export function classifyReceipt(r) {
  if (!isObj(r)) throw fail('WAIT.incomplete', 'receipt-shape');
  const hasState = has(r, 'state'), hasOutcome = has(r, 'outcome');
  if (hasState && hasOutcome) throw fail('WAIT.incomplete', 'receipt-shape');
  if (!hasState && !hasOutcome) {
    if (isObj(r.message) && nonEmptyStr(r.message.id) && !has(r, 'delivery') && !has(r, 'messageId')) {
      return { format: 'NEW', kind: 'message' };
    }
    if (nonEmptyStr(r.messageId) && !NEW_CLUES_FORBIDDEN_IN_LEGACY.some((k) => has(r, k))) {
      return { format: 'LEGACY', kind: 'message' };
    }
    throw fail('WAIT.incomplete', 'receipt-shape');
  }
  if (hasState) {
    if (LEGACY_TOP_FORBIDDEN_IN_NEW.some((k) => has(r, k))) throw fail('WAIT.incomplete', 'receipt-shape');
    return { format: 'NEW', kind: 'receipt' };
  }
  if (NEW_CLUES_FORBIDDEN_IN_LEGACY.some((k) => has(r, k))) throw fail('WAIT.incomplete', 'receipt-shape');
  return { format: 'LEGACY', kind: 'receipt' };
}

export function taskListIntact(r, run, { full = false } = {}) {
  if (!isObj(r) || !Array.isArray(r.tasks)) throw fail('WAIT.incomplete', full ? 'task-full' : 'task-page');
  bindRun('task-list', full ? 'NEW' : 'LEGACY', r, run);
  const len = r.tasks.length;
  if (full) {
    if (r.legacyReadOnly !== false) throw fail('WAIT.incomplete', 'task-full');
    if (!has(r, 'count') || r.count !== len) throw fail('WAIT.incomplete', 'task-full');
  } else if (has(r, 'legacyReadOnly') && r.legacyReadOnly !== undefined && r.legacyReadOnly !== false) {
    throw fail('WAIT.incomplete', 'task-page');
  }
  for (const k of ['count', 'totalCount', 'total']) {
    if (has(r, k) && r[k] !== undefined && r[k] !== len) throw fail('WAIT.incomplete', 'task-page');
  }
  if (has(r, 'hasMore') && r.hasMore !== undefined && r.hasMore !== false) throw fail('WAIT.incomplete', 'task-page');
  if (has(r, 'nextCursor') && r.nextCursor !== undefined && r.nextCursor !== null) throw fail('WAIT.incomplete', 'task-page');
  if (has(r, 'page') && r.page !== undefined) {
    if (!isObj(r.page) || r.page.hasMore !== false || r.page.nextCursor !== null || r.page.total !== len) {
      throw fail('WAIT.incomplete', 'task-page');
    }
    if (has(r.page, 'limit') && r.page.limit !== undefined && (!nonNegInt(r.page.limit) || r.page.limit < len)) {
      throw fail('WAIT.incomplete', 'task-page');
    }
  }
  return true;
}

export function briefTaskRows(r, run, { includeAssignee = true } = {}) {
  taskListIntact(r, run, { full: false });
  const map = new Map(), dispatchIds = new Set();
  for (const t of r.tasks) {
    if (!isObj(t) || !id(t.id) || map.has(t.id) || !nonEmptyStr(t.title) || typeof t.status !== 'string') {
      throw fail('WAIT.task-row');
    }
    if ((has(t, 'runId') && t.runId !== undefined && t.runId !== run) ||
        (has(t, 'run_id') && t.run_id !== undefined && t.run_id !== run)) {
      throw fail('WAIT.task-row', 'run-mismatch');
    }
    if (t.dispatchId != null) {
      if (!id(t.dispatchId) || dispatchIds.has(t.dispatchId)) throw fail('WAIT.duplicate-dispatch');
      dispatchIds.add(t.dispatchId);
    }
    const row = { id: t.id, title: t.title, status: t.status, dispatchId: t.dispatchId };
    if (includeAssignee) row.assignee = t.assignee;
    map.set(t.id, row);
  }
  return map;
}

export function taskRows(briefResult, fullResult, run) {
  const briefMap = briefTaskRows(briefResult, run, { includeAssignee: true });
  taskListIntact(fullResult, run, { full: true });
  const fullMap = new Map();
  for (const t of fullResult.tasks) {
    if (!isObj(t) || !id(t.id) || fullMap.has(t.id) || typeof t.status !== 'string') {
      throw fail('WAIT.incomplete', 'task-full');
    }
    if (!nonEmptyStr(t.run_id) || t.run_id !== run) {
      throw fail('WAIT.incomplete', t.run_id != null ? 'run-mismatch' : 'task-full');
    }
    if (!nonEmptyStr(t.task_title)) throw fail('WAIT.incomplete', 'task-title');
    if (has(t, 'display_name') && t.display_name !== null && t.display_name !== undefined && typeof t.display_name !== 'string') {
      throw fail('WAIT.incomplete', 'task-title');
    }
    if (has(t, 'dispatch_id') && t.dispatch_id !== null && t.dispatch_id !== undefined && !id(t.dispatch_id)) {
      throw fail('WAIT.incomplete', 'task-link');
    }
    if (has(t, 'assignee_handle') && t.assignee_handle !== null && t.assignee_handle !== undefined && !nonEmptyStr(t.assignee_handle)) {
      throw fail('WAIT.incomplete', 'task-link');
    }
    // Hotfix 2 Card A (DESIGN 4.2): spec is hashed, never kept; parent_id must be an id or absent/null.
    if (has(t, 'spec') && t.spec !== null && t.spec !== undefined && typeof t.spec !== 'string') {
      throw fail('WAIT.incomplete', 'task-full');
    }
    if (has(t, 'parent_id') && t.parent_id !== null && t.parent_id !== undefined && !id(t.parent_id)) {
      throw fail('WAIT.incomplete', 'task-full');
    }
    fullMap.set(t.id, t);
  }
  if (briefMap.size !== fullMap.size) throw fail('WAIT.incomplete', 'task-link');
  const briefRaw = new Map(briefResult.tasks.map((t) => [t.id, t]));
  const joined = new Map(), dispatchIds = new Set();
  for (const [tid, full] of fullMap) {
    const brief = briefMap.get(tid);
    if (!brief || brief.status !== full.status) throw fail('WAIT.incomplete', 'task-link');
    const specSha256 = typeof full.spec === 'string' ? sha256(full.spec) : null;
    const parentTaskId = full.parent_id ?? null;
    const briefParent = briefRaw.get(tid)?.parentId;
    if (briefParent !== undefined && briefParent !== null && briefParent !== parentTaskId) throw fail('WAIT.incomplete', 'task-link');
    if (full.display_name != null && full.display_name !== full.task_title) {
      throw fail('WAIT.incomplete', 'task-title');
    }
    const expectedBriefTitle = full.display_name ?? full.task_title;
    if (brief.title !== expectedBriefTitle) throw fail('WAIT.incomplete', 'task-title');
    if (full.status === 'dispatched') {
      if (!nonEmptyStr(brief.dispatchId) || !id(brief.dispatchId) || !nonEmptyStr(brief.assignee)) {
        throw fail('WAIT.incomplete', 'task-link');
      }
      if (full.dispatch_id !== brief.dispatchId || full.assignee_handle !== brief.assignee) {
        throw fail('WAIT.incomplete', 'task-link');
      }
      if (dispatchIds.has(full.dispatch_id)) throw fail('WAIT.duplicate-dispatch');
      dispatchIds.add(full.dispatch_id);
      joined.set(tid, {
        id: tid,
        title: full.task_title,
        displayName: full.display_name ?? null,
        status: full.status,
        dispatchId: full.dispatch_id,
        assignee: full.assignee_handle,
        specSha256,
        parentTaskId,
      });
    } else {
      if (brief.dispatchId != null || brief.assignee != null) throw fail('WAIT.incomplete', 'task-link');
      if (full.dispatch_id != null || full.assignee_handle != null) throw fail('WAIT.incomplete', 'task-link');
      joined.set(tid, {
        id: tid,
        title: full.task_title,
        displayName: full.display_name ?? null,
        status: full.status,
        dispatchId: null,
        assignee: null,
        specSha256,
        parentTaskId,
      });
    }
  }
  return joined;
}

export function workerPage(r, { run, state, pageIndex = 0, prevTotal, prevCount = 0, cursors = new Set(), beforeTasks = null, seenDispatches = null } = {}) {
  const fmt = classifyList(r, run);
  if (fmt !== 'NEW') throw fail('WAIT.incomplete', 'format-mixed');
  const { page, counts, workers } = r;
  if (page.limit !== 100) throw fail('WAIT.incomplete', 'page-limit');
  if (!nonNegInt(page.total)) throw fail('WAIT.incomplete', 'counts');
  if (pageIndex === 0 && page.total > 400) throw fail('WAIT.incomplete', 'page-limit');
  if (typeof page.hasMore !== 'boolean') throw fail('WAIT.incomplete', 'truncated');
  if (page.nextCursor !== null) {
    if (typeof page.nextCursor !== 'string' || !page.nextCursor.length || page.nextCursor.length > 1024 ||
        /^-|[\x00-\x1f]/.test(page.nextCursor)) {
      throw fail('WAIT.incomplete', 'cursor');
    }
  }
  for (const v of Object.values(counts)) {
    if (!nonNegInt(v)) throw fail('WAIT.incomplete', 'counts');
  }
  if (has(counts, state)) {
    if (counts[state] !== page.total) throw fail('WAIT.incomplete', 'counts');
  } else if (page.total !== 0) {
    throw fail('WAIT.incomplete', 'counts');
  }
  if (pageIndex > 0 && page.total !== prevTotal) throw fail('WAIT.drift', 'drift');
  if (!Array.isArray(workers) || workers.length > 100) throw fail('WAIT.incomplete', 'worker-row');
  const pageDispatches = new Set();
  for (const row of workers) {
    if (!isObj(row) || row.runId !== run || row.terminalState !== state || !id(row.taskId) || !id(row.dispatchId)) {
      throw fail('WAIT.incomplete', 'worker-row');
    }
    if (beforeTasks && !beforeTasks.has(row.taskId)) throw fail('WAIT.incomplete', 'worker-row');
    if ((seenDispatches && seenDispatches.has(row.dispatchId)) || pageDispatches.has(row.dispatchId)) {
      throw fail('WAIT.incomplete', 'worker-row');
    }
    pageDispatches.add(row.dispatchId);
    if (!nonEmptyStr(row.agentTerminalHandle)) throw fail('WAIT.incomplete', 'worker-row');
    if (!isObj(row.resource) || row.resource.ownerDispatchId !== row.dispatchId || row.resource.terminalHandle !== row.agentTerminalHandle) {
      throw fail('WAIT.incomplete', 'worker-row');
    }
    if (!isObj(row.projection) || row.projection.runId !== run || row.projection.dispatchId !== row.dispatchId || row.projection.taskId !== row.taskId) {
      throw fail('WAIT.incomplete', 'worker-row');
    }
    // Hotfix 2 Card A (D10): projection.parent is absent, null or {taskId:<id>}.
    const par = row.projection.parent;
    if (par !== undefined && par !== null && (!isObj(par) || !id(par.taskId))) throw fail('WAIT.incomplete', 'worker-row');
  }
  const totalRows = prevCount + workers.length;
  if (page.hasMore === false) {
    if (page.nextCursor !== null || totalRows !== page.total) throw fail('WAIT.incomplete', 'truncated');
    return { done: true, total: page.total, count: totalRows, cursor: null };
  }
  if (typeof page.nextCursor !== 'string') throw fail('WAIT.incomplete', 'truncated');
  if (cursors.has(page.nextCursor)) throw fail('WAIT.incomplete', 'cursor');
  if (workers.length === 0 || totalRows >= page.total) throw fail('WAIT.incomplete', 'truncated');
  if (pageIndex >= 3) throw fail('WAIT.incomplete', 'page-limit');
  return { done: false, total: page.total, count: totalRows, cursor: page.nextCursor };
}

export function showInput(r, { expectedRun = null, expectedDispatch = null } = {}) {
  if (classifyShow(r) !== 'NEW') throw fail('WAIT.incomplete', 'show-shape');
  const d = r.dispatch, w = r.worker, p = r.projection, tr = r.terminalResource, ob = r.observation;
  if (!id(d.id) || !id(w.dispatchId) || !id(p.dispatchId) || !id(tr.ownerDispatchId) ||
      !nonEmptyStr(d.runId) || !nonEmptyStr(p.runId) || !id(d.taskId) || !id(p.taskId) ||
      !nonEmptyStr(tr.id) || !isObj(p.resource) || !nonEmptyStr(p.resource.id) ||
      !nonEmptyStr(d.assigneeHandle) || !nonEmptyStr(w.agentTerminalHandle) || !nonEmptyStr(tr.terminalHandle) ||
      !has(d, 'followUpOf') || !isObj(p.stage) || !isObj(p.liveness)) {
    throw fail('WAIT.incomplete', 'show-shape');
  }
  if (d.followUpOf !== null && !id(d.followUpOf)) throw fail('WAIT.incomplete', 'show-shape');

  let conflict = false;

  // Dispatch IDs
  const dispVals = [
    expectedDispatch, d.id, w.dispatchId, p.dispatchId, tr.ownerDispatchId,
    tr.originDispatchId, p.resource.ownerDispatchId, d.dispatchId, r.dispatchId, r.dispatch_id,
  ];
  if (!allEq(dispVals)) conflict = true;

  // Run IDs
  const runVals = [expectedRun, d.runId, p.runId, w.runId, r.runId, r.run_id];
  if (!allEq(runVals)) conflict = true;

  // Task IDs (includes top-level taskId and worker.taskId per R3-A)
  const taskVals = [d.taskId, d.task_id, p.taskId, w.taskId, r.taskId, r.task_id];
  if (!allEq(taskVals)) conflict = true;

  // Resource IDs (R3-A)
  if (tr.id !== p.resource.id) conflict = true;

  // Worker handles
  if (has(r, 'handle') || has(d, 'handle') || has(w, 'handle')) conflict = true;
  if (r.terminal !== null && r.terminal !== undefined) {
    if (!isObj(r.terminal) || !nonEmptyStr(r.terminal.handle)) conflict = true;
  }
  const handleVals = [
    d.assigneeHandle, w.agentTerminalHandle, tr.terminalHandle,
    isObj(r.terminal) ? r.terminal.handle : undefined,
  ];
  if (!allEq(handleVals)) conflict = true;

  // Provider / model / effort
  const launch = w.startOptions.launch;
  const reqL = isObj(launch?.requested) ? launch.requested : null;
  const effL = isObj(launch?.effective) ? launch.effective : null;
  const projProv = isObj(p.provider) ? p.provider.id : (typeof p.provider === 'string' ? p.provider : undefined);
  const topProv = isObj(r.provider) ? r.provider.id : (typeof r.provider === 'string' ? r.provider : undefined);
  const wProv = isObj(w.provider) ? w.provider.id : (typeof w.provider === 'string' ? w.provider : undefined);
  const provVals = [w.startOptions.agent, reqL?.agent, effL?.agent, projProv, topProv, wProv];
  if (!allEq(provVals)) conflict = true;
  const provider = [effL?.agent, w.startOptions.agent, reqL?.agent, projProv].find((v) => nonEmptyStr(v)) ?? undefined;

  if (reqL?.model != null && effL?.model != null && reqL.model !== effL.model) conflict = true;
  if (reqL?.effort != null && effL?.effort != null && reqL.effort !== effL.effort) conflict = true;
  // Orca may report the live Antigravity model as '<model>-<effort>'. Fold only that exact effective pair; anything else stays raw.
  const rawProjModel = isObj(p.provider) ? (p.provider.model ?? null) : null;
  const projModel = provider === 'antigravity' && nonEmptyStr(effL?.model) && nonEmptyStr(effL?.effort) &&
    rawProjModel === `${effL.model}-${effL.effort}` ? effL.model : rawProjModel;
  if (projModel != null && effL?.model != null && projModel !== effL.model) conflict = true;

  // Parent (R4-A: canonical is dispatch.followUpOf; null secondary aliases mean no separate evidence)
  const canonParent = d.followUpOf;
  for (const alias of [p.parent, r.followUpOf, w.followUpOf, r.followup, d.followup, w.followup]) {
    if (alias !== undefined && alias !== null && alias !== canonParent) conflict = true;
  }

  // Reset & ownership transfer (IR3: check nested reset on any object including projection.resource)
  const hasNestedReset = (node, visited = new Set()) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return false;
    visited.add(node);
    if (Array.isArray(node)) return node.some((x) => hasNestedReset(x, visited));
    if (node.reset === true) return true;
    for (const v of Object.values(node)) if (hasNestedReset(v, visited)) return true;
    return false;
  };
  if (hasNestedReset(r)) conflict = true;
  if (has(r, 'handedOnTo') && r.handedOnTo !== null && r.handedOnTo !== undefined) conflict = true;
  for (const resObj of [tr, p.resource]) {
    if (has(resObj, 'priorOwnerDispatchIds') && resObj.priorOwnerDispatchIds !== undefined) {
      if (!Array.isArray(resObj.priorOwnerDispatchIds) || resObj.priorOwnerDispatchIds.length > 0) conflict = true;
    }
  }

  // Extra identity keys carried by history:52-55 (projection.role is Orca's actor type 'worker', not a GM3 card role)
  const extras = {};
  for (const k of ['conversationId', 'cardId']) {
    const vals = [r[k], d[k], w[k], p[k]];
    if (!allEq(vals)) conflict = true;
    const found = vals.find((v) => v !== undefined && v !== null);
    if (found !== undefined) extras[k] = found;
  }
  {
    if (has(p, 'role') && p.role !== undefined && p.role !== null && p.role !== 'worker') conflict = true;
    const vals = [r.role, d.role, w.role];
    if (!allEq(vals)) conflict = true;
    const found = vals.find((v) => v !== undefined && v !== null);
    if (found !== undefined) extras.role = found;
  }

  // 5.6(b) Mode-specific state classification
  const mode = w.startOptions.mode.mode;
  const H = d.assigneeHandle;
  const activeCommon = !conflict &&
    d.status === 'dispatched' &&
    w.state === 'ready' &&
    p.stage.dispatch === 'dispatched' &&
    p.stage.worker === 'ready' &&
    p.stage.detail === 'input_accepted' &&
    p.outcome === 'in_progress' &&
    p.liveness.verdict === 'live' &&
    ob.status === 'live' &&
    ob.exactWorker === true &&
    tr.ownershipState === 'owned' &&
    tr.releaseState === 'not_requested' &&
    p.resource.state === 'owned' &&
    p.resource.releaseState === 'not_requested' &&
    p.resource.terminalState === 'active';

  const isActive = activeCommon && (
    (mode === 'terminal' && isObj(r.terminal) && r.terminal.handle === H) ||
    (mode === 'structured' && (r.terminal === null || (isObj(r.terminal) && r.terminal.handle === H)))
  );

  const isReleased = !conflict &&
    d.status === 'completed' &&
    w.state === 'succeeded' &&
    p.stage.dispatch === 'completed' &&
    p.stage.worker === 'succeeded' &&
    p.outcome === 'succeeded' &&
    tr.ownershipState === 'released' &&
    tr.releaseState === 'released' &&
    p.resource.state === 'released' &&
    p.resource.releaseState === 'released' &&
    p.resource.terminalState === 'released' &&
    p.liveness.verdict === 'exited' &&
    // Orca 1.4.318 reports a released terminal as missing after a restart. It is no proof by itself: every durable release field above must agree.
    (ob.status === 'exited' || ob.status === 'identity_changed' || (ob.status === 'missing' && ob.exactWorker === false)) &&
    (r.terminal === null || (isObj(r.terminal) && r.terminal.handle === H));

  const state = isActive ? 'ACTIVE' : isReleased ? 'RELEASED' : 'UNSETTLED';
  const normStatus = state === 'ACTIVE' ? 'active' : state === 'RELEASED' ? 'released' : 'unsettled';
  const normLiveness = state === 'ACTIVE' ? 'live' : state === 'RELEASED' ? 'exited' : (p.liveness.verdict ?? 'unknown');

  // 5.6(c) Outcome (never derived from dispatchedAt)
  const hasEff = nonEmptyStr(effL?.model) && nonEmptyStr(effL?.effort);
  const outcome = (state === 'ACTIVE' || state === 'RELEASED') && hasEff ? 'ready' : undefined;

  // 5.6(d) Output
  const handle = mode === 'terminal'
    ? { kind: 'terminal', id: H }
    : mode === 'structured'
      ? { kind: 'structured', id: H }
      : undefined;

  const input = {
    dispatch: {
      dispatchId: d.id,
      runId: d.runId,
      taskId: d.taskId,
      ...(handle ? { handle } : {}),
      ...(provider ? { provider } : {}),
      status: normStatus,
      liveness: normLiveness,
      followUpOf: canonParent,
      ...(outcome ? { outcome } : {}),
      ...extras,
    },
    worker: {
      startOptions: {
        launch: {
          effective: {
            model: effL?.model ?? null,
            effort: effL?.effort ?? null,
          },
        },
      },
    },
    projection: {
      provider: {
        model: projModel,
      },
    },
  };

  return { input, conflict, state, mode, format: 'NEW', assigneeHandle: H };
}

export function launchInput(r, { expectedRun = null, operation = 'start', parent = null } = {}) {
  const cls = classifyReceipt(r);
  if (cls.format === 'LEGACY') {
    return { format: 'LEGACY', kind: cls.kind, input: r, conflict: false, hold: null, handleHint: null, effectIds: [], seen: {} };
  }
  if (cls.kind === 'message') {
    const hold = operation === 'followup' ? 'not-dispatch' : null;
    return {
      format: 'NEW',
      kind: 'message',
      input: { messageId: r.message.id },
      conflict: false,
      hold,
      handleHint: null,
      effectIds: [],
      seen: {},
    };
  }

  // NEW launch or follow-up receipt
  const runVal = bindRun('receipt', 'NEW', r, expectedRun);
  const outcome = typeof r.state === 'string' ? r.state : null;
  const taskId = id(r.taskId) ? r.taskId : null;
  const dispatchId = id(r.dispatchId) ? r.dispatchId : null;

  let requestId = null;
  if (isObj(r.mutation) && has(r.mutation, 'requestId') && r.mutation.requestId != null) {
    if (!nonEmptyStr(r.mutation.requestId) || r.mutation.requestId.startsWith('local-')) {
      throw fail('WAIT.incomplete', 'receipt-shape');
    }
    requestId = r.mutation.requestId;
  }

  let followUpOf = null;
  if (has(r, 'followUpOf') && r.followUpOf !== undefined && r.followUpOf !== null) {
    if (!id(r.followUpOf)) throw fail('WAIT.incomplete', 'receipt-shape');
    followUpOf = r.followUpOf;
  }

  let conflict = false;
  const reqL = isObj(r.launch?.requested) ? r.launch.requested : null;
  const effL = isObj(r.launch?.effective) ? r.launch.effective : null;
  if (reqL?.agent != null && effL?.agent != null && reqL.agent !== effL.agent) conflict = true;
  if (reqL?.model != null && effL?.model != null && reqL.model !== effL.model) conflict = true;
  if (reqL?.effort != null && effL?.effort != null && reqL.effort !== effL.effort) conflict = true;
  const provider = [effL?.agent, reqL?.agent].find((v) => nonEmptyStr(v)) ?? undefined;
  const receiptModel = nonEmptyStr(effL?.model) ? effL.model : undefined;
  const receiptEffort = nonEmptyStr(effL?.effort) ? effL.effort : undefined;

  const mode = r.mode?.mode ?? r.startOptions?.mode?.mode ?? (typeof r.mode === 'string' ? r.mode : null);
  const effectIds = [];
  if (Array.isArray(r.effects)) {
    for (const ef of r.effects) {
      if (isObj(ef) && ef.kind === 'terminal' && ef.role === 'agent' && nonEmptyStr(ef.id)) {
        if (!effectIds.includes(ef.id)) effectIds.push(ef.id);
      }
    }
  }

  let hold = null, handle = undefined, handleHint = null;
  if (effectIds.length >= 2) {
    hold = 'ambiguous-effects';
  } else if (effectIds.length === 1) {
    if (mode === 'terminal') handle = { kind: 'terminal', id: effectIds[0] };
    else handleHint = effectIds[0];
  }

  if (operation === 'followup') {
    if (r.delivery === 'reopened') {
      if (followUpOf !== parent) conflict = true;
    } else if (r.delivery === 'started_fresh') {
      hold = 'fresh-delivery';
    } else {
      hold = 'not-dispatch';
    }
  } else if (operation === 'start') {
    if (followUpOf !== null) conflict = true;
  }

  const seen = {};
  if (taskId) seen.taskId = taskId;
  if (dispatchId) seen.dispatchId = dispatchId;
  if (followUpOf !== null) seen.followUpOf = followUpOf;
  if (effectIds.length) seen.effects = [...effectIds];
  if (handle) seen.handle = handle;
  if (mode === 'terminal' || mode === 'structured') seen.mode = mode;

  const input = {
    runId: runVal,
    ...(taskId ? { taskId } : {}),
    ...(dispatchId ? { dispatchId } : {}),
    ...(requestId ? { requestId } : {}),
    ...(followUpOf !== null ? { followUpOf } : {}),
    ...(provider ? { provider } : {}),
    ...(handle ? { handle } : {}),
    ...(outcome !== null ? { outcome } : {}),
    ...(receiptModel !== undefined ? { receiptModel } : {}),
    ...(receiptEffort !== undefined ? { receiptEffort } : {}),
    ...(nonEmptyStr(r.cardId) ? { cardId: r.cardId } : {}),
    ...(nonEmptyStr(r.role) ? { role: r.role } : {}),
  };

  return { format: 'NEW', kind: 'receipt', input, conflict, hold, handleHint, effectIds, seen, mode };
}

export function preJudge(d, meta = {}) {
  if (!d) return { action: 'stop', status: 'unknown', diagnostic: diag(meta.diagnostic) ?? 'unknown' };
  if (d.conflict || meta.conflict) return { action: 'stop', status: 'mismatch-stop' };
  if (meta.hold) return { action: 'stop', status: 'unverified-paused', hold: meta.hold };
  if (d.outcome !== 'ready' || !id(d.taskId) || !id(d.dispatchId)) return { action: 'stop', status: 'unknown' };
  return { action: 'continue' };
}

export function hasPostShowConflict(d, shownRes, { operation, parent, runId, cardId, role, seen, handleHint, receiptMode } = {}) {
  if (!shownRes || shownRes.format !== 'NEW') return false;
  if (shownRes.conflict) return true;
  const s = shownRes.obs;
  if (!s) return true;
  if (s.conflict) return true;
  if (s.taskId !== d.taskId || s.dispatchId !== d.dispatchId) return true;
  if (s.runId !== d.runId || (runId && s.runId !== runId)) return true;
  if (operation === 'followup') {
    if (!s.followUpOf || !parent || s.followUpOf !== parent || s.followUpOf !== d.followUpOf) return true;
  } else if (operation === 'start') {
    if (s.followUpOf != null) return true;
  }
  if (d.provider != null && s.provider != null && d.provider !== s.provider) return true;
  if (d.cardId != null && s.cardId != null && d.cardId !== s.cardId) return true;
  if (cardId && s.cardId != null && s.cardId !== cardId) return true;
  if (d.role != null && s.role != null && normRole(d.role).role !== normRole(s.role).role) return true;
  if (role && s.role != null && normRole(s.role).role !== normRole(role).role) return true;
  if (d.models?.length && s.models?.length && d.models.some((m) => s.models.some((sm) => sm !== m))) return true;
  if (d.efforts?.length && s.efforts?.length && d.efforts.some((ef) => s.efforts.some((se) => se !== ef))) return true;
  if (receiptMode && shownRes.mode && receiptMode !== shownRes.mode) return true;
  if ((receiptMode === 'structured' || receiptMode === 'terminal') && s.handle && s.handle.kind !== receiptMode) return true;
  if (seen?.effects?.length === 1 && (!s.handle || s.handle.id !== seen.effects[0])) return true;
  if (handleHint && (!s.handle || s.handle.id !== handleHint)) return true;
  if (d.handle && s.handle && workerKey(d.handle) !== workerKey(s.handle)) return true;
  return false;
}

export function mergeShown(d, shown, { operation = null, parent = null, handleHint = null, effectIds = null, receiptMode = null } = {}) {
  let conflict = Boolean(d.conflict) || Boolean(shown.conflict);
  for (const k of ['taskId', 'dispatchId', 'runId', 'followUpOf', 'conversationId', 'provider', 'cardId']) {
    if (d[k] != null && shown[k] != null && d[k] !== shown[k]) conflict = true;
  }
  if (d.role != null && shown.role != null && normRole(d.role).role !== normRole(shown.role).role) conflict = true;
  if (operation === 'followup') {
    if (!d.followUpOf || !shown.followUpOf || d.followUpOf !== shown.followUpOf || (parent && d.followUpOf !== parent)) {
      conflict = true;
    }
  } else if (operation === 'start') {
    if (d.followUpOf != null || shown.followUpOf != null) conflict = true;
  }
  if ((receiptMode === 'structured' || receiptMode === 'terminal') && shown.handle && shown.handle.kind !== receiptMode) {
    conflict = true;
  }
  if (d.handle && shown.handle && workerKey(d.handle) !== workerKey(shown.handle)) conflict = true;
  if (effectIds?.length === 1 && (!shown.handle || shown.handle.id !== effectIds[0])) conflict = true;
  if (handleHint && (!shown.handle || shown.handle.id !== handleHint)) conflict = true;

  const modeMatches = !(receiptMode === 'structured' || receiptMode === 'terminal') || shown.handle?.kind === receiptMode;
  const handle = d.handle ?? (handleHint ? (shown.handle?.id === handleHint && modeMatches ? shown.handle : undefined) : (modeMatches ? shown.handle : undefined));
  const models = [...(d.models ?? []), ...(shown.models ?? [])];
  const efforts = [...(d.efforts ?? []), ...(shown.efforts ?? [])];
  const receiptComplete = (d.models?.length ?? 0) > 0 && (d.efforts?.length ?? 0) > 0 && d.modelSource === 'receipt';
  const modelSource = receiptComplete
    ? 'receipt'
    : (shown.models?.length ?? 0) > 0 && shown.modelSource === 'effective'
      ? 'effective'
      : (d.models?.length ?? 0) > 0
        ? d.modelSource
        : (shown.modelSource ?? 'projection.provider.model');

  return {
    ...d,
    ...(handle ? { handle } : {}),
    ...(d.conversationId == null && shown.conversationId != null ? { conversationId: shown.conversationId } : {}),
    ...(d.cardId == null && shown.cardId != null ? { cardId: shown.cardId } : {}),
    ...(d.role == null && shown.role != null ? { role: shown.role } : {}),
    status: shown.status ?? d.status,
    liveness: shown.liveness ?? d.liveness,
    models,
    efforts,
    modelSource,
    projectionModel: shown.projectionModel ?? d.projectionModel ?? null,
    conflict,
  };
}

export function mergeSeen(prevSeen, nextSeen) {
  if (!isObj(prevSeen) && !isObj(nextSeen)) return null;
  const out = {};
  const keys = ['taskId', 'dispatchId', 'followUpOf', 'effects', 'handle', 'shownHandle', 'mode'];
  if (isObj(prevSeen)) {
    for (const k of keys) {
      if (prevSeen[k] !== undefined && prevSeen[k] !== null) {
        out[k] = Array.isArray(prevSeen[k]) ? [...prevSeen[k]] : (isObj(prevSeen[k]) ? { ...prevSeen[k] } : prevSeen[k]);
      }
    }
  }
  if (isObj(nextSeen)) {
    for (const k of keys) {
      if (out[k] === undefined && nextSeen[k] !== undefined && nextSeen[k] !== null) {
        out[k] = Array.isArray(nextSeen[k]) ? [...nextSeen[k]] : (isObj(nextSeen[k]) ? { ...nextSeen[k] } : nextSeen[k]);
      }
    }
  }
  return Object.keys(out).length ? out : null;
}

export function seenCheck(prevSeen, recoveredObs) {
  if (!isObj(prevSeen) || !recoveredObs) return { ok: true };
  if (Array.isArray(prevSeen.effects) && prevSeen.effects.length >= 2) {
    return { ok: false, hold: 'ambiguous-effects' };
  }
  if (prevSeen.taskId != null && recoveredObs.taskId !== prevSeen.taskId) return { ok: false, conflict: true };
  if (prevSeen.dispatchId != null && recoveredObs.dispatchId !== prevSeen.dispatchId) return { ok: false, conflict: true };
  if (prevSeen.followUpOf != null && recoveredObs.followUpOf !== prevSeen.followUpOf) return { ok: false, conflict: true };
  if (Array.isArray(prevSeen.effects) && prevSeen.effects.length === 1) {
    if (!recoveredObs.handle || recoveredObs.handle.id !== prevSeen.effects[0]) return { ok: false, conflict: true };
  }
  if ((prevSeen.mode === 'structured' || prevSeen.mode === 'terminal') && recoveredObs.handle && recoveredObs.handle.kind !== prevSeen.mode) {
    return { ok: false, conflict: true };
  }
  if (prevSeen.handle && (!recoveredObs.handle || workerKey(recoveredObs.handle) !== workerKey(prevSeen.handle))) {
    return { ok: false, conflict: true };
  }
  if (prevSeen.shownHandle && (!recoveredObs.handle || workerKey(recoveredObs.handle) !== workerKey(prevSeen.shownHandle))) {
    return { ok: false, conflict: true };
  }
  return { ok: true };
}

const JOURNAL_ALLOWED = {
  prepared: ['reserved'],
  reserved: ['observed', 'unknown', 'verified', 'unverified-paused', 'mismatch-stop', 'proven-not-launched'],
  unknown: ['observed', 'unknown', 'verified', 'unverified-paused', 'mismatch-stop', 'proven-not-launched'],
  'unverified-paused': ['observed', 'verified', 'unverified-paused', 'mismatch-stop'],
  observed: ['verified', 'continued-reference'],
};

// Scope (R5-J1): called ONLY for NEW-format start recovery writes whose prior status is 'unverified-paused'.
export function journalNext(prevStatus, proposedStatus, { prevHold = null, prevSeen = null } = {}) {
  if (JOURNAL_ALLOWED[prevStatus]?.includes(proposedStatus)) {
    return { action: 'write', status: proposedStatus };
  }
  if (prevStatus === 'unverified-paused' && proposedStatus === 'unknown') {
    return {
      action: 'write',
      status: 'unverified-paused',
      ...(prevHold ? { hold: prevHold } : {}),
      ...(prevSeen ? { seen: prevSeen } : {}),
      diagnostic: 'evidence-pending',
    };
  }
  return { action: 'wait', status: 'WAIT', detail: 'journal-guard' };
}

export function startRecord(e, intent, { ck = null, validateCk = null } = {}) {
  let requestId = null, requestIdSource = null;
  if (nonEmptyStr(e?.requestId) && !e.requestId.startsWith('local-')) {
    requestId = e.requestId;
    requestIdSource = 'remote';
  } else if (nonEmptyStr(intent?.requestId) && intent.requestId === 'local-' + e?.intentId) {
    requestId = intent.requestId;
    requestIdSource = 'local-intent';
  } else {
    return { error: 'GM3.checkpoint-shape' };
  }

  if (!isObj(e?.handle) || !['terminal', 'structured', 'chat'].includes(e.handle.kind) || !nonEmptyStr(e.handle.id)) {
    return { error: 'GM3.checkpoint-shape' };
  }
  const handle = { kind: e.handle.kind === 'structured' ? 'chat' : e.handle.kind, id: e.handle.id };
  if (!id(e.taskId) || !id(e.dispatchId) || !nonEmptyStr(e.model) || !nonEmptyStr(e.effort)) {
    return { error: 'GM3.checkpoint-shape' };
  }
  const modelEvidence = e.modelSource === 'receipt' ? 'receipt' : 'worker-show';
  const checkpointStart = {
    requestId,
    outcome: 'ready',
    taskId: e.taskId,
    dispatchId: e.dispatchId,
    handle,
    receiptModel: e.model,
    receiptEffort: e.effort,
    verified: true,
    modelEvidence,
  };

  if (ck && validateCk) {
    const next = structuredClone(ck);
    const row = next.roles?.find((r) => r.intentId === e.intentId);
    const si = next.startIntents?.find((i) => i.intentId === e.intentId);
    if (!row || !si) return { error: 'GM3.checkpoint-shape' };
    row.start = checkpointStart;
    row.status = 'running';
    si.outcome = 'ready';
    const errs = validateCk(next);
    if (errs.length) return { error: 'GM3.checkpoint-shape', errors: errs };
  }
  return { checkpointStart, requestIdSource };
}

export function readBinding({ index, kind, state = null, page = null, run, sha256: hash }) {
  return sha256(canonical({ index, kind, state, page, run, sha256: hash }));
}

export function acceptNotReserved(stdout, request) {
  if (typeof stdout !== 'string' || !stdout.endsWith('\n')) return false;
  const body = stdout.endsWith('\r\n') ? stdout.slice(0, -2) : stdout.slice(0, -1);
  if (!body.startsWith('{') || !body.endsWith('}') || body.includes('\n') || body.includes('\r')) return false;
  let o;
  try { o = JSON.parse(body); } catch { return false; }
  if (!isObj(o)) return false;
  if (o.status !== 'not-reserved' || o.reason !== 'GM3.no-reservation' || o.next !== 'check') return false;
  if (!nonEmptyStr(request?.intentId) || o.intentId !== request.intentId) return false;
  if (!nonEmptyStr(request?.runId)) return false;
  const ev = o.evidence;
  if (!isObj(ev) || ev.format !== 'NEW' || ev.fullRead !== true) return false;
  if (!isObj(ev.tasks) || !nonNegInt(ev.tasks.brief) || !nonNegInt(ev.tasks.full) || !nonNegInt(ev.tasks.after)) return false;
  if (ev.tasks.brief !== ev.tasks.full || ev.tasks.full !== ev.tasks.after) return false;
  if (ev.cardTasks !== 0 || ev.markerTasks !== 0) return false;
  if (!isObj(ev.listings)) return false;
  let sumPages = 0, sumRows = 0;
  const expectedSlots = [{ index: 0, kind: 'task-list-brief-before', state: null, page: null }];
  for (const s of FILTERS) {
    const l = ev.listings[s];
    if (!isObj(l) || !nonNegInt(l.total) || !nonNegInt(l.pages) || l.pages < 1 || l.pages > 4 || !nonNegInt(l.rows) || l.rows !== l.total) {
      return false;
    }
    if (l.total === 0 && l.pages !== 1) return false;
    for (let p = 1; p <= l.pages; p++) {
      expectedSlots.push({ index: expectedSlots.length, kind: 'worker-list', state: s, page: p });
    }
    sumPages += l.pages;
    sumRows += l.rows;
  }
  // Hotfix 2 Card A (D8, DESIGN 4.3): fullIndex = 1 + P, optional released pages follow it.
  const fullIndex = expectedSlots.length;
  expectedSlots.push({ index: fullIndex, kind: 'task-list-full', state: null, page: null });
  let relPages = 0;
  if (has(ev, 'released')) {
    const rel = ev.released;
    if (ev.tasks.brief === 0) return false;
    if (!isObj(rel) || !nonNegInt(rel.total) || !nonNegInt(rel.pages) || rel.pages < 1 || rel.pages > 4 ||
        !nonNegInt(rel.rows) || rel.rows !== rel.total) return false;
    if (rel.total === 0 && rel.pages !== 1) return false;
    relPages = rel.pages;
    for (let p = 1; p <= relPages; p++) {
      expectedSlots.push({ index: expectedSlots.length, kind: 'worker-list-released', state: 'released', page: p });
    }
  }
  expectedSlots.push({ index: expectedSlots.length, kind: 'task-list-brief-after', state: null, page: null });
  if (has(ev, 'history')) {
    const h = ev.history, keys = ['attributed', 'idleBlocked', 'importLinks', 'retainedUnrelated', 'siblings'];
    if (!isObj(h) || !Object.keys(h).every((k) => keys.includes(k)) || !keys.every((k) => has(h, k))) return false;
    if (!['attributed', 'idleBlocked', 'importLinks', 'retainedUnrelated'].every((k) => nonNegInt(h[k]))) return false;
    if (h.siblings !== null && !hex64(h.siblings)) return false;
  }
  if (ev.tasks.brief === 0 && (sumRows !== 0 || sumPages !== 5)) return false;
  if (!Array.isArray(o.reads) || !o.reads.length || !o.reads.every(hex64)) return false;
  if (!nonNegInt(ev.calls) || o.reads.length !== ev.calls) return false;
  if (has(ev, 'shows') && ev.shows !== 0) return false;
  if (ev.tasks.brief === 0) {
    if (ev.calls !== 8) return false;
  } else if (ev.calls !== sumPages + 3 + relPages) {
    return false;
  }
  if (!Array.isArray(ev.readLog) || ev.readLog.length !== o.reads.length || ev.readLog.length !== expectedSlots.length) {
    return false;
  }
  const byStateHashes = new Map(), relHashes = [];
  for (let i = 0; i < expectedSlots.length; i++) {
    const exp = expectedSlots[i];
    const entry = ev.readLog[i];
    if (!isObj(entry) || entry.index !== exp.index || entry.kind !== exp.kind || entry.state !== exp.state || entry.page !== exp.page) {
      return false;
    }
    if (!hex64(entry.sha256) || entry.sha256 !== o.reads[i]) return false;
    const expectedBind = readBinding({ index: exp.index, kind: exp.kind, state: exp.state, page: exp.page, run: request.runId, sha256: o.reads[i] });
    if (!hex64(entry.binding) || entry.binding !== expectedBind) return false;
    if (exp.kind === 'worker-list') {
      if (!byStateHashes.has(exp.state)) byStateHashes.set(exp.state, []);
      byStateHashes.get(exp.state).push(entry.sha256);
    }
    if (exp.kind === 'worker-list-released') relHashes.push(entry.sha256);
  }
  const last = o.reads.length - 1;
  const briefHashes = new Set([o.reads[0], o.reads[last]]);
  const fullHash = o.reads[fullIndex];
  if (briefHashes.has(fullHash)) return false;
  for (let i = 1; i < last; i++) {
    const h = o.reads[i];
    if (briefHashes.has(h) || (i !== fullIndex && h === fullHash)) return false;
  }
  for (const [, stateHashes] of byStateHashes) {
    if (stateHashes.length > 1 && new Set(stateHashes).size !== stateHashes.length) return false;
  }
  if (new Set(relHashes).size !== relHashes.length) return false;
  return true;
}

export function allowConfigUpdate({ prevBytes, prevConfig = null, nextConfig, expectedConfigSha256 }) {
  if (!expectedConfigSha256 || !hex64(expectedConfigSha256)) return { ok: false, reason: 'config-hash-invalid' };
  if (prevBytes == null || sha256(prevBytes) !== expectedConfigSha256) return { ok: false, reason: 'config-hash-mismatch' };
  let parsedPrev;
  try { parsedPrev = JSON.parse(Buffer.isBuffer(prevBytes) ? prevBytes.toString('utf8') : String(prevBytes)); } catch { return { ok: false, reason: 'config-parse' }; }
  if (!isObj(parsedPrev) || !isObj(nextConfig)) return { ok: false, reason: 'config-shape' };
  if (prevConfig !== null && prevConfig !== undefined) {
    if (!isObj(prevConfig) || canonical(prevConfig) !== canonical(parsedPrev)) return { ok: false, reason: 'config-prev-mismatch' };
  }
  if (!isObj(parsedPrev.install) || !isObj(nextConfig.install) || !nonEmptyStr(parsedPrev.install.installId) || !nonEmptyStr(nextConfig.install.installId)) {
    return { ok: false, reason: 'config-install-id' };
  }
  const a = structuredClone(parsedPrev), b = structuredClone(nextConfig);
  delete a.install.installId;
  delete b.install.installId;
  if (canonical(a) !== canonical(b)) return { ok: false, reason: 'config-diff-exceeds-installId' };
  return { ok: true };
}
