// v3.7.3 (card-v373-07): no Claude account is recorded or checked, and an account id or folder is shown only where the approval needs it.
//   normalizeConfig   removes an Orca-managed Claude pin from a schema-valid config (account and skill rows)
//   currentRows       drops per-home evidence of skill folders the normalised config does not list
//   recordedPins, redactEdits          edit history: ids and folders of recorded Claude accounts are masked
//   badPinEdit, executableEdits         partial-edit input at the pin pointers, and the patches of a second round
//   parseInput, schemaErrors            input diagnostics that never quote the input
//   resolveCodexHome, childEnv, sessionSkillRoot   which account folder a probe or a scan reads (read-only, never persisted)
//   accountSegments, privateText        whether a text that is about to be shown names an account
import fs from 'node:fs';
import os from 'node:os';
import { physical, expandHome, isAbs, cmpKey, within, fwd, joinP } from './paths.mjs';
import { loadSchemas, validate } from './schema-lite.mjs';

const isMap = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---------------- Claude pin removal (DESIGN 2) ----------------
export const isManaged = (acct) => isMap(acct) && acct.kind === 'orca-managed';
export const isPinnedClaudeRow = (h) => isMap(h) && h.kind === 'orca-managed' && h.provider === 'claude';
export const defaultClaudeSkills = (homeDir = os.homedir()) => joinP(fwd(homeDir).replace(/\/+$/, ''), '.claude/skills');
const place = (p) => { try { return cmpKey(physical(expandHome(p))); } catch { return cmpKey(String(p)); } };
/** True when a config records a Claude account or a skill row of one. */
export const hasClaudePin = (C) => isMap(C) && ((isMap(C.providers) && isMap(C.providers.claude) && isManaged(C.providers.claude.account))
  || (isMap(C.homes) && Array.isArray(C.homes.allowlist) && C.homes.allowlist.some(isPinnedClaudeRow)));
/** A schema-valid config without its Claude pin: {config, converted}. The account becomes global. The first pinned Claude row that an older wizard
 *  wrote (id claude-active) or that resolves to the default folder becomes the default row in place (same id, same links) when Claude is configured
 *  and no other row is or resolves to the default one; other pinned Claude rows are dropped and no row is added. Idempotent; a config without a pin
 *  is returned as it is. Other providers keep their pins. */
