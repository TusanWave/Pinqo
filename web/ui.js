const $ = (id) => document.getElementById(id)
const names = {
  qq: tr('QQ 机器人'),
  support: tr('在线客服'),
  shop: tr('网购平台'),
  social: tr('社交账号'),
  webhook: tr('通用 Webhook'),
}
const chips = {
  shop: [tr('查订单 A100'), tr('退换货'), tr('运费')],
  support: [tr('营业时间'), tr('转人工 我想修改收货地址'), tr('/进度')],
  qq: [tr('/菜单'), '/progress', '/poster'],
  social: [tr('你好'), lang === 'en' ? '/human' : tr('转人工')],
  webhook: [tr('帮助'), tr('测试消息')],
}
let token = '',
  state,
  view = 'lab'
function el(tag, text, cls) {
  const n = document.createElement(tag)
  n.textContent = text || ''
  if (cls) n.className = cls
  return n
}
function switchView(v) {
  view = v
  document.querySelectorAll('section').forEach((n) => (n.hidden = n.id !== v))
  document
    .querySelectorAll('nav button')
    .forEach((n) => n.classList.toggle('active', n.dataset.view === v))
  $('notice').textContent = ''
}
document
  .querySelectorAll('[data-view]')
  .forEach((n) => (n.onclick = () => switchView(n.dataset.view)))
function meter(box) {
  box.replaceChildren()
  const c = state.counts
  for (const [id, label] of [
    ['events', tr('今日消息')],
    ['local', tr('无模型请求')],
    ['tasks', tr('AI 任务')],
    ['calls', tr('模型请求')],
  ]) {
    const n = c[id] || 0,
      cap = state.limits[id]
    const row = el('div', label, 'line')
    row.append(el('b', cap === undefined ? String(n) : n + ' / ' + cap))
    box.append(row)
    if (cap !== undefined) {
      const bar = el('progress')
      bar.max = cap || 1
      bar.value = n
      bar.setAttribute('aria-label', label)
      box.append(bar)
    }
  }
}
function draw() {
  const live = state.mode === 'live'
  $('mode').textContent = live ? tr('在线配置') : tr('离线模拟 · ¥0')
  document.querySelector('[data-view=lab]').hidden = live
  if (live && view === 'lab') switchView('usage')
  $('logout').hidden = !live
  const agent = state.role === 'agent'
  document.querySelector('nav [data-view=usage]').hidden = agent
  for (const id of ['projects', 'accounts'])
    document.querySelector('[data-view=' + id + ']').hidden = agent
  if (agent) switchView('queue')
  else {
    renderProject()
    renderAccounts()
    $('audit').replaceChildren()
    for (const item of state.audit) {
      const row = el(
        'div',
        new Date(item.at).toLocaleString() + ' · ' + item.role,
        'line',
      )
      row.append(
        el(
          'b',
          tr(
            {
              account: '更新账号',
              publish: '发布消息',
              limits: '更新配额',
              answer: '答复工单',
            }[item.action],
          ),
        ),
      )
      $('audit').append(row, el('small', item.detail))
    }
    if (!state.audit.length) $('audit').append(el('p', tr('暂无操作')))
    for (const id of ['tasks', 'calls', 'ambient'])
      $(id).value = state.limits[id]
    meter($('meter'))
    meter($('totals'))
  }
  $('pending').textContent = state.tickets.length
  $('tickets').replaceChildren()
  if (!state.tickets.length)
    $('tickets').append(el('p', tr('当前没有等待处理的工单。')))
  for (const t of state.tickets) {
    const card = el('article', '', 'padded'),
      f = el('form'),
      input = el('input')
    input.required = true
    input.placeholder = tr('输入人工答复')
    input.maxLength = 1500
    f.append(input, el('button', tr('提交'), 'primary'))
    f.onsubmit = (e) => {
      e.preventDefault()
      api('answer', { id: t.id, text: input.value })
    }
    card.append(
      el(
        'small',
        (names[t.channel] || t.channel) +
          ' · ' +
          new Date(t.at).toLocaleString(),
      ),
      el('p', t.body),
      f,
    )
    $('tickets').append(card)
  }
  if (agent) return
  $('events').replaceChildren()
  for (const r of state.routes) {
    const line = el(
      'div',
      new Date(r.at).toLocaleTimeString() +
        '　' +
        (names[r.channel] || r.channel),
      'line',
    )
    line.append(el('b', tr(r.route)))
    $('events').append(line)
  }
  if (!state.routes.length) $('events').append(el('p', tr('还没有消息记录。')))
}
async function api(action, b = {}) {
  try {
    const r = await fetch('/admin/' + action, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(b),
    })
    if (r.status === 401) {
      $('login').showModal()
      $('error').textContent = token ? tr('令牌无效') : ''
      return
    }
    if (!r.ok) throw Error()
    $('login').close()
    state = await r.json()
    draw()
    $('notice').textContent =
      {
        account: local('Account settings saved', '账号设置已保存'),
        publish:
          state.mode === 'demo'
            ? local('Simulated only', '仅模拟发送')
            : local('Accepted by provider', '平台已受理'),
        limits: tr('已保存，下一条消息生效。'),
        answer: tr('答复已保存，可由渠道服务取回。'),
      }[action] || ''
    return state.result ?? true
  } catch {
    $('notice').textContent = tr('请求失败，请检查服务状态或刷新后重试。')
  }
}
function trace(r) {
  $('trace').replaceChildren()
  const steps = [
    [tr('接收'), names[$('channel').value]],
    [tr('路由'), r?.route || tr('等待测试消息')],
    [
      tr('模型请求'),
      r
        ? r.trace.join(' → ') || tr('0 次，未请求外部服务')
        : tr('等待路由结果'),
    ],
  ]
  for (const [a, b] of steps) {
    const li = el('li', a)
    li.append(el('small', b))
    $('trace').append(li)
  }
}
function channel() {
  const id = $('channel').value
  $('messages').replaceChildren(
    el('small', tr('选择下方示例或输入消息，查看系统如何处理。')),
  )
  $('group').hidden = !['qq', 'social', 'webhook'].includes(id)
  $('quiet').checked = false
  $('chips').replaceChildren()
  $('text').value = ''
  for (const t of chips[id]) {
    const btn = el('button', t)
    btn.onclick = () => {
      $('text').value = t
      $('send').requestSubmit()
    }
    $('chips').append(btn)
  }
  trace()
}
$('send').onsubmit = async (e) => {
  e.preventDefault()
  const text = $('text').value.trim(),
    box = $('messages')
  if (!text || $('channel').disabled) return
  $('channel').disabled = true
  const result = await api('test', {
    channel: $('channel').value,
    text,
    locale: lang,
    quiet: $('quiet').checked,
    fail: $('fail').checked,
  })
  $('channel').disabled = false
  if (!result) return
  box.append(
    el('div', text, 'bubble mine'),
    el('div', result.reply || tr('本条消息保持静默。'), 'bubble'),
  )
  box.scrollTop = box.scrollHeight
  $('text').value = ''
  $('fail').checked = false
  trace(result)
}
$('limits').onsubmit = (e) => {
  e.preventDefault()
  api(
    'limits',
    Object.fromEntries(
      ['tasks', 'calls', 'ambient'].map((k) => [k, Number($(k).value)]),
    ),
  )
}
$('auth').onsubmit = (e) => {
  e.preventDefault()
  token = $('token').value
  $('token').value = ''
  api('state')
}
$('refresh').onclick = () => api('state')
$('channel').onchange = channel
channel()
api('state')

