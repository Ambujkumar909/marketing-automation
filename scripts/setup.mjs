// One-time: generate the secrets Relay v2 needs. Safe to re-run; existing values are kept.
// Writes deploy/secrets/{db_root,db_app} and .env.relay (the app's config file). Prints no secret values.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, chownSync, statSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

const dir = 'deploy/secrets'
mkdirSync(dir, { recursive: true })
const secret = (name) => {
  const f = `${dir}/${name}`
  if (!existsSync(f)) writeFileSync(f, randomBytes(24).toString('hex'), { mode: 0o600 })
  return readFileSync(f, 'utf8').trim()
}
secret('db_root')
const app = secret('db_app')

const file = '.env.relay'
const have = existsSync(file) ? readFileSync(file, 'utf8') : ''
const set = new Set(have.split(/\r?\n/).map((l) => l.split('=')[0].trim()))
// Carry the Anthropic key over from the v1 settings file without echoing it.
const v1 = existsSync('.env') ? readFileSync('.env', 'utf8').match(/^ANTHROPIC_API_KEY=(.+)$/m)?.[1]?.trim() : null
const add = [
  ['APP_SECRET', randomBytes(32).toString('base64')],
  ['DATABASE_URL', `postgres://relay_app:${app}@db:5432/relay`],
  ['PUBLIC_URL', 'http://127.0.0.1:4180'],
  ['ALLOWED_HOSTS', 'localhost:4180'],
  ['SIGNUP', 'open'],
  ['ANTHROPIC_API_KEY', v1 || ''],
  // Only for comparing TypeSafe's Jev with Haiku at sorting posts (README, "Sorting posts: Haiku or Jev").
  ['TYPESAFE_API_KEY', ''],
  ['AI_MODEL_FAST', 'claude-haiku-5-5'],
  ['AI_MODEL_SMART', 'claude-sonnet-5-5'],
  // Email: for example smtps://user:password@smtp.example.com:465 and Relay <relay@example.com>.
  // Empty means invitation and reset links show in the app instead.
  ['SMTP_URL', ''],
  ['MAIL_FROM', ''],
].filter(([k]) => !set.has(k))
if (add.length) appendFileSync(file, (have && !have.endsWith('\n') ? '\n' : '') + add.map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 })
console.log(add.length ? `Added ${add.map(([k]) => k).join(', ')} to ${file}.` : `${file} already complete.`)

// On Linux the containers read these 0600 files as their own users: Postgres reads db_app when it
// creates the app role, and the app (uid 1000) reads .env.relay. The database image is
// pgvector/pgvector (Debian), whose postgres user is uid 999; the earlier postgres:17-alpine image
// used uid 70, so files set up for it are moved to 999 when this runs again. Docker Desktop on
// Windows and macOS does not enforce file owners, so this only matters on Linux.
const DB_UID = 999
const APP_UID = 1000
if (process.platform === 'linux') {
  const owners = [[`${dir}/db_app`, DB_UID], [file, APP_UID]]
  const wrong = owners.filter(([f, uid]) => statSync(f).uid !== uid)
  if (wrong.length && process.getuid?.() === 0) {
    for (const [f, uid] of wrong) chownSync(f, uid, statSync(f).gid)
    console.log('Gave the database and app containers read access to their secret files.')
  } else if (wrong.length) {
    console.log('Linux: let the containers read their secret files (they stay private to everyone else):')
    for (const [f, uid] of wrong) console.log(`  sudo chown ${uid} ${f}`)
  }
}

// --domain relay.example.com: serve Relay over HTTPS through the Caddy service (compose profile "https").
const i = process.argv.indexOf('--domain')
if (i > 0) {
  const domain = String(process.argv[i + 1] || '').trim().toLowerCase()
  if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) {
    console.error('Give a domain name, for example: node scripts/setup.mjs --domain relay.example.com')
    process.exit(1)
  }
  writeFileSync('deploy/caddy/site.env', `RELAY_DOMAIN=${domain}\n`)
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  const put = (k, val) => {
    const at = lines.findIndex((l) => l.split('=')[0].trim() === k)
    if (at >= 0) lines[at] = `${k}=${val}`
    else lines.splice(lines.at(-1) === '' ? lines.length - 1 : lines.length, 0, `${k}=${val}`)
  }
  put('PUBLIC_URL', `https://${domain}`)
  // Caddy is the only thing in front of the app, so its X-Forwarded-For header is the visitor's address.
  put('TRUST_PROXY', '1')
  writeFileSync(file, lines.join('\n'), { mode: 0o600 })
  console.log(`HTTPS: PUBLIC_URL is now https://${domain} and deploy/caddy/site.env names the domain.`)
  console.log('Point the domain at this machine, open ports 80 and 443, then: docker compose --profile https up -d --build')
} else console.log('Secrets ready. Start with: docker compose up -d --build')
