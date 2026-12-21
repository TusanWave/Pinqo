// Only approved text inference hosts. Never forward another provider's headers.
const cf = require('./cf-pool')
const free = require('./free-group')
const endpoint = 'https://api-inference.modelscope.cn/v1/chat/completions'
const visionEndpoint = 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
const versions = ['1017', '1214']
const order = (env) =>
  env.QQ_TEXT_POOL_PRIMARY === '1214' ? [...versions].reverse() : versions
const models = (env) =>
  order(env).map((v) => 'deepseek-ai/DeepSeek-V4.1-Flash-' + v)
function createPool(now = Date.now) {
  const until = new Map()
  const causes = new Map()

  const down = (k) => (until.get(k) || 0) > now()
  const delay = (k, ms, status = 429) => {
    until.set(k, now() + ms)
    causes.set(k, status)
  }
  const status = (env = process.env) => ({
    scope: env.MODELSCOPE_API_KEY
      ? models(env).map((id) =>
          down('scope') || down(id) ? 'cooling' : 'configured',
        )
      : [],
    cloudflare: cf.credentials(env)
      ? cf
          .settings(env)
          .map((on, i) =>
            !on
              ? 'off'
              : down('cf') || down(cf.names[i])
                ? 'cooling'
                : 'configured',
          )
      : [],
    groupFree: free
      .list(env)
      .map((p) => ({
        model: p.model,
        state: down(p.model) ? 'cooling' : 'configured',
      })),
    order: order(env),
    vision: !!env.GLM_API_KEY,
  })
  async function run(fetcher, env, kind, init) {
    const input = JSON.parse(init.body)
    const images =
      input.messages?.flatMap((m) =>
        Array.isArray(m.content)
          ? m.content.filter((p) => p?.type === 'image_url' && p.image_url?.url)
          : [],
      ) || []
    if (kind === 'vision') {
      if (images.length !== 1 || !env.GLM_API_KEY)
        throw Error('Image input required')
      const primary = require('./vision').visionModel
      const backup = 'glm-4v-flash'
      for (const model of [primary, backup]) {
        if (down(model)) continue
        const timer = AbortSignal.timeout(model === primary ? 7500 : 11000)
        const signal = init.signal
          ? AbortSignal.any([init.signal, timer])
          : timer
        try {
          const response = await fetcher(visionEndpoint, {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: {
              Authorization: 'Bearer ' + env.GLM_API_KEY,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              ...input,
              model,
              thinking: { type: 'disabled' },
              stream: false,
            }),
          })
          if (
            response.ok ||
            (![408, 429].includes(response.status) && response.status < 500)
          )
            return response
          delay(model, 60000, response.status)
          if (model === backup) return response
          await response.body?.cancel().catch(() => {})
        } catch (error) {
          if (init.signal?.aborted) throw error
          if (model === backup)
            throw Object.assign(Error('Vision transport'), {
              status: signal.aborted ? 504 : 503,
            })
          delay(model, 30000, 503)
        }
      }
      return new Response(null, {
        status: causes.get(backup) || causes.get(primary) || 503,
      })
    }
    if (
      !input.messages?.length ||
      !input.messages.every((m) => typeof m.content === 'string')
    )
      throw Error('Text input required')
    const budget = {
      project: 15300,
      route: 13000,
      chat: 16600,
      warm: 10500,
      translate: 4700,
      welcome: 4700,
      search: 8600,
      music: 4200,
    }[kind]
    if (!budget) throw Error('Invalid inference purpose')
    const cred = cf.allowed(input, kind) ? cf.credentials(env) : null
    const enabled = cred ? cf.settings(env) : []
    const backups = down('cf')
      ? []
      : cf.names.filter((m, i) => enabled[i] && !down(m))
    const primary =
      env.MODELSCOPE_API_KEY && !down('scope')
        ? models(env).filter((m) => !down(m))
        : []
    const useLight =
      backups.includes(cf.light) &&
      init.economy === true &&
      ['route', 'chat', 'translate'].includes(kind)
    const fallback = backups.filter((m) => m !== cf.light)
    const extra = free.eligible(input, kind, init)
      ? free.list(env).filter((p) => !down(p.model))
      : []
    const sf = extra.filter((p) => p.id === 'SF').map((p) => p.model)
    const or = extra.filter((p) => p.id === 'OR').map((p) => p.model)
    const queue = [
      ...(useLight ? [cf.light] : []),
      ...sf,
      ...primary,
      ...fallback,
      ...or,
    ]
    let failure = down('scope')
      ? causes.get('scope')
      : !env.MODELSCOPE_API_KEY
        ? 503
        : 0
    const expires = now() + Math.min(budget, init.deadlineMs || budget)
    for (const [i, model] of queue.entries()) {
      const cloud = cf.names.includes(model)
      const ext = extra.find((p) => p.model === model)
      if ((!ext && down(cloud ? 'cf' : 'scope')) || down(model)) continue
      const left = expires - now()
      if (left < 1000 || init.signal?.aborted) break
      // Share a single deadline. Fast 429/5xx responses leave unused time for the next route.
      let ms = left
      const later = queue
        .slice(i + 1)
        .some((m) => cf.names.includes(m) && !down('cf') && !down(m))
      if (ext) ms = Math.min(left, i + 1 < queue.length ? 3200 : 5000)
      else if (useLight && i === 0 && queue.length > 1)
        ms = Math.min(4300, Math.floor(left * 0.55))
      else if (later && !cloud) {
        const reserve = Math.min(
          5800,
          Math.floor(budget * 0.43),
          Math.floor(left * 0.58),
        )
        if (
          model !== primary[0] &&
          left < Math.min(5800, Math.floor(budget * 0.43)) + 1700
        )
          continue
        ms = Math.max(1000, left - reserve)
      } else if (cloud && i + 1 < queue.length && left > 8400) ms = left - 3300
      else if (
        !cloud &&
        (kind === 'chat' || kind === 'project') &&
        i === 0 &&
        primary.length > 1
      )
        ms = Math.max(1000, left - 5300)
      const timer = AbortSignal.timeout(ms)
      const signal = init.signal ? AbortSignal.any([init.signal, timer]) : timer
      try {
        const response = await fetcher(
          ext ? ext.url : cloud ? cred.url : endpoint,
          {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: {
              Authorization:
                'Bearer ' +
                (ext
                  ? free.token(env, ext.id)
                  : cloud
                    ? cred.token
                    : env.MODELSCOPE_API_KEY),
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(
              ext
                ? free.request(input, ext, init.compact)
                : cloud
                  ? cf.request(input, model, init.compact)
                  : {
                      ...input,
                      model,
                      thinking: { type: 'disabled' },
                      stream: false,
                    },
            ),
          },
        )
        if (!response.ok) {
          const code = (failure = response.status)
          if (ext) {
            await response.body?.cancel().catch(() => {})
            delay(
              model,
              [400, 401, 402, 403, 404].includes(code)
                ? 3600000
                : code === 429
                  ? 300000
                  : 60000,
              code,
            )
            continue
          }
          const err =
            cloud || code === 429
              ? await response.json?.().catch(() => null)
              : null
          if (!cloud && code !== 429)
            await response.body?.cancel().catch(() => {})
          console.warn('text-pool', model, code)
          if (cloud) {
            const msg = err?.errors?.[0]?.message || err?.error?.message || ''
            if (
              /daily (?:free|limit|allocation)|quota|free (?:tier|allocation)|neuron limit|out of credits/i.test(
                msg,
              )
            ) {
              failure = 429
              delay('cf', 86400000 - (now() % 86400000), 429)
              continue
            }
            if ([401, 402, 403].includes(code)) {
              delay('cf', 900000, code)
              continue
            }
            if (code !== 400)
              delay(model, [404, 410].includes(code) ? 3600000 : 60000, code)
            continue
          }
          if (code === 429 || code === 401 || code === 403 || code === 402) {
            const sec = Number(response.headers?.get('retry-after'))
            if (
              code === 429 &&
              !/quota|credit|balance|魔粒|余额|额度|daily/i.test(
                err?.error?.message || '',
              )
            ) {
              delay(model, Math.max(1, sec || 10) * 1000)
              continue
            }
            delay('scope', 900000, code)
            if (backups.length || or.length) continue
            return new Response(null, {
              status: code,
              headers: { 'x-pool-reason': code === 429 ? 'quota' : 'auth' },
            })
          }
          if (code === 400 || code === 422) break
          delay(model, code === 404 ? 3600000 : 60000, code)
          if (code === 404 || code === 408 || code >= 500) continue
          break
        }
        const data = await response.json()
        const c = data?.choices?.[0],
          text = c?.message?.content
        if (!cf.valid(c, input)) {
          failure = 502
          continue
        }
        if (
          (ext || model === cf.light) &&
          kind === 'route' &&
          input.tools?.length &&
          !c.message.tool_calls?.length &&
          (text.trim().length > 90 ||
            /[<>＠@]|https?:|已为你|已经发送|已执行|查询结果|搜到了|^[/／]/m.test(
              text,
            ))
        ) {
          failure = 502
          continue
        }
        if (
          ext &&
          text &&
          /(?:我(?:刚才?|已经|现在|给你)?|已经|帮你|给你)(?:放了|播放了?|打开了|发了|查好了)|群友[0-9]+|<tool_call>/.test(
            text,
          )
        ) {
          failure = 502
          continue
        }
        if (cloud) {
          await cf.record(env, model, now()).catch(() => {})
          init.signal?.throwIfAborted()
        }
        if (
          kind === 'route' &&
          input.tools?.length &&
          c?.message?.tool_calls?.length
        ) {
          const fn = c.message.tool_calls[0].function
          return Response.json({
            choices: [
              {
                message: {
                  tool_calls: [
                    { function: { name: fn.name, arguments: fn.arguments } },
                  ],
                },
              },
            ],
            model,
          })
        }
        return Response.json({
          choices: [
            { message: { content: text }, finish_reason: c.finish_reason },
          ],
          model,
        })
      } catch (e) {
        if (init.signal?.aborted) throw e
        if (ext || model === cf.light) delay(model, 15000, 504)
        failure = signal.aborted || e.name === 'TimeoutError' ? 504 : 503
        continue
      }
    }

    init.signal?.throwIfAborted()
    if (!queue.length && down('cf')) failure = causes.get('cf')
    if (!queue.length && !failure) failure = causes.get(models(env)[0]) || 503
    const exhausted =
      (down('cf') && causes.get('cf') === 429) ||
      (!backups.length && down('scope') && causes.get('scope') === 429)
    return new Response(null, {
      status: failure || 504,
      headers: exhausted ? { 'x-pool-reason': 'quota' } : {},
    })
  }
  return { run, status }
}
module.exports = { ...createPool(), createPool, defaultModel: models({})[0] }
