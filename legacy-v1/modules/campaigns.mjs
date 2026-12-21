import { claude } from './claude.mjs'
import { randomUUID } from 'node:crypto'
const day = 86400000
export function insights(profile) {
  const groups = {}
  for (const p of profile?.posts || []) {
    const g = (groups[p.type] ??= { type: p.type, total: 0, count: 0 })
    g.total += (p.likes || 0) + (p.comments || 0)
    g.count++
  }
  return Object.values(groups)
    .map((g) => ({ ...g, mean: Math.round(g.total / g.count) }))
    .sort((a, b) => b.mean - a.mean)
}
function required(v, n = 150) {
  if (typeof v !== 'string' || !v.trim() || v.length > n)
    throw Error('Check campaign fields')
  return v.trim()
}
export function prepare(s) {
  s.campaigns ??= []
  s.brand ??= { name: s.profile?.name || '', audience: '', voice: '', cta: '' }
  s.activity ??= []
  s.leads ??= []
  s.history ??= []
  s.assets ??= []
  s.paused ??= false
}
export function log(s, event) {
  s.activity.unshift({ time: Date.now(), event })
  s.activity.length = Math.min(s.activity.length, 200)
}
export function record(s) {
  if (!s.profile) return
  const today = new Date().toISOString().slice(0, 10)
  const row = {
    date: today,
    followers: s.profile.followers,
    posts: s.profile.posts.length,
    interactions: insights(s.profile).reduce((n, g) => n + g.total, 0),
  }
  if (s.history.at(-1)?.date === today) s.history.pop()
  s.history.push(row)
  s.history = s.history.slice(-365)
}
export function capture(s, m) {
  if (
    !/\b(price|buy|order|quote|pricing|shipping|cost|book|purchase|demo)\b/i.test(
      m.body,
    )
  )
    return
  const key = m.user || m.name
  const old = s.leads.find((l) => l.key === key)
  if (old) {
    old.body = m.body
    old.time = m.time
    return
  }
  s.leads.unshift({
    id: randomUUID(),
    key,
    name: m.name,
    body: m.body,
    time: m.time,
    stage: 'New',
  })
  log(s, 'Buying enquiry from @' + m.name)
}
function https(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password)
    throw Error('Use a public HTTPS URL')
  return url.href
}
const env = process.env
export function capabilities() {
  return {
    mastodon: Boolean(env.MASTODON_TOKEN && env.MASTODON_SERVER),
    ai: Boolean(env.ANTHROPIC_API_KEY),
  }
}
export async function toot(post) {
  const base = new URL(https(env.MASTODON_SERVER))
  const r = await fetch(base.origin + '/api/v1/statuses', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: 'Bearer ' + env.MASTODON_TOKEN,
      'Content-Type': 'application/json',
      'Idempotency-Key': post.id,
    },
    body: JSON.stringify({ status: post.caption, visibility: 'public' }),
  })
  if (!r.ok) throw Error('Mastodon returned ' + r.status)
  post.remote = (await r.json()).id
  if (!post.remote) throw Error('Verify status on Mastodon')
  return true
}
async function write(brand, c, angles, brief) {
  const { captions } = await claude(
    'Return {"captions":["..."]} with one distinctive caption under 300 characters per angle, in order. Use brand voice, goal and CTA. Use the latest research as creative direction only. No links or fabricated claims.',
    { brand, offer: c.offer, goal: c.goal, angles, research: brief?.findings },
  )
  if (!Array.isArray(captions) || captions.length !== angles.length)
    throw Error('Incomplete text from Claude')
  return captions.map((x) => required(x, 400))
}
export async function manage(s, a) {
  switch (a.op) {
    case 'weekly':
      if (!capabilities().ai) throw Error('Configure Claude first')
      s.weekly = a.enabled
      s.nextReport = s.weekly ? Date.now() + 7 * day : null
      log(
        s,
        s.weekly ? 'Weekly Claude reports enabled' : 'Weekly reports disabled',
      )
      break
    case 'brand': {
      const b = {}
      for (const k of ['name', 'voice', 'audience', 'cta'])
        b[k] = required(a[k])
      s.brand = b
      break
    }
    case 'asset':
      s.assets.unshift({
        id: randomUUID(),
        title: required(a.title),
        type: a.type === 'Reel' ? 'Reel' : 'Photo',
        url: https(a.url),
      })
      break
    case 'forget':
      if (
        s.queue.some(
          (p) =>
            p.url === 'relay:' + a.id &&
            ['Scheduled', 'Draft'].includes(p.status),
        ) ||
        s.editorial?.assets.includes(a.id)
      )
        throw Error('This image is still in use.')
      s.assets = s.assets.filter((x) => x.id !== a.id)
      break
    case 'plan': {
      const b = s.brand,
        count = Number(a.count),
        gap = Number(a.gap),
        start = Date.parse(a.time)
      if (!b.cta) throw Error('Save your brand profile first')
      if (
        !Number.isInteger(count) ||
        count < 1 ||
        count > 14 ||
        ![1, 2, 3, 7].includes(gap) ||
        !(start > Date.now())
      )
        throw Error('Choose a future start, 1–14 posts and a valid interval')
      const c = {
        id: randomUUID(),
        offer: required(a.offer),
        goal: required(a.goal),
        start,
        gap,
        count,
      }
      const channels =
        a.channel === 'Both'
          ? ['Instagram', 'Mastodon']
          : [a.channel === 'Mastodon' ? 'Mastodon' : 'Instagram']
      const formats = insights(s.profile)
      const best = formats[0]?.type === 'VIDEO' ? 'Reel' : 'Photo'
      const angles = Array.from(
        { length: count },
        (_, i) =>
          [
            'Introduction',
            'Question',
            'Use case',
            'Feedback',
            'Reminder',
            'Community',
            'Recap',
          ][i % 7] + (i >= 7 ? ' follow-up' : ''),
      )
      const captions =
        a.writer === 'ai'
          ? await write(b, c, angles, s.brief)
          : angles.map((_, i) => {
              const topic = c.offer
              const hooks = [
                'Meet ' + topic + '.',
                'What would you like to know about ' + topic + '?',
                'Where does ' + topic + ' fit into your day?',
                'Tried ' + topic + '? Tell us what stood out.',
                'Still thinking about ' + topic + '?',
                'Who would you share ' + topic + ' with?',
                'One word for ' + topic + '? We’d love to hear it.',
                'A closer look at ' + topic + '.',
                'What’s your biggest question about ' + topic + '?',
                'How would you use ' + topic + ' this week?',
                'What would you change about ' + topic + '?',
                'A reminder from ' + b.name + ' about ' + topic + '.',
                'Tag a friend who might enjoy ' + topic + '.',
                'What should we cover next about ' + topic + '?',
              ]
              return hooks[i] + '\n\n' + b.cta
            })
      const posts = []
      for (const channel of channels) {
        const media = s.assets.filter((x) => a.assets?.includes(x.id))
        for (let i = 0; i < count; i++) {
          const asset = media[i % media.length]
          let caption = captions[i]
          if (a.link) {
            const url = new URL(https(a.link))
            for (const [k, v] of Object.entries({
              source: channel.toLowerCase(),
              medium: 'social',
              campaign: c.id,
              content: String(i + 1),
            }))
              url.searchParams.set('utm_' + k, v)
            caption += '\n' + url.href
          }
          const text = channel === 'Mastodon'
          posts.push({
            id: randomUUID(),
            campaign: c.id,
            channel,
            caption,
            angle: angles[i],
            time: start + i * gap * day,
            status: 'Draft',
            url: text ? '' : asset?.url || '',
            type: text
              ? 'Text'
              : asset?.type ||
                (i % 2 ? (best === 'Photo' ? 'Reel' : 'Photo') : best),
          })
        }
      }
      s.campaigns.unshift(c)
      s.queue.push(...posts)
      log(s, 'Generated ' + posts.length + ' drafts for ' + c.offer)
      break
    }
    case 'approve': {
      const drafts = s.queue.filter(
        (p) => p.campaign === a.id && p.status === 'Draft',
      )
      if (!a.id || !drafts.length) throw Error('No campaign drafts')
      for (const p of drafts) {
        if (!(p.time > Date.now()))
          throw Error('Edit past dates before approval')
        validatePost(s, p)
      }
      for (const p of drafts) p.status = 'Scheduled'
      log(s, 'Approved ' + drafts.length + ' posts')
      break
    }
    case 'hold':
      if (!a.id) throw Error('Missing campaign')
      for (const p of s.queue)
        if (p.campaign === a.id && p.status === 'Scheduled') p.status = 'Draft'
      log(s, 'Returned scheduled campaign posts to drafts')
      break
    case 'pause':
      s.paused = a.value === 'yes'
      log(s, s.paused ? 'Automation paused' : 'Automation resumed')
      break
    case 'stage': {
      const lead = s.leads.find((l) => l.id === a.id)
      if (!lead || !['New', 'Qualified', 'Won', 'Lost'].includes(a.stage))
        throw Error('Invalid lead')
      const value = Number(a.value || 0)
      if (!Number.isFinite(value) || value < 0) throw Error('Invalid value')
      Object.assign(lead, {
        stage: a.stage,
        value,
        campaign: a.campaign,
        notes: required(a.notes || '—', 500),
      })
      log(s, '@' + lead.name + ' moved to ' + lead.stage)
      break
    }
    default:
      throw Error('Unknown operation')
  }
}
export function validatePost(s, p) {
  if (p.channel === 'Mastodon') {
    if (s.live && !capabilities().mastodon)
      throw Error('Configure Mastodon first')
    if (p.caption.length > 500)
      throw Error('Shorten Mastodon copy to 500 characters')
  } else if (p.url?.startsWith('relay:')) {
    if (p.type !== 'Photo' || !s.assets.some((a) => a.local && a.url === p.url))
      throw Error('Choose a local photo from the library.')
  } else if (s.live) https(p.url)
  if (p.caption.length > 2200) throw Error('Shorten Instagram copy')
}
