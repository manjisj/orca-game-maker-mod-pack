// Plan construction (SCHEMAS.md 6 and 12, V31_PLAN 1.8a-1.9, 2.9, 3.6): acyclic approval preimage (schemaVersion 3 with the sealed
// preimage.recommendation), deterministic summary, envelope verification (B5.plan-version, B5.backup-map), the early-BLOCK preimage
// (recommendation null), v3.0 installed-folder recognition (config.v2) for a full-plan update, and the two-round partial-edit base check.
// buildFromInputs() is used both by plan/partial-edit and, under lock, by install (TX-03) to rebuild the preimage from the same paths.
import fs from 'node:fs';
import path from 'node:path';
import { canonical, sha256Buf, hashCanonical, eq, clone, byUtf8, sha256 } from './canonical-json.mjs';
import { check } from './schema-lite.mjs';
import { baselineCheck } from './recommend.mjs';
import { budgetFindings, toLf, UNIQUE_SKILLS, RENDERED_SKILLS, hasPackMarker } from './bytes.mjs';
import { physical, checkWrite, joinP, parentOf, leafOf, pathKey, cmpKey, within, nfcLower, TOOL_ROOT, fwd, isCandidateMode, scopeRoot, expandHome, isAbs, withPlanPaths } from './paths.mjs';
import { pathState, tryFsId, LINK_KIND } from './fsx.mjs';
import { evaluate31, evaluateFull, sortFindings, dedupe } from './rules.mjs';
import { MSG_MAX, listMsg } from './recommend.mjs';
import { approvalPage } from './approval.mjs';
import { renderPlaybook, playbookFit, renderEntry, renderQuick, renderModeSkill, renderConfig, RENDER_RECIPE, pretty } from './render.mjs';
import { drift as pinDrift, readLiveSkillCatalog, junctionNames } from './pin.mjs';
import { skillSetsOf, skillPlace, skillNames, skillLines, projectFolders, inFolders, MAX_PER_ROOT, SESSION_ROOT, SKILL_NAME, SYSTEM_NAMES } from './skillsets.mjs';
import { DOC_NAME, documentFindings } from './project-scope.mjs';
import { extraTracks } from './gates.mjs';
import { applyEdits, reachFor, CHANGED_NODES } from './edit-graph.mjs';
import { listJournals } from './journal.mjs';
import { badPinEdit, normalizeConfig, hasClaudePin, isPinnedClaudeRow, convertedFinding, currentRows, redactEdits, executableEdits, scanPins, decodeConversion, mergePins, parseInput, schemaErrors } from './accounts.mjs';

// v3.2 (D10, D11): tool version and render recipe change together; a plan sealed by another version or recipe is B5.plan-version.
export const TOOL_VERSION = '3.8.1';
export const TOOL = { name: 'gmmp-v3', version: TOOL_VERSION };
export { RENDER_RECIPE };
export const DEFAULT_PAYLOAD = path.join(TOOL_ROOT, 'payload');
const PAYLOAD_FILES = ['PLAYBOOK.md', 'config.template.json', 'entry-skill.template.md', 'prompts/quick-command.txt', 'external-skills.pin.json', 'recommendation-baseline.json'];
export const CONFIG_VERSION_MSG = 'v3.0 config (schemaVersion 2) is not accepted by v3.1; run the 6-step interview (probe, recommend) to create a schemaVersion 3 config';

/** Payload templates + unique skills. A payload dir may carry its own skills/; otherwise the sibling <cand>/skills is used. */
export function loadPayload(dir = DEFAULT_PAYLOAD) {
  const P = physical(dir), own = joinP(P, 'skills'), skillsDir = fs.existsSync(own) ? own : joinP(parentOf(P), 'skills');
  const files = new Map();
  for (const f of PAYLOAD_FILES) files.set('payload/' + f, fs.readFileSync(joinP(P, f)));
  for (const s of UNIQUE_SKILLS) files.set('skills/' + s + '/SKILL.md', fs.readFileSync(joinP(skillsDir, s + '/SKILL.md')));
  const rels = [...files.keys()].sort(byUtf8);
  const treeSha = sha256(rels.map((r) => r + '\0' + sha256Buf(files.get(r)) + '\n').join(''));
  const pinBuf = files.get('payload/external-skills.pin.json');
  // E15.baseline (pack defect): the baseline must parse, be schema-valid and pass the cross-checks before any cell is resolved. Gate 3 r2 #4: a
  // malformed file, null, a primitive, an array or {} is a structured E15.baseline (blErrors), never a thrown exception
  let bl = null, blErrors;
  try { bl = JSON.parse(files.get('payload/recommendation-baseline.json').toString('utf8')); } catch (e) { blErrors = ['E15.baseline:json ' + String(e.message).slice(0, 200)]; }
  if (!blErrors) blErrors = [...check('recommendation-baseline', bl).map((e) => 'E15.baseline:schema ' + e), ...baselineCheck(bl)];
  return { dir: P, skillsDir, files, treeSha, pin: JSON.parse(pinBuf.toString('utf8')), pinPath: joinP(P, 'external-skills.pin.json'), pinSha: sha256Buf(pinBuf), bl, blErrors };
}
const text = (pl, rel) => toLf(pl.files.get(rel).toString('utf8'));

/** Owned manifest of a mode folder (ARCHITECTURE.md 3): files and containers. */
export function manifest(modeId) {
  const files = ['PLAYBOOK.md', 'config.json', 'observations.json', DOC_NAME, ...UNIQUE_SKILLS.map((s) => 'skills/' + s + '/SKILL.md'), 'skills/' + modeId + '/SKILL.md', 'prompts/quick-command.txt'];
  const containers = ['skills', ...UNIQUE_SKILLS.map((s) => 'skills/' + s), 'skills/' + modeId, 'prompts'];
  return { files, containers };
}
/** Ordered creation sequence: containers before the files they hold. */
function orderedEntries(modeId) {
  const out = [{ rel: 'PLAYBOOK.md', file: true }, { rel: 'config.json', file: true }, { rel: 'observations.json', file: true }, { rel: DOC_NAME, file: true }, { rel: 'skills', file: false }];
  for (const s of [...UNIQUE_SKILLS, modeId]) out.push({ rel: 'skills/' + s, file: false }, { rel: 'skills/' + s + '/SKILL.md', file: true });
  out.push({ rel: 'prompts', file: false }, { rel: 'prompts/quick-command.txt', file: true });
  return out;
}
import { planPin } from './gm3-pin.mjs';
/** v3.7.8: the bytes of project-skills.json. Only this file of a mode folder names a project, its paths or its skills. */
export const renderProjectSkills = (rows) => Buffer.from(pretty({ schemaVersion: 1, owner: 'gmmp-v3', roots: rows }), 'utf8');
export function renderFiles(cfg, installId, pl, modeDir, obsBuf, rec, skills = null, pin = null, projects = []) {
  const m = new Map();
  m.set('PLAYBOOK.md', Buffer.from(renderPlaybook(text(pl, 'payload/PLAYBOOK.md'), cfg, skills, pin), 'utf8'));
  m.set('config.json', Buffer.from(renderConfig(cfg, installId, rec), 'utf8'));
  m.set('observations.json', obsBuf);
  m.set(DOC_NAME, renderProjectSkills(projects));
  for (const s of UNIQUE_SKILLS) m.set('skills/' + s + '/SKILL.md', Buffer.from(RENDERED_SKILLS.includes(s) ? renderModeSkill(text(pl, 'skills/' + s + '/SKILL.md'), cfg, modeDir, skills) : text(pl, 'skills/' + s + '/SKILL.md'), 'utf8'));
  m.set('skills/' + cfg.mode.id + '/SKILL.md', Buffer.from(renderEntry(text(pl, 'payload/entry-skill.template.md'), cfg, modeDir), 'utf8'));
  m.set('prompts/quick-command.txt', Buffer.from(renderQuick(text(pl, 'payload/prompts/quick-command.txt'), cfg), 'utf8'));
  return m;
}
const fileState = (b) => ({ state: 'file', sha256: sha256Buf(b), bytes: b.length });
/** v3.7.2: tells the owner when the generated extra-track section was shortened to fit the PLAYBOOK hard limit (render.mjs playbookFit, tracks.mjs
 *  FIT_LEVELS). INFO while every track line still carries its review order and owner model; WARN at the last level, where the owner models are
 *  on the page no longer (they stay in config.json derived.extraTracks). Nothing when the full section fits or the config has no extra track. */
export function shortenedFindings(fit, path) {
  if (!fit.shortened) return [];
  const last = fit.level === fit.levels - 1, n = fit.level + '/' + (fit.levels - 1);
  return [last
    ? { code: 'W5.playbook-shortened', class: 'WARN', message: 'PLAYBOOK.md extra-track section shortened to fit the byte limit (level ' + n + '): the owner models are not on the page, only in config.json derived.extraTracks; ' + SHORTEN_HINT, path }
    : { code: 'I10.playbook-shortened', class: 'INFO', message: 'PLAYBOOK.md extra-track section shortened to fit the byte limit (level ' + n + '): dropped ' + fit.dropped.join(', ') + '; the review order and owner model of every track stay on the page; ' + SHORTEN_HINT, path }];
}
const SHORTEN_HINT = 'fewer personal skills or extra tracks bring the full section back';

