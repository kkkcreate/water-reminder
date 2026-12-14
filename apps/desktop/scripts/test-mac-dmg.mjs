import { desktopRelease } from './desktop-release.mjs';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSmoke } from './desktop-smoke.mjs';

if (process.platform !== 'darwin') throw new Error('需要在 macOS 上验证 DMG');
const local = process.argv.includes('--local');
const root = fileURLToPath(new URL('../', import.meta.url));
const { version, pubkey } = desktopRelease();
const bundle = path.join(root, 'src-tauri/target/aarch64-apple-darwin/release/bundle');
const dmg = path.join(bundle, 'dmg', `轻饮_${version}_aarch64.dmg`);
const run = (file, args) => execFileSync(file, args, { stdio: 'inherit' });

function verifyUpdate(executable) {
  // 发布前用应用内置的 Mac 公钥检查归档和签名中的版本，避免误用其他系统的密钥。
  const archive = path.join(bundle, 'macos', '轻饮.app.tar.gz');
  const decodeLines = text => Buffer.from(text, 'base64').toString('utf8').trim().split(/\r?\n/);
  const key = Buffer.from(decodeLines(pubkey)[1], 'base64');
  const [, encoded, comment, global] = decodeLines(readFileSync(archive + '.sig', 'utf8'));
  const signature = Buffer.from(encoded, 'base64');
  if (key.length !== 42 || signature.length !== 74 || signature.toString('ascii', 0, 2) !== 'ED' ||
      !signature.subarray(2, 10).equals(key.subarray(2, 10)) || !comment.startsWith('trusted comment: ')) {
    throw new Error('更新签名格式或公钥不匹配');
  }
  const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key.subarray(10).toString('base64url') }, format: 'jwk' });
  const trusted = comment.slice('trusted comment: '.length);
  const digest = createHash('blake2b512').update(readFileSync(archive)).digest();
  const signedComment = Buffer.concat([signature.subarray(10), Buffer.from(trusted)]);
  if (!verify(null, digest, publicKey, signature.subarray(10)) ||
      !verify(null, signedComment, publicKey, Buffer.from(global, 'base64')) ||
      !trusted.split('\t').includes('version:' + version)) throw new Error('Mac 更新归档签名或版本校验失败');
  const binary = execFileSync('/usr/bin/tar', ['-xOf', archive, '轻饮.app/Contents/MacOS/qingyin'], { maxBuffer: 100 * 1024 * 1024 });
  if (!readFileSync(executable).equals(binary)) throw new Error('更新归档与 DMG 中的应用程序不一致');
  console.log('Mac 更新归档签名、签名版本和 DMG 内程序一致性验证通过');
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
    if (!local || process.argv.includes('--signed')) verifyUpdate(executable);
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
if (local) {
  const out = path.join(root, '../../dist');
  const name = `qingyin-${version}-macos-arm64-local.dmg`;
  mkdirSync(out, { recursive: true });
  const copy = path.join(out, name);
  copyFileSync(dmg, copy);
  const hash = createHash('sha256').update(readFileSync(copy)).digest('hex');
  writeFileSync(copy + '.sha256', `${hash}  ${name}\n`);
  console.log(`本地测试版已验证，未经 Apple 公证，不用于正式发布。文件位于 ${copy}`);
}
