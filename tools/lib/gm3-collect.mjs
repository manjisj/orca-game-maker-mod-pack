import { observation, historyOf } from './gm3-history.mjs';
// Local read-only evidence. Unknown engine envelopes never mean "no work".
import { canonical, sha256 } from './canonical-json.mjs';
import { taskTitle } from './runtime.mjs';
import {
  FILTERS, envelopeIssue, bindRun, classifyList, classifyShow,
  briefTaskRows, taskRows, workerPage, showInput, readBinding, fail,
  canon, contractOf, contradicted, explain, reading, unreadable,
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

// ---------- Hotfix 2 Card A: task history attribution (DESIGN R3 3, 5) ----------
const hex64=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x);
const isObj=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const STEM=/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,47}$/;
const MARKER=/^gmmp [A-Za-z0-9_.-]+ in-[a-f0-9]{12}$/;
const TERMINAL=['completed','failed','cancelled','succeeded'];
const LINK_KEY=/parent|follow|retry/i, LINK_ID=/^(ctx|task)_/;
const branded=new WeakSet();
function source(ok) { if(!ok) throw fail('WAIT.history-source'); }

// Read-only lookup view. The Map lives only in a private field and no mutator exists.
class ReadonlyTable {
  #m;
  constructor(entries) { this.#m=new Map(entries); Object.freeze(this); }
  get size() { return this.#m.size; }
  get(key) { return this.#m.get(key); }
  has(key) { return this.#m.has(key); }
  keys() { return this.#m.keys(); }
  values() { return this.#m.values(); }
  entries() { return this.#m.entries(); }
  forEach(callback,thisArg) { for(const [key,value] of this.#m) callback.call(thisArg,value,key,this); }
  [Symbol.iterator]() { return this.#m.entries(); }
}

function linksOf(node,out) {
  if(Array.isArray(node)) { for(const x of node) if(x && typeof x==='object') linksOf(x,out); return; }
  if(!isObj(node)) return;
  for(const [key,value] of Object.entries(node)) {
    if(LINK_KEY.test(key)) {
      for(const v of Array.isArray(value)?value:[value]) if(id(v) && LINK_ID.test(v)) out.add(v);
    }
    if(value && typeof value==='object') linksOf(value,out);
  }
}

export function siblingIndex(files,{runId,cardId}={}) {
  source(Array.isArray(files) && id(runId) && typeof cardId==='string');
  const list=[...files];
  for(const f of list) source(isObj(f) && typeof f.name==='string' && f.bytes instanceof Uint8Array);
  list.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  const names=new Set(), checkpoints=new Map(), ledgers=new Map();
  for(const f of list) {
    source(!names.has(f.name));
    names.add(f.name);
    const m=/^(.+)\.(checkpoint|dispatch)\.json$/.exec(f.name);
    source(m && STEM.test(m[1]) && m[1]!==cardId);
    (m[2]==='checkpoint'?checkpoints:ledgers).set(m[1],f.bytes);
  }
  const parse=bytes=>{ try { return json(bytes); } catch { throw fail('WAIT.history-source'); } };
  const claims=[];
  for(const [stem,bytes] of checkpoints) {
    const doc=parse(bytes);
    source(isObj(doc) && doc.cardId===stem && [1,2].includes(doc.schemaVersion));
    if(doc.schemaVersion===1) {
      if(doc.runId!==runId) continue;
      source(Array.isArray(doc.roles));
      const intents=Array.isArray(doc.startIntents)?doc.startIntents:[];
      for(const role of doc.roles) {
        source(isObj(role));
        if(!isObj(role.start)) continue;
        const s=role.start;
        source(id(s.taskId) && (s.dispatchId==null || id(s.dispatchId)));
        const intent=typeof role.intentId==='string'?intents.find(i=>isObj(i) && i.intentId===role.intentId):undefined;
        const links=new Set();
        linksOf(role,links);
        if(intent) linksOf(intent,links);
        claims.push({cardId:stem,intentId:typeof role.intentId==='string'?role.intentId:null,taskId:s.taskId,
          dispatchId:s.dispatchId??null,specSha256:hex64(role.specSha256)?role.specSha256:hex64(intent?.specSha256)?intent.specSha256:null,
          links:[...links].sort(),source:'v1-role'});
      }
    }
  }
  for(const [stem,bytes] of ledgers) {
    const ck=checkpoints.get(stem);
    source(ck && parse(ck).schemaVersion===2);
    const events=parse(bytes);
    source(Array.isArray(events) && events.length>0);
    for(const e of events) {
      source(isObj(e) && e.cardId===stem);
      if(e.runId!==runId || !['verified','continued-reference'].includes(e.status)) continue;
      source(id(e.taskId) && id(e.dispatchId) && (e.specSha256==null || hex64(e.specSha256)));
      claims.push({cardId:stem,intentId:typeof e.intentId==='string'?e.intentId:null,taskId:e.taskId,dispatchId:e.dispatchId,
        specSha256:e.specSha256??null,links:id(e.parent)?[e.parent]:[],source:'v2-ledger'});
    }
  }
  const byTask=new Map(), byDispatch=new Map(), links=new Map();
  const push=(map,key,value)=>{ if(!map.has(key)) map.set(key,[]); map.get(key).push(value); };
  for(const c of claims) {
    Object.freeze(c.links);
    Object.freeze(c);
    push(byTask,c.taskId,c);
    if(c.dispatchId) push(byDispatch,c.dispatchId,c);
    for(const key of [c.taskId,c.dispatchId]) if(key) {
      if(!links.has(key)) links.set(key,new Set());
      for(const l of c.links) links.get(key).add(l);
    }
  }
  const table=map=>new ReadonlyTable([...map].map(([k,v])=>[k,Object.freeze(Array.isArray(v)?v:[...v].sort())]));
  const index=Object.freeze({kind:'gm3-siblings',version:1,runId,cardId,
    stems:Object.freeze([...checkpoints.keys()].sort()),
    claims:table(byTask),byDispatch:table(byDispatch),links:table(links),
    digest:sha256(canonical(list.map(f=>[f.name,sha256(f.bytes)]))),files:list.length});
  branded.add(index);
  return index;
}

// Breadth-first walk with a visited set. True when a node other than start is in targets.
export function linkedTo(start,next,targets) {
  const seen=new Set([start]), queue=[start];
  while(queue.length) {
    const n=queue.shift();
    for(const m of next(n)??[]) {
      if(seen.has(m)) continue;
      seen.add(m);
      if(targets.has(m)) return true;
      queue.push(m);
    }
  }
  return false;
}

export function sameCard(title,cardId) {
  const esc=cardId.replace(/[.*+?^${}()|[\]\\-]/g,'\\$&');
  return new RegExp('(^|[^A-Za-z0-9_.-])'+esc+'($|[^A-Za-z0-9_.-])','i').test(title.replace(/\s+/g,' '));
}

export function liveContradiction(row) {
  return row?.workerState==='ready' || row?.resource?.ownershipState==='owned' ||
    row?.projection?.liveness?.verdict==='live' || row?.projection?.stage?.dispatch==='dispatched' ||
    row?.dispatchStatus==='dispatched';
}
function releasedOk(row) {
  return ['completed','failed'].includes(row.dispatchStatus) && row.resource?.ownershipState==='released' &&
    row.resource?.releaseState==='released' && row.projection?.liveness?.verdict==='exited' && !liveContradiction(row);
}

// ---------- v3.8.1: which cards run at the same time ----------
/** Does this worker still work? A worker that is done and only keeps its session (retained, waiting for its release) does not take the place of a card. */
const working=(state,row)=>state==='active' || liveContradiction(row) || row.dispatchStatus!==undefined && !['completed','failed'].includes(row.dispatchStatus);
/** The cards that have a working worker, each one once however many workers it has, sorted. rows: [{state,row}] over the filters of Orca. A working worker
 *  whose task names no card makes the number uncertain, and then nothing is answered. */
function cardsAtWork(rows,tasks) {
  const cards=new Set();
  for(const {state,row} of rows) if(working(state,row)) {
    const title=tasks.get(row.taskId)?.title??'';
    need(MARKER.test(title),'unassigned-task');
    cards.add(title.split(' ')[1]);
  }
  return [...cards].sort();
}
/** The same for a run without a request (parallel --run). read(args) gives one answer of Orca. Throws unless every list is whole and nothing moved while it
 *  was read. */
export function activeCardsOf(run,read) {
  need(id(run) && run.startsWith('run_'),'run');
  const scope=['--environment','local','--run',run];
  const get=args=>{ const e=json(Buffer.from(read(['orchestration',...args]))); need(!envelopeIssue(e),'incomplete'); return e.result; };
  const list=()=>briefTaskRows(get(['task-list',...scope,'--json']),run);
  const tasks=list(), rows=[], seen=new Map();
  for(const state of FILTERS) {
    const cursors=new Set();
    for(let i=0,cursor=null,total,count=0;;i++) {
      need(i<4,'truncated');
      const r=canon('worker-list',get(['worker-list',...scope,'--terminal-state',state,'--limit','100','--json','--full',...(cursor?['--cursor',cursor]:[])]));
      const st=workerPage(r,{run,state,pageIndex:i,prevTotal:total,prevCount:count,cursors,beforeTasks:tasks,seenDispatches:seen});
      for(const row of r.workers) { seen.set(row.dispatchId,row); rows.push({state,row}); }
      if(st.done) break;
      ({total,count,cursor}=st);
      cursors.add(cursor);
    }
  }
  for(const t of tasks.values()) need(t.status!=='dispatched' || rows.some(x=>x.state==='active' && x.row.taskId===t.id),'missing-worker');
  need(canonical([...tasks])===canonical([...list()]),'drift');
  return cardsAtWork(rows,tasks);
}

export function collect(ck,q,read,{recovery=false,clock=Date.now,siblings=null}={}) {
  // P0 (Card A): the sibling provider is absent, null or a function; anything else stops before the first read.
  need(siblings===undefined || siblings===null || typeof siblings==='function','history-source');
  const sibOn=typeof siblings==='function';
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
    const kind=args[0]==='task-list' && args.includes('--full')?'task-list-full':args[0];
    let envelope;
    try { envelope=json(Buffer.from(raw)); }
    catch(error) { throw unreadable(error,kind,error.message==='WAIT.duplicate-key'?'duplicate-key':'not-json'); }
    const issue=envelopeIssue(envelope);
    if(issue) throw unreadable(fail('WAIT.incomplete'),kind,'envelope',{path:issue,code:(envelope?.error ?? envelope?.result?.error)?.code});
    const hash=sha256(raw);
    const index=hashes.length;
    hashes.push(hash);
    if(meta) {
      const kind=meta.kind, state=meta.state??null, page=meta.page??null;
      readLog.push({index,kind,state,page,sha256:hash,binding:readBinding({index,kind,state,page,run,sha256:hash})});
    }
    return canon(kind,envelope.result);
  }
  const scope=['--environment','local','--run',run];
  const beforeRaw=get(['task-list',...scope,'--json'],{kind:'task-list-brief-before'});
  const beforeBrief=reading('task-list',beforeRaw,()=>briefTaskRows(beforeRaw,run,{includeAssignee:true}));

  // One inspection reads one response form. A form that changes between two answers stops the read.
  let format=null, contract=null;
  function formOf(r) {
    const pf=classifyList(r,run), form=contractOf(r);
    contract??=form;
    if((format??=pf)!==pf || contract!==form) throw fail('WAIT.incomplete','format-mixed');
  }
  const resources=new Map(), workerRows=[], listings={};
  for(const state of FILTERS) {
    const cursors=new Set();
    let cursor=null, count=0, total, pages=0;
    for(let i=0;i<4;i++) {
      const r=get(['worker-list',...scope,'--terminal-state',state,'--limit','100','--json','--full',
        ...(cursor?['--cursor',cursor]:[])],{kind:'worker-list',state,page:i+1});
      reading('worker-list',r,()=>formOf(r));
      pages++;
      if(format==='NEW') {
        const st=reading('worker-list',r,()=>workerPage(r,{run,state,pageIndex:i,prevTotal:total,prevCount:count,cursors,beforeTasks:beforeBrief,seenDispatches:resources}));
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
    tasksMap=reading('task-list-full',fullRaw,()=>taskRows(beforeRaw,fullRaw,run));
    fullCount=tasksMap.size;
  }

  const busy=new Set(), shows=new Map(), showMetas=new Map(), relevant=new Set();
  const known=new Map(), wanted=new Set(), titles=new Set();
  const byTask=new Map();
  for(const row of ck.roles)if(row.start && !(row.status==='failed' && !row.start.dispatchId)){
    if(format==='NEW')need(!byTask.has(row.start.taskId),'task-conflict');
    const old=byTask.get(row.start.taskId);
    if(old && !row.historical && !old.historical)need(false,'task-conflict');
    if(!old || old.historical)byTask.set(row.start.taskId,row);
  }
  const activeTask=h?.nodes.get(q.parent)?.taskId;
  const NEW=format==='NEW', prefix='gmmp '+q.cardId+' ';
  const marker=taskTitle(q.cardId,q.intentId);
  const imported=r=>q.operation==='import' || Boolean(r.imported);
  const expectTitle=r=>r.taskTitle??taskTitle(q.cardId,r.intentId);
  const rowsOfTask=new Map();
  const addRow=(state,row)=>{
    if(!rowsOfTask.has(row.taskId)) rowsOfTask.set(row.taskId,[]);
    rowsOfTask.get(row.taskId).push({state,row});
  };
  for(const {state,row} of workerRows) addRow(state,row);
  function readReleased(onRow) {
    const relCursors=new Set(), relSeen=new Set(resources.keys());
    let cursor=null, count=0, total, pages=0;
    for(let i=0;i<4;i++) {
      const r=get(['worker-list',...scope,'--terminal-state','released','--limit','100','--json','--full',
        ...(cursor?['--cursor',cursor]:[])],{kind:'worker-list-released',state:'released',page:i+1});
      const st=reading('worker-list',r,()=>{
        formOf(r);
        return workerPage(r,{run,state:'released',pageIndex:i,prevTotal:total,prevCount:count,cursors:relCursors,beforeTasks:beforeBrief,seenDispatches:relSeen});
      });
      total=st.total; count=st.count; pages++;
      for(const row of r.workers) {
        relSeen.add(row.dispatchId);
        onRow(row);
      }
      if(st.done) break;
      relCursors.add(st.cursor);
      cursor=st.cursor;
    }
    return {total:total??0,pages,rows:count};
  }

  // P3 need flags (never throw) and P4 early released read.
  let needPairs=false, needAttr=false, needIdle=false, pairs=null, releasedInfo=null;
  if(NEW) {
    for(const r of byTask.values()) {
      const t=tasksMap.get(r.start.taskId);
      if(imported(r) && t && !t.dispatchId && t.title!==expectTitle(r)) needPairs=true;
    }
    for(const t of tasksMap.values()) {
      if(byTask.has(t.id)) continue;
      if(!t.title.startsWith(prefix) && !MARKER.test(t.title)) needAttr=true;
      if(t.status==='blocked' && !rowsOfTask.has(t.id)) needIdle=true;
    }
    if(needPairs || sibOn && (needAttr || needIdle)) {
      pairs=new Map();
      releasedInfo=readReleased(row=>{ pairs.set(row.dispatchId,{taskId:row.taskId,row}); addRow('released',row); });
    }
  }

  // P5 link check. LEGACY keeps line 129 as is.
  let importLinks=0;
  const importedRows=[];
  for(const r of byTask.values()) {
    if(!r.start) continue;
    const {taskId,dispatchId}=r.start;
    need(id(taskId) && id(dispatchId) && !known.has(taskId),'history');
    known.set(taskId,dispatchId);
    relevant.add(taskId);
    const t=tasksMap.get(taskId);
    if(!NEW) {
      need(t && (t.title===(r.taskTitle??taskTitle(q.cardId,r.intentId)) || (q.operation==='import'||r.imported) && t.dispatchId===dispatchId) && (!t.dispatchId || t.dispatchId===dispatchId),'task-link');
    } else {
      need(t,'task-link');
      need(!t.dispatchId || t.dispatchId===dispatchId,'task-link');
      const viaTitle=t.title===expectTitle(r);
      if(imported(r)) {
        importedRows.push([taskId,dispatchId]);
        const five=resources.get(dispatchId), rel=pairs?.get(dispatchId);
        const contra=(five && five.taskId!==taskId) || (rel && rel.taskId!==taskId);
        need(!contra,'task-link','history-link');
        const listPair=Boolean(t.dispatchId) || five?.taskId===taskId || rel?.taskId===taskId;
        if(pairs || !viaTitle) need(listPair,'task-link','history-link');
        if(!viaTitle) importLinks++;
      } else need(viaTitle,'task-link');
    }
    if(format==='NEW' && t.status==='dispatched') need(t.assignee===r.start.handle?.id,'task-link','task-link');
    if(!r.historical || q.inspect===dispatchId || q.operation==='import') wanted.add(dispatchId);
  }

  // P6 sibling provider (at most once), current-card claims, sibLinked and C+.
  let sib=null;
  const sibLinked=new Set();
  if(NEW && sibOn && (needAttr || needIdle)) {
    try { sib=siblings(); } catch { throw fail('WAIT.history-source'); }
    need(sib && typeof sib==='object' && branded.has(sib) && sib.runId===q.runId && sib.cardId===q.cardId,'history-source');
    const markers=recovery && !resume?[...tasksMap.values()].filter(t=>t.title===marker):[];
    const curTasks=new Set(known.keys()), curDispatches=new Set(known.values());
    for(const m of markers) {
      curTasks.add(m.id);
      if(m.dispatchId) curDispatches.add(m.dispatchId);
      for(const {row} of rowsOfTask.get(m.id)??[]) curDispatches.add(row.dispatchId);
    }
    for(const x of curTasks) need(!sib.claims.has(x),'task-link','history-ambiguous');
    for(const x of curDispatches) need(!sib.byDispatch.has(x),'task-link','history-ambiguous');
    const curAll=new Set([...curTasks,...curDispatches]), markerIds=new Set(markers.map(m=>m.id));
    const sibNext=n=>[...(sib.links.get(n)??[]),
      ...(sib.claims.get(n)??[]).map(c=>c.dispatchId).filter(Boolean),
      ...(sib.byDispatch.get(n)??[]).map(c=>c.taskId)];
    for(const t of tasksMap.values()) {
      if(known.has(t.id) || markerIds.has(t.id) || !sib.claims.has(t.id)) continue;
      if(linkedTo(t.id,sibNext,curAll)) sibLinked.add(t.id);
    }
  }
  const Cplus=new Set(known.keys());
  if(NEW) for(const t of tasksMap.values()) if(t.title.startsWith(prefix)) Cplus.add(t.id);
  for(const x of sibLinked) Cplus.add(x);
  const parentsOf=x=>{
    const out=new Set(), p=tasksMap.get(x)?.parentTaskId;
    if(p) out.add(p);
    for(const {row} of rowsOfTask.get(x)??[]) {
      const v=row.projection?.parent?.taskId;
      if(v) out.add(v);
    }
    return out;
  };
  const orcaNext=x=>tasksMap.has(x)?[...parentsOf(x)]:[];
  const orcaLinked=t=>linkedTo(t.id,orcaNext,Cplus);
  const orcaConflict=t=>{
    const p=parentsOf(t.id);
    return (p.size>1 || [...p].some(x=>!tasksMap.has(x))) && !orcaLinked(t);
  };
  const ownSpecs=new Set([...(ck.startIntents??[]).map(i=>i?.specSha256),q.specSha256].filter(hex64));
  const pairOf=d=>resources.get(d)?.taskId ?? pairs?.get(d)?.taskId;
  const d10Applied=[], attributedTasks=new Set();
  let attributed=0, idleBlocked=0, retainedUnrelated=0;
  function unrecorded(t) {
    d10Applied.push(t);
    need(!sameCard(t.title,q.cardId),'duplicate-task','same-card');
    need(!(t.specSha256 && ownSpecs.has(t.specSha256)),'duplicate-task','same-spec');
    need(!(sibLinked.has(t.id) || orcaLinked(t)),'duplicate-task','current-link');
    const claims=sib?(sib.claims.get(t.id)??[]):[];
    const cards=new Set(claims.map(c=>c.cardId)), card=[...cards][0];
    if(sib && claims.length) {
      need(cards.size<=1,'unassigned-task','history-ambiguous');
      need(claims.every(c=>!c.specSha256 || !ownSpecs.has(c.specSha256)),'duplicate-task','same-spec');
      const mk=/^gmmp ([A-Za-z0-9_.-]+) in-[a-f0-9]{12}$/.exec(t.title);
      need((!mk || mk[1]===card) && sib.stems.every(s=>s===card || !sameCard(t.title,s)),'unassigned-task','history-ambiguous');
      need(claims.every(c=>!c.dispatchId || pairOf(c.dispatchId)===t.id),'unassigned-task','history-link');
    }
    if(MARKER.test(t.title)) return;
    need(sib,'unassigned-task');
    need(cards.size===1,'unassigned-task');
    need(claims.some(c=>c.dispatchId && pairOf(c.dispatchId)===t.id) && (rowsOfTask.get(t.id)?.length??0)>0,'unassigned-task','history-link');
    if(t.title.startsWith('gmmp ')) need(t.title.split(' ')[1]===card,'unassigned-task','history-ambiguous');
    need([...TERMINAL,'blocked'].includes(t.status),'unassigned-task','history-live');
    need(!orcaConflict(t),'unassigned-task','history-link');
    attributed++;
    attributedTasks.add(t.id);
  }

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
      if(NEW) unrecorded(t);
      // Unassociated tasks must be positively disambiguated.
      else need(/^gmmp [A-Za-z0-9_.-]+ in-[a-f0-9]{12}$/.test(t.title),'unassigned-task');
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

  // P9 new pass paths: every attributed non-standard task, including those P8 removed from busy.
  if(NEW) for(const tid of attributedTasks) {
    const t=tasksMap.get(tid), all=rowsOfTask.get(tid)??[];
    const five=all.filter(x=>x.state!=='released'), rel=all.filter(x=>x.state==='released');
    if(TERMINAL.includes(t.status)) {
      for(const {state,row} of five) {
        need(state!=='active' && ['completed','failed'].includes(row.dispatchStatus) && !liveContradiction(row),'unassigned-task','history-live');
        retainedUnrelated++;
      }
      for(const {row} of rel) need(releasedOk(row),'unassigned-task','history-live');
    } else if(t.status==='blocked') {
      need(!five.length,'unassigned-task','history-live');
    }
  }
  // P10 idle blocked B1-B3, then the generic missing-worker.
  if(NEW && sib) for(const tid of [...busy]) {
    const t=tasksMap.get(tid), claims=sib.claims.get(tid)??[];
    if(t.status!=='blocked' || new Set(claims.map(c=>c.cardId)).size!==1) continue;
    need(!orcaConflict(t),'unassigned-task','history-link');
    const rel=(rowsOfTask.get(tid)??[]).filter(x=>x.state==='released');
    if(rel.length && rel.every(({row})=>['failed','completed'].includes(row.dispatchStatus) && row.resource?.ownershipState==='released' &&
      row.resource?.releaseState==='released' && row.projection?.liveness?.verdict==='exited' && !liveContradiction(row))) {
      busy.delete(tid);
      idleBlocked++;
    }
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
        const relMatches=[];
        if(pairs) {
          for(const {taskId,row} of pairs.values()) if(taskId===match.id) relMatches.push(row);
        } else {
          const lateRel=new Map();
          readReleased(row=>{
            lateRel.set(row.dispatchId,{taskId:row.taskId,row});
            addRow('released',row);
            if(row.taskId===match.id) relMatches.push(row);
          });
          // (1) late D1 pair check for every imported row, (2) late D10 for every task D10 covered in P7.
          for(const [taskId,dispatchId] of importedRows) {
            const t=tasksMap.get(taskId);
            if(t.dispatchId) continue;
            const late=lateRel.get(dispatchId), five=resources.get(dispatchId);
            need(!(late && late.taskId!==taskId),'task-link','history-link');
            need(five?.taskId===taskId || late?.taskId===taskId,'task-link','history-link');
          }
          for(const t of d10Applied) need(!orcaLinked(t),'duplicate-task','current-link');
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
    reading('worker-show',r,()=>readShow(dispatchId,r));
  }
  function readShow(dispatchId,r) {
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
      d.conflict=d.conflict || contradicted(r);
      need(d?.dispatchId===dispatchId && d.runId===run && (!resources.has(dispatchId)||resume&&dispatchId===q.parent) &&
        (known.get(d.taskId)===dispatchId || (match?.id===d.taskId && matchDispatchId===dispatchId)),'show-link');
      if(known.has(d.taskId) && !(resume && dispatchId===q.parent)) need(d.status==='released' && d.liveness==='exited','not-settled');
      shows.set(dispatchId,d);
    }
  }

  const afterRaw=get(['task-list',...scope,'--json'],{kind:'task-list-brief-after'});
  const afterBrief=reading('task-list',afterRaw,()=>briefTaskRows(afterRaw,run,{includeAssignee:format==='NEW'}));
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
      try { sf=classifyShow(result); } catch(error) { return {format:'INVALID',obs:null,response:explain('worker-show',result,error)}; }
      if(sf!=='NEW') return {format:sf,obs:null,response:explain('worker-show',result,fail('WAIT.incomplete','format-mixed'))};
      const pre=reading('worker-show',result,()=>showInput(result,{expectedRun:run,expectedDispatch:dispatchId}));
      const obs=observation(pre.input);
      obs.conflict=obs.conflict || pre.conflict;
      return {format:'NEW',obs,state:pre.state,mode:pre.mode,conflict:pre.conflict,response:pre.state==='ACTIVE'?null:explain('worker-show',result)};
    }
    if(classifyShow(result)!=='LEGACY') throw fail('WAIT.incomplete','format-mixed');
    bindRun('worker-show','LEGACY',result,run);
    need(result.dispatch?.dispatchId===dispatchId,'post-link');
    const seen=observation(result);
    seen.conflict=seen.conflict || contradicted(result);
    return seen;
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
    ...(releasedInfo?{released:releasedInfo}:{}),
    ...(sib || importLinks>0?{history:{attributed,idleBlocked,importLinks,retainedUnrelated,siblings:sib?sib.digest:null}}:{}),
  }:null;


  // v3.8.1: from the lists read above, without a further question to Orca. relevant holds every task of this card (one without a record stopped the read
  // above), so they are left out by their number: an imported one can have any title
  const activeOtherCards=cardsAtWork(workerRows.filter(x=>!relevant.has(x.row.taskId)),tasksMap);
  return {activeOtherCards,show,taskStatus:tasksMap.get(activeTask)?.status,recovering:recovery,complete:true,runId:run,
    cardId:q.cardId,intentId:q.intentId,hashes,shows,showMetas,format,evidence,
    recovered:match?shows.get(matchDispatchId):null,
    recoveredMeta:match?showMetas.get(matchDispatchId)??null:null,
    siblingsRead:sib?1:0,siblingsDigest:sib?sib.digest:null};
}
