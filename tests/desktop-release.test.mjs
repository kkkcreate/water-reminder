import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopRelease } from '../apps/desktop/scripts/desktop-release.mjs';
import { artifactNames, verifyUpdate } from '../scripts/release/artifacts.mjs';
import { checkVersion, publish } from '../scripts/release/github.mjs';
import { checkMacRelease } from '../scripts/release/local-mac.mjs';

const cli = createRequire(new URL('../apps/desktop/package.json', import.meta.url)).resolve('@tauri-apps/cli/tauri.js');
const signer = (args, file) => {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('TAURI_SIGNING_')) delete env[name];
  if (file) {
    env.TAURI_SIGNING_PRIVATE_KEY_PATH = file;
    env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '';
  }
  execFileSync(process.execPath, [cli, 'signer', ...args], { env, stdio: 'ignore', timeout: 30000 });
};

test('两端沿用独立版本、公钥、标签和附件名，拒绝非法路径', () => {
  const win = desktopRelease('win32'), mac = desktopRelease('darwin');
  assert.notEqual(win.pubkey, mac.pubkey);
  assert.equal(win.tag, 'v' + win.version);
  assert.equal(mac.tag, 'macos-v' + mac.version);
  assert.equal(win.updater, 'qingyin-' + win.version + '-windows-x64.msi');
  assert.equal(mac.updater, 'qingyin-' + mac.version + '-macos-arm64.app.tar.gz');
  assert.throws(() => artifactNames('macos', '../3.0.0'));
  assert.throws(() => artifactNames('linux', '3.0.0'));
});

test('拒绝重复版本、降级和手动输入的错误版本', async () => {
  const info = { version: '3.10.11', platform: 'windows' };
  const tags = version => async path => {
    assert.equal(path, '/git/matching-refs/tags/v');
    return [{ ref: 'refs/tags/v' + version }];
  };
  await checkVersion(tags('3.9.99'), info, info.version);
  await assert.rejects(checkVersion(tags('3.10.11'), info, info.version), /覆盖/);
  await assert.rejects(checkVersion(tags('3.10.12'), info, info.version), /降级/);
  await assert.rejects(checkVersion(tags('3.10.10'), info, '3.10.12'), /版本/);
});

test('Mac 本地正式发布阻止并发、遗留草稿和错误提交，允许云端打包失败后接手', async () => {
  const info = desktopRelease('darwin'), commit = 'a'.repeat(40);
  const run = { display_title: 'macos · publish ' + info.version, status: 'queued' };
  const drafts = [];
  const request = async path => {
    if (path === '/git/ref/heads/main') return { object: { sha: commit } };
    if (path === '/git/matching-refs/tags/macos-v') return [];
    if (path.startsWith('/releases?')) return drafts;
    assert.ok(path.startsWith('/actions/workflows/desktop-release.yml/runs?'));
    return { workflow_runs: [run] };
  };
  await assert.rejects(checkMacRelease(request, desktopRelease('win32'), commit), /Mac/);
  await assert.rejects(checkMacRelease(request, info, 'b'.repeat(40)), /main/);
  await assert.rejects(checkMacRelease(request, info, commit), /云端发布/);
  run.status = 'completed';
  run.conclusion = 'failure';
  drafts.push({ tag_name: info.tag, draft: true });
  await assert.rejects(checkMacRelease(request, info, commit), /草稿/);
  drafts.pop();
  await checkMacRelease(request, info, commit);
});

for (const platform of ['darwin', 'win32']) {
  test(platform + ' 用独立临时密钥检查签名、远端摘要和草稿发布条件', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'qingyin-release-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const key = join(directory, 'test.key');
    signer(['generate', '--ci', '-w', key]);
    const original = desktopRelease(platform);
    const info = { ...original, pubkey: readFileSync(key + '.pub', 'utf8').trim() };
    const archive = join(directory, info.updater);
    writeFileSync(archive, '测试更新包');
    writeFileSync(join(directory, info.other), '测试安装包');
    signer(['sign', '--app-version', info.version, archive], key);
    verifyUpdate(archive, info);
    assert.throws(() => verifyUpdate(archive, original), /公钥/);
    assert.throws(() => verifyUpdate(archive, { ...info, version: '99.0.0' }), /版本/);
    const commit = 'a'.repeat(40);
    let draft, tamper = true, changed = false, published = 0;
    const request = async (path, method, data) => {
      if (path === '/releases' && method === 'POST') return draft = { ...data, id: 7, assets: [] };
      if (path.startsWith('/releases/7/assets?name=')) {
        const digest = 'sha256:' + createHash('sha256').update(data).digest('hex');
        draft.assets.push({ name: path.split('=')[1], size: data.length, state: 'uploaded', digest: tamper ? '错误' : digest });
        return;
      }
      if (path === '/releases/7' && !method) return draft;
      if (path === '/git/ref/heads/main') return { object: { sha: changed ? 'b'.repeat(40) : commit } };
      if (path.startsWith('/git/matching-refs/tags/')) return [];
      assert.equal(path, '/releases/7');
      assert.equal(method, 'PATCH');
      assert.deepEqual(data, { draft: false, make_latest: String(platform === 'win32') });
      assert.deepEqual(draft.assets.map(f => f.name), [info.other, info.updater, info.signature, info.sums]);
      published++;
      return { ...draft, ...data, html_url: '已发布' };
    };
    await assert.rejects(publish(request, commit, info, directory), /哈希/);
    tamper = false;
    changed = true;
    await assert.rejects(publish(request, commit, info, directory), /分支已更新/);
    changed = false;
    assert.equal(await publish(request, commit, info, directory), '已发布');
    writeFileSync(archive, '替换后');
    await assert.rejects(publish(request, commit, info, directory), /签名/);
    assert.equal(published, 1);
  });
}