export function normalizeConfig(C, homeDir = os.homedir()) {
  if (!hasClaudePin(C)) return { config: C, converted: false };
  const K = JSON.parse(JSON.stringify(C)), dir = defaultClaudeSkills(homeDir), at = place(dir), used = own(K.providers, 'claude');
  if (used && isManaged(K.providers.claude.account)) K.providers.claude.account = { kind: 'global' };
  let free = used && !K.homes.allowlist.some((h) => !isPinnedClaudeRow(h) && (h.kind === 'global-claude' || place(h.skillsDir) === at));
  K.homes.allowlist = K.homes.allowlist.flatMap((h) => {
    if (!isPinnedClaudeRow(h)) return [h];
    if (!free || !(h.id === 'claude-active' || place(h.skillsDir) === at)) return [];
    free = false;
    return [{ id: h.id, kind: 'global-claude', skillsDir: dir, links: h.links }];
  });
  return { config: K, converted: true };
}
const defaultClaudeHome = (homeDir = os.homedir()) => joinP(fwd(homeDir).replace(/\/+$/, ''), '.claude');
const customOf = (C) => (isMap(C) && isMap(C.externalSkills) && Array.isArray(C.externalSkills.custom) ? C.externalSkills.custom : []);
// 07-A: genuine scan inputs never contain staging metadata. Even "converted" can be a real account id.
export function scanPins(C) {
  return collect([C?.providers?.claude?.account], C?.homes?.allowlist ?? []);
}
// The private document is outside the config schema. The legacy neutral projection is redundant and
// checked by byte re-encoding. It is never used to decide whether the wizard converted an account.
function stageDocument(C, suppressed) {
  const doc = { ...C, $gmmpWizardStage: { v: 1, converted: true, suppressed } };
  if (own(C.providers, 'claude')) {
    const id = 'converted' + (suppressed.length ? ':' + suppressed.join(',') : '');
    const account = { kind: 'orca-managed', id, home: defaultClaudeHome() };
    doc.providers = { ...C.providers, claude: { ...C.providers.claude, account } };
  }
  return doc;
}
export function stageConversion(C, pins = {}) {
  const named = privateText({ ids: pins.ids, paths: pins.dirs });
  return stageDocument(C, customOf(C).flatMap((name, i) => named(name) ? [i] : []));
}
export function decodeConversion(doc, bytes, pretty) {
  if (!isMap(doc) || !isMap(doc.providers)) return null;
  const { $gmmpWizardStage: marker, ...C } = doc;
  if (!isMap(marker) || marker.v !== 1 || marker.converted !== true) return null;
  const at = marker.suppressed, names = customOf(C);
  if (!Array.isArray(at) || at.length > 32 || at.some((i,k) => !Number.isInteger(i) || i < 0 || i >= names.length || (k && i <= at[k-1]))) return null;
  if (own(C.providers, 'claude')) {
    if (!isMap(C.providers.claude)) return null;
    C.providers = { ...C.providers, claude: { ...C.providers.claude, account: { kind: 'global' } } };
  }
  if (validate(loadSchemas().config, C).length || hasClaudePin(C) || !bytes.equals(Buffer.from(pretty(stageDocument(C, at))))) return null;
  return { config: C, suppressed: new Set(at.map(i => names[i])) };
}
/** I23: shown when the input or the installed config had a pin. cfg is the normalised config. */
export function convertedFinding(cfg) {
  const at = place(defaultClaudeSkills()), linked = cfg.homes.allowlist.some((h) => h.kind === 'global-claude' || place(h.skillsDir) === at);
  return { code: 'I23.claude-account-converted', class: 'INFO', message: 'Claude 계정 고정을 풀었습니다. 작업자는 Orca가 고른 계정으로 실행됩니다. 따로 있는 이전 계정 폴더의 바로가기는 그대로 둡니다. '
    + (linked ? '스킬 바로가기는 기본 폴더(~/.claude/skills)로 관리합니다.' : '연결된 Claude 스킬 폴더가 없습니다.') };
}
/** Observations without the per-home rows whose folder the config does not list (compared as text): {obs, dropped}. */
export function currentRows(cfg, obs) {
  const rows = obs && obs.skills && obs.skills.perHome;
  if (!Array.isArray(rows) || !rows.length) return { obs, dropped: 0 };
  const listed = new Set(cfg.homes.allowlist.map((h) => cmpKey(h.skillsDir))), kept = rows.filter((r) => listed.has(cmpKey(r.skillsDir)));
  return kept.length === rows.length ? { obs, dropped: 0 } : { obs: { ...obs, skills: { ...obs.skills, perHome: kept } }, dropped: rows.length - kept.length };
}

// ---------------- recorded pins and the edit history (DESIGN 3.2, 3.3) ----------------
export const REDACTED = '(이전 Claude 계정)';
const PIN_POINTERS = ['/providers/claude', '/providers/claude/account', '/homes/allowlist'];
const isText = (x) => typeof x === 'string' && x !== '';
function collect(accounts, rows) {
  const ids = new Set(), dirs = new Set(), def = [defaultClaudeHome(), defaultClaudeSkills()].map(cmpKey), dir = (x) => { if (isText(x) && x.length > 3 && !def.includes(cmpKey(x))) dirs.add(x); };
  for (const a of accounts) if (isMap(a) && isManaged(a)) { if (isText(a.id)) ids.add(a.id); dir(a.home); }
  for (const h of rows) if (isPinnedClaudeRow(h)) { if (isText(h.accountId)) ids.add(h.accountId); dir(h.skillsDir); }
  return { ids: [...ids], dirs: [...dirs] };
}
const merge = (list) => ({ ids: [...new Set(list.flatMap((p) => p.ids))], dirs: [...new Set(list.flatMap((p) => p.dirs))], partial: list.some((p) => p.partial) });
/** Ids and folders of the Claude pins one config records: {ids, dirs, partial}. The default Claude folder is no account folder. partial: the config
 *  carries the neutral pin of a staged wizard draft, so there was a pin whose id and folder are not known here. */
