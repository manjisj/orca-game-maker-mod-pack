// probe (SCHEMAS.md 4): bounded-timeout evidence collection. Probe errors become evidence, never a non-zero exit.
// Executables and argv come only from the fixed ADAPTERS table below. A --fixture is data only (recorded exit codes and output);
// it can never choose a process. Tests inject a runner in-process; the CLI never accepts one.
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { sha256 } from './canonical-json.mjs';
import { resolveDeveloper } from './developer.mjs';
import { joinP, physical, isAbs, cmpKey, expandHome } from './paths.mjs';
import { pathState } from './fsx.mjs';
import { drift as pinDrift } from './pin.mjs';
import { check } from './schema-lite.mjs';
import { TOOL } from './plan.mjs';
import { runCli } from './winexec.mjs';
export const MAX_MODELS = 64, MAX_MODEL_ID = 64;
const EFFORT_SET = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Models a schema-3 config names for provider p (allowedPool, the stored role cells of that provider, artCorrection, provider delegates), each with the efforts it names. */
export function configModels(cfg, p) {
  const out = [], add = (model, efforts) => { if (!model) return; let e = out.find((x) => x.model === model); if (!e) out.push((e = { model, efforts: [] })); for (const x of efforts) if (x && !e.efforts.includes(x)) e.efforts.push(x); };
  for (const e of (cfg.providers[p] && cfg.providers[p].allowedPool) || []) add(e.model, e.efforts);
  for (const t of Object.keys(cfg.tracks || {})) for (const r of Object.keys(cfg.tracks[t])) { const R = cfg.tracks[t][r]; if (R && R.provider === p) for (const c of Object.values(R.cells || {})) add(c.model, [c.effort]); }
  if (cfg.artCorrection && cfg.artCorrection.provider === p) add(cfg.artCorrection.model, [cfg.artCorrection.effort]);
  for (const g of cfg.toolDelegates || []) if (g.route.kind === 'provider' && g.route.provider === p) add(g.route.model, [g.route.effort]);
  return out.map((e) => ({ model: e.model, efforts: EFFORT_SET.filter((x) => e.efforts.includes(x)), effort: e.efforts[0] }));
}

