import { execFileSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopRelease } from '../../apps/desktop/scripts/desktop-release.mjs';
import { api, checkVersion, publish } from './github.mjs';

export async function checkMacRelease(request, info, commit) {
  if (info.platform !== 'macos' || !/^[a-f0-9]{40}$/.test(commit) ||
      (await request('/git/ref/heads/main')).object.sha !== commit) {
    throw new Error('请使用已推送到 main 的最新 Mac 版本');
  }
  await checkVersion(request, info, info.version);
  const releases = await request('/releases?per_page=100');
  if (releases.some(release => release.tag_name === info.tag)) throw new Error('已有同版本草稿或正式版本，请先核对');
  const runs = await request('/actions/workflows/desktop-release.yml/runs?event=workflow_dispatch&per_page=100');
  if (runs.workflow_runs.some(run => run.status !== 'completed' && run.display_title === 'macos · publish ' + info.version)) {
    throw new Error('同版本的云端发布仍在进行中');
  }
}

async function main() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('本地正式发布需要 Apple 芯片 Mac 和原生 arm64 Node.js');
  const info = desktopRelease();
  const key = process.env.TAURI_SIGNING_PRIVATE_KEY_PATH || join(homedir(), '.tauri', 'qingyin-macos-updater.key');
  accessSync(key, constants.R_OK);
  const read = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
  const commit = read('git', 'rev-parse', 'HEAD');
  const password = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD || '';
  // 构建和测试子进程不继承 GitHub 令牌，只有打包时才传入更新签名配置。
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name === 'GH_TOKEN' || name === 'GITHUB_TOKEN' || name.startsWith('TAURI_SIGNING_')) delete env[name];
  }
  process.env.GH_TOKEN = read('gh', 'auth', 'token', '--hostname', 'github.com');
  async function preflight() {
    if (read('git', 'status', '--porcelain') || read('git', 'rev-parse', 'HEAD') !== commit) {
      throw new Error('工作区有未提交改动或构建期间提交发生变化');
    }
    await checkMacRelease(api, info, commit);
  }
  await preflight();
  const run = (args, extra = {}) => execFileSync('pnpm', args, { stdio: 'inherit', env: { ...env, ...extra } });
  for (const task of ['test', 'test:release', 'test:download-platforms', 'test:distribution', 'test:updates', 'test:release-watch']) run([task]);
  const target = 'aarch64-apple-darwin';
  run(['--filter', '@qingyin/desktop', 'exec', 'tauri', 'build', '--target', target, '--ci', '--config',
    JSON.stringify({ bundle: { macOS: { signingIdentity: '-' } } })],
    { TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password });
  run(['test:mac:dmg', '--local', '--signed']);
  execFileSync(process.execPath, ['apps/desktop/scripts/package.mjs', target], { stdio: 'inherit', env });
  await preflight();
  console.log(await publish(api, commit, info, 'dist'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
