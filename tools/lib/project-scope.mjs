// v3.7.8 project skills: which skills belong to the project a worker runs in. Read-only: nothing here writes, runs git or keeps a result.
//
// <mode folder>/project-skills.json binds skill folders to projects (schemas/project-skills.schema.json). A skill is handed out only when two
// independent facts name the same registered project: the folder the tool runs in, and the workspace Orca assigned (ORCA_WORKTREE_ID). Only files
// are read, with one exception: a chat session has no ORCA_WORKTREE_ID, so Orca is asked for it once per answer (chatWorktreeId). Everything
// that cannot be proved hands out nothing. This stops mistakes and stale state; it does not stop a program that changes files on purpose.
//
// No answer for one project may mention another one. Callers get a fixed reason word, never a path, a name or an error text of the document.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TOOL_ROOT, PLATFORM, expandHome, fwd, isAbs, joinP, parentOf, leafOf, cmpKey, within, lexists } from './paths.mjs';
import { sha256Buf, eq } from './canonical-json.mjs';
import { check } from './schema-lite.mjs';
import { UNIQUE_SKILLS } from './bytes.mjs';
import { SYSTEM_NAMES, SYSTEM_SOURCES, ORCA_DIGEST_DIR, HEAD_BYTES, parseSkillDescription } from './skillsets.mjs';
import { checkLoadedSkills } from './runtime.mjs';
import { resolveRuntime } from './mode-runtime.mjs';
import { spawnCliSync } from './winexec.mjs';

export const DOC_NAME = 'project-skills.json';
/** Longest description in a list: enough for a worker to choose by, small enough for 200 skills. */
export const DESC_MAX = 400;
const GONE = ['ENOENT', 'ENOTDIR'], POINTER_MAX = 65536;
const fold = (s) => (PLATFORM === 'win32' ? s.toLowerCase() : s);
const segsOf = (s) => fold(s).split('/').filter((x) => x !== '');
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
/** Physical path, or null when it is missing, unreadable, or on a network share (not an absolute local path once resolved). */
const realOf = (p) => { try { const r = fwd(fs.realpathSync.native(p)); return isAbs(r) ? r : null; } catch { return null; } };

// ---------------- where a path is ----------------
/** {real, live}. A missing path keeps its missing part behind the nearest existing folder (live: false). null: nothing can be said about it. */
function locate(p) {
  // a ':' after the drive names a stream, which can be another name of a folder
  if (!isAbs(p) || (PLATFORM === 'win32' && p.indexOf(':', 2) > 0)) return null;
  const tail = [];
  for (let cur = fwd(path.resolve(p)); ;) {
    try {
      const r = fwd(fs.realpathSync.native(cur));
      return isAbs(r) ? { real: tail.reduce(joinP, r), live: !tail.length && isDir(r) } : null;
    } catch (e) { if (!GONE.includes(e.code)) return null; }
    const up = parentOf(cur);
    if (up === cur) return null;
    tail.unshift(leafOf(cur));
    cur = up;
  }
}
const readPointer = (p) => { if (fs.statSync(p).size > POINTER_MAX) throw new Error('too long'); return fs.readFileSync(p, 'utf8'); };
/** The git common folder behind one .git entry, or null when the entry cannot be proved. */
function commonDir(dot) {
  try {
    const repo = (d) => (d && lexists(joinP(d, 'HEAD')) ? d : null);
    if (isDir(dot)) return repo(realOf(dot));
    const m = /^gitdir: ([^\r\n]+)[\r\n]*$/.exec(readPointer(dot));
    const own = m && repo(realOf(path.resolve(parentOf(dot), m[1])));
    if (!own) return null;
    // no commondir: a submodule or a separate git folder, which is a project of its own
    if (!lexists(joinP(own, 'commondir'))) return own;
    const common = repo(realOf(path.resolve(own, readPointer(joinP(own, 'commondir')).trim())));
    if (!common || cmpKey(parentOf(own)) !== cmpKey(joinP(common, 'worktrees'))) return null;
    // the repository must know this very folder: a copied or moved worktree still points at the repository, but the repository points elsewhere
    const back = realOf(path.resolve(own, readPointer(joinP(own, 'gitdir')).trim()));
    return back && cmpKey(back) === cmpKey(dot) ? common : null;
  } catch { return null; }
}
/** Place of a physical path: {repo, segs, sure}. repo: the git common folder, or '' without git; segs: the folders below the top of the
 *  checkout, or the whole path without git. An unproved .git makes the place unsure; it then only marks a border inside whatever is around it. */
