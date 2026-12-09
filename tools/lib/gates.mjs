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
/** Effective sequence of one cell. Art without an approved reference (or already promoted) runs the L sequence (AR-02). */
export function cellSeq(track, tier, { risky = false, referenceStatus = 'final', promotedToL = false } = {}) {
  if (track === 'implementation' && risky && RISKY[tier]) return RISKY[tier];
  if (track === 'art' && (referenceStatus === 'none' || promotedToL)) return GATES.art.L;
  return GATES[track][tier];
}
/** Sequence of a card checkpoint (K1 uses the effective sequence). */
export function gateSeq(ck) {
  return cellSeq(ck.track, ck.tier.value, { risky: !!(ck.risky && ck.risky.value), referenceStatus: ck.art ? ck.art.reference.status : 'final', promotedToL: !!(ck.art && ck.art.promotedToL) });
}
export const hasFinalQa = (track, tier) => GATES[track][tier].includes('final_qa');
export const finalQaCells = () => TRACKS.flatMap((t) => TIERS.filter((x) => hasFinalQa(t, x)).map((x) => t + ':' + x));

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

/** GT-03: one FIX(core) per verdict and tier; two at a tier escalate (after RT-04), two at L stop. The same minor item twice in a row is core.
 *  Art FIX routes to the 4-step ladder and leaves the generic counter unchanged (GT-04). */
export function applyVerdict(state, v) {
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
  if (s.fixCore[s.tier] < 2) return { state: s, action: 'fix-same-tier', effective: 'FIX(core)' };
  if (s.tier === 'L') return { state: s, action: 'stop', effective: 'FIX(core)' };
  const next = s.tier === 'S' ? 'M' : 'L';
  return { state: { ...s, tier: next }, action: 'escalate', to: next, requires: 'RT-04 proven settlement', effective: 'FIX(core)' };
}
