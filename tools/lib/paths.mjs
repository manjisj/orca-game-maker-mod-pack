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
/** Physical resolution, left to right: each existing component is replaced by its realpath before the next one is read. */
export function physical(p) {
  if (!isAbs(p)) throw new Error('not absolute: ' + p);
  const { root, segs } = rootAndSegs(p);
  let cur = root, missing = false;
  for (const s of segs) {
    if (s === '.') continue;
    if (s === '..') { cur = parentP(cur); continue; }
    const nxt = joinP(cur, s);
    if (!missing && lexists(nxt)) cur = fwd(fs.realpathSync.native(nxt));
    else { missing = true; cur = nxt; }
  }
  return cur;
}
export const leafOf = (p) => fwd(p).replace(/\/+$/, '').split('/').pop();
export const parentOf = (p) => parentP(fwd(p));
/** A link entry resolves its containing directory and keeps the literal leaf (never follows the link itself). */
export const linkEntryPath = (p) => joinP(physical(parentOf(p)), leafOf(p));
export const candReal = () => fwd(fs.realpathSync.native(TOOL_ROOT));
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
/** Lock key: canonical parent plus literal leaf, lower-cased on win32 (SCHEMAS.md 1). */
export const pathKey = (p) => 'path:' + cmpKey(physical(parentOf(p))) + '|' + (PLATFORM === 'win32' ? leafOf(p).toLowerCase() : leafOf(p));
export const nfcLower = (s) => s.normalize('NFC').toLowerCase();
export { joinP, parentP };