export function configPins(C) {
  if (!isMap(C)) return { ids: [], dirs: [], partial: false };
  const acct = isMap(C.providers) && isMap(C.providers.claude) ? C.providers.claude.account : null, rows = isMap(C.homes) && Array.isArray(C.homes.allowlist) ? C.homes.allowlist : [];
  const m = isManaged(acct) && isText(acct.home) && cmpKey(acct.home) === cmpKey(defaultClaudeHome()) ? /^converted(?::(\d+(?:,\d+)*))?$/.exec(acct.id) : null;
  if (!m) return { ...collect([acct], rows), partial: false };
  const r = collect([], rows);
  return { ids: [...r.ids, ...(m[1] ? m[1].split(',').map((i) => customOf(C)[Number(i)]).filter(isText) : [])], dirs: r.dirs, partial: true };
}
/** The same for one side (before or after) of one edit. The caller names the pointer; nothing is inferred from the value. */
export function editPins(pointer, value) {
  if (pointer === '/providers/claude/account') return collect([value], []);
  if (pointer === '/providers/claude') return collect([isMap(value) ? value.account : null], []);
  if (pointer === '/homes/allowlist') return collect([], Array.isArray(value) ? value : []);
  return { ids: [], dirs: [] };
}
export const mergePins = (...list) => merge(list);
// Genuine inputs only. The legacy wizard sentinel is not a special id here.
// Collect before projecting either side, including values overwritten later in this request.
export function recordedPins(base, edits = []) {
  const ids = new Set(), dirs = new Set();
  const add = (id, dir) => { if (isText(id)) ids.add(id); if (isText(dir)) dirs.add(dir); };
  function take(pointer, value) {
    const account = pointer === PIN_POINTERS[0] ? value?.account : pointer === PIN_POINTERS[1] ? value : null;
    if (isManaged(account)) add(account.id, account.home);
    if (pointer === PIN_POINTERS[2] && Array.isArray(value)) {
      for (const row of value) if (isPinnedClaudeRow(row)) add(row.accountId, row.skillsDir);
    }
  }
  take(PIN_POINTERS[0], base?.providers?.claude);
  take(PIN_POINTERS[2], base?.homes?.allowlist);
  for (const e of edits) { take(e.pointer, e.before); take(e.pointer, e.after); }
  return { ids: [...ids], dirs: [...dirs] };
}

// Resolve just the position being displayed. A free map key such as developerOverrides.agent
// is data even if the same name appears as a property in another part of the schema.
function historySchema() {
  const config = loadSchemas().config;
  const resolve = s => s?.$ref ? config.$defs[s.$ref.slice('#/$defs/'.length)] : s;
  const child = (s, k) => {
    if (s?.items && /^\d+$/.test(k)) return s.items;
    return s?.properties && own(s.properties, k) ? s.properties[k] : s?.additionalProperties;
  };
  function position(pointer) {
    let s = config;
    for (const k of pointer.slice(1).split('/')) {
      const choices = (s?.oneOf ?? [s]).map(branch => child(resolve(branch), k)).filter(Boolean);
      s = choices.length === 1 ? resolve(choices[0]) : undefined;
    }
    return s;
  }
  function select(schema, value) {
    const s = resolve(schema);
    if (!s?.oneOf) return s;
    const branches = s.oneOf.filter(b => !validate({ ...b, $defs: config.$defs }, value).length);
    return branches.length === 1 ? resolve(branches[0]) : undefined;
  }
  return { position, child, select };
}
const placeholder = k => k === REDACTED || (k.startsWith(REDACTED) && /^ \(([2-9]|[1-9][0-9]+)\)$/.test(k.slice(REDACTED.length)));
function historyKeys(keys, properties, hit) {
  const keep = new Set(keys.filter(k => (properties && own(properties, k)) || placeholder(k) || !hit(k)));
  const rename = new Map();
  let n = 1;
  for (const k of keys.filter(k => !keep.has(k)).sort()) {
    let name;
    do {
      name = n === 1 ? REDACTED : REDACTED + ' (' + n + ')';
      n++;
    } while (keep.has(name));
    keep.add(name);
    rename.set(k, name);
  }
  return rename;
}
const providers = ['claude', 'codex', 'antigravity'];
function structural(s, field, value) {
  if (s?.const === value || s?.enum?.includes(value)) return true;
  return ['agent', 'provider', 'backup'].includes(field) && providers.includes(value) && s?.pattern === '^[a-z][a-z0-9-]{0,31}$';
}
// Preserve pin fields of the explicitly selected other provider. The id of a row is not its accountId.
function pinOwner(at, obj, key) {
  if (at === '/homes/allowlist/*' && (key === 'accountId' || key === 'skillsDir') && isManaged(obj)) return obj.provider;
  if ((key === 'id' || key === 'home') && isManaged(obj)) return /^\/providers\/([^/]+)\/account$/.exec(at)?.[1];
}
/** History only. No projected value is used for validation, executable patches or approved link facts. */
export function redactEdits(base, edits) {
  const pins = recordedPins(base, edits);
  if (!pins.ids.length && !pins.dirs.length) return edits;
  const hit = recordedText(pins, { history: true }), schema = historySchema();
  function project(value, node, at, field) {
    const s = schema.select(node, value);
    if (typeof value === 'string') return structural(s, field, value) || !hit(value) ? value : REDACTED;
    if (Array.isArray(value)) return value.map(x => project(x, s?.items, at + '/*'));
    if (!isMap(value)) return value;
    const rename = historyKeys(Object.keys(value), s?.properties, hit);
    return Object.fromEntries(Object.entries(value).map(([k, x]) => {
      const owner = pinOwner(at, value, k);
      const declared = s?.properties && own(s.properties, k);
      const masked = owner === 'claude' ? REDACTED : providers.includes(owner) ? x
        : project(x, schema.child(s, k), at + '/' + k, declared ? k : undefined);
      return [rename.get(k) ?? k, masked];
    }));
  }
  return edits.map(({ pointer, before, after }) => {
    const s = schema.position(pointer), field = pointer.split('/').at(-1);
    return { pointer, before: project(before, s, pointer, field), after: project(after, s, pointer, field) };
  });
}
/** The edits of a suggested round 2. They are executed again, so each is rebuilt from its allowed fields and a Claude pin is normalised, never masked. */
export function executableEdits(list, cfg) {
  return list.map((e) => {
    if (e.remove) return { pointer: e.pointer, remove: true };
    let value = e.value;
    if (e.pointer === '/providers/claude/account' && isManaged(value)) value = { kind: 'global' };
    else if (e.pointer === '/providers/claude' && isMap(value) && isManaged(value.account)) value = { ...value, account: { kind: 'global' } };
    else if (e.pointer === '/homes/allowlist' && Array.isArray(value) && value.some(isPinnedClaudeRow)) value = JSON.parse(JSON.stringify(cfg.homes.allowlist));
    return { pointer: e.pointer, value };
  });
}
/** Index of the first edit whose new value at a pin pointer is not valid by itself, or -1. Each value is put alone into cfg, the schema-valid result of
 *  all edits, so a value that a later edit overwrites is checked as well. */
