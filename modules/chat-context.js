const { createHmac } = require('node:crypto')
const answerWindow = require('./dsh/answer-window')
const ttlMs = 30 * 60_000
const maxTurns = 8
const maxMembers = 128

function createChatContext({ clock = Date.now, store, secret, group } = {}) {
  const conversations = new Map()
  const cleared = new Map()
  const key = (namespace, value) =>
    createHmac('sha256', secret)
      .update(JSON.stringify([namespace, group, value]))
      .digest('hex')
  const hasId = (id) =>
    typeof id === 'string' && id.length > 0 && id.length <= 256

  function prune() {
    const cutoff = clock() - ttlMs
    for (const [member, turns] of conversations) {
      const fresh = turns.filter((turn) => turn.at > cutoff)
      if (fresh.length) conversations.set(member, fresh)
      else conversations.delete(member)
    }
    for (const [member, at] of cleared) if (at <= cutoff) cleared.delete(member)
  }

  return {
    recent(member) {
      prune()
      return typeof member === 'string' && member
        ? (conversations.get(member) ?? [])
        : []
    },
    remember(member, user, assistant, replyId) {
      if (typeof member !== 'string' || !member) return
      const turns = this.recent(member)
      conversations.delete(member)
      if (conversations.size >= maxMembers)
        conversations.delete(conversations.keys().next().value)
      conversations.set(member, [
        ...turns.slice(-(maxTurns - 1)),
        { user, assistant, at: clock(), ...(replyId ? { replyId } : {}) },
      ])
    },
    // Ask the same authenticated store for context alongside the session state.
    // Pass only keyed digests. Older servers simply ignore both optional fields.
    lookupKeys(backend, member, replyId) {
      if (!store || store !== backend || !hasId(member)) return ['', '']
      return [
        key('member', member),
        hasId(replyId) ? key('reply', replyId) : '',
      ]
    },
    async load(member, replyId) {
      const local = answerWindow.unpack({ turns: this.recent(member) }).turns
      if (!store || !hasId(member))
        return {
          turns: local,
          quoted: local.find((turn) => replyId && turn.replyId === replyId),
        }
      const result = await store(
        'context_get',
        key('member', member),
        hasId(replyId) ? key('reply', replyId) : '',
      ).catch(() => undefined)
      if (!result)
        return {
          turns: local,
          quoted: local.find((turn) => replyId && turn.replyId === replyId),
        }
      return answerWindow.unpack(result)
    },
    async persist(
      member,
      user,
      assistant,
      replyId,
      requestId,
      started = clock(),
      modelReply,
    ) {
      if (!hasId(member)) return
      if (cleared.get(member) >= started) return
      assistant = answerWindow.pack(assistant, clock(), modelReply)
      this.remember(member, user, assistant, replyId)
      if (store && hasId(requestId))
        await store(
          'context_set',
          key('member', member),
          key('request', requestId),
          hasId(replyId) ? key('reply', replyId) : '',
          JSON.stringify({ user, assistant, started }),
        ).catch(() => {})
    },
    async forget(member) {
      conversations.delete(member)
      prune()
      cleared.set(member, clock())
      if (store && hasId(member))
        await store('context_clear', key('member', member))
    },
  }
}

function isFollowup(text) {
  return /^(?:那|所以|然后|接着)?(?:具体)?(?:怎么(?:开|找|弄|用|设置|操作|改|修|办|办到)|在哪(?:儿|里)?(?:开|找|设置)?|哪个入口|哪一步|要多久|还是不行|还是没用|还是找不到|刚才那个|这个呢|具体点|再说一遍|有别的办法吗|换个|换一首|再来一个|哪个|啥意思|为什么呀)[啊呀呢吗？?。！!\s]*$/.test(
    text.trim(),
  )
}

function needsContext(text) {
  return (
    isFollowup(text) ||
    /刚才|刚刚|之前|上(?:一|个)?[轮条句次]|上面|前面|记得|还记得|继续|照旧|同样|(?:我|你)(?:说|提|问)的|(?:这|那)(?:个|件事|首|段|样|一步)(?:呢|吗|能|还|又|要|怎么|哪|是什么)|^(?:那|所以|然后|可是|但|还是|不过)[，、 ]?/u.test(
      text,
    )
  )
}

function replyHistory(text, saved) {
  if (saved?.quoted) {
    const other = saved.turns.filter(
      (turn) =>
        turn.user !== saved.quoted.user ||
        turn.assistant !== saved.quoted.assistant,
    )
    return [...other.slice(-(maxTurns - 1)), saved.quoted]
  }
  if (!needsContext(text) || !saved?.turns) return []
  const recallsEarlier = /记得|之前|前面|最早|一开始|前几|提到过/u.test(text)
  return saved.turns.slice(-(recallsEarlier ? maxTurns : 3))
}

function createRecentGroupContext({ clock = Date.now, safeText }) {
  const messages = new Map()
  const ttl = 3 * 60_000
  const asksAboutGroup =
    /刚才(?:群里|大家|你们|说的|聊的|发生)|群里(?:刚才|在聊|聊了|说了|发生)|你们(?:刚才|在聊)|(?:刚刚|刚才)(?:是)?(?:什么情况|发生了什么)|上面在聊/u
  function entries() {
    const cutoff = clock() - ttl
    return [...messages.values()].filter((entry) => entry.at > cutoff)
  }
  return {
    remember(id, text) {
      if (messages.has(id) || !safeText(text) || /^[/／]/u.test(text)) return
      if (messages.size >= 24) messages.delete(messages.keys().next().value)
      messages.set(id, {
        id,
        text: [...text].slice(0, 56).join(''),
        at: clock(),
      })
    },
    select(text, reference, currentId) {
      const recent = entries().filter((entry) => entry.id !== currentId)
      const quoted = recent.find((entry) => entry.id === reference)
      if (quoted) return [quoted.text]
      if (!asksAboutGroup.test(text)) return []
      return recent.slice(-3).map((entry) => entry.text)
    },
  }
}

module.exports = {
  createChatContext,
  isFollowup,
  maxTurns,
  needsContext,
  replyHistory,
  createRecentGroupContext,
}
