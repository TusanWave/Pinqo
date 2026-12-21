const { present, english, routes } = require('./messages')
const { DatabaseSync } = require('node:sqlite')
const { createHash, randomUUID } = require('node:crypto')
const { lookup, modelChain } = require('./adapters/services')
const { createPool } = require('./modules/text-pool')
const key = (...parts) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')
function engine({
  file = ':memory:',
  config = require('./config.example.json'),
  env = {},
  transport = fetch,
  clock = Date.now,
} = {}) {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,at INTEGER,channel TEXT,session TEXT,result TEXT);
 CREATE TABLE IF NOT EXISTS usage(day TEXT,kind TEXT,n INTEGER,PRIMARY KEY(day,kind));
 CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,channel TEXT,session TEXT,at INTEGER,body TEXT,answer TEXT);
 CREATE UNIQUE INDEX IF NOT EXISTS active ON tickets(session) WHERE answer IS NULL;
 CREATE TABLE IF NOT EXISTS audit(at INTEGER,role TEXT,action TEXT,detail TEXT);
 CREATE TABLE IF NOT EXISTS prefs(id INTEGER PRIMARY KEY,value TEXT);
 CREATE INDEX IF NOT EXISTS recent ON events(at);`)
  const run = (q, ...p) => db.prepare(q).run(...p),
    one = (q, ...p) => db.prepare(q).get(...p),
    all = (q, ...p) => db.prepare(q).all(...p)
  const day = () => new Date(clock()).toISOString().slice(0, 10)
  const prefs = () =>
    JSON.parse(one('SELECT value FROM prefs WHERE id=1')?.value || 'null') || {
      tasks: 30,
      calls: 35,
      ambient: 0,
    }
  const mode = env.LIVE === '1' ? 'live' : 'demo'
  const chain =
    mode === 'live' && env.AI_URL ? modelChain(env, transport, clock) : null
  if (chain && !env.AI_MODEL) throw Error('AI_MODEL required')
  const pool = createPool(clock),
    memory = new Map(),
    locks = new Map()
  function audit(role, action, detail) {
    run('INSERT INTO audit VALUES(?,?,?,?)', clock(), role, action, detail)
  }
  function limits({ tasks, calls, ambient }) {
    if (
      ![tasks, calls, ambient].every(
        (n) => Number.isInteger(n) && n >= 0 && n <= 10000,
      ) ||
      ambient > 100
    )
      throw Error('limits')
    audit('admin', 'limits', JSON.stringify({ tasks, calls, ambient }))
    run(
      'INSERT OR REPLACE INTO prefs VALUES(1,?)',
      JSON.stringify({ tasks, calls, ambient }),
    )
  }
  function count(kind, cap = Number.MAX_SAFE_INTEGER) {
    if (cap === 0) return false
    return !!run(
      'INSERT INTO usage VALUES(?,?,1) ON CONFLICT(day,kind) DO UPDATE SET n=n+1 WHERE n<?',
      day(),
      kind,
      cap,
    ).changes
  }
  function clean() {
    run('DELETE FROM audit WHERE at<?', clock() - 31 * 86400000)
    run('DELETE FROM events WHERE at<?', clock() - 86400000)
    run('DELETE FROM tickets WHERE at<?', clock() - 7 * 86400000)
    run(
      'DELETE FROM usage WHERE day<?',
      new Date(clock() - 31 * 86400000).toISOString().slice(0, 10),
    )
    for (const [k, v] of memory) if (clock() - v.at > 1800000) memory.delete(k)
  }
  function stats() {
    clean()
    return {
      mode,
      day: day(),
      limits: prefs(),
      audit: all('SELECT * FROM audit ORDER BY rowid DESC LIMIT 25'),
      counts: Object.fromEntries(
        all('SELECT kind,n FROM usage WHERE day=?', day()).map((x) => [
          x.kind,
          x.n,
        ]),
      ),
      tickets: all(
        'SELECT id,channel,at,body FROM tickets WHERE answer IS NULL ORDER BY at DESC LIMIT 100',
      ),
      routes: all(
        "SELECT channel,at,json_extract(result,'$.route') AS route FROM events WHERE result IS NOT NULL ORDER BY at DESC LIMIT 12",
      ),
    }
  }
  function answer(id, text, role = 'admin') {
    clean()
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 1500 ||
      !run(
        'UPDATE tickets SET answer=? WHERE id=? AND answer IS NULL',
        text.trim(),
        id,
      ).changes
    )
      throw Error('ticket')
    audit(role, 'answer', id)
  }
  function ticket(channel, user, room, id) {
    clean()
    const row = one(
      'SELECT answer FROM tickets WHERE session=? AND id=?',
      key(channel, user, room),
      id,
    )
    if (!row) throw Error('ticket')
    return { pending: row.answer === null, reply: row.answer }
  }
  async function decide(m, s, fail) {
    const { text, channel } = m,
      trace = []
    const out = (route, reply, more = {}) => ({ route, reply, trace, ...more })
    const current = one(
      'SELECT id FROM tickets WHERE session=? AND answer IS NULL',
      s,
    )
    if (
      m.other ||
      (!m.direct &&
        !text.startsWith('/') &&
        Math.random() * 100 >= prefs().ambient)
    )
      return out('静默', '')
    if (/^(?:\/进度|\/?status)$/i.test(text)) {
      const row = one(
        'SELECT answer FROM tickets WHERE session=? ORDER BY at DESC LIMIT 1',
        s,
      )
      return out(
        '工单查询',
        row ? row.answer || '客服还未答复。' : '当前没有工单。',
      )
    }
    if (current)
      return out('人工排队', '已在排队，请等待人工答复。', {
        ticket: current.id,
      })
    if (/^(转人工|人工客服|\/?human)(?:[ ：:]|$)/i.test(text)) {
      const id = randomUUID()
      run(
        'INSERT INTO tickets VALUES(?,?,?,?,?,NULL)',
        id,
        channel,
        s,
        clock(),
        text.replace(/^(转人工|人工客服|\/?human)[ ：:]*/i, '') ||
          (english(m) ? 'Agent requested' : '请求人工服务'),
      )
      return out('转人工', '已提交问题，请输入 /进度 查询答复。', {
        ticket: id,
      })
    }
    if (/^\/(help|start|menu)$|^help$/i.test(text))
      return out(
        '本地指令',
        [
          ...Object.keys(config.faq).filter((x) => !/[㐀-鿿]/.test(x)),
          ...(channel === 'shop' ? ['/order ID'] : []),
          '/human message',
          '/status',
        ].join(' · '),
      )
    if (/^\/菜单$|^帮助$/.test(text))
      return out(
        '本地指令',
        [
          ...Object.keys(config.faq).filter((x) => /[㐀-鿿]/.test(x)),
          ...(channel === 'shop' ? ['查订单 编号'] : []),
          '转人工 问题描述',
          '/进度',
        ].join(' · '),
      )
    if (Object.hasOwn(config.faq, text)) return out('知识库', config.faq[text])
    const faqKey = Object.keys(config.faq).find(
      (k) => k.toLowerCase() === text.toLowerCase(),
    )
    if (faqKey) return out('知识库', config.faq[faqKey])
    if (
      channel === 'shop' &&
      /订单|物流|快递|\border(s)?\b|\btracking\b/i.test(text)
    ) {
      const id = text.match(
        /^(?:(?:查)?(?:订单|物流|快递)\s*|\/?(?:order|tracking)\s+#?)([a-zA-Z0-9_-]+)$/i,
      )?.[1]
      if (id && mode === 'live' && env.ORDER_URL) {
        const status = await lookup(transport, env, m.user, id).catch(
          () => null,
        )
        return out('订单查询', status || '未能查询本人订单，请转人工。')
      }
      const order = config.orders.find(
        (o) => o.id === id && o.buyer === m.user && id,
      )
      return out(
        '订单查询',
        order ? order.status : '请用「查订单 编号」查询本人订单，或转人工。',
      )
    }
    if (
      /\d{7}|password|passcode|credit card|api[_ -]?key|bearer |one.time code|密码|验证码|密钥|身份证|银行卡|https?:\/\/|\S+@\S+\./i.test(
        text,
      )
    )
      return out('隐私拦截', '请移除敏感信息，或联系人工客服。')
    const live = mode === 'live'
    if (
      live &&
      ((!chain && !env.MODELSCOPE_API_KEY) ||
        !(env.AI_CHANNELS || '').split(',').includes(channel))
    )
      return out('本地模式', '可以输入 /菜单 或 转人工。')
    if (
      (one("SELECT n FROM usage WHERE day=? AND kind='calls'", day())?.n ||
        0) >= prefs().calls ||
      !count('tasks', prefs().tasks)
    )
      return out('额度拦截', '今日 AI 任务已用完，可使用 /菜单 或 转人工。')
    const history = memory.get(s)?.messages || []
    const messages = [
      { role: 'system', content: config.prompt },
      ...history,
      { role: 'user', content: text },
    ]
    let blocked = false
    function reserve(model) {
      if (!count('calls', prefs().calls)) {
        blocked = true
        return false
      }
      trace.push(model)
      return true
    }
    let reply
    if (chain) reply = await chain(messages, reserve)
    else {
      const response = await pool.run(
        async (url, opts) => {
          if (!reserve(JSON.parse(opts.body).model)) throw Error('budget')
          if (live) return transport(url, opts)
          if (fail && trace.length === 1)
            return new Response(null, { status: 503 })
          return Response.json({
            choices: [
              {
                message: {
                  content:
                    '已收到你的提问。这是本地模拟回复，你也可以输入「转人工 问题描述」。',
                },
              },
            ],
          })
        },
        live
          ? {
              MODELSCOPE_API_KEY: env.MODELSCOPE_API_KEY,
              QQ_TEXT_POOL_PRIMARY: env.QQ_TEXT_POOL_PRIMARY,
            }
          : { MODELSCOPE_API_KEY: 'demo' },
        'chat',
        { body: JSON.stringify({ messages, max_tokens: 240 }) },
      )
      if (response.ok)
        reply = (await response.json()).choices[0].message.content.slice(
          0,
          1500,
        )
    }
    if (!reply)
      return out(
        blocked ? '额度拦截' : '模型不可用',
        '暂时无法生成回答，请使用 /菜单 或 转人工。',
      )
    memory.set(s, {
      at: clock(),
      messages: [
        ...messages.slice(1),
        { role: 'assistant', content: reply },
      ].slice(-6),
    })
    return out(live ? '模型回复' : '模拟模型', reply)
  }
  function cachedResult(value, m) {
    if (!value) return present(m, { route: '处理中', reply: '', trace: [] })
    const result = JSON.parse(value)
    return result.code ? result : present(m, result)
  }
  async function processEvent(m, fail = false, local) {
    clean()
    const s = key(m.channel, m.user, m.room),
      id = key(s, m.id)
    if (
      !run(
        'INSERT OR IGNORE INTO events VALUES(?,?,?,?,NULL)',
        id,
        clock(),
        m.channel,
        s,
      ).changes
    ) {
      const cached = one('SELECT result FROM events WHERE id=?', id)
      return {
        ...cachedResult(cached.result, m),
        duplicate: true,
      }
    }
    count('events')
    const prev = locks.get(s) || Promise.resolve()
    const job = prev
      .catch(() => {})
      .then(() => (local ? { ...local, trace: [] } : decide(m, s, fail)))
      .catch(() => ({ route: '内部错误', reply: '请稍后重试。', trace: [] }))
    locks.set(s, job)
    const result = await job
    if (locks.get(s) === job) locks.delete(s)
    if (!result.trace.length) count('local')
    count(result.route)
    const response = present(m, result)
    run('UPDATE events SET result=? WHERE id=?', JSON.stringify(response), id)
    return response
  }
  function metrics() {
    clean()
    const counters = Object.fromEntries(
      all('SELECT kind,n FROM usage WHERE day=?', day()).map((x) => [
        x.kind,
        x.n,
      ]),
    )
    return (
      [
        ...['events', 'local', 'tasks', 'calls', 'sent', 'delivery_errors'].map(
          (k) => 'pinqo_daily_' + k + ' ' + (counters[k] || 0),
        ),
        ...Object.entries(routes).map(
          ([label, [code]]) =>
            'pinqo_daily_routes{route="' +
            code +
            '"} ' +
            (counters[label] || 0),
        ),
        'pinqo_pending_tickets ' +
          one('SELECT count(*) AS n FROM tickets WHERE answer IS NULL').n,
      ].join('\n') + '\n'
    )
  }
  return {
    metrics,
    db,
    audit,
    delivery: (ok) => count(ok ? 'sent' : 'delivery_errors'),
    processEvent,
    limits,
    stats,
    answer,
    ticket,
    close: () => db.close(),
  }
}
module.exports = { engine }
