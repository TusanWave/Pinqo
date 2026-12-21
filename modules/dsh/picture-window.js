// Separate, authenticated context namespace. Only short-lived QQ pointers, never image bytes.
const {
  createHmac,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} = require('node:crypto')
const { deflateRawSync, inflateRawSync } = require('node:zlib')
const { qqImageUrl } = require('../vision')
const ttl = 120000
const cancel =
  /^(?:[/／]?(?:取消识图|解除锁定|取消锁定|停止识图|取消看图|取消关联)|(?:不用|别|不要)再?看(?:这张)?图?了|不用识别了|不用了|解决了|已经好了|换个话题)[。!！~]*$/
const relock =
  /^(?:[/／]?(?:重新识图|重新锁定|重新关联|再看一次|再看一遍)|(?:再|重新)?看看?(?:上(?:一)?张|最新一张|刚才那张|这张)(?:图)?)(?:[，,：: ]|$|[。！!？?])/
function intent(q) {
  if (cancel.test(q)) return 'stop'
  if (relock.test(q)) return 'again'
  if (
    /(?:别|不要|不用|不需要|不许|不准)(?:再)?(?:识别|看|分析|读)(?:这张|那张|我的|刚才的)?(?:图|截图|照片)|不看了|别识图|不要识图/.test(
      q,
    )
  )
    return 'stop'
  if (
    /(?:识图功能|怎么识图|能识图吗|别看图|不看图|不需要看图|不用看图|不要识图|不识图|没让你看|假如|比如说|表情包|生成图片|发张图)/.test(
      q,
    )
  )
    return 'other'
  if (
    /^(?:[/／]?识图|看图|帮我看图)|(?:看|识别|分析|解释|读|评价|看看)(?:一下|看|下)?(?:我发的|刚才的|这|那)?(?:张|个)?(?:截图|图片|图)|(?:这张|那张|刚才的|上面的)(?:图|截图)|图(?:上|中|里|片里|片上)|截图里/.test(
      q,
    )
  )
    return 'visual'
  if (
    /天气|搜歌|点歌|推荐.*歌|新闻|仓库|进展|排行榜|地震|放假|哪天|几点/.test(q)
  )
    return 'other'
  if (
    /报错|闪退|黑屏|白屏|打不开|加载失败|没反应|卡住|崩溃|显示异常|(?:无法|不能|没法)(?:播放|登录|下载|使用|安装|加载|同步|识别|连接)|怎么办|咋办|怎么解决|怎么修|咋整|什么原因/.test(
      q,
    )
  )
    return 'help'
  if (
    /哪里错了|哪里有问题|什么错误|什么情况|这是什么|这个提示|怎么处理|哪里设置/.test(
      q,
    )
  )
    return 'point'
  if (
    /^(?:芙兰[，, ]*)?(?:帮我|你)?(?:看看$|看一下$|这|那|刚才那个|为啥这样|怎么回事|什么情况|啥情况|哪里错|哪里有问题|什么意思|咋回事|正常吗|怎么弄|哪个|怎么操作|怎么设置|可以吗|能用吗|为什么[？?。]*$|为啥[？?。]*$)/.test(
      q,
    )
  )
    return 'point'
  return 'other'
}
function windowFor({ store, secret, group, user, clock = Date.now }) {
  const mac = (...args) =>
    createHmac('sha256', secret)
      .update(JSON.stringify(['qq-picture-v1', group, user, ...args]))
      .digest()
  const key = mac('cipher'),
    bucket = mac('events').toString('hex')
  const id = (x) => mac('id', x).subarray(0, 12).toString('base64url')
  function seal(record) {
    const iv = randomBytes(12),
      c = createCipheriv('aes-256-gcm', key, iv)
    const b = Buffer.concat([
      c.update(deflateRawSync(Buffer.from(JSON.stringify(record)))),
      c.final(),
    ])
    return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64url')
  }
  function open(str) {
    const b = Buffer.from(str, 'base64url'),
      d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    return JSON.parse(
      inflateRawSync(Buffer.concat([d.update(b.subarray(28)), d.final()]), {
        maxOutputLength: 8192,
      }),
    )
  }
  // RPC accepts two strings up to 160 characters each. Long signed links use separate shards.
  const put = (who, request, value, started) =>
    store(
      'context_set',
      who,
      request,
      '',
      JSON.stringify({
        started,
        user: value.slice(0, 160),
        assistant: value.slice(160) || '.',
      }),
      4500,
    )
  let snapshot
  const join = (t) => t.user + (t.assistant === '.' ? '' : t.assistant)
  const part = (token, i) => mac('part', token, i).toString('hex')
  async function write(kind, message, value = '') {
    const started = clock(),
      posted = Date.parse(message.timestamp)
    const at = Number.isFinite(posted) ? Math.min(started, posted) : started
    if (started - at >= ttl) return
    const ref = id(message.id),
      request = mac('event', kind, ref).toString('hex')
    let payload = seal({ kind, ref, at, value })
    if (payload.length > 320) {
      const pieces = payload.match(/.{1,320}/g)
      const token = randomBytes(12).toString('base64url')
      if (pieces.length > 20) throw Error('Oversize link')
      await Promise.all(
        pieces.map((s, i) => put(part(token, i), part(token, i), s, started)),
      )
      payload = seal({ kind, ref, at, token, n: pieces.length })
    }
    await put(bucket, request, payload, started)
    snapshot = undefined
  }
  async function read() {
    const turns = [
      ...((await (snapshot ??= store('context_get', bucket))).turns || []),
    ]
    const list = []
    for (const t of turns.reverse()) {
      try {
        const row = open(join(t))
        if (clock() - row.at >= 0 && clock() - row.at < ttl) list.push(row)
      } catch {}
    }
    return list.sort((a, b) => b.at - a.at)
  }
  async function unpack(row) {
    if (!row.token) return row.value
    const parts = await Promise.all(
      Array.from({ length: row.n }, (_, i) =>
        store('context_get', part(row.token, i)),
      ),
    )
    const data = open(parts.map((p) => join(p.turns[0])).join(''))
    if (data.ref === row.ref && data.at === row.at && data.kind === row.kind)
      return data.value
  }
  async function select({ reference, explicit = false, older = false } = {}) {
    const list = await read()
    const pics = list.filter((r) => r.kind === 'pic')
    const pic = reference
      ? pics.find((r) => r.ref === id(reference))
      : pics[older ? 1 : 0]
    if (!pic || (!reference && !older && !explicit && list[0] !== pic)) return
    const url = qqImageUrl(await unpack(pic))
    if (url && clock() - pic.at < ttl) return { url, ref: pic.ref }
  }
  async function pending() {
    const row = (await read())[0]
    if (row?.kind !== 'wait') return
    const prompt = await unpack(row)
    if (prompt && clock() - row.at < ttl) return { prompt, ref: row.ref }
  }
  async function claim(ref) {
    const slot = await store(
      'qq_once',
      bucket,
      mac('claim', ref).toString('hex'),
    )
    return slot && !slot.duplicate
  }
  async function current(message) {
    snapshot = undefined
    const row = (await read()).find((r) => r.kind !== 'pic')
    return row?.kind === 'used' && row.ref === id(message.id)
  }
  async function clear() {
    await store('context_clear', bucket)
    snapshot = undefined
  }
  return { write, select, pending, claim, clear, current }
}
module.exports = { windowFor, intent }

