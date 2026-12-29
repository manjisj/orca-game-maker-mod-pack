// v3.8.0 writes down that the calling Orca session has a mode. For gm3-dispatch.mjs, after a request has passed its checks, and for any other caller that
// must go on whatever happens. It is the command "tools/mode-runtime.mjs session register" as a function: the same rules, one question to Orca, one row.
// The answer is information only. Nothing here throws or prints, and no answer is a reason to stop, change or repeat an assignment.
//   {ok: true, registered: true, modeId, agentType, state}      recorded or confirmed
//   {ok: true, skipped: true, reason: 'outside-orca'}           no Orca session around: nothing was read, asked or written
//   {ok: false, warning: {reason, message}}                     not recorded; reason is a short code and message has no path, name or session number
import path from 'node:path';
import { run } from '../mode-runtime.mjs';

/** The longest wait for runOrca. Without runOrca the ten seconds of the command count. A busy registry lock adds at most a few seconds. */
export const ASK_TIMEOUT_MS = 5000;
const SOURCES = ['skill', 'dispatch'];
const failed = (reason) => ({ ok: false, warning: { reason, message: '이 세션의 모드 기록을 남기지 못했습니다(' + reason + '). 모드와 배정은 그대로 진행합니다. / This session was not recorded (' + reason + '). The mode and the dispatch go on.' } });
/** input: {orcaHome, modeId, modeDir, source: 'skill' | 'dispatch', env, runOrca, now}. modeDir may be left out: <orcaHome>/<modeId>. now is a Date or a
 *  function that gives one; it is left out outside tests.
 *  runOrca(argv, options) is synchronous, returns the text Orca printed and throws when Orca failed, like the live runner of gm3-operator.mjs. It must ask
 *  Orca anew: an older answer could end a record that was written since. Without it the program in ORCA_CLI_COMMAND, or else "orca", is asked. */
export function registerModeSession(input) {
  try {
    const { orcaHome, modeId, modeDir, source, env = process.env, runOrca, now } = input, value = (k) => (env[k] || '').trim();
    // a chat has its own number, a terminal only its pane; ORCA_SESSION_ID is the second name that the wizard reads as well
    const id = value('ORCA_AGENT_SESSION_ID') || value('ORCA_SESSION_ID');
    if (!id && !value('ORCA_PANE_KEY')) return { ok: true, skipped: true, reason: 'outside-orca' };
    const dir = path.resolve(modeDir ?? path.join(orcaHome, modeId));
    if (!SOURCES.includes(source) || path.basename(dir) !== modeId) return failed('usage');
    const spawn = (cmd, argv, options) => ({ status: 0, stdout: runOrca(argv, { ...options, timeout: ASK_TIMEOUT_MS }) }); // the command takes an exception here for an Orca that failed
    const { out } = run(['session', 'register', '--mode-dir', dir, '--orca-home', orcaHome, '--source', source], { env: { ...env, ORCA_AGENT_SESSION_ID: id }, now: now instanceof Date ? () => now : now, ...(runOrca ? { spawn } : {}) });
    return out.registered ? { ok: true, registered: true, modeId: out.modeId, agentType: out.agentType, state: out.state } : failed(out.reason);
  } catch { return failed('internal'); }
}
