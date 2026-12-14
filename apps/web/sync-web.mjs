import { cp, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import client from './build.cjs';

const target=process.argv.slice(2).find(arg=>arg!=='--');
const destination=path.resolve(target||'../water-reminder-server/web');
const source=client.build();
const {version}=JSON.parse(await readFile(new URL('./package.json',import.meta.url),'utf8'));
const index=await readFile(path.join(source,'index.html'),'utf8');
if(!index.includes(`<meta name="qingyin-version" content="${version}">`))throw new Error('网页内置版本必须与发布版本一致。');
await cp(source,destination,{recursive:true});
// 网页资源使用内容摘要，更新后避免命中旧版本的 CDN 缓存。
for (const name of ['index.html','admin.html']) {
  let html;
  try { html=await readFile(path.join(destination,name),'utf8'); }
  catch (error) {
    if(name==='admin.html'&&error.code==='ENOENT')continue;
    throw error;
  }
  const refs=[...html.matchAll(/(?:src|href)="((?:js|styles)\/[^"?]+)(\?[^"\s]*)?"/g)];
  for (const [,ref,query=''] of refs) {
    const hash=createHash('sha256').update(await readFile(path.join(destination,ref))).digest('hex').slice(0,12);
    html=html.replaceAll(`"${ref}${query}"`,`"${ref}?v=${hash}"`);
  }
  await writeFile(path.join(destination,name),html);
}
console.log(`网页资源已同步到 ${destination}`);
