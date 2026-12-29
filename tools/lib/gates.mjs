// Gate matrix (GT-01), risk predicate (GT-02), FIX counting (GT-03) and art-ladder priority (GT-04). The PLAYBOOK table is rendered from this data.
export const GATES = {
  implementation: { S: ['implementation_review'], M: ['plan_review', 'implementation_review', 'final_qa'], L: ['plan_review', 'detailed_design_review', 'implementation_review', 'final_qa'] },
  planning: { S: ['complete_review'], M: ['complete_review'], L: ['skeleton_review', 'complete_review', 'user_confirm'] },
  art: { S: ['visual_review'], M: ['composition_review', 'visual_review', 'user_confirm'], L: ['baseline_review', 'visual_review', 'final_qa', 'user_confirm'] },
};
export const RISKY = { S: ['design_review', 'implementation_review'], M: ['plan_review', 'detailed_design_review', 'implementation_review', 'final_qa'] };
export const RISK_LABEL = 'save format, shared contract or irreversible';
export const TRACKS = ['implementation', 'planning', 'art'];
export const TIERS = ['S', 'M', 'L'];
export const isRisky = (r = {}) => !!(r.saveFormat || r.sharedContract || r.irreversible);

// ---------------- v3.7.2 extra tracks: built-in 3D (config art3d), built-in audio (config audioProduction, track id audio), config customTracks ----------------
// An extra track follows the gate order of the base track of its kind; the audio kind runs production review, then the user's listening confirmation.
export const AUDIO_GATES = ['production_review', 'listening_confirm'];
export const USER_GATES = ['user_confirm', 'listening_confirm'];
export const KIND_BASE = { 'code-engine': 'implementation', 'doc-plan': 'planning', 'visual-art': 'art', 'audio-media': 'audio' };
export const BUILTIN_EXTRA = { art3d: { key: 'art3d', kind: 'visual-art' }, audio: { key: 'audioProduction', kind: 'audio-media' } };
/** Ids a custom track may not take: the base tracks, the built-in extra tracks and the trackMeta key of art correction. */
export const RESERVED_TRACK_IDS = [...TRACKS, ...Object.keys(BUILTIN_EXTRA), 'art-correction'];
/** finalQaMode keeps final_qa only at the listed tiers; it never adds a gate the base order does not have. Absent = the base order as it is. */
export const QA_MODE_TIERS = { 'M,L': ['M', 'L'], L: ['L'], none: [], 'review-only': [], listening: [] };
const descOf = (id, o, kind, extra) => ({ id, kind, base: KIND_BASE[kind], scale: 'single', provider: o.provider, model: o.model, effort: o.effort, reviewer: o.reviewer || null, backup: o.backup || null, ...(o.reviewerCell && { reviewerCell: o.reviewerCell }), ...(o.backupCell && { backupCell: o.backupCell }), ...extra });
/** Extra tracks of a config in a fixed order: art3d, audio, then customTracks in array order. A disabled (null) built-in is not a track. */
export function extraTracks(cfg) {
  const out = [], meta = (cfg && cfg.trackMeta) || {};
  if (!cfg) return out;
  for (const [id, b] of Object.entries(BUILTIN_EXTRA)) {
    const o = cfg[b.key];
    if (o) out.push(descOf(id, o, b.kind, { builtin: true, nameKo: (meta[id] || {}).nameKo, scope: (meta[id] || {}).scope, ...(id === 'audio' ? { bgmMode: o.bgmMode || 'web-semi-auto', sfxMode: o.sfxMode || 'api-auto' } : {}) }));
  }
  for (const ct of Array.isArray(cfg.customTracks) ? cfg.customTracks : []) out.push(descOf(ct.id, ct, ct.kind, { builtin: false, scale: ct.scale, nameKo: ct.nameKo, scope: ct.scope, finalQaMode: ct.finalQaMode, cells: ct.cells }));
  return out;
}
/** One extra track by its card track id; without a config only the built-in ids resolve (their order needs no config). The first match wins. */
export function extraTrack(cfg, id) {
  if (cfg) return extraTracks(cfg).find((x) => x.id === id) || null;
  return Object.prototype.hasOwnProperty.call(BUILTIN_EXTRA, id) ? { id, kind: BUILTIN_EXTRA[id].kind, base: KIND_BASE[BUILTIN_EXTRA[id].kind], builtin: true, scale: 'single' } : null;
}
/** Gate order of an extra track at a card tier. The reference promotion and the art ladder stay with the 2D art track. */
export function extraSeq(x, tier, { risky = false } = {}) {
  if (x.base === 'audio') return AUDIO_GATES;
  const seq = x.base === 'implementation' && risky && RISKY[tier] ? RISKY[tier] : GATES[x.base][tier];
  const keep = x.finalQaMode === undefined ? null : QA_MODE_TIERS[x.finalQaMode];
  return keep && !keep.includes(tier) ? seq.filter((g) => g !== 'final_qa') : seq;
}
/** Effective sequence of one cell. Art without an approved reference (or already promoted) runs the L sequence (AR-02).
 *  v3.7.2: a track that is not a base track is looked up as an extra track (opts.cfg is needed for a custom track id). */
