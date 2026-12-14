import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { desktopRelease } from './desktop-release.mjs';
import { finalize } from '../../../scripts/release/artifacts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const info = desktopRelease();
const { version, tag } = info;
const stage = process.argv.includes('--stage');
const output = path.join(root, '../../dist', stage ? 'unsigned' : '');
const target = process.argv.slice(2).find(arg => arg !== '--stage') || '';
const mac = process.platform === 'darwin';
if (mac && target !== 'aarch64-apple-darwin') throw new Error('需要指定 Mac arm64 构建目标');
if (!mac && target) throw new Error('不支持的构建目标');
const release = path.join(root, 'src-tauri', 'target', target, 'release');
const bundle = path.join(release, 'bundle');
const archive = path.join(output, info.updater);
await mkdir(output, { recursive: true });
let original;
if (mac) {
  const app = path.join(bundle, 'macos');
  original = path.join(app, '轻饮.app.tar.gz');
  await copyFile(path.join(bundle, 'dmg', `轻饮_${version}_aarch64.dmg`), path.join(output, info.other));
  if (stage) {
    // 云端原生构建没有更新私钥。归档保留应用的执行权限和符号链接，签名由独立任务生成。
    execFileSync('/usr/bin/tar', ['-czf', archive, '-C', app, '轻饮.app'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' }
    });
  }
} else {
  const installers = path.join(bundle, 'msi');
  const files = (await readdir(installers)).filter(file => file.endsWith('.msi') && file.includes(`_${version}_x64_`));
  if (files.length !== 1) throw new Error('未找到唯一的当前版本 Windows x64 安装包');
  original = path.join(installers, files[0]);
  await copyFile(path.join(release, 'qingyin.exe'), path.join(output, info.other));
  if (!stage) await copyFile(original, path.join(output, files[0]));
}
if (!stage || !mac) await copyFile(original, archive);
if (!stage) {
  await copyFile(original + '.sig', path.join(output, info.signature));
  finalize(output, info);
}
console.log(`${tag} 的${stage ? '待签名文件已整理至 dist/unsigned/' : '发布附件已整理至 dist/'}`);
