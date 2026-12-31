// gmmp-render-2 (V31_PLAN 4.2, 1.8a): deterministic rendering of the approval summary (SCHEMAS.md 6.1 step 6) and of the installed payload bytes.
// Pools, the 22-cell table with the 1:1 backup map, grouped clamp lines, unregistered models and the policy are rendered from the sealed
// preimage.recommendation and preimage.decisions only; then the v3.0 homes, links, operations, edits and grouped findings. An early BLOCK
// (recommendation null or any E00) renders the bounded page (< 1,000 chars). Exact port of design/tools-check/rules-lite.cjs renderSummary.
// Nothing here reads planHash, the challenge or the summary when rendering payload bytes.
// v3.7.3 (E12): approval.mjs tries renderSummary first and shows a grouped page only when this one is over SUMMARY_MAX.
import { canonical } from './canonical-json.mjs';
import { PLAYBOOK_MAX_BYTES, SKILL_MAX, UNIQUE_SKILLS, utf8Bytes } from './bytes.mjs';
import { TOOL_ROOT, cmpKey, fwd } from './paths.mjs';
import { renderGateTable, RISK_LABEL, BUILTIN_EXTRA } from './gates.mjs';
import { extraTracks, resolveExtra, extraTracksMap, extraTrackLines, cellsText, orderKo, FIT_LEVELS, FIT_DROPPED } from './tracks.mjs';
import { skillLines, SYSTEM_NAMES } from './skillsets.mjs';
import { TRACKS, TIERS, EFFORTS, PROVIDERS, ABBR, TRK_KO, ROLE_KO, cellTxt } from './recommend.mjs';

