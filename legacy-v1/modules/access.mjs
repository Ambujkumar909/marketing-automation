import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
const derive = promisify(scrypt)
const ttl = 8 * 3600
const cookie = (value, age) =>
  'relay_session=' +
  value +
  '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
  age
export function access(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY CHECK(id=1),salt BLOB NOT NULL, digest BLOB NOT NULL)',
  )
  let owner = db.prepare('SELECT salt,digest FROM owner WHERE id=1').get()
  const code = process.env.SETUP_CODE
  if (!owner && process.env.MODE === 'live' && !code)
    throw Error('Provide SETUP_CODE before first live setup.')
  const sessions = new Map()
  let attempts = [],
    pending = false
  function token(req) {
    return req.headers.cookie?.match(
      /(?:^|; *)relay_session=([a-f0-9]{64})(?:;|$)/,
    )?.[1]
  }
  function allowed(req) {
    return sessions.get(token(req)) > Date.now()
  }
  function deny(res, status, error) {
    res.statusCode = status
    res.end(JSON.stringify({ error, setup: !owner }))
  }
  async function login(data, res) {
    attempts = attempts.filter((x) => x > Date.now() - 60000)
    if (pending || attempts.length >= 6)
      return deny(res, 429, 'Please wait a minute before trying again.')
    if (data.setup !== !owner)
      return deny(res, 409, 'Refresh this page to sign in.')
    const password = data.password
    if (
      typeof password !== 'string' ||
      password.length < 12 ||
      password.length > 256
    )
      return deny(res, 400, 'Use 12 to 256 characters.')
    pending = true
    attempts.push(Date.now())
    try {
      if (!owner && code && data.code !== code)
        return deny(res, 403, 'Check your local owner setup code.')
      const salt = owner?.salt || randomBytes(16)
      const digest = await derive(password, salt, 64, {
        N: 32768,
        r: 8,
        p: 3,
        maxmem: 64 * 1024 * 1024,
      })
      if (owner && !timingSafeEqual(owner.digest, digest))
        return deny(res, 401, 'Incorrect password.')
      if (!owner) {
        db.prepare('INSERT INTO owner VALUES(1,?,?)').run(salt, digest)
        owner = { salt, digest }
      }
      attempts = []
      for (const [k, t] of sessions) if (t <= Date.now()) sessions.delete(k)
      if (sessions.size >= 12) sessions.delete(sessions.keys().next().value)
      const key = randomBytes(32).toString('hex')
      sessions.set(key, Date.now() + ttl * 1000)
      res.setHeader('Set-Cookie', cookie(key, ttl))
      res.end('{}')
    } finally {
      pending = false
    }
  }
  function logout(req, res) {
    sessions.delete(token(req))
    res.setHeader('Set-Cookie', cookie('', 0))
    res.end('{}')
  }
  return { setup: () => !owner, allowed, login, logout, deny }
}
