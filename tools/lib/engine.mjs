// v3.2 pure engine facade (V32_ENGINE_PLAN 1.1, D3): values in, values out. No file system, child processes, network, clock or randomness at
// call time; schemas and the baseline are passed in by the adapter (engine-io.mjs). Shared by tools/cli.mjs and the Card 2 wizard.
// Exports: presetPreview (the PP02 read-only preview, envelope unchanged), applyPreset (stateless preset apply and Q1 quick setup),
// parseBulkRule and applyBackupRule (bulk backup rules), finishDraft (status and summary after the adapter's write), and the re-exports
// resolveCells, evaluateFull and renderSummary.
import { canonical, sha256 } from './canonical-json.mjs';
import { validate } from './schema-lite.mjs';
import { configErrors, placementErrors, recommendFindings, canonBackupPolicy } from './recommend.mjs';
import { evaluate, evaluateFull, sortFindings, resolveCells } from './rules.mjs';
import { selectPresetPools, buildPresetDraft, diffPreset, summaryKo, presetDraft, stripOverrides, conflictsOf, PRESET_NAME_KO } from './preset.mjs';
import { parseBulkRule, computeBackupRule } from './backup-rules.mjs';
import { pretty, renderSummary } from './render.mjs';

export { parseBulkRule, resolveCells, evaluateFull, renderSummary, selectPresetPools };
const hasErr = (F) => F.some((x) => x.class === 'ERROR' || x.class === 'BLOCK');
const internal = (m) => ({ status: 'ERROR', exitCode: 70, findings: [{ code: 'E99.internal', class: 'ERROR', message: String(m).slice(0, 400) }] });
const STAGE_KEYS = ['draftGate', 'pools', 'refill', 'validate'];
function unionOf(fbs) {
  const seen = new Set(), out = [];
  for (const k of STAGE_KEYS) for (const x of fbs[k] || []) { const c = canonical(x); if (!seen.has(c)) { seen.add(c); out.push(x); } }
  return out;
}
const normalizedOf = (C) => ({ derivedDropped: Object.prototype.hasOwnProperty.call(C, 'derived'), installReset: C.install !== null });

/** PP02 read-only preview (PLAN-r3 4-6): the same stages, findings and preview object as the accepted preset-preview command.
 *  inputsMeta = {configDraft, observations, payload} (path, bytes, sha256; payload tree, pin and baseline hashes); scopeFindings = the
 *  write-scope probe of C.homes.allowlist (appended to the validate stage only). refill replaces recommendFindings (tests only). */
export function presetPreview({ C, O, bl, pin, preset, inputsMeta, scopeFindings = [], refill = null }) {
  const stages = { draftGate: 'not-run', pools: 'not-run', refill: 'not-run', validate: 'not-run' }, fbs = {};
  let providers = null, changes = null, Y = null, vBlocked = false;
  const s2 = [...configErrors(C, { draft: true }).F, ...placementErrors(C, bl)];
  fbs.draftGate = sortFindings(s2); stages.draftGate = s2.length ? 'blocked' : 'done';
  if (!s2.length) {
    const sel = selectPresetPools(C, O, bl, preset);
    providers = sel.providers; fbs.pools = sortFindings(sel.findings); stages.pools = hasErr(sel.findings) ? 'blocked' : 'done';
    if (stages.pools === 'done') {
      const r = (refill || recommendFindings)(buildPresetDraft(C, providers), O, bl);
      fbs.refill = sortFindings(r.findings || []); stages.refill = r.status === 'RECOMMENDED' ? 'done' : 'blocked';
      if (stages.refill === 'done') {
        Y = r.config;
        const vf = evaluate(Y, O, { bl, pin, extra: scopeFindings.slice() });
        fbs.validate = sortFindings(vf); vBlocked = hasErr(vf); stages.validate = vBlocked ? 'blocked' : 'done';
      }
    }
  }
  if (Y) changes = diffPreset(C, Y, O, bl, providers, vBlocked);
  const findings = unionOf(fbs), blocked = Object.values(stages).includes('blocked');
  const preview = { preset, nameKo: PRESET_NAME_KO[preset], readOnly: true, applied: false,
    inputs: { configDraft: inputsMeta.configDraft, observations: inputsMeta.observations, payload: inputsMeta.payload, normalized: normalizedOf(C) },
    stages, providers, changes, findingsByStage: fbs };
  preview.summaryKo = summaryKo(preview);
  return { status: blocked ? 'BLOCK' : 'PREVIEW', exitCode: blocked ? 2 : 0, findings: sortFindings(findings), data: { preview } };
}