// v3.2 (V32_ENGINE_PLAN 3.6, D10/D11): gmmp-render-3. For a preimage without decisions.backupPolicy it is the gmmp-render-2 function byte for byte
// (renderer parity, T-UP-01); with a policy it adds the backup cap and override marks, the legend, two bounded sections and the primary-change line.
export const RENDER_RECIPE = 'gmmp-render-3';
const st = (s) => (s.state === 'file' ? 'file ' + s.sha256.slice(0, 12) + ' ' + s.bytes + 'B' : s.state === 'link' ? 'link -> ' + s.target : s.state === 'dir' ? 'dir ' + s.treeSha256.slice(0, 12) : s.state === 'other' ? 'other ' + s.detail : s.state);
const parentOf = (p) => p.slice(0, p.lastIndexOf('/')), leafOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const gen = (s, n) => (s && s.state === 'link' && leafOf(s.target) === n ? { ...s, target: parentOf(s.target) + '/{name}' } : s);
export function linkEntries(pre) {
  const E = new Map();
  for (const k of pre.base.links) E.set(k.path, { path: k.path, prior: k.prior, ownership: k.ownership, ops: [] });
  for (const o of pre.operations) if (o.op === 'link' || o.op === 'unlink') {
    if (!E.has(o.dest)) E.set(o.dest, { path: o.dest, prior: o.prior, ownership: 'no-base', ops: [] });
    E.get(o.dest).ops.push(o);
  }
  return [...E.values()];
}
const entryText = (e, n) => 'now ' + st(n ? gen(e.prior, n) : e.prior) + ' (' + e.ownership + ')' + (e.ops.length ? e.ops.map((o) => '; ' + o.op + ' => ' + st(n ? gen(o.expected, n) : o.expected)).join('') : '; no operation');
const sigOf = (e) => { const n = leafOf(e.path); return canonical({ p: gen(e.prior, n), o: e.ownership, x: e.ops.map((o) => [o.op, gen(o.expected, n)]) }); };
function renderLinks(pre, L, countOnly) {
  const ents = linkEntries(pre), byP = new Map(), sets = [];
  for (const e of ents) { const p = parentOf(e.path); if (!byP.has(p)) byP.set(p, []); byP.get(p).push(e); }
  L.push('## 링크 경로 ' + ents.length + '개 (경로별 전체 목록: plan.json preimage.base.links, preimage.operations)');
  const setId = (names) => { const k = names.join(','); let i = sets.indexOf(k); if (i < 0) { sets.push(k); i = sets.length - 1; } return 'S' + (i + 1); };
  for (const p of [...byP.keys()].sort()) {
    const es = byP.get(p).sort((a, b) => (a.path < b.path ? -1 : 1)), G = new Map();
    for (const e of es) { const s = sigOf(e); if (!G.has(s)) G.set(s, []); G.get(s).push(e); }
    if (countOnly) { L.push('- ' + p + ': 경로 ' + es.length + '개, 상태 유형 ' + G.size + '개 (요약 한도 초과로 개수만 표시)'); continue; }
    const dom = [...G.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))[0];
    let rest = es;
    if (dom[1].length >= 2) {
      const names = dom[1].map((e) => leafOf(e.path)).sort();
      L.push('- ' + p + ': ' + dom[1].length + '/' + es.length + ' 이름 집합 ' + setId(names) + ' {name}: ' + entryText(dom[1][0], leafOf(dom[1][0].path)));
      rest = es.filter((e) => !dom[1].includes(e));
    }
    for (const e of rest) L.push('- 예외 ' + e.path + ': ' + entryText(e, null));
  }
  sets.forEach((k, i) => L.push('- 이름 집합 S' + (i + 1) + ' (' + k.split(',').length + '): ' + k.split(',').join(', ')));
  return sets;
}
function renderFindings(pre, L, sets, countOnly) {
  const G = new Map();
  for (const f of pre.findings) {
    const k = canonical({ c: f.class, d: f.code, m: f.message, t: f.track || null, r: f.tier || null, T: f.tiers || null, o: f.role || null, u: f.route || null, x: f.exception || null, s: f.freshSessionRequired || false });
    if (!G.has(k)) G.set(k, []);
    G.get(k).push(f);
  }
  L.push('## 판정 ' + pre.findings.length + '건');
  for (const fs of G.values()) {
    const f = fs[0], head = '- ' + f.class + ' ' + f.code + (f.track ? ' ' + f.track + (f.tier ? '/' + f.tier : '') + (f.tiers ? '/' + f.tiers.join(',') : '') : '') + (f.role ? ' ' + f.role + '/' + (f.route || 'primary') : '') + (f.exception ? ' [' + f.exception + ']' : '');
    if (fs.length === 1) { L.push(head + ': ' + f.message + (f.path ? ' (' + f.path + ')' : '')); continue; }
    const byP = new Map(), noPath = fs.filter((x) => !x.path).length;
    for (const x of fs) if (x.path) { const p = parentOf(x.path); if (!byP.has(p)) byP.set(p, []); byP.get(p).push(leafOf(x.path)); }
    const parts = [...byP.keys()].sort().map((p) => { const ns = byP.get(p).sort(), i = sets.indexOf(ns.join(',')); return p + (countOnly ? ' x' + ns.length : i >= 0 ? ' S' + (i + 1) : ' [' + ns.join(', ') + ']'); });
    L.push(head + ' x' + fs.length + ': ' + f.message + (parts.length ? ' (' + parts.join('; ') + ')' : '') + (noPath ? ' (경로 없음 ' + noPath + '건)' : ''));
  }
}
/** Early BLOCK page (recommendation null: any E00, E01, E02 or E14): every variable field has a fixed width, so it is under EARLY_MAX by construction. */
export const EARLY_MAX = 1000, EARLY_FINDINGS = 3, EARLY_MSG = 90, EARLY_INPUTS = 4;
const cut = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
export const MIGRATION_LINE = '- 이전: v3.0 설정(schemaVersion 2)은 v3.1에서 받지 않습니다. 6단계 면담(probe, recommend)으로 schemaVersion 3 설정을 만드세요';
function renderEarly(pre, planHash) {
  const e = pre.findings.filter((f) => /^E(00|01|02|14)\./.test(f.code)), mig = pre.findings.some((f) => f.code === 'E00.config-version'), ins = pre.inputs || [];
  const md = ['# GMMP 승인 요약 (BLOCK)', '- 모드: ' + pre.modeId + ' (' + pre.kind + '), installId ' + pre.installId, '- 판정: 배정을 계산할 수 없어 승인 불가 (' + e.length + '건)',
    ...e.slice(0, EARLY_FINDINGS).map((f) => '- ' + f.class + ' ' + cut(f.code, 40) + ': ' + cut(f.message, EARLY_MSG)), ...(e.length > EARLY_FINDINGS ? ['- 외 ' + (e.length - EARLY_FINDINGS) + '건 (plan.json preimage.findings)'] : []),
    ...(mig ? [MIGRATION_LINE] : []),
    '- 입력: ' + ins.slice(0, EARLY_INPUTS).map((i) => i.role + ' ' + i.sha256.slice(0, 12)).join(', ') + (ins.length > EARLY_INPUTS ? ' 외 ' + (ins.length - EARLY_INPUTS) + '개' : ''),
    '- 상세: plan.json preimage (planHash ' + planHash + ')', '- 승인 토큰: none (BLOCK)'].join('\n') + '\n';
  if (md.length >= EARLY_MAX) throw new Error('postcondition: early page ' + md.length + ' >= ' + EARLY_MAX);
  return md;
}
const MARK = { clamped: '*', 'derived-clamped': '*', manual: ' (직접)', 'manual-unranked': ' (직접·미등록)', 'out-of-range': ' (범위 밖)', unresolved: ' (미정)',
  // v3.2 (gmmp-render-3): marks of the three new backup origins; a policy-free preimage never carries them, so its rendering is unchanged.
  'derived-capped': '*상한', override: ' (지정)', 'override-unranked': ' (지정·미등록)' };
