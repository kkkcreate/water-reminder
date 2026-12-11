import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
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
const {version}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const index=await readFile(path.join(source,'index.html'),'utf8');
if(!index.includes(`<meta name="qingyin-version" content="${version}">`))throw new Error('网页内置版本必须与发布版本一致。');
await copy(source,destination);
// 网页资源使用内容摘要，更新后避免命中旧版本的 CDN 缓存。
for (const name of ['index.html','reminder.html','admin.html']) {
  let html=await readFile(path.join(destination,name),'utf8');
  const refs=[...html.matchAll(/(?:src|href)="((?:js|styles)\/[^"?]+)(\?[^"\s]*)?"/g)];
  for (const [,ref,query=''] of refs) {
    const hash=createHash('sha256').update(await readFile(path.join(destination,ref))).digest('hex').slice(0,12);
    html=html.replaceAll(`"${ref}${query}"`,`"${ref}?v=${hash}"`);
  }
  await writeFile(path.join(destination,name),html);
}
console.log(`网页资源已同步到 ${destination}`);
