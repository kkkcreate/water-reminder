const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { client } = require('./browser/client.cjs');

const web = client('web');
const desktop = client('desktop');
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');

test('两个应用分别使用自己的版本和桥接脚本，所有页面引用都在各自产物内', () => {
  const desktopVersion = (process.platform === 'darwin'
    ? require('../apps/desktop/src-tauri/tauri.macos.conf.json')
    : require('../apps/desktop/src-tauri/tauri.conf.json')).version;
  for (const [root, version] of [[web, require('../apps/web/package.json').version], [desktop, desktopVersion]]) {
    const index = read(root, 'index.html');
    assert.ok(index.includes(`name="qingyin-version" content="${version}"`));
    assert.doesNotMatch(index, /{{/);
    assert.equal(index.includes('js/bridge.js'), root === desktop);
    assert.equal(index.includes('js/web-bridge.js'), root === web);
    assert.equal(index.includes('js/web-notifications.js'), root === web);
    for (const page of fs.readdirSync(root).filter(name => name.endsWith('.html'))) {
      for (const [, file] of read(root, page).matchAll(/(?:src|href)="\/?([^"?]+)(?:\?[^"]*)?"/g)) {
        if (file.startsWith('#')) continue;
        assert.ok(fs.existsSync(path.join(root, file)), `${page} 缺少 ${file}`);
      }
    }
  }
});

test('共用资源一致，平台专属文件互不打包', () => {
  for (const file of ['js/app.js', 'styles/main.css', 'assets/logo.png']) {
    assert.deepEqual(fs.readFileSync(path.join(web, file)), fs.readFileSync(path.join(desktop, file)));
  }
  for (const [own, other, files] of [
    [web, desktop, ['notification-sw.js', 'js/web-bridge.js', 'js/web-notifications.js', 'js/web-download.js', 'styles/web-download.css']],
    [desktop, web, ['js/bridge.js', 'reminder.html', 'floating-ball.html', 'js/fish.js', 'assets/miaomiao-sip.webp',
      'js/dialogue.js', 'js/companion.js', 'js/companion-picker.js', 'styles/companion-picker.css',
      'assets/kurapika-sip.webp', 'assets/kurapika', 'assets/miaomiao']]
  ]) {
    for (const file of files) {
      assert.ok(fs.existsSync(path.join(own, file)), file);
      assert.ok(!fs.existsSync(path.join(other, file)), file);
    }
  }
});

test('同步只输出网页资源，保留独立后台且可重复执行', t => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'qingyin-sync-'));
  t.after(() => fs.rmSync(dest, { recursive: true, force: true }));
  const sync = () => execFileSync(process.execPath, [require.resolve('../apps/web/sync-web.mjs'), dest]);
  sync();
  const first = read(dest, 'index.html');
  assert.match(first, /js\/app\.js\?v=[a-f0-9]{12}/);
  assert.match(first, /js\/web-download\.js\?v=[a-f0-9]{12}/);
  assert.match(first, /styles\/web-download\.css\?v=[a-f0-9]{12}/);
  assert.ok(!fs.existsSync(path.join(dest, 'js/bridge.js')));
  fs.writeFileSync(path.join(dest, 'admin.html'), '<script src="js/admin.js"></script>');
  fs.writeFileSync(path.join(dest, 'js/admin.js'), 'void 0');
  sync();
  assert.equal(read(dest, 'index.html'), first);
  assert.equal(read(dest, 'js/admin.js'), 'void 0');
  assert.match(read(dest, 'admin.html'), /js\/admin\.js\?v=[a-f0-9]{12}/);
});
