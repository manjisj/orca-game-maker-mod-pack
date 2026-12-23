// Wizard-only external pack proof. No local value enters a public URL.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import https from 'node:https'
import {spawn} from 'node:child_process'
import {Worker,workerData,parentPort} from 'node:worker_threads'

const source='gamedev-skills/awesome-gamedev-agent-skills'
const repo='https://github.com/'+source
const api='https://api.github.com/repos/'+source
const MAX=4*1024*1024
function need(ok){if(!ok)throw Error('unverified')}
// Only a proven local fault may lead to restore advice. Access and I/O errors are never proof.
function fault(ok){if(!ok)throw Object.assign(Error('damaged'),{sure:true})}
const sha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s)&&!/^0+$/.test(s)
const map=x=>x&&typeof x==='object'&&!Array.isArray(x)
const sum=b=>crypto.createHash('sha256').update(b).digest('hex')
const git=(type,b)=>crypto.createHash('sha1').update(type+' '+b.length+'\0').update(b).digest('hex')
const safe=s=>typeof s==='string'&&s.length<=255&&!/^(?:\.{1,2}|(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?)$/i.test(s)&&!!s&&!/[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(s)
const skill=s=>safe(s)&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(s)
const parse=b=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b))
// Reject duplicate keys (including escaped equivalents) in a syntactically valid lock.
function readLock(b){
 let lock
 try{lock=parse(b)}catch(e){fault(!(e instanceof SyntaxError||e instanceof TypeError));throw e}
 const stack=[]
 for(const [tok] of b.toString().matchAll(/"(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|[{}]/g)){
  if(tok==='{')stack.push(new Set())
  else if(tok==='}')stack.pop()
  else if(tok.endsWith(':')){
   const k=JSON.parse(tok.slice(0,-1)),set=stack.at(-1)
   fault(!set.has(k));set.add(k)
  }
 }
 need(lock?.version===3&&map(lock.skills))
 return lock.skills
}
function treeHash(items){
 const ordered=items.map(({name,mode,sha})=>({key:Buffer.from(name+(mode==='040000'?'/':'')),bytes:Buffer.concat([Buffer.from(mode.replace(/^0/,'')+' '+name+'\0'),Buffer.from(sha,'hex')])}))
 ordered.sort((a,b)=>Buffer.compare(a.key,b.key))
 return git('tree',Buffer.concat(ordered.map(x=>x.bytes)))
}
function inventory(data,T){
 need(data?.sha===T&&data.truncated===false&&Array.isArray(data.tree))
 const all=new Map(),folders=new Map([['',[]]]),seen=new Set(),out=new Map()
 for(const e of data.tree){
  need(typeof e.path==='string'&&e.path.split('/').every(safe)&&sha(e.sha))
  const key=e.path.toLowerCase()
  need(!seen.has(key));seen.add(key)
  if(e.type==='tree'){need(e.mode==='040000');folders.set(e.path,[])}
  else need(e.type==='blob'&&['100644','100755'].includes(e.mode))
  all.set(e.path,e)
 }
 for(const [p,e] of all){
  const i=p.lastIndexOf('/'),base=i<0?'':p.slice(0,i),name=p.slice(i+1)
  need(folders.has(base));folders.get(base).push({name,mode:e.mode,sha:e.sha})
  if(name.toLowerCase()!=='skill.md')continue
  const n=base.split('/').at(-1)
  need(name==='SKILL.md'&&e.type==='blob'&&skill(n)&&!out.has(n))
  need(n==='router'?base==='router':/^skills\/[^/]+(?:\/[^/]+)+$/.test(base))
  out.set(n,{path:p,hash:all.get(base).sha,files:new Map(),dirs:new Set()})
  need(out.size<=512)
 }
 for(const [p,children] of folders)need(treeHash(children)===(p?all.get(p).sha:T))
 need(out.has('router'))
 for(const x of out.values()){
  const prefix=x.path.slice(0,-8)
  for(const [p,e] of all)if(p.startsWith(prefix)){
   const rel=p.slice(prefix.length)
   if(e.type==='tree')x.dirs.add(rel)
   else x.files.set(rel,{sha:e.sha,mode:e.mode})
  }
 }
 return out
}

function local({home,pin,stock,batch},at){
 const real=fs.realpathSync.native(home),watch=new Map(),finger=crypto.createHash('sha256')
 function stat(p){
  let s
  try{s=fs.lstatSync(p,{bigint:true})}catch(e){if(e.code!=='ENOENT')throw e}
  if(s)need(!s.isSymbolicLink()&&(s.isDirectory()||s.isFile())&&fs.realpathSync.native(p)===p)
  const id=s?(s.isDirectory()?[s.dev,s.ino]:[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs]).join(':'):'missing'
  if(watch.has(p))need(watch.get(p)===id)
  else {watch.set(p,id);finger.update(p+'\0'+id+'\0')}
  return s
 }
 function read(p,s,limit){
  need(s.isFile()&&s.size<=BigInt(limit))
  const b=fs.readFileSync(p);need(b.length===Number(s.size));stat(p)
  finger.update(sum(b));return b
 }
 need(stat(real).isDirectory())
 const agents=path.join(real,'.agents'),root=path.join(agents,'skills'),lock=path.join(agents,'.skill-lock.json')
 for(const p of [agents,root]){const s=stat(p);if(s)need(s.isDirectory())}
 const l=stat(lock),entries=l?readLock(read(lock,l,MAX/2)):{}
 const rows=new Map(),seen=new Set()
 let I
 for(const [n,v] of Object.entries(entries)){
  need(map(v)&&typeof v.source==='string'&&!seen.has(n.toLowerCase()));seen.add(n.toLowerCase())
  if(v.source!==source){
   need(v.source.trim().toLowerCase()!==source&&v.sourceUrl!==repo&&v.sourceUrl!==repo+'.git')
   continue
  }
  need((v.sourceType===undefined||v.sourceType==='github')&&(v.sourceUrl===undefined||v.sourceUrl===repo+'.git'||v.sourceUrl===repo))
  need(skill(n)&&sha(v.commit)&&sha(v.skillFolderHash)&&(!I||v.commit===I))
  I=v.commit
  const seg=v.skillPath.split('/')
  need(seg.every(safe)&&seg.at(-1)==='SKILL.md'&&seg.at(-2)===n)
  need(n==='router'?seg.length===2:seg[0]==='skills'&&seg.length>=4)
  need(v.pluginName===undefined||v.pluginName==='gamedev'||v.pluginName===(n==='router'?'router':seg[1]))
  rows.set(n,v);need(rows.size<=512)
 }
 at.rows=true
 const known=new Set([...pin.skills.map(x=>x.name),'router',...(batch?.inv.keys()??[])])
 for(const n of known)if(!rows.has(n)){
  need(skill(n)&&!seen.has(n.toLowerCase())&&!stat(path.join(root,n)))
 }
 function finish(local){
  for(const p of watch.keys())stat(p)
  need(fs.realpathSync.native(home)===real)
  return {local,I,fingerprint:finger.digest('hex'),sure:local==='missing'}
 }
 if(!rows.size)return finish('absent')
 need(rows.has('router'))
 const head=I===batch?.H,frozen=stock&&I===pin.commit
 if(head)need(rows.size===batch.inv.size)
 if(frozen)need(rows.size===pin.skills.length)
 let missing=false,count=0,left=64*1024*1024
 for(const [name,row] of rows){
  const expected=head?batch.inv.get(name):null,old=frozen?pin.skills.find(x=>x.name===name):null
  if(head)need(expected?.path===row.skillPath&&expected.hash===row.skillFolderHash)
  if(frozen)need(old?.skillPath===row.skillPath&&old.skillFolderHash===row.skillFolderHash)
  const dir=path.join(root,name),s=stat(dir)
  if(!s){at.sure=missing=true;continue}
  need(s.isDirectory())
  const files=new Map(),scripts=[]
  function walk(p,base,depth){
   need(depth<=16)
   const keys=new Set(),list=[]
   for(const n of fs.readdirSync(p).sort()){
    need(safe(n)&&!keys.has(n.toLowerCase()));keys.add(n.toLowerCase())
    const q=path.join(p,n),rel=base+n,v=stat(q)
    if(v.isDirectory()){
     if(head)need(expected.dirs.has(rel))
     list.push({name:n,children:walk(q,rel+'/',depth+1)})
    }else{
     need(++count<=8192)
     const b=read(q,v,left);left-=b.length
     const norm=b.includes(0)?b:Buffer.from(b.toString('latin1').replace(/\r\n/g,'\n'),'latin1')
     const item={name:n,mode:'100644',sha:git('blob',norm)}
     if(head){
      const x=expected.files.get(rel);need(x)
      fault(x.sha===item.sha||x.sha===git('blob',b));need(x.sha===item.sha);item.mode=x.mode
     }else if(b[0]===35&&b[1]===33)scripts.push(item)
     files.set(rel,sum(b));list.push(item)
    }
   }
   return list
  }
  const items=walk(dir,'',1)
  if(head&&files.size!==expected.files.size){at.sure=missing=true;continue}
  fault(files.has('SKILL.md'));need(scripts.length<=4)
  if(frozen){
   const raw=[...files.keys()].sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b))).map(p=>p+'\0'+files.get(p)+'\n').join('')
   need(sum(raw)===old.treeSha256)
  }
  const digest=nodes=>treeHash(nodes.map(x=>x.children?{name:x.name,mode:'040000',sha:digest(x.children)}:x))
  let matches=0
  for(let mask=0;mask<2**scripts.length;mask++){
   scripts.forEach((x,i)=>x.mode=mask&(1<<i)?'100755':'100644')
   if(digest(items)===row.skillFolderHash)matches++
  }
  need(matches===1)
 }
 return finish(missing?'missing':'present')
}
if(workerData?.gmmpPackRead){
 const at={}
 try{parentPort.postMessage(local(workerData,at))}
 catch(e){parentPort.postMessage({local:'partial',sure:!!(e.sure||at.sure),lock:!at.rows})}
}

