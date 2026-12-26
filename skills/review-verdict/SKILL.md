---
name: review-verdict
description: GMMP dispatch and review rules for coordinators, stage reviewers and final QA. Apply domain skill closing checks, 5-line verdicts, FIX counts and escalation.
---
# Review verdict (GMMP)

Coordinator: require §4 in every spec. For long tests, estimate cost or mark unknown, define units and require done/left/delays per batch. Assign every tester these duties on success or failure: verify child exit per batch, keep first failure/repro, remove only verified own disposable paths without following links, protect originals/records/locks/backups, log residue/free space.
Group findings once. Each blocker needs impact or required criterion, proof and repro. Block data loss, contract, required accessibility/safety, play/recovery failures and unverified requirements. Record optional ideas separately with proof, owner and revisit date. No approval implied. New or tighter limits without user approval are optional ideas. At plan review check the 3 intent lines.
Directly retest changes, callers and counterexamples. Mark direct, compared (cite identical revision/environment/test/input/scope) or unverified. Expand on drift, gaps, failure or doubt. Keep required repeats and full pre-release regression. Gated QA must execute.
Coordinator: hash separate details with stable item keys in Evidence. On resume replay verdicts and reconcile attempts. After two minor verdicts on different issues per card, reassess scope/cost/all findings in the next spec. No automatic pass/escalation/deferral.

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
