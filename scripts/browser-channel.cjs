// 各平台使用本机浏览器，允许开发环境和 CI 指定其他 Playwright 通道。
module.exports = process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'darwin' ? 'chrome' : 'msedge');
