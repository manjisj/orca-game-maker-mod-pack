import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TOOL_ROOT } from './paths.mjs';

// The stdin bootstrap must verify before loading any pack module. Test the copies for parity.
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
  must(JSON.stringify(m,null,2)+'\n' === raw && m.tool === 'gmmp-v3' && m.version === '3.7.6' &&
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

/** v3.7.6 setup check, read-only: 'accepted', 'candidate', 'source' (a checkout without a manifest: gm3 stays UNBOUND) or 'damaged'. The same check as dispatch. */
export function packStatus(root = TOOL_ROOT) {
  try {
    const real = fs.realpathSync.native(root);
    if (!fs.existsSync(path.join(real,'manifest.json'))) return fs.existsSync(path.join(real,'design/CONTRACTS.md')) ? 'source' : 'damaged';
    return verify(real).status === 'ACCEPTED release' ? 'accepted' : 'candidate';
  } catch { return 'damaged'; }
}
export function planPin(modeDir, playbook) {
  const root = fs.realpathSync.native(TOOL_ROOT);
  const file = path.join(root,'manifest.json');
  try { fs.lstatSync(file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    for (const name of ['test/e12.test.mjs','design/CONTRACTS.md']) {
      const p = path.join(root,name);
      if (fs.realpathSync.native(p) !== p || !fs.lstatSync(p).isFile()) throw Error('GM3.source');
    }
    const prior = path.resolve(modeDir,'PLAYBOOK.md');
    let exists = true;
    try { fs.lstatSync(prior); } catch (e) { if (e.code !== 'ENOENT') throw e; exists=false; }
    if (exists) {
      if (!fs.lstatSync(prior).isFile() || fs.realpathSync.native(prior) !== prior) throw Error('GM3.prior');
      const text = fs.readFileSync(prior,'utf8');
      const pins = text.split(/\r?\n/).filter(x=>x.includes('GM3PIN'));
      if (pins.length ? pins.length!==1 || pins[0]!=='GM3PIN UNBOUND' :
          !text.includes('orca orchestration worker-start') || text.includes('gm3-dispatch.mjs')) throw Error('GM3.downgrade');
    }
    return 'UNBOUND';
  }
  const {pin} = verify(root);
  if (playbook !== fs.readFileSync(path.join(root,'payload/PLAYBOOK.md'),'utf8').replace(/\r\n/g,'\n')) throw Error('GM3.template');
  return pin;
}
