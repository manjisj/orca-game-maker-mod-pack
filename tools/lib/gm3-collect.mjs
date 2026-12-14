import { observation, historyOf } from './gm3-history.mjs';
// Local read-only evidence. Unknown engine envelopes never mean "no work".
import { canonical, sha256 } from './canonical-json.mjs';
import { taskTitle } from './runtime.mjs';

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
const filters=['active','reclaimable','retained','release_pending','release_unknown'];
const limit=2*1024*1024;
const id=x=>typeof x==='string' && /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}$/.test(x);
function need(ok,why) { if(!ok) throw Error('WAIT.'+why); }

export function collect(ck,q,read,{recovery=false,clock=Date.now}={}) {
  const resume=q.operation==='resume', reconnect=q.operation==='reconnect';
  const h=historyOf(ck);
  const start=clock(), hashes=[], run=q.runId;
  need(id(run) && run.startsWith('run_'),'run');
  let bytes=0;
  function get(args) {
    const timeout=Math.min(3000,12000-(clock()-start));
    need(timeout>0,'timeout');
    const at=clock(), raw=read(['orchestration',...args],{timeout,maxBuffer:limit});
    need(typeof raw==='string' && clock()-at<=timeout && clock()-start<=12000,'read');
    const n=Buffer.byteLength(raw);
    need(n<=limit && (bytes+=n)<=4*limit,'size');
    const envelope=json(Buffer.from(raw)), r=envelope.result;
    need(envelope.ok===true && !envelope.error && r && (r.runId??r.dispatch?.runId)===run &&
      !r.truncated && !r.partial && !envelope.partial && !envelope.truncated && !r.error,'incomplete');
    hashes.push(sha256(raw));
    return r;
  }
  const scope=['--environment','local','--run',run];
  function tasks(full=false) {
    const r=get(['task-list',...scope,'--json',...(full?['--full']:[])]);
    need(Array.isArray(r.tasks) && !r.nextCursor && !r.hasMore &&
      (r.totalCount===undefined || r.totalCount===r.tasks.length),'tasks');
    const map=new Map(), dispatchIds=new Set();
    for(const t of r.tasks) {
      need(id(t.id) && !map.has(t.id) && typeof t.title==='string' && t.title.trim() &&
        (!Object.hasOwn(t,'runId') || t.runId===run) && typeof t.status==='string','task-row');
      if(t.dispatchId!=null) {
        need(id(t.dispatchId) && !dispatchIds.has(t.dispatchId),'duplicate-dispatch');
        dispatchIds.add(t.dispatchId);
      }
      map.set(t.id,{id:t.id,title:t.title,status:t.status,dispatchId:t.dispatchId});
    }
    return map;
  }
  const before=tasks(), busy=new Set(), resources=new Map(), shows=new Map(), relevant=new Set();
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
    const t=before.get(taskId);
    need(t && (t.title===(r.taskTitle??taskTitle(q.cardId,r.intentId)) || (q.operation==='import'||r.imported) && t.dispatchId===dispatchId) && (!t.dispatchId || t.dispatchId===dispatchId),'task-link');
    if(!r.historical || q.inspect===dispatchId || q.operation==='import') wanted.add(dispatchId);
  }
  const marker=taskTitle(q.cardId,q.intentId);
  let match=null;
  for(const t of before.values()) {
    if(t.title===marker && recovery && !resume) {
      need(['completed','succeeded'].includes(t.status),'recovery-state');
      need(!match && !known.has(t.id),'duplicate-marker');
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
      need(['ready','blocked','running','pending','in_progress'].includes(t.status) && !relevant.has(t.id),'busy');
      busy.add(t.id);
    }
  }
  for(const state of filters) {
    const cursors=new Set();
    let cursor=null, count=0, total;
    for(let i=0;i<4;i++) {
      const r=get(['worker-list',...scope,'--terminal-state',state,'--limit','100','--json','--full',
        ...(cursor?['--cursor',cursor]:[])]);
      if(r.totalCount!==undefined) {
        need(Number.isInteger(r.totalCount) && (total===undefined || total===r.totalCount),'counts');
        total=r.totalCount;
      }
      need(Array.isArray(r.workers) && r.workers.length<=100,'workers');
      for(const row of r.workers) {
        const {taskId,dispatchId}=row;
        need(row.runId===run && row.terminalState===state && before.has(taskId) &&
          id(dispatchId) && !resources.has(dispatchId),'worker-row');
        need(resume && state==='active' && taskId===activeTask && dispatchId===q.parent || !relevant.has(taskId) && row.cardId!==q.cardId &&
          (!row.cardId || before.get(taskId).title.startsWith('gmmp '+row.cardId+' ')),'unsettled');
        need(!before.get(taskId).dispatchId || before.get(taskId).dispatchId===dispatchId,'resource-link');
        busy.delete(taskId);
        resources.set(dispatchId,row);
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
  need(!busy.size,'missing-worker');
  if(match && !match.dispatchId) {
    const full=tasks(true).get(match.id);
    need(full?.title===marker && full.status===match.status,'recovery-link');
    match=full;
  }
  if(match) {
    need(id(match.dispatchId) && !wanted.has(match.dispatchId),'child');
    wanted.add(match.dispatchId);
  }
  need(wanted.size<=8,'show-limit');
  for(const dispatchId of wanted) {
    const r=get(['worker-show','--dispatch',dispatchId,'--json','--full']);
    need(r.dispatch,'dispatch');
    const d=observation(r);
    need(d?.dispatchId===dispatchId && d.runId===run && (!resources.has(dispatchId)||resume&&dispatchId===q.parent) &&
      (known.get(d.taskId)===dispatchId || (match?.id===d.taskId && match.dispatchId===dispatchId)),'show-link');
    if(known.has(d.taskId) && !(resume && dispatchId===q.parent)) need(d.status==='released' && d.liveness==='exited','not-settled');
    shows.set(dispatchId,d);
  }
  const after=tasks();
  need(before.size===after.size,'drift');
  for(const [key,t] of before) need(canonical(t)===canonical(after.get(key)),'drift');
  let post=false;
  function show(dispatchId) {
    need(!post && id(dispatchId),'post');
    post=true;
    const result=get(['worker-show','--dispatch',dispatchId,'--json','--full']);
    need(result.dispatch?.dispatchId===dispatchId,'post-link');
    return observation(result);
  }
  return {show,taskStatus:before.get(activeTask)?.status,recovering:recovery,complete:true,runId:run,cardId:q.cardId,intentId:q.intentId,hashes,shows,
    recovered:match?shows.get(match.dispatchId):null};
}