/** Mode folder classification (TX-08). */
export function inspectModeFolder(dir, modeId) {
  const key = pathKey(dir), base = { path: dir, lockKey: key };
  const s = pathState(dir);
  if (s.state === 'absent') return { ...base, state: 'absent' };
  if (s.state !== 'dir-present') return { ...base, state: 'foreign', reason: 'not-a-directory' };
  if (fs.existsSync(joinP(dir, 'meta.json'))) return { ...base, state: 'foreign', reason: 'legacy-v2' };
  const cp = joinP(dir, 'config.json');
  if (!fs.existsSync(cp)) return { ...base, state: 'foreign', reason: 'unknown-content' };
  let c;
  try { c = JSON.parse(fs.readFileSync(cp, 'utf8')); } catch { return { ...base, state: 'foreign', reason: 'unparsable-config' }; }
  // D11: an installed v3.0 folder (config.v2 schema, schemaVersion 2) of the same mode id is a valid full-plan update target
  const v30 = c && c.schemaVersion === 2 && check('config.v2', c).length === 0;
  if (!v30 && check('config', c).length) return { ...base, state: 'foreign', reason: 'unparsable-config' };
  if (!c.install || c.install.owner !== 'gmmp-v3') return { ...base, state: 'foreign', reason: 'unknown-content' };
  if (c.mode.id !== modeId) return { ...base, state: 'foreign', reason: 'other-mode-v3' };
  const mf = manifest(modeId), entries = {};
  for (const r of mf.containers) entries[r] = pathState(joinP(dir, r));
  for (const r of mf.files) entries[r] = pathState(joinP(dir, r));
  const unowned = [];
  const walk = (rel) => {
    for (const n of fs.readdirSync(joinP(dir, rel || '.')).sort()) {
      const r = rel ? rel + '/' + n : n;
      if (mf.files.includes(r)) continue;
      if (mf.containers.includes(r) && pathState(joinP(dir, r)).state === 'dir-present') { walk(r); continue; }
      unowned.push(r);
    }
  };
  walk('');
  return { ...base, state: 'v3-same', installId: c.install.installId, entries, unowned: unowned.sort(byUtf8), config: c, v30 };
}
/** Other modes in the Orca home (C10): ids and triggers, hashed. */
export function otherModes(orcaHome, exclude) {
  const ids = [], triggers = [];
  let names = [];
  try { names = fs.readdirSync(orcaHome, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort(); } catch { /* absent home */ }
  for (const n of names) {
    if (exclude.includes(n)) continue;
    ids.push(n);
    try { const c = JSON.parse(fs.readFileSync(joinP(joinP(orcaHome, n), 'config.json'), 'utf8')); if (c && c.mode && Array.isArray(c.mode.triggers)) triggers.push(...c.mode.triggers.map(nfcLower)); } catch { /* legacy or foreign */ }
  }
  const t = [...new Set(triggers)].sort(byUtf8);
  return { sha256: hashCanonical({ ids, triggers: t }), ids, triggers: t };
}
const ACCEPTED = ['source', 'dist'].map((d) => path.resolve(TOOL_ROOT, '..', '..', d));

function scopeFindings(cfg, orcaHome, linkPaths, pin) {
  const F = [], ro = [expandHome(pin.canonicalRoot)], add = (r, p) => { for (const c of r.codes) { const [code] = c.split(':'); F.push({ code, class: 'BLOCK', message: 'candidate write scope: ' + c.slice(code.length + 1), path: p }); } };
  add(checkWrite(orcaHome, 'dir', { readOnly: ro }), orcaHome);
  const seen = new Map();
  for (const h of cfg.homes.allowlist) {
    add(checkWrite(h.skillsDir, 'dir', { readOnly: ro }), h.skillsDir);
    let real;
    try { real = physical(h.skillsDir); } catch { continue; }
    const k = cmpKey(real);
    if (seen.has(k)) F.push({ code: 'E07', class: 'ERROR', message: 'homes ' + seen.get(k) + ' and ' + h.id + ' resolve to one skills dir', path: real });
    seen.set(k, h.id);
    try { if (within(real, joinP(physical(orcaHome), cfg.mode.id))) F.push({ code: 'E07', class: 'ERROR', message: 'skills dir inside the mode folder', path: real }); } catch { /* reported by scope */ }
    for (const a of ACCEPTED) if (within(real, a) && !(isCandidateMode() && within(real, scopeRoot()))) F.push({ code: 'E07.read-only-target', class: 'BLOCK', message: 'skills dir inside the accepted tree', path: real });
  }
  for (const p of linkPaths) add(checkWrite(p, 'link-entry', { readOnly: ro }), p);
  return F;
}

// ---------------- project-skills.json (v3.7.8) ----------------
const block = (code, message, p) => ({ code, class: 'BLOCK', message: message.length > MSG_MAX ? message.slice(0, MSG_MAX - 3) + '...' : message, path: p });
const DOC_HINT = '; nothing was changed. Repair the file or put its backup in place, then plan again / 이 파일을 고치거나 백업으로 되돌린 뒤 다시 계획하세요.';
/** The rows of one document, in one spelling, or a B4.project-skills finding. A damaged document is never read as an empty one. */
function projectRows(buf, p) {
  let doc;
  try { doc = JSON.parse(buf.toString('utf8')); } catch { return { finding: block('B4.project-skills', DOC_NAME + ' is not valid JSON' + DOC_HINT, p) }; }
  // a path a person typed may hold backslashes: they are turned before the check, because the document knows forward slashes only
  if (doc && Array.isArray(doc.roots)) for (const r of doc.roots) for (const k of ['path', 'projectRoot']) if (r && typeof r[k] === 'string') r[k] = fwd(r[k]);
  const e = documentFindings(doc), trim = (s) => s.replace(/(?<=[^/:])\/+$/, '');
  if (e.length) return { finding: block('B4.project-skills', DOC_NAME + ' is not valid (' + e.slice(0, 2).join('; ').slice(0, 160) + ')' + DOC_HINT, p) };
  return { rows: doc.roots.map((r) => ({ scope: 'project', path: trim(r.path), projectRoot: trim(r.projectRoot), enabled: [...r.enabled].sort(byUtf8) })) };
}
/** The document of an installed mode folder: null when there is none, {finding} when it is not this tool's file, else {input, rows | finding}. */
function installedProjects(f) {
  if (!f || f.state !== 'v3-same' || f.entries[DOC_NAME].state === 'absent') return null;
  const p = joinP(f.path, DOC_NAME), foreign = { finding: block('B4.project-skills-foreign', DOC_NAME + ' in the mode folder was not written by GMMP; it stays untouched. Move it out of the mode folder, then plan again / GMMP가 쓴 파일이 아니어서 그대로 두었습니다. 모드 폴더 밖으로 옮긴 뒤 다시 계획하세요.', p) };
  if (f.entries[DOC_NAME].state !== 'file') return foreign;
  const { input, buf } = readInput('project-skills', p);
  let doc;
  try { doc = JSON.parse(buf.toString('utf8')); } catch { return { input, ...projectRows(buf, p) }; }
  return doc && doc.owner === 'gmmp-v3' ? { input, ...projectRows(buf, p) } : foreign;
}
const realOf = (p) => { try { return physical(p); } catch { return fwd(p); } };
const hasSkill = (dir, n) => { try { return fs.statSync(joinP(joinP(dir, n), 'SKILL.md')).isFile(); } catch { return false; } };
/** What the approval page says about the rows. One folder has one scope: a project folder may not be a shared folder too, and a name picked as a
 *  shared skill (it is written into config.json) may not be one that only a project folder has. */
function projectFindings(rows, folders, cfg, sets, canonRoot) {
  const F = [], homes = rows.map((r) => realOf(r.projectRoot)), shared = sets.roots.filter((r) => !r.session && !r.canonical).map((r) => r.real);
  const scope = (i, why) => F.push(block('B4.skill-folder-scope', why + '; give the folder one scope, then plan again / 스킬 폴더는 공용과 프로젝트 전용 중 하나로만 등록할 수 있습니다.', rows[i].path));
  rows.forEach((r, i) => {
    const at = folders[i], project = leafOf(homes[i]) || homes[i];
    if (folders.findIndex((o) => cmpKey(o) === cmpKey(at)) < i) scope(i, 'this skill folder is registered for a project twice');
    if (within(at, canonRoot) || within(canonRoot, at) || shared.some((s) => within(s, at))) scope(i, 'this skill folder is registered for a project and as a shared folder');
    for (const n of sets.missing) if (r.enabled.includes(n) || hasSkill(at, n)) scope(i, 'skill ' + n + ' is picked as a shared skill (externalSkills.custom), but only this project folder has it');
    if (homes.some((h) => cmpKey(h) !== cmpKey(homes[i]) && within(at, h)) && !within(at, homes[i])) F.push({ code: 'W4.project-source-other', class: 'WARN', message: 'the skill folder of project ' + project + ' lies inside another registered project', path: r.path });
    F.push({ code: 'I22.project-skills', class: 'INFO', message: listMsg('project-only skill folder / 프로젝트 전용: ' + project + ' (' + r.projectRoot + '), ' + r.enabled.length + ' on: ', r.enabled.length ? r.enabled : ['-'], '; no shared link'), path: r.path });
    const gone = r.enabled.filter((n) => !hasSkill(at, n));
    if (gone.length) F.push({ code: 'W4.project-skill-missing', class: 'WARN', message: listMsg('not found in this folder now, kept in the list / 찾지 못함: ', gone), path: r.path });
  });
  return F;
}

/** Link planning (TX-07, TX-09, C10): diff the previous installed link set (from the installed config) against the desired one.
 *  Desired links that are absent get a link op. Previous links that are no longer desired (a removed home, a deselected skill, the old
 *  entry after a mode-id change) are retired: the entry link when it still points at this mode's stub, an external link only when this
 *  mode's committed journal created it and no other committed mode depends on it. Every retired path is in base.links, so it is locked.
 *  v3.8.1: a link to a pack skill that is switched off is reclaimed from every folder that links external skills, whoever made it (reclaim pass). No link of
 *  either pass is removed while another mode uses the skill or the records of another mode cannot be read (keptFor). */
function planLinks(cfg, pin, modeDir, prev, orcaHome, liveSkills = [], lockState = 'ok', pins = { ids: [], dirs: [] }, projects = []) {
  const folders = projectFolders(projects), inProject = (p) => inFolders(p, folders);
  const canonRoot = physical(expandHome(pin.canonicalRoot)), pinList = pin.skills.map((s) => s.name);
  const allNames = liveSkills.length ? liveSkills : pinList;
  const validNames = [...new Set([...pinList, ...liveSkills])];
  const selOf = (c) => (c.externalSkills.selected === 'all-pinned' ? allNames : c.externalSkills.selected.filter((n) => validNames.includes(n)));
  // v3.7.2 (skillsets.mjs): the skills outside the pack that are on. System skills are on unless listed in externalSkills.systemOff, personal skills
  // only when picked in externalSkills.custom. Both get the same link as a pack skill; the link target is the folder in the scan root that has it.
  const setsOf = (c) => skillSetsOf(c, { pin, official: validNames, orcaHome, protect: c === cfg ? folders : [], pins: c === cfg ? pins : { ...pins, suppressed: undefined } });
  // v3.7.3: a skill found only in the session's own Claude folder is named for workers and never linked (its real path never reaches a plan)
  const extraOf = (st) => [...st.system, ...st.personal].filter((x) => !x.session).map((x) => ({ name: x.name, target: x.target, kind: 'external', group: x.group }));
  const samePlace = (a, b) => { try { return cmpKey(physical(a)) === cmpKey(physical(b)); } catch { return false; } };
  const sel = selOf(cfg), sets = setsOf(cfg);
  // Only diagnostics use this spelling. Drift reads and approvals still use the real link target.
  const displayRoot = sets.privateRoot ? fwd(pin.canonicalRoot).replace(/\/+$/, '') : canonRoot;
  const links = [], findings = [], linkOps = [], unlinkOps = [], deps = [], desired = new Set();
  for (const r of sets.roots) if (r.session && (r.state === 'unreadable' || r.truncated)) findings.push({ code: 'W4.skill-root', class: 'WARN', message: 'the skills folder of this Claude session ' + (r.truncated ? 'holds too many skills to read all of them' : 'is unreadable') + '; its remaining skills are neither on nor offered' });
  for (const r of sets.roots) if (!r.session && !r.canonical && r.state !== 'ok') findings.push({ code: 'W4.skill-root', class: 'WARN', message: 'extra skill root ignored (' + r.state + ')', path: String(r.path).slice(0, 260) });
  for (const r of sets.roots) if (!r.session && r.truncated) findings.push({ code: 'W4.skill-root', class: 'WARN', message: 'skill root truncated: it holds more than ' + MAX_PER_ROOT + ' skills (or too many other folders); a skill after the cut, by name, is neither on nor offered', path: String(r.path).slice(0, 260) });
  for (const n of sets.missing) findings.push({ code: 'W4.skill-missing', class: 'WARN', message: 'picked personal skill is in no scan root (not linked, not listed)', path: joinP(displayRoot, n) });
  // a skill named like this mode (its entry link has that name in every AI folder) or like a mode skill is never switched on
  for (const x of sets.reserved) findings.push({ code: 'W4.skill-name', class: 'WARN', message: x.group + ' skill has the name of this mode or of one of its mode skills (not linked, not listed); rename the skill folder to use it', path: skillPlace(x) });
  // a picked name that is a system skill follows the system switch; the approval page lists it apart from the personal skills (render.mjs skillChoices)
  for (const x of sets.pickedSystem) findings.push({ code: 'I22.skill-system', class: 'INFO', message: 'picked skill is a system skill: it follows the system switch (externalSkills.systemOff), the personal priority does not apply', path: skillPlace(x) });
  const here = sets.personal.filter((x) => x.session).map((x) => x.name);
  if (here.length) findings.push({ code: 'I22.skill-limited', class: 'INFO', message: listMsg('picked skill(s) found only in the skills folder of this Claude session, named for workers and not linked: ', here, '; other accounts and other AIs may not have them') });
  const onLine = skillLines(skillNames(sets))[0];
  if (onLine) findings.push({ code: 'I22.skill-sets', class: 'INFO', message: onLine.length - 2 > MSG_MAX ? onLine.slice(2, MSG_MAX - 1) + '...' : onLine.slice(2) });
  findings.push(...projectFindings(projects, folders, cfg, sets, canonRoot));
  const stray = [];
  const ours = new Set([cfg.mode.id, ...(prev && prev.config ? [prev.config.mode.id] : [])]);
  // v3.8.1: the records of all modes, read at most once and only when a link may be removed
  let records = null;
  const journals = () => {
    if (!records) { const js = listJournals(orcaHome); records = { unreadable: js.some((x) => x.error), committed: js.filter((x) => x.j && x.j.state === 'committed').map((x) => x.j), others: siblingSkills(orcaHome, ours) }; }
    return records;
  };
  /** Why the link of skill n in the AI folder dir must stay, or null: another mode lists it in an install record, or its settings pick n and link skills into
   *  dir, or one of these cannot be read. */
  const keptFor = (n, key, dir, group) => {
    const { unreadable, committed, others } = journals(), unread = [...others.unread, ...(unreadable ? ['.journals'] : [])];
    if (unread.length) return listMsg(KEPT_UNREAD, unread);
    const system = group === 'system' || SYSTEM_NAMES.includes(n);
    return committed.some((j) => !ours.has(j.modeId) && j.linkDeps.some((d) => d.lockKey === key))
      || others.modes.some((m) => m.homes.has(cmpKey(dir)) && (m.names.has(n) || (m.all && validNames.includes(n)) || (system && !m.systemOff.has(n)))) ? KEPT_USED : null;
  };
  // review r2 #6: "created by us" needs the creating mutation's immutable evidence, not only the lock key: a committed journal of this
  // mode whose link mutation (done) has this path and target and whose createdId equals the link's own current (dev, inode). A link
  // replaced by an equal-target link (new identity) is no longer the one this mode created, so it is kept.
  const createdByUs = (key, p, target) => {
    const id = tryFsId(p, { link: true });
    return !!id && journals().committed.some((j) => ours.has(j.modeId) && j.linkDeps.some((d) => d.lockKey === key && d.relation === 'created') && j.mutations.some((m) => m.op === 'link' && m.status === 'done'
      && m.lockKey === key && cmpKey(m.dest) === cmpKey(p) && m.expected && cmpKey(m.expected.target) === cmpKey(target) && m.createdId && m.createdId.dev === id.dev && m.createdId.ino === id.ino));
  };
  for (const h of cfg.homes.allowlist) {
    let dir;
    try { dir = physical(h.skillsDir); } catch { continue; }
    const want = [];
    if (h.links.includes('entry')) want.push({ name: cfg.mode.id, target: joinP(modeDir, 'skills/' + cfg.mode.id), kind: 'entry' });
    if (h.links.includes('external')) { for (const n of sel) if (!inProject(joinP(canonRoot, n))) want.push({ name: n, target: joinP(canonRoot, n), kind: 'external' }); want.push(...extraOf(sets)); }
    for (const w of want) {
      const p = joinP(dir, w.name), prior = pathState(p), key = pathKey(p);
      desired.add(cmpKey(p));
      let own = 'none';
      if (prior.state === 'link') own = cmpKey(prior.target) === cmpKey(w.target) ? (w.kind === 'entry' ? 'this-mode' : 'shared-canonical') : 'foreign';
      else if (prior.state !== 'absent') own = 'foreign';
      // v3.7.8: a link into a project-only folder cannot serve a shared skill of the same name: it is retired below when this mode made it
      if (own === 'foreign' && w.kind === 'external' && prior.state === 'link' && inProject(p)) { desired.delete(cmpKey(p)); stray.push(p); continue; }
      // v3.7.2: a system or personal skill that this path already reaches (the folder itself when the home is a scan root, or another link that
      // resolves to it) needs nothing. A system skill path held by anything else is left as it is without a finding (owner decision 2): Orca or
      // the agent keeps its own copy there. A personal skill keeps the W4.foreign warning.
      if (w.group && own === 'foreign' && (samePlace(p, w.target) || w.group === 'system')) continue;
      links.push({ path: p, lockKey: key, prior, ownership: own, homeId: h.id });
      if (own === 'none') linkOps.push({ op: 'link', dest: p, lockKey: key, prior: { state: 'absent' }, expected: { state: 'link', linkKind: LINK_KIND, target: w.target } });
      if (own === 'foreign') findings.push(w.kind === 'entry' ? { code: 'B4.entry-foreign', class: 'BLOCK', message: 'the entry link path is held by a foreign item', path: p } : { code: 'W4.foreign', class: 'WARN', message: 'foreign item at an external skill path (left untouched)', path: p });
      if (w.kind === 'external' && own !== 'foreign') deps.push({ lockKey: key, path: p, target: w.target, relation: own === 'none' ? 'created' : 'shared-canonical' });
    }
  }
  // v3.8.1 (backlog C1/C2), the reclaim pass: links to pack skills that are switched off, also those a skill installer made before or beside GMMP. It runs before
  // the retirement of the previous links, which would keep every link this mode did not make itself; each path is decided once. Only the link is removed.
  const es = cfg.externalSkills, picked = Array.isArray(es.selected) ? es.selected : [], unproven = [], kinds = new Map();
  const keep = new Set(['router', ...ours, ...UNIQUE_SKILLS, ...SYSTEM_NAMES, ...sel, ...picked, ...(es.custom || [])]), listed = new Set(lockState === 'ok' ? liveSkills : []);
  const off = [...new Set([...pinList, ...listed])].filter((n) => SKILL_NAME.test(n) && !keep.has(n)).sort(byUtf8);
  for (const h of off.length ? cfg.homes.allowlist : []) {
    if (!h.links.includes('external')) continue;
    let dir;
    try { dir = physical(h.skillsDir); } catch { continue; } // reported by scope
    if (cmpKey(dir) === cmpKey(canonRoot)) continue; // predicate 0: never inside the canonical root
    for (const n of off) {
      const p = joinP(dir, n), source = joinP(canonRoot, n);
      if (desired.has(cmpKey(p)) || links.some((l) => cmpKey(l.path) === cmpKey(p))) continue;
      const prior = pathState(p);
      if (prior.state !== 'link') continue; // predicate 1: a folder, a file or nothing
      const arrives = cmpKey(realOf(p)) === cmpKey(source); // through the link itself, so a relative target counts from the folder of the link
      if (!arrives && cmpKey(prior.target) !== cmpKey(source)) continue; // predicate 2: it leads somewhere else
      const key = pathKey(p), why = keptFor(n, key, dir);
      if (why) { // predicate 3
        links.push({ path: p, lockKey: key, prior, ownership: 'shared-canonical', homeId: h.id });
        findings.push({ code: 'I21.shared-link-kept', class: 'INFO', message: why, path: p });
        continue;
      }
      // still predicate 2: the link ends in a real folder of the canonical root that holds a skill, a readable skills lock names the pack as its source, and
      // rollback can make this very link again
      const expectedId = arrives && hasSkill(canonRoot, n) && (lockState !== 'ok' || listed.has(n)) && remakeable(dir, n, prior, kinds) ? tryFsId(p, { link: true }) : null;
      if (!expectedId) { unproven.push({ path: p, lockKey: key, prior, ownership: 'shared-canonical', homeId: h.id }); continue; } // predicate 4: install removes only the very link that was seen here
      links.push({ path: p, lockKey: key, prior, ownership: 'this-mode', homeId: h.id });
      unlinkOps.push({ op: 'unlink', dest: p, lockKey: key, prior, expected: { state: 'absent' }, expectedId }); // predicate 5
      if (!createdByUs(key, p, prior.target)) findings.push({ code: 'I22.external-reclaim', class: 'INFO', message: RECLAIMED, path: p });
    }
  }
  if (prev && prev.config) {
    const pc = prev.config, pid = pc.mode.id, { committed } = journals();
    // v3.7.2: links of the previous system and personal skills; a picked skill whose folder is gone had its link at the canonical root
    const ps = setsOf(pc), hadExtra = [...extraOf(ps), ...ps.missing.map((n) => ({ name: n, target: joinP(canonRoot, n), kind: 'external', group: 'personal' }))];
    // v3.7.2: every external link a committed journal of this mode created is a retirement candidate as well. The scan above only sees what is
    // on disk now, so the link of a skill whose folder has disappeared since (a system skill is on without being named in the config) would
    // otherwise stay behind for good. Such a candidate is retired only on the same evidence as any other link: still the link that journal made.
    const made = committed.filter((j) => ours.has(j.modeId)).flatMap((j) => j.linkDeps.filter((d) => d.relation === 'created').map((d) => ({ name: leafOf(d.path), target: d.target, kind: 'external', journal: true, at: cmpKey(parentOf(d.path)) })));
    // review V1: such a journal-only candidate is "no longer on" only as far as the skills lock can be read. Without it (missing, or not JSON for
    // this one plan) an upstream-added pack skill and a system skill known only by its lock source look like unpicked personal skills, so their
    // links would be retired now and made again by the next plan. While the lock is unreadable a candidate is therefore kept when its skill
    // folder is still there and its AI folder still links external skills; one W4.skill-lock finding names what was kept.
    const isSkill = (t) => { try { return fs.statSync(joinP(t, 'SKILL.md')).isFile(); } catch { return false; } };
    const linkedNow = new Set(cfg.homes.allowlist.filter((h) => h.links.includes('external')).flatMap((h) => { try { return [cmpKey(physical(h.skillsDir))]; } catch { return []; } }));
    const lockKept = [];
    // v3.7.3: a skill row of a recorded Claude account is dropped on conversion. Its links are left exactly as they are, unless a current row manages the same folder
    const rowsNow = new Set(cfg.homes.allowlist.flatMap((h) => { try { return [cmpKey(physical(h.skillsDir))]; } catch { return []; } }));
    for (const h of pc.homes.allowlist) {
      let dir;
      try { dir = physical(h.skillsDir); } catch { continue; }
      if (isPinnedClaudeRow(h) && !rowsNow.has(cmpKey(dir))) continue;
      const had = [];
      if (h.links.includes('entry')) had.push({ name: pid, target: joinP(prev.dir, 'skills/' + pid), kind: 'entry' });
      if (h.links.includes('external')) { for (const n of selOf(pc)) had.push({ name: n, target: joinP(canonRoot, n), kind: 'external' }); had.push(...hadExtra, ...made.filter((m) => m.at === cmpKey(dir))); }
      for (const w of had) {
        const p = joinP(dir, w.name);
        if (desired.has(cmpKey(p)) || links.some((l) => cmpKey(l.path) === cmpKey(p))) continue;
        // a system or personal skill link is compared by where it leads: the scan reports the physical folder, a link may spell the same place differently
        const prior = pathState(p), key = pathKey(p), isOurs = prior.state === 'link' && (cmpKey(prior.target) === cmpKey(w.target) || (!!w.group && samePlace(prior.target, w.target)));
        if (w.journal && !(isOurs && createdByUs(key, p, prior.target))) continue; // gone, replaced or re-made by someone else: not this mode's link any more
        if (w.journal && lockState !== 'ok' && linkedNow.has(cmpKey(dir)) && isSkill(w.target) && !inProject(w.target)) { lockKept.push(w.name); continue; }
        let own = prior.state === 'absent' ? 'none' : isOurs ? 'this-mode' : 'foreign';
        if (isOurs && w.kind === 'external') {
          const why = keptFor(w.name, key, dir, w.group);
          if (why) { own = 'shared-canonical'; findings.push({ code: 'I21.shared-link-kept', class: 'INFO', message: why, path: p }); }
          else if (!createdByUs(key, p, prior.target)) own = 'shared-canonical';
        }
        // review r3 #6: the approved retirement carries the link's immutable identity (for an external link this equals the creating
        // mutation's createdId, checked above); install compares it with the on-disk entry right before removal
        const expectedId = own === 'this-mode' ? tryFsId(p, { link: true }) : null;
        if (own === 'this-mode' && !expectedId) own = 'foreign';
        links.push({ path: p, lockKey: key, prior, ownership: own, homeId: h.id });
        if (own === 'this-mode') unlinkOps.push({ op: 'unlink', dest: p, lockKey: key, prior, expected: { state: 'absent' }, expectedId });
      }
    }
    if (lockKept.length) {
      findings.push({ code: 'W4.skill-lock', class: 'WARN', message: skillLockMessage(lockState, lockKept.length, [...new Set(lockKept)].sort(byUtf8)), path: fwd(expandHome(pin.lockFile || '')).slice(0, 260) });
    }
  }
  // v3.7.8: what this plan leaves in a folder that every project reads and that leads into a project-only folder. Named, never removed
  const gone = new Set(unlinkOps.map((o) => cmpKey(o.dest))), looked = new Set();
  // v3.8.1: a link without that proof stays, unless the retirement above removed it because an install record shows that this mode made it
  for (const u of unproven) {
    if (gone.has(cmpKey(u.path))) continue;
    if (!links.some((l) => cmpKey(l.path) === cmpKey(u.path))) links.push(u);
    findings.push({ code: 'I21.reclaim-unsupported-link', class: 'INFO', message: UNPROVEN, path: u.path });
  }
  for (const p of stray) if (gone.has(cmpKey(p))) findings.push({ code: 'W4.project-relink', class: 'WARN', message: 'this link led into a project-only folder and is removed; plan once more to link the shared skill of the same name', path: p });
  for (const [dir, shown] of folders.length ? [...cfg.homes.allowlist.map((h) => [realOf(h.skillsDir), realOf(h.skillsDir)]), [canonRoot, displayRoot], ...sets.roots.filter((r) => r.session).map((r) => [r.real, null])] : []) {
    let ents = [];
    if (!looked.has(cmpKey(dir))) try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* reported by scope */ }
    looked.add(cmpKey(dir));
    for (const e of ents) if (e.isSymbolicLink() && !gone.has(cmpKey(joinP(dir, e.name))) && inProject(joinP(dir, e.name))) findings.push({ code: 'W4.project-global-copy', class: 'WARN', message: 'a shared link leads into a project-only skill folder, so every project can see that skill; this plan does not remove it / 공용 바로가기가 남아 있어 다른 프로젝트에서도 보입니다.', path: shown ? joinP(shown, e.name) : SESSION_ROOT });
  }
  return { links, findings, linkOps, unlinkOps, deps, selected: sel, canonRoot, displayRoot, skills: skillNames(sets) };
}