export const PROVIDERS = ['claude', 'codex', 'antigravity'];
export const CAPS = ['code.exec', 'image.view', 'image.generate', 'web.search', 'screen.control'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Supported provider evidence paths, matched to the real Windows CLIs verified on 2026-12-03 (Phase 3 QA r1 fix):
 *  - claude 2.1.334: no models subcommand. Efforts come from `claude --help` (`--effort <level>` choices); models are the
 *    `modelSettings` keys of <home>/settings.json plus the first-party catalog below, tagged as such in their evidence.
 *  - codex 0.173.0: `codex login status` writes its status to stderr; no models subcommand, models come from <codex home>/models_cache.json.
 *  - agy 1.5.22: `agy models` prints tab-delimited `<id>\t<display>` lines (no --json); no auth subcommand, so login is read
 *    from Orca's `account list --json` antigravity section.
 *  Model sources: argv (run the exe with these args), help (run the exe with these args and parse --effort), file (read a file in the home). */
export const ADAPTERS = {
  claude: { exe: 'claude', version: ['--version'], auth: { via: 'argv', argv: ['auth', 'status', '--json'] }, models: { via: 'help', argv: ['--help'], settingsFile: 'settings.json', defaultHome: '.claude' },
    catalog: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'], homeEnv: 'CLAUDE_CONFIG_DIR', builtin: ['code.exec', 'image.view', 'web.search'] },
  codex: { exe: 'codex', version: ['--version'], auth: { via: 'argv', argv: ['login', 'status'] }, models: { via: 'file', file: 'models_cache.json', defaultHome: '.codex' }, homeEnv: 'CODEX_HOME', builtin: ['code.exec', 'image.view', 'web.search'] },
  antigravity: { exe: 'agy', version: ['--version'], auth: { via: 'orca-account' }, models: { via: 'argv', argv: ['models'] }, homeEnv: 'GEMINI_CLI_HOME', builtin: ['code.exec', 'image.view', 'image.generate', 'web.search'] },
};
/** Orca CLI, read-only queries only. The executable comes from ORCA_CLI_COMMAND or 'orca', never from a fixture. */
export const ORCA = { accounts: ['account', 'list', '--json'], agents: ['agent', 'installed', '--json'] };
export const orcaExe = () => process.env.ORCA_CLI_COMMAND || 'orca';
const iso = () => new Date().toISOString();
const clampMs = (n) => Math.max(0, Math.min(15000, Math.round(n)));
const FIXTURE_ENTRY_KEYS = new Set(['exitCode', 'stdout', 'stderr', 'durationMs', 'timeout', 'notFound', 'declared']);
const FIXTURE_KEYS = ['cli', 'login', 'models', 'settings', 'modelsFallback'];

const isMap = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
/** Validate a fixture as pure data. Returns an error string or null. Every level is shape-checked (review r2 #4): the fixture itself and
 *  every nested map (commands, a provider's commands, caps, online and each online entry) must be a plain object, so JSON null, false,
 *  numbers or arrays at any level are refused instead of being read as "no fixture" or throwing. */
export function fixtureError(fx) {
  if (!isMap(fx)) return 'fixture must be an object (got ' + (fx === null ? 'null' : Array.isArray(fx) ? 'array' : typeof fx) + ')';
  for (const k of Object.keys(fx)) if (!['commands', 'online'].includes(k)) return 'unknown fixture key ' + k;
  if ('commands' in fx && !isMap(fx.commands)) return 'commands must be an object';
  if ('online' in fx && !isMap(fx.online)) return 'online must be an object';
  const entry = (e, where) => {
    if (!isMap(e)) return where + ': entry must be an object';
    for (const k of Object.keys(e)) if (!FIXTURE_ENTRY_KEYS.has(k)) return where + ': key ' + k + ' is not allowed (fixtures are data only)';
    if ('exitCode' in e && !Number.isInteger(e.exitCode)) return where + ': exitCode must be an integer';
    if ('stdout' in e && typeof e.stdout !== 'string') return where + ': stdout must be a string';
    if ('stderr' in e && typeof e.stderr !== 'string') return where + ': stderr must be a string';
    if ('declared' in e && typeof e.declared !== 'string') return where + ': declared must be a string';
    if ('durationMs' in e && (!Number.isInteger(e.durationMs) || e.durationMs < 0)) return where + ': durationMs must be a non-negative integer';
    for (const b of ['timeout', 'notFound']) if (b in e && typeof e[b] !== 'boolean') return where + ': ' + b + ' must be a boolean';
    return null;
  };
  for (const [p, E] of Object.entries(fx.commands || {})) {
    if (p === 'orca') {
      if (!isMap(E)) return 'commands.orca must be an object';
      for (const [k, e] of Object.entries(E)) { if (!['accounts', 'agents'].includes(k)) return 'unknown fixture command orca.' + k; const x = entry(e, 'orca.' + k); if (x) return x; }
      continue;
    }
    if (!PROVIDERS.includes(p)) return 'unknown provider in fixture: ' + p;
    if (!isMap(E)) return 'commands.' + p + ' must be an object';
    for (const [k, e] of Object.entries(E)) {
      if (k === 'caps') { if (!isMap(e)) return p + '.caps must be an object'; for (const [c, ce] of Object.entries(e)) { if (!CAPS.includes(c)) return 'unknown capability ' + c; const x = entry(ce, p + '.caps.' + c); if (x) return x; } continue; }
      if (!FIXTURE_KEYS.includes(k)) return 'unknown fixture command ' + p + '.' + k;
      const x = entry(e, p + '.' + k); if (x) return x;
    }
  }
  for (const [m, e] of Object.entries(fx.online || {})) {
    if (!isMap(e)) return 'online.' + m + ': entry must be an object';
    for (const k of Object.keys(e)) if (!['detail', 'url', 'efforts'].includes(k)) return 'online.' + m + ': key ' + k + ' is not allowed';
    if ('detail' in e && typeof e.detail !== 'string') return 'online.' + m + ': detail must be a string';
    if ('url' in e && typeof e.url !== 'string') return 'online.' + m + ': url must be a string';
    if ('efforts' in e && (!Array.isArray(e.efforts) || e.efforts.some((x) => typeof x !== 'string'))) return 'online.' + m + ': efforts must be an array of strings';
  }
  return null;
}
/** Validate provider names and account specs before any process can start. */
export function probeInputError({ providers, accounts = {} }) {
  for (const p of providers) if (!PROVIDERS.includes(p)) return 'unknown provider ' + p;
  for (const [p, a] of Object.entries(accounts)) {
    if (!PROVIDERS.includes(p)) return 'unknown provider in --accounts: ' + p;
    if (a.kind === 'global') continue;
    if (a.kind !== 'orca-managed' || typeof a.id !== 'string' || !a.id || a.id.length > 128 || !isAbs(a.home)) return 'account for ' + p + ' must be global or orca-managed:<id>:<absolute home>';
  }
  return null;
}
/** Default runner: only adapter argv, no shell. On Windows the executable is resolved by winexec.mjs (PATH x PATHEXT, no current
 *  directory; npm .cmd wrappers run their bin target directly); elsewhere the name goes to spawnSync unchanged. */
export function realRunner(argv, { timeoutMs, env }) {
  if (process.platform === 'win32') return runCli(argv, { timeoutMs, env: { ...process.env, ...env } });
  const t0 = Date.now(), r = spawnSync(argv[0], argv.slice(1), { timeout: timeoutMs, env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, shell: false });
  const durationMs = Date.now() - t0;
  if (r.error && r.error.code === 'ETIMEDOUT') return { kind: 'timeout', durationMs };
  if (r.error) return { kind: r.error.code === 'ENOENT' ? 'not-found' : 'spawn-error', durationMs };
  return { kind: 'exit', exitCode: r.status, stdout: r.stdout || '', stderr: r.stderr || '', durationMs };
}
/** Default file reader for file-backed evidence (codex models_cache.json, claude settings.json): read-only, no process. */
export function realReader(file) {
  const t0 = Date.now();
  try { return { kind: 'exit', exitCode: 0, stdout: fs.readFileSync(file, 'utf8'), stderr: '', durationMs: Date.now() - t0 }; }
  catch (e) { return { kind: e && e.code === 'ENOENT' ? 'not-found' : 'spawn-error', durationMs: Date.now() - t0 }; }
}
const notRun = () => ({ kind: 'not-run', durationMs: 0 });
function fixtureRunner(fx) {
  return (argv, { provider, key }) => {
    const e = fx.commands && fx.commands[provider] && fx.commands[provider][key];
    if (!e) return { kind: 'not-run', durationMs: 0 };
    if (e.timeout) return { kind: 'timeout', durationMs: 15001 };
    if (e.notFound) return { kind: 'not-found', durationMs: e.durationMs || 5 };
    return { kind: 'exit', exitCode: e.exitCode ?? 0, stdout: e.stdout || '', stderr: e.stderr || '', durationMs: e.durationMs ?? 50 };
  };
}
/** Combined process text: some CLIs (codex login status) print their status on stderr with an empty stdout. */
export const combined = (res) => (String(res.stdout || '') + '\n' + String(res.stderr || '')).trim();
/** Reported auth state: JSON {loggedIn|authenticated|logged_in} first, then phrases. Logged-out wins over a zero exit code. */
export function parseAuth(stdout) {
  const s = String(stdout || '').trim();
  try { const j = JSON.parse(s); for (const k of ['loggedIn', 'logged_in', 'authenticated', 'isLoggedIn']) if (typeof j[k] === 'boolean') return j[k] ? 'logged-in' : 'logged-out'; } catch { /* text */ }
  // negations are checked before positive phrases, so "No API key configured" or "Not logged in" never reads as logged in (review: delta r1 #2)
  if (/\b(not logged in|logged out|not authenticated|unauthenticated|no credentials|login required|please (log|sign) in|not signed in|signed out|no api key( is)? configured|api key (is )?not configured|no api key)\b/i.test(s)) return 'logged-out';
  if (/\b(logged in|authenticated|signed in|api key configured)\b/i.test(s)) return 'logged-in';
  return 'unknown';
}
function evidence(res, command, { auth = false, text = null } = {}) {
  const at = iso();
  if (res.kind === 'not-run') return { state: 'inconclusive', source: 'local-probe', at, reason: 'not-run', durationMs: 0, command };
  if (res.kind === 'timeout') return { state: 'inconclusive', source: 'local-probe', at, reason: 'timeout', durationMs: Math.min(16000, res.durationMs), command };
  if (res.kind === 'spawn-error') return { state: 'inconclusive', source: 'local-probe', at, reason: 'spawn-error', durationMs: clampMs(res.durationMs), command, ...(res.detail ? { detail: String(res.detail).slice(0, 500) } : {}) };
  if (res.kind === 'not-found') return { state: 'missing', source: 'local-probe', at, command, reason: 'not-found', exitCode: null, durationMs: clampMs(res.durationMs) };
  if (res.exitCode !== 0) return { state: 'missing', source: 'local-probe', at, command, reason: auth ? 'auth-required' : 'nonzero-exit', exitCode: res.exitCode, durationMs: clampMs(res.durationMs) };
  if (auth) {
    const a = parseAuth(text ?? combined(res));
    if (a === 'logged-out') return { state: 'missing', source: 'local-probe', at, command, reason: 'auth-required', exitCode: 0, durationMs: clampMs(res.durationMs), detail: 'exit 0 but the CLI reports logged out' };
    if (a === 'unknown') return { state: 'inconclusive', source: 'local-probe', at, reason: 'parse-error', durationMs: clampMs(res.durationMs), command, detail: 'auth state not reported' };
  }
  return { state: 'observed', source: 'local-probe', at, command, exitCode: 0, durationMs: clampMs(res.durationMs), outputSha256: sha256(text ?? (auth && String(res.stderr || '').trim() ? combined(res) : res.stdout)) };
}
const normEfforts = (list) => EFFORTS.filter((e) => list.includes(e));

/** Legacy/generic recorded model list: a JSON array of {id, efforts}. Returns null when the text is not that shape. */
function parseGenericModels(text) {
  let j; try { j = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(j)) return null;
  return j.filter((m) => m && typeof m.id === 'string' && m.id).map((m) => ({ id: m.id, efforts: normEfforts(Array.isArray(m.efforts) ? m.efforts : []) }));
}
/** agy models: stdout lines `<id>\t<display>`. Effort-suffixed ids are grouped into a base model with its efforts, and every exact id is
 *  kept too (an exact suffixed id lists its own effort), so hosted entries such as claude-opus-5-5-medium are never lost. */
export function parseAgyModels(stdout) {
  const exact = [], groups = new Map();
  for (const line of String(stdout || '').split(/\r?\n/)) {
    if (!line.includes('\t')) continue;
    const id = line.split('\t')[0].trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id) || exact.some((m) => m.id === id)) continue;
    const m = /^(.+)-(low|medium|high|xhigh|max)$/.exec(id);
    exact.push({ id, efforts: m ? [m[2]] : [] });
    if (m) { if (!groups.has(m[1])) groups.set(m[1], new Set()); groups.get(m[1]).add(m[2]); }
  }
  const out = [];
  for (const [base, set] of groups) { const ex = exact.find((x) => x.id === base); if (ex) ex.efforts = normEfforts([...ex.efforts, ...set]); else out.push({ id: base, efforts: normEfforts([...set]) }); }
  return [...out, ...exact];
}
/** codex models_cache.json: models[].slug with models[].supported_reasoning_levels[].effort. Effort labels outside the schema set are
 *  dropped and named in dropped. Returns null when the text is not that shape. */
