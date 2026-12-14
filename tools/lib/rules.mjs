// Cross-field rules (V31_PLAN 3.1-3.4, SCHEMAS.md 3-5 and 13, CONTRACTS.md TX-02/TX-04/TX-07): v3.1 config and observation checks over the
// resolved 22 cells (pools, B2.pool-*, per-pair W2 overlap, B3/W1 over effectiveRoleReqs, E05, E06, W3, W5/I08) plus the unchanged v3.0
// environment checks (B1.account, router, pin, C7, C9, C11, W4) and the pure rollback, lock and shared-link decisions.
// The config-shaped functions are an exact port of design/tools-check/rules-lite.cjs (overlapsOf, artChecks, delegateChecks, evaluate31);
// the recommender and preflight parts live in recommend.mjs and are re-exported here. No I/O except through ctx callbacks.
import { canonical, eq, hashCanonical, sha256 } from './canonical-json.mjs';
import { resolveDeveloper } from './developer.mjs';
import { UNIQUE_SKILLS } from './bytes.mjs';
import { TOOL_ROOT } from './paths.mjs';
import { extraTrackFindings, secondaryRows } from './tracks.mjs';
import { currentRows } from './accounts.mjs';
import { secondaryFindings, TRACKS, TIERS, QA_TIERS, sortU, listMsg, resolveCells, unregisteredOf, unregisteredFindings, capFindings, b1Findings, configErrors, placementErrors,
  poolFindings, w3Findings, sortF, e05, usedProviders, loadBaseline, normPath, accountFindings, linkedOf } from './recommend.mjs';
let shippedBaseline = null;
/** The shipped payload baseline (used when a caller passes no ctx.bl). */
const defaultBaseline = () => shippedBaseline || (shippedBaseline = loadBaseline(TOOL_ROOT + '/payload'));

export { effectiveRoleReqs, capVerdict, capFindings, usedProviders, configErrors, placementErrors, poolFindings, w3Findings, b1Findings, unregisteredOf, unregisteredFindings, resolveCells, normPath, accountFindings } from './recommend.mjs';
export const CLASS_ORDER = { BLOCK: 0, WARN: 1, INFO: 2, ERROR: 3 };
export const sortFindings = (f) => f.slice().sort((a, b) => CLASS_ORDER[a.class] - CLASS_ORDER[b.class] || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) || ((a.path || '') < (b.path || '') ? -1 : (a.path || '') > (b.path || '') ? 1 : 0) || (canonical(a) < canonical(b) ? -1 : 1));
export const dedupe = (f) => { const s = new Set(); return f.filter((x) => { const k = canonical(x); if (s.has(k)) return false; s.add(k); return true; }); };
export const statusOf = (f) => (f.some((x) => x.class === 'BLOCK' || x.class === 'ERROR') ? 'BLOCK' : f.some((x) => x.class === 'WARN') ? 'WARN' : 'PASS');
export const pureWithin = (c, r) => c === r || c.startsWith(r.endsWith('/') ? r : r + '/');
const msg = (s) => (s.length > 400 ? s.slice(0, 397) + '...' : s);

/** 3.2 W2 per exact (track, tier); developer from the effective cell model; lossless aggregation keyed on the full maker identity
 *  (carry-over #7: delegates keep their index, so two same-developer contributors stay two makers). */
