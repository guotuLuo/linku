# linku for iPhone

## 安装到自己的 iPhone

使用 Mac、Xcode 16 或更高版本，以及 iOS 17 或更高版本的 iPhone。请确认 Xcode 支持手机当前的系统版本。App 使用 SwiftUI 和系统框架，打开工程不需要安装 npm、CocoaPods 或其他依赖。

1. 下载并解压 iOS 工程。双击 `linku.xcodeproj`，选择 **linku** 方案。
2. 打开 Xcode → Settings → Accounts（或 Apple Accounts），登录自己的 Apple 账户。
3. 点左侧项目图标 → Targets → **linku** → Signing & Capabilities。保持 **Automatically manage signing** 开启，在 Team 选择自己的 **Personal Team**。如果提示标识符已被占用，将 Bundle Identifier 改成自己的唯一值，例如 `com.yourname.linku.personal`，以后继续用同一个标识符。
4. 首次用数据线连接 iPhone，按提示信任 Mac。需要时在 iPhone 的「设置 → 隐私与安全性 → 开发者模式」开启开发者模式，按提示重启并确认。
5. 在 Xcode 顶部把运行设备选为自己的 iPhone，按 **⌘R**。若出现不受信任的开发者提示，在「设置 → 通用 → VPN 与设备管理」中核对并信任本人的开发者证书。
6. 普通 Apple 账户可用 Personal Team 进行个人设备测试。免费描述文件签发后 **7 天**到期，届时用同一账户、标识符和工程重新运行。此下载是 Xcode 工程，需要在本机签名。

参阅 [Apple 关于 Personal Team 的说明](https://developer.apple.com/help/account/basics/about-your-developer-account/) 和 [开启开发者模式](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)。

## 更新工程

在连接页点右上角版本号，或打开「设备 → 软件更新」。可以自动或手动检查版本。发现新版后，可点「下载 iOS 工程」，校验完成后通过隔空投送发给 Mac。在 Xcode 中选择与旧版相同的 Team 和 Bundle Identifier，连接 iPhone 并按 ⌘R 覆盖安装。

## 连接电脑

1. 电脑和 iPhone 均升级到 1.8.1 或更高版本。保持电脑联网和唤醒，在「我 → 设备配对 → 手机远程」连接个人中转。只有电脑需要配置中转连接密钥。
2. **同账号登录**可按[账号设置指南](https://github.com/guotuLuo/linku/blob/develop/docs/account.md#同账号连接-iphone)启用「同账号免扫码连接」。手机在连接页点「账号登录」，首次粘贴电脑上的公开登录配置，登录后选择电脑。已有配对时直接打开手机「设备」页登录。
3. **个人扫码**无需账号服务。在电脑勾选「信任这台 iPhone」再点「配对手机」，用 App 扫码。也可给已配对的手机开启「同步全部会话和项目」。个人手机会自动显示已有和新增的未归档会话。
4. **限制共享范围**时直接生成二维码，用 App 扫码，或选择「输入配对码」。一次性配对码 5 分钟有效。受限设备默认列表为空，电脑需在「会话与权限」勾选可见会话和允许的操作，点「保存授权」。
5. 「设备」页可查看同步范围、授权和有效期，也可启用返回 App 时的身份验证或解除配对。手机授权 7 天后可重新登录或扫码，和 Apple 签名有效期分别计算。

## 使用范围

- 电脑上的 Codex、DSH 或 OpenCode 执行任务，沿用电脑的模型配置。App 回到前台会重新同步。本版未接入系统推送。
- 个人手机在「会话」右上角点文件夹，可选电脑上的项目目录、扫描全部支持的本机会话。选择「续接原会话」保留引擎上下文，或点「导入独立副本」保存文字记录。重复导入直接打开已有记录。
- 已授权问答每次最多取 16 轮，支持加载更多。长消息会标记截断。会话不带桌面草稿和附件原件。
- 个人手机默认可切换模型，受限设备需单独授权。Codex 推理等级和快速模式分别设置。代码变更、文件工具、审批及按轮编辑需另行授权。
- 点列表或会话右上角的「项目工具」，进入已授权项目。可以查看 Git 差异、浏览文件、预览文字和图片、把原件保存到「文件」，也能从「文件」或「照片」上传新文件。单个文件最多 8 MiB，同名文件不会被覆盖。
- 远程终端需要额外授权。它按行执行命令，拥有桌面当前用户的系统权限，能访问项目以外的数据。关闭面板后终端继续运行，15 分钟无输入自动结束。请在离开前主动结束不再需要的终端。
- 中转恢复后工作台自动重连。请先核对任务状态和目标目录，命令、审批与消息不会自动重发。
- 手机丢失时请在电脑上撤销该设备。仅清除离线手机上的连接不能撤销电脑上的授权。

[中转部署与排错](https://github.com/guotuLuo/linku/blob/develop/docs/iphone.md)
