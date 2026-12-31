# iPhone 远程工作台

[下载发行版](https://github.com/guotuLuo/linku/releases/latest) · [用 Xcode 安装](../ios/README.md) · [电脑端指南](guide.md#设备配对)

原生 App 支持 iOS 17 及以上。桌面版 linku 1.6.0 及以上在自己的电脑上调用 Codex、DSH 和 OpenCode。手机可以浏览选定的会话、续聊、在指定项目开始任务、查看工具和计划、复制代码、回答 Agent 的问题、处理单次审批或停止任务。

## 第一次连接

1. 在 Mac 上解压 `ios-source.zip` 工程包，双击 `linku.xcodeproj`，按[安装说明](../ios/README.md)选好签名团队和 iPhone，按 ⌘R。
2. 保持电脑唤醒并打开桌面版。在「设置 → 设备配对 → 手机远程」连接个人中转。电脑已配置时点「连接」。从零开始部署时按下文准备 HTTPS 地址和连接密钥。
3. 点「配对手机」，再用 **linku App 内的相机** 扫码并核对中转地址。不能扫码时可复制一次性配对码。二维码与配对码等价，5 分钟内有效，使用一次后立即失效。请勿将它们发给他人。
4. 在电脑「已配对设备 → 会话与权限」勾选一个会话，点「保存授权」。手机初始列表为空，只有授权后才显示会话。建议首次用无敏感信息的测试项目验收。

| 电脑授予的权限 | 手机上可以做什么 |
| --- | --- |
| 勾选会话 | 分页查看问答、计划、工具摘要和变更计数。问答正文里可能包含路径和业务信息。 |
| 发送消息 | 在授权会话续聊，默认只读，不沿用电脑端的编辑授权。 |
| 新建会话 | 在「最近」新建只读会话。指定项目后也能在项目中新建，原有会话仍需单独勾选。 |
| 允许在所选项目中按轮编辑 | 在选定项目中配合新建或续聊权限使用。每轮发送还需在手机选择「本轮编辑」并确认。 |
| 审批本轮工具请求 | 查看引擎提交的具体请求并允许一次或拒绝。需要注意命令和变更详情也会显示在手机上。 |
| 回答 Agent 的交互问题、停止任务 | 分别允许回答当前问题和中断对应任务。停止不会回滚已完成的修改。 |

App 前台同步。切到后台会遮盖会话，任务在电脑上继续运行。可在手机「设备」开启身份验证。重新联网后先核对最新进度再决定是否重发。设备授权默认 7 天，过期后重新配对。丢失手机时在电脑上撤销设备，临时停用时点「断开」。

## 数据边界

- 电脑只向中转发起出站 WSS 连接，手机通过 HTTPS 请求。电脑上的工作台 API 继续监听回环地址。中转没有桌面 HTTP API、终端入口、账号配置读取接口或消息队列。
- 电脑和 iPhone 用一次性扫码密钥建立独立设备凭据。请求和响应采用系统的 AES-GCM 实现，方向与设备 ID 绑定。中转可以观察来源 IP、随机路由标识、时间和消息大小。说明中的 Nginx 配置关闭了中转访问日志，服务只在内存中转发加密载荷。云平台自身的网络监控与日志策略独立。
- 电脑用系统凭据存储保护连接材料，手机用仅此设备且解锁可读的钥匙串保存配对信息。手机端不持久化问答和草稿。本机已有的问答历史、模型提供方数据处理与引擎工具权限仍由电脑端及其配置决定。复制内容会进入本机剪贴板。
- 默认不开放任何会话。被设为本机私有、归档或项目已移除的记录不出现在手机列表中。引擎能读到的项目内容可能体现在回答里。请只授权可信设备和获准远程使用的项目。
- 手机每条消息最多 4000 个 UTF-16 单元，加载问答按页返回，每页最多 16 轮。长回复会截断并标明。第一版不传附件原件，不开放任意终端或远程文件下载，不接入后台推送。

## 自建个人中转

以下配置面向拥有固定公网 IPv4 的专用 Ubuntu 主机。每份服务只接一台电脑，支持多部配对手机。已部署的用户可以跳过这部分。

1. 确认云侧允许 TCP 80、443。Oracle Cloud 在实例主 VNIC 绑定的网络安全组，或子网已关联的安全列表中添加有状态入站规则。源类型为 CIDR，移动网络接入可用 `0.0.0.0/0`，源端口不限，**目标端口 80 和 443 各一条**。共享子网应优先使用该实例独立的安全组。80 只提供证书验证，443 提供中转。不向公网开放 18744 或桌面端口。[Oracle 控制台说明](https://docs.oracle.com/en-us/iaas/Content/Network/Concepts/update-securitylist.htm)
2. 在干净的源码目录用 Node.js 24 执行 `npm ci` 与 `npm run build:relay`。部署时只需要 `build/relay/server.cjs`、`build/relay/LICENSE-ws.txt` 和 `relay/` 下的服务与配置文件。把匹配服务器架构的 Node 24 程序装到 `/opt/linku-relay/node`。以下命令在服务器上以 root 在已准备好上述文件的目录中运行。
3. 安装 Nginx 和支持 IP 短期证书的 Certbot 5.4 或更新版本。检查 80 和 443 没有其他服务占用。如果已有 Nginx 站点、不同防火墙或共享负载均衡器，请先根据现有策略合并配置。脚本使用 iptables，并在存在 `/etc/iptables/rules.v4` 时仅添加中转的两条规则。

```bash
install -d -m 0755 /opt/linku-relay/current /var/lib/linku-acme/.well-known/acme-challenge
install -d -m 0700 /etc/linku-relay
install -m 0644 build/relay/server.cjs build/relay/LICENSE-ws.txt /opt/linku-relay/current/
install -m 0644 relay/linku-relay.service /etc/systemd/system/
install -m 0644 relay/acme.conf /etc/nginx/conf.d/linku-acme.conf
install -m 0644 relay/https.conf /opt/linku-relay/
install -m 0755 relay/enable-https.sh /opt/linku-relay/
```

在电脑端生成 32 字节随机密钥。第一行只保存在电脑或密码管理器，第二行是服务器所需的 SHA-256 摘要。不要上传终端输出或提交配置。

```bash
node -e "const c=require('node:crypto'), k=c.randomBytes(32).toString('base64url'); console.log(k); console.log(c.createHash('sha256').update(k).digest('hex'))"
```

用权限为 `0600` 的文件 `/etc/linku-relay/relay.env` 写入下面两项。将示例 IP 换为服务器真实公网 IPv4，不加末尾斜杠。

```ini
LINKU_ORIGIN=https://203.0.113.10
LINKU_HOST_DIGEST=替换为第二行的64位十六进制摘要
```

确认 80 的默认站点只提供 ACME 验证目录。若 Ubuntu 新装的默认欢迎站点仍启用，可在确认其用途后停用该默认站点。配置会由 `nginx -t` 校验。

```bash
nginx -t
systemctl daemon-reload
systemctl enable --now linku-relay nginx
systemctl reload nginx
curl -fsS http://127.0.0.1:18744/healthz
/opt/linku-relay/enable-https.sh --dry-run
/opt/linku-relay/enable-https.sh
systemctl list-timers --all | grep certbot
```

脚本按专用主机的设置签发 IP 证书，以无邮箱方式同意 ACME 服务条款，并安装续期后的 Nginx 重载钩子。IP 证书寿命短，需要保持 Certbot 自动续期和 80 入站可用。[Let's Encrypt 的 IP 证书指南](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)

从外网访问 `https://公网IP/healthz`，结果应为 `{}`，根路径返回 404 是预期行为。电脑端输入 `https://公网IP` 和第一行连接密钥。手机只需扫码，不需要 SSH 私钥或电脑端密钥。

## 排错

- **一直连接中**　检查公网 IP 是否变动、443 是否可达、证书是否过期、电脑网络和电脑端系统时间。服务器查看 `systemctl status linku-relay nginx`。请勿关闭证书校验。
- **证书申请超时**　先从外部验证 80 的 `/.well-known/acme-challenge/` 路径。若请求没有到达主机，检查子网实际关联的安全列表、NSG 与路由，修复后再试。
- **没有会话或没有编辑选项**　核对当前设备的会话、项目、编辑及续聊权限和电脑策略。「最近」在手机上固定只读。
- **已被占用**　同一中转只允许一台电脑在线。先在原电脑断开。原电脑突然掉线时需等心跳清理旧连接。
- **授权过期**　重新配对。若系统提示 App 签名过期，在 Mac 上用相同 Apple 账户和 Bundle Identifier 重新运行。两个有效期独立。
