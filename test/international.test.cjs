const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID, createHmac } = require('node:crypto')
const { server } = require('../server')
const { engine } = require('../engine')
const { authorized } = require('../adapters/international')
async function harness(t, extra = {}) {
  const env = {
    LIVE: '1',
    ADMIN_TOKEN: randomUUID(),
    TOKEN_SHOP: randomUUID(),
    AGENT_TOKEN: randomUUID(),
    METRICS_TOKEN: randomUUID(),
    ...extra,
  }
  const sent = []
  const s = server({
    env,
    transport: async (url, opts) => {
      sent.push({ url, body: JSON.parse(opts.body) })
      return Response.json({ ok: true })
    },
  })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  t.after(() => s.close())
  const url = 'http://127.0.0.1:' + s.address().port
  const post = (path, body = {}, auth = {}) =>
    fetch(url + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(typeof auth === 'string'
          ? { authorization: 'Bearer ' + auth }
          : auth),
      },
      body: JSON.stringify(body),
    })
  return { env, sent, post, url }
}
test('English FAQ, order ownership and ticket flow', async (t) => {
  const { env, post } = await harness(t)
  const ask = async (question) =>
    (
      await post(
        '/v1/shop/events',
        { buyerId: 'alice', threadId: 'x', eventId: randomUUID(), question },
        env.TOKEN_SHOP,
      )
    ).json()
  assert.equal((await ask('hours')).code, 'faq')
  assert.equal((await ask('/order A100')).code, 'order')
  const r = await ask('/human shipping issue')
  assert.equal(r.code, 'handoff')
  const state = await (await post('/admin/state', {}, env.AGENT_TOKEN)).json()
  assert.equal(state.tickets[0].body, 'shipping issue')
  assert.equal(state.audit, undefined)
  assert.equal(
    (
      await post(
        '/admin/limits',
        { calls: 5, tasks: 5, ambient: 0 },
        env.AGENT_TOKEN,
      )
    ).status,
    403,
  )
  assert.equal(
    (
      await post(
        '/admin/answer',
        { id: r.ticket, text: 'We will investigate' },
        env.AGENT_TOKEN,
      )
    ).status,
    200,
  )
  assert.equal((await ask('/status')).reply, 'We will investigate')
  const admin = await (await post('/admin/state', {}, env.ADMIN_TOKEN)).json()
  assert.equal(admin.audit[0].role, 'agent')
  assert.ok(!JSON.stringify(admin.audit).includes('shipping issue'))
})
test('metrics are separately scoped and have no ticket text', async (t) => {
  const { env, url, post } = await harness(t)
  const metrics = (token) =>
    fetch(url + '/metrics', { headers: { authorization: 'Bearer ' + token } })
  assert.equal((await metrics(env.TOKEN_SHOP)).status, 401)
  assert.equal((await post('/admin/state', {}, env.METRICS_TOKEN)).status, 401)
  await post(
    '/v1/shop/events',
    {
      eventId: 'a',
      threadId: 'session',
      buyerId: 'alice',
      question: '/human private details',
    },
    env.TOKEN_SHOP,
  )
  const report = await (await metrics(env.METRICS_TOKEN)).text()
  assert.match(report, /pinqo_pending_tickets 1/)
  assert.doesNotMatch(report, /alice|private details/)
})
test('token reuse fails closed', () => {
  const secret = randomUUID()
  assert.throws(
    () =>
      server({ env: { LIVE: '1', ADMIN_TOKEN: secret, AGENT_TOKEN: secret } }),
    /unique/,
  )
})
test('Slack signs raw bytes, rejects stale requests and sends only one threaded response', async (t) => {
  const secret = randomUUID()
  const { sent, post, env } = await harness(t, {
    SLACK_SEND: '1',
    SLACK_TEAM_ID: 'T1',
    SLACK_BOT_TOKEN: 'fixture',
    SLACK_SIGNING_SECRET: secret,
  })
  const signed = (b, ts = String(Math.floor(Date.now() / 1000))) => ({
    'x-slack-request-timestamp': ts,
    'x-slack-signature':
      'v0=' +
      createHmac('sha256', secret)
        .update('v0:' + ts + ':' + JSON.stringify(b))
        .digest('hex'),
  })
  const payload = {
    team_id: 'T1',
    type: 'event_callback',
    event_id: '1',
    event: {
      user: 'U1',
      text: '<@B1> Hours',
      type: 'app_mention',
      channel: 'C1',
      ts: '123.4',
    },
  }
  const path = '/slack/callback'
  assert.equal(
    authorized(
      'slack',
      Buffer.from(JSON.stringify(payload)),
      signed(payload, '1000000000'),
      env,
    ),
    false,
  )
  assert.equal((await post(path, payload, signed({}))).status, 401)
  const challenge = { type: 'url_verification', challenge: 'demo' }
  assert.equal(
    (await (await post(path, challenge, signed(challenge))).json()).challenge,
    'demo',
  )
  for (const b of [{ ...payload, team_id: 'T2' }, payload, payload])
    assert.equal((await post(path, b, signed(b))).status, 200)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.thread_ts, '123.4')
  assert.equal(sent[0].body.mrkdwn, false)
})
test('Telegram validates secret, ignores non-approved IDs and groups', async (t) => {
  const secret = randomUUID()
  const { sent, post } = await harness(t, {
    TELEGRAM_SEND: '1',
    TELEGRAM_SECRET: secret,
    TELEGRAM_USERS: '123',
    TELEGRAM_BOT_TOKEN: 'fixture',
  })
  const path = '/telegram/callback'
  const body = (id, type) => ({
    update_id: id,
    message: { chat: { id, type }, from: { id }, text: '/start' },
  })
  assert.equal((await post(path, body(123, 'private'))).status, 401)
  for (const b of [
    body(123, 'group'),
    body(321, 'private'),
    body(123, 'private'),
  ])
    await post(path, b, { 'x-telegram-bot-api-secret-token': secret })
  assert.equal(sent.length, 1)
  assert.match(sent[0].body.text, /\/human/)
})
test('locale selection and privacy rules run before inference', async () => {
  const app = engine()
  const ask = (text, locale) =>
    app.processEvent({
      channel: 'support',
      user: 'a',
      room: 'r',
      direct: true,
      id: randomUUID(),
      text,
      locale,
    })
  assert.equal((await ask('my password is private')).code, 'privacy')
  assert.equal((await ask('hello', 'zh')).route, '模拟模型')
  assert.equal((await ask('你好', 'en')).route, 'Simulated model')
  app.close()
})
test('stored response survives restart without another inference', async (t) => {
  const fs = require('node:fs'),
    path = require('node:path')
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hub-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'data.sqlite')
  const m = {
    channel: 'social',
    user: 'a',
    room: 'r',
    id: 'one',
    direct: true,
    text: 'hi',
  }
  const app = engine({ file })
  const initial = await app.processEvent(m)
  app.close()
  const next = engine({ file })
  assert.deepEqual(await next.processEvent({ ...m, locale: 'zh' }), {
    ...initial,
    duplicate: true,
  })
  assert.equal(next.stats().counts.calls, 1)
  next.close()
})
test('a slow provider cannot exhaust the event admission limit', async (t) => {
  const env = {
    LIVE: '1',
    ADMIN_TOKEN: randomUUID(),
    TOKEN_SUPPORT: randomUUID(),
    MAX_PENDING: '1',
    AI_CHANNELS: 'support',
    AI_URL: 'https://provider.invalid',
    AI_MODEL: 'A',
  }
  let release, entered
  const ready = new Promise((resolve) => {
    entered = resolve
  })
  const srv = server({
    env,
    transport: () =>
      new Promise((resolve) => {
        release = () =>
          resolve(Response.json({ choices: [{ message: { content: 'ok' } }] }))
        entered()
      }),
  })
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  t.after(() => srv.close())
  const ask = (id) =>
    fetch('http://127.0.0.1:' + srv.address().port + '/v1/support/events', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.TOKEN_SUPPORT,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messageId: id,
        visitorId: 'a',
        sessionId: 'r',
        message: 'hello',
      }),
    })
  const p = ask('1')
  await ready
  try {
    assert.equal((await ask('2')).status, 503)
  } finally {
    release()
  }
  assert.equal((await p).status, 200)
})