function placeOf(real) {
  let sure = true;
  for (let dir = real; ;) {
    const dot = joinP(dir, '.git');
    let there = true;
    try { fs.lstatSync(dot); } catch (e) { there = !GONE.includes(e.code); }
    if (there) {
      const common = commonDir(dot);
      if (common) return { repo: cmpKey(common), segs: segsOf(real.slice(dir.length)), sure };
      sure = false;
    }
    const up = parentOf(dir);
    if (up === dir) return { repo: '', segs: segsOf(real), sure };
    dir = up;
  }
}
const holds = (outer, inner) => outer.repo === inner.repo && outer.segs.length <= inner.segs.length && outer.segs.every((s, i) => s === inner.segs[i]);
/** The deepest registrations that hold a place. All of them share one position, so they are one project. */
function deepest(place, rows) {
  const hit = rows.filter((r) => r.place && holds(r.place, place)), depth = Math.max(-1, ...hit.map((r) => r.place.segs.length));
  return hit.filter((r) => r.place.segs.length === depth);
}
const UUID = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}', ASSIGNED = new RegExp('^' + UUID + '::(.+?)(?:::workspace:' + UUID + ')?$');
/** The folder in ORCA_WORKTREE_ID (Orca 1.4.321), or null: <repo UUID>::<path>, with / or \ in the path, and with ::workspace:<UUID> behind it
 *  for a further workspace in the same folder. folder:<id> holds no path; that, an empty value and any other shape give null. */
export const assignedFolder = (id) => { const m = ASSIGNED.exec(id || ''); return m && m[1]; };
const SESSION = new RegExp('^' + UUID + '$'), launch = PLATFORM === 'win32' ? spawnCliSync : spawnSync;
// these two would send the question to another computer; Windows reads the names without regard to letter case
const REMOTE = ['ORCA_ENVIRONMENT', 'ORCA_PAIRING_CODE'].map(fold);
/** Orca removes ORCA_WORKTREE_ID from chat sessions (Codex workers). Only there, one read-only question to the local Orca gives the same id:
 *  orca agent show orca_session_id:<id> --json. No shell, five seconds, exactly one place on this computer; anything else gives null.
 *  spawn is an in-process test seam. */
function chatWorktreeId(env, spawn = launch) {
  const id = env.ORCA_AGENT_SESSION_ID;
  if (env.ORCA_STRUCTURED_SESSION !== '1' || !SESSION.test(id || '')) return null;
  const local = Object.fromEntries(Object.entries(env).filter(([k]) => !REMOTE.includes(fold(k))));
  try {
    const r = spawn(env.ORCA_CLI_COMMAND || 'orca', ['agent', 'show', 'orca_session_id:' + id, '--json'], { env: local, encoding: 'utf8', timeout: 5000, windowsHide: true, shell: false });
    if (r.error || r.status !== 0) return null;
    const a = JSON.parse(r.stdout), at = a.result.places;
    return a.ok === true && a.result.orcaSessionId === id && Array.isArray(at) && at.length === 1 && at[0].hostId === 'local' && typeof at[0].worktreeId === 'string' ? at[0].worktreeId : null;
  } catch { return null; }
}
/** The two facts about the current workspace: the folder the tool runs in and the assigned folder. One alone is never enough. Orca is asked only
 *  when the variable is absent or empty, never to correct a value that is wrong. */
function workspace(cwd, env, spawn) {
  const here = [cwd, assignedFolder(env.ORCA_WORKTREE_ID || chatWorktreeId(env, spawn))].map((p) => {
    const at = p ? locate(p) : null;
    return at && at.live ? placeOf(at.real) : null;
  });
  if (!here.every((p) => p && p.sure)) return { reason: 'workspace-unconfirmed' };
  return here[0].repo === here[1].repo ? { here } : { reason: 'workspace-mismatch' };
}

