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

## 配对

1. 电脑端使用 linku 1.6.0 及以上桌面版，保持联网和唤醒。在「设置 → 设备配对 → 手机远程」连接已部署的个人中转。只有电脑需要配置中转地址和电脑连接密钥。
2. 在电脑上点「配对手机」。用 iPhone 上的 **linku → 扫描二维码** 扫码，核对显示的中转地址并确认连接。没有相机权限时，改用「输入配对码」。一次性配对码有效 5 分钟，请勿转发。
3. 回到电脑端，在「已配对设备」展开这部手机的「会话与权限」，勾选可见会话和允许的操作，点「保存授权」。首次配对默认看不到任何会话。
4. 如需从手机开始任务，另行勾选「新建会话」。选中项目只让手机在其中新建或按授权编辑，不会同时共享历史会话。打开「允许在所选项目中按轮编辑」后，还需在手机输入框选择「本轮编辑」并确认。需要追问时同时授权「发送消息」。
5. 在「待处理」查看需要审批、回答或排查的任务。「设备」页可查看授权、有效期、启用返回 App 时的身份验证或解除配对。手机授权 7 天后需要重新配对，和 Apple 的签名有效期分别计算。

## 使用范围

- 电脑上的 Codex、DSH 或 OpenCode 执行任务，沿用电脑的模型配置。App 在前台刷新状态。切到后台后电脑上的任务可继续，返回时重新同步。本版未接入系统推送。
- 手机只读取已授权问答、进度和工具摘要。每次最多取 16 轮，支持加载更多。长消息会标记截断。图片、文件原件、桌面草稿和完整变更明细请在电脑上查看。
- 网络中断时不会自动重发操作。若未确认发送结果，先在会话中核对。手机丢失时请在电脑上撤销该设备。仅清除离线手机上的连接不能撤销电脑上的授权。

[中转部署与排错](https://github.com/guotuLuo/linku/blob/develop/docs/iphone.md)
