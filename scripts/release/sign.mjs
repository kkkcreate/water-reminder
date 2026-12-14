import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { artifactNames, finalize, verifyUpdate } from './artifacts.mjs';

const { MODE: mode, PLATFORM: platform, VERSION: version, PUBLIC_KEY: pubkey } = process.env;
const release = { ...artifactNames(platform, version), version, pubkey };
const temp = mkdtempSync(join(tmpdir(), 'qingyin-sign-'));

// 只执行已校验的官方签名程序，禁止命令行携带私钥或回显签名工具的原始错误。
function signer(args, env = {}) {
  try {
    execFileSync(process.env.SIGNER, ['signer', ...args], {
      cwd: temp, stdio: 'ignore', timeout: 60000,
      env: { PATH: process.env.PATH, HOME: temp, ...env }
    });
  } catch {
    throw new Error('Tauri 签名命令失败，请检查工具版本、环境私钥和口令');
  }
}

try {
  let key = process.env.TAURI_SIGNING_PRIVATE_KEY;
  let password = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD || '';
  if (mode === 'rehearse') {
    const path = join(temp, 'rehearsal.key');
    signer(['generate', '--ci', '-w', path]);
    key = readFileSync(path, 'utf8').trim();
    password = '';
    release.pubkey = readFileSync(path + '.pub', 'utf8').trim();
  } else if (!['publish', 'verify-key'].includes(mode) || !key) {
    throw new Error('缺少当前平台的正式更新密钥或操作无效');
  }
  const probe = mode === 'verify-key';
  const directory = join(process.cwd(), 'unsigned');
  const archive = probe ? join(temp, 'challenge') : join(directory, release.updater);
  if (probe) writeFileSync(archive, randomBytes(64));
  signer(['sign', '--app-version', version, archive], {
    TAURI_SIGNING_PRIVATE_KEY: key.trim(),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password
  });
  if (probe) verifyUpdate(archive, release);
  else finalize(directory, release);
  console.log(platform, version, mode === 'rehearse' ? '临时签名演练通过' : '原更新公钥和签名版本验证通过');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
