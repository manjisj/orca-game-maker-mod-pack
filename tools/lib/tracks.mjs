// v3.7.2 extra tracks (owner decision "core wiring only"): the built-in 3D track (config art3d), the built-in audio track (config audioProduction,
// card track id audio) and config customTracks (at most 3). Gate orders live in gates.mjs (extraSeq); this module resolves the cells, builds the
// output-only derived.extraTracks map of the installed config.json, the PLAYBOOK lines and the config findings. Pure functions; no I/O.
//
// Cell rules (one resolver for cellFor, derived.extraTracks and the PLAYBOOK, so the three never disagree):
//  - owner: a tiered custom track uses its own cells.<T>; otherwise its model/effort for every tier. A set model is always kept: only a missing
//    effort is filled in (the model's pool entry, else the effort of the borrowed cell). Without a model the whole cell is borrowed (below).
//  - stage reviewer: the track's reviewer provider (none set: the owner provider, in its own session); explicit reviewerCell across tiers, otherwise borrowed.
//  - final QA (only where the gate order has final_qa): the stage reviewer cell in a fresh session, like finalQa null of a base track.
//  - owner backup: the track's backup provider with explicit backupCell across tiers, otherwise borrowed. Judges have no backup.
//  - borrow(provider, tier): that provider's cell at the same tier among the 22 base cells (the same-kind base track first, then implementation,
//    planning, art; maker roles try owner, stageReviewer, finalQa and judge roles stageReviewer, finalQa, owner); else from its allowedPool
//    (S first entry, M middle, L last; effort by the wizard preference list). No pool: unresolved (E02.incomplete).
import { eq } from './canonical-json.mjs';
import { resolveDeveloper } from './developer.mjs';
import { TRACKS, TIERS, GATES, RESERVED_TRACK_IDS, extraTracks, extraTrack, extraSeq } from './gates.mjs';

