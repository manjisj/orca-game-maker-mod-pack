// What the worker needs from the config.json of an installed mode: the words that start it and its providers. No other file of the mode is read;
// project-skills.json holds names and paths of other projects and is never opened.
import fs from 'node:fs'
import path from 'node:path'

export type Mode = { modeId: string; name: string; trigger: string; dir: string; providers: { id: string; ai: string }[] }
const NAME = /^[a-z][a-z0-9-]{0,31}$/
const words = (v: unknown): string | null => (typeof v === 'string' && /^[^\u0000-\u001f\u007f\u2028\u2029-][^\u0000-\u001f\u007f\u2028\u2029]{0,59}$/.test(v.trim()) ? v.trim() : null)

/** The mode, or null when it is not an installed GMMP mode. */
export function readMode(orcaHome: string, modeId: string): Mode | null {
  if (!/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(modeId)) return null
  try {
    const dir = path.join(orcaHome, modeId), config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'))
    if (config.install.owner !== 'gmmp-v3' || config.mode.id !== modeId) return null
    const name = words(config.mode.displayName) ?? modeId
    const trigger = (Array.isArray(config.mode.triggers) ? config.mode.triggers.map(words).find(Boolean) : null) ?? name
    const providers = Object.entries((config.providers ?? {}) as Record<string, { agent?: unknown } | null>).filter(([id]) => NAME.test(id))
      .map(([id, p]) => ({ id, ai: typeof p?.agent === 'string' && NAME.test(p.agent) ? p.agent : id }))
    return { modeId, name, trigger, dir: dir.replace(/\\/g, '/'), providers }
  } catch {
    return null
  }
}
