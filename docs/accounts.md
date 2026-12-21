# Account profiles and project reports

[中文配置说明](accounts.zh-CN.md) · [Existing single-channel callbacks](channels.md) · [Operations](operations.md)

Account profiles have their own callback paths, switches, session keys and delivery destinations. A single deployment still shares its admin role, support queue, knowledge base and daily model budget. Use separate installations for unrelated organizations. An account is a platform authorization or an operator-managed bridge. Pinqo does not log into consumer apps with passwords, automate the desktop or control a user's entire contact list.

## Publish a project report

1. Start with the [deployment guide](operations.md). In .env set PROJECT_REPO to one public GitHub repository such as `TusanWave/Pinqo`. The interval defaults to 60 minutes. Set PROJECT_INTERVAL_MINUTES between 15 and 10080.
2. Restart and sign in as an administrator. **Projects** shows the last successful snapshot. Refresh the page if the startup check is still running. **Sync now** performs a new check and can trigger change notifications.
3. Download the generated English or Chinese SVG or export it as a 1080 × 1350 PNG in the browser. A standalone export works without a server or platform account.

```sh
node scripts/poster.js TusanWave/Pinqo report.svg en
```

The CLI refuses to overwrite an existing file. Use zh for Chinese. The service fetches public data from GitHub without a token, using repository metadata, up to four default-branch commits, the latest release, open issue and PR counts and the latest default-branch workflow. A workflow result describes one run. It cannot establish overall test health or percentage complete. The report does not estimate effort. GitHub search can lag and unauthenticated requests can be limited.

A successful refresh replaces the SQLite snapshot and regenerates both SVGs. Failures retain the last successful version. Changes to the displayed commits, open counts, release or workflow status trigger eligible notifications. Star-only changes update the poster silently. The first successful sync establishes a baseline. A later sync can detect changes that occurred during downtime. There is no backfill or durable notification retry queue.

Use /progress or /项目进度 for a text summary without a model call. /poster or /海报 returns the operator download instructions unless PROJECT_PUBLIC_URL is set to a public HTTPS origin such as https://reports.example.org. Setting that variable makes **GET /project/poster.svg unauthenticated**. Proxy that exact path to Pinqo for a shareable, continuously updated English SVG. Keep the console and all other private endpoints protected. Setting a URL does not provision DNS or TLS.

## Add two accounts

Add the following property to config.local.json, alongside faq, orders and prompt. IDs are unique, lowercase and start with a letter. Use up to 25 letters, digits or underscores.

```json
{
  "accounts": [
    {"id":"community","platform":"discord"},
    {"id":"announcements","platform":"telegram"}
  ]
}
```

Each profile reads environment variables prefixed with ACCOUNT_ and its uppercase ID. Replace all placeholders in your private environment. Do not commit credentials. Recreate the container after editing .env.

```dotenv
PROJECT_REPO=TusanWave/Pinqo
PROJECT_INTERVAL_MINUTES=60
ACCOUNT_COMMUNITY_TARGET=123456789012345678
ACCOUNT_COMMUNITY_TOKEN=replace-with-discord-bot-token
ACCOUNT_COMMUNITY_SEND=0
ACCOUNT_COMMUNITY_ATTACH_POSTER=1
ACCOUNT_ANNOUNCEMENTS_SECRET=replace-with-a-unique-random-webhook-secret
ACCOUNT_ANNOUNCEMENTS_TOKEN=replace-with-telegram-bot-token
ACCOUNT_ANNOUNCEMENTS_TARGET=123456789
ACCOUNT_ANNOUNCEMENTS_SEND=0
```

1. Restart the service. A new profile starts disabled. In **Accounts**, enable the required profile and save. Callback profiles receive JSON at `POST /accounts/{id}/callback`. Register that URL with the platform. For example, Telegram uses /accounts/announcements/callback. Configure only one receiver per bot.
2. Keep SEND=0 while checking inbound traffic. Enabled profiles can process and store messages even with replies off. To allow inference for a specific named profile, add its exact scope to AI_CHANNELS, for example `account:community`. The generic channel name does not grant access to a named account.
3. Set that profile's SEND=1 only after reviewing its destination. Restart and enable the profile again. Controls appear according to its capabilities. **Auto-reply** permits replies to received events. **Publish project changes** sends future changes to the fixed destination without further confirmation. These switches are independent. Manual publication requires a confirmation in the live console.
4. For Discord and Telegram, select **Attach SVG** for a manual upload or set ATTACH_POSTER=1 to attach an English SVG file to scheduled updates. Other destinations receive text with the public poster URL or repository URL. SVG attachments may appear as downloadable documents. PNG export is browser-side.
5. Disable the profile to stop new callbacks, polling and future sends. An already submitted request cannot be recalled. The service records role-level policy changes and publication outcomes. Check the platform before retrying an uncertain delivery.

