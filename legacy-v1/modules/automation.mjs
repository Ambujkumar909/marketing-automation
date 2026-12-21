import { randomUUID } from 'node:crypto'
import { analyze } from './claude.mjs'
import { configure, editorialWorker } from './editorial.mjs'
import { publishPhoto } from './photos.mjs'
export function deliveryHints(queue, posts) {
  const used = new Set(queue.map((p) => p.remote).filter(Boolean))
  const candidates = new Map()
  for (const p of queue) {
    if (
      !['Review', 'Verify on platform'].includes(p.status) ||
      p.channel === 'Mastodon'
    )
      continue
    delete p.possiblePost
    const hits = posts.filter(
      (m) =>
        m.id &&
        !used.has(m.id) &&
        m.type === (p.type === 'Reel' ? 'VIDEO' : 'IMAGE') &&
        m.caption === p.caption &&
        m.time >= p.attemptedAt - 1000 &&
        m.time <= p.attemptedAt + 1800000 &&
        /^https:\/\/www\.instagram\.com\/(p|reel)\/[\w-]+\/?$/.test(m.url),
    )
    for (const m of hits) {
      if (candidates.has(m.id) || hits.length > 1) candidates.set(m.id, null)
      else candidates.set(m.id, { p, url: m.url })
    }
  }
  for (const hit of candidates.values()) if (hit) hit.p.possiblePost = hit.url
}
import {
  capture,
  record,
  log,
  toot,
  capabilities,
  validatePost,
  manage,
} from './campaigns.mjs'
export function automation({
  state,
  live,
  provider,
  save,
  sample,
  env,
  research,
}) {
  const hour = 3600000
  function str(s, max = 1000) {
    if (typeof s !== 'string' || !s.trim() || s.length > max)
      throw Error('Check required fields and length')
    return s.trim()
  }
  async function reply(m, body) {
    if (
      !m ||
      m.reply ||
      m.answered ||
      m.attempt ||
      !Number.isFinite(m.time) ||
      m.time > Date.now() ||
      Date.now() - m.time >= 24 * hour
    )
      throw Error('Reply unavailable or older than 24 hours')
    m.attempt = true
    save()
    await provider?.reply(m, body)
    m.reply = body
    if (m.user)
      for (const related of state.messages) {
        if (
          related.user === m.user &&
          related.time <= m.time &&
          !related.attempt
        )
          related.answered = true
      }
    log(state, 'Replied to @' + m.name)
    save()
  }
  async function sync() {
    if (!live) return
    try {
      state.profile = await provider.profile()
      deliveryHints(state.queue, state.profile.posts)
      record(state)
      delete state.profileError
    } catch (e) {
      state.profileError = e.message
    }
    for (const handle of state.seedHandles || []) {
      if (!state.rivals.some((r) => r.name === handle))
        state.rivals.push({ name: handle, posts: [], updated: Date.now() })
    }
    state.seedHandles = []
    if (env.REPORTS === 'on' && state.profile && !state.profileError) {
      const warnings = new Set()
      state.comments ??= []
      state.metrics ??= {}
      for (const p of state.profile.posts.filter((p) => p.id).slice(0, 6)) {
        try {
          const values = await provider.insights(p.id)
          const run = state.runs?.find((j) =>
            state.queue.some(
              (post) => post.id === j.id && post.remote === p.id,
            ),
          )
          if (run && !run.outcome && Date.now() - p.time >= 86400000) {
            run.outcome = {
              ageHours: Math.floor((Date.now() - p.time) / 3600000),
              ...values,
            }
            log(state, 'First performance check · ' + run.title)
          }
          const series = (state.metrics[p.id] ??= [])
          const day = new Date().toISOString().slice(0, 10)
          if (series.at(-1)?.day === day) series.pop()
          series.push({ day, ...values })
          if (series.length > 90) series.shift()
        } catch (e) {
          warnings.add('Insights · ' + e.message)
        }
        try {
          const comments = await provider.comments(p.id)
          for (const comment of comments) {
            const known = state.comments.find((c) => c.id === comment.id)
            if (known) Object.assign(known, comment)
            else state.comments.push(comment)
          }
        } catch (e) {
          warnings.add('Comments · ' + e.message)
        }
      }
      state.comments.sort((a, b) => b.time - a.time)
      state.reportError = [...warnings].join(' ')
    }
    for (let i = 0; i < state.rivals.length; i += 3) {
      await Promise.all(
        state.rivals.slice(i, i + 3).map(async (r) => {
          try {
            Object.assign(r, await provider.profile(r.name))
            delete r.error
          } catch (e) {
            r.error = e.message
          }
        }),
      )
    }
    if (env.INBOX === 'on') {
      try {
        const batch = await provider.inbox()
        for (const m of batch.reverse()) {
          const existing = state.messages.find((x) => x.id === m.id)
          if (existing) {
            if (m.answered) existing.answered = true
            continue
          }
          state.messages.unshift(m)
          capture(state, m)
          const rule = state.rules.find(
            (r) =>
              m.time >= r.created && m.body.toLowerCase().includes(r.keyword),
          )
          if (
            !state.paused &&
            m.latest &&
            !m.answered &&
            rule &&
            Date.now() - m.time < hour &&
            !state.messages.some(
              (x) =>
                x.user === m.user &&
                x.attempt &&
                Date.now() - x.time < 24 * hour,
            )
          ) {
            try {
              await reply(m, rule.body)
            } catch {
              m.failed = true
            }
          }
        }
        delete state.inboxError
      } catch (e) {
        state.inboxError = e.message
      }
    }
    save()
  }
  async function tick() {
    if (state.paused) return
    for (const p of state.queue) {
      if (p.status !== 'Scheduled' || p.time > Date.now()) continue
      p.status = 'Publishing'
      p.attemptedAt = Date.now()
      save()
      try {
        p.status =
          !live ||
          (await (p.channel === 'Mastodon'
            ? toot(p)
            : publishPhoto(provider, p, save)))
            ? 'Published'
            : 'Scheduled'
        if (p.status === 'Published') {
          p.published = Date.now()
          const job = state.runs?.find((j) => j.id === p.id)
          if (job) job.stage = 'Published'
          log(
            state,
            'Published on ' +
              (p.channel || 'Instagram') +
              ' · ' +
              p.caption.slice(0, 50),
          )
        }
      } catch (e) {
        p.status = 'Review'
        p.error = e.message
        const job = state.runs?.find((j) => j.id === p.id)
        if (job) {
          job.stage = 'Delivery review'
          job.error = e.message
        }
      }
      save()
    }
  }
  async function intelligence() {
    const input = {
      brand: state.brand,
      profile: state.profile,
      rivals: state.rivals,
      research: research(),
    }
    await analyze(input)
    state.brief = input.brief
    log(state, 'Claude intelligence report ready')
  }
  async function weekly() {
    if (
      !state.weekly ||
      state.paused ||
      !capabilities().ai ||
      Date.now() < state.nextReport
    )
      return
    state.nextReport = Date.now() + 168 * hour
    save()
    try {
      await intelligence()
    } catch (e) {
      log(state, 'Weekly brief failed · ' + e.message)
    }
    save()
  }
  async function action(a) {
    switch (a.op) {
      case 'generate':
      case 'editorial':
      case 'stopEditorial':
        configure(state, a)
        break
      case 'analyze':
        await intelligence()
        break
      case 'post': {
        if (a.immediate && (a.draft || state.paused))
          throw Error('Resume automation before publishing now.')
        const time = a.immediate ? Date.now() : Date.parse(a.time)
        if (!a.draft && !a.immediate && !(time > Date.now()))
          throw Error('Choose a future time or select Publish now.')
        const old = state.queue.find(
          (p) =>
            p.id === a.id &&
            ['Draft', 'Scheduled'].includes(p.status) &&
            !p.container,
        )
        if (a.id && !old) throw Error('Draft unavailable')
        const p = {
          id: a.id || randomUUID(),
          caption: str(a.caption, 2200),
          type: a.type === 'Reel' ? 'Reel' : 'Photo',
          url: String(a.url || ''),
          time,
          status: a.draft ? 'Draft' : 'Scheduled',
        }
        p.channel = a.channel === 'Mastodon' ? 'Mastodon' : 'Instagram'
        if (p.channel === 'Mastodon') {
          p.type = 'Text'
          p.url = ''
        }
        if (!a.draft) validatePost(state, p)
        if (old) Object.assign(old, p)
        else state.queue.push(p)
        log(state, p.status + ' · ' + p.caption.slice(0, 55))
        break
      }
      case 'cancel':
        state.queue = state.queue.filter(
          (p) => p.id !== a.id || p.status === 'Published',
        )
        break
      case 'track': {
        const name = str(a.name, 31).replace(/^@/, '').toLowerCase()
        if (
          !/^[a-z0-9._]{1,30}$/.test(name) ||
          state.rivals.some((r) => r.name === name) ||
          state.rivals.length >= 10
        )
          throw Error('Choose a unique handle (10 maximum)')
        state.rivals.push(
          live
            ? await provider.profile(name)
            : sample(name, state.rivals.length + 1),
        )
        break
      }
      case 'remove':
        state.rivals = state.rivals.filter((r) => r.name !== a.name)
        break
      case 'rule':
        state.rules.push({
          id: randomUUID(),
          created: Date.now(),
          keyword: str(a.keyword, 80).toLowerCase(),
          body: str(a.body),
        })
        break
      case 'disable':
        state.rules = state.rules.filter((r) => r.id !== a.id)
        break
      case 'commentReply': {
        const comment = state.comments?.find((c) => c.id === a.id)
        if (
          !live ||
          !comment ||
          comment.attempt ||
          comment.reply ||
          state.paused
        )
          throw Error(
            'Check automation status and comment availability before replying.',
          )
        const message = str(a.body)
        comment.attempt = true
        save()
        comment.remote = await provider.commentReply(comment.id, message)
        comment.reply = message
        log(state, 'Public reply to @' + comment.name)
        break
      }
      case 'reply':
        if (live && state.paused)
          throw Error('Resume automation before sending a live reply.')
        await reply(
          state.messages.find((m) => m.id === a.id),
          str(a.body),
        )
        break
      case 'simulate': {
        if (live) throw Error('Demo only')
        const m = {
          id: randomUUID(),
          time: Date.now(),
          name: 'visitor',
          body: str(a.body),
        }
        state.messages.unshift(m)
        const rule = state.rules.find((r) =>
          m.body.toLowerCase().includes(r.keyword),
        )
        capture(state, m)
        if (rule && !state.paused) await reply(m, rule.body)
        break
      }
      case 'sync':
        await sync()
        break
      default:
        await manage(state, a)
    }
    save()
    await tick()
  }
  let chain = Promise.resolve()
  function serial(fn) {
    const job = chain.then(fn)
    chain = job.catch(() => {})
    return job
  }

  const running = new Set()
  function schedule(task, interval) {
    const run = () => {
      if (running.has(task)) return
      running.add(task)
      serial(task)
        .catch((e) =>
          console.error('Worker error', task.name, e.code || e.name),
        )
        .finally(() => running.delete(task))
    }
    run()
    return setInterval(run, interval)
  }
  function start() {
    const timers = [schedule(tick, 15000)]
    const advance = editorialWorker(state, save, serial)
    timers.push(
      setInterval(() => {
        if (
          state.editorial ||
          state.runs?.some((j) =>
            ['Strategy', 'Writing', 'Review', 'Revision'].includes(j.stage),
          )
        )
          advance().catch((e) => console.error('Editorial worker', e.name))
      }, 3000),
    )
    if (live) timers.push(schedule(sync, 300000))
    timers.push(schedule(weekly, 60000))
    return () => {
      timers.forEach(clearInterval)
      return chain
    }
  }
  return {
    start,
    submit: (body, guard) =>
      serial(async () => {
        if (!guard()) return false
        await action(body)
        return true
      }),
  }
}
