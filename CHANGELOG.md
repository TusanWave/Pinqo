# Changelog

## 0.4.0

- Added public GitHub project snapshots, change notifications, bilingual posters and a standalone SVG exporter.
- Added per-profile controls for messaging, replies and subscriptions. Existing single-channel callback URLs remain available.
- Added Discord, X, Weixin iLink, WeChat Official Account bridge, WeCom and OneBot 11 integrations. See [account requirements](docs/accounts.md).
- New project and profile features are opt-in. Existing installations can add an empty accounts array to config.local.json. Restart to create the additive SQLite tables.

## 0.3.0

- Introduced the Pinqo name, English documentation, Simplified Chinese guide and bilingual console.
- Added Slack and Telegram text adapters, stable response codes and the OpenAPI 3.1 bridge contract.
- Separated support agent and metrics credentials from administration. Added role-level activity records and daily Prometheus gauges.
- Added admission limits, shutdown draining, restart tests and English commands.
- Existing deployments should follow the [upgrade notes](docs/operations.md#upgrade-from-02).

## 0.2.0

- Initial public release of the single-instance routing engine, SQLite persistence, QQ adapter, service bridges, model budgets and local playground.