const RECLAIMED = 'link to a switched-off pack skill that this mode did not make: this install removes the link only; the skill itself stays in the shared folder, and rollback makes the link again / 이 모드가 만들지 않은 꺼 둔 외부 스킬의 바로가기를 지웁니다. 스킬 원본은 공용 폴더에 그대로 있고, 되돌리면 바로가기도 다시 생깁니다.';
const KEPT_USED = 'link kept: another mode uses this skill / 다른 모드가 쓰는 스킬이라 바로가기를 남깁니다.';
const KEPT_UNREAD = 'link kept: records of other modes cannot be read, so it cannot be told whether they use this skill / 다른 모드의 기록을 읽을 수 없어 바로가기를 남깁니다: ';
const UNPROVEN = 'link to a switched-off pack skill kept: the skills lock, the folder of the skill or the kind of the link does not prove that it can be removed and made again / 스킬 설치 기록, 스킬 원본 또는 바로가기 종류를 확인하지 못해 바로가기를 남깁니다.';
/** v3.8.1: what the other modes of this Orca home pick in their config.json, and the AI folders they link skills into: {modes: [{all, names, systemOff, homes}],
 *  unread}. A folder without that file is not a mode of this tool. unread names every config that is a link, sits behind a linked folder, or cannot be read and
 *  understood; then no link is removed. */
