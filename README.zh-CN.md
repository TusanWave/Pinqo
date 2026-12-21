# Pinqo · 拼扣

[![测试与容器检查](https://github.com/TusanWave/Pinqo/actions/workflows/test.yml/badge.svg)](https://github.com/TusanWave/Pinqo/actions/workflows/test.yml)
[English](README.md) · [快速体验](#快速体验) · [接入业务系统](#接入业务系统) · [权限与运维](#权限与运维) · [可复现实验](#可复现实验) · [版本记录](CHANGELOG.md)

Pinqo 是一套可自托管的客服消息路由服务。常见问题由本地知识库回答，订单状态从商户自己的接口获取，需要人工判断的问题进入客服队列。管理员可以指定哪些渠道允许调用模型，并限制所有渠道每天共享的请求次数。

系统使用单个 Node.js 进程和 SQLite，包含中英文管理台、HTTP API，以及 Slack、Telegram 和 QQ 适配器。无需模型账号，也无需安装 npm 运行依赖。

## 快速体验

使用 Node.js 24.13 或更高版本，在终端执行以下命令。

```sh
git clone https://github.com/TusanWave/Pinqo.git
cd Pinqo
node server.js
```

打开 [本地工作台](http://127.0.0.1:38128)，可在右上角切换语言。演示使用合成订单和模拟模型，不向外部平台发消息，也不产生外部 API 费用。

![Pinqo 中文工作台，示例订单由本地记录直接回答](docs/console.png)

|在「消息调试」中尝试|观察结果|
|---|---|
|选择「网购平台」，依次发送「查订单 A100」和「退换货」。|处理路径从订单查询切换到知识库，两条消息都不消耗模型请求。|
|切换到「在线客服」，发送「转人工 我想换货」。|在「人工工单」提交答复，回到原会话发送 `/进度` 即可查看。|
|勾选「模拟首条线路故障」，发送「你好」。|两条线路都可用时，跟踪记录会显示一个任务发起了两次请求。|
|在「用量与规则」把每日模型请求上限设为 0。|开放问题会收到限额提示，发送「营业时间」仍可得到本地答复。|

## 项目进度、海报与独立账号

在正式环境的 `.env` 中设置 `PROJECT_REPO=所有者/仓库名`，重启后默认每小时同步一个公开 GitHub 仓库的提交、发行版、开放议题、PR 和工作流状态。同步失败时保留上次快照。发送 `/项目进度` 查看摘要，发送 `/海报` 获取下载方式。

![使用演示数据生成的项目进度海报与导出界面](docs/projects.png)

管理台可导出中英文 SVG 或 1080 × 1350 的 PNG。也可以直接用命令行生成一张中文海报，输出文件必须不存在。

```sh
node scripts/poster.js TusanWave/Pinqo report.svg zh
```

管理员可以在「账号管理」里独立停用账号、允许自动回复或订阅项目变更。首次同步只建立基准。Discord 和 Telegram 可以附带 SVG 海报。真实发送默认关闭。

|账号|支持方式|
|---|---|
|Discord、X|Discord 指定频道发帖和签名命令，X 用户授权发帖和可选的白名单提及。|
|微信、企业微信|已绑定的微信 iLink 机器人会话、经可信网关接入的公众号客服、企业微信群机器人通知。|
|QQ|官方机器人回调，或使用已有且获授权的 OneBot 11 网关接入指定会话。|
|Telegram、Slack|为每个机器人配置独立回调和发布目标。|

详见[账号配置与能力限制](docs/accounts.zh-CN.md)。Pinqo 不代登个人客户端，也不能接管整个收件箱。账号测试使用模拟事件和投递。

## 接入方式

如果消息平台允许直接配置回调地址，可以使用原生适配器。已有商城、网站或客服系统可以通过业务后端验证用户身份，再调用 Pinqo 接口，并把答复投递回原平台。

|渠道|入口|支持范围|
|---|---|---|
|[Slack](docs/channels.md#slack)|`/slack/callback`|校验单个工作区的事件签名，处理私信和对应用的提及，支持线程回复。|
|[Telegram](docs/channels.md#telegram)|`/telegram/callback`|机器人私聊，验证回调密钥，可限制允许访问的用户 ID。|
|[QQ](docs/integration.md)|`/qq/callback`|一个指定群，可选私聊。|
|[电商平台](docs/integration.md)|`/v1/shop/events`|通过商户服务查询当前买家的订单状态。|
|[在线客服](docs/integration.md)|`/v1/support/events`|访客会话、常见问题和人工工单。|
|[社交账号与自建应用](docs/channels.md#custom-mapping)|`/v1/social/events` 或 `/v1/webhook/events`|接入方提供可信用户身份、会话标识和是否提及机器人的信号。|

原生适配器已通过合成回调和模拟投递测试，尚未使用真实平台账号联调。默认关闭原生渠道的对外发送。关闭发送后，已接通的入站渠道仍可保存事件，也可能调用已授权的模型。

## 自托管部署

先停止占用同一端口的演示进程。在项目根目录执行初始化脚本。

```sh
node scripts/init.js
```

初始化脚本只创建缺失的文件，已有配置会保留。以下两个文件都应限制访问，不要提交到仓库。

|文件|接收真实消息前需要确认的内容|
|---|---|
|`.env`|检查随机生成的令牌、开放渠道和外部服务地址。首次验证建议让 `AI_CHANNELS` 保持为空。|
|`config.local.json`|把示例营业时间、退换货政策和提示词替换为自己的内容。接入真实订单服务时让 `orders` 保持为空数组。|

选择一种运行方式。

```sh
# 使用 Docker Compose
docker compose up -d --build

# 或直接运行 Node.js
# node --env-file=.env server.js
```

执行 `curl -fsS http://127.0.0.1:38128/health`，确认返回值中包含 `"live":true`。这只说明 HTTP 服务已启动，外部依赖需要分别验证。用 `ADMIN_TOKEN` 或 `AGENT_TOKEN` 登录本机管理台。

[部署指南](docs/deploy.md)介绍了模型配置、存储和恢复方法。管理台应仅向受信任的人员开放，公网只暴露需要的 HTTPS 回调路径。

## 接入业务系统

以下示例使用初始化生成的知识库。保持服务运行，在同一台主机打开第二个终端，进入项目根目录后执行。不要把渠道令牌放进网页或移动客户端。

```sh
TOKEN_SUPPORT=$(node --env-file=.env -p 'process.env.TOKEN_SUPPORT')
curl -fsS http://127.0.0.1:38128/v1/support/events \
  -H "Authorization: Bearer $TOKEN_SUPPORT" \
  -H "Content-Type: application/json" \
  -d '{"visitorId":"buyer-7","sessionId":"chat-4","messageId":"msg-1","message":"营业时间"}'
```

```json
{
  "route": "知识库",
  "reply": "工作日 09:00–18:00。",
  "trace": [],
  "code": "faq"
}
```

业务代码应根据稳定的 `code` 判断处理结果。`route` 是供人阅读的本地化标签。`reply` 是可投递的纯文本，空字符串表示无需回复。`trace` 记录尝试过的模型标识，留给内部排查即可。

### 从访客提问到取回人工答复

1. 保持访客和会话 ID 不变，将 `messageId` 换成 `msg-2`，将 `message` 改成「转人工 我想换货」，再发送一次请求。
2. 响应的 `code` 为 `handoff`，保存返回的 `ticket`。在客服答复前，同一会话的普通消息会返回 `pending`。
3. 客服登录管理台，在「人工工单」提交答复。此操作关闭工单，接入方负责把答复投递给客户。
4. 访客可以发送新消息 `/进度`，业务后端也可以使用原渠道令牌调用 `POST /v1/support/ticket`。查询时请使用下方统一字段名。

```json
{"user":"buyer-7","room":"chat-4","ticket":"<第二步返回的工单 UUID>"}
```

当 `pending` 为 `false` 时，`reply` 包含客服答复。重发原事件会得到缓存结果。因此，每条新消息应使用新的事件 ID，网络重试则保留原 ID。

[OpenAPI 3.1 接口定义](docs/openapi.json) · [响应代码表](docs/quickstart.md#response-contract) · [自定义渠道示例](docs/integration.md)

## 系统架构

![图 1，渠道适配、路由决策、SQLite 存储与管理台](docs/architecture.svg)

**图 1　消息处理与控制路径。** 引擎按渠道、用户和会话三个标识串行处理消息，再加入事件 ID 形成去重键。服务会缓存约 24 小时的处理结果。

- **本地处理**　调用模型前先检查消息是否发给机器人、有无待处理工单、是否匹配固定命令或知识库。存在待答复工单时，普通提问优先返回排队状态。
- **订单查询**　商城渠道将已验证的买家身份和订单号发送给 `ORDER_URL`。商户后端必须验证订单归属。Pinqo 会再次核对返回的买家和订单标识，只展示状态，不执行退款和订单修改。
- **模型调用**　候选消息依次经过敏感模式筛查、渠道授权和任务限额检查。每次请求模型前都要预留额度。模式筛查无法保证识别所有个人信息。

### 自建模型链路

在 `.env` 中填写实际地址、模型名和服务凭据后重启。以下为占位配置，只使用一个服务时可以让备用配置保持为空。

```dotenv
AI_CHANNELS=support,webhook
AI_URL=https://primary.example.org/v1/chat/completions
AI_MODEL=primary-model
AI_TOKEN=
BACKUP_URL=https://backup.example.org/v1/chat/completions
BACKUP_MODEL=backup-model
BACKUP_TOKEN=
```

自建链路使用非流式 Chat Completions 接口。主备服务共享 15 秒总时限，每次请求最多 8 秒。两端都有可能收到系统提示、当前消息和最近三轮模型对话。开启备用服务前，应分别核对两家服务商的数据处理范围。

## 权限与运维

|凭据|权限|
|---|---|
|`ADMIN_TOKEN`|调整限额、查看用量和角色操作记录、答复工单。|
|`AGENT_TOKEN`|读取待处理工单并提交答复。|
|`METRICS_TOKEN`|通过 `GET /metrics` 读取 Prometheus 汇总指标。|
|`TOKEN_SHOP`、`TOKEN_SUPPORT`、`TOKEN_SOCIAL`、`TOKEN_WEBHOOK`|仅向对应业务渠道提交消息、查询工单。|

**用量控制。** 所有渠道默认每天共享 30 个生成任务和 35 次模型请求，按 UTC 零点重置。主模型失败、备用模型成功会消耗一个任务和两次请求。建议同时观察 `pinqo_daily_calls`、`pinqo_daily_delivery_errors`、`pinqo_pending_tickets` 和供应商账单。

**存储与备份。** Node.js 直接部署使用 `data/live.sqlite`，Compose 使用命名卷。工单内容保留约 7 天，用量和角色操作记录保留约 31 天。清理由访问触发。备份时先停止服务，再复制完整数据目录，并限制备份访问权限。

**适用边界。** 每个组织应使用独立实例。共享角色令牌无法识别具体员工。原生消息投递没有持久化重试队列，接入方应记录投递状态，核对失败结果后再决定是否重发。

## 可复现实验

![图 2，固定合成负载下的请求次数、成功生成数与限额拦截数](docs/requests.svg)

**图 2　模型故障下的请求计数。** 实验依次输入 600 条未提及机器人的闲聊、300 条精确匹配知识库的消息和 100 条开放问题。首行是每条消息调用一次模型的理论基准，其余各行使用模拟模型服务和固定时钟运行引擎。

本地分流后，100 条开放问题共发起 100 次请求。首次请求失败并切换备用模型后，请求量变为 101 次。在相同故障条件下把上限降到 60 次，59 个问题得到生成答复，另外 41 个收到本地限额提示。

请求量降幅取决于消息构成。实际费用还与输入输出长度、模型定价、托管、存储及网络流量有关。实验没有测量真实答复质量或生产环境延迟。

```sh
node --test
node scripts/experiment.js
```

[实验方法与公式](docs/evaluation.md) · [复现脚本](scripts/experiment.js) · [原始数据](docs/experiment.json) · [持续集成](https://github.com/TusanWave/Pinqo/actions)

## 参与开发

从 [server.js](server.js) 查看 HTTP 鉴权，从 [adapters/](adapters/) 查看平台字段映射，从 [engine.js](engine.js) 查看路由与持久化，从 [web/](web/) 修改管理台。[历史 QQ 实验模块](modules/legacy.md) 有单独的运行入口。

提交变更前请阅读[贡献指南](CONTRIBUTING.md)，安全问题请按[安全策略](SECURITY.md)私下报告。[MIT 许可证](LICENSE)允许商业使用，请保留版权、许可及[上游声明](modules/dsh/LICENSE)。
