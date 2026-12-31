#!/usr/bin/env node
// Deterministic pack builder: node build-pack.mjs --output <cand>/out  (also: node tools/cli.mjs build-pack --output ...).
// Validates the payload (budgets, BOM, template schema and v3.2 packVersion, pin consistency, reserved names, v3.1 recommendation baseline E15.baseline, and
// non-duplication: no 160-byte window of a pinned external skill body appears in shipped text), then copies the release files into
// <output>/gmmp-v3-<version>/ with manifest.json (per-file sha256 + treeSha256). Unchanged files are not rewritten.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { removeTreeNoFollow } from './tools/lib/fsx.mjs';
import { withGuard } from './tools/lib/guard.mjs';
import { sha256Buf, sha256, hashCanonical, byUtf8 } from './tools/lib/canonical-json.mjs';
import { budgetFindings, hasBom, UNIQUE_SKILLS, RENDERED_SKILLS, hasPackMarker } from './tools/lib/bytes.mjs';
import { check, schemaDir } from './tools/lib/schema-lite.mjs';
import { renderPlaybook, renderEntry, renderQuick, renderModeSkill } from './tools/lib/render.mjs';
import { SYSTEM_NAMES } from './tools/lib/skillsets.mjs';
import { TOOL } from './tools/lib/plan.mjs';
import { baselineCheck } from './tools/lib/recommend.mjs';
import { checkOutput, isCandidateMode, TOOL_ROOT, expandHome, isAbs, fwd, cmpKey, lexists, physical, joinP, parentOf } from './tools/lib/paths.mjs';
import { parseVersion, compareVersions } from './tools/lib/update-check.mjs';

const ROOT = TOOL_ROOT;
const TEXT = /\.(md|mjs|js|json|txt|html|css|svg|ts|tsx)$/;
function listFiles(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = (base ? base + '/' : '') + e.name;
    if (e.isDirectory()) out.push(...listFiles(path.join(dir, e.name), rel).map((r) => r));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}
// v3.8.0: the Orca plugin ships without its tests and the scenes that only "orca plugin check" and "plugin shot" draw
const PLUGIN_DEV = /^test\/|(?:^|\/)[^/]*\.(?:check|test)\.(?:[cm]?[jt]sx?)$/, PLUGIN_SHARED = ['canonical-json', 'fsx', 'guard', 'mode-runtime', 'paths', 'schema-lite', 'update-check'];
/** Release file set: [packPath, sourcePath]. */
export function releaseFiles() {
  const f = [['README.md', 'README.md'], ['SKILL.md', 'SKILL.md'], ['UPDATE.md', 'UPDATE.md'], ['build-pack.mjs', 'build-pack.mjs']];
  for (const r of listFiles('payload')) f.push(['payload/' + r, 'payload/' + r]);
  for (const r of listFiles('skills')) f.push(['skills/' + r, 'skills/' + r]);
  for (const r of listFiles('tools')) f.push(['tools/' + r, 'tools/' + r]);
  for (const r of listFiles('orca-plugin')) if (!PLUGIN_DEV.test(r)) f.push(['orca-plugin/' + r, 'orca-plugin/' + r]);
  const sd = path.relative(ROOT, schemaDir()).split(path.sep).join('/');
  for (const r of fs.readdirSync(schemaDir()).filter((n) => n.endsWith('.json')).sort()) f.push(['schemas/' + r, sd + '/' + r]);
  return f.sort((a, b) => byUtf8(a[0], b[0]));
}
/** E15.baseline findings for the raw recommendation-baseline.json bytes (Gate 3 r2 #4): malformed JSON, null, a primitive, an array or {} is
 *  always a structured ERROR finding (build-pack BLOCK, exit 2), never accepted and never a thrown exception. */
