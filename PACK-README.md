# GMMP v3.7 (ACCEPTED release)

Game Maker Mod Pack `3.7.6` on top of v3.7.5: numbered first setup with checks, model choices without silent swaps, Haiku-first economy.

## 처음 설치 / First setup
1. Node 20 이상(시험: Windows x64 22.18.0, 24.21.0)과 Orca를 설치하고 쓸 AI 도구에 로그인합니다. / Install Node 20+ and Orca; sign in to your AI tools.
2. 외부 게임개발 스킬 팩(최소 `router`)이 먼저 필요합니다. 없으면 4번 마법사 1단계에서 설치합니다. / The external skill pack (at least `router`) comes first; step 1 of the wizard can install it. `B3.router` blocks until it is readable.
3. `node tools/cli.mjs probe --orca-home "<abs home>" --out "<abs folder>/obs.json"`
4. `node tools/cli.mjs wizard --orca-home "<abs home>" --observations "<abs folder>/obs.json"`

업그레이드는 `UPDATE.md`만 따릅니다. / To upgrade, follow `UPDATE.md`.

## What it is
A lean Orca coordinator mode: one `PLAYBOOK.md` (target 10,240 UTF-8 bytes), five unique skills, a mode entry stub and a dependency-free CLI with allowed pools, 22 cells, sealed 1:1 backups and an offline recommender. External skill bodies are never copied.

## Commands
`node tools/cli.mjs <subcommand> [flags]` prints one JSON envelope `{tool, version, command, status, exitCode, findings, data}`.

| Subcommand | Purpose |
|---|---|
| `probe` | evidence (bounded timeout, 4 evidence states) into observations.json |
| `recommend` | Q3 preflight, default pools, 22 cells, 1:1 backups, unregistered models; 0 network calls |
| `validate` | config, observations, byte budgets: PASS, WARN, TEMPLATE or BLOCK |
| `preset-preview` | read-only Q2 preview of balanced, economy or max-performance; writes nothing |
| `preset-apply` | preset on a draft or a Q1 file; keeps manual values (`--reset-manual` clears); DRAFT or APPLIED |
| `backup-rule` | one bulk rule (`담당 백업 상한 = 높음`, `안티 S 백업 = neon 중간`) or `--clear-cap` |
| `plan` | sealed preimage (`gmmp-render-3`), planHash, 1-page summary and token |
| `install` | locked, journaled, staged transaction; needs `--approve APPROVE-xxxxxxxxxxxx` |
| `details` | full plan details, paged or `--out` |
| `partial-edit` | edit pointers (incl. `/backupPolicy`), re-validation, two-round repair |
| `rollback` | owned-only, conflict-safe, idempotent revert; `--break-stale-lock` |
| `build-pack` | validated bundle with manifest and SHA-256 tree hash |

Exit codes: 0 success, 2 BLOCK, 3 CONFLICT, 4 LOCKED, 5 STALE, 6 RECOVERY_REQUIRED, 64 USAGE, 70 ERROR.

## Boundaries
- Candidate scope: every Orca home and skills dir under `qa/tmp/`; outputs only under `out/` or `qa/`. Draft outputs never overwrite an input, the payload or a link; in place needs `--allow-in-place --base-sha256`.
- A v3.1 sealed plan is `B5.plan-version` (plan again). v3.1 configs stay valid; a v3.1 CLI refuses a v3.2 config. v3.0 configs are `E00.config-version`.

## Tests
`node --test "test/*.test.mjs"` (no packages). `node design/tools-check/validate-fixtures.cjs` runs the reference checker; `test/schema.test.mjs` asserts zero drift with `tools/lib`.

## Known Limitations
A non-cooperating process that changes a target between the final identity check and the rename is not excluded (no kernel no-replace primitive in Node.js `fs`); cooperating runs are serialized by locks.
If a provider lacks a preset's model (e.g. Antigravity without `gemini-4-neon`), nothing is replaced: pick a listed model or exclude it. / 프리셋 모델이 없으면 자동으로 바꾸지 않고 직접 고르거나 제외합니다.

## 로컬 설치 마법사

1단계가 준비 상태를 읽기만 하며 확인합니다. 기존 초안은 `--config`로 지정합니다. 주소에 세션 토큰이 있으므로 stdout 리디렉션은 피하세요. 설치 결과에 롤백 명령이 표시됩니다.

## 업데이트

`--no-update-check`로 GMMP와 스킬 팩의 새 버전 조회를 끕니다. 스킬 팩 설치·갱신·복구는 직접 선택할 때만 실행되며 npm으로 전역 파일을 덮어쓸 수 있습니다.
