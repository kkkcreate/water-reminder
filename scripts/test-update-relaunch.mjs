import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 仅在冒烟测试的独立目录模拟旧版本，不修改真实用户的版本状态或饮水记录。
const directory=path.join(tmpdir(),'qingyin-rust-smoke');
mkdirSync(directory,{recursive:true});
const file=path.join(directory,'last-version.txt');
const previous=existsSync(file)?readFileSync(file):null;
const {version}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
writeFileSync(file,'0.0.0');
try {
 const executable=fileURLToPath(new URL(`../dist/qingyin-${version}.exe`,import.meta.url));
 await new Promise((resolve,reject)=>{
  const child=spawn(executable,['--smoke-test','--autostart','--expect-update-visible'],{windowsHide:true,stdio:'inherit'});
  child.on('error',reject);
  child.on('exit',code=>code===0?resolve():reject(Error(`更新后启动检查失败：${code}`)));
 });
 console.log('更新后启动检查通过：沿用开机启动参数时，升级后的原生主窗口仍会显示。');
} finally {
 if(previous===null)unlinkSync(file);else writeFileSync(file,previous);
}
