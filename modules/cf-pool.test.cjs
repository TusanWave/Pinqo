const test = require('node:test'),
  assert = require('node:assert/strict'),
  crypto = require('node:crypto')
const { createPool } = require('./text-pool'),
  cf = require('./cf-pool'),
  cfg = require('./settings')
const token = 'dummy'.repeat(10),
  secret = 'mock-secret'
const key = crypto.hkdfSync(
  'sha256',
  secret,
  'tusanwave-qq-render',
  'workers-ai-v1',
  32,
)
const iv = crypto.randomBytes(12),
  enc = crypto.createCipheriv('aes-256-gcm', key, iv)
const data = Buffer.concat([
  enc.update(JSON.stringify({ token, account: 'a'.repeat(32) })),
  enc.final(),
])
const env = {
  MODELSCOPE_API_KEY: 'ds',
  QQ_APP_SECRET: secret,
  CF_WORKERS_AI_SEALED:
    'v1.' + Buffer.concat([iv, enc.getAuthTag(), data]).toString('base64url'),
}
const init = {
  body: JSON.stringify({ messages: [{ role: 'user', content: '测试' }] }),
}
const ok = () => Response.json({ choices: [{ message: { content: '成功' } }] })
const quota = () =>
  Response.json({ error: { message: 'quota' } }, { status: 429 })
function transport(responses) {
  const seen = []
  const f = async (url, o) => {
    const cloud = url.startsWith('https://api.cloudflare.com/')
    seen.push([
      JSON.parse(o.body).model,
      cloud,
      o.headers.Authorization,
      o.redirect,
    ])
    return responses[seen.length - 1]()
  }
  f.check = (expected) => {
    assert.equal(seen.length, expected.length)
    seen.forEach(([model, cloud, auth, redirect], i) => {
      assert.ok(model.includes(expected[i]))
      assert.equal(cloud, model.startsWith('@cf/'))
      assert.equal(auth, 'Bearer ' + (cloud ? token : 'ds'))
      assert.equal(redirect, 'error')
    })
  }
  return f
}
test('normal traffic stays on DeepSeek and Cloudflare credentials are authenticated', async () => {
  const p = createPool(),
    f = transport([ok])
  assert.equal((await p.run(f, env, 'chat', init)).status, 200)
  f.check(['1017'])
  assert.deepEqual(p.status(env).cloudflare, [
    'configured',
    'configured',
    'configured',
  ])
  assert.deepEqual(p.status({ ...env, QQ_APP_SECRET: 'wrong' }).cloudflare, [])
  assert.ok(!JSON.stringify(p.status(env)).includes(token))
})
test('separate cooldowns, automatic recovery and provider-specific credentials', async () => {
  let t = 0
  const p = createPool(() => t),
    f = transport([
      quota,
      () => new Response(null, { status: 503 }),
      ok,
      ok,
      ok,
    ])
  for (const delta of [0, 61001, 901000]) {
    t = delta
    assert.ok((await p.run(f, env, 'route', init)).ok)
  }
  f.check(['1017', 'qwen', 'gpt-oss', 'qwen', '1017'])
})
test('shared Cloudflare exhaustion suppresses both routes until UTC midnight', async () => {
  let t = 86390000
  const p = createPool(() => t),
    f = transport([
      quota,
      () =>
        Response.json(
          { errors: [{ message: 'daily free allocation exceeded' }] },
          { status: 429 },
        ),
      ok,
    ])
  for (let i = 0; i < 2; i++)
    assert.equal((await p.run(f, env, 'chat', init)).status, 429)
  t += 11000
  assert.ok((await p.run(f, env, 'chat', init)).ok)
  f.check(['1017', 'qwen', 'qwen'])
})
test('reject malformed function arguments, disallow unlisted tool and reasoning leaks', async () => {
  const bad = () =>
    Response.json({
      choices: [
        {
          message: {
            tool_calls: [{ function: { name: 'menu', arguments: '{' } }],
          },
        },
      ],
    })
  const f = transport([
    quota,
    bad,
    () =>
      Response.json({
        choices: [
          {
            message: {
              tool_calls: [{ function: { name: 'shell', arguments: '{}' } }],
            },
          },
        ],
      }),
  ])
  assert.equal(
    (
      await createPool().run(f, env, 'route', {
        body: JSON.stringify({
          ...JSON.parse(init.body),
          tools: [{ function: { name: 'menu' } }],
        }),
      })
    ).status,
    502,
  )
  f.check(['1017', 'qwen', 'gpt-oss'])
  assert.ok(!cf.valid({ message: { content: '<think>hi' } }, {}))
})
test('disabled backups, sensitive inputs and cancellation', async () => {
  for (const [settings, text] of [
    [{ cfQwen: false, cfGpt: false }, '测试'],
    [{}, 'token=secret123'],
  ]) {
    const f = transport([quota])
    await cfg.context.run({ settings }, () =>
      createPool().run(f, env, 'chat', {
        body: JSON.stringify({ messages: [{ role: 'user', content: text }] }),
      }),
    )
    f.check(['1017'])
  }
  const f = transport([])
  await assert.rejects(
    createPool().run(f, env, 'route', { ...init, signal: AbortSignal.abort() }),
  )
  f.check([])
})
test('time remaining after a slow primary goes directly to Qwen', async () => {
  let t = 0
  const f = transport([
    () => {
      t = 7410
      throw new DOMException('timeout', 'TimeoutError')
    },
    ok,
  ])
  assert.ok((await createPool(() => t).run(f, env, 'route', init)).ok)
  f.check(['1017', 'qwen'])
})
test('simple turns keep the same personal and shared history after switching providers', async () => {
  const p = createPool(),
    seen = []
  const messages = [
    { role: 'system', content: '原始人设' },
    { role: 'user', content: '甲：我的猫叫青柠' },
    { role: 'assistant', content: '好听呀' },
    { role: 'user', content: '我的狗叫豆豆。甲的猫呢？' },
  ]
  const f = async (url, o) => {
    const b = JSON.parse(o.body)
    seen.push(b)
    return seen.length === 1
      ? Response.json(
          { errors: [{ message: 'daily free allocation' }] },
          { status: 429 },
        )
      : ok()
  }
  assert.ok(
    (
      await p.run(f, env, 'route', {
        body: JSON.stringify({ messages }),
        economy: true,
        compact: '简短人设',
      })
    ).ok,
  )
  assert.equal(seen.length, 2)
  assert.equal(seen[0].model, cf.light)
  assert.equal(seen[0].chat_template_kwargs.enable_thinking, false)
  assert.equal(seen[1].model.includes('DeepSeek'), true)
  assert.deepEqual(seen[0].messages.slice(1), messages.slice(1))
  assert.deepEqual(seen[1].messages, messages)
  assert.deepEqual(p.status(env).cloudflare, ['cooling', 'cooling', 'cooling'])
})
test('simple route can be disabled, recommendations and project questions retain priority', async () => {
  assert.ok(cf.simple('今天终于考完了'))
  assert.ok(!cf.simple('看看流声仓库'))
  assert.ok(!cf.simple('推荐个歌呗'))
  const f = transport([ok])
  await cfg.context.run({ settings: { ...cfg.defaults, cfGemma: false } }, () =>
    createPool().run(f, env, 'chat', { ...init, economy: true }),
  )
  f.check(['1017'])
})
