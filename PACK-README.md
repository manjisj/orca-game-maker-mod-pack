# GMMP v3.7 (ACCEPTED release)

Game Maker Mod Pack `3.7.5` on top of v3.7.4: updates for ZIP packs, task history (Hotfix 2), Orca 1.4.318 fixes and a clearer Korean wizard.

## What it is
A lean Orca coordinator mode: one `PLAYBOOK.md` (target 10,240 UTF-8 bytes; over it warns, over 32,768 blocks), five unique skills (`art-style-ladder`, `planning-content-ko`, `review-verdict`, `worker-routing`, `mode-settings`), a mode entry stub and a dependency-free Node.js 20+ CLI. v3.1 brought allowed pools, 22 cells, sealed 1:1 backups and the offline recommender. v3.2 adds an optional `backupPolicy` (role-group effort caps and per-cell backup overrides; the 22 primary cells never change), stateless preset apply with Q1 quick setup, one-line bulk backup rules, and a pure engine (`tools/lib/engine.mjs`) behind one I/O adapter (`engine-io.mjs`, `draft-io.mjs`) shared with the future wizard. External skill bodies are never copied.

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
`node --test "test/*.test.mjs"` (Node 20+, no packages; 24 suites). `node design/tools-check/validate-fixtures.cjs` runs the reference checker; `test/schema.test.mjs` asserts zero drift with `tools/lib`; `test/upgrade-parity.test.mjs` compares against goldens frozen from `source/v3.1`.

## Known Limitations
A non-cooperating process that changes a target between the final identity check and the rename is not excluded (no kernel no-replace primitive in Node.js `fs`); cooperating runs are serialized by locks.

## 로컬 설치 마법사

터미널에서 `node tools/cli.mjs wizard --orca-home "<절대 경로>" --observations "<관측 JSON 절대 경로>"`를 실행합니다. 기존 초안은 `--config`로 지정합니다. 출력된 주소에 세션 토큰이 있으므로 터미널에서 열고 stdout 리디렉션은 피하세요. 빠른 설치 또는 세부 설정을 마친 뒤 봉인 요약을 읽고 표시된 승인문을 직접 입력합니다. 설치 결과에 롤백 명령이 표시됩니다.

## 업데이트

마법사는 GMMP와 외부 스킬 팩을 따로 확인합니다. `--no-update-check`로 두 조회를 끄며 첫 설치는 가능합니다. GMMP 업데이트는 창을 닫고 승인 후 `UPDATE.md`에 따라 git 또는 새 팩 폴더로 진행합니다. 팩 설치·갱신·복구는 직접 선택하면 npm으로 전역 파일을 덮어쓸 수 있습니다.
