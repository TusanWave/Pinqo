const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const spec = require('../docs/openapi.json')
const { server } = require('../server')
const { engine } = require('../engine')
test('documented bridge paths accept their declared required fields and reject incomplete events', async (t) => {
  const env = { LIVE: '1', ADMIN_TOKEN: randomUUID() }
  const names = ['shop', 'social', 'support', 'webhook']
  for (const name of names) env['TOKEN_' + name.toUpperCase()] = randomUUID()
  const s = server({ env })
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve))
  t.after(() => s.close())
  assert.equal(spec.info.version, require('../package.json').version)
  for (const name of names) {
    const prefix = '/v1/' + name + '/'
    const post = (path, body) =>
      fetch('http://127.0.0.1:' + s.address().port + prefix + path, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + env['TOKEN_' + name.toUpperCase()],
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      })
    const { required } =
      spec.paths[prefix + 'events'].post.requestBody.content['application/json']
        .schema
    const event = Object.fromEntries(required.map((k) => [k, 'u']))
    event[required.at(-1)] = '/human Test ticket'
    for (const field of required)
      assert.equal(
        (await post('events', { ...event, [field]: undefined })).status,
        400,
      )
    const result = await (await post('events', event)).json()
    for (const k of spec.components.schemas.Result.required)
      assert.ok(Object.hasOwn(result, k))
    assert.equal(result.code, 'handoff')
    assert.ok(spec.paths[prefix + 'ticket'])
    const status = await (
      await post('ticket', { user: 'u', room: 'u', ticket: result.ticket })
    ).json()
    assert.deepEqual(status, { pending: true, reply: null })
  }
})
test('zero inference budget still allows FAQ, human support and menu', async () => {
  const e = engine()
  e.limits({ tasks: 10, calls: 0, ambient: 0 })
  const ask = async (text) =>
    (
      await e.processEvent({
        user: 'alice',
        room: 'chat',
        channel: 'support',
        id: randomUUID(),
        text,
        direct: true,
      })
    ).code
  assert.equal(await ask('hello'), 'budget')
  assert.equal(await ask('Hours'), 'faq')
  assert.equal(await ask('/help'), 'command')
  assert.equal(await ask('/human'), 'handoff')
  assert.equal(e.stats().counts.calls, undefined)
  e.close()
})
