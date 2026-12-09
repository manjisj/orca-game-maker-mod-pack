// v3.2 bulk backup rules (V32_ENGINE_PLAN 3.7): parseBulkRule (hand-written scanner over code units and characters, O(n)) and applyBackupRule
// (the per-origin action table of 3.7.4). Pure: values in, values out; no file system, network, clock or randomness. Exact port of
// design/tools-check/rules-lite.cjs parseBulkRule / applyBackupRule (zero drift, T-SC-02c). This module contains no regular expression (T-BR-15).
import { canonical } from './canonical-json.mjs';
import { cellEq, sortU, obsModels, resolveCells, configErrors, placementErrors, sortF, withPolicy, keyOf, linkedOf, unchangedPrimaries, delegatesEqual } from './recommend.mjs';
import { evaluate31 } from './rules.mjs';

const R18 = (code, message) => ({ ok: false, findings: [{ code, class: 'ERROR', message }] });
const LEX_L = { backup: ['BACKUP'], '백업': ['BACKUP'], max: ['CAP'], cap: ['CAP'], '상한': ['CAP'],
  claude: ['provider', 'claude'], cl: ['provider', 'claude'], '클로드': ['provider', 'claude'], codex: ['provider', 'codex'], cx: ['provider', 'codex'], '코덱스': ['provider', 'codex'],
  antigravity: ['provider', 'antigravity'], ag: ['provider', 'antigravity'], '안티': ['provider', 'antigravity'], '안티그래비티': ['provider', 'antigravity'],
  dsh: ['provider', 'dsh'], deepseek: ['provider', 'dsh'], '딥시크': ['provider', 'dsh'], pi: ['provider', 'pi'], omp: ['provider', 'omp'], grok: ['provider', 'grok'], '그록': ['provider', 'grok'],
  implementation: ['track', 'implementation'], impl: ['track', 'implementation'], '구현': ['track', 'implementation'], planning: ['track', 'planning'], '기획': ['track', 'planning'], art: ['track', 'art'], '아트': ['track', 'art'],
  owner: ['role', 'owner'], '담당': ['role', 'owner'], stagereviewer: ['role', 'stageReviewer'], reviewer: ['role', 'stageReviewer'], '검수': ['role', 'stageReviewer'], finalqa: ['role', 'finalQa'], qa: ['role', 'finalQa'],
  reviewqa: ['group', 'reviewQa'], s: ['tier', 'S'], m: ['tier', 'M'], l: ['tier', 'L'] };