function siblingSkills(orcaHome, ours) {
  const out = { modes: [], unread: [] }, mine = new Set([...ours].map(cmpKey)), isList = (a) => Array.isArray(a) && a.every((n) => typeof n === 'string');
  let ents = [];
  try { ents = fs.readdirSync(orcaHome); } catch (e) { if (e.code !== 'ENOENT') out.unread.push('.'); }
  for (const n of ents.sort(byUtf8)) {
    if (n.startsWith('.') || mine.has(cmpKey(n))) continue;
    const dir = joinP(orcaHome, n);
    try {
      if (!fs.statSync(dir).isDirectory() || !fs.readdirSync(dir).some((x) => x.toLowerCase() === 'config.json')) continue;
      const at = joinP(dir, 'config.json'), c = !fs.lstatSync(dir).isSymbolicLink() && fs.lstatSync(at).isFile() ? JSON.parse(fs.readFileSync(at, 'utf8')) : null, es = c.externalSkills;
      if (!es || (es.selected !== 'all-pinned' && !isList(es.selected)) || ![es.custom, es.systemOff].every((a) => a === undefined || isList(a))) throw new Error('not a readable mode config');
      out.modes.push({ all: es.selected === 'all-pinned', names: new Set([...(es.selected === 'all-pinned' ? [] : es.selected), ...(es.custom || [])]), systemOff: new Set(es.systemOff || []),
        homes: new Set(c.homes.allowlist.filter((h) => h.links.includes('external')).map((h) => cmpKey(physical(expandHome(h.skillsDir))))) });
    } catch { out.unread.push(n); }
  }
  return out;
}
/** v3.8.1: can rollback make this very link again? txn.mjs makes a junction on Windows and a symbolic link elsewhere. Node.js cannot tell a junction from a symbolic
 *  link, so Windows is asked once for each folder (pin.mjs junctionNames), and only when a link is about to be removed. No clear answer means no. */
