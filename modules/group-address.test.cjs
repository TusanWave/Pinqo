const test = require('node:test')
const assert = require('node:assert/strict')
const { groupAddress } = require('./dsh/group-address')
const parse = (content, mentions = [], type = 'GROUP_MESSAGE_CREATE') =>
  groupAddress(type, { content, mentions }, '123', 'bot')
test('accept event, is_you with no ID, member ID and inline application ID', () => {
  assert.equal(parse('你好', [], 'GROUP_AT_MESSAGE_CREATE').signal, 'event')
  assert.equal(parse('你好', [{ is_you: true }]).signal, 'structured')
  for (const s of [
    '<@!123>',
    '<@123>',
    '<@!bot>',
    '<qqbot-at-user id="123" />',
  ]) {
    const m = parse(s + ' 在吗')
    assert.equal(m.addressed, true)
    assert.equal(m.clean, '在吗')
  }
  assert.equal(parse('你好', [{ user_openid: 'bot' }]).addressed, true)
  assert.equal(parse('<@!123>').clean, '')
})
test('never treat a different person or a bare name as a direct mention', () => {
  assert.equal(parse('<@!other> 你好').other, true)
  assert.equal(parse('你好', [{ id: 'other' }]).other, true)
  assert.equal(parse('芙兰在吗').addressed, false)
  assert.equal(parse('<@!other> <@!123> 问问').addressed, true)
  assert.equal(parse('<@!123> 👨‍👩‍👧').emojiText, '👨‍👩‍👧')
})
