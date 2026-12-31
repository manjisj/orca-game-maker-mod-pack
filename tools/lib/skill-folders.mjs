// v3.7.8 skill folders of wizard step 5: which folders the projects in Orca offer, and one change at a time to the folders that are on.
//
// Two scopes: a shared folder is a string in externalSkills.extraRoots, a project-only folder is a row of project-skills.json. The page holds both; every
// call gets them and gives new ones back, or a reason and nothing else, so a refused change cannot leave half of itself behind. Nothing here writes.
//
// Finding is separate from using. Orca is asked for its projects, and in each project exactly two folders are looked at (SUBDIRS). A folder that was
// found is only offered: its skills are counted by name, and no SKILL.md is opened before the user turns the folder on.
//
// All texts of the step are made here in Korean and English, so the page only draws them.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { PLATFORM, cmpKey, expandHome, fwd, hasDotSegment, isAbs, joinP, leafOf, lexists, parentOf, physical, within } from './paths.mjs';
import { clone, eq } from './canonical-json.mjs';
import { documentFindings } from './project-scope.mjs';
import { MAX_NAMES, MAX_PER_ROOT, MAX_READ_PER_ROOT, ORCA_DIGEST_DIR, SKILL_NAME, SYSTEM_NAMES, SYSTEM_SOURCES, inFolders, moveFolder, projectFolders, reservedSkillNames, scanSkills, skillPrefs } from './skillsets.mjs';
import { envGet, resolveWin } from './winexec.mjs';
import { ROWS, loadLocalKoMap } from './skill-intro.mjs';

export const FIND_MS = 10000, SUBDIRS = ['.agents/skills', '.claude/skills'], MAX_ON = 200;
const REMOTE = ['ORCA_ENVIRONMENT', 'ORCA_PAIRING_CODE'], say = (ko, en) => ({ ko, en });
const phys = (p) => { try { return physical(p); } catch { return fwd(p); } };
const at = (p) => cmpKey(phys(expandHome(p)));
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
export const rowErrors = (roots) => documentFindings({ schemaVersion: 1, owner: 'gmmp-v3', roots });