const EFF_KO = { low: '낮음', medium: '중간', high: '높음', xhigh: '매우 높음', max: '최대' };
const LINE_MAX = 120;
const ctext = (x) => (x.mirror ? '=SR 새 창' : (ABBR[x.provider] || String(x.provider).slice(0, 2)) + ' ' + (x.model ? x.model + '/' + x.effort : '미정') + (MARK[x.origin] || ''));
const clabel = (x) => (x.role === 'artCorrection' ? '아트 보정' : x.role === 'delegate' ? '위임#' + x.delegateIndex : TRK_KO[x.track] + ' ' + x.tier + ' ' + ROLE_KO[x.role] + (x.route === 'backup' ? ' 예비' : ''));
const BOUND_KO = { lower: '허용 하한', upper: '허용 상한', nearest: '가장 가까운 허용값' };
export function renderCells(pre, L) {
  const D = pre.decisions, rec = pre.recommendation;
  L.push('## 허용 범위 (기준 ' + rec.baselineVersion + ')');
  const provOrder = [...PROVIDERS, ...Object.keys(D.providers).filter((p) => !PROVIDERS.includes(p)).sort()];
  for (const p of provOrder) { const P = D.providers[p]; if (!P) continue; L.push('- ' + p + ' [' + (P.account.kind === 'global' ? 'global' : P.account.kind + ' ' + P.account.id + ' ' + P.account.home) + ']: ' + (P.allowedPool || []).map((e) => e.model + ' ' + EFFORTS.filter((x) => e.efforts.includes(x)).join(',')).join('; ')); }
  const BP = D.backupPolicy;
  L.push('## 배정 ' + rec.cells.length + '칸 (기본 → 1:1 예비, *=범위 조정' + (BP ? ', *상한=백업 상한, (지정)=칸별 지정' : '') + ')', '| 팀 | 담당 | 단계 검수 | 최종 QA |', '|---|---|---|---|');
  const col = (t, r, T) => { const p = rec.cells.find((x) => x.track === t && x.role === r && x.tier === T); if (!p) return '-'; const b = rec.backupCells.find((x) => x.track === t && x.role === r && x.tier === T); return ctext(p) + (b && !p.mirror ? ' → ' + ctext(b) : ''); };
  for (const t of TRACKS) for (const T of TIERS) L.push('| ' + TRK_KO[t] + ' ' + T + ' | ' + col(t, 'owner', T) + ' | ' + col(t, 'stageReviewer', T) + ' | ' + col(t, 'finalQa', T) + ' |');
  const ac = rec.cells.find((x) => x.role === 'artCorrection');
  const a = D.artCorrection, b = a?.backupCell;
  const hint = b ? ' · 명시적 보정 백업 / explicit correction backup ' + b.provider + ' ' + b.model + '/' + b.effort +
    ' (시작 전 한도, 담당과 다른 모델 및 기능 확인 / pre-start quota, different owner model and capabilities required)'
    : a?.backup ? ' · ' + a.backup + ' (모델·강도 미선택 · 실행 안 함 / model and effort not selected · inactive)' : '';
  L.push('- 2D 아트 보정: ' + (ac ? ctext(ac) + hint : '없음 (2단계 일시정지)'));
  // v3.7.2: extra tracks show the resolved owner cells (S/M/L for a tiered custom track), the reviewer and backup providers and the review order.
  for (const x of extraTracks(D)) {
    const r = resolveExtra(D, x), o = D[x.id === 'audio' ? 'audioProduction' : x.id] || {};
    const head = x.id === 'art3d' ? '- 3D·애니: ' : x.id === 'audio' ? '- 오디오: ' : '- 추가 트랙 ' + x.nameKo + '(' + x.id + ', ' + (x.scale === 'tiered' ? '난이도별 3단계' : '단일 모델') + '): ';
    const show = (o, pinned) => o ? (pinned ? '직접 / manual ' : '자동 / auto ') + o.provider + ' ' + cellsText(o.cells, '미정') +
      (pinned && x.scale === 'tiered' ? ' (S·M·L 모두 동일 / same model and effort for S, M and L)' : '') : '없음 / None';
    L.push(head + x.provider + ' ' + cellsText(r.owner.cells, '미정') +
      ' · 독립검수 / review ' + (x.reviewer ? '' : '담당 회사 새 세션 / fresh owner-provider session ') + show(r.stageReviewer,x.reviewerCell) +
      (r.finalQa ? ' · QA = 검수 새 세션 / fresh review mirror' : '') + ' · 백업 / backup ' + show(r.ownerBackup,x.backupCell)
      + (x.id === 'audio' ? ' [BGM:' + (o.bgmMode === 'api-auto' ? 'API자동' : '웹반자동') + ', SFX:' + (o.sfxMode === 'web-semi-auto' ? '웹반자동' : 'API자동') + ']' : '') + ' · 검수 순서: ' + orderKo(x));
  }
  (D.toolDelegates || []).forEach((g, i) => {
    const c = rec.delegateCells.find((x) => x.delegateIndex === i);
    L.push('- 위임#' + i + ' ' + g.track + '/' + g.capability + ': ' + (g.route.kind === 'provider' ? ctext(c) : g.route.kind === 'mcp' ? 'mcp ' + g.route.mcpServer + '/' + g.route.tool + ' (' + g.route.developer + ')' : 'manual'));
  });
  const G = new Map();
  for (const c of rec.clamps) { const k = cellTxt(c.from) + ' → ' + BOUND_KO[c.bound] + ' ' + cellTxt(c.to); if (!G.has(k)) G.set(k, []); G.get(k).push(clabel(c)); }
  if (G.size) { L.push('## 범위 조정 ' + rec.clamps.length + '칸 (' + G.size + '묶음)'); for (const [k, v] of G) L.push('- 기준 ' + k + ': ' + v.join(', ')); }
  if (BP) renderPolicy(rec, BP, L);
  L.push('- 미등록 모델: ' + (rec.unregistered.length ? rec.unregistered.map((u) => u.provider + ' ' + u.model + ' [' + (u.inAllowedPool ? '풀 안' : '풀 밖') + '] (' + u.state + (u.permissionRequired ? ', 권한 필요' : '') + ')').join('; ') : 'none'));
  const P = D.recommendationPolicy;
  L.push('- 추천 정책: ' + P.mode + ', ' + P.onlineLookupPermission + ', ' + P.lookupConsent + ', 배치 ' + P.placements.length + ', 제외 ' + P.declined.length);
}
/** v3.2 3.6 (only when decisions.backupPolicy is present): capped cells grouped like clamps, one bounded line per override, the primary-change count. */
function renderPolicy(rec, BP, L) {
  const capped = rec.backupCells.filter((x) => x.origin === 'derived-capped'), linked = rec.backupCells.filter((x) => x.mirror && capped.some((y) => y.track === x.track && y.role === 'stageReviewer' && y.tier === x.tier));
  if (BP.maxEffortByRoleGroup) {
    const G = new Map();
    for (const x of capped) { const k = '그룹 ' + x.cap.group + ' ≤ ' + EFF_KO[x.cap.max] + ': ' + cellTxt(x.cap.from) + ' → ' + cellTxt(x); if (!G.has(k)) G.set(k, []); G.get(k).push(clabel(x)); }
    L.push('## 백업 상한 ' + capped.length + '칸 (연동 ' + linked.length + '칸)');
    for (const [k, v] of G) L.push('- ' + k + ': ' + v.join(', '));
  }
  const ov = rec.backupCells.filter((x) => x.overrideIndex !== undefined).sort((a, b) => a.overrideIndex - b.overrideIndex);
  if (BP.overrides) { L.push('## 백업 칸별 지정 ' + ov.length + '칸'); for (const x of ov) L.push(cut('- #' + x.overrideIndex + ' ' + clabel(x) + ': ' + ctext(x), LINE_MAX)); }
  L.push('- 기본 ' + rec.cells.length + '칸 변화 ' + rec.cells.filter((x) => x.cap || x.overrideIndex !== undefined).length + '건');
}
/** v3.7.2: the user's choices for skills outside the pack (picked personal skills with the priority switch, system skills switched off, extra scan
 *  roots). A config without them adds nothing, so its line is the v3.7.1 line. The picked names are sorted by what the plan found, so the page the
 *  user approves agrees with the installed PLAYBOOK line: only a name that is on as a personal skill is shown as one (with the priority switch);
 *  a picked system skill (I22.skill-system), a name found in no scan root (W4.skill-missing) and a reserved name (W4.skill-name) are listed apart.
 *  All of it is read from the sealed findings, so the page is still a function of the preimage alone. */
