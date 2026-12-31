// GM3 companion materialization. No proof flag in JSON can create a joined view.
import { canonical, sha256, eq } from './canonical-json.mjs';
import { normRole, workerKey, validInstant, cellFor, instantKey, cmpInstant, successorAllowed, onQuota, effectiveOverlap, nextReviewer } from './runtime.mjs';
import { gateSeq, USER_GATES } from './gates.mjs';
import { parallelCardDecision } from './gm3-page.mjs';

const joined=new WeakMap();
export const historyOf=ck=>joined.get(ck);
const hex=s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
const text=s=>typeof s==='string' && !!s.trim();
const role=r=>normRole(r).role;
const after=(a,b)=>validInstant(a)&&validInstant(b)&&cmpInstant(instantKey(a),instantKey(b))>0;
export function need(v,r){if(!v) throw Error('GM3.'+r);}
const mapBy=(rows,key)=>{
  const map=new Map();
  for(const row of rows) {
    need(!map.has(row[key]),'duplicate-'+key);
    map.set(row[key],row);
  }
  return map;
};
const pair=(a,b)=>['provider','model','effort'].every(k=>text(a?.[k]) && a[k]===b?.[k]);
export const accepted=e=>['verified','continued-reference'].includes(e?.status);
export const label='재확인 안 됨';
export function binding(r,v) {
  return !!r && r.status!=='unverified' && (r.start?.verified===true || r.start?.verified===false &&
    r.decision==='continued-reference') && r.gate===v.gate && r.revision===v.revision &&
    hex(v.verdictSha256) && after(v.at,r.eventAt);
}

