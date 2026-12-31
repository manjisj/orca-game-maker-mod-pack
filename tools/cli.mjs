#!/usr/bin/env node
// node tools/cli.mjs <probe|recommend|validate|plan|install|partial-edit|rollback|build-pack|preset-preview|preset-apply|backup-rule> [flags]
// v3.2 (V32_ENGINE_PLAN 1-4): preset-preview, preset-apply and backup-rule are flag parsing + engine-io adapter + pure engine + envelope;
// sealAndWrite moved verbatim into engine-io (buildPlan), so the CLI and the Card 2 wizard share one code path.
// Prints exactly one JSON envelope on stdout; human notes go to stderr. exitCode equals the process exit code (ARCHITECTURE.md 4).
import { parseArgs as parseOptions } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Buf } from './lib/canonical-json.mjs';
import { budgetFindings, SKILL_MAX } from './lib/bytes.mjs';
import { checkOutput, checkWrite, isAbs, physical, expandHome } from './lib/paths.mjs';
import { evaluate, sortFindings, statusOf } from './lib/rules.mjs';
import { buildFromInputs, loadPayload, DEFAULT_PAYLOAD, TOOL, CONFIG_VERSION_MSG } from './lib/plan.mjs';
import { recommendFindings, baselineSha256 } from './lib/recommend.mjs';
import { safeInstall, planDetails, sealAndWrite, loadInputs, scopeProbe, precheck, writeDraft, payloadMeta } from './lib/engine-io.mjs';
import { presetPreview, applyPreset, applyBackupRule, finishDraft } from './lib/engine.mjs';
import { pretty } from './lib/render.mjs';
import { rollback } from './lib/txn.mjs';
import {runProbe,writeAtomic} from './lib/probe-run.mjs';
import { PROVIDERS, fixtureError, probeInputError } from './lib/probe.mjs';
import { normalizeConfig, parseInput, readInputJson, schemaErrors } from './lib/accounts.mjs';
import { buildPack } from '../build-pack.mjs';
import { SENDER } from './lib/winexec.mjs';
import { prepareUpgrade } from './lib/upgrade-config.mjs';

const BOOL = new Set(['--dry-run', '--online-lookup', '--reset-manual', '--allow-in-place', '--pin-all', '--upgrade']);
const REPEAT = new Set(['--break-stale-lock']);
const ALLOWED = {
  recommend: ['--config-draft', '--observations', '--out', '--payload'],
  probe: ['--orca-home', '--out', '--providers', '--accounts', '--timeout-ms', '--online-lookup', '--fixture', '--config', '--payload'],
  validate: ['--config', '--observations', '--orca-home', '--playbook', '--skills-dir', '--payload'],
  plan: ['--config', '--observations', '--orca-home', '--out', '--payload', '--project-skills', '--upgrade', '--draft-out'],
  'partial-edit': ['--orca-home', '--mode-id', '--edit', '--observations', '--out', '--payload'],
  install: ['--plan', '--approve'],
  details: ['--plan', '--page', '--out'],
  rollback: ['--orca-home', '--mode-id', '--tx', '--dry-run', '--break-stale-lock'],
  'build-pack': ['--output'],
  'preset-preview': ['--config-draft', '--observations', '--preset', '--payload'],
  'preset-apply': ['--config-draft', '--q1', '--observations', '--preset', '--payload', '--reset-manual', '--out', '--allow-in-place', '--base-sha256'],
  'backup-rule': ['--config-draft', '--observations', '--rule', '--clear-cap', '--pin-all', '--payload', '--out', '--allow-in-place', '--base-sha256'],
};
export function parseArgs(argv) {
  const [cmd, ...rest] = argv, f = {};
  if (!ALLOWED[cmd]) return { error: 'unknown subcommand ' + (cmd || '(none)') };
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i];
    if (!ALLOWED[cmd].includes(k)) return { cmd, error: 'unknown flag ' + k };
    if (BOOL.has(k)) { f[k] = true; continue; }
    const v = rest[++i];
    if (v === undefined || v.startsWith('--')) return { cmd, error: 'flag ' + k + ' needs a value' };
    if (REPEAT.has(k)) (f[k] = f[k] || []).push(v); else if (k in f) return { cmd, error: 'flag ' + k + ' given twice' }; else f[k] = v;
  }
  return { cmd, f };
}
const env = (command, r) => ({ tool: TOOL.name, version: TOOL.version, command, status: r.status, exitCode: r.exitCode, findings: sortFindings(r.findings || []), data: r.data || {} });
const usage = (msg, code = 'E00.usage') => ({ status: 'USAGE', exitCode: 64, findings: [{ code, class: 'ERROR', message: String(msg).slice(0, 400) }] });
const packError = (f) => ({ status: 'ERROR', exitCode: 70, findings: [f] });
const isV2 = (c) => !!c && typeof c === 'object' && !Array.isArray(c) && 'schemaVersion' in c && c.schemaVersion !== 3;
const need = (f, ks) => ks.find((k) => !f[k]);
const unparsable = (F, code, m) => ({ status: 'BLOCK', exitCode: 2, findings: [...F, { code, class: 'ERROR', message: String(m).slice(0, 400) }] });
function writeOut(p, doc) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(doc, null, 2) + '\n'); }

