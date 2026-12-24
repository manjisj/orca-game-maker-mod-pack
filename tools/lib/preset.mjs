import { secondaryRows, secondarySlots } from './tracks.mjs';
const pinnedSlots = C => secondarySlots(C).filter(s=>s.cell).map(s=>s.path);
// v3.2 read-only Q2 preset preview engine (card-v32-preset-preview-02, PLAN-r3 4-6). Pure functions over parsed values: no file system,
// process, network or clock access. The CLI (tools/cli.mjs preset-preview) does every read and never writes. Nothing here changes C, O or P.
import { PROVIDERS, EFFORTS, obsModels, isLegacy, aliasOf, usedProviders, canonBackupPolicy } from './recommend.mjs';
import { resolveCells, sortFindings, evaluate31 } from './rules.mjs';
import { canonical } from './canonical-json.mjs';

const PRESETS = {
  balanced: { nameKo: '균형형', levels: ['light', 'balanced', 'strong', 'deep'], efforts: ['medium', 'high'], lighter: false },
  economy: { nameKo: '절약형', levels: ['light', 'balanced'], efforts: ['low', 'medium'], lighter: true },
  'max-performance': { nameKo: '최대 성능형', levels: ['strong', 'deep'], efforts: ['high', 'xhigh'], lighter: false },
};
const presetOf = (id) => { if (!Object.prototype.hasOwnProperty.call(PRESETS, id)) throw new Error('unknown preset ' + id); return PRESETS[id]; };
const own = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const byEffort = (a) => EFFORTS.filter((e) => a.includes(e));
const TIERS = ['observed', 'declared'];

/** Tier name of a model id without its version: claude-sonnet-5-6 and claude-sonnet-5-5 are one tier. */
const tierOf = (m) => m.replace(/-\d+(?:[.-]\d+)*(?=-|$)/g, '');
/** 5.2 groups for provider p: distinct anchors of the preset levels in baseline ladder order; economy tries lighter models first (F1). */
function groupsOf(bl, p, ps, O) {
  if (!bl.ladders || !bl.ladders[p]) {
    const ms = O ? obsModels(O, bl, p).map((m) => m.id) : [];
    return ms.length ? [{ name: 'anchors', models: ms.slice(0, 4) }] : [{ name: 'anchors', models: [] }];
  }
  const ladder = bl.ladders[p].map((x) => x.model), ix = (m) => ladder.indexOf(m);
  const anchors = [...new Set(ps.levels.map((lv) => bl.anchors[lv][p].model))].sort((a, b) => ix(a) - ix(b));
  const out = [];
  if (ps.lighter && anchors.length && ix(anchors[0]) > 0) {
    // v3.7.6 (F1): the lighter model is the nearest lower tier (Haiku below Sonnet); the previous version of the anchor's own tier is only the next choice
    const below = ladder.slice(0, ix(anchors[0])).reverse(), lower = below.find((m) => tierOf(m) !== tierOf(anchors[0]));
    for (const m of new Set([lower ?? below[0], below[0]])) out.push({ name: 'lighter', models: [m] });
  }
  out.push({ name: 'anchors', models: anchors });
  return out;
}
/** 5.2 step 2: the whole-model reason, or null when the model may contribute efforts. */
function modelReason(O, bl, p, m) {
  if (isLegacy(bl, p, m)) return 'legacy';
  const slot = own(O.providers, p) ? O.providers[p] : null;
  if (!slot) return 'provider-not-observed';
  const inv = slot.models, exact = inv.filter((e) => e.id === m);
  if (!exact.length) return inv.some((e) => { const a = aliasOf(bl, p, e.id); return !!a && a.model === m; }) ? 'alias-only' : 'not-listed';
  if (obsModels(O, bl, p).some((e) => e.id === m)) return null;
  if (exact.some((e) => ['observed', 'declared'].includes(e.evidence.state))) return 'no-efforts';
  if (exact.some((e) => e.evidence.state === 'inconclusive')) return 'evidence-inconclusive';
  return 'evidence-missing';
}

/** 5.2 pools per provider slot of C (PROVIDERS order). Returns {providers, findings}; a used slot with an empty pool is one B2.pool-empty.
 *  v3.7.6 manualModels {provider: model}: the user's own pick replaces the preset groups of that provider only. It passes the same evidence checks; when
 *  the model has none of the preset efforts, every effort seen for it counts. */
