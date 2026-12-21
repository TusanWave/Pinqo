const fs = require('node:fs'),
  { randomBytes } = require('node:crypto')
process.umask(0o077)
if (!fs.existsSync('.env')) {
  const template = fs.readFileSync('.env.example', 'utf8')
  fs.writeFileSync(
    '.env',
    template.replace(
      /^(ADMIN_TOKEN|AGENT_TOKEN|METRICS_TOKEN|TOKEN_[A-Z]+)=$/gm,
      (_, name) => name + '=' + randomBytes(32).toString('hex'),
    ),
    { flag: 'wx', mode: 0o600 },
  )
  console.log('Generated .env. Keep these credentials private.')
}
if (!fs.existsSync('config.local.json'))
  fs.copyFileSync(
    'config.example.json',
    'config.local.json',
    fs.constants.COPYFILE_EXCL,
  )
