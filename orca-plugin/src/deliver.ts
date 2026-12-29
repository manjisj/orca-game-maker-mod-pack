// Turns a choice in the dropdown into at most one message. Every answer other than 'sent', 'sent-off', 'send-unknown' and 'not-recorded' means that
// nothing was sent. The worker sends only after a press or a choice of the person, never by itself, and never sends the same message again.
import type { OrcaWorkerApi } from 'orca/worker'
import { discoverParentCoordinatorSessions, evaluateSession, listInstalledModes, loadSessions, registerSession, saveSessions, type Live, type SessionRow } from './runtime.ts'
import { io, orcaProgram } from './io.ts'
import { askOrca, type Asked } from './sessions.ts'
import { readMode, type Mode } from './modes.ts'
import { OFF, type Choice, type DeliveryCode } from './protocol.ts'

type Host = OrcaWorkerApi['host']
const ID = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/, AI = /^[a-z][a-z0-9-]{0,31}$/

/** The message for a session. A terminal gets it as one line, because a line break can act as Enter there. */
export function messageOf(mode: Mode, on: boolean, oneLine: boolean): string {
  const lines = on
    ? [`${mode.trigger} 모드를 켜 주세요.`, `안내서: ${mode.dir}/PLAYBOOK.md`, `설정: ${mode.dir}/config.json`, '새 작업을 시작하라는 승인은 아닙니다. 모드만 켜고 다음 지시를 기다려 주세요.']
    : [`${mode.trigger} 모드를 끕니다.`, '새 카드를 시작하지 마세요. 진행 중인 작업 기록은 그대로 두세요.', '새 작업을 시작하라는 승인은 아닙니다.']
  return lines.join(oneLine ? ' ' : '\n')
}

const choiceOf = (input: unknown): Choice | null => {
  const c = (input ?? {}) as Record<string, unknown>
  const good = typeof c.id === 'string' && ID.test(c.id) && typeof c.ai === 'string' && AI.test(c.ai) && typeof c.modeId === 'string' && (c.open === undefined || typeof c.open === 'boolean')
  return good ? (c as Choice) : null
}
/** The session the person saw, found again in a new list, or the reason it may not get a message. */
function same(asked: Asked, choice: Choice): Live | DeliveryCode {
  if (!asked.snapshot.complete) return 'list'
  const hits = asked.snapshot.sessions.filter((s) => s.orcaSessionId === choice.id), live = hits[0]
  if (hits.length !== 1 || !live) return 'gone'
  if (live.worker) return 'worker'
  return live.agentType === choice.ai ? live : 'changed'
}
/** Terminals take a message only while they rest: at a question of the AI, the text and Enter would count as the answer. */
const kindOf = (live: Live): 'chat' | 'terminal' | null => (live.address?.startsWith('orca_session_id:') ? 'chat' : live.address?.startsWith('term_') ? 'terminal' : null)

async function sendChat(live: Live, text: string): Promise<DeliveryCode | null> {
  const program = orcaProgram()
  if (!program) return 'send-failed'
  const run = await io.run(program, ['agent', 'send', 'orca_session_id:' + live.orcaSessionId, text, '--json'], 20000)
  if (run.failed === 'spawn') return 'send-failed'
  if (run.failed) return 'send-unknown'
  let ok: unknown
  try {
    ok = JSON.parse(run.stdout).ok
  } catch {
    return 'send-unknown'
  }
  return run.code === 0 && ok === true ? null : ok === false ? 'send-failed' : 'send-unknown'
}
async function sendTerminal(host: Host, live: Live, text: string): Promise<DeliveryCode | null> {
  try {
    const { accepted } = await host.call('terminal.sendText', { terminalId: live.address!, text, enter: true })
    return accepted ? null : 'send-failed'
  } catch (error) {
    // Orca gave up waiting: the text may have arrived
    return (error as { code?: unknown }).code === 'timeout' ? 'send-unknown' : 'send-failed'
  }
}
/** Is the terminal in the worktree Orca shows now? Only there Orca lets a plugin type. */
const isShown = async (host: Host, live: Live): Promise<boolean> => ((await host.call('workspace.readContext').catch(() => null))?.terminals ?? []).some((t) => t.id === live.address)
async function show(host: Host, live: Live): Promise<boolean> {
  if (!live.worktreeId) return false
  try {
    await host.call('workspace.open', { workspaceId: live.worktreeId })
  } catch {
    return false
  }
  for (let i = 0; i < 20; i++) {
    if (await isShown(host, live)) return true
    await io.sleep(100)
  }
  return false
}

