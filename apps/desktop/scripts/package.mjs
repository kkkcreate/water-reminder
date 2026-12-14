import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { desktopRelease } from './desktop-release.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, '../../dist');
const { version, tag } = desktopRelease();
const target = process.argv[2] || '';
const mac = process.platform === 'darwin';
if (mac && target !== 'aarch64-apple-darwin') throw new Error('Mac 正式版请使用 pnpm build:mac 构建 arm64 安装包');
if (!mac && target) throw new Error('不支持的构建目标');
const release = path.join(root, 'src-tauri', 'target', target, 'release');
const sources = [];
if (mac) {
  const prefix = `qingyin-${version}-macos-arm64`;
  const archive = path.join(release, 'bundle', 'macos', '轻饮.app.tar.gz');
  sources.push(
    [path.join(release, 'bundle', 'dmg', `轻饮_${version}_aarch64.dmg`), prefix + '.dmg'],
    [archive, prefix + '.app.tar.gz'],
    [archive + '.sig', prefix + '.app.tar.gz.sig']
  );
} else {
  const installers = path.join(release, 'bundle', 'msi');
  const files = (await readdir(installers)).filter(file => file.endsWith('.msi') && file.includes(`_${version}_x64_`));
  if (files.length !== 1) throw new Error('未找到唯一的当前版本 Windows x64 安装包');
  const msi = path.join(installers, files[0]);
  const name = `qingyin-${version}-windows-x64.msi`;
  sources.push([path.join(release, 'qingyin.exe'), `qingyin-${version}.exe`], [msi, name], [msi + '.sig', name + '.sig']);
  await mkdir(output, { recursive: true });
  await copyFile(msi, path.join(output, files[0]));
}
const sums = [];
for (const [file, name] of sources) {
  const data = await readFile(file);
  if (!data.length) throw new Error('发布文件为空 ' + name);
  sums.push(`${createHash('sha256').update(data).digest('hex')}  ${name}`);
}
await mkdir(output, { recursive: true });
for (const [file, name] of sources) await copyFile(file, path.join(output, name));
await writeFile(path.join(output, `SHA256SUMS-${tag}.txt`), sums.join('\n') + '\n');
console.log(`${tag} 的发布附件已整理至 dist/`);
