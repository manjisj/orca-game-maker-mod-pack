// The worker of the GMMP panel. It holds no state that matters: Orca stops an idle worker and starts it again. What must last is in the files of
// mode-runtime.mjs and in the storage of the plugin. Nothing is written to the plugin log.
import type { OrcaWorkerApi } from 'orca/worker'
import { resetCorruptSessions } from './runtime.ts'
import { io } from './io.ts'
import { askOrca, hasOpenRows, selectTarget, viewOf, wizardTargets } from './sessions.ts'
import { deliver, quietSync, record } from './deliver.ts'
import { readSettings, resetSettings, saveNumbers, switchProvider } from './settings.ts'
import { dropPreview, prepareUpdate, sweepLeftovers } from './update.ts'
import { checkLatest } from './update-check.mjs'
import { apply, cancel, checkVersion, hooks, listModes, openVersion, page, prepareVersion, preview, saveFolder, wizard } from './update-seam.ts'
import { isNews, type Delivery, type DeliveryCode, type SessionsView } from './protocol.ts'

export { io, hooks, preview, sweepLeftovers }
const latestRelease = checkLatest as unknown as (ask: { current: string; transport: typeof io.fetch }) => Promise<{ state: string; latest?: string }>
/** Status events are collected for this long and then answered with one new list. */
export const COLLECT_MS = 500

export default function activate(orca: OrcaWorkerApi): void {
  hooks.checkUpdate = ({ current }) => latestRelease({ current, transport: io.fetch })
  hooks.prepareUpdate = ({ latest }, { folder, signal }) => prepareUpdate({ latest, folder, host: orca.host, store: orca.storage, signal })
  sweepLeftovers()
  let asked = 0
  let newest: { n: number; view: SessionsView } | null = null
  let collecting: Promise<SessionsView> | null = null
  const seen = new Map<string, string>(), sending = new Set<string>()

  /** Asks Orca once. Two questions can overtake each other; the answer is always the one that was asked last. */
  const refresh = async (): Promise<SessionsView> => {
    const n = ++asked, list = await askOrca()
    let now = viewOf(list)
    // a mode that ended has to be written down, or it would come back by itself
    for (let tries = 0; now.unsaved && tries < 3; tries++) {
      await io.sleep(COLLECT_MS)
      now = viewOf(list)
    }
    if (!newest || n > newest.n) newest = { n, view: now.view }
    return newest.view
  }
  /** Everything that asks within COLLECT_MS shares one new list. */
  const collect = (): Promise<SessionsView> =>
    (collecting ??= io.sleep(COLLECT_MS).then(() => {
      collecting = null
      return refresh()
    }))
  // An idle worker is woken by every status event. Without a mode that is on or waiting there is nothing to watch, and Orca is not asked.
  const watch = async (): Promise<void> => {
    if (hasOpenRows()) orca.panels.post('sessions.changed', await collect())
  }
  orca.events.on('agent.status.changed', (event) => (isNews(seen, event) ? watch() : undefined))
  orca.events.on('workspace.changed', watch)

  /** One message at a time for each session: a second press while the first is on its way sends nothing. */
  const once = async (input: unknown, act: () => Promise<DeliveryCode>): Promise<Delivery> => {
    const id = String((input as { id?: unknown } | null)?.id)
    if (sending.has(id)) return { code: 'in-progress', view: null }
    sending.add(id)
    try {
      const code = await act()
      return { code, view: await refresh() }
    } finally {
      sending.delete(id)
    }
  }
  orca.panels.handle('sessions.read', (input) => (input?.event === true ? collect() : refresh()))
  orca.panels.handle('sessions.choose', (input) => once(input, () => deliver(orca.host, input)))
  orca.panels.handle('sessions.record', (input) => once(input, () => record(input)))
  orca.panels.handle('sessions.quietSync', (input) => once(input, () => quietSync(input)))
  orca.panels.handle('sessions.reset', async () => {
    const done = resetCorruptSessions({ orcaHome: io.orcaHome(), now: io.now() })
    return { code: done.ok ? ('recorded' as const) : ('registry' as const), view: await refresh() }
  })

  orca.panels.handle('settings.read', (input) => readSettings(input))
  orca.panels.handle('settings.save', (input) => saveNumbers(input))
  orca.panels.handle('settings.provider', (input) => switchProvider(input))
  orca.panels.handle('settings.reset', (input) => resetSettings(input))

  orca.panels.handle('version.read', () => openVersion(orca.storage))
  orca.panels.handle('version.check', () => checkVersion(orca.storage))
  orca.panels.handle('version.prepare', (_, context) => prepareVersion(orca.storage, context?.signal))
  orca.panels.handle('version.folder', (input) => saveFolder(orca.storage, input))

  orca.panels.handle('modes.list', () => listModes(orca.storage))
  orca.panels.handle('wizard.targets', async () => (await wizardTargets(orca.host, orca.storage)).view)
  orca.panels.handle('wizard.selectTarget', (input) => selectTarget(orca.host, orca.storage, input))
  orca.panels.handle('wizard.open', (input) => wizard(orca.storage, orca.host, input))
  orca.panels.handle('update.directPreview', (input, context) => preview(orca.storage, input, context?.signal))
  orca.panels.handle('update.directPage', (input) => page(input))
  orca.panels.handle('update.directApply', (input) => apply(input))
  orca.panels.handle('update.directCancel', (input) => cancel(input))
}
/** Orca stops the worker: a plan that nobody approved goes with it. An installation that runs keeps its files; the next start looks after them. */
export const deactivate = (): void => dropPreview()
