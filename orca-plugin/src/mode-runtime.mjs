// v3.8.0 runtime settings and session registry of the installed GMMP modes. Both live in <orcaHome>/.gmmp-runtime/, outside every mode folder and
// every pack, so a change never breaks a seal (GM3PIN) or an approved plan:
//   <modeId>.json   numbers and provider switches of one mode      sessions.json   which Orca session has which mode
// Rules: no file means the defaults, and reading never creates anything. A file is used as a whole or not at all: an unreadable one stops new
// assignments only (hold), and work that already runs goes on with the defaults. A session counts as on only when everything about it is proven.
// No function here throws for a bad file, path or name; a refusal is {ok: false, code}. Synchronous, Node built-ins only.
// The plugin of P4 takes this file unchanged, with the five files it imports; the two schemas are therefore part of the code (SCHEMAS).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { withGuard } from './guard.mjs';
import { replaceInDir, moveNew, tryFsId } from './fsx.mjs';
import { validate } from './schema-lite.mjs';
import { isAbs, hasDotSegment, checkWrite, joinP, fwd } from './paths.mjs';
import { hashCanonical } from './canonical-json.mjs';

export const RUNTIME_DIR = '.gmmp-runtime', SESSIONS_FILE = 'sessions.json', RETENTION_DAYS = 30;
// version 2 of the runtime settings (v3.8.1) is version 1 with card caps. It is written only for a file that holds caps, so v3.8.0 reads every other file
// and answers "newer" to that one: it then asks for an update and never for a reset
const OWNER = 'gmmp-v3', VERSION = 1, NEWEST = { runtime: 2, sessions: 1 }, DAY = 86400000, LIMIT = { runtime: 65536, sessions: 4194304 };
/** The same content as schemas/mode-runtime.schema.json and schemas/mode-sessions.schema.json (test V380-01). */
export const SCHEMAS = {
  runtime: {"$schema":"https://json-schema.org/draft/2020-12/schema","title":"mode-runtime (gmmp v3.8.0)","description":"Runtime settings of one installed GMMP mode. Every item under overrides and providers is optional; a missing item means the default.","type":"object","additionalProperties":false,"required":["schemaVersion","owner","modeId","revision","updatedAt"],"properties":{"schemaVersion":{"enum":[1,2]},"owner":{"const":"gmmp-v3"},"modeId":{"$ref":"#/$defs/modeId"},"revision":{"type":"integer","minimum":1,"maximum":9007199254740991},"updatedAt":{"$ref":"#/$defs/iso"},"overrides":{"type":"object","additionalProperties":false,"properties":{"parallel":{"type":"object","additionalProperties":false,"properties":{"levels":{"type":"object","additionalProperties":false,"required":["1","2","3"],"properties":{"1":{"$ref":"#/$defs/percent"},"2":{"$ref":"#/$defs/percent"},"3":{"$ref":"#/$defs/percent"}}},"maxConcurrent":{"type":"object","additionalProperties":false,"required":["1","2","3"],"properties":{"1":{"$ref":"#/$defs/cardCap"},"2":{"$ref":"#/$defs/cardCap"},"3":{"$ref":"#/$defs/cardCap"}}},"activeLevel":{"type":"integer","enum":[1,2,3]},"activeLevelAt":{"$ref":"#/$defs/iso"}},"allOf":[{"if":{"required":["activeLevel"]},"then":{"required":["activeLevelAt"]}},{"if":{"required":["activeLevelAt"]},"then":{"required":["activeLevel"]}}]},"skillSplitAt":{"type":"integer","minimum":4,"maximum":12},"fix":{"type":"object","additionalProperties":false,"properties":{"escalateAt":{"type":"integer","minimum":1,"maximum":4},"stopAt":{"type":"integer","minimum":1,"maximum":4}}},"fence":{"type":"object","additionalProperties":false,"properties":{"gapSeconds":{"type":"integer","minimum":5,"maximum":60}}}}},"providers":{"type":"object","maxProperties":12,"propertyNames":{"type":"string","pattern":"^(?!(?:constructor|prototype)$)[a-z][a-z0-9-]{0,31}$"},"additionalProperties":{"$ref":"#/$defs/providerSwitch"}}},"allOf":[{"if":{"properties":{"schemaVersion":{"const":1}}},"then":{"properties":{"overrides":{"properties":{"parallel":{"properties":{"maxConcurrent":false}}}}}}}],"$defs":{"iso":{"type":"string","pattern":"^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d\\.\\d{3}Z$"},"modeId":{"type":"string","pattern":"^[a-z][a-z0-9-]{1,30}[a-z0-9]$"},"providerSwitch":{"type":"object","additionalProperties":false,"required":["enabled","changedAt"],"properties":{"enabled":{"type":"boolean"},"changedAt":{"$ref":"#/$defs/iso"}}},"percent":{"type":"integer","minimum":0,"maximum":100},"cardCap":{"type":["integer","null"],"minimum":1,"maximum":20}}},
  sessions: {"$schema":"https://json-schema.org/draft/2020-12/schema","title":"mode-sessions (gmmp v3.8.0)","description":"Which Orca session has which GMMP mode. The file stays on this computer: worktreeId contains a local path.","type":"object","additionalProperties":false,"required":["schemaVersion","owner","revision","sessions"],"properties":{"schemaVersion":{"const":1},"owner":{"const":"gmmp-v3"},"revision":{"type":"integer","minimum":1,"maximum":9007199254740991},"sessions":{"type":"array","items":{"$ref":"#/$defs/session"}}},"$defs":{"iso":{"type":"string","pattern":"^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d\\.\\d{3}Z$"},"modeId":{"type":"string","pattern":"^[a-z][a-z0-9-]{1,30}[a-z0-9]$"},"session":{"type":"object","additionalProperties":false,"required":["orcaSessionId","paneKey","agentType","worktreeId","modeId","registeredAt","updatedAt","state","source","endedReason"],"properties":{"orcaSessionId":{"type":"string","pattern":"^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$"},"paneKey":{"type":"string","pattern":"^[0-9A-Za-z][0-9A-Za-z._:-]{0,255}$"},"agentType":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,31}$"},"worktreeId":{"type":"string","minLength":1,"maxLength":1024,"pattern":"^[^\\u0000-\\u001f\\u007f]+$"},"modeId":{"$ref":"#/$defs/modeId"},"registeredAt":{"$ref":"#/$defs/iso"},"updatedAt":{"$ref":"#/$defs/iso"},"state":{"enum":["requested","active","ended"]},"source":{"enum":["plugin","skill","dispatch"]},"endedReason":{"enum":["user-off","provider-changed","session-changed","mode-missing",null]}},"allOf":[{"if":{"properties":{"state":{"const":"ended"}}},"then":{"properties":{"endedReason":{"enum":["user-off","provider-changed","session-changed","mode-missing"]}}}},{"if":{"properties":{"state":{"enum":["requested","active"]}}},"then":{"properties":{"endedReason":{"type":"null"}}}}]}}},
};
/** What every GMMP mode uses when nothing is saved. maxConcurrent: how many independent cards may run at once per level; null is no cap. */
export const DEFAULTS = Object.freeze({ parallel: Object.freeze({ levels: Object.freeze({ 1: 75, 2: 50, 3: 25 }), maxConcurrent: Object.freeze({ 1: 2, 2: 3, 3: null }), activeLevel: 2 }), skillSplitAt: 8, fix: Object.freeze({ escalateAt: 2, stopAt: 2 }), fence: Object.freeze({ gapSeconds: 5 }) });
export const HOLD_TEXT = Object.freeze({
  corrupt: '설정 파일을 읽을 수 없어 새 배정을 멈췄습니다. 하던 작업의 확인은 계속합니다. 기본값으로 되돌리면 다시 배정할 수 있습니다.',
  'newer-schema': '더 새로운 GMMP가 저장한 설정이라 새 배정을 멈췄습니다. 하던 작업의 확인은 계속합니다. GMMP를 업데이트하세요.',
});

// ---------------- small helpers ----------------
const no = (code, more) => ({ ok: false, code, ...more });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nap = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
// win32 answers with these for a few milliseconds while another process renames, scans or removes the same file
const BRIEF = new Set(['EPERM', 'EACCES', 'EBUSY']), TRIES = 40, STEP_MS = 10;
/** A text of the fixed form YYYY-MM-DDTHH:MM:SS.mmmZ that names a real day; the order of two such texts is their order in time. */
const realDate = (s) => { const t = Date.parse(s); return Number.isFinite(t) && new Date(t).toISOString() === s; };
const later = (a, b) => (a > b ? a : b);
const MODE_ID = new RegExp(SCHEMAS.runtime.$defs.modeId.pattern), ISO = new RegExp(SCHEMAS.runtime.$defs.iso.pattern);
// sessions.json is the registry; the others are device names on Windows. A mode with such a name works with the defaults and cannot save.
const RESERVED = /^(?:sessions|con|prn|aux|nul|com\d|lpt\d)$/;

// ---------------- reading ----------------
/** The folder for one Orca home: {state: 'absent' | 'ready' | 'bad', dir, reason}. A link in its place is refused, never followed. */
function folder(orcaHome) {
  if (typeof orcaHome !== 'string' || !isAbs(orcaHome) || hasDotSegment(orcaHome) || /[\x00-\x1f]/.test(orcaHome)) return { state: 'bad', reason: 'orca-home' };
  const dir = joinP(fwd(orcaHome), RUNTIME_DIR);
  try {
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink()) return { state: 'bad', dir, reason: 'link-refused' };
    return st.isDirectory() ? { state: 'ready', dir } : { state: 'bad', dir, reason: 'not-a-folder' };
  } catch (e) { return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? { state: 'absent', dir } : { state: 'bad', dir, reason: 'unreadable' }; }
}
function readRaw(file, limit) {
  for (let i = 1; ; i++) {
    try {
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink()) return { reason: 'link-refused' };
      if (!st.isFile()) return { reason: 'not-a-file' };
      if (st.size > limit) return { reason: 'too-large' };
      return { raw: fs.readFileSync(file) };
    } catch (e) {
      if (e.code === 'ENOENT') return { raw: null };
      if (!BRIEF.has(e.code) || i >= TRIES) return { reason: 'unreadable' };
      nap(STEP_MS);
    }
  }
}
/** What the schema cannot say about a document that fits it, or null. */
function runtimeProblem(doc, modeId) {
  const p = doc.overrides?.parallel, L = p?.levels;
  if (doc.modeId !== modeId) return 'wrong-mode';
  if (![doc.updatedAt, p?.activeLevelAt, ...Object.values(doc.providers ?? {}).map((x) => x.changedAt)].every((s) => s === undefined || realDate(s))) return 'date';
  return L && !(L[1] > L[2] && L[2] > L[3]) ? 'level-order' : null;
}
function sessionsProblem(doc) {
  if (!doc.sessions.every((r) => realDate(r.registeredAt) && realDate(r.updatedAt))) return 'date';
  if (doc.sessions.some((r) => r.updatedAt < r.registeredAt)) return 'time-order';
  return new Set(doc.sessions.map((r) => r.orcaSessionId)).size === doc.sessions.length ? null : 'duplicate-session';
}
/** Why a document is not acceptable, or null. */
function problemOf(kind, doc, modeId) {
  if (validate(SCHEMAS[kind], doc).length) return 'schema';
  return kind === 'runtime' ? runtimeProblem(doc, modeId) : sessionsProblem(doc);
}
/** {status: 'absent' | 'ok' | 'corrupt' | 'newer-schema', reason, revision, doc, raw}. */
function load(orcaHome, kind, modeId) {
  const out = (status, reason = null, more) => ({ status, reason, revision: 0, doc: null, raw: null, ...more });
  const at = folder(orcaHome);
  if (at.state !== 'ready') return at.state === 'absent' ? out('absent') : out('corrupt', at.reason);
  const { raw, reason } = readRaw(joinP(at.dir, kind === 'runtime' ? modeId + '.json' : SESSIONS_FILE), LIMIT[kind]);
  if (reason) return out('corrupt', reason);
  if (raw === null) return out('absent');
  let doc;
  try { doc = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw)); } catch { return out('corrupt', 'not-json', { raw }); }
  // before the schema: a file of a later GMMP is not damaged, and its owner is told to update instead of to reset
  if (isObj(doc) && doc.owner === OWNER && Number.isSafeInteger(doc.schemaVersion) && doc.schemaVersion > NEWEST[kind]) return out('newer-schema', 'newer-schema', { raw });
  const bad = problemOf(kind, doc, modeId);
  return bad ? out('corrupt', bad, { raw }) : out('ok', null, { revision: doc.revision, doc, raw });
}
const shown = ({ raw, ...rest }) => rest;

