// Email through a real SMTP conversation (HANDOFF product task 5), using a small in-process mail catcher.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { boot, signup, PASSWORD } from './helpers.mjs'

const inbox = []
let refuse = false
// Just enough SMTP for nodemailer: greeting, EHLO, MAIL, RCPT, DATA, QUIT. No STARTTLS offered.
const smtp = createServer((sock) => {
  let data = null
  let mail = {}
  sock.write('220 catcher ESMTP\r\n')
  let buf = ''
  sock.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    let i
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 2)
      if (data !== null) {
        if (line === '.') {
          inbox.push({ ...mail, raw: data })
          data = null
          mail = {}
          sock.write('250 OK queued\r\n')
        } else data += line.replace(/^\./, '') + '\n'
        continue
      }
      const cmd = line.slice(0, 4).toUpperCase()
      if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250-catcher\r\n250 8BITMIME\r\n')
      else if (cmd === 'MAIL') (mail.from = line), sock.write('250 OK\r\n')
      else if (cmd === 'RCPT') sock.write(refuse ? '550 No such mailbox\r\n' : ((mail.to = line), '250 OK\r\n'))
      else if (cmd === 'DATA') (data = ''), sock.write('354 Go ahead\r\n')
      else if (cmd === 'QUIT') sock.end('221 Bye\r\n')
      else if (cmd === 'RSET' || cmd === 'NOOP') sock.write('250 OK\r\n')
      else sock.write('502 Not implemented\r\n')
    }
  })
})

let env, owner
// Message bodies are quoted-printable: undo soft line breaks and =XX escapes before reading links.
const qp = (s) => s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, x) => String.fromCharCode(parseInt(x, 16)))
const lastLink = () => /https?:\/\/\S+token=[\w-]+/.exec(qp(inbox.at(-1).raw))[0]

before(async () => {
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r))
  process.env.SMTP_URL = `smtp://127.0.0.1:${smtp.address().port}`
  process.env.MAIL_FROM = 'Relay <relay@moomba.test>'
  env = await boot()
  owner = env.client()
})
after(async () => {
  await env.close()
  smtp.close()
})

test('with SMTP set, sign-up sends a confirmation email and the account starts unverified', async () => {
  const s = await signup(owner, 'founder@moomba.test', 'Moomba')
  assert.equal(s.mail, true)
  assert.equal(s.user.verified, false)
  const m = inbox.at(-1)
  assert.match(m.from, /relay@moomba\.test/)
  assert.match(m.to, /founder@moomba\.test/)
  assert.match(m.raw, /Subject: Confirm your Relay email/)
  const token = new URL(lastLink()).searchParams.get('token')
  assert.equal((await env.client().post('/api/v1/auth/verify', { token })).status, 200)
  const me = await owner.get('/api/v1/session')
  assert.equal(me.data.user.verified, true)
})

test('invitations and password resets arrive by email, not in the API response', async () => {
  const inv = await owner.post('/api/v1/invites', { email: 'creator@moomba.test', role: 'creator' })
  assert.equal(inv.status, 201)
  assert.equal(inv.data.link, undefined)
  assert.match(inbox.at(-1).raw, /invited you to Moomba/)
  const accept = await env.client().post('/api/v1/invites/accept', { token: new URL(lastLink()).searchParams.get('token'), name: 'Asha', password: PASSWORD })
  assert.equal(accept.status, 200)

  const before = inbox.length
  assert.equal((await env.client().post('/api/v1/auth/forgot', { email: 'founder@moomba.test' })).status, 202)
  assert.equal(inbox.length, before + 1)
  assert.match(inbox.at(-1).raw, /Reset your Relay password/)
})

test('owners can send themselves a test email', async () => {
  const r = await owner.post('/api/v1/mail/test')
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.to, 'founder@moomba.test')
  assert.match(inbox.at(-1).raw, /Relay test email/)
})

test('when the mail server refuses, sign-up still works and invites hand back the link', async () => {
  refuse = true
  try {
    const c = env.client()
    const r = await c.post('/api/v1/auth/signup', { name: 'Late', email: 'late@moomba.test', password: PASSWORD, orgName: 'Late' })
    assert.equal(r.status, 201, 'a mail outage does not break sign-up after the account exists')
    const inv = await owner.post('/api/v1/invites', { email: 'analyst@moomba.test', role: 'analyst' })
    assert.equal(inv.status, 201)
    assert.equal(inv.data.mailFailed, true)
    assert.match(inv.data.link, /\/invite\?token=/)
    assert.equal((await env.client().post('/api/v1/auth/forgot', { email: 'founder@moomba.test' })).status, 202)
    const t = await owner.post('/api/v1/mail/test')
    assert.equal(t.status, 502)
    assert.match(t.data.error.message, /refused/)
    const resend = await c.post('/api/v1/auth/verify/resend')
    assert.equal(resend.status, 502)
  } finally {
    refuse = false
  }
})
