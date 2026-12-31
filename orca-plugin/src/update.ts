// The update in two forms. prepareUpdate (decision D4) downloads the new release, lets the current pack verify it and put it beside itself, and opens the
// install wizard of the new pack in a terminal. directPreview and directApply (v3.8.1) raise one installed mode without the wizard: the same command line
// tool plans it, the person reads the plan in the panel and approves it, and only then the tool installs it with its own backup and rollback. This file never
// writes to a mode or a pack itself; everything before the approval is refused rather than guessed and leaves both as they are.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import { sha256, sha256Buf } from './canonical-json.mjs'
import { compareVersions, parseVersion } from './update-check.mjs'
import { io, nodeProgram } from './io.ts'
import { isOlder, readMode } from './modes.ts'
import { PLUGIN_VERSION, type DirectDone, type DirectPreview, type DirectStop, type Finding, type PlanPage } from './protocol.ts'
import { askHashes, download, Stop, topFolder, unpack } from './release.ts'
import { listInstalledModes } from './runtime.ts'
import { askOrca, cardsOf, chosenWorkspace, wizardTargets, type Store } from './sessions.ts'

/** manifest, tree and cli are the hashes of manifest.json, of the whole file list and of tools/cli.mjs. */
export type Pack = { root: string; version: string; manifest: string; tree: string; cli: string }
type Seal = { tree: string; boot?: string; manifest?: string; cli?: string }
const HASH = /^[a-f0-9]{64}$/, NUMBER = /^\d{1,16}\.\d{1,16}\.\d{1,16}$/
const slashes = (file: string): string => file.replace(/\\/g, '/')
/** The first pack whose tools/cli.mjs knows "--adopt". */
const FIRST_ADOPT = { nums: ['3', '7', '5'], pre: [] as string[] }
const local = (dir: string): boolean => (io.platform() === 'win32' ? /^[A-Za-z]:[\\/](?![\\/])/ : /^\/(?!\/)/).test(dir) && !/(?:^|[\\/])\.\.?(?:[\\/]|$)|[\u0000-\u001f]/.test(dir)
const exists = (file: string): boolean => {
  try {
    return Boolean(fs.lstatSync(file))
  } catch (error) {
    return (error as { code?: string }).code !== 'ENOENT'
  }
}
/** A released pack whose files are all the ones its manifest names; with a seal also exactly the pack that was approved. Its programs run only after this. */
export function readPack(root: string, code: string, seal?: Seal): Pack {
  const need = (ok: unknown): void => { if (!ok) throw new Stop(code) }
  need(local(root))
  try {
    const at = path.join(root, 'manifest.json')
    need(fs.lstatSync(at).isFile() && fs.lstatSync(at).size <= 65536)
    const raw = fs.readFileSync(at), m = JSON.parse(raw.toString('utf8')), files = m.files as { path: string; sha256: string; bytes: number }[]
    need(m.tool === 'gmmp-v3' && m.status === 'ACCEPTED release' && NUMBER.test(m.version) && Array.isArray(files) && files.length === m.fileCount)
    const manifest = sha256Buf(raw)
    let list = '', boot = '', cli = ''
    for (const f of files) {
      need(/^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(f.path) && HASH.test(f.sha256))
      const file = path.join(root, f.path)
      need(fs.lstatSync(file).isFile())
      const b = fs.readFileSync(file)
      need(b.length === f.bytes && sha256Buf(b) === f.sha256)
      list += f.path + '\0' + f.sha256 + '\n'
      if (f.path === 'tools/gm3-dispatch.mjs') boot = f.sha256
      if (f.path === 'tools/cli.mjs') cli = f.sha256
    }
    need(sha256(list) === m.treeSha256 && (!seal || (m.treeSha256 === seal.tree && (seal.boot ?? boot) === boot && (seal.manifest ?? manifest) === manifest && (seal.cli ?? cli) === cli)))
    return { root, version: m.version, manifest, tree: m.treeSha256, cli }
  } catch (error) {
    throw error instanceof Stop ? error : new Stop(code)
  }
}
export const hasGm3 = (): boolean => readMode(io.orcaHome(), 'gm3') !== null
/** The pack that gm3 was installed from, as its guide names it, else the folder from the settings tab. A gm3 without a usable seal is never replaced by a folder. */
export function currentPack(folder: string | null): Pack {
  if (!hasGm3()) {
    if (folder === null) throw new Stop('no-pack')
    return readPack(folder, 'folder-not-pack')
  }
  let lines: string[]
  try {
    lines = fs.readFileSync(path.join(io.orcaHome(), 'gm3', 'PLAYBOOK.md'), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('GM3PIN'))
  } catch {
    throw new Stop('no-pack')
  }
  const [, root, tree, boot] = (lines.length === 1 && /^GM3PIN ([A-Za-z0-9_-]+) ([a-f0-9]{64}) ([a-f0-9]{64})$/.exec(lines[0]!)) || []
  if (!root || !tree || !boot) throw new Stop('no-pack')
  return readPack(Buffer.from(root, 'base64url').toString('utf8'), 'pack-damaged', { tree, boot })
}

