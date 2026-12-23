// Autopilot's round, every half minute per workspace: follow each planned post to its end, stop when things
// go wrong and start again when that is safe, and fill the free places up to tomorrow night. Nothing here
// waits for a model or the network inside a transaction: pictures are made by the creative job, publishing by
// the publisher, and a post in doubt is looked up on its own (settleUncertain).
//
// Every ending is automatic. A picture that fails is tried again with other words and photos, then left out.
// A post that is late, refused or in doubt is left out. A place is never filled twice.
import { system, tenant } from '../../db.mjs'
import { audit } from '../audit.mjs'
import { postChecks } from '../automation/checks.mjs'
import { withDefaults } from '../automation/policy.mjs'
import { studio, startCreative } from '../creative/flow.mjs'
import { shortlist, label } from '../creative/pick.mjs'
import { loadPlaybook, savePlan, slotWords, whyLines } from '../intel/learn.mjs'
import { loadGaps } from '../intel/gaps.mjs'
import { loadTrends } from '../intel/trends.mjs'
import { DIMS, seeded } from '../intel/playbook.mjs'
import { localDay } from '../intel/calendar.mjs'
import { MOMENTS } from './lines.mjs'
import { allowed, compose, refusal, slotsFor } from './words.mjs'
import { RULES, TRIP_TEXT, addDays, freePlaces, resumeAt, themeArms, verdict, writeRecipe } from './plan.mjs'

const MIN = 60_000
const DAY = 86400_000

export async function loadState(tx) {
  const [s] = await tx`select a.*, o.paused, o.timezone, o.calendar_post_hour from autopilot a join orgs o on o.id = a.org_id`
  const [p] = await tx`select * from automation_policies where action = 'autopilot'`
  return s ? { ...s, policy: withDefaults('autopilot', p || { mode: 'off' }) } : null
}
const LOCK = 'autopilot:'
/** For the switch and the stop: waits for a round in progress, so none can add a post after they are done. */
export const holdRounds = (tx, orgId) => tx`select pg_advisory_xact_lock(hashtext(${LOCK + orgId}))`
const logRun = (tx, orgId, refId, outcome, reason, hash, now) =>
  tx`insert into automation_runs ${tx({ org_id: orgId, action: 'autopilot', ref_id: refId, outcome, reason: String(reason || '').slice(0, 500), policy_hash: hash, created_at: now })}`

/** Ends a place without a post. The post goes only while it cannot be on its way out. Returns whether it ended. */
async function drop(tx, orgId, row, kind, reason, now) {
  if (row.post_id) {
    // Compared as text: a server that has just made its database does not know the type's array yet.
    const gone = await tx`delete from posts where id = ${row.post_id} and source = 'autopilot' and status::text = any(${kind === 'unconfirmed' ? ['needs_review'] : ['draft', 'pending_approval', 'scheduled', 'failed']}) returning id`
    if (!gone.length && (await tx`select 1 from posts where id = ${row.post_id}`).length) return false
  }
  await tx`update autopilot_posts set status = 'dropped', kind = ${kind}, reason = ${String(reason).slice(0, 500)}, post_id = null, updated_at = ${now} where day = ${row.day}::date and n = ${row.n}`
  if (row.post_id) await logRun(tx, orgId, row.post_id, 'skipped', reason, row.policy_hash, now)
  return true
}

/**
 * Drops everything not published yet: the switch went off, or was signed again. A post on its way out is left to
 * end. The places are free again, since nothing went out for them: a change of settings costs no day of posts.
 */
export async function clearQueue(tx, orgId, reason, now = new Date()) {
  await tx`update autopilot_posts a set status = case when p.source = 'autopilot' then 'published' else 'taken' end, updated_at = ${now} from posts p
    where p.id = a.post_id and a.status in ('making','scheduled') and (p.source <> 'autopilot' or p.status = 'published')`
  const rows = await tx`select *, day::text as day from autopilot_posts where status in ('making','scheduled') order by autopilot_posts.day, n for update`
  let n = 0
  for (const r of rows)
    if (await drop(tx, orgId, r, 'stopped', reason, now)) {
      await tx`delete from autopilot_posts where day = ${r.day}::date and n = ${r.n}`
      n++
    }
  return n
}

