const $ = (id) => document.getElementById(id)
const names = {
  qq: 'QQ 机器人',
  support: '在线客服',
  shop: '网购平台',
  social: '社交账号',
  webhook: '通用 Webhook',
}
const chips = {
  shop: ['查订单 A100', '退换货', '运费'],
  support: ['营业时间', '转人工 我想修改收货地址'],
  qq: ['/菜单', '你好', '今天怎么样'],
  social: ['你好', '转人工'],
  webhook: ['帮助', '测试消息'],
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
    ['events', '今日消息'],
    ['local', '无模型请求'],
    ['tasks', 'AI 任务'],
    ['calls', '模型请求'],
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
  $('mode').textContent = live ? '在线配置' : '离线模拟 · ¥0'
  document.querySelector('[data-view=lab]').hidden = live
  if (live && view === 'lab') switchView('usage')
  for (const id of ['tasks', 'calls', 'ambient']) $(id).value = state.limits[id]
  meter($('meter'))
  meter($('totals'))
  $('pending').textContent = state.tickets.length
  $('tickets').replaceChildren()
  if (!state.tickets.length)
    $('tickets').append(el('p', '当前没有等待处理的工单。'))
  for (const t of state.tickets) {
    const card = el('article', '', 'padded'),
      f = el('form'),
      input = el('input')
    input.required = true
    input.placeholder = '输入人工答复'
    input.maxLength = 1500
    f.append(input, el('button', '提交', 'primary'))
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
  $('events').replaceChildren()
  for (const r of state.routes) {
    const line = el(
      'div',
      new Date(r.at).toLocaleTimeString() +
        '　' +
        (names[r.channel] || r.channel),
      'line',
    )
    line.append(el('b', r.route))
    $('events').append(line)
  }
  if (!state.routes.length) $('events').append(el('p', '还没有消息记录。'))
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
      $('error').textContent = token ? '令牌无效' : ''
      return
    }
    if (!r.ok) throw Error()
    $('login').close()
    state = await r.json()
    draw()
    $('notice').textContent =
      {
        limits: '已保存，下一条消息生效。',
        answer: '答复已保存，可由渠道服务取回。',
      }[action] || ''
    return state.result
  } catch {
    $('notice').textContent = '请求失败，请检查服务状态或刷新后重试。'
  }
}
function trace(r) {
  $('trace').replaceChildren()
  const steps = [
    ['接收', names[$('channel').value]],
    ['路由', r?.route || '等待测试消息'],
    [
      '模型请求',
      r ? r.trace.join(' → ') || '0 次，未请求外部服务' : '等待路由结果',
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
    el('small', '选择下方示例或输入消息，查看系统如何处理。'),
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
    quiet: $('quiet').checked,
    fail: $('fail').checked,
  })
  $('channel').disabled = false
  if (!result) return
  box.append(
    el('div', text, 'bubble mine'),
    el('div', result.reply || '本条消息保持静默。', 'bubble'),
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
