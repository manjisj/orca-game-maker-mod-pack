// v3.7.2 skill sets: the skills outside the official pack that a mode may switch on (owner decision 2, 2026-12-10). Read-only: nothing here writes.
//
// Three groups live side by side in an agent skills folder:
//   official  the pinned pack (router included). Chosen by externalSkills.selected; never listed here, never modified.
//   system    skills that Orca or the agent tooling put there. ON by default; the user may switch single ones off (externalSkills.systemOff).
//   personal  everything else the user keeps there. OFF until the user picks them (externalSkills.custom).
//
// "On" means the same for system and personal skills: a link in every allowlisted skills dir that links external skills (plan.mjs planLinks) and
// one generated PLAYBOOK section 9 line that tells workers to check them after router (skillLines). The official router source is never touched.
//
// How a system skill is recognised (a non-official skill folder is "system" when at least one rule holds, checked in this order):
//   lock    the skills lock (pin.lockFile, ~/.agents/.skill-lock.json) has an entry of that name whose source is in SYSTEM_SOURCES
//   marker  Orca keeps a digest folder for it next to the canonical root: <parent of canonicalRoot>/.orca-skill-digests/<name>
//   name    the name is in SYSTEM_NAMES (fallback for a machine without lock entry and marker, for example a hand-copied Orca skill)
// Everything else is personal. Skipped entirely: official pack names, entries without a SKILL.md file, names outside the skill name pattern, and
// entries that resolve into the Orca home (the entry skill of a GMMP or other Orca mode is the mode itself, not a skill to compose).
//
// Where skills are looked for: the pin's canonicalRoot (~/.agents/skills) and, opt-in, externalSkills.extraRoots (default none, at most
// MAX_EXTRA_ROOTS). Only direct child folders are read (no recursion), at most MAX_PER_ROOT skills per root (the cut counts skills, not folders,
// and marks the root `truncated`); the first root that has a name wins, so the canonical root always shadows an extra root. Agent homes are not
// scanned by default: they mostly hold links back to the canonical root, vendor or plugin skills that only one agent can load, and copies whose
// owner is unclear, so scanning them all would fill the list with false candidates.
//
// A skill's link target is its physical folder, whichever root listed it. A child that is only a link to the same name in another scan root (the
// link this mode itself made in an AI skills folder, for example) is left to that root, so listing an AI folder as an extra root never moves a
// skill there. Names a mode needs for itself (its mode id and the three mode skills) are never switched on (resolveSkillSets `reserved`).
import fs from 'node:fs';
import { expandHome, physical, joinP, parentOf, cmpKey, within, isAbs, hasDotSegment, fwd } from './paths.mjs';
import { UNIQUE_SKILLS } from './bytes.mjs';

export const SYSTEM_SOURCES = ['stablyai/orca', 'vercel-labs/skills'];
export const SYSTEM_NAMES = ['orca-cli', 'orchestration', 'find-skills'];
export const ORCA_DIGEST_DIR = '.orca-skill-digests';
export const SKILL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const MAX_EXTRA_ROOTS = 4, MAX_PER_ROOT = 200, MAX_READ_PER_ROOT = 2000, DESC_SHORT = 30, DESC_LONG = 200, HEAD_BYTES = 8192;

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const unquote = (s) => {
  const t = s.trim();
  if (t.length >= 2 && t[0] === '"' && t.endsWith('"')) return t.slice(1, -1).replace(/\\(["\\/])/g, '$1').replace(/\\n/g, ' ');
  if (t.length >= 2 && t[0] === "'" && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
};
/** The description of a SKILL.md front matter as one line of text ('' when there is none). Handles a plain or quoted value, a value continued on
 *  indented lines, and the block scalars `>`, `>-`, `>+`, `|`, `|-`, `|+` (with an optional indentation digit), whose indented lines are joined. */
export function parseSkillDescription(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0].trim() !== '---') return '';
  const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l)), fm = lines.slice(1, end < 0 ? lines.length : end);
  const at = fm.findIndex((l) => /^description\s*:/.test(l));
  if (at < 0) return '';
  const first = fm[at].replace(/^description\s*:/, '').trim(), more = [];
  for (let i = at + 1; i < fm.length; i++) {
    if (fm[i].trim() === '') { more.push(''); continue; }
    if (!/^[ \t]/.test(fm[i])) break; // the next top-level key ends the value
    more.push(fm[i].trim());
  }
  const block = /^[>|][0-9]?[-+]?[0-9]?(\s+#.*)?$/.test(first);
  const raw = block ? more.join(' ') : unquote([first, ...more].join(' '));
  return raw.replace(/\s+/g, ' ').trim();
}
function readHead(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); const b = Buffer.alloc(HEAD_BYTES), n = fs.readSync(fd, b, 0, HEAD_BYTES, 0); return b.subarray(0, n).toString('utf8'); }
  catch { return null; }
  finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* read-only handle */ } } }
}
/** Names with a system source in the skills lock. An unreadable lock gives an empty map (the marker and name rules still apply). */
function lockSources(lockFile) {
  const out = new Map();
  try {
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    for (const [n, e] of Object.entries((lock && lock.skills) || {})) if (e && typeof e.source === 'string') out.set(n, e.source);
  } catch { /* no lock */ }
  return out;
}
const phys = (p) => { try { return physical(p); } catch { return fwd(p); } };
/** Scan roots in order: the canonical root, then the valid extra roots. Each: {path (as configured), dir (expanded), real, state}; only state 'ok' is
 *  read. scanSkills adds truncated: true to a root that holds more skills (or more unread folders) than it reads. */
