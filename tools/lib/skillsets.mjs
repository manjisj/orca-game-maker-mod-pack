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
// skill there. v3.7.3: after them the skills folder of the Claude account this session runs with (accounts.mjs sessionSkillRoot) is read too. A skill found
// only there is personal, is named for workers and never linked, and its real path is replaced by SESSION_ROOT/<name>. A skill that is not in the
// canonical root is marked `limited`. Names a mode needs for itself (its mode id and the three mode skills) are never switched on (resolveSkillSets `reserved`).
import fs from 'node:fs';
import { expandHome, physical, joinP, parentOf, leafOf, cmpKey, within, isAbs, hasDotSegment, fwd } from './paths.mjs';
import { UNIQUE_SKILLS } from './bytes.mjs';
import { clone } from './canonical-json.mjs';
import { check } from './schema-lite.mjs';
import { sessionSkillRoot, defaultClaudeSkills, privateText, accountSegments } from './accounts.mjs';

export const SYSTEM_SOURCES = ['stablyai/orca', 'vercel-labs/skills'];
export const SYSTEM_NAMES = ['orca-cli', 'orchestration', 'find-skills'];
export const ORCA_DIGEST_DIR = '.orca-skill-digests';
/** Shown instead of the real path of the session's own skills folder. */
export const SESSION_ROOT = 'session-skills';
export const SKILL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const MAX_EXTRA_ROOTS = 4, MAX_PER_ROOT = 200, MAX_READ_PER_ROOT = 2000, DESC_SHORT = 30, DESC_LONG = 200, HEAD_BYTES = 8192;

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const unquote = (s) => {
  const t = s.trim();
  if (t.length >= 2 && t[0] === '"' && t.endsWith('"')) return t.slice(1, -1).replace(/\\(["\\/])/g, '$1').replace(/\\n/g, ' ');
  if (t.length >= 2 && t[0] === "'" && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
};
// v3.7.7: a whole quoted value that is followed by nothing or by a comment; a comment starts at a '#' after a space or at the start of a line
const QUOTED = /^(?:"(?:[^"\\]|\\[^])*"|'(?:[^']|'')*')(?=[ \t]+#|$)/, COMMENT = /(?:^|[ \t])#[^]*/;
/** A flow value without its trailing comment. A '#' inside quotes stays; a quoted text that does not end properly is shown as it is, never cut. */
function flowValue(lines) {
  const at = lines.findIndex((l) => l !== '' && l[0] !== '#'), rest = at < 0 ? [] : lines.slice(at), all = rest.join(' ').trim();
  if (all[0] === '"' || all[0] === "'") { const q = QUOTED.exec(all); return unquote(q ? q[0] : all); }
  return rest.map((l) => l.replace(COMMENT, '')).join(' ');
}
/** One text field of a SKILL.md front matter as one line of text ('' when there is none). Handles a plain or quoted value (a trailing comment is
 *  left out), a value continued on indented lines,
 *  and the block scalars `>`, `>-`, `>+`, `|`, `|-`, `|+` (with an optional indentation digit), whose indented lines are joined. */
export function parseSkillFrontmatterField(text, fieldName) {
  const key = new RegExp('^' + fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:');
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0].trim() !== '---') return '';
  const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l)), fm = lines.slice(1, end < 0 ? lines.length : end);
  const at = fm.findIndex((l) => key.test(l));
  if (at < 0) return '';
  const first = fm[at].replace(key, '').trim(), more = [];
  for (let i = at + 1; i < fm.length; i++) {
    if (fm[i].trim() === '') { more.push(''); continue; }
    if (!/^[ \t]/.test(fm[i])) break; // the next top-level key ends the value
    more.push(fm[i].trim());
  }
  const block = /^[>|][0-9]?[-+]?[0-9]?(\s+#.*)?$/.test(first);
  const raw = block ? more.join(' ') : flowValue([first, ...more]);
  return raw.replace(/\s+/g, ' ').trim();
}
export const parseSkillDescription = (text) => parseSkillFrontmatterField(text, 'description');
/** Text from a skill or a translation file for the page: control and direction signs become spaces. */
export const plainText = (s) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim();
/** v3.8.1: the Korean text a skill brings along, description-ko before summary-ko ('' when there is none). */
export const parseSkillDescriptionKo = (text) => plainText(parseSkillFrontmatterField(text, 'description-ko')) || plainText(parseSkillFrontmatterField(text, 'summary-ko'));
/** The first bytes of a SKILL.md: {text, open}; open: its front matter starts but does not end within them. */
function readHead(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); const b = Buffer.alloc(HEAD_BYTES), n = fs.readSync(fd, b, 0, HEAD_BYTES, 0); const text = b.subarray(0, n).toString('utf8'), lines = text.split(/\r?\n/); return { text, open: n === HEAD_BYTES && !lines.slice(1, -1).some((l) => /^(---|\.\.\.)\s*$/.test(l)) }; }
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
/** v3.7.8: the physical folders of the rows of project-skills.json, and whether a path leads into one of them. */
export const projectFolders = (rows) => rows.map((r) => phys(r.path));
export const inFolders = (p, folders) => folders.length > 0 && folders.some((d) => within(phys(p), d));
/** Scan roots in order: the canonical root, the valid extra roots, then the session root (session: true, path SESSION_ROOT). Each: {path (as configured), dir (expanded), real, state}; only state 'ok' is
 *  read. scanSkills adds truncated: true to a root that holds more skills (or more unread folders) than it reads. */
