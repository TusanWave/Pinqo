# Pinqo · 拼扣

[English](README.md) · [部署指南](docs/deploy.md) · [接口说明](docs/integration.md) · [OpenAPI](docs/openapi.json) · [版本记录](CHANGELOG.md)

Pinqo 是可自托管的客服消息路由服务。常见问题由本地知识库回答，订单状态由商户自己的接口提供，复杂问题可以转给人工客服。管理员能按渠道启用模型，并为所有渠道设置每日共享请求上限。

系统使用单个 Node.js 进程和 SQLite，内置中英文管理台，无需安装 npm 运行依赖。

## 本地体验

使用 Node.js 24.13 或更高版本。

```sh
git clone https://github.com/TusanWave/Pinqo.git
cd Pinqo
node server.js
```

打开 [本地工作台](http://127.0.0.1:38128)，切换到中文，在「网购平台」点击「查订单 A100」。演示使用合成订单和模拟模型，无需密钥，不会对外发送消息。

![Pinqo 中文管理台](docs/console.png)

在「在线客服」输入「转人工 我想换货」，到「人工工单」提交答复，再回到原渠道发送 `/进度`。真实部署前请查看[权限和数据保留说明](docs/operations.md)。

## 接入范围

|接口|当前能力|
|---|---|
|[Slack](docs/channels.md#slack)|单个工作区的私信和应用提及，支持线程回复|
|[Telegram](docs/channels.md#telegram)|机器人私聊，可限制用户 ID|
|[QQ](docs/integration.md)|一个指定群，可选私聊|
|[电商、客服与自有应用](docs/integration.md)|服务端 HTTP 接口。平台身份验证和消息投递由接入方负责。|
|[模型服务](docs/deploy.md)|可自定义主备地址，按渠道授权，默认关闭外部推理|

原生适配器已用模拟回调和投递测试，尚未连接真实账号验证。不同组织应使用独立实例。当前没有持久化投递队列，不能保证故障后自动补发。

## 路由与请求上限

![图 1，消息流、控制与持久化路径](docs/architecture.svg)

**图 1**　服务按会话串行处理，先去重再分流。失败和重试都占用模型请求额度。额度用尽后，常见问题与工单仍可处理。

[可复现实验](docs/evaluation.md)中，100 个开放问题共用 60 次模型请求。首次请求失败后，59 个问题获得生成答复，其余 41 个收到本地限额提示。这项实验验证请求计数，无法预测真实账单和答复质量。

[MIT 许可证](LICENSE)允许商用，分发时请保留版权、许可和[上游声明](modules/dsh/LICENSE)。
