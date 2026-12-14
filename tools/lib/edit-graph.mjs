// Edit graph (TX-10, V31_PLAN 3.6): one dependency graph; reach() is its exact transitive closure (breadth-first, sorted). v3.1 roots: pools,
// per-role provider/backup/cells, artCorrection fields, delegate items and fields, recommendationPolicy (the v3.0 ladder, slot and backup roots are
// removed). Pointer validity: exact root match, then placeholder tokens (<p>, <t>, <T>, <i>, v3.2 <o>), then the parent must exist; never a silent create.
// v3.2 (V32_ENGINE_PLAN 3.8): /backupPolicy and /backupPolicy/overrides/<o>/(model|effort) roots; E17 joins the backup and finalQa roots.
// Exact port of design/tools-check/rules-lite.cjs GRAPH31/checkPointer/closure31/reach31.
import { clone } from './canonical-json.mjs';
import { PROVIDERS, TRACKS, ACTIVE } from './recommend.mjs';

export const GRAPH = {
  '/mode/id': ['B4', 'C11', 'claims', 'TX-09', 'render:entry', 'render:quick', 'render:playbook'],
  '/mode/displayName': ['B4', 'claims', 'render:entry', 'render:quick'], '/mode/triggers': ['B4', 'claims', 'render:entry', 'render:quick'],
  '/providers/<p>': ['C1', 'B1', 'C7', 'vendors', 'roleHome', 'models', 'allowedPool', 'derivedBackup'], '/providers/<p>/account': ['B1', 'roleHome', 'models', 'derivedBackup'],
  '/providers/<p>/allowedPool': ['allowedPool'],
  '/tracks/<t>/owner/provider': ['C1', 'C5', 'assignment', 'cells', 'derivedBackup'], '/tracks/<t>/owner/backup': ['C1', 'C5', 'W3', 'assignment', 'derivedBackup', 'E17'],
  '/tracks/<t>/stageReviewer/provider': ['C1', 'assignment', 'cells', 'derivedBackup'], '/tracks/<t>/finalQa/provider': ['C1', 'C3', 'assignment', 'cells', 'derivedBackup'],
  '/tracks/<t>/stageReviewer/backup': ['C1', 'W3', 'assignment', 'derivedBackup', 'E17'], '/tracks/<t>/finalQa/backup': ['C1', 'W3', 'assignment', 'derivedBackup', 'E17'],
  '/tracks/<t>/finalQa': ['C1', 'C3', 'assignment', 'cells', 'derivedBackup', 'E17'],
  // v3.2 3.8: backupPolicy roots; E17 is a check node (no successors), derivedBackup re-runs B2 (pool-range, backup-cap), developer and summary.
  '/backupPolicy': ['E17', 'derivedBackup'], '/backupPolicy/overrides/<o>/model': ['E17', 'derivedBackup'], '/backupPolicy/overrides/<o>/effort': ['E17', 'derivedBackup'],
  '/tracks/<t>/owner/cells': ['cells'], '/tracks/<t>/owner/cells/<T>': ['cells'], '/tracks/<t>/stageReviewer/cells': ['cells'], '/tracks/<t>/stageReviewer/cells/<T>': ['cells'],
  '/tracks/<t>/finalQa/cells': ['cells'], '/tracks/<t>/finalQa/cells/<T>': ['cells'],
  '/artCorrection/backup': ['correctionBackup'], '/artCorrection/backupCell': ['correctionBackup'],
  correctionBackup: ['assignment','cells','roleHome','E01','E02','E06','AR-05','render:playbook','render:config'],
  '/artCorrection': ['C1', 'C6', 'AR-05', 'assignment', 'cells'], '/artCorrection/provider': ['C1', 'C6', 'AR-05', 'assignment', 'cells'], '/artCorrection/model': ['C6', 'cells'], '/artCorrection/effort': ['cells'],
  '/toolDelegates': ['C1', 'C5', 'assignment', 'cells'], '/toolDelegates/<i>': ['C1', 'C5', 'assignment', 'cells'], '/toolDelegates/<i>/route/model': ['cells'], '/toolDelegates/<i>/route/effort': ['cells'],
  '/recommendationPolicy': ['recommend', 'cells', 'derivedBackup'],
  // v3.7.2: extra tracks. /art3d and /audioProduction take an object or null; /customTracks takes the whole array (add a track this way); <c> is an
  // existing customTracks index (value = replace, remove = delete) and <x> a tier of its cells. A field edit needs its parent (never a silent create).
  '/art3d': ['extraTracks'], '/art3d/*': ['extraTracks'], '/audioProduction': ['extraTracks'], '/audioProduction/*': ['extraTracks'],
  '/customTracks': ['extraTracks'], '/customTracks/<c>': ['extraTracks'], '/customTracks/<c>/*': ['extraTracks'], '/customTracks/<c>/cells/<x>': ['extraTracks'],
  extraTracks: ['assignment','cells','E01', 'E02', 'B1', 'W2', 'W5', 'roleHome', 'summary:cells', 'render:playbook', 'render:config'],
  '/homes/allowlist': ['C7', 'scope', 'links'], '/externalSkills/selected': ['C8', 'links'], '/routing/*': ['C9', 'render:playbook'], '/runtime/*': ['O1', 'runtime-path'], '/developerOverrides': ['developer'],
  // v3.7.2: skills outside the pack. custom (personal skills that are on), systemOff (system skills switched off) and extraRoots (opt-in scan
  // roots) each take the whole array; personalFirst is the priority switch (boolean). All re-render the generated PLAYBOOK section 9 line.
  '/externalSkills/custom': ['C8', 'links', 'render:playbook'], '/externalSkills/systemOff': ['C8', 'links', 'render:playbook'], '/externalSkills/extraRoots': ['C8', 'links', 'render:playbook'],
  '/externalSkills/personalFirst': ['render:playbook'],
  assignment: ['B1', 'B2', 'capabilities', 'W2', 'J1-J4'], allowedPool: ['B2', 'cells', 'derivedBackup', 'recommend'], models: ['B2', 'developer', 'cells', 'derivedBackup', 'recommend'],
  cells: ['B1', 'B2', 'developer', 'capabilities', 'summary:cells'], derivedBackup: ['B2', 'developer', 'capabilities', 'summary:cells', 'render:config'], recommend: ['W5', 'E14', 'summary:cells'],
  developer: ['W2', 'C6', 'J1-J4'], C5: ['E05'], C6: ['E06'], vendors: ['W2', 'J1-J4'], roleHome: ['C7', 'capabilities', 'links'], capabilities: ['B3', 'W1'], links: ['W4', 'B3.router'], 'TX-09': ['claims', 'links'], claims: ['C10'], 'J1-J4': ['W2'],
};
export const ROOTS = Object.keys(GRAPH).filter((k) => k.startsWith('/'));
const rx = (k) => new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, (m) => (m === '*' ? '[^/]+' : '\\' + m)).replace(/<[a-zA-Z]+>/g, '([^/]+)') + '$');
export const rootOf = (ptr) => ROOTS.find((k) => rx(k).test(ptr));
/** Pointer validity against the config the edit applies to: [] or USAGE.* codes. */
export function checkPointer(ptr, cfg) {
  const k = rootOf(ptr);
  if (!k) return ['USAGE.root'];
  const names = k.match(/<[a-zA-Z]+>/g) || [], vals = rx(k).exec(ptr).slice(1), e = [];
  names.forEach((n, i) => {
    const v = vals[i];
    if (n === '<p>' && !PROVIDERS.includes(v)) e.push('USAGE.provider');
    if (n === '<t>' && (!TRACKS.includes(v) || (k.includes('/finalQa') && v === 'planning'))) e.push('USAGE.track');
    if (n === '<T>') { const r = k.split('/')[3]; if (!TRACKS.includes(vals[0]) || !(ACTIVE[vals[0]][r] || []).includes(v)) e.push('USAGE.tier'); }
    if (n === '<i>' && (!/^(0|[1-9][0-9]*)$/.test(v) || Number(v) >= cfg.toolDelegates.length)) e.push('USAGE.index');
    if (n === '<c>') { const a = cfg.customTracks; if (!Array.isArray(a)) e.push('USAGE.parent'); else if (!/^(0|[1-9][0-9]*)$/.test(v) || Number(v) >= a.length) e.push('USAGE.index'); }
    if (n === '<x>' && !['S', 'M', 'L'].includes(v)) e.push('USAGE.tier');
    // v3.2 3.8: <o> needs an existing backupPolicy.overrides array (else USAGE.parent, never a silent create) and an in-range canonical index
    if (n === '<o>') { const o = cfg.backupPolicy && cfg.backupPolicy.overrides; if (!Array.isArray(o)) e.push('USAGE.parent'); else if (!/^(0|[1-9][0-9]*)$/.test(v) || Number(v) >= o.length) e.push('USAGE.index'); }
  });
  if (!e.length && /^\/artCorrection\/(provider|model|effort|backup|backupCell)$/.test(k) && cfg.artCorrection === null) e.push('USAGE.parent');
  if (!e.length && /^\/(art3d|audioProduction)\/\*$/.test(k) && !cfg[k.split('/')[1]]) e.push('USAGE.parent');
  if (!e.length && k === '/customTracks/<c>/cells/<x>' && !cfg.customTracks[Number(vals[0])].cells) e.push('USAGE.parent');
  if (!e.length && /^\/toolDelegates\/<i>\/route\//.test(k) && cfg.toolDelegates[Number(vals[0])].route.kind !== 'provider') e.push('USAGE.parent');
  if (!e.length && /^\/tracks\/<t>\/finalQa\/(provider|backup|cells)/.test(k) && cfg.tracks[vals[0]].finalQa === null) e.push('USAGE.parent');
  return e;
}
export function closure(node) {
  const seen = new Set(), q = [...(GRAPH[node] || [])];
  while (q.length) { const n = q.shift(); if (seen.has(n)) continue; seen.add(n); q.push(...(GRAPH[n] || [])); }
  return [...seen].sort();
}
/** Exact closure of a pointer's root; ['USAGE'] for an invalid pointer (checked against cfg when given). */
export const reach = (ptr, cfg) => { const e = cfg ? checkPointer(ptr, cfg) : (rootOf(ptr) ? [] : ['USAGE.root']); return e.length ? ['USAGE'] : closure(rootOf(ptr)); };
/** v3.7.2: an extra track borrows its reviewer, backup and unset owner cells from the base cells and the pools (tracks.mjs borrowCell), so in a
 *  config that has an extra track an edit under /tracks or /providers that reaches the cells also reaches the extraTracks node (derived.extraTracks
 *  in config.json and the PLAYBOOK section 11 lines are re-rendered). Without an extra track the result is reach(ptr). */
export const reachFor = (ptr, hasExtra, correction = false) => {
  let r = reach(ptr);
  if (correction && /^\/(providers|artCorrection|tracks)\b/.test(ptr))
    r = [...new Set([...r,'correctionBackup',...closure('correctionBackup')])].sort();
  if (!hasExtra || r.includes('extraTracks') || !/^\/(tracks|providers)\//.test(ptr) || !r.some((n) => n === 'cells' || n === 'allowedPool')) return r;
  return [...new Set([...r, 'extraTracks', ...closure('extraTracks')])].sort();
};
/** TX-10 table regenerated from GRAPH (T-PE-17). */
export const tableRows = () => ROOTS.map((r) => ({ root: r, direct: GRAPH[r].slice().sort(), closure: closure(r) }));
/** Nodes that are recomputed values (derivedChanges result CHANGED) rather than checks. */
export const CHANGED_NODES = /^(render:|runtime-path|TX-09|assignment|models|developer|vendors|roleHome|capabilities|links|claims|scope|J1-J4|AR-05|summary:cells|derivedBackup|recommend|cells|allowedPool|extraTracks)/;

// ---- JSON pointer edits on a config ----
const unesc = (s) => s.replace(/~1/g, '/').replace(/~0/g, '~');
export const parsePointer = (p) => p.split('/').slice(1).map(unesc);
export function getAt(obj, ptr) { let o = obj; for (const k of parsePointer(ptr)) { if (o === null || typeof o !== 'object' || !(k in o)) return undefined; o = o[k]; } return o; }
/** A refused pointer as text: a segment that no allowed root declares is shown as * (it can hold anything). */
const KNOWN = new Set([...PROVIDERS, ...TRACKS, 'S', 'M', 'L', ...ROOTS.flatMap((r) => r.split('/')).filter((s) => /^[A-Za-z0-9]+$/.test(s))]);
const shown = (p) => (typeof p === 'string' ? p.split('/').slice(0, 12).map((s) => (s === '' || KNOWN.has(s) || /^\d{1,4}$/.test(s) ? s : '*')).join('/') : '(none)');
/** Apply edits [{pointer, value} | {pointer, remove: true}] to a copy, in order, as one atomic multi-patch: every pointer is checked against the
 *  config as edited so far (index bounds, parents); any failure returns {usage} and applies nothing. Returns {config, edits:[{pointer,before,after}]}. */
export function applyEdits(cfg, list) {
  const out = clone(cfg), edits = [];
  for (const e of list) {
    if (!e || typeof e.pointer !== 'string' || !e.pointer.startsWith('/') || !rootOf(e.pointer)) return { usage: 'edit pointer outside the allowed roots: ' + shown(e && e.pointer) };
    const bad = checkPointer(e.pointer, out);
    if (bad.length) return { usage: 'edit pointer rejected (' + bad.join(', ') + '): ' + shown(e.pointer) };
    if (!e.remove && !('value' in e)) return { usage: 'edit needs a value or remove: ' + shown(e.pointer) };
    const keys = parsePointer(e.pointer), last = keys.pop();
    let o = out;
    for (const k of keys) { if (o[k] === undefined || o[k] === null || typeof o[k] !== 'object') return { usage: 'edit pointer does not exist: ' + shown(e.pointer) }; o = o[k]; }
    const before = o[last] === undefined ? null : clone(o[last]);
    if (e.remove) { if (Array.isArray(o)) o.splice(Number(last), 1); else delete o[last]; } else o[last] = clone(e.value);
    edits.push({ pointer: e.pointer, before, after: e.remove ? null : clone(e.value) });
  }
  return { config: out, edits };
}