function remakeable(dir, n, prior, kinds) {
  if (LINK_KIND !== 'junction') return true;
  if (!kinds.has(dir)) kinds.set(dir, junctionNames(dir));
  return isAbs(prior.target) && kinds.get(dir).has(n);
}
/** v3.7.3: install reads router through every skills folder (txn.mjs verify). For the default Claude folder that is proved here, before approval: the file is
 *  read where it will be once this plan is applied, through the target of a link the plan makes, never through a link it retires. */
function routerGuard(cfg, lp) {
  const out = [], opAt = (ops, p) => ops.find((o) => cmpKey(o.dest) === cmpKey(p));
  for (const h of cfg.homes.allowlist) {
    if (h.kind !== 'global-claude') continue;
    let p;
    try { p = joinP(physical(h.skillsDir), 'router'); } catch { continue; } // reported by scope
    const made = opAt(lp.linkOps, p);
    let ok = !opAt(lp.unlinkOps, p);
    if (ok) try { fs.readFileSync(joinP(made ? made.expected.target : p, 'SKILL.md')); } catch { ok = false; }
    if (!ok) out.push({ code: 'B3.router', class: 'BLOCK', message: made ? 'claude: the router skill that this plan would link cannot be read; install or repair the skill pack, then plan again / 연결할 router 스킬을 읽을 수 없습니다. 스킬 팩을 설치하거나 고친 뒤 다시 계획하세요.'
      : 'claude: router will not be readable in the default Claude skills folder after this plan; turn on external skills for this folder, or remove the folder from the mode / 설치 뒤 Claude 기본 스킬 폴더에서 router를 읽을 수 없습니다. 이 폴더의 외부 게임 스킬 연결을 켜거나, 모드에서 이 폴더를 빼세요.', path: h.skillsDir });
  }
  return out;
}
/** N1 (v3.7.2): the W4.skill-lock message. listMsg keeps it within MSG_MAX however long the names are, and the tail always stays. */
export function skillLockMessage(lockState, count, names) {
  return listMsg('skills lock ' + lockState + ': ' + count + ' link(s) this mode made are left as they are: ', names, '; without the lock it cannot be told whether these skills are still on; plan again once the lock is readable');
}
/** v3.7.2 (card-v372-02 DESIGN 2.3): ownership of skills/worker-routing/SKILL.md and skills/mode-settings/SKILL.md is content-based. An absent file is
 *  free; a regular file is a pack file only when bytes.mjs hasPackMarker finds PACK_MARKER right after its front matter; any other file blocks
 *  before any write. No journal, version or folder identity is read, so upgrades with an old config, rename rollback, copies and syncs behave alike.
 *  A directory or link at the file path stays E13.owned-path (folderOps) on the target folder and is also B4.mode-skill-link (fix round 1, both
 *  folders). Other files in the folder are never read. */
function packFileFindings(f) {
  if (!f || f.state !== 'v3-same') return [];
  const out = [];
  for (const n of RENDERED_SKILLS) {
    const rel = 'skills/' + n + '/SKILL.md', st = f.entries[rel], p = joinP(f.path, rel);
    // fix round 1 (impl review card02-01): every ancestor inside the mode folder and the leaf are checked before the marker is read and before any
    // operation is scheduled. A link (junction or symlink) at skills, at skills/<n> or at SKILL.md, or a folder or special item at SKILL.md, blocks
    // the plan (zero operations) for the target folder and for the old folder of a rename, so nothing is backed up, moved or removed through a link.
    const shape = linkShape(f, n);
    if (shape) { out.push({ code: 'B4.mode-skill-link', class: 'BLOCK', message: shape.what + ' in the mode folder: ' + (shape.link ? LINK_HINT : LEAF_HINT), path: shape.path }); continue; }
    if (!st || st.state !== 'file') continue;
    let ok = false;
    try { ok = hasPackMarker(fs.readFileSync(p)); } catch { ok = false; }
    if (!ok) out.push({ code: 'B4.mode-skill-foreign', class: 'BLOCK', message: rel + ' in the mode folder is not a GMMP pack file (no pack marker after its front matter); move it intact to a folder outside the mode folder, then plan again / 이 파일은 GMMP가 쓴 파일이 아닙니다. 내용을 바꾸지 말고 모드 폴더 밖으로 옮긴 뒤 다시 계획하세요.', path: p });
  }
  return out;
}
const LINK_HINT = 'This plan stopped before changing the linked path; keep the shared folder as it is, take the link out of the mode folder (or put an ordinary folder there), then plan again / 이 계획은 링크로 이어진 경로를 바꾸기 전에 멈췄습니다. 공유 폴더는 그대로 두고 모드 폴더 안의 링크를 빼거나 일반 폴더로 바꾼 뒤 다시 계획하세요.';
const LEAF_HINT = 'it is not a file. This plan stopped before changing it; move it intact to a folder outside the mode folder, then plan again / 파일 자리에 다른 항목이 있어 이 계획은 그것을 바꾸기 전에 멈췄습니다. 내용을 바꾸지 말고 모드 폴더 밖으로 옮긴 뒤 다시 계획하세요.';
/** fix round 1: the first link on the way to skills/<n>/SKILL.md inside the mode folder (skills, skills/<n>), else a link, folder or special item at the
 *  leaf, as {what, path}; null when the path is ordinary (absent parts included). entries come from inspectModeFolder (lstat, links never followed). */