/** Why nothing can be planned right now, or null. */
async function idleReason(tx, s, { ai, renderer }) {
  if (s.paused) return 'The workspace is paused.'
  if (s.policy.breaker_tripped_at) return s.policy.breaker_reason
  const [ch] = await tx`select status, last_error from channels where platform = 'instagram' and status <> 'disconnected' order by (status = 'active') desc, created_at limit 1`
  if (!ch) return 'Connect your Instagram account under Channels.'
  if (ch.status !== 'active') return `Instagram needs reconnecting. ${ch.last_error || ''}`.trim()
  if (!ai) return 'AI features are turned off on this server, so finished pictures cannot be checked.'
  if (!renderer) return 'The picture maker is not running on this server.'
  return null
}

const recipes = (tx) => tx`select recipe, policy_hash from autopilot_posts where status <> 'dropped' or kind in ('unconfirmed') order by scheduled_at desc limit 200`

/** Words and up to three designs for one place, or a reason why there are none. */
function design({ signed, off, studioData, playbook, arms, history, results, captions, at, timeZone, festival, carousel, plain, normal, skipProduct = null, now }) {
  const lines = allowed(signed, off)
  // The names as signed, the photos and colours as they are now.
  const live = studioData.products.filter((p) => p.active !== false)
  let products = signed.products.flatMap((x) => { const p = live.find((y) => y.id === x.id); return p ? [{ ...p, name: x.name, flavour: x.flavour }] : [] })
  if (skipProduct && products.length > 1) products = products.filter((p) => p.id !== skipProduct)
  let why = 'No product you signed for has a usable photo yet.'
  // The product shown longest ago first; the next one when this one has nothing to draw.
  for (const product of [...products].sort((a, b) => (+a.lastUsed || 0) - (+b.lastUsed || 0) || a.id.localeCompare(b.id))) {
    for (let i = 0; i < 6; i++) {
      const written = festival ? { recipe: { product: product.id, festival }, picks: {} } : writeRecipe({ lines, product, at, timeZone, playbook, arms, history, results, normal, plain })
      if (!written) { why = 'No signed line suits this time of day.'; break }
      const made = compose(signed, written.recipe)
      if (captions.has(made.caption)) { why = 'Every line that fits was used lately.'; continue }
      const medium = made.medium || (carousel && !plain ? 'carousel' : 'photo')
      const pick = shortlist({ ...studioData, products, want: { medium, productId: product.id, question: /[?？]$/.test(made.words.hook) }, n: 12, seed: Math.floor(Math.abs(normal()) * 1e6), now })
      if (pick.reason) { why = pick.reason; break }
      const options = pick.options.map((o) => ({ ...o, slots: slotsFor(o.template, made.words) })).filter((o) => o.slots)
      if (!options.length) { why = `${label(product)} needs another photo for these words.`; continue }
      // Three different designs first, then the same with other photos.
      const seen = new Set()
      const first = options.filter((o) => !seen.has(o.template) && seen.add(o.template))
      const concepts = [...first, ...options.filter((o) => !first.includes(o))].slice(0, 3)
      return { ...written, ...made, concepts, product }
    }
  }
  return { reason: why }
}

