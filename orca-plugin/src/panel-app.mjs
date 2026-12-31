// The GMMP panel in the page of Orca. It draws and asks; files, programs and messages are the business of the worker. Everything that comes from outside is
// put on the page as text (textContent), never as markup, so a session or project can have any name.
import { icon } from './panel-icons.mjs'
import {
  ACTION, actionsFor, activeIn, ADVANCED, aiName, badgeText, buildTree, deliveryNote, directStep, FALLBACK, FIELD, foldWith, IDLE, isNews, isReleaseLink, isWhole, kindName, NEEDS_PAGE, OFF, OFF_REASON, planText, PREPARED, PRESETS, presetsOf,
  readDrafts, savedText, saveProblem, sessionTitle, slotsOf, STATE, statusName, sumOf, targetGroups, targetValue, versionLine, versionProblem, WIZARD_OPENED
} from './panel-state.mjs'

const orca = window.orca, root = document.getElementById('app')
/** Orca waits this long at most for one answer. A plan, an installation and a download need it. */
const LONG = { timeoutMs: 120000 }
const TABS = [['sessions', '세션'], ['modes', '모드'], ['settings', '설정']]
const now = {
  tab: 'sessions', view: null, lost: [], folds: {}, notes: {}, sending: {}, picks: {},
  settings: null, chosen: null, drafts: {}, problem: null, saved: false, working: false, advanced: false, wholePlan: false,
  modes: null, targets: null, targetNote: null, wizardNote: null, opening: false, direct: IDLE,
  version: null, versionNote: null, stoppedBy: null, checking: false, preparing: false, folder: '', folderNote: null
}

// ---------------- the page ----------------
/** One element. text and children only ever become text or elements; on holds the listeners. */
function h(tag, { on = {}, text, key, ...attributes } = {}, ...children) {
  const el = document.createElement(tag)
  for (const [name, value] of Object.entries(attributes)) {
    if (name.startsWith('aria-') && typeof value === 'boolean') el.setAttribute(name, String(value))
    else if (value === true) el.setAttribute(name, '')
    else if (value !== false && value !== null && value !== undefined) el.setAttribute(name, String(value))
  }
  if (key) el.dataset.key = key
  if (text !== undefined) el.textContent = text
  for (const [name, act] of Object.entries(on)) el.addEventListener(name, act)
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false))
  return el
}
const line = (text, look = 'small quiet') => h('p', { class: look, text })
const button = (key, label, act, { look = '', mark, disabled = false, ...more } = {}) => h('button', { type: 'button', key, class: look || null, disabled, on: { click: act }, ...more }, mark ? icon(mark) : null, h('span', { text: label }))
const badge = (text, look = '') => h('span', { class: `badge ${look}`.trim(), text })
const note = (tone, title, ...children) => h('section', { class: `note ${tone}`, role: tone === 'danger' ? 'alert' : null }, icon(tone === 'neutral' ? 'layers' : 'alert'), h('div', { class: 'stack tight grow' }, h('p', { class: 'name', text: title }), ...children))
const heading = (mark, text, ...more) => h('div', { class: 'row spread wrap' }, h('div', { class: 'row grow' }, icon(mark), h('h2', { text })), ...more)

let planned = false, composing = false, late = false
/** Draws once after everything that happens now. While a person composes a letter, the page waits: a new input would lose it. */
function draw() {
  if (composing) {
    late = true
    return
  }
  if (planned) return
  planned = true
  queueMicrotask(() => {
    planned = false
    const active = document.activeElement, key = root.contains(active) ? active.dataset.key : null, marks = active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] : null
    root.replaceChildren(...page().filter(Boolean))
    if (!key) return
    const again = [...root.querySelectorAll('[data-key]')].find((el) => el.dataset.key === key)
    again?.focus({ preventScroll: true })
    if (marks && again instanceof HTMLInputElement) again.setSelectionRange(...marks)
  })
}
const put = (more) => {
  Object.assign(now, more)
  draw()
}
document.addEventListener('compositionstart', () => { composing = true })
document.addEventListener('compositionend', () => {
  composing = false
  if (late) {
    late = false
    draw()
  }
})

