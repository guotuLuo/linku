# 版本记录

[下载最新版](https://github.com/guotuLuo/linku/releases/latest) · [升级与备份](docs/guide.md#安装与升级) · [早期版本](#早期版本)

点击版本号查看对应的 Windows x64、macOS 或 iOS 工程压缩包、校验值和代码差异。

## [v1.7.0](https://github.com/guotuLuo/linku/releases/tag/v1.7.0) · 三端工作台、手机项目工具与个人设置

- iPhone 可以逐行查看代码差异、浏览项目、预览和传输文件、切换模型与推理等级。快速模式单独设置。电脑按设备和项目分别授权，原有配对不会自动取得新权限。
- 新增按行执行的手机远程终端，默认关闭。命令拥有电脑当前用户的权限，可能访问项目之外的文件。只为可信设备开启。详见[授权与操作说明](https://github.com/guotuLuo/linku/blob/v1.7.0/docs/iphone.md)。
- 修复 Mac 等平台的 Codex 自定义配置只显示默认模型的问题。按所选配置读取 API 返回的模型并支持分页，读取失败可以重试。保留手动填写模型 ID。重新关联本版取消关联的原账号目录后可以续接旧会话，不会恢复编辑授权或重发排队消息。
- 桌面和手机调整了会话列表、输入框、代码高亮、按钮和明暗配色。桌面菜单支持方向键、回车和 Esc，点空白处收起，输入框可用上下键回看问题。
- 点击左下角头像可以改名和迁移加密设置。可通过自有 Supabase 项目选配 Google 或 Apple 登录，手动同步设置。默认不连接云端，会话、文件、路径和密钥不参与同步。详见[账号配置](https://github.com/guotuLuo/linku/blob/v1.7.0/docs/account.md)。
- 中转重启、连接无响应或电脑唤醒后，桌面端会重新建立连接。断线期间的消息和命令不会自动重发。
- iPhone 版提供原生 Xcode 工程，需要在 Mac 上签名安装。Windows 和 macOS 请沿用原工作区，升级前保留备份。

## [v1.6.0](https://github.com/guotuLuo/linku/releases/tag/v1.6.0) · 原生 iPhone 远程工作台

- 用 iPhone 上的 linku 扫描桌面端「设置 → 设备配对」里的二维码。在手机上查看授权会话、项目和任务进度，续聊、新建会话、停止任务、回答问题或处理审批。
- 默认不共享任何会话。项目和会话分别授权，编辑需要每轮确认。断线只恢复同步，不自动重发。可随时在电脑上撤销设备。
- 中转服务独立部署，仅转发加密消息。电脑和手机主动连接，无需开放电脑端口。需保持电脑和工作台运行。
- iOS 17 及以上，提供 SwiftUI 工程。使用 Mac 和 Xcode 在自己的设备上签名安装。详见[配对与部署指南](https://github.com/guotuLuo/linku/blob/v1.6.0/docs/iphone.md)。

## [v1.5.2](https://github.com/guotuLuo/linku/releases/tag/v1.5.2) · Windows 桌面版统一使用 Electron

- 双击 `linku.exe` 和通过快捷方式打开时都使用内置 Electron，移除 WebView2 回退、系统 Node.js 桌面入口和重复的网页资源。独立浏览器入口 `linku-Web.cmd` 仍可手动运行。
- 保留原工作区和版本间的窗口唤回。打开文件夹时对话框随主窗口居中，导出 Markdown、PDF 或 PNG 时使用系统保存框。
- 本次提供 Windows x64 安装包。若在解压目录启动遇到 `0x80000003`，请按安装说明使用当前用户的安装目录。macOS 版本可在[发布列表](https://github.com/guotuLuo/linku/releases)按平台查找。

## [v1.5.1](https://github.com/guotuLuo/linku/releases/tag/v1.5.1) · Codex 会话占用与 DSH 脚本执行

- 桌面版打开本机 Codex 原会话时连接并保留写入权。切走空闲会话即可交还，分屏各自管理，不修改 Codex 全局配置。
- 其他客户端先占用时显示连接状态。「等待原会话」最多等待 75 秒，支持倒计时和停止等待。只重试连接，接回后原消息发送一次。
- 修复 Windows 上 DSH 在「最近」里能写文件却无法执行的问题。可编辑会话可在选定目录运行脚本，支持关闭 PowerShell，保留只读和组织策略限制。
- 本次提供 Windows x64 安装包。macOS 版本可在[发布列表](https://github.com/guotuLuo/linku/releases)按平台查找。

## [v1.5.0](https://github.com/guotuLuo/linku/releases/tag/v1.5.0) · macOS 版

- 新增 macOS（Apple Silicon）桌面版：解压 `linku-1.5.0-mac-arm64.zip`，把 `linku.app` 移到「应用程序」。程序为 ad-hoc 签名，未经过 Apple 公证；首次启动在 Finder 中按住 Control 点按 `linku.app` 后选择「打开」。
- macOS 使用系统菜单栏和隐藏式标题栏，支持 ⌘C/⌘V 等编辑命令、⌘K 搜索，关闭窗口后可从 Dock 重新打开。快捷键提示和引导（⌘Enter）跟随平台。
- 从 Finder 启动时会补全 Homebrew、`~/.local/bin`、`~/.opencode/bin`、npm 全局目录以及 nvm/fnm 中的 PATH，并自动找到 Codex、OpenCode 和 DSH。桌面版数据位于 `~/Library/Application Support/linku`。
- Windows x64 继续提供同一版本号的压缩包，安装、数据目录和便携工作区保持不变。

## [v1.4.0](https://github.com/guotuLuo/linku/releases/tag/v1.4.0) · BullBear 更名为 linku

- 桌面版、网页版和快捷方式换用黑底白环、右上蓝弧的新图标。Windows 启动程序改为 `linku.exe`。
- 升级时先退出旧窗口，在解压目录运行 `.\Install-linku.ps1 -UpdateShortcut`，从「linku 工作台」打开。原来的会话、项目、账号配置和工作区路径继续使用。
- 「最近」里的新对话默认写入桌面上的 `linku` 文件夹。已选的文件夹和已有文件保持原位。
- 保留 `BullBear-Desktop-Data`、`BullBear-Web-Data`、`portable-root.txt` 和 `BULLBEAR_*` 环境变量，无需移动或改名。

## [v1.3.2](https://github.com/guotuLuo/linku/releases/tag/v1.3.2) · 在「最近」里直接写文件

- 桌面版的 Codex、DSH 和 OpenCode 新旧会话都可以直接创建和修改文件。默认写到桌面下的 `BullBear`，遇到同名 Git 仓库或已打开的项目时使用 `BullBear 文件`。
- 点输入框下方的「可编辑」可切到桌面、其他文件夹或只读。保留原会话和上下文，无需新建项目。排队中的消息沿用原目录。
- 保留项目原有的授权方式。Codex 需要额外确认时会显示单次文件改动。手机、团队入口及临时浏览器入口不增加写权限。

## [v1.3.1](https://github.com/guotuLuo/linku/releases/tag/v1.3.1) · 修复 Codex 查看后无法续聊

- 在 Codex 中查看会话后，如果其他客户端仍占用写入权，BullBear 会先自动尝试重连原会话。只重试连接，不重复发送问题。
- 持续占用时，可以选择「等待原会话」，也可以点「分支续聊」从上次成功的回复创建独立的 Codex 分支。问题和附件会带入输入框，确认后发送，原会话和草稿保留。
- 兼容旧版本没有保存原生轮次编号的记录。无法核对分支位置时保留原记录，不自动改用其他会话。

## [v1.3.0](https://github.com/guotuLuo/linku/releases/tag/v1.3.0) · 任务中心、原生交互与并行审阅

- 侧栏有任务时显示入口，按 Ctrl+J 集中处理问题、审批、引导、暂停的队列和待验收结果。手机支持单独授权回答交互问题。
- 桌面端先加载会话摘要，打开时获取正文，实时进度按变化更新。长会话滚回底部时释放较早的渲染内容。
- 支持 Codex 原生计划、提问和按轮分支。会话详情可按需同步可识别的本机新记录。异常中断后保留历史，等待手动恢复。
- 在设置的「模型与工具」中保存账号与项目默认值，锁定项目配置，管理 Skill 快捷选择和可用的 MCP 开关。不同引擎的能力以本机接口为准。
- 同目录有编辑任务时可排队、改为只读或从 HEAD 建工作树。支持快进合并与已合并工作树清理。
- 审阅支持会话汇总、左右对比、跨文件批注。用 @ 加引擎名发起只读审阅，预览后自行发送，反馈可带回原会话。

## [v1.2.4](https://github.com/guotuLuo/linku/releases/tag/v1.2.4) · 更快地切换会话

单击侧栏会话立即打开，省去等候双击的 250 毫秒。双击仍能改名，改完回到刚才的会话，草稿也在。

长对话先显示最近 10 轮，往上滚动再加载前面的内容。搜索、大纲和会话详情仍能定位全部历史。引擎收到的上下文没有缩短。

同一工作区内切换会话时可复用模型列表。需要重新读取配置时，点模型菜单里的刷新按钮。

## [v1.2.3](https://github.com/guotuLuo/linku/releases/tag/v1.2.3) · 收紧新会话布局

桌面端新会话的空输入框从 840 × 116 缩到 720 × 94 像素，输入多行文字仍会自动增高。标题和快捷操作也小了一些。

窄窗口里优先缩短模型名，让发送按钮留在同一行。已经开始的对话保留原来的阅读宽度和输入框尺寸。

## [v1.2.2](https://github.com/guotuLuo/linku/releases/tag/v1.2.2) · 在输入框查看编辑权限

「编码」旁会显示「每次询问」或「本会话可编辑」。点它就能修改后续消息的授权，不会发送草稿。

- 默认每次询问。会话授权仅对当前项目、会话和引擎配置有效，重启、切回只读或计划模式后失效。
- 正在运行的任务沿用原权限。排队消息会标出待授权项，模式不同的指令不能插入本轮。引擎单独发起的工具审批仍需确认。

## [v1.2.1](https://github.com/guotuLuo/linku/releases/tag/v1.2.1) · 对齐输入选项菜单

「＋」菜单里的图标、操作名称和勾选标记各占一列。切换开关时文字不再移位，窄窗口也能显示完整的引擎名。

## [v1.2.0](https://github.com/guotuLuo/linku/releases/tag/v1.2.0) · 原生续聊与分块审阅

重新打开项目，Codex、OpenCode 和 DSH 可以接着各自的原生会话工作。点输入框旁的圆环查看上下文占用。空闲时可请求 Codex 压缩上下文。

- **换引擎复查。** 从回复创建接力草稿，选取问答、计划、变更或执行记录，核对后手动发送。项目记忆按引擎和配置分开保存。
- **逐块看改动。** 项目文件支持高亮、行号、引用和保存。任务面板可跟踪执行和文本变化，完成后可以逐块接受或拒绝。文件后来又被改过时会阻止回退。
- **找到原来的提问。** 用 `Ctrl+F` 查当前会话，`Ctrl+K` 跨会话搜索。可修改旧问题、切换版本、引用选中文字，或输入 `/` 选提示词。
- **导入与导出。** 在本机选取 PDF、DOCX、XLSX 的文字。对话可以导出为 Markdown、PDF 或 PNG 长图。

## [v1.1.15](https://github.com/guotuLuo/linku/releases/tag/v1.1.15) · 移除新会话插画

普通会话和项目会话都移除了输入框上方的牛熊插画、预留空白和设置开关。之前开启过插画的工作区也会使用新布局。应用图标保留。

## [v1.1.14](https://github.com/guotuLuo/linku/releases/tag/v1.1.14) · 在 DSH 会话中发送图片

普通会话和项目里都能把图片和文字一起发给 DSH，也能排队、编辑和重试。需要支持 ACP 图片输入的 DeepSeek Harness 和声明了图片能力的模型。

纯文字仍走 headless。将本地项目会话关联到 DSH 时，图片会随原生记录一起复制。

## [v1.1.13](https://github.com/guotuLuo/linku/releases/tag/v1.1.13) · 恢复深色侧栏

深色主题换回紫黑渐变侧栏，选中的会话和辅助文字更容易分辨。对话与代码区仍用纯色，浅色主题保持原样。

## [v1.1.12](https://github.com/guotuLuo/linku/releases/tag/v1.1.12) · 单行会话列表与 Windows 字体

侧栏里每条会话只占一行。悬停或用键盘聚焦可查看时间，运行、待确认和失败状态仍然可见。头像和名称回到左下角，外观和设置放在右侧。

- 新会话使用纯色背景，默认隐藏插画，保留已有的插画偏好。
- Windows 优先使用系统字体，窗口随显示器 DPI 缩放。保存栏宽等设置时，遇到文件短暂占用会自动重试。

## [v1.1.11](https://github.com/guotuLuo/linku/releases/tag/v1.1.11) · 重新布局工作台

「新建会话」和「打开文件夹」移到侧栏顶部。项目和最近会话分别显示数量，标题下方列出引擎和模型。

新会话页把标题、快捷操作和输入框放在中央。输入选项移到左下角，引擎、模型和推理强度靠近发送按钮。这个版本可以在「设置 → 通用」中关闭插画。

修复了滚动到较早的会话后，右键菜单刚打开就消失的问题。

## [v1.1.10](https://github.com/guotuLuo/linku/releases/tag/v1.1.10) · 长文本转附件与图片预览

往输入框粘贴长日志时，原来的问题会留在正文里。粘贴至少 2,000 个字符、至少 40 行，或使正文超出上限时，整段内容会转成 TXT 或 Markdown 附件。

- 可以拖放、粘贴或选择多个文件，发送前可编辑文字副本。每条消息最多 8 个附件，文字合计最多 128,000 字符。
- 点击图片可放大、平移或切换。每条消息最多 4 张，单张最多 4 MB，合计最多 8 MB。此版本仅支持用 Codex 或 OpenCode 的图片模型发送。
- 附件随草稿、队列和历史保存在本机。请备份明文目录 `store/attachments`。旧版只记录张数的图片无法补回。

## [v1.1.9](https://github.com/guotuLuo/linku/releases/tag/v1.1.9) · 调整队列顺序与实时引导

拖动手柄调整排队顺序，或用上下键移动。点铅笔在主输入框编辑，按 Enter 保存到原位置，Esc 取消。轮到正在编辑的消息时，队列会等你确认。

支持实时引导的 Codex 任务可以直接接收补充指令。点「引导」或按 `Ctrl+Enter`，收到引擎确认后才会移除排队项。DSH 和 OpenCode 可把消息移到队首，下一轮优先执行。

## [v1.1.8](https://github.com/guotuLuo/linku/releases/tag/v1.1.8) · 记住左右栏宽度

拖动项目栏或文件栏的边线调整宽度，两边分别保存。文件预览、代码变更和会话详情共用右栏宽度。

双击分隔线恢复自动宽度。也可以用 Tab 聚焦分隔线，按左右键移动，按住 Shift 微调，Enter 复位。

## [v1.1.7](https://github.com/guotuLuo/linku/releases/tag/v1.1.7) · 按用户安装到 Windows

新增安装脚本，解决部分 Windows 环境下从解压目录启动后无法写入项目的问题。脚本按版本安装程序，沿用原来的项目和会话。

从便携版升级时，请把新版解压到原版本旁边，保留同级的 `BullBear-Desktop-Data`。安装后从「BullBear 工作台」快捷方式启动。

## [v1.1.6](https://github.com/guotuLuo/linku/releases/tag/v1.1.6) · 原生项目会话

此版本保留供回退。在部分 Windows 环境中，直接从解压目录运行可能无法写入项目。日常使用建议[下载最新版](https://github.com/guotuLuo/linku/releases/latest)。

新建项目会话时，Codex 和 DSH 会按文件夹路径关联到各自的原生项目。追问和重启后仍使用同一个会话 ID。

## 早期版本

[v1.1.6 的附件](https://github.com/guotuLuo/linku/releases/tag/v1.1.6)中另有 `BullBear-0.1.0-to-1.1.5-legacy.7z`，收录 28 个 Windows 包和 23 个留存源码包。可用 7-Zip 按文件名选择性解压。

| 版本 | 主要变化 |
| --- | --- |
| 1.1.5 | 消息排队、暂停和恢复 |
| 1.1.4 | 单轮与会话编辑权限，DSH 命令受限提示 |
| 1.1.3 | 文件夹选择窗口跟随主窗口居中 |
| 1.1.2 | 会话右键菜单和分屏 |
| 1.1.1 | 单独复制代码块，保留 Markdown 原文 |
| 1.1.0 | 个人工作台、设置页和可选团队入口 |
| 1.0.2 | 对齐用量统计明细 |
| 1.0.1 | 合并桌面标题栏与窗口按钮 |
| 1.0 | 个人会话、项目、Git、团队助手与设备配对 |
