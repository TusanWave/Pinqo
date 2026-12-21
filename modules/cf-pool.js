const {
  hkdfSync,
  createDecipheriv,
  createHash,
  randomUUID,
} = require('node:crypto')
const light = '@cf/google/gemma-4-26b-a4b-it'
const names = ['@cf/qwen/qwen3.8-27b', '@cf/openai/gpt-oss-120b', light]
const hash = (s) =>
  createHash('sha256')
    .update('cf-counter-v1:' + s)
    .digest('hex')
const day = (now) => new Date(now).toISOString().slice(0, 10)
function credentials(env) {
  if (
    env.QQ_CF_DISABLED === '1' ||
    !env.CF_WORKERS_AI_SEALED?.startsWith('v1.') ||
    !env.QQ_APP_SECRET
  )
    return
  try {
    const b = Buffer.from(env.CF_WORKERS_AI_SEALED.slice(3), 'base64url')
    const key = hkdfSync(
      'sha256',
      env.QQ_APP_SECRET,
      'tusanwave-qq-render',
      'workers-ai-v1',
      32,
    )
    const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    const { account, token } = JSON.parse(
      Buffer.concat([d.update(b.subarray(28)), d.final()]),
    )
    if (/^[0-9a-f]{32}$/.test(account) && /^[\w.-]{35,200}$/.test(token))
      return {
        url:
          'https://api.cloudflare.com/client/v4/accounts/' +
          account +
          '/ai/v1/chat/completions',
        token,
      }
  } catch {}
}
function settings(env) {
  const s = require('./settings').get()
  return [s.cfQwen !== false, s.cfGpt !== false, s.cfGemma === true].map(
    (on, i) =>
      on &&
      env.QQ_CF_DISABLED !== '1' &&
      env[['QQ_CF_QWEN', 'QQ_CF_GPT', 'QQ_CF_GEMMA'][i]] !== '0',
  )
}
function allowed(input, kind) {
  if (
    ![
      'chat',
      'route',
      'warm',
      'welcome',
      'project',
      'music',
      'search',
      'translate',
    ].includes(kind)
  )
    return false
  if (
    input.messages.some(
      (m) =>
        !['assistant', 'system', 'user'].includes(m.role) ||
        typeof m.content !== 'string',
    )
  )
    return false
  if (input.tools && kind !== 'route') return false
  const content = input.messages.map((m) => m.content).join('\n')
  return (
    content.length <= 24000 &&
    !/(?:github_pat_|gh[pousr]_|sk-[\w-]{12,}|cfat_|bearer\s+\S{8}|(?:token|password|secret|api[_ -]?key)\s*[:=]\s*\S{6}|data:image\/|-----BEGIN .*PRIVATE KEY)/i.test(
      content,
    )
  )
}
// A short message may still need tools. Preserve the entire allowlist and history.
function simple(text, turns = []) {
  if (typeof text !== 'string' || text.length > 36 || turns.length > 5)
    return false
  if (
    /仓库|github|合并请求|\bPR\b|issue|主分支|流声|currentmusic/i.test(
      [text, ...turns.map((t) => t.user)].join(' '),
    )
  )
    return false
  return !/推荐|歌曲|点歌|听歌|播放|找歌|歌手|放.{1,8}歌|代码|分析|解释|翻译|新闻|联网|搜索|教程|解决|怎么做|怎么弄|为什么|怎么办|写一|对比|报错|诊断|证明|故障|算一|详细|帮我查|安全|受伤|生病|难过|自杀|不想活|去世|伤心|焦虑|医疗|法律|投资/.test(
    text,
  )
}
function request(input, model, compact) {
  const { messages, tools, temperature, response_format } = input
  return {
    model,
    messages: messages.map(({ role, content }, i) => ({
      role,
      content:
        model === light && compact && i === 0 && role === 'system'
          ? compact
          : content,
    })),
    temperature,
    stream: false,
    max_tokens: Math.min(
      640,
      Math.max(216, Number(input.max_tokens || 160) + 110),
    ),
    ...(model === light
      ? {
          reasoning_effort: 'none',
          chat_template_kwargs: { enable_thinking: false },
        }
      : { reasoning_effort: 'low' }),
    ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
    ...(response_format?.type === 'json_object'
      ? { response_format: { type: 'json_object' } }
      : {}),
  }
}
function valid(c, input) {
  if (!c || ['length', 'content_filter', 'error'].includes(c.finish_reason))
    return false
  const calls = c.message?.tool_calls
  if (calls?.length) {
    const fn = calls[0]?.function
    if (
      calls.length !== 1 ||
      !fn ||
      !input.tools?.some((t) => t.function.name === fn.name) ||
      typeof fn.arguments !== 'string' ||
      fn.arguments.length > 1600
    )
      return false
    try {
      const args = JSON.parse(fn.arguments)
      return !!args && typeof args === 'object' && !Array.isArray(args)
    } catch {
      return false
    }
  }
  const text = c.message?.content
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    /<\/?think>|<\|(?:channel|analysis|start|end)\|>/i.test(text)
  )
    return false
  if (input.response_format?.type === 'json_object') {
    try {
      const obj = JSON.parse(text)
      return !!obj && typeof obj === 'object' && !Array.isArray(obj)
    } catch {
      return false
    }
  }
  return true
}
module.exports = {
  simple,
  light,
  names,
  credentials,
  settings,
  record: async () => {},
  allowed,
  request,
  valid,
}