export function linkShape(f, n) {
  const rel = 'skills/' + n + '/SKILL.md';
  for (const r of ['skills', 'skills/' + n]) {
    const s = f.entries[r] || pathState(joinP(f.path, r));
    if (s.state === 'link') return { what: 'link at ' + r, path: joinP(f.path, r), link: true };
    if (s.state !== 'dir-present') return null; // absent (or a file, which holds nothing below it): no path through a link
  }
  const s = f.entries[rel] || pathState(joinP(f.path, rel));
  if (s.state === 'link') return { what: 'link at ' + rel, path: joinP(f.path, rel), link: true };
  if (s.state === 'dir-present' || s.state === 'other') return { what: (s.state === 'dir-present' ? 'folder' : 'special item') + ' at ' + rel, path: joinP(f.path, rel), link: false };
  return null;
}
/** Operations for the mode folder: first install, per-file update, or (rename) a new folder plus retirement of the old one. */
function folderOps(modeId, modeDir, folder, rendered, key) {
  const ops = [], findings = [];
  const fresh = folder.state === 'absent';
  for (const e of [{ rel: '', file: false }, ...orderedEntries(modeId)]) {
    const dest = e.rel ? joinP(modeDir, e.rel) : modeDir, cur = fresh ? { state: 'absent' } : e.rel ? folder.entries[e.rel] || pathState(dest) : { state: 'dir-present' };
    if (!e.file) { if (cur.state === 'absent') ops.push({ op: 'ensure-dir', dest, lockKey: key, prior: { state: 'absent' }, expected: { state: 'dir-present' } }); else if (cur.state !== 'dir-present') findings.push({ code: 'E13.owned-path', class: 'ERROR', message: 'owned container is not a directory: ' + cur.state, path: dest }); continue; }
    const exp = fileState(rendered.get(e.rel));
    if (eq(cur, exp)) continue;
    if (cur.state === 'file') ops.push({ op: 'backup-move', dest, lockKey: key, prior: cur, expected: { state: 'absent' }, backupRel: modeId + '/' + e.rel });
    else if (cur.state !== 'absent') { findings.push({ code: 'E13.owned-path', class: 'ERROR', message: 'owned file path holds ' + cur.state, path: dest }); continue; }
    ops.push({ op: 'publish', dest, lockKey: key, prior: { state: 'absent' }, expected: exp, stagingRel: modeId + '/' + e.rel });
  }
  return { ops, findings };
}
function retireOps(oldId, oldDir, folder) {
  const ops = [], findings = [], key = folder.lockKey, mf = manifest(oldId);
  for (const r of mf.files) if (folder.entries[r] && folder.entries[r].state === 'file') ops.push({ op: 'backup-move', dest: joinP(oldDir, r), lockKey: key, prior: folder.entries[r], expected: { state: 'absent' }, backupRel: oldId + '/' + r });
  const conts = [...mf.containers].sort((a, b) => b.split('/').length - a.split('/').length || (a < b ? -1 : 1));
  const holds = (r) => folder.unowned.some((u) => r === '' || u.startsWith(r + '/'));
  for (const r of [...conts, '']) {
    const dest = r ? joinP(oldDir, r) : oldDir;
    if (r && (!folder.entries[r] || folder.entries[r].state !== 'dir-present')) continue;
    if (holds(r)) { findings.push({ code: 'I20', class: 'INFO', message: 'container kept: it holds unowned content', path: dest }); continue; }
    ops.push({ op: 'remove-empty-dir', dest, lockKey: key, prior: { state: 'dir-present' }, expected: { state: 'absent' } });
  }
  return { ops, findings };
}

const isStagePath = p => /\/gmmp-wizard-[a-zA-Z0-9]{6}\/p[1-9]\d*\/config\.json$/.test(fwd(p));
const readInput = (role, p) => { const real = physical(p), buf = fs.readFileSync(real); return { input: { role, path: real, sha256: sha256Buf(buf) }, buf }; };
const schemaFindings = (name, doc, code) => { const e = schemaErrors(name, doc); return e.length ? [{ code, class: 'ERROR', message: (name + ' schema: ' + e.length + ' error(s): ' + e.slice(0, 3).join('; ')).slice(0, 400) }] : []; };

/** v3.7.3: the skills folders of every version of the config a plan was made from: {known, roots}. details --out protects them; they are returned beside
 *  the preimage and never sealed. known is false when one version has no list or a row without an absolute folder: then nothing can be protected. */
function exportRoots(docs) {
  const roots = new Set();
  for (const d of docs) {
    const rows = d && typeof d === 'object' && d.homes && typeof d.homes === 'object' ? d.homes.allowlist : null;
    if (!Array.isArray(rows)) return { known: false, roots: [] };
    for (const h of rows) { const s = h && typeof h === 'object' ? expandHome(h.skillsDir) : null; if (!isAbs(s)) return { known: false, roots: [] }; roots.add(s); }
  }
  return { known: true, roots: [...roots] };
}
/** Build the preimage. args: {kind:'plan', configPath, obsPath, orcaHome, payloadDir, projectSkillsPath?} (v3.7.8; without it the installed project-skills.json goes on) or {kind:'edit', orcaHome, modeId, editPath, obsPath, payloadDir}.
 *  Returns {preimage, rendered, linkDeps, pl, scope, suggestedEdits?} (scope: exportRoots) or {usage, code?} (USAGE 64) or {stale} (STALE 5, E30.stale-base: the round-2 edit
 *  file names a baseSha256 that the installed config.json no longer hashes to) or {packError} (ERROR 70, E15.baseline). */
