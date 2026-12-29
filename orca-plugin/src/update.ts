// The update of decision D4: one press downloads the new release, lets the current pack verify it and put it beside itself, and opens the install wizard of
// the new pack in a terminal. The person approves the installation there. Everything before that is refused rather than guessed: a stop at any point leaves
// the current pack and the installed mode as they are, because nothing here ever writes to either.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import { sha256, sha256Buf } from './canonical-json.mjs'
import { compareVersions, parseVersion } from './update-check.mjs'
import { io, nodeProgram } from './io.ts'
import { readMode } from './modes.ts'
import { askHashes, download, Stop, topFolder, unpack, type Hashes } from './release.ts'
import { listInstalledModes } from './runtime.ts'
import { askOrca, cardsOf } from './sessions.ts'

export type Pack = { root: string; version: string }
type Seal = { tree: string; boot: string }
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
    const m = JSON.parse(fs.readFileSync(at, 'utf8')), files = m.files as { path: string; sha256: string; bytes: number }[]
    need(m.tool === 'gmmp-v3' && m.status === 'ACCEPTED release' && NUMBER.test(m.version) && Array.isArray(files) && files.length === m.fileCount)
    let list = '', boot = ''
    for (const f of files) {
      need(/^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(f.path) && HASH.test(f.sha256))
      const file = path.join(root, f.path)
      need(fs.lstatSync(file).isFile())
      const b = fs.readFileSync(file)
      need(b.length === f.bytes && sha256Buf(b) === f.sha256)
      list += f.path + '\0' + f.sha256 + '\n'
      if (f.path === 'tools/gm3-dispatch.mjs') boot = f.sha256
    }
    need(sha256(list) === m.treeSha256 && (!seal || (m.treeSha256 === seal.tree && boot === seal.boot)))
    return { root, version: m.version }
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
async function adopt(node: string, from: Pack, release: string, version: string, hashes: Hashes, target: string): Promise<void> {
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

export type Prepared = { ok: boolean; code?: string }
export async function prepareUpdate({ latest, folder, host, signal }: { latest: string; folder: string | null; host: OrcaWorkerApi['host']; signal?: AbortSignal }): Promise<Prepared> {
  let temp: string | null = null
  const go = (): void => { if (signal?.aborted) throw new Stop('stopped') }
  try {
    // everything that can be known before the download
    const pack = currentPack(folder), next = NUMBER.test(latest) ? parseVersion(latest) : null, target = path.join(path.dirname(pack.root), 'gmmp-v3-' + latest)
    if (!next || compareVersions(next, parseVersion(pack.version)!) <= 0) throw new Stop('pack-is-new')
    if (compareVersions(parseVersion(pack.version)!, FIRST_ADOPT) < 0) throw new Stop('pack-too-old')
    if (exists(target) || exists(target + '-LICENSE')) throw new Stop('target-exists')
    const command = wizardCommand(target, modesToOpen()), workspaceId = await shownWorkspace(host), node = await nodeProgram()
    if (!node) throw new Stop('no-node')
    await noOpenCards()
    const hashes = await askHashes(latest, signal), archive = await download(latest, signal)
    temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gmmp-update-')))
    unpack(archive, temp, latest)
    await noOpenCards() // a card can have started during the download
    go()
    await adopt(node, pack, path.join(temp, topFolder(latest)), latest, hashes, target)
    // the new pack is complete from here on; only the wizard is missing
    try {
      const { terminalId } = await host.call('terminal.create', { workspaceId, title: 'GMMP 설치 마법사', command })
      await host.call('terminal.focus', { terminalId }).catch(() => null)
    } catch {
      throw new Stop('wizard-not-opened')
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, code: signal?.aborted && !(error instanceof Stop && error.code === 'wizard-not-opened') ? 'stopped' : error instanceof Stop ? error.code : 'prepare-failed' }
  } finally {
    if (temp) {
      try {
        fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // a download that cannot be deleted now is only a leftover in the folder for temporary files
      }
    }
  }
}