// ---------------- texts ----------------
/** Why a request was refused: code after "E65.", then Korean and English. The draft of the page stays as it was. */
export const REFUSED = {
  'document-damaged': ['저장된 프로젝트 전용 폴더 정보를 읽을 수 없어 바꾸지 않았습니다. 모드 폴더의 project-skills.json을 고치거나 백업으로 되돌린 뒤 마법사를 다시 열어 주세요.', 'The saved project-only folders cannot be read, so nothing was changed. Repair project-skills.json in the mode folder or put its backup in place, then open the wizard again.'],
  'path-invalid': ['폴더의 전체 경로를 입력해 주세요. 예: D:/work/MyGame/.agents/skills. 네트워크 경로와 ..이 든 경로는 쓸 수 없습니다.', 'Enter the full path of the folder, for example D:/work/MyGame/.agents/skills. Network paths and paths with .. cannot be used.'],
  'folder-missing': ['이 경로에서 폴더를 찾지 못했습니다. 경로를 확인해 주세요.', 'There is no folder at this path. Check the path.'],
  'folder-unreadable': ['폴더를 읽을 수 없어 바꾸지 않았습니다. 폴더가 있는지 확인해 주세요.', 'The folder cannot be read, so nothing was changed. Check that it is there.'],
  'no-skills': ['이 폴더 바로 아래에 스킬이 없습니다. 스킬 폴더들이 들어 있는 폴더를 입력해 주세요. 예: 프로젝트의 .agents/skills', 'There is no skill directly in this folder. Enter the folder that holds the skill folders, for example .agents/skills of the project.'],
  'already-shared': ['이미 모든 프로젝트가 쓰는 기본 스킬 폴더입니다. 따로 추가할 필요가 없습니다.', 'Every project already uses this folder. There is no need to add it.'],
  'inside-orca-home': ['Orca가 모드를 보관하는 폴더 안이라 스킬 폴더로 쓸 수 없습니다.', 'This folder is inside the folder where Orca keeps its modes, so it cannot be used as a skill folder.'],
  'folder-overlap': ['공용 폴더가 프로젝트 전용 폴더 안에 들어가게 되어 바꾸지 않았습니다. 겹치지 않는 폴더를 골라 주세요.', 'A shared folder would lie inside a project-only folder, so nothing was changed. Choose folders that do not overlap.'],
  'not-on': ['켜져 있는 폴더가 아닙니다. 먼저 폴더를 켜 주세요.', 'This folder is not on. Turn it on first.'],
  'project-needed': ['어느 프로젝트의 폴더인지 알 수 없습니다. 대상 프로젝트 폴더의 전체 경로를 입력해 주세요.', 'The project of this folder is not known. Enter the full path of the project folder.'],
  'project-missing': ['대상 프로젝트 폴더를 찾지 못했습니다. 경로를 확인해 주세요.', 'The project folder was not found. Check the path.'],
  'skill-unknown': ['이 폴더에서 그 스킬을 찾지 못했습니다. 화면을 새로 열어 목록을 확인해 주세요.', 'That skill was not found in this folder. Open the step again and check the list.'],
  'skill-locked': ['같은 이름의 다른 스킬을 먼저 쓰기 때문에 켤 수 없습니다.', 'Another skill with the same name is used first, so this one cannot be turned on.'],
  'custom-full': ['공용으로 켤 수 있는 개인 스킬은 최대 ' + MAX_NAMES + '개입니다. 일부를 끄거나 폴더를 프로젝트 전용으로 두세요. 바뀐 것은 없습니다.', 'At most ' + MAX_NAMES + ' personal skills can be on as shared. Turn some off or keep the folder project-only. Nothing was changed.'],
  'system-off-full': ['꺼 둘 수 있는 시스템 스킬은 최대 ' + MAX_NAMES + '개입니다. 바뀐 것은 없습니다.', 'At most ' + MAX_NAMES + ' system skills can be off. Nothing was changed.'],
  'extra-roots-full': ['공용 폴더는 최대 4곳입니다. 하나를 끄거나 이 폴더를 프로젝트 전용으로 두세요. 바뀐 것은 없습니다.', 'At most 4 folders can be shared. Turn one off or keep this folder project-only. Nothing was changed.'],
  'enabled-full': ['폴더 하나에서 켤 수 있는 스킬은 최대 ' + MAX_ON + '개입니다. 바뀐 것은 없습니다.', 'At most ' + MAX_ON + ' skills of one folder can be on. Nothing was changed.'],
  'row-invalid': ['이 폴더나 프로젝트의 경로를 저장할 수 없습니다. 경로를 확인해 주세요. 바뀐 것은 없습니다.', 'The path of this folder or project cannot be saved. Check the path. Nothing was changed.'],
  'other-mode': ['이 모드 ID에는 이미 저장된 프로젝트 전용 폴더가 있습니다. 덮어쓰지 않도록 그 모드로 마법사를 다시 열어 주세요.', 'This mode ID already has saved project-only folders. Open the wizard for that mode so that they are not overwritten.'],
};
/** Korean texts for the page: the refusals above and the findings that plan.mjs adds for project-skills.json. */
export const FINDINGS_KO = {
  ...Object.fromEntries(Object.entries(REFUSED).map(([k, v]) => ['E65.' + k, v[0]])),
  'B4.project-skills': '프로젝트 전용 폴더 정보(project-skills.json)가 손상되어 설치를 막았습니다. 파일을 고치거나 백업으로 되돌린 뒤 마법사를 다시 열어 주세요.',
  'B4.project-skills-foreign': '모드 폴더의 project-skills.json은 GMMP가 만든 파일이 아니어서 그대로 두었습니다. 모드 폴더 밖으로 옮긴 뒤 마법사를 다시 열어 주세요.',
  'B4.skill-folder-scope': '스킬 폴더 하나는 공용과 프로젝트 전용 중 하나로만 쓸 수 있습니다. 5단계에서 폴더를 확인해 주세요.',
  'I22.project-skills': (x) => '프로젝트 전용 스킬 폴더: ' + x.m.slice(x.m.indexOf(': ') + 2).replace(/, (\d+) on: /, ', 켠 스킬 $1개: ').replace('; no shared link', ''),
  'W4.project-skill-missing': (x) => '켠 스킬 중 폴더에서 찾지 못한 것이 있습니다: ' + x.m.slice(x.m.indexOf(': ') + 2),
  'W4.project-source-other': '이 스킬 폴더는 등록된 다른 프로젝트 안에 있습니다. 대상 프로젝트가 맞는지 확인해 주세요.',
  'W4.project-global-copy': '프로젝트 전용 폴더로 이어지는 공용 바로가기가 남아 있어 다른 프로젝트에서도 그 스킬이 보입니다. 이 설치는 그 바로가기를 지우지 않습니다.',
  'W4.project-relink': '프로젝트 전용 폴더로 이어지던 바로가기를 회수합니다. 같은 이름의 공용 스킬을 연결하려면 설치한 뒤 한 번 더 설치해 주세요.',
};
/** Findings whose message is "English / Korean" from the slash to the end. */
export const FINDINGS_BILINGUAL = ['B4.project-skills', 'B4.project-skills-foreign', 'B4.skill-folder-scope', 'W4.project-global-copy'];
const SHARED = say('공용', 'Shared'), PROJECT = say('프로젝트 전용', 'Project only');
/** Fixed texts of the step. */
export const TEXTS = {
  title: say('프로젝트의 스킬 폴더', 'Skill folders of your projects'),
  intro: say('Orca에 등록된 프로젝트에서 스킬 폴더를 찾아 보여 줍니다. 켜기 전에는 아무것도 저장하지 않습니다.', 'Skill folders found in the projects registered in Orca. Nothing is saved before you turn a folder on.'),
  finding: say('Orca에 등록된 프로젝트를 확인하는 중입니다.', 'Looking at the projects registered in Orca.'),
  again: say('다시 찾기', 'Look again'),
  add: say('폴더 추가', 'Add folder'),
  addLabel: say('목록에 없으면 스킬 폴더의 전체 경로를 입력하세요.', 'Not in the list? Enter the full path of the skill folder.'),
  use: say('이 폴더 사용', 'Use this folder'),
  scope: say('적용 범위', 'Where it applies'),
  shared: SHARED,
  project: PROJECT,
  projectLabel: say('대상 프로젝트 폴더', 'Project folder'),
  allOn: say('전체 켜기', 'Turn all on'),
  allOff: say('전체 끄기', 'Turn all off'),
  forget: say('목록에서 지우기', 'Remove from the list'),
};
const SHARED_HINT = say('이 경로에서 켜 둔 스킬은 모든 프로젝트에서 쓰이며 AI 도구 폴더에 바로가기로 연결됩니다.', 'Skills you turn on here are used in every project and linked into the AI tool folders.');
const projectHint = (n) => say('이 경로에서 켜 둔 스킬은 ' + n + ' 프로젝트에서만 자동 적용됩니다.', 'Skills you turn on here apply automatically only in the ' + n + ' project.');
const UNCONFIRMED = say('대상 프로젝트를 확인할 수 없어 이 스킬들은 적용되지 않습니다.', 'The project cannot be confirmed, so these skills are not applied.');
const LOCKED = {
  system: say('같은 이름의 시스템 스킬을 사용합니다.', 'The system skill with the same name is used.'),
  mode: say('같은 이름의 모드 스킬을 사용합니다.', 'The mode skill with the same name is used.'),
  earlier: say('먼저 등록한 폴더의 같은 이름 스킬을 사용합니다.', 'The skill with the same name in the folder registered first is used.'),
  unclear: say('스킬 설치 기록을 읽을 수 없어 시스템 스킬인지 확인하지 못했습니다. 적용하지 않습니다.', 'The skill install record cannot be read, so this may be a system skill. It is not applied.'),
  shadowed: say('기본 스킬 폴더나 다른 공용 폴더에 있는 같은 이름의 스킬을 사용합니다.', 'The skill with the same name in the main skill folder or in another shared folder is used.'),
};
const ORCA = {
  waiting: say('아직 찾아보지 않았습니다.', 'Not looked up yet.'),
  missing: say('Orca 실행 파일을 찾지 못해 프로젝트 목록을 읽지 못했습니다.', 'The Orca CLI was not found, so the project list could not be read.'),
  timeout: say('Orca가 10초 안에 답하지 않아 프로젝트 목록을 읽지 못했습니다.', 'Orca did not answer within 10 seconds, so the project list could not be read.'),
  failed: say('Orca에서 프로젝트 목록을 가져오지 못했습니다. Orca가 켜져 있는지 확인해 주세요.', 'The project list could not be read from Orca. Check that Orca is running.'),
  'bad-answer': say('Orca의 답을 이해하지 못해 프로젝트 목록을 읽지 못했습니다.', 'The answer of Orca was not understood, so the project list could not be read.'),
};
const BY_HAND = say(' 스킬 폴더의 경로를 직접 입력할 수 있습니다.', ' You can still enter the path of a skill folder.');
function orcaText({ state, projects = [], skipped = 0, folders = [] }) {
  if (state !== 'ok') return state === 'waiting' ? ORCA.waiting : say(ORCA[state].ko + BY_HAND.ko, ORCA[state].en + BY_HAND.en);
  return say('Orca 프로젝트 ' + projects.length + '개에서 스킬 폴더 ' + folders.length + '곳을 찾았습니다.' + (skipped ? ' 폴더를 찾을 수 없는 프로젝트 ' + skipped + '개는 건너뛰었습니다.' : ''),
    'Found ' + folders.length + ' skill folder(s) in ' + projects.length + ' Orca project(s).' + (skipped ? ' Skipped ' + skipped + ' project(s) whose folder is missing.' : ''));
}

