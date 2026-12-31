---
name: mode-settings
description: GMMP settings, live limits, update notices. Read before settings changes and after mode updates.
---
<!-- gmmp-pack-file v1: written by GMMP; the next install replaces edits and keeps a backup -->
# Settings

- Every `config.json` choice (pools, cells, judges, homes, skills): change only via `partial-edit` and a new 1-page approval, not by hand. Pool shrink: suggestions first, then one edit file with `baseSha256`. New cells come from `recommend` (interview Q1-Q6).
- Before each start: `tools/mode-runtime.mjs show --mode-dir <mode> --records <checkpoints>` (paths: `worker-routing`); its numbers win. Exit 3: start nothing. OFF provider: 1:1 backup or wait; its running work goes on.
- Parallel level: no review, `partial-edit` or reinstall. Level 1: 2 cards at once, 75% left; level 2 (default): 3, 50%; level 3: unlimited, 25%. A card with running workers counts once. Left, for a second card on a provider: 100 - the higher `usedPercent` of `session` (5h) and `weekly` in `orca account list --json` `rateLimits.<provider>` (gm3: `parallel` verb). No numbers: go until a quota error. At a limit hold new cards. Level named: save `{"level":N}` as `parallel.json` in the checkpoint folder, plus `"setAt"`: `toISOString()`. Reread on resume.
- After a mode update, notify the other open user/coordinator sessions of `{{MODE_ID}}`: `orca worktree ps --json`, then `orca orchestration send --type status` (canonical paths, prior backup; non-interrupting, no new approval).