export function badPinEdit(list, cfg) {
  const schema = loadSchemas().config;
  return list.findIndex((e) => {
    if (e.remove || !PIN_POINTERS.includes(e.pointer)) return false;
    const K = JSON.parse(JSON.stringify(cfg));
    if (e.pointer === '/homes/allowlist') K.homes.allowlist = e.value;
    else if (e.pointer === '/providers/claude') K.providers.claude = e.value;
    else K.providers.claude = { ...(K.providers.claude ?? Object.values(K.providers)[0]), agent: 'claude', account: e.value };
    return validate(schema, K).length > 0;
  });
}

// ---------------- what may be shown (DESIGN 5, 6) ----------------
/** One spelling for comparing: slashes unified (also the doubled backslashes of JSON text), lower case. */
const plain = (s) => String(s).replace(/[\\/]+/g, '/').toLowerCase();
const edge = (c) => c === undefined || !/[a-z0-9_-]/.test(c);
/** x in t, as a whole token unless loose. */
function holds(t, x, loose) {
  for (let i = t.indexOf(x); i >= 0; i = t.indexOf(x, i + 1)) if (loose || (edge(t[i - 1]) && edge(t[i + x.length]))) return true;
  return false;
}
/** text -> true when it holds one of the folders, an id as a whole token, or an id of 8 or more characters anywhere. */
function matcher(paths, ids) {
  const P = [...new Set(paths.map((p) => plain(p).replace(/\/+$/, '')).filter((p) => p.length > 3))], I = [...new Set(ids.filter(isText).map((x) => x.toLowerCase()))];
  return (text) => { const t = plain(text); return P.some((p) => holds(t, p, false)) || I.some((x) => holds(t, x, x.length >= 8)); };
}
// History and probe executable spellings are parsed strings. Leave scan matching independent.
export function recordedText({ ids, dirs }, { history = false } = {}) {
  const folder = x => plain(x).replace(/\/+$/, '');
  const defaults = history ? new Set([defaultClaudeHome(), defaultClaudeSkills(), '~/.claude', '~/.claude/skills'].map(folder)) : new Set();
  const tokens = new Set(), long = new Set();
  for (const x of ids) if (isText(x)) (x.length >= 8 ? long : tokens).add(plain(x));
  for (const dir of dirs) if (isText(dir) && !defaults.has(folder(dir))) {
    const path = plain(dir);
    tokens.add(path);
    if (!/^(?:[a-z]:|~)?\/$/.test(path)) tokens.add(folder(path));
  }
  tokens.delete('');
  return text => {
    const t = plain(text);
    for (const x of tokens) if (holds(t, x, false)) return true;
    for (const x of long) if (t.includes(x)) return true;
    return false;
  };
}
const real = (p) => { try { return physical(p); } catch { return null; } };
/** Account names in a folder path, as written and resolved: the part after claude-profiles or codex-accounts, and <x> in <Orca data>/<container>/<x>/home. */
export function accountSegments(p, env = process.env, homeDir = os.homedir()) {
  const out = new Set(), data = orcaUserData(env, homeDir), roots = [data, real(data)].filter(Boolean).map(plain);
  for (const f of [p, real(p)].filter(Boolean).map(plain)) {
    const m = /\/(?:claude-profiles|codex-accounts)\/([^/]+)/.exec(f);
    if (m) out.add(m[1]);
    for (const u of roots) if (f.startsWith(u + '/')) { const s = f.slice(u.length + 1).split('/'); if (s.length >= 3 && s[2] === 'home') out.add(s[1]); }
  }
  return [...out];
}
/** {paths, ids} -> (text) => true when the text names an account: one of the folders (as written or resolved), an id, an account name in one of the
 *  folders, or any path below claude-profiles or codex-accounts. Always given the whole text, before it is shortened. */
