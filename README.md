# Pinqo

[![Tests and container checks](https://github.com/TusanWave/Pinqo/actions/workflows/test.yml/badge.svg)](https://github.com/TusanWave/Pinqo/actions/workflows/test.yml)
[简体中文](README.zh-CN.md) · [Quickstart](docs/quickstart.md) · [OpenAPI](docs/openapi.json) · [Deployment](docs/operations.md) · [Changelog](CHANGELOG.md)

Pinqo is a self-hosted message router for support teams. It handles routine questions, looks up orders through a merchant API and keeps a queue for human replies. Teams can enable model inference per channel and set a daily request limit across providers.

The service runs as one Node.js process with SQLite. It includes an English and Simplified Chinese web console and has no npm runtime dependencies.

## Run locally

Use Node.js 24.13 or later.

```sh
git clone https://github.com/TusanWave/Pinqo.git
cd Pinqo
node server.js
```

Open [127.0.0.1:38128](http://127.0.0.1:38128) and send `/order A100` in **Storefront**. The local playground uses sample orders and a simulated model. It needs no credentials and sends no external messages.

![Pinqo console showing two requests handled without model inference](docs/console-en.png)

For a live installation, follow the [Docker Compose or Node.js deployment guide](docs/quickstart.md#deploy-your-own-stack). Review [access and data retention](docs/operations.md) before accepting customer traffic.

## Integrations

|Interface|Coverage|
|---|---|
|[Slack](docs/channels.md#slack)|Direct messages and app mentions in one workspace|
|[Telegram](docs/channels.md#telegram)|Private bot conversations, optional user allowlist|
|[QQ](docs/channels.md#qq)|One configured group and optional direct messages|
|[Commerce, support and custom applications](docs/channels.md#commerce-and-support-bridges)|Server-to-server HTTP API. Your bridge authenticates users and delivers replies.|
|[Model providers](docs/operations.md#model-routing)|Operator-supplied Chat Completions endpoints with an optional fallback|

Native adapters are tested with synthetic callbacks and mocked delivery. Live account interoperability remains unverified. Use a separate deployment for each organization. Outbound delivery is best effort and has no durable retry queue.

## Routing and request limits

![Figure 1. Message flow and control paths in Pinqo](docs/architecture.svg)

**Figure 1.** The engine serializes events per session and checks for duplicates before routing. Each model attempt consumes one request, including failures and retries. FAQs and the support queue remain available after the limit is reached.

In a [reproducible simulation](docs/evaluation.md), 100 questions competed for 60 model requests. One failed attempt left capacity for 59 generated replies. The other 41 questions received a local limit notice. The experiment measures request accounting, not production costs or answer quality.

## Project

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Test results](https://github.com/TusanWave/Pinqo/actions) · [Research notes](docs/evaluation.md)

[MIT](LICENSE). Commercial use is permitted. Retain the copyright, license and [upstream notices](modules/dsh/LICENSE).
