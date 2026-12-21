// Only the public upstream is addressable. No URLs, repository names or credentials from chat.
const repo = 'example/demo'
const root = '/repos/' + repo
const number = (n) => /^[1-9]\d{0,7}$/.test(String(n))
const clean = (s) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069<>@＠]/g, ' ')
    .slice(0, 98)
class UserError extends Error {}
function check(ok, msg) {
  if (!ok) throw new UserError(msg)
}
function github(token, fetcher = fetch) {
  async function api(path, body, anonymous = false) {
    const headers = {
      'User-Agent': 'Demo-QQ-PR',
      Accept: 'application/vnd.github+json',
    }
    if (!anonymous) headers.Authorization = 'Bearer ' + token
    if (body) headers['Content-Type'] = 'application/json'
    let r
    try {
      r = await fetcher('https://api.github.com' + path, {
        headers,
        redirect: 'error',
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(8500),
      })
    } catch {
      throw new UserError(
        body
          ? 'GitHub 写入结果未知，请先到 PR 核实再重试。'
          : 'GitHub 连接失败，请稍后再试。',
      )
    }
    if (!r.ok) {
      await r.body?.cancel().catch(() => {})
      throw new UserError(
        {
          401: '个人令牌已失效，请重新绑定。',
          403: 'GitHub 拒绝访问。检查上游仓库授权、Pull requests 读写权限和限流状态。',
          404: '未找到该 PR 或账号无权访问。',
          422: 'GitHub 拒绝此次提交，请检查 PR 状态和评审权限。',
          429: 'GitHub 已限流，请稍后再试。',
        }[r.status] || 'GitHub 请求失败，请核对 PR。',
      )
    }
    return r.json()
  }
  async function identity() {
    check(
      /^github_pat_[A-Za-z0-9_]{40,200}$/.test(token),
      '只接受 GitHub 细粒度个人令牌，请勿发送到群里。',
    )
    const { id, login, type } = await api('/user')
    check(
      Number.isSafeInteger(id) &&
        id > 0 &&
        typeof login === 'string' &&
        type === 'User',
      '无法核实 GitHub 个人身份。',
    )
    return { id, login }
  }
  async function pull(n) {
    check(number(n), '请输入正确的 PR 编号。')
    const p = await api(root + '/pulls/' + n)
    check(
      p.number === Number(n) &&
        p.base?.repo?.full_name === repo &&
        /^[a-f0-9]{40}$/.test(p.head?.sha),
      '无法核实 PR 来源。',
    )
    return {
      n: Number(n),
      title: clean(p.title),
      author: clean(p.user?.login),
      sha: p.head.sha,
      status: p.merged
        ? '已合并'
        : p.state === 'closed'
          ? '已关闭'
          : p.draft
            ? '草稿'
            : '开放',
    }
  }
  async function allPages(path, field) {
    const rows = []
    for (let page = 1; page <= 30; page++) {
      const url = path + '?per_page=100&page=' + page
      const result = field
        ? await api(url).catch(() => api(url, null, true))
        : await api(url)
      const items = field ? result[field] : result
      rows.push(...items)
      if (items.length < 100 || (field && rows.length >= result.total_count))
        return rows
    }
    throw new UserError('记录过多，请在 GitHub 查看。')
  }
  async function snapshot(n) {
    const p = await pull(n)
    const [reviews, checks] = await Promise.all([
      allPages(root + '/pulls/' + n + '/reviews'),
      allPages(root + '/commits/' + p.sha + '/check-runs', 'check_runs').catch(
        () => null,
      ),
    ])
    const latest = reviews
      .filter((r) => r.submitted_at && r.state !== 'PENDING')
      .at(-1)
    const runs = checks
    const count = runs?.length || 0
    const failed =
      runs?.filter(
        (r) =>
          r.status === 'completed' &&
          !['success', 'neutral', 'skipped'].includes(r.conclusion),
      ).length || 0
    const done = runs?.filter((r) => r.status === 'completed').length || 0
    const ci = !runs
      ? '暂不可读'
      : !count
        ? '暂无检查'
        : failed
          ? failed + ' 项失败'
          : done < count
            ? '进行中 ' + done + '/' + count
            : '通过 ' + done + '/' + count
    const review = latest
      ? clean(latest.user?.login) +
        ' · ' +
        ({
          APPROVED: '通过',
          CHANGES_REQUESTED: '要求修改',
          COMMENTED: '评论',
          DISMISSED: '已撤销',
        }[latest.state] || '已评审')
      : '暂无评审'
    return {
      ...p,
      ci,
      review,
      last: latest?.id || 0,
      checks:
        done === count && count
          ? JSON.stringify(
              runs.map((x) => [x.app?.id, x.name, x.conclusion]).sort(),
            )
          : null,
    }
  }
  async function write(a, job) {
    const me = await identity()
    check(me.id === a.github, '绑定身份已变化，请重新验证。')
    const p = await pull(job.n)
    check(['开放', '草稿'].includes(p.status), '该 PR 已关闭或合并。')
    check(!job.sha || job.sha === p.sha, 'PR 已有新提交，请重新查看后再操作。')
    if (job.op === 'codex') {
      const result = await api(root + '/issues/' + p.n + '/comments', {
        body: '@codex review',
      })
      check(result.user?.id === me.id, '请在 GitHub 核实评论。')
      return (
        me.login +
        ' 已在 #' +
        p.n +
        ' 请求 Codex 云端评审。是否执行以 GitHub 集成回执为准。'
      )
    }
    check(job.op === 'review', '不支持该操作。')
    const result = await api(root + '/pulls/' + p.n + '/reviews', {
      event: 'COMMENT',
      body: reviewText(job.text),
      commit_id: p.sha,
    })
    check(result.user?.id === me.id, '请在 GitHub 核实评审。')
    return me.login + ' 已发表 #' + p.n + ' 的评审意见。'
  }
  return { identity, pull, snapshot, write }
}
function reviewText(s) {
  check(
    typeof s === 'string' &&
      s.trim() &&
      s.length <= 1500 &&
      !/cmx1_|github_pat_|gh[pousr]_|@codex\b|密钥|密码|Bearer\s|\u0000/i.test(
        s,
      ),
    '评审请写 1–1500 字，不含密钥。召唤 Codex 请用独立命令。',
  )
  return s.trim()
}
function state(p, old = {}) {
  return {
    status: p.status,
    last: p.last,
    ci: p.checks === null ? old.ci || null : p.ci,
    checks:
      p.checks === null
        ? old.checks || null
        : require('node:crypto')
            .createHash('sha256')
            .update(p.checks)
            .digest('hex'),
  }
}
function changes(old, p) {
  const next = state(p, old),
    lines = []
  if (p.last && p.last !== old.last) lines.push('新评审 ' + p.review)
  if (p.checks && old.checks !== next.checks) lines.push('检查' + p.ci)
  if (['已合并', '已关闭'].includes(p.status) && p.status !== old.status)
    lines.push(p.status)
  return lines
}
module.exports = {
  github,
  check,
  number,
  reviewText,
  UserError,
  state,
  changes,
  repo,
}