export function skillChoices(es, findings = []) {
  const a = (k) => (Array.isArray(es[k]) ? es[k] : []), out = [], at = (code) => new Set(findings.filter((f) => f.code === code && f.path).map((f) => leafOf(f.path)));
  const sys = at('I22.skill-system'), miss = at('W4.skill-missing'), res = at('W4.skill-name'), picked = a('custom'), sub = (set) => picked.filter((n) => set.has(n));
  const per = picked.filter((n) => !sys.has(n) && !miss.has(n) && !res.has(n));
  if (per.length) out.push(' + 개인 스킬(' + per.join(', ') + '; ' + (es.personalFirst === false ? '외부 스킬 우선' : '개인 스킬 우선') + ')');
  if (sub(sys).length) out.push(' + 시스템 스킬로 분류된 선택(' + sub(sys).join(', ') + ')');
  if (sub(miss).length) out.push(' + 찾지 못해 꺼진 선택(' + sub(miss).join(', ') + ')');
  if (sub(res).length) out.push(' + 이름이 겹쳐 꺼진 선택(' + sub(res).join(', ') + ')');
  if (a('systemOff').length) out.push(' + 시스템 스킬 끔(' + a('systemOff').join(', ') + ')');
  if (a('extraRoots').length) out.push(' + 추가 탐색 폴더(' + a('extraRoots').join(', ') + ')');
  return out.join('');
}
// ---------------- skill folders on the approval page (v3.7.8) ----------------
const LOCK_WHY = { earlier: '먼저 등록한 폴더의 스킬을 사용 / the skill of the folder registered first is used', mode: '모드 스킬을 사용 / the mode skill is used', system: '같은 이름의 시스템 스킬을 사용 / the system skill with the same name is used' };
/** What each row of project-skills.json hands out, from the plan alone: {rows: [{on, locked: [[name, why]]}], cut}. The order of the checks is the one of
 *  project-scope.mjs skillsOf. System skills are the known names, the ones switched off and the ones this plan found (I22.skill-system, I22.skill-sets);
 *  cut: that finding was shortened, so a system skill can be missing from it. */