/** The plan kept with the post, in the shape the learning and the pages read. */
function planOf(d, { at, day, playbookRules, labels }) {
  const theme = d.recipe.festival ? 'festival' : d.picks.theme.value
  const carousel = d.concepts[0].template === 'carousel-4'
  const arm = (a) => (a ? { value: a.value, lift: a.lift ?? 1, own: a.own ?? 0, competitor: a.competitor ?? 0, fixed: false } : null)
  const picks = { theme: d.picks.theme ? arm(d.picks.theme) : { value: theme, lift: 1, own: 0, competitor: 0, fixed: true }, format: { value: carousel ? 'carousel' : 'static', lift: 1, own: 0, competitor: 0, fixed: true }, hook: arm(d.picks.hook), slot: arm(d.picks.slot) }
  const known = DIMS.map((k) => d.picks[k]).filter((a) => a && (a.own || a.competitor))
  const predicted = known.length ? +Math.exp(known.reduce((s, a) => s + a.mean, 0) / known.length).toFixed(2) : null
  const why = whyLines({ ...d.picks, ...(d.picks.theme ? {} : { theme: { ...picks.theme } }) }, { labels, halfLife: playbookRules?.halfLife })
  if (d.picks.theme?.rising) why.push('This theme is rising among competitors.')
  if (d.picks.theme?.gap) why.push('Competitors do well with this theme and you rarely post it.')
  if (d.recipe.moment) why.push(`Moment: ${MOMENTS[d.recipe.moment].label.toLowerCase()}.`)
  return {
    predicted, problems: [],
    plan: { theme, format: picks.format.value, hook: picks.hook?.value ?? null, slot: picks.slot?.value ?? null, predicted, day, themeLabel: labels[theme] || theme, medium: carousel ? 'carousel' : 'photo', time: picks.slot ? slotWords(picks.slot.value) : null, range: null, why, brief: { hookLine: d.words.hook, cta: d.words.cta ?? null, visual: null, beats: [] }, picks, evidence: [], ads: [], moment: d.recipe.moment ?? null, at: at.toISOString() },
  }
}

/** Puts a design on the post and queues its drawing. No model writes anything: the words are there already. */
async function start(tx, orgId, postId, d) {
  const id = await startCreative(tx, orgId, postId, { productId: d.product.id, medium: d.concepts[0].template === 'carousel-4' ? 'carousel' : 'photo' })
  await tx`update creatives set concepts = ${tx.json(d.concepts)}, step = 'drawing', report = '{}' where id = ${id}`
}

/**
 * One round. seed makes choices repeatable in tests. Returns what happened; notify(kind, reason, resume)
 * is called after a stop.
 */