function cmdValidate(f) {
  const F = [];
  if (f['--playbook']) F.push(...budgetFindings('playbook', fs.readFileSync(f['--playbook']), f['--playbook'], { installed: true }));
  if (f['--skills-dir']) for (const s of Object.keys(SKILL_MAX).filter((k) => k !== 'entry')) { const p = path.join(f['--skills-dir'], s, 'SKILL.md'); if (fs.existsSync(p)) F.push(...budgetFindings(s, fs.readFileSync(p), p, { installed: true })); } // fix round 1: the installed budget, as at plan and install verify
  if (!f['--config']) {
    if (!F.length && !f['--playbook'] && !f['--skills-dir']) return usage('validate needs --config (or --playbook / --skills-dir)');
    const st = statusOf(F);
    return { status: st, exitCode: st === 'BLOCK' ? 2 : 0, findings: F };
  }
  // Gate 3 r2 #3 (CONTRACTS 8.1): an unreadable path is USAGE 64; a readable but unparsable config is E00.config-schema, early BLOCK exit 2
  let cfg, raw;
  try { raw = fs.readFileSync(f['--config'], 'utf8'); } catch (e) { return usage('config unreadable: ' + e.message); }
  try { cfg = parseInput(raw, 'config'); } catch (e) { return unparsable(F, 'E00.config-schema', e.message); }
  if (isV2(cfg)) return { status: 'BLOCK', exitCode: 2, findings: [...F, { code: 'E00.config-version', class: 'ERROR', message: CONFIG_VERSION_MSG }] };
  const ce = schemaErrors('config', cfg);
  if (ce.length) return { status: 'BLOCK', exitCode: 2, findings: [...F, { code: 'E00.config-schema', class: 'ERROR', message: ('config schema: ' + ce.slice(0, 3).join('; ')).slice(0, 400) }] };
  cfg = normalizeConfig(cfg).config;
  if (!f['--observations']) {
    if (cfg.install !== null) return usage('validate needs --observations for an installed config');
    const st = statusOf(F);
    return { status: st === 'BLOCK' ? 'BLOCK' : 'TEMPLATE', exitCode: st === 'BLOCK' ? 2 : 0, findings: [...F, { code: 'I00.template', class: 'INFO', message: 'unconfigured template: schema-valid, not yet probed or installed' }] };
  }
  let found;
  if (f['--orca-home']) {
    if (!isAbs(f['--orca-home'])) return usage('--orca-home must be absolute');
    const r = buildFromInputs({ kind: 'plan', configPath: f['--config'], obsPath: f['--observations'], orcaHome: f['--orca-home'], payloadDir: f['--payload'] });
    if (r.usage) return usage(r.usage, r.code);
    if (r.packError) return packError(r.packError);
    found = r.preimage.findings;
  } else {
    let obs, obsRaw, pl;
    try { obsRaw = fs.readFileSync(f['--observations'], 'utf8'); pl = loadPayload(f['--payload'] || DEFAULT_PAYLOAD); } catch (e) { return usage('input unreadable: ' + e.message); }
    try { obs = parseInput(obsRaw, 'observations'); } catch (e) { return unparsable(F, 'E00.observations-schema', e.message); }
    const oe = schemaErrors('observations', obs);
    if (oe.length) return { status: 'BLOCK', exitCode: 2, findings: [...F, { code: 'E00.observations-schema', class: 'ERROR', message: ('observations schema: ' + oe.slice(0, 3).join('; ')).slice(0, 400) }] };
    const extra = [];
    for (const h of cfg.homes.allowlist) for (const c of checkWrite(h.skillsDir, 'dir', { readOnly: [expandHome(pl.pin.canonicalRoot)] }).codes) extra.push({ code: c.split(':')[0], class: 'BLOCK', message: 'candidate write scope: ' + c.slice(c.indexOf(':') + 1), path: h.skillsDir });
    if (pl.blErrors.length) return packError({ code: 'E15.baseline', class: 'ERROR', message: ('payload recommendation-baseline.json invalid: ' + pl.blErrors.slice(0, 4).join('; ')).slice(0, 400) });
    const { derived, ...vcfg } = cfg;
    if (derived !== undefined) extra.push({ code: 'I07.derived-ignored', class: 'INFO', message: 'input config derived block ignored; backup cells are recomputed and sealed' });
    found = evaluate(vcfg, obs, { bl: pl.bl, pin: pl.pin, extra });
  }
  const all = [...F, ...found], st = statusOf(all);
  return { status: st, exitCode: st === 'BLOCK' ? 2 : 0, findings: all };
}
function cmdPlan(f, edit) {
  const miss = need(f, edit ? ['--orca-home', '--mode-id', '--edit', '--observations', '--out'] : ['--config', '--observations', '--orca-home', '--out']);
  if (miss) return usage('missing ' + miss);
  if (!isAbs(f['--orca-home'])) return usage('--orca-home must be absolute');
  const o = checkOutput(f['--out'], { orcaHome: f['--orca-home'] });
  if (o.error) return usage(o.error);
  // v3.8.1: the installed mode with the version and the skill pin of this pack; without the flag a stored config keeps both, as before. The upgraded config
  // stays beside the plan (or at --draft-out) for details and install; the caller removes it with the plan. A refusal leaves no file at all
  let r, up = null;
  if ('--draft-out' in f && !f['--upgrade']) return usage('--draft-out needs --upgrade');
  if (f['--upgrade']) {
    up = prepareUpgrade({ configPath: f['--config'], orcaHome: f['--orca-home'], payloadDir: f['--payload'], out: o.path, draftOut: f['--draft-out'], others: [f['--observations'], f['--project-skills']].filter(Boolean) });
    if (up.result) return up.result;
  }
  const refuse = (answer) => { if (up) up.discard(); return answer; };
  try {
    r = edit ? buildFromInputs({ kind: 'edit', orcaHome: f['--orca-home'], modeId: f['--mode-id'], editPath: f['--edit'], obsPath: f['--observations'], payloadDir: f['--payload'] })
      : buildFromInputs({ kind: 'plan', configPath: up ? up.config : f['--config'], obsPath: f['--observations'], orcaHome: f['--orca-home'], payloadDir: f['--payload'], projectSkillsPath: f['--project-skills'] });
  } catch (e) { return refuse(usage('input unreadable: ' + e.message)); }
  if (r.usage) return refuse(usage(r.usage, r.code));
  if (r.packError) return refuse(packError(r.packError));
  if (!up) return sealAndWrite(r, o.path);
  if (statusOf(r.preimage.findings) === 'BLOCK') return refuse({ status: 'BLOCK', exitCode: 2, findings: r.preimage.findings, data: { upgrade: { ...up.data, config: null } } });
  if (!up.current(r)) return refuse({ status: 'STALE', exitCode: 5, findings: [{ code: 'E30.stale-base', class: 'ERROR', message: 'the installed mode changed while the upgrade was planned; plan again' }] });
  try { const sealed = sealAndWrite(r, o.path); sealed.data.upgrade = up.data; return sealed; } catch (e) { refuse(); throw e; }
}
function cmdInstall(f) {
  if (!f['--plan']) return usage('missing --plan');
  let plan;
  try { plan = readInputJson(f['--plan'], 'plan'); } catch (e) { return usage('plan unreadable: ' + e.message); }
  return safeInstall(plan, f['--approve']);
}
function cmdDetails(f) {
  if (!f['--plan']) return usage('missing --plan');
  if ('--page' in f && ('--out' in f || !/^[1-9]\d{0,5}$/.test(f['--page']))) return usage('--page is a positive number and is not used with --out');
  return planDetails(f['--plan'], { page: Number(f['--page'] || 1), out: f['--out'] ?? null });
}
function cmdRollback(f) {
  const miss = need(f, ['--orca-home', '--mode-id']);
  if (miss) return usage('missing ' + miss);
  return rollback({ orcaHome: f['--orca-home'], modeId: f['--mode-id'], tx: f['--tx'] || null, dryRun: !!f['--dry-run'], breakStale: f['--break-stale-lock'] || [] });
}
function cmdProbe(f) {
  // every check below runs before any subprocess: usage, output and home scope, config schema, fixture shape, providers and accounts
  const miss = need(f, ['--orca-home', '--out']);
  if (miss) return usage('missing ' + miss);
  if (!isAbs(f['--orca-home'])) return usage('--orca-home must be absolute');
  const hs = checkWrite(f['--orca-home'], 'dir');
  if (hs.codes.length) return usage('--orca-home outside the candidate scope: ' + hs.codes.join('; '));
  const o = checkOutput(f['--out'], { orcaHome: f['--orca-home'] });
  if (o.error) return usage(o.error);
  const t = f['--timeout-ms'] ? Number(f['--timeout-ms']) : 12000;
  if (!Number.isInteger(t) || t < 10000 || t > 15000) return usage('--timeout-ms must be 10000-15000');
  // presence of --fixture and --config is decided by the flag, never by the truthiness of the parsed JSON (review r2 #4): a file
  // holding null, false, 0 or "" is a supplied, malformed input and returns USAGE before any runner exists
  const hasFixture = '--fixture' in f, hasConfig = '--config' in f;
  let fixture, cfg = null, pl;
  try {
    if (hasFixture) fixture = readInputJson(f['--fixture'], 'fixture');
    if (hasConfig) cfg = readInputJson(f['--config'], 'config');
    pl = loadPayload(f['--payload'] || DEFAULT_PAYLOAD);
  } catch (e) { return usage('input unreadable: ' + e.message); }
  if (hasConfig && isV2(cfg)) return usage(CONFIG_VERSION_MSG, 'E00.config-version');
  if (hasConfig) { const ce = schemaErrors('config', cfg); if (ce.length) return usage('config is not schema-valid: ' + ce.slice(0, 3).join('; ')); }
  if (hasFixture) { const fe = fixtureError(fixture); if (fe) return usage('fixture rejected: ' + fe); }
  const providers = f['--providers'] ? f['--providers'].split(',') : null;
  const accounts = {};
  if (f['--accounts']) for (const [n, a] of f['--accounts'].split(',').entries()) {
    const nth = n + 1, i = a.indexOf('='), p = a.slice(0, i), spec = a.slice(i + 1);
    if (i < 1) return usage('bad --accounts entry ' + nth);
    if (spec === 'global') accounts[p] = { kind: 'global' };
    else { const [k, id, ...home] = spec.split(':'); if (k !== 'orca-managed') return usage('bad --accounts entry ' + nth + ' (' + (PROVIDERS.includes(p) ? p : '*') + ')'); accounts[p] = { kind: 'orca-managed', id, home: home.join(':') }; }
  }
  const ie = probeInputError({ providers: providers || (cfg ? Object.keys(cfg.providers) : ['claude', 'codex', 'antigravity']), accounts });
  if (ie) return usage(ie);
  const r = runProbe({ providers, accounts, timeoutMs: t, onlineLookup: !!f['--online-lookup'], ...(hasFixture ? { fixture } : {}), config: cfg, pin: pl.pin });
  if (r.error) return r.error;
  const failure = writeAtomic(o.path,r.observations,f['--orca-home']);
  if (failure) return failure;
  return { status: 'PASS', exitCode: 0, findings: [], data: { out: o.path, providers: Object.keys(r.observations.providers), lookupCalls: r.lookupCalls, calls: r.calls } };
}
/** recommend --config-draft <draft.json> --observations <obs.json> --out <abs path> [--payload <dir>] (V31_PLAN 2.8). Every usage, scope, read
 *  and schema check runs before anything is written; the CLI makes no network call and spawns no process; only --out is written, only on RECOMMENDED. */