export function overlapsOf(cfg, res) {
  const recs = [], ov = cfg.developerOverrides || {}, dv = (m) => (m ? resolveDeveloper(m, ov) : 'unknown'), F = [];
  const cell = (arr, t, r, T) => arr.find((x) => x.track === t && x.role === r && x.tier === T);
  for (const t of TRACKS) for (const T of TIERS) {
    const M = [], J = [];
    for (const [arr, route] of [[res.cells, 'primary'], [res.backupCells, 'backup']]) { const c = cell(arr, t, 'owner', T); if (c) M.push({ role: 'owner', route, provider: c.provider, model: c.model, dev: dv(c.model), label: 'owner/' + route + '(' + dv(c.model) + ')' }); }
    if (t === 'art' && cfg.artCorrection) { const c = res.cells.find((x) => x.role === 'artCorrection'); M.push({ role: 'artCorrection', route: 'primary', provider: c.provider, model: c.model, dev: dv(c.model), label: 'artCorrection/primary(' + dv(c.model) + ')' }); }
    if (t === 'art' && cfg.artCorrection?.backupCell) {
      const {provider,model} = cfg.artCorrection.backupCell;
      M.push({role:'artCorrection',route:'backup',provider,model,dev:dv(model),label:'artCorrection/backup('+dv(model)+')'});
    }
    cfg.toolDelegates.forEach((g, i) => {
      if (g.track !== t) return;
      let m;
      if (g.route.kind === 'provider') { const c = res.delegateCells.find((x) => x.delegateIndex === i); m = { role: 'delegate', route: 'primary', provider: g.route.provider, model: c.model, dev: dv(c.model) }; }
      else m = { role: 'delegate', route: 'primary', provider: null, model: null, dev: g.route.kind === 'mcp' ? g.route.developer : 'unknown' };
      M.push({ ...m, delegateIndex: i, label: 'delegate#' + i + '/primary(' + m.dev + ')' });
    });
    for (const [arr, route] of [[res.cells, 'primary'], [res.backupCells, 'backup']]) { const c = cell(arr, t, 'stageReviewer', T); if (c) J.push({ role: 'stageReviewer', route, provider: c.provider, model: c.model, dev: dv(c.model), fallback: false }); }
    if (QA_TIERS[t].includes(T)) for (const [arr, route] of [[res.cells, 'primary'], [res.backupCells, 'backup']]) { const c = cell(arr, t, 'finalQa', T); if (c) J.push({ role: 'finalQa', route, provider: c.provider, model: c.model, dev: dv(c.model), fallback: !!c.mirror }); }
    // J4 (art L, primary routes only): two primary makers of different developers, independent primary judges.
    let j4 = false;
    if (t === 'art' && T === 'L' && cfg.artCorrection) {
      const mp = M.filter((m) => m.route === 'primary'), own = mp.find((m) => m.role === 'owner'), cor = mp.find((m) => m.role === 'artCorrection'),
        sr = J.find((j) => j.role === 'stageReviewer' && j.route === 'primary'), qa = J.find((j) => j.role === 'finalQa' && j.route === 'primary'), devs = new Set(mp.map((m) => m.dev));
      j4 = cor.dev !== own.dev && !devs.has('unknown') && sr.dev !== 'unknown' && !devs.has(sr.dev) && (!qa || qa.dev === sr.dev);
      if (j4) F.push({ code: 'W2.art-two-maker', class: 'WARN', message: 'art L: owner (' + own.dev + ') and correction (' + cor.dev + ') judged by ' + sr.dev + '; fresh session', freshSessionRequired: true, exception: 'art-two-maker', track: 'art', tiers: ['L'] });
    }
    for (const m of M) for (const j of J) {
      if (!(m.dev === j.dev || m.dev === 'unknown' || j.dev === 'unknown')) continue;
      if (j4 && m.route === 'primary' && j.route === 'primary') continue;
      const exception = m.dev === 'unknown' || j.dev === 'unknown' ? 'unknown-developer' : j.fallback ? 'two-vendor-fallback' : m.route === 'backup' || j.route === 'backup' ? 'backup-overlap' : null;
      const { label, ...mk } = m;
      recs.push({ track: t, tier: T, maker: { ...mk, label }, judge: j, exception });
    }
  }
  const G = new Map();
  for (const x of recs) {
    const ms = sortU(recs.filter((y) => y.track === x.track && y.tier === x.tier && y.judge.role === x.judge.role && y.judge.route === x.judge.route && y.judge.fallback === x.judge.fallback && y.exception === x.exception).map((y) => y.maker.label));
    const k = canonical([x.track, x.judge.role, x.judge.route, x.judge.dev, x.judge.fallback, x.exception, ms]);
    if (!G.has(k)) G.set(k, { x, ms, tiers: new Set() });
    G.get(k).tiers.add(x.tier);
  }
  for (const { x, ms, tiers } of G.values()) {
    const f = { code: 'W2.overlap', class: 'WARN', message: listMsg(x.track + ' ' + TIERS.filter((t) => tiers.has(t)).join(',') + ' ' + x.judge.role + '/' + x.judge.route + ' (' + x.judge.dev + ') overlaps ', ms, '; judge kept, fresh session'),
      freshSessionRequired: true, track: x.track, tiers: TIERS.filter((t) => tiers.has(t)), role: x.judge.role, route: x.judge.route };
    if (x.exception) f.exception = x.exception;
    F.push(f);
  }
  const all = [...res.cells, ...res.backupCells, ...res.delegateCells, ...secondaryRows(cfg)].filter((x) => x.model).map((x) => dv(x.model));
  if (all.length && new Set(all).size === 1) F.push({ code: 'W2.single-vendor', class: 'WARN', message: 'every effective cell has developer ' + all[0], freshSessionRequired: true, exception: 'single-vendor' });
  return { recs, F };
}
/** 3.4 E06 / W2.correction-developer. */
export function artChecks(cfg, res) {
  const F = [];
  if (!cfg.artCorrection) { F.push({ code: 'I05.art-step2-pause', class: 'INFO', message: 'artCorrection null', track: 'art' }); return F; }
  for (const [route,cell] of [['primary',cfg.artCorrection],['backup',cfg.artCorrection.backupCell]]) {
    if (!cell) continue;
    const tag = route === 'backup' ? {role:'artCorrection',route,path:'/artCorrection/backupCell'} : {};
  const cm = cell.model, ov = cfg.developerOverrides || {}, e6 = [], wd = [];
  for (const T of TIERS) for (const arr of [res.cells, res.backupCells]) {
    const c = arr.find((x) => x.track === 'art' && x.role === 'owner' && x.tier === T);
    if (!c || !c.model) continue;
    if (c.model === cm) e6.push(T + '/' + c.route); else if (resolveDeveloper(c.model, ov) === resolveDeveloper(cm, ov)) wd.push(T + '/' + c.route);
  }
  if (e6.length) F.push({ code: 'E06', class: 'WARN', ...tag, message: (cell === cfg.artCorrection ? 'artCorrection model ' : 'artCorrection backup model ') + cm + ' equals the art owner cell at ' + e6.join(', '), freshSessionRequired: true, track: 'art' });
  if (wd.length) F.push({ code: 'W2.correction-developer', class: 'WARN', ...tag, message: (cell === cfg.artCorrection ? '' : 'backup ') + 'artCorrection shares the developer of the art owner cell at ' + wd.join(', '), freshSessionRequired: true, track: 'art' });
  }
  return F;
}
/** C5 / E05: a provider delegate equals the track owner primary or 1:1 backup provider. */
export function delegateChecks(cfg) { const F = []; cfg.toolDelegates.forEach((g, i) => { if (e05(cfg, g)) F.push({ code: 'E05', class: 'ERROR', message: 'toolDelegates[' + i + '] provider equals the ' + g.track + ' owner primary or backup provider', track: g.track }); }); return F; }
/** evaluate31 (validate/plan core): early errors short-circuit (the caller seals recommendation null); otherwise the resolved data and findings. */
export function evaluate31(cfg, obs, bl) {
  const early = [...configErrors(cfg).F, ...placementErrors(cfg, bl)];
  if (early.length) return { early: true, findings: sortF(early), rec: null };
  const res = resolveCells(cfg, obs, bl), U = unregisteredOf(cfg, obs, bl), ov = overlapsOf(cfg, res);
  const F = [...b1Findings(cfg, obs), ...poolFindings(cfg, obs, bl, res), ...capFindings(cfg, obs), ...unregisteredFindings(U), ...ov.F, ...artChecks(cfg, res), ...delegateChecks(cfg), ...w3Findings(cfg), ...policyInfo(cfg, res),
    // v3.7.2: extra tracks (art3d, audio, customTracks): ids, provider references, resolvable cells; [] for a config without one
    ...extraTrackFindings(cfg), ...secondaryFindings(cfg,obs,bl)];
  // v3.7.3: a judge without a model (its provider shows none, so B2 blocks) is no sealed overlap: the plan schema needs a model. W2 above saw every record
  const overlaps = ov.recs.filter((r) => r.judge.model !== null);
  if (overlaps.length !== ov.recs.length && !F.some((f) => f.class === 'BLOCK' || f.class === 'ERROR')) throw new Error('postcondition: an overlap without a judge model in a result that is not blocked');
  const strip = (a) => a.map(({ filled, ...x }) => x);
  return { early: false, findings: sortF(F), res, rec: { baselineVersion: bl.baselineVersion, baselineSha256: sha256(canonical(bl)), cells: strip(res.cells), backupCells: strip(res.backupCells), delegateCells: strip(res.delegateCells),
    clamps: res.clamps, unregistered: U, suggestions: res.suggestions, overlaps } };
}

