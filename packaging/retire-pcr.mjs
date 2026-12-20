import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

const digest = text => createHash('sha256').update(text).digest('hex');
function inside(parent, child) {
  const r = path.relative(parent, child);
  return !path.isAbsolute(r) && r !== '..' && !r.startsWith('..' + path.sep);
}

// Offline setup only. Never follow a cache junction or recurse. The file name
// was derived from the original absolute path (later case-folded on Windows).
export async function retirePcrFiles(data, roots) {
  const dir = path.join(data, 'pcr-cache');
  const st = await fs.lstat(dir).catch(e => { if(e.code !== 'ENOENT')throw e; });
  if (!st || !st.isDirectory() || st.isSymbolicLink()) return 0;
  const real = await fs.realpath(dir);
  for(const root of roots) {
    const media = await fs.realpath(root);
    if(inside(real, media) || inside(media, real)) return 0;
  }
  let count = 0;
  for (const name of await fs.readdir(dir)) {
    if (!/^[a-f0-9]{64}\.json(?:\.[a-f0-9-]{36}\.tmp)?$/.test(name)) continue;
    const file = path.join(dir, name);
    const info = await fs.lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) continue;
    const handle = await fs.open(file, 'r');
    let source;
    try {
      const buf = Buffer.alloc(4096);
      const {bytesRead} = await handle.read(buf,0,buf.length,0);
      const header = buf.toString('utf8',0,bytesRead);
      const end = header.indexOf(',"data":"');
      if (end < 0) continue;
      let entry;
      try {entry = JSON.parse(header.slice(0,end)+'}');} catch {continue;}
      if (entry.version !== 1 || !/^\d+:\d+(?:\.\d+)?$/.test(entry.key) ||
          typeof entry.source !== 'string' || !path.isAbsolute(entry.source)) continue;
      source = entry.source;
    } finally { await handle.close(); }
    if (![digest(source),digest(source.toLowerCase())].includes(name.slice(0,64))) continue;
    await fs.unlink(file);
    count++;
  }
  await fs.rmdir(dir).catch(e => {if(e.code !== 'ENOTEMPTY')throw e;});
  return count;
}
