const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  randomUUID,
  createHmac,
  generateKeyPairSync,
  sign,
} = require('node:crypto')
const { engine } = require('../engine')
const { workspace } = require('../workspace')
const { profile } = require('../adapters/accounts')
const { collect, poster, sample } = require('../project')
const { server } = require('../server')

function fixture() {
  const f = { sha: 'aaaaaaa', fail: false, sent: [] }
  f.transport = async (url, o) => {
    const u = new URL(url)
    if (u.hostname === 'discord.com') {
      f.sent.push(JSON.parse(o.body))
      return Response.json({ id: '42' })
    }
    assert.equal(u.hostname, 'api.github.com')
    assert.ok(!o.headers.Authorization)
    if (f.fail) return new Response('', { status: 503 })
    if (u.pathname.endsWith('/commits'))
      return Response.json([
        { sha: f.sha, commit: { message: 'Fix <script> & "test"\nsecret' } },
      ])
    if (u.pathname.endsWith('/latest')) return new Response('', { status: 404 })
    if (u.pathname.endsWith('/runs'))
      return Response.json({ workflow_runs: [{ conclusion: 'success' }] })
    if (u.pathname === '/search/issues')
      return Response.json({ total_count: 2 })
    return Response.json({
      private: false,
      full_name: 'example/app',
      default_branch: 'main',
      stargazers_count: 4,
    })
  }
  return f
}
test('GitHub snapshot escapes untrusted titles and rejects non-repository inputs', async () => {
  const f = fixture(),
    d = await collect('example/app', f.transport)
  assert.equal(d.pulls, 2)
  assert.equal(d.release, '—')
  const image = poster(d)
  assert.ok(image.includes('&lt;script&gt;'))
  assert.doesNotMatch(image, /<script>|secret/)
  assert.match(poster(sample, 'zh'), /近期提交/)
  await assert.rejects(collect('https://example.org', f.transport))
  await assert.rejects(
    collect('example/app', async () => Response.json({ private: true })),
  )
})
test('reports refresh on startup, suppress duplicates, publish only changes and retain stale data', async () => {
  const f = fixture(),
    core = engine()
  const env = {
    LIVE: '1',
    PROJECT_REPO: 'example/app',
    PROJECT_PUBLIC_URL: 'https://example.org',
    ACCOUNT_NEWS_SEND: '1',
    ACCOUNT_NEWS_TOKEN: 'test',
    ACCOUNT_NEWS_TARGET: '123',
  }
  const app = workspace({
    db: core.db,
    core,
    env,
    transport: f.transport,
    config: { accounts: [{ id: 'news', platform: 'discord' }] },
  })
  try {
    await app.project.refresh()
    assert.equal(f.sent.length, 0)
    app.set({ id: 'news', enabled: true, replies: false, updates: true })
    await app.project.refresh()
    assert.equal(f.sent.length, 0)
    f.sha = 'bbbbbbb'
    await Promise.all([app.project.refresh(), app.project.refresh()])
    assert.equal(f.sent.length, 1)
    assert.deepEqual(f.sent[0].allowed_mentions.parse, [])
    assert.match(f.sent[0].content, /poster.svg/)
    assert.ok(!f.sent[0].content.includes('script'))
    f.fail = true
    await app.project.refresh()
    assert.ok(app.state().project.failed)
    assert.equal(app.project.read().commits[0].sha, 'bbbbbbb')
    const m = {
      id: 'e',
      user: 'u',
      room: 'r',
      direct: true,
      channel: 'support',
      text: '/progress',
    }
    assert.match((await app.process(m)).reply, /bbbbbbb/)
    assert.equal(
      (await app.process({ ...m, id: 'f', text: '/海报' })).reply,
      'https://example.org/project/poster.svg',
    )
    assert.equal(core.stats().counts.calls, undefined)
    app.set({ id: 'news', enabled: false, replies: false, updates: false })
    await assert.rejects(app.publish({ id: 'news', text: 'no' }))
  } finally {
    await app.close()
    core.close()
  }
})
test('two bot profiles isolate identical event IDs and tickets; paused and agent requests fail closed', async (t) => {
  const send = [],
    admin = randomUUID(),
    agent = randomUUID(),
    a = randomUUID(),
    b = randomUUID()
  const config = {
    ...require('../config.example.json'),
    accounts: ['red', 'blue'].map((id) => ({ id, platform: 'telegram' })),
  }
  const env = {
    LIVE: '1',
    ADMIN_TOKEN: admin,
    AGENT_TOKEN: agent,
    ACCOUNT_RED_SECRET: a,
    ACCOUNT_BLUE_SECRET: b,
    ACCOUNT_RED_SEND: '1',
    ACCOUNT_BLUE_SEND: '1',
    ACCOUNT_RED_TOKEN: 'red-key',
    ACCOUNT_BLUE_TOKEN: 'blue-key',
  }
  const s = server({
    config,
    env,
    transport: async (url, o) => {
      send.push([url, JSON.parse(o.body).text])
      return Response.json({ ok: true })
    },
  })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  t.after(() => s.close())
  const post = (path, data, token = admin, secret = '') =>
    fetch('http://127.0.0.1:' + s.address().port + path, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        'x-telegram-bot-api-secret-token': secret,
      },
      body: JSON.stringify(data),
    })
  const set = (id, enabled, token) =>
    post(
      '/admin/account',
      { id, enabled, replies: enabled, updates: false },
      token,
    )
  const event = (id, secret, text) =>
    post(
      '/accounts/' + id + '/callback',
      {
        update_id: 2,
        message: { from: { id: 1 }, chat: { id: 1, type: 'private' }, text },
      },
      '',
      secret,
    )
  assert.equal((await set('red', true, agent)).status, 403)
  assert.equal((await event('red', a, 'Hours')).status, 404)
  for (const id of ['red', 'blue'])
    assert.equal((await set(id, true)).status, 200)
  assert.equal((await event('red', b, 'Hours')).status, 401)
  await event('red', a, '/human help')
  await event('blue', b, '/status')
  await event('red', a, '/human help')
  assert.equal(send.length, 2)
  assert.match(send[0][0], /red-key/)
  assert.match(send[1][1], /No recent/)
  await set('red', false)
  assert.equal((await event('red', a, 'Hi')).status, 404)
  const state = await (await post('/admin/state', {})).text()
  for (const secret of [a, b, 'red-key', 'blue-key'])
    assert.ok(!state.includes(secret))
})
test('OneBot requires signed messages from configured account and target, delivers plain text', async () => {
  const secret = randomUUID(),
    sent = []
  const p = profile(
    { id: 'a', platform: 'onebot' },
    {
      ACCOUNT_A_SECRET: secret,
      ACCOUNT_A_TOKEN: 'fixture',
      ACCOUNT_A_SELF: '12',
      ACCOUNT_A_TARGET: '34',
      ACCOUNT_A_URL: 'http://127.0.0.1:8765',
    },
    async (url, o) => {
      sent.push(JSON.parse(o.body))
      return Response.json({ status: 'ok', retcode: 0 })
    },
  )
  const raw = Buffer.from(
    JSON.stringify({
      post_type: 'message',
      message_type: 'private',
      self_id: 12,
      user_id: 34,
      time: Math.floor(Date.now() / 1000),
      message_id: 45,
      raw_message: 'Hours',
    }),
  )
  assert.throws(() => p.receive(raw, {}))
  const e = p.receive(raw, {
    'x-signature':
      'sha1=' + createHmac('sha1', secret).update(raw).digest('hex'),
  })
  await e.reply('[CQ:at,qq=all]')
  assert.equal(sent[0].message[0].type, 'text')
})
test('Weixin sends using only the allowlisted message context', async () => {
  const bodies = []
  const p = profile(
    { platform: 'weixin', id: 'wx' },
    { ACCOUNT_WX_TOKEN: 'test', ACCOUNT_WX_TARGET: 'alice' },
    async (url, o) => {
      bodies.push(JSON.parse(o.body))
      return Response.json({
        ret: 0,
        get_updates_buf: 'after',
        msgs: ['alice', 'bob'].map((from_user_id) => ({
          message_type: 1,
          message_id: 34,
          from_user_id,
          context_token: 'ctx',
          item_list: [{ type: 1, text_item: { text: 'hi' } }],
        })),
      })
    },
  )
  const { events, cursor } = await p.poll('before')
  assert.equal(cursor, 'after')
  assert.equal(events.length, 1)
  await events[0].reply('OK')
  assert.equal(bodies[1].msg.context_token, 'ctx')
  assert.equal(bodies[1].msg.to_user_id, 'alice')
})
test('Discord verifies interaction signature and binds replies to the original interaction', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const sent = []
  const p = profile(
    { id: 'd', platform: 'discord' },
    {
      ACCOUNT_D_TOKEN: 'mock',
      ACCOUNT_D_APP_ID: '99',
      ACCOUNT_D_TARGET: '55',
      ACCOUNT_D_SEND: '1',
      ACCOUNT_D_PUBLIC_KEY: publicKey
        .export({ type: 'spki', format: 'der' })
        .subarray(-32)
        .toString('hex'),
    },
    async (url, o) => {
      sent.push(o)
      return Response.json({ id: 'ok' })
    },
  )
  const ts = String(Math.floor(Date.now() / 1000))
  const raw = Buffer.from(
    JSON.stringify({
      type: 2,
      id: '1',
      application_id: '99',
      channel_id: '55',
      token: 'mock',
      user: { id: 'u' },
      data: { name: 'pinqo' },
    }),
  )
  const sig = sign(
    null,
    Buffer.concat([Buffer.from(ts), raw]),
    privateKey,
  ).toString('hex')
  const e = p.receive(raw, {
    'x-signature-timestamp': ts,
    'x-signature-ed25519': sig,
  })
  assert.equal(e.ack.type, 5)
  await e.reply('hello')
  assert.equal(sent[0].method, 'PATCH')
  assert.throws(() => p.receive(raw, {}))
})
test('X skips old mentions, checks sender and binds a reply to the source post', async () => {
  const sent = []
  const p = profile(
    { platform: 'x', id: 'x' },
    {
      ACCOUNT_X_TOKEN: 'fixture',
      ACCOUNT_X_MENTIONS: '1',
      ACCOUNT_X_USERS: '22',
      ACCOUNT_X_SELF: '11',
      ACCOUNT_X_HANDLE: 'example',
    },
    async (url, o) => {
      if (o.method === 'POST') {
        sent.push(JSON.parse(o.body))
        return Response.json({ data: { id: '3' } })
      }
      return Response.json({
        meta: { newest_id: '2' },
        data: ['22', '33'].map((author_id) => ({
          id: '2',
          author_id,
          text: '@example Hours',
        })),
      })
    },
  )
  assert.equal((await p.poll('')).events.length, 0)
  const { events } = await p.poll('1')
  assert.equal(events.length, 1)
  await events[0].reply('OK')
  assert.equal(sent[0].reply.in_reply_to_tweet_id, '2')
})
test('WeCom and official account check business status instead of assuming HTTP 200', async () => {
  for (const platform of ['wecom', 'wechat_mp']) {
    const p = profile(
      { platform, id: 'w' },
      {
        ACCOUNT_W_TOKEN: 'test',
        ACCOUNT_W_TARGET: 'user',
        ACCOUNT_W_SECRET: randomUUID(),
      },
      async () => Response.json({ errcode: 40001 }),
    )
    await assert.rejects(p.publish('test'))
  }
})
test('Discord and Telegram attach real SVG document payloads', async () => {
  for (const platform of ['discord', 'telegram']) {
    const requests = []
    const p = profile(
      { id: 'out', platform },
      {
        ACCOUNT_OUT_TOKEN: 'test',
        ACCOUNT_OUT_SECRET: randomUUID(),
        ACCOUNT_OUT_TARGET: '123',
      },
      async (url, o) => {
        requests.push(o)
        return Response.json({ ok: true, id: '1' })
      },
    )
    await p.attach('Report', poster(sample))
    const f = requests[0].body.get(
      platform === 'discord' ? 'files[0]' : 'document',
    )
    assert.equal(f.type, 'image/svg+xml')
    assert.equal(await f.text(), poster(sample))
  }
})
