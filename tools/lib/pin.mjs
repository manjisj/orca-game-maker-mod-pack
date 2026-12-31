// External skill pin (SCHEMAS.md 9, RO-08, RO-09): gitTree and treeSha256 comparators, full compare against the lock, 15-mutation self-test.
// Port of design/tools-check/pin-digest.cjs. Read-only: nothing here writes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import cp from 'node:child_process';
import { treeFiles, sortRel } from './fsx.mjs';
import { sha256Buf } from './canonical-json.mjs';
import { expandHome } from './paths.mjs';
import { scanSkills, SKILL_NAME } from './skillsets.mjs';

export const PIN_SOURCE = 'gamedev-skills/awesome-gamedev-agent-skills';
const blob = (b) => crypto.createHash('sha1').update('blob ' + b.length + '\0').update(b).digest();
const norm = (b) => (b.includes(0) ? b : Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'));
const key = (n, dir) => Buffer.from(dir ? n + '/' : n);
function gitTreeOf(dir, ex, base = '') {
  const items = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name), rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) items.push({ name: e.name, mode: '40000', sha: gitTreeOf(p, ex, rel), dir: true });
    else if (e.isFile()) items.push({ name: e.name, mode: ex.has(rel) ? '100755' : '100644', sha: blob(norm(fs.readFileSync(p))) });
    else throw new Error('non-regular entry: ' + p);
  }
  items.sort((a, b) => Buffer.compare(key(a.name, a.dir), key(b.name, b.dir)));
  const body = Buffer.concat(items.map((i) => Buffer.concat([Buffer.from(i.mode + ' ' + i.name + '\0'), i.sha])));
  return crypto.createHash('sha1').update('tree ' + body.length + '\0').update(body).digest();
}
/** Digest one skill folder. execPaths are tried as in the Phase 1 tool unless given (pinned execPaths). */
export function digestSkill(dir, { lockHash = null, execPaths = null } = {}) {
  const files = sortRel(treeFiles(dir));
  let ex = execPaths, gt;
  if (ex) gt = gitTreeOf(dir, new Set(ex)).toString('hex');
  else {
    const sheb = files.filter((f) => fs.readFileSync(path.join(dir, f.rel)).subarray(0, 2).toString('latin1') === '#!').map((f) => f.rel);
    for (let m = 0; m < 1 << sheb.length; m++) {
      const e = sheb.filter((_, i) => m & (1 << i)), g = gitTreeOf(dir, new Set(e)).toString('hex');
      if (m === 0 || g === lockHash) { gt = g; ex = e; }
      if (g === lockHash) break;
    }
  }
  return { gitTree: gt, execPaths: ex, treeSha256: sha256Buf(Buffer.from(files.map((f) => f.rel + '\0' + f.sha + '\n').join(''), 'utf8')),
    fileCount: files.length, bytes: files.reduce((a, f) => a + f.bytes, 0) };
}
export function digestAll(root, lock) {
  const out = {};
  for (const [n, v] of Object.entries(lock.skills).filter(([, v]) => v.source === PIN_SOURCE)) {
    const d = digestSkill(path.join(root, n), { lockHash: v.skillFolderHash });
    out[n] = { lockSkillFolderHash: v.skillFolderHash, ...d, lockMatch: d.gitTree === v.skillFolderHash };
  }
  return out;
}
export function compare(pin, out, lock) {
  const d = [], lk = Object.fromEntries(Object.entries(lock.skills).filter(([, v]) => v.source === PIN_SOURCE));
  const pn = pin.skills.map((s) => s.name).sort(), ln = Object.keys(lk).sort();
  for (const n of ln) if (!pn.includes(n)) d.push(n + ': not in pin');
  for (const n of pn) if (!ln.includes(n)) d.push(n + ': not in lock');
  if (pin.lockVersion !== lock.version) d.push('lockVersion');
  if (pin.source !== PIN_SOURCE) d.push('source');
  if (pin.skills.length !== pin.counts.total) d.push('counts.total');
  for (const s of pin.skills) {
    const o = out[s.name], l = lk[s.name];
    if (!o || !l) continue;
    if (l.commit !== pin.commit) d.push(s.name + ': commit');
    if (l.skillPath !== s.skillPath) d.push(s.name + ': skillPath');
    if (l.pluginName !== s.plugin) d.push(s.name + ': plugin');
    if (l.skillFolderHash !== s.skillFolderHash) d.push(s.name + ': skillFolderHash');
    if (o.gitTree !== l.skillFolderHash) d.push(s.name + ': lockMatch');
    for (const k of ['gitTree', 'treeSha256', 'fileCount', 'bytes']) if (o[k] !== s[k]) d.push(s.name + ': ' + k);
    if (JSON.stringify(o.execPaths) !== JSON.stringify(s.execPaths)) d.push(s.name + ': execPaths');
  }
  return d;
}
export function selfTest(pin, out, lock) {
  const c = (x) => JSON.parse(JSON.stringify(x)), s0 = pin.skills[0].name;
  const muts = [['name set: drop', (p) => p.skills.pop()], ['name set: extra', (p) => p.skills.push({ ...p.skills[0], name: 'zz-extra' })], ['lockVersion', (p) => p.lockVersion++],
    ['source', (p) => { p.source += 'x'; }], ['counts.total', (p) => p.counts.total++], ['commit', (p) => { p.commit = '0'.repeat(40); }], ['skillPath', (p) => { p.skills[0].skillPath += 'x'; }],
    ['plugin', (p) => { p.skills[0].plugin += 'x'; }], ['skillFolderHash', (p) => { p.skills[0].skillFolderHash = '0'.repeat(40); }], ['gitTree', (p) => { p.skills[0].gitTree = '0'.repeat(40); }],
    ['treeSha256', (p) => { p.skills[0].treeSha256 = '0'.repeat(64); }], ['fileCount', (p) => p.skills[0].fileCount++], ['bytes', (p) => p.skills[0].bytes++], ['execPaths', (p) => { p.skills[0].execPaths = ['x']; }]];
  const missed = muts.filter(([, f]) => { const p = c(pin); f(p); return compare(p, out, lock).length === 0; }).map(([n]) => n);
  const o2 = c(out); o2[s0].gitTree = '0'.repeat(40);
  if (compare(pin, o2, lock).indexOf(s0 + ': lockMatch') < 0) missed.push('lockMatch');
  return { mutations: muts.length + 1, detected: muts.length + 1 - missed.length, missed };
}
/** Full comparison report, same shape as pin-digest.cjs --compare. */
export function compareReport(root, lockFile, pin) {
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')), out = digestAll(root, lock), diffs = compare(pin, out, lock);
  return { compared: pin.skills.length, lockEntries: Object.values(lock.skills).filter((v) => v.source === PIN_SOURCE).length, lockVersion: lock.version, commit: pin.commit,
    lockMatch: pin.skills.filter((s) => out[s.name] && out[s.name].lockMatch).length, diffs, selfTest: selfTest(pin, out, lock) };
}
/** Drift (RO-09): a canonical tree that differs from the pinned gitTree or treeSha256. Unreadable trees are inconclusive, never verified. */
export function drift(pin, root, names) {
  const res = { drift: [], inconclusive: [] };
  for (const n of names) {
    const s = pin.skills.find((x) => x.name === n);
    if (!s) continue;
    try {
      const d = digestSkill(path.join(root, n), { execPaths: s.execPaths });
      if (d.gitTree !== s.gitTree || d.treeSha256 !== s.treeSha256) res.drift.push(n);
    } catch { res.inconclusive.push(n); }
  }
  return res;
}
export const pinNames = (pin) => pin.skills.map((s) => s.name);
/** v3.8.1 (Windows only): the names in a folder that are directory junctions, in small letters. Read-only: cmd.exe lists the links of the folder and gives each its
 *  kind. No text of a user is on the command line, no AutoRun (/d) and no DIRCMD; <JUNCTION> is the same word in every language of Windows. An error gives no name. */
