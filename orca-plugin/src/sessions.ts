// Reads the live sessions from Orca, compares them with the registry and cuts the result down to what the panel shows.
// "orca worktree ps" also prints prompts, replies, tool inputs, paths and terminal numbers. None of them leaves this file.
import { discoverParentCoordinatorSessions, listInstalledModes, loadSessions, readSnapshot, reconcileSessions, resolveRuntime } from './runtime.ts'
import { sha256 } from './canonical-json.mjs'
import { io, orcaProgram } from './io.ts'
import { readMode } from './modes.ts'
import type { Alert, SessionsView, SessionView, WorkerView } from './protocol.ts'

type Row = Record<string, unknown>
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v)
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : [])
const keyOf = (...parts: unknown[]): string => sha256(JSON.stringify(parts)).slice(0, 16)

/** One line without control characters or characters that turn the writing direction. */
const line = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim() : '')
const short = (text: string): string => ([...text].length > 60 ? [...text].slice(0, 59).join('') + '\u2026' : text)
const PRIVATE = /[^\s@]+@[^\s@]+\.[^\s@]+|[A-Za-z]:[\\/]|\\\\|(?:^|\s)\/[^\s/]+\//
/** The name of a session, or null. Without a name of its own Orca fills these fields with the start of the first message, cut at 80 characters, and the
 *  list no longer says so once another message was sent. So only a short text that is not cut counts as a name, and only when it repeats neither the
 *  last prompt nor reply and holds no mail address or path. The panel then shows the kind of the session and the end of its number instead. */
export function safeName(agent: Row): string | null {
  const texts = [agent.prompt, agent.lastAssistantMessage, agent.toolInput].map(line)
  const isName = (title: string): boolean => title !== '' && [...title].length <= 40 && !/(?:\u2026|\.\.\.)$/.test(title) && !PRIVATE.test(title)
  return [line(agent.displayName), line(agent.conversationName)].find((title) => isName(title) && !texts.some((text) => text.startsWith(title) || (title.length >= 20 && text.includes(title)))) ?? null
}

/** One question to Orca. complete is true only for a whole list. */
export async function askOrca() {
  const takenAt = io.now(), program = orcaProgram()
  let answer: unknown = null
  if (program) {
    const run = await io.run(program, ['worktree', 'ps', '--json'], 15000)
    if (run.failed === null && run.code === 0) {
      try {
        answer = JSON.parse(run.stdout)
      } catch {
        // the same as no answer
      }
    }
  }
  return { answer, snapshot: readSnapshot(answer, { takenAt }) }
}
export type Asked = Awaited<ReturnType<typeof askOrca>>

/** Is there a session whose mode is on or waits for its answer? Reads one small file; Orca is not asked. */
export const hasOpenRows = (): boolean => loadSessions({ orcaHome: io.orcaHome() }).sessions.some((r) => r.state !== 'ended')

/** Open cards for each AI: different card names among the live GMMP workers ("gmmp <card> <intent>"). */
function openCards(agents: Row[]): Record<string, number> {
  const seen = new Map<string, Set<string>>()
  for (const { taskTitle, agentType } of agents) {
    const card = typeof taskTitle === 'string' ? /^gmmp (\S+) \S+$/.exec(taskTitle)?.[1] : undefined
    if (card && typeof agentType === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(agentType)) seen.set(agentType, (seen.get(agentType) ?? new Set()).add(card))
  }
  return Object.fromEntries([...seen].map(([ai, cards]) => [ai, cards.size]))
}
/** The number of open cards, or null when Orca gave no whole list. */
export function cardsOf({ answer, snapshot }: Asked): number | null {
  if (!snapshot.complete || !isRow(answer) || !isRow(answer.result)) return null
  const cards = rows(answer.result.worktrees).flatMap((t) => rows(t.agents)).map((a) => (typeof a.taskTitle === 'string' ? /^gmmp (\S+) \S+$/.exec(a.taskTitle)?.[1] : undefined))
  return new Set(cards.filter(Boolean)).size
}
function alertsOf(orcaHome: string, modes: { modeId: string }[]): Alert[] {
  return modes.flatMap(({ modeId }): Alert[] => {
    const now = resolveRuntime({ orcaHome, modeId }), providers = readMode(orcaHome, modeId)?.providers ?? []
    if (now.status === 'corrupt' || now.status === 'newer-schema') return [{ modeId, kind: now.status }]
    return providers.length && providers.every((p) => now.providersOff.includes(p.id)) ? [{ modeId, kind: 'all-off' }] : []
  })
}
const RANK = { on: 0, pending: 1, unverifiable: 2, off: 5 }
const rank = (s: SessionView): number => (s.state !== 'off' ? RANK[s.state] : s.reason === 'provider-changed' || s.reason === 'session-changed' ? 3 : s.coordinator ? 4 : RANK.off)