function cmdRecommend(f) {
  const miss = need(f, ['--config-draft', '--observations', '--out']);
  if (miss) return usage('missing ' + miss);
  for (const k of ['--config-draft', '--observations', ...(f['--payload'] ? ['--payload'] : [])]) if (!isAbs(f[k])) return usage(k + ' must be absolute');
  const o = checkOutput(f['--out']);
  if (o.error) return usage(o.error);
  let draft, obs, pl;
  try { draft = readInputJson(f['--config-draft'], 'config draft'); obs = readInputJson(f['--observations'], 'observations'); pl = loadPayload(f['--payload'] || DEFAULT_PAYLOAD); } catch (e) { return usage('input unreadable: ' + e.message); }
  if (isV2(draft)) return usage(CONFIG_VERSION_MSG, 'E00.config-version');
  const ce = schemaErrors('config', draft);
  if (ce.length) return usage('config draft is not schema-valid: ' + ce.slice(0, 3).join('; '), 'E00.config-schema');
  const oe = schemaErrors('observations', obs);
  if (oe.length) return usage('observations are not schema-valid: ' + oe.slice(0, 3).join('; '), 'E00.observations-schema');
  if (pl.blErrors.length) return packError({ code: 'E15.baseline', class: 'ERROR', message: ('payload recommendation-baseline.json invalid: ' + pl.blErrors.slice(0, 4).join('; ')).slice(0, 400) });
  const { derived, install, ...d } = normalizeConfig(draft).config;
  const r = recommendFindings({ ...d, install: null }, obs, pl.bl);
  const data = { out: null, baselineVersion: pl.bl.baselineVersion, baselineSha256: baselineSha256(pl.bl), networkCalls: 0, q4Offered: r.q4Offered, cells: r.cells, backupCells: r.backupCells,
    delegateCells: r.delegateCells, ...(r.secondary && {secondary:r.secondary}), unregisteredModels: r.unregisteredModels, suggestions: r.suggestions || [] };
  if (r.status !== 'RECOMMENDED') return { status: 'BLOCK', exitCode: 2, findings: r.findings, data };
  // deterministic bytes: sorted keys, 2-space indent, LF (T-RC-10: any key order of the inputs gives the same file)
  fs.mkdirSync(path.dirname(o.path), { recursive: true });
  fs.writeFileSync(o.path, pretty(r.config));
  data.out = o.path;
  return { status: 'RECOMMENDED', exitCode: 0, findings: r.findings, data };
}
/** preset-preview --config-draft C --observations O --preset balanced|economy|max-performance [--payload P] (PLAN-r3 4): a read-only Q2 preview of
 *  the current C, O and P. Every stage runs in this invocation; nothing is written, no process is spawned, stdout carries the one envelope and
 *  stderr stays empty (an unexpected exception is E99.internal here, never the main catch). deps.engine replaces the refill (tests only). */
