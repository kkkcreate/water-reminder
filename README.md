# 轻饮 · Windows 客户端与网页界面

轻饮 3.0 使用 **Rust + Tauri 2** 提供 Windows 客户端，使用 **Go + MySQL** 提供多用户服务。保留原来的本地模式，并新增邮箱验证码注册、邮箱找回密码、云端同步与全用户排行榜。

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

支持 Windows 10 / 11 x64，依赖系统 WebView2。运行 `dist/qingyin-3.0.0.exe` 或安装 `dist/轻饮_3.0.0_x64_zh-CN.msi`。实际构建：独立程序 4,943,360 字节（4.71 MiB），MSI 2,531,328 字节（2.41 MiB），不包含系统共享的 WebView2 运行时；安装器在缺少 WebView2 时联网下载。

请先从旧客户端托盘菜单退出，再正常运行新版，避免两个版本同时提醒、写入同一份本地数据。本次构建使用带版本号的独立程序，保留原来的 `dist/qingyin.exe`。如果开启开机启动，新版正常启动会将启动项更新到新版路径，之后不要随意移动免安装程序。

不登录也能继续使用本地版全部功能。本地数据仍在 `%APPDATA%/water-reminder/water-data.json`，兼容原 Electron/Rust version 1 数据。升级前可先导出备份。

云服务器部署完成后，在「账户与同步」填入 `https://你的域名`，完成邮箱注册或登录。网页端直接访问相同地址，支持手机浏览器；系统置顶提醒、托盘、电源监听和开机启动需要 Windows 客户端。

## 迁移与同步

1. 保存旧数据的 JSON 导出副本。
2. 注册并验证邮箱，登录目标账户。
3. 在「账户与同步」点击「迁移本机记录」，确认记录数量与目标账户；跨电脑或网页端选择「导入 JSON 备份」。
4. 核对日历和历史目标。重复导入同一备份会跳过相同记录，存在同 ID 不同内容时整次取消。

登录不会自动上传或覆盖本地记录。桌面端的云数据和会话只保存在内存，退出账户或重新启动后回到原本的本地模式；重新登录即可读取云端记录。开机启动是设备设置，不随账户同步。空账户首次迁移继承旧设置；已有账户同日历史目标以云端为准。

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

```text
src/                 共用 HTML、CSS、JavaScript 界面
  js/app.js          今日、日历、趋势、设置
  js/account.js      账户迁移与排行榜
  js/auth.js         邮箱验证码注册、登录、找回密码
  js/bridge.js       Tauri IPC 与本地冒烟检查
  js/web-bridge.js   浏览器同源 Cookie API
src-tauri/src/
  main.rs            应用命令、窗口、托盘与账户状态切换
  cloud.rs           HTTPS 云服务与迁移
  domain.rs          本地数据、校验、计时
  platform.rs        Windows 原生窗口、电源与开机启动
scripts/             构建产物整理、冒烟检查、网页资源同步
```

网页界面以此仓库 `src/` 为唯一编辑来源，修改后执行：

```powershell
npm run sync:web -- ../water-reminder-server/web
```

然后分别提交两个仓库。Go 后端部署、SMTP 配置、数据库备份与集成测试步骤见后端仓库 README。

提醒使用 Windows 原生置顶及前台激活机制；UAC 安全桌面、锁屏和部分独占全屏场景受系统限制，普通应用无法覆盖。自动化冒烟测试使用独立临时数据目录，检查 WebView2 界面、IPC、快捷记录、日历/趋势/账户/排行榜页面、原生电源监听和提醒窗口创建，不会修改真实饮水记录。
