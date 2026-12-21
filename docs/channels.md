# Channels and integration contracts

## Choosing an ingress

Use one installation per workspace or organization. Each native adapter accepts text only. Configure credentials in the process environment, restart, and verify a dedicated test account first. Native sends are disabled until the corresponding flag equals 1. **Disabling sends still permits processing, storage and any explicitly enabled AI calls.** Use an empty AI_CHANNELS for a local-only check.

|Endpoint|Accepted messages|Identity guard|Delivery|
|---|---|---|---|
|POST /slack/callback|Direct messages and app mentions|Signing secret, five-minute timestamp check, workspace allowlist|chat.postMessage|
|POST /telegram/callback|Private bot chats only|Webhook secret and optional numeric sender allowlist|sendMessage|
|POST /qq/callback|Configured group, optional private messages|App ID, challenge and Ed25519 verification|QQ text reply|
|POST /v1/{channel}/events|JSON from a trusted application server|Dedicated channel bearer token|Synchronous JSON for the bridge to deliver|

Requests are capped at 32 KiB. Text must fit 1,500 JavaScript string units. Skip oversized platform messages upstream. Native callbacks return before delivery finishes. Keep the process running. Duplicate callbacks do not trigger a second send. A crash or rejected send can lose a reply. Collect delivery metrics and reconcile before replaying.

## Slack

1. Create a Slack app in a test workspace. Add the bot scopes appropriate for app mentions, direct messages and sending messages (app_mentions:read, im:history and chat:write). Install it.
2. Set SLACK_TEAM_ID, SLACK_SIGNING_SECRET and SLACK_BOT_TOKEN. Keep SLACK_SEND=0. Route only the HTTPS callback path through your proxy. Preserve the timestamp header, signature and exact body bytes.
3. Configure the Events API URL and subscribe to app_mention and message.im. Verify the challenge and test an event. After review, set SLACK_SEND=1 and restart. Mention replies stay in the thread. For ticket status, mention the app with the word **status** in that thread. For help, use **help**. For handoff, use **human** followed by the request. These text commands avoid Slack slash-command registration.

See [Slack request verification](https://docs.slack.dev/authentication/verifying-requests-from-slack/), [Events API](https://docs.slack.dev/apis/events-api/) and [message delivery](https://docs.slack.dev/reference/methods/chat.postMessage/).

## Telegram

Set TELEGRAM_BOT_TOKEN and TELEGRAM_SECRET (a random 32-byte hex value works). Set TELEGRAM_USERS to a comma-separated list of numeric user IDs for a restricted pilot. Leaving it empty admits all private users. Configure [setWebhook](https://core.telegram.org/bots/api#setwebhook) at your HTTPS /telegram/callback with the matching secret_token and allowed_updates set to message. Ensure the proxy forwards X-Telegram-Bot-Api-Secret-Token. After checking receipt, set TELEGRAM_SEND=1. Try /start, /human and /status. Do not log Bot API URLs, which contain the bot credential.

## QQ

Set QQ_APP_ID, QQ_APP_SECRET and QQ_GROUP_OPENID. Optionally set QQ_BOT_MEMBER and QQ_DM=1. Route raw callbacks to /qq/callback. Test verification before enabling QQ_SEND=1. Only the configured group is accepted. Use private conversations for sensitive support. [Chinese guide](integration.md).

## Commerce and support bridges

Never distribute a channel token to a browser. The trusted bridge verifies the upstream signature or login, extracts the authenticated user, assigns a stable conversation ID, and preserves the upstream event ID for retries. The application must provide the vendor-specific callback and delivery portions. [OpenAPI 3.1 contract](openapi.json).

|Channel|Bearer token|Event body|
|---|---|---|
|shop|TOKEN_SHOP|{"eventId":"1","buyerId":"alice","threadId":"cart","question":"/order A100"}|
|support|TOKEN_SUPPORT|{"messageId":"2","visitorId":"alice","sessionId":"chat","message":"/human Help with delivery"}|
|social|TOKEN_SOCIAL|{"id":"3","user":"alice","room":"group","text":"hello","mentioned":false}|
|webhook|TOKEN_WEBHOOK|{"id":"4","user":"alice","room":"dm","text":"Hours"}|

An optional locale of en or zh selects system messages. Without it, Han characters select Chinese and other input defaults to English. FAQ answers, operator responses and model outputs are passed through. Deliver only reply as plain text. Use code for decisions and route as a display label. A duplicate can contain the original response or code processing. Save your delivery state to avoid duplicate messages. Back off on HTTP 503 and retry with the same event ID.

On handoff, store ticket. Poll POST /v1/{channel}/ticket with the same credential and a body such as {"user":"alice","room":"chat","ticket":"returned UUID"}. Use normalized user and room values, even for shop and support. A response with pending=false contains the answer. The customer can also send /status. Submitting an answer closes the ticket and does not push a notification.

For orders, set ORDER_URL and optionally ORDER_TOKEN. Pinqo sends a JSON POST with buyer and id. The merchant service must verify ownership and return matching buyer, id and a short status string. A mismatch results in a generic message. There are no order mutations. Customer data must never be inferred from browser-supplied IDs.

## Custom mapping

Use /v1/webhook/events or supply a trusted mapper in a custom Node entry point.

```js
const { server } = require('./server')
const { adapters } = require('./adapters')
const registry = { ...adapters, forum: b => ({
  id: b.postId, user: b.authorId, room: b.topicId,
  text: b.content, direct: b.replyToBot === true
}) }
server({registry, file:'data/forum.sqlite', config:require('./config.local.json')})
  .listen(38129, '127.0.0.1')
```

Create data/ with restricted permissions, initialize the configuration, then supply LIVE=1, ADMIN_TOKEN and a new TOKEN_FORUM. Use /v1/forum/events. Reserve slack, telegram and qq for the native adapters. Channel identifiers must match [a-z][a-z0-9_]{0,31}.
