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
  must(JSON.stringify(m,null,2)+'\n' === raw && m.tool === 'gmmp-v3' && m.version === '3.7.5' &&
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

async function main() {
  const [encoded,tree,verb,request,...extra] = process.argv.slice(2);
  if (process.argv[1] !== '-' || extra.length || !['check','help','run','reconcile'].includes(verb) ||
      (verb==='help' ? request!==undefined : !request) || !/^[a-f0-9]{64}$/.test(tree)) throw Error('argv');
  const root = Buffer.from(encoded,'base64url').toString();
  if (Buffer.from(root).toString('base64url') !== encoded) throw Error('encoding');
  const info = verify(root,tree);
  const url = require('node:url').pathToFileURL(path.join(root,'tools/lib/gm3-operator.mjs'));
  const {operator} = await import(url.href);
  const answer = operator(verb,request,info);
  console.log(JSON.stringify(answer));
  if (!['HELP','verified','eligible','continued-reference','imported'].includes(answer.status)) process.exitCode=2;
}
main().catch(()=>{
  console.log(JSON.stringify({status:'BLOCK',reason:'GM3.bootstrap',message:'승인된 배포본 위치와 무결성, 실행 인수를 확인하세요.'}));
  process.exitCode=3;
});
