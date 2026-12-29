// Path scope (ARCHITECTURE.md 4.4, SCHEMAS.md 1, C7, RL-01).
// Two layers: a pure simulator (splitAbs/resolvePhysical/scopeEval, the Phase 1 rule cases) and the real filesystem guard used by every write.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PLATFORM = process.platform === 'win32' ? 'win32' : 'posix';

// ---------------- pure simulator (port of rules-lite.cjs) ----------------
export function splitAbs(p, platform) {
  const win = platform === 'win32';
  let s = String(p);
  if (win) s = s.replace(/\\/g, '/');
  if (win ? !/^[A-Za-z]:\//.test(s) : !s.startsWith('/')) return null;
  const segs = s.slice(win ? 3 : 1).split('/').filter((x) => x !== '');
  return { root: win ? s.slice(0, 2).toLowerCase() : '', segs: win ? segs.map((x) => x.toLowerCase()) : segs };
}
const joinAbs = (root, parts) => root + '/' + parts.join('/');
export function resolvePhysical(sp, links, depth = 0) {
  if (depth > 40) throw new Error('link loop');
  let root = sp.root, parts = [];
  for (const s of sp.segs) {
    if (s === '.') continue;
    if (s === '..') { parts.pop(); continue; }
    parts.push(s);
    const t = links[joinAbs(root, parts)];
    if (t !== undefined) { const r = resolvePhysical(t, links, depth + 1); root = r.root; parts = r.parts.slice(); }
  }
  return { root, parts };
}
const withinSim = (p, root) => p === root || p.startsWith(root.endsWith('/') ? root : root + '/');
export function scopeEval(x) {
  const P = x.platform, links = {}, e = [], ok = [], S = (p) => splitAbs(p, P), str = (r) => joinAbs(r.root, r.parts);
  for (const [k, v] of Object.entries(x.links || {})) { const a = S(k); links[joinAbs(a.root, a.segs)] = S(v); }
  const cs = S(x.cand);
  if (!cs) return { e: ['E07.not-absolute:' + x.cand], ok };
  const root = str(resolvePhysical(cs, links)) + '/qa/tmp';
  const ro = (x.readOnly || []).map((r) => str(resolvePhysical(S(r), links)));
  for (const w of [{ path: x.orcaHome, kind: 'dir' }, ...(x.skillsDirs || []).map((p) => ({ path: p, kind: 'dir' })), ...(x.writes || [])]) {
    const sp = S(w.path);
    if (!sp) { e.push('E07.not-absolute:' + w.path); continue; }
    const n0 = e.length;
    if (sp.segs.some((s) => s === '.' || s === '..')) e.push('E07.dot-segment:' + w.path);
    const r = w.kind === 'link-entry'
      ? str(resolvePhysical({ root: sp.root, segs: sp.segs.slice(0, -1) }, links)) + '/' + sp.segs[sp.segs.length - 1]
      : str(resolvePhysical(sp, links));
    if (!withinSim(r, root)) e.push('E07.candidate-scope:' + r);
    for (const q of ro) if (withinSim(r, q)) e.push('E07.read-only-target:' + r);
    if (e.length === n0) ok.push(w.kind + ' ' + r);
  }
  return { e, ok };
}
export const checkCandidateScope = (x) => scopeEval(x).e;
export const checkedPaths = (x) => { const r = scopeEval(x); return r.e.length ? ['refused'] : r.ok; };

// ---------------- real filesystem guard ----------------
export const fwd = (p) => (PLATFORM === 'win32' ? String(p).replace(/\\/g, '/') : String(p));
export function expandHome(p) {
  if (typeof p !== 'string') return p;
  if (p === '~') return fwd(os.homedir());
  if (p.startsWith('~/') || p.startsWith('~\\')) return fwd(path.join(os.homedir(), p.slice(2)));
  return p;
}
/** Comparison key: case-insensitive with '/' separators on win32, exact on POSIX. */
export const cmpKey = (p) => (PLATFORM === 'win32' ? fwd(p).toLowerCase() : String(p)).replace(/\/+$/, '') || '/';
export const isAbs = (p) => typeof p === 'string' && (PLATFORM === 'win32' ? /^[A-Za-z]:[\\/]/.test(p) : p.startsWith('/'));
function rootAndSegs(p) {
  const s = fwd(p);
  const root = PLATFORM === 'win32' ? s.slice(0, 2).toUpperCase() + '/' : '/';
  return { root, segs: s.slice(PLATFORM === 'win32' ? 3 : 1).split('/').filter((x) => x !== '') };
}
export const hasDotSegment = (p) => rootAndSegs(p).segs.some((s) => s === '.' || s === '..');
export const lexists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const joinP = (a, b) => (a.endsWith('/') ? a + b : a + '/' + b);
const parentP = (a) => { const i = a.replace(/\/+$/, '').lastIndexOf('/'); return i <= 2 && PLATFORM === 'win32' ? a.slice(0, 3) : i <= 0 ? '/' : a.slice(0, i); };
// v3.7.8 R3: the real paths one plan calculation has looked up, by the exact text asked for; null outside of one. Items that do not exist are never kept.
let planReal = null;
const realAt = (p) => { let r = planReal?.get(p); if (r === undefined) { r = fwd(fs.realpathSync.native(p)); planReal?.set(p, r); } return r; };
/** Runs one plan calculation (synchronous) with its own empty table and drops the table on return and on a throw. Before the plan is given back, every
 *  kept path is looked up on the disk once more: a link changed in the meantime ends in an error, never in a plan. Only for plan.mjs buildFromInputs:
 *  install, recovery, locks and write targets look at the disk each time, and the rebuild under the lock starts empty. */
export function withPlanPaths(fn) {
  const seen = planReal = new Map();
  let out;
  try { out = fn(); } finally { planReal = null; }
  const moved = ([p, r]) => { try { return realAt(p) !== r; } catch { return true; } };
  if ([...seen].some(moved)) throw new Error('a folder or link changed while the plan was calculated; plan again / 계획하는 동안 폴더나 링크가 바뀌었습니다. 다시 계획하세요.');
  return out;
}
/** Physical resolution, left to right: each existing component is replaced by its realpath before the next one is read. */
export function physical(p) {
  if (!isAbs(p)) throw new Error('not absolute: ' + p);
  const { root, segs } = rootAndSegs(p);
  let cur = root, missing = false;
  for (const s of segs) {
    if (s === '.') continue;
    if (s === '..') { cur = parentP(cur); continue; }
    const nxt = joinP(cur, s);
    if (!missing && (planReal?.has(nxt) || lexists(nxt))) cur = realAt(nxt);
    else { missing = true; cur = nxt; }
  }
  return cur;
}
export const leafOf = (p) => fwd(p).replace(/\/+$/, '').split('/').pop();
export const parentOf = (p) => parentP(fwd(p));
/** A link entry resolves its containing directory and keeps the literal leaf (never follows the link itself). */
export const linkEntryPath = (p) => joinP(physical(parentOf(p)), leafOf(p));
export const candReal = () => realAt(TOOL_ROOT);
export const within = (child, root) => { const c = cmpKey(child), r = cmpKey(root); return c === r || c.startsWith(r === '/' ? '/' : r + '/'); };
export const scopeRoot = () => joinP(candReal(), 'qa/tmp');
export const isCandidateMode = () => process.env.GMMP_CANDIDATE_MODE === '1' || /(?:^|\/)build\//.test(cmpKey(candReal()));

/** Guard every writable location. Returns {path} (the exact checked path the fs call must consume) or {codes}. */
export function checkWrite(p, kind = 'file', { readOnly = [] } = {}) {
  if (!isAbs(p)) return { codes: ['E07.not-absolute:' + p] };
  const codes = [];
  if (hasDotSegment(p)) codes.push('E07.dot-segment:' + p);
  let r;
  try { r = kind === 'link-entry' ? linkEntryPath(p) : physical(p); } catch { return { codes: [...codes, 'E07.unresolvable:' + p] }; }
  if (isCandidateMode()) {
    if (!within(r, scopeRoot())) codes.push('E07.candidate-scope:' + r);
  } else {
    if (within(r, candReal())) codes.push('E07.read-only-target:' + r);
  }
  for (const q of readOnly) { let rq; try { rq = physical(q); } catch { rq = fwd(q); } if (within(r, rq)) codes.push('E07.read-only-target:' + r); }
  return codes.length ? { codes } : { path: r, codes: [] };
}
/** Allowed CLI outputs: candidate mode restricts to <cand>/out/ or <cand>/qa/; release mode allows any absolute path outside TOOL_ROOT and orcaHome. */
export function checkOutput(p, { orcaHome } = {}) {
  if (!isAbs(p)) return { error: 'output path must be absolute: ' + p };
  if (hasDotSegment(p)) return { error: 'output path has a . or .. segment: ' + p };
  let r;
  try { r = physical(p); } catch { return { error: 'output path cannot be resolved: ' + p }; }
  const c = candReal();
  if (isCandidateMode()) {
    if (!within(r, joinP(c, 'out')) && !within(r, joinP(c, 'qa'))) return { error: 'output outside <cand>/out or <cand>/qa: ' + r };
  } else {
    if (within(r, c)) return { error: 'output inside tool source root: ' + r };
  }
  if (orcaHome && isAbs(orcaHome)) { let h; try { h = physical(orcaHome); } catch { h = fwd(orcaHome); } if (within(r, h)) return { error: 'output inside the Orca home: ' + r }; }
  return { path: r };
}
/** True when p is in one of the roots or passes through one on the way to its destination: as written, at every path visited while links are
 *  followed one hop at a time (so a link chain cannot jump over a root), and by folder identity (another name of the same folder).
 *  Throws when the route cannot be proved; callers must then refuse p. Windows hides some redirections: a junction that names its volume by id is
 *  not reported as a link, and a substituted or mapped drive has no readable target. They show only as a real path that differs from the path
 *  walked so far, and the folders in between stay unknown, so such a step is never followed. */
export function crossesRoot(p, roots) {
  const id = (x) => { try { const s = fs.statSync(x, { bigint: true }); return s.ino ? s.dev + ':' + s.ino : null; } catch { return null; } };
  const at = roots.flatMap((r) => [fwd(path.resolve(r)), physical(r)]), ids = new Set(at.map(id).filter(Boolean));
  const hit = (x) => at.some((r) => within(x, r)) || ids.has(id(x)), real = (x) => fwd(fs.realpathSync.native(x)), itself = (x) => cmpKey(real(x)) === cmpKey(x);
  const unproved = (why) => { throw new Error('route not proved: ' + why); };
  // a ':' after the drive names a stream, which can be another name of a folder
  const named = (segs) => (PLATFORM === 'win32' && segs.some((s) => s.includes(':')) ? unproved('stream name') : segs);
  const start = (x) => { const r = rootAndSegs(x); if (!itself(r.root)) unproved('substituted or mapped drive'); return { root: r.root, segs: named(r.segs) }; };
  const entries = (d) => fs.readdirSync(d, { withFileTypes: true });
  // the folder listing shows every redirecting entry as a link, also one that lstat follows silently
  const hidden = (d) => entries(d).some((e) => { if (!e.isSymbolicLink()) return false; const x = joinP(d, e.name); try { return !fs.lstatSync(x).isSymbolicLink() && !itself(x); } catch { return true; } });
  if (hit(fwd(path.resolve(p)))) return true;
  let { root: cur, segs: todo } = start(p), hops = 0, missing = false;
  while (todo.length) {
    const s = todo.shift(), dir = cur;
    if (s === '.') continue;
    if (s === '..') { cur = parentP(cur); continue; }
    cur = joinP(dir, s);
    if (hit(cur)) return true;
    if (missing) continue;
    let st; try { st = fs.lstatSync(cur); } catch (e) {
      if (e.code === 'ENOTDIR') { missing = true; continue; }
      if (e.code !== 'ENOENT') throw e;
      // a hidden redirection to a missing target also looks absent, but the folder lists it; a short name is never listed
      if (entries(dir).some((x) => cmpKey(x.name) === cmpKey(s)) || (s.includes('~') && hidden(dir))) unproved('redirection to a missing target');
      missing = true; continue;
    }
    if (st.isSymbolicLink()) {
      if (++hops > 40) unproved('link loop');
      const t = fwd(fs.readlinkSync(cur)).replace(/^\/\/\?\/(?=[A-Za-z]:\/)/, PLATFORM === 'win32' ? '' : '$&');
      if (isAbs(t)) { const r = start(t); cur = r.root; todo = [...r.segs, ...todo]; continue; }
      if (t.startsWith('//')) unproved('link to a volume id or a share');
      cur = t.startsWith('/') ? rootAndSegs(dir).root : dir;
      todo = [...named(t.split('/').filter((x) => x !== '')), ...todo];
      continue;
    }
    // not a link: the real path may differ only in the name (short name, letter case), and only when no hidden redirection beside it can explain that
    const r = real(cur);
    if (cmpKey(r) !== cmpKey(cur) && (cmpKey(parentP(r)) !== cmpKey(dir) || hidden(dir))) unproved('redirection without a readable target');
    cur = r;
    if (hit(cur)) return true;
  }
  return false;
}
/** Lock key: canonical parent plus literal leaf, lower-cased on win32 (SCHEMAS.md 1). */
export const pathKey = (p) => 'path:' + cmpKey(physical(parentOf(p))) + '|' + (PLATFORM === 'win32' ? leafOf(p).toLowerCase() : leafOf(p));
export const nfcLower = (s) => s.normalize('NFC').toLowerCase();
export { joinP, parentP };