export function parseCodexModelsCache(text) {
  let j; try { j = JSON.parse(text); } catch { return null; }
  if (!isMap(j) || !Array.isArray(j.models)) return null;
  const dropped = new Set(), models = [];
  for (const m of j.models) {
    if (!isMap(m) || typeof m.slug !== 'string' || !m.slug || models.some((x) => x.id === m.slug)) continue;
    const raw = (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : []).map((x) => (isMap(x) ? x.effort : x)).filter((x) => typeof x === 'string');
    for (const e of raw) if (!EFFORTS.includes(e)) dropped.add(e);
    models.push({ id: m.slug, efforts: normEfforts(raw) });
  }
  return { models, dropped: [...dropped] };
}
/** claude --help: the choices listed for `--effort <level>`, e.g. "(low, medium, high, xhigh, max)", possibly on the next line. */
export function parseClaudeHelpEfforts(help) {
  const lines = String(help || '').split(/\r?\n/), i = lines.findIndex((l) => /--effort\b/.test(l));
  if (i < 0) return [];
  const m = /\(([^)]*)\)/.exec(lines.slice(i, i + 3).join(' '));
  return m ? normEfforts(m[1].split(/[,|\s]+/).map((s) => s.trim().toLowerCase())) : [];
}
/** claude settings.json: the keys of modelSettings that look like model ids. */
export function parseClaudeSettingsModels(text) {
  let j; try { j = JSON.parse(text); } catch { return []; }
  return isMap(j) && isMap(j.modelSettings) ? Object.keys(j.modelSettings).filter((k) => /^claude-[a-z0-9.-]+$/.test(k)) : [];
}
/** Orca `account list --json`: the antigravity sign-in state. agy has no auth subcommand, so this is its only login evidence. */
export function antigravityLoginFromOrca(res, command, acct = { kind: 'global' }) {
  const at = iso(), dur = clampMs(res.durationMs || 0), tag = 'no-native-auth-cli: agy has no auth subcommand; ';
  if (res.kind !== 'exit') return { state: 'inconclusive', source: 'local-probe', at, reason: res.kind === 'timeout' ? 'timeout' : res.kind === 'spawn-error' ? 'spawn-error' : 'not-run', durationMs: res.kind === 'timeout' ? Math.min(16000, res.durationMs) : dur, command, detail: (tag + 'Orca CLI unavailable (' + res.kind + ')' + (res.detail ? '; ' + res.detail : '')).slice(0, 500) };
  if (res.exitCode !== 0) return { state: 'inconclusive', source: 'local-probe', at, reason: 'spawn-error', durationMs: dur, command, detail: tag + 'Orca CLI exited ' + res.exitCode };
  let ag;
  try { const j = JSON.parse(res.stdout); ag = isMap(j) && isMap(j.result) ? j.result.antigravity : undefined; } catch { ag = undefined; }
  if (!isMap(ag)) return { state: 'inconclusive', source: 'local-probe', at, reason: 'parse-error', durationMs: dur, command, detail: tag + 'Orca account list has no antigravity section' };
  if (ag.agyInstalled !== true) return { state: 'inconclusive', source: 'local-probe', at, reason: 'parse-error', durationMs: dur, command, detail: tag + 'Orca reports agy not installed' };
  if (acct && acct.kind === 'orca-managed') {
    // a managed account is certified only when Orca binds that exact id to the signed-in current account (review: delta r1 #1)
    const entry = Array.isArray(ag.accounts) ? ag.accounts.find((a) => isMap(a) && a.id === acct.id) : undefined;
    if (!entry) return { state: 'inconclusive', source: 'local-probe', at, reason: 'parse-error', durationMs: dur, command, detail: tag + 'managed account ' + String(acct.id).slice(0, 128) + ' is not in Orca antigravity.accounts' };
    const cur = isMap(ag.currentAccount) ? ag.currentAccount : null;
    const bound = (ag.activeAccountId === acct.id || ag.selectedAccountId === acct.id) && cur && typeof cur.email === 'string' && cur.email && entry.email === cur.email;
    if (!bound) return { state: 'inconclusive', source: 'local-probe', at, reason: 'parse-error', durationMs: dur, command, detail: tag + 'managed account ' + String(acct.id).slice(0, 128) + ' is not bound to the current Antigravity account' };
    if (ag.chatAgySignedOut === false) return { state: 'observed', source: 'local-probe', at, command, exitCode: 0, durationMs: dur, outputSha256: sha256(res.stdout), detail: 'Orca account list: managed antigravity account ' + String(acct.id).slice(0, 128) + ' is the active, signed-in current account' };
    if (ag.chatAgySignedOut === true) return { state: 'missing', source: 'local-probe', at, command, reason: 'auth-required', exitCode: 0, durationMs: dur, detail: 'Orca account list: managed antigravity account is active but signed out' };
    // card-v371-wincli-02 addendum: some Orca builds omit chatAgySignedOut; an installed agy with this bound current account then counts as signed in
    if (ag.chatAgySignedOut === undefined || ag.chatAgySignedOut === null) return { state: 'observed', source: 'local-probe', at, command, exitCode: 0, durationMs: dur, outputSha256: sha256(res.stdout), detail: 'Orca account list: managed antigravity account ' + String(acct.id).slice(0, 128) + ' is the active current account; chatAgySignedOut was not reported by this Orca' };
    return { state: 'inconclusive', source: 'local-probe', at, reason: 'parse-error', durationMs: dur, command, detail: tag + 'sign-in state not reported' };
  }
  const signedIn = ag.chatAgySignedOut === false && Boolean(isMap(ag.currentAccount) && ag.currentAccount.email);
  if (signedIn) return { state: 'observed', source: 'local-probe', at, command, exitCode: 0, durationMs: dur, outputSha256: sha256(res.stdout), detail: 'Orca account list: antigravity agyInstalled, chatAgySignedOut false, current account present' };
  const flagAbsent = ag.chatAgySignedOut === undefined || ag.chatAgySignedOut === null;
  if (flagAbsent && isMap(ag.currentAccount) && typeof ag.currentAccount.email === 'string' && ag.currentAccount.email.length > 0) return { state: 'observed', source: 'local-probe', at, command, exitCode: 0, durationMs: dur, outputSha256: sha256(res.stdout), detail: 'Orca account list: antigravity agyInstalled, current account present; chatAgySignedOut was not reported by this Orca' };
  if (ag.chatAgySignedOut === true || !isMap(ag.currentAccount) || !ag.currentAccount.email) return { state: 'missing', source: 'local-probe', at, command, reason: 'auth-required', exitCode: 0, durationMs: dur, detail: 'Orca account list: antigravity is signed out or has no current account' };
  return { state: 'inconclusive', source: 'local-probe', at, reason: 'parse-error', durationMs: dur, command, detail: tag + 'sign-in state not reported' };
}
/** Orca `account list --json`: whether provider p lists managed account id. null when Orca gave no usable answer. */
export function orcaListsAccount(res, p, id) {
  if (!res || res.kind !== 'exit' || res.exitCode !== 0) return null;
  try { const j = JSON.parse(res.stdout), sec = j && j.result && j.result[p]; if (!isMap(sec) || !Array.isArray(sec.accounts)) return null; return sec.accounts.some((a) => isMap(a) && a.id === id); } catch { return null; }
}
/** Orca `account list --json`: explicit authenticated-state proof bound to managed account id: rateLimits[p].status 'ok' read by that
 *  exact account (usageMetadata.readingAccount.accountId or authProvenance 'profile:<id>'). Registration alone is never proof.
 *  Fail closed on contrary identity (review: delta r2 #1): every explicit identifier present in the same record (readingAccount.accountId,
 *  attemptedAccount.accountId, authProvenance) must name this exact id; any present identifier that disagrees, or an identifier
 *  container of an unexpected shape, voids the proof so the login stays inconclusive. */
