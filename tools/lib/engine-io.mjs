// v3.2 effectful adapter (V32_ENGINE_PLAN 1.2, D3/D4): every read, probe and write of preset-apply, backup-rule, preset-preview, plan and
// install goes through here; the pure engine (engine.mjs) computes. Call order (identical in tools/cli.mjs and the Card 2 wizard):
// loadInputs (with --q1 the K0 materialization) -> precheck (W0-W4, no write) -> scopeProbe(C.homes.allowlist) on that same C -> engine ->
// writeDraft (W5-W8, only on DRAFT with --out) -> buildPlan -> Q6 APPROVE-<12hex> -> executePlan.
import { pretty } from './render.mjs';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { removeTreeNoFollow } from './fsx.mjs';
import { TOOL_ROOT, physical, checkOutput, within, cmpKey, isCandidateMode, scopeRoot } from './paths.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { sha256Buf, hashCanonical } from './canonical-json.mjs';
import { check, loadSchemas as loadSchemaMap } from './schema-lite.mjs';
import { checkWrite, isAbs, expandHome } from './paths.mjs';
import { loadPayload, DEFAULT_PAYLOAD, CONFIG_VERSION_MSG, buildFromInputs, sealPlan, TOOL } from './plan.mjs';
import { baselineSha256, loadBaseline as loadBaselineFile } from './recommend.mjs';
import { materializeQ1, q1Error } from './preset.mjs';
import { install } from './txn.mjs';
import { probe } from './probe.mjs';
import * as draftIo from './draft-io.mjs';

export { TOOL };
/** The cached schema map (the engine validates with schemas.config, never through check()). */
export const loadSchemas = () => loadSchemaMap();
export const loadBaseline = (payloadDir) => loadBaselineFile(payloadDir);
export const probeEnv = (args) => probe(args);
const isV2 = (c) => !!c && typeof c === 'object' && !Array.isArray(c) && 'schemaVersion' in c && c.schemaVersion !== 3;
const pinShapeOk = (p) => !!p && typeof p === 'object' && !Array.isArray(p) && typeof p.canonicalRoot === 'string' && Array.isArray(p.skills)
  && p.skills.every((s) => !!s && typeof s === 'object' && !Array.isArray(s) && typeof s.name === 'string');
const fileMeta = (p, buf) => ({ path: p, bytes: buf.length, sha256: sha256Buf(buf) });
export const payloadMeta = (pl) => ({ path: pl.dir, treeSha256: pl.treeSha, pinSha256: pl.pinSha, pinCanonicalSha256: hashCanonical(pl.pin), baselineVersion: pl.bl.baselineVersion, baselineSha256: baselineSha256(pl.bl) });

/** Reads, hashes, parses and checks the inputs; with --q1 materializes K0 = materializeQ1(template, q1) and schema-checks it BEFORE returning,
 *  so the scope probe, the engine and the output all see one C. Returns {C, source, q1?, O, pl, inputsMeta, schemas, inputSha256} or
 *  {usage, code?} (USAGE 64) or {packError} (E15.baseline, ERROR 70). */
export function loadInputs({ configDraft = null, q1 = null, observations, payload = undefined }) {
  const hasPayload = payload !== undefined;
  for (const [k, v] of [['--config-draft', configDraft], ['--q1', q1], ['--observations', observations], ...(hasPayload ? [['--payload', payload]] : [])]) if (v !== null && !isAbs(v)) return { usage: k + ' must be absolute' };
  let cBuf, qBuf, oBuf, C, Q, O, pl;
  try {
    if (configDraft) { cBuf = fs.readFileSync(configDraft); C = JSON.parse(cBuf.toString('utf8')); }
    if (q1) { qBuf = fs.readFileSync(q1); Q = JSON.parse(qBuf.toString('utf8')); }
    oBuf = fs.readFileSync(observations); O = JSON.parse(oBuf.toString('utf8'));
    pl = loadPayload(hasPayload ? payload : DEFAULT_PAYLOAD);
  } catch (e) { return { usage: 'input unreadable: ' + e.message }; }
  const checked = validateValues(C,Q,!configDraft,O,pl);
  if (!checked.schemas) return checked;
  C = checked.C;
  const schemas = checked.schemas;
  const inputsMeta = configDraft ? { configDraft: fileMeta(configDraft, cBuf), observations: fileMeta(observations, oBuf), payload: payloadMeta(pl) }
    : { q1: fileMeta(q1, qBuf), observations: fileMeta(observations, oBuf), payload: payloadMeta(pl) };
  return { C, source: configDraft ? 'config-draft' : 'q1', ...(q1 ? { q1: Q } : {}), O, pl, inputsMeta, schemas, inputSha256: cBuf ? sha256Buf(cBuf) : null };
}
/** The PP02 write-scope probe (checkWrite over every allowlisted skills dir) as BLOCK findings. */
export function scopeProbe(homes, pin) {
  const extra = [];
  for (const h of homes) for (const c of checkWrite(h.skillsDir, 'dir', { readOnly: [expandHome(pin.canonicalRoot)] }).codes) extra.push({ code: c.split(':')[0], class: 'BLOCK', message: 'candidate write scope: ' + c.slice(c.indexOf(':') + 1), path: h.skillsDir });
  return extra;
}
export const precheck = (out, opts) => draftIo.precheck(out, opts);
export const writeDraft = (out, bytes, opts, state) => draftIo.writeDraft(out, bytes, opts, state);