export async function runAutopilot(sql, orgId, { now = new Date(), seed = null, ai = true, renderer = true, limit = 2200, notify } = {}) {
  const events = []
  const out = await tenant(sql, orgId, async (tx) => {
    // One round at a time per workspace, across servers.
    const [{ mine }] = await tx`select pg_try_advisory_xact_lock(hashtext(${LOCK + orgId})) mine`
    if (!mine) return { busy: true }
    const s = await loadState(tx)
    if (!s) return { off: true }
    if (s.policy.mode !== 'auto' || !s.signed) {
      const cleared = await clearQueue(tx, orgId, 'Autopilot was switched off.', now)
      return { off: true, cleared }
    }
    const hash = s.policy.policy_hash
    const r = { planned: 0, scheduled: 0, published: 0, dropped: 0, retried: 0, tripped: null }
    const normal = seeded(seed ?? Math.floor(+now / 1000) ^ parseInt(orgId.slice(0, 8), 16))

    // A stop that may end by itself has waited long enough.
    if (s.policy.breaker_tripped_at && s.resume_at && s.resume_at <= now) {
      await tx`update automation_policies set breaker_tripped_at = null, breaker_reason = null, updated_at = ${now} where action = 'autopilot'`
      await tx`update autopilot set resume_at = null, resumed_at = ${now}, trip_kind = null, updated_at = ${now}`
      events.push({ action: 'autopilot.resumed', meta: { after: s.trip_kind } })
      Object.assign(s, { resume_at: null, resumed_at: now, trip_kind: null })
      Object.assign(s.policy, { breaker_tripped_at: null, breaker_reason: null })
    }

    // The same for comment replies: their only stop is failed sending. Three times a week, then a person looks.
    const again = s.trips.filter((t) => t.kind === 'replies' && now - new Date(t.at) < 7 * DAY).length
    if (again < 3) {
      const [back] = await tx`update automation_policies set breaker_tripped_at = null, breaker_reason = null, updated_at = ${now} where action = 'comment_reply' and mode = 'auto' and breaker_tripped_at < ${new Date(now - 6 * 3600_000)} returning action`
      if (back) {
        s.trips = [{ kind: 'replies', at: now.toISOString() }, ...s.trips].slice(0, 20)
        await tx`update autopilot set trips = ${tx.json(s.trips)}`
        events.push({ action: 'autopilot.resumed', meta: { after: 'replies' } })
      }
    }

    // Loaded at most once a round, and only when something has to be written.
    let kit = null
    const tools = async () => {
      if (kit) return kit
      const { playbook, rules } = await loadPlaybook(tx, { now, timeZone: s.timezone })
      const cats = await tx`select slug, label from categories where facet = 'theme'`
      const trends = await loadTrends(tx, { now, timeZone: s.timezone })
      const gaps = await loadGaps(tx, { now })
      const rising = trends.themes.filter((t) => t.side === 'competitor' && ['new', 'rising'].includes(t.direction)).map((t) => t.value)
      const wide = gaps.themes.filter((g) => g.enough && g.gap > 1).map((g) => g.slug)
      const lines = allowed(s.signed, s.off_lines)
      const themes = [...new Set(Object.keys(lines.moments).map((m) => MOMENTS[m].theme))]
      const captions = new Set((await tx`select caption from posts where coalesce(published_at, scheduled_at, created_at) > ${new Date(now - 60 * DAY)}`).map((x) => x.caption))
      return (kit = {
        signed: s.signed, off: s.off_lines, studioData: await studio(tx, { now }), playbook, rules, arms: themeArms(playbook, themes, { rising, gaps: wide }),
        labels: Object.fromEntries(cats.map((c) => [c.slug, c.label])),
        history: (await recipes(tx)).map((x) => x.recipe), captions, timeZone: s.timezone, normal, now,
        results: await tx`select pp.plan->>'moment' moment, pp.outcome::float outcome from post_plans pp where pp.outcome is not null and pp.plan->>'moment' is not null order by pp.settled_at desc limit 200`,
      })
    }
    const running = !s.paused && !s.policy.breaker_tripped_at

    // ---------- Follow what is planned ----------
    const rows = await tx`select *, day::text as day from autopilot_posts where status in ('making','scheduled') order by scheduled_at for update`
    for (const row of rows) {
      const end = async (kind, reason) => { if (await drop(tx, orgId, row, kind, reason, now)) { r.dropped++; events.push({ action: 'autopilot.left_out', target: row.post_id, meta: { day: row.day, kind, reason: String(reason).slice(0, 200) } }) } }
      const [p] = row.post_id ? await tx`select * from posts where id = ${row.post_id} for update` : []
      if (!p) { await end('person', 'The post was deleted.'); continue }
      if (p.source !== 'autopilot') {
        await tx`update autopilot_posts set status = 'taken', updated_at = ${now} where day = ${row.day}::date and n = ${row.n}`
        continue
      }
      if (p.status === 'published') {
        await tx`update autopilot_posts set status = 'published', updated_at = ${now} where day = ${row.day}::date and n = ${row.n}`
        r.published++
        continue
      }
      if (p.status === 'publishing' || p.status === 'needs_review') continue // the publisher, or settleUncertain
      const late = now - row.scheduled_at > RULES.graceMs

      if (p.status === 'failed') {
        // Nothing reached Instagram, so the same post may be tried again, for as long as it is on time.
        const wait = 10 * MIN * 2 ** Math.max(0, p.attempts - 1)
        if (late || p.attempts >= 4 || +now + wait - row.scheduled_at > RULES.graceMs) await end('publish', p.error || 'Publishing failed.')
        else if (running) {
          await tx`update posts set status = 'scheduled', retry_at = ${new Date(+now + wait)}, error = null, version = version + 1, updated_at = ${now} where id = ${p.id} and status = 'failed'`
          r.retried++
        }
        continue
      }
      if (p.status === 'scheduled') {
        if (late) await (p.attempts ? end('publish', 'It could not be published within two hours of its time.') : end('late', 'It could not go out on time: Relay was off, paused or not connected.'))
        continue
      }
      // Being made.
      const [c] = await tx`select * from creatives where post_id = ${p.id}`
      if (late) { await end('late', c?.error || 'The picture was not ready in time.'); continue }
      if (c?.status === 'queued' || !running) continue
      let why
      if (c?.status === 'ready' && row.policy_hash === hash) {
        const concept = c.concepts[c.chosen]
        why = refusal({ signed: s.signed, off: s.off_lines, recipe: row.recipe, caption: p.caption, concept, productId: c.product_id })
        if (!why) {
          // The older checks as a second pair of eyes. They cannot be the only one: they miss hints.
          const captions = (await tx`select caption from media where account_kind = 'competitor' and published_at > ${new Date(now - 90 * DAY)} and length(caption) > 40`).map((x) => x.caption)
          const alts = await tx`select alt_text from assets where id = ${p.asset_id} or id in (select asset_id from post_assets where post_id = ${p.id})`
          const k = postChecks({ caption: p.caption, picture: [...Object.values(concept.slots), ...alts.map((x) => x.alt_text)].join('\n'), limit, brand: { cta: s.signed.cta }, competitorCaptions: captions })
          why = !k.pass ? k.problems.join(' ') : !alts.length ? 'The picture is missing.' : null
        }
        if (!why) {
          await tx`update posts set status = 'scheduled', review_note = null, version = version + 1, updated_at = ${now} where id = ${p.id}`
          await tx`update autopilot_posts set status = 'scheduled', updated_at = ${now} where day = ${row.day}::date and n = ${row.n}`
          await logRun(tx, orgId, p.id, 'done', 'signed lines', hash, now)
          events.push({ action: 'autopilot.scheduled', target: p.id, meta: { policy: hash, day: row.day, product: label(s.signed.products.find((x) => x.id === row.recipe.product)), template: concept.template } })
          r.scheduled++
          continue
        }
      } else if (c?.status === 'failed' && c.report?.service) {
        // The picture maker or the AI was away: the same picture again, until the post would be late.
        if (now - c.updated_at >= 10 * MIN) {
          const { concepts, product_id, medium } = c
          await start(tx, orgId, p.id, { concepts, product: { id: product_id }, medium })
          r.retried++
        }
        continue
      } else why = c?.status === 'held' ? c.problems.join(' ') : c?.error || 'The picture was not made.'
      const tries = row.tries + 1
      if (tries >= RULES.tries) { await end('picture', why); continue }
      const k = await tools()
      const d = design({ ...k, at: row.scheduled_at, festival: row.recipe.festival, carousel: false, plain: tries === RULES.tries - 1, skipProduct: row.recipe.product })
      if (d.reason) { await end('picture', `${why} ${d.reason}`); continue }
      await tx`update posts set caption = ${d.caption}, updated_at = ${now}, version = version + 1 where id = ${p.id}`
      await savePlan(tx, orgId, p.id, planOf(d, { at: row.scheduled_at, day: row.day, playbookRules: k.rules, labels: k.labels }))
      await tx`update autopilot_posts set recipe = ${tx.json(d.recipe)}, tries = ${tries}, reason = ${String(why).slice(0, 500)}, policy_hash = ${hash}, updated_at = ${now} where day = ${row.day}::date and n = ${row.n}`
      await start(tx, orgId, p.id, d)
      k.history.unshift(d.recipe)
      k.captions.add(d.caption)
      r.retried++
    }

    // ---------- Stop when it goes wrong ----------
    if (running) {
      const since = new Date(Math.max(+(s.resumed_at || 0), +(s.policy.signed_at || 0)))
      const finished = (await tx`select status, kind from autopilot_posts where status in ('published','dropped') and updated_at > ${since} and coalesce(kind, '') not in ('late','person','stopped') order by updated_at desc, scheduled_at desc limit 3`).map((x) => (x.status === 'published' ? null : x.kind))
      const outcomes = (await tx`select pp.outcome from autopilot_posts a join posts p on p.id = a.post_id join post_plans pp on pp.post_id = p.id where pp.outcome is not null and p.published_at > ${since} order by p.published_at desc limit 3`).map((x) => x.outcome)
      const [{ n }] = await tx`select coalesce(max(x.n), 0)::int n from (select count(*) n from autopilot_posts a join posts p on p.id = a.post_id
        join messages m on m.media_external_id = p.external_id and m.kind = 'comment' and m.intent = 'complaint' and m.received_at > ${since}
        where p.published_at > ${new Date(now - 7 * DAY)} group by p.id) x`
      const [blocked] = await tx`select 1 from automation_runs where action = 'autopilot' and outcome = 'error' and reason like 'blocked:%' and created_at > ${since} limit 1`
      const kind = verdict({ finished, outcomes, complaints: n, blocked: Boolean(blocked) })
      if (kind) {
        const resume = resumeAt(kind, s.trips, now)
        const trips = [{ kind, at: now.toISOString() }, ...s.trips].slice(0, 20)
        await tx`update automation_policies set breaker_tripped_at = ${now}, breaker_reason = ${TRIP_TEXT[kind]}, updated_at = ${now} where action = 'autopilot'`
        await tx`update autopilot set trip_kind = ${kind}, resume_at = ${resume}, trips = ${tx.json(trips)}, updated_at = ${now}`
        Object.assign(s.policy, { breaker_tripped_at: now, breaker_reason: TRIP_TEXT[kind] })
        events.push({ action: 'autopilot.stopped', meta: { kind, resumes: resume } })
        r.tripped = { kind, reason: TRIP_TEXT[kind], resume }
      }
    }

    // ---------- Fill the free places ----------
    let idle = await idleReason(tx, s, { ai, renderer })
    if (!idle) {
      const today = localDay(now, s.timezone)
      // A place whose post was too late to send is free again: Relay was off this morning, and the evening is still there.
      const taken = await tx`select day::text as day, n, scheduled_at at from autopilot_posts where day >= ${addDays(today, -1)}::date and kind is distinct from 'late'`
      const open = [today, addDays(today, 1)].some((d) => Array.from({ length: s.per_day }, (_, i) => i + 1).some((n) => !taken.some((t) => t.day === d && t.n === n)))
      const early = []
      if (open) for (const d of [today, addDays(today, 1)]) if (await festivalFor(tx, d, s, await tools())) early.push(d)
      const slots = open ? (await tools()).playbook.slot || [] : []
      const free = open ? freePlaces({ now, timeZone: s.timezone, perDay: s.per_day, times: s.times, taken, arms: slots, normal, early }) : []
      for (const f of free) {
        const k = await tools()
        const fest = await festivalFor(tx, f.day, s, k)
        const d = design({ ...k, at: f.at, festival: fest?.key, carousel: Math.abs(normal() * 1000) % 100 < s.carousel_share })
        if (d.reason) { idle = d.reason; continue }
        // The place is taken first: a second server, or a second round, finds it gone.
        const [place] = await tx`insert into autopilot_posts ${tx({ org_id: orgId, day: f.day, n: f.n, policy_hash: hash, scheduled_at: f.at, recipe: tx.json(d.recipe) })}
          on conflict (org_id, day, n) do update set policy_hash = excluded.policy_hash, scheduled_at = excluded.scheduled_at, recipe = excluded.recipe, status = 'making', kind = null, reason = null, tries = 0, post_id = null, created_at = ${now}, updated_at = ${now}
            where autopilot_posts.kind = 'late' returning n`
        if (!place) continue
        const [ch] = await tx`select id from channels where platform = 'instagram' and status = 'active' order by created_at limit 1`
        const [p] = await tx`insert into posts ${tx({ org_id: orgId, channel_id: ch.id, caption: d.caption, status: 'draft', source: 'autopilot', scheduled_at: f.at, review_note: 'Autopilot is making this post.' })} returning id`
        await tx`update autopilot_posts set post_id = ${p.id} where day = ${f.day}::date and n = ${f.n}`
        if (fest) await tx`insert into calendar_drafts ${tx({ org_id: orgId, ref: fest.ref, post_id: p.id })} on conflict (org_id, ref) do update set post_id = excluded.post_id`
        await savePlan(tx, orgId, p.id, planOf(d, { at: f.at, day: f.day, playbookRules: k.rules, labels: k.labels }))
        await start(tx, orgId, p.id, d)
        k.history.unshift(d.recipe)
        k.captions.add(d.caption)
        // The next product's turn, also within this round.
        const shown = k.studioData.products.find((x) => x.id === d.product.id)
        if (shown) shown.lastUsed = now
        r.planned++
      }
    }
    if (idle !== s.idle) await tx`update autopilot set idle = ${idle}, updated_at = ${now}`
    return { ...r, idle }
  })
  for (const e of events) await audit(sql, { orgId, action: e.action, targetType: e.target ? 'post' : 'automation', targetId: e.target ?? null, meta: e.meta })
  if (out.tripped) await notify?.(out.tripped)
  return out
}