/** gm3 stops working on a card whose pack was replaced, so there must be none. An Orca that does not give its whole list counts as "maybe". */
async function noOpenCards(): Promise<void> {
  if (!hasGm3()) return
  const cards = cardsOf(await askOrca())
  if (cards === null) throw new Stop('cards-unknown')
  if (cards > 0) throw new Stop('cards-active')
}
/** The worktree the terminal opens in: the one on the screen, and only on this computer. */
async function shownWorkspace(host: OrcaWorkerApi['host']): Promise<string> {
  const id = (await host.call('workspace.readContext').catch(() => null))?.workspaceId, all = id ? await host.call('workspace.list').catch(() => null) : null
  const found = all?.workspaces.find((w) => w.id === id)
  if (!found || (found.hostId !== null && found.hostId !== 'local')) throw new Stop('no-workspace')
  return found.id
}
/** The installed modes, gm3 first. Only with the id of a mode does the wizard open its settings; without one it starts an empty first setup. */
function modesToOpen(): string[] {
  const ids = (listInstalledModes(io.orcaHome()) ?? []).map((m) => m.modeId)
  return [...ids.filter((id) => id === 'gm3'), ...ids.filter((id) => id !== 'gm3')]
}
/** One command that PowerShell, cmd and bash read alike. A path with a character that one of them would replace is refused; the id of a mode has only small letters, digits and hyphens. */
export function wizardCommand(pack: string, modes: readonly string[]): string {
  const parts = [fileURLToPath(new URL('./start-wizard.mjs', import.meta.url)), pack, io.orcaHome()].map(slashes)
  if (!parts.every((p) => /^[^"`$%!\u0000-\u001f]+$/.test(p))) throw new Stop('unsafe-path')
  return ['node', ...parts.map((p) => `"${p}"`), ...modes].join(' ')
}
async function adopt(node: string, from: Pack, release: string, version: string, hashes: { manifest: string; tree: string }, target: string): Promise<void> {
  const run = await io.run(node, [path.join(from.root, 'build-pack.mjs'), '--adopt', release, '--version', version, '--manifest', hashes.manifest, '--tree', hashes.tree], 35000)
  let answer: { status?: unknown; findings?: { code?: unknown }[]; data?: { output?: unknown } } = {}
  try {
    answer = JSON.parse(run.stdout.trim().split('\n').pop() ?? '')
  } catch {
    // the same as a refusal without a reason
  }
  const same = (a: unknown, b: string): boolean => typeof a === 'string' && slashes(a).toLowerCase() === slashes(b).toLowerCase()
  if (run.failed === null && run.code === 0 && answer.status === 'PASS' && same(answer.data?.output, target)) return
  const why = answer.findings?.[0]?.code
  throw new Stop(why === 'E51.update-hash' ? 'hash-mismatch' : why === 'E51.update-exists' ? 'target-exists' : typeof why === 'string' && /^E51\.update-(?:identity|path|source|verify)$/.test(why) ? 'bad-release' : 'prepare-failed')
}

const remove = (dir: string): void => {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // what cannot be deleted now is only a leftover in the folder for temporary files
  }
}
const newTemp = (name: string): string => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), name)))

// ---------------- packs that were verified against the release page ----------------
export const SEALS = 'update.verifiedPacks'
type Sealed = { manifestSha256: string; treeSha256: string; cliSha256: string }
/** The hashes of every release this computer has verified, by version. Kept in the storage of the plugin, not beside the packs. */
async function readSeals(store: Store): Promise<Record<string, Sealed>> {
  const kept = await store.get(SEALS).catch(() => null), good = (s: unknown): s is Sealed => ['manifestSha256', 'treeSha256', 'cliSha256'].every((k) => HASH.test(String((s as Record<string, unknown> | null)?.[k])))
  return kept && typeof kept === 'object' && !Array.isArray(kept) ? Object.fromEntries(Object.entries(kept).filter(([v, s]) => NUMBER.test(v) && good(s))) as Record<string, Sealed> : {}
}
const saveSeal = async (store: Store, { version, manifest, tree, cli }: Pack): Promise<void> => {
  const { [version]: _, ...others } = await readSeals(store)
  await store.set(SEALS, Object.fromEntries([...Object.entries(others).slice(-9), [version, { manifestSha256: manifest, treeSha256: tree, cliSha256: cli }]])).catch(() => {})
}
const isSealed = (seals: Record<string, Sealed>, p: Pack): boolean => {
  const s = seals[p.version]
  return s !== undefined && s.manifestSha256 === p.manifest && s.treeSha256 === p.tree && s.cliSha256 === p.cli
}
/** One release from the internet to its place beside the pack `from`, which verifies it. before runs between the download and the writing. */
async function bring({ from, version, target, node, store, signal, before }: { from: Pack; version: string; target: string; node: string; store: Store | null; signal?: AbortSignal; before?: () => Promise<void> }): Promise<Pack> {
  const hashes = await askHashes(version, signal), archive = await download(version, signal), temp = newTemp('gmmp-update-')
  try {
    unpack(archive, temp, version)
    await before?.()
    if (signal?.aborted) throw new Stop('stopped')
    await adopt(node, from, path.join(temp, topFolder(version)), version, hashes, target)
    const pack = readPack(target, 'bad-release', hashes)
    if (store) await saveSeal(store, pack)
    return pack
  } finally {
    remove(temp)
  }
}