export function junctionNames(dir) {
  const root = process.env.SystemRoot || 'C:\\Windows', r = cp.spawnSync(root + '\\System32\\cmd.exe', ['/d', '/c', 'dir', '/al'], { cwd: dir.replaceAll('/', '\\'), env: { SystemRoot: root }, encoding: 'latin1', windowsHide: true, timeout: 20000, maxBuffer: 1 << 26 });
  return new Set(r.status === 0 ? [...r.stdout.matchAll(/<JUNCTION> +(\S+) \[/g)].map((m) => m[1].toLowerCase()) : []);
}
/** Catalog fields of one skill scan: customCandidates keeps its v3.7.1 name and now holds the personal skills only. */
/** v3.7.3: a candidate whose folder leads into an account folder has no target on the page. */
const pageSkill = ({ hiddenTarget, target, ...x }) => (hiddenTarget ? x : { ...x, target });
const candidates = (scan) => ({ customCandidates: scan.personal.map(pageSkill), systemCandidates: scan.system.map(pageSkill), skillRoots: scan.roots.filter((r) => !r.session || r.state === 'unreadable' || r.truncated).map((r) => ({ path: r.path, state: r.state, canonical: r.canonical, ...(r.truncated ? { truncated: true } : {}) })) });
// v3.7.5: upstream now writes the bundle name "gamedev" into pluginName of every pack skill, so that field alone no longer names a category.
const CATEGORY = /^[a-z0-9][a-z0-9_-]{0,63}$/, NOT_CATEGORY = ['gamedev', 'router', 'constructor'];
const isCategory = (c) => typeof c === 'string' && CATEGORY.test(c) && !NOT_CATEGORY.includes(c);
const CATEGORY_PATH = /^skills\/([a-z0-9][a-z0-9_-]*)\/(?:[a-z0-9][a-z0-9_-]*\/)+SKILL\.md$/;
/** Category of one pack skill: router, then the pin, then the folder in skillPath. pluginName counts only in a lock row without skillPath (older
 *  locks). Anything unusable is 'disciplines'; it never makes the lock unreadable. */
function skillCategory(name, pinned, entry) {
  if (name === 'router') return 'router';
  if (isCategory(pinned?.plugin)) return pinned.plugin;
  const p = entry?.skillPath;
  const c = p === undefined ? entry?.pluginName : typeof p === 'string' && p.endsWith('/' + name + '/SKILL.md') ? CATEGORY_PATH.exec(p)?.[1] : null;
  return isCategory(c) ? c : 'disciplines';
}
/** v3.3 dynamic skill catalog: reads official-source skills from lockFile (if present and on disk) so upstream additions/removals work automatically.
 *  v3.7.2: opts {extraRoots, orcaHome, pins} feed the scan of the skills outside the pack (system and personal candidates).
 *  lockState says whether the lock could be read at all: 'ok', 'missing' (no file) or 'unreadable' (no JSON with a skills object). Without a
 *  readable lock the upstream-added pack skills and the system skills known only by their lock source cannot be told from personal skills. */
export function readLiveSkillCatalog(pin, opts = {}) {
  const root = expandHome(pin?.canonicalRoot || '');
  const lockPath = expandHome(pin?.lockFile || '');
  const src = pin?.source || PIN_SOURCE;
  const pinMap = new Map((pin?.skills || []).map((s) => [s.name, s]));
  const liveEntries = [];
  let liveCommit = '', lockState = 'ok';
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (lock && lock.skills && typeof lock.skills === 'object') {
      for (const [name, entry] of Object.entries(lock.skills)) {
        if (!entry || entry.source !== src || !SKILL_NAME.test(name)) continue; // v3.8.1: one plain folder name, checked before it becomes part of a path
        if (!root || !fs.existsSync(path.join(root, name, 'SKILL.md'))) continue;
        if (!liveCommit && typeof entry.commit === 'string') liveCommit = entry.commit;
        liveEntries.push({
          name,
          category: skillCategory(name, pinMap.get(name), entry),
          installed: true,
          added: !pinMap.has(name),
        });
      }
    } else lockState = 'unreadable';
  } catch (e) { lockState = e && e.code === 'ENOENT' ? 'missing' : 'unreadable'; /* fall back to static pin */ }
  // v3.7.2: skills outside the pack are split into system and personal candidates (skillsets.mjs holds the rule and the scan roots)
  const scanCustom = (officialSet) => scanSkills({ pin, official: [...officialSet, ...pinMap.keys()], extraRoots: opts.extraRoots, orcaHome: opts.orcaHome, ...(opts.pins ? { pins: opts.pins } : {}) });
  liveEntries.sort((a, b) => a.name.localeCompare(b.name));
  if (liveEntries.length > 0) {
    const liveSet = new Set(liveEntries.map((s) => s.name));
    const addedSkills = liveEntries.filter((s) => s.added).map((s) => s.name);
    const removedSkills = (pin?.skills || []).filter((s) => !liveSet.has(s.name)).map((s) => s.name);
    return {
      fromLock: true,
      lockState,
      skills: liveEntries,
      liveSkillNames: liveEntries.map((s) => s.name),
      installedSkills: liveEntries.map((s) => s.name),
      ...candidates(scanCustom(liveSet)),
      liveCommit,
      pinCommit: pin?.commit || '',
      addedSkills,
      removedSkills,
      isUpdated: Boolean((liveCommit && pin?.commit && liveCommit !== pin.commit) || addedSkills.length || removedSkills.length),
    };
  }
  const fallbackSkills = (pin?.skills || []).map((s) => ({
    name: s.name,
    category: skillCategory(s.name, s),
    installed: Boolean(root && fs.existsSync(path.join(root, s.name, 'SKILL.md'))),
    added: false,
  }));
  return {
    fromLock: false,
    lockState,
    skills: fallbackSkills,
    liveSkillNames: [],
    installedSkills: fallbackSkills.filter((s) => s.installed).map((s) => s.name),
    ...candidates(scanCustom(new Set(fallbackSkills.map((s) => s.name)))),
    liveCommit: '',
    pinCommit: pin?.commit || '',
    addedSkills: [],
    removedSkills: [],
    isUpdated: false,
  };
}
