const test = require('node:test'),
  assert = require('node:assert/strict'),
  crypto = require('node:crypto')
const { createPool } = require('./text-pool')
const env = {
  QQ_APP_SECRET: 'fixture',
  QQ_SF_FREE_MODEL: 'Qwen/Qwen3-8B',
  QQ_OR_FREE_MODEL: 'google/gemma-4-31b-it:free',
}
for (const id of ['SF', 'OR']) {
  const key = crypto.hkdfSync(
    'sha256',
    env.QQ_APP_SECRET,
    'tusanwave-qq-render',
    'free-group-' + id,
    32,
  )
  const iv = crypto.randomBytes(12),
    e = crypto.createCipheriv('aes-256-gcm', key, iv)
  const bytes = Buffer.concat([e.update('sk-' + id.repeat(20)), e.final()])
  env['QQ_' + id + '_SEALED'] =
    'v1.' + Buffer.concat([iv, e.getAuthTag(), bytes]).toString('base64url')
}
const body = {
  messages: [
    { role: 'user', content: '群友abc123abc123 的猫叫青柠' },
    { role: 'user', content: '群友fedabc123456 猫叫什么' },
  ],
  tools: [{ type: 'function', function: { name: 'menu' } }],
}
const init = { publicGroup: true, economy: true, body: JSON.stringify(body) }
const ok = () => Response.json({ choices: [{ message: { content: '青柠' } }] })
test('isolated free endpoints, shared context, local aliases, capped free fallback and cooldown', async () => {
  const p = createPool(),
    calls = []
  const fetcher = async (url, o) => {
    calls.push({
      url,
      body: JSON.parse(o.body),
      auth: o.headers.Authorization,
      redirect: o.redirect,
    })
    return calls.length === 1 ? new Response(null, { status: 429 }) : ok()
  }
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await (await p.run(fetcher, env, 'route', init)).json()).choices[0]
        .message.content,
      '青柠',
    )
  assert.deepEqual(
    calls.map((c) => new URL(c.url).hostname),
    ['api.siliconflow.cn', 'openrouter.ai', 'openrouter.ai'],
  )
  for (const [i, c] of calls.entries()) {
    assert.equal(c.redirect, 'error')
    assert.equal(c.auth, 'Bearer sk-' + (i ? 'OR' : 'SF').repeat(20))
    assert.equal(c.body.messages[0].content, '群友1 的猫叫青柠')
    assert.equal(c.body.messages[1].content, '群友2 猫叫什么')
    if (i) {
      assert.equal(c.body.model, env.QQ_OR_FREE_MODEL)
      assert.equal(c.body.provider.data_collection, 'deny')
      assert.equal(c.body.provider.max_price.prompt, 0)
    }
  }
})
test('no implicit activation or routing private, sensitive or complex messages', async () => {
  let count = 0
  const run = (e, kind, opts) =>
    createPool().run(
      async () => {
        count++
        return ok()
      },
      e,
      kind,
      opts,
    )
  for (const e of [
    { ...env, QQ_APP_SECRET: 'bad' },
    {
      ...env,
      QQ_OR_FREE_MODEL: 'paid',
      QQ_SF_FREE_MODEL: 'XingChenAGI/Xing4.1-Preview',
    },
  ])
    await run(e, 'route', init)
  for (const opts of [
    { publicGroup: false },
    { economy: false },
    {
      body: JSON.stringify({
        ...body,
        messages: [{ role: 'user', content: '验证码 123456' }],
      }),
    },
  ])
    await run(env, 'route', { ...init, ...opts })
  for (const kind of [
    'chat',
    'warm',
    'translate',
    'project',
    'music',
    'search',
    'welcome',
  ])
    await run(env, kind, init)
  assert.equal(count, 0)
})
test('OpenRouter is last, zero-price only and cools down without blocking other routes', async () => {
  let time = 0
  const pool = createPool(() => time),
    requests = []
  const run = () =>
    pool.run(
      async (url, opt) => {
        const body = JSON.parse(opt.body)
        requests.push({ url, body })
        if (url.includes('modelscope'))
          return Response.json({ error: { message: 'quota' } }, { status: 429 })
        if (url.includes('siliconflow'))
          return new Response(null, { status: 503 })
        return new Response(null, { status: 429 })
      },
      { ...env, MODELSCOPE_API_KEY: 'mock' },
      'route',
      init,
    )
  await run()
  assert.deepEqual(
    requests.map((r) => new URL(r.url).hostname),
    ['api.siliconflow.cn', 'api-inference.modelscope.cn', 'openrouter.ai'],
  )
  const last = requests.at(-1).body
  assert.equal(last.model, 'google/gemma-4-31b-it:free')
  assert.deepEqual(last.provider.max_price, {
    prompt: 0,
    completion: 0,
    request: 0,
  })
  assert.equal(last.provider.data_collection, 'deny')
  assert.equal(last.provider.require_parameters, true)
  assert.ok(!last.models)
  time = 61000
  await run()
  assert.equal(requests.length, 4)
  assert.equal(new URL(requests.at(-1).url).hostname, 'api.siliconflow.cn')
})
