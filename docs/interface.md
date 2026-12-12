# 轻饮界面设计与验收

轻饮最常用的操作是记一杯水。目标、提醒和同步都要容易找到，日常记录时又不需要每个选项都争夺注意力。沿用绿色 #187a60，实色优先用于当前任务的主要操作。

## 对照过的产品

| 界面 | 观察 | 在轻饮里的处理 |
| --- | --- | --- |
| [GitHub Issues](https://github.com/microsoft/vscode/issues) | 新建议题有单独的主按钮，过滤、排序和显示方式放在列表上方。 | 趋势和排行榜使用紧凑的分段选择，翻页按钮降低视觉权重。单条删除随悬停或键盘焦点显示。 |
| [Linear 登录](https://linear.app/login)与[通知设置](https://linear.app/changelog/2020-11-19-notification-settings) | 登录选项同宽，设置分组内的开关对齐。 | 登录与第三方入口共用宽度，提醒开关靠右对齐，减少装饰性边框。 |
| [Todoist 登录](https://app.todoist.com/auth/login)与[高级设置](https://www.todoist.com/inspiration/hidden-features-todoist) | 中文表单的标签与输入区域紧密相邻，清理本机数据有独立入口。 | 表单保留常驻标签。本地记录有独立区域，须查看明细后才能清空。 |
| [Notion 偏好设置](https://21notion.com/docs/notion-download)与[macOS 系统设置](https://support.apple.com/guide/mac-help/find-system-settings-mchl8d10839d/mac) | 左侧解释设置，右侧直接显示选中的值。 | 设置区限制行宽，紧邻的容量值成对排列，单位随数字一同聚焦。 |
| [Google 日历](https://support.google.com/calendar/thread/185381778/my-google-calendar-changed-language-from-english-to-zulu-and-the-country-from-australia-to-cuba?hl=en)与[Stripe 统计页](https://support.stripe.com/questions/dashboard-home-page-charts-for-business-insights?locale=en-GB) | 关联的时间字段对齐，选择状态和主要操作易于辨认。 | 提醒起止时间保持一组。时段切换与翻页独立，翻页只替换记录。 |

## 控件与交互

- 同一行的字段和按钮共用高度和 8 像素圆角。桌面常规控件高 36 像素，资料编辑和对话框使用 40 像素，登录表单使用 44 像素。手机上优先保留触控空间。
- 保留原生选择框的键盘和触屏操作。支持[自定义选择器](https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Forms/Customizable_select)的桌面浏览器显示绿色选中标记，其他环境使用系统选项菜单。
- 单条记录的删除按钮隐藏时不能拦截点击。鼠标移入或键盘聚焦显示，触屏先点记录再操作。批量清空与普通操作分开，确认时默认聚焦取消。
- 本地记录与云端账户分区显示。本机管理包括已经同步的本地副本。删除和清空只修改当前电脑或当前浏览器中的饮水记录，保留云端数据、历史目标、偏好和用户导出的备份文件。

## 验收

在电脑、窄窗口和手机上检查日期、单位、按钮与文字。使用独立测试账户覆盖已同步和待同步混合列表，验证删除单条、最后一页、取消清空、多标签页更改、退出再登录以及重启后的持久化结果。检查旧的清空确认不能删除后加入的记录。
