// The types of mode-runtime.mjs, which this plugin takes unchanged from the pack (a test compares the bytes). Every other file gets it from here.
import * as shared from './mode-runtime.mjs'
import type { FileStatus, SessionState } from './protocol.ts'

export type Reason = 'user-off' | 'provider-changed' | 'session-changed' | 'mode-missing'
export type SessionRow = {
  orcaSessionId: string; paneKey: string; agentType: string; worktreeId: string; modeId: string; registeredAt: string; updatedAt: string
  state: 'requested' | 'active' | 'ended'; source: 'plugin' | 'skill' | 'dispatch'; endedReason: Reason | null
}
export type Live = {
  orcaSessionId: string | null; paneKey: string | null; agentType: string | null; worktreeId: string | null; address: string | null; status: string | null; parentPaneKey: string | null; worker: boolean
}
export type Snapshot = { complete: boolean; reason: string | null; takenAt: string; sessions: Live[] }
export type Verdict = { rule: number; state: SessionState; reason: string | null; modeId: string | null }
export type Overrides = {
  parallel?: { levels?: Record<string, number>; maxConcurrent?: Record<'1' | '2' | '3', number | null>; activeLevel?: number; activeLevelAt?: string }
  skillSplitAt?: number
  fix?: { escalateAt?: number; stopAt?: number }
  fence?: { gapSeconds?: number }
}
export type Providers = Record<string, { enabled: boolean; changedAt: string }>
type Saved = { ok: true } | { ok: false; code: string }
type Home = { orcaHome: string }

type Runtime = {
  HOLD_TEXT: Record<'corrupt' | 'newer-schema', string>
  readSnapshot(answer: unknown, more: { takenAt: Date }): Snapshot
  listInstalledModes(orcaHome: string): { modeId: string; displayName: string; packVersion: string | null }[] | null
  discoverParentCoordinatorSessions(snapshot: Snapshot): (Live & { workers: number })[]
  loadSessions(at: Home): { status: FileStatus; reason: string | null; revision: number; sessions: SessionRow[] }
  saveSessions(at: Home & { revision: number; sessions: SessionRow[] }): Saved
  resetCorruptSessions(at: Home & { now: Date }): Saved
  evaluateSession(at: { session: Live; rows: SessionRow[]; snapshot: Snapshot; installed: string[] | null; now: Date }): Verdict
  reconcileSessions(at: Home & { snapshot: Snapshot; installed: string[] | null; now: Date; timeoutMs: number }): { status: FileStatus; code: string | null; sessions: (Live & Verdict)[] }
  registerSession(at: Home & { session: Live; modeId: string; source: SessionRow['source']; state: SessionRow['state']; snapshot: Snapshot; now: Date }): Saved
  loadRuntime(at: Home & { modeId: string }): { status: FileStatus; revision: number; doc: { overrides?: Overrides; providers?: Providers } | null }
  resolveRuntime(at: Home & { modeId: string }): {
    status: FileStatus; message: string | null; revision: number; overridden: string[]; providersOff: string[]
    /** activeMaxConcurrent: the cap of the level in force, null for no cap, and missing while the level itself is unknown. */
    values: { parallel: { levels: Record<1 | 2 | 3, number>; maxConcurrent: Record<1 | 2 | 3, number | null>; activeLevel: number; activeMaxConcurrent?: number | null }; skillSplitAt: number; fix: { escalateAt: number; stopAt: number }; fence: { gapSeconds: number } }
  }
  saveRuntime(at: Home & { modeId: string; revision: number; overrides: Overrides; providers: Providers; now: Date }): Saved
  resetCorruptRuntime(at: Home & { modeId: string; now: Date }): Saved
}
export const {
  HOLD_TEXT, readSnapshot, listInstalledModes, discoverParentCoordinatorSessions, loadSessions, saveSessions, resetCorruptSessions, evaluateSession, reconcileSessions, registerSession,
  loadRuntime, resolveRuntime, saveRuntime, resetCorruptRuntime
} = shared as unknown as Runtime
