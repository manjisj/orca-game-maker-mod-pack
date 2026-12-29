// What the panel and the worker say to each other, and the few rules both sides share. No Node modules here: the panel loads this file as well.
export const PLUGIN_VERSION = '3.8.0'

export type SessionState = 'on' | 'pending' | 'off' | 'unverifiable'
/** One live session. coordinator is the number of GMMP workers that a session without a record has started; 0 for every other session. */
export type SessionView = {
  key: string
  id: string | null
  ai: string | null
  kind: 'chat' | 'terminal' | 'unknown'
  status: string | null
  name: string | null
  state: SessionState
  reason: string | null
  modeId: string | null
  coordinator: number
}
export type WorkerView = { key: string; ai: string | null; status: string | null }
export type TreeView = { key: string; name: string; sessions: SessionView[]; workers: WorkerView[] }
export type ProjectView = { key: string; name: string; trees: TreeView[] }
export type FileStatus = 'ok' | 'absent' | 'corrupt' | 'newer-schema'
export type Alert = { modeId: string; kind: 'all-off' | 'corrupt' | 'newer-schema' }
/** complete: false means Orca gave no whole list; projects is then empty and nothing is shown as on. cards: open GMMP cards for each AI. */
export type SessionsView = {
  complete: boolean
  registry: FileStatus
  modes: { modeId: string; name: string }[] | null
  projects: ProjectView[]
  alerts: Alert[]
  cards: Record<string, number>
}

export const OFF = 'none'
/** id and ai are the ones the panel shows; the worker compares them with a new list before it sends anything. open: "열고 보내기" was pressed. */
export type Choice = { id: string; ai: string; modeId: string; open?: boolean }
export type DeliveryCode =
  | 'sent' | 'sent-off' | 'recorded' | 'already' | 'needs-open'
  | 'busy' | 'gone' | 'changed' | 'worker' | 'mode-missing' | 'list' | 'registry' | 'not-opened' | 'in-progress' | 'send-failed' | 'invalid'
  | 'send-unknown' | 'not-recorded'
export type Delivery = { code: DeliveryCode; view: SessionsView | null }

/** The numbers a person may change, with the bounds of decision D5. */
export const LIMITS = { levels: [0, 100], activeLevel: [1, 3], skillSplitAt: [4, 12], escalateAt: [1, 4], stopAt: [1, 4], gapSeconds: [5, 60] } as const
export type NumberKey = keyof typeof LIMITS
/** Texts as typed. null sets the entry back to its default; an entry that is left out stays as it is. */
export type NumberChanges = { levels?: string[] | null; activeLevel?: string | null; skillSplitAt?: string | null; escalateAt?: string | null; stopAt?: string | null; gapSeconds?: string | null }
export type SettingsView = {
  modeId: string
  name: string
  guarded: boolean
  status: FileStatus
  message: string | null
  revision: number
  values: { levels: number[]; activeLevel: number; skillSplitAt: number; escalateAt: number; stopAt: number; gapSeconds: number }
  changed: NumberKey[]
  providers: { id: string; ai: string; on: boolean }[]
}
export type SettingsAnswer = { code: string | null; field: NumberKey | null; settings: SettingsView | null }

/** The state words of tools/lib/update-check.mjs, and 'none' before the first check. */
export type VersionState = 'none' | 'current' | 'ahead' | 'available' | 'major' | 'unknown' | 'failed'
/** pack: where the current pack is known from; folder: the name of the typed folder; page: the release page. */
export type VersionView = {
  current: string
  state: VersionState
  latest: string | null
  checkedAt: number | null
  canCheck: boolean
  canPrepare: boolean
  pack: 'gm3' | 'folder' | 'none'
  folder: string | null
  page: string
}
export type VersionAnswer = { code: string | null; version: VersionView }

declare module 'orca' {
  interface PluginRequests {
    'sessions.read': { input: { event?: boolean }; output: SessionsView }
    'sessions.choose': { input: Choice; output: Delivery }
    'sessions.record': { input: Choice; output: Delivery }
    'sessions.reset': { output: Delivery }
    'settings.read': { input: { modeId: string }; output: SettingsAnswer }
    'settings.save': { input: { modeId: string; revision: number; changes: NumberChanges }; output: SettingsAnswer }
    'settings.provider': { input: { modeId: string; revision: number; provider: string; on: boolean }; output: SettingsAnswer }
    'settings.reset': { input: { modeId: string }; output: SettingsAnswer }
    'version.read': { output: VersionView }
    'version.check': { output: VersionAnswer }
    'version.prepare': { output: VersionAnswer }
    'version.folder': { input: { path: string }; output: VersionAnswer }
  }
  interface PluginPanelEvents {
    'sessions.changed': SessionsView
  }
}

/** Orca repeats "working" many times a second for the same pane. Only the first one can mean something new; every other state always counts. */
export function isNews(seen: Map<string, string>, event: { paneKey: string; state: string }): boolean {
  const same = event.state === 'working' && seen.get(event.paneKey) === 'working'
  if (seen.size > 500) seen.clear()
  seen.set(event.paneKey, event.state)
  return !same
}
