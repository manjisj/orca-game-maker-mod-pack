// The version line. Two hooks do the work: update-check.mjs asks for the latest release and update.ts prepares it; worker.ts connects them when it starts.
import type { DirectDone, DirectPreview, DirectStop, ModesView, PlanPage, VersionAnswer, VersionState, VersionView } from './protocol.ts'
import { PLUGIN_VERSION } from './protocol.ts'
import { io } from './io.ts'
import { installedModes } from './modes.ts'
import { Stop } from './release.ts'
import type { Store } from './sessions.ts'
import { alone, currentVersion, directApply, directCancel, directPage, directPreview, hasGm3, openWizard, readPack } from './update.ts'
import { RELEASES_URL } from './update-check.mjs'

/** checkUpdate has the answer of checkLatest() in update-check.mjs. */
export type UpdateHooks = {
  checkUpdate: ((ask: { current: string }) => Promise<{ state: string; latest?: string }>) | null
  /** Prepares the new pack next to the current one and opens its install wizard. The person approves the installation there. */
  prepareUpdate: ((ask: { current: string; latest: string }, more: { folder: string | null; signal?: AbortSignal }) => Promise<{ ok: boolean; code?: string }>) | null
}
export const hooks: UpdateHooks = { checkUpdate: null, prepareUpdate: null }

export const LAST_CHECK = 'update.last', FOLDER = 'update.folder', DAY_MS = 86400000
const STATES: readonly VersionState[] = ['current', 'ahead', 'available', 'major', 'unknown', 'failed']
const VERSION = /^\d{1,16}\.\d{1,16}\.\d{1,16}$/, CODE = /^[a-z][a-z0-9-]{0,39}$/

const cut = (value: unknown): { state: VersionState; latest: string | null } => {
  const { state, latest } = (value ?? {}) as { state?: unknown; latest?: unknown }
  const known = STATES.find((s) => s === state) ?? 'unknown', named = typeof latest === 'string' && VERSION.test(latest) ? latest : null
  // an offer without a version number is no offer
  return { state: (known === 'available' || known === 'major') && !named ? 'unknown' : known, latest: named }
}
/** The pack folder typed in the settings tab. It counts only while gm3, whose guide names its own pack, is not installed. */
const savedFolder = async (store: Store): Promise<string | null> => {
  const saved = await store.get(FOLDER).catch(() => null)
  return typeof saved === 'string' && saved ? saved : null
}
export async function readVersion(store: Store): Promise<VersionView> {
  const gm3 = hasGm3(), typed = gm3 ? null : await savedFolder(store), pack: VersionView['pack'] = gm3 ? 'gm3' : typed ? 'folder' : 'none'
  // only the last part of the path goes to the panel
  const base = { current: PLUGIN_VERSION, canCheck: hooks.checkUpdate !== null, pack, folder: typed?.split(/[\\/]/).filter(Boolean).pop() ?? null, page: RELEASES_URL }
  const saved = (await store.get(LAST_CHECK).catch(() => null)) as { at?: unknown; from?: unknown } | null
  if (!saved || typeof saved.at !== 'number' || !Number.isFinite(saved.at)) return { ...base, state: 'none', latest: null, checkedAt: null, canPrepare: false }
  const { state, latest } = cut(saved)
  return { ...base, state, latest, checkedAt: saved.at, canPrepare: hooks.prepareUpdate !== null && pack !== 'none' && (state === 'available' || state === 'major'), page: latest ? `${RELEASES_URL}/tag/v${latest}` : RELEASES_URL }
}
/** One check. A failed one leaves no offer behind. */
export async function checkVersion(store: Store): Promise<VersionAnswer> {
  if (!hooks.checkUpdate) return { code: 'not-connected', version: await readVersion(store) }
  const found = cut(await hooks.checkUpdate({ current: PLUGIN_VERSION }).catch(() => ({ state: 'failed' })))
  await store.set(LAST_CHECK, { ...found, at: io.now().getTime() }).catch(() => {})
  return { code: found.state === 'failed' ? 'check-failed' : null, version: await readVersion(store) }
}
/** Opening the panel checks at most once a day; the button checks at any time. */
export async function openVersion(store: Store): Promise<VersionView> {
  const now = await readVersion(store), age = io.now().getTime() - (now.checkedAt ?? 0)
  return now.canCheck && (now.checkedAt === null || age >= DAY_MS || age < 0) ? (await checkVersion(store)).version : now
}
export async function prepareVersion(store: Store, signal?: AbortSignal): Promise<VersionAnswer> {
  const version = await readVersion(store)
  if (!hooks.prepareUpdate) return { code: 'not-connected', version }
  if (version.latest && version.pack === 'none') return { code: 'no-pack', version }
  if (!version.canPrepare || !version.latest) return { code: 'nothing-to-prepare', version }
  const prepare = hooks.prepareUpdate, ask = { current: version.current, latest: version.latest }
  const done = await alone(async () => prepare(ask, { folder: await savedFolder(store), signal }).catch(() => ({ ok: false, code: undefined })))
  return { code: !done ? 'in-progress' : done.ok ? null : done.code && CODE.test(done.code) ? done.code : 'prepare-failed', version }
}
/** Saves the pack folder from the settings tab after a look at it; an empty text forgets it. */
export async function saveFolder(store: Store, input: unknown): Promise<VersionAnswer> {
  const typed = (input as { path?: unknown } | null)?.path, folder = typeof typed === 'string' ? typed.trim().replace(/^"(.*)"$/, '$1').replace(/(?<=[^:\\/])[\\/]+$/, '') : null
  let code: string | null = null
  try {
    if (folder === null || folder.length > 400) throw new Stop('folder-not-pack')
    if (folder) readPack(folder, 'folder-not-pack')
    await (folder ? store.set(FOLDER, folder) : store.delete(FOLDER))
  } catch (error) {
    code = error instanceof Stop ? error.code : 'folder-not-saved'
  }
  return { code, version: await readVersion(store) }
}

