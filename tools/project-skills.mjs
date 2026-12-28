#!/usr/bin/env node
// v3.7.8 project skills for a worker. Read-only. One JSON line on stdout; run it in the assigned workspace.
//   list  --mode-dir <dir>                                                   skills this project may use
//   path  --mode-dir <dir> --skill <name>                                    checked SKILL.md path and hash, right before reading it
//   check --mode-dir <dir> --owner <a,b> [--reviewer <a,b>] [--concept-only]  loadedSkills check; --reviewer is the reviewer's full set
// Exit: 0 answered (also when no project is registered here), 2 check found problems, 3 no document, 4 document or mode unreadable,
//       5 workspace not confirmed, 6 skill not handed out, 64 usage, 70 internal. Every code except 0 and 2 means: use no project skill.
import path from 'node:path';
import { listProjectSkills, projectSkillPath, checkProjectSkills } from './lib/project-scope.mjs';

const EXIT = { 'no-document': 3, 'document-invalid': 4, 'mode-unreadable': 4, 'workspace-unconfirmed': 5, 'workspace-mismatch': 5, 'not-assigned': 6, changed: 6 };
const FLAGS = { list: ['mode-dir'], path: ['mode-dir', 'skill'], check: ['mode-dir', 'owner', 'reviewer', 'concept-only'] };
function parse([cmd, ...rest]) {
  if (!Object.hasOwn(FLAGS, cmd || '')) return null;
  const f = {};
  while (rest.length) {
    const raw = rest.shift(), k = raw.slice(2);
    if (!raw.startsWith('--') || !FLAGS[cmd].includes(k) || Object.hasOwn(f, k)) return null;
    f[k] = k === 'concept-only' ? true : rest.shift();
    if (f[k] === undefined) return null;
  }
  return f['mode-dir'] && (cmd !== 'path' || f.skill) && (cmd !== 'check' || f.owner !== undefined) ? { cmd, f } : null;
}
const names = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
function run(argv) {
  const a = parse(argv);
  if (!a) return [64, { project: null, reason: 'usage', skills: [] }];
  const o = { modeDir: path.resolve(a.f['mode-dir']) };
  if (a.cmd === 'check') {
    const r = checkProjectSkills({ ...o, owner: names(a.f.owner), reviewer: a.f.reviewer === undefined ? null : names(a.f.reviewer), conceptOnly: !!a.f['concept-only'] });
    return [r.findings ? (r.findings.length ? 2 : 0) : EXIT[r.reason], r];
  }
  const r = a.cmd === 'list' ? listProjectSkills(o) : projectSkillPath({ ...o, skill: a.f.skill });
  return [EXIT[r.reason] ?? (a.cmd === 'path' && r.reason ? 6 : 0), r];
}
let out;
// an error text can hold a path of another project, so it is never shown
try { out = run(process.argv.slice(2)); } catch { out = [70, { project: null, reason: 'internal', skills: [] }]; }
process.stdout.write(JSON.stringify(out[1]) + '\n');
process.exitCode = out[0];
