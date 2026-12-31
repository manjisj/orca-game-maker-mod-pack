// The verified PLAYBOOK feeds this file as a Buffer to node --input-type=commonjs -.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
function verify(root, expected) {
  const must = ok => { if (!ok) throw Error('GM3.pack'); };
  must(path.isAbsolute(root) && !/^(?:\\\\|\/\/)|[\x00-\x1f]/.test(root) &&
    path.resolve(root) === root && fs.realpathSync.native(root) === root);
  const files = new Map();
  function walk(dir, prefix) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir,name), stat = fs.lstatSync(full);
      must(!stat.isSymbolicLink() && !/[\\:\x00-\x1f]/.test(name));
      if (stat.isDirectory()) walk(full,prefix+name+'/');
      else {
        must(stat.isFile() && stat.nlink === 1);
        files.set(prefix+name,full);
      }
    }
  }
  walk(root,'');
  const raw = fs.readFileSync(files.get('manifest.json'),'utf8'), m = JSON.parse(raw);
  must(JSON.stringify(m,null,2)+'\n' === raw && m.tool === 'gmmp-v3' && m.version === '3.8.1' &&
    ['ACCEPTED release','UNACCEPTED candidate'].includes(m.status) && Array.isArray(m.files) &&
    m.fileCount === m.files.length && files.size === m.fileCount + 1);
  files.delete('manifest.json');
  const hash = b => crypto.createHash('sha256').update(b).digest('hex');
  let boot, tree = '';
  for (const f of m.files) {
    must(typeof f.path === 'string' && files.has(f.path));
    const b = fs.readFileSync(files.get(f.path));
    must(b.length === f.bytes && hash(b) === f.sha256);
    files.delete(f.path);
    tree += f.path+'\0'+f.sha256+'\n';
    if (f.path === 'tools/gm3-dispatch.mjs') boot = f.sha256;
  }
  must(boot && !files.size && hash(tree) === m.treeSha256 && (!expected || expected === m.treeSha256));
  return { pin: [Buffer.from(root).toString('base64url'),m.treeSha256,boot].join(' '), status:m.status };
}

const load = (root, file) => import(require('node:url').pathToFileURL(path.join(root,file)).href);
// What the trusted Orca program prints, without a shell. Throws when the program is not an absolute local file or the command fails.
function orca(argv, options) {
  const exe = process.env.ORCA_CLI_COMMAND;
  if (!(exe && path.isAbsolute(exe) && !/^(\\\\|\/\/)/.test(exe) && fs.realpathSync.native(exe)===exe &&
    (process.platform!=='win32' || /\.exe$/i.test(exe)) && fs.statSync(exe).isFile())) throw Error('orca');
  const out = require('node:child_process').spawnSync(exe,argv,{timeout:60000,maxBuffer:8388608,...options,encoding:'utf8',windowsHide:true,shell:false});
  if (out.error || out.signal || out.status!==0) throw Error('orca');
  return out.stdout;
}