// Project only typed fields on this exact worker. Never search spec or history text.
export function observation(result) {
  const d=result.dispatch??result, w=result.worker;
  const effective=w?.startOptions?.launch?.effective;
  const model=w?.projection?.provider?.model??result.projection?.provider?.model;
  const p={};
  for(const key of ['taskId','dispatchId','runId','handle','provider','role','cardId','requestId',
    'followUpOf','followup','conversationId','reset','status','liveness','activity','updatedAt',
    'scheduled','resetConfirmed','messageId','outcome','reconnectOf','switchConfirmed','terminal',
    'interruptedAt','switchedAt','lossConfirmed','unresumable','stopSettled','residual','idle','quota',
    'receiptModel','receiptEffort','noLaunch','activitySequence','intentId']) {
    if(d[key]!==undefined)p[key]=d[key];
  }
  p.provider??=w?.provider?.id??(typeof w?.provider==='string'?w.provider:w?.agent);
  p.handle??=w?.handle;
  p.requestId??=result.requestId;
  p.messageId??=result.messageId;
  p.outcome??=result.outcome;
  p.models=[d.receiptModel,result.receiptModel,effective?.model,model,result.projection?.provider?.model].filter(x=>x!=null);
  p.efforts=[d.receiptEffort,result.receiptEffort,effective?.effort].filter(x=>x!=null);
  p.modelSource=d.receiptModel!=null || result.receiptModel!=null?'receipt':effective?.model!=null?'effective':'projection.provider.model';
  p.projectionModel=model??null;
  p.conflict=['runId','taskId','dispatchId','followUpOf','conversationId','cardId','role'].some(k=>
    [result[k],w?.[k]].some(x=>x!=null && p[k]!=null && x!==p[k])) ||
    [result.provider,w?.provider?.id,typeof w?.provider==='string'?w.provider:null].some(x=>x!=null && x!==p.provider) ||
    !!(w?.handle && p.handle && workerKey(w.handle)!==workerKey(p.handle));
  return p;
}
export function disagrees(d,e) {
  return d.conflict || d.reset || d.provider!=null && d.provider!==e.cell.provider ||
    d.role!=null && role(d.role)!==role(e.role) || d.cardId!=null && d.cardId!==e.cardId ||
    d.models.some(x=>x!==e.cell.model) || d.efforts.some(x=>x!==e.cell.effort) ||
    d.conversationId!=null && e.conversationId!=null && d.conversationId!==e.conversationId ||
    d.followup!=null && d.followup!==d.followUpOf;
}
export function assess(e,d,tip,used) {
  const bad={status:'mismatch-stop'}, wait={status:'unverified-paused'};
  if(!d || !/^task_[\w-]+$/.test(d.taskId) || !/^ctx_[\w-]+$/.test(d.dispatchId))return {status:'unknown'};
  if(used.requests?.has(d.requestId) || d.runId!==e.runId || disagrees(d,e) || d.intentId!=null && d.intentId!==e.intentId)return bad;
  if(!d.handle || !/^[\w:-]{1,160}$/.test(d.handle.id) || !text(d.handle.id) || !text(d.provider))return wait;
  const key=workerKey(d.handle), op=e.operation, fresh=op==='start', same=op==='resume', reconnect=op==='reconnect';
  if(!fresh && !tip)return bad;
  const root=fresh?d.dispatchId:tip.rootDispatchId;
  if(d.requestId!=null && (!/^[\w:-]{1,160}$/.test(d.requestId) || !text(d.requestId)||[d.taskId,d.dispatchId,d.messageId].includes(d.requestId)))return bad;
  if(used.handles.has(key) && used.handles.get(key)!==root ||
     d.conversationId && used.conversations.has(d.conversationId) && used.conversations.get(d.conversationId)!==root)return bad;
  const unchanged=(same||reconnect)&&d.dispatchId===e.parent;
  if(!unchanged && used.dispatches.has(d.dispatchId) || !(same||reconnect) && used.tasks.has(d.taskId))return bad;
  if(fresh) {
    if(d.followUpOf || d.followup || d.reconnectOf)return bad;
    if(d.outcome!=='ready')return {status:'unknown'};
  } else {
    if(!tip || e.parent!==tip.dispatchId || !pair(tip.cell,e.cell) || tip.role!==e.role ||
       tip.conversationId && d.conversationId && tip.conversationId!==d.conversationId)return bad;
    if(op==='followup') {
      if(!d.followUpOf)return wait;
      if(d.followUpOf!==tip.dispatchId || d.reconnectOf)return bad;
    } else {
      if(d.taskId!==tip.taskId)return bad;
      if(same && (!unchanged || key!==workerKey(tip.handle)))return bad;
      if(reconnect && (d.reconnectOf!==e.parent || d.handle.kind!=='terminal' ||
        d.handle.id!==e.before.terminal || !tip.conversationId || d.conversationId!==tip.conversationId))return bad;
      if(same && !text(e.deliveryId))return wait;
      if(!['working','completed'].includes(d.activity) || d.activity===e.before.activity ||
         !after(d.updatedAt,e.at) || !after(d.updatedAt,e.before.updatedAt))return wait;
    }
  }
  if(!d.models.length || fresh && (!d.efforts.length || d.modelSource==='projection.provider.model'))return wait;
  const actual=d.efforts[0]??null;
  const reference=actual===null;
  return {taskId:d.taskId,dispatchId:d.dispatchId,handle:d.handle,provider:d.provider,model:d.models[0],
    requestId:d.requestId??null,rootDispatchId:root,conversationId:d.conversationId??(fresh?null:tip.conversationId),
    status:reference?'continued-reference':'verified',verified:!reference,continuationAllowed:!fresh,
    effort:actual,effectiveEffort:actual,originalEffort:fresh?actual:tip.originalEffort,
    effortStatus:reference?label:'verified',modelSource:d.modelSource,evidence:sha256(canonical(d))};
}