// ---------------- finding ----------------
/** Names of the skills directly in a folder, by their SKILL.md entry only: nothing is opened and no deeper folder is read. null: unreadable. */
function skillsIn(dir) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const all = ents.filter((e) => (e.isDirectory() || e.isSymbolicLink()) && SKILL_NAME.test(e.name)).map((e) => e.name).sort(), names = [];
  for (const n of all.slice(0, MAX_READ_PER_ROOT)) if (isFile(joinP(joinP(dir, n), 'SKILL.md'))) names.push(n);
  return { names: names.slice(0, MAX_PER_ROOT), truncated: names.length > MAX_PER_ROOT || all.length > MAX_READ_PER_ROOT };
}
const gitTop = (dir) => { for (let d = dir; ;) { if (lexists(joinP(d, '.git'))) return d; const up = parentOf(d); if (up === d) return null; d = up; } };
/** The project a folder belongs to: the top of its git checkout (a worker's workspace is always a whole checkout, so a folder below it would never
 *  match), else the deepest Orca project around it, else null. */
export function projectOf(dir, projects = []) {
  const real = phys(dir), top = gitTop(dir) || gitTop(real);
  if (top) return top;
  const around = projects.filter((p) => within(dir, p.path) || within(real, phys(p.path)));
  return around.length ? around.reduce((a, b) => (b.path.length > a.path.length ? b : a)).path : null;
}
/** The path as the page sent it, in one spelling, or null when it cannot name a local folder. */
function localPath(text) {
  const s = fwd(text.trim().replace(/^"(.*)"$/, '$1')), p = fwd(expandHome(s)).replace(/\/+$/, '');
  return isAbs(p) && !hasDotSegment(p) && !p.startsWith('//') && !(PLATFORM === 'win32' && p.indexOf(':', 2) > 0) && !/[\u0000-\u001f]/.test(p) && p.length <= 260 ? p : null;
}
/** Runs one command without holding up the server. Resolves {error, stdout}; never rejects. */
function launch(cmd, args, opts) {
  return new Promise((done) => {
    const L = PLATFORM === 'win32' ? resolveWin(cmd, opts.env) : { plan: [cmd] };
    if (!L.plan) return done({ error: { code: L.notFound ? 'ENOENT' : 'EWRAPPER' } });
    try { execFile(L.plan[0], [...L.plan.slice(1), ...args], opts, (error, stdout) => done({ error, stdout })); } catch (error) { done({ error }); }
  });
}
function orcaCommand(env) {
  const usual = joinP(fwd(envGet(env, 'LOCALAPPDATA') || ''), 'Programs/orca/resources/bin/orca.exe');
  return envGet(env, 'ORCA_CLI_COMMAND') || (PLATFORM === 'win32' && isAbs(usual) && isFile(usual) ? usual : 'orca');
}
/** Projects of the local Orca and the skill folders they offer: {state, projects: [{path, name}], skipped, folders: [{path, real, name, count, truncated, project}]}.
 *  Any trouble with Orca gives another state and empty lists. run is a test seam: (command, args, options) => Promise<{error, stdout}>. */