export function selectPresetPools(C, O, bl, preset, manualModels = null) {
  const ps = presetOf(preset), used = usedProviders(C), providers = {}, findings = [];
  const allProvs = [...PROVIDERS.filter((x) => own(C.providers, x)), ...Object.keys(C.providers).filter((x) => !PROVIDERS.includes(x)).sort()];
  for (const p of allProvs) {
    const slotPresent = own(O.providers, p), sel = slotPresent ? obsModels(O, bl, p) : [];
    const rungEfforts = (m) => {
      if (bl.ladders && bl.ladders[p]) { const r = bl.ladders[p].find((x) => x.model === m); return r ? r.efforts : []; }
      const om = sel.find((x) => x.id === m); return om ? om.efforts : [];
    };
    const manual = own(manualModels, p), groups = manual ? [{ name: 'manual', models: [manualModels[p]] }] : groupsOf(bl, p, ps, O), info = new Map();
    for (const g of groups) for (const m of g.models) {
      const reason = modelReason(O, bl, p, m), tiers = {}, effortOmit = {};
      const targetEfforts = (bl.ladders && bl.ladders[p]) ? byEffort(ps.efforts) : (byEffort(ps.efforts).some((e) => rungEfforts(m).includes(e)) ? byEffort(ps.efforts) : byEffort(rungEfforts(m)));
      const seen = manual ? rungEfforts(m).filter((e) => sel.some((x) => x.id === m && x.efforts.includes(e))) : [];
      if (!reason) for (const e of manual && !targetEfforts.some((e) => seen.includes(e)) ? byEffort(seen) : targetEfforts) {
        if (!rungEfforts(m).includes(e)) { effortOmit[e] = 'effort-not-in-ladder'; continue; }
        const ents = sel.filter((x) => x.id === m);
        if (ents.some((x) => x.evidence.state === 'observed' && x.efforts.includes(e))) tiers[e] = 'observed';
        else if (ents.some((x) => x.evidence.state === 'declared' && x.efforts.includes(e))) tiers[e] = 'declared';
        else effortOmit[e] = 'effort-not-observed';
      }
      info.set(g.name + '\0' + m, { m, reason, tiers, effortOmit });
    }
    let pool = [], source = 'empty', winTier = null, winGroup = null;
    search: for (const tier of TIERS) for (const g of groups) {
      const ms = g.models.filter((m) => Object.values(info.get(g.name + '\0' + m).tiers).includes(tier));
      if (!ms.length) continue;
      pool = ms.map((m) => {
        const it = info.get(g.name + '\0' + m), efforts = byEffort(Object.keys(it.tiers).filter((e) => it.tiers[e] === tier));
        const sources = [...new Set(sel.filter((x) => x.id === m && x.evidence.state === tier && x.efforts.some((e) => efforts.includes(e))).map((x) => x.evidence.source))].sort();
        return { model: m, efforts, evidence: { state: tier, sources } };
      });
      source = tier === 'observed' ? g.name : g.name + '-declared-fallback';
      winTier = tier; winGroup = g.name;
      break search;
    }
    const omitted = [];
    for (const g of groups) for (const m of g.models) {
      const it = info.get(g.name + '\0' + m);
      if (it.reason) { omitted.push({ model: m, reason: it.reason }); continue; }
      const pooled = winGroup === g.name && pool.some((x) => x.model === m);
      for (const e of byEffort(ps.efforts)) {
        if (it.effortOmit[e]) omitted.push({ model: m, effort: e, reason: it.effortOmit[e] });
        else if (pooled && winTier === 'observed' && it.tiers[e] === 'declared') omitted.push({ model: m, effort: e, reason: 'declared-not-verified' });
      }
      if (pooled) continue;
      const ts = Object.values(it.tiers);
      omitted.push({ model: m, reason: !ts.length ? 'no-preset-effort' : winTier === 'observed' && ts.every((t) => t === 'declared') ? 'declared-not-verified' : 'earlier-group-chosen' });
    }
    const isUsed = used.includes(p), current = C.providers[p].allowedPool ? C.providers[p].allowedPool : null;
    const status = pool.length ? 'set' : isUsed ? 'empty' : 'kept-unused';
    if (status === 'empty') findings.push({ code: 'B2.pool-empty', class: 'BLOCK', message: p + ': ' + (slotPresent ? '' : 'no observations for this provider (empty inventory); ') + 'no preset model of ' + preset + ' has usable evidence' });
    providers[p] = { used: isUsed, observations: slotPresent ? 'present' : 'absent', status, source, current, pool, omitted };
  }
  return { providers, findings };
}