export type Prepared = { ok: boolean; code?: string }
export async function prepareUpdate({ latest, folder, host, store = null, signal }: { latest: string; folder: string | null; host: OrcaWorkerApi['host']; store?: Store | null; signal?: AbortSignal }): Promise<Prepared> {
  try {
    // everything that can be known before the download
    const pack = currentPack(folder), next = NUMBER.test(latest) ? parseVersion(latest) : null, target = path.join(path.dirname(pack.root), 'gmmp-v3-' + latest)
    if (!next || compareVersions(next, parseVersion(pack.version)!) <= 0) throw new Stop('pack-is-new')
    if (compareVersions(parseVersion(pack.version)!, FIRST_ADOPT) < 0) throw new Stop('pack-too-old')
    if (exists(target) || exists(target + '-LICENSE')) throw new Stop('target-exists')
    const command = wizardCommand(target, modesToOpen()), workspaceId = (store && (await chosenWorkspace(host, store))) ?? (await shownWorkspace(host)), node = await nodeProgram()
    if (!node) throw new Stop('no-node')
    await noOpenCards()
    // a card can have started during the download, so it is asked again before anything is written
    await bring({ from: pack, version: latest, target, node, store, signal, before: noOpenCards })
    // the new pack is complete from here on; only the wizard is missing
    await openTerminal(host, workspaceId, command)
    return { ok: true }
  } catch (error) {
    return { ok: false, code: signal?.aborted && !(error instanceof Stop && error.code === 'wizard-not-opened') ? 'stopped' : error instanceof Stop ? error.code : 'prepare-failed' }
  }
}
async function openTerminal(host: OrcaWorkerApi['host'], workspaceId: string, command: string): Promise<void> {
  try {
    const { terminalId } = await host.call('terminal.create', { workspaceId, title: 'GMMP 설치 마법사', command })
    await host.call('terminal.focus', { terminalId }).catch(() => null)
  } catch {
    throw new Stop('wizard-not-opened')
  }
}
let busy = false
/** One step of an update at a time, over all panels; null when another one runs. */
export async function alone<T>(act: () => Promise<T>): Promise<T | null> {
  if (busy) return null
  busy = true
  try {
    return await act()
  } finally {
    busy = false
  }
}

/** A stop that tells the person more than its code. */
class Halt extends Stop {
  readonly more: Partial<DirectStop>
  constructor(code: string, more: Partial<DirectStop>) {
    super(code)
    this.more = more
  }
}

// ---------------- which pack serves a mode ----------------
/** The first pack whose tools/cli.mjs knows "plan --upgrade". */
const FIRST_UPGRADE = '3.8.1'
type Found = { pack: Pack; sealed: boolean }
/** The packs on this computer, the newest first: the current one and the verified ones beside it. gm3 names its pack with the hashes the person approved;
 *  a folder that was only typed in counts as sealed when a release with the same hashes was verified here. */
async function packsHere(folder: string | null, store: Store): Promise<{ from: Pack; all: Found[] }> {
  const seals = await readSeals(store), from = currentPack(folder), beside = path.dirname(from.root), all: Found[] = [{ pack: from, sealed: hasGm3() || isSealed(seals, from) }]
  for (const [version, s] of Object.entries(seals)) {
    const root = path.join(beside, 'gmmp-v3-' + version)
    if (version === from.version || !exists(root)) continue
    try {
      all.push({ pack: readPack(root, 'pack-changed', { tree: s.treeSha256, manifest: s.manifestSha256, cli: s.cliSha256 }), sealed: true })
    } catch {
      // a changed copy is no choice
    }
  }
  return { from, all: all.sort((a, b) => (isOlder(a.pack.version, b.pack.version) ? 1 : -1)) }
}
/** Nothing of a pack is started before its version and its hashes were compared with a release: with a note from an earlier check, or now with the release page.
 *  Without such a proof the person gets the hashes and the pack is left alone. */