export async function findFolders({ env = process.env, run = launch, timeoutMs = FIND_MS, signal } = {}) {
  const none = (state) => ({ state, projects: [], skipped: 0, folders: [] });
  // these two names would send the question to the Orca of another computer
  const local = Object.fromEntries(Object.entries(env).filter(([k]) => !REMOTE.includes(k.toUpperCase())));
  let timer, r;
  // the second clock covers a child that ended but left its output open
  const late = new Promise((done) => { timer = setTimeout(() => done({ error: { killed: true } }), timeoutMs); });
  try { r = await Promise.race([run(orcaCommand(local), ['repo', 'list', '--json'], { env: local, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, shell: false, maxBuffer: 8388608, ...(signal ? { signal } : {}) }), late]); }
  catch (error) { r = { error }; }
  finally { clearTimeout(timer); }
  if (r.error) return none(r.error.killed && !r.error.code ? 'timeout' : r.error.code === 'ENOENT' ? 'missing' : 'failed');
  let list;
  try { const a = JSON.parse(r.stdout); list = a.ok === true && a.result.repos; } catch { /* below */ }
  if (!Array.isArray(list)) return none('bad-answer');
  const projects = [], folders = [], seen = new Set();
  // the folder name is what the approval page and the workers show; the name given in Orca is added when it is another one
  const title = (p, project) => { const n = leafOf(project || p.path) || p.path; return p.name === n ? n : n + ' (Orca: ' + p.name + ')'; };
  let skipped = 0;
  for (const x of list) {
    const p = typeof x?.path === 'string' ? localPath(x.path) : null, name = typeof x?.displayName === 'string' ? x.displayName.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) : '';
    if (p && isDir(p)) projects.push({ path: p, name: name || leafOf(p) }); else skipped++;
  }
  for (const p of projects) for (const sub of SUBDIRS) {
    const dir = joinP(p.path, sub), real = isDir(dir) ? phys(dir) : null, found = real && !seen.has(cmpKey(real)) && skillsIn(dir);
    if (!found || !found.names.length) continue;
    seen.add(cmpKey(real));
    const project = projectOf(dir, projects);
    folders.push({ path: dir, real, name: title(p, project), count: found.names.length, truncated: found.truncated, project });
  }
  return { state: 'ok', projects, skipped, folders };
}

