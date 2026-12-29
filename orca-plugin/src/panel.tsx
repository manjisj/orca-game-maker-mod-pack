// The GMMP panel. It only draws and asks: files, programs and messages are the business of the worker.
import {
  atom, Badge, Button, Callout, Card, Collapsible, EmptyState, Field, Grid, Heading, IconButton, Input, List, ListItem, on, plugin, read, RelativeTime, Row, Select,
  Separator, set, shell, Spinner, Stack, Switch, Tab, Tabs, Text, update, type PanelContext
} from 'orca'
import { ICONS, iconOf } from './icons.ts'
import { isNews, LIMITS, OFF, type Delivery, type NumberChanges, type NumberKey, type ProjectView, type SessionsView, type SessionView, type SettingsAnswer, type SettingsView, type TreeView, type VersionView, type WorkerView } from './protocol.ts'
import { aiName, DELIVERY, FIELD, kindName, NEEDS_PAGE, NOT_RECORDED_ONLY, OFF_REASON, PREPARED, saveProblem, statusName, versionLine, versionProblem } from './texts.ts'

type Note = { code: Delivery['code']; modeId: string; recording: boolean }
const view = atom<SessionsView | null>('view', null)
/** The requests whose last try got no answer. */
const lost = atom<string[]>('lost', [])
const tab = atom('tab', 'sessions', { persist: 'plugin' })
/** What the person opened or closed by hand, and the icon of each mode. Both stay in the storage of the plugin. */
const folds = atom<Record<string, boolean>>('folds', {}, { persist: 'storage' })
const icons = atom<Record<string, string>>('icons', {}, { persist: 'storage' })
const notes = atom<Record<string, Note>>('notes', {})
const sending = atom<Record<string, boolean>>('sending', {})
const settings = atom<SettingsView | null>('settings', null)
const chosen = atom<string | null>('chosen', null)
const drafts = atom<Record<string, string>>('drafts', {})
const problem = atom<{ code: string; field: NumberKey | null } | null>('problem', null)
const saved = atom('saved', false)
const version = atom<VersionView | null>('version', null)
const versionNote = atom<string | null>('versionNote', null)
/** The code of the last stop that only the release page helps with. */
const stoppedBy = atom<string | null>('stoppedBy', null)
const preparing = atom('preparing', false)
const folder = atom('folder', '')
const folderNote = atom<{ ok: boolean; text: string } | null>('folderNote', null)
const working = atom('working', false)

// ---------------- asking the worker ----------------
async function ask<T>(name: string, request: () => Promise<T>, then: (answer: T) => void): Promise<void> {
  let answered = true
  try {
    then(await request())
  } catch {
    answered = false
  }
  update(lost, (now) => [...now.filter((n) => n !== name), ...(answered ? [] : [name])])
}
const loadSessions = (event = false): Promise<void> => ask('sessions', () => plugin.request('sessions.read', { event }), (now) => set(view, now))
const loadVersion = (): Promise<void> => ask('version', () => plugin.request('version.read'), (now) => set(version, now))
function takeSettings(answer: SettingsAnswer): void {
  set(settings, answer.settings)
  set(problem, answer.code ? { code: answer.code, field: answer.field } : null)
}
async function openSettings(modeId: string): Promise<void> {
  set(chosen, modeId)
  set(drafts, {})
  set(saved, false)
  await ask('settings', () => plugin.request('settings.read', { modeId }), takeSettings)
}
/** The mode picked before, else the first one. */
const showSettings = (): void => {
  const first = read(chosen) ?? read(view)?.modes?.[0]?.modeId
  if (first) void openSettings(first)
}
async function change(request: () => Promise<SettingsAnswer>, done?: () => void): Promise<void> {
  if (read(working)) return
  set(working, true)
  set(saved, false)
  await ask('settings', request, (answer) => {
    takeSettings(answer)
    if (!answer.code) done?.()
  })
  set(working, false)
  await loadSessions()
}
const without = <T,>(record: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key))

async function choose(s: SessionView, modeId: string, open = false, recording = false): Promise<void> {
  if (!s.id || !s.ai || read(sending)[s.key]) return
  const choice = { id: s.id, ai: s.ai, modeId, open }
  update(sending, (now) => ({ ...now, [s.key]: true }))
  update(notes, (now) => without(now, s.key))
  await ask('sessions', () => (recording ? plugin.request('sessions.record', choice) : plugin.request('sessions.choose', choice, { timeoutMs: 60000 })), (done) => {
    update(notes, (now) => ({ ...now, [s.key]: { code: done.code, modeId, recording } }))
    if (done.view) set(view, done.view)
  })
  update(sending, (now) => without(now, s.key))
}