function local(en, zh) {
  return lang === 'zh' ? zh : en
}
function button(label, click, primary = false) {
  const b = el('button', label, primary ? 'primary' : '')
  b.type = 'button'
  b.onclick = async () => {
    b.disabled = true
    try {
      await click()
    } finally {
      b.disabled = false
    }
  }
  return b
}
let preview
function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
function renderProject() {
  const p = state.project,
    d = p.data,
    root = $('projectContent')
  if (preview) URL.revokeObjectURL(preview)
  root.replaceChildren()
  if (!p.repo) {
    root.append(
      el(
        'p',
        local(
          'Set PROJECT_REPO=owner/repository on the server to enable public GitHub reports.',
          '在服务端配置 PROJECT_REPO=所有者/仓库，启用公开 GitHub 项目报告。',
        ),
      ),
    )
    return
  }
  const board = el('div', '', 'projectGrid'),
    meta = el('article', '', 'padded')
  root.append(board)
  board.append(meta)
  meta.append(el('h2', p.repo))
  if (state.mode === 'live') {
    meta.append(
      el(
        'p',
        local('Checks every ', '每隔 ') +
          p.minutes +
          local(' minutes', ' 分钟检查一次'),
      ),
      button(local('Sync now', '立即同步'), () => api('project')),
    )
  } else
    meta.append(
      el(
        'p',
        local('Sample data · no network access', '演示数据 · 不访问网络'),
      ),
    )
  if (p.failed)
    meta.append(
      el(
        'p',
        local(
          'Sync failed. Showing the last available snapshot.',
          '同步失败。若有缓存则显示上次成功的数据。',
        ),
        'warn',
      ),
    )
  if (!d) {
    meta.append(
      el(
        'p',
        local(
          'No snapshot yet. Refresh after the first sync.',
          '暂无快照，请在首次同步完成后刷新。',
        ),
      ),
    )
    return
  }
  const svg = new Blob([p.svg[lang]], { type: 'image/svg+xml;charset=utf-8' })
  const img = el('img')
  img.alt = local('Project report', '项目海报')
  img.src = preview = URL.createObjectURL(svg)
  const name = d.repo.split('/')[1] + '-' + d.at.slice(0, 10)
  const tools = el('div', '', 'tools')
  tools.append(
    button(
      local('Save PNG', '保存 PNG'),
      async () => {
        await img.decode()
        const c = el('canvas')
        c.width = 1080
        c.height = 1350
        c.getContext('2d').drawImage(img, 0, 0)
        c.toBlob((b) => download(b, name + '.png'), 'image/png')
      },
      true,
    ),
    button(local('Save SVG', '保存 SVG'), () => download(svg, name + '.svg')),
  )
  meta.append(
    el('p', new Date(d.at).toLocaleString()),
    tools,
    el('h3', local('Recent commits', '近期提交')),
  )
  for (const c of d.commits) {
    const item = el('p', c.sha + '　' + c.title)
    meta.append(item)
  }
  meta.append(
    el(
      'small',
      local(
        'Use /progress for a summary or /poster for the poster link when public sharing is enabled.',
        '发送 /项目进度 查看摘要。开启公开分享后可用 /海报 获取链接。',
      ),
    ),
  )
  board.append(img)
}
function renderAccounts() {
  const list = $('accountList'),
    live = state.mode === 'live'
  list.replaceChildren()
  $('accountIntro').textContent = live
    ? local(
        'Configure named accounts on the server. Existing single-channel callbacks are managed separately in .env.',
        '在服务端配置独立账号。原单渠道回调仍由 .env 单独管理。',
      )
    : local(
        'Demo accounts only. No messages leave this device.',
        '这里使用演示账号，不发送真实消息。',
      )
  if (!state.accounts.length)
    list.append(
      el(
        'p',
        local(
          'No accounts configured. See docs/accounts.md.',
          '尚未添加账号，请查看 docs/accounts.md。',
        ),
      ),
    )
  for (const a of state.accounts) {
    const item = el('article', '', 'padded'),
      form = el('form', '', 'tools')
    item.append(el('h3', a.id + '　·　' + a.platform))
    const boxes = {}
    for (const [key, label, available] of [
      ['enabled', local('Enabled', '启用'), true],
      ['replies', local('Auto-reply', '自动回复'), a.canReply],
      [
        'updates',
        local('Publish project changes', '推送项目变更'),
        a.canPost && !!state.project.repo,
      ],
    ]) {
      if (!available) continue
      const input = el('input')
      input.type = 'checkbox'
      input.checked = a.policy[key]
      input.name = key
      const wrap = el('label', label)
      wrap.prepend(input)
      form.append(wrap)
      boxes[key] = input
    }
    const toggle = () => {
      for (const b of [boxes.replies, boxes.updates])
        if (b) {
          b.disabled = !boxes.enabled.checked
          if (b.disabled) b.checked = false
        }
    }
    boxes.enabled.onchange = toggle
    toggle()
    const save = el('button', local('Save', '保存'))
    form.onsubmit = async (e) => {
      e.preventDefault()
      const updates = !!boxes.updates?.checked,
        replies = !!boxes.replies?.checked
      if (
        live &&
        ((updates && !a.policy.updates) || (replies && !a.policy.replies)) &&
        !confirm(
          local('Allow automatic sends for ', '确认为此账号开启自动发送 ') +
            a.id +
            '?',
        )
      )
        return
      save.disabled = true
      try {
        await api('account', {
          id: a.id,
          enabled: boxes.enabled.checked,
          replies,
          updates,
        })
      } finally {
        save.disabled = false
      }
    }
    form.append(save)
    item.append(form)
    if (a.autoAttach)
      item.append(
        el(
          'p',
          local('Scheduled updates include a poster.', '自动推送将附带海报。'),
        ),
      )
    if (a.note) item.append(el('small', a.note))
    if (a.canPost && a.policy.enabled) {
      const txt = el('textarea')
      txt.maxLength = a.platform === 'x' ? 260 : 1200
      txt.placeholder = local(
        'Message to the configured destination',
        '发送至配置好的目标',
      )
      txt.setAttribute('aria-label', txt.placeholder)
      const bar = el('div', '', 'tools')
      const attach = el('input')
      attach.type = 'checkbox'
      if (a.canAttach) {
        const label = el('label', local('Attach SVG', '附加 SVG 海报'))
        label.prepend(attach)
        bar.append(label)
      }
      if (a.draft)
        bar.append(
          button(local('Insert project summary', '插入项目摘要'), () => {
            txt.value = a.draft
          }),
        )
      bar.append(
        button(
          live ? local('Send', '发送') : local('Simulate send', '模拟发送'),
          async () => {
            if (!txt.value.trim()) return txt.focus()
            if (
              live &&
              !confirm(
                local('Send via ', '确认发送至 ') +
                  a.id +
                  ' (' +
                  a.platform +
                  ')?\n\n' +
                  txt.value,
              )
            )
              return
            await api('publish', {
              id: a.id,
              text: txt.value,
              attachment: attach.checked,
              locale: lang,
            })
          },
          true,
        ),
      )
      item.append(txt, bar)
    }
    list.append(item)
  }
}