export { extraTracks, extraTrack };
const ROLE_ORDER = { maker: ['owner', 'stageReviewer', 'finalQa'], judge: ['stageReviewer', 'finalQa', 'owner'] };
const EFFORT_PREF = { S: ['medium', 'low', 'high'], M: ['medium', 'high', 'low'], L: ['high', 'xhigh', 'medium'] };
const poolOf = (cfg, p) => { const P = cfg.providers && cfg.providers[p]; return (P && Array.isArray(P.allowedPool) && P.allowedPool) || []; };
const effortIn = (entry, tier) => EFFORT_PREF[tier].find((e) => entry.efforts.includes(e)) || entry.efforts[0];
function poolCell(cfg, provider, tier) {
  const pool = poolOf(cfg, provider).filter((e) => e && e.model && Array.isArray(e.efforts) && e.efforts.length);
  if (!pool.length) return null;
  const e = tier === 'S' ? pool[0] : tier === 'L' ? pool[pool.length - 1] : pool[Math.min(pool.length - 1, Math.floor(pool.length / 2))];
  return { model: e.model, effort: effortIn(e, tier) };
}
/** A provider's cell at a tier taken from the base cells, else from its pool, else null. */
export function borrowCell(cfg, provider, tier, kind, base) {
  const order = [...(TRACKS.includes(base) ? [base] : []), ...TRACKS.filter((t) => t !== base)];
  for (const t of order) for (const r of ROLE_ORDER[kind]) {
    const R = cfg.tracks && cfg.tracks[t] && cfg.tracks[t][r], c = R && R.provider === provider && R.cells && R.cells[tier];
    if (c && c.model && c.effort) return { model: c.model, effort: c.effort };
  }
  return poolCell(cfg, provider, tier);
}
function ownerCell(cfg, x, tier) {
  const c = x.scale === 'tiered' && x.cells && x.cells[tier];
  if (c && c.model && c.effort) return { model: c.model, effort: c.effort };
  const b = () => borrowCell(cfg, x.provider, tier, 'maker', x.base);
  if (!x.model) return b();
  // the configured model is never replaced by a borrowed one (config.json, cellFor, derived.extraTracks and the PLAYBOOK must name the same model)
  const e = poolOf(cfg, x.provider).find((y) => y.model === x.model);
  return { model: x.model, effort: x.effort || (e && e.efforts && e.efforts.length ? effortIn(e, tier) : (b() || {}).effort || EFFORT_PREF[tier][0]) };
}
const byTier = (fn) => { const o = {}; for (const T of TIERS) { const c = fn(T); if (c) o[T] = c; } return o; };
// The projection is also used by manual edits, presets, approval and the wizard.
// Keep provider-only correction hints out of the effective assignment list.
export function secondarySlots(cfg) {
  const rows = [];
  const push = (o, path, field) => rows.push({ parent: o, provider: o[field], cell: o[field + 'Cell'], path: path + '/' + field + 'Cell', field });
  if (cfg.artCorrection && Object.hasOwn(cfg.artCorrection, 'backupCell')) push(cfg.artCorrection, '/artCorrection', 'backup');
  for (const [path, o] of [['/art3d', cfg.art3d], ['/audioProduction', cfg.audioProduction], ...(cfg.customTracks || []).map((x,i) => ['/customTracks/'+i, x])]) {
    if (o) for (const field of ['reviewer', 'backup']) push(o, path, field);
  }
  return rows;
}
export function secondaryRows(cfg) {
  const rows = [];
  const a = cfg.artCorrection?.backupCell;
  if (a) rows.push({path:'/artCorrection/backupCell', role:'artCorrection', route:'backup', ...a, explicit:true});
  for (const [i,x] of extraTracks(cfg).entries()) {
    const r = resolveExtra(cfg, x);
    const base = x.builtin ? (x.id === 'audio' ? '/audioProduction' : '/art3d') : '/customTracks/' + (i - Number(!!cfg.art3d) - Number(!!cfg.audioProduction));
    for (const [field, role, route, o] of [['reviewer','stageReviewer','primary',r.stageReviewer],['backup','owner','backup',r.ownerBackup]]) {
      if (o) for (const tier of TIERS) rows.push({path:base+'/'+field+'Cell', id:x.id, role, route, tier, provider:o.provider, ...o.cells[tier], explicit:!!x[field+'Cell']});
    }
  }
  return rows;
}
const pair = ({model, effort}) => ({model, effort});
export function approvedCorrection(cfg) {
  const a = cfg.artCorrection, cell = a?.backupCell;
  if (!cfg.install || !cell || !a.backup || !Object.hasOwn(cfg.providers, a.backup) || cell.provider !== a.backup || a.provider === a.backup ||
      !cfg.derived?.artCorrectionBackup || !eq(cell, cfg.derived.artCorrectionBackup)) return null;
  return cfg.providers[a.backup].allowedPool?.some(e => e.model === cell.model && e.efforts.includes(cell.effort)) ? cell : null;
}
/** Resolved view of one extra track: gate order per tier (risky order for the implementation kind) and the owner, stage reviewer, final QA and owner
 *  backup cells. finalQa lists only the tiers whose order (normal or risky) has final_qa; it is the stage reviewer cell, run in a fresh session. */