export function setup(ctx: PanelContext): void {
  const seen = new Map<string, string>()
  let waiting = false, again = false
  // The worker collects events for half a second. While it does, the panel remembers that something came and asks once more afterwards.
  const nudge = async (): Promise<void> => {
    if (waiting) {
      again = true
      return
    }
    waiting = true
    do {
      again = false
      await loadSessions(true)
    } while (again && !ctx.signal.aborted)
    waiting = false
  }
  ctx.subscriptions.push(
    plugin.on('sessions.changed', (now) => set(view, now)),
    on('agent.status.changed', (event) => { if (isNews(seen, event)) void nudge() }),
    on('workspace.changed', () => void nudge())
  )
  void loadSessions().then(() => { if (read(tab) === 'settings') showSettings() })
  void loadVersion()
}

// ---------------- sessions ----------------
const modeName = (modeId: string | null): string => read(view)?.modes?.find((m) => m.modeId === modeId)?.name ?? modeId ?? ''
const isOn = (s: SessionView): boolean => s.state === 'on'
const countOn = (trees: TreeView[]): number => trees.flatMap((t) => t.sessions).filter(isOn).length
/** A mode that is on, or a session the person should look at: its place in the list starts unfolded. */
const isNotable = (s: SessionView): boolean => s.state !== 'off' || s.coordinator > 0 || s.reason === 'provider-changed' || s.reason === 'session-changed'
const hasNotable = (trees: TreeView[]): boolean => trees.some((t) => t.sessions.some(isNotable))
const title = (s: SessionView): string => s.name ?? `${aiName(s.ai)} ${kindName(s.kind)}${s.id ? ' ' + s.id.slice(-4) : ''}`

