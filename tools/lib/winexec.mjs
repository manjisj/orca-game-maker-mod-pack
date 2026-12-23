// Windows CLI launch (card-v371-wincli-02): find an adapter CLI the way cmd.exe would, without a shell and without the current directory.
// npm installs CLIs as .cmd wrappers (claude.cmd, codex.cmd) that CreateProcess cannot start with shell:false. Only the two exact
// templates written by npm's cmd-shim (7.0.0 and 8.0.0 are identical) are recognised; their bin target is launched directly with argv,
// so no cmd.exe, no quoting and no PATH/cwd lookup of node. Any other wrapper (.bat, a non-npm .cmd, other templates) is never run.
// Names (card-v371-wincli-02 L fix): one surrounding quote pair is stripped; a name with an extension is tried as that exact file first
// (orca.exe stays orca.exe), then with each PATHEXT suffix, like libuv's own search minus the current directory; a name with characters no
// Windows file name can hold is not-found, as before. Containment checks compare canonical (realpath) paths without case folding.
// Bounds: callers keep their own timeout and Node's default 1 MiB maxBuffer per stream; on timeout or overflow Node ends the direct child
// only. A node target's ordinary children end with it (libuv job object); a detached grandchild, or a native target's children, may remain.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const W = path.win32;
/** Caller handles the Orca CLI accepts as --from (v3.7.5 wizard notice): a terminal, a structured worker or a chat session. Format only; Orca decides if it is live. */
export const SENDER = /^(?:term_[0-9a-f-]{32,36}|structworker_[\w-]{8,100}|orca_session_id:[0-9a-f-]{36})$/i;
export const WIN_EXTS = ['.COM', '.EXE', '.BAT', '.CMD'];
const MAX_WRAPPER_BYTES = 4096;
const HEAD = '@ECHO off\nGOTO start\n:find_dp0\nSET dp0=%~dp0\nEXIT /b\n:start\nSETLOCAL\nCALL :find_dp0\n';
// template A: bin with a "#!/usr/bin/env node" shebang; template B: bin without a shebang (a native executable)
const A_PRE = HEAD + '\nIF EXIST "%dp0%\\node.exe" (\n  SET "_prog=%dp0%\\node.exe"\n) ELSE (\n  SET "_prog=node"\n  SET PATHEXT=%PATHEXT:;.JS;=;%\n)\n\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\';
const A_POST = '" %*\n';
const B_PRE = HEAD + '"%dp0%\\';
const B_POST = '"   %*\n';

/** Last value of a case-insensitive env key (a merged {...process.env, ...over} object can hold both Path and PATH; the later one wins). */
export function envGet(env, key) {
  let v;
  for (const k of Object.keys(env || {})) if (k.toUpperCase() === key) v = env[k];
  return v;
}
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isPE = (p) => { let fd; try { fd = fs.openSync(p, 'r'); const b = Buffer.alloc(2); return fs.readSync(fd, b, 0, 2, 0) === 2 && b.toString('latin1') === 'MZ'; } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); } };
/** Drive-rooted (X:\\), UNC (\\\\server\\share) or a long-path form of either (\\\\?\\X:\\, \\\\?\\UNC\\server\\share); never relative, root-relative or C:foo. */
export const driveAbs = (p) => /^[A-Za-z]:[\\/]/.test(p) || /^[\\/]{2}[^\\/?.][^\\/]*[\\/][^\\/]+/.test(p) || /^\\\\\?\\[A-Za-z]:\\/.test(p) || /^\\\\\?\\UNC\\[^\\]+\\[^\\]+/i.test(p);

