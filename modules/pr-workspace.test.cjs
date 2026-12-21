const test = require('node:test'),
  assert = require('node:assert/strict')
const { create } = require('./pr-workspace')
const env = { QQ_APP_SECRET: 'mock', CHAT_PROOF: 'test', QQ_GROUP_OPENID: 'q' }
test('PR workspace rejects missing roles, isolates identities and consumes confirmations once', async () => {
  const resources = new Map(),
    seen = new Set(),
    posts = [],
    notifications = []
  let current = 0,
    merged = false,
    ci = 'success',
    sha = 'a'.repeat(40)
  const store = async (op, k) => {
    if (seen.has(k)) return { duplicate: true }
    seen.add(k)
    return { busy: false }
  }
  const token = (i) => 'github_pat_' + String(i).repeat(70)
  const fetcher = async (url, o) => {
    const id = [1, 2].find(
      (i) => o.headers.Authorization === 'Bearer ' + token(i),
    )
    assert.ok(id)
    const user = { id, login: 'user' + id, type: 'User' }
    if (o.body) {
      posts.push([id, JSON.parse(o.body)])
      return Response.json({ user })
    }
    if (url.endsWith('/user')) return Response.json(user)
    if (url.includes('check-runs'))
      return Response.json({
        check_runs: [
          {
            status: ci ? 'completed' : 'in_progress',
            conclusion: ci,
            name: 'test',
          },
        ],
      })
    if (url.includes('reviews?'))
      return Response.json(
        current
          ? [
              {
                id: current,
                user: { login: 'reviewer' },
                submitted_at: true,
                state: 'COMMENTED',
              },
            ]
          : [],
      )
    return Response.json({
      number: 413,
      title: 'demo',
      merged,
      base: { repo: { full_name: 'example/demo' } },
      head: { sha },
    })
  }
  const rpc = async (op, b) => {
    if (op === 'login') {
      resources.set(b.actor, {
        watched: {},
        ...resources.get(b.actor),
        ...b,
        pending: null,
      })
      return { ok: true }
    }
    if (op === 'tick') return { rows: [...resources.values()] }
    const a = b.actor
      ? resources.get(b.actor)
      : [...resources.values()].find((a) => a.sid === b.sid)
    if (!a) return {}
    if (op === 'get') return a
    if (op === 'stage') a.pending = b.pending
    if (op === 'confirm') {
      const p = a.pending
      if (!p || p.code !== b.code) return {}
      if (p.op === 'bind') {
        if (
          [...resources.values()].some(
            (row) => row !== a && row.github === p.id,
          )
        )
          return { conflict: true }
        Object.assign(a, { login: p.login, sealed: p.sealed, github: p.id })
      }
      delete a.pending
      return p
    }
    if (op === 'watch' || op === 'advance') a.watched[b.n] = b.state
    if (op === 'stop' || b.done) delete a.watched[b.n]
    if (op === 'unlink') resources.delete(a.actor)
    return { ok: true }
  }
  const w = create({ env, fetcher, rpc, store })
  let i = 0
  const run = (u, input, member_role = 'admin', group_openid = 'q') =>
    w.handle(
      {
        author: { member_openid: u, member_role },
        group_openid,
        id: String(++i),
      },
      input,
    )
  const login = async (u) => {
    const { command, secret } = await w.web({ op: 'start' })
    for (const role of ['member', null])
      await assert.rejects(run(u, command, role), /管理员/)
    await assert.rejects(run(u, command, 'owner', 'z'), /管理员/)
    await run(u, command)
    await assert.rejects(run('x', command), /使用/)
    return (op, b) => w.web({ op, secret, ...b })
  }
  const a = await login('a'),
    b = await login('b')
  const bind = async (web, id) =>
    (await web('bind', { token: token(id) })).command
  const { command: c, key } = await a('bind', { token: token(1) })
  assert.ok(!c.includes(key))
  const signin = (key) => w.web({ op: 'signin', key })
  await assert.rejects(signin(key), /校验码无效/)
  await assert.rejects(run('b', c), /本人/)
  await run('a', c)
  await assert.rejects(run('a', c), /本人/)
  await assert.rejects(run('b', await bind(b, 1)), /已有绑定/)
  await run('b', await bind(b, 2))
  assert.equal((await a('me')).login, 'user1')
  const review = (await a('review', { n: 413, sha, text: 'test' })).command
  await assert.rejects(run('b', review), /本人/)
  await run('a', review)
  await run('b', '/pr codex 413')
  assert.deepEqual(posts, [
    [1, { event: 'COMMENT', body: 'test', commit_id: sha }],
    [2, { body: '@codex review' }],
  ])
  const stale = (await a('codex', { n: 413, sha })).command
  sha = 'b'.repeat(40)
  await assert.rejects(run('a', stale), /新提交/)
  await run('a', '/pr 监控 413')
  await run('b', '/pr 监控 413')
  const pulse = async () => {
    return w.tick('pulse', (x) => {
      notifications.push(x)
      console.log(x)
    })
  }
  assert.equal(await pulse(), 'quiet')
  ci = null
  assert.equal(await pulse(), 'quiet')
  ci = 'failure'
  current = 42
  assert.equal(await pulse(), 'sent')
  assert.equal(notifications[0].split('#413').length, 2)
  assert.match(notifications[0], /新评审.*失败/)
  await run('b', '/pr 停止 413')
  merged = true
  await pulse()
  assert.match(notifications[1], /已合并/)
  assert.deepEqual((await a('me')).watch, [])
  const session = await signin(key)
  assert.equal((await a('me')).active, false)
  const web = (op) => w.web({ op, ...session })
  assert.equal((await web('me')).login, 'user1')
  const rotate = await web('rotate')
  assert.notEqual(rotate.key, key)
  await assert.rejects(run('b', rotate.command), /本人/)
  await run('a', rotate.command)
  await assert.rejects(signin(key), /校验码无效/)
  const next = await signin(rotate.key)
  assert.equal((await w.web({ op: 'me', ...next })).login, 'user1')
  await run('a', '/gh 解绑')
  await assert.rejects(signin(rotate.key), /校验码无效/)
  assert.equal((await b('me')).login, 'user2')
})
