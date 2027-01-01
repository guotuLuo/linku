# Getting started with linku

[中文指南](guide.md#安装与升级) · [Downloads](../README.md) · [Release notes](https://github.com/guotuLuo/linku/releases)

linku brings Codex, OpenCode and DeepSeek Harness sessions together by project. Review a diff on your computer, leave a comment on a line or ask another agent to check the change. The iPhone app connects to the same desktop sessions.

## Install on your computer

Install and sign in to at least one of the three command-line tools first. linku uses its local configuration. The interface is in Chinese, so the steps below include the labels you’ll see on screen.

Download the ZIP for your platform from the [project page](../README.md). Each release lists the SHA-256 checksums for its files. Before upgrading, finish any running tasks, close linku and [back up your workspace](guide.md#工作区与备份).

### Built-in updates

Install v1.8.0 or later once using the steps below. From then on, open **我 → 软件更新** (your name → Software Update). The default checks GitHub Releases on startup and about every six hours. Downloads are verified against the signed manifest, size and SHA-256. No workspace content or credentials are sent. You can choose to be notified only (仅检查) or check manually (手动).

Click **重启并更新** to restart. If there is a Windows shortcut or a writable Mac app, the default also applies updates on a clean quit. Active tasks, queued messages, drafts, attachments, transfers and terminals postpone installation. Windows keeps the previous folder and redirects matching shortcuts. macOS keeps a hidden backup beside the app. If installation fails, open the release page to update manually. On iPhone, tap the info icon before pairing or open **设备 → 软件更新**. Share the new project link with your Mac and reinstall with Xcode using the same team and bundle identifier.

### Windows x64

Extract the entire `-win-x64.zip` archive. The Windows build is unsigned. To run it as a portable app, open `linku.exe`. To install it for your account and create a shortcut, open PowerShell in the extracted folder and run

```powershell
.\Install-linku.ps1 -UpdateShortcut
```

### macOS 12 or later on Apple silicon

Extract `-mac-arm64.zip` and move `linku.app` to Applications. The Mac build uses an ad hoc signature and has not been notarized. On first launch, Control-click linku in Finder and choose **Open**.

## Start a session

1. Click **我** (Me) or your nickname at the bottom of the sidebar to open your profile and appearance preferences. Select **引擎与账号** (Engines and accounts) and check that linku detects your CLI. `Ctrl+,` on Windows or `⌘,` on Mac opens General directly.
2. Choose **打开文件夹** (Open folder), select a project and pick an agent below the message box. Use **只读** (Read-only) to explore the project.
3. After an edit, open **本轮变更** (Changes this turn) to accept or reject individual hunks. Click a line to comment on it.

Press **Ctrl+K** on Windows or **⌘K** on macOS to search previous sessions. linku stores history and attachments on your computer. Depending on your CLI configuration, prompts, files and command output may go to a model provider.

### Resume an existing agent session

Open the composer menu and choose **导入本机会话** to find local Codex, DSH or OpenCode sessions. Pick the original account and folder, then select **续接原会话** to continue using the same native session ID. Confirm the folder if it is new to linku. Nothing is sent during import. **导入副本** creates a separate text copy. Imported sessions stay on the host. From session details, **同步本机记录** can append completed turns from another client.

## Move personal settings

Click your name in the sidebar to export or import an encrypted settings file. Google and Apple sign-in are optional and require a configured Supabase project. Cloud transfers are manual. A restore shows a preview before applying it. Prompt snippets are opt-in. Chats, project contents, credentials and grants stay local. See the [setup guide in Chinese](account.md).

Opening the Codex model selector reads the chosen provider’s catalog and keeps accounts separate. Refresh after changing a key or provider. If your gateway does not list models, enter a model ID manually.

Unlinking an additional Codex directory pauses its pending messages and revokes session editing and phone access for its conversations. Local history and login files remain intact. Starting with 1.7, select the same directory to restore those bindings. Giving another directory the same name will not restore access.

## Connect an iPhone

The iPhone download is an **Xcode project**. You’ll need a Mac with Xcode 16 or later, an iPhone running iOS 17 or later, a [self-hosted relay](iphone.md#自建个人中转) and linku 1.7 or later running on an awake computer.

1. Extract `-ios-source.zip`, open `linku.xcodeproj` and select your signing team under **Signing & Capabilities**. Select your iPhone and press **⌘R**. See the [device setup guide](../ios/README.md) for signing details.
2. On the desktop, open **设置 → 设备配对 → 手机远程** (Settings → Device pairing → Phone remote). Connect your relay, then choose **配对手机** (Pair phone) and scan the code inside the linku app.
3. Under **会话与权限** (Sessions and permissions), select the sessions to share and save. Enable messaging and tool approvals separately. New devices start with an empty session list.
4. Enable model selection and diff review as needed. Grant individual projects under **授权项目** for file browsing and downloads, uploads of new files (8 MiB per file), or a separate remote terminal. Shell commands run with your desktop account privileges and can access files outside the project. The desktop reconnects after relay downtime without replaying messages or commands.

[Build from source](development.md) · [Report an issue](https://github.com/guotuLuo/linku/issues) · [AGPL-3.0](../LICENSE)
