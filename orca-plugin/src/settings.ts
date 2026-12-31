// The settings tab: numbers and provider switches of one mode. Every change is saved against the revision the person has seen, and as a whole or not at all.
import { loadRuntime, resetCorruptRuntime, resolveRuntime, saveRuntime, type Overrides, type Providers } from './runtime.ts'
import { io } from './io.ts'
import { isOlder, readMode, type Mode } from './modes.ts'
import { LIMITS, type NumberKey, type SettingsAnswer, type SettingsView } from './protocol.ts'

const isRow = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const PLACE: Record<string, NumberKey> = { 'parallel.levels': 'levels', 'parallel.maxConcurrent': 'maxConcurrent', 'parallel.activeLevel': 'activeLevel', skillSplitAt: 'skillSplitAt', 'fix.escalateAt': 'escalateAt', 'fix.stopAt': 'stopAt', 'fence.gapSeconds': 'gapSeconds' }

/** The first version that reads own card caps. An older mode would call the file newer than itself and hold every new assignment. */
const FIRST_CAPS = '3.8.1', DEFAULT_CAPS = [2, 3, null] as const
const knowsCaps = (mode: Mode): boolean => mode.packVersion !== null && !isOlder(mode.packVersion, FIRST_CAPS)

function viewOf(mode: Mode): SettingsView {
  const now = resolveRuntime({ orcaHome: io.orcaHome(), modeId: mode.modeId }), v = now.values
  return {
    modeId: mode.modeId, name: mode.name, guarded: mode.modeId === 'gm3', status: now.status, message: now.message, revision: now.revision,
    packVersion: mode.packVersion, supportsMaxConcurrent: knowsCaps(mode),
    values: { levels: [v.parallel.levels[1], v.parallel.levels[2], v.parallel.levels[3]], maxConcurrent: [v.parallel.maxConcurrent[1], v.parallel.maxConcurrent[2], v.parallel.maxConcurrent[3]], activeLevel: v.parallel.activeLevel, skillSplitAt: v.skillSplitAt, escalateAt: v.fix.escalateAt, stopAt: v.fix.stopAt, gapSeconds: v.fence.gapSeconds },
    changed: now.overridden.flatMap((place) => PLACE[place] ?? []),
    providers: mode.providers.map((p) => ({ ...p, on: !now.providersOff.includes(p.id) }))
  }
}
const modeOf = (input: unknown): Mode | null => (isRow(input) && typeof input.modeId === 'string' ? readMode(io.orcaHome(), input.modeId) : null)
const answer = (mode: Mode | null, code: string | null = mode ? null : 'mode-missing', field: NumberKey | null = null): SettingsAnswer => ({ code, field, settings: mode && viewOf(mode) })

export const readSettings = (input: unknown): SettingsAnswer => answer(modeOf(input))

/** A typed text as a whole number inside the bounds of the field, or null. */
function numberOf(key: NumberKey, text: unknown): number | null {
  const n = typeof text === 'string' && /^\d{1,3}$/.test(text.trim()) ? Number(text) : NaN, [low, high] = LIMITS[key]
  return n >= low && n <= high ? n : null
}
/** Runs change on a copy of what is saved now and saves the result, when the file still has the revision the person has seen. */
function save(mode: Mode, input: Record<string, unknown>, change: (overrides: Overrides, providers: Providers) => void): SettingsAnswer {
  const orcaHome = io.orcaHome(), { modeId } = mode, cur = loadRuntime({ orcaHome, modeId }), now = io.now()
  if (cur.revision !== input.revision) return answer(mode, 'conflict')
  const { overrides = {}, providers = {} } = structuredClone(cur.doc ?? {})
  change(overrides, providers)
  for (const part of ['parallel', 'fix', 'fence'] as const) if (overrides[part] && !Object.keys(overrides[part]).length) delete overrides[part]
  const saved = saveRuntime({ orcaHome, modeId, revision: cur.revision, overrides, providers, now })
  return answer(mode, saved.ok ? null : saved.code)
}