export function buildFromInputs(args) { return withPlanPaths(() => calculatePlan(args)); }
function calculatePlan(args) {
  const orcaHome = physical(args.orcaHome), pl = loadPayload(args.payloadDir || DEFAULT_PAYLOAD), F = [];
  if (pl.blErrors.length) return { packError: { code: 'E15.baseline', class: 'ERROR', message: ('payload recommendation-baseline.json invalid: ' + [...new Set(pl.blErrors)].slice(0, 4).join('; ')).slice(0, 400) } };
  const inputs = [], ins = {};
  let cfg, stage, lists = [], edits = [], previousModeId = null, editRoots = [], editList = null;
  const unparsable = {};
  if (args.kind === 'edit') {
    const cur = readInput('current-config', joinP(joinP(orcaHome, args.modeId), 'config.json'));
    const ed = readInput('edit', args.editPath);
    ins.config = { ...cur.input, role: 'config' }; ins.cur = cur.input; ins.edit = ed.input;
    let doc;
    try { doc = JSON.parse(ed.buf.toString('utf8')); } catch { return { usage: 'edit file is not JSON' }; }
    const list = Array.isArray(doc) ? doc : doc && doc.edits;
    if (!Array.isArray(list) || !list.length) return { usage: 'edit file needs a non-empty edits array' };
    if (!Array.isArray(doc) && doc.baseSha256 !== undefined) {
      if (typeof doc.baseSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(doc.baseSha256)) return { usage: 'edit file baseSha256 must be 64 lowercase hex' };
      // 3.6 round 2: one atomic multi-patch against the unchanged base; a changed base plans nothing
      if (doc.baseSha256 !== cur.input.sha256) return { stale: 'the installed config.json no longer hashes to the edit file baseSha256 (round-1 base changed); re-plan from the current base' };
    }
    let base;
    try { base = JSON.parse(cur.buf.toString('utf8')); } catch { return { usage: 'installed config.json is not JSON' }; }
    if (base && base.schemaVersion === 2) return { usage: 'installed mode is v3.0; run a full plan for the same mode-id', code: 'E00.config-version' };
    const r = applyEdits(base, list);
    if (r.usage) return { usage: r.usage };
    lists = [base, ...list.filter((e) => e.pointer === '/homes/allowlist' && !e.remove).map((e) => ({ homes: { allowlist: e.value } }))];
    // v3.7.3: the history is shown and sealed; ids and folders of recorded Claude accounts are masked in it, transient ones included
    cfg = { ...r.config, install: null }; delete cfg.derived; edits = redactEdits(base, r.edits); editRoots = list.map((e) => e.pointer); editList = list;
    if (cfg.mode && cfg.mode.id !== args.modeId) previousModeId = args.modeId;
  } else {
    const c = readInput('config', args.configPath);
    ins.config = c.input;
    // Gate 3 r2 #3 (CONTRACTS 8.1 E00.config-schema "schema failure or unparsable input"): a readable but unparsable config is an early E00
    // BLOCK plan (exit 2), not USAGE; a missing or unreadable path still throws above and stays USAGE 64
    try { cfg = parseInput(c.buf.toString('utf8'), 'config'); } catch (e) { unparsable.config = e.message; }
    if (args.stageSha256 !== undefined) {
      if (isStagePath(c.input.path) && args.stageSha256 === c.input.sha256) stage = decodeConversion(cfg, c.buf, pretty);
      if (!stage) return { stale: 'invalid wizard conversion document' };
      cfg = stage.config;
    }
  }
  const ob = readInput('observations', args.obsPath);
  let obs;
  try { obs = parseInput(ob.buf.toString('utf8'), 'observations'); } catch (e) { unparsable.observations = e.message; }
  inputs.push(ins.config, ob.input, { role: 'pin', path: pl.pinPath, sha256: pl.pinSha }, { role: 'payload', path: pl.dir, sha256: pl.treeSha });
  if (ins.edit) inputs.push(ins.edit, ins.cur);
  const given = args.projectSkillsPath === undefined ? null : readInput('project-skills', args.projectSkillsPath);
  if (given) inputs.push(given.input);
  const isObj = cfg && typeof cfg === 'object' && !Array.isArray(cfg), typed = cfg;
  const unparsed = (code, m) => ({ code, class: 'ERROR', message: m.length > MSG_MAX ? m.slice(0, MSG_MAX - 3) + '...' : m });
  // 1.9 / D8: a v3.0 config (schemaVersion 2, or any version other than 3) is rejected before the schema check
  if (unparsable.config) F.push(unparsed('E00.config-schema', unparsable.config));
  else if (isObj && 'schemaVersion' in cfg && cfg.schemaVersion !== 3) F.push({ code: 'E00.config-version', class: 'ERROR', message: CONFIG_VERSION_MSG });
  else F.push(...schemaFindings('config', cfg, 'E00.config-schema'));
  // v3.7.3: a valid config loses its Claude pin before anything is evaluated or sealed; of an invalid one nothing is sealed, because any part of it can
  // hold anything. A value at a pin pointer must be valid by itself, also when a later edit overwrites it: the history and round 2 would keep it
  const cfgOk = isObj && !F.some((f) => f.class === 'ERROR');
  if (cfgOk && editList) { const at = badPinEdit(editList, typed); if (at >= 0) return { usage: 'edit ' + (at + 1) + ': the value for ' + editList[at].pointer + ' is not valid by itself' }; }
  const norm = cfgOk ? normalizeConfig(cfg) : { config: cfg, converted: false }, scope = exportRoots([typed, ...lists, norm.config]);
  cfg = norm.config;
  if (unparsable.observations) F.push(unparsed('E00.observations-schema', unparsable.observations));
  else F.push(...schemaFindings('observations', obs, 'E00.observations-schema'));
  // 1.7: an input derived block is ignored and recomputed (I07 for a --config input; silently for the installed base of a partial edit)
  if (isObj && args.kind !== 'edit' && 'derived' in cfg) F.push({ code: 'I07.derived-ignored', class: 'INFO', message: 'input config derived block ignored; backup cells are recomputed and sealed' });
  const decisions = cfgOk ? clone(cfg) : {};
  delete decisions.install; delete decisions.derived;
  if (F.some((f) => f.class === 'ERROR')) return { preimage: blockedPreimage({ args, orcaHome, inputs, decisions, F, cfg, cfgOk }), pl, scope };
  cfg = { ...decisions, install: null };
  // v3.7.3: evidence of a folder the config does not list is neither evaluated nor published
  const cur = currentRows(cfg, obs), obsBuf = cur.dropped ? Buffer.from(pretty(cur.obs), 'utf8') : ob.buf;
  obs = cur.obs;
  // early config errors (E01, E02, E14): cells cannot be resolved; the early-BLOCK preimage seals recommendation null
  const early = evaluate31(cfg, obs, pl.bl);
  if (early.early) return { preimage: blockedPreimage({ args, orcaHome, inputs, decisions, F: [...F, ...early.findings], cfg, cfgOk }), pl, scope };
  const modeId = cfg.mode.id, modeDir = joinP(orcaHome, modeId);
  const folder = inspectModeFolder(modeDir, modeId);
  let oldFolder = null;
  if (previousModeId) oldFolder = inspectModeFolder(joinP(orcaHome, previousModeId), previousModeId);
  if (args.kind === 'edit' && !previousModeId && folder.state !== 'v3-same') return { usage: 'partial-edit needs an installed v3 mode ' + args.modeId };
  if (oldFolder && oldFolder.state !== 'v3-same') return { usage: 'partial-edit needs an installed v3 mode ' + args.modeId };
  if (args.kind === 'edit' && ((oldFolder || folder).v30)) return { usage: 'installed mode is v3.0; run a full plan for the same mode-id', code: 'E00.config-version' };
  const kind = args.kind === 'edit' ? 'partial-edit' : folder.state === 'v3-same' ? 'update' : 'install';
  const others = otherModes(orcaHome, [modeId, previousModeId].filter(Boolean));
  const prevFolder = oldFolder || (folder.state === 'v3-same' ? folder : null);
  // v3.7.8: the given document, else the installed one, else no rows; an installed document that is damaged or not ours blocks in any case
  const held = [folder, oldFolder].map(installedProjects).filter(Boolean), doc = given ? projectRows(given.buf, given.input.path) : held.find((x) => x.input) || { rows: [] };
  if (!given && doc.input) inputs.push(doc.input);
  const docFindings = [doc, ...held].flatMap((x) => (x.finding ? [x.finding] : [])), projectSkills = docFindings.length ? null : doc.rows;
  const liveCat = readLiveSkillCatalog(pl.pin);
  const pins = mergePins(scanPins(typed), scanPins(prevFolder?.config));
  if (stage) { pins.partial = true; pins.suppressed = stage.suppressed; }
  const lp = planLinks(cfg, pl.pin, modeDir, prevFolder ? { config: prevFolder.config, dir: prevFolder.path } : null, orcaHome, liveCat.liveSkillNames, liveCat.lockState, pins, projectSkills || []);
  const extra = [...docFindings, ...lp.findings, ...routerGuard(cfg, lp), ...(stage || norm.converted || (prevFolder && hasClaudePin(prevFolder.config)) ? [convertedFinding(cfg)] : []), ...scopeFindings(cfg, orcaHome, lp.links.map((l) => l.path), pl.pin)];
  if (folder.state === 'foreign') extra.push({ code: 'B4.' + folder.reason, class: 'BLOCK', message: 'mode folder is foreign (' + folder.reason + ')', path: modeDir });
  if (previousModeId && folder.state !== 'absent') extra.push({ code: 'B4.mode-id-collision', class: 'BLOCK', message: 'new mode id folder already exists', path: modeDir });
  if (others.ids.includes(modeId)) extra.push({ code: 'B4.mode-id-collision', class: 'BLOCK', message: 'mode id ' + modeId + ' is used by another mode' });
  for (const t of cfg.mode.triggers) if (others.triggers.includes(nfcLower(t))) extra.push({ code: 'B4.trigger-collision', class: 'BLOCK', message: 'trigger ' + t + ' is used by another mode' });
  for (const l of lp.links) if (leafOf(l.path) === modeId && l.ownership === 'foreign' && !lp.findings.some((f) => f.path === l.path)) extra.push({ code: 'B4.entry-foreign', class: 'BLOCK', message: 'entry link path is foreign', path: l.path });
  // v3.7.2: the two templated mode skills are new in 3.7.2; a file at their path without PACK_MARKER is someone else's (BLOCK, zero operations)
  extra.push(...packFileFindings(folder), ...packFileFindings(oldFolder));
  // RO-09 drift of the canonical trees (aggregate digests: skill named, files not identified)
  const dr = pinDrift(pl.pin, lp.canonRoot, lp.selected);
  for (const n of dr.drift) extra.push({ code: 'W4.drift', class: 'WARN', message: 'canonical skill tree differs from the pin; files not identified (no per-file baseline)', path: joinP(lp.displayRoot, n) });
  for (const n of dr.inconclusive) extra.push({ code: 'W4.drift-inconclusive', class: 'WARN', message: 'canonical skill tree unreadable: drift inconclusive, never verified', path: joinP(lp.displayRoot, n) });
  // review r2 #5: B3.router is suppressed only for a home where this plan really creates the router link (absent path, approved op)
  const routerLinkHomes = lp.links.filter((l) => leafOf(l.path) === 'router' && lp.linkOps.some((o) => cmpKey(o.dest) === cmpKey(l.path))).map((l) => l.homeId);
  const ev = evaluateFull(cfg, obs, { bl: pl.bl, pin: pl.pin, extra, routerLinkHomes, liveSkills: liveCat.liveSkillNames });
  const rec = ev.rec;
  const baseFolders = [folder, ...(oldFolder ? [oldFolder] : [])].map((f) => { const { config, v30, ...rest } = f; return rest; });
  const base = { modeFolders: baseFolders, links: lp.links, otherModes: others };
  const installId = hashCanonical({ modeId, kind, base, inputs }).slice(0, 16);
  let pagePin = null;
  if (modeId === 'gm3') {
    try {
      const template = text(pl,'payload/PLAYBOOK.md');
      pagePin = planPin(modeDir,template);
      playbookFit(template,cfg,lp.skills,pagePin);
    } catch {
      const failure = {code:'B4.gm3-pack',class:'BLOCK',message:'배포본 검증 실패. 승인된 배포본의 위치와 무결성을 확인하세요.'};
      return {preimage:blockedPreimage({args,orcaHome,inputs,decisions,F:[...F,failure],cfg,cfgOk}),pl,scope};
    }
  }
  const rendered = renderFiles(cfg, installId, pl, modeDir, obsBuf, rec, lp.skills, pagePin, projectSkills || []);
  const budget = [...shortenedFindings(playbookFit(text(pl, 'payload/PLAYBOOK.md'), cfg, lp.skills, pagePin), joinP(modeDir, 'PLAYBOOK.md')), ...budgetFindings('playbook', rendered.get('PLAYBOOK.md'), joinP(modeDir, 'PLAYBOOK.md'), { installed: true }), ...budgetFindings('entry', rendered.get('skills/' + modeId + '/SKILL.md'), joinP(modeDir, 'skills/' + modeId + '/SKILL.md')),
    ...budgetFindings('quick', rendered.get('prompts/quick-command.txt')), ...UNIQUE_SKILLS.flatMap((s) => budgetFindings(s, rendered.get('skills/' + s + '/SKILL.md'), joinP(modeDir, 'skills/' + s + '/SKILL.md'), { installed: true }))];
  let ops = [], opFind = [];
  if (folder.state === 'absent' || folder.state === 'v3-same') { const r = folderOps(modeId, modeDir, folder, rendered, folder.lockKey); ops.push(...r.ops); opFind.push(...r.findings); }
  ops.push(...lp.linkOps, ...lp.unlinkOps);
  if (oldFolder) { const r = retireOps(previousModeId, oldFolder.path, oldFolder); ops.push(...r.ops); opFind.push(...r.findings); }
  let findings = sortFindings(dedupe([...F, ...ev.findings, ...budget, ...opFind]));
  const blocked = findings.some((f) => f.class === 'BLOCK' || f.class === 'ERROR');
  ops = blocked ? [] : ops.map((o, i) => ({ seq: i + 1, ...o }));
  const claims = ['claim:modeid:' + modeId, ...cfg.mode.triggers.map((t) => 'claim:trigger:' + nfcLower(t))].sort(byUtf8);
  const destinations = [...new Set([...baseFolders.map((f) => f.lockKey), ...lp.links.map((l) => l.lockKey)])].sort(byUtf8);
  const derivedChanges = [];
  const hasExtra = extraTracks(cfg).length > 0;
  for (const ptr of editRoots) for (const n of reachFor(ptr, hasExtra, !!cfg.artCorrection?.backupCell)) {
    const hit = (cls) => findings.some((f) => f.class === cls && (f.code === n || f.code.startsWith(n + '.')));
    derivedChanges.push({ from: ptr, to: n, check: n, result: CHANGED_NODES.test(n) ? 'CHANGED' : hit('BLOCK') || hit('ERROR') ? 'BLOCK' : hit('WARN') ? 'WARN' : 'PASS' });
  }
  const preimage = { schemaVersion: 3, kind, modeId, previousModeId, orcaHome, tool: { ...TOOL, renderRecipe: RENDER_RECIPE }, inputs, installId, base, decisions, projectSkills, edits, findings, claims, destinations, operations: ops, derivedChanges, recommendation: rec };
  const out = { preimage, rendered, linkDeps: lp.deps, pl, scope };
  // 3.6 round 1: the suggestions of every out-of-range stored cell become field-level patches after the round-1 edits, against the base read now
  if (editList && rec && rec.suggestions.length) out.suggestedEdits = { baseSha256: ins.cur.sha256, edits: [...executableEdits(editList, cfg), ...rec.suggestions.flatMap((s) => s.patches)] };
  return out;
}
/** Early-BLOCK preimage (1.8a): any E00, E01, E02 or E14. recommendation null; schema-valid by construction; bounded early page. */
function blockedPreimage({ args, orcaHome, inputs, decisions, F, cfg, cfgOk }) {
  // v3.7.3: the mode id of an invalid config is not used either; a partial edit has the id it was called with
  const given = cfgOk ? cfg.mode.id : args.kind === 'edit' ? args.modeId : '', id = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(given) ? given : 'invalid-mode';
  const dir = joinP(orcaHome, id), base = { modeFolders: [{ path: dir, lockKey: pathKey(dir), state: 'absent' }], links: [], otherModes: { sha256: hashCanonical({ ids: [], triggers: [] }), ids: [], triggers: [] } };
  const findings = sortFindings(dedupe(F)).map((f) => ({ ...f, message: String(f.message).length > MSG_MAX ? String(f.message).slice(0, MSG_MAX - 3) + '...' : f.message }));
  return { schemaVersion: 3, kind: args.kind === 'edit' ? 'partial-edit' : 'install', modeId: id, previousModeId: null, orcaHome, tool: { ...TOOL, renderRecipe: RENDER_RECIPE }, inputs,
    installId: hashCanonical({ modeId: id, kind: 'install', base, inputs }).slice(0, 16), base, decisions, edits: [], findings, claims: ['claim:modeid:' + id], destinations: [base.modeFolders[0].lockKey], operations: [], derivedChanges: [], recommendation: null };
}
/** Rebuild from a preimage alone (install recheck, TX-03). */
export function rebuild(pre) {
  const get = (r) => (pre.inputs.find((i) => i.role === r) || {}).path;
  if (pre.kind === 'partial-edit') return buildFromInputs({ kind: 'edit', orcaHome: pre.orcaHome, modeId: leafOf(parentOf(get('current-config'))), editPath: get('edit'), obsPath: get('observations'), payloadDir: get('payload') });
  const args = { kind: 'plan', configPath: get('config'), obsPath: get('observations'), orcaHome: pre.orcaHome, payloadDir: get('payload'), projectSkillsPath: get('project-skills') };
  const ordinary = buildFromInputs(args);
  // A CLI BLOCK for a copied marker must replay as that very BLOCK, even under a stage-shaped path.
  if (!isStagePath(args.configPath) || !ordinary.preimage?.findings.some(f => f.code === 'E00.config-schema')) return ordinary;
  const expected = hashCanonical(pre);
  if (hashCanonical(ordinary.preimage) === expected) return ordinary;
  const retry = buildFromInputs({ ...args, stageSha256: pre.inputs.find(i => i.role === 'config').sha256 });
  return retry.preimage && hashCanonical(retry.preimage) === expected ? retry : { stale: 'wizard plan changed' };
}