// ---------------- one change ----------------
const OPS = { view: [], find: [], folder: ['path', 'on'], scope: ['path', 'scope', 'projectRoot'], skill: ['path', 'name', 'on'], all: ['path', 'on'], forget: ['name'] };
/** Exactly the fields of one action, each of its type. Whether a path or a name makes sense is answered with a reason, not here. */
export function actionOk(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.type !== 'string' || !Object.hasOwn(OPS, a.type)) return false;
  const need = OPS[a.type], text = (v) => typeof v === 'string' && v.length > 0 && v.length <= 1024;
  const kind = { path: text, projectRoot: (v) => v === undefined || text(v), on: (v) => typeof v === 'boolean', scope: (v) => v === 'shared' || v === 'project', name: (v) => typeof v === 'string' && SKILL_NAME.test(v) };
  return Object.keys(a).every((k) => k === 'type' || need.includes(k)) && need.every((k) => kind[k](a[k]));
}
const sharedScan = ({ config, roots }, { pin, official, orcaHome, pins }) => scanSkills({ pin, official, extraRoots: skillPrefs(config).extraRoots, orcaHome, protect: projectFolders(roots), ...(pins ? { pins } : {}) });
/** Why a project skill of a name is not handed out (owner decision D4), or null; replaces: it is used instead of the shared one. The rule is the one of
 *  project-scope.mjs, which decides again when a worker asks. */
function nameRule(config, { pin, official }) {
  const root = phys(expandHome(pin.canonicalRoot || '')), custom = skillPrefs(config).custom;
  let skills, sound = true;
  try { skills = JSON.parse(fs.readFileSync(expandHome(pin.lockFile || ''), 'utf8')).skills; sound = !!skills && typeof skills === 'object' && !Array.isArray(skills); } catch (e) { sound = e.code === 'ENOENT' || e.code === 'ENOTDIR'; }
  const source = (n) => (sound && skills && Object.hasOwn(skills, n) && skills[n] ? skills[n].source : null);
  return (n) => {
    if (reservedSkillNames(config).includes(n)) return { why: 'mode' };
    if (official.includes(n) || source(n) === pin.source) return { replaces: true };
    if (SYSTEM_NAMES.includes(n) || SYSTEM_SOURCES.includes(source(n)) || lexists(joinP(joinP(parentOf(root), ORCA_DIGEST_DIR), n))) return { why: 'system' };
    if (!sound && lexists(joinP(root, n))) return { why: 'unclear' };
    return { replaces: custom.includes(n) };
  };
}
/** Applies one action to {config, roots}. Returns {config, roots, changed} or {error}. The given values are never changed.
 *  ctx: {pin, official (names of the pack), orcaHome, pins, projects (of the last findFolders)}. */
export function changeFolders(draft, action, ctx) {
  if (action.type === 'view' || action.type === 'find') return { ...draft, changed: false };
  if (draft.roots === null) return { error: 'document-damaged' };
  const r = apply(clone({ config: draft.config, roots: draft.roots }), action, ctx);
  if (r.error) return { error: r.error };
  if (r.roots.some((x) => x.enabled.length > MAX_ON)) return { error: 'enabled-full' };
  if (rowErrors(r.roots).length) return { error: 'row-invalid' };
  const p = skillPrefs(r.config), folders = projectFolders(r.roots);
  if (p.extraRoots.some((s) => inFolders(expandHome(s), folders))) return { error: 'folder-overlap' };
  if (p.custom.length > MAX_NAMES) return { error: 'custom-full' };
  if (p.systemOff.length > MAX_NAMES) return { error: 'system-off-full' };
  return { config: r.config, roots: r.roots, changed: !eq({ c: r.config, r: r.roots }, { c: draft.config, r: draft.roots }) };
}
function apply(draft, a, ctx) {
  const { config, roots } = draft, p = skillPrefs(config), set = (change) => { Object.assign(config.externalSkills, change); return draft; };
  if (a.type === 'forget') {
    const s = sharedScan(draft, ctx);
    return p.custom.includes(a.name) && ![...s.system, ...s.personal].some((x) => x.name === a.name) ? set({ custom: p.custom.filter((n) => n !== a.name) }) : { error: 'skill-unknown' };
  }
  const dir = localPath(a.path);
  if (!dir) return { error: 'path-invalid' };
  const key = at(dir), row = roots.find((r) => at(r.path) === key), shared = p.extraRoots.find((r) => at(r) === key);
  if (a.type === 'folder' && a.on) return row || shared ? draft : turnOn(draft, dir, ctx);
  if (!row && !shared) return a.type === 'folder' ? draft : { error: 'not-on' };
  if (a.type === 'folder') {
    if (row) return { config, roots: roots.filter((r) => at(r.path) !== key) };
    // the names picked from this folder go with it; when it cannot be read nobody knows which they are, so they stay and are shown as not found
    const m = moveFolder(draft, dir, 'project', { ...ctx, projectRoot: dir });
    return m.error === 'folder-unreadable' ? set({ extraRoots: p.extraRoots.filter((r) => at(r) !== key) }) : m.error ? m : { config: m.config, roots };
  }
  if (a.type === 'scope') {
    if (a.scope === 'shared') return shared ? draft : moveFolder(draft, dir, 'shared', ctx);
    const home = a.projectRoot === undefined ? (row ? row.projectRoot : projectOf(dir, ctx.projects)) : localPath(a.projectRoot);
    if (!home) return { error: a.projectRoot === undefined ? 'project-needed' : 'project-missing' };
    if (a.projectRoot !== undefined && !isDir(home)) return { error: 'project-missing' };
    if (row) { row.projectRoot = home; return draft; }
    const m = moveFolder(draft, dir, 'project', { ...ctx, projectRoot: home });
    return m.error ? m : takeAlong(m, key, ctx);
  }
  return row ? projectSkill(draft, row, a, ctx) : sharedSkill(draft, shared, a, ctx, set);
}
/** A folder that is turned on starts with every skill off (owner decision D8), project-only when it lies in a project, else shared (D1). */
function turnOn(draft, dir, ctx) {
  const real = phys(dir), canon = phys(expandHome(ctx.pin.canonicalRoot || '')), found = skillsIn(dir);
  if (!isDir(dir)) return { error: 'folder-missing' };
  if (within(real, phys(ctx.orcaHome))) return { error: 'inside-orca-home' };
  if (within(real, canon) || within(canon, real) || draft.config.homes.allowlist.some((h) => within(real, phys(expandHome(h.skillsDir))))) return { error: 'already-shared' };
  if (!found) return { error: 'folder-unreadable' };
  if (!found.names.length) return { error: 'no-skills' };
  const home = projectOf(dir, ctx.projects), next = { config: draft.config, roots: [...draft.roots, { scope: 'project', path: dir, projectRoot: home || dir, enabled: [] }] };
  // through moveFolder, because a system skill in a shared folder is on unless it is listed as off
  return home ? takeAlong(next, cmpKey(real), ctx) : moveFolder(next, dir, 'shared', ctx);
}
/** A name the user picked as shared that only this project folder still has goes along and stays on. Left behind, it would block the plan
 *  (B4.skill-folder-scope); dropped, a choice of the user would be lost without a word. */
