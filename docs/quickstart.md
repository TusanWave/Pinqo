# Getting started

## Try it offline

Use Node.js 24.13 or later. There are no npm runtime dependencies.

```sh
git clone https://github.com/TusanWave/Pinqo.git
cd Pinqo
node server.js
```

Open [the playground](http://127.0.0.1:38128). No keys are needed. All examples use synthetic data and simulated inference.

|Try this|Observe|
|---|---|
|Select **Storefront** and send `/order A100`|The order belongs to the demo buyer. The model counter stays at zero.|
|Select **Support** and send `/human I need a return label`|Answer in **Inbox**, then send `/status` in the same channel.|
|Enable **Simulate a provider failure** and send `Hello`|One task can consume two requests. The trace shows the route change.|

## Deploy your own stack

Stop the playground first. Initialize credentials, edit the sample FAQ, and choose either Docker Compose or a native Node process.

```sh
node scripts/init.js
# Review .env and config.local.json before accepting customer traffic.
docker compose up -d --build
# Alternatively, run directly with Node
# node --env-file=.env server.js
```

Open the console on the same local address. Use ADMIN_TOKEN to manage budgets or AGENT_TOKEN to work on tickets. Native sends and external inference start disabled. Keep the console private and expose only the required callback paths over HTTPS. [Operations guide →](operations.md)

## Integration surface

|Integration|Core support|What you supply|
|---|---|---|
|[Slack](channels.md#slack)|Signed Events API callbacks, DMs and threaded app mentions|A Slack app installed in one workspace|
|[Telegram](channels.md#telegram)|Private bot chats, webhook secret and optional user allowlist|Bot credentials and a registered webhook|
|[QQ](channels.md#qq)|Group and optional direct text, callback verification|Approved bot and group configuration|
|[Commerce and help desks](channels.md#commerce-and-support-bridges)|Authenticated JSON contracts, buyer-scoped lookup and ticket retrieval|A trusted bridge to the platform and your order service|
|[Custom applications](channels.md#custom-mapping)|Generic webhook and a JavaScript mapper interface|Authenticated identity and outbound delivery|
|[Inference](operations.md#model-routing)|Chat Completions compatible primary and optional fallback|Endpoint, model, credentials and a channel allowlist|

Native connectors are covered by synthetic tests. Live platform delivery has not been certified. The service does not issue refunds, change orders or execute model-generated actions.

### Example request

Send this from a trusted server with TOKEN_SUPPORT in its environment. Use a new message ID for each new event and reuse the ID when retrying the same event.

```sh
curl -fsS http://127.0.0.1:38128/v1/support/events \
  -H "Authorization: Bearer $TOKEN_SUPPORT" \
  -H "Content-Type: application/json" \
  -d '{"visitorId":"buyer-7","sessionId":"chat-4","messageId":"msg-1","message":"Hours"}'
```

With the example configuration the result is

```json
{"route":"FAQ","reply":"Monday through Friday, 09:00–18:00 UTC.","trace":[],"code":"faq"}
```


## Response contract

Use code to branch on results. Route is a display string. Reply is plain text and can be empty. Trace lists model IDs in attempt order. Do not forward internal trace or credentials to end users.

|Code|Meaning|
|---|---|
|progress, poster|Project snapshot or sharing option|
|silent|No response required|
|command, faq, order|Local command, exact answer or order service result|
|handoff, pending, status|Ticket created, waiting or status lookup|
|privacy, local, budget|Input filter, inference disabled or budget reached|
|model, simulation|Generated reply or offline fixture|
|unavailable, error|Provider unavailable or processing failure|
|processing|A duplicate arrived while the original was pending|

Use a new event ID to ask for ticket status. Replaying the original request returns its cached result.