function projectSkillView(pre, folders) {
  const es = pre.decisions.externalSkills || {}, system = new Set([...SYSTEM_NAMES, ...(es.systemOff || [])]), seen = new Set();
  let cut = false;
  for (const f of pre.findings) {
    if (f.code === 'I22.skill-system' && f.path) system.add(leafOf(f.path));
    if (f.code !== 'I22.skill-sets') continue;
    const names = (/system skills (.+)$/.exec(f.message) || ['', ''])[1].replace(/\.+$/, '').split(', ');
    if (f.message.endsWith('...')) { cut = true; names.pop(); } // the last name may be half a name
    names.forEach((n) => system.add(n));
  }
  const rows = folders.map((r) => {
    const on = [], locked = [];
    for (const n of r.enabled) {
      const id = cmpKey(r.projectRoot) + '\n' + n, why = seen.has(id) ? 'earlier' : n === pre.modeId || UNIQUE_SKILLS.includes(n) ? 'mode' : system.has(n) ? 'system' : null;
      seen.add(id);
      if (why) locked.push([n, why]); else on.push(n);
    }
    return { on, locked };
  });
  return { rows, cut };
}
/** v3.8.1: how many links to switched-off pack skills this install removes that this mode did not make, by folder. Counted from the sealed operations, so a blocked plan shows none. Called
 *  from renderSkillFolders, because the grouped page (approval.mjs) shows those lines too. The names are in the link section. */
function renderReclaim(pre, L) {
  const off = new Set(pre.findings.filter((f) => f.code === 'I22.external-reclaim').map((f) => f.path)), per = new Map();
  for (const o of pre.operations) if (o.op === 'unlink' && off.has(o.dest)) per.set(parentOf(o.dest), (per.get(parentOf(o.dest)) || 0) + 1);
  const all = [...per.values()].reduce((a, b) => a + b, 0);
  if (all) L.push('## 이 모드가 만들지 않은 꺼 둔 외부 스킬 바로가기 회수 / links to switched-off pack skills, not made by this mode, that this install removes ' + all, '- ' + [...per].map(([h, n]) => h + ': ' + n).join(', ') + ' · 스킬 원본은 그대로 둠 / the skills themselves stay');
}
/** Every registered skill folder with its scope, then the links this install removes and the links that stay. Read from the sealed preimage only. A plan
 *  without a folder, or of a version before project-skills.json, adds nothing. */
