const { createHash } = require('node:crypto')
const short = (v, n) =>
  Array.from(
    String(v || '').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' '),
  )
    .slice(0, n)
    .join('')
const esc = (v) =>
  String(v).replace(
    /[<>&"']/g,
    (c) =>
      ({
        '<': '&lt;',
        '>': '&gt;',
        '&': '&amp;',
        '"': '&quot;',
        "'": '&apos;',
      })[c],
  )
function line(value, max) {
  let out = '',
    size = 0
  for (const c of value) {
    size += c.codePointAt(0) > 255 ? 2 : 1
    if (size > max) return out + '…'
    out += c
  }
  return out
}
const sample = {
  repo: 'example/orbit',
  at: '2026-01-08T12:00:00.000Z',
  demo: true,
  stars: 382,
  issues: 12,
  pulls: 5,
  release: 'v1.8.0',
  branch: 'main',
  ci: 'success',
  commits: [
    { sha: 'd173a87', title: 'Add accessible keyboard shortcuts to the inbox' },
    { sha: 'ce819b1', title: 'Fix retry accounting after a provider timeout' },
    { sha: '2a64f53', title: 'Document the new webhook delivery contract' },
  ],
}
async function collect(repo, transport = fetch) {
  if (
    !/^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i.test(repo) ||
    /^\.+$/.test(repo.split('/')[1])
  )
    throw Error('repository')
  async function get(path, optional = false) {
    const r = await transport('https://api.github.com' + path, {
      headers: {
        'User-Agent': 'Pinqo-projects',
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    })
    if (!r.ok) {
      if (r.status === 409 && path.includes('/commits?')) return []
      if (optional && r.status === 404) return null
      throw Error('GitHub ' + r.status)
    }
    return r.json()
  }
  const base = '/repos/' + repo
  const info = await get(base)
  if (
    info.private !== false ||
    info.full_name.toLowerCase() !== repo.toLowerCase()
  )
    throw Error('public repository required')
  const branch = encodeURIComponent(info.default_branch)
  const [commits, release, issues, pulls, actions] = await Promise.all([
    info.size === 0 && !info.pushed_at
      ? []
      : get(base + '/commits?per_page=4&sha=' + branch),
    get(base + '/releases/latest', true),
    ...['issue', 'pr'].map((k) =>
      get(
        '/search/issues?per_page=1&q=' +
          encodeURIComponent('repo:' + repo + ' is:' + k + ' is:open'),
      ),
    ),
    get(base + '/actions/runs?per_page=1&branch=' + branch, true),
  ])
  if (
    issues.incomplete_results ||
    pulls.incomplete_results ||
    ![issues.total_count, pulls.total_count, info.stargazers_count].every(
      Number.isSafeInteger,
    )
  )
    throw Error('partial')
  const run = actions?.workflow_runs?.[0]
  return {
    repo: info.full_name,
    at: new Date().toISOString(),
    stars: info.stargazers_count,
    branch: short(info.default_branch, 40),
    issues: issues.total_count,
    pulls: pulls.total_count,
    release: short(release?.tag_name, 40) || '—',
    ci: short(run?.conclusion || run?.status, 24) || '—',
    commits: commits
      .slice(0, 4)
      .map((c) => ({
        sha: short(c.sha, 7),
        title: short(c.commit.message.split('\n')[0], 120),
      })),
  }
}
function poster(d, lang = 'en') {
  const zh = lang === 'zh'
  const title = d.repo.split('/')[1],
    date = d.at.slice(0, 16).replace('T', ' ') + ' UTC'
  const text = (
    x,
    y,
    t,
    size,
    color = '#13284a',
    bold = 500,
    anchor = 'start',
  ) =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${bold}" text-anchor="${anchor}">${esc(t)}</text>`
  const waves = Array.from(
    { length: 35 },
    (_, i) =>
      `<path d="M420 ${324 + i * 4} Q680 ${-10 + i * 13} 837 ${199 + i * 7} T1160 ${-90 + i * 9}" stroke="#71edcf" opacity="${0.16 + i * 0.014}" fill="none" stroke-width="2"/>`,
  ).join('')
  const labels = zh
    ? ['星标', '开放议题', '开放 PR']
    : ['Stars', 'Open issues', 'Open PRs']
  const rows = d.commits
    .map(
      (c, i) =>
        `<path d="M66 ${687 + 94 * i}H1014" stroke="#cbd6e5"/>` +
        text(68, 745 + i * 94, c.sha, 24, '#265dbb', 600) +
        text(210, 745 + i * 94, line(c.title, 45), 26),
    )
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350" font-family="Arial, PingFang SC, sans-serif">
 <defs><linearGradient id="o" x2="1" y2="1"><stop stop-color="#102341"/><stop offset="1" stop-color="#1b5195"/></linearGradient></defs>
 <rect width="1080" height="1350" fill="#f8fafc"/><rect width="1080" height="398" fill="url(#o)"/><svg width="1080" height="398" overflow="hidden">${waves}</svg>
 ${text(66, 84, zh ? '项目进展' : 'Project update', 30, '#93f2df', 600)}${text(1014, 84, d.demo ? 'DEMO' : date, 23, '#fff', 500, 'end')}
 ${text(62, 222, line(title, 23), Math.min(88, Math.floor(1280 / Math.min(24, Math.max(1, title.length)))), 'white', 700)}
 ${text(68, 310, line(d.repo, 48), 29, '#e1edff')}
 ${[d.stars, d.issues, d.pulls].map((n, i) => text(68 + i * 335, 485, labels[i], 26, '#50637b') + text(66 + i * 335, 564, n, 58, '#133664', 700)).join('')}
 ${text(68, 654, zh ? '近期提交' : 'Recent commits', 31, '#13284a', 700)}${text(1014, 654, line(d.branch, 28), 24, '#526782', 500, 'end')}
 ${rows || text(68, 753, zh ? '暂无提交' : 'No commits', 27)}
 <rect x="65" y="1082" rx="18" width="950" height="143" fill="#e4edf9"/>
 ${text(92, 1134, zh ? '最新版本' : 'Latest release', 24, '#526782')}${text(92, 1190, line(d.release, 21), 30, '#18385d', 650)}
 ${text(565, 1134, zh ? '最近一次工作流' : 'Latest workflow', 24, '#526782')}${text(565, 1190, line(d.ci, 21), 30, '#18385d', 650)}
 ${text(67, 1300, 'Pinqo', 30, '#13284a', 700)}${text(1015, 1300, zh ? '数据来源  GitHub' : 'Source  /  GitHub', 23, '#526782', 500, 'end')}</svg>`
}
function summary(d, zh = false) {
  const line1 = zh
    ? `${d.pulls} 个开放 PR · ${d.issues} 个开放议题 · 最新版本 ${d.release}`
    : `${d.pulls} open PRs · ${d.issues} open issues · release ${d.release}`
  return [
    d.repo + ' · ' + d.at.slice(0, 10),
    line1,
    (zh ? '最近工作流 ' : 'Latest workflow ') + d.ci,
    ...d.commits.map((c) => c.sha + '  ' + c.title),
    'https://github.com/' + d.repo,
  ].join('\n')
}
function projects({ env, db, transport, changed }) {
  const demo = env.LIVE !== '1',
    repo = demo ? sample.repo : env.PROJECT_REPO
  db.exec(
    'CREATE TABLE IF NOT EXISTS reports(repo TEXT PRIMARY KEY, body TEXT, fingerprint TEXT)',
  )
  const read = () =>
    demo
      ? sample
      : repo
        ? JSON.parse(
            db.prepare('SELECT body FROM reports WHERE repo=?').get(repo)
              ?.body || 'null',
          )
        : null
  const render = (d) => (d ? { en: poster(d), zh: poster(d, 'zh') } : null)
  let current = read(),
    images = render(current),
    failed = false,
    work,
    closed = false
  const minutes = Number(env.PROJECT_INTERVAL_MINUTES || 60)
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 10080)
    throw Error('Invalid refresh interval')
  async function refresh() {
    if (!repo || demo || closed) return
    if (work) return work
    work = (async () => {
      try {
        const d = await collect(repo, transport)
        if (closed) return
        const fp = createHash('sha256')
          .update(
            JSON.stringify([d.commits, d.release, d.ci, d.issues, d.pulls]),
          )
          .digest('hex')
        const prev = db
          .prepare('SELECT fingerprint FROM reports WHERE repo=?')
          .get(repo)
        db.prepare('INSERT OR REPLACE INTO reports VALUES(?,?,?)').run(
          repo,
          JSON.stringify(d),
          fp,
        )
        current = d
        images = render(d)
        failed = false
        if (prev && prev.fingerprint !== fp) await changed(d)
      } catch {
        failed = true
      } finally {
        work = null
      }
    })()
    return work
  }
  const timer =
    repo && !demo ? setInterval(refresh, minutes * 60000).unref() : null
  if (timer) void refresh()
  return {
    refresh,
    read: () => current,
    state: () => ({
      repo,
      minutes,
      failed,
      loading: !!work,
      data: current,
      svg: images,
    }),
    close: async () => {
      closed = true
      clearInterval(timer)
      await work
    },
  }
}
module.exports = { collect, poster, summary, projects, sample }
