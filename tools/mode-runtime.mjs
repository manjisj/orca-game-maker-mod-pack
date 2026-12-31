#!/usr/bin/env node
// v3.8.0 runtime settings and session registry for a coordinator and the entry skill. Works the same without the plugin and outside Orca.
//   show             --mode-dir <dir> [--records <dir>] [--orca-home <dir>] [--json]   the settings to work with now; --records: folder of parallel.json
//   session register --mode-dir <dir> --source <skill|dispatch|plugin> [--orca-home <dir>] [--json]   this session has the mode
//   session list     [--orca-home <dir>] [--json]                                      recorded sessions as they are now; changes nothing
// Exit: 0 answered (also: outside Orca, nothing to register), 3 no new assignment or unreadable registry, 5 not registered (the mode goes on),
//       64 usage, 70 internal. Never printed: prompts, replies, titles, paths, pane numbers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { spawnCliSync } from './lib/winexec.mjs';
import { physical, isAbs, cmpKey } from './lib/paths.mjs';
import { PARALLEL_FILE } from './lib/gm3-page.mjs';
import { resolveRuntime, loadSessions, reconcileSessions, registerSession, readSnapshot, listInstalledModes } from './lib/mode-runtime.mjs';

const FLAGS = { show: ['mode-dir', 'records', 'orca-home', 'json'], register: ['mode-dir', 'source', 'orca-home', 'json'], list: ['orca-home', 'json'] };
const NEEDS = { show: ['mode-dir'], register: ['mode-dir', 'source'], list: [] }, SOURCES = ['skill', 'dispatch', 'plugin'];
function parse(argv) {
  const a = [...argv], first = a.shift(), cmd = first === 'session' ? a.shift() : first, f = {};
  if (first === 'session' ? cmd !== 'register' && cmd !== 'list' : cmd !== 'show') return null;
  while (a.length) {
    const raw = a.shift(), k = raw.slice(2);
    if (!raw.startsWith('--') || !FLAGS[cmd].includes(k) || Object.hasOwn(f, k)) return null;
    f[k] = k === 'json' ? true : a.shift();
    if (f[k] === undefined || f[k] === '') return null;
  }
  return NEEDS[cmd].every((k) => f[k] !== undefined) && (cmd !== 'register' || SOURCES.includes(f.source)) ? { cmd, f } : null;
}
/** The mode folder is <orcaHome>/<modeId>; a different --orca-home would read the settings of another home, so it is a usage error. */
function place(f) {
  const dir = path.resolve(f['mode-dir']), home = f['orca-home'] ? path.resolve(f['orca-home']) : path.dirname(dir);
  return isAbs(dir) && isAbs(home) && cmpKey(physical(path.dirname(dir))) === cmpKey(physical(home)) ? { orcaHome: home, modeId: path.basename(dir) } : null;
}
// these two would send the question to another computer; Windows reads the names without regard to letter case
const REMOTE = ['ORCA_ENVIRONMENT', 'ORCA_PAIRING_CODE'];
/** One read-only question to the local Orca, without a shell. */
function askOrca({ env, spawn, now }) {
  const takenAt = now(), local = Object.fromEntries(Object.entries(env).filter(([k]) => !REMOTE.includes(k.toUpperCase())));
  let answer = null;
  try {
    const r = spawn(env.ORCA_CLI_COMMAND || 'orca', ['worktree', 'ps', '--json'], { env: local, encoding: 'utf8', timeout: 10000, maxBuffer: 16777216, windowsHide: true, shell: false });
    if (!r.error && r.status === 0) answer = r.stdout;
  } catch { /* the same as a failed command */ }
  return readSnapshot(answer, { takenAt });
}
function show(f) {
  const at = place(f);
  if (!at) return null;
  let parallelText = null;
  if (f.records) { try { parallelText = fs.readFileSync(path.join(f.records, PARALLEL_FILE), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') parallelText = ''; } }
  const r = resolveRuntime({ ...at, parallelText });
  return [r.hold ? 3 : 0, r];
}
function register(f, io) {
  const at = place(f), not = (code, reason) => [code, { registered: false, reason }];
  if (!at) return null;
  const id = (io.env.ORCA_AGENT_SESSION_ID || '').trim(), pane = (io.env.ORCA_PANE_KEY || '').trim();
  if (!id && !pane) return not(0, 'outside-orca');
  if (!(listInstalledModes(at.orcaHome) ?? []).some((m) => m.modeId === at.modeId)) return not(5, 'mode-missing');
  const snapshot = askOrca(io);
  if (!snapshot.complete) return not(5, snapshot.reason);
  const hits = snapshot.sessions.filter((s) => (id ? s.orcaSessionId === id : s.paneKey === pane));
  if (hits.length !== 1) return not(5, 'session-not-found');
  const [s] = hits;
  if (!s.orcaSessionId || !s.paneKey || !s.agentType || !s.worktreeId) return not(5, 'session-incomplete'); // a terminal has no number before its first answer
  const r = registerSession({ ...at, session: s, source: f.source, state: f.source === 'plugin' ? 'requested' : 'active', snapshot, now: io.now() });
  if (!r.ok) return not(5, r.code);
  return [0, { registered: true, reason: null, modeId: at.modeId, agentType: s.agentType, state: r.sessions.find((x) => x.orcaSessionId === s.orcaSessionId).state }];
}
function list(f, io) {
  const orcaHome = path.resolve(f['orca-home'] ?? path.join(os.homedir(), '.orca')), cur = loadSessions({ orcaHome }), readable = cur.status === 'ok' || cur.status === 'absent';
  if (!cur.sessions.length) return [readable ? 0 : 3, { status: cur.status, reason: cur.reason, complete: null, sessions: [] }];
  const r = reconcileSessions({ orcaHome, snapshot: askOrca(io), installed: listInstalledModes(orcaHome)?.map((m) => m.modeId) ?? null, now: io.now(), persist: false });
  return [0, { status: cur.status, reason: null, complete: r.complete, sessions: r.rows.map((row) => {
    const live = r.sessions.find((s) => s.orcaSessionId === row.orcaSessionId);
    const v = live ?? (!r.complete ? { state: 'unverifiable', reason: 'list-unavailable' } : row.state === 'ended' ? { state: 'off', reason: row.endedReason } : { state: 'closed', reason: null });
    return { orcaSessionId: row.orcaSessionId, modeId: row.modeId, agentType: row.agentType, recorded: row.state, state: v.state, reason: v.reason, registeredAt: row.registeredAt, updatedAt: row.updatedAt };
  }) }];
}
/** One line for the quota and the number of cards that may run at once, for each level and for the one in force. */
function parallelText({ levels, maxConcurrent, activeLevel, activeMaxConcurrent }) {
  const cap = (n) => (n === null ? '무제한' : '최대 ' + n + '개');
  return '병렬 기준: ' + ['최소', '표준', '적극'].map((name, i) => name + ' ' + levels[i + 1] + '%(' + cap(maxConcurrent[i + 1]) + ')').join(' / ') +
    ' · 현재 ' + (activeLevel === null ? '단계를 다시 골라야 함' : activeLevel + '단계 (' + levels[activeLevel] + '%, ' + cap(activeMaxConcurrent) + ')');
}
const STATE = { on: '켜짐', off: '꺼짐', pending: '확인 대기', unverifiable: '확인 불가', closed: '닫힘' };
function text(cmd, r) {
  if (cmd === 'show') return [r.message ?? '새 배정: 가능', '상태: ' + r.status + (r.reason ? ' (' + r.reason + ')' : ''), parallelText(r.values.parallel),
    '카드 분할 스킬 수: ' + r.values.skillSplitAt, '수정 횟수: 등급 상승 ' + r.values.fix.escalateAt + ', 중단 ' + r.values.fix.stopAt, '확인 간격: ' + r.values.fence.gapSeconds + '초', '꺼진 제공자: ' + (r.providersOff.join(', ') || '없음'),
    '바꾼 항목: ' + (r.overridden.join(', ') || '없음'), '설정 해시: ' + (r.hash ?? '없음')];
  if (cmd === 'register') return [r.registered ? '등록함: ' + r.modeId + ' (' + r.state + ')' : '등록하지 않음: ' + r.reason + '. 모드는 그대로 진행합니다.'];
  return [...(r.status === 'ok' || r.status === 'absent' ? [] : ['기록부를 읽을 수 없습니다: ' + r.reason]), ...(r.sessions.length ? r.sessions.map((s) => [s.orcaSessionId, s.modeId, s.agentType, STATE[s.state] + (s.reason ? ' (' + s.reason + ')' : '')].join('  ')) : ['기록된 세션 없음'])];
}
/** io: env, spawn and now can be replaced in-process by tests; the command line cannot reach them. */
export function run(argv, { env = process.env, spawn = process.platform === 'win32' ? spawnCliSync : spawnSync, now = () => new Date() } = {}) {
  const a = parse(argv), json = argv.includes('--json'), io = { env, spawn, now };
  let out = null;
  // an error text can hold a path, so it is never shown
  try { if (a) out = { show, register, list }[a.cmd](a.f, io); } catch { out = [70, { reason: 'internal' }]; }
  out ??= [64, { reason: 'usage' }];
  return { code: out[0], out: out[1], text: json ? JSON.stringify(out[1]) : (out[0] === 64 || out[0] === 70 ? ['오류: ' + out[1].reason] : text(a.cmd, out[1])).join('\n') };
}
const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
if (process.argv[1] && norm(path.resolve(process.argv[1])) === norm(fileURLToPath(import.meta.url))) {
  const r = run(process.argv.slice(2));
  process.stdout.write(r.text + '\n');
  process.exitCode = r.code;
}