export function privateText({ paths = [], ids = [], env = process.env, homeDir = os.homedir() } = {}) {
  const abs = paths.filter((p) => isText(p) && isAbs(p)), hit = matcher(abs.flatMap((p) => [p, real(p)].filter(Boolean)), [...ids, ...abs.flatMap((p) => accountSegments(p, env, homeDir))]);
  return (text) => /(?:claude-profiles|codex-accounts)\/[^/\s]/.test(plain(text)) || hit(text);
}

// ---------------- input diagnostics (DESIGN 3.4) ----------------
/** JSON.parse whose error is fixed text: the engine's own message quotes the input. */
export function parseInput(text, what) {
  try { return JSON.parse(text); } catch { throw Object.assign(new Error(what + ' is not valid JSON'), { notJson: true }); }
}
export const readInputJson = (p, what) => parseInput(fs.readFileSync(p, 'utf8'), what);
const names = new Map();
/** Every property name a schema declares. */
function declared(name) {
  if (!names.has(name)) {
    const out = new Set(), walk = (s) => { if (Array.isArray(s)) s.forEach(walk); else if (isMap(s)) for (const [k, v] of Object.entries(s)) { if (k === 'properties' && isMap(v)) for (const n of Object.keys(v)) out.add(n); walk(v); } };
    walk(loadSchemas()[name]);
    for (const p of ['claude', 'codex', 'antigravity']) out.add(p);
    names.set(name, out);
  }
  return names.get(name);
}
const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** check(name, doc) with messages that keep the location and the rule but quote nothing of the document: an enum value is omitted and a property
 *  name the schema does not declare is shown as *. */