const REJECT_L = ['보정', 'artcorrection', 'correction', '위임', 'delegate', '기본', 'primary'];
const EFF_R = { low: 'low', '낮음': 'low', medium: 'medium', med: 'medium', '중간': 'medium', '미디움': 'medium', high: 'high', '높음': 'high', xhigh: 'xhigh', '매우높음': 'xhigh', max: 'max', '최대': 'max' };
/** 3.7.2 MODEL slot: an effort word is never a model (every EFF_R token after N8/N9, plus the wizard display label '최고' for max). */
const NOT_MODEL = [...Object.keys(EFF_R), '최고'];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const lowerAscii = (s) => { let o = ''; for (const ch of s) { const c = ch.charCodeAt(0); o += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : ch; } return o; };
const splitOn = (s, seps) => { const out = []; let cur = ''; for (const ch of s) { if (seps.includes(ch)) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
const hex4 = (c) => { const h = c.toString(16).toUpperCase(); return '0000'.slice(h.length) + h; };

/** 3.7.1-3.7.3: {ok: true, ast} | {ok: false, findings: [one E18 finding]}. The first failing normalization step wins. */
export function parseBulkRule(text) {
  if (typeof text !== 'string') return R18('E18.rule-syntax', 'rule is not a string'); // N1
  const t = text.normalize('NFC');
  if (t.length > 200) return R18('E18.rule-syntax', 'too long (' + t.length + ' > 200 UTF-16 units)'); // N2
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if (c <= 0x1F || c === 0x7F || (c >= 0x80 && c <= 0x9F)) return R18('E18.rule-syntax', 'control character U+' + hex4(c) + ' at index ' + i); } // N3
  let u = '';
  for (const ch of t) u += ch === '＝' ? '=' : ch;
  const n = splitOn(u, ['=']).length - 1;
  if (n !== 1) return R18('E18.rule-syntax', 'expected exactly one "=" (found ' + n + ')'); // N4
  const [lhs, rhs] = splitOn(u, ['=']); // N5
  const toks = (s) => splitOn(s, [' ']).filter((x) => x !== ''), L0 = toks(lhs), R0 = toks(rhs); // N6
  if (!L0.length || !R0.length) return R18('E18.rule-syntax', (L0.length ? 'right' : 'left') + ' side is empty');
  const L1 = [];
  for (const tk of L0) { const parts = splitOn(tk, ['·', ',', '/']); if (parts.some((p) => p === '')) return R18('E18.rule-syntax', 'empty filter in "' + tk + '"'); L1.push(...parts); } // N7
  const L = L1.map(lowerAscii), R1 = R0.map(lowerAscii); // N8
  const R = [];
  for (let i = 0; i < R1.length; i++) { if (R1[i] === '매우' && R1[i + 1] === '높음') { R.push('xhigh'); i++; } else R.push(R1[i]); } // N9
  const cls = [];
  for (let i = 0; i < L.length; i++) {
    const k = L[i];
    if (REJECT_L.includes(k)) return R18('E18.rule-target', 'token ' + i + ' "' + k + '" is not a backup target');
    if (!own(LEX_L, k)) return R18('E18.rule-syntax', 'unknown token ' + i + ' "' + k + '"');
    cls.push(LEX_L[k]);
  }
  const nB = cls.filter((c) => c[0] === 'BACKUP').length, nC = cls.filter((c) => c[0] === 'CAP').length, last = cls.length - 1;
  if (nC) {
    if (nC !== 1 || nB !== 1 || cls[last][0] !== 'CAP' || cls[last - 1][0] !== 'BACKUP') return R18('E18.rule-syntax', 'cap rule is <role group> 백업 상한 = <effort>');
    const pre = cls.slice(0, last - 1);
    if (pre.some((c) => c[0] !== 'role' && c[0] !== 'group')) return R18('E18.rule-target', 'a cap rule takes roles only');
    const roles = sortU(pre.flatMap((c) => (c[0] === 'group' ? ['stageReviewer', 'finalQa'] : [c[1]]))), key = roles.join(',');
    const group = key === 'owner' ? 'owner' : key === 'finalQa,stageReviewer' ? 'reviewQa' : null;
    if (!group) return R18('E18.rule-target', 'cap roles must be exactly owner or stageReviewer+finalQa');
    if (R.length !== 1 || !own(EFF_R, R[0])) return R18('E18.rule-syntax', 'cap rule takes <effort> only');
    return { ok: true, ast: { kind: 'cap', group, effort: EFF_R[R[0]] } };
  }
  if (nB !== 1 || cls[last][0] !== 'BACKUP') return R18('E18.rule-syntax', 'assign rule is <filters> 백업 = <model> <effort>');
  const filters = { provider: [], track: [], role: [], tier: [] };
  for (const c of cls.slice(0, last)) { if (c[0] === 'group') filters.role.push('stageReviewer', 'finalQa'); else filters[c[0]].push(c[1]); }
  for (const k of Object.keys(filters)) filters[k] = sortU(filters[k]);
  if (R.length !== 2) return R18('E18.rule-syntax', 'assign rule needs <model> <effort>');
  if (NOT_MODEL.includes(R[0])) return R18('E18.rule-syntax', 'first token "' + R[0] + '" is an effort, not a model');
  if (!own(EFF_R, R[1])) return R18('E18.rule-syntax', 'second token "' + R[1] + '" is not an effort');
  return { ok: true, ast: { kind: 'assign', filters, modelToken: R[0], effort: EFF_R[R[1]] } };
}

// ---- 3.7.4 applyBackupRule ----
const isNumSeg = (s) => s.length > 0 && [...s].every((ch) => '0123456789.'.includes(ch));
/** An exact model id of allowedPool(q) or obsModels(q), or a short name equal to one non-numeric '-' segment of exactly one such id. */
export function resolveModelToken(cfg, obs, bl, q, tok) {
  const ids = sortU([...((cfg.providers[q] && cfg.providers[q].allowedPool) || []).map((e) => e.model), ...obsModels(obs, bl, q).map((m) => m.id)]);
  if (ids.includes(tok)) return { model: tok };
  const hit = ids.filter((id) => splitOn(id, ['-']).some((s) => !isNumSeg(s) && s === tok));
  return hit.length === 1 ? { model: hit[0] } : { code: hit.length ? 'E18.rule-model-ambiguous' : 'E18.rule-model-unknown', candidates: hit };
}
const E18F = (code, message) => ({ code, class: 'ERROR', message });

/** The full computation: finding objects, the resolved data of the result config and the result config itself (null unless DRAFT).
 *  opts.evaluate(Y) -> {findings, res} replaces the final validate (the engine passes evaluateFull with the pin and the scope findings); the
 *  default is evaluate31, the reference checker's validate core. */
export function computeBackupRule(C, obs, bl, { ast = null, clearCap = null, pinAll = false, evaluate = null } = {}) {
  const early = [...configErrors(C).F, ...placementErrors(C, bl)];
  const base = { kind: clearCap ? 'clear-cap' : ast.kind, matched: 0, written: 0, skippedAlreadyDerived: 0, skippedAlreadyOverride: 0, conflicts: 0, primaryCount: 0, unchangedPrimaryCount: 0, linkedMirrors: [], cells: [], patches: [] };
  if (early.length) return { ...base, status: 'BLOCK', findings: sortF(early), config: null, res: null };
  const res0 = resolveCells(C, obs, bl), bp = JSON.parse(JSON.stringify(C.backupPolicy || {})), out = { ...base, primaryCount: res0.cells.length };
  if (clearCap) { if (bp.maxEffortByRoleGroup) delete bp.maxEffortByRoleGroup[clearCap]; }
  else if (ast.kind === 'cap') bp.maxEffortByRoleGroup = { ...(bp.maxEffortByRoleGroup || {}), [ast.group]: ast.effort };
  else {
    const f = ast.filters, pass = (k, v) => !f[k].length || f[k].includes(v);
    const M = res0.backupCells.filter((x) => !x.mirror && pass('provider', x.provider) && pass('track', x.track) && pass('role', x.role) && pass('tier', x.tier));
    if (!M.length) return { ...out, status: 'BLOCK', findings: [E18F('E18.rule-no-match', 'no active non-mirror backup cell matches the rule filters')], config: null, res: null };
    const models = {};
    for (const q of sortU(M.map((x) => x.provider))) {
      const r = resolveModelToken(C, obs, bl, q, ast.modelToken);
      if (r.code) return { ...out, status: 'BLOCK', findings: [E18F(r.code, q + ': model "' + ast.modelToken + '" ' + (r.code === 'E18.rule-model-ambiguous' ? 'matches ' + r.candidates.join(', ') : 'is not in allowedPool or the observed models'))], config: null, res: null };
      models[q] = r.model;
    }
    bp.overrides = bp.overrides || [];
    out.matched = M.length;
    const written = [];
    for (const x of M) {
      const t = { model: models[x.provider], effort: ast.effort }, v = x.model ? { model: x.model, effort: x.effort } : null, same = cellEq(t, v);
      const write = () => {
        const i = bp.overrides.findIndex((o) => o.track === x.track && o.role === x.role && o.tier === x.tier), o = { track: x.track, role: x.role, tier: x.tier, provider: x.provider, model: t.model, effort: t.effort };
        if (i >= 0) bp.overrides[i] = o; else bp.overrides.push(o);
        out.written++; written.push(x); out.cells.push({ key: keyOf(x), origin: x.origin, from: v, to: t, action: 'write' });
      };
      const skip = (k) => { out[k]++; out.cells.push({ key: keyOf(x), origin: x.origin, from: v, to: t, action: 'skip' }); };
      if (x.origin === 'derived') { if (same && !pinAll) skip('skippedAlreadyDerived'); else write(); }
      else if (x.origin === 'derived-clamped' || x.origin === 'derived-capped' || x.origin === 'unresolved') write();
      else if (x.origin === 'override' || x.origin === 'override-unranked') { if (same) skip('skippedAlreadyOverride'); else write(); }
      else if (x.origin === 'out-of-range') { if (same) { out.conflicts++; out.cells.push({ key: keyOf(x), origin: x.origin, from: v, to: t, action: 'conflict' }); } else write(); }
    }
    out.linkedMirrors = linkedOf(res0, written).map(keyOf);
  }
  const Y = withPolicy(C, bp), res1 = resolveCells(Y, obs, bl);
  if (clearCap || ast.kind === 'cap') {
    const ch = res1.backupCells.filter((x, i) => !x.mirror && canonical(x) !== canonical(res0.backupCells[i]));
    out.cells = ch.map((x) => { const y = res0.backupCells.find((z) => keyOf(z) === keyOf(x)); return { key: keyOf(x), origin: x.origin, from: y.model ? { model: y.model, effort: y.effort } : null, to: { model: x.model, effort: x.effort }, action: 'write' }; });
    out.written = ch.length;
    out.linkedMirrors = linkedOf(res1, ch).map(keyOf);
  }
  out.unchangedPrimaryCount = unchangedPrimaries(res0, res1);
  const had = !!C.backupPolicy;
  out.patches = Y.backupPolicy ? [{ pointer: '/backupPolicy', value: Y.backupPolicy }] : had ? [{ pointer: '/backupPolicy', remove: true }] : [];
  if (out.unchangedPrimaryCount !== out.primaryCount || !delegatesEqual(res0, res1)) return { ...out, status: 'ERROR', findings: [E18F('E99.invariant', 'primary cells changed: ' + out.unchangedPrimaryCount + '/' + out.primaryCount + ' unchanged')], config: null, res: null };
  const ev = evaluate ? evaluate(Y) : evaluate31(Y, obs, bl), blocked = ev.findings.some((f) => f.class === 'BLOCK' || f.class === 'ERROR');
  return { ...out, status: blocked ? 'BLOCK' : 'DRAFT', findings: ev.findings, config: blocked ? null : Y, res: ev.res || null };
}
/** Reference-shaped result (rules-lite applyBackupRule): findings as codes; res is the resolution of the result config (validate core). */
export function applyBackupRule(C, obs, bl, opts = {}) {
  const r = computeBackupRule(C, obs, bl, opts);
  return { ...r, findings: r.findings.map((f) => f.code) };
}