// ---------------- asking the worker ----------------
/** The answer of the worker, or undefined when there was none; the top of the page then says that it may be out of date. */
async function ask(name, input, options) {
  const area = name.split('.')[0]
  try {
    const answer = await orca.plugin.request(name, input, options)
    put({ lost: now.lost.filter((n) => n !== area) })
    return answer
  } catch {
    put({ lost: [...now.lost.filter((n) => n !== area), area] })
    return undefined
  }
}
const keep = (key, value) => void orca.storage.set(key, value).catch(() => {})
async function loadSessions(event = false) {
  const view = await ask('sessions.read', { event })
  if (view) put({ view })
}
async function loadModes() {
  const [modes, targets] = await Promise.all([ask('modes.list'), ask('wizard.targets')])
  put({ ...(modes ? { modes: modes.modes ?? [] } : {}), ...(targets ? { targets } : {}) })
}
async function loadVersion() {
  const version = await ask('version.read')
  if (version) put({ version })
}
const takeSettings = (answer) => put({ settings: answer.settings, problem: answer.code ? { code: answer.code, field: answer.field } : null })
async function openSettings(modeId) {
  put({ chosen: modeId, drafts: {}, saved: false })
  const answer = await ask('settings.read', { modeId })
  if (answer && now.chosen === modeId) takeSettings(answer)
}
/** The mode picked before, else the first one. */
function showSettings() {
  const all = now.view?.modes ?? [], first = all.find((m) => m.modeId === now.chosen) ?? all[0]
  if (first) void openSettings(first.modeId)
}
async function change(name, input, done) {
  if (now.working) return
  put({ working: true, saved: false })
  const answer = await ask(name, input)
  if (answer) {
    takeSettings(answer)
    if (!answer.code) done?.()
  }
  put({ working: false })
  await loadSessions()
}
function openTab(tab) {
  put({ tab })
  keep('panel.tab', tab)
  if (tab === 'settings') showSettings()
  if (tab === 'modes') void loadModes()
}
async function refreshAll() {
  put({ lost: [] }) // what is still away says so again in a moment
  await loadSessions()
  if (now.tab === 'settings') showSettings()
  if (now.tab === 'modes') await loadModes()
}

