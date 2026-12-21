const { session } = require('./demo')
const test = require('node:test'),
  assert = require('node:assert/strict')
test('local commands, quiet mode and retry accounting', async () => {
  const run = session()
  assert.equal((await run('/菜单')).calls, 0)
  assert.equal((await run('路过')).calls, 0)
  assert.equal((await run('<@bot> 你好', true)).calls, 2)
  for (let i = 0; i < 3; i++) await run('<@bot> 你好')
  const r = await run('<@bot> 你好')
  assert.equal(r.blocked, 1)
  assert.equal(r.calls, 5)
  assert.equal((await run('/用量')).local, 2)
})
