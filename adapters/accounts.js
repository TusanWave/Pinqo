const {
  createHmac,
  randomUUID,
  randomBytes,
  timingSafeEqual,
} = require('node:crypto')
const { qq } = require('./qq')
const { normalize, adapters } = require('./index')
const intl = require('./international')

function match(a, b) {
  if (!a || !b) return false
  const x = Buffer.from(a),
    y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
function trusted(url) {
  const u = new URL(url)
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !(
      u.protocol === 'https:' ||
      (u.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    )
  )
    throw Error('Invalid account endpoint')
  return u.href.replace(/\/$/, '')
}
function profile(a, env, transport = fetch) {
  const { platform: p, id } = a
  const str = (k) => env['ACCOUNT_' + id.toUpperCase() + '_' + k] || ''
  const token = str('TOKEN'),
    target = str('TARGET'),
    secret = str('SECRET')
  const allow = str('SEND') === '1'
  const need = (...keys) => {
    if (keys.some((k) => !str(k)))
      throw Error('Missing account configuration: ' + id)
  }
  const msg = (b) => normalize(id, b, { [id]: adapters.webhook })
  const signed = (raw) => createHmac('sha1', secret).update(raw).digest('hex')
  async function post(
    url,
    body,
    headers = {},
    signal = AbortSignal.timeout(9000),
  ) {
    const r = await transport(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    })
    if (!r.ok) throw Error('delivery')
    const d = await r.json()
    if (d.errcode || d.ret || d.retcode || d.ok === false || d.errors?.length)
      throw Error('rejected')
    return d
  }
  let receive, send, publish, poll
  switch (p) {
    case 'telegram':
    case 'slack': {
      need('SECRET')
      if (p === 'slack') need('TEAM')
      if (p === 'telegram' && secret.length < 24)
        throw Error('Telegram secret too short')
      if (allow) need('TOKEN')
      const e = {
        TELEGRAM_SECRET: secret,
        TELEGRAM_USERS: str('USERS'),
        TELEGRAM_BOT_TOKEN: token,
        SLACK_SIGNING_SECRET: secret,
        SLACK_TEAM_ID: str('TEAM'),
        SLACK_BOT_TOKEN: token,
      }
      receive = (raw, h) => {
        if (!intl.authorized(p, raw, h, e)) throw Error('auth')
        const body = JSON.parse(raw)
        if (p === 'slack' && body.type === 'url_verification')
          return { ack: { challenge: body.challenge } }
        const event = intl.decode(p, body, e)
        if (event)
          return {
            message: msg(event),
            reply: (text) => intl.deliver(p, event, text, e, transport),
          }
      }
      if (target)
        publish = (text) =>
          intl.deliver(
            p,
            { room: target, destination: target },
            text,
            e,
            transport,
          )
      break
    }
    case 'qq': {
      need('APP_ID', 'SECRET')
      const client = qq(
        {
          QQ_APP_ID: str('APP_ID'),
          QQ_APP_SECRET: secret,
          QQ_GROUP_OPENID: target,
          QQ_DM: str('DM'),
          QQ_BOT_MEMBER: str('MEMBER'),
        },
        transport,
      )
      receive = (raw, h) => {
        const x = client.receive(raw, h)
        if (x.challenge) return { ack: x.challenge }
        const message = x.body && normalize('qq', x.body)
        return {
          ack: { op: 12, d: 0 },
          message,
          reply: (text) => client.send(message, text),
        }
      }
      break
    }
    case 'onebot': {
      need('URL', 'TOKEN', 'SECRET', 'SELF', 'TARGET')
      const url = trusted(str('URL'))
      const group = str('KIND') === 'group'
      if (!/^\d{1,15}$/.test(target)) throw Error('Invalid target')
      publish = async (text) => {
        const body = {
          message: [{ type: 'text', data: { text } }],
          [group ? 'group_id' : 'user_id']: Number(target),
        }
        const data = await post(
          url + (group ? '/send_group_msg' : '/send_private_msg'),
          body,
          { Authorization: 'Bearer ' + token },
        )
        if (data.status !== 'ok' || data.retcode !== 0)
          throw Error('OneBot response')
      }
      receive = (raw, h) => {
        if (!match(h['x-signature'], 'sha1=' + signed(raw))) throw Error('auth')
        const b = JSON.parse(raw)
        if (
          b.post_type !== 'message' ||
          String(b.self_id) !== str('SELF') ||
          b.user_id === b.self_id ||
          b.message_type !== (group ? 'group' : 'private') ||
          String(group ? b.group_id : b.user_id) !== target ||
          !Number.isInteger(b.time) ||
          Math.abs(Date.now() / 1000 - b.time) > 300 ||
          b.message_id == null ||
          !b.user_id
        )
          return
        const parts = Array.isArray(b.message) ? b.message : [],
          at = parts.some(
            (i) => i.type === 'at' && String(i.data.qq) === str('SELF'),
          )
        const text = parts.length
          ? parts
              .filter((i) => i.type === 'text')
              .map((i) => i.data.text)
              .join('')
          : String(b.raw_message || b.message || '')
        if (
          !text.trim() ||
          (group &&
            !at &&
            !text.includes('[CQ:at,qq=' + str('SELF') + ']') &&
            !text.startsWith('/'))
        )
          return
        return {
          message: msg({
            id: String(b.message_id),
            user: String(b.user_id),
            room: target,
            text: text.replace(/\[CQ:[^\]]+\]/g, '').trim() || '/help',
          }),
          reply: publish,
        }
      }
      break
    }
    case 'weixin': {
      need('TOKEN', 'TARGET')
      const api = async (path, body, signal) =>
        post(
          'https://ilinkai.weixin.qq.com/ilink/bot/' + path,
          {
            ...body,
            base_info: {
              channel_version: '3.0.1/pinqo-0.4.0',
              bot_agent: 'Pinqo/0.4.0',
            },
          },
          {
            Authorization: 'Bearer ' + token,
            AuthorizationType: 'ilink_bot_token',
            'iLink-App-Id': 'bot',
            'iLink-App-ClientVersion': String(0x030001),
            'X-WECHAT-UIN': Buffer.from(
              String(randomBytes(4).readUInt32BE()),
            ).toString('base64'),
          },
          signal,
        )
      const reply = (text, context) =>
        api('sendmessage', {
          msg: {
            from_user_id: '',
            to_user_id: target,
            client_id: randomUUID(),
            message_type: 2,
            message_state: 2,
            context_token: context,
            item_list: [{ type: 1, text_item: { text } }],
          },
        })
      poll = async (cursor, signal) => {
        const data = await api(
          'getupdates',
          { get_updates_buf: cursor },
          signal,
        )
        if (data.ret !== 0) throw Error('Weixin session')
        const events = []
        for (const m of data.msgs || []) {
          const text = m.item_list?.find((i) => i.type === 1)?.text_item?.text
          if (
            m.from_user_id !== target ||
            m.group_id ||
            m.message_type !== 1 ||
            !m.context_token ||
            !text?.trim() ||
            text.length > 1500 ||
            !(m.client_id || m.message_id)
          )
            continue
          events.push({
            message: msg({
              id: String(m.client_id || m.message_id),
              user: target,
              room: m.session_id || target,
              text,
            }),
            reply: (t) => reply(t, m.context_token),
          })
        }
        return { events, cursor: data.get_updates_buf || cursor }
      }
      break
    }
    case 'wechat_mp': {
      need('TOKEN', 'TARGET', 'SECRET')
      if (secret.length < 24) throw Error('Bridge secret too short')
      publish = async (text) => {
        const d = await post(
          'https://api.weixin.qq.com/cgi-bin/message/custom/send?access_token=' +
            encodeURIComponent(token),
          { touser: target, msgtype: 'text', text: { content: text } },
        )
        if (d.errcode !== 0) throw Error('WeChat API')
      }
      // A trusted Official Account gateway verifies upstream messages first.
      receive = (raw, h) => {
        if (!match(h.authorization, 'Bearer ' + secret)) throw Error('auth')
        const b = JSON.parse(raw)
        if (b.user !== target) return
        return { message: msg({ ...b, room: target }), reply: publish }
      }
      break
    }
    case 'wecom':
      need('TOKEN')
      publish = async (text) => {
        const r = await post(
          'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=' +
            encodeURIComponent(token),
          { msgtype: 'text', text: { content: text } },
        )
        if (r.errcode !== 0) throw Error('WeCom response')
      }
      break
    case 'x': {
      need('TOKEN')
      const headers = { Authorization: 'Bearer ' + token }
      const tweet = async (text, replyTo) => {
        if (Array.from(text).length > 260) throw Error('Post length')
        const r = await post(
          'https://api.x.com/2/tweets',
          {
            text,
            ...(replyTo ? { reply: { in_reply_to_tweet_id: replyTo } } : {}),
          },
          headers,
        )
        if (!r.data?.id) throw Error('X response')
      }
      publish = (text) => tweet(text)
      if (str('MENTIONS') === '1') {
        need('SELF', 'USERS', 'HANDLE')
        if (
          !/^\d{1,24}$/.test(str('SELF')) ||
          !/^\w{1,15}$/.test(str('HANDLE'))
        )
          throw Error('Invalid X identity')
        const approved = new Set(str('USERS').split(','))
        poll = async (cursor, signal) => {
          const url = new URL(
            'https://api.x.com/2/users/' + str('SELF') + '/mentions',
          )
          url.searchParams.set(
            'tweet.fields',
            'author_id,conversation_id,created_at',
          )
          url.searchParams.set('max_results', '100')
          if (cursor.startsWith('start:'))
            url.searchParams.set('start_time', cursor.slice(6))
          else if (cursor) url.searchParams.set('since_id', cursor)
          const response = await transport(url, {
            headers,
            signal,
            redirect: 'error',
          })
          if (!response.ok) throw Error('X mentions')
          const data = await response.json()
          if (data.errors?.length || !data.meta)
            throw Error('Incomplete X response')
          const events = []
          const starts = new RegExp('^@' + str('HANDLE') + '\\s+', 'i')
          for (const t of (data.data || []).slice().reverse()) {
            if (
              !cursor ||
              t.author_id === str('SELF') ||
              !approved.has(t.author_id) ||
              !starts.test(t.text)
            )
              continue
            const text = t.text.replace(starts, '').trim()
            if (!text || text.length > 1500) continue
            events.push({
              message: msg({
                id: t.id,
                user: t.author_id,
                room: t.conversation_id || t.id,
                text,
              }),
              reply: (body) => tweet(body, t.id),
            })
          }
          return {
            events,
            cursor:
              data.meta.newest_id ||
              cursor ||
              'start:' + new Date().toISOString(),
          }
        }
      }
      break
    }
    case 'discord':
      need('TOKEN', 'TARGET')
      if (!/^\d{1,22}$/.test(target)) throw Error('Discord channel ID')
      publish = async (text) => {
        const r = await post(
          'https://discord.com/api/v10/channels/' + target + '/messages',
          { content: text, allowed_mentions: { parse: [] } },
          { Authorization: 'Bot ' + token },
        )
        if (!r.id) throw Error('Discord response')
      }
      if (str('PUBLIC_KEY')) {
        need('APP_ID')
        const { createPublicKey, verify } = require('node:crypto')
        if (!/^[a-f0-9]{64}$/i.test(str('PUBLIC_KEY')))
          throw Error('Discord key')
        const key = createPublicKey({
          key: Buffer.from(
            '302a300506032b6570032100' + str('PUBLIC_KEY'),
            'hex',
          ),
          format: 'der',
          type: 'spki',
        })
        receive = (raw, h) => {
          const ts = h['x-signature-timestamp'],
            sig = h['x-signature-ed25519']
          if (
            !/^\d{10}$/.test(ts) ||
            Math.abs(Date.now() / 1000 - Number(ts)) > 300 ||
            !/^[a-f0-9]{128}$/i.test(sig) ||
            !verify(
              null,
              Buffer.concat([Buffer.from(ts), raw]),
              key,
              Buffer.from(sig, 'hex'),
            )
          )
            throw Error('auth')
          const b = JSON.parse(raw)
          if (b.type === 1) return { ack: { type: 1 } }
          if (
            b.type !== 2 ||
            b.application_id !== str('APP_ID') ||
            b.channel_id !== target ||
            b.data?.name !== 'pinqo' ||
            !allow
          )
            return {
              ack: {
                type: 4,
                data: { flags: 64, content: 'Unavailable in this channel.' },
              },
            }
          const text =
            b.data.options?.find((o) => o.name === 'text')?.value || '/help'
          const message = msg({
            user: b.member?.user?.id || b.user?.id,
            id: b.id,
            room: target,
            text,
          })
          return {
            ack: { type: 5, data: { flags: 64 } },
            message,
            reply: async (content) => {
              const url =
                'https://discord.com/api/v10/webhooks/' +
                encodeURIComponent(b.application_id) +
                '/' +
                encodeURIComponent(b.token) +
                '/messages/@original'
              const r = await transport(url, {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                redirect: 'error',
                signal: AbortSignal.timeout(8000),
                body: JSON.stringify({
                  content,
                  allowed_mentions: { parse: [] },
                }),
              })
              if (!r.ok) throw Error('Discord interaction')
            },
          }
        }
      }
      break
    default:
      throw Error('Unknown platform')
  }
  let attach
  if (['discord', 'telegram'].includes(p) && target) {
    attach = async (text, svg) => {
      const form = new FormData()
      const discord = p === 'discord'
      if (discord)
        form.append(
          'payload_json',
          JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
        )
      else {
        form.append('chat_id', target)
        form.append('caption', text)
      }
      form.append(
        discord ? 'files[0]' : 'document',
        new Blob([svg], { type: 'image/svg+xml' }),
        'project.svg',
      )
      const url = discord
        ? 'https://discord.com/api/v10/channels/' + target + '/messages'
        : 'https://api.telegram.org/bot' + token + '/sendDocument'
      const r = await transport(url, {
        method: 'POST',
        headers: discord ? { Authorization: 'Bot ' + token } : {},
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      })
      if (!r.ok) throw Error('upload')
      const data = await r.json()
      if (discord ? !data.id : !data.ok) throw Error('upload')
    }
  }
  return {
    id,
    platform: p,
    allow,
    receive,
    publish,
    poll,
    attach,
    autoAttach: str('ATTACH_POSTER') === '1',
    interval: p === 'x' ? 900000 : 1000,
  }
}
module.exports = { profile }