// ---------------- sessions ----------------
const modeName = (modeId) => now.view?.modes?.find((m) => m.modeId === modeId)?.name ?? modeId ?? ''
async function press(name, s, input, quiet) {
  if (now.sending[s.key]) return
  const { [s.key]: _, ...notes } = now.notes
  put({ sending: { ...now.sending, [s.key]: true }, notes })
  const done = await ask(name, input, { timeoutMs: 60000 }), { [s.key]: __, ...sending } = now.sending
  put({ sending, ...(done ? { notes: { ...now.notes, [s.key]: { code: done.code, modeId: input.modeId, quiet } }, ...(done.view ? { view: done.view } : {}) } : {}) })
}
const send = (s, modeId, open = false) => press('sessions.choose', s, { id: s.id, ai: s.ai, modeId, open }, false)
const quietly = (s, treeKey, modeId, action) => press('sessions.quietSync', s, { id: s.id, ai: s.ai, paneKey: s.paneKey, worktreeId: treeKey, modeId, action }, true)
function fold(key, open, mark, name, count) {
  return h('button', { type: 'button', class: 'fold', key, 'aria-expanded': open, on: { click: () => {
    put({ folds: foldWith(now.folds, key, !open) })
    keep('panel.folds', now.folds)
  } } }, icon('chevron'), icon(mark), h('span', { class: 'name grow', text: name }), count)
}
const countBadge = ({ active, total }) => badge(badgeText(active, total), active ? 'on' : 'none')
function sessionRow(s, treeKey) {
  const modes = now.view?.modes ?? [], busy = now.sending[s.key] === true, open = s.state === 'on' || s.state === 'pending'
  const chosen = modes.find((m) => m.modeId === (now.picks[s.key] ?? s.modeId))?.modeId ?? modes[0]?.modeId ?? null, last = now.notes[s.key]
  const act = {
    'send-on': () => send(s, chosen), 'send-off': () => send(s, OFF), 'quiet-on': () => quietly(s, treeKey, chosen, 'activate'), 'quiet-off': () => quietly(s, treeKey, s.modeId, 'deactivate')
  }
  const actions = actionsFor(s, chosen), said = last ? deliveryNote(last.code, last.quiet) : null
  return h('article', { class: `tree-session${s.state === 'on' ? ' on' : ''}`, 'data-session': s.key },
    h('div', { class: 'row wrap' }, icon(s.kind === 'terminal' ? 'terminal' : 'chat'), h('span', { class: 'name grow', text: sessionTitle(s) }), badge(STATE[s.state], s.state === 'on' ? 'on' : s.state === 'unverifiable' ? 'warn' : s.state === 'off' ? 'none' : '')),
    h('div', { class: 'row wrap' }, badge(aiName(s.ai)), open && s.modeId ? badge(modeName(s.modeId)) : null, h('span', { class: 'small quiet', text: `${statusName(s.status)} · ${kindName(s.kind)}` })),
    s.state === 'off' && s.reason === 'provider-changed'
      ? note('warning', OFF_REASON['provider-changed'], modes.some((m) => m.modeId === s.modeId) ? h('div', {}, button(`again-${s.key}`, '다시 켜기', () => send(s, s.modeId), { disabled: busy })) : null)
      : s.state === 'off' && s.reason && OFF_REASON[s.reason] ? line(OFF_REASON[s.reason]) : null,
    s.coordinator ? note('neutral', '기록 없음, GMMP 작업 중으로 보임', line(`이 세션이 시작한 작업자 ${s.coordinator}개가 있습니다. 기록해도 메시지는 보내지 않습니다.`),
      h('div', {}, button(`record-${s.key}`, '기록하기', () => press('sessions.record', s, { id: s.id, ai: s.ai, modeId: 'gm3' }, true), { disabled: busy }))) : null,
    actions.length && modes.length > 1 ? select(`pick-${s.key}`, `${sessionTitle(s)}의 모드`, modes.map((m) => ({ value: m.modeId, label: m.name })), chosen, (modeId) => put({ picks: { ...now.picks, [s.key]: modeId } }), busy) : null,
    actions.length ? h('div', { class: 'row wrap' }, actions.map((a) => button(`${a}-${s.key}`, ACTION[a], act[a], { mark: a.startsWith('quiet') ? 'sync' : 'power', disabled: busy }))) : null,
    busy ? line('처리하는 중입니다') : said ? h('div', { class: 'stack tight', role: 'status' }, line(said.text, `small tone-${said.tone}`), last.code === 'needs-open' ? h('div', {}, button(`open-${s.key}`, '열고 보내기', () => send(s, last.modeId, true))) : null) : null)
}
function select(key, label, options, value, act, disabled = false) {
  const list = (items) => items.map((o) => (o.options ? h('optgroup', { label: o.label }, list(o.options)) : h('option', { value: o.value, text: o.label })))
  const el = h('select', { key, 'aria-label': label, disabled, on: { change: () => act(el.value) } }, list(options))
  if (value !== null && value !== undefined) el.value = value
  return el
}
function sessionsTab(view) {
  if (!view.complete) return [note('warning', '세션 목록을 확인할 수 없습니다', line('Orca가 목록 전체를 주지 않아 켜짐 여부를 표시하지 않습니다. 잠시 뒤 새로 고치세요.'))]
  const tree = buildTree(view, now.folds), sum = sumOf(tree)
  const top = h('div', { class: 'row spread wrap' }, h('span', { class: 'small quiet', text: '열린 세션' }), countBadge(sum))
  const help = line('메시지로 켜기는 세션에 안내를 보냅니다. 조용히 켜기와 끄기는 기록만 고치고 세션에 아무것도 보내지 않습니다.')
  if (!tree.length) return [top, note('neutral', '열린 세션이 없습니다', line('Orca에서 AI 세션을 열면 여기에 나옵니다.')), help]
  const chats = tree.some((p) => p.trees.some((t) => t.sessions.some((s) => s.kind === 'chat' && s.state === 'on')))
  return [top, help, ...tree.map((p) => h('section', { class: 'tree-project' }, fold(p.key, p.open, 'folder', p.name, countBadge(p)), p.open ? h('div', { class: 'tree-branch' }, p.trees.map((t) =>
    h('div', { class: 'tree-worktree' }, fold(t.key, t.open, 'branch', t.name, countBadge(t)), t.open ? h('div', { class: 'tree-branch' }, t.sessions.map((s) => sessionRow(s, t.key)),
      t.workers.length ? line(`작업자 ${t.workers.length}개: ${t.workers.map((w) => `${aiName(w.ai)} ${statusName(w.status)}`).join(', ')}. 카드를 맡은 세션이라 모드를 고르지 않습니다.`) : null) : null))) : null)),
  chats ? line('채팅에서 /clear로 대화를 비우면 여기에는 켜짐으로 남습니다. 비웠다면 조용히 끄기를 누른 뒤 다시 켜세요. 제공자를 바꾸면 첫 답변이 끝난 뒤에 꺼짐으로 바뀝니다.') : null]
}