function StateBadge({ s }: { s: SessionView }) {
  if (s.state === 'on') return <Badge tone="success">{`켜짐 · ${modeName(s.modeId)}`}</Badge>
  if (s.state === 'pending') return <Badge tone="accent">{`확인 대기 · ${modeName(s.modeId)}`}</Badge>
  return s.state === 'off' ? <Badge tone="neutral">꺼짐</Badge> : <Badge tone="warning">확인 불가</Badge>
}
function NoteLine({ s }: { s: SessionView }) {
  const note = read(notes)[s.key]
  if (!note) return null
  const { tone, text } = DELIVERY[note.code]
  return (
    <Stack gap="xs">
      <Text size="xs" tone={tone}>{note.recording && note.code === 'not-recorded' ? NOT_RECORDED_ONLY : text}</Text>
      {note.code === 'needs-open' ? <Button size="xs" icon="open-external" onPress={() => choose(s, note.modeId, true)}>열고 보내기</Button> : null}
    </Stack>
  )
}
function Session({ s }: { s: SessionView }) {
  const modes = read(view)?.modes ?? [], busy = read(sending)[s.key] === true, active = isOn(s), open = active || s.state === 'pending'
  const reason = s.state === 'off' && s.reason ? OFF_REASON[s.reason] : undefined
  return (
    <ListItem icon={active ? iconOf(read(icons)[s.modeId ?? '']) : undefined}>
      <Stack gap="xs">
        <Row gap="sm" justify="between" wrap>
          <Text weight={active ? 'semibold' : 'regular'} muted={s.state === 'off'}>{title(s)}</Text>
          <StateBadge s={s} />
        </Row>
        <Text size="xs" muted>{`${aiName(s.ai)} · ${statusName(s.status)} · ${kindName(s.kind)}`}</Text>
        {s.reason === 'provider-changed' && s.state === 'off' ? (
          <Callout tone="warning" icon="warning" title={OFF_REASON['provider-changed']}>
            <Button size="xs" disabled={busy || !modes.some((m) => m.modeId === s.modeId)} onPress={() => choose(s, s.modeId ?? OFF)}>다시 켜기</Button>
          </Callout>
        ) : reason ? <Text size="xs" muted>{reason}</Text> : null}
        {s.coordinator ? (
          <Callout tone="neutral" icon="info" title="기록 없음, GMMP 작업 중으로 보임">
            <Text size="xs">{`이 세션이 시작한 작업자 ${s.coordinator}개가 있습니다. 기록해도 메시지는 보내지 않습니다.`}</Text>
            <Button size="xs" disabled={busy} onPress={() => choose(s, 'gm3', false, true)}>기록하기</Button>
          </Callout>
        ) : null}
        <Select
          label={`${title(s)}의 모드`} labelHidden value={open && s.modeId ? s.modeId : OFF} disabled={!s.id || !s.ai || busy || s.state === 'unverifiable'}
          options={[{ value: OFF, label: '미선택' }, ...modes.map((m) => ({ value: m.modeId, label: m.name }))]} onChange={(modeId) => choose(s, modeId)}
        />
        {busy ? <Text size="xs" muted>전달하는 중입니다</Text> : <NoteLine s={s} />}
      </Stack>
    </ListItem>
  )
}
/** A part of the list that keeps the state the person gave it. */
function Fold({ id, name, note, open, children }: { id: string; name: string; note: string; open: boolean; children?: unknown }) {
  // old entries of closed worktrees do not pile up
  const keep = (now: Record<string, boolean>, value: boolean) => Object.fromEntries([...Object.entries(without(now, id)).slice(-199), [id, value]])
  return <Collapsible title={name} description={note} open={read(folds)[id] ?? open} onChange={(value) => update(folds, (now) => keep(now, value))}>{children as never}</Collapsible>
}
function Workers({ id, workers }: { id: string; workers: WorkerView[] }) {
  if (!workers.length) return null
  return (
    <Fold id={'workers-' + id} name={`작업자 ${workers.length}개`} note="카드를 맡은 세션이라 모드를 고르지 않습니다" open={false}>
      <List label="작업자">{workers.map((w) => <ListItem key={w.key}><Text size="xs" muted>{`${aiName(w.ai)} · ${statusName(w.status)}`}</Text></ListItem>)}</List>
    </Fold>
  )
}
const Project = ({ project }: { project: ProjectView }) => (
  <Fold id={project.key} name={project.name} note={`켜짐 ${countOn(project.trees)}`} open={hasNotable(project.trees)}>
    <Stack gap="sm">
      {project.trees.map((t) => (
        <Fold key={t.key} id={t.key} name={t.name} note={`켜짐 ${countOn([t])}, 세션 ${t.sessions.length}`} open={hasNotable([t])}>
          <Stack gap="sm">
            {t.sessions.length ? <List label={`${t.name}의 세션`}>{t.sessions.map((s) => <Session key={s.key} s={s} />)}</List> : null}
            <Workers id={t.key} workers={t.workers} />
          </Stack>
        </Fold>
      ))}
    </Stack>
  </Fold>
)
function Sessions({ now }: { now: SessionsView }) {
  if (!now.complete) return (
    <Callout tone="warning" icon="warning" title="세션 목록을 확인할 수 없습니다">
      <Text>Orca가 목록 전체를 주지 않아 켜짐 여부를 표시하지 않습니다. 잠시 뒤 새로 고치세요.</Text>
    </Callout>
  )
  if (!now.projects.length) return <EmptyState icon="agent" title="열린 세션이 없습니다" description="Orca에서 AI 세션을 열면 여기에 나옵니다." />
  const chats = now.projects.flatMap((p) => p.trees).flatMap((t) => t.sessions).some((s) => s.kind === 'chat' && isOn(s))
  return (
    <Stack gap="sm">
      {now.projects.map((project) => <Project key={project.key} project={project} />)}
      {chats ? <Text size="xs" muted>채팅에서 /clear로 대화를 비우면 여기에는 켜짐으로 남습니다. 비웠다면 미선택으로 바꾼 뒤 다시 켜세요. 제공자를 바꾸면 첫 답변이 끝난 뒤에 꺼짐으로 바뀝니다.</Text> : null}
    </Stack>
  )
}

