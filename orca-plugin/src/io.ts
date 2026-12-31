// Every way out of the worker, in one object so that tests can replace it: programs, the clock, the environment and the home folder.
import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type Env = Record<string, string | undefined>
/** failed is null when the program ended by itself; code is then its exit code. */
export type RunResult = { code: number | null; stdout: string; failed: 'timeout' | 'too-large' | 'spawn' | null }
/** The part of a web answer that is used. */
export type Answer = { status: number; headers: { get(name: string): string | null }; body: AsyncIterable<Uint8Array> | null }

// these two would send a command to another computer; Windows reads the names without regard to letter case
const REMOTE = ['ORCA_ENVIRONMENT', 'ORCA_PAIRING_CODE']
export const childEnv = (env: Env): Env => Object.fromEntries(Object.entries(env).filter(([name]) => !REMOTE.includes(name.toUpperCase())))

/** Runs one program with fixed arguments and without a shell. Never throws and never tries again. started hears the process number, once and only when there is one. */
export function runFile(program: string, args: readonly string[], timeoutMs: number, started?: (pid: number) => void): Promise<RunResult> {
  return new Promise((resolve) => {
    try {
      const child = execFile(program, [...args], { shell: false, windowsHide: true, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16777216, env: childEnv(io.env()) }, (error, stdout) => {
        if (!error) return resolve({ code: 0, stdout, failed: null })
        if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return resolve({ code: null, stdout: '', failed: 'too-large' })
        if (error.killed) return resolve({ code: null, stdout: '', failed: 'timeout' })
        resolve(typeof error.code === 'number' ? { code: error.code, stdout, failed: null } : { code: null, stdout: '', failed: 'spawn' })
      })
      if (child.pid !== undefined) started?.(child.pid)
    } catch {
      resolve({ code: null, stdout: '', failed: 'spawn' })
    }
  })
}
const isFile = (file: string): boolean => {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

export const io = {
  run: runFile,
  // only release.ts and update-check.mjs ask, both with fixed addresses
  fetch: (address: string, options: object): Promise<Answer> => (globalThis as unknown as { fetch(address: string, options: object): Promise<Answer> }).fetch(address, options),
  isFile,
  env: (): Env => process.env,
  platform: (): string => process.platform,
  orcaHome: (): string => join(homedir(), '.orca'),
  now: (): Date => new Date(),
  sleep: (ms: number): Promise<void> => new Promise((resolve) => void setTimeout(resolve, ms))
}

/** The Orca program: next to the running Orca, else in its default place. Only an absolute local file counts, and ORCA_CLI_COMMAND is not read. */
export function orcaProgram(): string | null {
  const env = io.env(), windows = io.platform() === 'win32', end = windows ? '\\bin\\orca.exe' : '/bin/orca'
  const places = [env.ORCA_APP_RESOURCES_PATH, windows && env.LOCALAPPDATA ? env.LOCALAPPDATA + '\\Programs\\orca\\resources' : undefined]
  const good = (file: string) => (windows ? /^[A-Za-z]:[\\/]/ : /^\/(?!\/)/).test(file) && !/(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(file) && io.isFile(file)
  return places.flatMap((place) => (place ? [place + end] : [])).find(good) ?? null
}
/** Node 20 or later from PATH, for the programs of the pack. The worker itself can run in another program. */
export async function nodeProgram(): Promise<string | null> {
  const env = io.env(), windows = io.platform() === 'win32', name = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  for (const place of ((name && env[name]) || '').split(windows ? ';' : ':').map((p) => p.trim().replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, ''))) {
    const file = place + (windows ? '\\node.exe' : '/node')
    if (!(windows ? /^[A-Za-z]:[\\/]/ : /^\/(?!\/)/).test(file) || !io.isFile(file)) continue
    const run = await io.run(file, ['--version'], 5000)
    if (run.failed === null && run.code === 0 && Number(/^v(\d+)\./.exec(run.stdout)?.[1]) >= 20) return file
  }
  return null
}
