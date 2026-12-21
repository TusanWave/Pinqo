# Operating Pinqo

## Deployment checklist

1. Provision one Node.js 24.13+ process or Docker Compose installation per trust domain. Run from the repository root. Use a persistent local volume for SQLite.
2. Run `node scripts/init.js`. It creates missing files without overwriting existing ones. Restrict .env and config.local.json to the service account. Replace sample FAQ answers and prompts. The example hours and policies are fictitious. Keep orders empty for live commerce.
3. Start with `node --env-file=.env server.js` or `docker compose up -d --build`. Live mode requires LIVE=1. Node binds to loopback by default. Compose maps only 127.0.0.1:38128. BIND_ALL=1 opens every interface inside the container.
4. Check GET /health for live=true. This tests the HTTP process only. Sign in locally. Test an FAQ, duplicate event, handoff, agent answer and /status using a synthetic customer. Confirm limits before turning on external services.
5. Terminate TLS at a trusted proxy. Allowlist the required [callback paths](channels.md). Restrict /admin/, the console, /metrics and bridge endpoints to trusted clients. Disable body and authorization logging, preserve signed bytes, enforce per-client rate limits and restrict outbound destinations.
6. Keep LIVE=1 separate from the native *_SEND flags. Never expose the demo as a public service.

## Access model

|Credential|Scope|
|---|---|
|ADMIN_TOKEN|View queue, usage, recent activity and limits. Change limits and answer tickets.|
|AGENT_TOKEN|Read pending ticket bodies and answer once. Cannot read usage or change limits.|
|METRICS_TOKEN|Read GET /metrics only.|
|TOKEN_SHOP, TOKEN_SUPPORT, TOKEN_SOCIAL, TOKEN_WEBHOOK|Server-side calls to that channel's event and ticket APIs only.|

Use different random secrets of at least 24 characters. Generate a replacement with `node -p "require('node:crypto').randomBytes(32).toString('hex')"` in a private terminal. Update your secret store, restart and verify the old credentials fail. Do not include secrets in screenshots. Browser sign-out reloads the page and clears the in-memory credential. The console is static HTML/CSS/JS in web/. For custom hosting, proxy /admin/ on the same origin.

## Model routing

No external model is required. Set the following values with real private configuration, then restart.

```dotenv
AI_CHANNELS=support,webhook
AI_URL=https://models.example.org/v1/chat/completions
AI_MODEL=your-model
AI_TOKEN=
BACKUP_URL=
BACKUP_MODEL=
BACKUP_TOKEN=
```

Use comma-separated channel IDs without spaces. Supported IDs include shop, support, social, webhook, slack, telegram, qq and registered custom channels. Each enabled endpoint receives the system prompt, current message and up to three earlier model exchanges in the session. The fallback may receive the same data as the primary. Confirm the approved region, retention and processor agreement for both providers before enabling them. A pattern filter cannot guarantee removal of personal data.

The custom route sends non-streaming messages with max_tokens=240 and expects choices[0].message.content. HTTPS is required except on loopback. Container localhost is the container itself. The shared deadline is 15 seconds, up to eight per endpoint. Authentication, billing or rate-limit responses cool a route for 15 minutes. Other HTTP failures cool it for one minute. Transport or invalid-response failures cool it for 30 seconds. Cooldowns are in memory. ModelScope is an optional alternative when AI_URL is absent and MODELSCOPE_API_KEY is set. Providers, prices and model availability are not guaranteed.

The default budget is 30 tasks and 35 attempts per UTC day, with ambient replies at 0%. Set either limit to zero to stop inference. The daily cap counts requests, not tokens or currency. Limits apply across channels and do not cap the order service or platform message charges.

## Observability and incidents

Use a protected collector with Authorization: Bearer followed by METRICS_TOKEN to scrape /metrics. The Prometheus text format exposes daily gauges for events, no-model events, tasks, calls, native sends, delivery errors and per-route counts, plus pending tickets. Daily values reset at midnight UTC. There are no user IDs, ticket contents or event bodies in the metric labels. Check delivery_errors, budget responses and queue growth. Audit entries record time, role, action and either a ticket UUID or limit values.

MAX_PENDING defaults to 128 pending live API or callback jobs. Excess requests receive HTTP 503 with Retry-After. This is an admission guard, not a substitute for upstream per-account quotas. On SIGTERM the server stops accepting new requests and waits for tracked delivery jobs. Allow at least 35 seconds for shutdown. A crash after acceptance can leave a processing marker. Check external delivery before replay. Failed native deliveries are not retried automatically.

## Storage and recovery

|Data|Location and retention|
|---|---|
|Last three model turns|Process memory, expires after about 30 minutes of inactivity|
|Deduplication keys and response content|SQLite, about 24 hours|
|Tickets including questions and answers|SQLite, about 7 days from creation|
|Daily usage and role activity|SQLite, about 31 days|
|Preferences|SQLite until changed|

Cleanup occurs on access. Idle files and backups can retain data longer. Encrypt the volume and backups. The application does not provide database encryption. Account for chat histories stored by external platforms. Group answers can be visible to other users.

Native Node deployments use data/live.sqlite or data/demo.sqlite. Compose mounts /app/data from a named volume. Stop the service, snapshot the entire data directory including SQLite sidecars, and store the matching configuration securely. Restore into a separate stopped instance at the same version. Disable outbound credentials, check account separation and reconcile counters before switching traffic. Never share a writable SQLite database across replicas.

## Upgrade from 0.2

Use the new Git URL. Back up the original directory first. Existing .env files are preserved. Add AGENT_TOKEN and METRICS_TOKEN manually if needed. Add English FAQ keys to your existing config. Existing SQLite data remains in place and the audit table is created on startup. **Compose project names affect volume names.** When the checkout directory changes, use the original Compose project name with docker compose -p or explicitly remount the old volume. Keep the original service stopped while migrating.
