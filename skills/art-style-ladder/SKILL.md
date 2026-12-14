---
name: art-style-ladder
description: GMMP art track rules - reference gate, measurable regression checks against the best version, and the 4-step correction ladder for 2D source art and UI mockups. Use for every art FIX verdict; asset generation craft itself comes from the skills chosen by router.
---
# Art style ladder (GMMP)

Domain craft (generation, sprites, UI layout) comes from the skills router picks, usually `create-game-assets` and `game-ui-ux`. This skill owns only the gates below.

## Reference gate
- No approved reference: ask the user to approve a provisional one. Record its sha256 and `approvedAt`; it stays in force until a final reference replaces it. The card then runs the Art L sequence and keeps `art.promotedToL`.
- Every visual review compares the candidate with the reference and with the current best version, never with a summary.

## Retention
- Store the original and the best version read-only with hashes (`art.originalSha256`, `art.bestSha256`, `art.bestRevision`).
- A result judged worse than best is discarded at once and best is restored unchanged.

## Regression against best (measured when possible)
| Check | Worse when |
|---|---|
| Silhouette: alpha-mask IoU outside the declared edit region | strictly below 0.97 (0.97 passes) |
| Boundary: alpha 1-254 pixels within 2 px of the mask edge | count rises by strictly more than 10% |
| Fake transparency | a checkerboard pattern is detected (always worse) |
| Style checklist: palette, line weight, shading, proportion | any item flips from pass to fail |
| Palette drift, when computable | mean nearest-palette delta E (CIE76, 8 colours) rises by more than 6 |

No alpha or not a PNG: label the result `judged` and decide by the checklist alone. Report the measured numbers in the verdict evidence line.

## The 4-step ladder
1. Local fix by the owner, then visual review.
2. Code correction by `artCorrection` with its own model and effort (a model different from the owner, including a backup owner), then visual review. Check readiness first: configured, different model, not waiting on quota (on quota before any start, only switch per PLAYBOOK §7 to the approved `artCorrection.backupCell` matching `derived.artCorrectionBackup`, never a provider alone, recheck the actual owner model, quota and capabilities on that route), code.exec and image.view available. Not ready: pause with three choices (configure via partial-edit, skip to step 3, stop); issue no paid call just to try.
3. One clean regeneration after a written diagnosis, at the next tier (S to M, M to L; L stays L). A card that started at L gets exactly one regeneration.
4. Stop: deliver the best version and the defect list; the user picks manual fix, relaxed criteria or placeholder first.

Generic FIX escalation never applies to art except through step 3.

## Delegated calls
Each correction, regeneration or delegate call is an `outstandingOps` record: `accountableOwner`, a route-specific contributor (provider, MCP or manual), `inputPreimage` (best image, prompt, mask and spec hashes) and `inputRevision = sha256(canonical(inputPreimage))`. Apply a result only when its inputRevision matches the current best; otherwise mark it stale. Unknown outcome: no repeat paid call until reconciled.
