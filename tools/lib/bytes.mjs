// Byte budgets (ARCHITECTURE.md 3, 7, 8; SCHEMAS.md 1). Everything is measured on exact UTF-8 bytes, never characters.
export const PLAYBOOK_MAX_BYTES = 10240;
export const PLAYBOOK_TARGET_BYTES = 8800;
// v3.7.2 (BL-1b): an installed PLAYBOOK over PLAYBOOK_MAX_BYTES only warns (W5.playbook-bytes); this large safety cap still blocks. The shipped template and the
// default, real-shape and worst-case renders keep the hard PLAYBOOK_MAX_BYTES (build-pack, tests).
export const PLAYBOOK_INSTALL_CAP = 32768;
export const SKILL_MAX = { 'art-style-ladder': 4096, 'planning-content-ko': 4096, 'review-verdict': 3072, 'worker-routing': 4096, 'mode-settings': 1536, entry: 1536 };
/** v3.7.2: installed-skill safety cap: a rendered mode skill over its SKILL_MAX only warns (W5.skill-bytes) up to this size. */
export const SKILL_INSTALL_CAP = 8192;
export const QUICK_COMMAND_MAX = 1024;
/** Display only (UTF-16 units): the longest full approval page before the grouped form, and one page of CLI details. Never a reason to refuse a plan. */
export const SUMMARY_MAX = 16000;
export const UNIQUE_SKILLS = ['art-style-ladder', 'planning-content-ko', 'review-verdict', 'worker-routing', 'mode-settings'];
// v3.7.2 (BL-1a): mode skills that are templates (filled per install by render.mjs renderModeSkill) and carry PACK_MARKER. They are new in 3.7.2, so an
// installed mode folder of an older pack may already hold a user's file at their path: plan.mjs packFileFindings blocks before any write unless the
// file carries the marker at its declared position.
export const RENDERED_SKILLS = ['worker-routing', 'mode-settings'];
export const PACK_MARKER = '<!-- gmmp-pack-file v1: written by GMMP; the next install replaces edits and keeps a backup -->';
/** True when the text (BOM removed, CRLF/CR normalised to LF) opens with YAML front matter and the line right after its closing --- is exactly
 *  PACK_MARKER. A marker anywhere else, a partial marker or a file without front matter is not a pack file. */
export function hasPackMarker(content) {
  const s = (Buffer.isBuffer(content) ? content.toString('utf8') : String(content)).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const L = s.split('\n');
  if (L[0] !== '---') return false;
  const end = L.indexOf('---', 1);
  return end > 0 && L[end + 1] === PACK_MARKER;
}

export const utf8Bytes = (s) => (Buffer.isBuffer(s) ? s.length : Buffer.byteLength(s, 'utf8'));
export const hasBom = (b) => (Buffer.isBuffer(b) ? b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf : b.charCodeAt(0) === 0xfeff);
/** Installed bytes are LF-only: CRLF sources are normalized before measuring (T-BY-04). */
export const toLf = (s) => s.replace(/\r\n/g, '\n');

/** Findings for one shipped text file. kind: 'playbook' | skill name | 'entry' | 'quick'. opts.installed (plan, install verify, validate): a
 *  PLAYBOOK over the hard limit warns (W5.playbook-bytes) up to PLAYBOOK_INSTALL_CAP and a rendered mode skill over its limit warns up to SKILL_INSTALL_CAP. */
export function budgetFindings(kind, content, path = kind, opts = {}) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const f = [];
  if (hasBom(buf)) f.push({ code: 'E11.bom', class: 'ERROR', message: 'byte order mark is not allowed', path });
  const n = buf.length;
  if (kind === 'playbook') {
    if (opts.installed && n > PLAYBOOK_INSTALL_CAP) f.push({ code: 'E10.playbook-bytes', class: 'ERROR', message: 'PLAYBOOK.md is ' + n + ' UTF-8 bytes (safety cap ' + PLAYBOOK_INSTALL_CAP + '): remove extra tracks or shorten their names and scopes', path });
    else if (opts.installed && n > PLAYBOOK_MAX_BYTES) f.push({ code: 'W5.playbook-bytes', class: 'WARN', message: 'PLAYBOOK.md is ' + n + ' UTF-8 bytes (target ' + PLAYBOOK_MAX_BYTES + '); it installs, but the coordinator reads more: shorten extra-track names and scopes or remove unused extra tracks / 진행 지침이 권장 크기보다 큽니다. 설치는 진행됩니다. 추가 트랙 이름·범위 문구를 줄이거나 쓰지 않는 추가 트랙을 지우세요.', path });
    else if (n > PLAYBOOK_MAX_BYTES) f.push({ code: 'E10.playbook-bytes', class: 'ERROR', message: 'PLAYBOOK.md is ' + n + ' UTF-8 bytes (hard limit ' + PLAYBOOK_MAX_BYTES + ')', path });
    else if (n > PLAYBOOK_TARGET_BYTES) f.push({ code: 'I10.playbook-target', class: 'INFO', message: 'PLAYBOOK.md is ' + n + ' bytes (target ' + PLAYBOOK_TARGET_BYTES + ')', path });
  } else {
    const max = kind === 'quick' ? QUICK_COMMAND_MAX : SKILL_MAX[kind];
    if (max === undefined) throw new Error('unknown budget kind ' + kind);
    if (opts.installed && RENDERED_SKILLS.includes(kind) && n > max && n <= SKILL_INSTALL_CAP) f.push({ code: 'W5.skill-bytes', class: 'WARN', message: kind + ' is ' + n + ' UTF-8 bytes (target ' + max + '); it installs: switch off personal or system skills that are not needed / 작업자용 스킬이 권장 크기보다 큽니다. 설치는 진행됩니다. 필요 없는 개인·시스템 스킬을 끄세요.', path });
    else if (n > max) f.push({ code: 'E10.skill-bytes', class: 'ERROR', message: kind + ' is ' + n + ' UTF-8 bytes (limit ' + (opts.installed && RENDERED_SKILLS.includes(kind) ? SKILL_INSTALL_CAP : max) + ')', path });
  }
  return f;
}