// ---- plan (moved verbatim from cli.mjs sealAndWrite, V32 1.2) and install ----
// Both output forms receive the same sealed document and exactly the same UTF-8 bytes.
function writeOut(out, plan) {
  const bytes = Buffer.from(JSON.stringify(plan, null, 2) + '\n');
  if (typeof out === 'function') return out(plan, bytes);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, bytes);
}
export function sealAndWrite(r, out) {
  if (r.stale) return { status: 'STALE', exitCode: 5, findings: [{ code: 'E30.stale-base', class: 'ERROR', message: r.stale }] };
  const plan = sealPlan(r.preimage);
  const se = check('plan', plan);
  if (se.length) throw new Error('internal: sealed plan is not schema-valid: ' + se.slice(0, 3).join('; '));
  writeOut(out, plan);
  const data = { out, planHash: plan.planHash, challenge: plan.approval ? plan.approval.challenge : null, installId: plan.preimage.installId, kind: plan.preimage.kind, operations: plan.preimage.operations.length,
    summaryChars: plan.derived.summaryMarkdown.length, summaryMarkdown: plan.derived.summaryMarkdown };
  if (r.suggestedEdits) data.suggestedEdits = r.suggestedEdits;
  return plan.status === 'BLOCK' ? { status: 'BLOCK', exitCode: 2, findings: plan.preimage.findings, data } : { status: 'PLANNED', exitCode: 0, findings: plan.preimage.findings, data };
}
/** buildFromInputs + sealPlan + the check('plan') postcondition + write; args = buildFromInputs args plus out (an already checked output path). */
export function buildPlan(args) {
  const { out, ...b } = args;
  const r = buildFromInputs(b);
  if (r.usage) return { status: 'USAGE', exitCode: 64, findings: [{ code: r.code || 'E00.usage', class: 'ERROR', message: String(r.usage).slice(0, 400) }] };
  if (r.packError) return { status: 'ERROR', exitCode: 70, findings: [r.packError] };
  return sealAndWrite(r, out);
}
export function sealPlanBytes({out, ...args}) {
  let sealed = {};
  const result = buildPlan({...args, out(plan, planBytes) { sealed = {plan, planBytes}; }});
  if (result.data) result.data.out = out;
  return {result, ...sealed};
}
/** install --plan P --approve T, from the plan file. */
export function executePlan(planPath, token, opts) {
  let buf;
  try {buf=fs.readFileSync(planPath);} catch(e) {return unreadable(e);}
  return executePlanBytes(buf,token,opts);
}
const unreadable = e => ({status:'USAGE',exitCode:64,findings:[{code:'E00.usage',class:'ERROR',message:('plan unreadable: '+e.message).slice(0,400)}]});
export function executePlanBytes(buf,token,opts) {
  let plan;
  try { plan = JSON.parse(buf.toString('utf8')); } catch (e) { return unreadable(e); }
  return install(plan, token, opts);
}

