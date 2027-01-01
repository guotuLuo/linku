# 从源码运行 linku

在 Windows x64 或 macOS（Apple Silicon，macOS 12 及以上）上用 Node.js 22.18 或更新版本和 npm 开发。仓库使用 SHA-256 对象格式，需要另一个工作副本时请直接从远端克隆。

```powershell
npm ci
npm test
npm start
```

`npm start` 启动 Electron。只调试网页时可以用 `npm run web`，打开控制台打印的本机管理链接。链接含访问凭据，请勿分享。要与日常工作区隔离，可以在启动前为当前 PowerShell 窗口指定一个新目录。

```powershell
$env:BULLBEAR_DATA = Join-Path $env:TEMP ("linku-" + [guid]::NewGuid())
```

macOS 上用同样的 `npm ci`、`npm test` 和 `npm start`，隔离数据目录可以这样指定：

```sh
BULLBEAR_DATA="$(mktemp -d)" npm start
```

为兼容旧部署，环境变量沿用 `BULLBEAR_*` 前缀。

## 验证桌面和 iPhone

- `npm run build` 后运行 `node scripts/desktop-appearance.cjs`，可在命令末尾提供打包后的可执行文件路径。脚本使用临时工作区检查标题栏、会话、代码高亮、深浅色和窄窗口。设置 `LINKU_SCREENSHOTS` 可将截图保存在指定目录。
- Windows 下用 `node scripts/interaction.cjs` 验证键盘、菜单、输入历史和终端。`node scripts/phone-desktop.cjs` 验证一次性配对、授权、中转重启、重新打开应用和撤销。两者都使用隔离数据。
- GitHub Actions 的 `macOS release verification` 从指定提交构建 Apple Silicon 版，验证解压后的签名并启动应用。`iOS verification` 先检查 Swift 与桌面互通，再构建 iOS 设备目标并用模拟器联调。这些流程手动启动，不需要个人配对码或 Apple 签名材料。

## 代码入口

| 位置 | 用途 |
| --- | --- |
| `src/app.tsx`、`src/chat.tsx` | React 工作台、项目会话和输入框 |
| `shared/contracts.ts` | 前后端共用的通信类型 |
| `host/server.ts`、`host/types.ts` | 本机服务和主机私有类型 |
| `host/desktop.ts`、`host/web.ts` | Electron 桌面入口和独立浏览器入口 |
| `host/mac-menu.ts` | macOS 应用菜单（编辑、窗口和退出命令） |
| `src/platform.ts` | 界面的平台判断与快捷键文案 |
| `scripts/windows/` | Windows 启动器、系统文件夹选择器和安装脚本 |
| `scripts/package.mjs` | Windows 打包，使用[离线指南](guide.md)作为安装包内的 `README.md` |
| `scripts/package-mac.mjs` | macOS `linku.app` 与压缩包打包 |

`npm run typecheck` 检查主机、浏览器和 Service Worker。`npm run build` 同时执行类型检查，输出到 `build/`。`npm test` 先构建，再运行 `tests/*.test.cjs`。

## 隔离验证

浏览器测试需要本机 Chrome，可用 `CHROME_PATH` 指定可执行文件。三个引擎的路径可通过 `BULLBEAR_CODEX`、`BULLBEAR_OPENCODE` 和 `BULLBEAR_DSH` 指定。请用临时工作区、虚构的项目和模拟回复，避免重发实际会话。