// ---------------- the installed modes, their wizard and their update ----------------
/** The pack folder counts only without gm3, the same as for the version line. */
const folderOf = async (store: Store): Promise<string | null> => (hasGm3() ? null : savedFolder(store))
const latestOf = async (store: Store): Promise<string | null> => cut(await store.get(LAST_CHECK).catch(() => null)).latest
export const listModes = async (store: Store): Promise<ModesView> => installedModes(io.orcaHome(), [PLUGIN_VERSION, await latestOf(store), currentVersion(await folderOf(store))])

const field = (input: unknown, name: string): unknown => (input as Record<string, unknown> | null | undefined)?.[name]
const BUSY: DirectStop = { ok: false, code: 'in-progress', wizard: false, findings: [], recovery: null }
export async function preview(store: Store, input: unknown, signal?: AbortSignal): Promise<DirectPreview | DirectStop> {
  const modeId = field(input, 'modeId'), folder = field(input, 'folder')
  if (typeof modeId !== 'string' || (folder !== undefined && typeof folder !== 'string')) return { ...BUSY, code: 'mode-missing' }
  return (await alone(async () => directPreview({ modeId, typed: folder?.trim() || null, folder: await folderOf(store), latest: await latestOf(store), store, signal }))) ?? BUSY
}
const tokenOf = (input: unknown): { token: string } => ({ token: String(field(input, 'token')) })
export const apply = async (input: unknown): Promise<DirectDone | DirectStop> => (await alone(() => directApply({ ...tokenOf(input), shown: (field(input, 'shown') ?? null) as { summarySha256?: unknown } | null }))) ?? BUSY
export const page = (input: unknown): { ok: true; page: PlanPage } | DirectStop => directPage({ ...tokenOf(input), page: Number(field(input, 'page')) })
export const cancel = async (input: unknown): Promise<{ ok: boolean; code: string | null }> => (await alone(async () => directCancel(tokenOf(input)))) ?? { ok: false, code: 'in-progress' }
export async function wizard(store: Store, host: Parameters<typeof openWizard>[0]['host'], input: unknown): Promise<{ code: string | null }> {
  const modeId = field(input, 'modeId') ?? null, workspaceId = field(input, 'workspaceId') ?? null
  if ((modeId !== null && typeof modeId !== 'string') || (workspaceId !== null && typeof workspaceId !== 'string')) return { code: 'mode-missing' }
  return (await alone(async () => openWizard({ modeId, workspaceId, folder: await folderOf(store), latest: await latestOf(store), store, host }))) ?? { code: 'in-progress' }
}
