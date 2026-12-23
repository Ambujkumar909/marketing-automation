// Reads and validates configuration once. Secrets come from the environment or a mounted env file.
const env = process.env
if (env.RELAY_CONFIG) {
  try {
    process.loadEnvFile(env.RELAY_CONFIG)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}

function required(name) {
  const v = env[name]
  if (!v) throw Error(`Missing required setting ${name}`)
  return v
}

const publicUrl = new URL(env.PUBLIC_URL || 'http://localhost:' + (env.PORT || 4180))
const secret = Buffer.from(required('APP_SECRET'), 'base64')
if (secret.length < 32) throw Error('APP_SECRET must be at least 32 random bytes, base64 encoded')

// On this machine, localhost and 127.0.0.1 are the same place: accept both for Host and Origin.
const LOOPBACK = ['localhost', '127.0.0.1']
const aliases = LOOPBACK.includes(publicUrl.hostname) ? LOOPBACK.map((h) => new URL(publicUrl.protocol + '//' + h + ':' + (publicUrl.port || (publicUrl.protocol === 'https:' ? 443 : 80)))) : []

export const config = {
  port: Number(env.PORT || 4180),
  host: env.HOST || (env.CONTAINER === '1' ? '0.0.0.0' : '127.0.0.1'),
  production: env.NODE_ENV === 'production',
  databaseUrl: required('DATABASE_URL'),
  publicUrl,
  origin: publicUrl.origin,
  origins: new Set([publicUrl.origin, ...aliases.map((u) => u.origin)]),
  secureCookies: publicUrl.protocol === 'https:',
  allowedHosts: new Set([publicUrl.host, ...aliases.map((u) => u.host), ...(env.ALLOWED_HOSTS || '').split(',').filter(Boolean)]),
  secret,
  signup: env.SIGNUP === 'invite' ? 'invite' : 'open',
  smtp: env.SMTP_URL || null,
  mailFrom: env.MAIL_FROM || 'Relay <no-reply@localhost>',
  ai: {
    key: env.ANTHROPIC_API_KEY || null,
    // Routing by task size. The heavy model is capped at Sonnet 5.5 by policy.
    fast: env.AI_MODEL_FAST || 'claude-haiku-5-5',
    smart: env.AI_MODEL_SMART || 'claude-sonnet-5-5',
  },
  // Text embeddings for competitor intelligence: set ML_URL to the ml/ service and they are on;
  // without it, search uses full text alone. EMBEDDER=hash gives meaningless stand-in vectors (tests).
  // Post analysis set-up: "lean" (default) or "full". See MODES in src/modules/intel/understand.mjs.
  intel: { analysis: env.INTEL_ANALYSIS === 'full' ? 'full' : 'lean' },
  ml: {
    backend: ['sidecar', 'hash', 'off'].includes(env.EMBEDDER) ? env.EMBEDDER : env.ML_URL ? 'sidecar' : 'off',
    url: env.ML_URL || null,
  },
  // Jev, TypeSafe's classifier, for sorting posts by purpose. Off without a key. A workspace switches to it on
  // the Intelligence page, and only once it has matched Haiku on posts a person labelled.
  jev: { key: env.TYPESAFE_API_KEY || null, model: env.JEV_MODEL || 'jev-1.16.0' },
  workers: env.WORKERS !== 'off',
  photoDir: env.PHOTO_DIR || null,
  tunnel: env.IMAGE_TUNNEL !== 'off',
}