| 命令 | 覆盖范围 |
| --- | --- |
| `npm run smoke` | 浏览器主流程、设备、权限和窄屏 |
| `node scripts/check-routes.cjs` | 构建后一次运行自动化测试与浏览器用例，对照 `shared/contracts.ts` 的 Api 接口逐项检查成功请求。结果写入 `build/route-coverage.json`，只统计名称和状态码类别，不记录请求内容。覆盖接口不代表穷尽每个参数组合 |
| `node scripts/interaction.cjs` | 菜单方向键、输入历史、焦点返回、空白处关闭、侧栏会话切换、分屏、个人入口、快速改选的连续性、按钮位置和减少动态效果 |
| `node scripts/account-ui.cjs` | 模拟系统保存框、账号服务和授权回调，覆盖昵称、加密迁移、预览、云端版本和退出 |
| `node scripts/desktop-appearance.cjs <可执行文件>` | 隔离模型与账号，验证配色、窗口、资料、项目拖动和键盘排序、添加目录时关联本机记录及右键同步。用 `LINKU_SCREENSHOTS` 指定截图目录 |
| `npm run smoke -- --operations` | 任务列表、交互计划、技能、只读审查、分屏差异和项目预设 |
| `npm run smoke -- --desk` | 文档、检索、改问、接力、记忆、导出、文件编辑和分块审阅 |
| `npm run smoke -- --attachments` | 多文件选择、长文本、图片缩放与回看 |
| `npm run smoke -- --electron` | Electron 窗口 |
| `npm run check:adapters` | 三种 CLI 对接本机模拟接口，需要安装相应工具 |
| `npm run check:adapters -- --project` | 项目模型选择、用量和临时文件变更 |
| `npm run check:adapters -- --native-project --auto-import` | 使用临时引擎目录和本机回环服务，验证 Codex、DSH 自动关联、同名项目隔离、重启后原 ID 续聊和 OpenCode 手动导入。去掉 `--auto-import` 可单测手动关联 |

## Windows 打包

使用空的版本目录。打包通过系统 .NET Framework 4.x 编译器生成 `linku.exe`。它负责工作区定位、旧版互斥、窗口唤回和原生对话框居中。桌面界面和本机服务均在内置 Electron 中运行。

```powershell
$env:BULLBEAR_VERSIONED = '1'
npm run dist
```