export function materialize(ck,events,q,cfg) {
  const intents=mapBy(ck.startIntents,'intentId'), roots=mapBy(ck.roles,'intentId');
  const roles=structuredClone(ck.roles), rows=mapBy(roles,'intentId'), tips=new Map(), nodes=new Map();
  const handles=new Map(),conversations=new Map(),dispatches=new Set(),tasks=new Set(), paused=new Set();
  const view={...ck,roles}, h={intents,rows,tips,nodes,handles,conversations,dispatches,tasks,paused};
  const seen=new Set(), accounted=new Set(), requests=new Set();
  h.requests=new Set();
  const scope=ck.track, tier=scope==='art' && (ck.art.promotedToL || ck.art.reference.status==='none')?'L':ck.tier.value;
  h.tier=tier;
  for(const i of intents.values()) {
    need(text(i.requestId)&&!requests.has(i.requestId)&&role(i.role)!=='unknown'&&validInstant(i.at),'intent');
    requests.add(i.requestId);
  }
  for(const row of roles) {
    const i=intents.get(row.intentId);
    need(i && role(i.role)===role(row.role) && text(row.effort) && (!row.start || text(row.start.receiptEffort) || i.outcome==='proven-not-launched' && row.start.outcome==='failed' && !row.start.dispatchId),'role');
  }
  // A settled but unverifiable observer cannot grant a verdict. Retain its
  // task for inventory checks when independent work on another role proceeds.
  const unresolved=new Map();
  for(const event of events)if(!event.audit && event.status!=='released')unresolved.set(event.key,event);
  const confirmations=new Map(events.filter(e=>e.confirmation && e.status==='verified').map(e=>[e.key,e]));
  for(const original of events) {
    if(original.confirmation)continue;
    const e=original.status==='continued-reference' && confirmations.has(original.key)?confirmations.get(original.key):original;
    if(original!==e)need(e.dispatchId===original.dispatchId && e.taskId===original.taskId && e.intentId===original.intentId &&
      workerKey(e.handle)===workerKey(original.handle) && e.model===original.model && e.status==='verified','confirmation');
    const id=e.intentId,R=role(e.role), i=intents.get(id),tip=tips.get(R);
    if(!e.audit && e.key!==(q.eventId??q.intentId) && unresolved.get(e.key)===original &&
        ['mismatch-stop','unverified-paused'].includes(e.status) && e.operation==='followup' && R!=='owner') {
      const d=e.observation;
      need(i && tip && e.parent===tip.dispatchId && d?.followUpOf===e.parent &&
        d.runId===q.runId && d.provider===e.cell.provider && d.taskId && d.dispatchId && d.handle &&
        !rows.has(id) && !tasks.has(d.taskId) && !dispatches.has(d.dispatchId),'unresolved');
      const key=workerKey(d.handle);
      need(!handles.has(key)||handles.get(key)===tip.rootDispatchId,'unresolved-handle');
      const quarantine={intentId:id,role:e.role,route:e.route,status:'unverified',child:true,
        start:{taskId:d.taskId,dispatchId:d.dispatchId,handle:d.handle,verified:false}};
      roles.push(quarantine);rows.set(id,quarantine);paused.add(R);accounted.add(id);
      handles.set(key,tip.rootDispatchId);tasks.add(d.taskId);dispatches.add(d.dispatchId);
      continue;
    }
    if(e.status==='mismatch-stop') {paused.add(R);continue;}
    if(e.status==='released') {
      const r=rows.get(id);
      need(r && tip?.dispatchId===e.dispatchId && r.start.dispatchId===e.dispatchId && hex(e.proof),'release');
      r.status='released'; r.release={outcome:'released',at:e.at};continue;
    }
    if(e.status==='proven-not-launched') {
      need(i?.outcome==='proven-not-launched' && e.observation?.noLaunch===true && e.observation.residual===false &&
        e.observation.outcome==='failed' && !e.observation.dispatchId && !e.observation.taskId,'no-launch');
      accounted.add(id);continue;
    }
    if(!accepted(e))continue;
    need(i && role(i.role)===R && !paused.has(R) && hex(e.evidence) && e.runId===q.runId && e.cardId===ck.cardId,'identity');
    need(['followup','start','resume','reconnect'].includes(e.operation) && ['primary','backup'].includes(e.route) &&
      validInstant(e.at) && hex(e.specSha256) && (e.imported||hex(e.revision)),'operation');
    const root=e.operation==='start', resume=e.operation==='resume';
    if(!resume) {
      need((!e.requestId || i.requestId===e.requestId || root && rows.get(id)?.start?.requestId===e.requestId) && !seen.has(id) && i.specSha256===e.specSha256 && i.outcome==='ready' && roots.has(id)===root,'join');
      seen.add(id);
    } else need(tip?.intentId===id && tip.revision===e.revision,'resume');
    need(pair(e.cell,cellFor(cfg,scope,R,e.tier??tier,e.route)),'cell');
    if(root) {
      const r=rows.get(id),s=r.start;
      need((!tip || e.parent===tip.dispatchId && e.replacement) && s?.verified===true && s.outcome==='ready' &&
        ['receipt','worker-show'].includes(s.modelEvidence) && r.freshSession && pair(r,e.cell) &&
        s.taskId===e.taskId && s.dispatchId===e.dispatchId && workerKey(s.handle)===workerKey(e.handle) &&
        s.receiptModel===e.model && s.receiptEffort===e.effort && (!e.requestId || s.requestId===e.requestId) &&
        eq(r.judge??null,e.judge) && (r.route??'primary')===e.route,'root');
    } else need(tip && tip.dispatchId===e.parent && tip.route===e.route && after(e.at,tip.at),'parent');
    const proof=assess(e,e.observation,tip,h);
    need(accepted(proof)&&Object.keys(proof).every(k=>eq(proof[k],e[k])),'proof');
    if(!root && !resume) {
      need(e.role==='owner'||e.judge && e.judge.revision===e.revision && e.judge.criteria?.length && Array.isArray(e.judge.openDefects),'judge-link');
      const source=rows.get(tip.intentId);
      const start={taskId:e.taskId,dispatchId:e.dispatchId,handle:e.handle,verified:e.verified,receiptModel:e.model};
      if(e.verified) start.receiptEffort=e.effort;
      rows.set(id,{role:e.role,route:e.route,intentId:id,child:true,provider:e.provider,developer:source.developer,
        effort:e.cell.effort,model:e.model,gate:e.gate,revision:e.revision,start,status:'running',freshSession:false,
        judge:e.judge,decision:e.status,taskTitle:e.operation==='reconnect'?source.taskTitle??'gmmp '+q.cardId+' '+source.intentId:undefined});
      roles.push(rows.get(id));
    }
    Object.assign(rows.get(id),{gate:e.gate,revision:e.revision,eventAt:e.at,eventSequence:original.sequence});
    if(tip && !resume)rows.get(tip.intentId).historical=true;
    if(e.imported)rows.get(id).imported=true;
    if(e.requestId)h.requests.add(e.requestId);
    handles.set(workerKey(e.handle),e.rootDispatchId);
    if(e.conversationId)conversations.set(e.conversationId,e.rootDispatchId);
    dispatches.add(e.dispatchId);tasks.add(e.taskId);tips.set(R,e);nodes.set(e.dispatchId,e);
    accounted.add(id);
  }
  for(const i of intents.values())if(!accounted.has(i.intentId)) {
    need(i.intentId===q.intentId && ['pending','outcome_unknown'].includes(i.outcome) &&
      (q.operation==='start')===roots.has(i.intentId),'orphan');
  }
  for(const r of roles) if(paused.has(role(r.role)))r.status='unverified';
  // A later operation cannot substitute a verdict from another gate or event.
  h.bindings=ck.verdicts.map(v=>{
    const r=rows.get(v.intentId);
    need(binding(r,v) && role(r.role)===role(v.role),'verdict-binding');
    return {sequence:r.eventSequence,dispatchId:r.start.dispatchId,digest:sha256(canonical(v))};
  });
  for(const e of events)if(e.status==='reserved')
    need(Array.isArray(e.bindings) && eq(h.bindings.slice(0,e.bindings.length),e.bindings),'verdict-history');
  joined.set(view,h);
  return view;
}