/** 5.3 candidate K (memory only): normalized like cmdRecommend, set pools replaced, stored values cleared so the accepted refill recomputes them. */
export function buildPresetDraft(C, providers) {
  const K = JSON.parse(JSON.stringify(C));
  delete K.derived;
  K.install = null;
  for (const [p, x] of Object.entries(providers)) if (x.status === 'set') K.providers[p].allowedPool = x.pool.map((e) => ({ model: e.model, efforts: e.efforts.slice() }));
  for (const t of Object.keys(K.tracks)) for (const r of Object.keys(K.tracks[t])) { const R = K.tracks[t][r]; if (R !== null && typeof R === 'object') R.cells = {}; }
  if (K.artCorrection) { delete K.artCorrection.model; delete K.artCorrection.effort; }
  for (const g of K.toolDelegates) if (g.route && g.route.kind === 'provider') { delete g.route.model; delete g.route.effort; }
  return K;
}

/** Semantic key and kind of one resolveCells record (5.4). */
function keyOf(x, section) {
  if (section === 'backup') return { key: 'backup:' + x.track + '/' + x.role + '/' + x.tier, kind: x.mirror ? 'backup-mirror' : 'derived' };
  if (section === 'delegate') return { key: 'delegate#' + x.delegateIndex, kind: 'stored' };
  if (x.role === 'artCorrection') return { key: 'artCorrection', kind: 'stored' };
  return { key: x.track + '/' + x.role + '/' + x.tier, kind: x.mirror ? 'mirror' : 'stored' };
}
/** The raw model/effort fields that C itself stores at a stored row (own properties only). */
function storedOf(C, x) {
  const src = x.role === 'artCorrection' ? C.artCorrection : x.role === 'delegate' ? (C.toolDelegates[x.delegateIndex] || {}).route
    : (C.tracks[x.track] && C.tracks[x.track][x.role] && C.tracks[x.track][x.role].cells) ? C.tracks[x.track][x.role].cells[x.tier] : null;
  const s = {};
  if (src && typeof src === 'object') for (const k of ['model', 'effort']) if (own(src, k) && src[k] !== undefined && src[k] !== null) s[k] = src[k];
  return s;
}

/** 5.4 keyed diff of two independent resolutions: A = resolveCells(C), B = resolveCells(Y), both in validate mode. */
export function diffPreset(C, Y, O, bl, providers, blockedByValidate) {
  const pools = [];
  for (const p of PROVIDERS) {
    const x = providers && providers[p];
    if (!x || x.status !== 'set') continue;
    const to = x.pool.map((e) => ({ model: e.model, efforts: e.efforts.slice() }));
    if (canonical(x.current) !== canonical(to)) pools.push({ provider: p, used: x.used, from: x.current, to });
  }
  const A = resolveCells(C, O, bl), B = resolveCells(Y, O, bl), cells = [], counts = { stored: 0, mirror: 0, derived: 0, backupMirror: 0 };
  let unchangedCells = 0;
  const side = (x) => ({ provider: x.provider, model: x.model, effort: x.effort, origin: x.origin });
  for (const [section, field] of [['cell', 'cells'], ['delegate', 'delegateCells'], ['backup', 'backupCells']]) {
    const order = [], ma = new Map(), mb = new Map();
    for (const x of A[field]) { const k = keyOf(x, section); ma.set(k.key, { x, kind: k.kind }); order.push(k.key); }
    for (const x of B[field]) { const k = keyOf(x, section); mb.set(k.key, { x, kind: k.kind }); if (!ma.has(k.key)) order.push(k.key); }
    for (const key of order) {
      const a = ma.get(key), b = mb.get(key), kind = (a || b).kind;
      if (a && b && a.x.provider === b.x.provider && a.x.model === b.x.model && a.x.effort === b.x.effort) { unchangedCells++; continue; }
      let from = a ? side(a.x) : null;
      if (from && kind === 'stored') {
        const st = storedOf(C, a.x), n = Object.keys(st).length;
        from.stored = st;
        if (n === 0) from.origin = 'absent'; else if (n === 1) from.origin = 'partial';
      }
      cells.push({ key, kind, from, to: b ? side(b.x) : null });
      counts[kind === 'backup-mirror' ? 'backupMirror' : kind]++;
    }
  }
  const before = secondaryRows(C), after = secondaryRows(Y);
  return { ...(before.length || after.length ? {secondary:{before,after}} : {}), pools, cells, unchangedCells, counts, blockedByValidate: !!blockedByValidate };
}

