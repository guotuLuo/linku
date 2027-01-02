# Getting started with linku

[中文指南](guide.md#安装与升级) · [Downloads](../README.md) · [Release notes](https://github.com/guotuLuo/linku/releases)

linku brings Codex, OpenCode and DeepSeek Harness sessions together by project. Review a diff on your computer, leave a comment on a line or ask another agent to check the change. The iPhone app connects to the same desktop sessions.

## Install on your computer

Install and sign in to at least one of the three command-line tools first. linku uses its local configuration. The interface is in Chinese, so the steps below include the labels you’ll see on screen.

Download the ZIP for your platform from the [project page](../README.md). Each release lists the SHA-256 checksums for its files. Before upgrading, finish any running tasks, close linku and [back up your workspace](guide.md#工作区与备份).

### Built-in updates

Install v1.8.0 or later once using the steps below. From then on, open **我 → 软件更新** (your name → Software Update). The default checks GitHub Releases on startup and about every six hours. Downloads are verified against the signed manifest, size and SHA-256. No workspace content or credentials are sent. You can choose to be notified only (仅检查) or check manually (手动).

Click **重启并更新** to restart. If there is a Windows shortcut or a writable Mac app, the default also applies updates on a clean quit. Active tasks, queued messages, drafts, attachments, transfers and terminals postpone installation. Windows keeps the previous folder and redirects matching shortcuts. macOS keeps a hidden backup beside the app. On iPhone, tap the version on the connection screen or open **设备 → 软件更新**. Download the verified project, share it with your Mac and reinstall with Xcode using the same team and bundle identifier.

### Windows x64

Extract the entire `-win-x64.zip` archive. The Windows build is unsigned. To run it as a portable app, open `linku.exe`. To install it for your account and create a shortcut, open PowerShell in the extracted folder and run

```powershell
.\Install-linku.ps1 -UpdateShortcut
```

### macOS 12 or later on Apple silicon

Save drafts and wait for active tasks to finish. Quit the old version with **⌘Q**. Open the `-mac-arm64.dmg`, drag linku to Applications and replace the existing app. Launch from Applications. The build uses an ad hoc signature and has not been notarized. A ZIP is also available. To check which copy you launched, open **我 → 软件更新** and choose **在访达中显示** (Show in Finder).

## Start a session

1. Click **我** (Me) or your nickname at the bottom of the sidebar to open your profile and appearance preferences. Select **引擎与账号** (Engines and accounts) and check that linku detects your CLI. `Ctrl+,` on Windows or `⌘,` on Mac opens General directly.
2. Click **+** beside **项目** (Projects), select a folder and pick an agent below the message box. Use **只读** (Read-only) to explore the project. The **+** on a project row starts a conversation in that folder.
3. After an edit, open **本轮变更** (Changes this turn) to accept or reject individual hunks. Click a line to comment on it.

Drag a project name to reorder it, or focus the name and use **Alt+↑/↓** (Option on Mac). Adding a folder links resumable Codex and DSH sessions with that exact working directory. Right-click an existing project and choose **同步本机会话** to find new sessions without changing existing titles or restoring archived threads. linku reads the available questions and answers throughout each log and keeps the native session ID for follow-ups. For an existing import, open **会话详情 → 同步本机记录** while the session is idle. Archive state, local replies, drafts and custom titles stay in place. Long logs are read in blocks. Original attachments, internal reasoning and raw tool results stay with the engine.

Press **Ctrl+K** on Windows or **⌘K** on macOS to search previous sessions. linku stores history and attachments on your computer. Depending on your CLI configuration, prompts, files and command output may go to a model provider.

### Reading replies

Web links in new and imported replies open in the default browser. Right-click a link in the desktop app to copy its address. Only HTTP and HTTPS links are active. Code stays literal and external images are never fetched when displaying a reply.

Scroll sideways within a wide table. Use the copy icon in the header to paste rows and columns into a spreadsheet, or **复制** below the reply to copy the original Markdown and link destinations.

### Resume an existing agent session

Choose **导入本机会话** from the composer menu. Use **全部** to search across Codex, DSH and OpenCode and select multiple sessions. **续接原会话** resumes the original native session and working folder. Confirm the folder if it is new to linku. Importing sends no messages. **导入副本** creates a separate text copy. You can use **同步本机记录** in session details to append completed turns from another client.

## Move personal settings

Click your name to export or import encrypted settings. Google and Apple sign-in are optional and require a configured Supabase project. Restore settings from a preview and opt into prompt snippets if needed. Cloud backups exclude chats, project contents, credentials and grants. See the [account guide](account.md).

Opening the Codex model selector reads the chosen provider’s catalog and keeps accounts separate. Refresh after changing a key or provider. If your gateway does not list models, enter a model ID manually.

Unlinking an additional Codex directory pauses its pending messages and revokes session editing and phone access for its conversations. Local history and login files remain intact. Starting with 1.7, select the same directory to restore those bindings. Giving another directory the same name will not restore access.

## Connect an iPhone

The iPhone download is an **Xcode project**. Use Xcode 16 or later, iOS 17 or later, a [self-hosted relay](iphone.md#自建个人中转) and linku on an awake computer. Update both clients to 1.8.1 for personal sync and session imports.

1. Extract `-ios-source.zip`, open `linku.xcodeproj` and select your signing team under **Signing & Capabilities**. Select your iPhone and press **⌘R**. See the [device setup guide](../ios/README.md) for signing details.
2. On the desktop open **我 → 设备配对 → 手机远程** and connect your relay. For direct sign-in, [configure the private account directory](account.md#同账号连接-iphone), then enable **同账号免扫码连接** and copy the public login configuration. Tap **账号登录** on the iPhone, paste the configuration once, sign in and pick your computer. If already paired, sign in from the Device tab.
3. Without an account service, select **信任这台 iPhone** and scan a QR code in the app. Personal phones show all projects in desktop order, even empty folders. Tap **+** beside **项目** to add a folder. Long-press a project to reorder it or sync native sessions. The folder icon opens the manual import picker. Restricted pairing still starts with an empty list. Select individual sessions under **会话与权限** and save.
4. Enable model selection and diff review as needed. Grant individual projects under **授权项目** for file browsing and downloads, uploads of new files (8 MiB per file), or a separate remote terminal. Shell commands run with your desktop account privileges and can access files outside the project. The desktop reconnects after relay downtime without replaying messages or commands.

[Build from source](development.md) · [Report an issue](https://github.com/guotuLuo/linku/issues) · [AGPL-3.0](../LICENSE)
