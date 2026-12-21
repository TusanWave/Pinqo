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
  qq: [tr('/菜单'), tr('你好'), tr('今天怎么样')],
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
  if (agent) switchView('queue')
  else {
    $('audit').replaceChildren()
    for (const item of state.audit) {
      const row = el(
        'div',
        new Date(item.at).toLocaleString() + ' · ' + item.role,
        'line',
      )
      row.append(
        el('b', item.action === 'limits' ? tr('更新配额') : tr('答复工单')),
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
        limits: tr('已保存，下一条消息生效。'),
        answer: tr('答复已保存，可由渠道服务取回。'),
      }[action] || ''
    return state.result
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
