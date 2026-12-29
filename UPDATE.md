# GMMP update (agents)

Upgrades only (first setup: README.md). Use only when the user pastes the wizard's request, or a wizard you launched ends as below. Run nothing from R before the yes and step 1. Ask the user, in their language, to confirm folder R and version X.Y.Z; only a clear yes starts. Current version C, read as data: `node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).packVersion" "R/payload/config.template.json"` (on failure treat X as higher). If X's major number is higher than C's, also show https://github.com/manjisj/orca-game-maker-mod-pack/releases/tag/vX.Y.Z, say a new major can change settings and behavior, and get an explicit yes to the major change before step 2. Stop and report on any unexpected exit code. Delete nothing.

Launching the wizard: keep its job and the pack path R. Wait for the job to exit, not just start. Act only on exit 0 with the last stderr line exactly `wizard closed (update-requested X.Y.Z)`; then ask the user to confirm R and X.Y.Z. Never put the wizard's token URL in chat.

1. Preconditions (else stop): no wizard is open. No `R/.git`: go to Pack. `git -C "R"` is G:
   - `G rev-parse --show-toplevel` equals R (Windows: ignore case and slash type).
   - `G config --get remote.origin.url` is `https://github.com/manjisj/orca-game-maker-mod-pack`, `git@github.com:manjisj/orca-game-maker-mod-pack` or `ssh://git@github.com/manjisj/orca-game-maker-mod-pack`, each also with `.git`.
   - `G status --porcelain --untracked-files=no` prints nothing.
2. Record OLD: `G rev-parse HEAD`; BRANCH: `G symbolic-ref -q --short HEAD` (exit 1: detached, empty).
3. `G fetch --no-tags origin refs/tags/vX.Y.Z`; NEW: `G rev-parse --verify 'FETCH_HEAD^{commit}'`.
4. `G -c advice.detachedHead=false checkout --no-overwrite-ignore --detach NEW`. If refused: HEAD must still be OLD; report files, stop.
5. HEAD equals NEW, status prints nothing, `node "R/tools/cli.mjs" validate` shows version X.Y.Z (exit 64 is expected).
6. If 5 fails: `G checkout --no-overwrite-ignore BRANCH`, or without BRANCH `G -c advice.detachedHead=false checkout --no-overwrite-ignore --detach OLD`. Confirm OLD.
7. Report OLD, NEW, detached HEAD. The installed mode is unchanged; offer the new wizard.

Pack: No git folder (ZIP install)
1. MH and TH: the `manifest.json SHA-256` and `treeSha256` lines in the text of the release page above (not a pre-release), never from the download.
2. In a new folder D outside R (`curl.exe` on Windows): `curl -fLo s.tgz https://github.com/manjisj/orca-game-maker-mod-pack/archive/refs/tags/vX.Y.Z.tar.gz`, `tar -xzf s.tgz`. Run nothing in D.
3. `node "R/build-pack.mjs" --adopt "D/orca-game-maker-mod-pack-X.Y.Z" --version X.Y.Z --manifest MH --tree TH` verifies it and makes K beside R. If it refuses, do not work around it; the user unpacks the new release into a new folder and runs that folder's wizard.
4. `node "K/tools/cli.mjs" validate` shows version X.Y.Z (exit 64 is expected). Keep R: it is the rollback and gm3 runs from it.
5. On a yes: new `probe`, then K's wizard: `--mode-id <mode>`, without --config. gm3: only with 0 active cards.

Orca plugin: on a yes, `orca plugin install "<new pack>/orca-plugin"` (the user approves again). Do not uninstall first; `orca plugin update` re-copies the old folder.
