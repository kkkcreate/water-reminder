const client = require('@qingyin/ui')({
  directory: __dirname,
  version: () => (process.platform === 'darwin'
    ? require('./src-tauri/tauri.macos.conf.json')
    : require('./src-tauri/tauri.conf.json')).version,
  scripts: ['bridge.js', 'companion.js', 'dialogue.js', 'companion-picker.js'],
  styles: ['companion-picker.css']
});

if (require.main === module) {
  client.build();
  if (process.argv.includes('--watch')) client.watch();
}
module.exports = client;
