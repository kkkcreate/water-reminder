# 轻饮 · Windows 客户端与网页界面

轻饮 3.1 使用 **Rust + Tauri 2** 提供 Windows 客户端，使用 **Go + MySQL** 提供多用户服务。保留原来的本地模式，并新增邮箱验证码注册、邮箱找回密码、云端同步与全用户排行榜。

- 独立后端仓库：[water-reminder-server](https://github.com/kkkcreate/water-reminder-server)。包含 Go API、网页资源、MySQL 表结构、Docker Compose 和 HTTPS 部署说明。
- 多用户版本分支：`feature/cloud-multiuser`。
- 本地版保留分支：[`local-only-v2.0.0`](https://github.com/kkkcreate/water-reminder/tree/local-only-v2.0.0)，保留升级前完整代码。

## 功能

- 450 / 500 ml 快捷记录，自定义水量、补记与删除；每日目标按日期保留历史。
- 近 7 / 30 / 365 天饮水量、日均量、达标天数和趋势；日历展示每天实际水量、目标和达标情况。
- 默认无声居中置顶提醒，也可选择右下角。托盘快速记账、延后提醒、开机启动，息屏/锁屏/休眠暂停，恢复后重新计时，不补弹过期提醒。
- 邮箱验证注册：验证邮箱验证码后创建账户并绑定邮箱；忘记密码可通过邮箱验证码重设，旧登录会话全部失效。
- 云端账户：数据按用户隔离，桌面、网页共用；托盘及提醒窗口的快捷记录也保存到当前账户。
- 排行榜：所有用户的今日、本周、本月、今年饮水总量，按北京时间自然周期统计，周一为一周开始；同量并列，每页 50 人。昵称与总量公开给已登录用户，邮箱不在排行榜展示。
- 旧版迁移：一键迁移本机记录或导入原版 JSON 备份，按记录 ID 去重，原文件保留。

## 安装与使用

支持 Windows 10 / 11 x64，依赖系统 WebView2。运行 `dist/qingyin-3.1.1.exe` 或安装 `dist/轻饮_3.1.1_x64_zh-CN.msi`。程序不包含系统共享的 WebView2 运行时；安装器在缺少 WebView2 时联网下载。

请先从旧客户端托盘菜单退出，再正常运行新版，避免两个版本同时提醒、写入同一份本地数据。本次构建使用带版本号的独立程序，保留原来的 `dist/qingyin.exe`。如果开启开机启动，新版正常启动会将启动项更新到新版路径，之后不要随意移动免安装程序。

不登录也能继续使用本地版全部功能。本地数据仍在 `%APPDATA%/water-reminder/water-data.json`，兼容原 Electron/Rust version 1 数据。升级前可先导出备份。

在「账户与同步」使用邮箱注册或登录即可，服务器地址随安装包内置，当前为 `https://qingyin.antfe.com`。登录、注册、发送验证码和找回密码统一使用该配置，不再读取旧版本浏览器缓存中的手填服务器地址。客户端遵循 Windows 系统代理设置，未设置代理时直接连接；网页端直接访问相同地址，支持手机浏览器；系统置顶提醒、托盘、电源监听和开机启动需要 Windows 客户端。

## 客户端服务器配置

发布者只需修改 `config/client.json`，然后执行 `npm run build`。Rust 编译时会把配置嵌入 EXE，MSI 使用同一份程序，用户安装后无需填写或另行放置配置文件：

```json
{
  "serverUrl": "https://qingyin.antfe.com"
}
```

已安装的客户端也支持覆盖配置：在 `%APPDATA%\water-reminder\client-config.json` 中保存上述结构，修改 `serverUrl` 为新地址。该文件可用记事本创建，保存为 UTF-8；之后退出软件并重新打开、登录。配置优先级为 **本机覆盖文件 > 安装包内置配置**；删除覆盖文件后恢复安装包默认值。应用不会自动创建覆盖文件，避免旧值遮盖后续安装包中的更新。

服务器地址必须是 HTTPS 根地址，不带 `/api`、查询参数或用户名密码；开发调试允许 HTTP localhost/127.0.0.1。覆盖文件无效时账户操作会明确报错，不会悄悄向默认服务器发送登录信息。本地饮水记录仍可使用。已登录会话固定连接登录时的服务器，配置更改不会把会话令牌转发到另一台服务器；更换后需退出并重新登录。

本机覆盖只影响该 Windows 用户，不会自动下发给所有已安装用户。以后换 IP 时，可以发布带新配置的安装包，或分发本机覆盖配置。如果希望以后迁移服务器时所有客户端都无需改配置，建议使用固定 API 域名，迁移时更新 DNS。无论采用哪种方式，新服务器都需先迁移数据库和必要配置，修改客户端地址不会搬迁账号或数据。

## 迁移与同步

1. 保存旧数据的 JSON 导出副本。
2. 注册并验证邮箱，登录目标账户。
3. 在「账户与同步」点击「迁移本机记录」，确认记录数量与目标账户；跨电脑或网页端选择「导入 JSON 备份」。
4. 核对日历和历史目标。重复导入同一备份会跳过相同记录，存在同 ID 不同内容时整次取消。

登录不会自动上传或覆盖本地记录。登录按钮下方的「30 天免登录」默认勾选：服务端签发固定 30 天有效的会话，客户端用当前 Windows 用户的 DPAPI 加密后保存到 `%APPDATA%\water-reminder\session.bin`，不保存密码。重新启动时验证会话并读取云端记录。取消勾选后仅在本次运行中保留会话；注册后默认仅保持本次会话，可退出后通过登录选择免登录。

主动退出会清除本机凭据并尝试撤销服务端会话；密码重设会撤销该账户全部会话。到期、凭据损坏或服务器地址变化时要求重新登录；短暂断网或服务不可用时保留凭据，在账户页点击「重新连接」重试，期间明确使用本地模式。服务器地址改变后不会将旧会话令牌发送到新地址。云端饮水数据仍只保留在内存，本地模式文件保持独立。开机启动是设备设置，不随账户同步。空账户首次迁移继承旧设置；已有账户同日历史目标以云端为准。

3.1.0 的 30 天免登录需要先部署支持 `rememberMe` 的新后端镜像；数据库表结构不变。旧后端可取消勾选后登录，新客户端会在启用免登录前检查 `/api/health` 的 `rememberLoginDays` 能力标记。网页也提供默认勾选的相同选项，使用 HttpOnly/Secure/SameSite Cookie，勾选保存 30 天，取消勾选使用浏览器会话 Cookie。

登录后的修改需要服务器在线，成功收到服务器确认后才显示为保存成功。连接中断时操作可能已到达服务器，请刷新核对后重试，避免重复记账；可退出账户回到本地记录，恢复连接后再迁移。多设备同时修改时通过 revision 防止覆盖，冲突会刷新数据并提示重试。界面可见时每 30 秒刷新，也可手动刷新；设置表单编辑期间不主动重绘。

## 开发、构建与检查

要求 Node.js、Rust stable、Visual Studio C++ Build Tools、Windows SDK 和 WebView2。

```powershell
npm ci
npm start
npm test
npm run build
npm run test:smoke
```

若 Rust 未加入 PATH，先执行 `$env:PATH="$env:USERPROFILE\.cargo\bin;$env:PATH"`。构建输出在 `dist/`；`src-tauri/target/`、`src-tauri/gen/`、`node_modules/` 均忽略，不提交。

需要验证真实服务器的 TLS 和系统代理时，运行 `cargo test --manifest-path src-tauri/Cargo.toml configured_server_connectivity -- --ignored`。该检查只访问内置地址的健康接口，不登录、不发邮件；普通测试默认跳过联网检查。本机开发和 SSH 转发地址直接连接，不经过系统代理。

```text
src/                 共用 HTML、CSS、JavaScript 界面
  js/app.js          今日、日历、趋势、设置
  js/account.js      账户迁移与排行榜
  js/auth.js         邮箱验证码注册、登录、找回密码
  js/bridge.js       Tauri IPC 与本地冒烟检查
  js/web-bridge.js   浏览器同源 Cookie API
src-tauri/src/
  main.rs            应用命令、窗口、托盘与账户状态切换
  config.rs          内置服务器配置、本机覆盖及地址校验
  session_store.rs   Windows DPAPI 加密会话存储
  cloud.rs           HTTPS 云服务与迁移
  domain.rs          本地数据、校验、计时
  platform.rs        Windows 原生窗口、电源与开机启动
scripts/             构建产物整理、冒烟检查、网页资源同步
config/client.json   打包时内置的服务器地址
```

网页界面以此仓库 `src/` 为唯一编辑来源，修改后执行：

```powershell
npm run sync:web -- ../water-reminder-server/web
```

然后分别提交两个仓库。Go 后端部署、SMTP 配置、数据库备份与集成测试步骤见后端仓库 README。

提醒使用 Windows 原生置顶及前台激活机制；UAC 安全桌面、锁屏和部分独占全屏场景受系统限制，普通应用无法覆盖。自动化冒烟测试使用独立临时数据目录，检查 WebView2 界面、IPC、快捷记录、日历/趋势/账户/排行榜页面、原生电源监听和提醒窗口创建，不会修改真实饮水记录。
