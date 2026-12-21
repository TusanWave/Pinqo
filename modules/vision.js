const visionModel = 'glm-4.6v-flash'

function qqImageUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return
  const withScheme = /^[a-z0-9.-]+\//i.test(value) ? 'https://' + value : value
  const url = URL.parse(value.startsWith('//') ? 'https:' + value : withScheme)
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  )
    return
  if (
    ![
      'multimedia.nt.qq.com.cn',
      'multimedia.qq.com',
      'gchat.qpic.cn',
      'c2cpicdw.qpic.cn',
    ].includes(url.hostname)
  )
    return
  return url.href
}

const imageQuestion =
  /识图|看(?:一下|一眼|看)?(?:这|下)?[张个]?图|图(?:上|里|片里|片上|中的|里头)|这张(?:图|截图)|截图(?:是|上|里)|这(?:是啥|是什么|是怎么回事)[？?。！!\s]*$/u
const waitingQuestion =
  /识图|看(?:一下|一眼|看)?(?:这|下)?[张个]?图|看一下这张|看看这张|有张图/u

function imageAttachment(message) {
  const attachments = [
    ...(Array.isArray(message.attachments) ? message.attachments : []),
    ...(Array.isArray(message.msg_elements)
      ? message.msg_elements
      : []
    ).flatMap((element) =>
      Array.isArray(element?.attachments) ? element.attachments : [],
    ),
  ]
  for (const attachment of attachments) {
    if (
      !/^image\/(?:jpeg|jpg|png|webp|gif)$/i.test(
        String(attachment?.content_type ?? '')
          .split(';')[0]
          .trim(),
      )
    )
      continue
    if (Number(attachment.size) > 4 * 1024 * 1024) continue
    const url = qqImageUrl(attachment.url)
    if (url) return url
  }
}
function requestedImage(message, text, directed) {
  if (!directed || !imageQuestion.test(text)) return
  return imageAttachment(message)
}

function createImageContext(clock = Date.now) {
  const pending = new Map(),
    recent = new Map()
  function remember(store, id, value, ttl) {
    if (!id) return
    store.delete(id)
    if (store.size >= 128) store.delete(store.keys().next().value)
    store.set(id, { value, until: clock() + ttl })
  }
  const load = (store, id) =>
    store.get(id)?.until > clock() ? store.get(id).value : undefined
  const promptFor = (text) =>
    text.replace(/^[/／]识图\s*/u, '').trim() || '这张图里有什么？'
  return {
    inspect(message, text, member, directed, reference, shared = false) {
      const attached = imageAttachment(message)
      const waiting = !shared && load(pending, member)
      const quoted =
        directed && (imageQuestion.test(text) || /怎么看|评价|锐评/.test(text))
          ? load(recent, reference)
          : undefined
      if (attached) remember(recent, message.id, attached, 5 * 60_000)
      const shouldLook = waiting || directed
      const url = attached && shouldLook ? attached : quoted
      if (url) {
        pending.delete(member)
        return { url, prompt: promptFor(text || waiting || '') }
      }
      if (
        !attached &&
        member &&
        directed &&
        waitingQuestion.test(text) &&
        !reference
      ) {
        if (!shared) remember(pending, member, text, 120_000)
        return { waiting: true }
      }
    },
  }
}

module.exports = {
  imageAttachment,
  visionModel,
  qqImageUrl,
  requestedImage,
  createImageContext,
}
