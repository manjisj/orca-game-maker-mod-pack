// v3.1 hybrid recommender (V31_PLAN 2.2-2.9, 3.1, 3.3): pools, eligibility and candidate sets, model-major ladders, nearest clamping
// (equal distance -> lower index), 1:1 backup derivation, origin recomputation, the unregistered-model offline gate (6 states, ask once,
// 0 network calls), the Q3 capability preflight and the pure recommend() orchestration. Exact port of design/tools-check/rules-lite.cjs
// (zero drift is asserted by test/schema.test.mjs over every reference rule case). Pure functions; the only I/O is loadBaseline (one file read).
// No http, https, net, dns or child_process import and no fetch call (T-RC-11).
import { secondarySlots, secondaryRows } from './tracks.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { canonical, sha256 } from './canonical-json.mjs';
import { resolveDeveloper } from './developer.mjs';

export const TRACKS = ['implementation', 'planning', 'art'], ROLES = ['owner', 'stageReviewer', 'finalQa'], TIERS = ['S', 'M', 'L'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'], PROVIDERS = ['claude', 'codex', 'antigravity'];
export const ACTIVE = { implementation: { owner: TIERS, stageReviewer: TIERS, finalQa: ['M', 'L'] }, planning: { owner: TIERS, stageReviewer: TIERS }, art: { owner: TIERS, stageReviewer: TIERS, finalQa: ['L'] } };
export const QA_TIERS = { implementation: ['M', 'L'], planning: [], art: ['L'] };
export const ABBR = { claude: 'cl', codex: 'cx', antigravity: 'ag' }, TRK_KO = { implementation: '구현', planning: '기획', art: '아트' };
export const ROLE_KO = { owner: '담당', stageReviewer: '검수', finalQa: 'QA', artCorrection: '보정', delegate: '위임' };
export const cellEq = (a, b) => !!a && !!b && a.model === b.model && a.effort === b.effort;
export const cellTxt = (c) => c.model + '/' + c.effort;
export const rungsOf = (entries) => entries.flatMap((e) => EFFORTS.filter((x) => e.efforts.includes(x)).map((effort) => ({ model: e.model, effort })));
export const sortU = (a) => [...new Set(a)].sort();

export const providerLadderEntries = (bl, obs, p) => {
  if (bl && bl.ladders && bl.ladders[p]) return bl.ladders[p];
  const o = obs && obs.providers && obs.providers[p];
  return o ? o.models.filter((m) => ['observed', 'declared'].includes(m.evidence.state) && m.efforts.length > 0).map((m) => ({ model: m.id, efforts: m.efforts, developer: m.developer })) : [];
};
export const anchorFor = (bl, level, p, rungs) => {
  if (bl && bl.anchors && bl.anchors[level] && bl.anchors[level][p]) return bl.anchors[level][p];
  if (!rungs || !rungs.length) return null;
  const n = rungs.length;
  const idx = level === 'light' ? 0 : level === 'balanced' ? Math.floor((n - 1) / 3) : level === 'strong' ? Math.floor((2 * (n - 1)) / 3) : n - 1;
  return rungs[Math.max(0, Math.min(n - 1, idx))];
};
/** 2.2 effective ladder: baseline rungs (model-major, canonical effort order), then the placements of p in array order, each block after its anchor. */
export function ladderOf(bl, cfg, p, obs = null) {
  let rungs = rungsOf(providerLadderEntries(bl, obs, p));
  const err = [];
  for (const pl of ((cfg.recommendationPolicy || {}).placements || []).filter((x) => x.provider === p)) {
    if (rungs.some((r) => r.model === pl.model) || (pl.source === 'official-doc') !== (typeof pl.ref === 'string')) { err.push('E14.placement'); continue; }
    let at = 0;
    if (pl.after) { const i = rungs.findIndex((r) => cellEq(r, pl.after)); if (i < 0) { err.push('E14.placement'); continue; } at = i + 1; }
    rungs = [...rungs.slice(0, at), ...rungsOf([pl]), ...rungs.slice(at)];
  }
  return { rungs, err };
}
export const isLegacy = (bl, p, m) => (bl.legacy[p] || []).some((rx) => new RegExp(rx, 'u').test(m));
/** An effort-suffixed alias of a baseline rung (gemini-4-neon-high next to gemini-4-neon) is the same rung: never unregistered, never pooled. */
export function aliasOf(bl, p, m) {
  const a = bl.aliases && bl.aliases[p];
  if (!a || !bl.ladders || !bl.ladders[p]) return null;
  const x = new RegExp(a, 'u').exec(m);
  if (!x) return null;
  const r = { model: x[1], effort: x[2] };
  return rungsOf(bl.ladders[p]).some((y) => cellEq(y, r)) ? r : null;
}
/** Selectable observed models: evidence observed or declared, at least one effort, not an alias. */
export const obsModels = (obs, bl, p) => { const o = obs.providers[p]; return o ? o.models.filter((m) => ['observed', 'declared'].includes(m.evidence.state) && m.efforts.length > 0 && !aliasOf(bl, p, m.id)) : []; };
export const obsOK = (obs, bl, p, m, e) => obsModels(obs, bl, p).some((x) => x.id === m && x.efforts.includes(e));
/** 2.3 (carry-over #1): elig over allowedPool(p); with no pool (recommend draft only) over the whole selectable observed set. */
export const poolBase = (cfg, obs, bl, p) => { const P = cfg.providers[p]; return P && P.allowedPool ? P.allowedPool : obsModels(obs, bl, p).map((m) => ({ model: m.id, efforts: m.efforts })); };
export const elig = (cfg, obs, bl, p) => poolBase(cfg, obs, bl, p).flatMap((e) => EFFORTS.filter((x) => e.efforts.includes(x) && obsOK(obs, bl, p, e.model, x)).map((effort) => ({ model: e.model, effort })));
export const cand = (cfg, obs, bl, p) => { const E = elig(cfg, obs, bl, p); return ladderOf(bl, cfg, p, obs).rungs.filter((r) => E.some((x) => cellEq(x, r))); };
/** config.schema allowedPool maxItems (providers.<p>.allowedPool): a generated default pool never exceeds it (Gate 3 r2 #2). */
export const POOL_MAX = 8;
/** Models a draft already stores for provider p (role cells in iteration order, then artCorrection, then provider delegates). */
export function storedModels(cfg, p) {
  const out = [], add = (m) => { if (m && !out.includes(m)) out.push(m); };
  for (const t of TRACKS) for (const r of Object.keys(ACTIVE[t])) { const R = roleObj(cfg, t, r); if (R && R.provider === p && R.cells) for (const T of ACTIVE[t][r]) if (R.cells[T]) add(R.cells[T].model); }
  if (cfg.artCorrection && cfg.artCorrection.provider === p) add(cfg.artCorrection.model);
  for (const {cell} of secondarySlots(cfg)) if (cell?.provider === p) add(cell.model);
  for (const g of cfg.toolDelegates) if (g.route.kind === 'provider' && g.route.provider === p) add(g.route.model);
  return out;
}
/** 2.5 default pool for a missing allowedPool: ranked, non-legacy observed rungs grouped by model (efforts = observed AND ladder), in ladder order.
 *  Gate 3 r2 #2: at most POOL_MAX models. When more qualify, the kept set is chosen by one deterministic priority and then listed in ladder
 *  order: (1) models of the draft's stored cells of p (a kept stored cell never turns out-of-range), (2) the model of pick(anchor) over the
 *  uncapped candidates for every baseline level in bl.levels order (so every filled and derived cell is the same as without the cap),
 *  (3) the remaining models by their ladder distance to the nearest anchor rung of p (min over the model's candidate rungs and the levels),
 *  equal distance -> the model whose first rung has the lower ladder index. */
export function defaultPool(cfg, obs, bl, p) {
  const out = [], C = cand(cfg, obs, bl, p).filter((r) => !isLegacy(bl, p, r.model));
  for (const r of C) {
    let e = out.find((x) => x.model === r.model);
    if (!e) out.push((e = { model: r.model, efforts: [] }));
    e.efforts.push(r.effort);
  }
  if (out.length <= POOL_MAX) return out;
  const keep = [], add = (m) => { if (keep.length < POOL_MAX && !keep.includes(m) && out.some((e) => e.model === m)) keep.push(m); };
  storedModels(cfg, p).forEach(add);
  const L = ladderOf(bl, cfg, p, obs).rungs;
  for (const lv of bl.levels) { const a = anchorFor(bl, lv, p, L); const d = a ? pick(L, C, a) : null; if (d) add(d.cell.model); }
  const ix = (c) => L.findIndex((r) => cellEq(r, c)), A = bl.levels.map((lv) => ix(anchorFor(bl, lv, p, L))).filter((i) => i >= 0);
  const dist = (m) => Math.min(...C.filter((r) => r.model === m).map((r) => Math.min(...A.map((a) => Math.abs(ix(r) - a)))));
  const first = (m) => L.findIndex((r) => r.model === m);
  out.map((e) => e.model).sort((a, b) => dist(a) - dist(b) || first(a) - first(b)).forEach(add);
  return out.filter((e) => keep.includes(e.model));
}
/** 2.4 nearest pick over C (ranked candidates) in ladder L around anchor; equal distance picks the lower index (D5). */
export function pick(L, C, anchor) {
  if (!C.length) return null;
  const ix = (c) => L.findIndex((r) => cellEq(r, c)), a = ix(anchor);
  let best = null, bd = Infinity, bi = Infinity;
  for (const c of C) { const i = ix(c), d = Math.abs(i - a); if (d < bd || (d === bd && i < bi)) { best = c; bd = d; bi = i; } }
  if (bd === 0) return { cell: { model: best.model, effort: best.effort } };
  const ci = C.map(ix), lo = Math.min(...ci), hi = Math.max(...ci);
  return { cell: { model: best.model, effort: best.effort }, clamp: { from: { model: anchor.model, effort: anchor.effort }, to: { model: best.model, effort: best.effort }, distance: bd, bound: bi > a ? (bi === lo ? 'lower' : 'nearest') : (bi === hi ? 'upper' : 'nearest') } };
}
export const profOf = (bl, track, role, tier, cap) => (role === 'artCorrection' ? bl.cellProfiles.artCorrection : role === 'delegate' ? bl.delegateProfiles[cap] : bl.cellProfiles[track][role][tier]);
/** 2.9 originOf: a pure function of the sealed inputs only (no stored provenance). */
export function originOf(c, E, C, L, anchor) {
  if (!E.some((x) => cellEq(x, c))) return { origin: 'out-of-range' };
  const d = pick(L, C, anchor);
  if (d && cellEq(c, d.cell)) return d.clamp ? { origin: 'clamped', clamp: d.clamp } : { origin: 'recommended' };
  return C.some((x) => cellEq(x, c)) ? { origin: 'manual' } : { origin: 'manual-unranked' };
}
export const roleObj = (cfg, t, r) => cfg.tracks[t][r];
/** finalQa null mirrors the stage reviewer (J2): same provider, same cells, same backup. */
export const effRole = (cfg, t, r) => { const o = roleObj(cfg, t, r); return r === 'finalQa' && o === null ? { ...roleObj(cfg, t, 'stageReviewer'), mirror: true } : o; };
/** Stored cell locations and the field-level patches of a suggestion (carry-over #6): never a whole artCorrection or toolDelegates item. */
export const cellLoc = (r) => (r.role === 'artCorrection' ? '/artCorrection' : r.role === 'delegate' ? '/toolDelegates/' + r.delegateIndex + '/route' : '/tracks/' + r.track + '/' + r.role + '/cells/' + r.tier);
export const patchesOf = (target, v) => (target.startsWith('/tracks/') ? [{ pointer: target, value: { model: v.model, effort: v.effort } }] : [{ pointer: target + '/model', value: v.model }, { pointer: target + '/effort', value: v.effort }]);

/** One pass in the fixed iteration order of 2.4. draft=true is recommend (missing cells filled); draft=false is validate/plan. */
export function resolveCells(cfg, obs, bl, { draft = false } = {}) {
  const memo = {}, S = (p) => memo[p] || (memo[p] = { E: elig(cfg, obs, bl, p), C: cand(cfg, obs, bl, p), L: ladderOf(bl, cfg, p, obs).rungs });
  const cells = [], backupCells = [], delegateCells = [], clamps = [], suggestions = [], need = {}, capBlocked = [];
  const needAuto = (p, where) => { (need[p] || (need[p] = [])).push(where); };
  const stored = (rec, c, p, anchor) => {
    const s = S(p);
    if (!c) {
      if (!draft) { rec.model = null; rec.effort = null; rec.origin = 'unresolved'; return rec; }
      const d = pick(s.L, s.C, anchor);
      if (!d) { needAuto(p, cellLoc(rec)); rec.model = null; rec.effort = null; rec.origin = 'unresolved'; return rec; }
      rec.model = d.cell.model; rec.effort = d.cell.effort; rec.origin = d.clamp ? 'clamped' : 'recommended'; if (d.clamp) rec.clamp = d.clamp; rec.filled = true; return rec;
    }
    rec.model = c.model; rec.effort = c.effort;
    const o = originOf(c, s.E, s.C, s.L, anchor);
    rec.origin = o.origin; if (o.clamp) rec.clamp = o.clamp;
    if (o.origin === 'out-of-range' && s.C.length) {
      const ranked = s.L.some((x) => cellEq(x, c)), v = pick(s.L, s.C, ranked ? c : anchor).cell, target = cellLoc(rec);
      suggestions.push({ target, value: v, reason: poolBase(cfg, obs, bl, p).some((e) => e.model === c.model && e.efforts.includes(c.effort)) ? 'not-observed' : 'outside-pool', patches: patchesOf(target, v) });
    }
    return rec;
  };
  for (const t of TRACKS) for (const r of Object.keys(ACTIVE[t])) {
    const R = effRole(cfg, t, r);
    for (const T of ACTIVE[t][r]) {
      const base = { track: t, role: r, tier: T, route: 'primary', provider: R.provider };
      if (R.mirror) { const sr = cells.find((x) => x.track === t && x.role === 'stageReviewer' && x.tier === T); cells.push({ ...base, model: sr.model, effort: sr.effort, origin: 'mirror', mirror: true }); continue; }
      cells.push(stored({ ...base, mirror: false }, R.cells && R.cells[T], R.provider, anchorFor(bl, profOf(bl, t, r, T).level, R.provider, S(R.provider).L)));
    }
  }
  if (cfg.artCorrection) {
    const A = cfg.artCorrection, base = { track: null, role: 'artCorrection', tier: null, route: 'primary', provider: A.provider, mirror: false };
    cells.push(stored(base, A.model && A.effort ? { model: A.model, effort: A.effort } : null, A.provider, anchorFor(bl, profOf(bl, null, 'artCorrection').level, A.provider, S(A.provider).L)));
  }
  // 2.7 1:1 backups: pick(q, anchor of the same (profile, level)); only cand(q); finalQa null inherits the stage reviewer's backup cells (mirror entries).
  // v3.2 2.7b (V32_ENGINE_PLAN 3.4): override first (checked against elig(q), never cand(q) alone), else derived with the role-group cap.
  // Gate 1 carry-over #4: the cap compares d.cell.effort; the capped value is the highest rung of d.cell.model in Ccap when that same-model subset is
  // non-empty, else pick(L, Ccap, d.cell); an empty Ccap keeps d with its v3.1 origin and records capBlocked (B2.backup-cap, never a suggestion).
  const bp = cfg.backupPolicy || {}, caps = bp.maxEffortByRoleGroup || {}, ovs = bp.overrides || [];
  for (const t of TRACKS) for (const r of Object.keys(ACTIVE[t])) {
    const R = effRole(cfg, t, r);
    if (!R.backup) continue;
    for (const T of ACTIVE[t][r]) {
      const base = { track: t, role: r, tier: T, route: 'backup', provider: R.backup };
      if (R.mirror) { const sb = backupCells.find((x) => x.track === t && x.role === 'stageReviewer' && x.tier === T); backupCells.push({ ...base, model: sb.model, effort: sb.effort, origin: 'mirror', mirror: true }); continue; }
      const q = R.backup, s = S(q), a = anchorFor(bl, profOf(bl, t, r, T).level, q, s.L), rec = { ...base, mirror: false }, g = ROLE_GROUP[r], c = caps[g];
      const Ccap = c ? s.C.filter((x) => rank(x.effort) <= rank(c)) : s.C, oi = ovs.findIndex((o) => o.track === t && o.role === r && o.tier === T);
      if (oi >= 0) {
        const o = ovs[oi], v = { model: o.model, effort: o.effort }, origin = s.C.some((x) => cellEq(x, v)) ? 'override' : s.E.some((x) => cellEq(x, v)) ? 'override-unranked' : 'out-of-range';
        if (origin === 'out-of-range') {
          const w = pick(s.L, Ccap, s.L.some((x) => cellEq(x, v)) ? v : a);
          if (w) {
            const target = '/backupPolicy/overrides/' + oi;
            suggestions.push({ target, value: w.cell, reason: poolBase(cfg, obs, bl, q).some((e) => e.model === v.model && e.efforts.includes(v.effort)) ? 'not-observed' : 'outside-pool',
              patches: [{ pointer: target + '/model', value: w.cell.model }, { pointer: target + '/effort', value: w.cell.effort }] });
          }
        }
        backupCells.push({ ...rec, model: v.model, effort: v.effort, origin, overrideIndex: oi });
        continue;
      }
      const d = pick(s.L, s.C, a);
      if (!d) { needAuto(q, 'backup ' + t + '/' + r + '/' + T); backupCells.push({ ...rec, model: null, effort: null, origin: 'unresolved' }); continue; }
      if (c && rank(d.cell.effort) > rank(c)) {
        if (Ccap.length) {
          const same = Ccap.filter((x) => x.model === d.cell.model), v = same.length ? same.reduce((b, x) => (rank(x.effort) > rank(b.effort) ? x : b)) : pick(s.L, Ccap, d.cell).cell;
          backupCells.push({ ...rec, model: v.model, effort: v.effort, origin: 'derived-capped', cap: { group: g, max: c, from: { model: d.cell.model, effort: d.cell.effort } } });
          continue;
        }
        capBlocked.push({ track: t, role: r, tier: T, provider: q, group: g, max: c });
      }
      backupCells.push({ ...rec, model: d.cell.model, effort: d.cell.effort, origin: d.clamp ? 'derived-clamped' : 'derived', ...(d.clamp ? { clamp: d.clamp } : {}) });
    }
  }
  cfg.toolDelegates.forEach((g, i) => {
    if (g.route.kind !== 'provider') return;
    const p = g.route.provider;
    delegateCells.push(stored({ track: g.track, role: 'delegate', tier: null, route: 'primary', provider: p, mirror: false, delegateIndex: i }, g.route.model && g.route.effort ? { model: g.route.model, effort: g.route.effort } : null, p, anchorFor(bl, profOf(bl, null, 'delegate', null, g.capability).level, p, S(p).L)));
  });
  for (const x of [...cells, ...backupCells, ...delegateCells]) if (x.clamp && !x.mirror) {
    const c = { track: x.track, role: x.role, tier: x.tier, route: x.route };
    if (x.delegateIndex !== undefined) c.delegateIndex = x.delegateIndex;
    clamps.push({ ...c, ...x.clamp });
  }
  return { cells, backupCells, delegateCells, clamps, suggestions, needAuto: need, capBlocked };
}

/** One deterministic ceiling for every list-valued finding message (plan.schema findings[].message maxLength 400). */
export const MSG_MAX = 400;
export function listMsg(head, items, tail = '') {
  const full = head + items.join(', ') + tail;
  if (full.length <= MSG_MAX) return full;
  const more = (k) => ', ... (+' + k + ' more of ' + items.length + ')';
  let n = 0, len = head.length;
  while (n < items.length && len + (n ? 2 : 0) + items[n].length + more(items.length - n - 1).length + tail.length <= MSG_MAX) { len += (n ? 2 : 0) + items[n].length; n++; }
  const m = n ? head + items.slice(0, n).join(', ') + more(items.length - n) + tail : head + '(' + items.length + ' items, none shown)' + tail;
  return m.length <= MSG_MAX ? m : m.slice(0, MSG_MAX - 1) + '…';
}
/** 2.6 disclosure set and states (one table). */
export function unregisteredOf(cfg, obs, bl) {
  const out = [], pol = cfg.recommendationPolicy;
  // Keep the core display order stable even when config JSON was canonicalized.
  const keys = Object.keys(cfg.providers);
  const core = PROVIDERS.filter((p) => keys.includes(p));
  const extra = keys.filter((p) => !PROVIDERS.includes(p)).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  for (const p of [...core, ...extra]) {
    if (!cfg.providers[p] || !obs.providers[p] || !bl.ladders[p]) continue;
    const base = rungsOf(bl.ladders[p]), pool = cfg.providers[p].allowedPool;
    for (const m of obsModels(obs, bl, p).filter((m) => !base.some((r) => r.model === m.id)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const pl = pol.placements.find((x) => x.provider === p && x.model === m.id), dc = pol.declined.some((x) => x.provider === p && x.model === m.id), legacy = isLegacy(bl, p, m.id);
      const state = pl ? (pl.source === 'user' ? 'placed-user' : 'placed-official') : dc ? 'declined' : (pol.onlineLookupPermission === 'never' || pol.lookupConsent === 'denied') ? 'lookup-denied' : pol.lookupConsent === 'granted' ? 'lookup-granted' : 'held';
      out.push({ provider: p, model: m.id, efforts: EFFORTS.filter((e) => m.efforts.includes(e)), legacy, inAllowedPool: !!pool && pool.some((e) => e.model === m.id), state, permissionRequired: state === 'held' && !legacy });
    }
  }
  return out;
}
export function unregisteredFindings(U) {
  const F = [];
  for (const p of PROVIDERS) {
    const u = U.filter((x) => x.provider === p);
    const w5 = u.filter((x) => x.inAllowedPool && ['held', 'lookup-denied', 'lookup-granted'].includes(x.state)).map((x) => x.model);
    const i8 = u.filter((x) => x.state === 'declined' || (!x.inAllowedPool && ['held', 'lookup-denied', 'lookup-granted'].includes(x.state))).map((x) => x.model);
    if (w5.length) F.push({ code: 'W5.unregistered', class: 'WARN', message: listMsg(p + ': in-pool unregistered models allowed but excluded from automatic picks: ', w5) });
    if (i8.length) F.push({ code: 'I08.unregistered', class: 'INFO', message: listMsg(p + ': out-of-pool or declined unregistered models: ', i8) });
  }
  return F;
}
/** 3.3 requirement rows: [required caps, delegable caps] per track and role (one table feeds evaluate and the recommend Q3 preflight). */
export const REQ = { implementation: { owner: [['code.exec'], []], stageReviewer: [[], []], finalQa: [['code.exec'], []] }, planning: { owner: [['web.search'], ['web.search']], stageReviewer: [[], []] },
  art: { owner: [['image.generate', 'image.view'], ['image.generate']], stageReviewer: [['image.view'], []], finalQa: [['image.view'], []] } };
export function effectiveRoleReqs(cfg) {
  const rows = [];
  for (const t of TRACKS) for (const r of Object.keys(ACTIVE[t])) {
    const R = effRole(cfg, t, r), [caps, del] = REQ[t][r];
    rows.push({ track: t, role: r, route: 'primary', provider: R.provider, caps, delegable: del });
    if (R.backup) rows.push({ track: t, role: r, route: 'backup', provider: R.backup, caps, delegable: del });
  }
  if (cfg.artCorrection) rows.push({ track: 'art', role: 'artCorrection', route: 'primary', provider: cfg.artCorrection.provider, caps: ['code.exec', 'image.view'], delegable: [] });
  if (cfg.artCorrection?.backupCell) rows.push({ track:'art', role:'artCorrection', route:'backup', provider:cfg.artCorrection.backup, caps:['code.exec','image.view'], delegable:[] });
  return rows;
}
export const evState = (obs, p, cap) => { const o = obs.providers[p]; return o && o.capabilities[cap] ? o.capabilities[cap].state : 'missing'; };
export const e05 = (cfg, g) => g.route.kind === 'provider' && (g.route.provider === cfg.tracks[g.track].owner.provider || g.route.provider === cfg.tracks[g.track].owner.backup);
/** Carry-over #2, one rule: observed -> pass; declared|inconclusive -> W1; missing -> (delegable only, E05 delegates never count) an observed
 *  provider delegate -> pass; a declared provider delegate or an mcp/manual delegate -> W1; otherwise B3 (BLOCK, exit 2, q4Offered false). */
export function capVerdict(cfg, obs, q, cap) {
  const s = evState(obs, q.provider, cap);
  if (s === 'observed') return 'pass';
  if (s === 'declared' || s === 'inconclusive') return 'W1';
  let cover = null;
  if (q.delegable.includes(cap)) for (const g of cfg.toolDelegates.filter((x) => x.track === q.track && x.capability === cap && !e05(cfg, x))) {
    if (g.route.kind === 'provider') { const d = evState(obs, g.route.provider, cap); if (d === 'observed') { cover = 'pass'; break; } if (d === 'declared') cover = 'W1'; } else cover = 'W1';
  }
  return cover || 'B3';
}
export function capFindings(cfg, obs) {
  const F = [];
  for (const q of effectiveRoleReqs(cfg)) for (const cap of q.caps) {
    const v = capVerdict(cfg, obs, q, cap);
    if (v === 'pass') continue;
    F.push({ code: v, class: v === 'B3' ? 'BLOCK' : 'WARN', message: q.track + ' ' + q.role + '/' + q.route + ' (' + q.provider + '): ' + cap + (v === 'B3' ? ' missing, no functional delegate' : ' only declared or inconclusive'), track: q.track, role: q.role, route: q.route });
  }
  return F;
}
export function usedProviders(cfg) {
  const s = new Set();
  for (const t of TRACKS) for (const r of Object.keys(ACTIVE[t])) { const R = roleObj(cfg, t, r); if (R) { s.add(R.provider); if (R.backup) s.add(R.backup); } }
  if (cfg.artCorrection) { s.add(cfg.artCorrection.provider); if (cfg.artCorrection.backup && Object.hasOwn(cfg.providers, cfg.artCorrection.backup)) s.add(cfg.artCorrection.backup); }
  if (cfg.art3d) { s.add(cfg.art3d.provider); if (cfg.art3d.reviewer) s.add(cfg.art3d.reviewer); if (cfg.art3d.backup) s.add(cfg.art3d.backup); }
  if (cfg.audioProduction) { s.add(cfg.audioProduction.provider); if (cfg.audioProduction.reviewer) s.add(cfg.audioProduction.reviewer); if (cfg.audioProduction.backup) s.add(cfg.audioProduction.backup); }
  for (const ct of cfg.customTracks || []) { if (ct.provider) s.add(ct.provider); if (ct.reviewer) s.add(ct.reviewer); if (ct.backup) s.add(ct.backup); }
  for (const g of cfg.toolDelegates) if (g.route.kind === 'provider') s.add(g.route.provider);
  return [...s].sort();
}
/** Pure, platform-correct path comparison for evidence (win32: '\\' and '/' separate, case-insensitive; POSIX: exact). */
export const normPath = (p, platform) => { let s = String(p || ''); if (platform === 'win32') s = s.replace(/\\/g, '/').toLowerCase(); return s.replace(/\/+$/, '') || '/'; };
/** B1.account (v3.0 rule, one implementation for evaluate and the recommend Q3 preflight; Gate 3 r2 #1): a global configured account needs global
 *  evidence; a managed one needs evidence for that exact managed account (id and canonical home) and a probe role home equal to that home.
 *  v3.7.3: Claude has no recorded account. Evidence taken for a recorded one is refused whether or not the config uses Claude, so it is never
 *  published; the message names neither the id nor the folder. */
export function accountFindings(cfg, obs) {
  const F = [], np = (x) => normPath(x, obs.host && obs.host.platform), cap = (s) => (s.length > MSG_MAX ? s.slice(0, MSG_MAX - 3) + '...' : s);
  const oc = obs.providers.claude, cs = oc && oc.account && oc.account.selected;
  if (cs && cs.kind === 'orca-managed') F.push({ code: 'B1.account', class: 'BLOCK', message: 'claude: the observations were taken for a recorded Claude account, which is no longer used; run probe again, then reopen the wizard / 예전에 기록한 Claude 계정으로 만든 관측 정보입니다. probe를 다시 실행한 뒤 마법사를 다시 여세요.' });
  for (const p of usedProviders(cfg)) {
    const o = obs.providers[p], P = cfg.providers[p];
    if (!o || !P || p === 'claude') continue;
    const acct = P.account, sel = o.account.selected;
    if (acct.kind === 'global' && sel.kind !== 'global') F.push({ code: 'B1.account', class: 'BLOCK', message: cap(p + ': configured account is global but the evidence is for a managed account') });
    if (acct.kind === 'orca-managed') {
      if (!(sel.kind === 'orca-managed' && sel.id === acct.id && np(sel.home) === np(acct.home))) F.push({ code: 'B1.account', class: 'BLOCK', message: cap(p + ': probed account is not the configured managed account ' + acct.id + ' at ' + acct.home + ' (a global login is never evidence for it)') });
      else if (np(o.roleHome) !== np(acct.home)) F.push({ code: 'B1.account', class: 'BLOCK', message: cap(p + ': probe role home differs from the managed account home') });
    }
  }
  return F;
}
export function b1Findings(cfg, obs) {
  const F = [];
  for (const p of usedProviders(cfg)) {
    const o = obs.providers[p];
    if (!o) { F.push({ code: 'B1', class: 'BLOCK', message: p + ': no observations' }); continue; }
    if (o.cli.installed.state !== 'observed') F.push({ code: 'B1.cli', class: 'BLOCK', message: p + ': CLI ' + o.cli.installed.state });
    if (o.account.login.state !== 'observed') F.push({ code: 'B1.login', class: 'BLOCK', message: p + ': login ' + o.account.login.state });
  }
  return F;
}
/** Early config errors (resolution impossible): E01, E02, E14. These and every E00 seal the early-BLOCK preimage (recommendation null). */
export function configErrors(cfg, { draft = false } = {}) {
  const F = [], provs = Object.keys(cfg.providers), ref = (p, w) => { if (p && !provs.includes(p)) F.push({ code: 'E01.ref', class: 'ERROR', message: w + ' references ' + p }); };
  for (const t of TRACKS) for (const r of Object.keys(ACTIVE[t])) {
    const R = roleObj(cfg, t, r);
    if (!R) continue;
    ref(R.provider, t + '.' + r); ref(R.backup, t + '.' + r + '.backup');
    if (R.backup && R.backup === R.provider) F.push({ code: 'E01.backup-self', class: 'ERROR', message: t + '.' + r + ': backup equals provider' });
    if (!draft) for (const T of ACTIVE[t][r]) if (!R.cells || !R.cells[T]) F.push({ code: 'E02.incomplete', class: 'ERROR', message: t + '.' + r + ' cell ' + T + ' missing' });
  }
  if (cfg.artCorrection) { ref(cfg.artCorrection.provider, 'artCorrection'); if (!draft && !(cfg.artCorrection.model && cfg.artCorrection.effort)) F.push({ code: 'E02.incomplete', class: 'ERROR', message: 'artCorrection model/effort missing' }); }
  for (const {parent,field,path,cell,provider} of secondarySlots(cfg)) {
    if ((provider && !provs.includes(provider)) || (cell && (!provider || cell.provider !== provider || (field === 'reviewer' && provider === parent.provider))))
      F.push({ code:'E01.ref', class:'ERROR', path, message:path+' requires a matching configured provider distinct from the owner' });
    if (field === 'backup' && provider && provider === parent.provider)
      F.push({ code:'E01.backup-self', class:'ERROR', path, message:path+' backup equals provider' });
  }
  cfg.toolDelegates.forEach((g, i) => { if (g.route.kind !== 'provider') return; ref(g.route.provider, 'toolDelegates[' + i + ']'); if (!draft && !(g.route.model && g.route.effort)) F.push({ code: 'E02.incomplete', class: 'ERROR', message: 'toolDelegates[' + i + '] model/effort missing' }); });
  for (const p of provs) {
    const pool = cfg.providers[p].allowedPool;
    if (!pool) { if (!draft && usedProviders(cfg).includes(p)) F.push({ code: 'E02.incomplete', class: 'ERROR', message: p + ': allowedPool missing' }); continue; }
    const ms = pool.map((e) => e.model);
    if (new Set(ms).size !== ms.length) F.push({ code: 'E02.pool-duplicate', class: 'ERROR', message: p + ': model listed twice' });
  }
  const pol = cfg.recommendationPolicy;
  for (const pl of pol.placements) if (pol.declined.some((d) => d.provider === pl.provider && d.model === pl.model)) F.push({ code: 'E14.placement-conflict', class: 'ERROR', message: pl.provider + ' ' + pl.model });
  F.push(...backupPolicyErrors(cfg));
  return { F, bl: null };
}
export function placementErrors(cfg, bl) { const F = []; for (const p of PROVIDERS) if (cfg.providers[p]) for (const e of ladderOf(bl, cfg, p).err) F.push({ code: e, class: 'ERROR', message: p + ': invalid placement' }); return F; }
// Explicit choices are never clamped. Borrowed rows use the same evidence as the picker.
export function secondaryFindings(cfg, obs, bl, rows = secondaryRows(cfg)) {
  const F = [];
  for (const x of rows) {
    const {provider, role, route, path, tier} = x;
    const E = elig(cfg, obs, bl, provider);
    if (E.some(c => cellEq(c, x))) continue;
    const code = !x.model ? 'E02.incomplete' : E.length ? 'B2.pool-range' : 'B2.pool-empty';
    F.push({code, class:x.model ? 'BLOCK':'ERROR', role, route, path, ...(tier ? {tiers:[tier]} : {}),
      message:path+' '+(tier || '')+' '+provider+' '+(x.model || '?')+'/'+(x.effort || '?')+' is unavailable'});
  }
  return F;
}
/** Pool and cell findings after resolution. draft (recommend): an out-of-range present cell is reported with its suggestion only. */
export function poolFindings(cfg, obs, bl, res, { draft = false } = {}) {
  const F = [], used = usedProviders(cfg);
  for (const p of used) {
    const E = elig(cfg, obs, bl, p), pool = cfg.providers[p].allowedPool;
    if (pool) { const bad = []; for (const e of pool) for (const x of e.efforts) if (!obsOK(obs, bl, p, e.model, x)) bad.push(e.model + '/' + x); if (bad.length) F.push({ code: 'I06.pool-unobserved', class: 'INFO', message: listMsg(p + ': ', bad) }); }
    if (!E.length) { F.push({ code: 'B2.pool-empty', class: 'BLOCK', message: p + ': no allowed model is observed' }); continue; }
    if (res.needAuto[p]) F.push({ code: 'B2.pool-unranked', class: 'BLOCK', message: listMsg(p + ': automatic pick needed for ', res.needAuto[p], ' but every allowed observed model is unranked; place a model, set the stored cells manually, or change the pool or provider') });
  }
  if (!draft) for (const x of [...res.cells, ...res.delegateCells]) if (x.origin === 'out-of-range' && !F.some((f) => f.code === 'B2.pool-empty' && f.message.startsWith(x.provider + ':'))) {
    const s = res.suggestions.find((g) => g.target === cellLoc(x)), f = { code: 'B2.pool-range', class: 'BLOCK', message: cellLoc(x) + ' ' + x.model + '/' + x.effort + ' is outside elig(' + x.provider + ') (' + (s ? s.reason : 'no ranked candidate') + ')', role: x.role, route: 'primary' };
    if (x.track) f.track = x.track; if (x.tier) f.tiers = [x.tier]; if (s) f.suggest = s.patches;
    F.push(f);
  }
  // v3.2 3.4: an out-of-range override (validate mode) carries a suggestion only when a cap-compatible ranked candidate exists; B2.backup-cap
  // (both modes, like B2.pool-unranked: derivation is impossible) never carries one.
  const empty = (p) => F.some((f) => f.code === 'B2.pool-empty' && f.message.startsWith(p + ':'));
  if (!draft) for (const x of res.backupCells) if (x.origin === 'out-of-range' && x.overrideIndex !== undefined && !empty(x.provider)) {
    const target = '/backupPolicy/overrides/' + x.overrideIndex, s = res.suggestions.find((g) => g.target === target);
    const f = { code: 'B2.pool-range', class: 'BLOCK', message: target + ' ' + x.model + '/' + x.effort + ' is outside elig(' + x.provider + ') (' + (s ? s.reason : 'no cap-compatible ranked candidate') + ')', role: x.role, route: 'backup', track: x.track, tiers: [x.tier] };
    if (s) f.suggest = s.patches;
    F.push(f);
  }
  for (const b of res.capBlocked || []) if (!empty(b.provider)) F.push({ code: 'B2.backup-cap', class: 'BLOCK', message: 'cap ' + b.group + ' <= ' + b.max + ': no ranked candidate of ' + b.provider + ' at or below the cap for ' + b.track + '/' + b.role + '/' + b.tier + '; raise the cap, change the backup provider or its pool', role: b.role, route: 'backup', track: b.track, tiers: [b.tier] });
  return F;
}
export function w3Findings(cfg) {
  const F = [];
  for (const t of TRACKS) { const none = Object.keys(ACTIVE[t]).filter((r) => { const R = roleObj(cfg, t, r); return R && !R.backup; }); if (none.length) F.push({ code: 'W3', class: 'WARN', message: t + ': no 1:1 backup for ' + none.join(', '), track: t }); }
  return F;
}
export const sortF = (F) => F.slice().sort((a, b) => { const o = { ERROR: 0, BLOCK: 1, WARN: 2, INFO: 3 }; return o[a.class] - o[b.class] || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) || (a.message < b.message ? -1 : a.message > b.message ? 1 : 0); });

/** 2.8 recommend (check order; I/O in cli.mjs): config errors -> Q3 preflight (B1, B1.account, B3) -> pools and cells -> completeness gate -> RECOMMENDED.
 *  Never RECOMMENDED for a config that validate/plan would stop with E02.incomplete, B2.pool-unranked or B2.pool-empty (Gate 2 r2 #1).
 *  cells[] carry profile, level and filled; backupCells and delegateCells are the plain cellRec shape. No network, no write on BLOCK. */
export function recommend(draft, obs, bl) {
  const D = JSON.parse(JSON.stringify(draft)), out = (status, F, extra = {}) => ({ status, exitCode: status === 'RECOMMENDED' ? 0 : 2, networkCalls: 0, findings: sortF(F).map((f) => f.code),
    q4Offered: status === 'RECOMMENDED', cells: [], backupCells: [], delegateCells: [], unregisteredModels: unregisteredOf(D, obs, bl), config: null, ...extra });
  return recommendFull(D, obs, bl, out);
}
/** Same as recommend() but keeps the complete finding objects (cli envelope); recommend() returns codes like the reference checker. */
export function recommendFindings(draft, obs, bl) {
  const D = JSON.parse(JSON.stringify(draft)), out = (status, F, extra = {}) => ({ status, exitCode: status === 'RECOMMENDED' ? 0 : 2, networkCalls: 0, findings: sortF(F),
    q4Offered: status === 'RECOMMENDED', cells: [], backupCells: [], delegateCells: [], unregisteredModels: unregisteredOf(D, obs, bl), config: null, ...extra });
  return recommendFull(D, obs, bl, out);
}
function recommendFull(D, obs, bl, out) {
  const early = [...configErrors(D, { draft: true }).F, ...placementErrors(D, bl)];
  if (early.length) return out('BLOCK', early);
  // Gate 3 r2 #1: B1.account is part of the Q3 preflight (CONTRACTS 8.1: B1.* over every used provider), so a managed config with global evidence never reaches Q4
  const pre = [...b1Findings(D, obs), ...accountFindings(D, obs), ...capFindings(D, obs).filter((f) => f.code === 'B3')];
  if (pre.length) return out('BLOCK', pre);
  for (const p of usedProviders(D)) if (!D.providers[p].allowedPool) { const dp = defaultPool(D, obs, bl, p); if (dp.length) D.providers[p].allowedPool = dp; }
  const res = resolveCells(D, obs, bl, { draft: true });
  for (const p of usedProviders(D)) if (!D.providers[p].allowedPool) (res.needAuto[p] || (res.needAuto[p] = [])).unshift('/providers/' + p + '/allowedPool');
  const F = poolFindings(D, obs, bl, res, { draft: true });
  const strip = (a) => a.map(({ filled, ...x }) => x), meta = (x) => { const pl = x.role === 'artCorrection' ? profOf(bl, null, 'artCorrection') : profOf(bl, x.track, x.role, x.tier); return { ...x, profile: pl.profile, level: pl.level, filled: !!x.filled }; };
  const data = () => ({ cells: res.cells.map(meta), backupCells: strip(res.backupCells), delegateCells: strip(res.delegateCells) });
  if (F.some((f) => f.class === 'BLOCK')) return out('BLOCK', F, { ...data(), q4Offered: false });
  for (const x of res.cells) if (x.filled) { if (x.role === 'artCorrection') { D.artCorrection.model = x.model; D.artCorrection.effort = x.effort; } else { const R = D.tracks[x.track][x.role]; R.cells = R.cells || {}; R.cells[x.tier] = { model: x.model, effort: x.effort }; } }
  for (const x of res.delegateCells) if (x.filled) { const r = D.toolDelegates[x.delegateIndex].route; r.model = x.model; r.effort = x.effort; }
  const gate = [...configErrors(D).F, ...placementErrors(D, bl)];
  if (gate.length) return out('BLOCK', gate, { ...data(), q4Offered: false });
  const secondary = secondaryRows(D), issues = secondaryFindings(D, obs, bl, secondary);
  if (issues.length) return out('BLOCK', [...F,...issues], {...data(),secondary,q4Offered:false});
  const W = [...capFindings(D, obs), ...unregisteredFindings(unregisteredOf(D, obs, bl)), ...w3Findings(D), ...F];
  return out('RECOMMENDED', W, { ...data(), ...(secondary.length ? {secondary} : {}), suggestions: res.suggestions, config: D });
}

/** E15.baseline cross-checks beyond the schema (build-pack validatePayload and runtime load). Gate 3 r2 #4: never throws; a null, primitive or
 *  array baseline is E15.baseline:not-object, and a structurally broken object ({} included) that the cross-checks cannot walk is E15.baseline:shape
 *  (the schema check reports the details next to it). */
export function baselineCheck(bl) {
  if (!bl || typeof bl !== 'object' || Array.isArray(bl)) return ['E15.baseline:not-object'];
  const e = [];
  try { baselineWalk(bl, e); } catch (_) { e.push('E15.baseline:shape'); }
  return [...new Set(e)];
}
function baselineWalk(bl, e) {
  for (const p of PROVIDERS) {
    const L = rungsOf(bl.ladders[p]);
    if (new Set(bl.ladders[p].map((x) => x.model)).size !== bl.ladders[p].length) e.push('E15.baseline:duplicate-model');
    for (const x of bl.ladders[p]) if (resolveDeveloper(x.model) !== x.developer) e.push('E15.baseline:developer');
    for (const lv of bl.levels) if (!L.some((r) => cellEq(r, bl.anchors[lv][p]))) e.push('E15.baseline:anchor');
    for (const rx of [...(bl.legacy[p] || []), ...(bl.aliases[p] ? [bl.aliases[p]] : [])]) try { new RegExp(rx, 'u'); } catch (_) { e.push('E15.baseline:pattern'); }
  }
  const use = (pl, caps) => { const pr = bl.profiles[pl.profile]; if (!pr) return e.push('E15.baseline:profile'); if (!pr.needs.every((n) => caps.includes(n))) e.push('E15.baseline:needs'); };
  for (const t of TRACKS) for (const r of Object.keys(ACTIVE[t])) for (const T of ACTIVE[t][r]) use(bl.cellProfiles[t][r][T], REQ[t][r][0]);
  use(bl.cellProfiles.artCorrection, ['code.exec', 'image.view']);
  for (const c of Object.keys(bl.delegateProfiles)) use(bl.delegateProfiles[c], [c]);
}
export const baselineSha256 = (bl) => sha256(canonical(bl));

// ---------------- v3.2 backupPolicy (V32_ENGINE_PLAN 3.2-3.5; exact port of design/tools-check/rules-lite.cjs) ----------------
export const ROLE_GROUP = { owner: 'owner', stageReviewer: 'reviewQa', finalQa: 'reviewQa' };
export const rank = (e) => EFFORTS.indexOf(e);
const ix3 = (a, v) => a.indexOf(v);
/** 3.2 canonical form: overrides sorted (TRACKS, ROLES, S/M/L order, stable), empty parts deleted; undefined means "delete cfg.backupPolicy". */
export function canonBackupPolicy(bp) {
  if (!bp || typeof bp !== 'object') return undefined;
  const out = {}, caps = bp.maxEffortByRoleGroup;
  if (caps && Object.keys(caps).length) { out.maxEffortByRoleGroup = {}; for (const g of ['owner', 'reviewQa']) if (caps[g] !== undefined) out.maxEffortByRoleGroup[g] = caps[g]; }
  if (Array.isArray(bp.overrides) && bp.overrides.length) out.overrides = bp.overrides.map((o, i) => [o, i])
    .sort((x, y) => ix3(TRACKS, x[0].track) - ix3(TRACKS, y[0].track) || ix3(ROLES, x[0].role) - ix3(ROLES, y[0].role) || ix3(TIERS, x[0].tier) - ix3(TIERS, y[0].tier) || x[1] - y[1])
    .map(([o]) => ({ track: o.track, role: o.role, tier: o.tier, provider: o.provider, model: o.model, effort: o.effort }));
  return Object.keys(out).length ? out : undefined;
}
/** A deep copy of cfg carrying the canonical form of bp (no backupPolicy key when it prunes to nothing). */
export const withPolicy = (cfg, bp) => { const c = JSON.parse(JSON.stringify(cfg)), b = canonBackupPolicy(bp); if (b) c.backupPolicy = b; else delete c.backupPolicy; return c; };
/** 3.3 early errors (part of configErrors; recommendation null; never a suggest). One code per override, first failing check wins. */
export function backupPolicyErrors(cfg) {
  const bp = cfg.backupPolicy;
  if (!bp) return [];
  const F = [], caps = bp.maxEffortByRoleGroup || {}, seen = new Set();
  const E = (code, i, o, why) => F.push({ code, class: 'ERROR', message: '/backupPolicy/overrides/' + i + ' (' + o.track + '/' + o.role + '/' + o.tier + '): ' + why, track: o.track, role: o.role, route: 'backup', tiers: [o.tier] });
  (bp.overrides || []).forEach((o, i) => {
    const k = o.track + '/' + o.role + '/' + o.tier;
    if (seen.has(k)) return E('E17.backup-duplicate', i, o, 'a second override for the same cell');
    seen.add(k);
    if (!ACTIVE[o.track] || !(ACTIVE[o.track][o.role] || []).includes(o.tier)) return E('E17.backup-inactive', i, o, 'not an active cell');
    const own = roleObj(cfg, o.track, o.role);
    if (o.role === 'finalQa' && own === null) return E('E17.backup-mirror', i, o, 'finalQa is null and mirrors the stage reviewer backup; target stageReviewer instead');
    if (!own || !own.backup) return E('E17.backup-none', i, o, 'the role has no 1:1 backup');
    if (o.provider !== own.backup) return E('E17.backup-provider', i, o, 'provider ' + o.provider + ' is not the role backup ' + own.backup);
    const c = caps[ROLE_GROUP[o.role]];
    if (c && rank(o.effort) > rank(c)) return E('E17.backup-cap-conflict', i, o, 'effort ' + o.effort + ' is above the ' + ROLE_GROUP[o.role] + ' cap ' + c + ' (never clamped)');
  });
  return F;
}
export const keyOf = (x) => x.track + '/' + x.role + '/' + x.tier;
/** Mirror backup cells (finalQa null) whose stage reviewer source is one of src. */
export const linkedOf = (res, src) => res.backupCells.filter((x) => x.mirror && src.some((y) => y.track === x.track && y.role === 'stageReviewer' && y.tier === x.tier));
/** 3.5 primary-cell invariance (기본 22칸 변화 0건): the number of primary cells (22, or 21 with artCorrection null) that are canonically equal. */
export const unchangedPrimaries = (a, b) => a.cells.filter((x, i) => b.cells[i] && canonical(x) === canonical(b.cells[i])).length;
export const delegatesEqual = (a, b) => canonical(a.delegateCells) === canonical(b.delegateCells);
/** Read payload/recommendation-baseline.json (the only I/O of this module). */
export function loadBaseline(payloadDir) { return JSON.parse(fs.readFileSync(path.join(payloadDir, 'recommendation-baseline.json'), 'utf8')); }