/** The seven rules of mode-runtime.mjs for every live session. What ends a mode is written down at once, so it stays off. unsaved: another program held the
 *  registry and the end is not written down yet; the caller tries the same list again. */
export function viewOf({ answer, snapshot }: Asked): { view: SessionsView; unsaved: boolean } {
  const orcaHome = io.orcaHome(), modes = listInstalledModes(orcaHome)
  const found = reconcileSessions({ orcaHome, snapshot, installed: modes?.map((m) => m.modeId) ?? null, now: io.now(), timeoutMs: 500 }), unsaved = found.code !== null && found.code !== 'write-refused'
  const base = { registry: found.status, modes: modes?.map((m) => ({ modeId: m.modeId, name: short(line(m.displayName)) || m.modeId })) ?? null, alerts: alertsOf(orcaHome, modes ?? []) }
  if (!snapshot.complete || !isRow(answer) || !isRow(answer.result)) return { view: { ...base, complete: false, projects: [], cards: {} }, unsaved }

  // only gm3 names its workers this way, so without gm3 the hint means nothing
  const bosses = new Map(modes?.some((m) => m.modeId === 'gm3') ? discoverParentCoordinatorSessions(snapshot).map((s) => [s.paneKey, s.workers] as const) : [])
  const trees = rows(answer.result.worktrees), agents = trees.map((t) => rows(t.agents))
  let next = 0 // reconcileSessions keeps the order of the list
  const projects = new Map<string, SessionsView['projects'][number]>()
  trees.forEach((tree, at) => {
    const sessions: SessionView[] = [], workers: WorkerView[] = []
    for (const agent of agents[at] ?? []) {
      const s = found.sessions[next++]!, key = keyOf(s.orcaSessionId ?? s.paneKey ?? next)
      if (s.worker) {
        workers.push({ key, ai: s.agentType, status: s.status })
        continue
      }
      const unrecorded = s.rule === 2 && s.reason === null
      sessions.push({
        key, id: s.orcaSessionId, ai: s.agentType, status: s.status, name: safeName(agent), state: s.state, reason: s.reason, modeId: s.modeId,
        kind: s.address?.startsWith('term_') ? 'terminal' : s.address ? 'chat' : 'unknown', coordinator: (unrecorded && bosses.get(s.paneKey)) || 0
      })
    }
    if (!sessions.length && !workers.length) return
    const id = keyOf('project', tree.repoId), project = projects.get(id) ?? { key: id, name: short(line(tree.repo)) || '이름 없는 프로젝트', trees: [] }
    const branch = line(tree.branch).replace(/^refs\/heads\//, '')
    project.trees.push({ key: keyOf('tree', tree.worktreeId), name: short(line(tree.displayName) || branch) || '이름 없는 워크트리', sessions: sessions.sort((a, b) => rank(a) - rank(b)), workers })
    projects.set(id, project)
  })
  const on = (list: SessionView[]): number => list.filter((s) => s.state === 'on').length
  const sorted = <T extends { name: string }>(list: T[], count: (item: T) => number): T[] => list.sort((a, b) => Number(count(b) > 0) - Number(count(a) > 0) || a.name.localeCompare(b.name, 'ko'))
  for (const project of projects.values()) sorted(project.trees, (t) => on(t.sessions))
  return { view: { ...base, complete: true, projects: sorted([...projects.values()], (p) => on(p.trees.flatMap((t) => t.sessions))), cards: openCards(agents.flat()) }, unsaved }
}
