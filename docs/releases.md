# 桌面版本发布

3.4.0 起提供「软件更新」。更早的版本需要先手动下载安装包升级一次，此后可在软件内检查、下载并确认安装更新。本地数据目录和免登录凭据保留，安装更新会关闭软件。

发布前同步修改 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 的版本，运行测试并构建。Tauri 更新公钥存于 `src-tauri/tauri.conf.json`；私钥必须保存在仓库外，备份到安全位置，不能提交至开源仓库或上传为 Release 附件。丢失或更换私钥会导致旧客户端无法验证后续更新。

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE/.tauri/qingyin-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
npm run build
```

构建生成 MSI 及 `.sig` 签名，`scripts/package.mjs` 自动整理到 `dist` 并生成 SHA256SUMS。GitHub 正式 Release 使用 `vX.Y.Z` 标签，上传：

- `qingyin-X.Y.Z-windows-x64.msi`
- `qingyin-X.Y.Z-windows-x64.msi.sig`
- `qingyin-X.Y.Z.exe`
- `SHA256SUMS-vX.Y.Z.txt`

先上传全部文件至草稿 Release，再发布，防止下载服务读到尚未完整上传的版本。后端 `/api/releases/desktop` 供网页下载；`/api/updates/windows-x86_64` 供 Tauri 检查版本。客户端只接受本仓库的正式 MSI 地址，并由 Tauri 验证发布签名后安装。此签名用于应用内更新验证，与 Windows Authenticode 代码签名证书不同。

本地验证：`npm test`、`npm run test:ui`、`npm run test:web`、`npm run test:admin`、`npm run test:distribution`；构建后运行 `npm run test:smoke`，使用独立测试目录，不覆盖真实用户记录。
