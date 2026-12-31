# linku 1.7.0 企业接入与验收

linku 沿用原有的 `BULLBEAR_*` 环境变量、`X-BullBear-Identity` 请求头和默认用户组。现有网关无需因更名而调整。

原生 iPhone 中转默认关闭。在桌面端启用后，电脑向自建服务建立出站 WSS 连接，不需要对外开放工作台 HTTP 端口。`mobile` 或 `pairing` 为 `false` 时禁用。配对后需逐设备授予会话、项目和操作权限。项目授权不会公开这个项目的历史会话。`writes` 为 `false` 时不允许发起编辑，`remoteApprovals` 为 `false` 时不允许处理工具审批和交互问题。审批详情可能包含命令和文件路径。请只授权可信设备。

原生 App 的模型选择、代码变更、文件下载、上传和终端分别授权，升级时默认关闭。上传依赖文件下载权限和 `writes`，只能在授权项目中新建文件。下载会提供原件。终端同时受 `terminal` 和 `writes` 限制。它使用桌面用户的系统权限，项目只是启动目录，Agent 的每轮审批对直接输入的终端命令不起作用。企业不允许远程命令时请关闭 `terminal`。

手机端回答 Agent 的交互问题需要逐设备授权，旧版授权不自动增加此权限。禁用远程审批时，同时禁用远程回答交互问题。项目锁定仅约束工作台选择的引擎、配置与模型，不检查供应商后台路由。部署方仍需通过网络和引擎策略限制外发。

## 适用范围

本机默认显示个人工作台。要使用下文的团队管理页面，先在「设置 → 通用 → 侧边栏」开启「团队入口」。该选项只影响界面。停用已开放的服务时，请分别处理共享、配对授权和接入配置。

内网电脑运行工作台，保存问答、工单、配对状态和审计记录。工作台只监听本机地址。推荐将这台机器单独用作客服中转服务，使用独立低权限账号和数据目录。员工在团队入口自行发布知识、授权和审核。个人开发电脑的 CLI、登录凭据和文件不会被集中托管。公网消息机及内网模型由企业提供。当前实现提供 HTTPS 接口适配，真实网关若采用其他协议需做字段或协议转换。

首次接入请先使用专用测试账号与虚构数据。不要将应用、数据目录或凭据直接暴露到公网。以下配置仅对启动进程生效，修改后重启，先退出之前运行的工作台。安装目录包含一份限制性策略示例，默认不会读取它。

## 1. 启动与身份

由同机反向代理将可信 HTTPS 独立域名的根路径指向 127.0.0.1 的固定端口。保留 Origin 和 Authorization，禁止缓存授权内容，关闭请求头和正文日志。代理拒绝外部访问本机管理入口，外层身份验证由公司网关执行。不要把启动地址中的本机 key 交给远程用户。

```powershell
$env:BULLBEAR_DATA = 'D:\linkuTest\data'
$env:BULLBEAR_PORT = '48731'
$env:BULLBEAR_PUBLIC_URL = 'https://agents.example.internal'
$env:BULLBEAR_POLICY_FILE = (Resolve-Path .\policy.example.json).Path
$env:BULLBEAR_SSO_ISSUER = 'https://identity.example.internal'
$env:BULLBEAR_SSO_AUDIENCE = 'bullbear-test'
$env:BULLBEAR_SSO_JWKS = 'D:\linkuTest\identity-public.jwks.json'
.\linku.exe
```

也可将 JWKS 设为可信 HTTPS 公钥集地址。本机文件只能包含验证公钥。三项 SSO 配置要同时存在。工作台不接收公司账号密码。

用户点击「企业身份登录」后，浏览器向同源 `POST /api/sso` 提交空 JSON 对象。反向代理必须丢弃所有客户端自带的 `X-BullBear-Identity`，在该请求上根据已验证的公司身份注入一张新签发的 JWT。签名算法使用 RS256 或 ES256，要求 iss、aud、sub、iat、exp、jti 和 groups。iat 距现在不超过十分钟，jti 单次使用。name 仅用于显示。示例载荷中的时间和标识需由网关动态生成。

```json
{"iss":"https://identity.example.internal","aud":"bullbear-test","sub":"test-user","name":"测试员工","iat":1800000000,"exp":1800003600,"jti":"one-use-random-value","groups":["bullbear-member"]}
```

groups 须恰好命中员工组 bullbear-member 或客服组 bullbear-support 中的一组。组名可由 BULLBEAR_MEMBER_GROUP 和 BULLBEAR_SUPPORT_GROUP 指定。员工身份按签发方、主体和角色绑定，配对身份不会自动合并。令牌到期或最多 8 小时后需重新登录。网关不会授予本机管理员角色。登录后的工作台会话独立于上游，紧急停用时同时撤销工作台内所有相关设备。使用网关身份的员工在登录过期后仍保留已发布的知识，请设置授权截止时间。

## 2. 策略

BULLBEAR_POLICY_FILE 指向 UTF-8 JSON 文件。未知字段、错误类型或不完整的强制登录配置会阻止启动。设置 → 企业接入与审计可查看生效值。默认沿用本机功能，未配置 SSO、桥接和内网模型时不启用这些服务。

