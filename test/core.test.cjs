const test = require('node:test'),
  assert = require('node:assert/strict')
const { engine } = require('../engine')
const { normalize } = require('../adapters')
const { server } = require('../server')
const { randomUUID } = require('node:crypto')
const m = (text, extra = {}) => ({
  channel: 'shop',
  user: 'alice',
  room: 'room',
  id: randomUUID(),
  direct: true,
  text,
  ...extra,
})
const env = {
  LIVE: '1',
  AI_CHANNELS: 'shop,support',
  AI_URL: 'https://a.invalid/api',
  AI_MODEL: 'A',
  BACKUP_URL: 'https://b.invalid/api',
  BACKUP_MODEL: 'B',
}
const ok = () => Response.json({ choices: [{ message: { content: 'ok' } }] })
test('shop and support native events share one schema', () => {
  assert.equal(
    normalize('shop', {
      eventId: 'a',
      buyerId: 'b',
      threadId: 's',
      question: '运费',
    }).user,
    'b',
  )
  assert.equal(
    normalize('support', {
      messageId: 'a',
      visitorId: 'b',
      sessionId: 's',
      message: 'hi',
    }).text,
    'hi',
  )
  assert.throws(() => normalize('shop', {}))
  assert.throws(() => normalize('__proto__', {}))
})
test('reject order returned for a different buyer', async () => {
  const app = engine({
    env: { ...env, ORDER_URL: 'https://orders.invalid' },
    transport: async () =>
      Response.json({ id: 'A100', buyer: 'bob', status: 'private' }),
  })
  assert.doesNotMatch(
    (await app.processEvent(m('查订单 A100'))).reply,
    /private/,
  )
  assert.equal(app.stats().counts.calls, undefined)
  app.close()
})
test('human handoff, scope and single answer', async () => {
  const app = engine()
  const { ticket } = await app.processEvent(m('转人工 换货'))
  assert.throws(() => app.ticket('support', 'alice', 'room', ticket))
  assert.throws(() => app.ticket('shop', 'bob', 'room', ticket))
  app.answer(ticket, '请查看售后页')
  assert.throws(() => app.answer(ticket, 'again'))
  assert.equal((await app.processEvent(m('/进度'))).reply, '请查看售后页')
  app.close()
})
test('retries reserve request capacity and concurrent duplicates cannot spend twice', async () => {
  const sent = []
  const app = engine({
    env,
    transport: async (url) => {
      sent.push(url.host)
      return sent.length === 1 ? new Response(null, { status: 503 }) : ok()
    },
  })
  app.limits({ tasks: 4, calls: 2, ambient: 0 })
  const event = m('你好')
  const [a, b] = await Promise.all([
    app.processEvent(event),
    app.processEvent(event),
  ])
  assert.equal(a.reply, 'ok')
  assert.ok(b.duplicate)
  assert.equal((await app.processEvent(m('今天'))).route, '额度拦截')
  assert.deepEqual(sent, ['a.invalid', 'b.invalid'])
  assert.equal(app.stats().counts.calls, 2)
  app.close()
})
test('channel isolation, context expiry and daily reset', async () => {
  const logs = []
  let t = Date.UTC(2026, 1, 1)
  const app = engine({
    env,
    clock: () => t,
    transport: async (url, o) => {
      logs.push(JSON.parse(o.body).messages.length)
      return ok()
    },
  })
  for (const channel of ['shop', 'shop', 'support'])
    await app.processEvent(m('hello', { channel }))
  t += 86400001
  await app.processEvent(m('hello'))
  assert.deepEqual(logs, [2, 4, 2, 2])
  assert.equal(app.stats().counts.calls, 1)
  app.close()
})
test('live HTTP endpoints enforce channel token and separate administrator', async (t) => {
  const key = randomUUID(),
    admin = randomUUID()
  const s = server({
    env: { LIVE: '1', TOKEN_WEBHOOK: key, ADMIN_TOKEN: admin },
  })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  t.after(() => s.close())
  const post = (path, token, body) =>
    fetch('http://127.0.0.1:' + s.address().port + path, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  const event = m('转人工 快递未到')
  assert.equal((await post('/admin/state', key, {})).status, 401)
  assert.equal((await post('/v1/social/events', key, event)).status, 401)
  const result = await (await post('/v1/webhook/events', key, event)).json()
  assert.ok(result.ticket)
  assert.equal(
    (
      await post('/admin/answer', admin, {
        id: result.ticket,
        text: '正在核对',
      })
    ).status,
    200,
  )
  const answer = await (
    await post('/v1/webhook/ticket', key, { ...event, ticket: result.ticket })
  ).json()
  assert.equal(answer.reply, '正在核对')
})
test('QQ signature and synthetic outbound transport', async () => {
  const { qq } = require('../adapters/qq')
  const crypto = require('node:crypto'),
    secret = randomUUID()
  const seen = []
  const q = qq(
    { QQ_APP_ID: '123', QQ_APP_SECRET: secret, QQ_GROUP_OPENID: 'g' },
    async (url, opts) => {
      seen.push(url)
      return Response.json({ access_token: 'mock', expires_in: 600, id: 'ok' })
    },
  )
  const stamp = String(Math.floor(Date.now() / 1000))
  const raw = Buffer.from(
    JSON.stringify({
      op: 0,
      t: 'GROUP_AT_MESSAGE_CREATE',
      d: {
        id: 'm',
        group_openid: 'g',
        author: { member_openid: 'u' },
        content: 'hi',
      },
    }),
  )
  const key = crypto.createPrivateKey({
    key: Buffer.concat([
      Buffer.from('302e020100300506032b657004220420', 'hex'),
      Buffer.alloc(32).fill(Buffer.from(secret)),
    ]),
    format: 'der',
    type: 'pkcs8',
  })
  const h = {
    'x-bot-appid': '123',
    'x-signature-timestamp': stamp,
    'x-signature-ed25519': crypto
      .sign(null, Buffer.concat([Buffer.from(stamp), raw]), key)
      .toString('hex'),
  }
  assert.throws(() => q.receive(Buffer.concat([raw, Buffer.from(' ')]), h))
  const msg = normalize('qq', q.receive(raw, h).body)
  await q.send(msg, 'hi')
  assert.match(seen[1], /groups\/g\/messages/)
})
