const { createHmac, timingSafeEqual } = require('node:crypto')
function equal(a, b) {
  if (typeof a !== 'string' || !b) return false
  const x = Buffer.from(a),
    y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
function authorized(name, raw, h, env, now = Date.now()) {
  if (name === 'telegram')
    return (
      env.TELEGRAM_SECRET?.length >= 24 &&
      equal(h['x-telegram-bot-api-secret-token'], env.TELEGRAM_SECRET)
    )
  const ts = h['x-slack-request-timestamp']
  if (
    !env.SLACK_SIGNING_SECRET ||
    !/^\d{10}$/.test(ts) ||
    Math.abs(now / 1000 - Number(ts)) > 300
  )
    return false
  const mac = createHmac('sha256', env.SLACK_SIGNING_SECRET)
    .update('v0:' + ts + ':')
    .update(raw)
    .digest('hex')
  return equal(h['x-slack-signature'], 'v0=' + mac)
}
function decode(name, b, env) {
  if (name === 'telegram') {
    const m = b.message
    if (
      !m?.text ||
      !m.from ||
      m.from.is_bot ||
      m.chat?.type !== 'private' ||
      !Number.isSafeInteger(b.update_id) ||
      !Number.isSafeInteger(m.from.id) ||
      m.chat.id !== m.from.id
    )
      return
    const user = String(m.from.id)
    if (env.TELEGRAM_USERS && !env.TELEGRAM_USERS.split(',').includes(user))
      return
    return { id: String(b.update_id), user, room: user, text: m.text }
  }
  const e = b.event
  if (
    !env.SLACK_TEAM_ID ||
    b.team_id !== env.SLACK_TEAM_ID ||
    b.type !== 'event_callback' ||
    !e?.user ||
    e.bot_id ||
    e.subtype ||
    !e.text ||
    !e.channel ||
    !e.ts
  )
    return
  const direct = e.type === 'message' && e.channel_type === 'im'
  if (!direct && e.type !== 'app_mention') return
  const thread = e.thread_ts || (!direct ? e.ts : undefined)
  return {
    id: b.event_id,
    user: e.user,
    room: [b.team_id, e.channel, thread].filter(Boolean).join(':'),
    text: e.text.replace(/^<@[A-Z0-9]+>\s*/, '') || '/help',
    destination: e.channel,
    thread,
  }
}
async function deliver(name, event, text, env, transport) {
  const telegram = name === 'telegram'
  const headers = { 'Content-Type': 'application/json' }
  if (!telegram) headers.authorization = 'Bearer ' + env.SLACK_BOT_TOKEN
  const url = telegram
    ? 'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage'
    : 'https://slack.com/api/chat.postMessage'
  const body = telegram
    ? { chat_id: event.room, text, link_preview_options: { is_disabled: true } }
    : {
        channel: event.destination,
        thread_ts: event.thread,
        text,
        mrkdwn: false,
        parse: 'none',
        unfurl_links: false,
        unfurl_media: false,
      }
  const res = await transport(url, {
    method: 'POST',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
    body: JSON.stringify(body),
  })
  if (!res.ok || !(await res.json()).ok) throw Error('delivery')
}
module.exports = { authorized, decode, deliver }