// ---------------- settings ----------------
const LEVELS = ['1단계', '2단계', '3단계'] as const
const slots = (key: NumberKey): string[] => (key === 'levels' ? LEVELS.map((_, i) => `levels.${i}`) : [key])
const savedText = (s: SettingsView, key: NumberKey, i: number): string => String(key === 'levels' ? s.values.levels[i] : s.values[key])
function Numbers({ s, fields }: { s: SettingsView; fields: NumberKey[] }) {
  const typed = read(drafts), wrong = read(problem)
  const type = (slot: string) => (value: string) => {
    set(saved, false)
    update(drafts, (now) => ({ ...now, [slot]: value }))
  }
  const save = (changes: NumberChanges, used: NumberKey[]) => change(() => plugin.request('settings.save', { modeId: s.modeId, revision: s.revision, changes }), () => {
    set(saved, true)
    update(drafts, (now) => Object.fromEntries(Object.entries(now).filter(([slot]) => !used.some((key) => slots(key).includes(slot)))))
  })
  const edited = fields.filter((key) => slots(key).some((slot, i) => typed[slot] !== undefined && typed[slot] !== savedText(s, key, i)))
  const all = (): NumberChanges => Object.fromEntries(edited.map((key) => {
    const texts = slots(key).map((slot, i) => typed[slot] ?? savedText(s, key, i))
    return [key, key === 'levels' ? texts : texts[0]!]
  }))
  return (
    <Stack gap="md">
      {fields.map((key) => {
        const bad = wrong?.field === key
        return (
          <Field key={key} label={FIELD[key].label} description={FIELD[key].help} error={bad ? saveProblem(wrong.code) : undefined}>
            <Row gap="sm" wrap>
              {slots(key).map((slot, i) => (
                <Input key={slot} label={key === 'levels' ? `${LEVELS[i]} 기준` : FIELD[key].label} labelHidden={key !== 'levels'} value={typed[slot] ?? savedText(s, key, i)} maxLength={3} invalid={bad} disabled={read(working)} onChange={type(slot)} />
              ))}
              {s.changed.includes(key) ? <Button size="xs" variant="ghost" disabled={read(working)} tooltip={`기본값으로 되돌리기: ${FIELD[key].label}`} onPress={() => save({ [key]: null }, [key])}>기본값으로</Button> : null}
            </Row>
          </Field>
        )
      })}
      <Row gap="sm">
        <Button icon="check" disabled={!edited.length || read(working)} onPress={() => save(all(), edited)}>숫자 저장</Button>
        {read(saved) ? <Text size="xs" tone="success">저장했습니다. 다음 새 배정부터 적용됩니다.</Text> : null}
      </Row>
    </Stack>
  )
}
function Providers({ s }: { s: SettingsView }) {
  const cards = read(view)?.cards ?? {}
  return (
    <Stack gap="sm">
      <Text size="xs" muted>끄면 새 배정에만 적용됩니다. 하던 작업은 멈추지 않습니다.</Text>
      {s.providers.map((p) => (
        <Stack key={p.id} gap="xs">
          <Row gap="sm" justify="between">
            <Switch label={aiName(p.id)} checked={p.on} disabled={read(working)} onChange={(next) => change(() => plugin.request('settings.provider', { modeId: s.modeId, revision: s.revision, provider: p.id, on: next }))} />
            <Badge tone={p.on ? 'success' : 'neutral'}>{p.on ? '새 배정 가능' : '새 배정 안 함'}</Badge>
          </Row>
          {!p.on && s.guarded && cards[p.ai] ? <Text size="xs" tone="warning">{`끈 뒤에도 진행 중인 카드 ${cards[p.ai]}개`}</Text> : null}
        </Stack>
      ))}
    </Stack>
  )
}
function IconChoice({ modeId }: { modeId: string }) {
  const now = iconOf(read(icons)[modeId])
  return (
    <Stack gap="sm">
      <Text size="xs" muted>{`켜진 세션 옆에 나오는 그림입니다. 지금: ${now}`}</Text>
      <Grid columns={6} gap="xs">
        {ICONS.map((name) => <IconButton key={name} icon={name} label={name === now ? `${name} (선택됨)` : name} size="sm" variant={name === now ? 'solid' : 'ghost'} onPress={() => update(icons, (all) => ({ ...all, [modeId]: name }))} />)}
      </Grid>
    </Stack>
  )
}
/** Only without gm3: the guide of an installed gm3 names its own pack. */
function PackFolder() {
  const v = read(version), note = read(folderNote)
  if (!v || v.pack === 'gm3') return null
  const save = (path: string) => ask('version', () => plugin.request('version.folder', { path }), (answer) => {
    set(version, answer.version)
    set(folderNote, answer.code ? { ok: false, text: versionProblem(answer.code) } : { ok: true, text: path.trim() ? '저장했습니다.' : '지웠습니다.' })
    if (!answer.code) set(folder, '')
  })
  return (
    <Card title="GMMP 팩 폴더">
      <Stack gap="sm">
        <Text size="xs" muted>{v.folder ? `업데이트에 쓰는 팩: ${v.folder}` : 'gm3가 없어 팩의 위치를 알 수 없습니다. 업데이트하려면 지금 쓰는 팩 폴더를 지정하세요.'}</Text>
        <Field label="팩 폴더의 전체 경로" description="manifest.json이 있는 폴더" error={note && !note.ok ? note.text : undefined}>
          <Input label="팩 폴더의 전체 경로" labelHidden value={read(folder)} maxLength={400} invalid={Boolean(note && !note.ok)} onChange={(value) => set(folder, value)} />
        </Field>
        <Row gap="sm" wrap>
          <Button size="xs" icon="check" disabled={!read(folder).trim()} onPress={() => save(read(folder))}>폴더 저장</Button>
          {v.folder ? <Button size="xs" variant="ghost" onPress={() => save('')}>지정 지우기</Button> : null}
          {note?.ok ? <Text size="xs" tone="success">{note.text}</Text> : null}
        </Row>
      </Stack>
    </Card>
  )
}
function Settings({ now }: { now: SessionsView }) {
  const s = read(settings), wrong = read(problem), modes = now.modes ?? []
  if (!modes.length) return (
    <Stack gap="md">
      <EmptyState icon="settings" title="설치된 GMMP 모드가 없습니다" description="GMMP 설치 마법사로 모드를 설치하면 여기에서 조절할 수 있습니다." />
      <PackFolder />
    </Stack>
  )
  const picker = modes.length > 1 ? <Select label="모드" value={read(chosen) ?? undefined} options={modes.map((m) => ({ value: m.modeId, label: m.name }))} onChange={openSettings} /> : null
  if (!s) return <Stack gap="md">{picker}{wrong ? <Callout tone="warning" title={saveProblem(wrong.code)} /> : <Spinner label="설정을 읽는 중" />}</Stack>
  return (
    <Stack gap="md">
      {picker ?? <Heading level={3}>{s.name}</Heading>}
      {s.guarded ? null : <Callout tone="neutral" icon="info" title="이 모드는 안내 문구로 적용됩니다"><Text size="xs">숫자와 스위치를 조율 세션이 읽고 따릅니다. 프로그램으로 막는 것은 gm3 모드만 됩니다.</Text></Callout>}
      {wrong && !wrong.field ? <Callout tone="warning" icon="warning" title={saveProblem(wrong.code)} /> : null}
      {s.message ? (
        <Callout tone="danger" icon="error" title="설정 파일을 쓸 수 없습니다">
          <Text>{s.message}</Text>
          {s.status === 'corrupt' ? (
            <Stack gap="xs">
              <Text size="xs">손상된 파일은 이름을 바꿔 옆에 남깁니다.</Text>
              <Button tone="danger" disabled={read(working)} onPress={() => change(() => plugin.request('settings.reset', { modeId: s.modeId }))}>기본값으로 되돌리기</Button>
            </Stack>
          ) : null}
        </Callout>
      ) : (
        <Stack gap="md">
          <Card title="숫자 기준"><Numbers s={s} fields={Object.keys(LIMITS) as NumberKey[]} /></Card>
          <Card title="제공자"><Providers s={s} /></Card>
        </Stack>
      )}
      <Card title="아이콘"><IconChoice modeId={s.modeId} /></Card>
      <PackFolder />
    </Stack>
  )
}

