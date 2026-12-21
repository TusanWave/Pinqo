# 项目海报与独立账号

[完整配置表](accounts.md) · [部署说明](deploy.md) · [单渠道接口](integration.md)

## 自动获取项目进度

在初始化后的 .env 中配置一个公开 GitHub 仓库，重启服务，用管理员令牌登录「项目进度」。

```dotenv
PROJECT_REPO=TusanWave/Pinqo
PROJECT_INTERVAL_MINUTES=60
```

服务启动时检查一次，之后按间隔更新，间隔可设为 15 至 10080 分钟。数据包括默认分支最新四条提交、开放议题和 PR 数、星标、最新发行版及默认分支最近一次工作流状态。工作流只代表一次运行，无法据此推算项目完成百分比。接口可能限流，抓取失败时保留上次成功快照。

每次成功同步后生成中英文 SVG，后台可导出 1080 × 1350 的 PNG。命令行也可单独导出中文海报，输出文件必须不存在。

```sh
node scripts/poster.js TusanWave/Pinqo report.svg zh
```

发送 `/项目进度` 或 `/progress` 查看摘要。默认 `/海报` 和 `/poster` 提示前往管理台下载。若希望分享持续更新的公开海报，将 PROJECT_PUBLIC_URL 设为自有 HTTPS 源站地址，并单独反代 `/project/poster.svg`。开启后此英文 SVG 无需登录即可访问。请勿公开管理台和账号令牌。

## 添加账号

在 config.local.json 的 accounts 数组中添加所需条目，保留原有 faq、orders 和 prompt。下面用一个已绑定微信机器人和一个 Discord 机器人演示。没有对应授权时请删除该条目。

```json
{
  "accounts": [
    {"id":"service","platform":"weixin"},
    {"id":"community","platform":"discord"}
  ]
}
```

在 .env 中填入相应账号的配置。下方全部是占位值。

```dotenv
ACCOUNT_SERVICE_TOKEN=已绑定的微信iLink机器人令牌
ACCOUNT_SERVICE_TARGET=允许对话的用户iLink标识
ACCOUNT_SERVICE_SEND=0
ACCOUNT_COMMUNITY_TOKEN=Discord机器人令牌
ACCOUNT_COMMUNITY_TARGET=123456789012345678
ACCOUNT_COMMUNITY_ATTACH_POSTER=1
ACCOUNT_COMMUNITY_SEND=0
```

1. 名称使用小写英文字母开头，最多 25 个小写字母、数字或下划线。环境变量前缀采用 ACCOUNT_ 加大写账号名再加下划线。不同账号使用各自的凭据。改完配置重启进程或重建容器。
2. 在「账号管理」中启用指定账号。新配置默认停用。回调账号使用 `POST /accounts/账号名/callback`。微信 iLink 和 X 提及使用轮询。同一账号不要同时启用新旧入口。
3. SEND=0 禁止该账号的业务回复与主动发布，仍可能接收和处理事件。若要调用模型，在 AI_CHANNELS 明确加入 `account:service` 等账号标识。所有账号共用每日额度、客服队列和管理员，不同组织应分开部署。
4. 确认目标后设置该账号 SEND=1，重启并重新启用。后台根据平台能力提供「自动回复」「推送项目变更」和手动发送。自动发送授权后不再逐条确认。不同凭据和目标会选择不同的配置记录，恢复旧配置可能恢复以前的开关。切换前先停用旧账号。
5. 首次同步只建立基准。后续提交、发行版、工作流状态、开放议题或 PR 数变化时，已订阅账号会收到摘要。手动同步也可能触发通知。星标变化只更新海报。Discord 和 Telegram 可附加 SVG 文件，其他平台发送文字和公开海报链接或仓库链接。失败不会自动补发。

## 账号能力与限制

|账号|实际可用范围|
|---|---|
|个人微信关联的 weixin|已绑定微信 iLink 机器人与指定用户的私聊文字收发。需要有效上下文，不能接管微信客户端、读取全部联系人或任意发起会话。|
|微信公众号 wechat_mp|指定 OpenID 的客服消息。需要有效 access token。入站由自有网关完成平台验签，再转发统一 JSON。|
|企业微信 wecom|企业微信群机器人 Webhook 单向推送。|
|个人 QQ 接入 onebot|需要已有、获授权的 OneBot 11 网关。支持指定私聊或群的事件验签与文字收发。Pinqo 不提供个人 QQ 登录客户端。|
|官方 QQ 机器人 qq|指定群或获准的私聊回复，不能随意主动群发。|
|Discord|向指定频道发帖、上传 SVG。配置应用 ID 和公钥后可使用已注册的 /pinqo 命令。|
|X|使用用户授权令牌发帖。可单独开启指定用户的提及轮询和公开回复，可能产生 API 费用。|
|Telegram、Slack|独立的机器人凭据、回调地址、会话和发布目标。|

[账号参数对照表](accounts.md#platform-requirements)列出每个平台需要的字段。所有真实投递都取决于平台授权与额度。测试使用合成事件和模拟投递，未登录真实社交账号。接收方是否看到消息需要在平台侧核对。