export function renderSkillFolders(pre, L) {
  const es = (pre.decisions && pre.decisions.externalSkills) || {}, shared = Array.isArray(es.extraRoots) ? es.extraRoots : [], rows = pre.projectSkills;
  renderReclaim(pre, L);
  if (!Array.isArray(rows) || rows.length + shared.length === 0) return;
  const list = (a) => a.length + ': ' + (a.length ? a.join(', ') : '없음 / none'), at = (code) => pre.findings.filter((f) => f.code === code && f.path).map((f) => f.path);
  L.push('## 스킬 폴더 / skill folders ' + (rows.length + shared.length));
  for (const p of shared) L.push('- 공용 / Shared: ' + p + ' · 모든 프로젝트에서 사용 / used in every project');
  if (shared.length) {
    const off = new Set(['I22.skill-system', 'W4.skill-missing', 'W4.skill-name'].flatMap(at).map(leafOf));
    L.push('- 켠 공용 개인 스킬 / shared personal skills on ' + list((es.custom || []).filter((n) => !off.has(n))));
  }
  const view = projectSkillView(pre, rows), gone = new Set(at('W4.project-skill-missing'));
  rows.forEach((r, i) => {
    const { on, locked } = view.rows[i];
    L.push('- 프로젝트 전용 / Project only: ' + r.path + ' · 대상 프로젝트 / project: ' + (leafOf(r.projectRoot) || r.projectRoot) + ' (' + r.projectRoot + ')', '- · 켠 스킬 / on ' + list(on));
    if (locked.length) L.push('- · 잠긴 스킬 / locked ' + locked.length + ': ' + Object.keys(LOCK_WHY).map((w) => [w, locked.filter((x) => x[1] === w).map((x) => x[0])]).filter((x) => x[1].length).map(([w, ns]) => ns.join(', ') + ' (' + LOCK_WHY[w] + ')').join('; '));
    if (gone.has(r.path)) L.push('- · 켠 스킬 중 폴더에 없는 것이 있음 / some skills that are on are not in the folder: W4.project-skill-missing');
  });
  if (rows.length) L.push('- 프로젝트 전용 스킬은 작업 폴더가 대상 프로젝트로 확인될 때만 배정하며, 잠금도 그때 다시 확인합니다 / project-only skills are handed out only in a confirmed workspace of that project; locks are checked again then' + (view.cut ? ' · 시스템 스킬 목록이 길어 일부 잠금이 빠졌을 수 있음 / the list of system skills was shortened, so a lock can be missing here' : ''));
  const homes = new Map(), un = pre.operations.filter((o) => o.op === 'unlink');
  for (const o of un) homes.set(parentOf(o.dest), [...(homes.get(parentOf(o.dest)) || []), leafOf(o.dest)]);
  if (un.length) L.push('- 회수할 바로가기 / links this install removes ' + un.length + ': ' + [...homes].map(([h, ns]) => h + ' [' + ns.join(', ') + ']').join('; '));
  const needed = new Set(at('I21.shared-link-kept')), stay = at('W4.project-global-copy'), used = stay.filter((p) => needed.has(p)), outside = stay.filter((p) => !needed.has(p));
  if (used.length) L.push('- 다른 모드가 쓰거나 설치 기록을 읽을 수 없어 남기는 바로가기 / links kept because another mode uses them or an install record is unreadable ' + list(used));
  if (outside.length) L.push('- GMMP 밖에 남는 바로가기 / links that remain outside GMMP (이 모드가 만든 것으로 확인되지 않아 지우지 않음, 다른 프로젝트에서도 보임 / not proven to be made by this mode, so not removed; other projects still see the skill) ' + list(outside));
}
/** The approval page. planHash is passed only for the bounded pointers; it never feeds a hashed field. */
export function renderSummary(pre, ch, planHash = '') {
  if (pre.recommendation === null || pre.findings.some((f) => /^E00\./.test(f.code))) return renderEarly(pre, planHash);
  const D = pre.decisions || {}, L = ['# GMMP 승인 요약'], over = false;
  L.push('- 모드: ' + pre.modeId + ' (' + pre.kind + (pre.previousModeId ? ', 이전 ' + pre.previousModeId : '') + '), installId ' + pre.installId);
  L.push('- 입력: ' + pre.inputs.map((i) => i.role + ' ' + i.sha256.slice(0, 12)).join(', '));
  if (D.mode) L.push('- 표시 이름: ' + D.mode.displayName + '; 트리거: ' + D.mode.triggers.join(', '));
  renderCells(pre, L);
  if (D.homes) { L.push('## 홈 ' + D.homes.allowlist.length + '개'); for (const hm of D.homes.allowlist) L.push('- home ' + hm.id + ': ' + hm.skillsDir + ' [' + hm.links.join(', ') + ']' + (hm.provider ? ' ' + hm.provider + '/' + hm.accountId : '')); }
  if (D.externalSkills) L.push('- 외부 스킬: ' + (Array.isArray(D.externalSkills.selected) ? D.externalSkills.selected.join(', ') : D.externalSkills.selected) + skillChoices(D.externalSkills, pre.findings) + ', pin ' + D.externalSkills.pinSha256.slice(0, 12));
  renderSkillFolders(pre, L);
  const sets = renderLinks(pre, L, over);
  const other = pre.operations.filter((o) => o.op !== 'link' && o.op !== 'unlink');
  L.push('## 작업 ' + pre.operations.length + '건 (링크 ' + (pre.operations.length - other.length) + '건은 위 링크 절에 포함)');
  for (const o of other) L.push('- ' + o.seq + ' ' + o.op + ' ' + o.dest + ': ' + st(o.prior) + ' => ' + st(o.expected));
  if (pre.edits.length || pre.derivedChanges.length) {
    L.push('## 변경 전후');
    for (const x of pre.edits) L.push('- ' + x.pointer + ': ' + canonical(x.before) + ' => ' + canonical(x.after));
    for (const c of pre.derivedChanges) L.push('- 파생 ' + c.from + ' -> ' + c.to + ' (' + c.check + '): ' + c.result);
  }
  renderFindings(pre, L, sets, over);
  L.push('- 승인 토큰: ' + (ch || 'none (BLOCK)'));
  return L.join('\n') + '\n';
}

