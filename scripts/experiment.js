// Deterministic synthetic workload. No network, no credentials.
const { engine } = require('../engine')
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict')
const write = (file, text) =>
  fs.writeFileSync(path.join(__dirname, '../docs', file), text + '\n')
async function trial(calls, fail) {
  let requests = 0
  const app = engine({
    clock: () => Date.UTC(2026, 0, 1),
    env: {
      LIVE: '1',
      AI_CHANNELS: 'social',
      AI_URL: 'https://a.invalid',
      AI_MODEL: 'A',
      BACKUP_URL: 'https://b.invalid',
      BACKUP_MODEL: 'B',
    },
    transport: async () => {
      requests++
      if (fail && requests === 1) return new Response(null, { status: 503 })
      return Response.json({ choices: [{ message: { content: 'OK' } }] })
    },
  })
  app.limits({ calls, tasks: 1000, ambient: 0 })
  for (let i = 0; i < 1000; i++) {
    await app.processEvent({
      channel: 'social',
      room: 'group',
      user: 'u',
      id: String(i),
      direct: i >= 600,
      text: i < 600 ? '普通闲聊' : i < 900 ? '营业时间' : '问一个开放问题',
    })
  }
  const c = app.stats().counts
  app.close()
  assert.equal(c.calls, requests)
  return {
    requests,
    generated: c['模型回复'] || 0,
    blocked: c['额度拦截'] || 0,
    faq: c['知识库'],
    silent: c['静默'],
  }
}
async function main() {
  const results = [
    await trial(1000, false),
    await trial(1000, true),
    await trial(60, true),
  ]
  assert.deepEqual(
    results.map((r) => r.requests),
    [100, 101, 60],
  )
  write('experiment.json', JSON.stringify(results, null, 2))
  const rows = [
    ['Always call¹', 1000, '—', '—'],
    ...results.map((r, i) => [
      ['Local routing', '+ first call fails', '+ cap of 60'][i],
      r.requests,
      r.generated,
      r.blocked,
    ]),
  ]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 370" font-family="Arial, sans-serif" fill="#182c43">
 <rect width="1080" height="370" fill="white"/>
 <text x="28" y="39" font-family="Georgia,serif" font-weight="bold" font-size="24">Fig. 2   |   Inference requests under a fixed workload</text>
 <g font-size="16"><text x="240" y="79">Model requests per 1,000 incoming messages</text><text x="825" y="79">Generated</text><text x="960" y="79">Blocked</text>
 <path d="M28 93H1050 M28 295H1050" stroke="#8a9aab"/>
 ${rows.map(([name, n, g, b], i) => `<g transform="translate(0 ${124 + 47 * i})"><text x="28">${name}</text><rect x="240" y="-15" height="19" width="${n / 2}" fill="${['#99a7b7', '#2352a2', '#2352a2', '#08786f'][i]}"/><text x="${250 + n / 2}" font-weight="bold">${n}</text><text x="868" text-anchor="middle">${g}</text><text x="990" text-anchor="middle">${b}</text></g>`).join('')}
 <text x="28" y="324">¹ Analytical baseline. Other rows use a simulated provider. The last row includes the same first-call failure.</text>
 <text x="28" y="349">Workload: 600 unaddressed messages, 300 FAQ matches, 100 open questions. Blocked counts only open questions.</text></g></svg>`
  write('requests.svg', svg)
  console.log(results)
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