const PRESET_NAME_KO = { balanced: '균형형', economy: '절약형', 'max-performance': '최대 성능형' };
const pinShapeOk = (p) => !!p && typeof p === 'object' && !Array.isArray(p) && typeof p.canonicalRoot === 'string' && Array.isArray(p.skills)
  && p.skills.every((s) => !!s && typeof s === 'object' && !Array.isArray(s) && typeof s.name === 'string');
function cmdPresetPreview(f, deps) {
  try {
    const miss = need(f, ['--config-draft', '--observations', '--preset']);
    if (miss) return usage('missing ' + miss);
    const preset = f['--preset'];
    if (!Object.prototype.hasOwnProperty.call(PRESET_NAME_KO, preset)) return usage('unknown preset ' + preset + ' (balanced, economy or max-performance)');
    // presence, not truthiness: an explicitly supplied --payload (even empty) must be absolute; only an omitted one selects the packaged default
    const hasPayload = Object.prototype.hasOwnProperty.call(f, '--payload');
    for (const k of ['--config-draft', '--observations', ...(hasPayload ? ['--payload'] : [])]) if (!isAbs(f[k])) return usage(k + ' must be absolute');
    let cBuf, oBuf, C, O, pl;
    try {
      cBuf = fs.readFileSync(f['--config-draft']); C = parseInput(cBuf.toString('utf8'), 'config draft');
      oBuf = fs.readFileSync(f['--observations']); O = parseInput(oBuf.toString('utf8'), 'observations');
      pl = loadPayload(hasPayload ? f['--payload'] : DEFAULT_PAYLOAD);
    } catch (e) { return usage('input unreadable: ' + e.message); }
    if (!pinShapeOk(pl.pin)) return usage('payload pin invalid: external-skills.pin.json is not a pin object');
    if (isV2(C)) return usage(CONFIG_VERSION_MSG, 'E00.config-version');
    const ce = schemaErrors('config', C);
    if (ce.length) return usage('config draft is not schema-valid: ' + ce.slice(0, 3).join('; '), 'E00.config-schema');
    const oe = schemaErrors('observations', O);
    if (oe.length) return usage('observations are not schema-valid: ' + oe.slice(0, 3).join('; '), 'E00.observations-schema');
    if (pl.blErrors.length) return packError({ code: 'E15.baseline', class: 'ERROR', message: ('payload recommendation-baseline.json invalid: ' + pl.blErrors.slice(0, 4).join('; ')).slice(0, 400) });
    C = normalizeConfig(C).config;
    // v3.2: adapter (inputs and the scope probe of C.homes, the same homes the refill keeps) + the pure engine
    const inputsMeta = { configDraft: { path: f['--config-draft'], bytes: cBuf.length, sha256: sha256Buf(cBuf) }, observations: { path: f['--observations'], bytes: oBuf.length, sha256: sha256Buf(oBuf) }, payload: payloadMeta(pl) };
    return presetPreview({ C, O, bl: pl.bl, pin: pl.pin, preset, inputsMeta, scopeFindings: scopeProbe(C.homes.allowlist, pl.pin), refill: deps && deps.engine });
  } catch (e) {
    return { status: 'ERROR', exitCode: 70, findings: [{ code: 'E99.internal', class: 'ERROR', message: String(e && e.message !== undefined ? e.message : e).slice(0, 400) }], data: {} };
  }
}
/** v3.2 shared draft-command shell (V32_ENGINE_PLAN 2.1, 3.7, 4): USAGE checks before any computation, loadInputs (Q1 K0 first), precheck
 *  for W0-W4, scopeProbe on the same C, the engine, then writeDraft for W5-W8 only for DRAFT with --out. Exit 0 DRAFT/APPLIED, 2 BLOCK, 64, 70. */
