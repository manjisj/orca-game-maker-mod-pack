import {spawnSync} from 'node:child_process';
import {accepted, assess, historyOf, materialize, observation, disagrees, label} from './gm3-history.mjs';
import {cellFor, validInstant} from './runtime.mjs';
import {HOLD_TEXT, resolveRuntime} from './mode-runtime.mjs';
import {PARALLEL_FILE} from './gm3-page.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { canonical, sha256 } from './canonical-json.mjs';
import { check } from './schema-lite.mjs';
import { planPin } from './gm3-pin.mjs';
import { renderPlaybook } from './render.mjs';
import { assertDispatchable, taskTitle, workerKey, normRole } from './runtime.mjs';
import { collect,json,siblingIndex } from './gm3-collect.mjs';
import {
  FILTERS, PERSISTENT_HOLDS, envelopeIssue, launchInput, preJudge, hasPostShowConflict,
  mergeShown, mergeSeen, seenCheck, journalNext, startRecord, diag, codeOf, fail,
  explain, reading, unreadable, haltSummary,
} from './gm3-orca.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const pause='기존 배정의 처리 결과를 확인 중입니다. 다시 보내지 말고 같은 요청으로 reconcile을 실행하세요.';
const block='배정 기록이 일치하지 않습니다. 원래 작업과 배정 번호를 확인한 뒤 기록을 다시 대조하세요.';
const noReservationMsg='대조할 예약이 없습니다.';
const noAnswerMsg='Orca 명령이 정상 응답 없이 끝나 확인하지 못했습니다. 이번 요청은 작업을 보내지 않았습니다.';
const cancelledMsg='보내기 직전에 다른 카드의 기록이 바뀌어 취소했습니다. 작업은 보내지 않았습니다. 새 의도 번호로 다시 요청하세요.';
const cancelUnfinishedMsg='보내기 전에 취소했지만 체크포인트 정리가 끝나지 않았습니다. 작업은 보내지 않았습니다. 새 작업을 준비하지 말고 같은 요청으로 reconcile을 먼저 실행하세요.';
const cancelBlockedMsg='취소를 정리하기 전에 체크포인트가 바뀌어 멈췄습니다. 작업은 보내지 않았고 바뀐 내용도 그대로 두었습니다. 취소 뒤에 바꾼 내용을 되돌린 다음 같은 요청으로 reconcile을 실행하세요.';
// v3.8.0: what the runtime settings answer to a new start. why is the reason onQuota gives for the 1:1 backup.
const NO_BACKUP={'RT06.no-backup':'이 역할에는 백업이 없습니다.','RT06.backup-off':'백업 제공자도 꺼져 있습니다.','RT06.backup-exhausted':'백업 제공자의 할당량도 소진됐습니다.'};
function stopMsg({reason,next,provider,backup,why,settings,level,maxConcurrent,activeCards},route) {
  if(reason==='GM3.settings-hold')return HOLD_TEXT[settings];
  if(reason==='GM3.all-providers-off')return '모든 제공자가 꺼져 있어 새 배정을 멈췄습니다. 하던 작업과 그 확인은 계속합니다. 제공자를 하나 이상 켜세요.';
  if(reason==='GM3.parallel-cap')return '함께 진행할 수 있는 카드 수가 찼습니다('+level+'단계, 최대 '+maxConcurrent+'개, 지금 다른 카드 '+activeCards+'개 진행 중). 하던 작업은 그대로 계속합니다. 카드 하나가 끝나거나 병렬 단계를 바꾸면 새 카드를 시작할 수 있습니다.';
  if(reason==='GM3.parallel-level')return '병렬 단계를 확인하지 못했습니다. 다른 카드가 진행 중이라 새 카드를 시작하지 않습니다. 하던 작업은 그대로 계속합니다. 병렬 단계를 다시 고르세요.';
  if(reason!=='GM3.provider-off')return '보내기 직전에 실행 설정이 바뀌어 이 배정이 더는 맞지 않습니다.';
  const off=(route==='backup'?'이 역할의 백업인 ':'')+provider+' 제공자가 꺼져 있습니다. ';
  if(next==='backup')return off+'아직 시작하지 않은 역할이라 미리 정한 1:1 백업('+backup+')으로 시작할 수 있습니다. 칸과 route를 백업으로 바꿔 요청하세요. 할당량이 소진됐다고 적지 마세요.';
  return off+(route==='backup' && why==='RT06.backup-off'?'':(NO_BACKUP[why]??'이미 시작한 역할은 제공자를 바꾸지 않습니다. 같은 세션으로 이어 가는 요청은 그대로 됩니다.')+' ')+
    '세 번째 제공자로 넘기지 않으며, 이 배정은 제공자를 다시 켤 때까지 기다립니다.';
}
const checkedMsg=' 아직 예약 전이라 같은 의도 번호를 그대로 쓸 수 있습니다.';
const newIntentMsg=' 작업은 보내지 않았습니다. 새 의도 번호로 다시 요청하세요.';
const skillsMsg='담당이 쓴 스킬 수가 지금 기준을 넘어 새 배정을 보내지 않았습니다. 카드를 나누거나, 이 카드가 끝날 때까지 스킬 수 기준(skillSplitAt)을 그만큼 올려 두세요.';
const disabled='이 배포본에서는 배정할 수 없습니다. 승인된 배포본(ACCEPTED release)에서 안내서를 다시 생성한 뒤 확인하세요.';
const help={
  runtime:'조율자 환경 변수 ORCA_CLI_COMMAND에 신뢰할 수 있는 orca.exe의 실제 절대 경로를 설정한 뒤 다시 확인하세요.',
  status:'HELP', message:'검증된 배포본에서만 실행하세요. 마지막 배정을 확인한 뒤 같은 대화로 이어가세요.',
  verbs:['check','run','reconcile'], checkpoint:'{sessionRecordDir}/cards/{cardId}.checkpoint.json',
  example:{version:1,modeDir:'D:/synthetic/gm3',worktree:'D:/synthetic/project',sessionRecordDir:'records',
    runId:'run_sample',coordinator:'orca_session_id:sample',cardId:'card-example',intentId:'in-000000000001',
    operation:'start',parent:null,role:'owner',route:'primary',gate:'plan_review',spec:'records/spec.md',
    inputRevision:'a'.repeat(64),configSha256:'b'.repeat(64),specSha256:'c'.repeat(64)},
  revision:'inputRevision = SHA-256 of canonical checkpoint baseRevision. Use a schema v2 checkpoint.',
  qa:'Include stageVerdictSha256 and the matching judge record. Require a later independent QA intent.',
  evidence:'Full task lists, filtered resources, exact shows, receiptModel and receiptEffort. For followup give parent (latest dispatch), a new intentId, at (UTC) and judge for reviews. The guard writes the child intent. For resume use same intentId and parent, new eventId and at. For reconnect give new intentId, at and parent. For historical import use reconcile with operation import.',
  reference:'같은 대화와 모델이 확인되고 현재 강도만 없으면 최초 강도를 재확인 안 됨으로 표시합니다. 최초 배정은 두 값이 모두 필요합니다.',
  recovery:pause, blocked:block,
  response:'WAIT, BLOCK and unknown answers may carry response {command, path, issue, expected, found, code}: the Orca command and field that stopped the read. It never carries a value.',
  settings:'Runtime settings (tools/mode-runtime.mjs show) judge a new start only. check answers BLOCK with GM3.settings-hold, GM3.all-providers-off, GM3.parallel-cap, GM3.parallel-level or GM3.provider-off and next backup or wait; run then sends nothing and records proven-not-launched. For a backup, quotaState only needs the backup as available: never write a provider that is switched off as exhausted. Follow-ups, resumes, reconnects and reconcile never stop for them. GM3.parallel-cap counts the other cards of the run that have a working worker, each once, and stops the first start of a new card only; parallel DIR --run RUN tells the count beforehand. A start of a card with more owner skills than skillSplitAt, and more than 8, answers BLOCK with detail GM3.skill-split.',
  halt:'Every stop except GM3.runtime and GM3.live-disabled carries halt {kind, worker, next, resume, text}. kind runtime-block is a compatibility or record problem, review-stop is a design or review decision. next never sends work.',
  progress:'Optional, only when a waiting item asked for it: one note per real change (resumed, split, decision_requested, gate_passed, stopped, completed) built with progressNote and read with waitingView in tools/lib/gm3-orca.mjs. No polling, no dispatch, no ownership change.'
};
function need(value,reason,detail) { if(!value) throw fail('GM3.'+reason,detail); }
// v3.8.0 The checkpoint schema allows 8 owner skills, the default. skillSplitAt goes up to 12, so a list of 9 to 12 different names is checked in two parts.
// A new start above the number in force is still refused in operate(); a card that already has more goes on.
function ckErrors(ck) {
  const own=ck?.loadedSkills?.owner;
  if(!Array.isArray(own) || own.length<=8 || own.length>12 || new Set(own).size!==own.length)return check('card-checkpoint',ck);
  return [own.slice(0,8),own.slice(8)].flatMap(owner=>check('card-checkpoint',{...ck,loadedSkills:{...ck.loadedSkills,owner}}));
}
function local(base,name,dir=false) {
  need(typeof name==='string' && name && !/[\x00-\x1f]|^(?:\\\\|\/\/)|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(name),'path');
  const p=path.resolve(base,name), rel=path.relative(base,p);
  need(rel && !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep) && !rel.includes(':'),'scope');
  const st=fs.lstatSync(p);
  need(fs.realpathSync.native(p)===p && !st.isSymbolicLink() &&
    (dir?st.isDirectory():st.isFile() && st.nlink===1 && st.size<=8*1024*1024),'path');
  return p;
}
function readInputs(requestFile,info) {
  const worktree=fs.realpathSync.native(process.cwd());
  const file=local(worktree,requestFile);
  const q=json(fs.readFileSync(file));
  need(q.version===1 && path.resolve(q.worktree)===worktree && path.isAbsolute(q.worktree) &&
    Object.keys(q).every(k=>Object.hasOwn(help.example,k)||['stageVerdictSha256','judge','at','eventId','replacement','quotaState','overlapAcknowledged','inspect'].includes(k)) &&
    Object.keys(help.example).every(k=>Object.hasOwn(q,k)),'request');
  need(/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,47}$/.test(q.cardId) && /^in-[0-9a-f]{12}$/.test(q.intentId) &&
    /^run_[\w-]+$/.test(q.runId) && /^[\w:-]+$/.test(q.coordinator) && !q.coordinator.startsWith('-'),'id');
  need(path.isAbsolute(q.modeDir) && !/^(\\\\|\/\/)/.test(q.modeDir),'mode');
  const mode=path.resolve(q.modeDir);
  need(path.basename(mode)==='gm3' && fs.realpathSync.native(mode)===mode,'mode');
  const page=fs.readFileSync(local(mode,'PLAYBOOK.md'),'utf8');
  need(!page.includes('GM3PIN UNBOUND') && page.split('\n').filter(x=>x.startsWith('GM3PIN')).length===1 &&
    page.split('\n').includes('GM3PIN '+info.pin),'binding');
  const cfgBytes=fs.readFileSync(local(mode,'config.json')), cfg=json(cfgBytes);
  need(sha256(cfgBytes)===q.configSha256 && cfg.mode.id==='gm3' && cfg.install.owner==='gmmp-v3' &&
    cfg.packVersion==='3.8.1' && cfg.runtime.checkpointDirTemplate==='{sessionRecordDir}/cards','config');
  const tpl=fs.readFileSync(path.join(root,'payload','PLAYBOOK.md'),'utf8').replace(/\r\n/g,'\n');
  need(planPin(mode,tpl)===info.pin && renderPlaybook(tpl,cfg,null,info.pin)===page,'binding');
  const session=local(worktree,q.sessionRecordDir,true), cards=local(session,'cards',true);
  const ckBytes=fs.readFileSync(local(cards,q.cardId+'.checkpoint.json'));
  const ck=json(ckBytes), spec=fs.readFileSync(local(worktree,q.spec));
  need((q.operation==='import'||ckErrors(ck).length===0) && sha256(canonical(ck.baseRevision))===q.inputRevision,'checkpoint');
  need(ck.cardId===q.cardId && ck.resumer.coordinatorSession===q.coordinator && spec.length &&
    sha256(spec)===q.specSha256,'revision');
  return {q,ck,cfg,spec,file:path.join(cards,q.cardId+'.checkpoint.json'),checkpoint:sha256(ckBytes),cards,ledger:path.join(cards,q.cardId+'.dispatch.json')};
}
// v3.8.0 The runtime settings of this mode as they are on the disk now. Reading creates nothing, and a file that cannot be used is an answer (hold), not an
// error. The level said in the conversation (parallel.json) belongs to the hash and, since v3.8.1, to the number of cards that may run at once.
function settingsNow({q,cards}) {
  let parallelText=null;
  try {
    const file=path.join(cards,PARALLEL_FILE), st=fs.lstatSync(file);
    parallelText=st.isFile() && st.size<=1024?fs.readFileSync(file,'utf8'):'';
  } catch(error) { if(error.code!=='ENOENT')parallelText=''; }
  return resolveRuntime({orcaHome:path.dirname(path.resolve(q.modeDir)),modeId:'gm3',parallelText});
}
// Other cards' records in the same folder (Hotfix 2 Card B). Parsing, scope and digest rules belong to siblingIndex().
function loadSiblings({cards,q}) {
  const own=[q.cardId+'.checkpoint.json',q.cardId+'.dispatch.json'];
  const names=fs.readdirSync(cards).filter(n=>/\.(?:checkpoint|dispatch)\.json$/.test(n) && !own.includes(n));
  return siblingIndex(names.map(name=>({name,bytes:fs.readFileSync(local(cards,name))})),{runId:q.runId,cardId:q.cardId});
}
// True when the sibling records still equal the ones this request judged, or were never read.
function siblingsSame(input,inv) {
  if(!inv?.siblingsDigest) return true;
  try { return loadSiblings(input).digest===inv.siblingsDigest; } catch { return false; }
}

