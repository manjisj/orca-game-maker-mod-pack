# GMMP update (agent session procedure)

Use only after the user asks to update this pack: the user pastes the wizard's request, or a wizard you launched ends as below. Run nothing from R before the yes and step 1. Ask the user, in the user's language, to confirm folder R and version X.Y.Z first; only a clear yes starts. Current version C, read as data: `node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).packVersion" "R/payload/config.template.json"` (on failure treat X as higher). If X's major number is higher than C's, in that confirmation show https://github.com/manjisj/orca-game-maker-mod-pack/releases/tag/vX.Y.Z, say a new major can change settings and behavior, and get an explicit yes to the major change before step 2. Commands work in PowerShell 5.1 and POSIX shells. OLD, NEW, BRANCH are values you record; pass each as one argument. Stop and report on any non-zero exit except where noted.

Launching the wizard: keep its job and the pack path R (the folder holding `tools/cli.mjs`). Wait for the job to exit, not just start. Act only on exit 0 with the last stderr line exactly `wizard closed (update-requested X.Y.Z)`; then ask the user to confirm R and X.Y.Z. Never put the wizard's token URL in chat.

1. Preconditions (all must hold, else stop and explain):
   - `git --version` works.
   - `git -C "R" rev-parse --show-toplevel` equals R (compare with / separators; case-insensitive on Windows).
   - `git -C "R" config --get remote.origin.url` is exactly one of `https://github.com/manjisj/orca-game-maker-mod-pack`, `git@github.com:manjisj/orca-game-maker-mod-pack`, `ssh://git@github.com/manjisj/orca-game-maker-mod-pack`, each also with `.git`.
   - `git -C "R" status --porcelain --untracked-files=no` prints nothing (local edits: stop and tell the user).
   - The wizard you launched has ended, or the user confirms no wizard is open.
   - No git folder (ZIP install): give the release page https://github.com/manjisj/orca-game-maker-mod-pack/releases; the user unpacks the new release into a new folder and runs that folder's wizard. Delete nothing.
2. Record: `git -C "R" rev-parse HEAD` gives OLD. `git -C "R" symbolic-ref -q --short HEAD` gives BRANCH (exit 1 means detached: BRANCH is empty, not an error). Show both.
3. Fetch the exact tag: `git -C "R" fetch --no-tags origin refs/tags/vX.Y.Z`, then `git -C "R" rev-parse --verify 'FETCH_HEAD^{commit}'` gives NEW.
4. Switch: `git -C "R" -c advice.detachedHead=false checkout --no-overwrite-ignore --detach NEW`. If it refuses, check that HEAD is still OLD (and BRANCH still current), report the files git named, and stop.
5. Check: `git -C "R" rev-parse HEAD` equals NEW; step 1 status prints nothing; `node "R/tools/cli.mjs" validate` prints one JSON line whose `version` is X.Y.Z (its exit 64 USAGE is expected).
6. Roll back if step 5 fails: BRANCH set: `git -C "R" checkout --no-overwrite-ignore BRANCH`; else `git -C "R" -c advice.detachedHead=false checkout --no-overwrite-ignore --detach OLD`. Confirm HEAD is OLD and the branch state is as recorded.
7. Report OLD, NEW, the version and that R is now on a detached HEAD (step 6's BRANCH command returns to the branch). The installed mode and Orca homes are unchanged; offer the new wizard to re-apply settings, run only on a yes.
