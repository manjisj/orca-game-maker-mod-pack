---
name: mode-settings
description: GMMP coordinator procedure for changing the settings of an installed mode and for telling open sessions about a mode update. Read it before any settings change and right after a mode update.
---
<!-- gmmp-pack-file v1: written by GMMP; the next install replaces edits and keeps a backup -->
# Mode settings (GMMP mode {{MODE_ID}})

- Pools, cells, extra tracks, backups, judges, correction, delegates, homes or skills change only via `partial-edit` and a new 1-page approval. Pool shrink: suggestions first, then one edit file with `baseSha256`. New cells come from `recommend` (interview Q1-Q6). Never hand-edit installed files.
- Parallel level is runtime state, not a setting: no review, `partial-edit` or reinstall. A provider already running a card takes another when its remaining quota is at least 75% (level 1), 50% (level 2, default) or 25% (level 3). Remaining = 100 - the higher `usedPercent` of `session` (5h) and `weekly` in `orca account list --json` `rateLimits.<provider>` (gm3: use the `parallel` verb). No numbers: allowed until a quota error. Below it, only hold new cards there. When the user names a level, save `{"level":N}` as `parallel.json` in the checkpoint folder. Reread it on resume.
- After a mode update, notify the other open user/coordinator sessions of `{{MODE_ID}}`: `orca worktree ps --json`, then `orca orchestration send --type status` (canonical paths, prior backup; non-interrupting, no new approval).