function baseError(O,pl) {
  const oe = check('observations', O);
  if (oe.length) return { usage: 'observations are not schema-valid: ' + oe.slice(0, 3).join('; '), code: 'E00.observations-schema' };
  if (pl.blErrors.length) return { packError: { code: 'E15.baseline', class: 'ERROR', message: ('payload recommendation-baseline.json invalid: ' + pl.blErrors.slice(0, 4).join('; ')).slice(0, 400) } };
}
function validateValues(C,Q,fromQ1,O,pl) {
  if (!pinShapeOk(pl.pin)) return { usage: 'payload pin invalid: external-skills.pin.json is not a pin object' };
  const schemas = loadSchemas();
  if (!fromQ1) {
    if (isV2(C)) return { usage: CONFIG_VERSION_MSG, code: 'E00.config-version' };
    const ce = check('config', C);
    if (ce.length) return { usage: 'config draft is not schema-valid: ' + ce.slice(0, 3).join('; '), code: 'E00.config-schema' };
  } else {
    const qe = q1Error(Q);
    if (qe) return { usage: qe };
    let tpl;
    try { tpl = JSON.parse(pl.files.get('payload/config.template.json').toString('utf8')); } catch (e) { return { usage: 'payload template unreadable: ' + e.message }; }
    C = materializeQ1(tpl, Q, O, os.homedir());
    const ke = check('config', C);
    if (ke.length) return { usage: 'Q1 does not make a schema-valid config: ' + ke.slice(0, 3).join('; '), code: 'E00.config-schema' };
  }
  return baseError(O,pl) || {C,schemas};
}
export function readBase({observations,payload=DEFAULT_PAYLOAD}) {
  if (!isAbs(observations)) return {usage:'--observations must be absolute'};
  if (!isAbs(payload)) return {usage:'--payload must be absolute'};
  try {
    const bytes = fs.readFileSync(observations), O = JSON.parse(bytes.toString('utf8')), pl = loadPayload(payload);
    if (!pinShapeOk(pl.pin)) return {usage:'payload pin invalid: external-skills.pin.json is not a pin object'};
    return baseError(O,pl) || {O,pl,oMeta:fileMeta(observations,bytes)};
  } catch(e) { return {usage:'input unreadable: '+e.message}; }
}
export function inputsFromValues(args) {
  const {base:{O,pl,oMeta},C,q1} = args;
  const fromQ1 = Object.hasOwn(args,'q1'), key = fromQ1 ? 'q1' : 'configDraft';
  const checked = validateValues(C,q1,fromQ1,O,pl);
  if (!checked.schemas) return checked;
  const meta = {source:'wizard',label:fromQ1?'wizard:q1':'wizard:draft',canonicalSha256:hashCanonical(fromQ1?q1:C)};
  return {...checked,O,pl,source:fromQ1?'q1':'config-draft',...(fromQ1?{q1}:{}),inputSha256:null,
    inputsMeta:{[key]:meta,observations:oMeta,payload:payloadMeta(pl)}};
}

