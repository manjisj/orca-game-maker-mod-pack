// The only file that reaches the internet: one question about the latest GMMP release and one download of it, both at fixed addresses. Nothing about the
// person, this computer or its projects is sent. What arrives is only unpacked here; build-pack.mjs of the current pack decides whether it is the release.
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { MAX_BODY, RELEASE_API } from './update-check.mjs'
import { io, type Answer } from './io.ts'

/** Ends the preparation with a code the panel has a sentence for. */
export class Stop extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}
const NAME = 'orca-game-maker-mod-pack', OWNER = 'manjisj', MAX_ARCHIVE = 33554432, MAX_FILES = 134217728
export const topFolder = (version: string): string => `${NAME}-${version}`

async function get(address: string, ms: number, signal: AbortSignal | undefined, more: object = {}): Promise<Answer> {
  try {
    return await io.fetch(address, { method: 'GET', redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]), headers: { 'User-Agent': 'gmmp-v3', ...more } })
  } catch {
    throw new Stop('network')
  }
}
async function bytes(answer: Answer, limit: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for await (const part of answer.body ?? []) {
      size += part.length
      if (size > limit) break
      parts.push(part)
    }
  } catch {
    throw new Stop('network')
  }
  if (!size || size > limit) throw new Stop('bad-release')
  return Buffer.concat(parts)
}

export type Hashes = { manifest: string; tree: string }
/** The two hashes from the text of the release page. A page without exactly one pair is never guessed at. */
export async function askHashes(version: string, signal?: AbortSignal): Promise<Hashes> {
  const answer = await get(RELEASE_API, 10000, signal, { Accept: 'application/vnd.github+json' })
  if (answer.status !== 200) throw new Stop('network')
  let release: { tag_name?: unknown; draft?: unknown; prerelease?: unknown; body?: unknown } | null = null
  try {
    release = JSON.parse(new TextDecoder().decode(await bytes(answer, MAX_BODY)))
  } catch (error) {
    if (error instanceof Stop) throw error
  }
  if (!release || release.draft !== false || release.prerelease !== false || typeof release.tag_name !== 'string') throw new Stop('bad-release')
  if (release.tag_name !== 'v' + version) throw new Stop('release-changed')
  const text = typeof release.body === 'string' ? release.body : ''
  const one = (line: RegExp): string => {
    const found = [...text.matchAll(line)]
    if (found.length !== 1) throw new Stop('no-hashes')
    return found[0]![1]!
  }
  return { manifest: one(/^manifest\.json SHA-256 ([a-f0-9]{64})$/gm), tree: one(/^treeSha256 ([a-f0-9]{64})$/gm) }
}

/** The source archive of the release tag. GitHub answers with its download host; no other address is followed. */
export async function download(version: string, signal?: AbortSignal): Promise<Uint8Array> {
  const first = await get(`https://github.com/${OWNER}/${NAME}/archive/refs/tags/v${version}.tar.gz`, 10000, signal)
  const next = `https://codeload.github.com/${OWNER}/${NAME}/tar.gz/refs/tags/v${version}`
  if (first.status !== 302 || first.headers.get('location') !== next) throw new Stop('network')
  const answer = await get(next, 30000, signal)
  if (answer.status !== 200) throw new Stop('network')
  return bytes(answer, MAX_ARCHIVE)
}

// Windows gives these names, and a dot or blank at the end, a meaning of their own
const PART = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))[A-Za-z0-9_-][A-Za-z0-9._-]*$/i
/** Writes the plain files of the archive below `into`. Links, devices, names that lead elsewhere and repeated names end it; names that start with a dot
 *  belong to the public repository, not to the pack, and are left out. */
export function unpack(archive: Uint8Array, into: string, version: string): number {
  const bad = (): Stop => new Stop('bad-release'), top = topFolder(version)
  let tar: Uint8Array
  try {
    tar = gunzipSync(archive, { maxOutputLength: MAX_FILES })
  } catch {
    throw bad()
  }
  if (tar.length > MAX_FILES) throw bad()
  const text = (from: number, length: number): string => {
    const part = tar.subarray(from, from + length), end = part.indexOf(0)
    return new TextDecoder().decode(end < 0 ? part : part.subarray(0, end))
  }
  const number = (from: number, length: number): number => {
    const digits = text(from, length).trim()
    if (!/^[0-7]{1,11}$/.test(digits)) throw bad()
    return parseInt(digits, 8)
  }
  let at = 0, count = 0, long: string | null = null
  while (at + 512 <= tar.length && tar[at] !== 0) {
    const size = number(at + 124, 12), kind = String.fromCharCode(tar[at + 156]!), data = at + 512, prefix = text(at + 345, 155)
    let sum = 0
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : tar[at + i]!
    if (sum !== number(at + 148, 8) || data + size > tar.length) throw bad()
    const name = long ?? (prefix ? prefix + '/' : '') + text(at, 100)
    at = data + Math.ceil(size / 512) * 512
    if (kind === 'g') continue // a note of Git about the whole archive
    if (kind === 'x') {
      long = /(?:^|\n)\d+ path=([^\n]+)\n/.exec(new TextDecoder().decode(tar.subarray(data, data + size)))?.[1] ?? null
      continue
    }
    long = null
    const [first, ...rest] = name.replace(/\/$/, '').split('/')
    if (first !== top) throw bad()
    if (kind === '5') continue
    if ((kind !== '0' && kind !== '\u0000') || !rest.length) throw bad()
    if (rest.some((part) => part.startsWith('.') && !/^\.+$/.test(part))) continue
    if (!rest.every((part) => PART.test(part) && !part.endsWith('.')) || ++count > 2000) throw bad()
    const file = path.join(into, top, ...rest)
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, tar.subarray(data, data + size), { flag: 'wx' })
    } catch {
      throw new Stop('unpack-failed')
    }
  }
  if (!count) throw bad()
  return count
}
