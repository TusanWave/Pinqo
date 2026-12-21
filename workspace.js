const { projects, summary } = require('./project')
const { profile } = require('./adapters/accounts')
const { createHash } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')
const fixtures = [
  { id: 'community', platform: 'discord' },
  { id: 'supportdesk', platform: 'weixin' },
  { id: 'releases', platform: 'x' },
]
function workspace({ db, core, env, config, transport }) {
  const live = env.LIVE === '1',
    accounts = new Map(),
    workers = new Set()
  const base =
    live && env.PROJECT_PUBLIC_URL ? new URL(env.PROJECT_PUBLIC_URL) : null
  if (
    base &&
    (base.protocol !== 'https:' ||
      base.username ||
      base.password ||
      base.href !== base.origin + '/')
  )
    throw Error('Use HTTPS origin')
  const posterUrl = base ? base.origin + '/project/poster.svg' : ''
  db.exec(
    'CREATE TABLE IF NOT EXISTS account_state (id TEXT PRIMARY KEY, policy TEXT, cursor TEXT, note TEXT)',
  )
  let stopped = false
  const definitions = live ? config.accounts || [] : fixtures
  const seenSecrets = new Set()
  for (const def of definitions) {
    const { id, platform } = def
    if (
      typeof id !== 'string' ||
      !/^[a-z][a-z0-9_]{0,24}$/.test(id) ||
      accounts.has(id)
    )
      throw Error('Invalid account ID')
    const hookSecret = env['ACCOUNT_' + id.toUpperCase() + '_SECRET']
    if (live && hookSecret) {
      if (
        seenSecrets.has(hookSecret) ||
        [
          env.ADMIN_TOKEN,
          env.AGENT_TOKEN,
          env.METRICS_TOKEN,
          env.TELEGRAM_SECRET,
          env.SLACK_SIGNING_SECRET,
          env.QQ_APP_SECRET,
        ].includes(hookSecret)
      )
        throw Error('Use a unique secret per profile')
      seenSecrets.add(hookSecret)
    }
    const p = live
      ? profile(def, env, transport)
      : {
          id,
          platform,
          allow: true,
          publish: platform !== 'weixin' ? async () => {} : null,
          poll: platform === 'weixin' ? true : null,
          attach: platform === 'discord' ? async () => {} : null,
        }
    const scope = 'account:' + id
    const credentials = Object.keys(env)
      .filter((k) => k.startsWith('ACCOUNT_' + id.toUpperCase() + '_'))
      .sort()
      .map((k) => [k, env[k]])
    const key = createHash('sha256')
      .update(
        JSON.stringify([
          id,
          platform,
          credentials,
          env.PROJECT_REPO,
          env.PROJECT_PUBLIC_URL,
          live,
        ]),
      )
      .digest('hex')
    db.prepare("INSERT OR IGNORE INTO account_state VALUES(?,?,'','')").run(
      key,
      JSON.stringify({ enabled: false, replies: false, updates: false }),
    )
    const stored = db.prepare('SELECT * FROM account_state WHERE id=?').get(key)
    accounts.set(id, {
      ...p,
      key,
      scope,
      policy: JSON.parse(stored.policy),
      cursor: stored.cursor,
      note: stored.note,
    })
  }
  function note(a, text) {
    if (stopped) return
    a.note = new Date().toISOString().slice(0, 16) + ' UTC · ' + text
    db.prepare('UPDATE account_state SET note=? WHERE id=?').run(a.note, a.key)
  }
  function set({ id, enabled, replies, updates }) {
    const a = accounts.get(id)
    if (
      !a ||
      ![enabled, replies, updates].every((v) => typeof v === 'boolean') ||
      (replies && (!a.allow || !enabled || !(a.receive || a.poll))) ||
      (updates && (!a.allow || !enabled || !a.publish || !project.state().repo))
    )
      throw Error('policy')
    a.policy = { enabled, replies, updates }
    db.prepare('UPDATE account_state SET policy=? WHERE id=?').run(
      JSON.stringify(a.policy),
      a.key,
    )
    core.audit('admin', 'account', id + ' ' + JSON.stringify(a.policy))
    if (!enabled) a.controller?.abort()
    if (live && enabled && a.poll && !a.controller) start(a)
  }
  async function post(
    a,
    text,
    automatic = false,
    attachment = false,
    locale = 'en',
  ) {
    if (
      !a?.policy.enabled ||
      !a.publish ||
      !a.allow ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 1200 ||
      a.busy
    )
      throw Error('publish unavailable')
    a.busy = true
    try {
      if (attachment) {
        if (!a.attach || !project.read() || text.length > 1000)
          throw Error('Attachment unavailable')
        await a.attach(
          text.trim(),
          project.state().svg[locale === 'zh' ? 'zh' : 'en'],
        )
      } else await a.publish(text.trim())
      if (live) core.delivery(true)
      note(a, live ? 'Accepted' : 'Simulated')
      core.audit(
        automatic ? 'scheduler' : 'admin',
        'publish',
        a.id + (live ? ' accepted' : ' simulated'),
      )
    } catch {
      if (live) core.delivery(false)
      note(a, 'Delivery failed')
      core.audit(automatic ? 'scheduler' : 'admin', 'publish', a.id + ' failed')
      throw Error('delivery')
    } finally {
      a.busy = false
    }
  }
  function copy(d, a) {
    const url = posterUrl || 'https://github.com/' + d.repo
    // Do not include untrusted commit text in automatic social posts.
    return [
      d.repo,
      d.at.slice(0, 10),
      '·',
      d.pulls,
      'open PRs ·',
      d.issues,
      'open issues ·',
      d.commits[0]?.sha || '—',
      '·',
      d.ci.replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || '—',
      '·',
      d.release.replace(/[^a-z0-9._-]/gi, '').slice(0, 20) || '—',
      url,
    ].join(' ')
  }
  const project = projects({
    db,
    env,
    transport,
    changed: async (d) => {
      if (stopped) return
      await Promise.allSettled(
        [...accounts.values()]
          .filter((a) => a.policy.updates)
          .map((a) => post(a, copy(d, a), true, !!a.attach && a.autoAttach)),
      )
    },
  })
  async function process(m, fail) {
    const command = /^\/(progress|poster|项目进度|海报)$/i.exec(m.text)
    if (!command || m.other) return core.processEvent(m, fail)
    if (!project.read())
      return core.processEvent(m, fail, {
        route: '项目进度',
        reply: /[㐀-鿿]/.test(m.text)
          ? '尚无项目快照。'
          : 'No project snapshot available.',
      })
    const d = project.read(),
      zh = /[\u3400-\u9fff]/.test(m.text) || m.locale === 'zh'
    const link = /poster|海报/i.test(command[1])
    const reply = link
      ? posterUrl ||
        (zh
          ? '请在管理台「项目」下载海报。'
          : 'Download the poster in Projects.')
      : summary(d, zh)
    return core.processEvent(m, fail, {
      reply,
      route: link ? '项目海报' : '项目进度',
    })
  }
  async function handle(a, event) {
    if (stopped || !a.policy.enabled || !event?.message) return
    const m = event.message
    const mayReply = a.allow && a.policy.replies
    const result = await process({
      ...m,
      channel: a.scope,
      room: createHash('sha256')
        .update(JSON.stringify([a.key, m.room]))
        .digest('hex'),
    })
    if (result.duplicate) return
    if (!result.reply || !mayReply || !a.policy.enabled || !a.policy.replies) {
      note(a, 'Received')
      return
    }
    try {
      await event.reply(result.reply)
      core.delivery(true)
      note(a, 'Reply accepted')
    } catch {
      core.delivery(false)
      note(a, 'Reply failed')
    }
  }
  function start(a) {
    const controller = (a.controller = new AbortController())
    const job = (async () => {
      while (!stopped && a.policy.enabled && !controller.signal.aborted) {
        let wait = a.interval
        try {
          const data = await a.poll(
            a.cursor,
            AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
          )
          for (const event of data.events) await handle(a, event)
          if (!controller.signal.aborted) {
            a.cursor = data.cursor
            db.prepare('UPDATE account_state SET cursor=? WHERE id=?').run(
              a.cursor,
              a.key,
            )
          }
        } catch {
          if (!controller.signal.aborted) note(a, 'Poll failed')
          wait = Math.max(a.interval, 30000)
        }
        await sleep(wait, undefined, { signal: controller.signal }).catch(
          () => {},
        )
      }
    })()
    workers.add(job)
    job
      .finally(() => {
        workers.delete(job)
        a.controller = null
        if (!stopped && a.policy.enabled) start(a)
      })
      .catch(() => {})
  }
  for (const a of accounts.values())
    if (live && a.poll && a.policy.enabled) start(a)
  return {
    process,
    project,
    posterUrl,
    set,
    publish: ({ id, text, attachment, locale }) =>
      post(accounts.get(id), text, false, attachment === true, locale),
    inbound: (id, raw, h, background) => {
      const a = accounts.get(id)
      if (!live || !a?.policy.enabled || !a.receive) return
      const e = a.receive(raw, h)
      if (e?.message)
        background(handle(a, e).catch(() => note(a, 'Processing failed')))
      if (a.platform === 'discord' && !a.policy.replies && e?.message)
        return { type: 4, data: { flags: 64, content: 'Replies disabled.' } }
      return e?.ack || {}
    },
    state: () => ({
      project: project.state(),
      accounts: [...accounts.values()].map((a) => ({
        id: a.id,
        platform: a.platform,
        policy: a.policy,
        canReply: !!(a.allow && (a.receive || a.poll)),
        canPost: !!(a.allow && a.publish),
        canAttach: !!(a.attach && project.read()),
        autoAttach: !!(a.attach && a.autoAttach),
        note: a.note,
        draft: project.read() ? copy(project.read(), a) : '',
      })),
    }),
    close: async () => {
      stopped = true
      for (const a of accounts.values()) a.controller?.abort()
      await Promise.allSettled([...workers, project.close()])
    },
  }
}
module.exports = { workspace }