export function saveNumbers(input: unknown): SettingsAnswer {
  const mode = modeOf(input)
  if (!mode || !isRow(input)) return answer(null)
  if (!isRow(input.changes) || !Object.keys(input.changes).every((k) => Object.hasOwn(LIMITS, k))) return answer(mode, 'invalid')
  const next = new Map<NumberKey, number[] | null>()
  let caps: (number | null)[] | null | undefined // undefined: left as they are, null: the defaults
  for (const [name, typed] of Object.entries(input.changes)) {
    const key = name as NumberKey, texts = key === 'levels' ? typed : [typed]
    if (key === 'maxConcurrent') {
      caps = typed === null ? null : Array.isArray(typed) && typed.length === 3 ? typed.map((text) => (text === null || (typeof text === 'string' && text.trim() === '') ? null : (numberOf(key, text) ?? NaN))) : [NaN]
      if (caps?.some((n) => Number.isNaN(n))) return answer(mode, 'range', key)
      // the defaults are never written out, so the file stays one that every 3.8 version reads
      if (caps?.every((n, i) => n === DEFAULT_CAPS[i])) caps = null
      if (caps && !knowsCaps(mode)) return answer(mode, 'mode-version-too-old', key)
      continue
    }
    if (typed === null) {
      next.set(key, null)
      continue
    }
    const list = Array.isArray(texts) ? texts.map((text) => numberOf(key, text)) : []
    if (list.length !== (key === 'levels' ? 3 : 1) || list.includes(null)) return answer(mode, 'range', key)
    const [a, b, c] = list as number[]
    if (key === 'levels' && !(a! > b! && b! > c!)) return answer(mode, 'order', key)
    next.set(key, list as number[])
  }
  const at = io.now().toISOString()
  return save(mode, input, (o) => {
    const put = <K extends string>(part: Partial<Record<K, unknown>>, field: K, value: unknown): void => {
      if (value === undefined) delete part[field]
      else part[field] = value
    }
    if (caps !== undefined) put((o.parallel ??= {}), 'maxConcurrent', caps ? { 1: caps[0], 2: caps[1], 3: caps[2] } : undefined)
    for (const [key, list] of next) {
      const n = list?.[0]
      if (key === 'levels') put((o.parallel ??= {}), 'levels', list ? { 1: list[0], 2: list[1], 3: list[2] } : undefined)
      if (key === 'activeLevel') {
        put((o.parallel ??= {}), 'activeLevel', n)
        put(o.parallel, 'activeLevelAt', n === undefined ? undefined : at)
      }
      if (key === 'skillSplitAt') put(o, key, n)
      if (key === 'escalateAt' || key === 'stopAt') put((o.fix ??= {}), key, n)
      if (key === 'gapSeconds') put((o.fence ??= {}), key, n)
    }
  })
}

/** Turns one installed provider off for new assignments, or on again. Running work is not touched. */
export function switchProvider(input: unknown): SettingsAnswer {
  const mode = modeOf(input)
  if (!mode || !isRow(input)) return answer(null)
  const { provider, on } = input
  if (typeof provider !== 'string' || typeof on !== 'boolean' || !mode.providers.some((p) => p.id === provider)) return answer(mode, 'invalid')
  return save(mode, input, (_, providers) => {
    if (on) delete providers[provider]
    else providers[provider] = { enabled: false, changedAt: io.now().toISOString() }
  })
}
/** Back to the defaults, only for a damaged file. The damaged file stays next to it under a new name. */
export function resetSettings(input: unknown): SettingsAnswer {
  const mode = modeOf(input)
  if (!mode) return answer(null)
  const done = resetCorruptRuntime({ orcaHome: io.orcaHome(), modeId: mode.modeId, now: io.now() })
  return answer(mode, done.ok ? null : done.code)
}
