const { test } = require('node:test')
const assert = require('node:assert/strict')
const { windowFor, intent, handle } = require('./dsh/picture-window')
const { randomBytes } = require('node:crypto')
const img = 'https://gchat.qpic.cn/test?sig=' + randomBytes(650).toString('hex')
test('encrypted references survive workers, isolate users and groups and expire at 120s', async () => {
  let now = Date.now()
  const db = new Map()
  const store = async (op, key, arg, c, data) => {
    const rows = db.get(key) || []
    if (op === 'context_get') return { turns: rows }
    if (op === 'context_clear') return db.delete(key)
    assert.equal(op, 'context_set')
    const v = JSON.parse(data)
    assert.ok(v.user.length <= 160 && v.assistant.length <= 160)
    db.set(key, [...rows, v].slice(-8))
  }
  const win = (user = 'A', group = '1') =>
    windowFor({ secret: 'secret', store, clock: () => now, user, group })
  await win().write('pic', { id: 'one' }, img)
  assert.ok(!JSON.stringify([...db]).includes('qpic'))
  assert.equal((await win().select()).url, img)
  assert.equal(await win('B').select({ reference: 'one' }), undefined)
  assert.equal(await win('A', '2').select(), undefined)
  now += 1
  await win().write('pic', { id: 'two' }, 'https://gchat.qpic.cn/two')
  assert.equal((await win().select({ older: true })).url, img)
  assert.equal((await win().select({ reference: 'one' })).url, img)
  await win().write('used', { id: 'q' })
  assert.equal(await win().select(), undefined)
  assert.ok(await win().current({ id: 'q' }))
  await win().write('stop', { id: 'cancel' })
  assert.equal(await win().current({ id: 'q' }), false)
  assert.ok(await win().select({ explicit: true }))
  now += 119999
  assert.equal(await win().select({ reference: 'one' }), undefined)
  now++
  assert.equal(await win().select({ explicit: true }), undefined)
  await win().clear()
  assert.equal(await win().pending(), undefined)
})
test('no music, weather or repository pictures, explicit re-lock and cancellation', () => {
  for (const q of [
    '明天天气怎么样',
    '查仓库进展',
    '帮我推荐一首歌',
    '识图功能坏了吗',
  ])
    assert.equal(intent(q), 'other', q)
  for (const q of ['取消识图', '解除锁定', '别看了', '不用看图'])
    assert.equal(intent(q), 'stop')
  for (const q of ['重新锁定', '看上一张', '重新识图'])
    assert.equal(intent(q), 'again')
})