// ---------------- modes, wizard and update ----------------
async function openWizard(modeId) {
  if (now.opening) return
  put({ opening: true, wizardNote: null })
  const answer = await ask('wizard.open', { modeId, workspaceId: now.targets?.now?.workspaceId ?? null, sessionKey: now.targets?.now?.sessionKey ?? null }, LONG)
  put({ opening: false, wizardNote: answer ? { tone: answer.code ? 'warning' : 'success', text: answer.code ? versionProblem(answer.code) : WIZARD_OPENED } : null })
}
async function chooseTarget(value) {
  const row = now.targets?.rows[Number(value)]
  if (!row) return
  const answer = await ask('wizard.selectTarget', { sessionKey: row.sessionKey, orcaSessionId: row.orcaSessionId, paneKey: row.paneKey, workspaceId: row.workspaceId })
  if (answer) put({ targets: answer.targets, targetNote: answer.code })
}
const step = (event) => put({ direct: directStep(now.direct, event) })
async function askUpdate(modeId) {
  const before = now.direct
  step({ type: 'ask', modeId })
  if (now.direct === before) return
  const answer = await ask('update.directPreview', { modeId }, LONG)
  step({ type: 'previewed', answer })
  // the rest of the plan, page by page; a cancelled plan is not asked for any more
  for (let page = 2; answer?.ok && page <= answer.pages && now.direct.step === 'confirm' && now.direct.preview.token === answer.token; page++) step({ type: 'page', token: answer.token, answer: await ask('update.directPage', { token: answer.token, page }) })
}
async function applyUpdate() {
  if (now.direct.step !== 'confirm' || !isWhole(now.direct)) return
  const { token, summarySha256, detailSha256 } = now.direct.preview
  step({ type: 'apply' })
  step({ type: 'applied', answer: await ask('update.directApply', { token, shown: { summarySha256, detailSha256 } }, LONG) })
  await Promise.all([loadModes(), loadSessions()])
}
function closeUpdate() {
  const token = now.direct.preview?.token
  if (now.direct.step === 'confirm') void ask('update.directCancel', { token })
  step({ type: 'close' })
}
const findingList = (findings, more = 0) => (findings.length ? h('ul', { class: 'stack tight small' }, findings.map((f) => h('li', { text: `${f.code}: ${f.message}` })), more > 0 ? h('li', { text: `그 밖에 ${more}개` }) : null) : null)
const facts = (...pairs) => h('dl', { class: 'facts small' }, pairs.flatMap(([name, value]) => [h('dt', { text: name }), h('dd', { text: value })]))
const command = (text) => h('code', { class: 'command', text })
function updateCard() {
  const { step: at, preview: p, pages, stop, done } = now.direct, whole = isWhole(now.direct), details = planText(now.direct, 'details')
  if (at === 'previewing') return h('div', { class: 'card', role: 'status' }, h('p', { class: 'name', text: '업데이트를 확인하는 중' }), line('AI 도구를 확인하고 계획을 만듭니다. 2분까지 걸릴 수 있습니다. 아직 아무것도 바뀌지 않습니다.'))
  if (at === 'confirm' || at === 'applying') return h('div', { class: 'card' },
    h('p', { class: 'name', text: `${p.name} 바로 업데이트` }), h('div', { class: 'row wrap' }, badge(`v${p.fromVersion}`), icon('chevron'), badge(`v${p.toVersion}`, 'on')),
    facts(['바뀌는 파일', `${p.changes.files}개`], ['백업', `${p.changes.backups}개`], ['스킬 바로가기', `추가 ${p.changes.linksAdded}개, 제거 ${p.changes.linksRemoved}개`], ['백업 위치', p.backupRoot], ['계획 번호', p.planHash.slice(0, 12)]),
    line('모델, 강도, 스킬 선택은 그대로 둡니다. 설치 뒤에도 되돌릴 수 있습니다.'),
    findingList(p.findings, p.moreFindings),
    h('details', { open: now.wholePlan, on: { toggle: (e) => { now.wholePlan = e.target.open } } }, h('summary', { class: 'small', key: 'plan', text: '계획 전체 보기' }), h('pre', { class: 'plan', tabindex: 0, text: planText(now.direct, 'summary') }), line(`요약 확인값 ${p.summarySha256.slice(0, 16)}`),
      details ? h('pre', { class: 'plan', tabindex: 0, text: details }) : null, p.detailSha256 ? line(`전체 상세 확인값 ${p.detailSha256.slice(0, 16)}`) : null),
    whole ? null : h('p', { class: 'small quiet', role: 'status', text: `계획을 받는 중입니다 (${pages.length}/${p.pages}). 모두 받은 뒤에 적용할 수 있습니다.` }),
    h('div', { class: 'row wrap' }, button('direct-apply', at === 'applying' ? '설치하는 중' : '업데이트 적용', applyUpdate, { look: 'main', mark: 'download', disabled: at === 'applying' || !whole }), at === 'confirm' ? button('direct-cancel', '취소', closeUpdate) : null))
  if (at === 'done') return h('div', { class: 'card', role: 'status' }, h('div', { class: 'row' }, icon('check'), h('p', { class: 'name grow', text: `v${done.toVersion} 업데이트를 마쳤습니다` })), facts(['백업 위치', done.backupDir]),
    done.rollbackCommand ? h('div', { class: 'stack tight' }, line('되돌리려면 터미널에서 이 명령을 실행하세요.'), command(done.rollbackCommand)) : null, line('이 모드를 쓰는 열린 세션에는 안내서를 다시 읽으라고 알려 주세요.'),
    done.pluginUpdateAvailable ? line('플러그인도 새 팩의 폴더로 다시 설치하세요.', 'small') : null, h('div', {}, button('direct-close', '닫기', closeUpdate)))
  if (at === 'failed') return h('div', { class: 'card', role: 'alert' }, h('div', { class: 'row' }, icon('alert'), h('p', { class: 'name grow', text: '업데이트하지 못했습니다' })), line(versionProblem(stop.code), 'small'), findingList(stop.findings),
    stop.recovery ? h('div', { class: 'stack tight' }, line('복구 명령', 'small'), command(stop.recovery)) : null,
    h('div', { class: 'row wrap' }, stop.wizard ? button('direct-wizard', '설정 마법사 열기', () => openWizard(now.direct.modeId), { look: 'main', mark: 'wizard', disabled: now.opening }) : null, button('direct-close', '닫기', closeUpdate)))
  return null
}
function modeCard(m) {
  const busy = ['previewing', 'confirm', 'applying'].includes(now.direct.step), count = activeIn(now.view, m.modeId)
  return h('article', { class: 'card', 'data-mode': m.modeId },
    h('div', { class: 'row wrap' }, icon('layers'), h('span', { class: 'name grow', text: m.name }), badge(m.packVersion ? `v${m.packVersion}` : '버전 모름', m.packVersion ? '' : 'warn'), m.outdated ? badge('업데이트 필요', 'warn') : null),
    h('p', { class: 'small quiet', text: `${m.modeId} · ${count ? `활성 세션 ${count}개` : '활성 세션 없음'}${m.outdated ? ` · 새 버전 v${m.target}` : ''}` }),
    h('div', { class: 'row wrap' }, button(`settings-${m.modeId}`, '설정', () => {
      put({ chosen: m.modeId })
      openTab('settings')
    }, { mark: 'sliders' }), button(`wizard-${m.modeId}`, '마법사 열기', () => openWizard(m.modeId), { mark: 'wizard', disabled: now.opening }), m.outdated ? button(`update-${m.modeId}`, '바로 업데이트', () => askUpdate(m.modeId), { look: 'main', mark: 'download', disabled: busy }) : null),
    now.direct.modeId === m.modeId ? updateCard() : null)
}
function wizardCard() {
  const t = now.targets
  return h('section', { class: 'card' }, heading('wizard', '설정 마법사'),
    t ? h('div', { class: 'stack tight' }, h('span', { class: 'small', text: '대상 세션·워크트리' }),
      t.rows.length ? select('target', '대상 세션·워크트리', targetGroups(t.rows), targetValue(t), chooseTarget) : line('이 컴퓨터에 열린 워크트리가 없습니다.'),
      t.fallback ? note('warning', '저장한 대상과 다릅니다', line(FALLBACK[t.fallback], 'small')) : null, now.targetNote ? line(versionProblem(now.targetNote), 'small tone-warning') : null) : line('대상을 읽는 중입니다'),
    h('div', {}, button('wizard-open', '설정 마법사 열기', () => openWizard(null), { look: 'main', mark: 'wizard', disabled: now.opening || !t?.now })),
    now.wizardNote ? line(now.wizardNote.text, `small tone-${now.wizardNote.tone}`) : null)
}
/** Only without gm3: the guide of an installed gm3 names its own pack. */
function folderCard() {
  const v = now.version, said = now.folderNote
  if (!v || v.pack === 'gm3') return null
  const save = async (path) => {
    const answer = await ask('version.folder', { path })
    if (!answer) return
    put({ version: answer.version, folderNote: answer.code ? { ok: false, text: versionProblem(answer.code) } : { ok: true, text: path.trim() ? '저장했습니다.' : '지웠습니다.' }, ...(answer.code ? {} : { folder: '' }) })
    await loadModes()
  }
  const go = button('folder-save', '폴더 저장', () => save(now.folder), { mark: 'check', disabled: !now.folder.trim() })
  return h('section', { class: 'card' }, heading('folder', 'GMMP 팩 폴더'), line(v.folder ? `업데이트에 쓰는 팩: ${v.folder}` : 'gm3가 없어 팩의 위치를 알 수 없습니다. 업데이트하려면 지금 쓰는 팩 폴더를 지정하세요.'),
    h('input', { type: 'text', key: 'folder', value: now.folder, maxlength: 400, 'aria-label': '팩 폴더의 전체 경로', placeholder: 'manifest.json이 있는 폴더의 전체 경로', 'aria-invalid': Boolean(said && !said.ok), on: { input: (e) => {
      now.folder = e.target.value
      go.disabled = !now.folder.trim()
    } } }), h('div', { class: 'row wrap' }, go, v.folder ? button('folder-clear', '지정 지우기', () => save(''), { look: 'bare' }) : null), said ? line(said.text, `small tone-${said.ok ? 'success' : 'warning'}`) : null)
}
function modesTab() {
  const list = now.modes
  return [wizardCard(), heading('layers', '설치된 모드', list?.length ? badge(`${list.length}개`) : null),
    ...(!list ? [line('모드를 읽는 중입니다')] : list.length ? list.map(modeCard) : [note('neutral', '설치된 GMMP 모드가 없습니다', line('설정 마법사로 모드를 설치하면 여기에 나옵니다.'))]), folderCard()]
}