/** v3.2 I11.backup-policy (INFO) when the policy is present: caps N (linked mirrors M), overrides K. */
export function policyInfo(cfg, res) {
  const bp = cfg.backupPolicy;
  if (!bp) return [];
  const capped = res.backupCells.filter((x) => x.origin === 'derived-capped'), linked = linkedOf(res, capped);
  return [{ code: 'I11.backup-policy', class: 'INFO', message: 'backup policy: caps ' + capped.length + ' (linked mirrors ' + linked.length + '), overrides ' + (bp.overrides || []).length }];
}
/** W2 counts of the slide 7 golden: W2.overlap findings, tier pairs (sum of tiers), primary-only overlap records. */
export function w2Stats(cfg, res) {
  const ov = overlapsOf(cfg, res), W = ov.F.filter((f) => f.code === 'W2.overlap');
  return { warnings: W.length, tierPairs: W.reduce((n, f) => n + f.tiers.length, 0), primaryOverlaps: ov.recs.filter((r) => r.maker.route === 'primary' && r.judge.route === 'primary').length };
}

/** Homes whose router readability counts for a provider's role home. */
function homesFor(cfg, p) {
  const acct = cfg.providers[p].account;
  return cfg.homes.allowlist.filter((h) => (h.kind === 'orca-managed' ? h.provider === p && acct.kind === 'orca-managed' && acct.id === h.accountId : acct.kind === 'global')).map((h) => h.id);
}
/** v3.0 environment checks kept unchanged in v3.1 (C3/J2 info, B1.account, W2.unknown per distinct effective model, C8/B3.router, C9, C7,
 *  C11, W4). ctx: {pin, extra?, routerLinkHomes?}. res: the resolved cells (W2.unknown). */