function takeAlong(draft, key, ctx) {
  const row = draft.roots.find((r) => at(r.path) === key), s = sharedScan(draft, ctx), known = new Set([...s.system, ...s.personal].map((x) => x.name));
  const here = new Set([...(skillsIn(row.path)?.names || []), ...row.enabled]), custom = skillPrefs(draft.config).custom, along = custom.filter((n) => !known.has(n) && here.has(n));
  if (along.length) { row.enabled = [...new Set([...row.enabled, ...along])].sort(); draft.config.externalSkills.custom = custom.filter((n) => !along.includes(n)); }
  return draft;
}
function projectSkill(draft, row, a, ctx) {
  const rule = nameRule(draft.config, ctx), found = skillsIn(row.path), names = found ? found.names : [], first = earlier(draft.roots, row);
  const free = (n) => !rule(n).why && !first.has(n);
  if (a.type === 'all') {
    if (a.on && !found) return { error: 'folder-unreadable' };
    row.enabled = a.on ? [...new Set([...row.enabled, ...names.filter(free)])].sort() : [];
    return draft;
  }
  if (!names.includes(a.name) && !row.enabled.includes(a.name)) return { error: 'skill-unknown' };
  if (a.on && !row.enabled.includes(a.name) && !free(a.name)) return { error: 'skill-locked' };
  row.enabled = a.on ? [...new Set([...row.enabled, a.name])].sort() : row.enabled.filter((n) => n !== a.name);
  return draft;
}
/** Names that are on in a folder of the same project registered before this one. */
const earlier = (roots, row) => new Set(roots.slice(0, roots.indexOf(row)).filter((r) => at(r.projectRoot) === at(row.projectRoot)).flatMap((r) => r.enabled));
function sharedSkill(draft, folder, a, ctx, set) {
  const s = sharedScan(draft, ctx), p = skillPrefs(draft.config), mine = (list) => list.filter((x) => x.root === folder && (a.type === 'all' || x.name === a.name)).map((x) => x.name), kept = reservedSkillNames(draft.config);
  if (!s.roots.some((r) => r.path === folder && r.state === 'ok')) return { error: 'folder-unreadable' };
  const personal = mine(s.personal), system = mine(s.system), free = personal.filter((n) => !kept.includes(n));
  if (a.type === 'skill' && !personal.length && !system.length) return { error: (skillsIn(expandHome(folder))?.names || []).includes(a.name) ? 'skill-locked' : 'skill-unknown' };
  if (a.type === 'skill' && a.on && personal.length && !free.length) return { error: 'skill-locked' };
  return set(a.on ? { custom: [...new Set([...p.custom, ...free])], systemOff: p.systemOff.filter((n) => !system.includes(n)) }
    : { custom: p.custom.filter((n) => !personal.includes(n)), systemOff: [...new Set([...p.systemOff, ...system])] });
}