// ---------------- summaryKo (6): bounded Korean presentation of a computed preview ----------------
const TIER_KO = { observed: '확인됨', declared: '선언 근거 · 실행 확인 아님' };
const STAGES = ['draftGate', 'pools', 'refill', 'validate'];
const STAGE_KO = { draftGate: '초안 검사', pools: '풀 계산', refill: '재계산', validate: '검증' };
const STATE_KO = { done: '완료', blocked: '차단', 'not-run': '계산하지 않음' };
const ORIGIN_KO = { absent: '비어 있음', partial: '일부만 저장됨', recommended: '추천', clamped: '조정됨', manual: '직접 선택', 'manual-unranked': '직접 선택·순위 밖', 'out-of-range': '범위 밖',
  mirror: '검수와 같음', derived: '파생', 'derived-clamped': '파생·조정', unresolved: '미정' };
const isHigh = (c) => c >= 0xd800 && c <= 0xdbff, isLow = (c) => c >= 0xdc00 && c <= 0xdfff;
const esc = (s) => String(s).replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
function cut(s, n) {
  const e = esc(s);
  if (e.length <= n) return e;
  let k = n - 1;
  if (k > 0 && isHigh(e.charCodeAt(k - 1))) k--;
  return e.slice(0, k) + '…';
}
function mid(s, n, h) {
  const e = esc(s);
  if (e.length <= n) return e;
  let head = e.slice(0, h), tail = e.slice(e.length - (n - h - 1));
  if (head.length && isHigh(head.charCodeAt(head.length - 1))) head = head.slice(0, -1);
  if (tail.length && isLow(tail.charCodeAt(0))) tail = tail.slice(1);
  return head + '…' + tail;
}
const hex12 = (h) => String(h || '').slice(0, 12);
const findingItem = (f) => cut(f.code, 40) + ' ' + cut(f.message, 160) + (f.path !== undefined && f.path !== null && f.path !== '' ? ' [' + mid(f.path, 80, 30) + ']' : '');
const poolTxt = (pool) => (pool && pool.length ? pool.map((e) => cut(e.model, 64) + '×' + byEffort(e.efforts || []).join('/')).join(', ') : '(없음)');
function sideTxt(s) {
  if (!s) return '(없음)';
  const st = s.stored || {}, m = s.model !== null && s.model !== undefined ? s.model : st.model, e = s.effort !== null && s.effort !== undefined ? s.effort : st.effort;
  return (m === undefined || m === null ? '?' : cut(m, 64)) + '/' + (e === undefined || e === null ? '?' : e);
}
const originKo = (o) => (Object.prototype.hasOwnProperty.call(ORIGIN_KO, o) ? ORIGIN_KO[o] : cut(o, 24));
function blockLines(title, items, budget) {
  const out = [cut(title, 80)];
  let used = 0, shown = 0;
  for (const it of items) {
    const l = cut('  ' + cut(it, 238), 240);
    if (used + l.length + 1 > budget) break;
    out.push(l); used += l.length + 1; shown++;
  }
  if (shown < items.length) out.push(cut('  … ' + (items.length - shown) + '개 더 있음 (data.preview에 전체 있음)', 60));
  return out;
}
/** The union of the computed stage findings, deduplicated by canonical JSON and sorted by the accepted sortFindings (same rule as the envelope). */
function unionFindings(fbs) {
  const seen = new Set(), all = [];
  for (const k of STAGES) for (const f of (fbs && fbs[k]) || []) { const c = canonical(f); if (!seen.has(c)) { seen.add(c); all.push(f); } }
  return sortFindings(all);
}