输出目录为 `release/linku-<版本号>-win-x64`。只压缩该目录。不要把同级的工作区、快捷方式、`portable-root.txt`、测试截图或个人配置放进发布包。安装或升级前先看[工作区与备份](guide.md#工作区与备份)。

打包后在同一个 PowerShell 窗口中运行以下命令。保留 `BULLBEAR_VERSIONED=1`，验证脚本才会使用刚生成的版本目录。加 `--installed` 可验证当前用户安装的同一版本。要验证另一个解压位置，将 `BULLBEAR_TEST_PORTABLE` 设为包含 `linku.exe` 的目录。所有桌面测试均使用临时工作区。

| 命令 | 检查内容 |
| --- | --- |
| `npm run smoke -- --exe` | Electron 窗口与重复启动 |
| `npm run smoke -- --web-exe` | 便携浏览器入口 |
| `npm run smoke -- --exe --frame` | 标题栏、最大化、还原、最小化、设置和用量布局 |
| `npm run smoke -- --exe --folder-picker` | 模拟系统选择结果，验证中文目录和取消操作 |
| `npm run smoke -- --exe --folder-layout` | 实测系统目录框在普通、移位和最大化窗口中的位置 |
| `npm run smoke -- --exe --codex-loopback` | 本机模拟对话、项目列目录和跨轮读取。可加 `--queue-steer`、`--attachments` 或 `--native-compact --export-dialog` 验证相应路径 |
| `npm run smoke -- --exe --dsh-loopback` | 隔离的 DSH 模型切换与两轮本机收发。可加 `--attachments` 验证图片、权限和原生历史 |

需要真实配置的选项请单独使用。`--exe --dsh-desktop` 读取本机 DSH 模型列表，`--exe --account` 查询当前 Codex 账号的方案和额度。`--exe --live-codex` 会在临时工作区向当前 Codex 账号实际发送一次「你是谁」，消耗模型额度并将截图保存在 `tmp/`。默认验证不执行这一步。

## macOS 打包

只能在 macOS 上为当前机器架构打包，目前发布 Apple Silicon 版本。脚本从 `app-icon.svg` 生成带圆角透明留白的 `linku.icns`，把主进程和网页资源打成 `app.asar`，写入 asar 头部的完整性哈希，再用 ad-hoc 签名并校验签名。

```sh
BULLBEAR_VERSIONED=1 npm run dist:mac
```

输出 `release/linku-<版本号>-mac-arm64/linku.app`、用于应用内更新的 ZIP 和用于手动安装的 DMG。磁盘映像内含应用及「应用程序」链接。脚本校验映像并打印两个制品的 SHA-256。构建使用 ad-hoc 签名，未公证。macOS 验证流程还会挂载映像，检查版本号、菜单和安装位置，使用隔离工作区验证关闭旧窗口后再启动新版的行为。

macOS 从 Finder 启动时只有精简的 `PATH`。`host/agents.ts` 的 `macPath()` 会在继承的 `PATH` 之后补上 Homebrew、`~/.local/bin`、`~/.opencode/bin`、npm 全局目录及 nvm/fnm 的 bin，`host/desktop.ts` 在启动服务前调用 `preparePath()`。改引擎探测时请保留显式的 `BULLBEAR_CODEX`、`BULLBEAR_OPENCODE`、`BULLBEAR_DSH` 覆盖，并运行 `tests/mac.test.cjs`。

## 维护发布说明

1. 同步 `package.json`、锁文件和相关说明。在[版本记录](../CHANGELOG.md)最上方沿用现有二级标题格式，写一段读者能直接验证的变化。需要注意的兼容性或升级限制写在该版本正文里。
2. 测试、打包并验证升级后历史。给通过验证的提交打 `vX.Y.Z` 标签。Windows 压缩包命名为 `linku-X.Y.Z-win-x64.zip`，Apple Silicon Mac 使用 `linku-X.Y.Z-mac-arm64.zip` 和同名的 `.dmg`。
3. 从 v1.8.0 起，稳定版同时提供 Windows、Mac、iOS 源码包和签名清单。保持 Xcode 两处版本号与 `package.json` 一致。iOS 压缩包只包含发布提交中的工程、配套源码与许可文件。使用 `node scripts/check-update.cjs <当前平台的完整 ZIP 路径>` 测试隔离目录下的升级与回退，Windows 测试要求同名解压目录位于 ZIP 旁。Mac 验证流程已包含这一步。下载并核对 Mac 制品后，在 Windows 发布机上运行以下命令。

   ```powershell
   $version = (Get-Content -Raw package.json | ConvertFrom-Json).version
   node scripts/sign-update.mjs --check
   npm run sign:update
   $notes = node scripts/release-notes.mjs "release/linku-$version-win-x64.zip" "release/linku-$version-mac-arm64.zip" "release/linku-$version-ios-source.zip" "release/linku-$version-mac-arm64.dmg" | ConvertFrom-Json
   $notes.name
   $notes.body
   ```

4. `sign:update` 读取三个已验证的 ZIP，签发 `release/linku-update.json`，不会联网。DMG 的校验值由发布说明单独列出。创建 GitHub Release 草稿，上传三个 ZIP 原件、DMG 及该 JSON，逐个核对远端标签、附件大小和 SHA-256 后再公开。保持清单名称不带版本号。发布后核对 [latest 更新入口](https://github.com/guotuLuo/linku/releases/latest/download/linku-update.json) 返回的是这份清单。保留旧版供回退。
   签名私钥只保存在发布机当前 Windows 用户的 `%LOCALAPPDATA%\linku-publisher\update-v1.dpapi`，由 DPAPI 保护。保留该用户配置和受保护的机器备份。不要把密钥、凭据或本地配置上传到代码仓库、Release 或 CI。桌面和 iPhone 均固定了对应的公钥。首次建钥后不要再次初始化。更换签名密钥前需要使用旧密钥发布包含新公钥的过渡版。旧密钥丢失时已有安装需要手动升级一次。

5. [首页](../README.md)的徽章由 Shields.io 从 GitHub 读取，更新可能有延迟。下载按钮指向 Windows ZIP、Mac DMG 和 iPhone 工程 ZIP。只更新本次提供了附件的平台，同步 README 中的链接、替代文字和[按钮图](assets/)里的版本号。逐个打开链接，核对文件名。
