import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { finalize } from './artifacts.mjs';
import { fileURLToPath } from 'node:url';
import { desktopRelease } from '../../apps/desktop/scripts/desktop-release.mjs';

const repo = 'kkkcreate/water-reminder';
const source = 'main';
const base = 'https://api.github.com/repos/' + repo;

// 只向固定仓库的 GitHub 端点发送任务令牌，禁止跟随重定向。
export async function api(path, method = 'GET', payload) {
  const upload = Buffer.isBuffer(payload);
  const response = await fetch((upload ? base.replace('api.', 'uploads.') : base) + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(90000),
    headers: {
      Authorization: 'Bearer ' + process.env.GH_TOKEN,
      'Content-Type': upload ? 'application/octet-stream' : 'application/json'
    },
    body: upload ? payload : JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(method + ' ' + path + ' 返回 ' + response.status);
  return response.json();
}

const head = async request => (await request('/git/ref/heads/' + source)).object.sha;
export async function checkVersion(request, info, requested) {
  if (requested !== info.version) throw new Error('请填写与所选平台一致的新版本号，例如 3.10.12');
  const prefix = info.platform === 'macos' ? 'macos-v' : 'v';
  const tags = await request('/git/matching-refs/tags/' + prefix);
  for (const ref of tags) {
    const previous = ref.ref.slice(('refs/tags/' + prefix).length);
    if (/^\d+\.\d+\.\d+$/.test(previous) && previous.localeCompare(info.version, 'en', { numeric: true }) >= 0) {
      throw new Error('拒绝覆盖或降级，已有标签 ' + prefix + previous);
    }
  }
}

export async function publish(request, commit, info, directory) {
  const files = finalize(directory, info);
  const draft = await request('/releases', 'POST', {
    tag_name: info.tag, target_commitish: commit, name: '轻饮 ' + info.tag,
    body: info.notes.map(note => '- ' + note).join('\n'), draft: true, prerelease: false
  });
  if (!draft.draft || !Number.isSafeInteger(draft.id)) throw new Error('无法创建草稿');
  const path = '/releases/' + draft.id;
  for (const file of files) {
    await request(path + '/assets?name=' + encodeURIComponent(file.name), 'POST', readFileSync(join(directory, file.name)));
  }
  const remote = await request(path);
  if (!remote.draft || remote.prerelease || remote.tag_name !== info.tag || remote.target_commitish !== commit ||
      remote.assets.length !== files.length || !files.every(file => remote.assets.some(asset =>
        asset.name === file.name && asset.size === file.size && asset.state === 'uploaded' && asset.digest === 'sha256:' + file.hash))) {
    throw new Error('草稿附件、哈希或提交不匹配，已停止发布');
  }
  if (await head(request) !== commit) throw new Error('源分支已更新，已停止发布');
  await checkVersion(request, info, info.version);
  const result = await request(path, 'PATCH', { draft: false, make_latest: info.platform === 'windows' ? 'true' : 'false' });
  if (result.draft || result.prerelease || result.tag_name !== info.tag) throw new Error('未发布正式版本');
  return result.html_url;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PLATFORM: platform, MODE: mode, REQUESTED_VERSION: version, GITHUB_SHA: commit } = process.env;
  if (await head(api) !== commit) throw new Error('请从 main 最新提交发起操作');
  if (!/^[a-f0-9]{40}$/.test(commit) || !['verify-key', 'rehearse', 'publish'].includes(mode)) throw new Error('提交或操作无效');
  const info = desktopRelease(platform === 'macos' ? 'darwin' : 'win32');
  if (platform !== info.platform) throw new Error('平台无效');
  if (mode === 'publish') await checkVersion(api, info, version);
  console.log(source, commit, info.tag);
  if (process.argv[2] === 'prepare') {
    const values = { version: info.version, pubkey: info.pubkey, updater: info.updater, other: info.other };
    for (const [key, value] of Object.entries(values)) appendFileSync(process.env.GITHUB_OUTPUT, key + '=' + value + '\n');
  } else if (process.argv[2] === 'publish' && mode === 'publish') {
    const url = await publish(api, commit, info, 'unsigned');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '[打开正式版本](' + url + ')\n');
  } else {
    throw new Error('任务类型或当前发布分支提交不匹配');
  }
}
