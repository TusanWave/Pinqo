const test = require('node:test'),
  assert = require('node:assert/strict')
const { createPool } = require('./text-pool')
const env = { MODELSCOPE_API_KEY: 'scope', GLM_API_KEY: 'vision' }
const init = {
  body: JSON.stringify({ messages: [{ role: 'user', content: '你好' }] }),
}
const image = {
  body: JSON.stringify({
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image_url',
            image_url: { url: 'data:image/png;base64,AAAA' },
          },
        ],
      },
    ],
  }),
}
test('all text uses DeepSeek, including retry and concurrent tasks', async () => {
  const pool = createPool()
  const calls = []
  const mock = async (url, o) => {
    calls.push([url, o.headers.Authorization, JSON.parse(o.body).model])
    if (calls.length === 1) return new Response(null, { status: 503 })
    return Response.json({ choices: [{ message: { content: 'ok' } }] })
  }
  for (const result of await Promise.all(
    ['chat', 'music', 'warm', 'route', 'translate', 'search', 'welcome'].map(
      (k) => pool.run(mock, env, k, init),
    ),
  ))
    assert.ok(result.ok)
  assert.ok(
    calls.every(
      ([url, key, m]) =>
        new URL(url).hostname === 'api-inference.modelscope.cn' &&
        key === 'Bearer scope' &&
        m.startsWith('deepseek-ai/'),
    ),
  )
  assert.match(calls.at(-1)[2], /1214/)
})
test('no text goes to GLM on missing key, quota, invalid payload or failure', async () => {
  let t = 0,
    calls = 0
  const pool = createPool(() => t)
  const limited = async (url, o) => {
    calls++
    assert.equal(new URL(url).hostname, 'api-inference.modelscope.cn')
    return Response.json(
      { error: { message: 'quota exhausted' } },
      { status: 429 },
    )
  }
  assert.equal(
    (await pool.run(limited, { GLM_API_KEY: 'vision' }, 'chat', init)).status,
    503,
  )
  await assert.rejects(pool.run(limited, env, 'vision', init))
  await assert.rejects(pool.run(limited, env, 'chat', image))
  for (const k of ['chat', 'translate', 'music'])
    assert.equal((await pool.run(limited, env, k, init)).status, 429)
  assert.equal(calls, 1)
  t += 901000
  assert.equal(
    (
      await pool.run(
        async () => {
          throw Error('offline')
        },
        env,
        'chat',
        init,
      )
    ).status,
    503,
  )
})
test('GLM only receives a request containing an image with a pinned free vision model', async () => {
  const result = await createPool().run(
    async (url, o) =>
      Response.json([
        new URL(url).hostname,
        o.headers.Authorization,
        JSON.parse(o.body).model,
      ]),
    env,
    'vision',
    image,
  )
  assert.deepEqual(await result.json(), [
    'open.bigmodel.cn',
    'Bearer vision',
    'glm-4.6v-flash',
  ])
})
test('vision 429 can only retry a free vision model with the image attached', async () => {
  const seen = []
  const result = await createPool().run(
    async (url, o) => {
      const input = JSON.parse(o.body)
      assert.equal(input.messages[0].content[0].type, 'image_url')
      assert.equal(new URL(url).hostname, 'open.bigmodel.cn')
      seen.push(input.model)
      return new Response(null, { status: seen.length === 1 ? 429 : 200 })
    },
    env,
    'vision',
    image,
  )
  assert.equal(result.status, 200)
  assert.deepEqual(seen, ['glm-4.6v-flash', 'glm-4v-flash'])
})
test('a timed-out selector never cools the working chat model for the next turn', async () => {
  const p = createPool()
  const calls = []
  const mock = async (url, o) => {
    const model = JSON.parse(o.body).model
    calls.push(model.slice(-4))
    if (calls.length === 1) throw new DOMException('slow', 'TimeoutError')
    if (model.endsWith('1214')) return new Response(null, { status: 429 })
    return Response.json({ choices: [{ message: { content: '接上了' } }] })
  }
  await p.run(mock, env, 'route', init)
  assert.equal((await p.run(mock, env, 'chat', init)).status, 200)
  assert.deepEqual(calls, ['1017', '1214', '1017'])
})
