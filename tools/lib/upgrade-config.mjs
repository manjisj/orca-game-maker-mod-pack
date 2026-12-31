// v3.8.1 upgrade of an installed mode without the wizard: "plan --upgrade" takes the installed config.json as it is and changes only what names the pack
// (packVersion, externalSkills.pinSha256), the same two values the wizard changes when it opens an installed mode. The result is a file of its own,
// because details and install read every input again from its path and compare its hash. The installed file is never written here.
import fs from 'node:fs';
import path from 'node:path';
import { parseInput, schemaErrors } from './accounts.mjs';
import { loadPayload, DEFAULT_PAYLOAD, TOOL, CONFIG_VERSION_MSG } from './plan.mjs';
import { checkOutput, cmpKey, physical, joinP } from './paths.mjs';
import { hashCanonical, clone, sha256Buf } from './canonical-json.mjs';
import { parseVersion, compareVersions } from './update-check.mjs';
import { pretty } from './render.mjs';

/** The config with the version and the pin of this pack, without the recomputed derived block and the record of the old install. Everything else keeps
 *  its value; cfg is not changed. */
export function upgradeConfig(cfg, pin, version = TOOL.version) {
  const next = clone(cfg);
  delete next.derived;
  next.install = null;
  next.packVersion = version;
  next.externalSkills.pinSha256 = hashCanonical(pin);
  return next;
}
/** Where the upgraded config of the plan at out goes unless the caller names a place. It has to stay as long as the plan is meant to be used; whoever chose
 *  the folder of the plan removes both together. */
export const upgradePath = (out) => out + '.upgrade-config.json';

const stop = (status, exitCode) => (code, message) => ({ result: { status, exitCode, findings: [{ code, class: 'ERROR', message: String(message).slice(0, 400) }] } });
const usage = stop('USAGE', 64), block = stop('BLOCK', 2), stale = stop('STALE', 5), broken = stop('ERROR', 70);
/** Checks everything first and then creates the upgraded config (never over a file that is there). out is the checked path of the plan, draftOut the wanted
 *  path or undefined, others the other input files. {config, data, discard, current} or {result} (the answer of the command: nothing was written). */
export function prepareUpgrade({ configPath, orcaHome, payloadDir, out, draftOut, others = [] }) {
  let cfg, pl, seen;
  const real = (p) => cmpKey(physical(path.resolve(p)));
  try { const raw = fs.readFileSync(configPath); seen = sha256Buf(raw); cfg = parseInput(raw.toString('utf8'), 'config'); } catch (e) { return e.code ? usage('E00.usage', 'config unreadable: ' + e.code) : block('E00.config-schema', e.message); }
  if (cfg && typeof cfg === 'object' && !Array.isArray(cfg) && 'schemaVersion' in cfg && cfg.schemaVersion !== 3) return block('E00.config-version', CONFIG_VERSION_MSG);
  const errors = schemaErrors('config', cfg);
  if (errors.length) return block('E00.config-schema', 'config schema: ' + errors.slice(0, 3).join('; '));
  if (!cfg.install) return usage('E00.usage', '--upgrade needs the config of an installed mode; this one was never installed');
  // an old copy would silently bring back old choices: the file has to be the one the mode has now, byte for byte (mode id and installId included)
  let now = null;
  try { const p = joinP(joinP(orcaHome, cfg.mode.id), 'config.json'); if (fs.lstatSync(p).isFile()) now = sha256Buf(fs.readFileSync(p)); } catch { /* not installed here */ }
  if (!now) return usage('E00.usage', '--upgrade: the mode ' + cfg.mode.id + ' is not installed in this Orca home');
  if (now !== seen) return stale('E30.stale-base', '--config is not the config.json that the mode ' + cfg.mode.id + ' has now; use the installed file');
  const from = parseVersion(cfg.packVersion), to = parseVersion(TOOL.version);
  if (!from || compareVersions(from, to) > 0) return block('E00.pack-version', 'the installed mode is of version ' + cfg.packVersion + ', this pack is ' + TOOL.version + '; use a pack of the same or a later version');
  try { pl = loadPayload(payloadDir || DEFAULT_PAYLOAD); for (const p of others) fs.accessSync(p, fs.constants.R_OK); } catch (e) { return usage('E00.usage', 'input unreadable: ' + (e.code || e.message)); }
  if (pl.blErrors.length) return broken('E15.baseline', 'payload recommendation-baseline.json invalid: ' + pl.blErrors.slice(0, 4).join('; '));
  const target = checkOutput(draftOut ?? upgradePath(out), { orcaHome });
  if (target.error) return usage('E00.usage', target.error);
  if (real(target.path) === real(out)) return usage('E00.usage', '--draft-out and --out are the same file');
  const next = upgradeConfig(cfg, pl.pin), discard = () => fs.rmSync(target.path, { force: true });
  try { fs.mkdirSync(path.dirname(target.path), { recursive: true }); fs.closeSync(fs.openSync(target.path, 'wx', 0o600)); }
  catch (e) { return e.code === 'EEXIST' ? usage('E00.usage', 'the file of the upgraded config is already there: ' + target.path + '; remove it together with its plan, or name another --out') : broken('E42.io-error', 'the upgraded config was not written: ' + e.code); }
  try { fs.writeFileSync(target.path, pretty(next), { flush: true }); } catch (e) { discard(); return broken('E42.io-error', 'the upgraded config was not written: ' + e.code); }
  return { config: target.path, data: { modeId: cfg.mode.id, installId: cfg.install.installId, from: cfg.packVersion, to: next.packVersion, pinChanged: next.externalSkills.pinSha256 !== cfg.externalSkills.pinSha256, config: target.path }, discard,
    // the plan must stand on the mode as it was read above; otherwise a choice made in between would be undone
    current: (r) => { const at = r.preimage.base.modeFolders[0]; return at.state === 'v3-same' && at.entries['config.json'].sha256 === seen; } };
}