export function skillRoots(pin, extraRoots = [], orcaHome = null) {
  const roots = [], seen = new Set(), home = orcaHome && isAbs(orcaHome) ? phys(orcaHome) : null;
  const add = (p, canonical) => {
    const dir = fwd(expandHome(p)), r = { path: p, dir, real: dir, canonical, state: 'ok' };
    if (typeof dir !== 'string' || !isAbs(dir) || hasDotSegment(dir)) r.state = 'not-absolute';
    else {
      r.real = phys(dir);
      let st = null;
      try { st = fs.statSync(r.real); } catch { /* missing */ }
      if (!st || !st.isDirectory()) r.state = 'missing';
      else if (!canonical && home && within(r.real, home)) r.state = 'inside-orca-home';
      else if (seen.has(cmpKey(r.real))) r.state = 'duplicate';
      else seen.add(cmpKey(r.real));
    }
    roots.push(r);
  };
  add((pin && pin.canonicalRoot) || '', true);
  for (const p of (Array.isArray(extraRoots) ? extraRoots : []).slice(0, MAX_EXTRA_ROOTS)) add(p, false);
  return roots;
}
/** Read-only scan. official: names of the pack (pin plus live lock entries). Returns {system, personal, roots}; every skill is
 *  {name, group, why, root, target, description, detail}: root is the configured root text, target the physical folder a link points at. */
export function scanSkills({ pin, official = [], extraRoots = [], orcaHome = null } = {}) {
  const off = new Set(official), roots = skillRoots(pin, extraRoots, orcaHome), home = orcaHome && isAbs(orcaHome) ? phys(orcaHome) : null;
  const sources = lockSources(fwd(expandHome((pin && pin.lockFile) || ''))), seen = new Set(), system = [], personal = [];
  for (const r of roots) {
    if (r.state !== 'ok') continue;
    let ents = [];
    try { ents = fs.readdirSync(r.real, { withFileTypes: true }); } catch { r.state = 'unreadable'; continue; }
    const names = ents.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name).filter((n) => SKILL_NAME.test(n)).sort();
    let kept = 0, read = 0;
    for (const n of names) {
      if (off.has(n) || seen.has(n)) continue;
      // the cut counts skills that pass the filters (folders without SKILL.md never use it up); MAX_READ_PER_ROOT bounds the work in a huge folder
      if (kept >= MAX_PER_ROOT || read >= MAX_READ_PER_ROOT) { r.truncated = true; break; }
      read++;
      const at = joinP(r.real, n), md = joinP(at, 'SKILL.md');
      let isFile = false;
      try { isFile = fs.statSync(md).isFile(); } catch { /* not a skill folder */ }
      if (!isFile) continue;
      const target = phys(at);
      if (home && within(target, home)) continue;
      // a link to the same name in another scan root belongs to that root (an earlier root already has it in `seen`, a later one lists it itself)
      if (cmpKey(target) !== cmpKey(at) && roots.some((o) => o !== r && o.state === 'ok' && cmpKey(target) === cmpKey(joinP(o.real, n)))) continue;
      seen.add(n); kept++;
      const src = sources.get(n);
      let why = '';
      if (src && SYSTEM_SOURCES.includes(src)) why = 'lock';
      else if (r.canonical && fs.existsSync(joinP(joinP(parentOf(r.real), ORCA_DIGEST_DIR), n))) why = 'marker';
      else if (SYSTEM_NAMES.includes(n)) why = 'name';
      const head = readHead(md), full = head === null ? '' : parseSkillDescription(head);
      (why ? system : personal).push({ name: n, group: why ? 'system' : 'personal', why: why || 'personal', root: r.path, target, description: cut(full, DESC_SHORT), detail: cut(full, DESC_LONG) });
    }
  }
  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { system: system.sort(byName), personal: personal.sort(byName), roots };
}
/** Defaults of the v3.7.2 fields: a config without them (v3.7.1) reads as personal first, no system skill off, no extra root, no personal skill on. */
export const skillPrefs = (cfg) => {
  const es = (cfg && cfg.externalSkills) || {};
  return { custom: Array.isArray(es.custom) ? es.custom : [], systemOff: Array.isArray(es.systemOff) ? es.systemOff : [], personalFirst: es.personalFirst !== false, extraRoots: Array.isArray(es.extraRoots) ? es.extraRoots : [] };
};
/** Names a mode keeps for itself: its mode id (the entry skill link has that name in every AI folder) and the three mode skills. */
export const reservedSkillNames = (cfg) => [...(cfg && cfg.mode && typeof cfg.mode.id === 'string' ? [cfg.mode.id] : []), ...UNIQUE_SKILLS];
/** The skills that are on for a config against one scan: system = detected system skills minus systemOff; personal = picked names that are
 *  detected as personal. A picked name that is now a system skill follows the system group (`pickedSystem`); one that is found nowhere is
 *  `missing`. A skill that would be on but has a reserved name is in neither group: it is listed in `reserved` (never linked, never on the page). */
