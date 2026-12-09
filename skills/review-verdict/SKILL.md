---
name: review-verdict
description: GMMP v3.0 reviewer rules - the 5-line verdict, FIX(minor) and FIX(core) counting, reading originals instead of summaries, re-review scope and the escalation checklist. Use for every stage review and final QA verdict; domain checks come from each loaded skill's closing checks.
---
# Review verdict (GMMP v3.0)

## Before judging
- Load the owner's `loadedSkills.owner`, then classify the artifact yourself with router; add missing skills to `reviewerAdded` (at most 4). Never drop an owner skill.
- Read the originals: changed files, assets and test output. Never judge from the author's summary.
- On a re-review, read the changed parts and every affected caller, not only the diff.

## The 5 lines
1. Verdict: PASS | FIX(minor) | FIX(core) | STOP
2. Reason: one sentence.
3. Evidence: file:line, test name, or image region with the measured numbers.
4. Affected callers: what else this touches, or "none found" with how you searched.
5. Next gate: the next gate name, or what must change before this gate repeats.

Store the verdict with its revision and `verdictSha256`.

## FIX classes
- FIX(minor): local, no design change; fixed at the same tier.
- FIX(core): wrong design, broken contract, data loss risk, missing acceptance criterion, or the same minor item failing twice in a row.
- Count FIX(core) once per verdict, however many core defects it lists.
- Art uses the 4-step ladder instead (`art-style-ladder`).

## Escalation checklist
- Two FIX(core) at one tier: recommend escalation S to M or M to L.
- Two FIX(core) at L: STOP; propose a split or ask the user.
- Before a new writer starts, the coordinator must prove settlement (dispatch settled, no live process, two equal fingerprints at least 5 s apart). Name any missing proof in line 5.
- Final QA runs in a fresh session and judges the same revision as the last stage PASS.