export function orcaAuthProof(res, p, id) {
  if (!res || res.kind !== 'exit' || res.exitCode !== 0) return false;
  if (typeof id !== 'string' || !id) return false;
  try {
    const j = JSON.parse(res.stdout), rl = j && j.result && j.result.rateLimits && j.result.rateLimits[p];
    if (!isMap(rl) || rl.status !== 'ok' || (rl.error !== null && rl.error !== undefined)) return false;
    const um = isMap(rl.usageMetadata) ? rl.usageMetadata : {};
    const present = (v) => v !== undefined && v !== null && v !== '';
    // every account container (in usageMetadata or on the record itself) that names an account must name this one
    for (const src of [um, rl]) for (const k of ['readingAccount', 'attemptedAccount']) {
      const a = src[k];
      if (!present(a)) continue;
      if (!isMap(a)) return false;
      if (present(a.accountId) && a.accountId !== id) return false;
    }
    // any explicit provenance must be this exact profile; another profile or any other non-empty provenance is contrary evidence
    for (const src of [um, rl]) if (present(src.authProvenance) && src.authProvenance !== 'profile:' + id) return false;
    return (isMap(um.readingAccount) && um.readingAccount.accountId === id) || um.authProvenance === 'profile:' + id;
  } catch { return false; }
}
/** Orca `agent installed --json`: whether agent p is listed. null when Orca gave no usable answer. */
export function orcaListsAgent(res, p) {
  if (!res || res.kind !== 'exit' || res.exitCode !== 0) return null;
  try { const j = JSON.parse(res.stdout), a = j && j.result && j.result.agents; return Array.isArray(a) ? a.some((x) => isMap(x) && x.id === p) : null; } catch { return null; }
}