function get(url,signal){
 return new Promise((resolve,reject)=>{
  const req=https.get(url,{agent:false,signal,rejectUnauthorized:true,headers:{'User-Agent':'gmmp-v3',Accept:'application/vnd.github+json','Accept-Encoding':'identity'}},res=>{
   const status=res.statusCode,headers=res.headers,parts=[]
   if(status!==200){resolve({status,headers});res.destroy();return}
   let size=0
   res.on('error',reject)
   res.on('data',chunk=>{
    size+=chunk.length
    if(size>MAX){reject(Error('size'));res.destroy()}else parts.push(chunk)
   })
   res.on('end',()=>resolve({status,headers,body:Buffer.concat(parts)}))
  })
  req.on('error',reject)
 })
}
function tip(rows){
 need(Array.isArray(rows)&&rows.length&&sha(rows[0].sha)&&sha(rows[0].commit?.tree?.sha))
 return {H:rows[0].sha,T:rows[0].commit.tree.sha}
}
async function publicBatch(read,all,known){
 const first=await read('/commits?per_page=100&page=1'),{H,T}=tip(first),old=known(H,T)
 const routes=['/commits?sha='+H+'&per_page=100&page=2','/git/trees/'+T+'?recursive=1','/tags?per_page=100&page=1']
 const got=await all((old?routes.slice(2):routes).map(r=>read(r))),tags=got.at(-1),second=old?old.second:got[0]
 for(const page of [first,second,tags])need(Array.isArray(page)&&page.length<=100)
 need(!second.length||first.length===100)
 const graph=new Map(),done=new Set(),pending=new Set()
 for(const x of [...first,...second]){
  need(sha(x.sha)&&sha(x.commit?.tree?.sha)&&!graph.has(x.sha)&&Array.isArray(x.parents))
  const ps=x.parents.map(p=>p.sha)
  need(ps.every(sha)&&new Set(ps).size===ps.length);graph.set(x.sha,ps)
 }
 function visit(id){
  if(!graph.has(id)||done.has(id))return
  need(!pending.has(id));pending.add(id)
  graph.get(id).forEach(visit);pending.delete(id);done.add(id)
 }
 visit(H);const reachable=new Set(done)
 for(const id of graph.keys())visit(id)
 const seen=new Set(),labels=new Map()
 for(const x of tags){
  need(typeof x.name==='string'&&!seen.has(x.name)&&sha(x.commit?.sha))
  seen.add(x.name)
  if(/^v?\d{1,10}\.\d{1,10}\.\d{1,10}$/.test(x.name))labels.set(x.commit.sha,labels.has(x.commit.sha)?null:x.name)
 }
 return {H,T,reachable,labels,inv:old?old.inv:inventory(got[1],T),until:old?.until,
  second:second.map(x=>({sha:x.sha,commit:{tree:{sha:x.commit.tree.sha}},parents:x.parents.map(p=>({sha:p.sha}))}))}
}

