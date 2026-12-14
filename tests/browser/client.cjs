const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 每个测试进程使用独立产物，避免并行测试覆盖开发或发布目录。
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qingyin-clients-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
const builds = new Map();
function client(platform) {
  if (!builds.has(platform)) {
    const app = require(`../../apps/${platform}/build.cjs`);
    builds.set(platform, app.build(path.join(temp, platform)));
  }
  return builds.get(platform);
}

// 跨端用例用请求头切换产物，确保两个入口各自加载实际发布的脚本。
function clientForRequest(req) {
  return client(req.headers['x-qingyin-test-client'] === 'desktop' ? 'desktop' : 'web');
}
module.exports = { client, clientForRequest };
