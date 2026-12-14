import { desktopRelease } from './desktop-release.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { verifyUpdate } from '../../../scripts/release/artifacts.mjs';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSmoke } from './desktop-smoke.mjs';

if (process.platform !== 'darwin') throw new Error('需要在 macOS 上验证 DMG');
const local = process.argv.includes('--local');
const root = fileURLToPath(new URL('../', import.meta.url));
const stage = process.argv.includes('--stage');
if (stage && (!local || process.argv.includes('--signed'))) throw new Error('待签名检查仅适用于 --local 且不可与 --signed 同用');
const info = desktopRelease();
const { version } = info;
const out = path.join(root, '../../dist', stage ? 'unsigned' : '');
const bundle = path.join(root, 'src-tauri/target/aarch64-apple-darwin/release/bundle');
const dmg = stage ? path.join(out, info.other) : path.join(bundle, 'dmg', `轻饮_${version}_aarch64.dmg`);
const run = (file, args) => execFileSync(file, args, { stdio: 'inherit' });

function checkArchive(executable) {
  const archive = stage ? path.join(out, info.updater) : path.join(bundle, 'macos', '轻饮.app.tar.gz');
  if (!stage) verifyUpdate(archive, info);
  const binary = execFileSync('/usr/bin/tar', ['-xOf', archive, '轻饮.app/Contents/MacOS/qingyin'], { maxBuffer: 100 * 1024 * 1024 });
  if (!readFileSync(executable).equals(binary)) throw new Error('更新归档与 DMG 中的应用程序不一致');
  console.log('Mac 更新归档与 DMG 内程序一致性验证通过');
}

run('/usr/bin/hdiutil', ['verify', dmg]);
const mount = mkdtempSync(path.join(tmpdir(), 'qingyin-dmg-'));
try {
  run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg]);
  try {
    const app = path.join(mount, '轻饮.app');
    const executable = path.join(app, 'Contents/MacOS/qingyin');
    if (readlinkSync(path.join(mount, 'Applications')) !== '/Applications') throw new Error('缺少正确的应用程序快捷方式');
    const architectures = execFileSync('/usr/bin/lipo', ['-archs', executable], { encoding: 'utf8' }).trim().split(/\s+/);
    if (architectures.length !== 1 || architectures[0] !== 'arm64') throw new Error('Mac 映像必须只包含 arm64 程序');
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
    if (stage || !local || process.argv.includes('--signed')) checkArchive(executable);
    if (!local) {
      run('/usr/bin/xcrun', ['stapler', 'validate', app]);
      run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose', app]);
    }
    // 直接运行只读映像内的应用，确保检查的是即将交付的文件。
    runSmoke(executable);
    runSmoke(executable, { relaunch: true });
  } finally {
    run('/usr/bin/hdiutil', ['detach', mount]);
  }
} finally {
  // 只移除空挂载点，卸载失败时绝不递归处理卷内文件。
  try { rmdirSync(mount); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
if (local && !stage) {
  const name = `qingyin-${version}-macos-arm64-local.dmg`;
  mkdirSync(out, { recursive: true });
  const copy = path.join(out, name);
  copyFileSync(dmg, copy);
  const hash = createHash('sha256').update(readFileSync(copy)).digest('hex');
  writeFileSync(copy + '.sha256', `${hash}  ${name}\n`);
  console.log(`本地测试版已验证，未经 Apple 公证，不用于正式发布。文件位于 ${copy}`);
}