function environmentFindings(cfg, obs, res, ctx) {
  const F = [], push = (f) => F.push({ ...f, message: msg(f.message) }), pin = ctx.pin, used = usedProviders(cfg);
  for (const t of ['implementation', 'art']) {
    if (cfg.tracks[t].finalQa) push({ code: 'I03', class: 'INFO', message: t + ' final QA runs only in ' + (t === 'art' ? 'Art L' : 'Impl M and Impl L') + '; unused in other cells', track: t });
    else push({ code: 'I04.qa-fallback', class: 'INFO', message: t + ' finalQa null: the approved fallback is a fresh session of the stage reviewer', track: t });
  }
  // B1.account: the one implementation shared with the recommend Q3 preflight (recommend.mjs accountFindings, Gate 3 r2 #1)
  for (const f of accountFindings(cfg, obs)) push(f);
  // W2.unknown: one per distinct model of every effective cell whose developer is unknown, or whose probe listing names another developer
  if (res) {
    const seen = new Set();
    for (const x of [...res.cells, ...res.backupCells, ...res.delegateCells, ...secondaryRows(cfg)]) {
      if (!x.model || x.mirror || seen.has(x.provider + '\0' + x.model)) continue;
      seen.add(x.provider + '\0' + x.model);
      const rd = resolveDeveloper(x.model, cfg.developerOverrides), o = obs.providers[x.provider], m = o && o.models.find((y) => y.id === x.model);
      if (rd === 'unknown') push({ code: 'W2.unknown', class: 'WARN', message: x.provider + ' model ' + x.model + ' has an unknown developer (overlaps every judge)', freshSessionRequired: true, exception: 'unknown-developer' });
      else if (m && m.developer !== 'unknown' && m.developer !== rd) push({ code: 'W2.unknown', class: 'WARN', message: x.provider + ' ' + x.model + ': probe names ' + m.developer + ', resolver gives ' + rd, freshSessionRequired: true, exception: 'unknown-developer' });
    }
  }
  const extraNames = Array.isArray(ctx.liveSkills) ? ctx.liveSkills : [];
  const sel = cfg.externalSkills.selected, names = pin ? [...new Set([...pin.skills.map((s) => s.name), ...extraNames])] : extraNames;
  const selected = sel === 'all-pinned' ? (extraNames.length ? extraNames : (pin ? pin.skills.map((s) => s.name) : [])) : sel;
  if (pin) {
    if (cfg.externalSkills.pinSha256 !== hashCanonical(pin)) push({ code: 'E08.pin-sha', class: 'ERROR', message: 'externalSkills.pinSha256 does not equal sha256 of the canonical pin file' });
    for (const n of selected) if (!names.includes(n)) push({ code: 'E08.selected', class: 'ERROR', message: 'selected skill ' + n + ' is not pinned' });
    if (!selected.includes('router') || !names.includes('router')) push({ code: 'B3.router', class: 'BLOCK', message: 'router must be pinned and selected' });
    for (const e of cfg.routing.installedEngineSets) if (!(pin.counts && pin.counts[e] > 0)) push({ code: 'E09', class: 'ERROR', message: 'engine set ' + e + ' is not in the pin' });
  }
  // A home that this plan links router into is not missing it (review r2 #5: an approved AND feasible creation, never configuration alone).
  const willLink = (e) => {
    const h = cfg.homes.allowlist.find((x) => x.id === e.homeId);
    if (!h || !h.links.includes('external') || !selected.includes('router') || !names.includes('router')) return false;
    if (!Array.isArray(e.missing) || !e.missing.includes('router') || (Array.isArray(e.foreign) && e.foreign.includes('router'))) return false;
    return Array.isArray(ctx.routerLinkHomes) ? ctx.routerLinkHomes.includes(e.homeId) : true;
  };
  for (const p of used) {
    const ids = homesFor(cfg, p), o = obs.providers[p], np = (x) => normPath(x, obs.host.platform);
    const cfgDir = (id) => (cfg.homes.allowlist.find((h) => h.id === id) || {}).skillsDir;
    const entries = o ? obs.skills.perHome.filter((h) => ids.includes(h.homeId) && np(h.skillsDir) === np(cfgDir(h.homeId)) && pureWithin(np(h.skillsDir), np(o.roleHome))) : [];
    if (entries.some((h) => h.routerReadable.state === 'missing' && !willLink(h))) push({ code: 'B3.router', class: 'BLOCK', message: p + ': router is missing in its role home' });
    else if (!entries.some((h) => h.routerReadable.state === 'observed' || willLink(h))) push({ code: 'W1', class: 'WARN', message: p + ': router readability in its role home is not observed' });
  }
  for (const h of cfg.homes.allowlist) if (h.kind === 'orca-managed') {
    const a = cfg.providers[h.provider] && cfg.providers[h.provider].account;
    if (!a || a.kind !== 'orca-managed' || a.id !== h.accountId) push({ code: 'E07.managed-account', class: 'ERROR', message: 'home ' + h.id + ': provider and accountId do not match a configured managed account', path: h.skillsDir });
  }
  if ([...UNIQUE_SKILLS, ...names].includes(cfg.mode.id)) push({ code: 'B4.reserved-name', class: 'BLOCK', message: 'mode id ' + cfg.mode.id + ' is a reserved skill name' });
  for (const h of obs.skills.perHome) {
    for (const n of h.missing) push({ code: 'W4.missing', class: 'WARN', message: 'external skill missing in home', path: h.skillsDir + '/' + n });
    for (const n of h.foreign) push({ code: 'W4.foreign', class: 'WARN', message: 'foreign item at an external skill path (left untouched)', path: h.skillsDir + '/' + n });
    for (const n of h.drift) push({ code: 'W4.drift', class: 'WARN', message: 'skill changed against the pin; files not identified (no per-file baseline)', path: h.skillsDir + '/' + n });
  }
  if (ctx.extra) F.push(...ctx.extra);
  return F;
}
/** Production evaluation (validate, plan, partial-edit and the locked rebuild): evaluate31 plus the environment checks. v3.7.3: per-home evidence of
 *  a folder the config does not list is dropped first (accounts.mjs currentRows), so no finding can name it.
 *  Returns {early, findings (sorted, deduplicated), rec (null when early), res}. ctx: {bl?, pin, extra?, routerLinkHomes?} (bl defaults to the shipped payload baseline). */
