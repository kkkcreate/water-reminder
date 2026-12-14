# 桌面版本发布

3.4.0 起提供「软件更新」。更早的版本需要先手动下载安装包升级一次，此后可在软件内检查、下载并确认安装更新。本地数据目录和免登录凭据保留，安装更新会关闭软件。

默认启用自动更新：启动约 15 秒后检查，成功检查后每 6 小时再次检查，网络故障时约 1 小时后重试。3.5.2 起取消更新前弹窗，开启自动更新时后台检查、下载并验证签名，不展示更新内容；准备好后在主窗口显示「重启并更新」，由用户选择时机覆盖升级并重新打开，不需要卸载旧版。关闭自动更新后仍可手动检查和下载。

「偏好设置」和「软件更新」中的开关共用本机 `update-settings.json`，修改后立即保存，不同步到账户其他设备。自动检查失败不弹出打断窗口；不通过签名校验的安装包不能安装。

成功升级并重新打开后，弹出「更新完成」，列出本次安装版本的更新内容。发布时需维护当前平台的版本号和说明；说明编译到安装包中，无需联网，也不会误显示服务器上尚未安装的更高版本说明；内容以纯文本渲染，不执行 HTML。点击「开始使用」或 Escape 确认后不再重复展示。版本记录从 3.5.0 起保存在 `last-version.txt`；首次安装不弹更新完成提示。旧客户端需先升级到 3.5.2，后续更新才不再出现旧版的更新前弹窗。

3.9.3 起通过 `/api/releases/watch` 长轮询接收版本通知。服务端部署后网页会发现版本变化；桌面正式 Release 的服务端缓存最长两分钟，发现后立即通知客户端。客户端自动更新关闭时仅提示，不自动下载。网页只提示用户刷新，不强制重载；离线期间在恢复连接后补检查。旧版需先升级一次才能接收该通知。

3.9.7 起已下载更新仍会继续检查新版本；连续发布时用最新版本替换旧待安装包，同版本检查保留已验证的包，不重复下载。点击「重启并更新」会再次核对最新版本，必要时先下载最新包，再安装一次。旧客户端需先升级到 3.9.7 才具备此行为。

3.9.8 起自动检查、下载、暂时失败与重试保持静默，准备好后才显示「重启并更新」。进入软件更新页面不会展示后台错误；主动点击检查时才显示检查反馈。后台下载期间手动检查共用同一任务，显示已有进度，不额外启动下载。

3.9.9 起「最新版本」直接响应服务端版本通知，不依赖检查或下载完成；关闭自动更新也会刷新版本号。重新进入更新页会静默查询版本详情，旧版本的发布日期不会与新版本号混用。

## 独立发布与共用后台

Windows 和 Mac 共用 `apps/desktop/config/client.json` 指向的服务、账户和云端数据。任一系统可单独发布，同号也不会覆盖另一个平台的 Release。无需在发 Mac 时构建 Windows 安装包，反之亦然。

| 项目 | Windows x64 | macOS arm64 |
| --- | --- | --- |
| 版本和更新公钥 | `apps/desktop/src-tauri/tauri.conf.json` | `apps/desktop/src-tauri/tauri.macos.conf.json` |
| 更新说明 | `apps/desktop/config/release-notes.json` | `apps/desktop/config/release-notes.macos.json` |
| GitHub 标签 | `vX.Y.Z` | `macos-vX.Y.Z` |
| 通知参数 | `platform=desktop` | `platform=macos` |
| 应用内更新接口 | `/api/updates/windows-x86_64` | `/api/updates/darwin-aarch64` |

