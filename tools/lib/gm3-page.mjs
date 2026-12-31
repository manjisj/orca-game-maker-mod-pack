// gm3 only. Keep the launcher's exact UTF-8 bytes independent of checkout length.
const dispatch = `3. Before EVERY start/follow-up/resume/retry/reconnect save pending intent (intentId,role,specSha256,started true,status intent,route) or same-task event. Set ORCA_CLI_COMMAND to trusted orca.exe's absolute path. Verify paths. Trusted clean Node (no shell): -e NEXT_JS -- ROOT TREE BOOT run REQUEST.json (or help/reconcile/parallel DIR [1-3]).
GM3PIN ROOT TREE BOOT
const [r,t,h,...args]=process.argv.slice(1),f=require('node:fs'),p=require('node:path'),d=Buffer.from(r,'base64url').toString(),x=p.join(d,'tools','gm3-dispatch.mjs');try{if(!p.isAbsolute(d)||f.realpathSync.native(x)!==x)throw 0;const b=f.readFileSync(x);if(require('node:crypto').createHash('sha256').update(b).digest('hex')!==h)throw 0;process.exit(require('node:child_process').spawnSync(process.execPath,['--input-type=commonjs','-',r,t,...args],{input:b,stdio:['pipe','inherit','inherit'],shell:false,env:{...process.env,NODE_OPTIONS:''}}).status??3)}catch{console.error('배포본 확인 필요');process.exit(3)}`;
const sections = [
  ['3. Before `worker-start`', dispatch],
  ['4. `ready`:', '4. Save request/task/dispatch/parent/handle. Verify provider/model/effort. Mismatch: stop and ask. Unknown/WAIT/BLOCK: reconcile only. Retry requires no launch and no residue.'],
  ['6. One writer and one stage reviewer', "6. Follow each role's latest verified dispatch even after release, expiry or compaction. Same owner through fixes, separate same reviewer through re-reviews. Fresh only for first use, QA after stage PASS (null mirrors stage cell), proven cell change (§5/7), loss, stop or failed resumption. Record reason/proof, fence new writer, pass judge criteria/defects/revision. Quota: waiting-quota, resume same session after reset, reconnect only proven same conversation."],
  ['- On resume or restart rebuild', '- Resume/compaction: reread page/config, reconcile open checkpoints and ops via §4 and current engine mail.'],
  ['- Settled with a result:', '- Live: wait. Unknown: reconcile only. Require matching inputRevision. Replan changed dependencies.'],
  ['- After conversation compaction', '- Direct external commands are not protected by GM3.']
];

// Parallel level: runtime state beside the checkpoints, never in PLAYBOOK.md or config.json. Remaining quota a provider needs to take another card.
// These are the defaults. The runtime settings (mode-runtime.mjs, v3.8.0) can hold other numbers, and a later choice of the level made in the panel.
// PARALLEL_MAX_CONCURRENT (v3.8.1): how many independent cards of the mode may run at once; null is no cap. Both only decide about another card.
export const PARALLEL_LEVELS = { 1: 75, 2: 50, 3: 25 }, PARALLEL_MAX_CONCURRENT = { 1: 2, 2: 3, 3: null }, PARALLEL_FILE = 'parallel.json';
/** Saved level from the file text, 2 when there is no file (null). A damaged file throws: the user picks the level again. */
export function parallelLevel(text) {
  if (text === null) return 2;
  let level;
  try { level = JSON.parse(text).level; } catch { /* refused below */ }
  if (!Number.isInteger(level) || !Object.hasOwn(PARALLEL_LEVELS, level)) throw Error('GM3.parallel-level');
  return level;
}
/** rateLimits of `orca account list --json` -> per provider the remaining percent (null = no numbers, allowed until a quota error) and whether
 *  another card may start there. Nothing else of the account list is passed on. v3.8.0: levels are the numbers in force, off the providers that are
 *  switched off: they never take another card, whatever is left, and say so with off: true. */
export function parallelQuota(rateLimits, level, { levels = PARALLEL_LEVELS, off = [] } = {}) {
  const out = {};
  for (const p of ['claude', 'codex', 'antigravity']) {
    const used = [rateLimits?.[p]?.session?.usedPercent, rateLimits?.[p]?.weekly?.usedPercent].filter(Number.isFinite);
    const remaining = used.length ? 100 - Math.max(...used) : null;
    out[p] = off.includes(p) ? { remaining, another: false, off: true } : { remaining, another: remaining === null || remaining >= levels[level] };
  }
  return out;
}

/** May one more card start beside activeCards other ones? cardCapReason: null, 'GM3.parallel-cap' (full) or 'GM3.parallel-count' (the number of cards or the
 *  cap is not known: no new card). It never says anything about work that already runs. */
export function parallelCardDecision({ activeCards, maxConcurrent }) {
  const known = Number.isInteger(activeCards) && activeCards >= 0 && (maxConcurrent === null || Number.isInteger(maxConcurrent));
  const cardCapAllowed = known && (maxConcurrent === null || activeCards < maxConcurrent);
  return { cardCapAllowed, cardCapReason: cardCapAllowed ? null : known ? 'GM3.parallel-cap' : 'GM3.parallel-count' };
}

export function gm3Page(tpl, pin) {
  const lines = tpl.split('\n');
  if (lines.some(s => s.startsWith('GM3PIN'))) throw Error('GM3.duplicate-pin');
  for (const [anchor, replacement] of sections) {
    const matches = lines.filter(s => s.startsWith(anchor));
    if (matches.length !== 1) throw Error('GM3.playbook-anchor');
    lines[lines.indexOf(matches[0])] = replacement;
  }
  const page = lines.join('\n');
  if (pin === 'UNBOUND') return page.replace(dispatch,
    '3. GMMP source QA only. Never start, follow up, retry or resume.\nGM3PIN UNBOUND\n소스 시험용입니다. 배정할 수 없습니다. 검증된 배포본에서 승인 절차에 따라 안내서를 다시 생성하세요.\n- 이 안내서는 설치와 부분 편집, 복구 및 롤백 시험에만 사용합니다. 설치 성공이나 이전 파일 복원으로 배정 권한이 생기지 않습니다. 다른 모드의 안내서나 직접 명령으로 우회하지 마세요.\n- 배포본을 옮기거나 업데이트했다면 이전 위치와 해시를 직접 고치지 마세요. 검증된 배포본으로 계획을 다시 만들고 변경 내용을 검토한 뒤 승인받으세요. 승인 전에는 기존 작업을 그대로 보존하세요.\n- 작업이 이미 시작됐다면 체크포인트와 마지막 작업 번호, 배정 번호를 대조하세요. 응답이 없거나 기록이 다르면 새 작업을 만들지 말고 담당자에게 확인을 요청하세요.');
  if (!/^[A-Za-z0-9_-]+ [0-9a-f]{64} [0-9a-f]{64}$/.test(pin)) throw Error('GM3.bad-pin');
  return page.replace('GM3PIN ROOT TREE BOOT', 'GM3PIN ' + pin)
    .replace(sections[1][1], "4. Log request/task/dispatch/parent/handle. Check provider/model/effort. Same conversation+cell+model proven, effort missing: show original (재확인 안 됨). Mismatch: stop, ask. WAIT/BLOCK/unknown: reconcile only. Retry only if unlaunched and clean.")
    .replace(/^6\. Follow each role's .*?re-reviews\./m, "6. Keep latest allowed dispatch per role past release/expiry/compaction. Reuse owner and separate reviewer.");
}