// ---------------- the document and the mode ----------------
function readJson(p) {
  let text;
  try { text = fs.readFileSync(p, 'utf8'); } catch (e) { return { gone: GONE.includes(e.code) }; }
  try { return { doc: JSON.parse(text) }; } catch { return { gone: false }; }
}
/** Problems of a parsed document (for the installer; the messages may hold paths, so the worker tool never prints them). */
export const documentFindings = (doc) => {
  const e = check('project-skills', doc);
  return e.length ? e : doc.roots.flatMap((r, i) => ['path', 'projectRoot'].filter((k) => !isAbs(r[k])).map((k) => '$/roots/' + i + '/' + k + ': not a local path here'));
};
const packPin = () => JSON.parse(fs.readFileSync(joinP(fwd(TOOL_ROOT), 'payload/external-skills.pin.json'), 'utf8'));
/** Which existing skill a name already belongs to: mode, system, official, shared (a picked personal skill), unclear, or null. */
function nameOwner(cfg, pin) {
  const root = fwd(expandHome(pin.canonicalRoot || '')), base = realOf(root) || root, es = cfg.externalSkills || {};
  const lock = readJson(expandHome(pin.lockFile || '')), skills = lock.doc && lock.doc.skills, sound = lock.gone || (skills && typeof skills === 'object' && !Array.isArray(skills));
  const source = (n) => (sound && skills && Object.hasOwn(skills, n) && skills[n] ? skills[n].source : null);
  return (n) => {
    if (n === cfg.mode.id || UNIQUE_SKILLS.includes(n)) return 'mode';
    if (pin.skills.some((s) => s.name === n) || source(n) === pin.source) return 'official';
    if (SYSTEM_NAMES.includes(n) || SYSTEM_SOURCES.includes(source(n)) || lexists(joinP(joinP(parentOf(base), ORCA_DIGEST_DIR), n))) return 'system';
    // without a readable lock an installed skill of that name could be a system skill
    if (!sound && lexists(joinP(base, n))) return 'unclear';
    return (es.custom || []).includes(n) ? 'shared' : null;
  };
}
/** Everything that decides, read fresh on every call. {reason} or {project, rows, others, owner, cfg}. */
function resolve({ modeDir, cwd = process.cwd(), env = process.env, pin = packPin(), spawn }) {
  const cfg = readJson(joinP(fwd(modeDir), 'config.json')).doc;
  if (!cfg || !cfg.mode || typeof cfg.mode.id !== 'string') return { reason: 'mode-unreadable' };
  const base = { cfg, owner: nameOwner(cfg, pin) }, file = readJson(joinP(fwd(modeDir), DOC_NAME));
  if (file.gone) return { ...base, reason: 'no-document' };
  if (file.doc === undefined || documentFindings(file.doc).length) return { ...base, reason: 'document-invalid' };
  const ws = workspace(cwd, env, spawn);
  if (ws.reason) return { ...base, reason: ws.reason };
  const all = file.doc.roots.map((r) => {
    const at = locate(r.projectRoot), place = at && placeOf(at.real);
    return { ...r, place, live: !!(at && at.live && place.sure), folder: realOf(r.path) };
  });
  const [mine, assigned] = ws.here.map((p) => deepest(p, all));
  // both facts must lead to the same registration; a registration that is gone or unproved is a border without skills
  const rows = eq(mine.map((r) => all.indexOf(r)), assigned.map((r) => all.indexOf(r))) ? mine.filter((r) => r.live) : [];
  if (!rows.length) return { ...base, reason: 'not-bound' };
  return { ...base, project: leafOf(rows[0].projectRoot) || rows[0].projectRoot, rows, others: all.filter((r) => !mine.includes(r)) };
}
/** Skills of the current project in document order: {name, file} with replaces, or {name, reason} for a name that is on but not handed out. */
function skillsOf({ rows, others, owner }) {
  const seen = new Set(), out = [];
  for (const row of rows) for (const name of row.enabled) {
    const by = owner(name), no = (reason) => out.push({ name, reason });
    if (seen.has(name)) { no('same-name-earlier-folder'); continue; }
    seen.add(name);
    if (by === 'mode' || by === 'system' || by === 'unclear') { no(by + '-skill-kept'); continue; }
    const file = row.folder && realOf(joinP(joinP(row.folder, name), 'SKILL.md'));
    // a folder registered for two projects belongs to neither, and a link into another project's skill folder is not followed
    const foreign = others.some((o) => o.folder && row.folder && (cmpKey(o.folder) === cmpKey(row.folder) || (file && within(file, o.folder) && !within(row.folder, o.folder))));
    let ok = false;
    try { ok = !foreign && fs.statSync(file).isFile(); } catch { /* not found */ }
    if (ok) out.push({ name, file, ...(by ? { replaces: by } : {}) }); else no('not-found');
  }
  return out;
}
function describe(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(HEAD_BYTES), text = parseSkillDescription(b.subarray(0, fs.readSync(fd, b, 0, HEAD_BYTES, 0)).toString('utf8')).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ');
    return text.length > DESC_MAX ? text.slice(0, DESC_MAX - 1) + '…' : text;
  } catch { return ''; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// ---------------- the three questions ----------------
const none = (reason) => ({ project: null, reason, skills: [] });
/** Skills a worker may use here. unavailable: names that are on for this project but not handed out, with the reason. */
export function listProjectSkills(opts) {
  const s = resolve(opts);
  if (s.reason) return none(s.reason);
  const all = skillsOf(s);
  return { project: s.project, skills: all.filter((x) => x.file).map(({ file, ...x }) => ({ ...x, description: describe(file) })), unavailable: all.filter((x) => !x.file) };
}
/** The SKILL.md of one skill, right before it is read. Everything is resolved twice around the hash, so a change in between is refused.
 *  opts.between is an in-process test seam. */
export function projectSkillPath(opts) {
  const find = () => {
    const s = resolve(opts);
    if (s.reason) return none(s.reason);
    const x = skillsOf(s).find((k) => k.name === opts.skill && k.file);
    if (!x) return { project: s.project, reason: 'not-assigned', skills: [] };
    try { const b = fs.readFileSync(x.file); return { project: s.project, skill: x.name, path: x.file, bytes: b.length, sha256: sha256Buf(b) }; }
    catch { return { project: s.project, reason: 'not-assigned', skills: [] }; }
  };
  const first = find();
  if (first.reason) return first;
  if (opts.between) opts.between();
  const again = find();
  return again.reason || eq(first, again) ? again : { project: again.project, reason: 'changed', skills: [] };
}
/** checkLoadedSkills for one card. owner: the names the owner loaded; reviewer: the full set the reviewer loaded, or null before a review.
 *  Without a confirmed project every project: name is refused; the other rules still apply. */
export function checkProjectSkills({ owner, reviewer = null, conceptOnly = false, ...opts }) {
  const s = resolve(opts);
  if (!s.owner) return none(s.reason);
  const es = s.cfg.externalSkills || {}, off = es.systemOff || [], engines = (s.cfg.routing || {}).installedEngineSets;
  const on = (n) => { const by = s.owner(n); return by === 'official' ? !Array.isArray(es.selected) || es.selected.includes(n) : by === 'system' ? !off.includes(n) : by === 'mode' || (es.custom || []).includes(n); };
  const names = [...owner, ...(reviewer || [])], project = s.reason ? [] : skillsOf(s).filter((x) => x.file).map((x) => x.name);
  // v3.8.0: how many owner skills split a card is a runtime setting of the mode; a file that cannot be used means the default, because this checks running work
  const splitAt = resolveRuntime({ orcaHome: parentOf(fwd(path.resolve(opts.modeDir))), modeId: s.cfg.mode.id }).values.skillSplitAt;
  const findings = checkLoadedSkills({ owner, reviewerAdded: (reviewer || []).filter((n) => !owner.includes(n)) }, { installed: names.filter(on), ...(engines ? { engines } : {}), conceptOnly, reviewer, project, splitAt });
  return { project: s.project || null, ...(s.reason ? { reason: s.reason } : {}), findings };
}
