import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { desktopRelease } from '../../apps/desktop/scripts/desktop-release.mjs';

const repo = 'kkkcreate/water-reminder';
const info = desktopRelease();
const environment = 'desktop-' + info.platform;
const key = join(homedir(), '.tauri', info.platform === 'macos' ? 'qingyin-macos-updater.key' : 'qingyin-updater.key');
const secret = 'TAURI_SIGNING_PRIVATE_KEY';
const env = { ...process.env, GH_HOST: 'github.com' };
for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_DEBUG']) delete env[name];
const gh = (args, options) => execFileSync('gh', args, { env, encoding: 'utf8', ...options });
const api = endpoint => JSON.parse(gh(['api', endpoint]));

if (process.argv.slice(2).some(arg => arg !== '--password')) throw new Error('可选参数仅支持 --password，通过隐藏输入提示设置口令');
if (!statSync(key).isFile() || !statSync(key).size) throw new Error('缺少更新私钥文件');
if (existsSync(key + '.pub') && readFileSync(key + '.pub', 'utf8').trim() !== info.pubkey) {
  throw new Error('本地公钥与应用内置公钥不一致，已停止导入');
}
const base = 'repos/' + repo;
const target = base + '/environments/' + environment;
if (api('user').id !== 363427570 || api(base).id !== 1481831006) throw new Error('需要原仓库的 kkkcreate 账号');
const policy = api(target).deployment_branch_policy;
const rules = api(target + '/deployment-branch-policies');
if (!policy?.custom_branch_policies || rules.total_count !== 1 ||
    rules.branch_policies[0].type !== 'branch' || rules.branch_policies[0].name !== 'main') {
  throw new Error('签名环境必须仅允许 main 分支');
}
const present = api(target + '/secrets?per_page=100');
if (present.total_count > 100 || present.secrets.some(item => item.name === secret)) {
  throw new Error('无法确认环境中没有原密钥，已停止以免覆盖');
}
const args = ['--repo', repo, '--env', environment];
if (process.argv.includes('--password')) {
  if (present.secrets.some(item => item.name === secret + '_PASSWORD')) throw new Error('已存在口令，拒绝覆盖');
  gh(['secret', 'set', secret + '_PASSWORD', ...args], { stdio: 'inherit' });
}
// 文件描述符直接接到 GitHub CLI 的标准输入。私钥不经过命令行、剪贴板、日志或临时文件。
const fd = openSync(key, 'r');
try {
  gh(['secret', 'set', secret, ...args], { stdio: [fd, 'ignore', 'inherit'] });
} finally {
  closeSync(fd);
}
console.log(environment + ' 已导入，正在申请签名自检。如果发起失败，请在 GitHub Actions 手动运行 verify-key，无需重复导入。');
gh(['workflow', 'run', 'desktop-release.yml', '--repo', repo, '--ref', 'main',
  '-f', 'platform=' + info.platform, '-f', 'mode=verify-key'], { stdio: 'inherit' });
