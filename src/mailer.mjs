import nodemailer from 'nodemailer'
import { config } from './config.mjs'

const transport = config.smtp ? nodemailer.createTransport(config.smtp, { from: config.mailFrom }) : null
export const mailEnabled = Boolean(transport)

// Without SMTP the link is written to the server log so an operator can pass it on.
export async function sendMail(to, subject, text) {
  if (!transport) {
    console.log(JSON.stringify({ level: 'notice', mail: { to, subject, text } }))
    return
  }
  await transport.sendMail({ from: config.mailFrom, to, subject, text })
}

// For flows that must not fail because email is down (sign-up, password reset): log and carry on.
export async function trySendMail(to, subject, text) {
  try {
    await sendMail(to, subject, text)
    return true
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', task: 'mail', subject, error: e?.message }))
    return false
  }
}

// Checks the SMTP connection and login once at startup, so a wrong SMTP_URL shows in the log.
export async function verifyMail() {
  if (!transport) return { enabled: false }
  try {
    await transport.verify()
    console.log(JSON.stringify({ level: 'info', msg: 'SMTP connection verified', from: config.mailFrom }))
    return { enabled: true, ok: true }
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'SMTP check failed: invitation and reset emails will not arrive', error: e?.message }))
    return { enabled: true, ok: false, error: e?.message }
  }
}

export const link = (path) => new URL(path, config.publicUrl).href
