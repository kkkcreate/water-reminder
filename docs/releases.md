# 桌面版本发布

3.4.0 起提供「软件更新」。更早的版本需要先手动下载安装包升级一次，此后可在软件内检查、下载并确认安装更新。本地数据目录和免登录凭据保留，安装更新会关闭软件。

默认启用自动更新：启动约 15 秒后检查，成功检查后每 6 小时再次检查，网络故障时约 1 小时后重试。3.5.2 起取消更新前弹窗，开启自动更新时后台检查、下载并验证签名，不展示更新内容；准备好后在主窗口显示「重启并更新」，由用户选择时机覆盖升级并重新打开，不需要卸载旧版。关闭自动更新后仍可手动检查和下载。

「偏好设置」和「软件更新」中的开关共用本机 `update-settings.json`，修改后立即保存，不同步到账户其他设备。自动检查失败不弹出打断窗口；不通过签名校验的安装包不能安装。

成功升级并重新打开后，弹出「更新完成」，列出本次安装版本的更新内容。发布时需同步维护 `config/release-notes.json` 的版本号和说明；说明编译到安装包中，无需联网，也不会误显示服务器上尚未安装的更高版本说明；内容以纯文本渲染，不执行 HTML。点击「开始使用」或 Escape 确认后不再重复展示。版本记录从 3.5.0 起保存在 `last-version.txt`；首次安装不弹更新完成提示。旧客户端需先升级到 3.5.2，后续更新才不再出现旧版的更新前弹窗。

3.9.3 起通过 `/api/releases/watch` 长轮询接收版本通知。服务端部署后网页会发现版本变化；桌面正式 Release 的服务端缓存最长两分钟，发现后立即通知客户端。客户端自动更新关闭时仅提示，不自动下载。网页只提示用户刷新，不强制重载；离线期间在恢复连接后补检查。旧版需先升级一次才能接收该通知。

3.9.7 起已下载更新仍会继续检查新版本；连续发布时用最新版本替换旧待安装包，同版本检查保留已验证的包，不重复下载。点击「重启并更新」会再次核对最新版本，必要时先下载最新包，再安装一次。旧客户端需先升级到 3.9.7 才具备此行为。

3.9.8 起自动检查、下载、暂时失败与重试保持静默，准备好后才显示「重启并更新」。进入软件更新页面不会展示后台错误；主动点击检查时才显示检查反馈。后台下载期间手动检查共用同一任务，显示已有进度，不额外启动下载。

3.9.9 起「最新版本」直接响应服务端版本通知，不依赖检查或下载完成；关闭自动更新也会刷新版本号。重新进入更新页会静默查询版本详情，旧版本的发布日期不会与新版本号混用。

发布前同步修改 `src/index.html` 的 `qingyin-version`、服务端 `internal/api/release_watch.go` 的 `applicationVersion`、`package.json`、`package-lock.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 的版本，运行测试并构建。Tauri 更新公钥存于 `src-tauri/tauri.conf.json`；私钥必须保存在仓库外，备份到安全位置，不能提交至开源仓库或上传为 Release 附件。丢失或更换私钥会导致旧客户端无法验证后续更新。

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

本地验证：`npm test`、`npm run test:ui`、`npm run test:web`、`npm run test:admin`、`npm run test:distribution`、`npm run test:updates`；构建后运行 `npm run test:smoke`，使用独立测试目录，不覆盖真实用户记录。
