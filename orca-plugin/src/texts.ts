// The types of the texts in panel-state.mjs. The page loads that file as it is, so the sentences are there; here the compiler proves that every code the
// worker can answer has one, and the tests read them through this file.
import type { DeliveryCode, NumberKey, SessionView, SessionState, TargetFallback, VersionView } from './protocol.ts'
import * as shared from './panel-state.mjs'

export type Tone = 'neutral' | 'success' | 'warning' | 'danger'
export const DELIVERY: Record<DeliveryCode, { tone: Tone; text: string }> = shared.DELIVERY as { [K in keyof typeof shared.DELIVERY]: { tone: Tone; text: string } }
export const QUIET: Partial<Record<DeliveryCode, string>> = shared.QUIET
export const deliveryNote = shared.deliveryNote as (code: DeliveryCode, quiet: boolean) => { tone: Tone; text: string }
export const FIELD: Record<NumberKey, { label: string; help: string }> = shared.FIELD
export const STATE: Record<SessionState, string> = shared.STATE
export const FALLBACK: Record<TargetFallback, string> = shared.FALLBACK
export const OFF_REASON: Record<string, string> = shared.OFF_REASON
export const SAVE_PROBLEM: Record<string, string> = shared.SAVE_PROBLEM
export const VERSION_PROBLEM: Record<string, string> = shared.VERSION_PROBLEM
export const NEEDS_PAGE: readonly string[] = shared.NEEDS_PAGE
export const aiName = shared.aiName as (ai: string | null) => string
export const statusName = shared.statusName as (status: string | null) => string
export const kindName = shared.kindName as (kind: SessionView['kind']) => string
export const saveProblem = shared.saveProblem as (code: string) => string
export const versionLine = shared.versionLine as (v: VersionView) => string
export const versionProblem = shared.versionProblem as (code: string) => string
