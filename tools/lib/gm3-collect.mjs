import { observation, historyOf } from './gm3-history.mjs';
// Local read-only evidence. Unknown engine envelopes never mean "no work".
import { canonical, sha256 } from './canonical-json.mjs';
import { taskTitle } from './runtime.mjs';
import {
  FILTERS, envelopeOk, bindRun, classifyList, classifyShow,
  briefTaskRows, taskRows, workerPage, showInput, readBinding, fail,
} from './gm3-orca.mjs';

export function json(bytes) {
  const str=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const value=JSON.parse(str), stack=[];
  // JSON.parse has validated grammar. Reject duplicate keys including escaped aliases.
  for(const [token] of str.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)){
    if(token==='{') stack.push(new Set());
    else if(token==='}') stack.pop();
    else if(token.endsWith(':')){
      const key=JSON.parse(token.slice(0,-1));
      need(!stack.at(-1).has(key),'duplicate-key');
      stack.at(-1).add(key);
    }
  }
  return value;
}
const limit=2*1024*1024;
const id=x=>typeof x==='string' && /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}$/.test(x);
function need(ok,why,detail) { if(!ok) throw fail('WAIT.'+why,detail); }

export function collect(ck,q,read,{recovery=false,clock=Date.now}={}) {
  const resume=q.operation==='resume', reconnect=q.operation==='reconnect';
  const h=historyOf(ck);
  const start=clock(), hashes=[], readLog=[], run=q.runId;
  need(id(run) && run.startsWith('run_'),'run');
  let bytes=0;
  function get(args,meta=null) {
    const timeout=Math.min(3000,12000-(clock()-start));
    need(timeout>0,'timeout');
    const at=clock(), raw=read(['orchestration',...args],{timeout,maxBuffer:limit});
    need(typeof raw==='string' && clock()-at<=timeout && clock()-start<=12000,'read');
    const n=Buffer.byteLength(raw);
    need(n<=limit && (bytes+=n)<=4*limit,'size');
    const envelope=json(Buffer.from(raw));
    need(envelopeOk(envelope),'incomplete');
    const hash=sha256(raw);
    const index=hashes.length;
    hashes.push(hash);
    if(meta) {
      const kind=meta.kind, state=meta.state??null, page=meta.page??null;
      readLog.push({index,kind,state,page,sha256:hash,binding:readBinding({index,kind,state,page,run,sha256:hash})});
    }
    return envelope.result;
  }
  const scope=['--environment','local','--run',run];
  const beforeRaw=get(['task-list',...scope,'--json'],{kind:'task-list-brief-before'});
  const beforeBrief=briefTaskRows(beforeRaw,run,{includeAssignee:true});

  let format=null;
  const resources=new Map(), workerRows=[], listings={};
  for(const state of FILTERS) {
    const cursors=new Set();
    let cursor=null, count=0, total, pages=0;
    for(let i=0;i<4;i++) {
      const r=get(['worker-list',...scope,'--terminal-state',state,'--limit','100','--json','--full',
        ...(cursor?['--cursor',cursor]:[])],{kind:'worker-list',state,page:i+1});
      const pf=classifyList(r,run);
      if(format===null) format=pf;
      else if(pf!==format) throw fail('WAIT.incomplete','format-mixed');
      pages++;
      if(format==='NEW') {
        const st=workerPage(r,{run,state,pageIndex:i,prevTotal:total,prevCount:count,cursors,beforeTasks:beforeBrief,seenDispatches:resources});
        total=st.total; count=st.count;
        for(const row of r.workers) {
          resources.set(row.dispatchId,row);
          workerRows.push({state,row});
        }
        if(st.done) break;
        cursors.add(st.cursor);
        cursor=st.cursor;
      } else {
        if(r.totalCount!==undefined) {
          need(Number.isInteger(r.totalCount) && (total===undefined || total===r.totalCount),'counts');
          total=r.totalCount;
        }
        need(Array.isArray(r.workers) && r.workers.length<=100,'workers');
        for(const row of r.workers) {
          const {taskId,dispatchId}=row;
          need(row.runId===run && row.terminalState===state && beforeBrief.has(taskId) &&
            id(dispatchId) && !resources.has(dispatchId),'worker-row');
          resources.set(dispatchId,row);
          workerRows.push({state,row});
          count++;
        }
        cursor=r.nextCursor;
        if(cursor==null) {
          need(!r.hasMore && (total===undefined || total===count),'truncated');
          break;
        }
        need(i<3 && typeof cursor==='string' && cursor.length && cursor.length<=1024 &&
          !/^-|[\x00-\x1f]/.test(cursor) && !cursors.has(cursor) && r.hasMore!==false,'cursor');
        cursors.add(cursor);
      }
    }
    if(format==='NEW') listings[state]={total:total??0,pages,rows:count};
  }

  let tasksMap=beforeBrief, fullCount=null;
  if(format==='NEW') {
    const fullRaw=get(['task-list',...scope,'--json','--full'],{kind:'task-list-full'});
    tasksMap=taskRows(beforeRaw,fullRaw,run);
    fullCount=tasksMap.size;
  }

  const busy=new Set(), shows=new Map(), showMetas=new Map(), relevant=new Set();
  const known=new Map(), wanted=new Set(), titles=new Set();
  const byTask=new Map();
  for(const row of ck.roles)if(row.start && !(row.status==='failed' && !row.start.dispatchId)){
    const old=byTask.get(row.start.taskId);
    if(old && !row.historical && !old.historical)need(false,'task-conflict');
    if(!old || old.historical)byTask.set(row.start.taskId,row);
  }
  const activeTask=h?.nodes.get(q.parent)?.taskId;
  for(const r of byTask.values()) {
    if(!r.start) continue;
    const {taskId,dispatchId}=r.start;
    need(id(taskId) && id(dispatchId) && !known.has(taskId),'history');
    known.set(taskId,dispatchId);
    relevant.add(taskId);
    const t=tasksMap.get(taskId);
    need(t && (t.title===(r.taskTitle??taskTitle(q.cardId,r.intentId)) || (q.operation==='import'||r.imported) && t.dispatchId===dispatchId) && (!t.dispatchId || t.dispatchId===dispatchId),'task-link');
    if(format==='NEW' && t.status==='dispatched') need(t.assignee===r.start.handle?.id,'task-link','task-link');
    if(!r.historical || q.inspect===dispatchId || q.operation==='import') wanted.add(dispatchId);
  }

  const marker=taskTitle(q.cardId,q.intentId);
  const nonTerminal=format==='NEW'
    ? ['ready','blocked','running','pending','in_progress','dispatched']
    : ['ready','blocked','running','pending','in_progress'];
  let match=null, cardTasks=0, markerTasks=0;
  for(const t of tasksMap.values()) {
    if(t.title.startsWith('gmmp '+q.cardId+' ')) cardTasks++;
    if(t.title===marker) markerTasks++;
    if(t.title===marker && recovery && !resume) {
      if(format==='NEW') {
        need(q.operation==='start' && ['dispatched','completed'].includes(t.status),'recovery-state','recovery-state');
      } else {
        need(['completed','succeeded'].includes(t.status),'recovery-state');
      }
      need(!match && !known.has(t.id),'duplicate-marker','duplicate-marker');
      match=t;
      relevant.add(t.id);
      continue;
    }
    if(t.title.startsWith('gmmp '+q.cardId+' ')) {
      need(known.has(t.id) && !titles.has(t.title) && (q.operation==='import'|| resume || t.title!==marker),'duplicate-task');
      titles.add(t.title);
    } else if(!known.has(t.id)) {
      // Unassociated tasks must be positively disambiguated.
      need(/^gmmp [A-Za-z0-9_.-]+ in-[a-f0-9]{12}$/.test(t.title),'unassigned-task');
    }
    if((resume||reconnect)&& t.id===activeTask)continue;
    if(!['completed','failed','cancelled','succeeded'].includes(t.status)) {
      need(nonTerminal.includes(t.status) && !relevant.has(t.id),'busy');
      busy.add(t.id);
    }
  }

  const rowsByTask=new Map();
  for(const {state,row} of workerRows) {
    const {taskId,dispatchId}=row;
    if(!rowsByTask.has(taskId)) rowsByTask.set(taskId,[]);
    rowsByTask.get(taskId).push({state,row});
    if(format==='NEW' && recovery && match && match.status==='completed' && taskId===match.id) {
      throw fail('WAIT.incomplete','recovery-ambiguous');
    }
    const allowResume=resume && state==='active' && taskId===activeTask && dispatchId===q.parent;
    const allowMatchActive=format==='NEW' && recovery && match && match.status==='dispatched' &&
      state==='active' && taskId===match.id && dispatchId===match.dispatchId;
    need(allowResume || allowMatchActive || (!relevant.has(taskId) && row.cardId!==q.cardId &&
      (!row.cardId || tasksMap.get(taskId).title.startsWith('gmmp '+row.cardId+' '))),'unsettled');
    need(!tasksMap.get(taskId).dispatchId || tasksMap.get(taskId).dispatchId===dispatchId,'resource-link',format==='NEW'?'task-link':undefined);
    busy.delete(taskId);
  }
  need(!busy.size,'missing-worker');

  if(format==='NEW') {
    for(const t of tasksMap.values()) {
      if(t.status!=='dispatched') continue;
      const rows=rowsByTask.get(t.id)??[];
      need(rows.length===1,'incomplete','task-link');
      const {state,row}=rows[0];
      need(state==='active' && row.dispatchId===t.dispatchId && row.agentTerminalHandle===t.assignee &&
        row.resource?.terminalHandle===t.assignee && row.dispatchStatus==='dispatched','incomplete','task-link');
    }
  }

  let matchDispatchId=match?.dispatchId??null, matchExpectedHandle=null;
  if(match) {
    if(format==='NEW') {
      if(match.status==='dispatched') {
        matchDispatchId=match.dispatchId;
        matchExpectedHandle=match.assignee;
      } else {
        const relCursors=new Set(), relSeen=new Set(resources.keys()), relMatches=[];
        let cursor=null, count=0, total;
        for(let i=0;i<4;i++) {
          const r=get(['worker-list',...scope,'--terminal-state','released','--limit','100','--json','--full',
            ...(cursor?['--cursor',cursor]:[])],{kind:'worker-list-released',state:'released',page:i+1});
          const st=workerPage(r,{run,state:'released',pageIndex:i,prevTotal:total,prevCount:count,cursors:relCursors,beforeTasks:beforeBrief,seenDispatches:relSeen});
          total=st.total; count=st.count;
          for(const row of r.workers) {
            relSeen.add(row.dispatchId);
            if(row.taskId===match.id) relMatches.push(row);
          }
          if(st.done) break;
          relCursors.add(st.cursor);
          cursor=st.cursor;
        }
        need(relMatches.length===1,'incomplete','recovery-ambiguous');
        const rel=relMatches[0];
        need(rel.dispatchStatus==='completed' && rel.workerState==='succeeded' && rel.resource?.releaseState==='released','incomplete','recovery-ambiguous');
        matchDispatchId=rel.dispatchId;
        matchExpectedHandle=rel.agentTerminalHandle;
      }
    } else if(!match.dispatchId) {
      const fullRaw=get(['task-list',...scope,'--json','--full']);
      const full=briefTaskRows(fullRaw,run,{includeAssignee:false}).get(match.id);
      need(full?.title===marker && full.status===match.status,'recovery-link');
      match=full;
      matchDispatchId=match.dispatchId;
    }
    need(id(matchDispatchId) && !wanted.has(matchDispatchId),'child');
    wanted.add(matchDispatchId);
  }

  need(wanted.size<=8,'show-limit');
  for(const dispatchId of wanted) {
    const r=get(['worker-show','--dispatch',dispatchId,'--json','--full'],{kind:'worker-show',state:dispatchId});
    const sf=classifyShow(r);
    if(sf!==format) throw fail('WAIT.incomplete','format-mixed');
    if(format==='NEW') {
      const pre=showInput(r,{expectedRun:run,expectedDispatch:dispatchId});
      const d=observation(pre.input);
      d.conflict=d.conflict || pre.conflict;
      const isMatch=Boolean(match && dispatchId===matchDispatchId);
      need(d?.dispatchId===dispatchId && d.runId===run &&
        (!resources.has(dispatchId) || (resume && dispatchId===q.parent) || (isMatch && match.status==='dispatched')) &&
        (known.get(d.taskId)===dispatchId || (isMatch && match.id===d.taskId)),'show-link');
      if(known.has(d.taskId) && !(resume && dispatchId===q.parent)) need(d.status==='released' && d.liveness==='exited','not-settled');
      if(isMatch) {
        if(matchExpectedHandle && pre.assigneeHandle!==matchExpectedHandle) d.conflict=true;
        if(match.status==='dispatched' && pre.state==='RELEASED') delete d.outcome;
        if(match.status==='completed' && pre.state==='ACTIVE') delete d.outcome;
      }
      shows.set(dispatchId,d);
      showMetas.set(dispatchId,pre);
    } else {
      bindRun('worker-show','LEGACY',r,run);
      need(r.dispatch,'dispatch');
      const d=observation(r);
      need(d?.dispatchId===dispatchId && d.runId===run && (!resources.has(dispatchId)||resume&&dispatchId===q.parent) &&
        (known.get(d.taskId)===dispatchId || (match?.id===d.taskId && matchDispatchId===dispatchId)),'show-link');
      if(known.has(d.taskId) && !(resume && dispatchId===q.parent)) need(d.status==='released' && d.liveness==='exited','not-settled');
      shows.set(dispatchId,d);
    }
  }

  const afterRaw=get(['task-list',...scope,'--json'],{kind:'task-list-brief-after'});
  const afterBrief=briefTaskRows(afterRaw,run,{includeAssignee:format==='NEW'});
  need(beforeBrief.size===afterBrief.size,'drift');
  const stripLegacy=x=>x?{id:x.id,title:x.title,status:x.status,dispatchId:x.dispatchId}:x;
  for(const [key,t] of beforeBrief) {
    if(format==='NEW') need(canonical(t)===canonical(afterBrief.get(key)),'drift');
    else need(canonical(stripLegacy(t))===canonical(stripLegacy(afterBrief.get(key))),'drift');
  }

  let post=false;
  function show(dispatchId) {
    need(!post && id(dispatchId),'post');
    post=true;
    const result=get(['worker-show','--dispatch',dispatchId,'--json','--full']);
    if(format==='NEW') {
      let sf;
      try { sf=classifyShow(result); } catch { return {format:'INVALID',obs:null}; }
      if(sf!=='NEW') return {format:sf,obs:null};
      const pre=showInput(result,{expectedRun:run,expectedDispatch:dispatchId});
      const obs=observation(pre.input);
      obs.conflict=obs.conflict || pre.conflict;
      return {format:'NEW',obs,state:pre.state,mode:pre.mode,conflict:pre.conflict};
    }
    if(classifyShow(result)!=='LEGACY') throw fail('WAIT.incomplete','format-mixed');
    bindRun('worker-show','LEGACY',result,run);
    need(result.dispatch?.dispatchId===dispatchId,'post-link');
    return observation(result);
  }

  const evidence=format==='NEW'?{
    format:'NEW',
    fullRead:true,
    tasks:{brief:beforeBrief.size,full:fullCount,after:afterBrief.size},
    cardTasks,
    markerTasks,
    listings,
    shows:shows.size,
    calls:hashes.length,
    readLog:[...readLog],
  }:null;

  return {show,taskStatus:tasksMap.get(activeTask)?.status,recovering:recovery,complete:true,runId:run,
    cardId:q.cardId,intentId:q.intentId,hashes,shows,showMetas,format,evidence,
    recovered:match?shows.get(matchDispatchId):null,
    recoveredMeta:match?showMetas.get(matchDispatchId)??null:null};
}
