---
name: mode-settings
description: GMMP coordinator procedure for changing the settings of an installed mode and for telling open sessions about a mode update. Read it before any settings change and right after a mode update.
---
<!-- gmmp-pack-file v1: written by GMMP; the next install replaces edits and keeps a backup -->
# Mode settings (GMMP mode {{MODE_ID}})

- Pools, cells, extra tracks, backups, judges, correction, delegates, homes or skills change only via `partial-edit` and a new 1-page approval. Pool shrink: suggestions first, then one edit file with `baseSha256`. New cells come from `recommend` (interview Q1-Q6). Never hand-edit installed files.
- After a mode update, notify the other open user/coordinator sessions of `{{MODE_ID}}`: `orca worktree ps --json`, then `orca orchestration send --type status` (canonical paths, prior backup; non-interrupting, no new approval).