// ---------------- installed config.json (1.7, 1.8a, carry-over #4) ----------------
/** One canonical projection from the sealed backupCells array to the installed map (mirror entries omitted; cellFor derives them). */
// v3.2 3.6: an installed derived cell carries origin only for derived-capped, override and override-unranked (config.schema derivedCell); a policy-free
// array gives the v3.1 projection byte for byte.
export const MAP_ORIGINS = new Set(['derived-capped', 'override', 'override-unranked']);
export function backupMapOf(arr) { const m = {}; for (const x of arr) { if (x.mirror) continue; const t = m[x.track] || (m[x.track] = {}), r = t[x.role] || (t[x.role] = { provider: x.provider, cells: {} }); r.cells[x.tier] = { model: x.model, effort: x.effort, ...(MAP_ORIGINS.has(x.origin) ? { origin: x.origin } : {}) }; } return m; }
/** Sorted keys, 2-space indent, LF, trailing newline. */
export const pretty = (x) => { const s = (v, ind) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? (v.length ? '[\n' + v.map((y) => ind + '  ' + s(y, ind + '  ')).join(',\n') + '\n' + ind + ']' : '[]')
  : (Object.keys(v).length ? '{\n' + Object.keys(v).sort().map((k) => ind + '  ' + JSON.stringify(k) + ': ' + s(v[k], ind + '  ')).join(',\n') + '\n' + ind + '}' : '{}')); return s(x, '') + '\n'; };
/** renderConfig: derived only from the sealed array; never origin, never planHash. */
// v3.7.2: derived.extraTracks (gate order and resolved cells of art3d, audio and customTracks) is added only when the config has an extra track,
// so a config without one renders the v3.7.1 bytes.
export function renderConfig(dec, installId, rec) {
  const { install, derived, ...d } = dec, xt = extraTracksMap(d);
  return pretty({ ...d, derived: { baselineVersion: rec.baselineVersion, backupCells: backupMapOf(rec.backupCells), ...(d.artCorrection?.backupCell ? {artCorrectionBackup:d.artCorrection.backupCell} : {}), ...(Object.keys(xt).length ? { extraTracks: xt } : {}) }, install: { owner: 'gmmp-v3', installId } });
}
export function backupMapEqual(installedCfg, rec) { return canonical(installedCfg.derived && installedCfg.derived.backupCells) === canonical(backupMapOf(rec.backupCells)); }

// ---------------- payload templates ----------------
const fill = (tpl, vars) => tpl.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => { if (!(k in vars)) throw new Error('unknown placeholder ' + m); return vars[k]; });
/** Section 11 is generated from the config. v3.7.2: one rule line that points at derived.extraTracks, then one line per extra track (art3d, audio,
 *  customTracks) with its review order, owner model and reviewer; a trackMeta entry of art3d or audio is merged into that track's line (and dropped
 *  while the track is off); v3.7.7: so is a trackMeta entry with the id of a custom track, whose own name and scope win.
 *  A config without an extra track renders the v3.7.1 section. When the page would pass the hard limit the generated lines
 *  are shortened level by level (tracks.mjs FIT_LEVELS); the first level that fits is used, the last one otherwise (E10 then blocks the plan).
 *  playbookAt renders the page at one fit level (0 = full). */
import { gm3Page } from './gm3-page.mjs';
export function playbookAt(tpl, cfg, level = 0, skills = null, pin = null) {
  // v3.7.2 (BL-1a): the skill-names line moved to skills/worker-routing (renderModeSkill); skills is kept in the signature for callers
  if (cfg.mode.id === 'gm3') tpl = gm3Page(tpl, pin);
  const out = fill(tpl, { MODE_ID: cfg.mode.id, GATE_TABLE: renderGateTable(), RISK_LABEL, NEW_PROJECT_ENGINE: cfg.routing.newProjectEngine, VENDOR_TOOLS: cfg.routing.vendorTools });
  const lv = FIT_LEVELS[level], full = level === 0;
  // v3.7.7: only the page borrows a scope from trackMeta; the config and derived.extraTracks stay as they are
  const own = Array.isArray(cfg.customTracks) ? cfg.customTracks : [], listed = new Set(own.map((x) => x.id)), tm = cfg.trackMeta || {};
  const view = own.length ? { ...cfg, customTracks: own.map((x) => (x.scope ? x : { ...x, scope: (tm[x.id] || {}).scope })) } : cfg;
  const extra = [], xt = extraTrackLines(view, { ...lv, full }), meta = [];
  for (const [id, m] of Object.entries(tm)) if (!Object.prototype.hasOwnProperty.call(BUILTIN_EXTRA, id) && !listed.has(id) && (lv.meta || !xt.length)) meta.push('- ' + id + ' (' + (m.nameKo || id) + ', ' + (m.scale === 'single' ? 'single-slot' : 'tiered S/M/L') + '): ' + (m.scope || 'default scope'));
  if (xt.length || meta.length) extra.push('## 11. Custom track definitions (auto-generated)');
  extra.push(...xt, ...meta);
  return extra.length ? out.trimEnd() + '\n\n' + extra.join('\n') + '\n' : out;
}
// v3.7.2 (skills lane): skills = {system, personal, personalFirst} names that are on; one generated line at the end of section 9
/** The page at the first fit level that is within the hard limit (the last level otherwise), with what the choice cost: {text, level, levels,
 *  shortened, dropped}. shortened is true only when the page differs from the full one (a config without an extra track renders one page at every
 *  level). plan.mjs turns it into the I10/W5.playbook-shortened finding, so a shortened section is never silent. */
