const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const client = require('./build.cjs');

const root = client.build();
client.watch();
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};
// 只提供本机网页预览，不代理账户请求或访问生产数据。
const port = Number(process.env.PORT || 5173);
http.createServer((req, res) => {
  const name = req.url.split('?')[0];
  const file = path.resolve(root, name === '/' ? 'index.html' : '.' + name);
  const type = types[path.extname(file)];
  if (!type || !file.startsWith(root + path.sep)) return res.writeHead(404).end();
  fs.readFile(file, (error, data) => {
    if (error) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(data);
  });
}).listen(port, '127.0.0.1', () => console.log(`轻饮网页预览 http://127.0.0.1:${port}/`));
