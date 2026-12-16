const fs = require('node:fs');
const path = require('node:path');

const shared = path.join(__dirname, 'src');

// 两个应用使用同一份页面模板，平台脚本在共用业务逻辑之前加载。
module.exports = function createClient({ directory, version, scripts, styles = [] }) {
  const source = path.join(directory, 'src');
  const dist = path.join(directory, 'dist');
  function build(output = dist) {
    const template = fs.readFileSync(path.join(shared, 'index.html'), 'utf8');
    const tags = scripts.map(file => `<script src="js/${file}"></script>`).join('');
    const links = styles.map(file => `<link rel="stylesheet" href="styles/${file}">`).join('');
    const html = template.replace('{{version}}', version())
      .replace('{{platformStyles}}', links).replace('{{platformScripts}}', tags);
    // 只清理本应用生成的目录，外部调用者可指定空的测试目录。
    if (output === dist) fs.rmSync(dist, { recursive: true, force: true });
    fs.cpSync(shared, output, { recursive: true });
    fs.cpSync(source, output, { recursive: true, force: false, errorOnExist: true });
    fs.writeFileSync(path.join(output, 'index.html'), html);
    return output;
  }
  function watch() {
    let timer;
    for (const root of [shared, source]) {
      fs.watch(root, { recursive: true }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          try { build(); } catch (error) { console.error(error); }
        }, 100);
      });
    }
  }
  return { build, watch };
};