export function playbookFit(tpl, cfg, skills = null, pin = null) {
  let text = '', level = 0;
  for (; level < FIT_LEVELS.length; level++) { text = playbookAt(tpl, cfg, level, skills, pin); if (utf8Bytes(text) <= PLAYBOOK_MAX_BYTES || level === FIT_LEVELS.length - 1) break; }
  return { text, level, levels: FIT_LEVELS.length, shortened: level > 0 && text !== playbookAt(tpl, cfg, 0, skills, pin), dropped: FIT_DROPPED[level] };
}
export function renderPlaybook(tpl, cfg, skills = null, pin = null) { return playbookFit(tpl, cfg, skills, pin).text; }
/** v3.7.2 (BL-1a): a templated mode skill (bytes.mjs RENDERED_SKILLS): skills/worker-routing gets the worker rules of section 9 and the generated
 *  skill-names line, skills/mode-settings the settings and notify procedure. Both keep PACK_MARKER right after their front matter.
 *  v3.7.8: PACK_DIR is the folder of the pack that installs. Nothing about project-only skills is a value here: the text is the same for every project. */
export function renderModeSkill(tpl, cfg, modeDir, skills = null) {
  const line = skillLines(skills)[0] || '- No personal or system skills are switched on for this mode.';
  return fill(tpl, { MODE_ID: cfg.mode.id, MODE_DIR: modeDir, ...PACK, VENDOR_TOOLS: cfg.routing.vendorTools, SKILL_LINE: line });
}
/** The folder of the pack that installs, for every text that names it. */
const PACK = { PACK_DIR: fwd(TOOL_ROOT) };
/** v3.8.0: asks the coordinating session to record itself with the program of the pack that installs. It is written here and not in the template, because
 *  programs of older packs also read the template and stop at a longer text or at a name they do not know. */
const RECORD = 'Record this session once after reading the PLAYBOOK, if it coordinates the mode (not a worker with a card, not an explanation request): `node "{{PACK_DIR}}/tools/mode-runtime.mjs" session register --mode-dir "{{MODE_DIR}}" --source skill`. This only lets update notices find the session. If it fails, go on: it never blocks starting or using the mode.';
/** The entry text of v3.7.8 and the RECORD paragraph. The paragraph is left out when the entry would pass its limit: a long pack path, name or trigger list
 *  never blocks an install that v3.7.8 accepts. */
export function renderEntry(tpl, cfg, modeDir) {
  const vars = { MODE_ID: cfg.mode.id, DISPLAY_NAME: cfg.mode.displayName, TRIGGERS: cfg.mode.triggers.join(', '), PLAYBOOK_PATH: modeDir + '/PLAYBOOK.md', CONFIG_PATH: modeDir + '/config.json', MODE_DIR: modeDir, ...PACK };
  const entry = fill(tpl, vars), full = entry + '\n' + fill(RECORD, vars) + '\n';
  return utf8Bytes(full) <= SKILL_MAX.entry ? full : entry;
}
export function renderQuick(tpl, cfg) { return fill(tpl, { MODE_ID: cfg.mode.id, DISPLAY_NAME: cfg.mode.displayName, TRIGGER: cfg.mode.triggers[0] }); }
/** Dispatch spec line for a worker (RO-01, RO-04): never an external skill body. */
export function dispatchTemplate(cfg, card, modeDir) {
  const L = ['track ' + card.track + ', tier ' + card.tier + ', goal: ' + card.goal, 'acceptance: ' + card.acceptance.join('; '), 'mode skill: ' + modeDir + '/skills/' + cfg.mode.id + '/SKILL.md',
    'worker skill (read before work): ' + modeDir + '/skills/worker-routing/SKILL.md',
    'mode skill for this card: ' + modeDir + '/skills/' + (card.role === 'stageReviewer' || card.role === 'finalQa' ? 'review-verdict' : card.track === 'art' ? 'art-style-ladder' : card.track === 'planning' ? 'planning-content-ko' : 'review-verdict') + '/SKILL.md',
    'run router once at card start (installed engine sets: ' + cfg.routing.installedEngineSets.join(', ') + '); record loadedSkills.owner (max 8) and gaps'];
  if (cfg.routing.vendorTools === 'use-if-present') L.push('vendor tools already in the session (Unity official skills or Unity MCP) own live-editor actions; our skills supply the checks');
  else L.push('vendor tools ignored: our skills alone; list the checks that could not run: live-editor play-mode run, scene inspection, editor console read');
  return L.join('\n');
}
