# 接入自己的平台

## 可信平台桥接服务

平台回调先到你自己的服务，校验平台签名并从登录态提取账号。由服务端发 POST /v1/{channel}/events，使用 Content-Type: application/json 与 Authorization: Bearer <渠道令牌>。不要把令牌放在购物网页或聊天客户端，也不要采用浏览器自行声明的用户身份。

|渠道|环境变量|示例 JSON|
|---|---|---|
|shop|TOKEN_SHOP|`{"eventId":"1","buyerId":"alice","threadId":"order-chat","question":"查订单 A100"}`|
|support|TOKEN_SUPPORT|`{"messageId":"2","visitorId":"alice","sessionId":"help","message":"转人工 需要换货"}`|
|social|TOKEN_SOCIAL|`{"id":"3","user":"alice","room":"group","text":"你好","mentioned":true}`|
|webhook|TOKEN_WEBHOOK|`{"id":"4","user":"alice","room":"dm","text":"营业时间"}`|

ID 使用非空字符串，最长 128 字符。正文不超过 1500 字符，请求体上限 32 KiB。提供稳定的原始事件号。返回 route、reply、trace 和可选的 ticket 或 duplicate。只将 reply 作为普通文本提交到原平台，忽略空回复，避免重复发送。不要执行生成的指令或让它触发支付。重复请求显示「处理中」时稍后用同一事件号重查，桥接服务还应保存自己的投递状态。

工单通过 POST /v1/{channel}/ticket 查询，使用相同的渠道令牌和规范化身份，例如 `{"user":"alice","room":"help","ticket":"工单 UUID"}`。客服在管理台答复后，pending 变为 false。用户也可发新消息 /进度 查询最近工单。群聊的答复可能被全群看到，请改在私密渠道处理个人信息。

订单服务由 ORDER_URL 指定，接受服务端 POST `{"buyer":"alice","id":"A100"}`，可用 ORDER_TOKEN 独立认证。服务端必须校验归属并返回 `{"buyer":"alice","id":"A100","status":"已发货"}`。框架再校验两项标识。查单不向模型传输订单结果。可在 config.local.json 的 orders 数组中放合成记录做本地测试，真实业务建议使用自有订单服务。

## 增加渠道

有可信桥接服务时，直接映射到 webhook 即可。要使用自己的 JSON 结构，可在项目根目录创建入口，保持服务端鉴权。

```js
const {server}=require('./server')
const {adapters}=require('./adapters')
const registry={...adapters,forum:b=>({
  id:b.postId,user:b.authorId,room:b.topicId,text:b.content,direct:b.replyToBot===true
})}
server({registry,file:'forum.sqlite',config:require('./config.local.json')})
  .listen(38129,'127.0.0.1')
```

用 LIVE=1、ADMIN_TOKEN 和独立的 TOKEN_FORUM 启动，渠道令牌至少 24 字符，推荐 32 随机字节以上。调用 /v1/forum/events。启用模型时将 forum 加入 AI_CHANNELS。每个渠道使用唯一名称与密钥。管理台的演示选择器只列内置样例。

## QQ 原生文字通道

配置 QQ_APP_ID、QQ_APP_SECRET、QQ_GROUP_OPENID，按需填写 QQ_BOT_MEMBER。回调地址为 /qq/callback。支持回调挑战、时间戳和签名校验，群消息只允许指定群，QQ_DM=1 可选启用私聊。默认 QQ_SEND=0，不对外发消息。只在自有测试账号与允许的测试群核对后开启 QQ_SEND=1。模型接入另需在 AI_CHANNELS 中加入 qq。

接收端异步处理，发送失败只记录固定错误，不保证持久重试。此入口依赖常驻 Node 进程。不要把通用 Bearer 入口当作 QQ 官方签名入口。其他平台的认证、客服权限、回复时限和消息格式需由各自桥接端实现。