Profile policies and cursors are persisted in SQLite for each configuration fingerprint. Changing the credentials, destination or repository selects a different fingerprint. Restoring an earlier configuration can restore its earlier switches. Disable old profiles before rotating credentials or restoring backups. Existing /qq/callback, /slack/callback and /telegram/callback routes use their own environment switches. Disable those routes if migrating to a named profile.

## Platform requirements

All variable names below are suffixes of ACCOUNT_<ID>_. Store only authorized platform-issued credentials. API access, billing, delivery windows and platform rules vary. Live platform credentials were not used in the automated tests.

|Platform|Required fields and scope|Available actions|
|---|---|---|
|discord|TOKEN and TARGET (channel ID). Add APP_ID and PUBLIC_KEY for [signed interactions](https://docs.discord.com/developers/interactions/receiving-and-responding). Register the /pinqo command with a string option named text in your Discord app.|Channel posts, SVG files, ephemeral command replies in that channel. No personal user token.|
|x|TOKEN with user-context permission to [create posts](https://docs.x.com/x-api/posts/create-post).|Public text posts. Optional mentions described below.|
|telegram|SECRET with at least 24 characters matching [setWebhook](https://core.telegram.org/bots/api#setwebhook). TOKEN for sending. Optional USERS allowlist of comma-separated numeric IDs and TARGET chat ID.|Private bot replies. Text and SVG publications to TARGET.|
|slack|SECRET (signing secret), TEAM (workspace ID), TOKEN for sending, optional TARGET channel ID.|Signed direct messages and app mentions. Posts to TARGET.|
|qq|APP_ID and SECRET for the official bot. TARGET is the authorized group OpenID. Optional DM=1 and MEMBER.|Replies to eligible group or private events. No arbitrary proactive sends.|
|onebot|URL of an existing operator-authorized OneBot 11 service on HTTPS or loopback, TOKEN, SECRET for signed events, SELF account number, TARGET contact or group number. Set KIND=group for a group.|[Signed event ingestion](https://github.com/botuniverse/onebot-11/blob/master/communication/http-post.md), replies and [text delivery](https://github.com/botuniverse/onebot-11/blob/master/api/public.md) to one destination. The upstream gateway handles login and platform authorization.|
|weixin|TOKEN from an already bound [Weixin iLink bot](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md), TARGET is the authorized peer's iLink ID.|Long-poll private text from that peer, reply with its conversation context. No full personal inbox, contact management or first-contact sends.|
|wechat_mp|TOKEN (valid Official Account access token), TARGET (recipient OpenID), SECRET for your trusted gateway, at least 24 characters.|Customer-service text to the selected recipient. Your gateway verifies upstream WeChat messages and forwards JSON. No raw XML callback or token renewal.|
|wecom|TOKEN is an authorized WeCom group robot webhook key.|Outbound group text only.|

**X mentions.** Set MENTIONS=1, SELF to your numeric user ID, HANDLE to your username without @ and USERS to a comma-separated list of allowed author IDs. This opts in to [API reads](https://docs.x.com/x-api/users/get-mentions) every 15 minutes, which may incur charges independently of the model budget. The first read establishes a cursor. Subsequent reads examine at most 100 mentions per interval. Only text starting with the configured @handle from an allowed account can receive an automated public reply. Do not use public replies for private support. The local 260-character check is conservative and does not implement X's weighted length rules. There is no automatic token refresh.

**WeChat and QQ.** An iLink bot is not a personal account session. Do not run multiple polling clients for one binding. The Official Account bridge must verify the platform callback first and forward a body like `{"id":"evt-1","user":"authorized-openid","text":"Hours"}` with Authorization: Bearer followed by its SECRET. Only the configured TARGET is accepted. OneBot 11 is a separate gateway protocol. Use it only where authorized. Pinqo does not supply a personal QQ login client. Group commands and answers may be visible to other participants.

**Failure handling.** Replies and outbound reports are best effort. A provider accepting a request does not prove that the recipient read it. Public URLs, idle poll cursors and report cache entries remain subject to the operator's retention and access policies. Remove stale profile state from backups according to your organization's policy.