export function baselineFindings(buf) {
  let bl;
  try { bl = JSON.parse(buf.toString('utf8')); } catch (e) { return [{ code: 'E15.baseline', class: 'ERROR', message: ('recommendation-baseline.json unreadable: ' + String(e.message)).slice(0, 400) }]; }
  return [...check('recommendation-baseline', bl).map((x) => 'schema ' + x), ...baselineCheck(bl)].map((m) => ({ code: 'E15.baseline', class: 'ERROR', message: ('recommendation-baseline.json: ' + m).slice(0, 400) }));
}
/** v3.8.0 checks of the Orca plugin and of every shipped name. rd reads a file of the source, names are the shipped paths. */
export function pluginFindings(rd, names) {
  const F = [], bad = (code, message, p) => F.push({ code, class: 'ERROR', message, path: p });
  // build-pack.mjs --adopt of every released pack refuses such a name, so a pack that holds one could never be installed as an update
  for (const p of names) if (p.split('/').some((s) => s.startsWith('.'))) bad('E11.dot-name', 'a shipped name starts with a dot', p);
  const own = names.filter((p) => p.startsWith('orca-plugin/'));
  for (const p of own) if (TEXT.test(p) && rd(p).includes(13)) bad('E11.cr', 'plugin files must use LF', p);
  for (const n of PLUGIN_SHARED) { const p = 'orca-plugin/src/' + n + '.mjs'; if (!own.includes(p) || !rd(p).equals(rd('tools/lib/' + n + '.mjs'))) bad('E11.plugin-copy', 'differs from tools/lib/' + n + '.mjs', p); }
  let v = null; try { v = JSON.parse(rd('orca-plugin/orca-plugin.json').toString('utf8')).version; } catch { /* reported on the next line */ }
  if (v !== TOOL.version || !rd('orca-plugin/src/protocol.ts').includes("PLUGIN_VERSION = '" + TOOL.version + "'\n")) bad('E00.plugin-version', 'the plugin is not of version ' + TOOL.version, 'orca-plugin/orca-plugin.json');
  return F;
}
/** Payload checks shared by build-pack and validate (exit 2 on any ERROR). opts.baselineBuf replaces the payload baseline bytes (regression tests only). */
export function validatePayload(opts = {}) {
  const F = [], rd = (r) => fs.readFileSync(path.join(ROOT, r));
  for (const [p, s] of releaseFiles()) if (TEXT.test(p) && hasBom(rd(s))) F.push({ code: 'E11.bom', class: 'ERROR', message: 'byte order mark', path: p });
  F.push(...pluginFindings(rd, releaseFiles().map(([p]) => p)));
  const ui=rd('payload/wizard-ui.html');
  if(ui.length>=131072)F.push({class:'ERROR',code:'E10.wizard-ui-bytes',message:'wizard UI exceeds 131071 bytes'});
  if(ui.includes(13))F.push({class:'ERROR',code:'E10.wizard-ui-cr',message:'wizard UI must use LF'});
  const tpl = JSON.parse(rd('payload/config.template.json').toString('utf8'));
  const ce = check('config', tpl);
  if (ce.length) F.push({ code: 'E00.config-schema', class: 'ERROR', message: ('config.template.json: ' + ce.slice(0, 3).join('; ')).slice(0, 400) });
  const pin = JSON.parse(rd('payload/external-skills.pin.json').toString('utf8'));
  if (tpl.externalSkills && tpl.externalSkills.pinSha256 !== hashCanonical(pin)) F.push({ code: 'E08.pin-sha', class: 'ERROR', message: 'template pinSha256 differs from the payload pin' });
  const names = pin.skills.map((s) => s.name);
  for (const u of [...UNIQUE_SKILLS, tpl.mode.id]) if (names.includes(u)) F.push({ code: 'B4.reserved-name', class: 'BLOCK', message: u + ' equals a pinned external skill name' });
  F.push(...budgetFindings('playbook', rd('payload/PLAYBOOK.md'), 'payload/PLAYBOOK.md'));
  // v3.7.2: the shipped page is budgeted with the line a default install gets (every known system skill on, no personal skill)
  F.push(...budgetFindings('playbook', Buffer.from(renderPlaybook(rd('payload/PLAYBOOK.md').toString('utf8'), tpl, { system: SYSTEM_NAMES, personal: [], personalFirst: true }), 'utf8'), 'rendered PLAYBOOK.md'));
  const longDir = 'C:/Users/abcdefghijklmnopqrst/.orca/' + 'x'.repeat(32);
  F.push(...budgetFindings('entry', Buffer.from(renderEntry(rd('payload/entry-skill.template.md').toString('utf8'), tpl, longDir), 'utf8'), 'rendered entry stub (long path)'));
  F.push(...budgetFindings('quick', Buffer.from(renderQuick(rd('payload/prompts/quick-command.txt').toString('utf8'), tpl), 'utf8'), 'rendered quick command'));
  for (const u of UNIQUE_SKILLS) F.push(...budgetFindings(u, rd('skills/' + u + '/SKILL.md'), 'skills/' + u + '/SKILL.md'));
  // v3.7.2 (BL-1a): the templated mode skills carry PACK_MARKER and stay within their hard limit when rendered with a long mode path and the default skill line
  for (const u of RENDERED_SKILLS) {
    if (!hasPackMarker(rd('skills/' + u + '/SKILL.md'))) F.push({ code: 'E10.pack-marker', class: 'ERROR', message: 'skills/' + u + '/SKILL.md lacks the pack marker right after its front matter' });
    F.push(...budgetFindings(u, Buffer.from(renderModeSkill(rd('skills/' + u + '/SKILL.md').toString('utf8'), tpl, longDir, { system: SYSTEM_NAMES, personal: [], personalFirst: true }), 'utf8'), 'rendered skills/' + u + '/SKILL.md (long path)'));
  }
  if (rd('README.md').length > 4096) F.push({ code: 'E10.readme-bytes', class: 'ERROR', message: 'README.md over 4,096 bytes' });
  if (rd('SKILL.md').length > 6144) F.push({ code: 'E10.skill-bytes', class: 'ERROR', message: 'SKILL.md over 6,144 bytes' });
  // v3.7 (PLAN-r6 3): the session update procedure is shipped at the pack root and stays small; v3.7.1 adds the major-version rule (3,300)
  if (rd('UPDATE.md').length > 3300) F.push({ code: 'E10.update-bytes', class: 'ERROR', message: 'UPDATE.md over 3,300 bytes' });
  // v3.1 (V31_PLAN 2.1, 4.5): the payload recommendation baseline must be schema-valid and pass the cross-checks (E15.baseline)
  F.push(...baselineFindings(opts.baselineBuf || rd('payload/recommendation-baseline.json')));
  if (tpl.schemaVersion !== 3) F.push({ code: 'E00.config-version', class: 'ERROR', message: 'config.template.json must be schemaVersion 3' });
  // v3.3: the template packVersion is a 3.3.x version equal to the tool version, and the template carries no backupPolicy
  if (typeof tpl.packVersion !== 'string' || !/^3\.8\.\d+(-[0-9A-Za-z.-]+)?$/.test(tpl.packVersion) || tpl.packVersion !== TOOL.version) F.push({ code: 'E00.pack-version', class: 'ERROR', message: 'config.template.json packVersion ' + tpl.packVersion + ' is not the tool version ' + TOOL.version });
  if (tpl.backupPolicy !== undefined) F.push({ code: 'E00.config-schema', class: 'ERROR', message: 'config.template.json must not carry a backupPolicy (engine default: no cap)' });
  // RO-01 non-duplication: no 160-byte window of a pinned external SKILL.md body (read-only canonical root) appears in any shipped text file
  const nd = nonDuplication(pin, releaseFiles().filter(([p]) => TEXT.test(p)).map(([p, s]) => [p, rd(s)]));
  for (const h of nd.hits) F.push({ code: 'E16.external-copy', class: 'ERROR', message: h.file + ' shares a ' + WINDOW + '-byte window with pinned skill ' + h.skill, path: h.file });
  if (!nd.scanned) F.push({ code: 'I16.non-duplication-skipped', class: 'INFO', message: 'pinned external skill bodies not readable at ' + pin.canonicalRoot + '; non-duplication not checked' });
  return F;
}
export const WINDOW = 160;
const toLfBuf = (b) => Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
/** Rolling-hash scan (two 31-bit polynomial hashes, every hit confirmed by a byte compare). Returns {scanned, skills, hits:[{file, skill}]}. */
export function nonDuplication(pin, shipped, W = WINDOW) {
  const src = [];
  for (const s of pin.skills) { try { src.push([s.name, toLfBuf(fs.readFileSync(path.join(expandHome(pin.canonicalRoot), s.name, 'SKILL.md')))]); } catch { /* unreadable: counted below */ } }
  if (!src.length) return { scanned: false, skills: 0, hits: [] };
  const M1 = 2147483629, M2 = 2147483587, B1 = 257, B2 = 263;
  const powOf = (B, M) => { let p = 1; for (let i = 0; i < W - 1; i++) p = (p * B) % M; return p; };
  const P1 = powOf(B1, M1), P2 = powOf(B2, M2);
  const windows = (buf, cb) => { if (buf.length < W) return; let h1 = 0, h2 = 0; for (let i = 0; i < W; i++) { h1 = (h1 * B1 + buf[i]) % M1; h2 = (h2 * B2 + buf[i]) % M2; } cb(h1 + ':' + h2, 0);
    for (let i = W; i < buf.length; i++) { h1 = ((h1 - (buf[i - W] * P1) % M1 + M1) * B1 + buf[i]) % M1; h2 = ((h2 - (buf[i - W] * P2) % M2 + M2) * B2 + buf[i]) % M2; cb(h1 + ':' + h2, i - W + 1); } };
  const seen = new Map();
  src.forEach(([, b], si) => windows(b, (k, pos) => { if (!seen.has(k)) seen.set(k, [si, pos]); }));
  const hits = [];
  for (const [file, raw] of shipped) {
    const b = toLfBuf(raw);
    let hit = null;
    windows(b, (k, pos) => { if (hit) return; const s = seen.get(k); if (s && src[s[0]][1].subarray(s[1], s[1] + W).equals(b.subarray(pos, pos + W))) hit = src[s[0]][0]; });
    if (hit) hits.push({ file, skill: hit });
  }
  return { scanned: true, skills: src.length, hits };
}
const NATIVE_IO = { platform: process.platform === 'win32' ? 'win32' : 'posix', mkdir: (p) => fs.mkdirSync(p), rename: (a, b) => fs.renameSync(a, b) };
/** No-replace directory placement (review r3, pack publication). rename(2) on POSIX silently replaces an existing EMPTY directory, so the
 *  target is first reserved with an exclusive mkdir, which fails with EEXIST for any competing entry, empty or not. Right before the swap
 *  the reservation's identity (dev, inode, still an empty real directory) is re-checked; the rename can then replace only our own empty
 *  reservation. On win32 a directory rename never replaces an existing directory, so the reservation is removed first and the rename
 *  itself refuses any competitor. A failure leaves no reservation behind when it is still ours, and never touches a competitor.
 *  io and beforeSwap are in-process test seams (io simulates POSIX rename on win32); the CLI never passes them. */