export function runAdd(start=spawn,timeout=120000,grace=2000){
 return new Promise(resolve=>{
  const npx=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npx-cli.js')
  const win=process.platform==='win32'&&fs.existsSync(npx)
  const args=['--yes','skills','add',source,'-g','--all','--yes']
  let child,timer,expired=false,done=false
  const finish=ok=>{
   if(done)return
   done=true;clearTimeout(timer)
   resolve({ok:ok&&!expired,uncertain:expired})
  }
  try{
   child=start(win?process.execPath:'npx',win?[npx,...args]:args,{shell:false,windowsHide:true,stdio:'ignore'})
   child.once('error',()=>{if(child.pid)expired=true;finish(false)})
   child.once('exit',code=>finish(code===0))
   timer=setTimeout(()=>{
    expired=true
    timer=setTimeout(()=>{child.unref();finish(false)},grace)
    if(child.exitCode===null&&child.signalCode===null)try{child.kill('SIGKILL')}catch{}
   },timeout)
  }catch{finish(false)}
 })
}

const num=(v,n)=>typeof v==='string'&&v.length<=n&&/^\d+$/.test(v)?Number(v):NaN
const dated=/^[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/
export function packService(opts,pin,callbacks){
 const enabled=opts.skillPackCheck===true||map(opts.skillPackCheck)
 const test=map(opts.skillPackCheck)?opts.skillPackCheck:{}
 // Only the explicit CLI boolean can select a real network transport.
 const transport=opts.skillPackCheck===true?get:test.transport
 const now=test.clock??(()=>performance.now())
 const home=opts.skillPackHome??os.homedir()
 const bytes=fs.readFileSync(new URL('../../payload/external-skills.pin.json',import.meta.url))
 const stock=JSON.stringify(pin)===JSON.stringify(parse(bytes))&&sum(bytes)==='d88e168795f24039b46207c9e74fd0b915131e24a9613ecee3928d6f77d4040a'
 const roots=opts.skillPackHome&&opts.skillInstaller
  ?path.resolve(pin.canonicalRoot)===path.resolve(home,'.agents/skills')&&path.resolve(pin.lockFile)===path.resolve(home,'.agents/.skill-lock.json')
  :pin.canonicalRoot==='~/.agents/skills'&&pin.lockFile==='~/.agents/.skill-lock.json'
 const valid=roots&&(stock||!!(opts.skillInstaller&&opts.skillPackHome))&&pin.source===source&&pin.sourceUrl===repo+'.git'
 const spent=[],workers=new Set()
 const none={local:'unknown',sure:false}
 let epoch=0,grant,active,closed=false,fenced=false,presence=none
 // hold and next are our own limits. stopUntil and limitUntil come from GitHub answers.
 let next=0,hold=0,stopUntil=0,limitUntil=0,quota=null
 // kept: public data that may be reused. base: tree of the last verified tip, only for judging local files.
 let kept=null,base=null
 function invalidate(){
  epoch++;grant=null;active?.ctl.abort();active=null
 }
 const state=()=>({enabled,local:presence.local})
 const slots=n=>{
  while(spent.length&&now()-spent[0]>=3600000)spent.shift()
  if(spent.length+n>12)hold=Math.max(hold,spent[spent.length+n-13]+3600000)
  return now()>=hold
 }
 const room=n=>{
  if(!quota||now()>=quota.until||quota.left>=n)return true
  if(quota.left)stopUntil=Math.max(stopUntil,quota.until)
  else limitUntil=Math.max(limitUntil,quota.until)
  return false
 }
 const until=()=>Math.max(hold,stopUntil,limitUntil)
 const blocked=()=>until()>now()
 const fresh=()=>!!kept&&now()<Math.min(next,kept.until)
 function wait(){
  const end=Math.max(until(),fresh()?0:next),left=end-now()
  return left>0?{retryAfterMs:Math.ceil(left),reason:limitUntil>now()&&end-limitUntil<1000?'github':'wait'}:{}
 }
 function learn(status,headers){
  const h=headers['retry-after'],left=num(headers['x-ratelimit-remaining'],6)
  const retry=dated.test(h)?Date.parse(h)-Date.now():num(h,10)*1000
  const at=num(headers['x-ratelimit-reset'],12),reset=at*1000-Date.now()
  const end=(...hints)=>{
   const ok=hints.filter(Number.isFinite)
   return now()+Math.max(60000,...(ok.length?ok:[900000]))
  }
  if(left>=0){
   // One quota window is one reset value. An older window never replaces a newer one.
   const live=quota&&now()<quota.until
   if(live&&(quota.at===at||!(at>0)))quota.left=Math.min(left,quota.left)
   else if(!live||!(quota.at>at))quota={left,at,until:end(reset)}
  }
  if(status===403||status===429){
   if(status===429||left===0||Number.isFinite(retry))limitUntil=Math.max(limitUntil,end(retry,reset))
   else stopUntil=Math.max(stopUntil,end(reset))
  }else if(left===0)limitUntil=Math.max(limitUntil,end(reset))
 }
 function inspect(batch,signal){
  if(!valid)return Promise.resolve({local:'unknown'})
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
   const worker=new Worker(new URL(import.meta.url),{workerData:{gmmpPackRead:true,home,pin,stock,batch:batch&&{H:batch.H,inv:batch.inv}},execArgv:[]})
   workers.add(worker)
   const stop=()=>{void worker.terminate()}
   signal.addEventListener('abort',stop,{once:true})
   worker.once('message',resolve);worker.once('error',reject)
   worker.once('exit',()=>{workers.delete(worker);signal.removeEventListener('abort',stop);reject(Error('closed'))})
  })
 }
 function watch(f,res){
  f.clients.add(res)
  const remove=()=>{f.clients.delete(res);if(!f.clients.size&&active===f)invalidate()}
  res.once('close',remove)
  return f.promise.finally(()=>{res.off('close',remove);f.clients.delete(res)})
 }
 function round(kind,res,saved){
  if(active&&active.kind===kind&&kind==='check')return watch(active,res)
  invalidate()
  const ctl=new AbortController(),{signal}=ctl,start=performance.now(),limit=test.timeoutMs??8000
  const f=active={kind,ctl,clients:new Set(),epoch}
  const timer=setTimeout(()=>ctl.abort(),limit)
  const check=()=>{signal.throwIfAborted();need(!closed&&active===f&&performance.now()-start<limit)}
  let total=0,halted=false,seen=presence=none
  const found=x=>{seen=presence={local:x.local,sure:x.sure===true}}
  const steady=(a,b)=>{if(a.local!==b.local||a.fingerprint!==b.fingerprint){seen=presence=none;need(false)}}
  const answer=(state,extra={})=>({state,epoch:f.epoch,...seen,...wait(),...extra})
  const halt=()=>{halted=true;throw Error('limited')}
  const enough=n=>{if(!slots(n)||!room(n)||blocked())halt()}
  // Every request already sent may still carry a longer wait. The round deadline bounds this.
  const all=async list=>{
   const done=await Promise.allSettled(list),bad=done.find(x=>x.status==='rejected')
   check();if(bad)throw bad.reason
   return done.map(x=>x.value)
  }
  // Another tip ends the comparison with the old tree, so its finding becomes unresolved.
  const moved=(H,T)=>{
   if(!base||base.H===H&&base.T===T)return
   base=null;if(seen.local==='partial')found({local:'partial'})
  }
  async function read(route){
   check();enough(1);spent.push(now())
   const {status,headers={},body}=await transport(api+route,signal)
   check();learn(status,headers)
   if(status===403||status===429)halt()
   need(status===200)
   need(!headers['content-encoding']||headers['content-encoding']==='identity')
   const b=Buffer.from(body);total+=b.length
   need(b.length<=MAX&&total<=3*MAX);return parse(b)
  }
  async function proof(){
   check();need(!fenced)
   const localOnly=kind==='inspect'||kind==='absent'||!enabled
   const seed=saved??base,before=await inspect(seed,signal)
   check();found(before)
   if(localOnly)return answer(enabled?'unknown':'off',{fingerprint:kind==='absent'?before.fingerprint:undefined})
   let batch=saved
   if(saved){
    // Taken out first: a failed, malformed or superseded live proof leaves nothing to reuse.
    const old=kept;kept=null
    const rows=await read('/commits?per_page=1&page=1'),{H,T}=tip(rows)
    need(rows.length===1&&Array.isArray(rows[0].parents)&&rows[0].parents.every(p=>sha(p.sha)))
    moved(H,T);if(H!==saved.H||T!==saved.T){next=0;need(false)}
    kept=old
    if(kind==='pre')enough(1)
   }else if(before.lock||!valid)return answer(blocked()?'limited':'unknown')
   else if(kind==='check'&&fresh())batch=kept
   else{
    const old=kind==='check'&&kept&&now()<kept.until?kept:null
    if((kind==='check'&&now()<next)||blocked()||!slots(old?2:4))return answer('limited')
    const began=now()
    kept=null;next=began+30000
    batch=await publicBatch(read,all,(H,T)=>{
     moved(H,T);const same=old?.H===H&&old.T===T
     enough(same?1:3);return same?old:null
    })
    check();batch.until??=began+600000
    kept=base=batch;next=Math.min(next,batch.until)
   }
   check()
   const after=await inspect(batch,signal)
   check()
   if(!saved){
    const again=await inspect(seed,signal)
    check();steady(before,again)
    if(!before.fingerprint&&after.fingerprint){
     const verified=await inspect(batch,signal)
     check();steady(after,verified)
    }
   }else steady(before,after)
   const {local,I,fingerprint}=after
   found(after)
   if(!I||!batch.reachable.has(I))return answer('unknown')
   const equal=I===batch.H,missing=local==='missing'
   const label=id=>batch.labels.get(id)||id.slice(0,!equal&&I.slice(0,12)===batch.H.slice(0,12)?40:12)
   const labels={installedLabel:label(I),upstreamLabel:label(batch.H)}
   if(kind==='pre')return {I,fingerprint,local}
   if(equal&&!missing)return answer('current',labels)
   if(kind!=='check')return answer('unknown')
   if(!slots(2)||!room(2)||blocked())return answer('limited')
   const intent=equal?'repair':missing?'update-missing':'update',ticket=crypto.randomBytes(16).toString('hex')
   grant={intent,ticket,batch,epoch,I,fingerprint,expires:now()+300000}
   return answer(equal?'repair':'newer',{...labels,intent,ticket,expiresInMs:300000})
  }
  const timeout=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}))
  f.promise=Promise.race([proof(),timeout]).catch(()=>answer(halted?'limited':'failed')).finally(()=>{
   clearTimeout(timer);if(active===f)active=null;ctl.abort()
  })
  return watch(f,res)
 }
 async function action(body,res){
  const g=grant,first=!Object.keys(body).length
  const live=()=>!closed&&!fenced&&!res.destroyed
  if(!live()||(!first&&(!g||g.epoch!==epoch||body.ticket!==g.ticket||now()>=g.expires||
    (g.intent==='update'?Object.keys(body).length!==1:body.confirm!==true||Object.keys(body).length!==2))))return null
  const pre=await round(first?'absent':'pre',res,first?undefined:g.batch)
  if(!live()||!pre.fingerprint||(first?pre.local!=='absent':pre.I!==g.I||pre.fingerprint!==g.fingerprint||now()>=g.expires))return null
  callbacks.retire()
  let result,timer
  try{
   if(opts.skillInstaller){
    const expiry=new Promise(resolve=>{timer=setTimeout(()=>resolve({uncertain:true}),test.runnerMs??120000)})
    result=await Promise.race([opts.skillInstaller(source,pin),expiry])
   }else result=await runAdd(test.spawn,test.runnerMs,test.graceMs)
  }catch{result={ok:false}}finally{clearTimeout(timer)}
  fenced=!!result?.uncertain
  presence=none
  const failed={state:fenced?'uncertain':'failed',...none,epoch}
  if(closed)return failed
  if(fenced||res.destroyed){try{failed.catalog=callbacks.catalog()}catch{}return {...failed,...wait()}}
  const post=await round('post',res,first?undefined:g.batch)
  if(closed)return failed
  let catalog
  try{catalog=callbacks.catalog()}catch{return {...failed,...wait()}}
  const verified=post.state==='current'&&catalog.liveSkillMeta.fromLock&&
   catalog.installedSkills.length>0&&(!g||catalog.liveSkillMeta.liveCommit===g.batch.H)
  return {...(result?.ok&&verified?post:{...failed,local:post.local,sure:post.sure,state:result?.ok?'unverified':'failed'}),catalog,...wait()}
 }
 async function initial(){
  if(!valid||presence.local!=='unknown'||active||closed||fenced)return
  const ctl=new AbortController(),id=epoch,timer=setTimeout(()=>ctl.abort(),1000)
  try{
   const r=await inspect(null,ctl.signal)
   if(id===epoch&&!closed)presence={local:r.local,sure:r.sure===true}
  }catch{}finally{clearTimeout(timer)}
 }
 return {state,wait,initial,invalidate,round,action,get fenced(){return fenced},
  close(){closed=true;invalidate();return Promise.allSettled([...workers].map(w=>w.terminate()))}}
}