async function trusted({ pack, sealed }: Found, latest: string | null, store: Store, signal?: AbortSignal): Promise<Pack> {
  if (sealed) return pack
  const none = new Halt('unverified-pack', { findings: [{ code: 'manifest.json SHA-256', level: 'WARN', message: pack.manifest }, { code: 'treeSha256', level: 'WARN', message: pack.tree }] })
  if (latest !== pack.version) throw none
  let hashes
  try {
    hashes = await askHashes(pack.version, signal)
  } catch (error) {
    throw error instanceof Stop && error.code === 'network' ? none : error
  }
  const sure = readPack(pack.root, 'pack-changed', hashes)
  await saveSeal(store, sure)
  return sure
}
type Search = { version: string; folder: string | null; typed: string | null; latest: string | null; store: Store; node: string; signal?: AbortSignal }
/** The pack that raises a mode of this version: a verified one on this computer, else the release from the internet, else the folder of the person when a
 *  release vouches for it. */
async function findTarget({ version, folder, typed, latest, store, node, signal }: Search): Promise<Pack> {
  const fits = (v: string): boolean => isOlder(version, v) && !isOlder(v, FIRST_UPGRADE)
  if (typed !== null) {
    const pack = readPack(typed, 'folder-not-pack')
    if (!fits(pack.version)) throw new Stop('no-newer-pack')
    return trusted({ pack, sealed: isSealed(await readSeals(store), pack) }, latest, store, signal)
  }
  const { from, all } = await packsHere(folder, store), usable = all.filter((f) => fits(f.pack.version)), best = usable.find((f) => f.sealed)?.pack
  const wanted = latest && NUMBER.test(latest) && fits(latest) ? latest : null, target = path.join(path.dirname(from.root), 'gmmp-v3-' + wanted)
  if (wanted && !(best && !isOlder(best.version, wanted))) {
    try {
      if (from.version === wanted) return await trusted({ pack: from, sealed: false }, latest, store, signal)
      // here already, but without a note: the release page decides
      if (exists(target)) return await trusted({ pack: readPack(target, 'pack-changed'), sealed: false }, latest, store, signal)
      if (compareVersions(parseVersion(from.version)!, FIRST_ADOPT) < 0) throw new Stop('pack-too-old')
      if (exists(target + '-LICENSE')) throw new Stop('target-exists')
      // the current pack does the checking, so it has to be a known one itself
      return await bring({ from: await trusted(all.find((f) => f.pack === from)!, latest, store, signal), version: wanted, target, node, store, signal })
    } catch (error) {
      // without the internet a verified pack that is already here still serves; every other stop is about the release itself
      if (!best || !(error instanceof Stop) || !['network', 'unverified-pack'].includes(error.code)) throw error
    }
  }
  if (best) return best
  if (!usable[0]) throw new Stop('no-newer-pack')
  return trusted(usable[0], latest, store, signal)
}

/** "설정 마법사 열기": the wizard of the newest pack on this computer that is not older than the mode, in the workspace the person chose. */
export async function openWizard({ modeId, workspaceId, folder, latest, store, host }: { modeId: string | null; workspaceId: string | null; folder: string | null; latest: string | null; store: Store; host: OrcaWorkerApi['host'] }): Promise<{ code: string | null }> {
  try {
    const mode = modeId === null ? null : readMode(io.orcaHome(), modeId)
    if (modeId !== null && !mode) throw new Stop('mode-missing')
    // without a mode the wizard can open or create gm3 as well
    if (modeId === null || modeId === 'gm3') await noOpenCards()
    const { all } = await packsHere(folder, store), able = all.filter((f) => !mode?.packVersion || !isOlder(f.pack.version, mode.packVersion)), found = able.find((f) => f.sealed) ?? able[0]
    if (!found) throw new Stop('pack-older')
    const pack = await trusted(found, latest, store)
    const { view, idOf } = await wizardTargets(host, store), key = workspaceId ?? view.now?.workspaceId, id = key ? idOf(key) : null
    if (!id) throw new Stop('no-workspace')
    await openTerminal(host, id, wizardCommand(pack.root, modeId === null ? modesToOpen() : [modeId]))
    return { code: null }
  } catch (error) {
    return { code: error instanceof Stop ? error.code : 'wizard-not-opened' }
  }
}
/** The version of the current pack, or null. */
export function currentVersion(folder: string | null): string | null {
  try {
    return currentPack(folder).version
  } catch {
    return null
  }
}