export function evaluateFull(cfg, rawObs, ctx) {
  const { obs } = currentRows(cfg, rawObs);
  const r = evaluate31(cfg, obs, ctx.bl || defaultBaseline());
  if (r.early) return { early: true, findings: sortFindings(dedupe(r.findings)), rec: null, res: null };
  return { early: false, findings: sortFindings(dedupe([...r.findings, ...environmentFindings(cfg, obs, r.res, ctx)])), rec: r.rec, res: r.res };
}
/** Findings only (cli validate without --orca-home). */
export const evaluate = (cfg, obs, ctx) => evaluateFull(cfg, obs, ctx).findings;

// ---------------- locks, shared links, rollback decisions (TX-02, TX-04, TX-07) ----------------
export function lockDecision(held, c) { if (!held.length) return []; return held.every((h) => h.host === c.host && !c.alive.includes(h.pid)) ? ['RECOVERY_REQUIRED'] : ['LOCKED']; }
export function sharedLinkDecision(key, modeId, journals) { return journals.some((j) => j.modeId !== modeId && j.state === 'committed' && j.linkDeps.some((d) => d.lockKey === key)) ? ['kept-unowned:I21'] : ['remove-link']; }
export const TERMINAL = new Set(['reverted', 'skipped-already-prior', 'skipped-not-applied', 'kept-unowned']);
const sameId = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino;
/** Ownership comes only from immutable evidence (stagedId, createdId), never from the mutable status. */
export function revertDecision(m, cur, c = {}) {
  if (TERMINAL.has(m.status)) return ['terminal-skip'];
  if (m.status === 'not-applied') return ['skipped-not-applied'];
  const A = cur.state === 'absent';
  switch (m.op) {
    case 'publish': if (A) return ['skipped-already-prior']; return eq(cur, m.expected) && sameId(c.destId, m.stagedId) ? ['quarantine'] : ['conflict'];
    case 'ensure-dir': if (A) return ['skipped-already-prior']; return c.empty && sameId(c.destId, m.createdId) ? ['rmdir'] : ['kept-unowned'];
    case 'backup-move': if (A && eq(c.backup, m.prior)) return ['move-back']; return eq(cur, m.prior) ? ['skipped-already-prior'] : ['conflict'];
    case 'link': if (A) return ['skipped-already-prior']; return eq(cur, m.expected) && sameId(c.destId, m.createdId) ? ['remove-link'] : ['conflict'];
    case 'unlink': if (eq(cur, m.prior)) return ['skipped-already-prior']; return A ? ['recreate-link'] : ['conflict'];
    case 'remove-empty-dir': return A ? ['mkdir'] : cur.state === 'dir-present' ? ['skipped-already-prior'] : ['conflict'];
  }
  return ['conflict'];
}
/** Simulated pass (rule cases): reverse order, terminal skipped, 'reverting' written first. */
export function rollbackPass(state, opts = {}) {
  const muts = state.muts.map((m) => ({ ...m })), world = JSON.parse(JSON.stringify(state.world));
  for (let i = muts.length - 1; i >= 0; i--) {
    const m = muts[i];
    if (TERMINAL.has(m.status)) continue;
    if (m.status !== 'not-applied') { m.status = 'reverting'; if (opts.crashAfterReverting === m.seq) return { muts, world }; }
    const w = world[m.dest] || (world[m.dest] = { cur: { state: 'absent' } });
    const [dcs] = revertDecision(m, w.cur, { destId: w.id, empty: w.empty, backup: w.backup });
    const gone = () => { w.cur = { state: 'absent' }; delete w.id; };
    if (dcs === 'quarantine' || dcs === 'remove-link' || dcs === 'rmdir') { gone(); m.status = 'reverted'; }
    else if (dcs === 'move-back') { w.cur = w.backup; m.status = 'reverted'; }
    else if (dcs === 'recreate-link') { w.cur = m.prior; m.status = 'reverted'; }
    else if (dcs === 'mkdir') { w.cur = { state: 'dir-present' }; m.status = 'reverted'; }
    else m.status = dcs;
  }
  return { muts, world };
}
export const statuses = (s) => s.muts.map((m) => m.seq + ':' + m.status);
