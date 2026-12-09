import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source=fileURLToPath(new URL('../src/',import.meta.url));
const destination=path.resolve(process.argv[2] || '../water-reminder-server/web');
async function copy(from,to){
  await mkdir(to,{recursive:true});
  for(const entry of await readdir(from,{withFileTypes:true})){
    const a=path.join(from,entry.name),b=path.join(to,entry.name);
    if(entry.isDirectory())await copy(a,b);else await copyFile(a,b);
  }
}
await copy(source,destination);
console.log(`网页资源已同步到 ${destination}`);