| 字段 | 含义 |
| --- | --- |
| requireSSO | 团队成员和客服必须通过网关登录 |
| pairing、mobile | 启用配对及本人手机。关闭 pairing 同时禁用旧配对，SSO 仍可单独使用 |
| remoteApprovals、pushNotifications | 允许手机审批、Web Push。仍需逐设备授权或订阅 |
| sharing、customer | 开放团队提问和客服访问。关闭时不允许相关接入 |
| writes、terminal、gitPush | 允许工作台发起项目和「最近」会话的文件编辑、使用本机终端、使用 Git 推送按钮。writes 关闭会禁用后两者 |
| handoff、history | 允许创建接力草稿、导入原生历史 |
| engines | 允许发起本机模型请求的引擎数组，可选 Codex、OpenCode、DSH。空数组全部禁用 |
| configs、models | 可选精确允许列表，格式为「引擎:配置 ID」和「引擎:模型 ID」。例如 ["DSH:default"]。配置 models 后须显式选择允许的模型 |
| allowCliDrafts、draftEngines | 是否可用本机 CLI 起草普通工单，及可用引擎列表。来自消息机的工单始终禁止通过此入口调用 CLI |

示例策略关闭本机 CLI 以及配对，适用于独立中转机。测试个人手机时另存一份策略，按需开启 pairing、mobile 和获准的能力。策略控制工作台入口，无法代替 Windows 账号权限、供应商访问控制和网络出口策略。可使用命令行的用户仍有系统本身授予的权限。企业内网模型使用下一节单独指定的地址与模型。

## 3. 消息与模型接口

在启动前配置以下环境变量。密钥由运行账户的凭据管理服务注入。请勿写入源代码、配置示例、聊天或命令历史。关闭接入时清除相应的 URL 配置并重启。

| 变量 | 用途 |
| --- | --- |
| BULLBEAR_BRIDGE_URL | 消息机服务根地址，例如 https://messages.example.internal/bullbear |
| BULLBEAR_BRIDGE_TOKEN | 必填。仅用于轮询和回传的 Bearer 令牌 |
| BULLBEAR_POLL_MS | 每轮结束后的间隔，默认 10000，允许 1000 到 3600000 毫秒 |
| BULLBEAR_DEFAULT_AGENT | 可选。关键词无法唯一匹配时的默认助手 ID。助手仍需已向客服开放 |
| BULLBEAR_DSH_URL | 可选。公司批准的内网模型完整接口地址，例如 https://dsh.example.internal/v1/chat/completions |
| BULLBEAR_DSH_MODEL、BULLBEAR_DSH_TOKEN | 启用模型时须指定模型 ID。可单独配置内网令牌，与消息机令牌分离 |

地址要求 HTTPS，只有本机回环允许 HTTP 测试。请求拒绝重定向，使用 JSON。请在网关按批准的目标域名及路径限制出口。

1. 新建真实的共享助手，选择「客服一组」，在「授权时段与路由」填写关键词。示例助手不参与路由。工作台调用 `POST <根地址>/poll`，请求为 `{"limit":25}`，成功返回以下结构。

```json
{"messages":[{"id":"test-order-001","question":"怎样查看基金页面"},{"id":"test-order-002","agent":"approved-agent-id","question":"标准问题"}]}
```

2. 消息 ID 是非敏感且唯一的不透明标识，限 1 至 100 个英文字母、数字、点、下划线或连字符。问题不超过 1200 字。不要放入客户身份、账号或生产日志。指定 agent 时必须匹配该助手。未指定时采用最长关键词匹配，关键词最少两字，同分时使用已配置的默认助手。未路由的问题回传 manual。命中敏感规则时不保存原问题，回传 blocked。
3. 精确命中已审核标准问答且开启自动回复时可回传标准答案。其余进入负责人收件箱。仅当负责人勾选「内网模型起草」且已配置内网模型时，向该模型的兼容接口发送 model、stream=false、messages。用户消息是只包含 approved 问答和 question 的 JSON。读取 choices[0].message.content 作为待审核草稿。草稿失败保留人工审核，不切换到公有模型。允许人工修改、转派或转人工。
4. 工作台向 `POST <根地址>/reply` 回传 `{"id":"test-order-001","state":"answered","reply":"审核后的回复"}`。另外两种状态是 manual、blocked，其 reply 为空。接收端成功需返回 2xx，必须按 ID 幂等处理。回传前会再次检查授权。待回传记录在本机持久化，失败时下轮重试。消息机应在确认回传前保留原消息，可重复下发，且需轮转待处理列表以免前 25 条占满。
5. 审计文件位于数据目录 `audit.jsonl`。记录动作、时间、状态码、角色和标识摘要。设置页面显示最近 100 项。它是本机操作日志，无法防止具备文件权限的用户篡改。接入前请确定加密、备份、审计归集、保留期、访问控制及日志磁盘容量策略。

## 4. 手机与测试

原有浏览器配对使用可添加到主屏幕的 PWA，需独立的可信 HTTPS 域名。工作台保持运行。配对后在桌面「设备配对」逐台选择任务和授权。手机点「任务」可申请浏览器通知。仅在自愿订阅后向浏览器推送服务发送通用事件，不含问答正文。受网络、系统权限及浏览器支持影响，未取得机构批准时请关闭 pushNotifications。允许审批时，请求详情可能包含命令、路径和代码，需按敏感信息管理。

个人会话的草稿和历史附件以明文保存在本机数据目录的 `store/attachments`。仅本机所有者可通过工作台读取附件原件。配对端、客服预览和会话分支不继承原件。发送后所选引擎会收到内容，回复或工具输出可能引用其中的信息。按数据分类政策选择引擎，并将附件纳入工作区的备份与清理范围。

在源码目录执行以下命令，使用临时工作区、合成数据及本机回环服务。

```powershell
npm.cmd test
node.exe scripts/smoke.cjs
node.exe scripts/check-adapters.cjs --project
```

公司测试线验收应另行验证可信证书、身份组映射、令牌到期与撤销、消息机重复投递、授权截止、内网起草失败、手工转派、回传幂等和实机通知。应用未签名，数据及代码快照未加密，敏感规则只能初筛。以上功能上线前需通过公司安全与合规验收。