const fail = (code, message) => Object.assign(new Error(message), {code});
const stat = p => fs.lstatSync(p,{bigint:true});
const same = (p,id) => {try {const s=stat(p);return s.dev===id.dev && s.ino===id.ino && !s.isSymbolicLink();} catch {return false;}};
function inspectParent(parent, opts, limit) {
  if (!isAbs(parent) || path.resolve(parent)===path.parse(parent).root || parent.split(/[\\/]/).some(x=>x==='..'||x==='.')) throw Error('parent path');
  const candidate=isCandidateMode(), q=physical(parent);
  const protectedPaths=[opts.orcaHome,path.dirname(opts.obsPath),opts.payloadDir];
  if (opts.configPath) protectedPaths.push(path.dirname(opts.configPath));
  if (candidate) protectedPaths.push(scopeRoot(),...fs.readdirSync(TOOL_ROOT).filter(x=>x!=='qa').map(x=>path.join(TOOL_ROOT,x)));
  else protectedPaths.push(TOOL_ROOT);
  if (!candidate && process.platform==='win32' && !within(q,physical(os.homedir()))) throw Error('outside user home');
  if (protectedPaths.some(p=>within(q,physical(p))||within(physical(p),q)) || checkOutput(q,{orcaHome:opts.orcaHome}).error) throw Error('protected path');
  let nearest=null,missing=[];
  for(let p=path.resolve(parent);;p=path.dirname(p)){
    try {
      const s=stat(p);
      if(!s.isDirectory()||s.isSymbolicLink()) throw Error('unsafe component');
      if(process.platform==='win32'){
        let link=false;
        try{fs.readlinkSync(p);link=true;}catch(e){if(!['EINVAL','UNKNOWN','EPERM'].includes(e.code))throw e;}
        if(link)throw Error('linked directory');
      }
      nearest??=s;
    } catch(e){if(e.code!=='ENOENT') throw e;missing.unshift(p);}
    if(path.dirname(p)===p) break;
  }
  if(missing.length>limit || !nearest) throw Error('missing parent components');
  if(process.platform!=='win32' && (![0n,BigInt(process.getuid())].includes(nearest.uid)||((nearest.mode&0o022n)&&!(nearest.mode&0o1000n)))) throw Error('unsafe parent permissions');
  return missing;
}
export function selectStagingParent(opts) {
  const candidate=isCandidateMode();
  const defaults=candidate?[path.join(TOOL_ROOT,'qa','wizard-staging')]:[os.tmpdir(),path.join(os.homedir(),'.gmmp-wizard-staging')];
  const reasons=[];
  for(const parent of opts.stagingParents??defaults){
    const limit=opts.stagingParents?3:candidate?2:parent===os.tmpdir()?0:1;
    try {inspectParent(parent,opts,limit);return {...opts,parent,limit};}
    catch(e){reasons.push(e.message);}
  }
  throw fail('E61.staging-scope',reasons.join(', '));
}
function privateDirectory(dir,id,fault) {
  try {
    if(process.platform==='win32'){
      const sys=path.join(process.env.SystemRoot,'System32');
      const run=(step,exe,args)=>{
        const r=spawnSync(path.join(sys,exe),args,{shell:false,windowsHide:true,timeout:15000,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,GMMP_ACL_PATH:dir}});
        if(r.status!==0||fault===step) throw Error(step);
        return r.stdout.trim();
      };
      const sid=run('whoami','whoami.exe',['/user','/fo','csv','/nh']).match(/"(S-1-5-21(?:-\d+){4})"$/)?.[1];
      if(!sid) throw Error('whoami');
      run('icacls','icacls.exe',[dir,'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','/q']);
      const acl=run('verify','WindowsPowerShell/v1.0/powershell.exe',['-NoProfile','-NonInteractive','-Command','(Get-Acl -LiteralPath $env:GMMP_ACL_PATH).Sddl']);
      if(!new RegExp('^O:(?:'+sid+'|BA|SY)G:[^()]+D:P(?:AI)?\\(A;OICI;FA;;;'+sid+'\\)$').test(acl)) throw Error('verify');
    } else {
      fs.chmodSync(dir,0o700);
      if(stat(dir).uid!==BigInt(process.getuid()) || (stat(dir).mode&0o077n)) throw Error('mode');
    }
    if(!same(dir,id)||fs.readdirSync(dir).length) throw Error('directory changed');
  } catch(e){if(same(dir,id)&&!fs.readdirSync(dir).length) fs.rmdirSync(dir);throw fail('E61.staging-acl',e.message);}
}
function exclusive(p,bytes){
  const fd=fs.openSync(p,'wx',0o600);
  try {fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
}
export function openStaging(sel){
  let missing;
  try {missing=inspectParent(sel.parent,sel,sel.limit);}catch(e){throw fail('E61.staging-scope',e.message);}
  for(const d of missing){
    try{fs.mkdirSync(d,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;inspectParent(sel.parent,sel,sel.limit);continue;}
    privateDirectory(d,stat(d),sel.aclFault);
    inspectParent(sel.parent,sel,sel.limit);
  }
  const root=fs.mkdtempSync(path.join(sel.parent,'gmmp-wizard-')), rootIdentity=stat(root);
  if(!rootIdentity.isDirectory()||cmpKey(physical(root))!==cmpKey(path.join(physical(sel.parent),path.basename(root)))) throw fail('E61.staging-scope','staging root changed');
  privateDirectory(root,rootIdentity,sel.aclFault);
  const owner=path.join(root,'owner.json');
  try {exclusive(owner,JSON.stringify({tool:TOOL.name,version:TOOL.version,pid:process.pid,host:os.hostname(),startedAt:new Date().toISOString()}));}
  catch(e){if(same(root,rootIdentity)&&!fs.readdirSync(root).length)fs.rmdirSync(root);throw e;}
  return {root,rootIdentity,parent:sel.parent,ownerIdentity:stat(owner),nextSeq:1,children:new Map(),kept:new Set()};
}
export function removeChild(h,seq){
  const d=path.join(h.root,'p'+seq);
  if(same(h.root,h.rootIdentity)&&same(d,h.children.get(seq)))removeTreeNoFollow(d);
  else {h.kept.add(seq);process.stderr.write('I61.staging-kept '+d+'\n');}
  h.children.delete(seq);
}
export function closeStaging(h){
  if(!h||h.closed)return;
  h.closed=true;
  if(!same(h.root,h.rootIdentity)){process.stderr.write('I61.staging-kept '+h.root+'\n');return;}
  for(const seq of h.children.keys())removeChild(h,seq);
  const owner=path.join(h.root,'owner.json');
  if(same(owner,h.ownerIdentity))fs.unlinkSync(owner);
  if(!fs.readdirSync(h.root).length)fs.rmdirSync(h.root);
  else process.stderr.write('I61.staging-kept '+h.root+'\n');
}
export function sweepStagingResidue(parent){
  const findings=[];
  if(!fs.existsSync(parent))return findings;
  for(const name of fs.readdirSync(parent).filter(n=>/^gmmp-wizard-[A-Za-z0-9]{6}$/.test(n))){
    const root=path.join(parent,name), owner=path.join(root,'owner.json');
    try{
      const id=stat(root);
      if(!id.isDirectory()||(!stat(owner).isFile()||stat(owner).size>4096n)||(process.platform!=='win32'&&id.uid!==BigInt(process.getuid())))throw Error();
      const ownerIdentity=stat(owner);
      const o=JSON.parse(fs.readFileSync(owner));
      if(o.tool!==TOOL.name||o.host!==os.hostname()||!Number.isSafeInteger(o.pid)||o.pid<=0||o.pid===process.pid||o.pid>2147483647)throw Error();
      try {process.kill(o.pid,0);throw Error();} catch(e){if(e.code!=='ESRCH')throw e;}
      const h={root,rootIdentity:id,ownerIdentity,children:new Map(),kept:new Set()};
      for(const n of fs.readdirSync(root).filter(n=>n!=='owner.json')){
        const d=path.join(root,n),s=stat(d);
        if(!/^p[1-9]\d*$/.test(n)||!s.isDirectory()||fs.readdirSync(d).some(f=>!['config.json','plan.json'].includes(f)||!stat(path.join(d,f)).isFile()))throw Error();
        h.children.set(Number(n.slice(1)),s);
      }
      closeStaging(h);
    }catch{findings.push({class:'INFO',code:'I61.staging-residue-kept',message:name});}
  }
  return findings;
}
export function makeChild(h){
  if(!same(h.root,h.rootIdentity))throw fail('E61.staging-scope','staging root changed');
  const seq=h.nextSeq++,dir=path.join(h.root,'p'+seq);
  fs.mkdirSync(dir,{mode:0o700});
  const dirIdentity=stat(dir);
  if(!dirIdentity.isDirectory()||!same(h.root,h.rootIdentity))throw fail('E61.staging-scope','staging child changed');
  h.children.set(seq,dirIdentity);
  return {seq,dir,dirIdentity};
}
export function planFromDraft({C,obsPath,orcaHome,payloadDir,staging:h}){
  const {seq,dir,dirIdentity}=makeChild(h);
  try{
    const configPath=path.join(dir,'config.json'),planPath=path.join(dir,'plan.json'),bytes=Buffer.from(pretty(C));
    exclusive(configPath,bytes);
    const {result,planBytes,plan}=sealPlanBytes({kind:'plan',configPath,obsPath,orcaHome,payloadDir,out:planPath});
    if(!plan){removeChild(h,seq);return {result,entry:null};}
    exclusive(planPath,planBytes);
    return {result,entry:{seq,planBytes,planSha256:sha256Buf(planBytes),planPath,configPath,configSha256:sha256Buf(bytes),dirIdentity,planHash:plan.planHash,status:plan.status,challenge:plan.approval?.challenge,modeId:C.mode.id,orcaHome,operations:plan.preimage.operations.map(({seq,op,dest})=>({seq,op,dest}))}};
  }catch(e){
    if(e.code==='EEXIST'){h.children.delete(seq);h.kept.add(seq);}
    else removeChild(h,seq);
    throw e;
  }
}
export function stagingIntact(h,e){
  try{return same(h.root,h.rootIdentity)&&same(path.dirname(e.planPath),e.dirIdentity)&&[[e.configPath,e.configSha256],[e.planPath,e.planSha256]].every(([p,hash])=>stat(p).isFile()&&sha256Buf(fs.readFileSync(p))===hash);}catch{return false;}
}
export {TOOL_ROOT,DEFAULT_PAYLOAD};
export function readWizardUi(){
  try{
    const p=path.resolve(TOOL_ROOT,'payload','wizard-ui.html');
    if(path.relative(fs.realpathSync.native(TOOL_ROOT),fs.realpathSync.native(p))!==path.join('payload','wizard-ui.html')||!fs.lstatSync(p).isFile())throw Error();
    return checkWizardUi(fs.readFileSync(p));
  } catch{throw fail('E15.wizard-ui','invalid wizard UI');}
}
export function checkWizardUi(bytes){
  try{
    if(bytes.length>=131072||bytes.includes(13)||bytes.subarray(0,3).equals(Buffer.from([239,187,191])))throw Error();
    const html=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    const tags=html.match(/<\/?script\b[^>]*>/gi);
    const m=/<script>([\s\S]*?)<\/script>/.exec(html);
    if(tags?.join('')!=='<script></script>'||!m)throw Error();
    return {bytes,scriptSha256B64:crypto.createHash('sha256').update(m[1]).digest('base64')};
  } catch{throw fail('E15.wizard-ui','invalid wizard UI');}
}