// ---------------- settings ----------------
const saveNumbers = (s, changes, used) => change('settings.save', { modeId: s.modeId, revision: s.revision, changes }, () => {
  const slots = used.flatMap(slotsOf)
  put({ saved: true, drafts: Object.fromEntries(Object.entries(now.drafts).filter(([slot]) => !slots.includes(slot))) })
})
function presetCard(s) {
  const { items, custom } = presetsOf(s.values)
  return h('section', { class: 'card' }, heading('sliders', FIELD.activeLevel.label),
    h('div', { class: 'preset-bar', role: 'radiogroup', 'aria-label': FIELD.activeLevel.label }, items.map((p) => h('button', {
      type: 'button', role: 'radio', key: `preset-${p.level}`, 'aria-checked': p.active, disabled: now.working, on: { click: () => saveNumbers(s, { activeLevel: String(p.level) }, []) }
    }, h('span', { class: 'name', text: p.label }), h('span', { class: 'small', text: p.quota }), h('span', { class: 'small', text: p.cap })))),
    line(FIELD.activeLevel.help), line('첫 줄은 남은 할당량, 둘째 줄은 함께 진행하는 카드 수입니다. 하던 작업은 멈추지 않습니다.'), custom ? line('기준이나 상한을 직접 바꾼 상태입니다.', 'small') : null,
    problemOf('activeLevel'))
}
const problemOf = (key) => (now.problem?.field === key ? line(saveProblem(now.problem.code), 'small tone-danger') : null)
function numbersBox(s) {
  const go = button('numbers-save', '숫자 저장', () => {
    const { changes, problem, edited } = readDrafts(s.values, now.drafts)
    if (problem) put({ problem, saved: false })
    else if (edited.length) void saveNumbers(s, changes, edited)
  }, { look: 'main', mark: 'check', disabled: now.working || !readDrafts(s.values, now.drafts).edited.length })
  const input = (key, slot, i, label) => {
    const locked = key === 'maxConcurrent' && !s.supportsMaxConcurrent
    return h('input', { type: 'text', inputmode: 'numeric', key: slot, value: now.drafts[slot] ?? savedText(s.values, key, i), maxlength: 3, disabled: now.working || locked, 'aria-label': label, 'aria-invalid': now.problem?.field === key, placeholder: key === 'maxConcurrent' ? '무제한' : null, on: { input: (e) => {
      now.drafts = { ...now.drafts, [slot]: e.target.value }
      now.saved = false
      go.disabled = !readDrafts(s.values, now.drafts).edited.length
    } } })
  }
  return h('details', { class: 'adv-box', open: now.advanced, on: { toggle: (e) => { now.advanced = e.target.open } } }, h('summary', { key: 'advanced' }, h('span', { text: '고급' }), icon('chevron')), h('div', { class: 'stack' },
    ADVANCED.map((key) => h('div', { class: 'stack tight', 'data-field': key }, h('div', { class: 'row spread wrap' }, h('span', { class: 'name', text: FIELD[key].label }),
      s.changed.includes(key) ? button(`default-${key}`, '기본값으로', () => saveNumbers(s, { [key]: null }, [key]), { look: 'bare', disabled: now.working, 'aria-label': `기본값으로 되돌리기: ${FIELD[key].label}` }) : null),
    slotsOf(key).length > 1 ? h('div', { class: 'triple' }, slotsOf(key).map((slot, i) => h('label', {}, h('span', { text: PRESETS[i] }), input(key, slot, i, `${PRESETS[i]} ${FIELD[key].label}`)))) : h('div', { class: 'single' }, input(key, key, 0, FIELD[key].label)),
    line(FIELD[key].help), key === 'maxConcurrent' && !s.supportsMaxConcurrent ? line(saveProblem('mode-version-too-old'), 'small') : null, problemOf(key))),
    h('div', { class: 'row wrap' }, go)))
}
function providersCard(s) {
  const cards = now.view?.cards ?? {}
  return h('section', { class: 'card' }, heading('power', '제공자'), line('끄면 새 배정에만 적용됩니다. 하던 작업은 멈추지 않습니다.'), s.providers.map((p) => h('div', { class: 'stack tight' },
    h('div', { class: 'row spread wrap' }, h('span', { class: 'name grow', text: aiName(p.id) }), badge(p.on ? '새 배정 가능' : '새 배정 안 함', p.on ? 'on' : 'none'),
      button(`provider-${p.id}`, p.on ? '끄기' : '켜기', () => change('settings.provider', { modeId: s.modeId, revision: s.revision, provider: p.id, on: !p.on }), { disabled: now.working, 'aria-label': `${aiName(p.id)} ${p.on ? '끄기' : '켜기'}` })),
    !p.on && s.guarded && cards[p.ai] ? line(`끈 뒤에도 진행 중인 카드 ${cards[p.ai]}개`, 'small tone-warning') : null)))
}
function settingsTab(view) {
  const s = now.settings, wrong = now.problem, modes = view.modes ?? []
  if (!modes.length) return [note('neutral', '설치된 GMMP 모드가 없습니다', line('모드 탭의 설정 마법사로 모드를 설치하면 여기에서 조절할 수 있습니다.'))]
  const picker = modes.length > 1 ? select('mode', '모드', modes.map((m) => ({ value: m.modeId, label: m.name })), now.chosen, openSettings) : null
  if (!s || s.modeId !== now.chosen) return [picker, wrong ? note('warning', saveProblem(wrong.code)) : line('설정을 읽는 중입니다')]
  return [picker ?? h('h2', { text: s.name }),
    s.guarded ? null : note('neutral', '이 모드는 안내 문구로 적용됩니다', line('숫자와 스위치를 조율 세션이 읽고 따릅니다. 프로그램으로 막는 것은 gm3 모드만 됩니다.')),
    wrong && !wrong.field ? note('warning', saveProblem(wrong.code)) : null,
    ...(s.message ? [note('danger', '설정 파일을 쓸 수 없습니다', line(s.message, 'small'), s.status === 'corrupt' ? h('div', { class: 'stack tight' }, line('손상된 파일은 이름을 바꿔 옆에 남깁니다.'), h('div', {}, button('settings-reset', '기본값으로 되돌리기', () => change('settings.reset', { modeId: s.modeId }), { look: 'danger', disabled: now.working }))) : null)]
      : [presetCard(s), numbersBox(s), now.saved ? h('p', { class: 'small tone-success', role: 'status', text: '저장했습니다. 다음 새 배정부터 적용됩니다.' }) : null, providersCard(s)])]
}

