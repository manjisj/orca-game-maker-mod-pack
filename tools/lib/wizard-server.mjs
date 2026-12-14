import {packService} from './skill-pack-check.mjs';
import {Worker} from 'node:worker_threads';
import {observationBytes} from './probe-run.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import * as io from './engine-io.mjs';
import * as engine from './engine.mjs';
import { readLiveSkillCatalog } from './pin.mjs';
import { renumberTrackIds, secondaryRows } from './tracks.mjs';
import * as upd from './update-check.mjs';
import { spawnCliSync, driveAbs } from './winexec.mjs';
import { convertedFinding, mergePins } from './accounts.mjs';

// Orca CLI launch: on Windows resolved by winexec.mjs (PATH x PATHEXT, no current directory, npm wrappers run directly, other wrappers skipped)
const cliSpawn=(cmd,args,o)=>process.platform==='win32'?spawnCliSync(cmd,args,o):spawnSync(cmd,args,o);
const presets={balanced:'균형형',economy:'절약형','max-performance':'최대 성능형'};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const ok=(status,data,findings=[])=>({status,exitCode:0,findings,data});
const failure=(r)=>({status:r.packError?'ERROR':'USAGE',exitCode:r.packError?70:64,findings:[r.packError??{class:'ERROR',code:r.code??'E00.usage',message:r.usage}],data:null});
const domain=(code,message)=>failure(code==='E61.staging-scope'?{usage:message,code}:{packError:{code,class:'ERROR',message}});
const refuse=(httpCode,code,allow)=>{throw Object.assign(Error(code),{httpCode,code,allow});};
const requireShape=v=>{if(!v)refuse(400,'E60.request');};
const keys=(o,allowed)=>object(o)&&Object.keys(o).every(k=>allowed.includes(k));
const equal=(a,b)=>crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
function context(base,args){
  const x=io.inputsFromValues({...args,base});
  if(!x.schemas)return {error:failure(x)};
  return {...x,pin:x.pl.pin,bl:x.pl.bl,scopeFindings:io.scopeProbe(x.C.homes.allowlist,x.pl.pin)};
}
const officialNames=pin=>readLiveSkillCatalog(pin).liveSkillNames;
// converted: the loaded config recorded a Claude account (v3.7.3); the page shows the same notice as the approval summary
function evaluated(x,converted=false,liveSkills=officialNames(x.pin)){
  const draft=structuredClone(x.C),extra=x.scopeFindings.slice();
  if(converted)extra.push(convertedFinding(draft));
  if(Object.hasOwn(draft,'derived')){delete draft.derived;extra.push({code:'I07.derived-ignored',class:'INFO',message:'input derived block ignored'});}
  draft.install=null;
  const {early,findings,res}=engine.evaluateFull(draft,x.O,{bl:x.bl,pin:x.pin,extra,liveSkills});
  const eligible=Object.fromEntries(Object.keys(draft.providers).map(p=>[p,engine.elig(draft,x.O,x.bl,p)]));
  const evaluation={early,findings,eligible,secondary:early?[]:secondaryRows(draft),blocked:findings.some(f=>['BLOCK','ERROR'].includes(f.class)),w2:res?engine.w2Stats(draft,res):null};
  for(const k of ['cells','backupCells','delegateCells','clamps','suggestions','capBlocked'])evaluation[k]=res?.[k]??null;
  return {draft,evaluation};
}
function backup(base,x,b,converted){
  const actions=[],groups=['owner','reviewQa'],efforts=['low','medium','high','xhigh','max'];
  requireShape(keys(b,['draft','clearOverrides','maxEffortByRoleGroup','overrides','rule','pinAll','clearCap']));
  for(const k of ['clearOverrides','overrides'])if(k in b){
    requireShape(Array.isArray(b[k])&&b[k].length<=21&&b[k].length>0);
    for(const c of b[k])requireShape(keys(c,k==='overrides'?['track','role','tier','model','effort']:['track','role','tier'])&&['implementation','planning','art'].includes(c.track)&&['owner','stageReviewer','finalQa'].includes(c.role)&&['S','M','L'].includes(c.tier));
  }
  if(b.clearOverrides)actions.push({remove:b.clearOverrides});
  if('maxEffortByRoleGroup' in b){
    requireShape(keys(b.maxEffortByRoleGroup,groups));
    for(const g of groups)if(g in b.maxEffortByRoleGroup){
      const v=b.maxEffortByRoleGroup[g];requireShape(v===null||efforts.includes(v));
      actions.push(v===null?{clearCap:g}:{rule:g+' backup max = '+v});
    }
  }
  for(const c of b.overrides??[]){
    const provider=x.C.tracks[c.track]?.[c.role]?.backup;
    requireShape(typeof provider==='string'&&typeof c.model==='string'&&!/\s/.test(c.model)&&efforts.includes(c.effort));
    actions.push({rule:[provider,c.track,c.role,c.tier,'backup =',c.model,c.effort].join(' '),pinAll:true});
  }
  if('pinAll' in b)requireShape(typeof b.pinAll==='boolean'&&'rule' in b);
  if('rule' in b){requireShape(typeof b.rule==='string');actions.push({rule:b.rule,pinAll:b.pinAll});}
  if('clearCap' in b){requireShape(groups.includes(b.clearCap));actions.push({clearCap:b.clearCap});}
  requireShape(actions.length);
  // One server-owned inventory per batch, including clear and final evaluation.
  const names=officialNames(x.pin);
  let draft=x.C,evaluation,findings=[];
  const steps=[];
  function rejected(r){
    const {primaryCount,unchangedPrimaryCount}=steps.at(-1);
    return {...r,bytes:undefined,data:{draft:null,evaluation:null,steps,failedStep:steps.length-1,primaryUnchanged:false,primaryCount,unchangedPrimaryCount}};
  }
  for(const a of actions){
    const ctx=context(base,{C:draft});
    let r;
    if(a.remove){
      const before=evaluated(ctx,false,names).evaluation;
      draft=structuredClone(draft);
      for(const {track,role,tier} of a.remove){
        const arr=draft.backupPolicy?.overrides??[],i=arr.findIndex(c=>c.track===track&&c.role===role&&c.tier===tier);
        requireShape(i>=0);arr.splice(i,1);
      }
      const bp=engine.canonBackupPolicy(draft.backupPolicy);
      if(bp)draft.backupPolicy=bp;else delete draft.backupPolicy;
      evaluation=evaluated(context(base,{C:draft}),converted,names).evaluation;
      r={status:evaluation.blocked?'BLOCK':'DRAFT',exitCode:evaluation.blocked?2:0,findings:evaluation.findings,data:{kind:'clear-overrides',rule:null,normalized:null,matched:a.remove.length,written:a.remove.length,skippedAlreadyDerived:0,skippedAlreadyOverride:0,conflicts:0,linkedMirrors:[],cells:[],config:draft,removed:a.remove,primaryCount:before.cells?.length??0,unchangedPrimaryCount:before.cells&&evaluation.cells?engine.unchangedPrimaries(before,evaluation):0}};
    }else r=engine.applyBackupRule({...ctx,...a,liveSkills:names});
    const config=r.data?.config;
    const step={};
    for(const key of ['kind','rule','normalized','matched','written','skippedAlreadyDerived','skippedAlreadyOverride','conflicts','primaryCount','unchangedPrimaryCount','linkedMirrors','cells','removed']){
      if(r.data && key in r.data)step[key]=r.data[key];
    }
    steps.push(step);findings=r.findings;
    if(r.status!=='DRAFT')return rejected(r);
    draft=config;
  }
  evaluation=evaluated(context(base,{C:draft}),converted,names).evaluation;
  if(evaluation.blocked)return rejected({status:'BLOCK',exitCode:2,findings:evaluation.findings});
  const {primaryCount,unchangedPrimaryCount}=steps.at(-1);
  return ok('DRAFT',{draft,evaluation,steps,failedStep:null,inputs:x.inputsMeta,primaryCount,unchangedPrimaryCount,primaryUnchanged:steps.every(s=>s.primaryCount===s.unchangedPrimaryCount)},findings);
}
const expandHome=p=>typeof p==='string'&&(p.startsWith('~/')||p.startsWith('~\\'))?path.join(os.homedir(),p.slice(2)):p;
function installedSkillsOf(pin){
  const root=expandHome(pin?.canonicalRoot||'');
  return (pin?.skills||[]).filter(s=>fs.existsSync(path.join(root,s.name,'SKILL.md'))).map(s=>s.name);
}
// v3.7.2: scanRoots = the extra skill roots the page asked for last (scan-skills); undefined = the roots of the loaded config
function snapshot(opts,scanRoots){
  const base=io.readBase(opts);
  if(!base.pl)throw Object.assign(Error(),{result:failure(base)});
  const {pl}=base;
  let draft=null,findings=[],converted=false,pins;
  const modeId=opts.modeId??'',installed=modeId&&path.join(opts.orcaHome,modeId,'config.json');
  const configPath=opts.config??(installed&&fs.existsSync(installed)?installed:null);
  const meta=io.payloadMeta(pl);
  if(configPath){
    const x=io.loadInputs({configDraft:configPath,observations:opts.observations,payload:opts.payload});
    if(!x.schemas){const result=failure(x);if(opts.config)throw Object.assign(Error(),{result});findings=result.findings;}
    else{
      draft=x.C;converted=x.converted;pins=x.pins;
      const needPin=!opts.config&&draft.externalSkills&&draft.externalSkills.pinSha256!==meta.pinCanonicalSha256;
      const needVer=!opts.config&&draft.packVersion!==io.TOOL.version;
      if(needPin||needVer){
        draft=structuredClone(draft);
        if(needPin)draft.externalSkills.pinSha256=meta.pinCanonicalSha256;
        if(needVer)draft.packVersion=io.TOOL.version;
      }
    }
  }
  // v3.7.2: v3.7.1 accepted a repeated customTracks id (its wizard made one after a delete). The draft the page opens gets the later use renumbered,
  // so such a config can be upgraded; the page says which ids changed (data.renumberedTracks).
  let renumberedTracks=[];
  if(draft&&Array.isArray(draft.customTracks)&&new Set(draft.customTracks.map(t=>t&&t.id)).size!==draft.customTracks.length){draft=structuredClone(draft);renumberedTracks=renumberTrackIds(draft);}
  if(opts.config&&modeId&&draft.mode.id!==modeId)throw Object.assign(Error(),{result:failure({usage:'mode ID differs from config'})});
  const mode=draft?.mode??{id:modeId,displayName:'',triggers:[]};
  const data=projection({draft,mode:{...mode,source:draft?(opts.config?'config':'installed'):'none'},upgrade:!!draft&&fs.existsSync(path.join(opts.orcaHome,mode.id,'config.json')),
    orcaHome:opts.orcaHome,renumberedTracks,converted,pins,scanRoots},base);
  return {base,configPath,data,findings,converted,pins};
}
function projection({draft,mode,upgrade,orcaHome,renumberedTracks,converted,pins,scanRoots},base){
  const {pl}=base,meta=io.payloadMeta(pl);
  const LEGACY_CODEX=/^gpt-(6\.1-(sol|astra)|6-(sol|astra)|[0-5]\.)/,SKIP_CODEX=/^(gpt-reserve|codex-auto-review)$/;
  const catalogModels=Object.fromEntries(Object.keys(base.O.providers).map(p=>{
    const list=(pl.bl.ladders[p]||[]).map(r=>({model:r.model,efforts:r.efforts}));
    if(!list.length){
      for(const m of base.O.providers[p]?.models||[]){
        if(!m?.id||list.some(x=>x.model===m.id))continue;
        list.push({model:m.id,efforts:m.efforts?.length?m.efforts:['medium']});
      }
    }
    if(p==='codex'){
      const seen=new Set(list.map(x=>x.model)),extra=[];
      for(const m of base.O.providers[p]?.models||[]){
        if(!m?.id||seen.has(m.id)||LEGACY_CODEX.test(m.id)||SKIP_CODEX.test(m.id))continue;
        seen.add(m.id);extra.push({model:m.id,efforts:m.efforts||['low','medium','high','xhigh','max']});
      }
      extra.sort((a,b)=>(a.model.includes('luna')?-1:b.model.includes('luna')?1:a.model.localeCompare(b.model)));
      list.unshift(...extra);
    }
    return [p,list];
  }));
  // v3.7.3: the pins the loaded config recorded stay in this process; the scan uses them to leave out what would name the account
  const cat=readLiveSkillCatalog(pl.pin,{orcaHome,extraRoots:scanRoots??draft?.externalSkills?.extraRoots,pins});
  const liveSkillMeta={fromLock:cat.fromLock,liveCommit:cat.liveCommit,pinCommit:cat.pinCommit,addedSkills:cat.addedSkills,removedSkills:cat.removedSkills,isUpdated:cat.isUpdated};
  const data={draft,existingConfig:draft,renumberedTracks,mode,upgrade,
    observations:{...base.oMeta,providers:Object.keys(base.O.providers)},catalogModels,baseline:{version:meta.baselineVersion,sha256:meta.baselineSha256},payload:meta,
    pinSkills:cat.skills.map(s=>s.name),skillCatalog:cat.skills,installedSkills:cat.installedSkills,customSkillCandidates:cat.customCandidates||[],systemSkillCandidates:cat.systemCandidates||[],skillRoots:cat.skillRoots||[],liveSkillMeta,skillPackSource:pl.pin.source||'gamedev-skills/awesome-gamedev-agent-skills',
    presets:Object.entries(presets).map(([id,nameKo])=>({id,nameKo})),evaluation:draft?evaluated(context(base,{C:draft}),converted).evaluation:null};
  return data;
}
export function projectRefresh(job,base){
  const data=projection({...job,draft:job.loaded,scanRoots:job.roots},base);
  const posted=job.posted?evaluated(context(base,{C:job.draft}),job.converted):null;
  return {data,posted};
}
export function workerEnv(source){
  if(process.platform!=='win32')return {...source};
  const names='SystemRoot WINDIR ComSpec SystemDrive PATH PATHEXT HOME USERPROFILE APPDATA LOCALAPPDATA TEMP TMP CLAUDE_CONFIG_DIR CODEX_HOME GEMINI_CLI_HOME ORCA_CLI_COMMAND ORCA_USER_DATA_PATH GMMP_CANDIDATE_MODE'.split(' ');
  const spellings=new Map(names.map(k=>[k.toUpperCase(),k]));
  return Object.fromEntries(Object.entries(source).map(([k,v])=>[spellings.get(k.toUpperCase())??k,v]));
}
export async function createWizardServer(opts){
  let snap=snapshot(opts);
  let ui;
  try {ui=io.readWizardUi();}catch(e){throw Object.assign(e,{result:domain(e.code,e.message)});}
  const token=crypto.randomBytes(24).toString('hex');
  const csp="default-src 'none'; script-src 'sha256-"+ui.scriptSha256B64+"'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  let sel;
  try{sel=io.selectStagingParent({...opts,configPath:snap.configPath,obsPath:opts.observations,payloadDir:snap.base.pl.dir});}
  catch(e){throw Object.assign(e,{result:domain(e.code,e.message)});}
  const residue=io.sweepStagingResidue(sel.parent);
  snap.findings.push(...residue);
  if(residue.length)(opts.stderr??(s=>process.stderr.write(s)))('I61.staging-residue-kept '+residue.length+'\n');
  const timeoutMs=opts.idleMs??opts.timeoutMs??600000;
  let staging,active,installBusy=false,closing=false,timer,port,resolveClosed,closeReason,scanRoots;
  // v3.7.2: system and personal skill candidates of the current scan roots, as the page shows them (read-only scan, skillsets.mjs)
  const skillScan=()=>{const cat=readLiveSkillCatalog(snap.base.pl.pin,{orcaHome:opts.orcaHome,extraRoots:scanRoots??snap.data.draft?.externalSkills?.extraRoots,pins:snap.pins});
    return {customSkillCandidates:cat.customCandidates||[],systemSkillCandidates:cat.systemCandidates||[],skillRoots:cat.skillRoots||[]};};
  // v3.7 update check (PLAN-r6 1-2): on only when the CLI passes updateCheck:true (embedded tests may pass {transport,hasGit,timeoutMs}); read-only
  const updOn=opts.updateCheck===true||object(opts.updateCheck),updT=object(opts.updateCheck)?opts.updateCheck:{},updCtl=new AbortController();
  const hasGit=()=>typeof updT.hasGit==='function'?updT.hasGit()===true:typeof updT.hasGit==='boolean'?updT.hasGit:fs.existsSync(path.join(io.TOOL_ROOT,'.git'));
  let updLast=updOn?null:{state:'off'},updFlight=null;
  function updateCheck(){
    if(!updOn)return Promise.resolve(ok('UPDATE',updLast));
    updFlight??=upd.checkLatest({current:io.TOOL.version,transport:updT.transport,timeoutMs:updT.timeoutMs,signal:updCtl.signal})
      .then(r=>{updLast={...r,git:(r.state==='available'||r.state==='major')&&hasGit()};return updLast;},()=>(updLast={state:'failed',reason:'network',git:false}))
      .finally(()=>{updFlight=null;});
    return updFlight.then(d=>ok('UPDATE',d));
  }
  let packAction;
  const pack=packService(opts,snap.base.pl.pin,{
    retire:()=>retire('superseded'),
    catalog:()=>{
      const c=readLiveSkillCatalog(snap.base.pl.pin);
      const data={pinSkills:c.skills.map(s=>s.name),skillCatalog:c.skills,installedSkills:c.installedSkills,
        liveSkillMeta:{fromLock:c.fromLock,liveCommit:c.liveCommit,pinCommit:c.pinCommit,addedSkills:c.addedSkills,removedSkills:c.removedSkills,isUpdated:c.isUpdated},...skillScan()};
      Object.assign(snap.data,data);
      return data;
    }
  });
  const closed=new Promise(resolve=>{resolveClosed=resolve;});
  const previous=new Map();
  function detach(why){
    const entry=active;
    active=null;
    previous.set(entry.planHash,why);
    if(previous.size>64)previous.delete(previous.keys().next().value);
    return entry;
  }
  function retire(why){if(active)io.removeChild(staging,detach(why).seq);}
  let flight=null,revision=0,obsEntry=null,obsPath=opts.observations,draining=false;
  const kept={class:'INFO',code:'I61.staging-kept',message:'Some old temporary files remain.'};
  function cancel(f){
    if(!f||Atomics.exchange(f.stop,0,1))return;
    f.kill=setTimeout(()=>{if(f.worker)void f.worker.terminate();},15000);
    f.warn=setTimeout(()=>{process.exitCode=70;process.stderr.write('E64.refresh-drain\n');},20000);
  }
  function drain(){
    if(draining)return;
    draining=true;
    clearTimeout(timer);updCtl.abort();
    const f=flight;cancel(f);
    const sockets=new Promise(resolve=>{
      const force=setTimeout(()=>server.closeAllConnections(),2000);
      server.close(()=>{clearTimeout(force);resolve();});
      server.closeIdleConnections();
    });
    Promise.allSettled([sockets,f?.done,pack.close(),packAction]).then(()=>{
      try{io.closeStaging(staging);}finally{resolveClosed(closeReason);}
    });
  }
  function close(reason='shutdown'){if(!closing){closeReason=reason;closing=true;drain();}return closed;}
  function touch(){clearTimeout(timer);if(timeoutMs)timer=setTimeout(()=>close('idle'),timeoutMs);}
  function state(view=snap,rev=revision,busy=!!flight){
    return ok('OK',{...view.data,skillPack:pack.state(),refreshRevision:rev,refreshBusy:busy,version:io.TOOL.version,toolRoot:io.TOOL_ROOT.replace(/\\/g,'/'),update:{enabled:updOn,releasesUrl:upd.RELEASES_URL},session:{port,orcaHome:opts.orcaHome,timeoutMs,stagingParent:sel.parent}},view.findings);
  }
  function guard(f){
    if(closing||flight!==f||f.response.destroyed||Atomics.load(f.stop,0)||process.hrtime.bigint()>=f.deadline||
       f.snap!==snap||f.active!==active||f.path!==obsPath)throw Error();
  }
  function job(f,phase,data){
    guard(f);
    const workerData={...data,phase,stop:f.stop,deadline:f.deadline,production:true};
    const url=new URL('./refresh-worker.mjs',import.meta.url);
    const options={workerData,env:f.env,execArgv:[]};
    return new Promise((resolve,reject)=>{
      let result,failed=false;
      const worker=f.worker=opts.refreshWorker?opts.refreshWorker(url,options):new Worker(url,options);
      worker.on('message',m=>{
        if(m.receipt)f.receipts.push(m.receipt);
        if(m.result){
          if(result)failed=true;
          if(phase==='acl'&&m.receiptCount!==f.receipts.length){failed=true;f.unproved=true;}
          result=m.result;
        }
      });
      worker.on('messageerror',()=>{failed=true;cancel(f);});
      worker.on('error',()=>{failed=true;});
      worker.once('exit',code=>{
        f.worker=null;
        if(code||failed||!result)reject(Error());
        else resolve(result);
      });
    });
  }
  async function prepare(f,input){
    let step='probe',child,handle=staging;
    try{
      const result=await job(f,'probe',input);
      guard(f);
      if(result.failure){step=result.failure;throw Error();}
      const {observations:O,projected,notes}=result;
      let entry=obsEntry,base=snap.base;
      if(O){
        step='staging';
        if(!handle){
          const {parent,limit,orcaHome,obsPath,payloadDir,configPath,aclFault}=sel;
          const opened=await job(f,'acl',{selection:{parent,limit,orcaHome,obsPath,payloadDir,configPath,aclFault}});
          guard(f);
          handle=opened.handle;
          if(!handle||handle.parent!==sel.parent||path.resolve(handle.root,'..')!==path.resolve(sel.parent)||
             !io.rootIntact(handle)||!f.receipts.every(r=>io.receiptIntact(r)))throw Error();
        }
        if(!io.rootIntact(handle))throw Error();
        child=io.makeChild(handle);
        entry=io.stageObservations(handle,child,observationBytes(O));
        base={pl:base.pl,O,oMeta:{path:entry.file,bytes:entry.bytes,sha256:entry.sha256}};
      }
      step='evaluation';
      if(io.loadPayload(base.pl.dir).treeSha!==input.treeSha)throw Error();
      const data={...projected.data,observations:{...base.oMeta,providers:Object.keys(base.O.providers)}};
      const next={...snap,base,data,pins:input.pins,converted:input.converted,findings:notes};
      const reply=state(next,revision+1,false);
      if(projected.posted)Object.assign(reply.data,projected.posted);
      JSON.stringify(reply);
      if(entry&&!io.observationsIntact(handle,entry))throw Error();
      guard(f);
      // Commit point. No async boundary before detaching the previous approval.
      const oldPlan=active,oldObs=obsEntry;
      if(active)detach('superseded');
      snap=next;staging=handle;obsEntry=entry;obsPath=base.oMeta.path;scanRoots=input.roots;revision++;
      for(const retired of [oldPlan,oldObs!==entry?oldObs:null]){
        if(!retired)continue;
        try{if(!io.removeChild(staging,retired.seq))notes.push(kept);}catch{notes.push(kept);}
      }
      return reply;
    }catch{
      if(step==='staging')delete sel.aclFault;
      const error=domain('E64.refresh-failed',step);
      if(child&&!io.removeChild(handle,child.seq))error.findings.push(kept);
      if(!io.unwind(f.receipts)||f.unproved)error.findings.push(kept);
      return error;
    }
  }
  function refresh(b,response){
    if(installBusy)refuse(409,'E61.install-busy');
    requireShape(keys(b,['draft'])&&(!('draft' in b)||object(b.draft)));
    const raw=b.draft??snap.data.draft;
    let x;
    try{x=raw?context(snap.base,{C:raw}):null;}catch{return domain('E64.refresh-failed','draft');}
    if(x?.error)return failure({usage:'invalid draft',code:x.error.findings[0].code});
    if(x?.scopeFindings.length)return domain('E64.refresh-failed','scope');
    const draft=x?.C??null;
    const pins=mergePins(...[snap.pins,x?.pins].filter(Boolean));
    const roots=b.draft?(draft.externalSkills?.extraRoots??[]):scanRoots??draft?.externalSkills?.extraRoots;
    const input={draft,pins,roots,converted:!!(snap.converted||x?.converted),posted:!!b.draft,
      loaded:snap.data.draft,mode:snap.data.mode,upgrade:snap.data.upgrade,renumberedTracks:snap.data.renumberedTracks,
      orcaHome:opts.orcaHome,current:snap.base.O,payload:snap.base.pl.dir,treeSha:snap.base.pl.treeSha};
    const ms=opts.refreshDeadlineMs??210000;
    pack.invalidate();
    const f=flight={response,snap,active,path:obsPath,env:workerEnv(process.env),stop:new Int32Array(new SharedArrayBuffer(4)),
      deadline:process.hrtime.bigint()+BigInt(ms)*1000000n,receipts:[]};
    const aborted=()=>cancel(f),timer=setTimeout(aborted,ms);
    response.once('close',aborted);
    f.done=prepare(f,input).finally(()=>{
      response.off('close',aborted);
      clearTimeout(timer);clearTimeout(f.kill);clearTimeout(f.warn);
      if(flight===f)flight=null;
    });
    return f.done;
  }
  function discoverModeSessions(modeId){
    if(opts.sessionReader)return opts.sessionReader(modeId);
    const orcaBin=(()=>{
      if(process.platform==='win32'){
        const p=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'Programs','orca','resources','bin','orca.exe');
        if(driveAbs(p)&&fs.existsSync(p))return p;
      }
      return 'orca';
    })();
    const ps=cliSpawn(orcaBin,['worktree','ps','--json'],{encoding:'utf8',shell:false,timeout:10000,windowsHide:true});
    if(ps.error||ps.status!==0)return {orcaBin,sessions:[],error:ps.error?.message||(ps.stderr||'orca worktree ps failed').trim()};
    let wts=[];
    try{wts=JSON.parse(ps.stdout).result?.worktrees||[];}catch{return {orcaBin,sessions:[],error:'invalid worktree ps json'};}
    const selfId=(process.env.ORCA_SESSION_ID||'').toLowerCase(),mid=modeId.toLowerCase(),targets=[];
    for(const wt of wts)for(const ag of wt.agents||[]){
      const nm=String(ag.conversationName||''),addr=String(ag.address||'');
      if(!addr||addr.startsWith('term_')||/^Orca orchestration brief /i.test(nm)||/일일 점검|daily check/i.test(nm))continue;
      if(selfId&&(addr.toLowerCase().includes(selfId)||String(ag.orcaSessionId||'').toLowerCase()===selfId))continue;
      if(!nm.toLowerCase().includes(mid))continue;
      targets.push({addr,name:nm,agent:ag.agentType||'',wt:wt.displayName||''});
    }
    return {orcaBin,sessions:targets,error:''};
  }
  function dispatch(name,b){
    if(name==='state')return state();
    if(name==='ping'){requireShape(keys(b,[]));return ok('PONG',{timeoutMs});}
    if(name==='scan-skills'){
      requireShape(keys(b,['extraRoots'])&&Array.isArray(b.extraRoots)&&b.extraRoots.length<=4&&new Set(b.extraRoots).size===b.extraRoots.length
        &&b.extraRoots.every(r=>typeof r==='string'&&r.length>=2&&r.length<=260&&/^(~\/|[A-Za-z]:\/|\/)./.test(r)));
      scanRoots=b.extraRoots.slice();
      const data=skillScan();Object.assign(snap.data,data);
      return ok('SCANNED',data);
    }
    if(name==='notify-sessions'){
      requireShape(keys(b,['modeId','txId','dryRun'])&&typeof b.modeId==='string'&&/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(b.modeId)&&(!('txId'in b)||typeof b.txId==='string')&&(!('dryRun'in b)||typeof b.dryRun==='boolean'));
      const {orcaBin,sessions:targets,error}=discoverModeSessions(b.modeId);
      if(error)return ok('NOTIFIED',{sessions:[],sent:[],failed:[{addr:'orca',error}],dryRun:!!b.dryRun});
      if(b.dryRun)return ok('NOTIFIED',{sessions:targets,sent:[],failed:[],dryRun:true});
      const modeDir=path.join(opts.orcaHome,b.modeId).replace(/\\/g,'/');
      const bkDir=b.txId?path.join(opts.orcaHome,'.backups',b.modeId,b.txId,b.modeId).replace(/\\/g,'/'):'';
      const body=[
        b.modeId+' mode configuration and PLAYBOOK were updated to GMMP v'+io.TOOL.version+'.',
        'Re-read '+b.modeId+' config.json and PLAYBOOK.md on your next '+b.modeId+' action.',
        'Canonical files: '+modeDir+'/PLAYBOOK.md, '+modeDir+'/config.json',
        ...(bkDir?['Prior backup: '+bkDir]:[]),
        'Do not interrupt in-flight work. This notice is informational only and grants no approval for new implementation, restart, reassignment, or testing.'
      ].join('\n');
      const sent=[],failed=[];
      for(const t of targets){
        const r=cliSpawn(orcaBin,['orchestration','send','--to',t.addr,'--type','status','--subject',b.modeId+' mode updated to GMMP v'+io.TOOL.version,'--body',body,'--json'],{encoding:'utf8',shell:false,timeout:12000,windowsHide:true});
        let midOut='';
        try{midOut=JSON.parse(r.stdout).result?.messageId||'';}catch{}
        if(!r.error&&r.status===0)sent.push({...t,messageId:midOut});
        else failed.push({...t,error:r.error?.message||(r.stderr||r.stdout||'send failed').trim()});
      }
      return ok('NOTIFIED',{sessions:targets,sent,failed,dryRun:false});
    }
    if(name==='install'){
      if(installBusy)refuse(409,'E61.install-busy');
      requireShape(keys(b,['planHash','approve','shown'])&&typeof b.planHash==='string'&&/^[a-f0-9]{64}$/.test(b.planHash)&&typeof b.approve==='string');
      if(previous.has(b.planHash))refuse(409,'E61.plan-'+previous.get(b.planHash));
      if(active?.planHash!==b.planHash)refuse(404,'E61.plan-unknown');
      if(active.status!=='READY')refuse(409,'E61.plan-not-ready');
      if(!/^APPROVE-[a-f0-9]{12}$/.test(b.approve)||!equal(b.approve,active.challenge))refuse(403,'E61.approve');
      const sh=active.shown;
      if(sh?!(keys(b.shown,['summarySha256','detailSha256'])&&b.shown.summarySha256===sh.summarySha256&&b.shown.detailSha256===sh.detailSha256):'shown' in b)refuse(409,'E61.display-mismatch');
      if(!io.stagingIntact(staging,active)||(obsEntry&&!io.observationsIntact(staging,obsEntry))){retire('consumed');refuse(409,'E61.plan-tampered');}
      const entry=detach('consumed');
      installBusy=true;
      try{
        const result=io.executePlanBytes(entry.planBytes,b.approve,{faultAt:opts.faultAt});
        if(result.status==='APPLIED'){
          const {txId,installId,operations}=result.data;
          const rollbackCommand='node "'+path.join(io.TOOL_ROOT,'tools','cli.mjs')+'" rollback --orca-home "'+opts.orcaHome+'" --mode-id '+entry.modeId+' --tx '+txId;
          const modeDir=path.join(opts.orcaHome,entry.modeId).replace(/\\/g,'/');
          const backupDir=path.join(opts.orcaHome,'.backups',entry.modeId,txId,entry.modeId).replace(/\\/g,'/');
          const openSessions=discoverModeSessions(entry.modeId).sessions;
          result.data={txId,installId,operations,rollbackCommand,modeDir,backupDir,openSessions};
        }
        return result;
      }finally{try{io.removeChild(staging,entry.seq);}finally{installBusy=false;}}
    }
    if(name==='preset')requireShape(keys(b,['draft','q1','preset','resetManual'])&&Object.hasOwn(presets,b.preset)&&(Object.hasOwn(b,'q1')!==Object.hasOwn(b,'draft'))&&(object(b.q1)||object(b.draft))&&(!('resetManual'in b)||typeof b.resetManual==='boolean'));
    else requireShape(object(b.draft)&&(name==='backup-rule'||keys(b,['draft'])));
    const x=context(snap.base,b.q1?{q1:b.q1}:{C:b.draft});
    if(x.error)return {...x.error,data:name==='plan'?null:{draft:null,evaluation:null}};
    const converted=snap.converted||x.converted;
    if(name==='recommend'){const data=evaluated(x,converted);return ok('EVALUATED',data,data.evaluation.findings);}
    if(name==='preset'){
      const r=engine.applyPreset({...x,preset:b.preset,resetManual:b.resetManual});
      if(!r.data)return {...r,data:{draft:null,evaluation:null}};
      const {config:draft,configSha256,...data}=r.data;
      return {...r,bytes:undefined,data:{...data,draft,written:false,evaluation:draft?evaluated(context(snap.base,{C:draft}),converted).evaluation:null}};
    }
    if(name==='backup-rule')return backup(snap.base,x,b,converted);
    try{
      if(obsEntry&&!io.observationsIntact(staging,obsEntry))refuse(409,'E61.plan-tampered');
      staging??=io.openStaging(sel);
      const pins=snap.pins?mergePins(snap.pins,x.pins):x.pins;
      const {result,entry}=io.planFromDraft({C:x.C,converted,pins,obsPath,orcaHome:opts.orcaHome,payloadDir:snap.base.pl.dir,staging});
      if(!entry)return {...result,data:null};
      retire('superseded');active=entry;
      const {planHash,planSha256,operations,modeId,challenge}=entry;
      const {installId,kind,summaryMarkdown}=result.data;
      return {...result,status:entry.status,data:{planHash,planSha256,operations,modeId,approval:challenge?{challenge}:null,installId,kind,summaryMarkdown,...(entry.detail?{detail:{planHash,chars:entry.detail.chars,sha256:entry.detail.sha256,markdown:entry.detail.text}}:{})}};
    }catch(e){if(e.httpCode)throw e;if(e.code==='E61.staging-acl')delete sel.aclFault;
      return domain(e.code?.startsWith('E61.')?e.code:'E42.io-error',e.message);}
  }
  const server=http.createServer({requireHostHeader:false,headersTimeout:10000,requestTimeout:30000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    function send(status,body,type='application/json; charset=utf-8'){
      const bytes=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body,(key,value)=>{
        if(key==='message'&&typeof value==='string')return redact(value,token);
        return value;
      }));
      res.writeHead(status,{'Content-Type':type,'Content-Length':bytes.length});res.end(bytes);
    }
    try{
      const target=req.url,h=req.headers,method=req.method;
      if(closing)refuse(503,'E60.closing');
      if(!target.startsWith('/')||target.startsWith('//')||Buffer.byteLength(target)>2048||/[?#]/.test(target))refuse(400,'E60.target');
      const host=h.host?.toLowerCase();
      if(req.headersDistinct.host?.length!==1||!['localhost:'+port,'127.0.0.1:'+port].includes(host))refuse(403,'E60.host');
      if(method==='OPTIONS')refuse(405,'E60.method','GET, POST');
      const getBody=()=>{if(h['transfer-encoding']||Number(h['content-length']??0)!==0)refuse(400,'E60.get-body');};
      if(!target.startsWith('/api/')){
        if(!['/','/favicon.ico'].includes(target))refuse(404,'E60.not-found');
        if(method!=='GET')refuse(405,'E60.method','GET');getBody();
        res.setHeader('Content-Security-Policy',csp);return send(target==='/'?200:204,target==='/'?ui.bytes:Buffer.alloc(0),'text/html; charset=utf-8');
      }
      if('origin'in h&&!['http://localhost:'+port,'http://127.0.0.1:'+port].includes(h.origin.toLowerCase()))refuse(403,'E60.origin');
      if('sec-fetch-site'in h&&!['same-origin','none'].includes(h['sec-fetch-site']))refuse(403,'E60.fetch-site');
      const got=h['x-gmmp-token'];if(!got)refuse(401,'E60.token-missing');
      if(!/^[a-f0-9]{48}$/.test(got)||!equal(got,token))refuse(403,'E60.token');
      touch();
      const name=target.slice(5);
      if(!['state','ping','probe','preset','recommend','backup-rule','plan','install','install-skill-pack','scan-skills','notify-sessions','update-check','update-request','skill-pack-check','skill-pack-inspect','shutdown'].includes(name))refuse(404,'E60.not-found');
      const allowed=name==='state'?'GET':'POST';
      if(method!==allowed)refuse(405,'E60.method',allowed);
      let b;
      if(method==='GET')getBody();
      else{
        if(h['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json')refuse(415,'E60.content-type');
        if(Number(h['content-length'])>524288)refuse(413,'E60.body-too-large');
        const chunks=[];let size=0;
        for await(const chunk of req.iterator({destroyOnReturn:false})){size+=chunk.length;if(size>524288)refuse(413,'E60.body-too-large');chunks.push(chunk);}
        if(closing)refuse(503,'E60.closing');
        try{b=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{refuse(400,'E60.body-json');}
        if(!object(b))refuse(400,'E60.body-json');
      }
      if(name==='state'&&!installBusy){
        await pack.initial();
        if(closing||res.destroyed)return;
      }
      if(flight&&['probe','plan','install','scan-skills','install-skill-pack','update-request','notify-sessions'].includes(name))refuse(409,'E61.refresh-busy');
      if(!['state','ping','shutdown','update-check'].includes(name)&&(installBusy||pack.fenced))refuse(409,'E61.install-busy');
      if(name==='skill-pack-check'||name==='skill-pack-inspect'){
        if(flight)refuse(409,'E61.refresh-busy');
        requireShape(keys(b,[]));
        const data=await pack.round(name==='skill-pack-check'?'check':'inspect',res);
        if(!res.destroyed&&!closing)send(200,ok('PACK',data));
        return;
      }
      if(name==='install-skill-pack'){
        requireShape(keys(b,['ticket','confirm']));
        installBusy=true;
        try{
          packAction=pack.action(b,res);
          const data=await packAction;
          if(closing||res.destroyed)return;
          if(!data)refuse(409,'E62.skill-pack-stale');
          return send(200,ok(data.state==='current'?'INSTALLED':'UNVERIFIED',data));
        }finally{installBusy=false;packAction=null;}
      }
      if(name==='probe'){
        const result=await refresh(b,res);
        if(!res.destroyed)send(200,result);
        return;
      }
      if(name==='update-check'){requireShape(keys(b,[]));return send(200,await updateCheck());}
      if(name==='update-request'){
        requireShape(keys(b,['version'])&&typeof b.version==='string');
        if(installBusy)refuse(409,'E61.install-busy');
        if((updLast?.state!=='available'&&updLast?.state!=='major')||updLast.latest!==b.version||!/^\d{1,16}\.\d{1,16}\.\d{1,16}$/.test(b.version))refuse(409,'E63.update-stale');
        if(!updLast.git||!hasGit())refuse(409,'E63.update-no-git'); // re-checked at request time: the folder may have changed since the check
        closeReason='update-requested '+b.version;closing=true;drain();res.setHeader('Connection','close');return send(200,{status:'CLOSING'});
      }
      if(name==='shutdown'){requireShape(keys(b,[]));closeReason='shutdown';closing=true;drain();res.setHeader('Connection','close');return send(200,{status:'CLOSING'});}
      send(200,dispatch(name,b));
    }catch(e){
      if(e.result)return send(200,e.result);
      res.setHeader('Connection','close');
      if(e.allow)res.setHeader('Allow',e.allow);
      const code=e.httpCode?e.code:'E99.internal';
      send(e.httpCode??500,{status:'REFUSED',findings:[{class:'ERROR',code,message:code}]});
    }
  });
  server.maxHeadersCount=64;server.keepAliveTimeout=5000;
  await new Promise((resolve,reject)=>{server.once('error',e=>reject(Object.assign(e,{result:domain('E42.io-error','listen failed')})));server.listen({host:'127.0.0.1',port:opts.port??0,exclusive:true},resolve);});
  port=server.address().port;touch();
  return {server,port,url:'http://127.0.0.1:'+port+'/#token='+token,close,closed,cleanup:()=>{if(!flight)io.closeStaging(staging);}};
}
export function redact(s,token){
  const line=String(s).replace(/#token=[a-f0-9]{48}/gi,'#token=<redacted>');
  return token?line.replaceAll(token,'<redacted>'):line;
}
export async function startWizard(opts){
  const h=await createWizardServer(opts);
  process.stdout.write(JSON.stringify({tool:io.TOOL.name,version:io.TOOL.version,command:'wizard',status:'LISTENING',exitCode:0,findings:[],url:h.url,port:h.port,pid:process.pid})+'\n');
  if(opts.open!==false){
    const opener=opts.opener??(process.platform==='win32'?{cmd:'rundll32.exe',args:['url.dll,FileProtocolHandler']}:{cmd:process.platform==='darwin'?'open':'xdg-open',args:[]});
    let reported=false;
    const report=message=>{if(!reported)(opts.stderr??(s=>process.stderr.write(s)))(redact(message+'; open the URL printed on stdout, or rerun with --no-open\n',h.url.split('#token=')[1]));reported=true;};
    try{
      const child=spawn(opener.cmd,[...opener.args,h.url],{shell:false,detached:true,windowsHide:true,stdio:'ignore'});
      child.on('error',e=>report('browser launch failed ('+(/^[A-Z][A-Z0-9_]{1,31}$/.test(e.code)?e.code:'UNKNOWN')+')'));
      child.on('exit',(code,signal)=>{if(code!==0)report('browser opener exited ('+(Number.isInteger(code)?code:/^SIG[A-Z0-9]{1,14}$/.test(signal)?signal:'UNKNOWN')+')');});
      child.unref();
    }catch{report('browser launch failed (UNKNOWN)');}
  }
  const write=opts.stderr??(s=>process.stderr.write(s));
  const signalHandlers=new Map(['SIGINT','SIGTERM'].map(sig=>[sig,()=>h.close(sig)]));
  for(const [sig,fn] of signalHandlers)process.on(sig,fn);
  const fatal=()=>{process.exitCode=70;h.close('error');};
  process.once('uncaughtException',fatal);
  process.once('exit',h.cleanup);
  try{
    const reason=await h.closed;
    write('wizard closed ('+reason+')\n');
    if(process.argv[1] && path.resolve(process.argv[1])===path.resolve(io.TOOL_ROOT,'tools','cli.mjs')){
      setTimeout(()=>process.exit(process.exitCode??0),5000).unref();
    }
  }finally{
    for(const [sig,fn] of signalHandlers)process.off(sig,fn);
    process.off('uncaughtException',fatal);process.off('exit',h.cleanup);
  }
}
