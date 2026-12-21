# Pinqo

[![Tests and container checks](https://github.com/TusanWave/Pinqo/actions/workflows/test.yml/badge.svg)](https://github.com/TusanWave/Pinqo/actions/workflows/test.yml)
[简体中文](README.zh-CN.md) · [Quickstart](#quickstart) · [Bridge API](#bridge-api) · [Operations](#operations) · [Evaluation](#evaluation) · [Changelog](CHANGELOG.md)

Pinqo is a self-hosted message router for customer support. It answers recurring questions from a local FAQ, checks order status through a merchant API and queues requests for human agents. You decide which channels can send conversations to a model and how many provider requests they can make each day.

The service runs as one Node.js process with SQLite. It includes a bilingual web console, an HTTP API and adapters for Slack, Telegram and QQ. No model account or npm runtime dependencies are required.

## Quickstart

Use Node.js 24.13 or later. Run these commands from a terminal.

```sh
git clone https://github.com/TusanWave/Pinqo.git
cd Pinqo
node server.js
```

Open [the local playground](http://127.0.0.1:38128). The playground uses synthetic orders and simulated model responses. It sends no external messages and incurs no API charges.

![The Pinqo playground shows a storefront order lookup and an FAQ answer with zero model requests](docs/console-en.png)

|In the playground|What to check|
|---|---|
|In **Storefront**, send `/order A100` and then `Returns`.|The trace switches from order lookup to FAQ. The model counter stays at zero.|
|In **Support**, send `/human I need a return label`.|Open **Inbox**, save a reply and send `/status` in the original conversation.|
|Enable **Simulate a provider failure** and send `Hello`.|With both routes available, the trace shows two attempts for one task.|
|Set the daily request limit to zero under **Usage & limits**.|An open question receives a limit notice. The local FAQ still answers `Hours`.|

## Project reports and account profiles

Set `PROJECT_REPO=owner/repository` in a live installation to track one public GitHub repository. Pinqo refreshes the latest commits, release, open issues, pull requests and workflow status every hour by default. A failed sync preserves the last successful snapshot. Type `/progress` for a summary or `/poster` for the configured sharing option.

![Project report preview and download controls using sample data](docs/projects.png)

The console exports English and Chinese SVG or 1080 × 1350 PNG posters. To generate a single SVG without a server, use a new output filename.

```sh
node scripts/poster.js TusanWave/Pinqo report.svg en
```

**Accounts** lets administrators pause individual profiles, allow replies and subscribe selected destinations to project changes. The first successful sync establishes a baseline. Discord and Telegram profiles can attach an SVG. Real sends are disabled by default.

|Profile|Available integration|
|---|---|
|Discord and X|Discord channel posts and signed commands. X user-authorized posts and optional allowlisted mentions.|
|WeChat and WeCom|Bound iLink bot conversations, Official Account customer service via a trusted gateway, or group robot notifications.|
|QQ|Official bot callbacks or an existing authorized OneBot 11 gateway for one destination.|
|Telegram and Slack|Separate callback routes and posting destinations per bot.|

See [account setup, credentials and limitations](docs/accounts.md). Pinqo does not log in to personal clients or control an entire inbox. Connector tests use synthetic events and mocked sends.

## Integration options

Choose a native adapter when Pinqo can receive the platform callback directly. For an existing application, use a trusted backend to verify the customer’s identity, call the bridge API and deliver the reply.

|Channel|Endpoint|Scope|
|---|---|---|
|[Slack](docs/channels.md#slack)|`/slack/callback`|Signed events from one workspace. Direct messages and threaded app mentions.|
|[Telegram](docs/channels.md#telegram)|`/telegram/callback`|Private bot chats with a webhook secret and optional user allowlist.|
|[QQ](docs/channels.md#qq)|`/qq/callback`|One configured group and optional private messages.|
|[Storefront](docs/channels.md#commerce-and-support-bridges)|`/v1/shop/events`|Buyer-scoped order lookup through your merchant service.|
|[Help desk](docs/channels.md#commerce-and-support-bridges)|`/v1/support/events`|Visitor sessions, FAQ responses and ticket retrieval.|
|[Social and custom applications](docs/channels.md#custom-mapping)|`/v1/social/events` or `/v1/webhook/events`|Your service supplies the authenticated user, conversation and mention signal.|

Native connectors have synthetic callback and delivery tests. Live account interoperability remains unverified. Native sending is disabled by default. An enabled inbound channel can still store events and call an authorized model while sending is off.

## Deploy a service

Stop the playground before starting the service on the same port. From the repository root, initialize local configuration.

```sh
node scripts/init.js
```

The initializer creates missing files without overwriting existing ones. Keep both files private.

|File|Before accepting traffic|
|---|---|
|`.env`|Review generated credentials, enabled channels and external endpoints. Start with `AI_CHANNELS` empty.|
|`config.local.json`|Replace the sample FAQ and prompt with your own policies. Leave `orders` empty for a live merchant integration.|

Choose one runtime.

```sh
# Docker Compose
docker compose up -d --build

# Alternatively, run the Node.js process directly
# node --env-file=.env server.js
```

Run `curl -fsS http://127.0.0.1:38128/health` and check for `"live":true`. This verifies process availability. Test each external dependency separately. Sign in to the local console with `ADMIN_TOKEN` or `AGENT_TOKEN`.

The [operations guide](docs/operations.md) covers HTTPS ingress, credentials, storage, upgrades and recovery. Keep the console private. Expose only the callback paths your installation uses.

## Bridge API

The following request uses the example FAQ. Run it in a second terminal at the repository root while the live service is running. Never embed channel credentials in a browser or mobile app.

```sh
TOKEN_SUPPORT=$(node --env-file=.env -p 'process.env.TOKEN_SUPPORT')
curl -fsS http://127.0.0.1:38128/v1/support/events \
  -H "Authorization: Bearer $TOKEN_SUPPORT" \
  -H "Content-Type: application/json" \
  -d '{"visitorId":"buyer-7","sessionId":"chat-4","messageId":"msg-1","message":"Hours"}'
```

```json
{
  "route": "FAQ",
  "reply": "Monday through Friday, 09:00–18:00 UTC.",
  "trace": [],
  "code": "faq"
}
```

Use `code` for application logic. The console displays `route` in the selected language. Deliver only the plain-text `reply` to the customer. An empty reply means there is nothing to send. The `trace` array records attempted model IDs.

### From a message to a human answer

1. Send a new event with `messageId` set to `msg-2` and `message` set to `/human I need a return label`. Preserve the visitor and session IDs.
2. Save the `ticket` returned with code `handoff`. Further messages in that session receive `pending` until an agent answers.
3. An agent signs in, opens **Inbox** and submits a response. Saving the response closes the ticket. Your bridge controls delivery.
4. Send `/status` as a new event, or call `POST /v1/support/ticket` with the same channel credential and the following normalized identifiers.

```json
{"user":"buyer-7","room":"chat-4","ticket":"<ticket UUID returned in step 2>"}
```

When `pending` is false, `reply` contains the answer. A retry of the original event returns its cached result. Use a fresh event ID for each new question and preserve the original ID on transport retries.

[OpenAPI 3.1 specification](docs/openapi.json) · [Response codes](docs/quickstart.md#response-contract) · [Custom adapter example](docs/channels.md#custom-mapping)

## Architecture

![Figure 1. Channel adapters, routing decisions, SQLite state and the operator console](docs/architecture.svg)

**Figure 1. Message processing and control paths.** The engine serializes work per channel, user and conversation. Adding the event ID to that tuple gives the deduplication key. Replies are cached for approximately 24 hours.

- **Local routing.** The engine checks addressing, active tickets, commands and exact FAQ matches before inference. An open ticket takes priority over ordinary questions.
- **Order lookup.** The shop route sends the authenticated buyer and order ID to `ORDER_URL`. The merchant service must verify ownership. Pinqo checks the returned identifiers before displaying the status. It cannot issue refunds or change orders.
- **Model routing.** Eligible messages pass a pattern filter, channel allowlist and daily task limit. The engine reserves request capacity before each provider attempt. The filter cannot guarantee removal of personal information.

### Configure your own model endpoints

Set these values in `.env` and restart. Replace the illustrative addresses and model names. Leave the backup settings empty for a single provider.

```dotenv
AI_CHANNELS=support,webhook
AI_URL=https://primary.example.org/v1/chat/completions
AI_MODEL=primary-model
AI_TOKEN=
BACKUP_URL=https://backup.example.org/v1/chat/completions
BACKUP_MODEL=backup-model
BACKUP_TOKEN=
```

The custom route expects non-streaming Chat Completions responses. Both endpoints share a 15-second deadline, with up to eight seconds per attempt. Each can receive the prompt, current message and up to three earlier model exchanges. Review both providers’ data policies before enabling fallback.

## Operations

|Credential|Purpose|
|---|---|
|`ADMIN_TOKEN`|Manage limits, inspect usage and role activity, and answer tickets.|
|`AGENT_TOKEN`|Read pending tickets and submit answers.|
|`METRICS_TOKEN`|Read aggregate Prometheus metrics at `GET /metrics`.|
|`TOKEN_SHOP`, `TOKEN_SUPPORT`, `TOKEN_SOCIAL`, `TOKEN_WEBHOOK`|Submit events and retrieve tickets for the corresponding bridge.|

**Capacity.** Defaults are 30 generation tasks and 35 provider attempts per UTC day across all channels. A primary failure followed by a successful fallback consumes one task and two attempts. Both limits reset at midnight UTC. Monitor `pinqo_daily_calls`, `pinqo_daily_delivery_errors` and `pinqo_pending_tickets` alongside provider billing.

**Storage.** Live Node deployments write to `data/live.sqlite`. Compose uses a named volume. Ticket content is retained for about seven days and usage and role activity for about 31 days. Cleanup runs on access. Protect backups and stop the service before copying the data directory.

**Deployment boundaries.** Use a separate instance per organization. Shared role tokens do not identify individual employees. Native delivery is best effort, with no durable retry queue. Keep delivery records in your bridge and reconcile failures before replaying events.

## Evaluation

![Figure 2. Model attempts, generated replies and blocked requests for a fixed synthetic workload](docs/requests.svg)

**Figure 2. Request accounting under failure.** The experiment feeds the engine 600 unaddressed messages, 300 exact FAQ matches and 100 open questions. The first row is a theoretical baseline of one model call per input. The remaining rows use a simulated provider and a fixed clock.

With local routing, the 100 open questions require 100 requests. A single failed attempt raises that count to 101. Under a 60-request limit with the same failure, 59 questions receive generated answers and 41 receive a local limit notice.

The workload determines the request reduction. Actual costs also depend on tokens, provider prices, hosting, storage and network traffic. This experiment does not measure answer quality or production latency.

```sh
node --test
node scripts/experiment.js
```

[Method and equations](docs/evaluation.md) · [Experiment source](scripts/experiment.js) · [Raw results](docs/experiment.json) · [CI runs](https://github.com/TusanWave/Pinqo/actions)

## Development

Start with [server.js](server.js) for HTTP authentication, [adapters/](adapters/) for platform mappings, [engine.js](engine.js) for routing and persistence, or [web/](web/) for the console. The [historical QQ experiments](modules/legacy.md) have a separate entry point.

See [Contributing](CONTRIBUTING.md) for test requirements and [Security](SECURITY.md) for private reporting. The [MIT license](LICENSE) permits commercial use. Retain the license, copyright and [upstream notices](modules/dsh/LICENSE).
