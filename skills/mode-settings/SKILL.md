---
name: mode-settings
description: GMMP settings, live numbers, OFF providers, update notices. Read it before any settings change and right after a mode update.
---
<!-- gmmp-pack-file v1: written by GMMP; the next install replaces edits and keeps a backup -->
# Mode settings

- Pools, cells, extra tracks, backups, judges, correction, delegates, homes or skills change only via `partial-edit` and a new 1-page approval. Pool shrink: suggestions first, then one edit file with `baseSha256`. New cells come from `recommend` (interview Q1-Q6). Never hand-edit installed files.
- Before each start: `tools/mode-runtime.mjs show --mode-dir <mode> --records <checkpoints>` (paths: `worker-routing`); its numbers win. Exit 3: start nothing. OFF provider: 1:1 backup or wait; its running work goes on.
- Parallel level: no review, `partial-edit` or reinstall. A provider with a card takes another from 75% (level 1), 50% (level 2, default) or 25% (level 3) left: 100 - the higher `usedPercent` of `session` (5h) and `weekly` in `orca account list --json` `rateLimits.<provider>` (gm3: `parallel` verb). No numbers: allowed until a quota error. Below: only hold new cards there. Level named: save `{"level":N}` as `parallel.json` in the checkpoint folder, plus `"setAt"`: `toISOString()`. Reread it on resume.
- After a mode update, notify the other open user/coordinator sessions of `{{MODE_ID}}`: `orca worktree ps --json`, then `orca orchestration send --type status` (canonical paths, prior backup; non-interrupting, no new approval).
