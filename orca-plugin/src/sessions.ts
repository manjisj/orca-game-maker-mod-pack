// Reads the live sessions from Orca, compares them with the registry and cuts the result down to what the panel shows.
// "orca worktree ps" also prints prompts, replies, tool inputs, paths and terminal numbers. None of them leaves this file.
import { discoverParentCoordinatorSessions, listInstalledModes, loadSessions, readSnapshot, reconcileSessions, resolveRuntime, type Live } from './runtime.ts'
import { sha256 } from './canonical-json.mjs'
import { io, orcaProgram } from './io.ts'
import { readMode } from './modes.ts'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Alert, SessionsView, SessionView, TargetChoice, TargetRow, TargetsAnswer, TargetsView, WorkerView } from './protocol.ts'

type Row = Record<string, unknown>
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v)
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : [])
export const keyOf = (...parts: unknown[]): string => sha256(JSON.stringify(parts)).slice(0, 16)

/** One line without control characters or characters that turn the writing direction. */
export const line = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim() : '')
export const short = (text: string): string => ([...text].length > 60 ? [...text].slice(0, 59).join('') + '\u2026' : text)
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
/** The name of a worktree outside the worker: a hash, because the number of Orca holds a path. */
export const treeKey = (worktreeId: unknown): string => keyOf('tree', worktreeId)
export const kindOf = (address: string | null): SessionView['kind'] => (address?.startsWith('term_') ? 'terminal' : address ? 'chat' : 'unknown')
/** Every live session that is no worker, with the row of the list it came from. readSnapshot keeps the order of the list. */
export function liveSessions({ answer, snapshot }: Asked): { live: Live; agent: Row }[] {
  if (!snapshot.complete || !isRow(answer) || !isRow(answer.result)) return []
  return rows(answer.result.worktrees).flatMap((t) => rows(t.agents)).flatMap((agent, i) => (snapshot.sessions[i]?.worker === false ? [{ live: snapshot.sessions[i], agent }] : []))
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
        key, id: s.orcaSessionId, paneKey: s.paneKey, ai: s.agentType, status: s.status, name: safeName(agent), state: s.state, reason: s.reason, modeId: s.modeId,
        kind: kindOf(s.address), coordinator: (unrecorded && bosses.get(s.paneKey)) || 0
      })
    }
    if (!sessions.length && !workers.length) return
    const id = keyOf('project', tree.repoId), project = projects.get(id) ?? { key: id, name: short(line(tree.repo)) || '이름 없는 프로젝트', trees: [] }
    const branch = line(tree.branch).replace(/^refs\/heads\//, '')
    project.trees.push({ key: treeKey(tree.worktreeId), name: short(line(tree.displayName) || branch) || '이름 없는 워크트리', sessions: sessions.sort((a, b) => rank(a) - rank(b)), workers })
    projects.set(id, project)
  })
  const on = (list: SessionView[]): number => list.filter((s) => s.state === 'on').length
  const sorted = <T extends { name: string }>(list: T[], count: (item: T) => number): T[] => list.sort((a, b) => Number(count(b) > 0) - Number(count(a) > 0) || a.name.localeCompare(b.name, 'ko'))
  for (const project of projects.values()) sorted(project.trees, (t) => on(t.sessions))
  return { view: { ...base, complete: true, projects: sorted([...projects.values()], (p) => on(p.trees.flatMap((t) => t.sessions))), cards: openCards(agents.flat()) }, unsaved }
}

