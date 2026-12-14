import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {probe} from './probe.mjs';
import {checkOutput,cmpKey} from './paths.mjs';

export const observationBytes = doc => Buffer.from(JSON.stringify(doc,null,2)+'\n');
export function runProbe(opts) {
  const r=probe(opts);
  if (r.schemaErrors.length) return {error:{status:'ERROR',exitCode:70,findings:[{code:'E00.observations-schema',class:'ERROR',message:r.schemaErrors.slice(0,3).join('; ').slice(0,400)}]}};
  return r;
}

// Never open the destination for writing. The only publication operation is the sibling rename.
export function writeAtomic(out,doc,orcaHome){
  const dir=path.dirname(out),tmp=path.join(dir,'.gmmp-'+crypto.randomUUID()+'.tmp');
  let created=false,id;
  try{
    const bytes=observationBytes(doc);
    fs.mkdirSync(dir,{recursive:true});
    const check=p=>{const target=checkOutput(p,{orcaHome});if(target.error||cmpKey(target.path)!==cmpKey(p))throw Error();};
    check(tmp);check(out);
    const fd=fs.openSync(tmp,'wx',0o600);
    created=true;
    try{
      id=fs.fstatSync(fd,{bigint:true});
      fs.writeFileSync(fd,bytes);
      fs.fsyncSync(fd);
      if(fs.fstatSync(fd).size!==bytes.length)throw Error();
    }finally{fs.closeSync(fd);}
    check(out);
    const s=fs.lstatSync(tmp,{bigint:true});
    if(!s.isFile()||s.dev!==id.dev||s.ino!==id.ino)throw Error();
    fs.renameSync(tmp,out);
    return null;
  }catch{
    // A failed first fstat leaves an unverified sibling. Never unlink it by name alone.
    let kept=created&&!id;
    if(id)try{
      const s=fs.lstatSync(tmp,{bigint:true});
      if(s.isFile()&&s.dev===id.dev&&s.ino===id.ino)fs.unlinkSync(tmp);
      else kept=true;
    }catch(e){kept=e.code!=='ENOENT';}
    return {status:'ERROR',exitCode:70,findings:[{class:'ERROR',code:'E42.io-error',message:kept?'output failed, temporary file kept':'could not replace observations'}]};
  }
}