/**
 * The festival to greet on a day: one the workspace posts for and has signed lines for. A date that hangs on
 * the moon being sighted is greeted the day after the announced one, which falls inside the festival either way.
 * Not when a post for it is already on its way.
 */
async function festivalFor(tx, day, s, k) {
  const rows = await tx`select f.key, f.year from festivals f left join org_festivals o on o.festival_key = f.key
    where coalesce(o.enabled, f.default_on) and f.day = (case when f.moon_dependent then ${addDays(day, -1)}::date else ${day}::date end) order by f.moon_dependent, f.key`
  const lines = allowed(k.signed, k.off).festivals
  for (const f of rows) {
    if (!lines[f.key]) continue
    const ref = `festival:${f.key}:${f.year}`
    const [d] = await tx`select p.status from calendar_drafts c left join posts p on p.id = c.post_id where c.ref = ${ref}`
    if (d && ['pending_approval', 'scheduled', 'publishing', 'published', 'needs_review'].includes(d.status)) continue
    const [own] = await tx`select 1 from autopilot_posts where recipe->>'festival' = ${f.key} and day > ${addDays(day, -30)}::date and status <> 'dropped' limit 1`
    if (!own) return { key: f.key, ref }
  }
  return null
}

/**
 * Posts whose publishing ended in doubt: looks for them on the account. Found: marked as published. Not
 * found after half an hour: left out. Either way it is never sent again, so it can never appear twice.
 * lookUp(channel, post) → { externalId, permalink } or null; throws when Instagram cannot be asked.
 */
