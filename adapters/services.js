// URLs are supplied by the operator only. Never accept a destination from a message.
function endpoint(raw) {
  const url = new URL(raw)
  if (
    url.username ||
    url.password ||
    url.hash ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw Error('service URL')
  return url
}
function post(transport, url, token, payload, ms) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = 'Bearer ' + token
  return transport(endpoint(url), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(ms),
    redirect: 'error',
  })
}
async function lookup(transport, env, buyer, id) {
  const res = await post(
    transport,
    env.ORDER_URL,
    env.ORDER_TOKEN,
    { buyer, id },
    3500,
  )
  if (!res.ok) return
  const order = await res.json()
  if (
    order?.buyer === buyer &&
    order.id === id &&
    typeof order.status === 'string'
  )
    return order.status.slice(0, 300)
}
// Compatible chat-completions endpoints. One deadline, no implicit paid providers.
function modelChain(env, transport, clock) {
  const routes = ['AI', 'BACKUP']
    .filter((k) => env[k + '_URL'] && env[k + '_MODEL'])
    .map((k) => ({
      url: endpoint(env[k + '_URL']),
      model: env[k + '_MODEL'],
      token: env[k + '_TOKEN'],
      until: 0,
    }))
  return async function generate(messages, reserve) {
    const end = clock() + 15000
    for (const r of routes) {
      const now = clock()
      if (now < r.until || end - now < 500) continue
      if (!reserve(r.model)) break
      try {
        const res = await post(
          transport,
          r.url,
          r.token,
          { model: r.model, messages, max_tokens: 240, stream: false },
          Math.min(8000, end - now),
        )
        if (!res.ok) {
          r.until =
            clock() +
            ([401, 402, 403, 429].includes(res.status) ? 900000 : 60000)
          await res.body?.cancel()
          continue
        }
        const choice = (await res.json()).choices?.[0]
        const text = choice?.message?.content
        if (
          typeof text === 'string' &&
          text.trim() &&
          !choice.message.tool_calls &&
          !/<think>/i.test(text)
        )
          return text.trim().slice(0, 1500)
      } catch {}
      r.until = clock() + 30000
    }
  }
}
module.exports = { lookup, modelChain }
