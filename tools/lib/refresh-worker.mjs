// A single bounded job. No listening socket, server token, active plan or command supplied by HTTP.
import {workerData as job,parentPort} from 'node:worker_threads';
import * as io from './engine-io.mjs';
import {projectRefresh} from './wizard-server.mjs';
import {runProbe} from './probe-run.mjs';
import {schemaErrors} from './accounts.mjs';

function check(max=15000){
  const left=Number((job.deadline-process.hrtime.bigint())/1000000n);
  if(Atomics.load(job.stop,0)||left<=0)throw Error();
  return Math.min(max,left);
}
let receiptCount=0;
function created(p,s){
  receiptCount++;
  parentPort.postMessage({receipt:{p,id:{dev:s.dev,ino:s.ino},file:s.isFile()}});
}
function issuesFor(old,r,providers){
  const notes=[];
  for(const p of providers){
    const was=old.providers[p], now=r.observations.providers[p];
    for(const [step,a,b] of [['CLI',was?.cli.installed,now.cli.installed],['login',was?.account.login,now.account.login]]){
      if(a?.state==='observed'&&b.state==='inconclusive')return {failure:p+' '+step+' (inconclusive)'};
    }
    for(const issue of r.issues.filter(i=>i.provider===p)){
      const failure=p+' '+issue.step+' ('+issue.reason+')';
      if(issue.step==='settings'){
        // A legacy user row without a command, or a conflicting marker, also needs protection.
        if(issue.reason!=='missing'||was?.models.some(({evidence:e})=>e.source==='user'||e.command==='read:claude-settings'))return {failure};
        notes.push({class:'INFO',code:'I64.claude-settings-missing',message:'Claude settings file missing. Only built-in models were checked.'});
      }else{
        if(was?.models.length&&now.account.login.state==='observed'&&now.cli.installed.state!=='missing')return {failure};
        notes.push({class:'INFO',code:'I64.source-unavailable',message:failure});
      }
    }
  }
  return {notes};
}
function refresh(deps){
  const {current,draft,pins}=job;
  const pl=io.loadPayload(job.payload);
  if(pl.treeSha!==job.treeSha||pl.blErrors.length)return {failure:'payload'};
  const providers=['claude','codex','antigravity'].filter(p=>current.providers[p]||draft?.providers[p]);
  const accounts=Object.fromEntries(providers.map(p=>[p,p==='claude'?{kind:'global'}:draft?.providers[p]?.account??current.providers[p].account.selected]));
  let O=current,notes=[];
  if(providers.length){
    const r=runProbe({providers,accounts,timeoutMs:Math.max(10000,Math.min(15000,current.timeoutMs||12000)),
      config:current.skills.perHome.length?draft:null,privacyPins:pins,coreOnly:true,
      onlineLookup:current.onlineLookup.enabled,pin:pl.pin,control:check,...deps});
    check();
    if(r.error)return {failure:'schema'};
    const result=issuesFor(current,r,providers);
    if(result.failure)return result;
    notes=result.notes;
    O=r.observations;
    const order=new Set([...Object.keys(current.providers),...providers]);
    O.providers=Object.fromEntries([...order].map(p=>[p,providers.includes(p)?O.providers[p]:current.providers[p]]));
    if(schemaErrors('observations',O).length)return {failure:'schema'};
  }
  check();
  const projected=projectRefresh(job,{O,pl});
  check();
  return {observations:providers.length?O:null,projected,notes};
}
export function runJob(deps){
  let result;
  try{
    check();
    result=job.phase==='acl'?{handle:io.openStaging(job.selection,{check,created})}:refresh(deps);
    check();
  }catch{result={failure:job.phase};}
  parentPort.postMessage({result,receiptCount});
}
if(job?.production)runJob();