/** 2.2 stateless preset apply. source 'config-draft' | 'q1' (C is then the K0 the adapter materialized before its scope probe).
 *  Returns {status: 'DRAFT'|'BLOCK'|'ERROR', exitCode, findings, data, bytes}; bytes = pretty(Y) only on DRAFT. Never writes. */
export function applyPreset({ source = 'config-draft', C, O, bl, pin, preset, resetManual = false, manualModels = null, inputsMeta, scopeFindings = [], schemas, refill = null }) {
  const stages = { draftGate: 'not-run', pools: 'not-run', refill: 'not-run', validate: 'not-run' }, fbs = {};
  let providers = null, changes = null, Y = null, vBlocked = false, kept = [], reset = [];
  // 1: normalization (derived dropped and reported, install null); 1b: --reset-manual strips every override before the E17 gate
  let C1 = JSON.parse(JSON.stringify(C));
  const info = [];
  if (Object.prototype.hasOwnProperty.call(C1, 'derived')) { delete C1.derived; info.push({ code: 'I07.derived-ignored', class: 'INFO', message: 'input config derived block ignored; backup cells are recomputed and sealed at plan' }); }
  C1.install = null;
  if (resetManual) { const s = stripOverrides(C1); C1 = s.C; reset.push(...s.reset); }
  // 2: draft gate (configErrors incl. backupPolicyErrors, placements)
  const s2 = [...configErrors(C1, { draft: true }).F, ...placementErrors(C1, bl)];
  fbs.draftGate = sortFindings([...s2, ...info]); stages.draftGate = s2.length ? 'blocked' : 'done';
  if (!s2.length) {
    // 3: pools (the PP02 function; manualModels only from an explicit pick in the wizard)
    const sel = selectPresetPools(C1, O, bl, preset, manualModels);
    providers = sel.providers; fbs.pools = sortFindings(sel.findings); stages.pools = hasErr(sel.findings) ? 'blocked' : 'done';
    if (stages.pools === 'done') {
      // 4: refill over presetDraft (keeps manual and out-of-range values unless --reset-manual)
      const pd = presetDraft(C1, O, bl, providers, { resetManual });
      kept = pd.manual.kept; reset.push(...pd.manual.reset);
      const r = (refill || recommendFindings)(pd.K, O, bl);
      fbs.refill = sortFindings(r.findings || []); stages.refill = r.status === 'RECOMMENDED' ? 'done' : 'blocked';
      if (stages.refill === 'done') {
        Y = r.config;
        const b = canonBackupPolicy(Y.backupPolicy);
        if (b) Y.backupPolicy = b; else delete Y.backupPolicy;
        // 5: validate exactly as PP02 (B2.pool-range, B2.backup-cap, E06, W2 here), scope findings appended
        const vf = evaluate(Y, O, { bl, pin, extra: scopeFindings.slice() });
        fbs.validate = sortFindings(vf); vBlocked = hasErr(vf); stages.validate = vBlocked ? 'blocked' : 'done';
      }
    }
  }
  // 6: diff and the manual report (conflicts from the gate findings against Y, never from the old-pool origins)
  if (Y) changes = diffPreset(C, Y, O, bl, providers, vBlocked);
  const blocked = Object.values(stages).includes('blocked');
  const manual = { provenance: 'computed', kept, reset, conflicts: conflictsOf([...(fbs.draftGate || []), ...(fbs.refill || []), ...(fbs.validate || [])]) };
  // 7: postconditions
  if (Y && !blocked) {
    const se = validate(schemas.config, Y);
    if (se.length) return internal('preset-apply output is not schema-valid: ' + se.slice(0, 3).join('; '));
    if (canonical(Y.homes) !== canonical(C.homes)) return internal('preset-apply changed homes');
    if (Y.backupPolicy !== undefined && !Object.keys(Y.backupPolicy).length) return internal('empty backupPolicy');
  }
  const bytes = Y && !blocked ? pretty(Y) : null;
  const data = { preset, nameKo: PRESET_NAME_KO[preset], readOnly: true, written: false, out: null, source,
    inputs: { ...inputsMeta, normalized: normalizedOf(C) }, stages, providers, changes, manual,
    config: bytes ? Y : null, configSha256: bytes ? sha256(bytes) : null, findingsByStage: fbs };
  data.summaryKo = summaryKo(data, { written: false, manual });
  const findings = sortFindings(unionOf(fbs));
  return { status: blocked ? 'BLOCK' : 'DRAFT', exitCode: blocked ? 2 : 0, findings, data, bytes };
}