// ---------------- writing ----------------
/** The guardId in the lock file p, or null. Asks again while Windows refuses for a moment, and never reads a link. */
const guardOf = (p) => { try { return JSON.parse(readRaw(p, LIMIT.runtime).raw).guardId ?? null; } catch { return null; } };
/** Removes the lock file p of this process (mine: its guardId). A scanner can keep it from being removed for a moment, and a program that goes on
 *  running must not lock itself out. */
const release = (p, mine) => { for (let i = 0; mine && i < TRIES && guardOf(p) === mine; i++) { try { fs.unlinkSync(p); } catch { nap(STEP_MS); } } };
/** Has the lock file p no holder any more? Yes when the program it names is dead, or when it has had no complete name for more than ten seconds (the
 *  program died between creating and filling it). Only a plain file counts; a link is neither read nor removed. For the lock itself a dead holder
 *  with a name is the business of guard.mjs, which removes it under the '.break' file. */
function stale(p) {
  const { raw } = readRaw(p, LIMIT.runtime);
  if (!raw) return false;
  let g = null;
  try { g = JSON.parse(raw); } catch { /* no name */ }
  if (!isObj(g) || typeof g.guardId !== 'string' || typeof g.pid !== 'number' || typeof g.host !== 'string') return Math.abs(Date.now() - fs.lstatSync(p).mtimeMs) > 10000;
  if (p.endsWith('.guard') || g.host !== os.hostname()) return false;
  try { process.kill(g.pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}
/** Removes those of the lock files that are stale; true when at least one went. */
const clear = (...files) => files.filter((p) => { try { if (!stale(p)) return false; fs.unlinkSync(p); return true; } catch { return false; } }).length > 0;
/** Runs fn while this process holds the helper lock p. What fn answered counts even when Windows refuses for a moment to remove p afterwards.
 *  null: the lock was not free in time. */
function under(p, timeoutMs, fn) {
  let out = null, mine = null;
  try { withGuard(p, () => { mine = guardOf(p); out = fn(); }, { timeoutMs }); } catch { /* not free in time, or p could not be removed yet */ }
  release(p, mine);
  return out;
}
/** Removes what a crash at the wrong moment leaves and guard.mjs never removes: a lock file without a name, and a '.break' file of a dead program. Every
 *  sweeper holds the '.sweep' file and looks again under it, so a lock that has a live holder, or that is less than ten seconds old and has no name
 *  yet, stays. A sweeper can die as well. Its '.sweep' file therefore goes first, under the same '.break' file that guard.mjs uses for it.
 *  True when the lock can be tried again. */
function sweep(guard) {
  const lock = guard + '.sweep';
  clear(lock + '.break');
  under(lock + '.break', 100, () => clear(lock));
  return under(lock, 500, () => clear(guard + '.break', guard));
}
/** Runs fn({dir, put}) while this process alone may write leaf. Creates the folder, but only inside an Orca home that exists. put(doc, before)
 *  replaces the file in one step (temporary file, fsync, rename) and refuses when its bytes are no longer the ones in before. */
function locked(orcaHome, leaf, fn, timeoutMs) {
  let at = folder(orcaHome);
  if (at.state === 'bad') return no(at.reason);
  const scope = checkWrite(at.dir, 'dir');
  if (!scope.path) return no('write-refused');
  if (at.state === 'absent') {
    try { fs.mkdirSync(at.dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') return no(e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'orca-home' : 'write-failed'); }
    at = folder(orcaHome);
    if (at.state !== 'ready') return no(at.reason ?? 'write-failed');
  }
  const dir = scope.path, id = tryFsId(dir, { link: true }), guard = joinP(dir, '.' + leaf + '.guard'), t0 = Date.now();
  const same = () => { const now = tryFsId(dir, { link: true }); return !!id && !!now && now.dev === id.dev && now.ino === id.ino && folder(orcaHome).state === 'ready'; };
  const put = (doc, before) => {
    // only the holder of the lock has temporary files, so any that is left belongs to a writer that died. The helper files of a dead sweeper or breaker go
    // as well: they protect the removal of the lock, and nobody may remove it while this process holds it
    for (const n of fs.readdirSync(dir)) {
      const end = n.startsWith('.' + leaf + '.') ? n.slice(leaf.length + 2) : '';
      if (/^[0-9a-f]{16}\.tmp$/.test(end)) { try { fs.unlinkSync(joinP(dir, n)); } catch { /* the next writer tries again */ } }
      if (/^guard(?:\.sweep|\.break)+$/.test(end)) clear(joinP(dir, n));
    }
    const unchanged = () => { const now = readRaw(joinP(dir, leaf), Infinity).raw; return before === null ? now === null : !!now && now.equals(before); };
    // on a busy computer another program can hold the old file open for longer than one call waits; nothing was replaced then, so it is safe to go on trying
    for (const until = Date.now() + timeoutMs; ;) {
      const r = replaceInDir(dir, leaf, Buffer.from(JSON.stringify(doc, null, 2) + '\n'), () => (!same() ? { code: 'write-failed' } : unchanged() ? null : { code: 'conflict' }), { cleanupOk: same });
      if (r.ok) return null;
      if (r.finding.code === 'conflict') return no('conflict');
      if (r.leftover.length || Date.now() >= until || !same()) return no('write-failed');
    }
  };
  let out = null, mine = null, swept = false;
  for (;;) {
    try {
      withGuard(guard, () => { mine = guardOf(guard); try { out = same() ? fn({ dir, put }) : no('write-failed'); } catch { out = no('write-failed'); } }, { timeoutMs });
    } catch (e) {
      if (!out && BRIEF.has(e.code) && Date.now() - t0 < timeoutMs) { nap(STEP_MS); continue; } // the lock file is just being removed by its last owner
      if (!out && !swept && (e.code === 'EGUARDBUSY' || e.code === 'EGUARDSTALE')) { swept = true; if (sweep(guard)) continue; }
      out ??= no(e.code === 'EGUARDBUSY' ? 'busy' : e.code === 'EGUARDSTALE' ? 'lock-stale' : 'write-failed');
    }
    break;
  }
  release(guard, mine);
  return out;
}
const refusal = (cur) => (cur.status === 'corrupt' ? no('corrupt', { reason: cur.reason, latest: shown(cur) }) : cur.status === 'newer-schema' ? no('newer-schema', { latest: shown(cur) }) : null);
/** The next document in a plain copy, or a refusal: nothing that load() would not accept is ever written. */
function draft(kind, body, modeId) {
  let doc;
  try { doc = JSON.parse(JSON.stringify(body)); } catch { return no('invalid', { reason: 'not-json' }); }
  const bad = problemOf(kind, doc, modeId) ?? (Buffer.byteLength(JSON.stringify(doc, null, 2)) >= LIMIT[kind] ? 'too-large' : null);
  return bad ? no('invalid', { reason: bad }) : { ok: true, doc };
}
/** Saves body(revision) when the file still has the revision the caller has seen (0: no file); otherwise {code: 'conflict', latest}. */
function save(orcaHome, kind, modeId, revision, body, timeoutMs) {
  if (!Number.isSafeInteger(revision) || revision < 0) return no('invalid', { reason: 'revision' });
  const next = draft(kind, body(revision + 1), modeId);
  if (!next.ok) return next;
  const check = () => { const cur = load(orcaHome, kind, modeId), bad = refusal(cur) ?? (cur.revision === revision ? null : no('conflict', { latest: shown(cur) })); return bad ? { bad } : { cur }; };
  const early = check(); // a refusal that is already certain creates no folder
  if (early.bad) return early.bad;
  return locked(orcaHome, kind === 'runtime' ? modeId + '.json' : SESSIONS_FILE, ({ put }) => {
    const { bad, cur } = check();
    if (bad) return bad;
    const failed = put(next.doc, cur.raw);
    if (failed) return failed.code === 'conflict' ? { ...failed, latest: shown(load(orcaHome, kind, modeId)) } : failed;
    return { ok: true, revision: next.doc.revision, doc: next.doc };
  }, timeoutMs);
}
/** Moves a damaged file aside, under a new name next to it, and starts again with an empty document. Nothing is deleted. The new revision is the
 *  time in milliseconds: a page that still shows a revision from before the damage can then never save over what comes after it. */
function reset(orcaHome, kind, modeId, now, timeoutMs) {
  const bad = (cur) => (cur.status === 'corrupt' ? null : cur.status === 'newer-schema' ? no('newer-schema', { latest: shown(cur) }) : no('not-corrupt', { latest: shown(cur) }));
  const leaf = kind === 'runtime' ? modeId + '.json' : SESSIONS_FILE, early = bad(load(orcaHome, kind, modeId));
  if (early) return early;
  const head = { schemaVersion: VERSION, owner: OWNER }, at = now.toISOString();
  const next = draft(kind, kind === 'runtime' ? { ...head, modeId, revision: now.getTime(), updatedAt: at } : { ...head, revision: now.getTime(), sessions: [] }, modeId);
  if (!next.ok) return next;
  return locked(orcaHome, leaf, ({ dir, put }) => {
    const again = bad(load(orcaHome, kind, modeId));
    if (again) return again;
    const kept = leaf.slice(0, -5) + '.corrupt-' + at.replace(/[-:.]/g, '') + '-' + crypto.randomBytes(4).toString('hex') + '.json';
    try { moveNew(joinP(dir, leaf), joinP(dir, kept), { parents: false }); } catch { return no('not-movable'); } // a link or a folder: a person decides
    return put(next.doc, null) ?? { ok: true, revision: next.doc.revision, doc: next.doc, kept };
  }, timeoutMs);
}

// ---------------- runtime settings ----------------
const nameProblem = (modeId) => (typeof modeId !== 'string' || !MODE_ID.test(modeId) ? 'mode-id' : RESERVED.test(modeId) ? 'reserved-name' : null);
/** {status: 'absent' | 'ok' | 'corrupt' | 'newer-schema', reason, revision, doc}. revision is 0 when there is no usable file. */
export function loadRuntime({ orcaHome, modeId }) {
  const bad = nameProblem(modeId);
  if (bad) return { status: bad === 'mode-id' ? 'corrupt' : 'absent', reason: bad, revision: 0, doc: null };
  return shown(load(orcaHome, 'runtime', modeId));
}
/** The parallel level in force: the later choice of the one said in the conversation (text of parallel.json, null: no file; setAt is new in v3.8.0,
 *  a file without it is the oldest) and the one from the panel (overrides.parallel). At the same millisecond the panel counts. A damaged
 *  parallel.json gives level null, as v3.7.7 refuses it: the user picks the level again. */
export function effectiveParallelLevel({ parallelText = null, overrides = null } = {}) {
  const panel = overrides?.parallel?.activeLevel, panelAt = overrides?.parallel?.activeLevelAt ?? '';
  if (parallelText !== null) {
    let said = null;
    try { said = JSON.parse(parallelText); } catch { /* refused below */ }
    const dated = isObj(said) && Object.hasOwn(said, 'setAt'), at = dated ? said.setAt : '';
    if (!isObj(said) || ![1, 2, 3].includes(said.level) || (dated && !(typeof at === 'string' && ISO.test(at) && realDate(at)))) return { level: null, source: null, reason: 'parallel-file' };
    if (panel === undefined || at > panelAt) return { level: said.level, source: 'conversation', reason: null };
  }
  return panel === undefined ? { level: DEFAULTS.parallel.activeLevel, source: 'default', reason: null } : { level: panel, source: 'panel', reason: null };
}
const LEVELS = [1, 2, 3], sameCaps = (caps) => LEVELS.every((n) => caps[n] === DEFAULTS.parallel.maxConcurrent[n]);
/** The same overrides without card caps; a parallel block that is then empty goes as well. */
const withoutCaps = ({ parallel: { maxConcurrent, ...parallel }, ...rest }) => (Object.keys(parallel).length ? { ...rest, parallel } : rest);
/** The settings to work with. hold: true means no new assignment (message says why); checks of running work go on with values, which are then the
 *  plain defaults and never single entries of the refused file. hash names the settings in force for the record of an assignment; it is null
 *  while there is nothing to assign with. values.parallel.activeMaxConcurrent is the card cap of the level in force (null: no cap); it is missing
 *  while the level itself is not known (activeLevel null), so that a damaged level never reads as "no cap". */
export function resolveRuntime({ orcaHome, modeId, parallelText = null }) {
  const cur = loadRuntime({ orcaHome, modeId }), hold = cur.status === 'corrupt' || cur.status === 'newer-schema';
  const o = cur.doc?.overrides ?? {}, lv = o.parallel?.levels ?? DEFAULTS.parallel.levels, caps = o.parallel?.maxConcurrent ?? DEFAULTS.parallel.maxConcurrent, pick = effectiveParallelLevel({ parallelText, overrides: o });
  const values = {
    parallel: { levels: { 1: lv[1], 2: lv[2], 3: lv[3] }, maxConcurrent: { 1: caps[1], 2: caps[2], 3: caps[3] }, activeLevel: pick.level, ...(pick.level === null ? {} : { activeMaxConcurrent: caps[pick.level] }) },
    skillSplitAt: o.skillSplitAt ?? DEFAULTS.skillSplitAt,
    fix: { escalateAt: o.fix?.escalateAt ?? DEFAULTS.fix.escalateAt, stopAt: o.fix?.stopAt ?? DEFAULTS.fix.stopAt },
    fence: { gapSeconds: o.fence?.gapSeconds ?? DEFAULTS.fence.gapSeconds },
  };
  const overridden = [['parallel.levels', o.parallel?.levels], ['parallel.maxConcurrent', sameCaps(caps) ? undefined : caps], ['parallel.activeLevel', o.parallel?.activeLevel], ['skillSplitAt', o.skillSplitAt], ['fix.escalateAt', o.fix?.escalateAt], ['fix.stopAt', o.fix?.stopAt],
    ['fence.gapSeconds', o.fence?.gapSeconds]].filter(([, v]) => v !== undefined).map(([k]) => k);
  const providersOff = Object.entries(cur.doc?.providers ?? {}).filter(([, p]) => !p.enabled).map(([k]) => k).sort();
  return { modeId: nameProblem(modeId) === 'mode-id' ? null : modeId, status: cur.status, reason: cur.reason, hold, message: hold ? HOLD_TEXT[cur.status] : null, revision: cur.revision,
    values, parallelSource: pick.source, parallelReason: pick.reason, overridden, providersOff, hash: hold || pick.level === null ? null : hashCanonical({ v: VERSION, modeId, values, providersOff }) };
}
/** Replaces the settings of a mode as a whole. overrides and providers have the form of the schema and hold only what differs from the defaults;
 *  leaving an entry out sets it back. revision is the one the caller has shown (0: no file). {ok: true, revision, doc} or {ok: false, code}:
 *  conflict (with latest), corrupt, newer-schema, invalid, busy, lock-stale, write-refused, write-failed or the reason a path or name is refused.
 *  v3.8.1: card caps that equal the defaults are not written, so the file stays one that v3.8.0 reads. The caller does not offer other caps for a mode
 *  that is older than v3.8.1 (packVersion of listInstalledModes). */
export function saveRuntime({ orcaHome, modeId, revision, overrides = {}, providers = {}, now = new Date(), timeoutMs = 3000 }) {
  const bad = nameProblem(modeId);
  if (bad) return no(bad);
  const caps = overrides?.parallel?.maxConcurrent;
  // checked as given: JSON writes NaN and Infinity as null, and null means no cap here
  if (isObj(caps) && validate({ ...SCHEMAS.runtime.properties.overrides.properties.parallel.properties.maxConcurrent, $defs: SCHEMAS.runtime.$defs }, caps).length) return no('invalid', { reason: 'schema' });
  const kept = isObj(caps) && sameCaps(caps) ? withoutCaps(overrides) : overrides, schemaVersion = kept?.parallel?.maxConcurrent === undefined ? VERSION : NEWEST.runtime;
  const some = (k, v) => (isObj(v) && !Object.keys(v).length ? {} : { [k]: v });
  return save(orcaHome, 'runtime', modeId, revision, (n) => ({ schemaVersion, owner: OWNER, modeId, revision: n, updatedAt: now.toISOString(), ...some('overrides', kept), ...some('providers', providers) }), timeoutMs);
}
/** Back to the defaults, only for a damaged file, which is kept under the name in kept. A file of a later GMMP is never touched. */
export function resetCorruptRuntime({ orcaHome, modeId, now = new Date(), timeoutMs = 3000 }) {
  const bad = nameProblem(modeId);
  return bad ? no(bad) : reset(orcaHome, 'runtime', modeId, now, timeoutMs);
}

// ---------------- the live sessions ----------------
const token = (re) => (v) => (typeof v === 'string' && re.test(v) ? v : null);
const P = SCHEMAS.sessions.$defs.session.properties;
const idOf = token(new RegExp(P.orcaSessionId.pattern)), paneOf = token(new RegExp(P.paneKey.pattern)), aiOf = token(new RegExp(P.agentType.pattern));
const treeOf = (v) => (typeof v === 'string' && v.length <= P.worktreeId.maxLength && new RegExp(P.worktreeId.pattern).test(v) ? v : null);
const addressOf = token(/^(?:orca_session_id:|term_)[0-9A-Za-z._-]{1,128}$/), stateOf = token(/^[a-z]{1,20}$/), WORKER = /^gmmp \S+ \S+$/;
/** The answer of "orca worktree ps --json" (its text or the parsed object; null when the command failed) cut down to what is needed: prompts, replies,
 *  names and titles are dropped here and go nowhere. takenAt is the time just before Orca was asked. complete is true only for a whole list. */
export function readSnapshot(answer, { takenAt }) {
  const none = (reason) => ({ complete: false, reason, takenAt: takenAt.toISOString(), sessions: [] });
  let a = answer;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return none('list-unreadable'); } }
  if (!isObj(a) || a.ok !== true || !isObj(a.result)) return none('list-failed');
  const trees = a.result.worktrees;
  if (a.result.truncated !== false || !Array.isArray(trees) || !trees.every((w) => isObj(w) && (w.agents === undefined || (Array.isArray(w.agents) && w.agents.every(isObj))))) return none('list-partial');
  const sessions = trees.flatMap((w) => (w.agents ?? []).map((g) => ({
    orcaSessionId: idOf(g.orcaSessionId), paneKey: paneOf(g.paneKey), agentType: aiOf(g.agentType), worktreeId: treeOf(w.worktreeId), address: addressOf(g.address),
    status: stateOf(g.state), parentPaneKey: paneOf(g.parentPaneKey), worker: typeof g.taskTitle === 'string' && WORKER.test(g.taskTitle),
  })));
  // one session listed with two different AIs proves neither of them
  for (const s of sessions) if (s.orcaSessionId && sessions.some((x) => x.orcaSessionId === s.orcaSessionId && x.agentType !== s.agentType)) s.clash = true;
  return { complete: true, reason: null, takenAt: takenAt.toISOString(), sessions: sessions.map(({ clash, ...s }) => (clash ? { ...s, agentType: null } : s)) };
}
/** The sessions that started GMMP workers ("gmmp <card> <intent>"), found through the pane that started each worker, with their number of workers. A
 *  worker is never one of them. This is a hint for sessions without a record ("seems to work with GMMP"), never a proof that a mode is on. */
export function discoverParentCoordinatorSessions(snapshot) {
  if (!snapshot.complete) return [];
  const found = new Map();
  for (const w of snapshot.sessions) {
    const boss = w.worker && w.parentPaneKey ? snapshot.sessions.find((s) => s.paneKey === w.parentPaneKey) : null;
    if (boss && !boss.worker) found.set(boss, (found.get(boss) ?? 0) + 1);
  }
  return [...found].map(([s, workers]) => ({ ...s, workers }));
}
const SEMVER = /^(?=.{5,64}$)(?:0|[1-9]\d{0,15})(?:\.(?:0|[1-9]\d{0,15})){2}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
/** The GMMP modes below an Orca home, [{modeId, displayName, packVersion}], or null when the home cannot be read. Links and names with a dot are passed
 *  over. packVersion is null when it is no version or when config.json is a link: the mode is still listed, but nobody may offer to update it. */
export function listInstalledModes(orcaHome) {
  if (typeof orcaHome !== 'string' || !isAbs(orcaHome)) return null;
  let names;
  try { names = fs.readdirSync(orcaHome, { withFileTypes: true }).filter((e) => e.isDirectory() && MODE_ID.test(e.name)).map((e) => e.name).sort(); } catch { return null; }
  return names.flatMap((modeId) => {
    try {
      const file = path.join(orcaHome, modeId, 'config.json'), c = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (c.install.owner !== OWNER || c.mode.id !== modeId) return [];
      const packVersion = typeof c.packVersion === 'string' && SEMVER.test(c.packVersion) && fs.lstatSync(file).isFile() ? c.packVersion : null;
      return [{ modeId, displayName: typeof c.mode.displayName === 'string' ? c.mode.displayName : modeId, packVersion }];
    } catch { return []; }
  });
}

// ---------------- session registry ----------------
/** {status, reason, revision, sessions}. sessions is empty unless status is 'ok'. */
export function loadSessions({ orcaHome }) {
  const { doc, ...cur } = shown(load(orcaHome, 'sessions'));
  return { ...cur, sessions: doc?.sessions ?? [] };
}
const registry = (sessions) => (revision) => ({ schemaVersion: VERSION, owner: OWNER, revision, sessions });
const asSaved = (r) => { if (r.latest) { const { doc, ...cur } = r.latest; return { ...r, latest: { ...cur, sessions: doc?.sessions ?? [] } }; } if (!r.ok) return r; const { doc, ...rest } = r; return { ...rest, sessions: doc.sessions }; };
/** Replaces the whole registry when it still has the revision the caller has seen. The same refusals as saveRuntime. */
export function saveSessions({ orcaHome, revision, sessions, timeoutMs = 3000 }) {
  return asSaved(save(orcaHome, 'sessions', null, revision, registry(sessions), timeoutMs));
}
/** The same as resetCorruptRuntime for the registry: every mode then shows as off until its session registers again. */
export function resetCorruptSessions({ orcaHome, now = new Date(), timeoutMs = 3000 }) { return asSaved(reset(orcaHome, 'sessions', null, now, timeoutMs)); }

/** Drops the rows of sessions that are not live and were last seen more than 30 days ago. Without a list of live sessions nothing is dropped. */
export const pruneExpiredSessions = (rows, { liveIds, now }) => (liveIds ? rows.filter((r) => liveIds.has(r.orcaSessionId) || now.getTime() - Date.parse(r.updatedAt) <= RETENTION_DAYS * DAY) : rows);
const ended = (r, endedReason, when) => ({ ...r, state: 'ended', endedReason, updatedAt: later(when, r.registeredAt) });
/** The row was written after Orca was asked, so the list may be older than the row and says nothing about it. A row can also be written while this
 *  process waits for the lock, hence the five minutes; a time further ahead comes from a clock that was set back and protects nothing. */
const isNewer = (r, snapshot, now) => r.updatedAt > snapshot.takenAt && Date.parse(r.updatedAt) <= now.getTime() + 300000;
/** What a whole list proves about the rows: another AI or another conversation in the same pane ends a row for good (rules 2 and 3), a live session is
 *  marked as seen once a day, and old rows go. The time written is the time of the list. Returns the same array when nothing changes. */
function settle(rows, snapshot, now) {
  if (!snapshot.complete) return rows;
  const live = new Map(snapshot.sessions.filter((s) => s.orcaSessionId).map((s) => [s.orcaSessionId, s])), panes = new Set([...live.values()].map((s) => s.paneKey));
  const next = rows.map((r) => {
    if (isNewer(r, snapshot, now)) return r;
    const s = live.get(r.orcaSessionId), open = r.state !== 'ended';
    if (!s) return open && panes.has(r.paneKey) ? ended(r, 'session-changed', snapshot.takenAt) : r;
    if (open && s.agentType && s.agentType !== r.agentType) return ended(r, 'provider-changed', snapshot.takenAt);
    return Date.parse(snapshot.takenAt) - Date.parse(r.updatedAt) >= DAY ? { ...r, updatedAt: snapshot.takenAt } : r;
  });
  const kept = pruneExpiredSessions(next, { liveIds: new Set(live.keys()), now });
  return kept.length === rows.length && kept.every((r, i) => r === rows[i]) ? rows : kept;
}
/** Is a mode on in this live session? The seven rules in their order; the first that fits decides. installed: ids of the installed modes, null when
 *  they could not be read. {rule, state: 'on' | 'off' | 'pending' | 'unverifiable', reason, modeId}. */
export function evaluateSession({ session, rows, snapshot, installed, now = new Date() }) {
  const say = (rule, state, reason, modeId = null) => ({ rule, state, reason, modeId });
  if (!snapshot.complete) return say(1, 'unverifiable', snapshot.reason);
  const row = session.orcaSessionId ? rows.find((r) => r.orcaSessionId === session.orcaSessionId) : undefined;
  if (!session.orcaSessionId) return say(2, 'off', 'no-session-id');
  if (!row) return say(2, 'off', session.paneKey && rows.some((r) => r.paneKey === session.paneKey) ? 'session-changed' : null);
  if (isNewer(row, snapshot, now)) return say(1, 'unverifiable', 'list-older-than-record', row.modeId);
  if (!session.agentType) return say(1, 'unverifiable', 'agent-type', row.modeId);
  if (row.agentType !== session.agentType) return say(3, 'off', 'provider-changed', row.modeId);
  if (row.state === 'ended') return say(4, 'off', row.endedReason, row.modeId);
  if (!installed) return say(1, 'unverifiable', 'modes-unreadable', row.modeId);
  if (!installed.includes(row.modeId)) return say(5, 'off', 'mode-missing', row.modeId);
  return row.state === 'requested' ? say(6, 'pending', null, row.modeId) : say(7, 'on', null, row.modeId);
}
/** Changes the registry under its lock. make(rows) returns the new rows (the same array: nothing to write) and may add a refusal code. */
function change(orcaHome, make, timeoutMs) {
  return locked(orcaHome, SESSIONS_FILE, ({ put }) => {
    const cur = load(orcaHome, 'sessions'), bad = refusal(cur);
    if (bad) return bad;
    const was = cur.doc?.sessions ?? [], { rows, code = null } = make(was), end = (revision, sessions) => ({ ok: !code, ...(code ? { code } : {}), changed: rows !== was, revision, sessions });
    if (rows === was) return end(cur.revision, was);
    const next = draft('sessions', registry(rows)(cur.revision + 1));
    return next.ok ? put(next.doc, cur.raw) ?? end(next.doc.revision, next.doc.sessions) : next;
  }, timeoutMs);
}
/** Evaluates every live session and at once writes down what ends a row, so that a session which goes back to its first AI or conversation stays off.
 *  persist: false only looks. An incomplete list or an unreadable registry gives 'unverifiable' for every session and changes nothing.
 *  code is set when the end of a row could not be written; the caller then asks again. */
export function reconcileSessions({ orcaHome, snapshot, installed, now = new Date(), persist = true, timeoutMs = 3000 }) {
  const cur = loadSessions({ orcaHome }), closed = cur.status === 'corrupt' || cur.status === 'newer-schema';
  let rows = settle(cur.sessions, snapshot, now), changed = false, code = null, revision = cur.revision;
  if (persist && rows !== cur.sessions) {
    const r = change(orcaHome, (was) => ({ rows: settle(was, snapshot, now) }), timeoutMs);
    if (r.ok) ({ sessions: rows, changed, revision } = r); else code = r.code;
  }
  const verdict = (session) => (closed ? { rule: 1, state: 'unverifiable', reason: 'registry-' + cur.status, modeId: null } : evaluateSession({ session, rows, snapshot, installed, now }));
  return { status: cur.status, reason: cur.reason, complete: snapshot.complete, code, changed, revision, rows, sessions: snapshot.sessions.map((s) => ({ ...s, ...verdict(s) })) };
}
/** Writes down that a session has a mode: state 'requested' (a message was sent) or 'active' (the session itself has read the mode). One row for each
 *  session. The skill and the panel stand for a choice of the user and may turn a mode on again. source 'dispatch' runs by itself on every
 *  assignment, so it only adds a missing row or confirms a fitting one: {code: 'stays-off'} for a row that has ended or now runs on another AI,
 *  {code: 'other-mode'} for a row of another mode. With a snapshot the same lock also settles the other rows. */
export function registerSession({ orcaHome, session, modeId, source, state = 'active', snapshot = null, now = new Date(), timeoutMs = 3000 }) {
  const at = now.toISOString(), { orcaSessionId, paneKey, agentType, worktreeId } = session ?? {};
  const fresh = { orcaSessionId, paneKey, agentType, worktreeId, modeId, registeredAt: at, updatedAt: at, state, source, endedReason: null };
  const fits = draft('sessions', registry([fresh])(1));
  if (!fits.ok || state === 'ended') return no('invalid', { reason: fits.reason ?? 'state' });
  return change(orcaHome, (was) => {
    const settled = snapshot ? settle(was, snapshot, now) : was, old = settled.find((r) => r.orcaSessionId === orcaSessionId), open = !!old && old.state !== 'ended';
    if (source === 'dispatch' && old && open && old.agentType !== agentType) return { rows: settled.map((r) => (r === old ? ended(r, 'provider-changed', at) : r)), code: 'stays-off' };
    if (source === 'dispatch' && old && (!open || old.modeId !== modeId)) return { rows: settled, code: open ? 'other-mode' : 'stays-off' };
    const same = open && old.modeId === modeId && old.agentType === agentType, row = { ...fresh };
    if (same) Object.assign(row, { registeredAt: old.registeredAt, updatedAt: later(at, old.registeredAt) });
    if (same && old.state === 'active' && state === 'requested') Object.assign(row, { state: 'active', source: old.source }); // a request that is written late never undoes the answer
    const others = settled.filter((r) => r !== old).map((r) => (r.paneKey === paneKey && r.state !== 'ended' ? ended(r, 'session-changed', at) : r));
    return { rows: [...others, row] };
  }, timeoutMs);
}
