const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path')
const { timingSafeEqual, randomUUID } = require('node:crypto')
const { engine } = require('./engine')
const { normalize, adapters } = require('./adapters')
const { qq } = require('./adapters/qq')
function auth(req, secret) {
  const got = Buffer.from(req.headers.authorization || ''),
    want = Buffer.from('Bearer ' + secret)
  return (
    !!secret &&
    secret.length >= 24 &&
    got.length === want.length &&
    timingSafeEqual(got, want)
  )
}
function server({
  env = process.env,
  file = ':memory:',
  registry = adapters,
  config = require('./config.example.json'),
  transport = fetch,
} = {}) {
  const live = env.LIVE === '1'
  if (live && (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 24))
    throw Error('Set ADMIN_TOKEN (24+ characters)')
  if (!live)
    config = {
      ...config,
      orders: [
        {
          id: 'A100',
          buyer: 'demo',
          status: '示例订单 A100 已发货，预计明天送达。',
        },
      ],
    }
  const core = engine({ file, env, config, transport })
  const bot = live && qq(env, transport)
  const srv = http.createServer(async (req, res) => {
    const send = (data, status = 200) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
      })
      res.end(JSON.stringify(data))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const route = req.url
      if (!live && req.headers.host !== '127.0.0.1:' + srv.address().port)
        return send({}, 403)
      if (
        req.method === 'GET' &&
        ['/', '/ui.js', '/style.css'].includes(route)
      ) {
        const name = route === '/' ? 'index.html' : route.slice(1)
        res.setHeader(
          'Content-Type',
          {
            '/': 'text/html',
            '/ui.js': 'text/javascript',
            '/style.css': 'text/css',
          }[route] + '; charset=utf-8',
        )
        return res.end(fs.readFileSync(path.join(__dirname, 'web', name)))
      }
      if (req.method === 'GET' && route === '/health')
        return send({ ok: true, live })
      if (req.method !== 'POST') return send({}, 404)
      const api = route.match(/^\/v1\/([a-z][a-z0-9_]{0,31})\/(events|ticket)$/)
      if (route === '/qq/callback') {
        if (!bot) return send({}, 404)
      } else if (api) {
        if (
          !live ||
          !Object.hasOwn(registry, api[1]) ||
          !auth(req, env['TOKEN_' + api[1].toUpperCase().replaceAll('-', '_')])
        )
          return send({}, 401)
      } else if (
        !route.startsWith('/admin/') ||
        (live
          ? !auth(req, env.ADMIN_TOKEN)
          : req.headers.origin !== 'http://' + req.headers.host)
      )
        return send({}, 401)
      if (!req.headers['content-type']?.startsWith('application/json'))
        return send({}, 415)
      let size = 0
      const chunks = []
      for await (const c of req) {
        if ((size += c.length) > 32768) return send({}, 413)
        chunks.push(c)
      }
      const raw = Buffer.concat(chunks)
      if (route === '/qq/callback') {
        const x = bot.receive(raw, req.headers)
        if (x.challenge) return send(x.challenge)
        if (x.body) {
          const m = normalize('qq', x.body)
          core
            .processEvent(m)
            .then((r) => {
              if (r.reply && !r.duplicate && env.QQ_SEND === '1')
                return bot.send(m, r.reply)
            })
            .catch(() => console.warn('QQ delivery failed'))
        }
        return send({ op: 12, d: 0 })
      }
      const b = JSON.parse(raw)
      if (api)
        return send(
          api[2] === 'events'
            ? await core.processEvent(normalize(api[1], b, registry))
            : core.ticket(api[1], b.user, b.room, b.ticket),
        )
      let result
      switch (route) {
        case '/admin/state':
          break
        case '/admin/limits':
          core.limits(b)
          break
        case '/admin/answer':
          core.answer(b.id, b.text)
          break
        case '/admin/test': {
          if (live) return send({}, 403)
          const id = randomUUID(),
            user = 'demo',
            room = 'preview',
            text = b.text
          const examples = {
            shop: {
              eventId: id,
              buyerId: user,
              threadId: room,
              question: text,
            },
            support: {
              messageId: id,
              visitorId: user,
              sessionId: room,
              message: text,
            },
            qq: {
              t: b.quiet ? 'GROUP_MESSAGE_CREATE' : 'GROUP_AT_MESSAGE_CREATE',
              d: {
                id,
                group_openid: room,
                author: { member_openid: user },
                content: text,
              },
            },
          }
          const m = normalize(
            b.channel,
            examples[b.channel] || {
              id,
              user,
              room,
              text,
              mentioned: !b.quiet,
            },
          )
          result = await core.processEvent(m, !!b.fail)
          break
        }
        default:
          return send({}, 404)
      }
      send({ ...core.stats(), result })
    } catch {
      send({ error: '请求无效或记录不存在' }, 400)
    }
  })
  srv.on('close', () => core.close())
  return srv
}
module.exports = { server }
if (require.main === module) {
  process.umask(0o077)
  const live = process.env.LIVE === '1',
    port = Number(process.env.PORT || 38128)
  fs.mkdirSync('data', { recursive: true })
  const config =
    live && fs.existsSync('config.local.json')
      ? JSON.parse(fs.readFileSync('config.local.json'))
      : live
        ? {
            faq: {},
            orders: [],
            prompt: '简短回答，不编造业务操作或订单状态。',
          }
        : require('./config.example.json')
  const host = live && process.env.BIND_ALL === '1' ? '0.0.0.0' : '127.0.0.1'
  server({
    file: 'data/' + (live ? 'live' : 'demo') + '.sqlite',
    config,
  }).listen(port, host, () => console.log('http://' + host + ':' + port))
}
