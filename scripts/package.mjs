import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'dist');
const release = path.join(root, 'src-tauri', 'target', 'release');
const installers = path.join(release, 'bundle', 'msi');
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const files = (await readdir(installers)).filter(file => file.endsWith('.msi') && file.includes(`_${version}_`));
if (!files.length) throw new Error('未找到 MSI 安装包，请先完成 Tauri 构建。');
await mkdir(output, { recursive: true });
await copyFile(path.join(release, 'qingyin.exe'), path.join(output, `qingyin-${version}.exe`));
for (const file of files) await copyFile(path.join(installers, file), path.join(output, file));
console.log('发布文件已整理至 dist/');