/** 6: deterministic Korean summary, at most 12,000 UTF-16 units for every input (6.3). */
export function summaryKo(preview, apply = null) {
  const ps = presetOf(preview.preset), inp = preview.inputs || {}, stages = preview.stages || {}, F = unionFindings(preview.findingsByStage);
  const blocking = F.filter((f) => f.class === 'ERROR' || f.class === 'BLOCK'), notes = F.filter((f) => f.class !== 'ERROR' && f.class !== 'BLOCK');
  const first = STAGES.find((k) => stages[k] === 'blocked'), firstKo = first ? STAGE_KO[first] : null;
  const L = [];
  // v3.2 preset-apply (V32_ENGINE_PLAN 2.5): same body, its own header, input label, one manual line and closing line; preview bytes unchanged
  L.push(apply ? cut('프리셋 적용 · ' + ps.nameKo + ' · ' + (apply.written ? '저장됨' : '저장하지 않음'), 64) : cut('프리셋 미리보기 · ' + ps.nameKo + ' · 적용되지 않음 (읽기 전용, 아무것도 저장하지 않음)', 64));
  const c = inp.configDraft || (apply && inp.q1) || {}, o = inp.observations || {}, pl = inp.payload || {};
  L.push(cut((apply && !inp.configDraft && inp.q1 ? 'Q1 입력: ' : '초안 C: ') + mid(c.path, 100, 40) + ' · ' + c.bytes + ' B · ' + hex12(c.sha256), 160));
  L.push(cut('관찰 O: ' + mid(o.path, 100, 40) + ' · ' + o.bytes + ' B · ' + hex12(o.sha256), 160));
  L.push(cut('페이로드 P: ' + mid(pl.path, 100, 40) + ' · 트리 ' + hex12(pl.treeSha256) + ' · 핀 ' + hex12(pl.pinSha256), 160));
  L.push(cut('기준표: ' + cut(pl.baselineVersion, 40) + ' · ' + hex12(pl.baselineSha256), 80));
  const nz = inp.normalized || {}, parts = [...(nz.derivedDropped ? ['derived 무시'] : []), ...(nz.installReset ? ['install 비움'] : [])];
  if (parts.length) L.push(cut('입력 정리: ' + parts.join(' · '), 40));
  L.push(cut('단계: ' + STAGES.map((k) => STAGE_KO[k] + ' ' + (STATE_KO[stages[k]] || STATE_KO['not-run'])).join(' · ') + (firstKo ? ' (' + firstKo + '에서 차단)' : ''), 160));
  if (apply) { const m = apply.manual || { kept: [], reset: [], conflicts: [] }; L.push(cut('직접 값: 유지 ' + m.kept.length + ' · 초기화 ' + m.reset.length + ' · 충돌 ' + m.conflicts.length + (m.conflicts.length ? ' (' + m.conflicts.map((x) => x.key).join(', ') + ')' : ''), 240)); }
  if (!blocking.length) L.push(cut('결과: 차단 없음 · 이 제안은 적용되지 않았습니다', 600));
  else {
    const counts = new Map();
    for (const f of blocking) counts.set(f.code, (counts.get(f.code) || 0) + 1);
    const codes = [...counts.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), more = (k) => (k > 0 ? ' 외 ' + k + '개 코드' : '');
    let line = '결과: 차단 · 차단 코드 ', shown = 0;
    for (const code of codes) {
      const next = line + (shown ? ', ' : '') + cut(code, 40) + '×' + counts.get(code);
      if (next.length + more(codes.length - shown - 1).length > 600) break;
      line = next; shown++;
    }
    L.push(cut(line + more(codes.length - shown), 600));
  }
  L.push(...blockLines('차단 사항 ' + blocking.length + '건', blocking.map(findingItem), 2400));
  if (!preview.providers) L.push(cut('풀: 계산하지 않음 (' + (firstKo || '') + '에서 차단)', 80));
  else {
    const items = [];
    for (const p of PROVIDERS) {
      const x = preview.providers[p];
      if (!x) continue;
      const absent = x.observations === 'absent' ? ' · 관찰 기록 없음' : '';
      items.push(p + ' 현재: ' + poolTxt(x.current));
      if (x.status === 'set') items.push(p + ' 제안: ' + x.pool.map((e) => cut(e.model, 64) + '×' + byEffort(e.efforts).join('/') + ' ' + (TIER_KO[e.evidence && e.evidence.state] || '')).join(', ') + ' [' + cut(x.source, 40) + ']' + (x.used ? '' : ' (사용하지 않는 칸)') + absent);
      else items.push(p + ' 제안: ' + (x.status === 'kept-unused' ? '사용 안 함 · 현재 풀 유지' : '제안 풀 없음 (차단)') + absent);
      for (const om of x.omitted || []) items.push('제외 ' + cut(om.model, 64) + (om.effort ? '/' + om.effort : '') + ': ' + om.reason);
    }
    L.push(...blockLines('풀 (현재 → 제안)', items, 3000));
  }
  if (!preview.changes) L.push(cut('배정 변경: 계산하지 않음 (' + (firstKo || '') + '에서 차단)', 80));
  else {
    const ch = preview.changes;
    const rows = ch.cells.map((r) => r.key + ' [' + r.kind + ']: ' + sideTxt(r.from) + (r.from ? ' (' + originKo(r.from.origin) + ')' : '') + ' → ' + sideTxt(r.to));
    L.push(...blockLines('배정 변경 ' + ch.cells.length + '칸' + (ch.blockedByValidate ? ' (검증에서 차단 · 이대로는 쓸 수 없음)' : '') + ' · 변경 없음 ' + ch.unchangedCells + '칸', rows, 3400));
  }
  L.push(...blockLines('기타 알림 ' + notes.length + '건', notes.map(findingItem), 1000));
  L.push(apply ? cut(apply.written ? '저장했습니다. 다음: validate → plan → Q6 승인 → install' : blocking.length ? '저장하지 않았습니다. 차단 사항을 고친 뒤 다시 적용하세요.' : '저장하지 않았습니다 (--out 없음).', 60) : cut('이 미리보기는 C를 바꾸지 않습니다. Q2로 돌아갑니다.', 40));
  return L.join('\n');
}