// ---------------- the whole panel ----------------
function alerts(view) {
  const broken = view.registry === 'corrupt'
  return [...view.alerts.map(({ modeId, kind }) => (kind === 'all-off' ? note('warning', `${modeName(modeId)}: 모든 제공자가 꺼져 있습니다`, line('새 배정을 모두 멈췄습니다. 하던 작업은 계속합니다.'))
    : note('danger', `${modeName(modeId)}: 설정 파일을 쓸 수 없습니다`, line('새 배정을 멈췄습니다. 하던 작업의 확인은 계속합니다. 설정 탭에서 확인하세요.')))),
  broken || view.registry === 'newer-schema' ? note('danger', '세션 기록부를 읽을 수 없습니다', line(broken ? '켜짐 여부를 알 수 없습니다. 되돌리면 모든 세션이 꺼짐으로 시작하고, 손상된 파일은 이름을 바꿔 옆에 남깁니다.' : '더 새로운 GMMP가 저장한 기록부입니다. GMMP를 업데이트하세요.'),
    broken ? h('div', {}, button('registry-reset', '기록부 되돌리기', async () => {
      const done = await ask('sessions.reset')
      if (done?.view) put({ view: done.view })
    }, { look: 'danger' })) : null) : null]
}
const when = (at) => new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(at)
async function runVersion(name) {
  if (now.checking || now.preparing) return
  const preparing = name === 'version.prepare'
  put({ checking: !preparing, preparing, versionNote: null, stoppedBy: null })
  const answer = await ask(name, undefined, LONG)
  put({ checking: false, preparing: false, ...(answer ? { version: answer.version, stoppedBy: answer.code && NEEDS_PAGE.includes(answer.code) ? answer.code : null, versionNote: answer.code ? versionProblem(answer.code) : preparing ? PREPARED : null } : {}) })
  if (now.tab === 'modes') await loadModes()
}
/** Opens the page of the release in the browser, and nothing but a page of GitHub. */
async function openPage(address) {
  const failed = () => put({ versionNote: `릴리스 페이지를 열지 못했습니다. 주소: ${address}` })
  if (!isReleaseLink(address) || !orca.shell?.openExternal) return failed()
  const answer = await orca.shell.openExternal(address).catch(() => null)
  if (!answer || (!answer.opened && answer.reason !== 'cancelled')) failed()
}
function versionBar() {
  const v = now.version, busy = now.checking || now.preparing
  if (!v) return null
  const offer = v.state === 'available' || v.state === 'major'
  return h('footer', {}, h('div', { class: 'row spread wrap' }, h('span', { class: 'small', text: `플러그인 ${v.current} · ${versionLine(v)}` }), offer ? badge('업데이트 있음', 'warn') : null),
    h('div', { class: 'row wrap' }, button('version-check', '새 버전 확인', () => runVersion('version.check'), { mark: 'refresh', disabled: !v.canCheck || busy }),
      offer && !now.stoppedBy ? button('version-prepare', '업데이트 준비', () => runVersion('version.prepare'), { mark: 'download', disabled: !v.canPrepare || busy }) : null, offer ? button('version-page', '릴리스 페이지', () => openPage(v.page), { look: 'bare' }) : null),
    v.checkedAt ? line(`확인: ${when(v.checkedAt)}`) : null, offer ? line('업데이트 준비는 새 팩을 내려받아 확인하고 설치 마법사를 엽니다. 진행 중 카드가 없을 때만 됩니다.') : null,
    offer && v.pack === 'none' ? line('지금 쓰는 팩의 위치를 모릅니다. 모드 탭에서 GMMP 팩 폴더를 지정하세요.', 'small tone-warning') : null,
    now.preparing ? line('새 팩을 내려받아 확인하는 중입니다. 지금 팩은 바뀌지 않습니다.') : null, now.versionNote ? h('p', { class: 'small', role: 'status', text: now.versionNote }) : null)
}
function page() {
  const { view, tab } = now, waiting = now.lost.length ? [] : [line('읽는 중입니다')]
  return [h('header', { class: 'row spread' }, h('div', { class: 'row' }, icon('layers'), h('h1', { text: 'GMMP' })), button('refresh', '새로 고침', refreshAll, { look: 'bare', mark: 'refresh' })),
    now.lost.length ? note('danger', '플러그인 작업자가 답하지 않았습니다', line('화면의 내용이 오래됐을 수 있습니다. 새로 고침을 눌러 주세요.')) : null, ...(view ? alerts(view) : []),
    h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'GMMP 화면' }, TABS.map(([id, label]) => h('button', { type: 'button', role: 'tab', id: `tab-${id}`, key: `tab-${id}`, 'aria-selected': tab === id, 'aria-controls': 'pane', on: { click: () => openTab(id) } }, h('span', { text: label })))),
    h('div', { class: 'stack', id: 'pane', role: 'tabpanel', 'aria-labelledby': `tab-${tab}` }, tab === 'modes' ? modesTab() : !view ? waiting : tab === 'settings' ? settingsTab(view) : sessionsTab(view)), versionBar()]
}