export function schemaErrors(name, doc) {
  const errs = validate(loadSchemas()[name], doc);
  if (!errs.length) return errs;
  const known = declared(name), odd = new Set(), walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (isMap(v)) for (const [k, x] of Object.entries(v)) { if (!known.has(k)) odd.add(k); walk(x); } };
  walk(doc);
  const rx = [...odd].sort((a, b) => b.length - a.length).map((k) => new RegExp('(/<?|: additional )' + escapeRx(k) + '(?=[/:>]|$)', 'g'));
  const rule = /^(?:enum|const|pattern|contains|uniqueItems|false schema|(?:min|max)(?:Length|Items|Properties|imum)|oneOf matched \d+|type [a-z]+ not [a-z,]+|additional \*|required [A-Za-z0-9_]+)$/;
  // a key can look like the rest of a message; what is not exactly a known place and rule is not shown
  const safe = (m) => { const i = m.indexOf(': '), seg = m.slice(0, i).split('/'); return i > 0 && seg[0] === '$' && seg.slice(1).every((s) => s === '*' || s === '<*>' || /^\d+$/.test(s) || known.has(s.replace(/^<|>$/g, ''))) && rule.test(m.slice(i + 2)); };
  return [...new Set(errs.map((e) => rx.reduce((m, r) => m.replace(r, '$1*'), e.replace(/: enum [\s\S]*$/, ': enum'))).map((m) => (safe(m) ? m : '$: not schema-valid')))];
}
// ---------------- account folders a probe reads (DESIGN 4) ----------------
const envKey = (env, key) => (process.platform === 'win32' ? Object.keys(env).filter((k) => k.toUpperCase() === key.toUpperCase()) : own(env, key) ? [key] : []);
/** base plus over for a child process. A null value deletes the variable; on win32 every spelling of the name is replaced or deleted. */
export function childEnv(base, over = {}) {
  const env = { ...base };
  for (const [k, v] of Object.entries(over)) { for (const n of envKey(env, k)) delete env[n]; if (v !== null && v !== undefined) env[k] = v; }
  return env;
}
/** The skills folder of the Claude account this session runs with. */
export const sessionSkillRoot = (env = process.env, homeDir = os.homedir()) => (env.CLAUDE_CONFIG_DIR ? joinP(fwd(env.CLAUDE_CONFIG_DIR).replace(/\/+$/, ''), 'skills') : defaultClaudeSkills(homeDir));
function orcaUserData(env, homeDir) {
  if (env.ORCA_USER_DATA_PATH && isAbs(env.ORCA_USER_DATA_PATH)) return fwd(env.ORCA_USER_DATA_PATH);
  const h = fwd(homeDir);
  if (process.platform === 'win32') return joinP(env.APPDATA ? fwd(env.APPDATA) : joinP(h, 'AppData/Roaming'), 'orca');
  return process.platform === 'darwin' ? joinP(h, 'Library/Application Support/orca') : joinP(env.XDG_CONFIG_HOME && isAbs(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : joinP(h, '.config'), 'orca');
}
const envValue = (env, key) => { const k = envKey(env, key)[0]; return k === undefined ? undefined : env[k]; };
/** The Codex home of the account Orca has selected on this host, from `orca account list --json`:
 *  {state:'active', home} | {state:'default', dropEnv} (Orca uses the system default) | {state:'unresolved', reason}. The reason names no account. An entry
 *  counts only when it says itself that it belongs to this host; nothing below the Orca data folder may be redirected. */
export function resolveCodexHome(res, { env = process.env, homeDir = os.homedir() } = {}) {
  const no = (reason) => ({ state: 'unresolved', reason });
  if (!res || res.kind !== 'exit' || res.exitCode !== 0) return no('Orca account list unavailable');
  let sec;
  try { sec = JSON.parse(res.stdout).result.codex; } catch { return no('Orca account list unreadable'); }
  if (!isMap(sec)) return no('Orca account list has no codex section');
  let id;
  if (own(sec, 'activeAccountIdsByRuntime')) {
    const by = sec.activeAccountIdsByRuntime;
    if (!isMap(by) || !own(by, 'host')) return no('no host selection reported');
    id = by.host;
  } else if (own(sec, 'activeAccountId')) id = sec.activeAccountId;
  else return no('no active account reported');
  const data = orcaUserData(env, homeDir), root = joinP(data, 'codex-accounts'), system = joinP(fwd(homeDir).replace(/\/+$/, ''), '.codex');
  if (id === null) {
    const inherited = envValue(env, 'CODEX_HOME');
    let dropEnv = false;
    try { dropEnv = !!inherited && isAbs(inherited) && (within(inherited, root) || within(physical(inherited), physical(root))); } catch { /* kept */ }
    return { state: 'default', dropEnv };
  }
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return no('active account id has an unexpected form');
  const same = Array.isArray(sec.accounts) ? sec.accounts.filter((x) => isMap(x) && x.id === id) : [];
  if (same.length !== 1) return no('active account is not listed exactly once');
  if (same[0].managedHomeRuntime !== 'host' || (same[0].wslDistro ?? null) !== null) return no('active account is not shown as a host account');
  const home = root + '/' + id + '/home';
  try {
    if (!fs.statSync(home).isDirectory()) return no('account folder missing');
    const at = physical(home);
    if (cmpKey(at) !== cmpKey(joinP(physical(data), 'codex-accounts/' + id + '/home'))) return no('account folder is redirected');
    if (within(home, system) || within(at, physical(system))) return no('account folder is the system Codex home');
  } catch { return no('account folder missing'); }
  for (const name of ['.orca-managed-home', '.orca-managed-home-linked']) {
    const p = home + '/' + name;
    let st;
    try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') continue; return no('account folder marker unreadable'); }
    try { return st.isFile() && fs.readFileSync(p, 'utf8').trim() === id ? { state: 'active', home } : no('account folder marker does not match'); } catch { return no('account folder marker unreadable'); }
  }
  return no('account folder marker missing');
}