/** v3.8.0: why the runtime settings let this start not go out, or null. {reason, next, provider, backup, why}. next is 'backup' when the role never started
 *  and its 1:1 backup may take it, else 'wait': a started role keeps its provider and there is no third one. why: onQuota about the backup, or what is
 *  wrong with the settings file. pre is the checkpoint without this intent. */
function settingsStop(pre,q,cfg,settings,{role:R,tier,cell,newCard,others}) {
  const off=settings.providersOff;
  if(settings.hold)return {reason:'GM3.settings-hold',next:'wait',settings:settings.status,why:settings.reason};
  if(Object.keys(cfg.providers).every(p=>off.includes(p)))return {reason:'GM3.all-providers-off',next:'wait'};
  // v3.8.1: only the very first start of a card waits for a free place. This comes before the provider, or a full house would advise a backup
  if(newCard) {
    const {activeLevel:level,activeMaxConcurrent:cap}=settings.values.parallel;
    if(level===null && others.length)return {reason:'GM3.parallel-level',next:'wait',activeCards:others.length};
    if(level!==null && !parallelCardDecision({activeCards:others.length,maxConcurrent:cap}).cardCapAllowed)
      return {reason:'GM3.parallel-cap',next:'wait',activeCards:others.length,maxConcurrent:cap,level};
  }
  if(!off.includes(cell.provider))return null;
  const r=onQuota(pre,R,cfg,{track:pre.track,tier,quotaState:q.quotaState,providersOff:off});
  const free=q.route==='primary' && r.action==='backup-may-start';
  return {reason:'GM3.provider-off',next:free?'backup':'wait',provider:cell.provider,...(free?{backup:r.provider}:{why:r.reason})};
}

