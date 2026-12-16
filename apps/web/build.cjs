const client = require('@qingyin/ui')({
  directory: __dirname,
  version: () => require('./package.json').version,
  scripts: ['web-bridge.js', 'web-notifications.js', 'web-download.js'],
  styles: ['web-download.css']
});

if (require.main === module) client.build();
module.exports = client;