function priorEvents({cards,ledger,q},info) {
  try { fs.lstatSync(ledger); } catch(e) { if(e.code==='ENOENT') return []; throw e; }
  const events=json(fs.readFileSync(local(cards,ledger)));
  need(Array.isArray(events) && events.length,'journal');
  const current=new Map();
  for(const [i,e] of events.entries()) {
    need(e.version===1 && e.sequence===i+1 && e.cardId===q.cardId && e.runId===q.runId &&
      e.coordinator===q.coordinator && e.worktree===sha256(q.worktree) && e.config===q.configSha256 &&
      e.pack===sha256(info.pin) && /^[a-f0-9]{64}$/.test(e.request),'journal-scope');
    if(e.status==='released'||e.audit) continue;
    const prev=current.get(e.key);
    if(prev) {
      need(['intentId','request','cell','gate','role','revision','specSha256','judge','parent','operation','route','at','tier']
        .every(k=>canonical(prev[k])===canonical(e[k])),'journal-conflict');
      need(prev.status==='continued-reference' && e.confirmation && e.status==='verified' || ({prepared:['reserved'],reserved:['observed','unknown','verified','unverified-paused','mismatch-stop','proven-not-launched'],
        unknown:['observed','unknown','verified','unverified-paused','mismatch-stop','proven-not-launched'],
        'unverified-paused':['observed','verified','unverified-paused','mismatch-stop'],
        observed:['verified','continued-reference']})[prev.status]?.includes(e.status),'journal-order');
    } else need(['prepared','reserved'].includes(e.status)||e.imported===true && accepted(e),'journal-start');
    current.set(e.key,e);
  }
  return events;
}
function atomic(file,bytes) {
  const tmp=file+'.'+randomUUID();
  const fd=fs.openSync(tmp,'wx');
  try {fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.renameSync(tmp,file);
  need(fs.readFileSync(file).equals(Buffer.from(bytes)),'readback');
}
const encode=doc=>JSON.stringify(doc)+'\n';
function persist(file,events,event) {
  const next={...event,sequence:events.length+1};
  const bytes=encode([...events,next]);
  need(Buffer.byteLength(bytes)<=8388608,'journal-size');
  atomic(file,bytes);
  events.push(next);
  return next;
}
function project(input,ck) {
  need(!ckErrors(ck).length,'schema');
  if(input.checkpoint===sha256(encode(ck)))return;
  need(sha256(fs.readFileSync(input.file))===input.checkpoint,'changed');
  atomic(input.file,encode(ck));
  input.ck=ck;
  input.checkpoint=sha256(encode(ck));
}
function finish(input,record,events) {
  const {q}=input;
  const next=structuredClone(input.ck);
  if(record.operation!=='resume'){
    const i=next.startIntents.find(x=>x.intentId===q.intentId);
    need(i && ['pending','ready','outcome_unknown'].includes(i.outcome),'projection');
    i.outcome='ready';
    if(record.requestId)i.requestId=record.requestId;
  }
  next.state='running';
  const digest=sha256(encode(next));
  if(record.status!=='observed') {
    record=persist(input.ledger,events,{...record,result:record.status,status:'observed',after:digest});
  }
  need(record.after===digest && [digest,record.checkpoint].includes(input.checkpoint),'projection');
  project(input,next);
  return persist(input.ledger,events,{...record,status:record.result});
}
function answer(e,status=e.status,extra=null) {
  const {intentId,taskId,dispatchId,handle,model,effort,requestId,originalEffort,effectiveEffort,effortStatus,
    continuationAllowed,verified,rootDispatchId,modelSource}=e;
  const detail=diag(e.diagnostic??e.hold);
  const out={status,intentId,taskId,dispatchId,handle,model,effort,requestId,originalEffort,effectiveEffort,effortStatus,
    continuationAllowed,verified,rootDispatchId,modelSource,reason:e.status==='unverified-paused'?'GM3.evidence-missing':undefined,
    message:effortStatus===label?'같은 대화와 모델을 확인했습니다. 최초 강도 '+originalEffort+' ('+label+'). 현재 강도는 확인할 수 없습니다.':
      status==='mismatch-stop'?'실행 정보가 다릅니다. 작업을 중지하고 확인하세요.':
      status==='eligible'?'실행 직전에 다시 검사합니다.':accepted(e)?'확인된 배정을 체크포인트와 대조하세요.':pause};
  if(detail) out.detail=detail;
  if(extra?.checkpointStart) out.checkpointStart=extra.checkpointStart;
  return out;
}
// The last check failed before the launch call, so nothing was sent. Uses the existing proven-not-launched record.
function cancelledCheckpoint({ck,q}) {
  const next=structuredClone(ck);
  next.startIntents.find(i=>i.intentId===q.intentId).outcome='proven-not-launched';
  const row=next.roles.find(r=>r.intentId===q.intentId);
  if(row) Object.assign(row,{status:'failed',start:{requestId:'local-'+q.intentId,outcome:'failed'}});
  return next;
}
// True when the checkpoint already shows this cancelled intent as settled, whatever was recorded after it.
function cancelSettled({ck,q}) {
  const row=ck.roles.find(r=>r.intentId===q.intentId);
  return ck.startIntents.find(i=>i.intentId===q.intentId)?.outcome==='proven-not-launched' &&
    (q.operation!=='start' || row?.status==='failed' && row.start?.outcome==='failed');
}
// cancelledFor (v3.8.0, optional): the runtime settings were the cause. The record itself is the one of v3.7.8, so every reader knows it.
function cancelled(e) {
  const {reason='GM3.changed',...more}=e.cancelledFor??{};
  return {...answer(e),reason,...more,message:e.cancelledFor?stopMsg(e.cancelledFor,e.route)+newIntentMsg:cancelledMsg};
}
function cancel(input,record,events,cause=null) {
  need(['start','followup'].includes(input.q.operation),'changed');
  const next=cancelledCheckpoint(input);
  need(!ckErrors(next).length,'schema');
  const saved=persist(input.ledger,events,{...record,status:'proven-not-launched',diagnostic:'GM3.changed',...(cause?{cancelledFor:cause}:{}),after:sha256(encode(next)),
    observation:{runId:input.q.runId,noLaunch:true,outcome:'failed',residual:false}});
  project(input,next);
  return cancelled(saved);
}
function live(info) {
  need(info.status==='ACCEPTED release','live-disabled');
  const exe=process.env.ORCA_CLI_COMMAND;
  try {
    need(exe && path.isAbsolute(exe) && !/^(\\\\|\/\/)/.test(exe) && fs.realpathSync.native(exe)===exe &&
      (process.platform!=='win32'||/\.exe$/i.test(exe)) && fs.statSync(exe).isFile(),'runtime');
  } catch {
    throw Error('GM3.runtime');
  }
  return (argv,opts)=>{
    const out=spawnSync(exe,argv,{...opts,windowsHide:true,shell:false,encoding:'utf8'});
    if(out.error || out.status!==0 || out.signal) {
      let code=null;
      try { code=JSON.parse(out.stdout).error.code; } catch { /* no Orca error record */ }
      const command=argv[1]==='task-list' && argv.includes('--full')?'task-list-full':argv[1];
      throw unreadable(fail('GM3.transport'),command,out.error || out.signal?'no-answer':'exit',{code});
    }
    return out.stdout;
  };
}
function effect(q,decision,cfg,inv) {
  const {cell}=decision,common=['--run',q.runId,'--from',q.coordinator,'--json','--full'];
  const title=taskTitle(q.cardId,q.intentId);
  if(q.operation==='followup'||q.operation==='resume')
    return ['orchestration','send','--to','dispatch:'+q.parent,'--subject',title,'--body-file','-',
      ...(q.operation==='resume'?['--delivery','immediate']:[]),'--from',q.coordinator,'--json','--full'];
  const start=['orchestration','worker-start','--environment','local'];
  if(q.operation==='reconnect')return [...start,'--task',decision.tip.taskId,'--terminal',decision.before.terminal,
    ...(inv.taskStatus==='ready'?[]:['--retry-of',q.parent]),...common];
  const agent=cfg.providers[cell.provider].agent;
  need([agent,cell.model,cell.effort].every(s=>typeof s==='string' && s && !s.startsWith('-')),'route');
  return [...start,'--worktree','current','--spec-file','-','--task-title',title,'--agent',agent,'--model',cell.model,
    '--effort',cell.effort,...common];
}
function parseResult(raw,{expectedFormat=null,expectedRun=null,operation='start',parent=null}={}) {
  need(typeof raw==='string' && Buffer.byteLength(raw)<=2097152,'result');
  const command=['followup','resume'].includes(operation)?'send':'worker-start';
  let e;
  try { e=json(Buffer.from(raw)); }
  catch(error) { throw unreadable(error,command,error.message==='WAIT.duplicate-key'?'duplicate-key':'not-json'); }
  const issue=envelopeIssue(e);
  if(issue) throw unreadable(fail('GM3.envelope'),command,'envelope',{path:issue,code:(e?.error ?? e?.result?.error)?.code});
  const parsed=reading(command,e.result,()=>{
    const p=launchInput(e.result,{expectedRun,operation,parent});
    if(expectedFormat && p.format!==expectedFormat) throw fail('WAIT.incomplete','format-mixed');
    return p;
  });
  // A ready start receipt that lacks a field names it. Other receipts may leave fields out.
  if(operation==='start' && parsed.kind==='receipt' && e.result.state==='ready') parsed.response=explain(command,e.result);
  const obs=observation(parsed.input);
  obs.conflict=obs.conflict || Boolean(parsed.conflict);
  return {...parsed,obs};
}
function cleanBase(record) {
  const out={};
  for(const k of ['version','cardId','runId','coordinator','worktree','pack','config','request','checkpoint',
    'key','intentId','operation','parent','role','route','revision','gate','specSha256','at',
    'tier','cell','judge','before','bindings','replacement','deliveryId','runtimeHash']) {
    if(Object.hasOwn(record,k)) out[k]=record[k];
  }
  return out;
}
// A show of the same dispatch may repeat its launch receipt. Only this turn's
// delivery can supply a new actual effort. Require a fresh bound model projection.
function resumed(show,delivery) {
  const models=delivery?.models?.slice()??[];
  if(show.projectionModel!=null) models.push(show.projectionModel);
  return {...show,requestId:delivery?.requestId??null,models,efforts:delivery?.efforts??[],
    modelSource:show.projectionModel!=null?'projection.provider.model':delivery?.modelSource??null};
}
function baseOf(input,info) {
  const {q,checkpoint}=input;
  return {version:1,cardId:q.cardId,runId:q.runId,coordinator:q.coordinator,worktree:sha256(q.worktree),
    pack:sha256(info.pin),config:q.configSha256,request:sha256(canonical(q)),checkpoint,
    key:q.operation==='resume'?q.eventId:q.intentId,intentId:q.intentId,operation:q.operation,parent:q.parent,
    role:q.role,route:q.route,revision:q.inputRevision,gate:q.gate,specSha256:q.specSha256,at:q.at};
}
function prepare(input,events,base,old,verb) {
  const {q,ck,cfg}=input;
  const next=structuredClone(ck);
  const intent={intentId:q.intentId,role:q.role,requestId:'local-'+q.intentId,at:q.at,specSha256:q.specSha256,outcome:'pending'};
  if(!old) {
    need(!next.startIntents.some(i=>i.intentId===q.intentId),'duplicate-child');
    const tier=ck.track==='art' && (ck.art.promotedToL||ck.art.reference.status==='none')?'L':ck.tier.value;
    Object.assign(base,{tier,cell:cellFor(cfg,ck.track,q.role,tier,q.route),judge:q.judge??base.judge??null});
    next.startIntents.push(intent);
    need(!ckErrors(next).length,'schema');
    if(verb==='check')return next;
    old=persist(input.ledger,events,{...base,status:'prepared',prepared:sha256(encode(next))});
  } else if(old.status==='prepared' && input.checkpoint===old.checkpoint) next.startIntents.push(intent);
  if(old.status==='prepared'){
    if(verb==='check')return next;
    need(sha256(encode(next))===old.prepared,'prepared');
    project(input,next);
    base.checkpoint=input.checkpoint;
  }
  return input.ck;
}

function importHistory(input,base,runner,unchanged) {
  const {ck,q,cfg}=input;
  need(ck.schemaVersion===2 && ck.roles.length>0 && ck.roles.length===ck.startIntents.length &&
    ck.roles.length<=8 && ck.started===true,'manual');
  const byId=new Map(ck.startIntents.map(i=>[i.intentId,i]));
  const byDispatch=new Map(ck.roles.map(r=>[r.start.dispatchId,r]));
  need(byId.size===ck.roles.length && byDispatch.size===ck.roles.length,'manual-duplicate');
  const inv=collect(ck,q,runner,{siblings:()=>loadSiblings(input)}), projected=structuredClone(ck), entries=[];
  const roots=[], done=new Set();
  function add(row,stack=new Set()){
    if(done.has(row.intentId))return;
    need(!stack.has(row.intentId),'cycle');stack.add(row.intentId);
    const s=row.start,i=byId.get(row.intentId),d=inv.shows.get(s.dispatchId),parent=d.followUpOf??null;
    need(i && normRole(i.role).role===normRole(row.role).role && s.taskId===d.taskId &&
      (!s.runId||s.runId===q.runId) && workerKey(s.handle)===workerKey(d.handle) &&
      [i.followUpOf,i.followup,s.followUpOf,s.followup].every(v=>v==null||v===parent) &&
      row.status==='released' && (!row.release||['released','already_released'].includes(row.release.outcome)) &&
      i.outcome==='ready' && s.outcome==='ready' && /^[a-f0-9]{64}$/.test(i.specSha256),'manual-binding');
    if(parent) {need(byDispatch.has(parent),'missing-parent');add(byDispatch.get(parent),stack);}
    const tier=row.tier??ck.tier.value,route=row.route??'primary',cell=cellFor(cfg,ck.track,row.role,tier,route);
    need(row.model===cell.model && row.provider===cell.provider && row.effort===cell.effort &&
      (s.receiptEffort===undefined || s.receiptEffort===cell.effort) &&
      (s.receiptModel===undefined || s.receiptModel===cell.model),'manual-cell');
    if(!parent){
      need(s.verified===true && s.receiptModel===cell.model && s.receiptEffort===cell.effort &&
        s.modelEvidence==='receipt' && row.freshSession===true,'manual-root');
      d.models.push(s.receiptModel);d.efforts.push(s.receiptEffort);
      d.modelSource='receipt';d.outcome='ready';d.requestId=s.requestId===s.taskId?null:s.requestId??null;
      roots.push(row);
    }
    const e={...base,imported:true,operation:parent?'followup':'start',parent,role:row.role,route,tier,cell,
      key:i.intentId,intentId:i.intentId,at:i.at,revision:row.inputRevision??row.judge?.revision??q.inputRevision,
      specSha256:i.specSha256,gate:row.gate??q.gate,judge:row.judge??null,observation:d,reads:[...inv.hashes]};
    const tip=entries.find(x=>x.dispatchId===parent);
    const used={handles:new Map(),conversations:new Map(),tasks:new Set(),dispatches:new Set()};
    const proof=assess(e,d,tip,used);
    need(accepted(proof),'manual-evidence');
    entries.push({...e,...proof});done.add(i.intentId);
  }
  for(const r of ck.roles)add(r);
  projected.roles=roots;
  const view=materialize(projected,entries,q,cfg);
  for(const [role,tip] of historyOf(view).tips)need(!ck.coordinationPolicy?.[role] ||
    ck.coordinationPolicy[role]===tip.dispatchId,'manual-pointer');
  unchanged(inv);
  atomic(input.ledger,encode(entries.map((e,i)=>({...e,sequence:i+1}))));
  return {status:'imported',count:entries.length,message:'원본을 보존하고 검증된 이력을 대조했습니다. 표준 체크포인트와 다시 대조하세요.'};
}

export function operator(verb,requestFile,info,runner) {
  const trace={launchCalls:0,events:null,key:null,input:null,response:null,settings:null};
  const out=operate(verb,requestFile,info,runner,trace);
  // These two answers keep their fixed three fields. Their message already names the only step.
  if(['GM3.runtime','GM3.live-disabled'].includes(out.reason))return out;
  const halt=answered=>haltSummary(answered,{verb,launchCalls:trace.launchCalls,read:trace.events!==null,ck:trace.input?.ck,
    event:trace.events?.findLast(e=>e.key===trace.key && !e.audit && e.status!=='released'),resume:trace.input?recordOf(trace.input):null,
    fix:trace.settings?.values.fix});
  if(!halt(out))return out;
  const stopped=trace.response?{...out,response:trace.response}:out;
  return {...stopped,halt:halt(stopped)};
}
// Paths relative to the project only, so an answer never repeats a user folder.
function recordOf({file,q}) {
  const rel=p=>path.relative(path.resolve(q.worktree),p).split(path.sep).join('/');
  return {records:rel(path.dirname(path.dirname(file))),checkpoint:rel(file)};
}
function operate(verb,requestFile,info,runner,trace) {
  if(verb==='help')return help;
  let lock,fd,reference;
  try {
    need(['check','run','reconcile'].includes(verb),'verb');
    const input=readInputs(requestFile,info),{q,cfg,ledger,spec}=input;
    trace.input=input;
    if(!['start','followup','resume','reconnect','import'].includes(q.operation))throw Error('GM3.continuation-unsupported');
    const resume=q.operation==='resume', child=['followup','reconnect'].includes(q.operation);
    if(resume)need(/^ev-[a-f0-9]{12}$/.test(q.eventId),'event');
    if(child||resume)need(/^ctx_[\w-]+$/.test(q.parent)&&validInstant(q.at),'continuation');
    const adapter=runner??live(info);
    lock=ledger+'.lock';
    fd=fs.openSync(lock,'wx');
    const events=priorEvents(input,info),base=baseOf(input,info);
    Object.assign(trace,{events,key:base.key});
    if(q.operation==='import'){
      need(verb==='reconcile' && !events.length,'manual-mode');
      return importHistory(input,base,adapter,unchanged);
    }
    function unchanged(inv){
      const now=readInputs(requestFile,info);
      need(now.checkpoint===input.checkpoint && canonical(now.q)===canonical(q) &&
        canonical(events)===canonical(priorEvents(now,info)),'changed');
      if(!runner)need(JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8')).status==='ACCEPTED release','live-disabled');
      need(siblingsSame(input,inv),'changed');
    }
    const latest=new Map();
    for(const e of events)if(e.status!=='released'&&!e.audit)latest.set(e.key,e);
    const old=latest.get(base.key);
    const settled=accepted(old);
    for(const e of latest.values()) if(e.key!==base.key && !accepted(e) && e.status!=='proven-not-launched')
      need(e.operation==='followup' && ['mismatch-stop','unverified-paused'].includes(e.status) &&
        normRole(e.role).role!=='owner' && normRole(e.role).role!==normRole(q.role).role,'outstanding');
    if(old){
      need(old.request===base.request,'changed');
      if(old.status==='observed') {
        need(verb==='reconcile' && [old.after,old.checkpoint].includes(input.checkpoint),'commit-required');
        const projected=structuredClone(input.ck);
        const i=projected.startIntents.find(i=>i.intentId===old.intentId);
        if(!resume){i.outcome='ready';if(old.requestId)i.requestId=old.requestId;}
        const restored=materialize(projected,[...events,{...old,status:old.result}],q,cfg);
        need(historyOf(restored).nodes.has(old.dispatchId),'unbound');
        return answer(finish(input,old,events));
      }
      if(old.status==='proven-not-launched' && old.diagnostic==='GM3.changed') {
        if(!cancelSettled(input)) {   // the request stopped between the ledger and the checkpoint
          if(input.checkpoint!==old.checkpoint)
            return {status:'BLOCK',reason:'GM3.changed',intentId:q.intentId,message:cancelBlockedMsg};
          const next=cancelledCheckpoint(input);
          need(sha256(encode(next))===old.after,'projection');
          if(verb==='check')
            return {status:'BLOCK',reason:'GM3.commit-required',next:'reconcile',intentId:q.intentId,message:cancelUnfinishedMsg};
          project(input,next);
        }
        return cancelled(old);
      }
      if(old.status==='mismatch-stop'||old.status==='proven-not-launched')return answer(old);
      if(settled && events.some(e=>e.status==='mismatch-stop' && normRole(e.role).role===normRole(q.role).role))
        throw Error('GM3.paused');
      if(settled && (verb!=='reconcile' || old.operation==='start' && old.checkpoint===input.checkpoint))return answer(old,'already-recorded');
      if(!settled && !['prepared'].includes(old.status)){
        need(old.checkpoint===base.checkpoint,'changed');
        if(verb!=='reconcile')return answer(old,old.status==='reserved'?'unknown':old.status);
      }
    } else if(verb==='reconcile') {
      // DESIGN 5.10: Read-only proof for unreserved start intent
      need(q.operation==='start','no-reservation');
      const pend=input.ck.startIntents.filter(x=>x.intentId===q.intentId && x.outcome==='pending');
      const allPend=input.ck.startIntents.filter(x=>x.outcome==='pending');
      const roleRows=input.ck.roles.filter(r=>r.intentId===q.intentId);
      need(pend.length===1 && allPend.length===1 && roleRows.length===1 && roleRows[0].status==='intent' && !roleRows[0].start,'no-reservation');
      const view=materialize(input.ck,events,q,cfg);
      let inv;
      try {
        inv=collect(view,q,adapter,{recovery:false,siblings:()=>loadSiblings(input)});
      } catch(err) {
        if(err.message==='WAIT.duplicate-task') throw fail('GM3.no-reservation','card-task-present');
        throw err;
      }
      unchanged(inv);
      const ev=inv.evidence;
      const evOk=inv.format==='NEW' && ev?.format==='NEW' && ev.fullRead===true &&
        ev.tasks.brief===ev.tasks.full && ev.tasks.full===ev.tasks.after &&
        ev.cardTasks===0 && ev.markerTasks===0 &&
        FILTERS.every(s=>ev.listings?.[s] && ev.listings[s].rows===ev.listings[s].total) &&
        ev.calls===inv.hashes.length &&
        Array.isArray(ev.readLog) && ev.readLog.length===inv.hashes.length &&
        ev.readLog.every((x,i)=>x.index===i && x.sha256===inv.hashes[i]);
      need(evOk,'no-reservation');
      return {
        status:'not-reserved',
        reason:'GM3.no-reservation',
        next:'check',
        intentId:q.intentId,
        reads:[...inv.hashes],
        evidence:ev,
        message:'예약·실행 기록이 없고 이 실행에 이 카드의 Task·작업자가 0건입니다(관찰 시점 기준). 같은 요청으로 check를 실행하세요.'
      };
    }
    const recovery=!!old && !settled && old.status!=='prepared';
    const ck=child&&!settled?prepare(input,events,base,old,'check'):input.ck;
    const view=materialize(ck,events,q,cfg),h=historyOf(view);
    const tip=h.tips.get(normRole(q.role).role);
    if(tip?.effortStatus===label)reference=answer(tip);
    if(settled && !h.nodes.has(old.dispatchId))throw Error('GM3.unbound');
    const inspect=settled?{...q,inspect:old.dispatchId,operation:'audit',intentId:'audit'}:q;
    const inv=collect(view,inspect,adapter,{recovery,siblings:()=>loadSiblings(input)});
    const pre=recovery||settled?null:inv;   // null: the launch already happened in an earlier request
    unchanged(pre);
    for(const [dispatchId,d] of inv.shows){
      const e=h.nodes.get(dispatchId);
      if(!e)continue;
      const affected=normRole(e.role).role;
      if(h.paused.has(affected) && affected!=='owner' && affected!==normRole(q.role).role)continue;
      const row=h.rows.get(e.intentId);
      if(disagrees(d,e) || !d.handle || workerKey(d.handle)!==workerKey(e.handle) ||
         (e.operation==='followup' && d.followUpOf!==e.parent) || e.operation==='start' && d.followUpOf){
        const stop={...e,confirmation:false,audit:true,status:'mismatch-stop',proof:sha256(canonical(d))};
        persist(ledger,events,stop);
        return {status:'mismatch-stop',dispatchId:e.dispatchId,message:(reference?.message??'')+' 실행 정보가 다릅니다. 작업을 중지하고 확인하세요.'};
      }
      need(d.provider===e.provider,'evidence-missing');
      if(row.child && d.status==='released' && d.liveness==='exited' && row.status!=='released'){
        const at=new Date().toISOString();
        if(verb!=='check')persist(ledger,events,{...e,confirmation:false,status:'released',proof:sha256(canonical(d)),at});
        row.status='released';row.release={outcome:'released',at};
      }
    }
    if(settled){
      need(!h.paused.has(normRole(q.role).role),'paused');
      const d=inv.shows.get(old.dispatchId);
      if(old.status==='continued-reference' && d?.efforts.length && d.models.length && old.operation==='followup'){
        const confirmed={...old.observation,models:d.models,efforts:d.efforts,modelSource:d.modelSource};
        const updated={...old,status:'verified',verified:true,effortStatus:'verified',effort:d.efforts[0],
          effectiveEffort:d.efforts[0],modelSource:d.modelSource,observation:confirmed,evidence:sha256(canonical(confirmed)),confirmation:true};
        persist(ledger,events,updated);
        return answer(updated);
      }
      return answer(old,'already-recorded');
    }
    // v3.8.0 The settings are read here for the request and once more right before a start is sent. Both times the same question is asked.
    const decideWith=now=>{
      if(q.operation==='start' && !recovery && !now.hold)
        need(input.ck.loadedSkills.owner.length<=Math.max(8,now.values.skillSplitAt),'checkpoint','GM3.skill-split');
      return assertDispatchable(view,q.intentId,{durable:true,request:q,cfg,inventory:inv,settings:now});
    };
    const lastLook=()=>{
      if(q.operation!=='start')return null;
      try { return decideWith(settingsNow(input)).stop; }
      catch(error) { return {reason:/^GM3\.[\w-]+$/.test(error.message)?error.message:'GM3.changed'}; }
    };
    const settings=trace.settings=settingsNow(input), decision=decideWith(settings);
    // run goes on: a start that is forbidden now is reserved and then cancelled by the last look, so the record always says what became of the intent
    if(verb==='check' && decision.stop)
      return {status:'BLOCK',...decision.stop,intentId:q.intentId,message:stopMsg(decision.stop,q.route)+checkedMsg};
    if(verb==='check')return reference?answer(tip,'eligible'):{status:'eligible',intentId:q.intentId};
    if(old?.status==='prepared')prepare(input,events,base,old,'run');
    if(old?.status==='prepared' && verb==='reconcile')return {status:'WAIT',reason:'GM3.prepared',message:'예약 전입니다. 원래 요청만 실행하세요.'};
    unchanged(pre);
    base.judge=decision.judge;
    if(child&&!old)prepare(input,events,base,null,'run');
    const {tier,cell,judge,before,at}=decision;
    const proposal={...base,tier,cell,judge,before,at,bindings:h.bindings,reads:[...inv.hashes],replacement:q.replacement??null,...(inv.format==='NEW'?{format:'NEW'}:{}),
      ...(settings.status==='ok' && settings.hash?{runtimeHash:settings.hash}:{})};   // information only: no rule reads it
    const reserved=recovery?old:persist(ledger,events,{...proposal,status:'reserved'});

    // IR2: Preserve prior NEW hold/seen evidence across NEW -> LEGACY format switches (before branching on inv.format)
    if(recovery && (old.hold || old.seen || old.format==='NEW')) {
      const prevHold=old.hold??null, prevSeen=old.seen??null;
      const recBase=cleanBase(reserved);
      const deliveryId=reserved.deliveryId;
      if(prevHold && PERSISTENT_HOLDS.has(prevHold)) {
        unchanged();
        return answer(persist(ledger,events,{...recBase,reads:[...inv.hashes],deliveryId,
          ...(old.format==='NEW'?{format:'NEW'}:{}),
          observation:inv.recovered??old.observation??null,status:'unverified-paused',hold:prevHold,
          ...(prevSeen?{seen:prevSeen}:{})}));
      }
      if(inv.format!=='NEW') {
        const dLeg=resume?inv.shows.get(q.parent):inv.recovered;
        if(!dLeg) return {status:'WAIT',message:pause};
        const sc=seenCheck(prevSeen,dLeg);
        if(!sc.ok) {
          unchanged();
          if(sc.hold) {
            return answer(persist(ledger,events,{...recBase,reads:[...inv.hashes],deliveryId,
              ...(old.format==='NEW'?{format:'NEW'}:{}),
              observation:dLeg,status:'unverified-paused',hold:sc.hold,...(prevSeen?{seen:prevSeen}:{})}));
          }
          return answer(persist(ledger,events,{...recBase,reads:[...inv.hashes],deliveryId,
            ...(old.format==='NEW'?{format:'NEW'}:{}),
            observation:{...dLeg,conflict:true},status:'mismatch-stop',...(prevSeen?{seen:prevSeen}:{})}));
        }
        return {status:'WAIT',reason:'WAIT.incomplete',detail:'format-mixed',message:pause};
      }
    }

    if(inv.format==='NEW') {
      const recBase={...cleanBase(reserved),format:'NEW'};
      let d=null, deliveryId=reserved.deliveryId, diagnostic=null, seen=null;

      if(recovery) {
        const prevHold=old.hold??null, prevSeen=old.seen??null;
        d=inv.recovered;
        if(!d) return {status:'WAIT',message:pause};
        // 5.9a Identifier pinning before preJudge/assess
        const sc=seenCheck(prevSeen,d);
        if(!sc.ok) {
          if(sc.hold) {
            unchanged();
            return answer(persist(ledger,events,{...recBase,reads:[...inv.hashes],deliveryId,
              observation:d,status:'unverified-paused',hold:sc.hold,...(prevSeen?{seen:prevSeen}:{})}));
          }
          if(sc.conflict) d={...d,conflict:true};
        }
        const e={...recBase,reads:[...inv.hashes],deliveryId,observation:d};
        const pre=preJudge(d,{conflict:d.conflict});
        let proof, diagCode=null;
        if(pre.action==='stop') {
          proof={status:pre.status};
          diagCode=pre.diagnostic??null;
        } else {
          proof=assess(e,d,tip,h);
          if(accepted(proof)&&proof.requestId && input.ck.startIntents.some(i=>i.intentId!==e.intentId && i.requestId===proof.requestId))
            proof.status='mismatch-stop';
        }
        // 5.9b Journal transition guard (R5-J1 scope: NEW start recovery when prior is unverified-paused)
        if(q.operation==='start' && old.status==='unverified-paused') {
          const jn=journalNext(old.status,proof.status,{prevHold,prevSeen});
          if(jn.action==='wait') return {status:'WAIT',reason:'WAIT.incomplete',detail:jn.detail,message:pause};
          if(jn.status!==proof.status) {
            unchanged();
            return answer(persist(ledger,events,{...e,status:jn.status,
              ...(jn.hold?{hold:jn.hold}:{}),...(jn.seen?{seen:jn.seen}:{}),
              ...(jn.diagnostic?{diagnostic:jn.diagnostic}:{})} ));
          }
        }
        unchanged();
        if(!accepted(proof)) {
          const nextSeen=mergeSeen(prevSeen,d?.handle?{taskId:d.taskId,dispatchId:d.dispatchId,shownHandle:d.handle}:null);
          return answer(persist(ledger,events,{...e,...proof,
            ...(nextSeen?{seen:nextSeen}:{}),...(diagCode?{diagnostic:diagCode}:{})}));
        }
        const result={...e,...proof};
        if(q.operation==='start' && result.status==='verified') {
          const intent=input.ck.startIntents.find(i=>i.intentId===q.intentId);
          const sr=startRecord(result,intent,{ck:input.ck,validateCk:ckErrors});
          if(sr.requestIdSource==='local-intent') result.requestIdSource='local-intent';
          const saved=persist(ledger,events,result);
          if(sr.error) return {status:'BLOCK',reason:sr.error,message:block};
          return answer(saved,saved.status,{checkpointStart:sr.checkpointStart});
        }
        if(child||resume) return answer(finish(input,result,events));
        return answer(persist(ledger,events,result));
      }

      // NEW fresh launch (start / followup)
      const args=effect(q,decision,cfg,inv);
      unchanged();
      if(!siblingsSame(input,inv)) return cancel(input,{...recBase,reads:[...inv.hashes],deliveryId},events);
      const late=lastLook();   // nothing may come between this look and the send
      if(late) return cancel(input,{...recBase,reads:[...inv.hashes],deliveryId},events,late);
      let parsed=null;
      trace.launchCalls=1;
      try {
        const raw=adapter(args,{input:q.operation==='reconnect'?undefined:spec,timeout:30000,maxBuffer:2097152});
        parsed=parseResult(raw,{expectedFormat:'NEW',expectedRun:q.runId,operation:q.operation,parent:q.parent});
        trace.response=parsed.response??null;
      } catch(error) {
        d=null;
        diagnostic=codeOf(error);
        trace.response=error.response??null;
      }
      if(!parsed) {
        const e={...recBase,reads:[...inv.hashes],deliveryId,observation:null};
        unchanged();
        return answer(persist(ledger,events,{...e,status:'unknown',...(diagnostic?{diagnostic}:{})}));
      }
      seen=Object.keys(parsed.seen).length?parsed.seen:null;
      d=parsed.obs;
      deliveryId=d.messageId??deliveryId;
      // 5.8-1 Pre-judge before post-show and assess (IR3: observed receipt cell contradiction fails closed immediately)
      const receiptContradictsCell=disagrees(d,reserved);
      const pre=preJudge(d,{conflict:d.conflict||receiptContradictsCell,hold:parsed.hold,diagnostic});
      if(pre.action==='stop') {
        const e={...recBase,reads:[...inv.hashes],deliveryId,observation:receiptContradictsCell?{...d,conflict:true}:d};
        unchanged();
        return answer(persist(ledger,events,{...e,status:pre.status,
          ...(pre.hold?{hold:pre.hold}:{}),...(seen?{seen}:{}),
          ...(pre.diagnostic?{diagnostic:pre.diagnostic}:{})}));
      }
      // 5.8-2 Always call post-show for NEW start and reopened followup
      let shownRes=null;
      try {
        shownRes=inv.show(d.dispatchId);
        trace.response=shownRes.response??null;
      } catch(error) {
        // 5.8-2-1 Keep receipt `seen` even when post-show throws
        d=null;
        diagnostic=codeOf(error);
        trace.response=error.response??null;
      }
      if(!shownRes) {
        const e={...recBase,reads:[...inv.hashes],deliveryId,observation:null};
        unchanged();
        return answer(persist(ledger,events,{...e,status:'unknown',...(seen?{seen}:{}),...(diagnostic?{diagnostic}:{})}));
      }
      // 5.8-2-2 Non-NEW show format
      if(shownRes.format!=='NEW') {
        const e={...recBase,reads:[...inv.hashes],deliveryId,observation:d};
        unchanged();
        return answer(persist(ledger,events,{...e,status:'unverified-paused',hold:'not-active',...(seen?{seen}:{})}));
      }
      // 5.8-2-3 Conflict check FIRST (before state hold check, including IR3 cardId/role/mode/cell contradictions)
      if(hasPostShowConflict(d,shownRes,{operation:q.operation,parent:q.parent,runId:q.runId,cardId:q.cardId,role:q.role,seen,handleHint:parsed.handleHint,receiptMode:parsed.mode}) || disagrees(shownRes.obs,reserved)) {
        const seenWithShow=mergeSeen(seen,shownRes.obs?.handle?{shownHandle:shownRes.obs.handle}:null);
        const e={...recBase,reads:[...inv.hashes],deliveryId,observation:{...d,conflict:true}};
        unchanged();
        return answer(persist(ledger,events,{...e,status:'mismatch-stop',...(seenWithShow?{seen:seenWithShow}:{})}));
      }
      // 5.8-2-4 Non-ACTIVE state -> not-active hold
      if(shownRes.state!=='ACTIVE') {
        const seenWithShow=mergeSeen(seen,shownRes.obs?.handle?{shownHandle:shownRes.obs.handle}:null);
        const e={...recBase,reads:[...inv.hashes],deliveryId,observation:d};
        unchanged();
        return answer(persist(ledger,events,{...e,status:'unverified-paused',hold:'not-active',...(seenWithShow?{seen:seenWithShow}:{})}));
      }
      // 5.8-2-5 ACTIVE -> mergeShown + assess
      d=mergeShown(d,shownRes.obs,{operation:q.operation,parent:q.parent,handleHint:parsed.handleHint,effectIds:parsed.effectIds,receiptMode:parsed.mode});
      const seenWithShow=mergeSeen(seen,shownRes.obs?.handle?{shownHandle:shownRes.obs.handle}:null);
      const e={...recBase,reads:[...inv.hashes],deliveryId,observation:d};
      const proof=assess(e,d,tip,h);
      if(accepted(proof)&&proof.requestId && input.ck.startIntents.some(i=>i.intentId!==e.intentId && i.requestId===proof.requestId))
        proof.status='mismatch-stop';
      unchanged();
      if(!accepted(proof)) {
        return answer(persist(ledger,events,{...e,...proof,...(seenWithShow?{seen:seenWithShow}:{})}));
      }
      const result={...e,...proof};
      if(q.operation==='start' && result.status==='verified') {
        const intent=input.ck.startIntents.find(i=>i.intentId===q.intentId);
        const sr=startRecord(result,intent,{ck:input.ck,validateCk:ckErrors});
        if(sr.requestIdSource==='local-intent') result.requestIdSource='local-intent';
        const saved=persist(ledger,events,result);
        if(sr.error) return {status:'BLOCK',reason:sr.error,message:block};
        return answer(saved,saved.status,{checkpointStart:sr.checkpointStart});
      }
      if(child||resume) return answer(finish(input,result,events));
      return answer(persist(ledger,events,result));
    }

    // LEGACY path (v3.7.3 exact behavior preserved for legacy test fixtures)
    let d,deliveryId=reserved.deliveryId,diagnostic=null;
    if(recovery){
      d=resume?inv.shows.get(q.parent):inv.recovered;
      if(!d)return {status:'WAIT',message:pause};
      if(resume)d=resumed(d,null);
    } else {
      const args=effect(q,decision,cfg,inv);
      unchanged();
      const late=lastLook();   // nothing may come between this look and the send
      if(late) return cancel(input,{...reserved,reads:[...inv.hashes]},events,late);
      trace.launchCalls=1;
      try {
        const parsed=parseResult(adapter(args,{input:q.operation==='reconnect'?undefined:spec,timeout:30000,maxBuffer:2097152}),
          {expectedFormat:'LEGACY',expectedRun:q.runId,operation:q.operation,parent:q.parent});
        d=parsed.obs;
        deliveryId=d.messageId;
        if(resume || (child && d.dispatchId && (!d.models.length || !d.efforts.length || !d.followUpOf))) {
          const id=resume?q.parent:d.dispatchId;
          const shown=inv.show(id);
          if(disagrees(d,reserved)||disagrees(shown,reserved)||['taskId','dispatchId','runId','followUpOf','conversationId','provider'].some(k=>
            d[k]!=null && shown[k]!=null && d[k]!==shown[k]) || d.handle&&shown.handle&&workerKey(d.handle)!==workerKey(shown.handle))
            shown.conflict=true;
          d=resume?resumed(shown,d):{...d,...shown,models:[...shown.models,...d.models],efforts:[...shown.efforts,...d.efforts]};
        }
      } catch(error) {d=null; diagnostic=codeOf(error); trace.response=error.response??null;}
    }
    const e={...reserved,reads:[...inv.hashes],deliveryId,observation:d,...(diagnostic?{diagnostic}:{})};
    if(d?.noLaunch===true && typeof d.requestId==='string' && d.requestId && d.outcome==='failed' && d.residual===false && d.runId===q.runId &&
       !d.taskId && !d.dispatchId && !d.messageId && q.operation==='start') {
      unchanged();
      const result=persist(ledger,events,{...e,status:'proven-not-launched'});
      const next=structuredClone(input.ck);
      next.startIntents.find(i=>i.intentId===q.intentId).outcome='proven-not-launched';
      const row=next.roles.find(r=>r.intentId===q.intentId);
      row.status='failed';row.start={requestId:d.requestId,outcome:'failed'};
      project(input,next);
      return answer(result);
    }
    const proof=assess(e,d,tip,h);
    if(accepted(proof)&&proof.requestId && input.ck.startIntents.some(i=>i.intentId!==e.intentId && i.requestId===proof.requestId))
      proof.status='mismatch-stop';
    unchanged();
    if(!accepted(proof))return answer(persist(ledger,events,{...e,...proof}));
    const result={...e,...proof};
    if(child||resume)return answer(finish(input,result,events));
    return answer(persist(ledger,events,result));
  }catch(error){
    trace.response=error.response??null;
    const reason=/^(GM3|WAIT)\.[\w-]+$/.test(error.message)?error.message:'WAIT.unknown';
    if(reason==='GM3.runtime'||reason==='GM3.live-disabled')
      return {status:'BLOCK',reason,message:reason==='GM3.runtime'?help.runtime:disabled};
    const detail=diag(error.detail);
    const body={status:reason.startsWith('WAIT.')?'WAIT':'BLOCK',reason,
      message:(reference?.message??'')+(detail==='GM3.skill-split'?skillsMsg:reason==='GM3.no-reservation'?noReservationMsg:reason==='GM3.transport'?noAnswerMsg:reason.startsWith('WAIT.')?pause:block)};
    if(detail) body.detail=detail;
    return body;
  }finally{
    if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(lock);}
  }
}
