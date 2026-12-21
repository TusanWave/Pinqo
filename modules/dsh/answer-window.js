// The existing context RPC stores only user and assistant strings (160 characters each).
// Strip this private envelope before any text enters the conversation or tool routing.
const prefix = /^\u001eQ([a-z0-9]{8,10})\u001f/u
function asks(value) {
  const s = String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/[\s~!…。.\p{Extended_Pictographic}\uFE0F\u200D]+$/gu, '')
  if (!/[\p{L}\p{N}]/u.test(s) || /https?:\/\/\S+$/.test(s)) return false
  if (/\?$/.test(s)) return true
  const tail = s
    .split(/[。!?\n,]/)
    .at(-1)
    .trim()
  if (
    /^(?:那|所以)?(?:你|你们|我们|咱们)(?:想|要|更喜欢|喜欢|选|吃|喝|玩|去|打算).{0,14}还是.{1,14}$/.test(
      tail,
    )
  )
    return true
  if (
    /^(?:我|他|她|本小姐|其实|不怎么样|没什么|没啥|没多少|没谁|不知|你说的|你问的|别问|不知道|不确定)/.test(
      tail,
    ) &&
    !/(?:吗|你呢)$/.test(tail)
  )
    return false
  return (
    /(?:吗|么呀|干嘛|干啥|做啥|了没|好不好|行不行|要不要|是不是|对不对|怎么样|咋样|你呢|你们呢|你觉得呢|你说呢|如何|几点|哪儿|哪里|哪[个位首种天款]|什么|为啥|为什么|啥|谁|多少|几岁|ですか|ますか)[啊呀呢嘛哦]*$/.test(
      tail,
    ) ||
    /^(?:那|所以|不过|对了|[, ])*(?:你|咱们|我们|要|想|可以|能|会|有|喜欢|觉得|选|吃|去|听|玩).{0,24}(?:不[要行能会想是]|没[有去]|还是|哪[个位首种天款]|什么|怎么|几[点个天]|谁|啥).{0,16}(?:呢|呀|啊|嘛)$/.test(
      tail,
    ) ||
    /^(?:你|那你|那|咱们|我们)?(?:要不要|想不想|喜不喜欢|能不能|有没有|选哪个|想吃什么|想听什么|打算怎么|准备怎么|要哪个|喜欢哪).{0,22}$/.test(
      tail,
    )
  )
}
function pack(text, at, reply) {
  if (!reply || !asks(reply)) return text
  const tag = '\u001eQ' + at.toString(36) + '\u001f'
  const chars = [...text],
    max = 160 - tag.length
  return tag + (chars.length > max ? '…' + chars.slice(1 - max).join('') : text)
}
function decode(turn) {
  if (!turn) return turn
  const m = prefix.exec(turn.assistant)
  if (!m) return turn
  const result = { ...turn, assistant: turn.assistant.slice(m[0].length) }
  Object.defineProperty(result, 'askedAt', { value: parseInt(m[1], 36) })
  return result
}
function unpack(data) {
  return {
    turns: Array.isArray(data?.turns) ? data.turns.map(decode) : [],
    quoted: decode(data?.quoted) || undefined,
  }
}
function pending(turns, now = Date.now()) {
  const at = turns?.at(-1)?.askedAt
  return at &&
    at <= now &&
    now - at < require('../settings').get().minutes * 60000
    ? at
    : undefined
}
function possible(text) {
  return (
    /[\p{L}\p{N}]/u.test(text) &&
    !/^(?:群友们?|兄弟们?|大伙儿?|各位|家人们|你们|大家)(?:[,，、:： ]|谁|有|来|去|看|听|说|觉得|在|吃|都|知道|能|帮|玩|晚上|早上|好)/.test(
      text,
    )
  )
}
module.exports = { asks, pack, unpack, pending, possible }
