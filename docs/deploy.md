# 自托管后台与服务

## 启动

在源码根目录执行。初始化脚本只补缺失文件，生成独立的随机管理令牌及渠道令牌。不要把 .env、config.local.json 或 data 目录提交到仓库。

```sh
node scripts/init.js
node --env-file=.env server.js
```

打开 http://127.0.0.1:38128，用本机 .env 中的 ADMIN_TOKEN 登录。管理台令牌只保存在当前页面内存中。修改 config.local.json 中的示例营业时间、知识库和系统提示，然后重启。没有接入商户前请清空不适用的示例回复。服务默认绑定回环地址。若演示仍在运行，请先停止或选择不同 PORT。

使用 Docker Compose 时，先初始化并编辑配置，再执行以下命令。两种方式选其一。

```sh
node scripts/init.js
docker compose up -d --build
docker compose ps
docker compose logs --tail 30 hub
```

Docker 只向宿主机 127.0.0.1:38128 映射端口，使用 hub-data 卷。更新用 docker compose up -d --build，停止用 docker compose down。不要删除数据卷。Node 直跑使用 data/live.sqlite，演示使用 data/demo.sqlite，两者独立。备份时停止服务再复制完整数据目录或数据卷，恢复到相同版本后验证工单和限额。

## 先验证无模型模式

```sh
set -a
. ./.env
set +a
curl -fsS http://127.0.0.1:38128/health
curl -fsS http://127.0.0.1:38128/v1/support/events \
 -H "Authorization: Bearer $TOKEN_SUPPORT" -H "Content-Type: application/json" \
 -d '{"messageId":"demo1","visitorId":"alice","sessionId":"room1","message":"营业时间"}'
```

重复发送会命中去重记录。测试新问题需换事件号。仅在本机可信 shell 使用以上示例。

## 自建模型链路

在 .env 中设置完整接口路径、模型名称和独立令牌。以下为示例占位值，服务不会主动探测地址。模型服务需要接受非流式 messages 并返回 choices[0].message.content。仅明确列出的渠道可以外发上下文。

```dotenv
AI_CHANNELS=support,webhook
AI_URL=https://inference.example.org/v1/chat/completions
AI_MODEL=my-model
AI_TOKEN=
BACKUP_URL=
BACKUP_MODEL=
BACKUP_TOKEN=
```

可用回环地址接本机 HTTP 模型，容器中的回环指向容器自身。非回环服务需 HTTPS。主备共用 15 秒截止时间，每次最长 8 秒。未配置 AI_URL 时也可明确设置 MODELSCOPE_API_KEY 走历史模型池，具体版本与可用性由服务商决定。默认不启用任何供应商。两种模式不会自动串联。

## 数据边界

- 单实例，可分别给管理员、客服、监控系统配置 ADMIN_TOKEN、AGENT_TOKEN、METRICS_TOKEN。每个令牌独立且至少 24 字符。客服仅能处理工单，监控令牌只可读取 GET /metrics。操作记录按角色保存约 31 天。把管理页面和 /admin/ 放在内网或 VPN。外网使用可信 HTTPS 反向代理，仅暴露确有需要的精确路径，限制频率和请求体，禁用正文、Authorization 和签名日志。原生 QQ 回调要透传原始字节及签名头。
- 事件缓存含回复，保留约 24 小时。工单正文及答复保留约 7 天。用量按 UTC 日统计，约保留 31 天。过期清理由访问触发，空闲与备份中可能更久。上下文仅在内存中缓存最近 3 轮，30 分钟无活动后在后续访问清除。数据库未做应用层静态加密。
- 真实上线前测试签名、授权用户、断网、超时、重复投递、额度归零及备份恢复。多实例必须改造共享存储、并发控制和投递队列。进程在请求中断时可能留下处理中记录，需核对外部状态再人工重放。
- 管理前端在 web/，同源调用 /admin/state、/admin/limits 和 /admin/answer，均为 POST JSON 与 Bearer 管理令牌。可独立托管静态文件并通过同源代理转发接口。不要把管理令牌写入前端构建产物。