// ---------------- what an installation has left behind ----------------
type Lock = { lockId: string; modeId: string; txId: string; pid: number; host: string; planHash: string }
type Journal = { txId: string; state: string; planHash: string }
type Owner = { modeId: string; planHash: string; childPid: number | null; createdAt: string }
const TX = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/, SETTLED = ['committed', 'rolled-back', 'aborted-stale']
const names = (dir: string): string[] => {
  try {
    return fs.readdirSync(dir)
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return []
    throw error
  }
}
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as { code?: string }).code === 'EPERM'
  }
}
/** A lock of another computer, or one that cannot be read, counts as held. */
const isHeld = (l: Lock): boolean => l.host !== os.hostname() || isAlive(l.pid)
/** The journals and locks of one mode. A file that cannot be read has the state 'unreadable' or no owner, and is never taken as finished. */
function traces(modeId: string): { journals: Journal[]; locks: Lock[] } {
  const home = io.orcaHome(), at = path.join(home, '.journals', modeId), held = path.join(home, '.locks')
  const journals = names(at).filter((n) => n.endsWith('.json')).sort().map((n): Journal => {
    try {
      const { txId, state, planHash, modeId: whose } = JSON.parse(fs.readFileSync(path.join(at, n), 'utf8'))
      if (txId + '.json' === n && TX.test(txId) && whose === modeId && typeof state === 'string') return { txId, state, planHash: String(planHash) }
    } catch {
      // unreadable
    }
    return { txId: '', state: 'unreadable', planHash: '' }
  })
  const locks = names(held).filter((n) => n.endsWith('.lock')).flatMap((n): Lock[] => {
    try {
      const l = JSON.parse(fs.readFileSync(path.join(held, n), 'utf8'))
      return l.modeId === modeId ? [l] : []
    } catch (error) {
      return (error as { code?: string }).code === 'ENOENT' ? [] : [{ lockId: '', modeId, txId: '', pid: 0, host: '', planHash: '' }]
    }
  })
  return { journals, locks }
}
type Outcome = { state: 'committed' | 'rolled-back' | 'not-started' | 'running' | 'interrupted'; txId: string }
/** What became of one approved plan, read from the journal and the locks of the installer and never from its answer alone. */
export function outcomeOf(modeId: string, planHash: string): Outcome {
  const { journals, locks } = traces(modeId), mine = journals.filter((j) => j.planHash === planHash).pop(), held = locks.filter((l) => l.planHash === planHash)
  if (mine?.state === 'committed') return { state: 'committed', txId: mine.txId }
  if (held.some(isHeld)) return { state: 'running', txId: mine?.txId ?? '' }
  if (mine) return { state: SETTLED.includes(mine.state) ? 'rolled-back' : 'interrupted', txId: mine.txId }
  // a lock without a journal is an installer that ended before its first note; a journal that cannot be read may be the one
  return { state: held.length || journals.some((j) => j.state === 'unreadable') ? 'interrupted' : 'not-started', txId: '' }
}
/** The same for an installation this plugin has started, also after the worker was replaced: a program that has not written its first note yet is found by its own
 *  number. A start whose number was never written down counts as running until no installer can live any more. */