// ---------------- what the page draws ----------------
const count = (name, n, more) => say(name + ' · 스킬 ' + n + '개' + (more ? ' 이상' : ''), name + ' · ' + n + (more ? ' or more' : '') + (n === 1 && !more ? ' skill' : ' skills'));
const note = (level, text) => ({ level, ...text });
/** Whether the project folder of a row can be confirmed at all; the worker tool (project-scope.mjs) proves more. */
function projectNote(root) {
  const real = phys(root), top = gitTop(real), dot = top && joinP(top, '.git');
  if (!isDir(root)) return UNCONFIRMED;
  if (top && cmpKey(top) !== cmpKey(real)) return say('git 저장소의 하위 폴더라 작업자에게 적용되지 않습니다. 저장소의 맨 위 폴더로 바꿔 주세요: ' + top, 'This is a folder inside a git repository, so workers do not get these skills. Use the top folder of the repository: ' + top);
  let git = dot;
  try { if (dot && isFile(dot)) { const m = /^gitdir: ([^\r\n]+)/.exec(fs.readFileSync(dot, 'utf8')); git = m && (isAbs(m[1]) ? m[1] : joinP(top, m[1])); } } catch { git = null; }
  return top && !(git && lexists(joinP(git, 'HEAD'))) ? UNCONFIRMED : null;
}
const place = (p) => (p ? { name: leafOf(p) || p, path: p } : null);
const scopes = (now, project) => [['project', PROJECT, project ? projectHint(project.name) : say('대상 프로젝트를 지정하면 그 프로젝트에서만 자동 적용됩니다.', 'With a project folder, the skills apply automatically only in that project.')], ['shared', SHARED, SHARED_HINT]]
  .map(([id, label, hint]) => ({ id, label, hint, selected: id === now, needsProject: id === 'project' && !project }));
function skillRow(name, on, x, why, more = {}) {
  return { name, on, locked: !!why, missing: false, description: x?.description || '', detail: x?.detail || '', note: why ? LOCKED[why] : null, ...more };
}
const GONE = say('폴더에서 찾지 못했습니다. 필요 없으면 꺼 주세요.', 'Not found in the folder. Turn it off if you do not need it.');
const clip = (s, n) => { const a = [...s]; return a.length > n ? a.slice(0, n - 1).join('') + '…' : s; };
const INSTEAD = say('이 프로젝트에서는 같은 이름의 공용 스킬 대신 이 스킬을 씁니다.', 'In this project this skill is used instead of the shared one with the same name.');
/** v3.8.1 what the page says about a skill of a project. English is always the skill's own text (short and long), Korean the first of (1) the Korean text in its
 *  front matter, (2) the written text of the known skill with that id, (3) the user's own translation, (4) the skill's own text, marked when it is not Korean.
 *  replaces: it takes the place of a shared skill; that is said before the short text and after the long one. A withheld text stays withheld in every tier. */