// Return true only when this turn has been handled. Unrelated tools keep their own routes.
async function handle({
  win,
  kind,
  question,
  explicit,
  attached,
  message,
  reference,
  text,
  cloud,
  notice,
  allowed,
}) {
  const write = (event, value) => win.write(event, message, value)
  const run = async (url, prompt) => {
    const saved = await write('used').then(
      () => true,
      () => false,
    )
    await cloud
      .run(prompt, {
        image: url,
        reference,
        pictureCurrent: saved ? () => win.current(message) : null,
      })
      .catch(() => notice('图片暂时没读出来，重新发一下吧。'))
    return true
  }
  const prompt = text
    .replace(/^[/／]识图\s*/u, '')
    .replace(/^\[图片\]$/, '')
    .trim()
  if (kind === 'stop') {
    if (
      !explicit &&
      !(await win.pending()) &&
      !(await win.select()) &&
      !attached
    )
      return false
    await write('stop')
    await notice('已解除图片关联。需要再看就发「重新识图」。')
    return true
  }
  if (attached) {
    const wait = await win.pending().catch(() => null)
    await write('pic', attached).catch(() => {})
    if (!explicit && !question && !wait) return false
    if (!(await allowed())) return true
    if (wait && !explicit && !question && !(await win.claim(wait.ref)))
      return true
    return run(attached, prompt || wait?.prompt || '图里有什么？')
  }
  if (
    kind === 'other' &&
    (!reference || /天气|点歌|搜歌|仓库|识图功能|不看图/.test(text))
  ) {
    if (!reference && (question || explicit)) {
      const active = (await win.pending()) || (await win.select())
      if (active) await write('stop')
    }
    return false
  }
  if (!question && !explicit && !(reference && text)) return false
  const retry = kind === 'again'
  const direct = retry || kind === 'visual'
  const pic = await win.select({
    reference,
    explicit: retry,
    older: /上(?:一)?张/.test(text),
  })
  if (reference && !pic) {
    if (explicit && direct) {
      await notice('只看你本人两分钟内发的图，这张请重新发一下。')
      return true
    }
    return false
  }
  if (!(await allowed())) return true
  if (pic) {
    if (!retry && !reference && !(await win.claim(pic.ref))) return false
    return run(pic.url, prompt || '请描述这张图片。')
  }
  if (retry && /上(?:一)?张/.test(text)) {
    await notice('两分钟内没找到你发的上一张图，请重新发一下。')
    return true
  }
  if (direct || kind === 'help') {
    await write('wait', prompt || '这张图里有什么？')
    if (direct) {
      await notice('两分钟内直接发图就行，不用再叫我。说「取消识图」就停。')
      return true
    }
  }
  return false
}
module.exports.handle = handle