export function cellSeq(track, tier, { risky = false, referenceStatus = 'final', promotedToL = false, cfg = null } = {}) {
  if (!Object.prototype.hasOwnProperty.call(GATES, track)) {
    const x = extraTrack(cfg, track);
    if (!x) throw new Error('unknown track ' + track + (cfg ? '' : ' (a custom track needs the config)'));
    return extraSeq(x, tier, { risky });
  }
  if (track === 'implementation' && risky && RISKY[tier]) return RISKY[tier];
  if (track === 'art' && (referenceStatus === 'none' || promotedToL)) return GATES.art.L;
  return GATES[track][tier];
}
/** Sequence of a card checkpoint (K1 uses the effective sequence). cfg resolves a custom track id. */
export function gateSeq(ck, cfg = null) {
  return cellSeq(ck.track, ck.tier.value, { risky: !!(ck.risky && ck.risky.value), referenceStatus: ck.art ? ck.art.reference.status : 'final', promotedToL: !!(ck.art && ck.art.promotedToL), cfg });
}
/** v3.7.2: with a config, extra tracks are included; without one the v3.7.1 result (the three base tracks) is unchanged. */
export const hasFinalQa = (track, tier, cfg) => cellSeq(track, tier, { cfg }).includes('final_qa');
export const finalQaCells = (cfg) => [...TRACKS, ...(cfg ? extraTracks(cfg).map((x) => x.id) : [])].flatMap((t) => TIERS.filter((x) => hasFinalQa(t, x, cfg)).map((x) => t + ':' + x));

const label = { implementation: 'Implementation', planning: 'Planning', art: 'Art' };
/** Markdown gate table for the PLAYBOOK (T-GT-06 parses it back). */
export function renderGateTable() {
  const L = ['| Track | S | M | L |', '|---|---|---|---|'];
  for (const t of TRACKS) {
    const cell = (x) => GATES[t][x].join(' > ') + (t === 'implementation' && RISKY[x] ? '; risky: ' + RISKY[x].join(' > ') : '');
    L.push('| ' + label[t] + ' | ' + TIERS.map(cell).join(' | ') + ' |');
  }
  return L.join('\n');
}
export function parseGateTable(md) {
  const out = { risky: {} };
  for (const line of md.split('\n')) {
    const m = /^\| (Implementation|Planning|Art) \| (.+) \|$/.exec(line.trim());
    if (!m) continue;
    const t = m[1].toLowerCase(), cells = m[2].split(' | ');
    out[t] = {};
    cells.forEach((c, i) => { const [base, risky] = c.split('; risky: '); out[t][TIERS[i]] = base.split(' > '); if (risky) out.risky[TIERS[i]] = risky.split(' > '); });
  }
  return out;
}

/** v3.8.0: how many FIX(core) end the work at a tier. fix holds the runtime settings {escalateAt (S, M), stopAt (L)}, each 1 to 4; anything else counts as 2. */
export const fixLimit = (tier, fix) => { const n = fix?.[tier === 'L' ? 'stopAt' : 'escalateAt']; return Number.isInteger(n) && n >= 1 && n <= 4 ? n : 2; };
/** GT-03: one FIX(core) per verdict and tier; two at a tier escalate (after RT-04), two at L stop. The same minor item twice in a row is core.
 *  Art FIX routes to the 4-step ladder and leaves the generic counter unchanged (GT-04). v3.8.0: fix replaces the two counts (fixLimit). */
export function applyVerdict(state, v, fix = null) {
  const s = { tier: state.tier, fixCore: { S: 0, M: 0, L: 0, ...state.fixCore }, lastMinor: state.lastMinor || [] };
  if (v.verdict === 'PASS') return { state: { ...s, lastMinor: [] }, action: 'next-gate' };
  if (v.verdict === 'STOP') return { state: s, action: 'stop' };
  if (v.track === 'art') return { state: s, action: 'art-ladder' };
  let core = v.verdict === 'FIX(core)';
  const minor = v.minorKeys || [];
  if (!core && minor.some((k) => s.lastMinor.includes(k))) core = true;
  s.lastMinor = core ? [] : minor;
  if (!core) return { state: s, action: 'fix-same-tier', effective: 'FIX(minor)' };
  s.fixCore[s.tier] += 1;
  if (s.fixCore[s.tier] < fixLimit(s.tier, fix)) return { state: s, action: 'fix-same-tier', effective: 'FIX(core)' };
  if (s.tier === 'L') return { state: s, action: 'stop', effective: 'FIX(core)' };
  const next = s.tier === 'S' ? 'M' : 'L';
  return { state: { ...s, tier: next }, action: 'escalate', to: next, requires: 'RT-04 proven settlement', effective: 'FIX(core)' };
}