export function resolveExtra(cfg, x) {
  const out = { base: x.base, gates: byTier((T) => extraSeq(x, T).slice()) };
  if (x.base === 'implementation') out.riskyGates = { S: extraSeq(x, 'S', { risky: true }).slice(), M: extraSeq(x, 'M', { risky: true }).slice() };
  out.owner = { provider: x.provider, cells: byTier((T) => ownerCell(cfg, x, T)) };
  const rp = x.reviewer || x.provider;
  out.stageReviewer = { provider: rp, cells: byTier((T) => x.reviewerCell ? pair(x.reviewerCell) : borrowCell(cfg, rp, T, 'judge', x.base)) };
  const qa = byTier((T) => ((out.gates[T].includes('final_qa') || (out.riskyGates && (out.riskyGates[T] || []).includes('final_qa'))) && out.stageReviewer.cells[T]) || null);
  if (Object.keys(qa).length) out.finalQa = { provider: rp, freshSession: true, cells: qa };
  if (x.backup) out.ownerBackup = { provider: x.backup, cells: byTier((T) => x.backupCell ? pair(x.backupCell) : borrowCell(cfg, x.backup, T, 'maker', x.base)) };
  return out;
}
/** derived.extraTracks of the installed config.json ({} when the config has no extra track; the caller then omits the key). */
export function extraTracksMap(cfg) { const m = {}; for (const x of extraTracks(cfg)) if (!(x.id in m)) m[x.id] = resolveExtra(cfg, x); return m; }
/** Role view for runtime decisions: { provider, backup } of owner, stageReviewer or finalQa (the stage reviewer mirror) of an extra track, else null. */
export function extraRole(cfg, id, role) {
  const x = extraTrack(cfg, id);
  if (!x) return null;
  if (role === 'owner') return { provider: x.provider, backup: x.backup || null };
  if (role === 'stageReviewer') return { provider: x.reviewer || x.provider, backup: null };
  if (role === 'finalQa') return { provider: x.reviewer || x.provider, backup: null, mirror: true };
  return null;
}
/** Cell of an extra track: { provider, model, effort, freshSession } or null (unknown track or role, no backup on that route, or an unresolved cell). */
export function extraCell(cfg, id, role, tier, route) {
  const x = extraTrack(cfg, id);
  if (!x || !TIERS.includes(tier)) return null;
  const r = resolveExtra(cfg, x), pick = (o, fresh) => (o && o.cells[tier] ? { provider: o.provider, model: o.cells[tier].model, effort: o.cells[tier].effort, freshSession: fresh } : null);
  if (cfg.install && (!Object.hasOwn(cfg.derived?.extraTracks || {}, id) || !eq(cfg.derived.extraTracks[id], r))) return null;
  if (role === 'owner') return pick(route === 'backup' ? r.ownerBackup : r.owner, false);
  if (route === 'backup') return null;
  if (role === 'stageReviewer') {
    const judge = r.stageReviewer.cells[tier];
    const overlap = [r.owner.cells[tier], r.ownerBackup?.cells[tier]].some(m => sameDeveloper(cfg,m,judge));
    return pick(r.stageReviewer, overlap || !x.reviewer || x.reviewer === x.provider || x.backup === x.reviewer || !!x.reviewerCell);
  }
  if (role === 'finalQa') return pick(r.stageReviewer, true); // the stage reviewer cell in a fresh session (the base finalQa-null rule)
  return null;
}
/** Give every repeated customTracks id (its second and later uses) the first free `<kind prefix>-<n>` id, the wizard's own id form. Mutates cfg and
 *  returns [{index, from, to}]. v3.7.1 accepted repeated ids and its wizard produced them after a delete; v3.7.2 rejects them (E01.track-id). */