/** 3.7 one bulk rule (ast) or a cap removal (clearCap) on C. Returns the same shape as applyPreset; data carries the 3.7.4 fields. */
export function applyBackupRule({ C, O, bl, pin, liveSkills = [], rule = null, ast = null, clearCap = null, pinAll = false, inputsMeta, scopeFindings = [], schemas }) {
  let a = ast, normalized = null;
  const base = { kind: clearCap ? 'clear-cap' : null, rule, normalized, ast: null, matched: 0, written: 0, skippedAlreadyDerived: 0, skippedAlreadyOverride: 0, conflicts: 0, primaryCount: 0, unchangedPrimaryCount: 0,
    linkedMirrors: [], cells: [], patches: [], inputs: inputsMeta, config: null, configSha256: null, out: null, saved: false };
  if (!clearCap && !a) {
    if (typeof rule === 'string') normalized = rule.normalize('NFC');
    const p = parseBulkRule(rule);
    if (!p.ok) return { status: 'BLOCK', exitCode: 2, findings: p.findings, data: { ...base, normalized }, bytes: null };
    a = p.ast;
  }
  const C1 = JSON.parse(JSON.stringify(C)), info = [];
  if (Object.prototype.hasOwnProperty.call(C1, 'derived')) { delete C1.derived; info.push({ code: 'I07.derived-ignored', class: 'INFO', message: 'input config derived block ignored; backup cells are recomputed and sealed at plan' }); }
  C1.install = null;
  const r = computeBackupRule(C1, O, bl, { ast: a, clearCap, pinAll, evaluate: (Y) => evaluateFull(Y, O, { bl, pin, liveSkills, extra: scopeFindings.slice() }) });
  const { status, findings, config, res, ...fields } = r;
  const data = { ...base, ...fields, kind: clearCap ? 'clear-cap' : a.kind, rule, normalized, ast: a };
  const F = sortFindings([...findings, ...info]);
  if (status === 'ERROR') return { status: 'ERROR', exitCode: 70, findings: F, data, bytes: null };
  if (status !== 'DRAFT') return { status: 'BLOCK', exitCode: 2, findings: F, data, bytes: null };
  const se = validate(schemas.config, config);
  if (se.length) return internal('backup-rule output is not schema-valid: ' + se.slice(0, 3).join('; '));
  if (canonical(config.homes) !== canonical(C.homes)) return internal('backup-rule changed homes');
  const bytes = pretty(config);
  return { status: 'DRAFT', exitCode: 0, findings: F, data: { ...data, config, configSha256: sha256(bytes) }, bytes };
}

/** After the adapter's write: APPLIED with the out path, or the write finding (BLOCK); the preset summary is re-rendered. Pure. */
export function finishDraft(result, { out = null, written = false, finding = null } = {}) {
  const data = { ...result.data };
  if (Object.prototype.hasOwnProperty.call(data, 'saved')) { data.saved = written; data.out = written ? out : null; }
  else { data.written = written; data.readOnly = !written; data.out = written ? out : null; }
  if (finding) { data.config = null; data.configSha256 = null; }
  if (Object.prototype.hasOwnProperty.call(data, 'summaryKo')) data.summaryKo = summaryKo(data, { written, manual: data.manual });
  if (finding) return { status: 'BLOCK', exitCode: 2, findings: sortFindings([...result.findings, finding]), data };
  return { status: written ? 'APPLIED' : result.status, exitCode: result.exitCode, findings: result.findings, data };
}

export { w2Stats } from './rules.mjs';
export { canonBackupPolicy, unchangedPrimaries, elig } from './recommend.mjs';
