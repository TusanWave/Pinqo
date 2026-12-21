const intl = require('./adapters/international')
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
  if (live) {
    const keys = Object.entries(env).filter(
      ([k, v]) =>
        v &&
        (/^(ADMIN_TOKEN|AGENT_TOKEN|METRICS_TOKEN)$/.test(k) ||
          Object.keys(registry).some(
            (name) => k === 'TOKEN_' + name.toUpperCase(),
          )),
    )
    if (new Set(keys.map(([, v]) => v)).size !== keys.length)
      throw Error('Use unique tokens for each role and channel')
    for (const name of ['SLACK', 'TELEGRAM'])
      if (env[name + '_SEND'] === '1' && !env[name + '_BOT_TOKEN'])
        throw Error(name + ' bot token missing')
  }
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
  const ws = require('./workspace').workspace({
    db: core.db,
    core,
    env,
    config,
    transport,
  })
  const jobs = new Set()
  function background(work) {
    jobs.add(work)
    work.finally(() => jobs.delete(work)).catch(() => {})
  }
  const maxPending = Number(env.MAX_PENDING || 128)
  if (!Number.isSafeInteger(maxPending) || maxPending < 1)
    throw Error('Invalid MAX_PENDING')
  let pending = 0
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
      "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const route = req.url
      if (!live && req.headers.host !== '127.0.0.1:' + srv.address().port)
        return send({}, 403)
      if (
        req.method === 'GET' &&
        ['/', '/ui.js', '/lang.js', '/style.css'].includes(route)
      ) {
        const name = route === '/' ? 'index.html' : route.slice(1)
        res.setHeader(
          'Content-Type',
          {
            '/': 'text/html',
            '/ui.js': 'text/javascript',
            '/lang.js': 'text/javascript',
            '/style.css': 'text/css',
          }[route] + '; charset=utf-8',
        )
        return res.end(fs.readFileSync(path.join(__dirname, 'web', name)))
      }
      if (
        req.method === 'GET' &&
        route === '/project/poster.svg' &&
        ws.posterUrl &&
        ws.project.read()
      ) {
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8')
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
        return res.end(ws.project.state().svg.en)
      }
      if (req.method === 'GET' && route === '/health')
        return send({ ok: true, live })
      if (req.method === 'GET' && route === '/metrics') {
        if (!live || !auth(req, env.METRICS_TOKEN)) return send({}, 401)
        res.setHeader(
          'Content-Type',
          'text/plain; version=0.0.4; charset=utf-8',
        )
        return res.end(core.metrics())
      }
      if (req.method !== 'POST') return send({}, 404)
      const api = route.match(/^\/v1\/([a-z][a-z0-9_]{0,31})\/(events|ticket)$/)
      const name = route.match(/^\/(telegram|slack)\/callback$/)?.[1]
      const account = route.match(
        /^\/accounts\/([a-z][a-z0-9_]{0,24})\/callback$/,
      )?.[1]
      const agent = live && auth(req, env.AGENT_TOKEN)
      if (account) {
        if (!live) return send({}, 404)
      } else if (name) {
        if (
          !live ||
          !(name === 'slack' ? env.SLACK_SIGNING_SECRET : env.TELEGRAM_SECRET)
        )
          return send({}, 404)
      } else if (route === '/qq/callback') {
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
          ? !auth(req, env.ADMIN_TOKEN) && !agent
          : req.headers.origin !== 'http://' + req.headers.host)
      )
        return send({}, 401)
      if (
        agent &&
        route.startsWith('/admin/') &&
        !['/admin/state', '/admin/answer'].includes(route)
      )
        return send({}, 403)
      if (!req.headers['content-type']?.startsWith('application/json'))
        return send({}, 415)
      let size = 0
      const chunks = []
      for await (const c of req) {
        if ((size += c.length) > 32768) return send({}, 413)
        chunks.push(c)
      }
      const raw = Buffer.concat(chunks)
      if (
        (account || name || api || route === '/qq/callback') &&
        pending + jobs.size >= maxPending
      ) {
        res.setHeader('Retry-After', '2')
        return send({ error: 'busy' }, 503)
      }
      if (account) {
        try {
          const ack = ws.inbound(account, raw, req.headers, background)
          return ack ? send(ack) : send({}, 404)
        } catch {
          return send({}, 401)
        }
      }
      if (name) {
        if (!intl.authorized(name, raw, req.headers, env)) return send({}, 401)
        const payload = JSON.parse(raw)
        if (name === 'slack' && payload.type === 'url_verification')
          return send({ challenge: payload.challenge })
        const event = intl.decode(name, payload, env)
        if (event) {
          const msg = normalize(name, event, { [name]: adapters.webhook })
          background(
            ws
              .process(msg)
              .then(async (r) => {
                if (
                  !r.duplicate &&
                  r.reply &&
                  env[name.toUpperCase() + '_SEND'] === '1'
                ) {
                  await intl.deliver(name, event, r.reply, env, transport)
                  core.delivery(true)
                }
              })
              .catch(() => core.delivery(false)),
          )
        }
        return send({ ok: true })
      }
      if (route === '/qq/callback') {
        const x = bot.receive(raw, req.headers)
        if (x.challenge) return send(x.challenge)
        if (x.body) {
          const m = normalize('qq', x.body)
          background(
            ws
              .process(m)
              .then((r) => {
                if (r.reply && !r.duplicate && env.QQ_SEND === '1')
                  return bot.send(m, r.reply).then(() => core.delivery(true))
              })
              .catch(() => core.delivery(false)),
          )
        }
        return send({ op: 12, d: 0 })
      }
      const b = JSON.parse(raw)
      if (api) {
        pending++
        try {
          return send(
            api[2] === 'events'
              ? await ws.process(normalize(api[1], b, registry))
              : core.ticket(api[1], b.user, b.room, b.ticket),
          )
        } finally {
          pending--
        }
      }
      let result
      switch (route) {
        case '/admin/state':
          break
        case '/admin/project':
          await ws.project.refresh()
          break
        case '/admin/account':
          ws.set(b)
          break
        case '/admin/publish':
          await ws.publish(b)
          break
        case '/admin/limits':
          core.limits(b)
          break
        case '/admin/answer':
          core.answer(b.id, b.text, agent ? 'agent' : 'admin')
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
          m.locale = b.locale === 'zh' ? 'zh' : 'en'
          result = await ws.process(m, !!b.fail)
          break
        }
        default:
          return send({}, 404)
      }
      const status = core.stats()
      if (agent)
        return send({
          role: 'agent',
          mode: status.mode,
          tickets: status.tickets,
        })
      send({ ...status, ...ws.state(), role: 'admin', result })
    } catch {
      send({ error: 'invalid_request' }, 400)
    }
  })
  srv.on('close', async () => {
    await Promise.allSettled([...jobs])
    await ws.close()
    core.close()
  })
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
            prompt:
              'Use the language of the customer. Never invent order details or completed actions.',
          }
        : require('./config.example.json')
  const host = live && process.env.BIND_ALL === '1' ? '0.0.0.0' : '127.0.0.1'
  const instance = server({
    file: 'data/' + (live ? 'live' : 'demo') + '.sqlite',
    config,
  }).listen(port, host, () => console.log('http://' + host + ':' + port))
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => instance.close())
}