export function resolveSkillSets(cfg, scan, reservedNames = []) {
  const p = skillPrefs(cfg), off = new Set(p.systemOff), want = new Set(p.custom), res = new Set(reservedNames);
  const sysOn = scan.system.filter((s) => !off.has(s.name)), perOn = scan.personal.filter((s) => want.has(s.name));
  const known = new Set([...scan.system, ...scan.personal].map((s) => s.name));
  return { system: sysOn.filter((s) => !res.has(s.name)), personal: perOn.filter((s) => !res.has(s.name)), personalFirst: p.personalFirst, missing: [...want].filter((n) => !known.has(n)).sort(),
    pickedSystem: scan.system.filter((s) => want.has(s.name) && !res.has(s.name)), reserved: [...sysOn, ...perOn].filter((s) => res.has(s.name)), roots: scan.roots };
}
/** scanSkills + resolveSkillSets for one config (its mode id and the mode skill names are reserved). */
export const skillSetsOf = (cfg, { pin, official = [], orcaHome = null } = {}) => resolveSkillSets(cfg, scanSkills({ pin, official, extraRoots: skillPrefs(cfg).extraRoots, orcaHome }), reservedSkillNames(cfg));
/** The generated PLAYBOOK section 9 line (none when nothing is on). The priority switch speaks about personal skills only; mode skills keep
 *  gates, verdict format and approvals through the fixed section 9 rule above it. names: {system: [name], personal: [name], personalFirst}. */
export function skillLines(names) {
  if (!names) return [];
  const sys = names.system || [], per = names.personal || [], parts = [];
  if (per.length) parts.push('personal skills ' + per.join(', ') + (names.personalFirst === false ? ' (external skills win on a conflict)' : ' (win over external skills on domain content)'));
  if (sys.length) parts.push('system skills ' + sys.join(', '));
  return parts.length ? ['- After router also check, when relevant: ' + parts.join('; ') + '.'] : [];
}
export const skillNames = (sets) => (sets ? { system: sets.system.map((s) => s.name), personal: sets.personal.map((s) => s.name), personalFirst: sets.personalFirst } : null);
/** Insert the generated line at the end of section 9 (before the section 10 heading); a template without that heading gets it appended. */
export function withSkillLines(page, names) {
  const lines = skillLines(names);
  if (!lines.length) return page;
  const i = page.indexOf('\n## 10. ');
  if (i < 0) return page.trimEnd() + '\n' + lines.join('\n') + '\n';
  return page.slice(0, i).trimEnd() + '\n' + lines.join('\n') + '\n' + page.slice(i);
}
