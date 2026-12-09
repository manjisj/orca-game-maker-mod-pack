# Game Maker Mod Pack (GMMP) v3.6 for Orca

**English summary.** An unofficial, dependency-free Node.js 20+ coordinator mode pack and local HTML installation wizard for **Orca**, built for multi-agent game development workflows (Implementation, Planning, and Art tracks) with cross-review, optional 1:1 quota backups, atomic backup/rollback installs, and dynamic symlink integration with [`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (Apache-2.0, linked read-only without copying external skill bodies). Supports 1, 2, or 3 providers (**Claude**, **Codex**, **Antigravity**). **The wizard UI and this documentation are primarily in Korean.** This is an unofficial personal-use tool and is not affiliated with Anthropic, OpenAI, Google, or Orca.

---

**게임메이커 모드 팩(GMMP) v3.6**은 오르카(Orca)에서 **구현 · 기획 · 아트** 3개 분야의 게임 개발 작업을 여러 AI 에이전트로 나눠 진행하고, 교차 검수·1:1 백업·게임개발 전문 스킬 연결을 한 번에 구성해 주는 비공식 모드 팩 및 로컬 설치 마법사입니다.

> 비공식 개인용 도구입니다. Anthropic, OpenAI, Google, Orca 및 각 제품과 무관합니다.

## 주요 기능 (v3.6.3)

- **무의존 로컬 HTML 설치 마법사**: 별도 npm 패키지 설치 없이 Node.js 20 이상만으로 로컬 브라우저(`127.0.0.1` + 1회용 세션 토큰)에서 마법사를 실행합니다.
- **1 · 2 · 3개 AI 제공자 유연 지원**: `Claude`, `Codex`, `Antigravity` 중 보유한 1개만 선택해도 단독 모드로, 2-3개를 선택하면 교차 검수·1:1 쿼터 백업 모드로 자동 구성됩니다.
- **빠른 설치(2단계) & 세부 설정(6단계)**:
  - **1단계**: 모드 이름·호출어, 사용할 AI 회사 선택(끄면 제공자·역할·스킬 폴더에서 함께 제외)
  - **2단계**: `균형형` · `절약형` · `최대 성능형` 프리셋 즉시 적용 및 현세대 모델·추론 강도 선택
  - **3단계**: 구현·기획·아트 분야별 담당·단계 검수·최종 QA 회사 및 난이도(S/M/L)별 개별 배정, `기존 배정으로 되돌리기` 지원
  - **4단계**: 1:1 백업 회사, 백업 추론 강도 상한, 한 줄 일괄 규칙, 칸별 백업 수동 지정
  - **5단계**: 외부 게임개발 스킬 팩 원클릭 설치·최신 버전 확인/업데이트 및 분야별 온/오프 연결 (`.skill-lock.json` 동적 인식으로 신규 스킬·분야 자동 대응)
  - **6단계**: 변경 요약 확인 후 자동 백업·원자적 적용·1명령 롤백 제공

## 요구 사항

- **Node.js 20 이상** (외부 npm 패키지 의존성 없음)
- **Orca** 및 사용할 AI CLI (`claude`, `codex`, `agy` 중 1개 이상)

## 빠른 시작

### 1. 저장소 내려받기
```bash
git clone https://github.com/manjisj/orca-game-maker-mod-pack.git
cd orca-game-maker-mod-pack
```

### 2. 현재 PC 환경 관측 (`probe`)
```bash
node tools/cli.mjs probe --out "<절대경로>/observations.json"
```
(예: Windows PowerShell)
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

- 설치 버튼을 누르기 전까지 실제 `~/.orca` 폴더나 AI 스킬 폴더는 전혀 수정되지 않습니다.
- 설치 시 기존 파일은 `~/.orca/.backups/<모드ID>/<트랜잭션ID>/`에 자동 백업되며, 완료 화면에 표시되는 롤백 명령 1줄로 이전 상태로 복원할 수 있습니다.
- 외부 게임개발 스킬 원본(`~/.agents/skills`)은 읽기 전용으로 취급하며, AI 도구 폴더에는 바로가기(링크)만 연결·정리합니다.

## 로드맵

- **v3.6.3 (현재)**: 외부 스킬 팩 최신 업데이트·동적 동기화, 1-3개 제공자 통합 토글, 3·4단계 부분 되돌리기, 난이도별 자동 배정, 플로팅 툴팁
- **v3.6 (예정)**: 오르카가 정식 지원하는 추가 AI 에이전트(`DeepSeek Harness(dsh)`, `Pi`, `OMP` 등)로 제공업체 확장

## 라이선스 및 출처

- 본 모드 팩 코드: **MIT License** ([LICENSE](./LICENSE))
- 외부 게임개발 스킬 팩(링크 연동): [`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (Apache-2.0, 본 저장소에 스킬 본문을 복사하지 않습니다)

## Third-Party Skill Pack Attribution

- Optional game-development skills are installed separately by the user directly from the official [`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) repository (**Apache-2.0**) and linked without modification. No files from that repository are bundled or redistributed in this repository.
