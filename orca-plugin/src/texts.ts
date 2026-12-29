// Every sentence of the panel that depends on a state. A state is always written out; colour only repeats it.
import type { Tone } from 'orca'
import type { DeliveryCode, NumberKey, SessionView, VersionView } from './protocol.ts'

const AI: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
export const aiName = (ai: string | null): string => (ai ? (AI[ai] ?? ai) : 'AI 확인 중')
const STATUS: Record<string, string> = { working: '작업 중', done: '쉬는 중', blocked: '답을 기다림', waiting: '답을 기다림' }
export const statusName = (status: string | null): string => (status && STATUS[status]) || '상태 모름'
export const kindName = (kind: SessionView['kind']): string => ({ chat: '채팅', terminal: '터미널', unknown: '종류 모름' })[kind]

export const DELIVERY: Record<DeliveryCode, { tone: Tone; text: string }> = {
  sent: { tone: 'success', text: '켜기 메시지를 전달했습니다. 세션이 모드를 읽으면 켜짐으로 바뀝니다.' },
  'sent-off': { tone: 'neutral', text: '끄기 메시지를 전달하고 꺼짐으로 기록했습니다.' },
  recorded: { tone: 'neutral', text: '기록했습니다. 메시지는 보내지 않았습니다. 세션이 스스로 확인하면 켜짐으로 바뀝니다.' },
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
export const NOT_RECORDED_ONLY = '기록하지 못했습니다. 메시지는 보내지 않았습니다. 잠시 뒤 다시 누르세요.'

/** Why a mode is off, for the line below the name. */
export const OFF_REASON: Record<string, string> = {
  'provider-changed': '제공자 전환으로 모드 꺼짐',
  'session-changed': '새 대화로 모드 꺼짐',
  'mode-missing': '모드를 찾을 수 없음',
  'user-off': '이용자가 끔',
  'no-session-id': '첫 답변 뒤에 선택할 수 있습니다'
}

export const FIELD: Record<NumberKey, { label: string; help: string }> = {
  levels: { label: '병렬 기준 (남은 할당량 %)', help: '기본 75 / 50 / 25. 0부터 100까지, 1단계 > 2단계 > 3단계 순서' },
  activeLevel: { label: '지금 쓰는 병렬 단계', help: '기본 2. 1부터 3까지. 대화에서 나중에 바꾸면 그 값을 씁니다' },
  skillSplitAt: { label: '카드를 나누는 스킬 수', help: '기본 8. 4부터 12까지. 넘으면 카드를 나눕니다' },
  escalateAt: { label: '등급을 올리는 핵심 수정 횟수', help: '기본 2. 1부터 4까지. S와 M 카드' },
  stopAt: { label: '멈추는 핵심 수정 횟수', help: '기본 2. 1부터 4까지. L 카드' },
  gapSeconds: { label: '담당자를 바꾸기 전 확인 간격 (초)', help: '기본 5. 5부터 60까지. 같은 작업이 두 번 나가는 일을 막습니다' }
}
export const SAVE_PROBLEM: Record<string, string> = {
  range: '허용 범위 안의 정수를 적어 주세요.',
  order: '1단계, 2단계, 3단계 순서로 작아져야 합니다.',
  conflict: '다른 곳에서 먼저 바꿨습니다. 새 값을 확인하고 다시 저장하세요.',
  corrupt: '설정 파일이 손상돼 저장하지 않았습니다.',
  'newer-schema': '더 새로운 GMMP가 저장한 설정이라 바꾸지 않았습니다. GMMP를 업데이트하세요.',
  'mode-missing': '모드를 찾을 수 없습니다. 목록을 새로 고치세요.',
  busy: '다른 프로그램이 저장하고 있습니다. 잠시 뒤 다시 저장하세요.',
  // paths.mjs lets nothing be written below the folder that holds the plugin folder; where Orca installs a plugin, that is never the home folder
  'write-refused': '플러그인이 놓인 폴더 때문에 저장할 수 없습니다. Orca에서 플러그인을 다시 설치하세요.'
}
export const saveProblem = (code: string): string => SAVE_PROBLEM[code] ?? `저장하지 못했습니다 (${code}).`

export function versionLine(v: VersionView): string {
  if (v.state === 'none') return v.canCheck ? '최신 버전 확인 전' : '업데이트 확인은 아직 연결되지 않았습니다'
  if (v.state === 'failed') return '최신 버전을 확인하지 못했습니다'
  if (v.state === 'unknown' || !v.latest) return '최신 버전을 알 수 없습니다'
  return v.state === 'current' ? '최신 버전입니다' : v.state === 'ahead' ? `공개된 최신 ${v.latest}보다 새 버전입니다` : `최신 ${v.latest}${v.state === 'major' ? ' (큰 업데이트)' : ''}`
}
export const VERSION_PROBLEM: Record<string, string> = {
  'not-connected': '이 기능은 아직 연결되지 않았습니다.',
  'check-failed': '최신 버전을 확인하지 못했습니다. 인터넷 연결을 확인하세요.',
  'nothing-to-prepare': '준비할 새 버전이 없습니다.',
  'in-progress': '이미 새 팩을 준비하고 있습니다. 잠시 기다려 주세요.',
  'no-pack': '지금 쓰는 GMMP 팩을 찾을 수 없습니다. gm3를 쓰지 않는다면 설정 탭에서 팩 폴더를 지정하세요.',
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
  'wizard-not-opened': '새 팩은 준비했지만 설치 마법사를 열지 못했습니다. 지금 팩 옆의 새 폴더에서 마법사를 직접 여세요.',
  stopped: '준비를 멈췄습니다. 다시 누르면 처음부터 준비합니다.',
  'folder-not-pack': '그 폴더는 GMMP 배포 팩이 아닙니다. manifest.json이 있는 팩 폴더의 전체 경로를 적어 주세요.',
  'folder-not-saved': '폴더를 저장하지 못했습니다. 잠시 뒤 다시 누르세요.'
}
export const PREPARED = '새 팩을 준비했습니다. 새 터미널에 열린 설치 마법사에서 내용을 확인하고 승인하세요. 설치를 마치면 플러그인도 새 팩의 폴더로 다시 설치하세요.'
/** With one of these the button to try again would only repeat the same stop; the release page is what helps. */
export const NEEDS_PAGE = ['hash-mismatch', 'no-hashes', 'bad-release', 'pack-damaged', 'pack-too-old', 'unsafe-path']
const KEPT = ['not-connected', 'check-failed', 'nothing-to-prepare', 'in-progress', 'folder-not-pack', 'folder-not-saved']
export const versionProblem = (code: string): string => VERSION_PROBLEM[code] ? `${VERSION_PROBLEM[code]}${KEPT.includes(code) ? '' : ' 지금 팩과 설치된 모드는 그대로입니다.'}` : `업데이트를 준비하지 못했습니다 (${code}). 지금 팩과 설치된 모드는 그대로입니다.`
