const test = require('node:test')
const assert = require('node:assert/strict')
const { asks, pack, unpack, pending, possible } = require('./dsh/answer-window')
const { createChatContext } = require('./chat-context')
const t = Date.now()
test('questions include informal and spoken endings, not quoted questions and finished replies', () => {
  for (const q of [
    '你喜欢吗？',
    '选哪个? 😏',
    '你在干嘛',
    '你喜欢红茶还是咖啡',
    '你呢～',
    '要不要我继续',
    '那你喜欢哪种呀',
    '想听中文还是日语？',
    '行不行',
    '你觉得呢',
    'どうですか？',
  ])
    assert.equal(asks(q), true, q)
  for (const q of [
    '真好听！',
    '没什么。',
    '我也不知道为什么',
    '你问“好听吗？”',
    '什么？好吧。',
    '歌单 https://example.com/?',
    '？？？',
    '这就来。',
  ])
    assert.equal(asks(q), false, q)
  assert.equal(possible('大家觉得呢'), false)
  assert.equal(possible('嗯'), true)
})
test('only a sent model question opens one short window, marker stays private', async () => {
  let clock = t
  const c = createChatContext({ secret: 'x', group: 'g', clock: () => clock })
  const check = async (member) => pending((await c.load(member)).turns, clock)
  await c.persist('a', '点歌', '哪首？', 'id', '1')
  assert.equal(await check('a'), undefined)
  await c.persist('a', '聊天', '来吗？', 'id2', '2', t, '来吗？')
  assert.equal(await check('a'), t)
  assert.equal(await check('b'), undefined)
  const item = (await c.load('a', 'id2')).quoted
  assert.equal(item.assistant, '来吗？')
  assert(!JSON.stringify(item).includes('askedAt'))
  clock += 120000
  assert.equal(await check('a'), undefined)
  await c.persist('a', '接着聊', '去吗？', 'id3', '3', clock, '去吗？')
  assert.equal(await check('a'), clock)
  await c.persist('a', '好', '走。', 'id4', '4', clock, '走。')
  assert.equal(await check('a'), undefined)
})
test('cloud context strips metadata including quoted messages', () => {
  const line = '哈'.repeat(156) + '好吗？'
  const assistant = pack(line, t, line)
  assert(assistant.length <= 160)
  const ctx = unpack({ turns: [{ assistant }], quoted: { assistant } })
  assert.equal(pending(ctx.turns, t + 1), t)
  assert.match(ctx.quoted.assistant, /好吗？$/)
  assert(!JSON.stringify(ctx).includes('u001e'))
})
