import nodemailer from 'nodemailer'
import { config } from './config.mjs'

const transport = config.smtp ? nodemailer.createTransport(config.smtp) : null
export const mailEnabled = Boolean(transport)

// Without SMTP the link is written to the server log so an operator can pass it on.
export async function sendMail(to, subject, text) {
  if (!transport) {
    console.log(JSON.stringify({ level: 'notice', mail: { to, subject, text } }))
    return
  }
  await transport.sendMail({ from: config.mailFrom, to, subject, text })
}

export const link = (path) => new URL(path, config.publicUrl).href