export async function settleUncertain(sql, orgId, { now = new Date(), lookUp } = {}) {
  const rows = await tenant(sql, orgId, (tx) => tx`select p.*, a.day::text as day, a.n, a.policy_hash from posts p join autopilot_posts a on a.post_id = p.id where p.status = 'needs_review' and p.source = 'autopilot'`)
  const out = { found: 0, left: 0 }
  for (const p of rows) {
    const [ch] = await tenant(sql, orgId, (tx) => tx`select * from channels where id = ${p.channel_id}`)
    const age = now - (p.sent_at || p.updated_at)
    let found = null
    let asked = false
    try {
      found = await lookUp(ch, p)
      asked = true
    } catch { /* asked again next round */ }
    if (found)
      await tenant(sql, orgId, async (tx) => {
        const [u] = await tx`update posts set status = 'published', published_at = ${p.sent_at || now}, external_id = ${found.externalId}, permalink = ${found.permalink ?? null}, error = null, locked_until = null, version = version + 1, updated_at = ${now} where id = ${p.id} and status = 'needs_review' returning id`
        if (u) out.found++
      })
    else if ((asked && age > 30 * MIN) || age > DAY)
      await tenant(sql, orgId, async (tx) => {
        const [still] = await tx`select 1 from posts where id = ${p.id} and status = 'needs_review' for update`
        if (still && (await drop(tx, orgId, { post_id: p.id, day: p.day, n: p.n, policy_hash: p.policy_hash }, 'unconfirmed', 'Instagram did not confirm it and it is not on the account.', now))) out.left++
      })
  }
  return out
}

/** Workspaces with autopilot on, or with something of it left to end. */
export const autopilotOrgs = (sql) =>
  system(sql, (tx) => tx`select org_id id from automation_policies where action = 'autopilot' and mode = 'auto'
    union select org_id from autopilot_posts where status in ('making','scheduled')`)