export function renumberTrackIds(cfg) {
  const a = Array.isArray(cfg && cfg.customTracks) ? cfg.customTracks : [], seen = new Set(), out = [];
  a.forEach((ct, i) => {
    if (!ct || typeof ct.id !== 'string') return;
    if (seen.has(ct.id)) {
      const base = String(ct.kind || 'track').split('-')[0];
      let n = 1;
      while (a.some((t) => t && t.id === base + '-' + n) || RESERVED_TRACK_IDS.includes(base + '-' + n)) n++;
      out.push({ index: i, from: ct.id, to: base + '-' + n });
      ct.id = base + '-' + n;
    }
    seen.add(ct.id);
  });
  return out;
}
function sameDeveloper(cfg, maker, judge) {
  if (!maker || !judge) return false;
  const dev = c => resolveDeveloper(c.model, cfg.developerOverrides || {});
  return dev(maker) === dev(judge) || [dev(maker),dev(judge)].includes('unknown');
}
/** Config findings of the extra tracks (plan schema finding codes; no track field, whose enum names only the base tracks). */
export function extraTrackFindings(cfg) {
  const F = [], provs = Object.keys(cfg.providers || {}), seen = new Set();
  for (const ct of Array.isArray(cfg.customTracks) ? cfg.customTracks : []) {
    if (RESERVED_TRACK_IDS.includes(ct.id)) F.push({ code: 'E01.track-id', class: 'ERROR', message: 'customTracks id ' + ct.id + ' is a reserved track id' });
    else if (seen.has(ct.id)) F.push({ code: 'E01.track-id', class: 'ERROR', message: 'customTracks id ' + ct.id + ' is used twice; give each track its own id (the wizard renumbers a repeated id when it opens the config)' });
    seen.add(ct.id);
  }
  for (const x of extraTracks(cfg)) {
    const w = 'extra track ' + x.id;
    let bad = false;
    for (const [k, p] of [['owner', x.provider], ['reviewer', x.reviewer], ['backup', x.backup]]) if (p && !provs.includes(p)) { bad = true; F.push({ code: 'E01.ref', class: 'ERROR', message: w + ' ' + k + ' references ' + p }); }
    if (x.backup && x.backup === x.provider) F.push({ code: 'E01.backup-self', class: 'ERROR', message: w + ': backup equals provider' });
    if (bad) continue;
    const r = resolveExtra(cfg, x);
    for (const [k, o] of [['owner', r.owner], ['stageReviewer', r.stageReviewer], ['ownerBackup', r.ownerBackup]]) {
      const miss = o ? TIERS.filter((T) => !o.cells[T]) : [];
      if (miss.length) F.push({ code: 'E02.incomplete', class: 'ERROR', message: w + ' ' + k + ' cell ' + miss.join(',') + ' unresolved: ' + o.provider + ' has no model in a base cell or an allowedPool' });
    }
    const out = [];
    const inPool = (c) => { const pool = poolOf(cfg, x.provider); return !pool.length || pool.some((e) => e.model === c.model && (!c.effort || (e.efforts || []).includes(c.effort))); };
    if (x.scale === 'tiered' && x.cells) { for (const T of TIERS) if (x.cells[T] && !inPool(x.cells[T])) out.push(T + ' ' + x.cells[T].model + '/' + x.cells[T].effort); }
    else if (x.model && !inPool({ model: x.model, effort: x.effort })) out.push(x.model + (x.effort ? '/' + x.effort : ' (no effort set: ' + TIERS.map((T) => r.owner.cells[T].effort).filter((v, i, a) => a.indexOf(v) === i).join('/') + ' used)'));
    if (out.length) F.push({ code: 'W5.extra-pool', class: 'WARN', message: w + ' owner cell outside the ' + x.provider + ' allowedPool: ' + out.join(', ') });
    const dev = c => resolveDeveloper(c.model, cfg.developerOverrides || {});
    for (const T of TIERS) {
      const judge = r.stageReviewer.cells[T];
      if (!judge) continue;
      for (const [route, maker] of [['primary',r.owner.cells[T]], ['backup', r.ownerBackup?.cells[T]]]) {
        // Existing W2.extra-reviewer/backup already covers a shared provider.
        if (r.stageReviewer.provider !== (route === 'primary' ? x.provider : x.backup) && sameDeveloper(cfg,maker,judge))
          F.push({ code:'W2.extra-overlap', class:'WARN', role:'stageReviewer', route:'primary', tiers:[T], path: w + '/reviewer', message:w+' '+T+' reviewer overlaps owner/'+route+' ('+dev(maker)+'), fresh session', freshSessionRequired:true });
      }
    }
    if (!x.reviewer || x.reviewer === x.provider) F.push({ code: 'W2.extra-reviewer', class: 'WARN', message: w + ': no independent reviewer provider; ' + x.provider + ' reviews in a separate fresh session', freshSessionRequired: true });
    else if (x.backup && x.backup === x.reviewer) F.push({ code: 'W2.extra-backup', class: 'WARN', message: w + ': the owner backup ' + x.backup + ' is also the reviewer provider; after a backup start the reviewer runs in a fresh session', freshSessionRequired: true });
  }
  return F;
}

// ---------------- PLAYBOOK lines ----------------
const ROW = { implementation: 'Implementation', planning: 'Planning', art: 'Art' };
const AUDIO_ORDER = 'production_review > listening_confirm';
/** Review order in words: the named row of the section 3 gate table (with the final_qa tiers when finalQaMode trims it), or the audio order. */
export function orderText(x) {
  if (x.base === 'audio') return AUDIO_ORDER;
  const has = TIERS.filter((T) => GATES[x.base][T].includes('final_qa')), kept = TIERS.filter((T) => extraSeq(x, T).includes('final_qa'));
  return ROW[x.base] + ' row' + (has.length === kept.length ? '' : kept.length ? ', final_qa ' + kept.join(',') + ' only' : ', no final_qa');
}
/** 'model/effort' when every tier has the same cell, else 'S m/e, M m/e, L m/e'. */
export const cellsText = (cells, none = 'unresolved') => {
  const c = TIERS.map((T) => cells[T]), t = (x) => (x ? x.model + '/' + x.effort : none);
  return c.every((x) => t(x) === t(c[0])) ? t(c[0]) : TIERS.map((T, i) => T + ' ' + t(c[i])).join(', ');
};
const clip = (s, n) => { const a = Array.from(String(s)); return a.length > n ? a.slice(0, Math.max(0, n - 1)).join('') + '…' : a.join(''); };
const DEFAULT_SCOPE = { art3d: '3D meshes, rigging, animation, 3D VFX', audio: 'SFX, BGM' };
export const SEMI_AUTO_NOTE = 'web-semi-auto: AI prompt -> user downloads from the official paid site -> AI LUFS/trim/loop; never automate unofficial wrappers';
/** Fit levels of the generated section, tried in order until the page fits the PLAYBOOK hard limit: 0 full; 1 no scope text; 2 no display names,
 *  no reviewer and no base trackMeta lines; 3 no owner model either. The track id, its review order and the pointer to derived.extraTracks stay. */
