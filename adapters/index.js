const { groupAddress } = require('../modules/dsh/group-address')
const generic = (b) => ({
  id: b.id,
  user: b.user,
  room: b.room,
  text: b.text,
  direct: b.mentioned !== false,
})
const adapters = {
  shop: (b) => ({
    id: b.eventId,
    user: b.buyerId,
    room: b.threadId,
    text: b.question,
    direct: true,
  }),
  support: (b) => ({
    id: b.messageId,
    user: b.visitorId,
    room: b.sessionId,
    text: b.message,
    direct: true,
  }),
  social: generic,
  webhook: generic,
  qq: (b) => {
    const { t, d } = b
    if (
      !d ||
      d.author?.bot ||
      ![
        'GROUP_AT_MESSAGE_CREATE',
        'GROUP_MESSAGE_CREATE',
        'C2C_MESSAGE_CREATE',
      ].includes(t)
    )
      throw Error('event')
    const p = groupAddress(t, d, b.appId || 'bot', b.botId || 'bot')
    const dm = t === 'C2C_MESSAGE_CREATE'
    const user = dm ? d.author?.user_openid : d.author?.member_openid
    return {
      id: d.id,
      user,
      room: dm ? 'dm:' + user : d.group_openid,
      text: p.clean || '/菜单',
      direct: dm || p.addressed,
      other: p.other,
    }
  },
}
function normalize(channel, body, registry = adapters) {
  if (!Object.hasOwn(registry, channel)) throw Error('channel')
  const m = registry[channel](body)
  for (const key of ['id', 'user', 'room'])
    if (
      typeof m[key] !== 'string' ||
      !m[key].trim() ||
      m[key].length > 128 ||
      /[\x00-\x1f]/.test(m[key])
    )
      throw Error('identity')
  if (typeof m.text !== 'string' || !m.text.trim() || m.text.length > 1500)
    throw Error('text')
  return {
    ...m,
    channel,
    text: m.text.trim(),
    locale: ['en', 'zh'].includes(body.locale) ? body.locale : undefined,
  }
}
module.exports = { adapters, normalize }
