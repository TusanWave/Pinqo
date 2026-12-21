const {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHmac,
  createHash,
  hkdfSync,
} = require('node:crypto')
const {
  github,
  check,
  number,
  reviewText,
  UserError,
  state,
  changes,
} = require('./pr-github')
const home = 'https://example.invalid/console/pr/'
const help =
  'PR 工作台 · Demo\n首次绑定后保存个人校验码，后续可直接登录。请勿把校验码发到群里。\n' +
  home +
  '\n/gh 账号 · /gh 解绑\n/pr 413 · /pr 监控 413 · /pr 停止 413\n/pr 评审 413 意见正文\n/pr codex 413\n评审会公开发表。令牌仅在后台填写。'
const hash = (s) => createHash('sha256').update(s).digest('hex')
const msg = (e) =>
  e instanceof UserError
    ? e.message
    : '服务暂时不可用。写入前请先核对 GitHub 状态。'
const brief = (p) =>
  '#' +
  p.n +
  ' ' +
  p.title +
  '\n' +
  p.status +
  ' · 检查 ' +
  p.ci +
  '\n' +
  p.review
function create({ env, fetcher, rpc, store }) {
  if (![fetcher, rpc, store].every((f) => typeof f === 'function'))
    throw Error('Missing adapter')
  const key = hkdfSync(
    'sha256',
    env.QQ_APP_SECRET,
    env.CHAT_PROOF,
    'cmx-pr-v1',
    32,
  )
  const mac = (s) => createHmac('sha256', key).update(s).digest('hex')
  const actor = (m) =>
    mac(JSON.stringify(['member', m.group_openid, m.author.member_openid]))
  function seal(a, id, token) {
    const iv = randomBytes(12),
      c = createCipheriv('aes-256-gcm', key, iv)
    c.setAAD(Buffer.from(a + ':' + id))
    return Buffer.concat([
      iv,
      c.update(token),
      c.final(),
      c.getAuthTag(),
    ]).toString('base64')
  }
  // Each token encryption uses a fresh IV. Re-encrypting rotates the personal
  // login code without changing the GitHub identity or storing a plaintext code.
  function marker(a) {
    return mac('revision:' + a.actor + ':' + a.github + ':' + a.sealed).slice(
      0,
      32,
    )
  }
  function personal(a) {
    const proof = mac('personal:' + marker(a)).slice(0, 40)
    return 'cmx1_' + Buffer.from(a.actor + proof, 'hex').toString('base64url')
  }
  function unseal(a) {
    check(a?.sealed && a.github, '请先在 PR 工作台绑定本人的 GitHub。\n' + home)
    const b = Buffer.from(a.sealed, 'base64'),
      c = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
    c.setAAD(Buffer.from(a.actor + ':' + a.github))
    c.setAuthTag(b.subarray(-16))
    return Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString()
  }
  function client(a) {
    return github(unseal(a), fetcher)
  }
  const once = async (id) => {
    const k = mac('once:' + id)
    const result = await store('qq_once', k, k)
    return !!result && !result.duplicate
  }
  function challenge(secret) {
    return hash('browser:' + secret).slice(0, 24)
  }
  const session = (code) => mac('session:' + code)
  async function web(b) {
    if (b.op === 'start') {
      const secret = randomBytes(32).toString('hex'),
        t = Math.floor(Date.now() / 1000)
      const id = t + '-' + challenge(secret)
      return {
        secret,
        command: '/gh 登录 ' + id + '-' + mac('signin:' + id).slice(0, 20),
      }
    }
    if (b.op === 'signin') {
      const invalid = '校验码无效或已重置。请用本人 QQ 重新验证。'
      check(
        typeof b.key === 'string' && /^cmx1_[A-Za-z0-9_-]{70}$/.test(b.key),
        invalid,
      )
      const actor = Buffer.from(b.key.slice(5), 'base64url')
        .subarray(0, 32)
        .toString('hex')
      const account = await rpc('get', { actor })
      check(
        account.sealed &&
          account.github &&
          require('node:crypto').timingSafeEqual(
            Buffer.from(personal(account)),
            Buffer.from(b.key),
          ),
        invalid,
      )
      const secret = 'k.' + marker(account) + randomBytes(32).toString('hex')
      check(
        (await rpc('login', { actor, sid: mac('personal-session:' + secret) }))
          .ok,
        invalid,
      )
      return { secret }
    }
    const personalSession =
      typeof b.secret === 'string' && /^k\.[0-9a-f]{96}$/.test(b.secret)
    check(
      personalSession ||
        (typeof b.secret === 'string' && /^[0-9a-f]{64}$/.test(b.secret)),
      '请重新登录。',
    )
    const sid = personalSession
      ? mac('personal-session:' + b.secret)
      : session(challenge(b.secret))
    const a = await rpc('get', { sid })
    if (
      !a.actor ||
      (personalSession && (!a.sealed || marker(a) !== b.secret.slice(2, 34)))
    )
      return { active: false }
    if (b.op === 'logout') return rpc('logout', { sid })
    if (b.op === 'me')
      return {
        active: true,
        personalSession,
        revision: a.sealed ? marker(a) : null,
        tag: a.actor.slice(0, 10),
        login: a.login,
        until: a.until_at,
        watch: Object.keys(a.watched),
      }
    const code = randomBytes(8).toString('hex')
    if (b.op === 'bind' || b.op === 'rotate') {
      if (b.op === 'rotate') check(a.sealed && a.github, '请先绑定 GitHub。')
      const token = b.op === 'rotate' ? unseal(a) : b.token
      check(typeof token === 'string', '请填入细粒度令牌。')
      const me =
        b.op === 'rotate'
          ? { login: a.login, id: a.github }
          : await github(token, fetcher).identity()
      check(
        !a.github || a.github === me.id,
        '请先用原 QQ 发 /gh 解绑，再更换账号。',
      )
      const confirm =
        (b.op === 'rotate' ? '重置校验码 ' : '绑定 ') + me.login + ' ' + code
      const sealed = seal(a.actor, me.id, token)
      const fresh = { actor: a.actor, github: me.id, sealed }
      const written = await rpc('stage', {
        sid,
        actor: a.actor,
        pending: {
          op: 'bind',
          code: hash(confirm),
          ...me,
          sealed,
          rotation: b.op === 'rotate',
        },
      })
      check(written.ok, '请重新登录。')
      return {
        command: '/gh ' + confirm,
        key: personal(fresh),
        revision: marker(fresh),
      }
    }
    if (b.op === 'list') {
      const values = await Promise.all(
        Object.keys(a.watched).map(async (n) => {
          try {
            return await client(a).snapshot(n)
          } catch (e) {
            return { n, error: msg(e) }
          }
        }),
      )
      return { values }
    }
    check(number(b.n), '请输入 PR 编号。')
    const n = Number(b.n)
    if (b.op === 'view') return { pr: await client(a).snapshot(n) }
    check(['review', 'codex', 'watch', 'stop'].includes(b.op), '操作不可用。')
    const text = b.op === 'review' ? reviewText(b.text) : undefined
    const p = b.op === 'stop' ? null : await client(a).pull(n)
    if (p) check(b.sha === p.sha, 'PR 已更新，请重新查看。')
    const name = {
      review: '评审',
      codex: 'Codex',
      watch: '监控',
      stop: '停止',
    }[b.op]
    const confirm = '确认' + name + ' ' + n + ' ' + code
    const written = await rpc('stage', {
      sid,
      actor: a.actor,
      pending: { op: b.op, code: hash(confirm), n, text, sha: p?.sha },
    })
    check(written.ok, '请重新登录。')
    return { command: '/gh ' + confirm, title: p?.title, login: a.login }
  }
  async function handle(m, input) {
    const member = m.author?.member_openid
    check(
      typeof member === 'string' &&
        member &&
        m.group_openid === env.QQ_GROUP_OPENID &&
        !m.author.bot &&
        ['owner', 'admin'].includes(m.author.member_role),
      '此命令仅限本群群主和管理员，需 QQ 提供管理员身份。',
    )
    const k = actor(m)
    if (!(await once('msg:' + m.group_openid + ':' + m.id))) return
    const raw = input.replace(/^／/, '/').trim()
    if (/^\/gh\s+校验码$/i.test(raw))
      return (
        '请在个人工作台用本人 QQ 登录，选择「生成新校验码」。原有 GitHub 绑定和监控会保留。\n' +
        home
      )
    const login = raw.match(
      /^\/gh\s+登录 (\d{10})-([a-f0-9]{24})-([a-f0-9]{20})$/i,
    )
    if (login) {
      const [, t, c, sign] = login
      check(
        sign === mac('signin:' + t + '-' + c).slice(0, 20) &&
          Math.abs(Date.now() / 1000 - Number(t)) < 180 &&
          (await once('login:' + c)),
        '登录指令无效或已经使用，请在本人浏览器刷新。',
      )
      check(
        (await rpc('login', { actor: k, sid: session(c) })).ok,
        '登录失败，请重新生成指令。',
      )
      return (
        'QQ 身份标记 ' +
        k.slice(0, 10) +
        ' · 本人的 PR 工作台已登录，20 分钟后失效。请勿确认他人的绑定或评审指令。'
      )
    }
    if (/^\/gh\s+解绑$/i.test(raw)) {
      await rpc('unlink', { actor: k })
      return '本人的绑定、会话和监控已清除。可到 GitHub 撤销令牌。'
    }
    let job
    const confirm = raw.match(
      /^\/gh\s+((?:(?:绑定|重置校验码) [\w-]{1,39}|确认(?:Codex|评审|监控|停止) [1-9]\d{0,7}) [a-f0-9]{16})$/i,
    )
    if (confirm) {
      job = await rpc('confirm', { actor: k, code: hash(confirm[1]) })
      check(!job.conflict, '该 GitHub 已有绑定，请先由原账号解绑。')
      check(job.op, '非本人指令、已过期或已使用。')
      if (job.op === 'bind' && job.rotation)
        return '个人校验码已重置，旧码失效。请在本人工作台保存新码。'
      if (job.op === 'bind')
        return '已长期绑定 GitHub · ' + job.login + '。操作仅限本人。'
    }
    const command = raw.match(
      /^\/pr\s+(?:(监控|停止|查询|codex|评审)\s+)?#?([1-9]\d{0,7})(?:\s+([\s\S]+))?$/i,
    )
    const account = /^\/gh\s+账号$/i.test(raw)
    if (!job && !account && !command) return help
    const a = await rpc('get', { actor: k })
    const api = client(a)
    if (account)
      return (
        'GitHub · ' +
        a.login +
        '\n个人监控：' +
        (Object.keys(a.watched)
          .map((n) => '#' + n)
          .join('、') || '暂无')
      )
    if (command) {
      const op =
        {
          监控: 'watch',
          停止: 'stop',
          评审: 'review',
          codex: 'codex',
          查询: 'view',
        }[command[1]?.toLowerCase()] || 'view'
      check(op === 'review' || !command[3], '此操作只接受 PR 编号。')
      job = {
        op,
        n: Number(command[2]),
        text: op === 'review' ? reviewText(command[3]) : undefined,
      }
    }
    const n = job.n
    if (job.op === 'stop') {
      await rpc('stop', { actor: k, n })
      return '已停止本人对 #' + n + ' 的监控。'
    }
    if (job.op === 'watch' || job.op === 'view') {
      const p = await api.snapshot(n)
      if (job.op === 'view') return brief(p)
      check(!['已合并', '已关闭'].includes(p.status), '该 PR 已结束。')
      check(
        (await rpc('watch', { actor: k, n, state: state(p) })).ok,
        '每人最多监控 5 个 PR。',
      )
      return '已开启每分钟监控，变化时通知本群。\n' + brief(p)
    }
    check(
      await once(
        'write:' + k + ':' + n + ':' + job.op + ':' + (job.text || ''),
      ),
      '相同操作十分钟内只提交一次，请先查看 GitHub。',
    )
    return api.write(a, job)
  }
  async function tick(ticket, notify) {
    const { rows } = await rpc('tick', { ticket })
    if (!rows) return 'ignored'
    const lines = new Map()
    await Promise.allSettled(
      rows.map(async (a) => {
        const api = client(a)
        await Promise.allSettled(
          Object.entries(a.watched).map(async ([n, old]) => {
            const p = await api.snapshot(n),
              next = state(p, old),
              delta = changes(old, p)
            if (Object.keys(next).every((key) => next[key] === old[key])) return
            const done = ['已合并', '已关闭'].includes(p.status)
            if (
              (
                await rpc('advance', {
                  actor: a.actor,
                  github: a.github,
                  n,
                  old,
                  state: next,
                  done,
                })
              ).ok &&
              delta.length
            )
              lines.set(n, new Set([...(lines.get(n) || []), ...delta]))
          }),
        )
      }),
    )
    if (lines.size)
      await notify(
        (
          '📌 Demo PR 动态\n' +
          [...lines]
            .map(([n, ds]) => '#' + n + ' · ' + [...ds].join(' · '))
            .join('\n')
        ).slice(0, 1200),
      )
    return lines.size ? 'sent' : 'quiet'
  }
  return { actor, web, handle, tick }
}
module.exports = { create, msg }
