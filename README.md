# Game Maker Mod Pack (GMMP) v3.6.3 for Orca

**English summary.** An unofficial, dependency-free Node.js 20+ coordinator mode pack and local HTML setup wizard for **Orca**, built for multi-agent game development workflows. Supports **dynamic Orca-supported AI agents** (Claude, Codex, Antigravity, DeepSeek Harness `dsh`, Pi, OMP, and more), a **built-in EN / KR language switcher** (Korean system language defaults to KR; all other languages default to EN), **Track Editor Mode** (6 built-in tracks + up to 3 custom tracks), **2D/3D Art separation & Audio slot** (Suno ToS-compliant web semi-auto ready), **router-safe personal local skills**, **1-click open-session update notices**, **10-minute idle auto-close with live countdown**, atomic backup/rollback installs, and read-only symlink integration with [`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (Apache-2.0, installed globally via `-g` and not bundled in this repo).

> Unofficial personal-use tool. Not affiliated with Anthropic, OpenAI, Google, DeepSeek, or Orca.

---

**게임메이커 모드 팩(GMMP) v3.6.3**은 오르카(Orca)에서 게임 개발 작업을 여러 AI 에이전트 트랙으로 나눠 진행하고, 교차 검수 · 1:1 쿼터 백업 · 트랙 커스텀 편집 · 게임개발 전문 스킬 및 개인 스킬 연결을 한 번에 구성해 주는 비공식 모드 팩 및 로컬 HTML 설치 마법사입니다.

> 비공식 개인용 도구입니다. Anthropic, OpenAI, Google, DeepSeek, Orca 및 각 제품과 무관합니다.

## 주요 기능 (v3.6.3)

- **무의존 로컬 HTML 설치 마법사 & 상단 `EN / KR` 전환**: 별도 npm 패키지 없이 Node.js 20 이상만으로 로컬 브라우저(`127.0.0.1` + 1회용 세션 토큰)에서 실행됩니다. 시스템 언어가 한국어일 때만 `KR`, 그 외 언어는 `EN`으로 자동 시작하며 상단에서 즉시 전환할 수 있습니다.
- **미조작 10분 자동 종료 & 상단 실시간 카운트다운**: 화면 상단에 남은 자동 종료 시간과 `↺ 리셋` 버튼이 표시되며, 클릭·키 입력 시 자동 연장되고 10분간 미조작 시 백그라운드 서버가 깔끔하게 자동 종료됩니다.
- **오르카 정식 지원 AI 제공업체 동적 지원 (v3.4+)**: `Claude`, `Codex`, `Antigravity`는 물론 오르카가 지원하는 추가 AI 에이전트(`DeepSeek Harness(dsh)`, `Pi`, `OMP` 등)를 환경 관측(`probe`)으로 자동 인식합니다. 1개만 켜면 단독 모드, 2개 이상이면 교차 검수 · 1:1 백업 모드로 구성됩니다.
- **2D / 3D 아트 분리 · 2D 코드 보정 백업 · 독립 검수 오디오 슬롯 (v3.5+)**:
  - 2D 아트와 3D 모델링·애니메이션 슬롯을 분리하고, 2D 코드 보정에도 1:1 백업을 제공합니다.
  - 오디오(효과음 · BGM)는 제작·검수 세션을 분리하며, 수노(Suno) 등 유료 웹 구독을 약관 준수 반자동 흐름으로 협업할 수 있습니다.
- **전용 트랙 편집 모드 (v3.6+)**:
  - 기본 6개 트랙(난이도별 3단계: 구현 · 기획 · 2D 아트 / 단일 모델: 2D 아트 코드 보정 · 3D 모델링·애니메이션 · 오디오 제작)의 표시명과 담당 범위를 확인·수정할 수 있습니다.
  - 4개 유형 템플릿(코드·엔진형, 문서·기획형, 시각·아트형, 오디오·미디어형)에서 **사용자 추가 트랙을 최대 3개**까지 추가할 수 있으며, **단일 모델(간단) ↔ 난이도별 3단계(단순 S · 보통 M · 복잡 L)** 전환과 `PLAYBOOK.md` 자동 반영을 지원합니다.
- **외부 게임개발 스킬팩 전역 설치(`-g`) & 개인 보유 스킬 무개조 연결**:
  - 공식 스킬팩(`gamedev-skills/awesome-gamedev-agent-skills`)을 전역(`-g`)으로 원클릭 설치·업데이트하고 분야별로 온/오프합니다.
  - `~/.agents/skills/`에 직접 넣어 둔 개인 스킬도 공식 `router` 원본을 건드리지 않고 자동 감지·연결합니다.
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
node tools/cli.mjs probe --out "$env:USERPROFILE\.orca\gm3-observations.json"
```

### 3. 로컬 설치 마법사 실행 (`wizard`)
```powershell
node tools/cli.mjs wizard `
  --orca-home "$env:USERPROFILE\.orca" `
  --observations "$env:USERPROFILE\.orca\gm3-observations.json" `
  --mode-id gm3
```
브라우저가 자동으로 열리지 않으면 터미널에 출력된 `http://127.0.0.1:<포트>/#token=...` 주소를 브라우저에 붙여 넣어 열어 주세요.

## 안전 장치 및 원복(롤백)

- 마지막 설치 버튼을 누르기 전까지 실제 `~/.orca` 폴더나 AI 스킬 폴더는 전혀 수정되지 않습니다.
- 설치 시 기존 파일은 `~/.orca/.backups/<모드ID>/<트랜잭션ID>/`에 자동 백업되며, 완료 화면에 표시되는 롤백 명령 1줄로 이전 상태로 복원할 수 있습니다.
- 외부 게임개발 스킬 원본(`~/.agents/skills`)은 읽기 전용으로 취급하며, AI 도구 폴더에는 바로가기(링크)만 연결·정리합니다.

## 버전 이력

- **v3.6.3 (현재)**: 외부 스킬팩 전역 설치(`-g`) 적용, 공개 README 출처·문서 정비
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