// parallel DIR [1-3] [--run RUN]: DIR is the checkpoint folder. Saves the level when given, then reports which providers may take another card.
// v3.8.0: a level is saved with its time (setAt), and the later choice counts, the one said here or the one from the panel. The numbers and the providers
// that are switched off come from the runtime settings in the user's own .orca folder.
// v3.8.1: maxConcurrent is the number of cards that may run at once at this level (null: no cap). With --run the cards of that run are counted as well, and
// a count that is not certain allows no new card. "run" of the operator checks the same again right before a new card is sent. Nothing here stops work.
async function parallel(root, name, level, run) {
  const {PARALLEL_FILE,parallelQuota,parallelCardDecision} = await load(root,'tools/lib/gm3-page.mjs');
  const {resolveRuntime} = await load(root,'tools/lib/mode-runtime.mjs');
  const block = reason => ({status:'BLOCK',reason,message:'병렬 단계를 확인하지 못했습니다. 새 병렬 작업만 보류하고 진행 중인 작업은 그대로 두세요. / Parallel level not confirmed. Hold new parallel cards only and leave running work alone.'});
  let dir, now, settings;
  try { // nothing on disk is touched before the name is known to stay inside the project
    if (typeof name!=='string' || !name || /[\x00-\x1f]|^(?:\\\\|\/\/)/.test(name)) throw 0;
    const base = fs.realpathSync.native(process.cwd());
    dir = path.resolve(base,name);
    const from = path.relative(base,dir);
    if (/^(?:\\\\|\/\/)/.test(dir) || path.isAbsolute(from) || from==='..' || from.startsWith('..'+path.sep) || from.includes(':') || path.basename(dir)!=='cards') throw 0;
    if (fs.realpathSync.native(dir)!==dir || !fs.lstatSync(dir).isDirectory()) throw 0;
  } catch { return block('GM3.parallel-dir'); }
  const file = path.join(dir,PARALLEL_FILE), tmp = file+'.'+crypto.randomUUID();
  try {
    const state = fs.lstatSync(file,{throwIfNoEntry:false});
    if (state && !(state.isFile() && state.nlink===1)) throw 0;
    if (level) {
      try {
        fs.writeFileSync(tmp,JSON.stringify({level:Number(level),setAt:new Date().toISOString()})+'\n',{flag:'wx',flush:true});
        fs.renameSync(tmp,file);
      } catch (e) { try { fs.unlinkSync(tmp); } catch { /* not written */ } throw e; }
    } else if (state && state.size>1024) throw 0;
    settings = resolveRuntime({orcaHome:path.join(require('node:os').homedir(),'.orca'),modeId:'gm3',parallelText:level || state ? fs.readFileSync(file,'utf8') : null});
    now = settings.values.parallel.activeLevel;
    if (now===null) throw 0;
  } catch { return block('GM3.parallel-level'); }
  if (settings.hold) return {status:'BLOCK',reason:'GM3.settings-hold',settings:settings.status,why:settings.reason,message:settings.message,level:now};
  try {
    const limits = JSON.parse(orca(['account','list','--json'])).result.rateLimits;
    if (!limits || typeof limits!=='object' || Array.isArray(limits)) throw 0;
    const {levels,maxConcurrent} = settings.values.parallel;
    let count = {};
    if (run) {
      let activeCards = null;
      try { activeCards = (await load(root,'tools/lib/gm3-collect.mjs')).activeCardsOf(run,args => orca(args,{timeout:10000})).length; } catch { /* not certain */ }
      count = {activeCards,...parallelCardDecision({activeCards,maxConcurrent:maxConcurrent[now]})};
    }
    return {status:'parallel',level:now,maxConcurrent:maxConcurrent[now],...count,providers:parallelQuota(limits,now,{levels,off:settings.providersOff}),
      ...(settings.status==='ok' ? {source:settings.parallelSource,levels,maxConcurrents:maxConcurrent} : {})};
  } catch { return {...block('GM3.parallel-read'),level:now}; }
}
// v3.8.0: after a dispatch is verified, writes down that this session has the mode, when the pack has the module for it (tools/lib/session-register.mjs).
// It runs after everything is sent and recorded. Whatever happens here is at most a warning beside the answer: the status, the exit code and the
// dispatch record stay as they are.
async function sessionWarning(root, request, answer) {
  const file = path.join(root,'tools/lib/session-register.mjs');
  if (!['verified','continued-reference'].includes(answer.status) || !fs.existsSync(file)) return null;
  let note = null;
  try {
    const modeDir = path.resolve(JSON.parse(fs.readFileSync(request,'utf8')).modeDir);
    note = await (await load(root,'tools/lib/session-register.mjs')).registerModeSession({orcaHome:path.dirname(modeDir),modeId:'gm3',modeDir,source:'dispatch',runOrca:orca});
    if (note.ok===true) return null;
  } catch { /* the same as a refusal */ }
  const {reason,message} = note?.warning ?? {};
  return typeof reason==='string' && typeof message==='string' ? {reason,message} :
    {reason:'internal',message:'이 세션의 모드 기록을 남기지 못했습니다. 배정은 그대로 진행됩니다. / This session was not recorded. The dispatch goes on.'};
}
async function main() {
  const [encoded,tree,verb,request,...extra] = process.argv.slice(2);
  const wants = verb==='parallel' ? /^(?:([1-3])(?: |$))?(?:--run (run_[A-Za-z0-9_-]{1,120}))?$/.exec(extra.join(' ')) : null;
  if (process.argv[1] !== '-' || (verb==='parallel' ? !wants || extra.length!==(wants[1] ? 1 : 0)+(wants[2] ? 2 : 0) : extra.length) || !['check','help','run','reconcile','parallel'].includes(verb) ||
      (verb==='help' ? request!==undefined : !request) || !/^[a-f0-9]{64}$/.test(tree)) throw Error('argv');
  const root = Buffer.from(encoded,'base64url').toString();
  if (Buffer.from(root).toString('base64url') !== encoded) throw Error('encoding');
  const info = verify(root,tree);
  const answer = verb==='parallel' ? await parallel(root,request,wants[1],wants[2]) : (await load(root,'tools/lib/gm3-operator.mjs')).operator(verb,request,info);
  const warning = await sessionWarning(root,request,answer);
  console.log(JSON.stringify(warning ? {...answer,sessionWarning:warning} : answer));
  if (!['HELP','verified','eligible','continued-reference','imported','parallel'].includes(answer.status)) process.exitCode=2;
}
main().catch(()=>{
  console.log(JSON.stringify({status:'BLOCK',reason:'GM3.bootstrap',message:'승인된 배포본 위치와 무결성, 실행 인수를 확인하세요.'}));
  process.exitCode=3;
});
