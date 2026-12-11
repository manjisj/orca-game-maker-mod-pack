# Game Maker Mod Pack (GMMP) v3.7.2 for Orca

**English summary.** An unofficial, dependency-free Node.js 20+ coordinator mode pack and local HTML setup wizard for **Orca**, built for multi-agent game development workflows. Supports **dynamic Orca-supported AI agents** (Claude, Codex, Antigravity, DeepSeek Harness `dsh`, Pi, OMP, and more), a **built-in EN / KR language switcher** (Korean system language defaults to KR; all other languages default to EN), **Track Editor Mode** (6 built-in tracks + up to 3 custom tracks), **2D/3D Art separation & Audio slot** (Suno ToS-compliant web semi-auto ready), **router-safe personal local skills**, **1-click open-session update notices**, **10-minute idle auto-close with live countdown**, a **read-only update check with a one-click hand-off to a git update run by your agent session** (git clones, new major versions too after a warning and the release link; ZIP installs get the release link and unpack steps), atomic backup/rollback installs, and read-only symlink integration with [`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (Apache-2.0, installed globally via `-g` and not bundled in this repo).

> Unofficial personal-use tool. Not affiliated with Anthropic, OpenAI, Google, DeepSeek, or Orca.

---

**게임메이커 모드 팩(GMMP) v3.7.2**는 오르카(Orca)에서 게임 개발 작업을 여러 AI 에이전트 트랙으로 나눠 진행하고, 교차 검수 · 1:1 쿼터 백업 · 트랙 커스텀 편집 · 게임개발 전문 스킬 및 개인 스킬 연결을 한 번에 구성해 주는 비공식 모드 팩 및 로컬 HTML 설치 마법사입니다.

> 비공식 개인용 도구입니다. Anthropic, OpenAI, Google, DeepSeek, Orca 및 각 제품과 무관합니다.

## 주요 기능 (v3.7.2)

- **업데이트 확인 & 세션 업데이트 (v3.7+)**: 설치 마법사 상단에 현재 버전과 최신 공개 릴리스를 표시하고, 새 버전이 있으면 `업데이트` 버튼으로 에이전트 세션에 git 업데이트를 맡깁니다. v3.7.1부터는 새 주 버전(예: v4)도 경고와 릴리스 링크를 보여 준 뒤 같은 버튼으로 맡길 수 있습니다(아래 '업데이트' 참고).
- **무의존 로컬 HTML 설치 마법사 & 상단 `EN / KR` 전환**: 별도 npm 패키지 없이 Node.js 20 이상만으로 로컬 브라우저(`127.0.0.1` + 1회용 세션 토큰)에서 실행됩니다. 시스템 언어가 한국어일 때만 `KR`, 그 외 언어는 `EN`으로 자동 시작하며 상단에서 즉시 전환할 수 있습니다.
- **미조작 10분 자동 종료 & 상단 실시간 카운트다운**: 화면 상단에 남은 자동 종료 시간과 `↺ 리셋` 버튼이 표시되며, 클릭·키 입력 시 자동 연장되고 10분간 미조작 시 백그라운드 서버가 깔끔하게 자동 종료됩니다.
- **오르카 정식 지원 AI 제공업체 동적 지원 (v3.4+)**: `Claude`, `Codex`, `Antigravity`는 물론 오르카가 지원하는 추가 AI 에이전트(`DeepSeek Harness(dsh)`, `Pi`, `OMP` 등)를 환경 관측(`probe`)으로 자동 인식합니다. 1개만 켜면 단독 모드, 2개 이상이면 교차 검수 · 1:1 백업 모드로 구성됩니다.
- **2D / 3D 아트 분리 · 2D 코드 보정 백업 · 독립 검수 오디오 슬롯 (v3.5+)**:
  - 2D 아트와 3D 모델링·애니메이션 슬롯을 분리하고, 2D 코드 보정에도 1:1 백업을 제공합니다.
  - 오디오(효과음 · BGM)는 제작·검수 세션을 분리하며, 수노(Suno) 등 유료 웹 구독을 약관 준수 반자동 흐름으로 협업할 수 있습니다.
- **전용 트랙 편집 모드 (v3.6+)**:
  - 기본 6개 트랙(난이도별 3단계: 구현 · 기획 · 2D 아트 / 단일 모델: 2D 아트 코드 보정 · 3D 모델링·애니메이션 · 오디오 제작)의 표시명과 담당 범위를 확인·수정할 수 있습니다.
  - 4개 유형 템플릿(코드·엔진형, 문서·기획형, 시각·아트형, 오디오·미디어형)에서 **사용자 추가 트랙을 최대 3개**까지 추가할 수 있으며, **단일 모델(간단) ↔ 난이도별 3단계(단순 S · 보통 M · 복잡 L)** 전환과 `PLAYBOOK.md` 자동 반영을 지원합니다.
  - v3.7.2부터 추가 트랙 · 3D · 오디오 트랙의 검수 순서와 담당 모델이 진행 지침(`PLAYBOOK.md`)과 카드 기록 형식에 연결됩니다. 추가 트랙은 같은 유형 기본 트랙의 검수 순서를 따르고, 오디오는 제작 검수 → 이용자 청취 확인 순서로 진행합니다.
- **외부 게임개발 스킬팩 전역 설치(`-g`) & 개인 보유 스킬 무개조 연결**:
  - 공식 스킬팩(`gamedev-skills/awesome-gamedev-agent-skills`)을 전역(`-g`)으로 원클릭 설치·업데이트하고 분야별로 온/오프합니다.
  - `~/.agents/skills/`에서 공식 스킬팩 밖의 스킬을 찾아 **시스템 스킬**과 **개인 스킬**로 나눠 보여 줍니다. 시스템 스킬(Orca와 에이전트 도구가 넣어 둔 `orca-cli`, `orchestration`, `find-skills` 등)은 기본으로 켜져 있고, 개인 스킬은 고른 것만 켜집니다.
  - 켠 스킬은 각 AI 스킬 폴더에 링크로 연결되고 작업자용 스킬(`skills/worker-routing/SKILL.md`)의 "router 다음 확인" 줄에 들어갑니다. 공식 `router` 원본은 건드리지 않으며, AI 폴더에 이미 들어 있는 시스템 스킬은 그대로 둡니다.
  - **개인 스킬 우선** 스위치(기본 켬) 하나로, 개인 스킬과 외부 게임개발 스킬의 내용이 부딪칠 때 어느 쪽을 따를지 정합니다. 시스템 스킬에는 적용되지 않습니다. 개인 스킬을 찾을 폴더는 고급 설정에서 최대 4곳까지 더할 수 있습니다(기본은 `~/.agents/skills/` 한 곳).
- **설치 완료 요약 & 열린 세션 원클릭 알림**:
  - 설치 완료 화면에서 적용 경로, 백업 경로, 연결된 트랙·스킬 요약을 확인하고, 현재 열려 있는 동일 모드 세션들에 작업 중단 없는 상태 알림(`--type status`)을 버튼 한 번으로 발송할 수 있습니다.

## 요구 사항

- **Node.js 20 이상** (외부 npm 패키지 의존성 없음)
- **Orca** 및 사용할 AI CLI 1개 이상 (`claude`, `codex`, `agy`, `dsh` 등)

## 빠른 시작

### 1. 저장소 내려받기
```bash
git clone https://github.com/manjisj/orca-game-maker-mod-pack.git
cd orca-game-maker-mod-pack
```

### 2. 현재 PC 환경 관측 (`probe`)
```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\gmmp-observations" | Out-Null
node tools/cli.mjs probe `
  --orca-home "$env:USERPROFILE\.orca" `
  --out "$env:USERPROFILE\gmmp-observations\observations.json"
```
관측 파일은 Orca 홈(`.orca`)과 이 저장소 폴더 **밖**의 전용 폴더에 둡니다(안에 두면 USAGE 오류로 멈춥니다).

### 3. 로컬 설치 마법사 실행 (`wizard`)
```powershell
node tools/cli.mjs wizard `
  --orca-home "$env:USERPROFILE\.orca" `
  --observations "$env:USERPROFILE\gmmp-observations\observations.json" `
  --mode-id gm3
```
브라우저가 자동으로 열리지 않으면 터미널에 출력된 `http://127.0.0.1:<포트>/#token=...` 주소를 브라우저에 붙여 넣어 열어 주세요. 이 주소에는 1회용 토큰이 있으니 채팅에 붙여 넣지 마세요.

마법사의 `업데이트` 버튼으로 마법사가 닫히면, 닫힌 화면에 표시된 요청 문장을 복사해 에이전트 세션(예: Claude, Codex)에 붙여 넣으세요(아래 '업데이트' 참고).

## 업데이트

- **확인만 합니다**: 설치 마법사가 열릴 때 공개 릴리스 정보를 한 번 읽기 전용으로 확인합니다(GitHub 공개 API, 5초 제한). 아무것도 내려받거나 바꾸지 않으며, `--no-update-check`로 끌 수 있습니다.
- **업데이트 버튼**: 새 버전이 있으면 `업데이트` 버튼이 보입니다. v3.7.1부터는 새 주 버전(예: v4)도 마찬가지입니다.
- **새 주 버전(예: v4)**: 버튼 옆에 `릴리스 보기` 링크(https://github.com/manjisj/orca-game-maker-mod-pack/releases)가 함께 보이고, 확인 창에 '새 주 버전은 설정과 동작이 바뀔 수 있습니다. 먼저 릴리스 노트를 읽어 주세요.' 경고와 `릴리스 노트 보기` 링크가 나옵니다. 에이전트 세션도 폴더와 버전을 확인받을 때 같은 경고와 릴리스 링크를 보여 주고, 주 버전이 바뀌는 데 대한 명확한 동의를 따로 받습니다.
- **버튼을 누른 뒤**: 누르면 마법사가 닫히고 닫힌 화면에 요청 문장이 표시됩니다. 에이전트 세션이 마법사를 실행했다면 그 세션이 이어받고, 터미널에서 직접 실행했다면 이 문장을 복사해 에이전트 세션에 붙여 넣으세요. 에이전트 세션은 먼저 폴더 경로와 버전을 확인받은 뒤 저장소의 `UPDATE.md` 절차대로 **같은 폴더**를 git으로 새 릴리스 태그로 전환합니다. 문제가 있으면 이전 커밋으로 되돌립니다. 새 폴더·백업 폴더를 만들지 않고, 사용자가 만든 파일(설정 초안, 관측 파일, 무시된 출력 등)은 지우거나 덮어쓰지 않습니다. 다만 새 릴리스에서 빠진 팩 파일은 버전 전환 과정에서 git이 지울 수 있습니다.
- **지원 설치 방식**: `업데이트` 버튼은 `.git` 폴더가 있는 폴더(위 `git clone`)에서만 보입니다. 세션은 이어서 원격 주소가 공식 저장소인지 확인하고, 아니면 멈춥니다. 저장소 파일을 직접 고친 경우에도 세션이 멈추고 알려 줍니다.
- **ZIP으로 받은 경우**: 마법사는 릴리스 링크와 함께(새 주 버전도 같습니다) '새 릴리스를 새 폴더에 풀고 그 폴더의 마법사를 실행하세요' 안내를 보여 줍니다. 릴리스 페이지에서 새 버전 ZIP을 받아 **새 폴더**에 풀고, 그 폴더에서 위 빠른 시작 2·3단계를 실행합니다. 지금 폴더는 그대로 두며, 필요 없으면 나중에 직접 지웁니다.
- **설치된 버전별 안내**: 버튼은 지금 설치된 마법사의 버전에 따라 다르게 동작합니다.
  - v3.6.3 이하를 `git clone`으로 받았다면 버튼이 없으므로, 저장소 폴더에서 한 번만 `git pull`을 실행해 최신 버전으로 올려 주세요.
  - v3.7.0이 설치된 `git clone` 폴더에서는 마법사의 `업데이트` 버튼으로 v3.7.2(같은 주 버전)로 올릴 수 있습니다. 다만 이미 설치된 v3.7.0은 새 주 버전(예: v4)에는 버튼 없이 링크만 보여 줍니다. 이때는 릴리스 페이지를 읽은 뒤 에이전트 세션에 직접 업데이트를 요청하거나, ZIP 방식처럼 새 폴더에 받아 설치합니다.
  - ZIP으로 받았다면 위 'ZIP으로 받은 경우'처럼 새 릴리스를 새 폴더에 풀고 그 폴더의 마법사를 실행합니다.
- **그 밖의 안내(`git clone` 폴더)**: 업데이트 뒤 폴더는 해당 릴리스에 고정(분리된 HEAD)됩니다. 다음 업데이트도 버튼으로 하면 되고, `git pull`을 쓰려면 먼저 업데이트 때 세션이 기록한 원래 브랜치로 `git checkout --no-overwrite-ignore "<기록된 브랜치>"`를 실행합니다(무시된 로컬 파일을 덮어쓰지 않음). 처음부터 분리된 HEAD였다면 기록된 이전 커밋(OLD)으로만 되돌릴 수 있습니다. 설치된 모드 설정은 바뀌지 않으므로, 필요하면 새 마법사를 다시 실행해 적용합니다.

## 알려진 문제 (v3.7.2)

- 특정 Claude 계정(Orca 관리 계정)을 기록해 설치한 경우, 설정 파일 없이 `probe`만 실행한 관측 결과로 `validate`나 `plan`을 하면 `B1.account`로 막힙니다. 이때는 `probe`에 설치된 모드의 설정 파일을 붙여 다시 관측하세요: `--config "<Orca 홈>\<모드 ID>\config.json"` (예: `$env:USERPROFILE\.orca\gm3\config.json`). 다음 버전(v3.7.3)에서 고칩니다.
- **English:** an install that recorded a managed Claude account gets `B1.account` at `validate`/`plan` when they use observations from a plain `probe`; run `probe` again with `--config <Orca home>/<mode id>/config.json`. A fix is planned for v3.7.3.

## 안전 장치 및 원복(롤백)

- 마지막 설치 버튼을 누르기 전까지 실제 `~/.orca` 폴더나 AI 스킬 폴더는 전혀 수정되지 않습니다.
- 설치 시 기존 파일은 `~/.orca/.backups/<모드ID>/<트랜잭션ID>/`에 자동 백업되며, 완료 화면에 표시되는 롤백 명령 1줄로 이전 상태로 복원할 수 있습니다.
- 외부 게임개발 스킬 원본(`~/.agents/skills`)은 읽기 전용으로 취급하며, AI 도구 폴더에는 바로가기(링크)만 연결·정리합니다.

## 버전 이력

- **v3.7.2 (현재)**: 추가 트랙 · 3D · 오디오 트랙을 진행 지침과 카드 기록 형식에 연결(추가 트랙은 같은 유형 기본 트랙의 검수 순서, 오디오는 제작 검수 → 이용자 청취 확인, 설치 뒤 `partial-edit`로 수정 가능), 시스템 스킬(기본 켬)과 개인 스킬(골라서 켬) 구분 표시와 **개인 스킬 우선** 스위치, 여러 줄로 쓴 스킬 설명 읽기 수정, 진행 지침을 줄여 큰 설정에서도 설치가 막히지 않게 함(작업자용 규칙은 `skills/worker-routing`, 설정 변경 절차는 `skills/mode-settings`로 이동, 10,240바이트를 넘으면 경고만), 대화 압축·재개 뒤 진행 지침 다시 읽기, 사용량 한도 때 같은 세션을 이어서 쓰는 규칙, 설치 마법사 1단계의 기본 선택을 **세부 설정**으로 변경(빠른 설치는 그대로 고를 수 있음)
- **v3.7.1**: 새 주 버전(예: v4)도 `업데이트` 버튼으로 맡김(릴리스 링크 유지, 확인 창과 세션 확인에 주 버전 경고 추가), Windows에서 npm으로 설치한 Claude·Codex 감지와 Antigravity 로그인 확인 수정
- **v3.7.0**: 설치 마법사 업데이트 확인과 `업데이트` 버튼(세션이 확인 후 git으로 같은 폴더 전환, `UPDATE.md`), 작성자·단계 검수자 세션 재사용 규칙(같은 디스패치로 다음 게이트 전달)
- **v3.6.3**: 외부 스킬팩 전역 설치(`-g`) 적용, 공개 README 출처·문서 정비
- **v3.6.2**: 화면 상단 미조작 자동 종료 실시간 카운트다운 및 `↺ 리셋` 버튼 추가
- **v3.6.1**: 미조작 10분 자동 종료, 상단 `EN / KR` 언어 전환(시스템 언어 자동 감지), 트랙 편집 모드 기본 단일 트랙 3종 표시 및 상하단 완료/취소 버튼 보강
- **v3.6.0**: 전용 트랙 편집 모드(단일 ↔ 난이도별 3단계 전환), 한글 난이도 표기(`단순 S · 보통 M · 복잡 L`), `router` 무개조 개인 로컬 스킬 연결, 설치 완료 상세 요약 및 열린 세션 원클릭 업데이트 알림
- **v3.5.0**: 2D / 3D 아트 분리, 2D 코드 보정 1:1 백업, 독립 검수 오디오 슬롯(웹 반자동 지원)
- **v3.4.0**: 오르카 정식 지원 추가 AI 에이전트(`DeepSeek Harness(dsh)`, `Pi`, `OMP` 등) 동적 확장
- **v3.3.0**: 외부 스킬팩 최신 업데이트·동적 동기화, 1-3개 제공자 통합 토글, 3·4단계 부분 되돌리기, 플로팅 툴팁

## 라이선스 및 출처 (License & Attribution)

- 본 모드 팩 코드: **MIT License** ([LICENSE](./LICENSE))
- 외부 게임개발 스킬 팩 (별도 설치 · 링크 연동): [`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (**Apache-2.0**)
  - Optional game-development skills are installed separately by the user directly from the official repository and linked read-only without modification. No files from that repository are bundled or redistributed in this repository.