/** opts: {providers, accounts, timeoutMs, onlineLookup, fixture, config, pin, runner (tests only), reader (tests only), lookup (tests only)}.
 *  A fixture is present when the key holds any value other than undefined (review r2 #4): presence is never inferred from truthiness,
 *  so a supplied JSON null or false is validated (and refused) before any runner is chosen; it can never fall through to realRunner.
 *  Online lookup (review r2 #5): the only lookup sources are the fixture's recorded online map and an in-process lookup(modelId)
 *  callback injected by tests; the CLI wires no network adapter. lookupCalls counts lookups that actually executed; with no source the
 *  model evidence is inconclusive/not-run and lookupCalls stays 0. */
export function probe(opts) {
  const cfg = opts.config || null, timeoutMs = opts.timeoutMs || 12000, calls = [];
  const provs = opts.providers || (cfg ? Object.keys(cfg.providers) : PROVIDERS);
  const accounts = { ...(opts.accounts || {}) };
  const ie = probeInputError({ providers: provs, accounts });
  if (ie) throw Object.assign(new Error(ie), { usage: true });
  const hasFx = opts.fixture !== undefined;
  if (hasFx) { const fe = fixtureError(opts.fixture); if (fe) throw Object.assign(new Error(fe), { usage: true }); }
  if (opts.lookup !== undefined && typeof opts.lookup !== 'function') throw Object.assign(new Error('lookup must be a function'), { usage: true });
  if (opts.reader !== undefined && typeof opts.reader !== 'function') throw Object.assign(new Error('reader must be a function'), { usage: true });
  const runner = hasFx ? fixtureRunner(opts.fixture) : opts.runner || realRunner;
  // Files are read for real only on a live probe; a fixture serves them as recorded data and an injected test runner gets no real reads.
  const reader = hasFx ? (file, { provider, key }) => fixtureRunner(opts.fixture)(null, { provider, key }) : opts.reader || (opts.runner ? notRun : realReader);
  const orcaMemo = {};
  const orca = (key) => { if (!orcaMemo[key]) { const argv = [orcaExe(), ...ORCA[key]]; calls.push({ provider: 'orca', key, argv, env: {} }); orcaMemo[key] = runner(argv, { timeoutMs, env: {}, provider: 'orca', key }); } return orcaMemo[key]; };
  const orcaCmd = (key) => 'orca ' + ORCA[key].join(' ');
  const lookupFn = hasFx ? (opts.fixture.online ? (m) => (Object.prototype.hasOwnProperty.call(opts.fixture.online, m) ? opts.fixture.online[m] : null) : null) : opts.lookup || null;
  const out = { schemaVersion: 2, probedAt: iso(), tool: { name: TOOL.name, version: TOOL.version }, host: { platform: process.platform, node: process.version }, timeoutMs, onlineLookup: { enabled: !!opts.onlineLookup, models: [] }, providers: {}, skills: { pinCommit: opts.pin.commit, perHome: [] } };
  let lookupCalls = 0;
  for (const p of provs) {
    const A = ADAPTERS[p];
    const acct = accounts[p] || (cfg && cfg.providers[p] && cfg.providers[p].account) || { kind: 'global' };
    const roleHome = acct.kind === 'orca-managed' ? acct.home : os.homedir();
    const env = acct.kind === 'orca-managed' ? { GMMP_ROLE_HOME: acct.home, [A.homeEnv]: acct.home } : {};
    const exec = (key, args) => { const argv = [A.exe, ...args]; calls.push({ provider: p, key, argv, env }); return runner(argv, { timeoutMs, env, provider: p, key }); };
    const read = (key, file) => { calls.push({ provider: p, key, argv: ['read', file], env: {} }); return reader(file, { provider: p, key }); };
    const dev = (id) => resolveDeveloper(id, cfg ? cfg.developerOverrides : {});
    const cliRes = exec('cli', A.version);
    // login
    let loginEv;
    if (A.auth.via === 'orca-account') loginEv = antigravityLoginFromOrca(orca('accounts'), orcaCmd('accounts'), acct);
    else {
      const loginRes = exec('login', A.auth.argv);
      loginEv = evidence(loginRes, A.exe + ' ' + A.auth.argv.join(' '), { auth: true });
      if (acct.kind === 'orca-managed') {
        const listed = orcaListsAccount(orca('accounts'), p, acct.id);
        const note = listed === null ? 'Orca account list unavailable for cross-check' : listed ? 'Orca account list lists managed account ' + acct.id : 'Orca account list does not list managed account ' + acct.id;
        // an inconclusive native check is promoted only on explicit authenticated-state proof bound to this exact id, never on registration alone
        if (loginEv.state === 'inconclusive' && listed === true && orcaAuthProof(orca('accounts'), p, acct.id)) { const oa = orca('accounts'); loginEv = { state: 'observed', source: 'local-probe', at: iso(), command: orcaCmd('accounts'), exitCode: 0, durationMs: clampMs(oa.durationMs), outputSha256: sha256(oa.stdout), detail: (note + '; Orca rateLimits.' + p + ' status ok read by this account; native ' + A.exe + ' auth evidence was inconclusive').slice(0, 500) }; }
        else if (loginEv.state === 'inconclusive' && listed === true) loginEv.detail = ((loginEv.detail ? loginEv.detail + '; ' : '') + note + ' (registration only; no authenticated-state proof bound to this account)').slice(0, 500);
        else loginEv.detail = ((loginEv.detail ? loginEv.detail + '; ' : '') + note).slice(0, 500);
        if (listed === false && loginEv.state === 'observed') loginEv = { state: 'missing', source: 'local-probe', at: iso(), command: orcaCmd('accounts'), reason: 'auth-required', exitCode: 0, durationMs: clampMs(orca('accounts').durationMs), detail: note };
      }
    }
    // models
    // observations.schema bounds (Gate 2 r2 #3): at most MAX_MODELS models per provider, ids of at most MAX_MODEL_ID characters (longer ids are skipped)
    const models = [], add = (id, efforts, ev) => { if (typeof id === 'string' && id.length >= 1 && id.length <= MAX_MODEL_ID && models.length < MAX_MODELS && !models.some((m) => m.id === id)) models.push({ id, efforts, developer: dev(id), evidence: ev }); };
    const homeDir = acct.kind === 'orca-managed' ? acct.home : (process.env[A.homeEnv] ? String(process.env[A.homeEnv]).split('\\').join('/') : joinP(os.homedir().split('\\').join('/'), A.models.defaultHome || '.'));
    if (A.models.via === 'argv' || A.models.via === 'help') {
      const res = exec('models', A.models.argv), mEv = evidence(res, A.exe + ' ' + A.models.argv.join(' '));
      if (mEv.state === 'observed') {
        const generic = parseGenericModels(res.stdout);
        if (generic) for (const m of generic) add(m.id, m.efforts, mEv);
        else if (A.models.via === 'argv') for (const m of parseAgyModels(res.stdout)) add(m.id, m.efforts, { ...mEv, detail: 'listed by ' + A.exe + ' ' + A.models.argv.join(' ') + ' (tab-delimited stdout)' });
        else {
          const efforts = parseClaudeHelpEfforts(res.stdout), sp = joinP(homeDir, A.models.settingsFile), sres = read('settings', sp);
          const sModels = sres.kind === 'exit' && sres.exitCode === 0 ? parseClaudeSettingsModels(sres.stdout) : [];
          const cmd = A.exe + ' ' + A.models.argv.join(' ');
          for (const id of sModels) add(id, efforts, { state: 'declared', source: 'user', at: iso(), command: 'read:claude-settings', detail: ('modelSettings key in ' + (acct.kind === 'orca-managed' ? 'the managed account home' : 'the global claude home') + ' ' + A.models.settingsFile + '; efforts observed from ' + cmd + ' (exit 0)').slice(0, 500) });
          for (const id of A.catalog) add(id, efforts, { state: 'declared', source: 'builtin-list', at: iso(), command: cmd, detail: 'Claude Code first-party model catalog in the claude adapter (no models subcommand); efforts observed from ' + cmd + ' --effort choices (exit 0)' });
        }
      }
    } else if (A.models.via === 'file') {
      const primary = joinP(homeDir, A.models.file), fallback = joinP(joinP(os.homedir().split('\\').join('/'), A.models.defaultHome), A.models.file);
      let file = primary, res = read('models', primary);
      if (res.kind === 'not-found' && cmpKey(fallback) !== cmpKey(primary)) { file = fallback; res = read('modelsFallback', fallback); }
      const mEv = evidence(res, file === primary ? 'read:codex-models-cache' : 'read:codex-models-cache:system-fallback');
      if (mEv.state === 'observed') {
        const generic = parseGenericModels(res.stdout), cache = generic ? null : parseCodexModelsCache(res.stdout);
        if (generic) for (const m of generic) add(m.id, m.efforts, mEv);
        else if (cache) for (const m of cache.models) add(m.id, m.efforts, { ...mEv, detail: ('codex models_cache.json models[].slug' + (file !== primary ? ' (read-only fallback to the system codex home)' : '') + (cache.dropped.length ? '; effort labels outside the schema set dropped: ' + cache.dropped.join(', ') : '')).slice(0, 500) });
      }
    }
    // v3.1 (V31_PLAN 5.1): --config iterates the pool and cell models of this provider instead of the v3.0 ladder rungs
    if (cfg && cfg.providers[p]) for (const r of configModels(cfg, p)) {
      if (models.some((m) => m.id === r.model) || !opts.onlineLookup || models.length >= MAX_MODELS) continue;
      let ev, hit = null;
      if (!lookupFn) ev = { state: 'inconclusive', source: 'online-lookup', at: iso(), reason: 'not-run', durationMs: 0, detail: 'no online lookup adapter is wired in this build; no lookup ran' };
      else {
        lookupCalls++;
        const t0 = Date.now();
        let err = null;
        try { hit = lookupFn(r.model); } catch (e) { err = e; }
        if (hit !== null && hit !== undefined && (!isMap(hit) || ('detail' in hit && typeof hit.detail !== 'string') || ('url' in hit && typeof hit.url !== 'string') || ('efforts' in hit && (!Array.isArray(hit.efforts) || hit.efforts.some((x) => typeof x !== 'string'))))) { err = new Error('malformed lookup result'); hit = null; }
        if (err) hit = null;
        ev = hit ? { state: 'declared', source: 'online-lookup', at: iso(), detail: hit.detail || 'public model listing', ...(hit.url ? { url: hit.url } : {}) }
          : { state: 'inconclusive', source: 'online-lookup', at: iso(), reason: err ? 'parse-error' : 'not-run', durationMs: clampMs(Date.now() - t0), detail: err ? 'lookup failed: ' + String(err.message).slice(0, 120) : 'the lookup ran and did not list this model' };
      }
      models.push({ id: r.model, efforts: hit ? (hit.efforts || r.efforts).filter((x) => EFFORT_SET.includes(x)) : [], developer: resolveDeveloper(r.model, cfg.developerOverrides), evidence: ev });
      if (!out.onlineLookup.models.includes(r.model)) out.onlineLookup.models.push(r.model);
    }
    const caps = {}, fxCaps = opts.fixture && opts.fixture.commands && opts.fixture.commands[p] && opts.fixture.commands[p].caps;
    for (const c of CAPS) {
      const ce = fxCaps && fxCaps[c];
      if (ce) caps[c] = ce.declared ? { state: 'declared', source: 'builtin-list', at: iso(), detail: ce.declared } : evidence(fixtureRunner({ commands: { [p]: { cap: ce } } })(null, { provider: p, key: 'cap' }), p + ' capability ' + c);
      else if (A.builtin.includes(c)) caps[c] = { state: 'declared', source: 'builtin-list', at: iso(), detail: 'listed by the ' + p + ' adapter; not executed by the probe' };
      else caps[c] = { state: 'inconclusive', source: 'local-probe', at: iso(), reason: 'not-run', durationMs: 0, detail: 'no adapter evidence path' };
    }
    const agRes = orca('agents'), agListed = orcaListsAgent(agRes, p);
    const launchEv = agListed === true ? { state: 'observed', source: 'local-probe', at: iso(), command: orcaCmd('agents'), exitCode: 0, durationMs: clampMs(agRes.durationMs), outputSha256: sha256(agRes.stdout), detail: 'Orca lists agent ' + p + '; orca orchestration worker-start --agent ' + p }
      : { state: 'declared', source: 'cli-help', at: iso(), detail: 'orca orchestration worker-start --agent ' + p + (agListed === false ? ' (Orca agent installed does not list ' + p + ')' : '') };
    out.providers[p] = { cli: { installed: evidence(cliRes, A.exe + ' ' + A.version.join(' ')), ...(cliRes.stdout ? { version: cliRes.stdout.trim().slice(0, 40) } : {}) },
      account: { selected: acct.kind === 'orca-managed' ? { kind: 'orca-managed', id: acct.id, home: acct.home } : { kind: 'global' }, login: loginEv },
      roleHome, launchMode: { value: 'orca-worker', evidence: launchEv }, models, capabilities: caps };
  }
  // v3.4: dynamically discover any additional Orca-installed agents (e.g. dsh, pi, omp, grok) via `orca agent models --agent <id> --json`
  try {
    const agRes = orca('agents'), parsed = agRes.kind === 'exit' && agRes.exitCode === 0 ? JSON.parse(agRes.stdout) : null;
    const extraAgents = (parsed && parsed.result && Array.isArray(parsed.result.agents) ? parsed.result.agents : [])
      .map((a) => a && a.id).filter((id) => typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id) && !PROVIDERS.includes(id));
    for (const id of extraAgents) {
      const mCmd = ['agent', 'models', '--agent', id, '--json'];
      const mRes = exec('orcaModels_' + id, mCmd, 'orca');
      const mEv = evidence(mRes, 'orca ' + mCmd.join(' '));
      const models = [];
      if (mEv.state === 'observed') {
        try {
          const mj = JSON.parse(mRes.stdout);
          const list = mj && mj.result && Array.isArray(mj.result.models) ? mj.result.models : [];
          for (const m of list.slice(0, MAX_MODELS)) {
            if (!m || typeof m.id !== 'string' || !m.id.length) continue;
            const rawEf = Array.isArray(m.efforts) ? m.efforts.map((e) => (typeof e === 'string' ? e : e && e.value)).filter((e) => EFFORT_SET.includes(e)) : [];
            const efforts = rawEf.length ? rawEf : ['medium'];
            models.push({ id: m.id, efforts, developer: resolveDeveloper(m.id, cfg && cfg.developerOverrides), evidence: mEv });
          }
        } catch { /* ignore malformed model JSON */ }
      }
      const roleHome = os.homedir().split('\\').join('/');
      const launchEv = { state: 'observed', source: 'local-probe', at: iso(), command: orcaCmd('agents'), exitCode: 0, durationMs: clampMs(agRes.durationMs), outputSha256: sha256(agRes.stdout), detail: 'Orca lists agent ' + id + '; orca orchestration worker-start --agent ' + id };
      const caps = {};
      for (const c of CAPS) caps[c] = c === 'code.exec' ? { state: 'declared', source: 'builtin-list', at: iso(), detail: 'orca-managed agent ' + id } : { state: 'inconclusive', source: 'local-probe', at: iso(), reason: 'not-run', durationMs: 0, detail: 'no adapter evidence path' };
      out.providers[id] = {
        cli: { installed: launchEv },
        account: { selected: { kind: 'global' }, login: { ...launchEv, detail: 'Orca-managed agent ' + id + ' installed & ready' } },
        roleHome, launchMode: { value: 'orca-worker', evidence: launchEv }, models, capabilities: caps,
      };
    }
  } catch { /* keep base providers if dynamic discovery unavailable */ }
  if (cfg) {
    const names = opts.pin.skills.map((s) => s.name), sel = cfg.externalSkills.selected === 'all-pinned' ? names : cfg.externalSkills.selected;
    let canon;
    try { canon = physical(expandHome(opts.pin.canonicalRoot)); } catch { canon = expandHome(opts.pin.canonicalRoot); }
    const dr = pinDrift(opts.pin, canon, sel);
    for (const h of cfg.homes.allowlist) {
      const dir = h.skillsDir, t0 = Date.now(), rp = joinP(joinP(dir, 'router'), 'SKILL.md');
      let rr;
      try { const b = fs.readFileSync(rp); rr = { state: 'observed', source: 'local-probe', at: iso(), command: 'read ' + rp, exitCode: 0, durationMs: clampMs(Date.now() - t0), outputSha256: sha256(b.toString('utf8')) }; }
      catch { rr = { state: 'missing', source: 'local-probe', at: iso(), command: 'read ' + rp, reason: 'not-found', exitCode: null, durationMs: clampMs(Date.now() - t0) }; }
      const entry = { homeId: h.id, skillsDir: dir, routerReadable: rr, linked: 0, missing: [], foreign: [], drift: h.links.includes('external') ? dr.drift.slice() : [] };
      if (h.links.includes('external')) for (const n of sel) {
        const s = pathState(joinP(dir, n));
        if (s.state === 'absent') entry.missing.push(n);
        else if (s.state === 'link' && cmpKey(s.target) === cmpKey(joinP(canon, n))) entry.linked++;
        else entry.foreign.push(n);
      }
      out.skills.perHome.push(entry);
    }
  }
  return { observations: out, schemaErrors: check('observations', out), calls, lookupCalls };
}