function outcomeFor({ modeId, planHash, childPid, createdAt }: Owner): Outcome {
  const now = outcomeOf(modeId, planHash), young = io.now().getTime() - Date.parse(createdAt) < INSTALL_MS * 20
  return now.state === 'not-started' && young && (childPid === null || isAlive(childPid)) ? { state: 'running', txId: '' } : now
}
/** A command line for a person, or an empty text when a path has a character that a shell would replace. */
function packCommand(pack: Pack, ...args: string[]): string {
  const parts = [path.join(pack.root, 'tools', 'cli.mjs'), io.orcaHome()].map(slashes)
  return parts.every((p) => /^[^"`$%!\u0000-\u001f]+$/.test(p)) ? `node "${parts[0]}" rollback --orca-home "${parts[1]}" ${args.join(' ')}` : ''
}
/** An installation of this mode that did not finish, by whatever program, or null. */
function unfinished(modeId: string, pack: Pack | null): { live: boolean; recovery: string } | null {
  const { journals, locks } = traces(modeId), open = journals.filter((j) => !SETTLED.includes(j.state)), last = open.pop()
  if (!last && !locks.length) return null
  if (locks.some(isHeld)) return { live: true, recovery: '' }
  const tx = last?.txId || locks[0]?.txId, ids = locks.filter((l) => l.txId === tx && /^lk-[0-9a-f]{16}$/.test(l.lockId)).flatMap((l) => ['--break-stale-lock', l.lockId])
  // a journal that is damaged has to be repaired by hand first; no command helps
  return { live: false, recovery: pack && tx && last?.state !== 'unreadable' ? packCommand(pack, '--mode-id', modeId, ...(last ? ['--tx', last.txId] : []), ...ids) : '' }
}

// ---------------- the update without the wizard ----------------
const DIRECT = 'gmmp-direct-', PREVIEW_MS = 300000, INSTALL_MS = 30000, MAX_PAGE = 12288
type Pending = {
  token: string; modeId: string; pack: Pack; node: string; temp: string; plan: string; planSha: string; draft: string; draftSha: string; planHash: string; challenge: string; expiresAt: number
  summarySha: string; detailSha: string | null; pages: PlanPage[]; fetched: Set<number>
}
/** The one plan that waits for an approval, and the clock that ends it. */
let pending: Pending | null = null, clock: ReturnType<typeof setTimeout> | undefined
const WIZARD_HELPS = ['blocked', 'probe-failed', 'plan-failed', 'no-newer-pack', 'mode-version-unknown', 'pack-too-old', 'stale']
const stopped = (error: unknown, other: string): DirectStop => {
  const code = error instanceof Stop ? error.code : other
  return { ok: false, code, wizard: WIZARD_HELPS.includes(code), findings: [], recovery: null, ...(error instanceof Halt ? error.more : {}) }
}
const homeMark = (): string => sha256(slashes(io.orcaHome()).toLowerCase()).slice(0, 16)
/** Whose files these are: the worker, the mode, and once the installation has started its plan and the number of the program that installs. */
const mark = (temp: string, more: object): void => fs.writeFileSync(path.join(temp, 'owner.json'), JSON.stringify({ pid: process.pid, home: homeMark(), ...more }))
/** Forgets the plan that waits, with its files. */
export function dropPreview(): void {
  clearTimeout(clock)
  if (pending) remove(pending.temp)
  pending = null
}
/** Deletes what a worker that is gone has left in the folder for temporary files. The files of an installation go only when its outcome is certain. Gives the
 *  modes whose installation may still run. */
export function sweepLeftovers(): string[] {
  const running: string[] = []
  let all: string[] = []
  try {
    all = names(os.tmpdir()).filter((n) => n.startsWith(DIRECT))
  } catch {
    return running
  }
  for (const n of all) {
    const dir = path.join(os.tmpdir(), n)
    try {
      if (!fs.lstatSync(dir).isDirectory()) continue
      const { pid, home, status, ...owner } = JSON.parse(fs.readFileSync(path.join(dir, 'owner.json'), 'utf8'))
      if (home !== homeMark() || !Number.isSafeInteger(pid)) continue
      // the end of the worker says nothing about the program it has started
      const state = status === 'installing' ? outcomeFor(owner as Owner).state : null
      if (state === 'running') running.push(String(owner.modeId))
      if (state === 'running' || state === 'interrupted' || (pid !== process.pid && isAlive(pid)) || path.basename(pending?.temp ?? '') === n) continue
      remove(dir)
    } catch {
      // not one of ours, or still being written
    }
  }
  return running
}
type Said = { status: string; findings: { code?: unknown; class?: unknown; message?: unknown }[]; data: Record<string, unknown> }
/** Runs the command line tool of a verified pack. said is null unless the last line is an answer of exactly this pack to exactly this command. */
async function runPack(node: string, pack: Pack, args: string[], ms: number, started?: (pid: number) => void): Promise<{ code: number | null; failed: string | null; said: Said | null }> {
  const { code, failed, stdout } = await io.run(node, [path.join(pack.root, 'tools', 'cli.mjs'), ...args], ms, started)
  try {
    const a = JSON.parse(stdout.trim().split('\n').pop() ?? '')
    if (a.tool === 'gmmp-v3' && a.version === pack.version && a.command === args[0] && typeof a.status === 'string') return { code, failed, said: { status: a.status, findings: Array.isArray(a.findings) ? a.findings : [], data: a.data ?? {} } }
  } catch {
    // no answer
  }
  return { code, failed, said: null }
}
const LEVELS = ['ERROR', 'BLOCK', 'WARN', 'INFO']
/** The findings a person has to see, the worst first, cut to a size that fits. */
function told(all: Said['findings'], most = 20): Finding[] {
  const rank = (f: Finding): number => LEVELS.indexOf(f.level)
  return all.map((f) => ({ code: String(f.code).slice(0, 60), level: LEVELS.find((l) => l === f.class) ?? 'INFO', message: String(f.message).replace(/[\u0000-\u001f]+/g, ' ').slice(0, 240) })).filter((f) => f.level !== 'INFO').sort((a, b) => rank(a) - rank(b)).slice(0, most)
}
const sizeOf = (text: string): number => Buffer.byteLength(JSON.stringify(text), 'utf8')
/** A text in pages that fit into one answer: whole lines where possible, and nothing is left out. */
function pagesOf(part: PlanPage['part'], text: string, from: number): PlanPage[] {
  const pages: string[] = []
  let now = '', size = 2
  const add = (piece: string, length: number): void => {
    if (now && size + length > MAX_PAGE) {
      pages.push(now)
      now = ''
      size = 2
    }
    now += piece
    size += length
  }
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const length = sizeOf(line) - 2
    if (length + 2 <= MAX_PAGE) add(line, length)
    else for (const letter of line) add(letter, sizeOf(letter) - 2)
  }
  if (now) pages.push(now)
  return pages.map((page, i) => ({ n: from + i, part, text: page }))
}

type Ask = { modeId: string; typed: string | null; folder: string | null; latest: string | null; store: Store; signal?: AbortSignal }
/** Plans the update of one mode with the tool of the newer pack. Nothing is installed; the answer and its further pages hold what the person approves. */
export async function directPreview({ modeId, typed, folder, latest, store, signal }: Ask): Promise<DirectPreview | DirectStop> {
  const began = io.now().getTime()
  let temp: string | null = null
  try {
    dropPreview()
    const running = sweepLeftovers(), mode = readMode(io.orcaHome(), modeId)
    if (!mode) throw new Stop('mode-missing')
    if (!mode.packVersion) throw new Stop('mode-version-unknown')
    if (modeId === 'gm3') await noOpenCards()
    const node = await nodeProgram()
    if (!node) throw new Stop('no-node')
    let near: Pack | null = null
    try {
      near = currentPack(folder)
    } catch {
      // only needed for the command below
    }
    const left = unfinished(modeId, near)
    if (running.includes(modeId) || left?.live) throw new Stop('still-running')
    if (left) throw new Halt('recovery-needed', { recovery: left.recovery || null })
    const pack = await findTarget({ version: mode.packVersion, folder, typed, latest, store, node, signal })
    if (!pack.cli) throw new Stop('bad-release')
    // Orca waits two minutes for one answer: 35 s up to here, then at most 45, 20 and 10 s. After a slow download the new pack is there, and the next press goes on
    if (io.now().getTime() - began > 35000) throw new Stop('pack-ready')
    if (signal?.aborted) throw new Stop('stopped')
    temp = newTemp(DIRECT)
    mark(temp, { modeId, createdAt: io.now().toISOString(), status: 'preview' })
    const home = slashes(io.orcaHome()), config = slashes(path.join(io.orcaHome(), modeId, 'config.json')), [seen, draft, out, whole] = ['obs.json', 'upgrade-config.json', 'plan.json', 'details.md'].map((n) => slashes(path.join(temp!, n))) as [string, string, string, string]
    const probe = await runPack(node, pack, ['probe', '--orca-home', home, '--config', config, '--out', seen], 45000)
    if (probe.failed || probe.code !== 0 || !exists(seen)) throw new Halt('probe-failed', { findings: told(probe.said?.findings ?? []) })
    if (signal?.aborted) throw new Stop('stopped')
    const planned = await runPack(node, pack, ['plan', '--config', config, '--upgrade', '--draft-out', draft, '--observations', seen, '--orca-home', home, '--out', out], 20000), data = planned.said?.data ?? {}
    if (planned.said?.status === 'BLOCK') throw new Halt('blocked', { findings: told(planned.said.findings) })
    // the command line says PLANNED, the plan itself says READY
    if (planned.failed || planned.code !== 0 || planned.said?.status !== 'PLANNED') throw new Halt(planned.said?.status === 'STALE' ? 'stale' : 'plan-failed', { findings: told(planned.said?.findings ?? []) })
    const raw = fs.readFileSync(out), plan = JSON.parse(raw.toString('utf8')), up = (data.upgrade ?? {}) as Record<string, unknown>, summary = plan.derived?.summaryMarkdown, challenge = plan.approval?.challenge
    const fits = plan.status === 'READY' && plan.preimage.modeId === modeId && HASH.test(plan.planHash) && plan.planHash === data.planHash && challenge === 'APPROVE-' + plan.planHash.slice(0, 12) && challenge === data.challenge &&
      up.modeId === modeId && up.from === mode.packVersion && up.to === pack.version && typeof summary === 'string' && sha256(summary) === plan.derived.summarySha256
    if (!fits) throw new Stop('plan-failed')
    // a summary that only groups the changes names the hash of the details, and those have to be shown as well
    const long = (data.detail ?? null) as { sha256?: unknown } | null
    let details = ''
    if (long) {
      const spelled = await runPack(node, pack, ['details', '--plan', out, '--out', whole], 10000)
      if (spelled.failed || spelled.code !== 0 || spelled.said?.data.planHash !== plan.planHash) throw new Stop('plan-failed')
      details = fs.readFileSync(whole, 'utf8')
      if (!details || sha256(details) !== long.sha256) throw new Stop('plan-failed')
    }
    const first = pagesOf('summary', summary, 1), pages = [...first, ...pagesOf('details', details, first.length + 1)], detailSha = long ? String(long.sha256) : null
    const ops = (plan.preimage.operations as { op: string }[]).map((o) => o.op), count = (op: string): number => ops.filter((o) => o === op).length
    const findings = told(planned.said.findings), expiresAt = io.now().getTime() + PREVIEW_MS, token = crypto.randomBytes(24).toString('hex')
    pending = { token, modeId, pack, node, temp, plan: out, planSha: sha256Buf(raw), draft, draftSha: sha256Buf(fs.readFileSync(draft)), planHash: plan.planHash, challenge, expiresAt, summarySha: plan.derived.summarySha256, detailSha, pages, fetched: new Set([1]) }
    temp = null
    // the files go when the time is up, also when nobody presses anything any more; the clock alone does not keep the worker awake
    clock = setTimeout(() => { if (pending?.token === token) dropPreview() }, PREVIEW_MS)
    ;(clock as unknown as { unref?: () => void }).unref?.()
    return {
      ok: true, token, modeId, name: mode.name, fromVersion: mode.packVersion, toVersion: pack.version, planHash: plan.planHash, summarySha256: plan.derived.summarySha256, detailSha256: detailSha, pages: pages.length, page: pages[0]!,
      changes: { files: count('publish'), backups: count('backup-move'), linksAdded: count('link'), linksRemoved: count('unlink') }, findings, moreFindings: told(planned.said.findings, Infinity).length - findings.length, backupRoot: `${home}/.backups/${modeId}`, expiresAt
    }
  } catch (error) {
    return stopped(signal?.aborted ? new Stop('stopped') : error, 'plan-failed')
  } finally {
    if (temp) remove(temp)
  }
}
/** One more page of the plan that waits. */
export function directPage({ token, page }: { token: string; page: number }): { ok: true; page: PlanPage } | DirectStop {
  const found = pending && token === pending.token ? pending.pages.find((p) => p.n === page) : undefined
  if (!pending || !found) return stopped(new Stop('invalid-token'), '')
  pending.fetched.add(page)
  return { ok: true, page: found }
}
/** Installs exactly the plan the person has read. The token works once, whatever comes of it. */
export async function directApply({ token, shown }: { token: string; shown: { summarySha256?: unknown; detailSha256?: unknown } | null }): Promise<DirectDone | DirectStop> {
  const p = pending
  if (!p || token !== p.token) return stopped(new Stop('invalid-token'), '')
  pending = null
  clearTimeout(clock)
  let keep = false
  try {
    if (io.now().getTime() > p.expiresAt) throw new Stop('preview-expired')
    // an approval without every page, or for another text, is none
    if (p.fetched.size !== p.pages.length || shown?.summarySha256 !== p.summarySha || shown.detailSha256 !== p.detailSha) throw new Stop('not-shown')
    if (p.modeId === 'gm3') await noOpenCards() // a card can have started while the person was reading
    // manifest, file list and tool of the pack once more, right before the tool starts
    readPack(p.pack.root, 'pack-changed', { tree: p.pack.tree, manifest: p.pack.manifest, cli: p.pack.cli })
    if (sha256Buf(fs.readFileSync(p.plan)) !== p.planSha || sha256Buf(fs.readFileSync(p.draft)) !== p.draftSha) throw new Stop('plan-changed')
    const owner: Owner = { modeId: p.modeId, planHash: p.planHash, childPid: null, createdAt: io.now().toISOString() }, note = (): void => mark(p.temp, { ...owner, status: 'installing' })
    note()
    keep = true
    const run = await runPack(p.node, p.pack, ['install', '--plan', p.plan, '--approve', p.challenge], INSTALL_MS, (pid) => {
      owner.childPid = pid
      note()
    }), said = run.said
    // the journal decides, also when the answer was lost; a program that was just stopped gets a moment to end
    const look = (): Outcome => (owner.childPid === null ? outcomeOf(p.modeId, p.planHash) : outcomeFor(owner))
    let now = look()
    for (let i = 0; i < 10 && now.state === 'running'; i++) {
      await io.sleep(300)
      now = look()
    }
    if (now.state === 'running') throw new Stop('still-running')
    if (now.state === 'interrupted') throw new Halt('recovery-needed', { recovery: unfinished(p.modeId, p.pack)?.recovery || null, findings: told(said?.findings ?? []) })
    keep = false
    if (now.state === 'committed') {
      return { ok: true, modeId: p.modeId, toVersion: p.pack.version, txId: now.txId, backupDir: `${slashes(io.orcaHome())}/.backups/${p.modeId}/${now.txId}/${p.modeId}`, rollbackCommand: packCommand(p.pack, '--mode-id', p.modeId, '--tx', now.txId), pluginUpdateAvailable: isOlder(PLUGIN_VERSION, p.pack.version) }
    }
    const status = said?.status ?? '', code = now.state === 'rolled-back' && status !== 'STALE' ? 'rolled-back' : ({ STALE: 'stale', LOCKED: 'still-running', RECOVERY_REQUIRED: 'recovery-needed', BLOCK: 'blocked' } as Record<string, string>)[status] ?? 'install-failed'
    throw new Halt(code, { findings: told(said?.findings ?? []), ...(code === 'recovery-needed' ? { recovery: unfinished(p.modeId, p.pack)?.recovery || null } : {}) })
  } catch (error) {
    // after the start nothing is guessed: what cannot be read is a case for the recovery
    return stopped(error, keep ? 'recovery-needed' : 'install-failed')
  } finally {
    if (!keep) remove(p.temp)
  }
}
/** "취소": the plan and its files go, and the next preview starts from the beginning. */
export function directCancel({ token }: { token: string }): { ok: boolean; code: string | null } {
  if (!pending || token !== pending.token) return { ok: false, code: 'invalid-token' }
  dropPreview()
  return { ok: true, code: null }
}