export function placeDirNoReplace(src, dest, io = NATIVE_IO, beforeSwap = null) {
  io.mkdir(dest);
  const res = fs.lstatSync(dest, { bigint: true });
  const ours = () => { try { const s = fs.lstatSync(dest, { bigint: true }); return s.isDirectory() && !s.isSymbolicLink() && s.dev === res.dev && s.ino === res.ino && fs.readdirSync(dest).length === 0; } catch { return false; } };
  try {
    if (beforeSwap) beforeSwap({ src, dest });
    if (!ours()) throw Object.assign(new Error('a competing entry replaced the reservation at ' + dest + ' (preserved)'), { code: 'ECOMPETE' });
    if (io.platform === 'win32') fs.rmdirSync(dest);
    io.rename(src, dest);
  } catch (e) { if (e.code !== 'ECOMPETE' && ours()) { try { fs.rmdirSync(dest); } catch { /* left as an empty reservation */ } } throw e; }
}
/** Build into a fresh, exclusively created staging folder under the guarded output, verify it, then publish it by directory rename.
 *  A reused destination is compared exactly (file set, sizes, hashes, no links); anything else is replaced as a whole, so a nested
 *  alias or a stray file in an old output is never written through and never survives. */
export function buildPack(outDir, opts = {}) {
  const F = validatePayload({ baselineBuf: opts.baselineBuf });
  if (F.some((f) => f.class === 'ERROR' || f.class === 'BLOCK')) return { status: 'BLOCK', exitCode: 2, findings: F, data: {} };
  const g = checkOutput(outDir);
  if (g.error) return { status: 'USAGE', exitCode: 64, findings: [{ code: 'E00.usage', class: 'ERROR', message: g.error }], data: {} };
  const out = g.path, name = 'gmmp-v3-' + TOOL.version, dest = out + '/' + name;
  fs.mkdirSync(out, { recursive: true });
  const stg = out + '/.gmmp-build-' + crypto.randomBytes(6).toString('hex');
  const sg = checkOutput(stg);
  if (sg.error) return { status: 'USAGE', exitCode: 64, findings: [{ code: 'E00.usage', class: 'ERROR', message: sg.error }], data: {} };
  fs.mkdirSync(stg);
  const files = [];
  try {
    for (const [rel, src] of releaseFiles()) {
      const b = fs.readFileSync(path.join(ROOT, src)), p = stg + '/' + rel;
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, b, { flag: 'wx' });
      files.push({ path: rel, sha256: sha256Buf(b), bytes: b.length });
    }
    const treeSha256 = sha256(files.map((f) => f.path + '\0' + f.sha256 + '\n').join(''));
    const manifest = { tool: TOOL.name, version: TOOL.version, status: isCandidateMode() ? 'UNACCEPTED candidate' : 'ACCEPTED release', fileCount: files.length, treeSha256, files };
    fs.writeFileSync(stg + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    const bad = verifyPack(stg);
    if (bad.length) throw new Error('staged pack failed verification: ' + bad.slice(0, 3).join('; '));
    // review r3 (publication): the whole compare, move-aside, publish and restore sequence runs under one exclusive per-output guard
    // (<output>/.gmmp-publish.guard), and every directory placement is no-replace (placeDirNoReplace), so neither a second build-pack nor a
    // competing empty or non-empty directory at the public path is ever silently replaced, during publication or during restoration.
    const H = opts.hooks || {}, io = opts.io || NATIVE_IO;
    const pub = () => {
      let written = files.length + 1, st = null;
      try { st = fs.lstatSync(dest); } catch { /* absent */ }
      if (st && st.isDirectory() && !st.isSymbolicLink() && verifyPack(dest).length === 0 && fs.readFileSync(dest + '/manifest.json').equals(fs.readFileSync(stg + '/manifest.json'))) {
        removeTreeNoFollow(stg);
        return { written: 0 };
      }
      let old = null;
      if (st) { old = out + '/.gmmp-old-' + crypto.randomBytes(6).toString('hex'); placeDirNoReplace(dest, old, io); }
      try {
        if (H.betweenRenames) H.betweenRenames({ dest, stg, old });
        placeDirNoReplace(stg, dest, io, H.beforeSwap);
      } catch (e) {
        try { removeTreeNoFollow(stg); } catch { /* staging kept; reported by its own name */ }
        if (!old) throw e;
        let restored = false, why = '';
        try {
          if (H.beforeRestore) H.beforeRestore({ dest, old });
          placeDirNoReplace(old, dest, io, H.beforeRestoreSwap);
          restored = true;
        } catch (e2) { why = e2.code === 'EEXIST' || e2.code === 'ECOMPETE' ? 'a competing entry holds the public path and was preserved' : 'restore failed: ' + e2.message; }
        if (restored) return { result: { status: 'ERROR', exitCode: 70, findings: [{ code: 'E50.pack-publish', class: 'ERROR', message: ('publication failed; the previous pack was restored at ' + dest + ': ' + e.message).slice(0, 400) }], data: { output: dest, restored: true } } };
        return { result: { status: 'ERROR', exitCode: 70, findings: [{ code: 'E50.pack-recovery', class: 'ERROR', message: ('publication failed and the previous pack could not be restored (' + why + '); it is kept at ' + old + ': ' + e.message).slice(0, 400), path: old }], data: { output: dest, restored: false, recovery: old } } };
      }
      if (old) removeTreeNoFollow(old);
      return { written };
    };
    let p;
    try { p = withGuard(out + '/.gmmp-publish.guard', pub, { timeoutMs: opts.guardTimeoutMs || 10000 }); }
    catch (e) { if (e.code !== 'EGUARDBUSY' && e.code !== 'EGUARDSTALE') throw e; try { removeTreeNoFollow(stg); } catch { /* */ } return { status: 'ERROR', exitCode: 70, findings: [{ code: 'E50.pack-busy', class: 'ERROR', message: String(e.message).slice(0, 400) }], data: { output: dest } }; }
    if (p.result) return p.result;
    const written = p.written;
    const final = verifyPack(dest);
    if (final.length) return { status: 'ERROR', exitCode: 70, findings: [{ code: 'E50.pack-verify', class: 'ERROR', message: final.slice(0, 5).join('; ') }], data: { output: dest } };
    return { status: 'PASS', exitCode: 0, findings: F, data: { output: dest, fileCount: files.length, treeSha256, written } };
  } catch (e) {
    try { removeTreeNoFollow(stg); } catch { /* best effort */ }
    return { status: 'ERROR', exitCode: 70, findings: [{ code: 'E50.pack-io', class: 'ERROR', message: String(e.message).slice(0, 400) }], data: {} };
  }
}
/** RL-03/T-RL-04: the exact enumerated file set (no extra file, no link), sizes, hashes and tree hash against manifest.json. */
export function verifyPack(dir) {
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { return ['manifest.json: unreadable']; }
  const bad = [], seen = new Map();
  const walk = (d, base) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = base ? base + '/' + e.name : e.name, p = path.join(d, e.name), st = fs.lstatSync(p);
      if (st.isSymbolicLink()) bad.push(rel + ': link');
      else if (st.isDirectory()) walk(p, rel);
      else if (st.isFile()) seen.set(rel, p);
      else bad.push(rel + ': special file');
    }
  };
  walk(dir, '');
  const listed = new Set(m.files.map((f) => f.path));
  for (const rel of seen.keys()) if (rel !== 'manifest.json' && !listed.has(rel)) bad.push(rel + ': extra');
  for (const f of m.files) {
    const p = seen.get(f.path);
    if (!p) { bad.push(f.path + ': missing'); continue; }
    const b = fs.readFileSync(p);
    if (b.length !== f.bytes) bad.push(f.path + ': bytes');
    else if (sha256Buf(b) !== f.sha256) bad.push(f.path + ': sha256');
  }
  if (m.fileCount !== m.files.length) bad.push('fileCount');
  if (sha256(m.files.map((f) => f.path + '\0' + f.sha256 + '\n').join('')) !== m.treeSha256) bad.push('treeSha256');
  return bad;
}
/** v3.7.5 non-git update: copy an unpacked official release (the source archive of tag vX.Y.Z) into a NEW pack folder <parent>/gmmp-v3-X.Y.Z beside
 *  the running pack. Both hashes come from the published release page, never from the archive. Offline: nothing is fetched, nothing from the archive runs,
 *  nothing existing is replaced and the running pack is never written. */
