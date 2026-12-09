# 轻饮 · Rust Windows 喝水提醒

轻饮 2.0 使用 **Rust + Tauri 2 + Windows WebView2**，替换 Electron、Node.js 和随应用分发的 Chromium。界面保留原来的 HTML/CSS/JavaScript；数据保存、定时提醒、系统托盘、开机启动及电源监听全部由 Rust 实现。

## 体积实测

同一台 Windows x64 机器上构建：Electron 1.0.2 安装包 121,296,380 字节（115.68 MiB），Rust 2.0.0 MSI 1,769,472 字节（1.69 MiB），缩小 98.54%；独立程序 3,534,848 字节（3.37 MiB）。该比较不包含系统共享的 WebView2 运行时；若系统缺少运行时，安装时还需额外下载。

## 安装与升级

支持 Windows 10 / 11 x64。执行 `npm run build` 后，安装包和独立程序统一输出到 `dist/`。其中 `qingyin.exe` 已内嵌界面，可直接运行，无需携带源码，但系统必须安装 WebView2。安装包在检测到缺少 WebView2 时会联网下载，未包含完整浏览器运行时。

从 Electron 版升级前，请在旧版托盘菜单选择“退出轻饮”，避免两个版本同时记录或提醒。Rust 版直接使用 `%APPDATA%/water-reminder/water-data.json`，兼容旧版 JSON 记录、历史目标、设置和导出备份，无需手动迁移。首次升级建议先导出备份。原开机启动已启用时，正常启动新版会将启动项指向新版程序；使用免安装版后不要随意移动程序。

## 功能

- 今日饮水：450 / 500 ml 快捷记录，自定义饮水量默认 450 ml，删除误记及补记过去日期。
- 每日目标：按生效日期保存，调整当前目标不改写历史目标。
- 趋势统计：最近 7 / 30 / 365 天，累计量、日均量、达标天数与明细；年度图按自然月汇总。
- 日历：查看每日水量、目标和达标情况，点击日期补记。
- 无声提醒：默认屏幕居中，可选右下角；主动显示、获取焦点并持续置顶，直到手动处理。支持 450 / 500 ml 记账及延后 10 分钟。
- 托盘：关闭主窗口后继续提醒，托盘菜单提供记录、打开及退出。
- 开机启动：登录 Windows 后静默进入托盘。
- 备份：导出与恢复 JSON，写盘失败不更新内存记录，保留上一版本与恢复前备份。

默认每日目标 2000 ml、间隔 60 分钟、08:00–22:00 提醒、达标后暂停、开机启动关闭。目标和时段均可自行调整。

## 提醒与 Windows 电源状态

Rust 直接注册 `GUID_SESSION_DISPLAY_STATUS`、会话锁定及系统电源通知，无需 PowerShell 子进程。息屏、锁屏和休眠期间暂停提醒，恢复后重新等待完整间隔。重复亮屏通知不重置计时。每秒检查到期时间，明显时间跳变或长暂停后重新计时，不补弹历史通知。

提醒使用 Windows `HWND_TOPMOST` 持续置顶。Windows 锁屏、UAC 安全桌面及独占全屏游戏无法保证覆盖。右下角定位使用显示器工作区避开任务栏，多显示器和不同 DPI 仍建议在实际设备测试。

## 数据安全

数据格式沿用版本 1。保存时先写临时文件并刷盘，再用 Windows `MoveFileExW` 的替换与写透选项更新数据文件。自动备份为 `water-data.json.bak`。主文件损坏时保留 `.damaged-时间戳` 并从有效备份恢复；备份也损坏则报错停止启动，不清空数据。恢复外部备份前另存 `.before-import-时间戳`。

数据只保存在本机，不需要账户，也不上传记录。测试运行使用独立的临时目录，不接触真实饮水数据。

## 目录结构

```text
water-reminder/
├── src/                      # 前端页面与静态资源
│   ├── index.html            # 主窗口
│   ├── reminder.html         # 提醒窗口
│   ├── js/                   # 页面逻辑与 Rust 调用桥接
│   └── styles/               # 样式
├── src-tauri/                # Tauri / Rust 工程
│   ├── src/                  # 主程序、数据与计时、Windows 接口
│   ├── icons/                # 应用图标
│   ├── capabilities/         # 窗口权限配置
│   ├── Cargo.toml
│   ├── Cargo.lock
│   ├── build.rs
│   └── tauri.conf.json
├── scripts/                  # 发布文件归集与界面检查入口
├── dist/                     # 当前发布文件，构建生成，不提交 Git
├── package.json
├── package-lock.json
├── .editorconfig
├── .gitattributes
├── .gitignore
└── README.md
```

Rust 单元测试随模块放在 `src-tauri/src/` 的 `#[cfg(test)]` 中。`node_modules/`、`src-tauri/target/` 和 `src-tauri/gen/` 是依赖、编译缓存及生成文件，按需生成并由 Git 忽略。清理后可通过 `npm ci` 和构建命令重新生成。

## 开发与构建

需要 Rust stable（MSVC）、Visual Studio C++ Build Tools、Windows SDK、Node.js 和 WebView2。

```powershell
npm ci
npm start
npm test
npm run build
npm run test:smoke
```

若当前终端尚未识别 Cargo，将 `%USERPROFILE%/.cargo/bin` 加入 PATH，或重新打开终端。

Rust 单元测试覆盖旧格式兼容、日期及数值校验、跨午夜时段、重复电源事件、恢复计时和文件持久化。`--smoke-test` 在独立数据目录中检查真实 WebView2 页面、IPC、450/500 ml 增删、统计日历设置页面、原生电源监听及提醒窗口创建，结果写到 `%TEMP%/qingyin-rust-smoke/ui-result.json`，失败返回非零退出码。

发布构建开启尺寸优化、LTO、单代码生成单元和符号剥离。依赖锁定于 `Cargo.lock` 与 `package-lock.json`。安装包未配置代码签名。

参考：[Tauri Windows 前置条件](https://v2.tauri.app/start/prerequisites/)、[WebView2 安装策略](https://v2.tauri.app/zh-cn/distribute/windows-installer/)。