/** PATH entries in order: one surrounding quote pair stripped; only drive-rooted or UNC entries; never empty, '.', relative or 'C:foo'. */
export function pathDirs(env) {
  const out = [];
  for (let d of String(envGet(env, 'PATH') || '').split(';')) {
    if (d.length >= 2 && d.startsWith('"') && d.endsWith('"')) d = d.slice(1, -1);
    if (d && driveAbs(d)) out.push(d);
  }
  return out;
}
/** PATHEXT order limited to .COM .EXE .BAT .CMD; unset or empty means the cmd.exe default. */
export function pathExts(env) {
  const raw = envGet(env, 'PATHEXT');
  if (raw === undefined || raw === null || String(raw).trim() === '') return WIN_EXTS.slice();
  const out = [];
  for (const e of String(raw).split(';')) { const u = e.trim().toUpperCase(); if (WIN_EXTS.includes(u) && !out.includes(u)) out.push(u); }
  return out;
}
/** The bin target T of an exact npm cmd-shim wrapper text, or null. */
export function parseNpmWrapper(text) {
  if (typeof text !== 'string' || text.length > MAX_WRAPPER_BYTES) return null;
  const s = text.replace(/\r\n/g, '\n');
  if (s.includes('\r')) return null;
  for (const [form, pre, post] of [['A', A_PRE, A_POST], ['B', B_PRE, B_POST]]) {
    if (s.length > pre.length + post.length && s.startsWith(pre) && s.endsWith(post)) {
      const t = s.slice(pre.length, s.length - post.length);
      if (!/["%\n]/.test(t)) return { form, target: t };
    }
  }
  return null;
}
/** child is strictly inside root. No case folding: on a case-sensitive directory node_modules and NODE_MODULES are distinct siblings, so
 *  callers pass canonical paths (fs.realpathSync.native returns the on-disk case of every component) or paths built from one base string. */
export const under = (child, root) => { const r = root.replace(/[\\/]+$/, '') + '\\'; return child.length > r.length && child.startsWith(r); };
/** Validate an npm wrapper's target: node_modules\..., plain segments, a regular file physically inside <shimDir>\node_modules. */
export function npmTarget(shimDir, target, form) {
  if (/[\x00-\x1f"%:*?<>|/]/.test(target)) return null;
  const seg = target.split('\\');
  if (seg[0] !== 'node_modules' || seg.length < 3 || seg.some((x) => x === '' || x === '.' || x === '..' || /[ .]$/.test(x))) return null;
  const root = W.join(shimDir, 'node_modules'), abs = W.join(shimDir, target);
  if (!under(abs, root) || !isFile(abs)) return null;
  let realRoot, realAbs;
  try { realRoot = fs.realpathSync.native(root); realAbs = fs.realpathSync.native(abs); } catch { return null; }
  if (!under(realAbs, realRoot)) return null;
  if (form === 'B' && !/\.(exe|com)$/i.test(abs)) return null;
  return abs;
}
/** Classify one existing file: {plan} for a native exe or a recognised npm wrapper, else {unknown: true}. */
export function classify(file, interp = process.execPath) {
  const ext = W.extname(file).toUpperCase();
  if (ext === '.EXE' || ext === '.COM') return { plan: [file] };
  if (ext === '.BAT') return { unknown: true };
  // an explicitly named file with another extension: CreateProcess runs it if it is a PE image (MZ), as spawnSync always did
  if (ext !== '.CMD') return isPE(file) ? { plan: [file] } : { unknown: true };
  let text;
  try { if (fs.statSync(file).size > MAX_WRAPPER_BYTES) return { unknown: true }; text = fs.readFileSync(file, 'utf8'); } catch { return { unknown: true }; }
  const w = parseNpmWrapper(text);
  if (!w) return { unknown: true };
  const dir = W.dirname(file), abs = npmTarget(dir, w.target, w.form);
  if (!abs) return { unknown: true };
  if (w.form === 'B') return { plan: [abs] };
  const local = W.join(dir, 'node.exe');
  return { plan: [isFile(local) ? local : interp, abs] };
}
/** Launch plan for a command name: {plan, file} | {notFound: true} | {error}. Bare names walk PATH x PATHEXT; a path must be absolute. */
export function resolveWin(name, env, interp = process.execPath) {
  let n = String(name || '');
  if (n.length >= 2 && n.startsWith('"') && n.endsWith('"')) n = n.slice(1, -1);
  const unknown = [];
  const consider = (f) => { if (!isFile(f)) return null; const c = classify(f, interp); if (c.plan) return { plan: c.plan, file: f }; unknown.push(f); return null; };
  if (!n) return { error: 'invalid command name' };
  const longForm = /^\\\\\?\\/.test(n);
  // no Windows file can have these characters in its name (a quote left after one stripped pair, wildcards, pipes, controls): not found
  if (/[\x00-\x1f"*<>|]/.test(n) || /\?/.test(longForm ? n.slice(4) : n)) return { notFound: true };
  const exts = pathExts(env);
  // exact file first when the name has an extension (orca.exe, claude.cmd, x.v2), then each PATHEXT suffix appended
  const names = (base) => [...(W.extname(base) ? [base] : []), ...exts.map((e) => base + e.toLowerCase())];
  if (/[\\/]/.test(n) || /^[A-Za-z]:/.test(n)) {
    if (!driveAbs(n)) return { error: 'relative command path refused (no current-directory lookup): ' + n.slice(0, 200) };
    for (const f of names(n)) { const r = consider(f); if (r) return r; }
  } else {
    for (const d of pathDirs(env)) for (const f of names(n)) { const r = consider(W.join(d, f)); if (r) return r; }
  }
  if (unknown.length) return { error: 'unsupported Windows wrapper ' + unknown[0].slice(0, 300) };
  return { notFound: true };
}
/** spawnSync with a resolved Windows launch plan. Returns spawnSync's result shape; an unresolved name gives error.code ENOENT
 *  (not found) or EWRAPPER (only unsupported wrappers or a refused path), never a process. */
export function spawnCliSync(cmd, args, opts = {}) {
  const env = opts.env || process.env;
  const L = resolveWin(cmd, env);
  if (!L.plan) {
    const e = L.notFound ? Object.assign(new Error('spawnSync ' + cmd + ' ENOENT'), { code: 'ENOENT' }) : Object.assign(new Error(L.error), { code: 'EWRAPPER' });
    return { pid: 0, status: null, signal: null, stdout: '', stderr: '', output: [null, '', ''], error: e };
  }
  return spawnSync(L.plan[0], [...L.plan.slice(1), ...args], { ...opts, shell: false });
}
/** probe runner result for argv on Windows: {kind:'exit'|'timeout'|'not-found'|'spawn-error', ...}; spawn-error may carry detail. */
export function runCli(argv, { timeoutMs, env }) {
  const t0 = Date.now();
  const r = spawnCliSync(argv[0], argv.slice(1), { timeout: timeoutMs, env, encoding: 'utf8', windowsHide: true });
  const durationMs = Date.now() - t0;
  if (r.error && r.error.code === 'ETIMEDOUT') return { kind: 'timeout', durationMs };
  if (r.error && r.error.code === 'ENOENT') return { kind: 'not-found', durationMs };
  if (r.error) return { kind: 'spawn-error', durationMs, ...(r.error.code === 'EWRAPPER' ? { detail: r.error.message.slice(0, 400) } : {}) };
  return { kind: 'exit', exitCode: r.status, stdout: r.stdout || '', stderr: r.stderr || '', durationMs };
}