export function adoptRelease(src, { version, manifestSha256, treeSha256, parent = path.dirname(TOOL_ROOT), current = TOOL.version, io = NATIVE_IO, hooks = {} } = {}) {
  const fail = (status, exitCode, code, message) => ({ status, exitCode, findings: [{ code, class: 'ERROR', message: String(message).slice(0, 400) }], data: {} });
  const usage = (m) => fail('USAGE', 64, 'E00.usage', m), block = (code, m) => { throw Object.assign(new Error(m), { finding: code }); };
  const v = /^\d{1,16}\.\d{1,16}\.\d{1,16}$/.test(version ?? '') ? parseVersion(version) : null;
  if (!v || ![manifestSha256, treeSha256].every((h) => /^[a-f0-9]{64}$/.test(h ?? '')) || !isAbs(src)) return usage('--adopt needs an absolute folder, --version X.Y.Z and two 64-digit lowercase hashes');
  const cur = parseVersion(current);
  if (!cur) return usage('the running version is not valid: ' + current);
  if (compareVersions(v, cur) <= 0) return usage('version ' + version + ' is not newer than ' + current);
  const want = fwd(path.join(parent, 'gmmp-v3-' + version)), g = checkOutput(want);
  if (g.error) return usage(g.error);
  const dest = g.path, notice = dest + '-LICENSE', stg = joinP(parentOf(dest), '.gmmp-update-' + crypto.randomBytes(6).toString('hex'));
  let staged = false;
  try {
    if (cmpKey(dest) !== cmpKey(want)) block('E51.update-redirect', 'the parent folder is reached through a link: ' + want);
    if (lexists(dest) || lexists(notice)) block('E51.update-exists', 'already exists, nothing was changed: ' + dest);
    const look = (rel, fn) => { try { return fn(); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') block('E51.update-source', rel + ': missing'); throw e; } }; // source lookups only
    const root = look(src, () => physical(src));
    if (cmpKey(root) !== cmpKey(src) || !look(src, () => fs.lstatSync(root)).isDirectory()) block('E51.update-source', 'the unpacked release is not a plain folder: ' + src);
    const read = (rel, fits) => { // every component is a real folder or file (Windows hides a volume-id junction from lstat: only its real path differs); the size is checked before the bytes are read
      let p = root, st;
      for (const s of rel.split('/')) {
        p = joinP(p, s); st = look(rel, () => fs.lstatSync(p));
        if (st.isSymbolicLink() || cmpKey(fwd(look(rel, () => fs.realpathSync.native(p)))) !== cmpKey(p)) block('E51.update-source', rel + ': link');
      }
      if (!st.isFile() || st.nlink !== 1) block('E51.update-source', rel + ': not a plain file');
      if (!fits(st.size)) block('E51.update-source', rel + ': size');
      return look(rel, () => fs.readFileSync(p));
    };
    const small = (n) => n <= 65536, obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
    const raw = read('manifest.json', small);
    if (sha256Buf(raw) !== manifestSha256) block('E51.update-hash', 'manifest.json differs from the published hash');
    let m = null; try { m = JSON.parse(raw.toString('utf8')); } catch { /* refused on the next line */ }
    if (!obj(m) || m.tool !== TOOL.name || m.version !== version || (m.status !== 'ACCEPTED release' && !isCandidateMode())) block('E51.update-identity', 'manifest.json is not the accepted ' + version + ' release');
    if (!Array.isArray(m.files) || !m.files.length || m.fileCount !== m.files.length || !m.files.every((f) => obj(f) && typeof f.path === 'string' && typeof f.sha256 === 'string' && /^[a-f0-9]{64}$/.test(f.sha256) && Number.isSafeInteger(f.bytes) && f.bytes >= 0)) block('E51.update-identity', 'manifest.json has no valid file list');
    if (m.treeSha256 !== treeSha256 || sha256(m.files.map((f) => f.path + '\0' + f.sha256 + '\n').join('')) !== treeSha256) block('E51.update-hash', 'treeSha256 differs from the published hash');
    const NAME = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))[a-z0-9_-][a-z0-9._-]*(?<!\.)$/i, seen = new Set(['manifest.json']);
    for (const f of m.files) { const k = f.path.toLowerCase(); if (!f.path.split('/').every((s) => NAME.test(s)) || seen.has(k)) block('E51.update-path', 'unsafe or repeated path in manifest.json'); seen.add(k); }
    fs.mkdirSync(stg); staged = true;
    for (const f of m.files) { // the repository root shows the public README; the pack README is stored as PACK-README.md
      const b = read(f.path === 'README.md' && lexists(joinP(root, 'PACK-README.md')) ? 'PACK-README.md' : f.path, (n) => n === f.bytes), p = stg + '/' + f.path;
      fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b, { flag: 'wx' });
    }
    fs.writeFileSync(stg + '/manifest.json', raw, { flag: 'wx' });
    const lic = lexists(joinP(root, 'LICENSE')) ? read('LICENSE', small) : null, bad = verifyPack(stg);
    if (bad.length) block('E51.update-verify', bad.slice(0, 5).join('; '));
    try { placeDirNoReplace(stg, dest, io, hooks.beforeSwap); staged = false; }
    catch (e) { if (e.code === 'EEXIST' || e.code === 'ECOMPETE') block('E51.update-exists', 'appeared during the run and was kept: ' + dest); throw e; }
    const after = verifyPack(dest);
    if (after.length) block('E51.update-verify', 'after publication, do not use ' + dest + ': ' + after.slice(0, 5).join('; '));
    if (lic) fs.writeFileSync(notice, lic, { flag: 'wx' });
    return { status: 'PASS', exitCode: 0, findings: [], data: { output: dest, version, fileCount: m.fileCount, manifestSha256, treeSha256, previous: fwd(TOOL_ROOT) } };
  } catch (e) {
    if (staged) { try { removeTreeNoFollow(stg); } catch { /* own random name, reported by nothing else */ } }
    return e.finding ? fail('BLOCK', 2, e.finding, e.message) : fail('ERROR', 70, 'E51.update-io', e.message);
  }
}
/** RL-03 promotion gate: review and QA verdicts must both be PASS and name the same tree. */
export function promotionCheck({ review, qa, manifest }) {
  const e = [];
  if (review.verdict !== 'PASS' && review.release === 'ACCEPT') e.push('RL03.accept-requires-pass');
  if (review.verdict !== 'PASS') e.push('RL03.review-not-pass');
  if (qa.verdict !== 'PASS') e.push('RL03.qa-not-pass');
  if (review.treeSha256 !== qa.treeSha256) e.push('RL03.tree-mismatch');
  if (manifest && review.treeSha256 !== manifest.treeSha256) e.push('RL03.manifest-mismatch');
  return e;
}
const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
if (process.argv[1] && norm(path.resolve(process.argv[1])) === norm(fileURLToPath(import.meta.url))) {
  const a = process.argv.slice(2), adopt = a[0] === '--adopt', usage = (message) => ({ status: 'USAGE', exitCode: 64, findings: [{ code: 'E00.usage', class: 'ERROR', message }], data: {} });
  let r;
  if (adopt) {
    const exact = a.length === 8 && a[0] === '--adopt' && a[2] === '--version' && a[4] === '--manifest' && a[6] === '--tree';
    r = exact ? adoptRelease(a[1], { version: a[3], manifestSha256: a[5], treeSha256: a[7] }) : usage('expected exactly: --adopt DIR --version X.Y.Z --manifest SHA256 --tree SHA256');
  } else {
    const i = process.argv.indexOf('--output'), o = i > 0 ? checkOutput(process.argv[i + 1] || '') : { error: 'missing --output' };
    r = o.error ? usage(o.error) : buildPack(o.path);
  }
  process.stdout.write(JSON.stringify({ tool: TOOL.name, version: TOOL.version, command: adopt ? 'adopt-release' : 'build-pack', ...r }) + '\n');
  process.exitCode = r.exitCode;
}