const readable = (status: string): boolean => status === 'ok' || status === 'absent'
/** Writes down that the person turned the mode off. Another program can write at the same moment, so a conflict is tried again. */
function recordOff(id: string): boolean {
  const orcaHome = io.orcaHome()
  for (let i = 0; i < 5; i++) {
    const { status, revision, sessions } = loadSessions({ orcaHome }), at = io.now().toISOString()
    if (status !== 'ok') return false
    const next = sessions.map((r): SessionRow => (r.orcaSessionId === id ? { ...r, state: 'ended', endedReason: 'user-off', updatedAt: at > r.registeredAt ? at : r.registeredAt } : r))
    const saved = saveSessions({ orcaHome, revision, sessions: next })
    if (saved.ok) return true
    if (saved.code !== 'conflict') return false
  }
  return false
}

/** One choice: off (OFF) or the id of an installed mode. */
export async function deliver(host: Host, input: unknown): Promise<DeliveryCode> {
  const choice = choiceOf(input), orcaHome = io.orcaHome()
  if (!choice) return 'invalid'
  let asked = await askOrca(), live = same(asked, choice)
  if (typeof live === 'string') return live
  const { status, sessions: rows } = loadSessions({ orcaHome })
  if (!readable(status)) return 'registry' // a message that cannot be written down is not sent
  const on = choice.modeId !== OFF, installed = listInstalledModes(orcaHome)?.map((m) => m.modeId) ?? null
  const now = evaluateSession({ session: live, rows, snapshot: asked.snapshot, installed, now: io.now() })
  if (now.state === 'unverifiable') return 'list'
  const open = now.state === 'on' || now.state === 'pending'
  if (on ? open && now.modeId === choice.modeId : !open) return 'already'
  const mode = readMode(orcaHome, on ? choice.modeId : now.modeId!), kind = kindOf(live)
  if (!mode) return 'mode-missing'
  if (!kind) return 'gone'
  if (kind === 'terminal') {
    if (live.status !== 'done') return 'busy'
    if (!(await isShown(host, live))) {
      if (!choice.open) return 'needs-open'
      if (!(await show(host, live))) return 'not-opened'
      // opening takes a moment, and the session can have moved on meanwhile
      asked = await askOrca()
      live = same(asked, choice)
      if (typeof live === 'string') return live
      if (kindOf(live) !== 'terminal' || live.status !== 'done') return 'busy'
    }
  }
  const failed = kind === 'chat' ? await sendChat(live, messageOf(mode, on, false)) : await sendTerminal(host, live, messageOf(mode, on, true))
  if (failed) return failed
  if (!on) return recordOff(choice.id) ? 'sent-off' : 'not-recorded'
  return registerSession({ orcaHome, session: live, modeId: mode.modeId, source: 'plugin', state: 'requested', snapshot: asked.snapshot, now: io.now() }).ok ? 'sent' : 'not-recorded'
}

/** "기록하기" for a coordinator from the time before the registry. Sends nothing. The session shows as waiting until it registers itself. */
export async function record(input: unknown): Promise<DeliveryCode> {
  const choice = choiceOf(input), orcaHome = io.orcaHome()
  if (!choice) return 'invalid'
  const asked = await askOrca(), live = same(asked, choice)
  if (typeof live === 'string') return live
  const { status, sessions: rows } = loadSessions({ orcaHome })
  if (!readable(status)) return 'registry'
  if (choice.modeId !== 'gm3' || !readMode(orcaHome, 'gm3')) return 'mode-missing'
  if (rows.some((r) => r.orcaSessionId === choice.id) || !discoverParentCoordinatorSessions(asked.snapshot).some((s) => s.orcaSessionId === choice.id)) return 'changed'
  return registerSession({ orcaHome, session: live, modeId: 'gm3', source: 'plugin', state: 'requested', snapshot: asked.snapshot, now: io.now() }).ok ? 'recorded' : 'not-recorded'
}
