// What the panel shows, without a document: the texts, the tree of sessions, the presets, the check of typed numbers and the steps of an update. Plain
// JavaScript, because the page loads this file as it is. The worker takes isNews from here through protocol.ts, and texts.ts gives the texts their types.
// A state is always written out; colour only repeats it.

// ---------------- rules both sides share ----------------
/** Orca repeats "working" many times a second for the same pane. Only the first one can mean something new; every other state always counts. */
export function isNews(seen, event) {
  const same = event.state === 'working' && seen.get(event.paneKey) === 'working'
  if (seen.size > 500) seen.clear()
  seen.set(event.paneKey, event.state)
  return !same
}
export const OFF = 'none'
/** The same bounds as LIMITS in protocol.ts; a test compares them. The worker checks every number again. */
export const LIMITS = { levels: [0, 100], maxConcurrent: [1, 20], activeLevel: [1, 3], skillSplitAt: [4, 12], escalateAt: [1, 4], stopAt: [1, 4], gapSeconds: [5, 60] }
/** Only the pages of GitHub, and only over https. */
export function isReleaseLink(address) {
  if (typeof address !== 'string' || !address.startsWith('https://github.com/')) return false
  try {
    const url = new URL(address)
    return url.origin === 'https://github.com' && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

// ---------------- names ----------------
const AI = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
const pick = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined)
export const aiName = (ai) => (ai ? (pick(AI, ai) ?? ai) : 'AI 확인 중')
const STATUS = { working: '작업 중', done: '쉬는 중', blocked: '답을 기다림', waiting: '답을 기다림' }
export const statusName = (status) => pick(STATUS, status) ?? '상태 모름'
const KIND = { chat: '채팅', terminal: '터미널', unknown: '종류 모름' }
export const kindName = (kind) => pick(KIND, kind) ?? KIND.unknown
export const STATE = { on: '켜짐', pending: '확인 대기', off: '꺼짐', unverifiable: '확인 불가' }
export const sessionTitle = (s) => s.name ?? `${aiName(s.ai)} ${kindName(s.kind)}${s.id ? ' ' + s.id.slice(-4) : ''}`

// ---------------- answers to a press ----------------
export const DELIVERY = {
  sent: { tone: 'success', text: '켜기 메시지를 전달했습니다. 세션이 모드를 읽으면 켜짐으로 바뀝니다.' },
  'sent-off': { tone: 'neutral', text: '끄기 메시지를 전달하고 꺼짐으로 기록했습니다.' },
  recorded: { tone: 'neutral', text: '기록했습니다. 메시지는 보내지 않았습니다. 세션이 스스로 확인하면 켜짐으로 바뀝니다.' },
  'synced-on': { tone: 'success', text: '켜짐으로 기록했습니다. 메시지는 보내지 않았습니다.' },
  'synced-off': { tone: 'neutral', text: '꺼짐으로 기록했습니다. 메시지는 보내지 않았습니다.' },
  already: { tone: 'neutral', text: '이미 그 상태입니다. 보내지 않았습니다.' },
  'needs-open': { tone: 'neutral', text: '다른 워크트리의 터미널입니다. 열고 보내면 화면이 그 워크트리로 바뀝니다.' },
  busy: { tone: 'warning', text: '작업 중이거나 답을 기다리는 터미널이라 보내지 않았습니다. 답변이 끝난 뒤 다시 선택하세요.' },
  gone: { tone: 'warning', text: '세션을 찾을 수 없어 보내지 않았습니다. 목록을 새로 고쳤습니다.' },
  changed: { tone: 'warning', text: '그 사이 세션이 바뀌어 보내지 않았습니다. 목록을 확인하고 다시 선택하세요.' },
  worker: { tone: 'warning', text: '카드를 맡은 작업자 세션이라 보내지 않았습니다.' },
  'mode-missing': { tone: 'warning', text: '설치된 모드를 찾을 수 없어 보내지 않았습니다.' },
  list: { tone: 'warning', text: 'Orca의 세션 목록을 확인할 수 없어 보내지 않았습니다. 잠시 뒤 다시 선택하세요.' },
  registry: { tone: 'danger', text: '세션 기록부를 읽거나 쓸 수 없어 보내지 않았습니다.' },
  'not-opened': { tone: 'warning', text: '워크트리를 열지 못해 보내지 않았습니다. 직접 연 뒤 다시 선택하세요.' },
  'in-progress': { tone: 'neutral', text: '앞의 요청을 처리하고 있습니다. 한 번 더 보내지 않았습니다.' },
  'send-failed': { tone: 'danger', text: '전달하지 못했습니다. 세션을 확인한 뒤 다시 선택하세요.' },
  invalid: { tone: 'danger', text: '요청이 올바르지 않아 보내지 않았습니다.' },
  'send-unknown': { tone: 'warning', text: '전달됐는지 확인할 수 없습니다. 다시 보내기 전에 세션을 직접 확인하세요.' },
  'not-recorded': { tone: 'warning', text: '메시지는 전달했지만 기록하지 못했습니다. 다시 보내지 말고 목록을 새로 고치세요.' }
}
/** The same codes after a press that only writes the registry. */
export const QUIET = {
  already: '이미 켜짐으로 기록돼 있습니다.', gone: '세션을 찾을 수 없어 기록하지 않았습니다. 목록을 새로 고쳤습니다.', changed: '그 사이 세션이나 모드가 바뀌어 기록하지 않았습니다. 목록을 확인하고 다시 누르세요.',
  worker: '카드를 맡은 작업자 세션이라 기록하지 않았습니다.', 'mode-missing': '설치된 모드를 찾을 수 없어 기록하지 않았습니다.', list: 'Orca의 세션 목록을 확인할 수 없어 기록하지 않았습니다. 잠시 뒤 다시 누르세요.',
  registry: '세션 기록부를 읽거나 쓸 수 없어 기록하지 않았습니다.', invalid: '요청이 올바르지 않아 기록하지 않았습니다.', 'in-progress': '앞의 요청을 처리하고 있습니다.', 'not-recorded': '기록하지 못했습니다. 메시지는 보내지 않았습니다. 잠시 뒤 다시 누르세요.'
}
export const NOT_RECORDED_ONLY = QUIET['not-recorded']
/** The line below a session after a press. quiet: the press was one that sends nothing. */
export function deliveryNote(code, quiet) {
  const { tone, text } = pick(DELIVERY, code) ?? DELIVERY.invalid
  return { tone, text: (quiet && pick(QUIET, code)) || text }
}
/** Why a mode is off, for the line below the name. */
export const OFF_REASON = {
  'provider-changed': '제공자 전환으로 모드 꺼짐', 'session-changed': '새 대화로 모드 꺼짐', 'mode-missing': '모드를 찾을 수 없음', 'user-off': '이용자가 끔', 'no-session-id': '첫 답변 뒤에 선택할 수 있습니다'
}

// ---------------- the tree of sessions ----------------
const isActive = (s) => s.state === 'on'
/** A mode that is on, or a session the person should look at: its place in the list starts unfolded. */
const isNotable = (s) => s.state !== 'off' || s.coordinator > 0 || s.reason === 'provider-changed' || s.reason === 'session-changed'
/** Never a bare zero: without an active session the badge says so in words. */
export const badgeText = (active, total) => (active > 0 ? `활성 ${active} / 전체 ${total}` : `활성 없음 · 전체 ${total}`)
const counted = (sessions) => ({ active: sessions.filter(isActive).length, total: sessions.length })
/** Projects, their worktrees and their sessions with the counts. folds holds what the person opened or closed by hand. */
export function buildTree(view, folds = {}) {
  const open = (key, sessions) => (Object.hasOwn(folds, key) ? folds[key] === true : sessions.some(isNotable))
  return (view?.projects ?? []).map((p) => {
    const all = p.trees.flatMap((t) => t.sessions)
    return { key: p.key, name: p.name, ...counted(all), open: open(p.key, all), trees: p.trees.map((t) => ({ key: t.key, name: t.name, ...counted(t.sessions), open: open(t.key, t.sessions), sessions: t.sessions, workers: t.workers })) }
  })
}
export const sumOf = (tree) => tree.reduce((sum, p) => ({ active: sum.active + p.active, total: sum.total + p.total }), { active: 0, total: 0 })
/** How many live sessions have this mode on. */
export const activeIn = (view, modeId) => (view?.projects ?? []).flatMap((p) => p.trees).flatMap((t) => t.sessions).filter((s) => isActive(s) && s.modeId === modeId).length
/** Old entries of closed worktrees do not pile up. */
export const foldWith = (folds, key, open) => Object.fromEntries([...Object.entries(folds).filter(([k]) => k !== key).slice(-199), [key, open]])
/** What can be pressed for a session. modeId is the mode chosen in the list beside the buttons. */
export function actionsFor(s, modeId) {
  if (!s.id || !s.ai || s.state === 'unverifiable') return []
  const open = s.state === 'on' || s.state === 'pending', same = open && s.modeId === modeId, quiet = Boolean(s.paneKey)
  return [
    ...(modeId && !same ? ['send-on'] : []), ...(quiet && modeId && !(s.state === 'on' && same) ? ['quiet-on'] : []),
    ...(open ? ['send-off'] : []), ...(open && quiet ? ['quiet-off'] : [])
  ]
}
export const ACTION = { 'send-on': '메시지로 켜기', 'send-off': '메시지로 끄기', 'quiet-on': '조용히 켜기', 'quiet-off': '조용히 끄기' }

// ---------------- settings ----------------
export const PRESETS = ['최소', '표준', '적극']
export const DEFAULTS = { levels: [75, 50, 25], maxConcurrent: [2, 3, null], activeLevel: 2, skillSplitAt: 8, escalateAt: 2, stopAt: 2, gapSeconds: 5 }
export const capText = (cap) => (cap === null ? '무제한' : `최대 ${cap}개`)
/** The three presets with the numbers in force, and whether they are still the ones the presets come with. */
export function presetsOf(values) {
  const same = (a, b) => a.every((n, i) => n === b[i])
  return {
    items: PRESETS.map((label, i) => ({ level: i + 1, label, quota: `${values.levels[i]}% 이상`, cap: capText(values.maxConcurrent[i]), active: values.activeLevel === i + 1 })),
    custom: !same(values.levels, DEFAULTS.levels) || !same(values.maxConcurrent, DEFAULTS.maxConcurrent)
  }
}
export const FIELD = {
  levels: { label: '병렬 기준 (남은 할당량 %)', help: '최소·표준·적극 할당량 %, 범위 0-100, 내림차순 (기본 75/50/25)' },
  maxConcurrent: { label: '동시 카드 상한', help: '동시 독립 카드, 범위 1-20 또는 무제한 (기본 2/3/무제한)' },
  activeLevel: { label: '병렬 프리셋', help: '프리셋 단계, 범위 1-3 (기본 2, 대화 변경 시 최신 우선)' },
  skillSplitAt: { label: '카드를 나누는 스킬 수', help: '초과 시 카드 분할, 범위 4-12 (기본 8)' },
  escalateAt: { label: '등급을 올리는 핵심 수정 횟수', help: 'S·M카드, 범위 1-4 (기본 2)' },
  stopAt: { label: '멈추는 핵심 수정 횟수', help: 'L카드, 범위 1-4 (기본 2)' },
  gapSeconds: { label: '담당자를 바꾸기 전 확인 간격 (초)', help: '중복 배정 방지, 범위 5-60초 (기본 5)' }
}
/** The fields below "고급", in their order. The preset itself stands above them. */
export const ADVANCED = ['levels', 'maxConcurrent', 'skillSplitAt', 'escalateAt', 'stopAt', 'gapSeconds']
const isTriple = (key) => key === 'levels' || key === 'maxConcurrent'
export const slotsOf = (key) => (isTriple(key) ? [0, 1, 2].map((i) => `${key}.${i}`) : [key])
/** The text of a saved number in its input. An empty input stands for no cap. */
export const savedText = (values, key, i) => String((isTriple(key) ? values[key][i] : values[key]) ?? '')
const wholeIn = (key, text) => /^\d{1,3}$/.test(text) && Number(text) >= LIMITS[key][0] && Number(text) <= LIMITS[key][1]
/** The typed numbers that differ from the saved ones, as the worker wants them, and the first one that cannot be saved. */
export function readDrafts(values, drafts) {
  const changes = {}
  let problem = null
  for (const key of ADVANCED) {
    const slots = slotsOf(key), texts = slots.map((slot, i) => String(drafts[slot] ?? savedText(values, key, i)).trim())
    if (texts.every((text, i) => text === savedText(values, key, i))) continue
    changes[key] = isTriple(key) ? texts : texts[0]
    if (problem) continue
    if (!texts.every((text) => (key === 'maxConcurrent' && text === '') || wholeIn(key, text))) problem = { code: 'range', field: key }
    else if (key === 'levels' && !(Number(texts[0]) > Number(texts[1]) && Number(texts[1]) > Number(texts[2]))) problem = { code: 'order', field: key }
  }
  return { changes, problem, edited: Object.keys(changes) }
}
export const SAVE_PROBLEM = {
  range: '허용 범위 안의 정수를 적어 주세요.',
  order: '최소, 표준, 적극 순서로 작아져야 합니다.',
  conflict: '다른 곳에서 먼저 바꿨습니다. 새 값을 확인하고 다시 저장하세요.',
  corrupt: '설정 파일이 손상돼 저장하지 않았습니다.',
  'newer-schema': '더 새로운 GMMP가 저장한 설정이라 바꾸지 않았습니다. GMMP를 업데이트하세요.',
  'mode-missing': '모드를 찾을 수 없습니다. 목록을 새로 고치세요.',
  'mode-version-too-old': '이 모드는 3.8.1보다 오래돼 동시 카드 상한을 읽지 못합니다. 모드를 먼저 업데이트하세요.',
  busy: '다른 프로그램이 저장하고 있습니다. 잠시 뒤 다시 저장하세요.',
  // paths.mjs lets nothing be written below the folder that holds the plugin folder; where Orca installs a plugin, that is never the home folder
  'write-refused': '플러그인이 놓인 폴더 때문에 저장할 수 없습니다. Orca에서 플러그인을 다시 설치하세요.'
}
export const saveProblem = (code) => pick(SAVE_PROBLEM, code) ?? `저장하지 못했습니다 (${code}).`

// ---------------- versions ----------------
export function versionLine(v) {
  if (v.state === 'none') return v.canCheck ? '최신 버전 확인 전' : '업데이트 확인은 아직 연결되지 않았습니다'
  if (v.state === 'failed') return '최신 버전을 확인하지 못했습니다'
  if (v.state === 'unknown' || !v.latest) return '최신 버전을 알 수 없습니다'
  return v.state === 'current' ? '최신 버전입니다' : v.state === 'ahead' ? `공개된 최신 ${v.latest}보다 새 버전입니다` : `최신 ${v.latest}${v.state === 'major' ? ' (큰 업데이트)' : ''}`
}
export const VERSION_PROBLEM = {
  'not-connected': '이 기능은 아직 연결되지 않았습니다.',
  'check-failed': '최신 버전을 확인하지 못했습니다. 인터넷 연결을 확인하세요.',
  'nothing-to-prepare': '준비할 새 버전이 없습니다.',
  'in-progress': '앞의 업데이트 작업이 진행 중입니다. 잠시 기다려 주세요.',
  'no-pack': '지금 쓰는 GMMP 팩을 찾을 수 없습니다. gm3를 쓰지 않는다면 모드 탭에서 팩 폴더를 지정하세요.',
  'pack-damaged': '지금 쓰는 팩의 파일이 설치할 때와 달라 멈췄습니다. 새 릴리스를 직접 받아 설치하세요.',
  'pack-is-new': '지금 쓰는 팩이 이미 그 버전이거나 더 새 버전입니다. 플러그인을 그 팩의 폴더로 다시 설치하세요.',
  'pack-too-old': '지금 쓰는 팩은 3.7.5보다 오래돼 이 버튼으로 바꿀 수 없습니다. 릴리스 페이지의 안내를 따르세요.',
  'target-exists': '새 버전의 폴더가 이미 있어 멈췄습니다. 그 폴더의 설치 마법사를 직접 여세요.',
  'unsafe-path': '팩이나 사용자 폴더의 경로에 터미널이 바꿔 읽는 글자가 있어 멈췄습니다. 릴리스 페이지의 안내를 따르세요.',
  'no-workspace': '설치 마법사를 열 곳이 없습니다. 이 컴퓨터의 워크트리를 화면에 연 뒤 다시 누르세요.',
  'no-node': 'Node.js 20 이상을 찾을 수 없습니다. 설치한 뒤 Orca를 다시 시작하세요.',
  'cards-active': '진행 중인 gm3 카드가 있어 멈췄습니다. 카드를 마치고 그 작업자 세션을 닫은 뒤 다시 누르세요.',
  'cards-unknown': '진행 중인 카드가 있는지 확인할 수 없어 멈췄습니다. 잠시 뒤 다시 누르세요.',
  network: '새 버전을 내려받지 못했습니다. 인터넷 연결을 확인하고 다시 누르세요.',
  'release-changed': '그 사이 공개된 최신 버전이 바뀌었습니다. 새 버전을 다시 확인하세요.',
  'no-hashes': '릴리스 페이지에서 확인용 해시를 찾을 수 없어 멈췄습니다.',
  'hash-mismatch': '내려받은 파일이 릴리스 페이지의 해시와 달라 멈췄습니다. 받은 파일은 지웠습니다.',
  'bad-release': '내려받은 파일이 올바른 GMMP 릴리스가 아니라 멈췄습니다. 받은 파일은 지웠습니다.',
  'wizard-not-opened': '설치 마법사의 터미널을 열지 못했습니다. 팩 폴더에서 마법사를 직접 여세요.',
  stopped: '준비를 멈췄습니다. 다시 누르면 처음부터 준비합니다.',
  'folder-not-pack': '그 폴더는 GMMP 배포 팩이 아닙니다. manifest.json이 있는 팩 폴더의 전체 경로를 적어 주세요.',
  'folder-not-saved': '폴더를 저장하지 못했습니다. 잠시 뒤 다시 누르세요.',
  'mode-missing': '설치된 모드를 찾을 수 없습니다. 목록을 새로 고치세요.',
  'mode-version-unknown': '이 모드가 어떤 버전으로 설치됐는지 알 수 없어 멈췄습니다. 설정 마법사로 진행하세요.',
  'no-newer-pack': '이 모드를 바로 올릴 수 있는 새 팩이 없습니다. 새 버전을 확인하거나 설정 마법사로 진행하세요.',
  'pack-older': '이 모드보다 오래된 팩만 있어 마법사를 열지 않았습니다. 새 버전을 먼저 준비하세요.',
  'unverified-pack': '지정한 폴더의 팩을 공개된 릴리스와 대조하지 못해 실행하지 않았습니다. 업데이트 준비로 새 팩을 받거나 공개된 최신 팩의 폴더를 지정하세요.',
  'not-shown': '계획 전체를 화면에 받지 못해 설치하지 않았습니다. 다시 확인하세요.',
  'pack-changed': '확인한 뒤에 팩의 파일이 바뀌어 멈췄습니다. 릴리스를 다시 받으세요.',
  'pack-ready': '새 팩을 준비했습니다. 시간이 오래 걸려 여기서 멈췄습니다. 다시 누르면 이어서 진행합니다.',
  'probe-failed': '이 컴퓨터의 AI 도구를 확인하지 못해 멈췄습니다. 설정 마법사로 진행하세요.',
  'plan-failed': '업데이트 계획을 만들지 못했습니다. 설정 마법사로 진행하세요.',
  blocked: '지금 설정으로는 바로 업데이트할 수 없습니다. 아래 내용을 확인하고 설정 마법사로 진행하세요.',
  stale: '확인하는 동안 모드의 설정이 바뀌어 멈췄습니다. 다시 누르거나 설정 마법사로 진행하세요.',
  'preview-expired': '확인 화면을 연 지 5분이 지나 설치하지 않았습니다. 다시 확인하세요.',
  'invalid-token': '이미 사용했거나 취소한 확인 화면입니다. 다시 확인하세요.',
  'plan-changed': '확인한 계획의 파일이 바뀌어 설치하지 않았습니다. 다시 확인하세요.',
  'install-failed': '설치하지 못했습니다.',
  'rolled-back': '설치 중에 문제가 생겨 처음 상태로 되돌렸습니다.',
  'still-running': '이 모드의 설치가 아직 진행 중입니다. 잠시 뒤 새로 고치세요.',
  'recovery-needed': '끝나지 않은 설치가 남아 있습니다. 다시 시도하지 말고 먼저 복구하세요.',
  'target-gone': '그 세션이나 워크트리가 닫혀 저장하지 않았습니다. 목록에서 다시 고르세요.',
  'target-not-saved': '대상을 저장하지 못했습니다. 잠시 뒤 다시 고르세요.',
  lost: '답을 받지 못했습니다. 다시 누르기 전에 새로 고쳐 모드의 버전을 확인하세요.'
}
export const PREPARED = '새 팩을 준비했습니다. 새 터미널에 열린 설치 마법사에서 내용을 확인하고 승인하세요. 설치를 마치면 플러그인도 새 팩의 폴더로 다시 설치하세요.'
export const WIZARD_OPENED = '새 터미널에 설치 마법사를 열었습니다. 설치는 마법사에서 내용을 확인하고 승인할 때만 됩니다.'
/** With one of these the button to try again would only repeat the same stop; the release page is what helps. */
export const NEEDS_PAGE = ['hash-mismatch', 'no-hashes', 'bad-release', 'pack-damaged', 'pack-too-old', 'unsafe-path']
/** Codes that say nothing about the installed mode, or after which it is not certain. */
const PLAIN = ['not-connected', 'check-failed', 'nothing-to-prepare', 'in-progress', 'folder-not-pack', 'folder-not-saved', 'still-running', 'recovery-needed', 'lost', 'target-gone', 'target-not-saved', 'mode-missing']
const KEPT = ' 지금 팩과 설치된 모드는 그대로입니다.'
export const versionProblem = (code) => {
  const text = pick(VERSION_PROBLEM, code)
  return text ? text + (PLAIN.includes(code) ? '' : KEPT) : `업데이트를 준비하지 못했습니다 (${code}).${KEPT}`
}

// ---------------- the wizard's target ----------------
export const FALLBACK = {
  'session-closed-workspace-open': '고른 세션이 닫혔습니다. 고른 워크트리는 열려 있어 그곳에서 엽니다. 저장한 선택은 그대로 둡니다.',
  'session-unverified': '세션 목록을 확인할 수 없어 고른 워크트리에서 엽니다. 저장한 선택은 그대로 둡니다.',
  'workspace-unverified': '워크트리 목록 전체를 확인할 수 없어 화면에 보이는 워크트리에서 엽니다. 저장한 선택은 그대로 둡니다.',
  'fallback-focused': '고른 워크트리가 닫혔습니다. 지금은 화면에 보이는 워크트리에서 엽니다. 저장한 선택은 그대로 둡니다.'
}
/** The choices grouped by workspace. Two sessions of one worktree never get the same label. */
export function targetGroups(rows) {
  const groups = new Map()
  rows.forEach((row, index) => {
    const g = groups.get(row.workspaceId) ?? { label: [row.project, row.workspace].filter(Boolean).join(' / ') + (row.focused ? ' (화면)' : ''), options: [] }
    groups.set(row.workspaceId, g)
    g.options.push({ value: String(index), row, label: row.sessionKey ? `${sessionTitle({ name: row.name, ai: row.ai, kind: row.kind, id: row.orcaSessionId })} · ${aiName(row.ai)}` : '워크트리만' })
  })
  for (const { options } of groups.values()) for (const o of options) if (options.some((x) => x !== o && x.label.startsWith(o.label))) o.twin = true
  for (const { options } of groups.values()) for (const o of options) if (o.twin && o.row.sessionKey) o.label += ` · ${(o.row.orcaSessionId ?? o.row.paneKey).slice(-6)}`
  return [...groups.values()].map((g) => ({ label: g.label, options: g.options.map(({ value, label }) => ({ value, label })) }))
}
/** The row the wizard would use now, as the value of its choice. */
export const targetValue = (targets) => String(targets.now ? targets.rows.findIndex((r) => r.workspaceId === targets.now.workspaceId && r.sessionKey === targets.now.sessionKey) : -1)

// ---------------- the update without the wizard ----------------
export const IDLE = { step: 'idle', modeId: null, preview: null, pages: [], stop: null, done: null }
/** Is every page of the plan here? Only then the person can approve it. */
export const isWhole = (now) => now.preview !== null && now.pages.length === now.preview.pages && now.pages.every((p, i) => p.n === i + 1)
/** The exact text of one part of the plan, as far as it is here. */
export const planText = (now, part) => now.pages.filter((p) => p.part === part).map((p) => p.text).join('')
/** The steps: idle, previewing, confirm (the pages come in one after the other), applying, then done or failed. An event that does not belong to the step changes nothing, so a late answer can
 *  never bring a plan back that was cancelled. */
export function directStep(now, event) {
  const to = (step, more = {}) => ({ ...IDLE, step, modeId: now.modeId, ...more })
  const fail = (stop) => to('failed', { stop: stop ?? { code: 'lost', wizard: false, findings: [], recovery: null } })
  switch (event.type) {
    case 'ask': return ['idle', 'done', 'failed'].includes(now.step) ? { ...IDLE, step: 'previewing', modeId: event.modeId } : now
    case 'previewed': return now.step !== 'previewing' ? now : event.answer?.ok ? to('confirm', { preview: event.answer, pages: [event.answer.page] }) : fail(event.answer)
    case 'page': return now.step !== 'confirm' || event.token !== now.preview.token ? now : !event.answer?.ok ? fail(event.answer) : event.answer.page.n === now.pages.length + 1 ? { ...now, pages: [...now.pages, event.answer.page] } : now
    case 'apply': return now.step === 'confirm' && isWhole(now) ? to('applying', { preview: now.preview, pages: now.pages }) : now
    case 'applied': return now.step !== 'applying' ? now : event.answer?.ok ? to('done', { done: event.answer }) : fail(event.answer)
    case 'close': return ['confirm', 'done', 'failed'].includes(now.step) ? IDLE : now
    default: return now
  }
}