export const FIT_LEVELS = [{ scopeMax: 40, names: true, meta: true, reviewer: true, models: true }, { scopeMax: 0, names: true, meta: true, reviewer: true, models: true },
  { scopeMax: 0, names: false, meta: false, reviewer: false, models: true }, { scopeMax: 0, names: false, meta: false, reviewer: false, models: false }];
/** What each fit level leaves out, in words (the I10/W5.playbook-shortened finding of the plan). */
export const FIT_DROPPED = [[], ['scope text'], ['scope text', 'display names', 'reviewer providers', 'base trackMeta lines'], ['scope text', 'display names', 'reviewer providers', 'base trackMeta lines', 'owner models']];
/** PLAYBOOK lines of the extra tracks ([] for a config without one): one rule line, then one line per track with its review order, the owner
 *  provider and model (S/M/L for a tiered custom track), the reviewer provider and the scope. The rule line keeps the 2D art rules with the 2D art
 *  track: an extra track never takes the art ladder, and a visual one (art3d, a visual-art custom track) is never promoted to the L order for a
 *  missing reference (gates.mjs extraSeq), which the page says in so many words because those tracks point at the Art row. */
export function extraTrackLines(cfg, { scopeMax = 40, names = true, reviewer = true, models = true, full = true } = {}) {
  const xs = extraTracks(cfg), L = [];
  if (!xs.length) return L;
  L.push('- Extra tracks: card `track` = the id; per-tier gates and cells: `config.json` `derived.extraTracks.<id>`' + (xs.some((x) => x.base === 'implementation') ? ' (risky: `riskyGates`)' : '')
    + '. Use stageReviewer separately, finalQa fresh if gated, ownerBackup before start only, no judge backup. FIX: section 5; no art ladder' + (xs.some((x) => x.base === 'art') ? ' or L promotion' : '') + '.' + (full ? '' : ' Shortened: see `config.json`.'));
  let said = false;
  for (const x of xs) {
    const r = resolveExtra(cfg, x), scope = x.scope || (x.builtin ? DEFAULT_SCOPE[x.id] : ''), parts = [orderText(x)];
    if (x.base === 'audio' && !said) { said = true; parts[0] += ' (role `user`: the user listens)'; }
    if (models) parts.push('owner ' + x.provider + ' ' + cellsText(r.owner.cells));
    if (reviewer) parts.push('reviewer ' + r.stageReviewer.provider);
    if (x.id === 'audio') parts.push('BGM ' + x.bgmMode + ', SFX ' + x.sfxMode);
    if (scope && scopeMax > 0) parts.push(clip(scope, scopeMax));
    L.push('- ' + x.id + (names && x.nameKo ? ' (' + x.nameKo + ')' : '') + ': ' + parts.join('; '));
    if (x.id === 'audio' && (x.bgmMode === 'web-semi-auto' || x.sfxMode === 'web-semi-auto')) L.push('  - ' + SEMI_AUTO_NOTE);
  }
  return L;
}
/** Korean review-order label for the approval summary. */
export function orderKo(x) {
  if (x.base === 'audio') return '제작 검수 → 이용자 청취 확인';
  const has = TIERS.filter((T) => GATES[x.base][T].includes('final_qa')), kept = TIERS.filter((T) => extraSeq(x, T).includes('final_qa'));
  return ({ implementation: '구현', planning: '기획', art: '아트' })[x.base] + ' 트랙과 같음' + (has.length === kept.length ? '' : kept.length ? ' (최종 QA ' + kept.join(',') + '만)' : ' (최종 QA 없음)');
}
