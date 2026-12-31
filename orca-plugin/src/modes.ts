// What the worker needs from the config.json of an installed mode: the words that start it and its providers. No other file of the mode is read;
// project-skills.json holds names and paths of other projects and is never opened.
import fs from 'node:fs'
import path from 'node:path'
import type { ModesView } from './protocol.ts'
import { listInstalledModes } from './runtime.ts'
import { compareVersions, parseVersion } from './update-check.mjs'

/** packVersion is null when it is no version or when config.json is a link; such a mode is never updated and gets no settings that need a version. */
export type Mode = { modeId: string; name: string; trigger: string; dir: string; packVersion: string | null; providers: { id: string; ai: string }[] }
const NAME = /^[a-z][a-z0-9-]{0,31}$/
const words = (v: unknown): string | null => (typeof v === 'string' && /^[^\u0000-\u001f\u007f\u2028\u2029-][^\u0000-\u001f\u007f\u2028\u2029]{0,59}$/.test(v.trim()) ? v.trim() : null)

/** The mode, or null when it is not an installed GMMP mode. */
export function readMode(orcaHome: string, modeId: string): Mode | null {
  if (!/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(modeId)) return null
  try {
    const dir = path.join(orcaHome, modeId), file = path.join(dir, 'config.json'), config = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (config.install.owner !== 'gmmp-v3' || config.mode.id !== modeId) return null
    const name = words(config.mode.displayName) ?? modeId
    const trigger = (Array.isArray(config.mode.triggers) ? config.mode.triggers.map(words).find(Boolean) : null) ?? name
    const providers = Object.entries((config.providers ?? {}) as Record<string, { agent?: unknown } | null>).filter(([id]) => NAME.test(id))
      .map(([id, p]) => ({ id, ai: typeof p?.agent === 'string' && NAME.test(p.agent) ? p.agent : id }))
    const packVersion = typeof config.packVersion === 'string' && parseVersion(config.packVersion) && fs.lstatSync(file).isFile() ? config.packVersion : null
    return { modeId, name, trigger, dir: dir.replace(/\\/g, '/'), packVersion, providers }
  } catch {
    return null
  }
}

/** a is a lower version than b. Something that is no version is neither lower nor higher. */
export function isOlder(a: string | null, b: string | null): boolean {
  const x = parseVersion(a), y = parseVersion(b)
  return Boolean(x && y) && compareVersions(x!, y!) < 0
}
/** Every installed mode with its version. known: the versions that can be had (this plugin, the last check, packs on this computer). */
export function installedModes(orcaHome: string, known: readonly (string | null)[]): ModesView {
  const target = known.reduce<string | null>((best, v) => (v && parseVersion(v) && (best === null || isOlder(best, v)) ? v : best), null)
  return { modes: listInstalledModes(orcaHome)?.map(({ modeId, packVersion }) => ({ modeId, name: readMode(orcaHome, modeId)?.name ?? modeId, packVersion, target, outdated: isOlder(packVersion, target) })) ?? null }
}
