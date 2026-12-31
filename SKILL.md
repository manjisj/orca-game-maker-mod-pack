---
name: gmmp-v3-installer
description: GMMP v3.8 installer and operator. Use when the user explicitly asks to set up, change or roll back the GMMP v3.8 game-maker mode with this CLI. Explaining the tool is not a start approval; real installs need explicit approval.
---
# GMMP v3.8 installer

`<cand>` = the absolute path of this folder. Run `node tools/cli.mjs <subcommand>` from it. `<out>` = an absolute output folder: in a release clone a dedicated folder outside `<cand>` and the Orca home; in a `build/` candidate `<cand>/qa/` (Orca homes and skills dirs under `<cand>/qa/tmp/`). Show Korean summaries; keep the JSON as evidence. Network: wizard release and skill checks, explicit pack add. Before launching the wizard or updating, read UPDATE.md. First setup: README.md steps 1-4 (`router` skill first).

## 6-step interview
Each step shows one recommended table and exactly two answers: `그대로 확정` or `원하는 칸만 수정`. Q2 also offers read-only preset previews (below); a preview is never an answer. Run `validate` after every answer and show its findings.

| Step | Show | Command |
|---|---|---|
| Discovery | per provider: CLI, account, login, launch mode, models and efforts, capabilities, router readability, evidence states | `probe --orca-home H --out <out>/obs.json [--config D]` |
| Q1 identity | display name, mode-id, triggers, collisions | `recommend --config-draft D --observations O --out <out>/cfg.json`, `validate` |
| Q2 allowed pools | per provider the default pool (ranked, non-legacy, observed); every probed unregistered model with its pool flag and state | `recommend` (B2.pool-empty, B2.pool-unranked, W5, I08) |
| Q3 company per role | 8 roles: provider and 1:1 quota backup (or none); `finalQa: null` = fresh stage reviewer session; art correction; delegates; preflight result for primary, backup, fallback QA and correction | `recommend`: exit 2 with B1/B3 means fix Q3 first, no Q4 table (`q4Offered: false`) |
| Q4 22 cells | only when `q4Offered: true`: 9 rows (track × S/M/L) × owner, reviewer, QA with origin, clamp reason (`기준 X → 허용 하한/상한/가장 가까운 허용값 Y`, ties pick the lower rung) and derived backups (read-only) | `validate` (B2.pool-range with suggestions, E06, W2) |
| Q5 preview | per home: entry link, external links to add, skipped and foreign items; nothing written | `plan --config C --observations O --orca-home H --out <out>/plan.json` |
| Q6 approval | exactly `data.summaryMarkdown` and its token | `install --plan P --approve APPROVE-xxxxxxxxxxxx` |

Unregistered models (Q2): if any `unregisteredModels[]` entry has `permissionRequired`, ask ONE question for all: `(보류)` keeps `lookupConsent: not-asked`; `공식 문서 조회 허용` sets `granted`, then you (not the CLI) read the vendor's official model page and write `placements[]` with `source: official-doc` and `ref`; `직접 순서 지정` writes `source: user` placements; `순위에서 제외` writes `declined[]`. The last two set `lookupConsent: denied`. Never ask again once answered. An unranked model is never auto-picked, but a cell may be set to it by hand (`직접·미등록`).

## Q2 preset preview (read-only)
Before answering Q2, `preset-preview --config-draft C --observations O --preset balanced|economy|max-performance [--payload P]` prints `data.preview.summaryKo` without writing C. Then ask Q2 again (the same two answers). `B2.pool-empty`: name the provider and ask: exclude it or pick an observed model; never replace silently.

## Presets and backup rules
`preset-apply --observations O --preset P (--config-draft C | --q1 Q) [--reset-manual] [--out F]`: show `manual` and its conflicts. `backup-rule --config-draft C --observations O (--rule "<rule>" | --clear-cap G) [--pin-all] [--out F]`: caps or per-cell backups.

Evidence: only `observed` is verified; `declared`/`inconclusive` raise W1; `missing` may BLOCK.

## Rules
- A Q2 or Q3 change deletes the affected cells in the draft so `recommend` refills them; Q4 edits are kept and only checked; origins are recomputed, never typed.
- A v3.0 config (`schemaVersion: 2`) is refused (`E00.config-version`): run the interview, then a full `plan`.
- Show the whole summary (if cut: parts of P's `derived`, check SHA-256). With `data.detail`, first offer all `details --plan P --page N`. BLOCK has no approval.
- B1-B5 cannot be acknowledged. Every WARN is shown first; overlap never moves a judge, it only requires a fresh session.
- Exit 5 STALE: plan again. Exit 4 LOCKED: wait. Exit 6: `rollback --orca-home H --mode-id M --break-stale-lock <lockId>`, then plan again. Rollback of a committed install needs `--tx <txId>`; exit 3 = a changed path was preserved, ask the user.

## Changes after install
`partial-edit --orca-home H --mode-id M --edit E.json --observations O --out <out>/edit.json`, E.json = `{"edits":[{"pointer":"/tracks/art/owner/cells/L","value":{"model":"...","effort":"high"}}]}`. Roots: mode id, name, triggers, `/providers/<p>` (account, allowedPool), `/tracks/<t>/<role>/provider|backup|cells[/<T>]`, `/tracks/<t>/finalQa`, `/artCorrection[/provider|model|effort|backup|backupCell]`, `/toolDelegates[/<i>[/route/model|effort]]`, `/recommendationPolicy`, `/backupPolicy[/overrides/<o>/model|effort]`, `/art3d[/<f>]`, `/audioProduction[/<f>]`, `/customTracks[/<i>[/<f>]]`, homes, skill selection, routing, runtime, developer overrides. Pool shrink: round 1 returns `data.suggestedEdits {baseSha256, edits}`; on consent submit it (round 2); a changed base is STALE. Approve the page with `install`.

Same choices, new version (gm3: 0 open cards): `plan --upgrade --config H/M/config.json`.

## Post-update open-session notice
List open user/coordinator sessions (`orca worktree ps --json`; no workers, daily checks, self) and send each `orca orchestration send --to <addr> --type status`: summary, `PLAYBOOK.md`/`config.json`, backup path, no new approval.

## Never
Run `orca account select`, write outside the candidate scope, look up model docs without `granted`, migrate a v2.x mode, copy external skill bodies, or commit and push without a separate user instruction.