/** settings (v3.8.0, resolveRuntime of mode-runtime.mjs) judge a start that is still to be sent, and nothing else. A start that was sent before (recovering)
 *  and every continuation of a session are judged as in v3.7.8, so running work is never stopped and no result is lost. A start they forbid comes back
 *  with stop; whoever sends has to look at it. */
export function decide(ck,q,cfg,inv,settings=null) {
  const h=historyOf(ck);
  need(h && inv.complete && inv.cardId===ck.cardId && inv.runId===q.runId && inv.intentId===q.intentId,'context');
  const R=role(q.role),tip=h.tips.get(R), i=h.intents.get(q.intentId), row=h.rows.get(q.intentId);
  const fresh=q.operation==='start', resume=q.operation==='resume', reconnect=q.operation==='reconnect';
  const at=resume?q.at:i?.at, live=fresh && !inv.recovering?settings:null;
  need(['owner','stageReviewer','finalQa'].includes(R) && ['primary','backup'].includes(q.route) &&
    normRole(q.role,q.route).route===q.route && i && role(i.role)===R && validInstant(at) &&
    validInstant(ck.resumer.postedAt) && text(ck.resumer.userInstruction) && !after(ck.resumer.postedAt,at) &&
    ck.resumer.coordinatorSession===q.coordinator && ck.started && !ck.outstandingOps.length && !ck.dependencies.length,'state');
  need(!h.paused.has(R) && !(R!=='owner' && h.paused.has('owner')) && !(R==='finalQa' && h.paused.has('stageReviewer')),'paused');
  const cell=cellFor(cfg,ck.track,R,h.tier,q.route);
  need(cell && text(cell.model)&&text(cell.effort)&&text(cell.provider),'cell');
  const seq=gateSeq(ck,cfg),g=seq.indexOf(q.gate);
  need(g>=0 && ck.nextGate===q.gate && !USER_GATES.includes(q.gate) && (R==='finalQa')===(q.gate==='final_qa'),'gate');
  const prior=new Map();
  for(const v of ck.verdicts){
    const judge=h.rows.get(v.intentId);
    need(seq.includes(v.gate) && binding(judge,v) && role(judge.role)==='stageReviewer' &&
      role(v.role)==='stageReviewer' && validInstant(v.at) && after(v.at,h.intents.get(v.intentId).at) &&
      (!prior.has(v.gate)|| after(v.at,prior.get(v.gate).at) && prior.get(v.gate).verdict.startsWith('FIX')),'verdict');
    prior.set(v.gate,v);
  }
  let last;
  for(const gate of seq.slice(0,g)) {
    const v=prior.get(gate);
    need(v?.verdict==='PASS' && (!last||after(v.at,last.at)),'prior-gates');last=v;
  }
  for(const [gate,v] of prior)need(seq.indexOf(gate)<g || gate===q.gate && v.verdict.startsWith('FIX'),'stale');
  const judge=fresh?row?.judge:q.judge??tip?.judge;
  if(R!=='owner')need(h.tips.has('owner') && judge?.revision===q.inputRevision && Array.isArray(judge.criteria) &&
    judge.criteria.length && judge.criteria.every(text) && Array.isArray(judge.openDefects) && judge.openDefects.every(text),'judge');
  if(R==='finalQa')need(last && last.revision===q.inputRevision && last.verdictSha256===q.stageVerdictSha256 && after(at,last.at),'qa');
  const d=inv.shows.get(q.parent);
  if(!fresh && !resume && !reconnect && R==='stageReviewer')
    need(nextReviewer({tip:h.rows.get(tip?.intentId),view:ck})==='follow-dispatch','reviewer');
  if(!fresh && !resume && !reconnect)need(tip && (tip.gate!==q.gate || tip.revision===q.inputRevision || R==='owner'||prior.get(q.gate)?.verdict.startsWith('FIX')),'phase');
  if(resume||reconnect) {
    need(ck.state==='waiting-quota' && tip && tip.revision===q.inputRevision && tip.gate===q.gate && eq(judge,tip.judge) &&
      (R!=='owner'||ck.writer.lease==='none'||ck.writer.lease==='held'&&ck.writer.intentId===tip.intentId),'quota');
    if(!inv.recovering) {
      need(d && d.scheduled===false && d.resetConfirmed===true && validInstant(d.updatedAt),'reset');
      if(resume)need(d.activity==='paused' && d.idle===true && d.status!=='released' && tip.intentId===q.intentId,'busy');
      else need(d.switchConfirmed===true && validInstant(d.switchedAt) && d.switchedAt===d.interruptedAt &&
        d.liveness==='exited' && d.status==='released' && d.idle===true && text(d.terminal) &&
        /^[\w:][\w:-]+$/.test(d.terminal) && text(d.conversationId) && tip.conversationId===d.conversationId &&
        ['ready','failed','blocked'].includes(inv.taskStatus),'switch');
    }
  } else {
    need(['dispatching','review','final-qa','planned'].includes(ck.state) && !ck.handoff && !ck.fence &&
      ck.writer.role==='none' && ck.writer.lease==='none' && ck.writer.intentId===null,'writer');
  }
  if(!resume)need(i.specSha256===q.specSha256 && (i.outcome==='pending'||inv.recovering&&i.outcome==='outcome_unknown'),'intent');
  for(const [r,e] of h.tips) {
    const current=h.rows.get(e.intentId);
    if((resume||reconnect)&&r===R)continue;
    need(current.status==='released' && ['released','already_released'].includes(current.release?.outcome) &&
      !current.stop && !current.quota || h.paused.has(r) && r!==R && r!=='owner','unsettled');
  }
  const pre=fresh?{...ck,roles:ck.roles.filter(x=>x!==row),startIntents:ck.startIntents.filter(x=>x!==i)}:null;
  const stop=live?settingsStop(pre,q,cfg,live,{role:R,tier:h.tier,cell,newCard:h.tips.size===0,others:inv.activeOtherCards??[]}):null;
  if(fresh) {
    need(row && row.status==='intent' && row.freshSession && !row.start && !row.stop && !row.release && !row.quota &&
      pair(row,cell) && (row.route??'primary')===q.route,'pending-role');
    if(!tip) {
      need(q.parent===null && (R!=='owner'||g===0 && !h.tips.size),'first');
      if(q.route==='backup' && (!stop || stop.reason==='GM3.provider-off')){   // with no start allowed at all, that is the answer
        const result=onQuota(pre,R,cfg,{track:ck.track,tier:h.tier,quotaState:q.quotaState});
        const first=cellFor(cfg,ck.track,R,h.tier,'primary').provider;
        // the first provider is out of quota or switched off. For a start that was sent this was true then, and the switch may have moved since
        need((q.quotaState?.[first]==='exhausted' || inv.recovering || live?.providersOff.includes(first)) &&
          q.quotaState?.[cell.provider]==='available' && result.action==='backup-may-start' && pair(result.cell,cell) &&
          (R==='owner'||!effectiveOverlap(pre,row.developer).length||q.overlapAcknowledged===true),'backup');
      }
    } else {
      need(tip.dispatchId===q.parent && tip.cell.provider===cell.provider && tip.route===q.route &&
        hex(q.replacement?.proof) && d?.residual===false,'replacement');
      const reason=q.replacement.reason;
      need(reason==='loss'&&d.lossConfirmed===true || reason==='stop'&&d.stopSettled===true ||
        reason==='unresumable'&&d.unresumable===true || reason==='cell-change'&&q.replacement.approved===true &&
        ['S','M','L'].indexOf(h.tier)>['S','M','L'].indexOf(tip.tier)&&!pair(cell,tip.cell) ||
        R==='finalQa' && reason==='new-qa' && tip.revision!==q.inputRevision && after(last.at,h.intents.get(tip.intentId).at),'reason');
      if(R==='owner'){
        const hand=q.replacement.handoff;
        need(hand?.writer.intentId===tip.intentId && sha256(canonical(hand))===q.replacement.proof && eq(hand.handoff.frozenRevision,ck.baseRevision) &&
          successorAllowed({...ck,...hand,roles:ck.roles,startIntents:ck.startIntents,state:'handoff'},{gapSeconds:live?.values.fence.gapSeconds}),'fence');
      } else need(eq(q.replacement.judge,judge),'judge-transfer');
    }
  } else {
    need(tip && tip.dispatchId===q.parent && tip.role===q.role && tip.route===q.route && pair(cell,tip.cell) &&
      (resume || !row && after(at,h.intents.get(tip.intentId).at)) && (R!=='finalQa'||resume||reconnect),'parent');
  }
  return {cell,role:R,tip,judge:judge??null,tier:h.tier,before:d??null,at,stop};
}