// ---------------- v3.2 stateless preset apply (V32_ENGINE_PLAN 2.2-2.4; card-v32-engine-01) ----------------
export const PRESET_NAME_KO = { balanced: '균형형', economy: '절약형', 'max-performance': '최대 성능형' };
const KEEP = ['manual', 'manual-unranked', 'out-of-range'];
const cellKey = (x) => (x.role === 'artCorrection' ? 'artCorrection' : x.role === 'delegate' ? 'delegate#' + x.delegateIndex : x.track + '/' + x.role + '/' + x.tier);
const ovKey = (o) => 'backup:' + o.track + '/' + o.role + '/' + o.tier;
/** 2.4 Q1 shape {modeId, displayName, triggers, providers?}: an error string, or null. */
export function q1Error(q1) {
  if (!q1 || typeof q1 !== 'object' || Array.isArray(q1)) return 'Q1 must be an object';
  const ks = Object.keys(q1).sort().filter((k) => k !== 'providers');
  if (ks.join(',') !== 'displayName,modeId,triggers') return 'Q1 needs exactly modeId, displayName and triggers';
  if (typeof q1.modeId !== 'string' || typeof q1.displayName !== 'string' || !Array.isArray(q1.triggers) || !q1.triggers.length || !q1.triggers.every((t) => typeof t === 'string')) return 'Q1 modeId and displayName are strings, triggers a non-empty string array';
  if ('providers' in q1 && (!Array.isArray(q1.providers) || !q1.providers.length || !q1.providers.every((p) => typeof p === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(p)) || new Set(q1.providers).size !== q1.providers.length)) return 'Q1 providers must be a non-empty unique list of valid agent IDs';
  return null;
}
function defaultHomeFor(p, homeDir) {
  const hd = (homeDir || '~').replace(/\\/g, '/').replace(/\/+$/, '');
  // v3.7.3: Claude always gets the default folder; no account is recorded, whatever the observations were taken for
  if (p === 'claude') return { id: 'claude-global', kind: 'global-claude', skillsDir: hd + '/.claude/skills', links: ['entry', 'external'] };
  if (p === 'codex') return { id: 'codex-global', kind: 'global-agents', skillsDir: hd + '/.codex/skills', links: ['entry', 'external'] };
  if (p === 'antigravity') return { id: 'antigravity-global', kind: 'global-antigravity', skillsDir: hd + '/.gemini/config/skills', links: ['entry', 'external'] };
  return { id: p + '-global', kind: 'global-orca', skillsDir: hd + '/.orca/agent-skills/' + p, links: ['entry', 'external'] };
}
/** 2.4 K0: the payload template with mode.id/displayName/triggers replaced, adapted dynamically to 1, 2, or 3 active providers and observed accounts. */
export function materializeQ1(template, q1, O = null, homeDir = null) {
  const K = JSON.parse(JSON.stringify(template));
  K.mode = { ...K.mode, id: q1.modeId, displayName: q1.displayName, triggers: q1.triggers.slice() };
  const obsProvs = O && O.providers ? Object.keys(O.providers) : [];
  const tplProvs = Object.keys(K.providers);
  const active = q1.providers ? q1.providers.filter((p) => own(K.providers, p) || obsProvs.includes(p)) : (obsProvs.length ? obsProvs : tplProvs);
  if (active.length) {
    for (const p of Object.keys(K.providers)) if (!active.includes(p)) delete K.providers[p];
    for (const p of active) {
      const selAcct = p === 'claude' ? { kind: 'global' } : O && O.providers && O.providers[p] && O.providers[p].account && O.providers[p].account.selected;
      if (!K.providers[p]) {
        const oms = (O && O.providers && O.providers[p] && O.providers[p].models || []).filter((m) => ['observed', 'declared'].includes(m.evidence.state) && m.efforts.length > 0);
        K.providers[p] = { agent: p, account: selAcct && typeof selAcct === 'object' ? JSON.parse(JSON.stringify(selAcct)) : { kind: 'global' }, allowedPool: oms.slice(0, 4).map((m) => ({ model: m.id, efforts: m.efforts.slice() })) };
      } else if (selAcct && typeof selAcct === 'object') K.providers[p].account = JSON.parse(JSON.stringify(selAcct));
    }
    const isTestHomes = Array.isArray(K.homes && K.homes.allowlist) && K.homes.allowlist.some((h) => typeof h.skillsDir === 'string' && h.skillsDir.includes('/qa/tmp/'));
    if (!isTestHomes) {
      K.homes.allowlist = active.map((p) => defaultHomeFor(p, homeDir));
    } else if (active.length < tplProvs.length) {
      const filtered = K.homes.allowlist.filter((h) => !h.provider || active.includes(h.provider));
      if (filtered.length) K.homes.allowlist = filtered;
    }
    const needsReassign = active.length < 3 || Object.values(K.tracks).some((tr) => Object.values(tr).some((r) => r && (!active.includes(r.provider) || (r.backup && !active.includes(r.backup)))));
    if (needsReassign) {
      if (active.length === 1) {
        const [p0] = active;
        K.tracks = {
          implementation: { owner: { provider: p0, backup: null, cells: {} }, stageReviewer: { provider: p0, backup: null, cells: {} }, finalQa: { provider: p0, backup: null, cells: {} } },
          planning: { owner: { provider: p0, backup: null, cells: {} }, stageReviewer: { provider: p0, backup: null, cells: {} } },
          art: { owner: { provider: p0, backup: null, cells: {} }, stageReviewer: { provider: p0, backup: null, cells: {} }, finalQa: null },
        };
        if (K.artCorrection) K.artCorrection = { provider: p0, backup: null };
      } else if (active.length === 2) {
        const [p0, p1] = active;
        K.tracks = {
          implementation: { owner: { provider: p0, backup: p1, cells: {} }, stageReviewer: { provider: p1, backup: p0, cells: {} }, finalQa: { provider: p1, backup: p0, cells: {} } },
          planning: { owner: { provider: p1, backup: p0, cells: {} }, stageReviewer: { provider: p0, backup: p1, cells: {} } },
          art: { owner: { provider: p1, backup: p0, cells: {} }, stageReviewer: { provider: p0, backup: p1, cells: {} }, finalQa: null },
        };
        if (K.artCorrection) K.artCorrection = { provider: p0, backup: p1 };
      } else if (K.artCorrection && K.artCorrection.backup && !active.includes(K.artCorrection.backup)) {
        K.artCorrection.backup = active.find((x) => x !== K.artCorrection.provider) || null;
      }
      if (Array.isArray(K.toolDelegates)) K.toolDelegates = K.toolDelegates.filter((g) => !g.route || g.route.kind !== 'provider' || active.includes(g.route.provider));
    }
  }
  return K;
}
/** 2.2 step 1b (--reset-manual only): every override removed, then canonBackupPolicy (caps kept). Returns {C, reset}. */
export function stripOverrides(C) {
  const K = JSON.parse(JSON.stringify(C)), reset = [];
  if (K.backupPolicy) {
    for (const o of K.backupPolicy.overrides || []) reset.push({ key: ovKey(o), reason: 'override' });
    const b = canonBackupPolicy({ ...K.backupPolicy, overrides: [] });
    if (b) K.backupPolicy = b; else delete K.backupPolicy;
  }
  return { C: K, reset };
}
/** 2.3 presetDraft: keep/clear decided by the origins against C's own (old) pool; validity is judged later against Y's new pool (step 5).
 *  Default: manual, manual-unranked and out-of-range stored values (role cells, artCorrection, provider delegates) and every override are kept;
 *  recommended, clamped and absent values are cleared for the refill. resetManual: equals buildPresetDraft (everything cleared and refilled). */
