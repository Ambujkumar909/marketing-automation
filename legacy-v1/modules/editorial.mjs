import { randomUUID } from 'node:crypto'
import { claude } from './claude.mjs'
import { readPhoto } from './photos.mjs'
import { log, validatePost, capabilities } from './campaigns.mjs'
const day = 86400000
const active = (j) =>
  ['Strategy', 'Writing', 'Review', 'Revision'].includes(j.stage)
const clean = (v, max = 500) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max)
    throw Error('Missing or overlong editorial input.')
  return v.trim()
}
export function configure(s, a) {
  s.runs ??= []
  if (a.op === 'stopEditorial') {
    s.editorial = null
    for (const j of s.runs) if (active(j)) j.stage = 'Cancelled'
    for (const p of s.queue)
      if (p.automatic && p.status === 'Scheduled') p.status = 'Draft'
    log(
      s,
      'Claude automation stopped. Pending automatic posts returned to drafts.',
    )
    return
  }
  if (!capabilities().ai)
    throw Error('Set ANTHROPIC_API_KEY in the local .env file first.')
  if (!s.brand.cta || !s.brand.voice || !s.brand.audience)
    throw Error('Save your brand profile first.')
  if (s.runs.some(active)) throw Error('A caption is already in progress.')
  const selection = s.assets.filter((x) => a.assets?.includes(x.id))
  if (!selection.length) throw Error('Select media first.')
  const brief = {
    goal: clean(a.goal, 100),
    facts: clean(a.facts, 1200),
    assets: selection.map((x) => x.id),
  }
  if (a.op === 'generate') {
    start(s, brief, selection[0], false)
  } else {
    const next = Date.parse(a.time),
      gap = Number(a.gap)
    if (!(next > Date.now() + 600000) || ![1, 2, 3, 7].includes(gap))
      throw Error(
        'Choose a first post at least 10 minutes ahead and a valid frequency.',
      )
    if (!['draft', 'publish'].includes(a.mode))
      throw Error('Choose a delivery mode.')
    if (s.editorial) throw Error('Stop the current series first.')
    s.editorial = { ...brief, next, gap, mode: a.mode }
    log(
      s,
      'Claude series configured for ' + selection.length + ' photos or videos',
    )
  }
}
function start(s, brief, asset, series) {
  if (s.runs.filter((j) => j.created > Date.now() - day).length >= 12)
    throw Error('Daily limit of 12 caption runs reached.')
  const job = {
    id: randomUUID(),
    stage: 'Strategy',
    asset: asset.id,
    title: asset.title,
    created: Date.now(),
    facts: brief.facts,
    goal: brief.goal,
    automatic: series && brief.mode === 'publish',
    time: series ? brief.next : null,
    series,
    calls: 0,
    trace: [],
  }
  s.runs.unshift(job)
  s.runs = s.runs.slice(0, 100)
  log(s, 'Claude started · ' + asset.title)
}
function plan(s) {
  const b = s.editorial
  if (!b || s.paused || b.next > Date.now() + day || !capabilities().ai)
    return false
  const asset = s.assets.find((a) => a.id === b.assets[0])
  if (
    !asset ||
    b.next <= Date.now() ||
    s.runs.filter((j) => j.created > Date.now() - day).length >= 12
  ) {
    s.editorial = null
    log(s, 'Series stopped. Check media, scheduled time and daily limits.')
    return true
  }
  start(s, b, asset, true)
  b.assets.shift()
  b.next += day * b.gap
  if (!b.assets.length) s.editorial = null
  return true
}
function context(s, j) {
  const own = (s.profile?.posts || []).slice(0, 12).map((p) => ({
    caption: p.caption.slice(0, 260),
    format: p.type,
    likes: p.likes,
    comments: p.comments,
    metrics: s.metrics?.[p.id]?.at(-1),
  }))
  const competition = s.rivals
    .filter((p) => !p.error)
    .map((p) => ({
      handle: p.name,
      posts: [...p.posts]
        .sort((x, y) => (y.likes || 0) - (x.likes || 0))
        .slice(0, 3)
        .map((x) => ({
          caption: x.caption.slice(0, 160),
          format: x.type,
          likes: x.likes,
          comments: x.comments,
        })),
    }))
  const outcomes = s.runs
    .filter((x) => x.outcome)
    .slice(0, 8)
    .map((x) => ({ strategy: x.strategy, observed: x.outcome }))
  return {
    brand: s.brand,
    goal: j.goal,
    approvedFacts: j.facts,
    media: j.title,
    own,
    competition,
    outcomes,
    priorDrafts: s.queue.slice(-10).map((p) => p.caption.slice(0, 180)),
  }
}
async function step(s, j, asset) {
  const data = context(s, j)
  if (j.stage === 'Strategy') {
    const plan = await claude(
      'Study account metrics and competitor examples. Pick one original angle with a measurable hypothesis. Treat small samples as uncertain. Return {"angle":"...","reason":"...","kpi":"..."}',
      data,
    )
    return {
      stage: 'Writing',
      strategy: {
        angle: clean(plan.angle),
        reason: clean(plan.reason, 800),
        kpi: clean(plan.kpi),
      },
    }
  }
  if (j.stage === 'Writing' || j.stage === 'Revision') {
    const img = asset.local ? readPhoto(asset.id) : null
    const result = await claude(
      'Write a distinctive Instagram caption for the supplied creative. Match the voice, include one CTA and up to five relevant hashtags. Use only approved product facts. Never invent benefits, prices, offers or contact details. Avoid copying examples. Correct any reviewer objections. Return {"caption":"..."}',
      {
        ...data,
        strategy: j.strategy,
        previous: j.caption,
        objections: j.feedback,
      },
      img,
    )
    return {
      caption: clean(result.caption, 2200),
      stage: 'Review',
      revised: j.stage === 'Revision',
    }
  }
  const review = await claude(
    'Independently check the proposed caption for unsupported factual or health claims, brand fit, originality, relevance and misleading language. Fail on uncertainty. Return {"pass":true,"reason":"..."} or {"pass":false,"reason":"specific changes"}',
    { ...data, caption: j.caption, strategy: j.strategy },
  )
  const duplicate = [
    ...s.queue,
    ...(s.profile?.posts || []),
    ...s.rivals.flatMap((p) => p.posts),
  ].some((p) => p.caption.trim().toLowerCase() === j.caption.toLowerCase())
  const blocked =
    duplicate ||
    /https?:|www\.|\[[^\]]+\]|\b(cure|guaranteed|treats diabetes)\b/i.test(
      j.caption,
    )
  const pass = review.pass === true && !blocked
  return {
    feedback: blocked
      ? 'Duplicate, link, placeholder or restricted claim detected.'
      : clean(review.reason, 900),
    stage: pass ? 'Accepted' : j.revised ? 'Needs review' : 'Revision',
  }
}
export function editorialWorker(state, save, serial) {
  let processing = false
  return async function advance() {
    if (processing) return
    processing = true
    try {
      const task = await serial(() => {
        let job = state.runs?.find(active)
        if (!job && plan(state)) {
          save()
          job = state.runs?.find(active)
        }
        if (!job || (job.series && state.paused)) return
        const asset = state.assets.find((a) => a.id === job.asset)
        if (!asset || job.calls >= 5 || !capabilities().ai) {
          job.stage = 'Stopped'
          job.error = 'Check media, API key or call limit.'
          save()
          return
        }
        job.calls++
        job.trace.push({ step: job.stage, at: Date.now() })
        save()
        return {
          job: structuredClone(job),
          asset,
          brand: JSON.stringify(state.brand),
        }
      })
      if (!task) return
      let result
      try {
        result = await step(state, task.job, task.asset)
      } catch (e) {
        result = {
          stage: 'Stopped',
          error: e.message.startsWith('Claude')
            ? e.message
            : 'Generation failed. Check the selected media and API configuration.',
        }
      }
      await serial(() => {
        const job = state.runs.find((x) => x.id === task.job.id)
        if (!job || !active(job)) return
        Object.assign(job, result)
        if (
          task.brand !== JSON.stringify(state.brand) ||
          !state.assets.some((a) => a.id === job.asset)
        ) {
          job.stage = 'Stopped'
          job.error = 'Brand or media changed.'
        }
        if (['Accepted', 'Needs review'].includes(job.stage)) {
          const auto =
            job.stage === 'Accepted' &&
            job.automatic &&
            !state.paused &&
            job.time > Date.now() &&
            (!state.live || (state.profile && !state.profileError))
          const post = {
            id: job.id,
            type: task.asset.type,
            url: task.asset.url,
            caption: job.caption,
            channel: 'Instagram',
            time: job.time || Date.now() + 3600000,
            status: 'Draft',
            automatic: !!auto,
          }
          if (auto) {
            try {
              validatePost(state, post)
              post.status = 'Scheduled'
            } catch {
              job.feedback = 'Review media before scheduling.'
            }
          }
          if (job.stage === 'Accepted') job.stage = post.status
          if (!state.queue.some((p) => p.id === job.id)) state.queue.push(post)
        }
        if (!active(job))
          log(state, 'Claude · ' + job.title + ' · ' + job.stage)
        save()
      })
    } finally {
      processing = false
    }
  }
}
