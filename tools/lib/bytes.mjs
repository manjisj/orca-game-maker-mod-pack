// Byte budgets (ARCHITECTURE.md 3, 7, 8; SCHEMAS.md 1). Everything is measured on exact UTF-8 bytes, never characters.
export const PLAYBOOK_MAX_BYTES = 10240;
export const PLAYBOOK_TARGET_BYTES = 8800;
export const SKILL_MAX = { 'art-style-ladder': 4096, 'planning-content-ko': 4096, 'review-verdict': 3072, entry: 1536 };
export const QUICK_COMMAND_MAX = 1024;
export const SUMMARY_MAX = 16000;
export const UNIQUE_SKILLS = ['art-style-ladder', 'planning-content-ko', 'review-verdict'];

export const utf8Bytes = (s) => (Buffer.isBuffer(s) ? s.length : Buffer.byteLength(s, 'utf8'));
export const hasBom = (b) => (Buffer.isBuffer(b) ? b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf : b.charCodeAt(0) === 0xfeff);
/** Installed bytes are LF-only: CRLF sources are normalized before measuring (T-BY-04). */
export const toLf = (s) => s.replace(/\r\n/g, '\n');

/** Findings for one shipped text file. kind: 'playbook' | skill name | 'entry' | 'quick'. */
export function budgetFindings(kind, content, path = kind) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const f = [];
  if (hasBom(buf)) f.push({ code: 'E11.bom', class: 'ERROR', message: 'byte order mark is not allowed', path });
  const n = buf.length;
  if (kind === 'playbook') {
    if (n > PLAYBOOK_MAX_BYTES) f.push({ code: 'E10.playbook-bytes', class: 'ERROR', message: 'PLAYBOOK.md is ' + n + ' UTF-8 bytes (hard limit ' + PLAYBOOK_MAX_BYTES + ')', path });
    else if (n > PLAYBOOK_TARGET_BYTES) f.push({ code: 'I10.playbook-target', class: 'INFO', message: 'PLAYBOOK.md is ' + n + ' bytes (target ' + PLAYBOOK_TARGET_BYTES + ')', path });
  } else {
    const max = kind === 'quick' ? QUICK_COMMAND_MAX : SKILL_MAX[kind];
    if (max === undefined) throw new Error('unknown budget kind ' + kind);
    if (n > max) f.push({ code: 'E10.skill-bytes', class: 'ERROR', message: kind + ' is ' + n + ' UTF-8 bytes (limit ' + max + ')', path });
  }
  return f;
}