[Tauri 按平台合并配置](https://v2.tauri.app/reference/config/)。每次仅更新目标平台的版本和说明。Cargo 版本用于源码包，应用内显示、签名和附件使用实际 Tauri 版本。网页版本只在 `apps/web/package.json` 维护，构建时自动写入网页的 `qingyin-version`。网页发布时同步更新独立服务端的 `internal/api/release_watch.go` 中的 `applicationVersion`。从根目录执行 `pnpm sync:web ../water-reminder-server/web`，核对并提交网页产物，保留后台管理文件。单独更新桌面版时无需改变网页版本。

网页通过 `/api/releases/desktop` 读取 `downloads.windows`、`downloads.macos` 的各自版本、日期和链接。顶层字段沿用 Windows 格式，兼容旧客户端。新版客户端用 `?platform=windows` 或 `?platform=macos` 获取单一系统的信息。未发布的平台返回 204，网页显示「暂未发布」。通知和更新接口仅返回当前系统具备更新包和签名的版本。

## 授权与检查

在构建机本地通过 [GitHub CLI](https://cli.github.com/manual/gh_auth_login) 登录。后端生产发布工作流要求使用 `kkkcreate`。如果环境中的旧令牌无效，先在当前终端取消这两个变量，防止覆盖已登录的账号。

```sh
unset GH_TOKEN GITHUB_TOKEN
gh auth login --hostname github.com --git-protocol https --web --scopes workflow
gh auth setup-git --hostname github.com
gh api user --jq .login
```

使用不带令牌的 HTTPS 仓库地址。两个系统分别保管各自的[更新签名私钥](https://v2.tauri.app/plugin/updater/)。私钥只保留在仓库外的受保护文件和安全备份中，绝不提交、上传为附件或粘贴到聊天。发布后更换某个平台的密钥会影响使用旧公钥的该平台客户端。

使用 Node.js 22 和根目录指定的 pnpm 版本，先运行 `pnpm install --frozen-lockfile`。发布前运行 `pnpm test`、`pnpm test:download-platforms`、`pnpm test:distribution`、`pnpm test:updates`、`pnpm test:release-watch`，以及受影响的其他测试。`.github/workflows/desktop-checks.yml` 用隔离的测试构建检查两个系统，不持有正式私钥，不发布版本。

## Windows

在 Windows 构建机沿用原来的 Windows 更新密钥。

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE/.tauri/qingyin-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
pnpm build
pnpm test:smoke
pnpm test:relaunch
```

使用 `vX.Y.Z` 草稿上传 `qingyin-X.Y.Z-windows-x64.msi`、同名 `.msi.sig`、`qingyin-X.Y.Z.exe` 和 `SHA256SUMS-vX.Y.Z.txt`。确认附件完整再发布。Tauri 更新签名和 Windows Authenticode 分别验证更新包与程序身份。

## macOS

仅支持 Apple 芯片、macOS 12 及以上。构建机需要 Xcode Command Line Tools、Rust stable、Node.js。首次执行 `rustup target add aarch64-apple-darwin` 和 `pnpm install --frozen-lockfile`。

只做本机试用时执行 `pnpm build:mac:local`。该命令不生成签名更新包。发布时始终使用独立的 Mac 更新私钥 `~/.tauri/qingyin-macos-updater.key`，请加密备份，迁移到其他 Mac 时沿用同一密钥。

### 直接分发

当前采用应用临时签名（ad hoc）和独立的 Tauri 更新签名，可通过 GitHub 和下载页分发，无需 Apple 开发者会员。此方式没有 Apple 公证，系统可能阻止首次启动。以下命令沿用本机构建密钥的配置，换用加密密钥时应从安全存储取得口令。

```sh
export TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/qingyin-macos-updater.key"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=''
pnpm --filter @qingyin/desktop exec tauri build --target aarch64-apple-darwin --ci --config '{"bundle":{"macOS":{"signingIdentity":"-"}}}' &&
  pnpm test:mac:dmg --local --signed &&
  node apps/desktop/scripts/package.mjs aarch64-apple-darwin
```

检查会挂载只读映像，验证 arm64 架构、应用签名、更新包签名、签名版本、程序一致性、主界面与模拟升级后启动。`--signed` 不可省略。仅上传打包脚本整理的四个文件，排除 `-local.dmg` 测试副本和私钥。

### 可选的 Apple 公证

若要使用 Apple 公证，在钥匙串中安装带私钥的 **Developer ID Application** 证书，通过 `security find-identity -v -p codesigning` 确认身份，将证书完整名称设为 `APPLE_SIGNING_IDENTITY`。按照 [Apple 签名和公证配置](https://v2.tauri.app/distribute/sign/macos/) 安全设置 `APPLE_API_ISSUER`、`APPLE_API_KEY` 和 `APPLE_API_KEY_PATH`，也可使用 `APPLE_ID`、`APPLE_TEAM_ID` 和存放应用专用密码的 `APPLE_PASSWORD`。配置相同的 Tauri 更新签名变量，执行 `pnpm build:mac`。此流程额外检查 Apple 公证，可用 `pnpm test:mac:dmg` 复查。

### 发布与验证

使用 `macos-vX.Y.Z` 草稿，目标为已推送且验证过的 Mac 提交。上传以下附件，核对 SHA-256 后再发布。发布时使用 [`--latest=false`](https://cli.github.com/manual/gh_release_create)，保留原 Windows 下载入口。

- `qingyin-X.Y.Z-macos-arm64.dmg`
- `qingyin-X.Y.Z-macos-arm64.app.tar.gz`
- `qingyin-X.Y.Z-macos-arm64.app.tar.gz.sig`
- `SHA256SUMS-macos-vX.Y.Z.txt`

首次上线先按后端仓库 `docs/automatic-deployment.md` 部署支持分平台查询的共用后台。验证生产 `/api/health` 和网页资源。桌面版发布后，在最长两分钟缓存刷新后分别核对网页下载地址、客户端更新接口和两个系统的版本，确保另一平台保持原状。