function projectText(x, ko, replaces) {
  const row = Object.hasOwn(ROWS, x.name) ? ROWS[x.name] : null, own = Object.hasOwn(ko, x.name) ? ko[x.name] : null;
  let short = '설명 없음', long = 'SKILL.md에 설명이 없거나 숨겨져 있습니다.', mine = replaces;
  if (x.withheld) { /* nothing is written about it either */ }
  else if (x.descriptionKo) { short = clip(x.descriptionKo, 64); long = x.descriptionKo; }
  else if (row) { short = row[3] || row[5] || clip(row[1], 48); long = '[프로젝트 재정의] ' + row[1]; mine = true; }
  else if (own) { short = own.short || clip(own.description, 64); long = own.description; }
  else if (x.detail) { const said = /[가-힣]/.test(x.detail); short = said ? clip(x.detail, 64) : '원문: ' + clip(x.detail, 58); long = said ? x.detail : '영문 원문: ' + x.detail; }
  return { descriptionI18n: say((mine ? '[프로젝트 재정의] ' : '') + short, (replaces ? '[Project override] ' : '') + x.description),
    detailI18n: say(long + (replaces ? ' ' + INSTEAD.ko : ''), replaces ? (x.detail + ' ' + INSTEAD.en).trim() : x.detail) };
}
function projectFolder(row, roots, rule, ctx) {
  // read as a root of its own: a skill with the name of a shared one must be listed here too
  const s = scanSkills({ pin: { canonicalRoot: row.path }, orcaHome: ctx.orcaHome, sessionRoot: null, ...(ctx.pins ? { pins: ctx.pins } : {}) }), first = earlier(roots, row), project = place(row.projectRoot);
  const items = [...s.system, ...s.personal].sort((a, b) => (a.name < b.name ? -1 : 1)), names = items.map((x) => x.name), notes = [], bad = projectNote(row.projectRoot);
  const ko = loadLocalKoMap({ projectRoot: row.projectRoot, orcaHome: ctx.orcaHome, isHidden: s.hidden });
  const skills = items.map((x) => { const r = rule(x.name), why = r.why || (first.has(x.name) ? 'earlier' : null), on = row.enabled.includes(x.name);
    return skillRow(x.name, on, x, why, { ...projectText(x, ko, !why && !!r.replaces), ...(!why && r.replaces ? { note: INSTEAD } : {}) }); });
  for (const n of row.enabled) if (!names.includes(n)) skills.push(skillRow(n, true, null, null, { missing: true, note: GONE }));
  if (bad) notes.push(note('warn', bad));
  return folderRow({ path: row.path, scope: 'project', state: s.roots[0].state, name: project.name, count: names.length, truncated: !!s.roots[0].truncated, project, skills, notes });
}
function sharedFolder(path, s, config, ctx) {
  const r = s.roots.find((x) => x.path === path && !x.canonical) || { state: 'missing' }, p = skillPrefs(config), kept = reservedSkillNames(config), dir = fwd(expandHome(path)), found = skillsIn(dir);
  const listed = [...s.system.filter((x) => x.root === path).map((x) => skillRow(x.name, !p.systemOff.includes(x.name) && !kept.includes(x.name), x, kept.includes(x.name) ? 'mode' : null)),
    ...s.personal.filter((x) => x.root === path).map((x) => skillRow(x.name, p.custom.includes(x.name) && !kept.includes(x.name), x, kept.includes(x.name) ? 'mode' : null))];
  for (const n of found ? found.names : []) if (!listed.some((x) => x.name === n)) listed.push(skillRow(n, false, null, 'shadowed'));
  const project = place(projectOf(dir, ctx.projects));
  return folderRow({ path, scope: 'shared', state: r.state, name: (project || place(dir)).name, count: found ? found.names.length : 0, truncated: !!r.truncated, project, skills: listed.sort((a, b) => (a.name < b.name ? -1 : 1)), notes: [] });
}
function folderRow({ path, scope, state, name, count: n, truncated, project, skills, notes }) {
  if (state !== 'ok') notes.unshift(note('warn', say('이 폴더를 읽을 수 없습니다. 켜 둔 스킬 이름은 그대로 보관합니다.', 'This folder cannot be read. The names of the skills that are on are kept.')));
  if (truncated) notes.push(note('info', say('스킬이 많아 이름순으로 앞의 ' + MAX_PER_ROOT + '개까지만 보여 줍니다.', 'There are many skills. Only the first ' + MAX_PER_ROOT + ' by name are shown.')));
  const usable = skills.filter((x) => !x.locked && !x.missing);
  return { path, on: true, scope, state, title: count(name, n, truncated), project, scopes: scopes(scope, project), hint: scope === 'project' ? projectHint(name) : SHARED_HINT, notes, skills,
    allOn: usable.some((x) => !x.on), allOff: skills.some((x) => x.on), summary: say('켠 스킬 ' + skills.filter((x) => x.on).length + '개', skills.filter((x) => x.on).length + ' on') };
}
/** Everything step 5 shows about skill folders: the ones that are on (rows first, in their order), then the ones on offer, all off. */
export function folderView({ config, roots }, ctx) {
  const rows = roots || [], p = skillPrefs(config), s = sharedScan({ config, roots: rows }, ctx), rule = nameRule(config, ctx), found = ctx.found || { state: 'waiting', folders: [] };
  const on = new Set([...rows.map((r) => at(r.path)), ...p.extraRoots.map(at)]), fixed = [ctx.pin.canonicalRoot || '', ...config.homes.allowlist.map((h) => h.skillsDir), ctx.orcaHome].map((x) => phys(expandHome(x)));
  const offer = found.folders.filter((f) => !on.has(cmpKey(f.real)) && !fixed.some((x) => within(f.real, x))), known = new Set([...s.system, ...s.personal].map((x) => x.name));
  return {
    folders: [...rows.map((r) => projectFolder(r, rows, rule, ctx)), ...p.extraRoots.map((x) => sharedFolder(x, s, config, ctx)),
      ...offer.map((f) => ({ path: f.path, on: false, scope: null, state: 'ok', title: count(f.name, f.count, f.truncated), project: place(f.project), scopes: [], hint: null, notes: [], skills: null, allOn: false, allOff: false, summary: null }))],
    missing: p.custom.filter((n) => !known.has(n)).map((name) => ({ name, note: ctx.official.includes(name) ? LOCKED.shadowed : say('켜 둔 공용 스킬을 찾지 못했습니다. 필요 없으면 목록에서 지워 주세요.', 'This shared skill is on but was not found. Remove it from the list if you do not need it.') })),
    problem: roots === null ? say(...REFUSED['document-damaged']) : null,
    orca: { state: found.state, text: orcaText(found) },
    texts: TEXTS,
  };
}
/** The shared skills the page may offer: without the ones that lead into a project-only folder. */
export function unlisted(data, rows) {
  const folders = projectFolders(rows || []), keep = (x) => !(x.target && inFolders(x.target, folders));
  return { ...data, customSkillCandidates: data.customSkillCandidates.filter(keep), systemSkillCandidates: data.systemSkillCandidates.filter(keep) };
}