const HEX64 = /^[0-9a-f]{64}$/;
function draftCommand(f, deps, which) {
  try {
    if (!f['--observations']) return usage('missing --observations');
    const inPlace = !!f['--allow-in-place'], hasBase = '--base-sha256' in f;
    if (inPlace !== hasBase) return usage('--allow-in-place and --base-sha256 go together');
    if ((inPlace || hasBase) && !f['--out']) return usage('--allow-in-place needs --out');
    if (hasBase && !HEX64.test(f['--base-sha256'])) return usage('--base-sha256 must be 64 lowercase hex');
    if (f['--out'] && !isAbs(f['--out'])) return usage('--out must be absolute');
    const hasPayload = Object.prototype.hasOwnProperty.call(f, '--payload');
    const inp = loadInputs({ configDraft: f['--config-draft'] || null, q1: f['--q1'] || null, observations: f['--observations'], payload: hasPayload ? f['--payload'] : undefined });
    if (inp.usage) return usage(inp.usage, inp.code);
    if (inp.packError) return packError(inp.packError);
    const wopts = { protect: { configDraft: f['--config-draft'] || null, observations: f['--observations'], q1: f['--q1'] || null }, payloadDir: inp.pl.dir, allowInPlace: inPlace, baseSha256: f['--base-sha256'] || null, inputSha256: inp.inputSha256 };
    let state = null;
    if (f['--out']) {
      const pc = precheck(f['--out'], wopts);
      if (pc.usage) return usage(pc.usage);
      if (!pc.ok) return { status: 'BLOCK', exitCode: 2, findings: [pc.finding], data: {} };
      state = pc.state;
    }
    const scopeFindings = scopeProbe(inp.C.homes.allowlist, inp.pl.pin);
    const common = { C: inp.C, O: inp.O, bl: inp.pl.bl, pin: inp.pl.pin, inputsMeta: inp.inputsMeta, scopeFindings, schemas: inp.schemas };
    const r = which === 'preset' ? applyPreset({ ...common, source: inp.source, preset: f['--preset'], resetManual: !!f['--reset-manual'], refill: deps && deps.engine })
      : applyBackupRule({ ...common, rule: f['--rule'] === undefined ? null : f['--rule'], clearCap: f['--clear-cap'] || null, pinAll: !!f['--pin-all'] });
    if (r.status !== 'DRAFT' || !f['--out']) return { status: r.status, exitCode: r.exitCode, findings: r.findings, data: r.data };
    const w = writeDraft(f['--out'], r.bytes, wopts, state);
    return w.ok ? finishDraft(r, { out: w.path, written: true }) : finishDraft(r, { finding: w.finding });
  } catch (e) {
    return { status: 'ERROR', exitCode: 70, findings: [{ code: 'E99.internal', class: 'ERROR', message: String(e && e.message !== undefined ? e.message : e).slice(0, 400) }], data: {} };
  }
}
/** preset-apply --observations O --preset P (--config-draft C | --q1 Q) [--payload P] [--reset-manual] [--out OUT [--allow-in-place --base-sha256 H]] */
function cmdPresetApply(f, deps) {
  if (!f['--preset']) return usage('missing --preset');
  if (!Object.prototype.hasOwnProperty.call(PRESET_NAME_KO, f['--preset'])) return usage('unknown preset ' + f['--preset'] + ' (balanced, economy or max-performance)');
  if (!!f['--config-draft'] === !!f['--q1']) return usage('exactly one of --config-draft or --q1');
  if (f['--q1'] && f['--allow-in-place']) return usage('--allow-in-place needs --config-draft');
  return draftCommand(f, deps, 'preset');
}
/** backup-rule --config-draft C --observations O (--rule "<text>" | --clear-cap owner|reviewQa) [--pin-all] [--payload P] [--out OUT [--allow-in-place --base-sha256 H]] */
function cmdBackupRule(f, deps) {
  if (!f['--config-draft']) return usage('missing --config-draft');
  if (('--rule' in f) === ('--clear-cap' in f)) return usage('exactly one of --rule or --clear-cap');
  if ('--clear-cap' in f && !['owner', 'reviewQa'].includes(f['--clear-cap'])) return usage('--clear-cap is owner or reviewQa');
  if (f['--pin-all'] && !('--rule' in f)) return usage('--pin-all needs an assign --rule');
  return draftCommand(f, deps, 'rule');
}
function cmdBuildPack(f) {
  if (!f['--output']) return usage('missing --output');
  const o = checkOutput(f['--output']);
  if (o.error) return usage(o.error);
  return buildPack(o.path);
}
function parseWizard(args) {
  const options = Object.fromEntries(['orca-home','config','observations','mode-id','port','timeout-ms','payload','from'].map(k => [k, {type:'string'}]));
  options['no-open'] = {type:'boolean'};
  options['no-update-check'] = {type:'boolean'};
  try {
    const {values,tokens} = parseOptions({options,args,tokens:true});
    if (tokens.length !== Object.keys(values).length) return usage('duplicate wizard flag');
    return cmdWizard(Object.fromEntries(Object.entries(values).map(([k,v]) => ['--'+k,v])));
  } catch (e) { return usage(e.message); }
}
function cmdWizard(f) {
  for(const k of ['--orca-home','--observations',...['--config','--payload'].filter(k=>k in f)]) if(!isAbs(f[k]))return usage(k+' must be absolute');
  const orcaHome=f['--orca-home'], observations=f['--observations'], modeId=f['--mode-id'];
  if(checkWrite(orcaHome,'dir').codes.length)return usage('invalid candidate home');
  if('--from' in f&&!SENDER.test(f['--from']))return usage('--from must be the Orca handle of the calling session itself');
  if(modeId!==undefined&&!/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(modeId))return usage('invalid mode ID');
  for(const [k,min,max] of [['--port',1024,65535],['--timeout-ms',60000,86400000]]){
    if(k in f && (!/^\d+$/.test(f[k]) || (Number(f[k])!==0 && (Number(f[k])<min||Number(f[k])>max))))return usage('invalid '+k);
  }
  if(f['--config']){
    try{const config=readInputJson(f['--config'],'config');if(modeId&&config.mode?.id!==modeId)return usage('mode ID differs from config');}
    catch(e){return usage('config unreadable');}
  }
  return {status:'READY',exitCode:0,data:{...('--from' in f?{from:f['--from']}:{}),orcaHome,observations,config:f['--config'],payload:f['--payload'],modeId,port:Number(f['--port']??0),timeoutMs:Number(f['--timeout-ms']??600000),open:!f['--no-open'],updateCheck:!f['--no-update-check'],skillPackCheck:!f['--no-update-check']}};
}
export function main(argv, deps) {
  if(argv[0]==='wizard')return env('wizard',parseWizard(argv.slice(1)));
  const a = parseArgs(argv);
  if (a.error) return env(a.cmd || '', usage(a.error));
  let r;
  try {
    r = { recommend: cmdRecommend, validate: cmdValidate, plan: (f) => cmdPlan(f, false), 'partial-edit': (f) => cmdPlan(f, true), install: cmdInstall, details: cmdDetails, rollback: cmdRollback, probe: cmdProbe, 'build-pack': cmdBuildPack, 'preset-preview': (f) => cmdPresetPreview(f, deps),
      'preset-apply': (f) => cmdPresetApply(f, deps), 'backup-rule': (f) => cmdBackupRule(f, deps) }[a.cmd](a.f);
  } catch (e) {
    process.stderr.write(String(e.stack || e) + '\n');
    r = { status: 'ERROR', exitCode: 70, findings: [{ code: 'E99.internal', class: 'ERROR', message: String(e.message).slice(0, 400) }] };
  }
  return env(a.cmd, r);
}
const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const isMain = process.argv[1] && norm(path.resolve(process.argv[1])) === norm(fileURLToPath(import.meta.url));
if (isMain) {
  const out = main(process.argv.slice(2));
  if(out.command==='wizard'&&out.status==='READY'){
    try{const {startWizard}=await import('./lib/wizard-server.mjs');await startWizard(out.data);}
    catch(e){const failure=e.result??packError({code:'E99.internal',class:'ERROR',message:'wizard startup failed'});
      process.stdout.write(JSON.stringify(env('wizard',failure))+'\n');process.exitCode=failure.exitCode;}
  }else{
  process.stdout.write(JSON.stringify(out) + '\n');
  process.exitCode = out.exitCode;
  }
}
