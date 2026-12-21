const { groupAddress } = require('./dsh/group-address')
const { createPool } = require('./text-pool')
function session() {
  const pool = createPool()
  const counts = {
    events: 0,
    local: 0,
    ignored: 0,
    tasks: 0,
    calls: 0,
    blocked: 0,
  }
  return async function run(content, fail = false) {
    const m = groupAddress('GROUP_MESSAGE_CREATE', { content }, 'bot', 'bot')
    counts.events++
    const result = (route, reply) => ({ route, reply, ...counts })
    if (m.clean === '/菜单' || m.clean === '/用量') {
      counts.local++
      return result(
        '本地指令',
        m.clean === '/菜单'
          ? '试试 /用量 或 <@bot> 你好'
          : '模拟请求剩余 ' + (5 - counts.calls) + ' 次',
      )
    }
    if (!m.addressed) {
      counts.ignored++
      return result('跳过', '未提及机器人，节省模式保持安静')
    }
    if (counts.calls >= 5 || counts.tasks >= 4) {
      counts.blocked++
      return result('预算拦截', '本轮额度已用完，本地指令仍可用')
    }
    counts.tasks++
    const tried = []
    const response = await pool.run(
      async (url, opts) => {
        if (counts.calls >= 5) throw Error('Budget exhausted')
        counts.calls++
        tried.push(JSON.parse(opts.body).model.split('-').pop())
        return fail && tried.length === 1
          ? new Response(null, { status: 503 })
          : Response.json({
              choices: [
                { message: { content: '收到！这是一条本地模拟回复。' } },
              ],
            })
      },
      { MODELSCOPE_API_KEY: 'fixture' },
      'chat',
      {
        body: JSON.stringify({
          messages: [{ role: 'user', content: m.clean }],
        }),
      },
    )
    return result(
      tried.join(' → '),
      response.ok
        ? (await response.json()).choices[0].message.content
        : '当前无可用线路，停止重试',
    )
  }
}
module.exports = { session }
if (require.main === module) {
  const html = require('node:fs').readFileSync(__dirname + '/console.html')
  let run = session()
  const cases = {
    menu: '/菜单',
    quiet: '路过',
    ask: '<@bot> 你好',
    fail: '<@bot> 你好',
    usage: '/用量',
  }
  require('node:http')
    .createServer(async (req, res) => {
      if (req.headers.host !== '127.0.0.1:38127') {
        res.writeHead(403).end()
        return
      }
      res.setHeader('Cache-Control', 'no-store')
      if (req.method === 'GET' && req.url === '/') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        return res.end(html)
      }
      const op = req.url.slice(1)
      if (
        req.method !== 'POST' ||
        req.headers.origin !== 'http://127.0.0.1:38127' ||
        (!Object.hasOwn(cases, op) && op !== 'reset')
      )
        return res.writeHead(403).end()
      if (op === 'reset') {
        run = session()
        return res.end('{}')
      }
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(await run(cases[op], op === 'fail')))
    })
    .listen(38127, '127.0.0.1', () => console.log('http://127.0.0.1:38127'))
}
