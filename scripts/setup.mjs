// One-time: generate the secrets Relay v2 needs. Safe to re-run; existing values are kept.
// Writes deploy/secrets/{db_root,db_app} and .env.relay (the app's config file). Prints no secret values.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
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
  ['AI_MODEL_FAST', 'claude-haiku-5-5'],
  ['AI_MODEL_SMART', 'claude-sonnet-5-5'],
].filter(([k]) => !set.has(k))
if (add.length) appendFileSync(file, (have && !have.endsWith('\n') ? '\n' : '') + add.map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 })
console.log(add.length ? `Added ${add.map(([k]) => k).join(', ')} to ${file}.` : `${file} already complete.`)
console.log('Secrets ready. Start with: docker compose up -d --build')
