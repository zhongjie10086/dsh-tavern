# DSH Tavern · 社区修复版

基于 DSH 的文字游戏项目，支持导入 SillyTavern 人物卡、世界书、预设、正则和已兼容的脚本。此分支提供安装与游玩所需的代码和资源，适配的 DSH 内核为 **0.3.0-rc.4**。

本分支维护于 [zhongjie10086/dsh-tavern](https://github.com/zhongjie10086/dsh-tavern/tree/release-r15-clean)，源自 [flizzywine/dsh-tavern](https://github.com/flizzywine/dsh-tavern)。项目采用 [GNU AGPL-3.0](LICENSE)。[客户端源码](tavern-plugin/src/client)和[构建入口](bin/build-tavern-client.mjs)随分支提供。捆绑组件保留各自的[出处和许可](tavern-plugin/lib/vendor/THIRD-PARTY-NOTICES.md)。

## 安装

命令行安装需要 Node.js 24.22.3 至 24.x，或 26.13.1 及更高版本。安装器会准备独立的 DSH 运行环境，无需更改全局 DSH。当前修复版主要在 Windows 命令行环境验证；macOS、Linux、Desktop 与手机端未完成本轮实机验收。

Windows PowerShell：

```powershell
$env:DSH_TAVERN_HOST = 'cli'
$tavernInstaller = [Text.Encoding]::UTF8.GetString((New-Object Net.WebClient).DownloadData('https://cdn.jsdelivr.net/gh/zhongjie10086/dsh-tavern@release-r15-clean/install.ps1'))
Invoke-Expression $tavernInstaller
```

macOS / Linux：

```sh
curl -fsSL https://cdn.jsdelivr.net/gh/zhongjie10086/dsh-tavern@release-r15-clean/install.sh | DSH_TAVERN_HOST=cli sh
```

安装结束后使用终端显示的完整网页地址。之后可使用：

```text
dsh-tavern start
dsh-tavern open
dsh-tavern status
dsh-tavern stop
dsh-tavern restart
```

需要排查安装环境时可运行 `dsh-tavern doctor`。不要向他人公开带访问凭据的完整网页地址或未脱敏的诊断文件。

## 存档格式 5 与普通恢复保留

本版本首次安装或首次启动空数据目录时使用 format5。已有 format3/4 数据不会自动切换。format5 保留当前版本、额外最近 3 个非保护普通版本，以及剧情 checkpoint、rollback、regen、recovery、借用读与其他受保护根；无法确认用途或引用闭包的内容继续保留。到期版本的旧游标会明确报告过期。普通 SP 配置和局部世界书保存属于普通版本；剧情恢复点仍受保护。

在 CLI 安装上，运行 `dsh-tavern stop --for-backup` 会正常停服并等候配置与存档写入静稳。升级前停止使用该 Home 的所有服务，保留配套代码与完整 Home 备份，以下命令只针对该备份另行恢复出的离线数据副本。不要把原运行目录当作副本。`<data-copy>` 指副本里的 `profile-data/tavern/data`，marker SHA-256 是其中 `storage-format.json` 的文件摘要。

```sh
# 从零准备一个空的新数据目录；正常首次安装会自动执行等价初始化
node bin/migrate-page-storage.mjs --initialize-data <new-empty-data-dir> --offline-copy --old-processes-stopped
# 将已经迁成 format4 的离线副本升级到 format5
node bin/migrate-page-storage.mjs --upgrade-data <data-copy> --expected-marker-sha256 <marker-sha256> --offline-copy --old-processes-stopped
# 从已验证完整 Home 备份生成新的 format5 副本
node bin/migrate-page-storage.mjs --backup <verified-backup> --manifest-sha256 <backup-manifest-sha256> --output <new-output-dir> --boot <native-reader-module> --source-label <label> --retention-format5 --offline-copy --old-processes-stopped
# 恢复原迁移 prepared receipt 并发布，然后升级 format5
node bin/migrate-page-storage.mjs --recover-data <data-copy> --migration-id <uuid> --receipt-sha256 <prepared-receipt-sha256> --publish --retention-format5 --offline-copy --old-processes-stopped
```

受控升级只发布新格式标记并保留原 format4 标记副本；原有版本根、共享 SP/CAS 和 native Session 日志不裁剪。GC 先发布到期清单，再持久隔离、复核活根和文件身份、删除；中断隔离先恢复并重新规划。其他已登记的同 Home 进程仍活着时跳过回收。共享资源闭包不明、文件身份变化或新保护出现时保留并报告，不将硬链接 unlink 计作已释放其共享物理块。

不支持把 format5 原地改回 format4/3，也不能仅替换 marker 或代码来降级。回退须同时恢复升级前的配套代码与完整 Home 备份；已到期且完成回收的普通版本只能从此前独立备份恢复。

## 开始游玩

1. 打开页面，配置自己的模型服务和 API 凭据。
2. 导入人物卡；按卡片说明导入其需要的世界书、预设或插件。
3. 选择预设和模型，创建游玩会话。

本项目**不附带私人下载的 Izumi 等游玩预设、人物卡、聊天记录、API 配置或测试数据**。请自行从作者处取得所需内容；第三方脚本是否可用取决于其依赖和使用的接口。

`presets/tavern` 和 `presets/tavern-background` 是启动正文 Agent、后台结算和内置技能的程序配置，属于项目运行依赖，与用户导入的游玩预设不同。请保留这些目录。

## 游玩时常用的操作

- 选卡时可以切换画廊与列表，叠加标签筛选。在当前浏览器里，选卡页和卡库会分别记住筛选条件。常用对话可以加星收藏。
- 在「更多」中选择「查找本局附件」，按关键词定位可见文本附件的行号。用「隐藏或恢复楼层」可以让指定消息退出后续模型历史及附件检索。原文、剧情和已经发生的变量变化仍保留。要撤销剧情请用回退。授权脚本仍可读取完整历史。
- 在世界书中查看当前条件及本分支实际的提示词构建记录。动态模板和随机条件要到构建时才能确定。查看记录不会再次运行这些步骤。
- 编辑身份库后，选择应用到本局才会切换已有对话的身份。打开「任务状态」可分别查看正文、结算与插件进度。

## 找到新玩法和扩展入口

- 在游玩侧栏的「剧情玩法」中预览路线和人物设计，或给本局设置导演与行动检定。精修可先对比句子，再选择采用和撤销。随卡文风也可按局选择。
- 打开「连续朗读正文」选择本机中文声音。首次使用互动舞台可以只运行一次，也可以信任该卡。发行目录 `examples/lighthouse-stage` 的《灯塔值班》提供可导入的示例及一个更新版本。
- 在「脚本管理」中选择导入作用域。使用已适配的原版前端扩展时，可用以下命令把本机安装目录打包为 JSON，随后从「导入 JSON / JavaScript」打开，查看预览后保存。[SP 数据库 2.2.0](https://github.com/AlbusKen/shujuku/tree/f34c02b07ffe37cf85d55ee063902d4c02382c85) 打包后生成数据库包，请在数据库扩展管理中导入。酒馆助手的宿主接口与完整提示词模板随程序提供。LittleWhiteBox 的离线变量和任务工具使用同一命令并附加 `--whitebox-offline-tools`。原版全局 Helper 脚本和全局正则分别从脚本管理和迁移设置导入。

```sh
node bin/pack-st-extension.mjs "/path/to/installed-extension" "/path/to/extension.json"
```

本版还核对了 [Choice 2.3.0](https://github.com/Junwu-Git/choice/tree/9b509114b2e76d2f79effe6fc52fed262ab220e6)。使用 SP 时，原插件负责写入，酒馆保留可读取的副本。若只有缓存保存失败，请用重试保存入口补存，避免重复填表。升级前请备份整个数据目录，并核对已安装的插件版本。

## 数据与更新

用户导入的资源、存档和配置由本地安装的数据目录保存，不属于 Git 发布内容。搬家或更新前请备份自己的数据。

本分支已关闭应用内更新。更新时，请先备份并重新运行上方的安装命令。默认安装会核对版本和发布清单。指定旧提交安装时，旧版清单可能缺失或不适用。不要混用上游 `main` 的安装命令，也不要单独更换 DSH 内核。

## 发布内容

此分支包含运行代码、必要的编译产物和构建源码、安装器、依赖锁文件及第三方许可说明。不包含开发测试、测试工具、CI、截图、审阅日志或本机工作记录。开发测试保留在维护工作区；从本分支安装不需要它们。
