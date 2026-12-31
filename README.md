<div align="center">
  <p>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/linku-dark.webp">
      <img src="docs/assets/linku-light.webp" alt="linku" width="184">
    </picture>
  </p>
  <p>在同一个窗口里用 <strong>Codex</strong>、<strong>OpenCode</strong> 和 <strong>DeepSeek Harness</strong> 写代码。</p>
  <p>
    <a href="https://github.com/guotuLuo/linku/releases/latest"><strong>下载 Windows 版</strong></a> &nbsp;·&nbsp;
    <a href="https://github.com/guotuLuo/linku/releases"><strong>下载 macOS 版</strong></a> &nbsp;·&nbsp;
    <a href="docs/iphone.md"><strong>iPhone 远程</strong></a> &nbsp;·&nbsp;
    <a href="docs/guide.md">使用指南</a> &nbsp;·&nbsp;
    <a href="CHANGELOG.md">版本记录</a>
  </p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workbench-dark.webp">
    <img src="docs/assets/workbench-light.webp" width="100%" alt="linku 工作台示例。左侧按项目列出会话，中间是 Codex 对阅读进度问题的回复，右侧显示代码和测试的改动。">
  </picture>
</p>

换了本书，阅读器怎么还停在第 42 页？上图里，Codex 修好了这个问题，还补了个测试。

要请 OpenCode 复查，点回复下的「交给其他 Agent」，选中同一个项目，点「附加变更」。在草稿里加一句「升级前存的页码怎么办？」再发送。原来的对话还在，编辑权限也不会跟过去。

## 第一次打开

1. 先在本机配置好任意一个命令行工具。linku 沿用它的账号和模型配置。
2. Windows x64：从[最新发布](https://github.com/guotuLuo/linku/releases/latest)下载以 `-win-x64.zip` 结尾的压缩包，完整解压。在 `linku.exe` 所在目录打开 PowerShell，运行 `.\Install-linku.ps1 -UpdateShortcut`。
3. macOS（Apple Silicon）：下载以 `-mac-arm64.zip` 结尾的压缩包，解压后把 `linku.app` 移到「应用程序」。首次启动在 Finder 中按住 Control 点按 `linku.app` 再选「打开」。
4. 打开「设置 → 引擎与账号」检查连接。点「打开文件夹」选一个项目，先用「只读」问问程序从哪里启动。

linku 原名 BullBear。Windows x64 和 macOS（Apple Silicon）测试版。Windows 程序未签名，macOS 程序为 ad-hoc 签名、未公证。升级前先退出旧窗口，备份工作区并保留原数据目录。[安装与升级](docs/guide.md#安装与升级)

## 回到项目

- **接着上次聊。** 从左侧打开会话，继续用原引擎追问。记不清标题时，按 `Ctrl+K`（macOS 用 `⌘K`）搜一段回答、代码或附件名。
- **边看边改。** 在项目文件里选中几行引用到对话。改完点「本轮变更」，可以逐块接受、拒绝，或点一行写批注。
- **对照两种方案。** 右键另一条会话，选「在右侧打开」。收起分屏，两边的文字草稿都会留下。

[会话和附件保存在本机](docs/guide.md#工作区与备份)。发送时，所选引擎可能把提问、文件和命令输出交给模型服务。

[反馈问题](https://github.com/guotuLuo/linku/issues) · [从源码运行](docs/development.md) · [企业接入](ENTERPRISE.md) · [AGPL-3.0](LICENSE)