// ---------------- the whole panel ----------------
function Alerts({ now }: { now: SessionsView }) {
  if (!now.alerts.length && (now.registry === 'ok' || now.registry === 'absent')) return null
  return (
    <Stack gap="sm">
      {now.alerts.map(({ modeId, kind }) => (
        <Callout key={modeId} tone={kind === 'all-off' ? 'warning' : 'danger'} icon="warning" title={kind === 'all-off' ? `${modeName(modeId)}: 모든 제공자가 꺼져 있습니다` : `${modeName(modeId)}: 설정 파일을 쓸 수 없습니다`}>
          <Text size="xs">{kind === 'all-off' ? '새 배정을 모두 멈췄습니다. 하던 작업은 계속합니다.' : '새 배정을 멈췄습니다. 하던 작업의 확인은 계속합니다. 설정 탭에서 확인하세요.'}</Text>
        </Callout>
      ))}
      {now.registry === 'corrupt' || now.registry === 'newer-schema' ? (
        <Callout tone="danger" icon="error" title="세션 기록부를 읽을 수 없습니다">
          <Text size="xs">{now.registry === 'corrupt' ? '켜짐 여부를 알 수 없습니다. 되돌리면 모든 세션이 꺼짐으로 시작하고, 손상된 파일은 이름을 바꿔 옆에 남깁니다.' : '더 새로운 GMMP가 저장한 기록부입니다. GMMP를 업데이트하세요.'}</Text>
          {now.registry === 'corrupt' ? <Button tone="danger" size="xs" onPress={() => ask('sessions', () => plugin.request('sessions.reset'), (done) => { if (done.view) set(view, done.view) })}>기록부 되돌리기</Button> : null}
        </Callout>
      ) : null}
    </Stack>
  )
}
function VersionBar() {
  const v = read(version), note = read(versionNote), stop = read(stoppedBy), busy = read(preparing)
  if (!v) return null
  const run = async (request: 'version.check' | 'version.prepare') => {
    if (read(preparing)) return
    set(preparing, request === 'version.prepare')
    set(versionNote, null)
    set(stoppedBy, null)
    await ask('version', () => plugin.request(request, undefined, { timeoutMs: 120000 }), (answer) => {
      set(version, answer.version)
      set(stoppedBy, answer.code && NEEDS_PAGE.includes(answer.code) ? answer.code : null)
      set(versionNote, answer.code ? versionProblem(answer.code) : request === 'version.prepare' ? PREPARED : null)
    })
    set(preparing, false)
  }
  const offer = v.state === 'available' || v.state === 'major'
  return (
    <Stack gap="xs">
      <Separator />
      <Row gap="sm" justify="between" wrap>
        <Text size="xs">{`현재 ${v.current} · ${versionLine(v)}`}</Text>
        {offer ? <Badge tone="accent">업데이트 있음</Badge> : null}
      </Row>
      <Row gap="sm" wrap>
        <Button size="xs" variant="outline" disabled={!v.canCheck || busy} onPress={() => run('version.check')}>새 버전 확인</Button>
        {offer && !stop ? <Button size="xs" icon="download" disabled={!v.canPrepare || busy} onPress={() => run('version.prepare')}>업데이트 준비</Button> : null}
        {offer && stop ? <Button size="xs" icon="open-external" onPress={() => void shell.openExternal(v.page).catch(() => set(versionNote, `릴리스 페이지를 열지 못했습니다. 주소: ${v.page}`))}>릴리스 페이지 열기</Button> : null}
        {v.checkedAt ? <Text size="xs" muted>확인: <RelativeTime at={v.checkedAt} /></Text> : null}
      </Row>
      {offer ? <Text size="xs" muted>진행 중 카드가 없을 때만 업데이트할 수 있습니다. 설치는 마법사에서 직접 승인합니다.</Text> : null}
      {offer && v.pack === 'none' ? <Text size="xs" tone="warning">지금 쓰는 팩의 위치를 모릅니다. 설정 탭에서 GMMP 팩 폴더를 지정하세요.</Text> : null}
      {busy ? <Text size="xs" muted>새 팩을 내려받아 확인하는 중입니다. 지금 팩은 바뀌지 않습니다.</Text> : null}
      {note ? <Text size="xs">{note}</Text> : null}
    </Stack>
  )
}
export default function Panel() {
  const now = read(view)
  const pick = (next: string) => {
    set(tab, next)
    if (next === 'settings') showSettings()
  }
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading level={2}>GMMP</Heading>
        <IconButton icon="refresh" label="새로 고침" onPress={() => loadSessions()} />
      </Row>
      {read(lost).length ? <Callout tone="danger" icon="error" title="플러그인 작업자가 답하지 않았습니다"><Text size="xs">화면의 내용이 오래됐을 수 있습니다. 새로 고침을 눌러 주세요.</Text></Callout> : null}
      {now ? <Alerts now={now} /> : null}
      <Tabs label="GMMP 화면" value={read(tab)} onChange={pick}>
        <Tab value="sessions" label="세션">{now ? <Sessions now={now} /> : read(lost).length ? null : <Spinner label="세션을 읽는 중" />}</Tab>
        <Tab value="settings" label="설정">{now ? <Settings now={now} /> : read(lost).length ? null : <Spinner label="설정을 읽는 중" />}</Tab>
      </Tabs>
      <VersionBar />
    </Stack>
  )
}
