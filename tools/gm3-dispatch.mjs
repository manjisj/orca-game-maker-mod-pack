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
  must(JSON.stringify(m,null,2)+'\n' === raw && m.tool === 'gmmp-v3' && m.version === '3.7.7' &&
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

// parallel DIR [1-3]: DIR is the checkpoint folder. Saves the level when given, then reports which providers may take another card.
async function parallel(root, name, level) {
  const {PARALLEL_FILE,parallelLevel,parallelQuota} = await import(require('node:url').pathToFileURL(path.join(root,'tools/lib/gm3-page.mjs')).href);
  const block = reason => ({status:'BLOCK',reason,message:'병렬 단계를 확인하지 못했습니다. 새 병렬 작업만 보류하고 진행 중인 작업은 그대로 두세요. / Parallel level not confirmed. Hold new parallel cards only and leave running work alone.'});
  let dir, now;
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
        fs.writeFileSync(tmp,JSON.stringify({level:Number(level)})+'\n',{flag:'wx',flush:true});
        fs.renameSync(tmp,file);
      } catch (e) { try { fs.unlinkSync(tmp); } catch { /* not written */ } throw e; }
    } else if (state && state.size>1024) throw 0;
    now = parallelLevel(level || state ? fs.readFileSync(file,'utf8') : null);
  } catch { return block('GM3.parallel-level'); }
  try {
    const exe = process.env.ORCA_CLI_COMMAND;
    if (!(exe && path.isAbsolute(exe) && !/^(\\\\|\/\/)/.test(exe) && fs.realpathSync.native(exe)===exe &&
      (process.platform!=='win32' || /\.exe$/i.test(exe)) && fs.statSync(exe).isFile())) throw 0;
    const out = require('node:child_process').spawnSync(exe,['account','list','--json'],{encoding:'utf8',windowsHide:true,shell:false,timeout:60000,maxBuffer:8388608});
    if (out.error || out.signal || out.status!==0) throw 0;
    const limits = JSON.parse(out.stdout).result.rateLimits;
    if (!limits || typeof limits!=='object' || Array.isArray(limits)) throw 0;
    return {status:'parallel',level:now,providers:parallelQuota(limits,now)};
  } catch { return {...block('GM3.parallel-read'),level:now}; }
}
async function main() {
  const [encoded,tree,verb,request,...extra] = process.argv.slice(2);
  if (process.argv[1] !== '-' || (verb==='parallel' ? extra.length>1 || extra.some(x=>!/^[1-3]$/.test(x)) : extra.length) || !['check','help','run','reconcile','parallel'].includes(verb) ||
      (verb==='help' ? request!==undefined : !request) || !/^[a-f0-9]{64}$/.test(tree)) throw Error('argv');
  const root = Buffer.from(encoded,'base64url').toString();
  if (Buffer.from(root).toString('base64url') !== encoded) throw Error('encoding');
  const info = verify(root,tree);
  const url = require('node:url').pathToFileURL(path.join(root,'tools/lib/gm3-operator.mjs'));
  const answer = verb==='parallel' ? await parallel(root,request,extra[0]) : (await import(url.href)).operator(verb,request,info);
  console.log(JSON.stringify(answer));
  if (!['HELP','verified','eligible','continued-reference','imported','parallel'].includes(answer.status)) process.exitCode=2;
}
main().catch(()=>{
  console.log(JSON.stringify({status:'BLOCK',reason:'GM3.bootstrap',message:'승인된 배포본 위치와 무결성, 실행 인수를 확인하세요.'}));
  process.exitCode=3;
});