export function presetDraft(C, O, bl, providers, { resetManual = false } = {}) {
  if (resetManual) {
    const A = resolveCells(C, O, bl), reset = [];
    for (const x of [...A.cells, ...A.delegateCells]) if (!x.mirror && KEEP.includes(x.origin)) reset.push({ key: cellKey(x), reason: x.origin === 'out-of-range' ? 'out-of-range' : 'manual' });
    return { K: buildPresetDraft(C, providers), manual: { kept: pinnedSlots(C), reset } };
  }
  const A = resolveCells(C, O, bl), K = JSON.parse(JSON.stringify(C)), kept = pinnedSlots(C);
  delete K.derived;
  K.install = null;
  for (const [p, x] of Object.entries(providers)) if (x.status === 'set') K.providers[p].allowedPool = x.pool.map((e) => ({ model: e.model, efforts: e.efforts.slice() }));
  for (const x of A.cells) {
    if (x.mirror) continue;
    if (KEEP.includes(x.origin)) { kept.push(cellKey(x)); continue; }
    if (x.role === 'artCorrection') { delete K.artCorrection.model; delete K.artCorrection.effort; } else if (K.tracks[x.track][x.role].cells) delete K.tracks[x.track][x.role].cells[x.tier];
  }
  for (const x of A.delegateCells) {
    if (KEEP.includes(x.origin)) { kept.push(cellKey(x)); continue; }
    const r = K.toolDelegates[x.delegateIndex].route; delete r.model; delete r.effort;
  }
  if (K.backupPolicy) for (const o of K.backupPolicy.overrides || []) kept.push(ovKey(o));
  return { K, manual: { kept, reset: [] } };
}
/** 2.3 manual.conflicts from the gate findings against Y (E17 of the draft gate, B2.pool-range of validate): [{key, code}]. */
export function conflictsOf(F) {
  const out = [], seen = new Set();
  for (const f of F) {
    if (!(f.code === 'B2.pool-range' || f.code.startsWith('E17.'))) continue;
    let key = null;
    if (f.path) key = f.path;
    else if (f.route === 'backup' && f.track && f.tiers) key = 'backup:' + f.track + '/' + f.role + '/' + f.tiers[0];
    else if (f.role === 'artCorrection') key = 'artCorrection';
    else if (f.role === 'delegate') { const m = String(f.message), i = m.indexOf('/toolDelegates/'); key = 'delegate#' + (i >= 0 ? parseInt(m.slice(i + 15), 10) : '?'); }
    else if (f.track && f.tiers) key = f.track + '/' + f.role + '/' + f.tiers[0];
    if (!key || seen.has(key + '\0' + f.code)) continue;
    seen.add(key + '\0' + f.code);
    out.push({ key, code: f.code });
  }
  return out;
}
/** Reference port of rules-lite presetTransition (carry-over #3): old pool of C -> new pools; returns {config, findings (codes), res, manual}. */
export function presetTransition(C, obs, bl, newPools, { resetManual = false } = {}) {
  const res0 = resolveCells(C, obs, bl), K = JSON.parse(JSON.stringify(C)), kept = pinnedSlots(C), reset = [];
  for (const p of Object.keys(newPools)) if (K.providers[p]) K.providers[p].allowedPool = JSON.parse(JSON.stringify(newPools[p]));
  if (resetManual && K.backupPolicy) {
    for (const o of K.backupPolicy.overrides || []) reset.push({ key: ovKey(o), reason: 'override' });
    const b = canonBackupPolicy({ ...K.backupPolicy, overrides: [] });
    if (b) K.backupPolicy = b; else delete K.backupPolicy;
  } else if (K.backupPolicy) for (const o of K.backupPolicy.overrides || []) kept.push(ovKey(o));
  for (const x of res0.cells) {
    if (x.mirror || x.role === 'artCorrection') continue;
    const keep = !resetManual && KEEP.includes(x.origin), key = x.track + '/' + x.role + '/' + x.tier;
    if (keep) { kept.push(key); continue; }
    if (resetManual && KEEP.includes(x.origin)) reset.push({ key, reason: x.origin === 'out-of-range' ? 'out-of-range' : 'manual' });
    delete K.tracks[x.track][x.role].cells[x.tier];
  }
  const fill = resolveCells(K, obs, bl, { draft: true });
  for (const x of fill.cells) if (x.filled && x.role !== 'artCorrection') K.tracks[x.track][x.role].cells[x.tier] = { model: x.model, effort: x.effort };
  const ev = evaluate31(K, obs, bl), conflicts = ev.findings.filter((f) => f.code === 'B2.pool-range').map((f) => ({ key: f.message.slice(0, f.message.indexOf(' ')), code: f.code, suggest: !!f.suggest }));
  return { config: K, findings: ev.findings.map((f) => f.code), res: ev.res, manual: { provenance: 'computed', kept, reset, conflicts } };
}