// ---------------- start ----------------
async function start() {
  // Orca puts the bridge on the page before this file runs. Its version is an object with numbers
  if (orca?.api?.major !== 1) {
    root.replaceChildren(note('danger', '이 Orca에서는 패널을 열 수 없습니다', line('Orca를 업데이트한 뒤 다시 여세요.')))
    return
  }
  const seen = new Map()
  let waiting = false, again = false
  // The worker collects events for half a second. While it does, the panel remembers that something came and asks once more afterwards
  const nudge = async () => {
    if (waiting) {
      again = true
      return
    }
    waiting = true
    do {
      again = false
      await loadSessions(true)
    } while (again)
    waiting = false
  }
  // Orca has changed the variables and the class of the page before it tells about it, so the colours follow by themselves
  orca.on('theme', ({ colorScheme }) => { document.documentElement.dataset.theme = colorScheme === 'light' ? 'light' : 'dark' })
  orca.plugin.on('sessions.changed', (view) => put({ view }))
  orca.on('agent.status.changed', (event) => { if (isNews(seen, event)) void nudge() })
  orca.on('workspace.changed', () => {
    void nudge()
    if (now.tab === 'modes') void loadModes()
  })
  draw()
  const [tab, folds] = await Promise.all(['panel.tab', 'panel.folds'].map((k) => orca.storage.get(k).catch(() => null)))
  put({ tab: TABS.some(([id]) => id === tab) ? tab : 'sessions', folds: folds && typeof folds === 'object' && !Array.isArray(folds) ? folds : {} })
  await Promise.all([loadSessions(), loadVersion()])
  if (now.tab === 'settings') showSettings()
  if (now.tab === 'modes') await loadModes()
}
void start()