// ---------------- where the install wizard opens ----------------
export const TARGET = 'wizard.targetSelection'
type Host = OrcaWorkerApi['host']
export type Store = OrcaWorkerApi['storage']
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' && v.length <= 300 ? v : null)
const choiceFrom = (v: unknown): TargetChoice | null => (isRow(v) && text(v.workspaceId) ? { sessionKey: text(v.sessionKey), orcaSessionId: text(v.orcaSessionId), paneKey: text(v.paneKey), workspaceId: text(v.workspaceId)! } : null)
type Listed = { workspaces: { id: string; name: string; branch: string | null; project?: string | null; hostId: string | null }[]; truncated: boolean } | null
const localOf = (list: Listed) => (list?.workspaces ?? []).filter((w) => w.hostId === null || w.hostId === undefined || w.hostId === 'local')
/** The number of the workspace the person has chosen, when it is open on this computer now. */
export async function chosenWorkspace(host: Host, store: Store): Promise<string | null> {
  const saved = choiceFrom(await store.get(TARGET).catch(() => null)), list = saved ? await host.call('workspace.list').catch(() => null) : null
  return localOf(list).find((w) => treeKey(w.id) === saved?.workspaceId)?.id ?? null
}
/** The open workspaces of this computer with their live sessions, and where the wizard would open now. What the person has chosen is kept until the person
 *  chooses something else: when it is closed, fallback says so and the stored choice stays. A list that is cut never proves that something is closed. idOf turns a key back into the number of Orca. */
export async function wizardTargets(host: Host, store: Store): Promise<{ view: TargetsView; idOf: (key: string) => string | null }> {
  const [asked, list, shown, kept] = await Promise.all([askOrca(), host.call('workspace.list').catch(() => null), host.call('workspace.readContext').catch(() => null), store.get(TARGET).catch(() => null)])
  const whole = list !== null && !list.truncated, places = localOf(list)
    .map((w) => ({ id: w.id, key: treeKey(w.id), name: short(line(w.name)) || short(line(w.branch)) || '이름 없는 워크트리', project: short(line(w.project)) || null, focused: w.id === shown?.workspaceId }))
    .sort((a, b) => Number(b.focused) - Number(a.focused) || (a.project ?? '').localeCompare(b.project ?? '', 'ko') || a.name.localeCompare(b.name, 'ko'))
  const live = liveSessions(asked), complete = asked.snapshot.complete, saved = choiceFrom(kept)
  const rows = places.flatMap((p): TargetRow[] => {
    const base = { workspaceId: p.key, workspace: p.name, project: p.project, focused: p.focused }
    return [{ ...base, sessionKey: null, orcaSessionId: null, paneKey: null, ai: null, kind: 'unknown', name: null, status: null }, ...live.filter((s) => s.live.worktreeId === p.id && (s.live.orcaSessionId ?? s.live.paneKey)).map(({ live: s, agent }): TargetRow =>
      ({ ...base, sessionKey: keyOf(s.orcaSessionId ?? s.paneKey), orcaSessionId: s.orcaSessionId, paneKey: s.paneKey, ai: s.agentType, kind: kindOf(s.address), name: safeName(agent), status: s.status }))]
  })
  const open = saved && places.some((p) => p.key === saved.workspaceId), other = places[0] ? { sessionKey: null, workspaceId: places[0].key } : null
  const there = Boolean(open && saved.sessionKey && rows.some((r) => sameTarget(r, saved)))
  const view: TargetsView = { complete, rows, saved, now: open ? { sessionKey: there ? saved.sessionKey : null, workspaceId: saved.workspaceId } : other,
    fallback: !saved || (open && (!saved.sessionKey || there)) ? null : !open ? (whole ? 'fallback-focused' : 'workspace-unverified') : complete ? 'session-closed-workspace-open' : 'session-unverified' }
  return { view, idOf: (key) => places.find((p) => p.key === key || p.id === key)?.id ?? null }
}
const sameTarget = (a: TargetChoice, b: TargetChoice): boolean => a.workspaceId === b.workspaceId && a.sessionKey === b.sessionKey && a.orcaSessionId === b.orcaSessionId && a.paneKey === b.paneKey
/** Stores the choice, only when it is one of the rows that can be chosen now. */
export async function selectTarget(host: Host, store: Store, input: unknown): Promise<TargetsAnswer> {
  const { view, idOf } = await wizardTargets(host, store), given = choiceFrom(input), id = given && idOf(given.workspaceId), choice = given && id ? { ...given, workspaceId: treeKey(id) } : null
  if (!choice || !view.rows.some((r) => sameTarget(r, choice))) return { code: 'target-gone', targets: view }
  try {
    await store.set(TARGET, choice)
  } catch {
    return { code: 'target-not-saved', targets: view }
  }
  return { code: null, targets: (await wizardTargets(host, store)).view }
}
