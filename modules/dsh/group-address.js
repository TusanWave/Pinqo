// QQ may signal a mention by event, structured is_you, or an inline app ID.
function groupAddress(type, message, appId, member) {
  const input = (message.content || '')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .trim()
  const tags = /<@!?([^>]+)>|<qqbot-at-user\s+id=["']([^"']+)["']\s*\/>/gi
  const targets = Array.from(input.matchAll(tags), (m) => m[1] ?? m[2])
  const structured = Array.isArray(message.mentions) ? message.mentions : []
  const self = (id) =>
    typeof id === 'string' &&
    id.length > 0 &&
    (id === String(appId) || id === member)
  const signal =
    type === 'GROUP_AT_MESSAGE_CREATE'
      ? 'event'
      : structured.some((m) => m?.is_you === true)
        ? 'structured'
        : targets.some(self) ||
            structured.some(
              (m) =>
                m?.is_you !== false &&
                [m?.id, m?.member_openid, m?.user_openid].some(self),
            )
          ? 'id'
          : null
  return {
    addressed: !!signal,
    signal,
    emojiText: (message.content || '').replace(tags, '').trim(),
    other: !signal && !!(targets.length || structured.length),
    clean: input.replace(tags, '').trim(),
  }
}
module.exports = { groupAddress }
