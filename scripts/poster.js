const { collect, poster } = require('../project')
const fs = require('node:fs')
async function main() {
  const [, , repo, file = 'poster.svg', locale = 'en'] = process.argv
  if (!repo || !file.endsWith('.svg') || !['en', 'zh'].includes(locale))
    throw Error('Usage: node scripts/poster.js owner/repo output.svg [en|zh]')
  const snapshot = await collect(repo)
  fs.writeFileSync(file, poster(snapshot, locale), { flag: 'wx' })
  console.log(snapshot.repo, snapshot.at, file)
}
main().catch((e) => {
  console.error(e.code === 'EEXIST' ? 'Output already exists' : e.message)
  process.exitCode = 1
})