export function skillRoots(pin, extraRoots = [], orcaHome = null, sessionRoot = null) {
  const roots = [], seen = new Set(), home = orcaHome && isAbs(orcaHome) ? phys(orcaHome) : null;
  const add = (p, canonical, session = false) => {
    const dir = fwd(expandHome(p)), r = { path: session ? SESSION_ROOT : p, dir, real: dir, canonical, state: 'ok', ...(session ? { session } : {}) };
    // v3.7.7: expandHome resolves '..' in a path that starts at the home sign, so a parent step of a root that is not the pin's is looked for in the text as written
    const up = !canonical && String(p).split(/[\\/]/).includes('..');
    if (typeof dir !== 'string' || !isAbs(dir) || up || hasDotSegment(dir)) r.state = 'not-absolute';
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
  if (sessionRoot) add(sessionRoot, false, true);
  return roots;
}
/** What a scan may show (card-v373-07 DESIGN 6). pins: the Claude pins the given config recorded (accounts.mjs configPins).
 *  known   an account folder or id is known, so unfinished metadata is unsafe
 *  hidden  (text) => the text names an account
 *  plainSession   the session root is the ordinary ~/.claude/skills: no variable, no redirection */
function scanPrivacy(roots, targets, pins) {
  const conf = process.env.CLAUDE_CONFIG_DIR, def = defaultClaudeSkills(), paths = [conf, process.env.CODEX_HOME, ...pins.dirs].filter(Boolean), ids = [...pins.ids];
  // Only an account segment makes a new path private. Never infer an id from an arbitrary ancestor.
  for (const d of new Set([def, ...roots.flatMap(r => [r.dir, r.real]), ...targets])) {
    if (d && isAbs(d) && accountSegments(d).length) paths.push(d);
  }
  const home = parentOf(parentOf(def)), plainSession = !conf && cmpKey(phys(def)) === cmpKey(phys(home) + '/.claude/skills');
  return { known: paths.length + ids.length > 0, hidden: privateText({ paths, ids }), plainSession };
}
/** (text) => the text names an account of this computer; for texts that do not come from a scan. */
export const accountText = (pins = { ids: [], dirs: [] }) => scanPrivacy([], [], pins).hidden;
/** Read-only scan. official: names of the pack (pin plus live lock entries). Returns {system, personal, roots}; every skill is
 *  {name, group, why, root, target, description, detail, descriptionKo?, withheld?, limited?, session?, hiddenTarget?}: root is the configured root text, target the physical folder
 *  a link points at (SESSION_ROOT/<name> for a session-only skill, which is never linked). hiddenTarget: the target leads into an account folder, so
 *  only a link operation may show it. A session-only skill named after an account is left out.
 *  protect (v3.7.8): physical folders that belong to one project; a skill that leads into one is not a shared skill, whichever root lists it. */
export function scanSkills({ pin, official = [], extraRoots = [], orcaHome = null, sessionRoot = sessionSkillRoot(), pins = { ids: [], dirs: [] }, protect = [] } = {}) {
  const off = new Set(official), roots = skillRoots(pin, extraRoots, orcaHome, sessionRoot), home = orcaHome && isAbs(orcaHome) ? phys(orcaHome) : null;
  const sources = lockSources(fwd(expandHome((pin && pin.lockFile) || ''))), seen = new Set(), system = [], personal = [];
  // Delay metadata until even the last root's child aliases are known. Reuse each resolved target.
  const pending = [], aliases = new Set();
  for (const r of roots) {
    if (r.state !== 'ok') continue;
    let ents = [];
    try { ents = fs.readdirSync(r.real, { withFileTypes: true }); } catch { r.state = 'unreadable'; continue; }
    const names = ents.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name).filter((n) => SKILL_NAME.test(n)).sort();
    let kept = 0, read = 0;
    for (const n of names) {
      if (off.has(n) || seen.has(n)) continue;
      // MAX_READ_PER_ROOT bounds the work in a huge folder
      if (read >= MAX_READ_PER_ROOT) { r.truncated = true; break; }
      read++;
      const at = joinP(r.real, n), md = joinP(at, 'SKILL.md');
      let isFile = false;
      try { isFile = fs.statSync(md).isFile(); } catch { /* not a skill folder */ }
      if (!isFile) continue;
      const target = phys(at);
      if (home && within(target, home)) continue;
      if (inFolders(target, protect)) continue;
      // a link to the same name in another scan root (never the session root: a configured root keeps what it lists) belongs to that root (an earlier root already has it in `seen`, a later one lists it itself)
      if (cmpKey(target) !== cmpKey(at) && roots.some((o) => o !== r && !o.session && o.state === 'ok' && cmpKey(target) === cmpKey(joinP(o.real, n)))) continue;
      // the cut counts skills that pass the filters; only one more such skill marks the root (v3.7.7: a folder without SKILL.md after the last one does not)
      if (kept >= MAX_PER_ROOT) { r.truncated = true; break; }
      const moved = cmpKey(target) !== cmpKey(at);
      if (moved) aliases.add(target);
      pending.push({ r, n, md, moved, target });
      seen.add(n);
      // The last (session) root is capped after privacy filtering. Keep the same hard read bound.
      if (!r.session) kept++;
    }
  }
  const priv = scanPrivacy(roots, aliases, pins);
  const redirected = r => pins.partial && cmpKey(r.real) !== cmpKey(r.dir);
  const shared = roots[0], privateRoot = priv.hidden(shared.real) || !!redirected(shared);
  let sessionKept = 0;
  for (const { r, n, md, moved, target } of pending) {
    if (r.session) {
      if (priv.hidden(n) || pins.suppressed?.has(n)) continue;
      if (sessionKept++ >= MAX_PER_ROOT) { r.truncated = true; break; }
    }
    const src = sources.get(n);
    let why = '';
    if (r.session) { /* the system rules describe the shared folder; a session-only skill is a personal one */ }
    else if (src && SYSTEM_SOURCES.includes(src)) why = 'lock';
    else if (r.canonical && fs.existsSync(joinP(joinP(parentOf(r.real), ORCA_DIGEST_DIR), n))) why = 'marker';
    else if (SYSTEM_NAMES.includes(n)) why = 'name';
    const head = readHead(md), text = head === null ? '' : parseSkillDescription(head.text);
    // checked as a whole, before it is shortened; a session-only text is kept only when it surely comes from the ordinary folder
    const closed = (r.session && (!priv.plainSession || moved)) || !head || (priv.known && head.open) || priv.hidden(text), full = closed ? '' : text;
    // v3.8.1: the Korean text follows the same rule, and a hidden description hides it as well
    const ko = closed ? '' : parseSkillDescriptionKo(head.text), descriptionKo = ko && !priv.hidden(ko) ? cut(ko, DESC_LONG) : '', withheld = closed && !!head && (text !== '' || head.open);
    const hide = !r.session && (priv.hidden(target) || redirected(r) || (pins.partial && moved));
    (why ? system : personal).push({ name: n, group: why ? 'system' : 'personal', why: why || 'personal', root: r.path, target: r.session ? SESSION_ROOT + '/' + n : target, description: cut(full, DESC_SHORT), detail: cut(full, DESC_LONG), ...(hide ? { hiddenTarget: true } : {}),
      ...(r.canonical ? {} : { limited: true }), ...(r.session ? { session: true } : {}), ...(descriptionKo ? { descriptionKo } : {}), ...(withheld ? { withheld } : {}) });
  }
  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { system: system.sort(byName), personal: personal.sort(byName), roots, privateRoot, hidden: priv.hidden };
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
    pickedSystem: scan.system.filter((s) => want.has(s.name) && !res.has(s.name)), reserved: [...sysOn, ...perOn].filter((s) => res.has(s.name)), roots: scan.roots, privateRoot: scan.privateRoot };
}
/** scanSkills + resolveSkillSets for one config (its mode id and the mode skill names are reserved). */
export const skillSetsOf = (cfg, { pin, official = [], orcaHome = null, pins, protect = [] } = {}) => resolveSkillSets(cfg, scanSkills({ pin, official, extraRoots: skillPrefs(cfg).extraRoots, orcaHome, protect, ...(pins ? { pins } : {}) }), reservedSkillNames(cfg));
/** v3.7.8: moves one skill folder between the shared scope (externalSkills.extraRoots) and the project scope (a row of project-skills.json).
 *  draft: {config, roots}, roots being the rows. Returns a new {config, roots}, or {error, limit?}; the given draft is never changed, so a refused
 *  move leaves everything as it was. to 'project' needs projectRoot and a readable folder: a picked name goes along when the scan finds it in this very
 *  folder. to 'shared' takes every name that is on, also one whose folder is missing now; a system skill that was off is listed in systemOff,
 *  because it would be on by default. */
