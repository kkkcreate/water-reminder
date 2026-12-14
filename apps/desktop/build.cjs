const client = require('@qingyin/ui')({
  directory: __dirname,
  version: () => (process.platform === 'darwin'
    ? require('./src-tauri/tauri.macos.conf.json')
    : require('./src-tauri/tauri.conf.json')).version,
  scripts: ['bridge.js']
});

if (require.main === module) {
  client.build();
  if (process.argv.includes('--watch')) client.watch();
}
module.exports = client;
