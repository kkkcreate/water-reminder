import { desktopRelease } from './desktop-release.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = desktopRelease();

export function packagedExecutable(target = '') {
  if (process.platform === 'win32') return path.join(root, '../../dist', target === '--stage' ? 'unsigned' : '', `qingyin-${version}.exe`);
  if (process.platform !== 'darwin' || !['', 'aarch64-apple-darwin'].includes(target)) {
    throw new Error('不支持的构建目标');
  }
  return path.join(root, 'src-tauri', 'target', target, 'release/bundle/macos/轻饮.app/Contents/MacOS/qingyin');
}

export function runSmoke(executable, { relaunch = false } = {}) {
  // 每次启动使用独立目录，防止旧结果或并发测试掩盖失败，不接触真实用户数据。
  const temp = mkdtempSync(path.join(tmpdir(), 'qingyin-test-'));
  try {
    const directory = path.join(temp, 'qingyin-rust-smoke');
    mkdirSync(directory);
    const args = ['--smoke-test'];
    if (relaunch) {
      writeFileSync(path.join(directory, 'last-version.txt'), '0.0.0');
      args.push('--autostart', '--expect-update-visible');
    }
    const child = spawnSync(executable, args, {
      env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp },
      timeout: 60000, windowsHide: true, stdio: 'inherit'
    });
    if (child.error) throw child.error;
    const result = path.join(directory, 'ui-result.json');
    if (!existsSync(result)) throw new Error(`应用退出后没有返回本次检查结果，退出状态 ${child.status ?? child.signal}`);
    const report = JSON.parse(readFileSync(result, 'utf8'));
    if (child.status !== 0 || !report.ok) throw new Error(report.message || '应用检查失败');
    if (report.version !== version) throw new Error(`应用版本与构建版本不符，预期 ${version}，实际 ${report.version}`);
    if (process.platform === 'darwin' && report.arch !== 'aarch64') throw new Error('应用实际运行架构与要求不符');
    console.log(`轻饮 ${version} (${report.arch}) ${relaunch ? '模拟更新后登录启动并显示主窗口通过' : report.message}`);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}
