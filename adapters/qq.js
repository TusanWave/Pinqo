const { createPrivateKey, sign, verify } = require('node:crypto')
function qq(env, transport = fetch) {
  const appId = env.QQ_APP_ID,
    secret = env.QQ_APP_SECRET
  if (!secret || !appId) return
  const key = createPrivateKey({
    key: Buffer.concat([
      Buffer.from('302e020100300506032b657004220420', 'hex'),
      Buffer.alloc(32).fill(Buffer.from(secret)),
    ]),
    format: 'der',
    type: 'pkcs8',
  })
  let token,
    expires = 0
  async function post(url, body, headers = {}) {
    const r = await transport(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify(body),
    })
    if (!r.ok) throw Error('QQ HTTP')
    const value = await r.json()
    if (value.code) throw Error('QQ response')
    return value
  }
  function receive(raw, h) {
    const b = JSON.parse(raw)
    if (h['x-bot-appid'] !== appId) throw Error('app')
    if (b.op === 13) {
      const { event_ts: t, plain_token: p } = b.d
      if (
        !/^\d{10}$/.test(t) ||
        typeof p !== 'string' ||
        !/^[-a-zA-Z0-9_]{1,256}$/.test(p)
      )
        throw Error('challenge')
      return {
        challenge: {
          plain_token: p,
          signature: sign(null, Buffer.from(t + p), key).toString('hex'),
        },
      }
    }
    const ts = h['x-signature-timestamp'],
      sig = h['x-signature-ed25519']
    if (
      !/^\d{10}$/.test(ts) ||
      Math.abs(Date.now() / 1000 - Number(ts)) > 300 ||
      !/^\w{128}$/.test(sig) ||
      !verify(
        null,
        Buffer.concat([Buffer.from(ts), raw]),
        key,
        Buffer.from(sig, 'hex'),
      )
    )
      throw Error('signature')
    const dm = b.t === 'C2C_MESSAGE_CREATE'
    if (
      b.op !== 0 ||
      !b.d?.content ||
      b.d.author?.bot ||
      (dm
        ? env.QQ_DM !== '1'
        : !env.QQ_GROUP_OPENID || b.d.group_openid !== env.QQ_GROUP_OPENID)
    )
      return {}
    return { body: { ...b, appId, botId: env.QQ_BOT_MEMBER } }
  }
  async function send(m, reply) {
    if (Date.now() >= expires) {
      const a = await post('https://bots.qq.com/app/getAppAccessToken', {
        appId,
        clientSecret: secret,
      })
      if (!a.access_token) throw Error('token')
      token = a.access_token
      expires = Date.now() + Math.max(0, a.expires_in - 60) * 1000
    }
    const target = m.room.startsWith('dm:')
      ? 'users/' + encodeURIComponent(m.user)
      : 'groups/' + encodeURIComponent(m.room)
    return post(
      'https://api.sgroup.qq.com/v2/' + target + '/messages',
      { msg_type: 0, content: reply, msg_id: m.id, msg_seq: 1 },
      { Authorization: 'QQBot ' + token },
    )
  }
  return { receive, send }
}
module.exports = { qq }
