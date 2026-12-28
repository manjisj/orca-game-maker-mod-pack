// Approval page choice, grouped page and full details (card-v373-04 E12). Pure functions of the sealed preimage.
// SUMMARY_MAX only chooses the form of the page and the size of one page of details: no plan is refused or emptied because its page is long.
import { canonical, sha256 } from './canonical-json.mjs';
import { SUMMARY_MAX } from './bytes.mjs';
import { renderSummary, renderCells, skillChoices, linkEntries, renderSkillFolders } from './render.mjs';

// Fixed ranges, not \p{...}: the result must not depend on the Unicode version of the Node.js that seals or verifies.
const BAD = '\\u0000-\\u001f\\u007f-\\u00a0\\u00ad\\u034f\\u061c\\u115f\\u1160\\u1680\\u17b4\\u17b5\\u180b-\\u180f\\u2000-\\u200f\\u2028-\\u202f\\u205f-\\u206f\\u3000\\u3164\\ud800-\\udfff\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff0-\\ufffb\\ufffe\\uffff\\u{1bca0}-\\u{1bca3}\\u{1d173}-\\u{1d17a}\\u{e0000}-\\u{e0fff}';
const RX_JSON = new RegExp('[' + BAD + ']', 'gu'), RX_TEXT = new RegExp('[\\\\‹›' + BAD + ']', 'gu'), RX_FULL = new RegExp('[\\\\‹›{}' + BAD + ']', 'gu');
const hex = (m) => { let o = ''; for (let i = 0; i < m.length; i++) o += '\\u' + m.charCodeAt(i).toString(16).padStart(4, '0'); return o; };
const unit = (m) => (m === '\\' ? '\\\\' : hex(m));
/** Display text: injective; a backslash is doubled and the reference marks are always escaped in a literal. */
export const esc = (s) => String(s).replace(RX_TEXT, unit);
/** Canonical JSON of the original value, then JSON escapes for unsafe characters: JSON.parse gives the original value back. */
export const record = (x) => canonical(x).replace(RX_JSON, hex);
const deep = (v, f) => (typeof v === 'string' ? f(v) : Array.isArray(v) ? v.map((x) => deep(x, f)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [f(k), deep(x, f)])) : v);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const parentOf = (p) => p.slice(0, p.lastIndexOf('/')), leafOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const SPECIAL = /[\s"',;()[\]{}=<>|+×]/;
const token = (raw, shown) => (raw === '' || SPECIAL.test(raw) ? '"' + shown.replaceAll('"', '\\u0022') + '"' : shown);

export const DETAIL_HEAD = '# GMMP 전체 상세 / full details\n- planHash: ';
export const GROUPED_TITLE = '# GMMP 승인 요약 — 묶음 표시 / grouped';
export const RECORDS = '## 원본 기록 / sealed records';
const LISTS = [['L', (p) => p.base.links], ['O', (p) => p.operations], ['E', (p) => p.edits], ['D', (p) => p.derivedChanges], ['F', (p) => p.findings], ['I', (p) => p.inputs]];
const statusOf = (pre) => (pre.findings.some((f) => f.class === 'BLOCK' || f.class === 'ERROR') ? 'BLOCK' : 'READY');
export function renderDetail(pre, planHash) {
  const st = statusOf(pre);
  const full = renderSummary(deep(pre, (s) => s.replace(RX_FULL, unit)), '(묶음 요약 / see the grouped page)', planHash);
  const L = [DETAIL_HEAD + planHash, '- 상태/status: ' + st + (st === 'BLOCK' ? ' (승인 불가 / cannot be approved)' : ''), '', full.trimEnd(), '', RECORDS];
  for (const [k, g] of LISTS) g(pre).forEach((x, i) => L.push(k + (i + 1) + ' ' + record(x)));
  const { operations, edits, derivedChanges, findings, inputs, base, ...rest } = pre, { links, ...restBase } = base;
  L.push('R1 ' + record({ ...rest, base: restBase }));
  return L.join('\n') + '\n';
}
/** Test oracle and reader: the sealed preimage back from the detail text. */
export function parseDetail(text) {
  const out = { L: [], O: [], E: [], D: [], F: [], I: [], R: [] }, at = text.lastIndexOf('\n' + RECORDS + '\n');
  for (const l of text.slice(at + RECORDS.length + 2).split('\n')) if (l) out[l[0]].push(JSON.parse(l.slice(l.indexOf(' ') + 1)));
  const { base, ...r } = out.R[0];
  return { ...r, base: { ...base, links: out.L }, operations: out.O, edits: out.E, derivedChanges: out.D, findings: out.F, inputs: out.I };
}

const SERIES_MIN = 4; // a shorter series of findings stays written out line by line
/** The grouped page, complete at any length: every home, link with its exact target, operation, edit and finding. */
export function renderGrouped(pre, ch, detail) {
  const D = pre.decisions, L = [], ents = linkEntries(pre), linkOp = (o) => o.op === 'link' || o.op === 'unlink';
  const count = (f) => pre.operations.filter(f).length, other = pre.operations.filter((o) => !linkOp(o)), cls = {};
  for (const f of pre.findings) cls[f.class] = (cls[f.class] || 0) + 1;
  // aliases: exact whole path segments only, first definition wins
  const al = new Map(), used = new Map(), put = (p, n) => { if (!al.has(p)) al.set(p, n); };
  const find = (p) => { for (let d = p; d.includes('/'); d = parentOf(d)) if (al.has(d)) return d; return null; };
  [...new Set([...ents.map((e) => parentOf(e.path)), ...D.homes.allowlist.map((h) => h.skillsDir)])].sort(cmp).forEach((p, i) => put(p, 'H' + (i + 1)));
  put(pre.orcaHome + '/' + pre.modeId, 'M'); if (pre.previousModeId) put(pre.orcaHome + '/' + pre.previousModeId, 'P');
  const tc = new Map();
  for (const e of ents) for (const s of [e.prior, ...e.ops.map((o) => o.expected)]) if (s.state === 'link' && s.target.includes('/')) tc.set(parentOf(s.target), (tc.get(parentOf(s.target)) || 0) + 1);
  [...tc].filter(([p, n]) => n > 1 && !find(p)).map(([p]) => p).sort(cmp).forEach((p, i) => put(p, 'T' + (i + 1)));
  const ref = (d) => { used.set(al.get(d), d); return '‹' + al.get(d) + '›'; };
  // a generalised leaf is resolved against its parent folder: an alias that equals the whole target (or only one sibling's target) must not stand for the group
  const pathText = (p0, name = false) => { const p = name ? parentOf(p0) : p0, d = find(p), tail = (d === null ? p : p.slice(d.length)) + (name ? '/' : ''); return token(d === null ? tail : tail || '/', (d === null ? '' : ref(d)) + esc(tail) + (name ? '‹name›' : '')); };
  // short hashes become full ones when two different hashes share the shown prefix
  const pre12 = new Map(), hashes = (s) => [s.sha256, s.treeSha256].filter(Boolean);
  for (const s of [...ents.map((e) => e.prior), ...pre.operations.flatMap((o) => [o.prior, o.expected])]) for (const x of hashes(s)) { const k = x.slice(0, 12); if (!pre12.has(k)) pre12.set(k, new Set()); pre12.get(k).add(x); }
  const sh = (x) => (pre12.get(x.slice(0, 12)).size > 1 ? x : x.slice(0, 12));
  // a plan normally holds one link kind (the platform's); when it holds more, every link shows its own
  const kinds = new Set([...ents.map((e) => e.prior), ...pre.operations.flatMap((o) => [o.prior, o.expected])].filter((s) => s.state === 'link').map((s) => s.linkKind)), kind = (s) => (kinds.size > 1 ? 'link(' + esc(s.linkKind) + ')' : 'link');
  const same = (s, n) => s.state === 'link' && s.target.includes('/') && leafOf(s.target) === n;
  const state = (s, n = null) => (s.state === 'link' ? kind(s) + ' -> ' + pathText(s.target, n !== null && same(s, n)) : s.state === 'file' ? 'file ' + sh(s.sha256) + ' ' + s.bytes + 'B' : s.state === 'dir' ? 'dir ' + sh(s.treeSha256) : s.state === 'other' ? 'other ' + token(s.detail, esc(s.detail)) : s.state);
  // grouping keys are the original structured states; only a target leaf equal to the link name is generalised
  const norm = (s, n) => (same(s, n) ? { ...s, target: [parentOf(s.target)] } : s);
  const sets = new Map(), setOf = (ns) => { const k = canonical(ns); if (!sets.has(k)) sets.set(k, { ns, c: 0, i: sets.size }); sets.get(k).c++; return '\u0001' + sets.get(k).i + '\u0002'; };
  const G = new Map();
  for (const e of ents) {
    const n = leafOf(e.path), ops = e.ops.map((o) => o.op);
    const r = ops.includes('unlink') ? (ops.includes('link') ? 1 : 0) : e.ownership === 'foreign' ? 2 : ops.length ? 3 : e.prior.state === 'link' && /^(shared-canonical|this-mode)$/.test(e.ownership) ? 5 : 4;
    const k = canonical([parentOf(e.path), r, e.ownership, norm(e.prior, n), e.ops.map((o) => [o.op, norm(o.prior, n), norm(o.expected, n)])]);
    if (!G.has(k)) G.set(k, { h: parentOf(e.path), r, e, n, ns: [], sig: canonical(JSON.parse(k).slice(1)) });
    G.get(k).ns.push(n);
  }
  const MG = new Map();
  for (const g of G.values()) { g.ns.sort(cmp); const k = canonical([g.sig, g.ns]); if (!MG.has(k)) MG.set(k, { ...g, k, hs: [] }); MG.get(k).hs.push(g.h); }
  const RK = ['제거/REMOVE', '교체/REPLACE', '외부 소유/FOREIGN', '새 링크/NEW', '기타/OTHER', '변경 없음/UNCHANGED'], body = ['## 링크/links ' + ents.length];
  for (const g of MG.values()) g.hs.sort(cmp);
  for (const g of [...MG.values()].sort((a, b) => a.r - b.r || cmp(a.hs[0], b.hs[0]) || cmp(a.k, b.k)))
    body.push('- ' + RK[g.r] + ' ' + g.hs.map((h) => pathText(h)).join('+') + ' ×' + g.ns.length + (g.hs.length > 1 ? '×' + g.hs.length : '') + ' ' + state(g.e.prior, g.n) + ' (' + g.e.ownership + ')' + (g.e.ops.length ? g.e.ops.map((o) => '; ' + o.op + ' => ' + state(o.expected, g.n)).join('') : '; 작업 없음/no operation') + ' ' + setOf(g.ns));
  body.push('## 작업/operations ' + pre.operations.length + ' (링크/links ' + (pre.operations.length - other.length) + ')');
  for (const o of other) body.push('- ' + o.seq + ' ' + o.op + ' ' + pathText(o.dest) + ': ' + state(o.prior) + ' => ' + state(o.expected));
  // edits: JSON where a complete string value equal to an aliased path is written as its bare reference
  const ej = (v) => (typeof v === 'string' ? (al.has(v) ? ref(v) : record(v).replace(/[‹›]/g, hex)) : Array.isArray(v) ? '[' + v.map(ej).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort(cmp).map((k) => record(k).replace(/[‹›]/g, hex) + ':' + ej(v[k])).join(',') + '}' : canonical(v));
  if (pre.edits.length || pre.derivedChanges.length) {
    body.push('## 변경 전후/edits ' + pre.edits.length + ', 파생/derived ' + pre.derivedChanges.length);
    for (const x of pre.edits) body.push('- ' + esc(x.pointer) + ': ' + ej(x.before) + ' => ' + ej(x.after));
    for (const c of pre.derivedChanges) body.push('- 파생/derived ' + esc(c.from) + ' -> ' + esc(c.to) + ' (' + esc(c.check) + '): ' + esc(c.result));
  }
  const FG = new Map(), FL = [], json = (x) => record(x).replace(/[‹›]/g, hex);
  for (const f of pre.findings) { const { path, ...r } = f, k = canonical(r); if (!FG.has(k)) FG.set(k, { f, ps: [], none: 0 }); if (path === undefined || path === null) FG.get(k).none++; else FG.get(k).ps.push(path); }
  body.push('## 판정/findings ' + pre.findings.length);
  for (const { f, ps, none } of FG.values()) {
    const { class: c, code, message, path, ...rest } = f, byP = new Map(), lone = [];
    // a path without a folder part (a kind such as quick, a path written with backslashes) has no parent to group by: the original value, once per occurrence
    for (const p of ps) { if (p.lastIndexOf('/') <= 0) { lone.push(p); continue; } const d = parentOf(p); if (!byP.has(d)) byP.set(d, []); byP.get(d).push(leafOf(p)); }
    const at = [...lone.sort(cmp).map((p) => pathText(p)), ...[...byP].sort((a, b) => cmp(a[0], b[0])).map(([d, ns]) => (ns.length === 1 ? pathText(d + '/' + ns[0]) : pathText(d) + ' ' + setOf(ns.sort(cmp))))];
    const keys = Object.keys(rest).filter((k) => rest[k] !== undefined).sort(cmp), head = '- ' + c + ' ' + code, text = ': ' + esc(message) + (at.length ? ' (' + at.join('; ') + ')' : '') + (none && at.length ? ' (경로 없음/no path ' + none + ')' : '');
    FL.push({ head, rest, keys, text, table: ps.length + none === 1 && keys.length ? canonical([head, keys]) : null, line: head + (ps.length + none > 1 ? ' ×' + (ps.length + none) : '') + (keys.length ? ' ' + json(rest) : '') + text });
  }
  // a series of findings with one class, code and field list: the field names and the equal values once, then one line per finding with its own values and its whole message
  const series = new Map(); for (const x of FL) if (x.table) { if (!series.has(x.table)) series.set(x.table, []); series.get(x.table).push(x); }
  for (const xs of series.values()) if (xs.length >= SERIES_MIN) {
    const own = xs[0].keys.filter((k) => new Set(xs.map((x) => canonical(x.rest[k]))).size > 1), same1 = xs[0].keys.filter((k) => !own.includes(k));
    const t = [xs[0].head + ' ×' + xs.length + (same1.length ? ' 공통/common ' + json(Object.fromEntries(same1.map((k) => [k, xs[0].rest[k]]))) : '') + ' 항목별/each ' + json(own) + ':', ...xs.map((x) => '- · ' + json(own.map((k) => x.rest[k])) + x.text)];
    if (t.join('\n').length < xs.map((x) => x.line).join('\n').length) { xs.forEach((x) => { x.line = null; }); xs[0].line = t.join('\n'); }
  }
  for (const x of FL) if (x.line !== null) body.push(x.line);
  // an explicit, sorted skill selection takes part in the name sets: its own names stay on the page, written once
  const picked = D.externalSkills && Array.isArray(D.externalSkills.selected) ? D.externalSkills.selected : null, pickRef = picked && canonical(picked) === canonical(picked.slice().sort(cmp)) ? Number(/\d+/.exec(setOf(picked))[0]) : null;
  // name sets: every name stays on the page; a set close to an earlier one is written as that set minus and plus the differing names
  // names can repeat (one finding twice on a path): a difference counts every occurrence
  const lessNames = (a, b) => { const c = new Map(); for (const n of b) c.set(n, (c.get(n) || 0) + 1); return a.filter((n) => { const k = c.get(n) || 0; if (k) c.set(n, k - 1); return !k; }); };
  const names = (ns) => '[' + ns.map((n) => token(n, esc(n))).join(', ') + ']', all = [...sets.values()], done = [];
  for (const s of all) {
    s.text = names(s.ns); s.refs = s.c;
    let best = null; const mine = new Set(s.ns);
    for (const b of done) if (b.ns.length > 1) { // a single name has no set id to refer to; the earlier set may itself be a difference
      const minus = lessNames(b.ns, s.ns), plus = lessNames(s.ns, b.ns);
      if (minus.some((n) => mine.has(n))) continue; // "minus one of two equal names" could be misread: write the list itself
      const t = (minus.length ? ' − ' + names(minus) : '') + (plus.length ? ' + ' + names(plus) : '');
      if (t.length + 24 < s.text.length && (!best || t.length < best.t.length)) best = { b, t };
    }
    if (best) { s.base = best.b; s.diff = best.t; best.b.refs++; }
    done.push(s);
  }
  const named = all.filter((s) => s.ns.length > 1 && s.refs > 1); named.forEach((s, i) => { s.id = '‹S' + (i + 1) + '›'; });
  const setText = (s) => (s.base ? s.base.id + s.diff : s.text), tail = named.map((s) => '- ' + s.id + ' (' + s.ns.length + ') = ' + setText(s));
  const txt = body.map((l) => l.replace(/\u0001(\d+)\u0002/g, (m, i) => all[i].id || setText(all[i])));
  const pick = pickRef === null ? null : all[pickRef], pickText = pick && (pick.id || pick.base) ? (pick.id || setText(pick)) + ' (' + pick.ns.length + ')' : null;
  const safe = deep({ modeId: pre.modeId, decisions: D, recommendation: pre.recommendation, findings: pre.findings, operations: pre.operations, projectSkills: pre.projectSkills }, esc), SD = safe.decisions, cells = [], folders = [];
  renderCells(safe, cells);
  renderSkillFolders(safe, folders); // v3.7.8: the same lines as on the full page, in display text
  const homes = ['## 홈/homes ' + D.homes.allowlist.length, ...D.homes.allowlist.map((h, i) => '- home ' + SD.homes.allowlist[i].id + ': ' + pathText(h.skillsDir) + ' [' + h.links.join(', ') + ']' + (h.provider ? ' ' + esc(h.provider) + '/' + esc(h.accountId) : ''))];
  L.push(GROUPED_TITLE, '- 모드: ' + esc(pre.modeId) + ' (' + pre.kind + (pre.previousModeId ? ', 이전 ' + esc(pre.previousModeId) : '') + '), installId ' + pre.installId + ', 상태/status ' + statusOf(pre), '- 입력: ' + pre.inputs.map((i) => i.role + ' ' + i.sha256.slice(0, 12)).join(', '),
    '- 개수/counts: 링크/links ' + ents.length + ' (연결/link ' + count((o) => o.op === 'link') + ', 해제/unlink ' + count((o) => o.op === 'unlink') + ', 외부 소유/foreign ' + ents.filter((e) => e.ownership === 'foreign').length + '), 작업/operations ' + pre.operations.length + ', 편집/edits ' + pre.edits.length + ', 판정/findings ' + ['BLOCK', 'ERROR', 'WARN', 'INFO'].map((c) => c + ' ' + (cls[c] || 0)).join(' '),
    '- 전체 상세/full details: chars ' + detail.chars + ', sha256 ' + detail.sha256, '- 승인 전에 전체 상세를 확인하세요 / review the full details before approving: wizard 또는/or CLI details --plan <plan.json>');
  if (SD.mode) L.push('- 표시 이름: ' + SD.mode.displayName + '; 트리거: ' + SD.mode.triggers.join(', '));
  L.push(...cells);
  const ES = SD.externalSkills, tailLines = [...homes, ...(ES ? ['- 외부 스킬: ' + (pickText || (Array.isArray(ES.selected) ? ES.selected.join(', ') : ES.selected)) + skillChoices(ES, safe.findings) + ', pin ' + ES.pinSha256.slice(0, 12)] : []), ...folders, ...txt];
  const order = (n) => 'HMPT'.indexOf(n[0]) * 1000 + Number(n.slice(1) || 0);
  if (used.size) L.push('## 경로 별칭/path aliases', ...[...used].sort((a, b) => order(a[0]) - order(b[0])).map(([n, p]) => '- ‹' + n + '› = ' + token(p, esc(p))));
  L.push(...tailLines); if (tail.length) L.push('## 이름 집합/name sets', ...tail);
  L.push('- 승인 토큰: ' + (ch || 'none (BLOCK)'));
  return L.join('\n') + '\n';
}
/** {md, form: 'full'|'grouped', level, detail}. The full page is returned unchanged up to SUMMARY_MAX; a longer one becomes the grouped page (level 1), at any length. */
export function approvalPage(pre, ch, planHash = '') {
  const full = renderSummary(pre, ch, planHash);
  if (full.length <= SUMMARY_MAX) return { md: full, form: 'full', level: 0, detail: null };
  const text = renderDetail(pre, planHash), detail = { planHash, chars: text.length, sha256: sha256(text), text };
  return { md: renderGrouped(pre, ch, detail), form: 'grouped', level: 1, detail };
}
/** Pages of at most max UTF-16 units: whole lines first, a longer line is split between code points. Joining the pages gives the text. */
export function splitPages(text, max = SUMMARY_MAX) {
  const pages = []; let cur = '';
  for (let line of text.match(/[^\n]*\n|[^\n]+$/g) || []) {
    if (cur.length + line.length <= max) { cur += line; continue; }
    if (cur) { pages.push(cur); cur = ''; }
    while (line.length > max) { let n = max; const c = line.charCodeAt(n - 1); if (c >= 0xd800 && c <= 0xdbff) n--; pages.push(line.slice(0, n)); line = line.slice(n); }
    cur = line;
  }
  if (cur) pages.push(cur);
  return pages;
}