export const MAX_NAMES = 32;
export function moveFolder(draft, folder, to, { projectRoot, pin, official = [], orcaHome = null } = {}) {
  const at = (p) => cmpKey(phys(expandHome(p))), key = at(folder), p = skillPrefs(draft.config), config = clone(draft.config);
  const scan = (extraRoots, protect) => scanSkills({ pin, official, extraRoots, orcaHome, protect });
  const done = (roots, change) => { Object.assign(config.externalSkills, change); return check('project-skills', { schemaVersion: 1, owner: 'gmmp-v3', roots }).length ? { error: 'row-invalid' } : { config, roots }; };
  if (to === 'project') {
    const from = p.extraRoots.filter((r) => at(r) === key), s = scan(p.extraRoots, []);
    if (!from.length) return { error: 'not-shared' };
    if (!s.roots.some((r) => r.state === 'ok' && !r.canonical && from.includes(r.path))) return { error: 'folder-unreadable' };
    const here = new Set([...s.system, ...s.personal].filter((x) => from.includes(x.root)).map((x) => x.name));
    const row = { scope: 'project', path: fwd(expandHome(from[0])).replace(/\/+$/, ''), projectRoot: typeof projectRoot === 'string' ? fwd(projectRoot) : null, enabled: p.custom.filter((n) => here.has(n)).sort() };
    return done([...clone(draft.roots), row], { extraRoots: p.extraRoots.filter((r) => at(r) !== key), custom: p.custom.filter((n) => !here.has(n)) });
  }
  const rows = draft.roots.filter((r) => at(r.path) === key), rest = clone(draft.roots.filter((r) => at(r.path) !== key));
  if (!rows.length) return { error: 'not-project' };
  const on = rows.flatMap((r) => r.enabled), custom = [...new Set([...p.custom, ...on])], extraRoots = [...p.extraRoots.filter((r) => at(r) !== key), rows[0].path];
  if (custom.length > MAX_NAMES) return { error: 'custom-full', limit: MAX_NAMES };
  if (extraRoots.length > MAX_EXTRA_ROOTS) return { error: 'extra-roots-full', limit: MAX_EXTRA_ROOTS };
  const off = scan(extraRoots, projectFolders(rest)).system.filter((x) => x.root === rows[0].path && !on.includes(x.name)).map((x) => x.name), systemOff = [...new Set([...p.systemOff, ...off])];
  if (systemOff.length > MAX_NAMES) return { error: 'system-off-full', limit: MAX_NAMES };
  return done(rest, { extraRoots, custom, systemOff });
}
/** The place a finding may name: the target, or the configured root and name when the target leads into an account folder or (v3.7.7) its folder has
 *  another name: the approval page reads the skill name from the end of this path (render.mjs skillChoices). Links always use the target. */
export const skillPlace = (x) => (x.hiddenTarget || leafOf(x.target) !== x.name ? joinP(fwd(x.root).replace(/\/+$/, ''), x.name) : x.target);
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
