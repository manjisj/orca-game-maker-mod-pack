// What the panel and the worker say to each other. The panel is plain JavaScript (panel-app.mjs), so what both sides run is in panel-state.mjs and only gets
// its types here. No Node modules here.
import { isNews as shared } from './panel-state.mjs'

export const PLUGIN_VERSION = '3.8.1'

export type SessionState = 'on' | 'pending' | 'off' | 'unverifiable'
/** One live session. coordinator is the number of GMMP workers that a session without a record has started; 0 for every other session. */
export type SessionView = {
  key: string
  id: string | null
  paneKey: string | null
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
/** key is a hash of the worktree number of Orca. That number holds a path and never leaves the worker; the panel names a worktree by this key. */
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
  | 'send-unknown' | 'not-recorded' | 'synced-on' | 'synced-off'
/** Writes the registry and sends no message. All four marks have to fit one live session. worktreeId is the key of its TreeView (the number of Orca fits as well). */
export type QuietSync = { id: string; ai: string; paneKey: string; worktreeId: string; modeId: string; action: 'activate' | 'deactivate' }
export type Delivery = { code: DeliveryCode; view: SessionsView | null }

/** The numbers a person may change, with the bounds of decision D5. */
export const LIMITS = { levels: [0, 100], maxConcurrent: [1, 20], activeLevel: [1, 3], skillSplitAt: [4, 12], escalateAt: [1, 4], stopAt: [1, 4], gapSeconds: [5, 60] } as const
export type NumberKey = keyof typeof LIMITS
/** Texts as typed. null sets the entry back to its default; an entry that is left out stays as it is. In maxConcurrent an empty text or null means no cap. */
export type NumberChanges = { levels?: string[] | null; maxConcurrent?: (string | null)[] | null; activeLevel?: string | null; skillSplitAt?: string | null; escalateAt?: string | null; stopAt?: string | null; gapSeconds?: string | null }
export type SettingsView = {
  modeId: string
  name: string
  guarded: boolean
  status: FileStatus
  message: string | null
  revision: number
  /** The version the mode was installed with, and whether that version knows own card caps (3.8.1 and later). */
  packVersion: string | null
  supportsMaxConcurrent: boolean
  values: { levels: number[]; maxConcurrent: [number | null, number | null, number | null]; activeLevel: number; skillSplitAt: number; escalateAt: number; stopAt: number; gapSeconds: number }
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

/** One installed mode. target is the newest version known on this computer or from the last check; outdated: the mode is older than that. */
export type ModeView = { modeId: string; name: string; packVersion: string | null; target: string | null; outdated: boolean }
export type ModesView = { modes: ModeView[] | null }

/** Where the wizard opens. workspaceId is the key of a TreeView, never the number of Orca. A row without a session stands for the workspace alone. */
export type TargetRow = {
  workspaceId: string; workspace: string; project: string | null; focused: boolean
  sessionKey: string | null; orcaSessionId: string | null; paneKey: string | null; ai: string | null; kind: SessionView['kind']; name: string | null; status: string | null
}
export type TargetChoice = { sessionKey: string | null; orcaSessionId: string | null; paneKey: string | null; workspaceId: string }
export type TargetFallback = 'session-closed-workspace-open' | 'session-unverified' | 'workspace-unverified' | 'fallback-focused'
/** saved: the choice of the person as it is stored. now: where the wizard would open at this moment. A fallback never changes saved. */
export type TargetsView = { complete: boolean; rows: TargetRow[]; saved: TargetChoice | null; now: { sessionKey: string | null; workspaceId: string } | null; fallback: TargetFallback | null }
export type TargetsAnswer = { code: string | null; targets: TargetsView }
export type WizardOpen = { modeId: string | null; workspaceId?: string | null; sessionKey?: string | null }

export type Finding = { code: string; level: string; message: string }
/** One page of the plan as the tool wrote it. The pages of a part, one after the other, are its exact text. A long summary only groups the changes; the
 *  details then name every single one. */
export type PlanPage = { n: number; part: 'summary' | 'details'; text: string }
/** What the person approves. All pages have to be fetched before the approval counts. The hashes are the ones of the whole texts. */
export type DirectPreview = {
  ok: true; token: string; modeId: string; name: string; fromVersion: string; toVersion: string; planHash: string; summarySha256: string; detailSha256: string | null; pages: number; page: PlanPage
  changes: { files: number; backups: number; linksAdded: number; linksRemoved: number }; findings: Finding[]; moreFindings: number; backupRoot: string; expiresAt: number
}
/** wizard: the install wizard is the way on. recovery: the command that repairs an installation that was cut off. */
export type DirectStop = { ok: false; code: string; wizard: boolean; findings: Finding[]; recovery: string | null }
/** backupDir is the folder of this mode inside the backup of the installation. */
export type DirectDone = { ok: true; modeId: string; toVersion: string; txId: string; backupDir: string; rollbackCommand: string; pluginUpdateAvailable: boolean }

declare module 'orca' {
  interface PluginRequests {
    'sessions.read': { input: { event?: boolean }; output: SessionsView }
    'sessions.choose': { input: Choice; output: Delivery }
    'sessions.record': { input: Choice; output: Delivery }
    'sessions.quietSync': { input: QuietSync; output: Delivery }
    'sessions.reset': { output: Delivery }
    'settings.read': { input: { modeId: string }; output: SettingsAnswer }
    'settings.save': { input: { modeId: string; revision: number; changes: NumberChanges }; output: SettingsAnswer }
    'settings.provider': { input: { modeId: string; revision: number; provider: string; on: boolean }; output: SettingsAnswer }
    'settings.reset': { input: { modeId: string }; output: SettingsAnswer }
    'version.read': { output: VersionView }
    'version.check': { output: VersionAnswer }
    'version.prepare': { output: VersionAnswer }
    'version.folder': { input: { path: string }; output: VersionAnswer }
    'modes.list': { output: ModesView }
    'wizard.targets': { output: TargetsView }
    'wizard.selectTarget': { input: TargetChoice; output: TargetsAnswer }
    'wizard.open': { input: WizardOpen; output: { code: string | null } }
    'update.directPreview': { input: { modeId: string; folder?: string }; output: DirectPreview | DirectStop }
    'update.directPage': { input: { token: string; page: number }; output: { ok: true; page: PlanPage } | DirectStop }
    'update.directApply': { input: { token: string; shown: { summarySha256: string; detailSha256: string | null } }; output: DirectDone | DirectStop }
    'update.directCancel': { input: { token: string }; output: { ok: boolean; code: string | null } }
  }
  interface PluginPanelEvents {
    'sessions.changed': SessionsView
  }
}

/** Orca repeats "working" many times a second for the same pane. Only the first one can mean something new; every other state always counts. */
export const isNews = shared as (seen: Map<string, string>, event: { paneKey: string; state: string }) => boolean