// ---------------- envelope (SCHEMAS.md 6.1-6.2, 12.7) ----------------
export const derivedStatus = (pre) => (pre.findings.some((f) => f.class === 'BLOCK' || f.class === 'ERROR') ? 'BLOCK' : 'READY');
export const challengeOf = (h) => 'APPROVE-' + h.slice(0, 12);
/** Seal: planHash, status, challenge, summary. The summary is complete at any length; its length never changes the status or the operations.
 *  Postcondition on every returned envelope: every finding message <= MSG_MAX. */
export function sealPlan(pre) {
  const planHash = hashCanonical(pre), status = derivedStatus(pre), challenge = status === 'READY' ? challengeOf(planHash) : null;
  const { md } = approvalPage(pre, challenge, planHash);
  for (const f of pre.findings) if (String(f.message).length > MSG_MAX) throw new Error('postcondition: finding ' + f.code + ' message ' + String(f.message).length + ' > ' + MSG_MAX);
  return { schemaVersion: 3, status, preimage: pre, planHash, approval: challenge ? { challenge } : null, derived: { summaryMarkdown: md, summarySha256: sha256(md) } };
}
/** Every envelope field is recomputed from the preimage alone. A schemaVersion 2 envelope or preimage is B5.plan-version before anything else;
 *  B5.backup-map re-renders config.json from the sealed preimage and compares sha256 and bytes with the one sealed config.json publish operation.
 *  v3.7.8: B5.project-skills does the same for project-skills.json; without an operation the file that is there must already hold those bytes. */
export function verifyPlanEnvelope(plan, token) {
  if (!plan || plan.schemaVersion !== 3 || !plan.preimage || plan.preimage.schemaVersion !== 3) return ['B5.plan-version'];
  // v3.2 (D11): a preimage sealed by another tool version or render recipe (a v3.1 gmmp-render-2 plan included) is B5.plan-version before anything else
  if (!plan.preimage.tool || plan.preimage.tool.renderRecipe !== RENDER_RECIPE || plan.preimage.tool.version !== TOOL_VERSION) return ['B5.plan-version'];
  const e = [], pre = plan.preimage, h = hashCanonical(pre), st = derivedStatus(pre), ch = st === 'READY' ? challengeOf(h) : null, md = approvalPage(pre, ch, h).md;
  if (plan.planHash !== h) e.push('B5.plan-hash');
  if (plan.status !== st) e.push('B5.status');
  if (st === 'BLOCK') e.push('B5.block');
  if (((plan.approval && plan.approval.challenge) || null) !== ch) e.push('B5.stored-challenge');
  if (ch === null || token !== ch) e.push('B5.token');
  if (!plan.derived || plan.derived.summaryMarkdown !== md) e.push('B5.summary-bytes');
  if (!plan.derived || plan.derived.summarySha256 !== sha256(md)) e.push('B5.summary-sha');
  if (st === 'READY' && pre.recommendation) {
    const ops = pre.operations.filter((o) => o.op === 'publish' && o.dest === pre.orcaHome + '/' + pre.modeId + '/config.json'), txt = renderConfig(pre.decisions, pre.installId, pre.recommendation);
    if (ops.length !== 1 || ops[0].expected.sha256 !== sha256(txt) || ops[0].expected.bytes !== Buffer.byteLength(txt, 'utf8')) e.push('B5.backup-map');
    const at = pre.orcaHome + '/' + pre.modeId, last = pre.operations.filter((o) => o.dest === at + '/' + DOC_NAME).pop(), now = pre.base.modeFolders.find((f) => f.path === at);
    if (pre.projectSkills ? !eq(last ? last.expected : now && now.entries && now.entries[DOC_NAME], fileState(renderProjectSkills(pre.projectSkills))) : last || pre.projectSkills === null) e.push('B5.project-skills');
  }
  return [...new Set(e)];
}
/** TX-03 under the lock: the preimage rebuilt from the sealed inputs must hash to planHash, else STALE (exit 5) before any mutation. */
export const lockedRebuild = (plan, rebuilt) => (hashCanonical(rebuilt) === plan.planHash ? [] : ['E30.stale-base']);
